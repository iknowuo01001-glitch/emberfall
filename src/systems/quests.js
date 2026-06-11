// systems/quests.js — declarative quest engine: prereqs, stage objectives, markers, rewards (owner: quests module)
import { bus, EVT } from '../core/events.js';
import { dist2D } from '../core/utils.js';

export function createQuests(Game) {
  // ------------------------------------------------------------ accessors
  const defs = () => Game.data.QUESTS ?? {};
  const sp = () => Game.state.player;
  const qs = () => {
    const p = sp();
    if (!p.quests || typeof p.quests !== 'object') p.quests = {};
    return p.quests;
  };
  const flags = () => {
    const p = sp();
    if (!p.flags || typeof p.flags !== 'object') p.flags = {};
    return p.flags;
  };

  // ------------------------------------------------------------ internal state
  let activeIds = [];        // cached active quest ids, main quests first
  let activeDirty = true;
  let trackerRows = [];      // cached trackerInfo() rows
  let trackerDirty = true;
  const markerPool = [];     // reused activeMarkers() row objects
  const markersOut = [];     // returned array, length set per call
  let poiIndex = null;       // poi id -> poi record (lazy, from WORLD)
  let talkingNpc = null;     // npc id while a dialogue is open
  let hintT = 0;             // countdown to the opening 'speak with Maren' nudge
  let pollAcc = 0;           // collect-stage recount throttle (1 Hz)

  function markDirty() { activeDirty = true; trackerDirty = true; }

  const kindRank = (qid) => (defs()[qid]?.kind === 'main' ? 0 : 1);

  // returns a NEW array on rebuild so handlers iterating the old one stay safe
  function activeList() {
    if (activeDirty) {
      const all = qs();
      const next = [];
      for (const qid in all) if (all[qid]?.status === 'active') next.push(qid);
      next.sort((a, b) => kindRank(a) - kindRank(b));
      activeIds = next;
      activeDirty = false;
    }
    return activeIds;
  }

  // current stage definition, only while the quest is active
  function curStage(qid) {
    const q = qs()[qid];
    if (!q || q.status !== 'active') return null;
    return defs()[qid]?.stages?.[q.stage] ?? null;
  }

  function invCount(id) {
    const inv = Game.systems?.inventory;
    if (inv?.count) return inv.count(id) | 0;
    let n = 0;
    const list = sp().inventory;
    if (Array.isArray(list)) {
      for (const it of list) if (it && it.id === id) n += it.count ?? 1;
    }
    return n;
  }

  function addGold(amount) {
    if (!amount) return;
    const inv = Game.systems?.inventory;
    if (inv?.addGold) { inv.addGold(amount); return; }
    const p = sp();
    p.gold = Math.max(0, (p.gold ?? 0) + amount);
    bus.emit(EVT.GOLD_CHANGED, { gold: p.gold, delta: amount });
  }

  function giveItem(id, count) {
    if (id) Game.systems?.inventory?.addItem?.(id, count ?? 1);
  }

  function isNight() {
    const sky = Game.world?.sky;
    if (sky?.isNight) return !!sky.isNight();
    const h = Game.state.time?.hour ?? 12;
    return h < 6 || h >= 20;
  }

  function questDone(qid) { return qs()[qid]?.status === 'done'; }

  // prereq: declarative AND — { questDone, questActive?, level, flag, notFlag? }
  function prereqMet(pre) {
    if (!pre) return true;
    if (pre.questDone) {
      if (Array.isArray(pre.questDone)) {
        for (const d of pre.questDone) if (!questDone(d)) return false;
      } else if (!questDone(pre.questDone)) return false;
    }
    if (pre.questActive && qs()[pre.questActive]?.status !== 'active') return false;
    if (pre.level && (sp().level ?? 1) < pre.level) return false;
    if (pre.flag && !flags()[pre.flag]) return false;
    if (pre.notFlag && flags()[pre.notFlag]) return false;
    return true;
  }

  function emitProgress(qid, stage, have, need) {
    trackerDirty = true;
    bus.emit(EVT.OBJECTIVE_PROGRESS, { questId: qid, stage, have, need });
  }

  // ------------------------------------------------------------ lifecycle
  function start(qid) {
    const def = defs()[qid];
    if (!def) { console.warn('[quests] unknown quest:', qid); return false; }
    const existing = qs()[qid];
    if (existing && existing.status !== 'failed') return false;
    if (!prereqMet(def.prereq)) return false;
    qs()[qid] = { status: 'active', stage: 0, progress: {} };
    markDirty();
    bus.emit(EVT.QUEST_STARTED, { questId: qid, name: def.name });
    bus.emit(EVT.SFX, { name: 'quest_accept' });
    enterStage(qid);
    return true;
  }

  // set up listener state for the quest's CURRENT stage; may complete it immediately
  function enterStage(qid) {
    const q = qs()[qid];
    const def = defs()[qid];
    if (!q || q.status !== 'active' || !def) return;
    const st = def.stages?.[q.stage];
    if (!st) { finishQuest(qid); return; } // malformed stage index: close out
    q.progress = {};
    if (st.type === 'kill') {
      q.progress.n = 0;
      emitProgress(qid, q.stage, 0, st.count ?? 1);
    } else if (st.type === 'collect') {
      // count EXISTING items too — scripted giveItems may pre-satisfy the stage
      const need = st.count ?? 1;
      const have = Math.min(need, invCount(st.item));
      q.progress.n = have;
      emitProgress(qid, q.stage, have, need);
      if (have >= need) { completeStage(qid); return; }
    } else if (st.type === 'use' && Array.isArray(st.pois)) {
      q.progress.used = []; // distinct poi ids (array: must stay JSON-serializable)
      emitProgress(qid, q.stage, 0, st.count ?? st.pois.length);
    } else if (st.type === 'talk' && !st.viaDialogue && talkingNpc && talkingNpc === st.npc) {
      // reached mid-conversation with this very npc: complete in the same breath
      completeStage(qid);
      return;
    }
    trackerDirty = true;
  }

  function applyExtras(ex) {
    if (!ex) return;
    if (Array.isArray(ex.setFlags)) for (const f of ex.setFlags) flags()[f] = true;
    if (Array.isArray(ex.giveItems)) for (const it of ex.giveItems) giveItem(it?.id, it?.count);
  }

  function completeStage(qid) {
    const q = qs()[qid];
    const def = defs()[qid];
    if (!q || q.status !== 'active' || !def) return false;
    const idx = q.stage;
    applyExtras(def.onStage?.[idx]); // grants land before the next stage evaluates
    if (idx >= (def.stages?.length ?? 0) - 1) {
      finishQuest(qid);
    } else {
      q.stage = idx + 1;
      q.progress = {};
      markDirty();
      const next = def.stages[q.stage];
      bus.emit(EVT.QUEST_ADVANCED, { questId: qid, stage: q.stage, objective: next?.objective ?? '' });
      bus.emit(EVT.SFX, { name: 'quest_stage' });
      enterStage(qid);
    }
    markDirty();
    return true;
  }

  function finishQuest(qid) {
    const q = qs()[qid];
    const def = defs()[qid];
    if (!q || !def || q.status === 'done') return;
    q.status = 'done';
    applyExtras(def.onComplete);
    const rw = def.rewards ?? {};
    if (rw.xp) Game.systems?.progression?.grantXP?.(rw.xp);
    if (rw.gold) addGold(rw.gold);
    if (Array.isArray(rw.items)) for (const it of rw.items) giveItem(it?.id, it?.count);
    markDirty();
    bus.emit(EVT.QUEST_COMPLETED, { questId: qid, name: def.name, rewards: rw });
    bus.emit(EVT.SFX, { name: 'quest_complete' });
    checkAutoStarts();
  }

  // autoStart quests fire as soon as their prereq is satisfied (checked on completion)
  function checkAutoStarts() {
    const all = defs();
    let changed = true, guard = 8;
    while (changed && guard-- > 0) {
      changed = false;
      for (const qid in all) {
        const def = all[qid];
        if (!def?.autoStart || qs()[qid]) continue;
        if (!prereqMet(def.prereq)) continue;
        if (start(qid)) changed = true;
      }
    }
  }

  // advance(qid)            — complete the current stage
  // advance(qid, toStage)   — complete stages (applying onStage grants) until at toStage
  function advance(qid, toStage) {
    const q = qs()[qid];
    if (!q || q.status !== 'active') return false;
    if (toStage == null) return completeStage(qid);
    let guard = 24;
    while (qs()[qid]?.status === 'active' && qs()[qid].stage < toStage && guard-- > 0) {
      if (!completeStage(qid)) return false;
    }
    return true;
  }

  // ------------------------------------------------------------ objective listeners
  function onEntityDied(p) {
    const ent = p?.entity;
    if (!ent || ent.kind !== 'enemy' || !ent.enemyType) return;
    const killer = p.killer;
    if (killer && killer.kind && killer.kind !== 'player') return; // only player kills count
    const ids = activeList();
    for (let i = 0; i < ids.length; i++) {
      const qid = ids[i];
      const q = qs()[qid];
      const st = curStage(qid);
      if (!st || st.type !== 'kill') continue;
      const tgt = st.target;
      const match = Array.isArray(tgt) ? tgt.includes(ent.enemyType) : tgt === ent.enemyType;
      if (!match) continue;
      const need = st.count ?? 1;
      const have = Math.min(need, (q.progress.n ?? 0) + 1);
      q.progress.n = have;
      emitProgress(qid, q.stage, have, need);
      if (have >= need) completeStage(qid);
    }
  }

  function recountCollect(qid) {
    const q = qs()[qid];
    const st = curStage(qid);
    if (!q || !st || st.type !== 'collect') return;
    const need = st.count ?? 1;
    const have = Math.min(need, invCount(st.item));
    if (have !== (q.progress.n ?? 0)) {
      q.progress.n = have;
      emitProgress(qid, q.stage, have, need);
    }
    if (have >= need) completeStage(qid);
  }

  function onItemPicked(p) {
    const id = p?.id;
    if (!id) return;
    const ids = activeList();
    for (let i = 0; i < ids.length; i++) {
      const st = curStage(ids[i]);
      if (st && st.type === 'collect' && st.item === id) recountCollect(ids[i]);
    }
  }

  function onTalked(p) {
    const npcId = p?.npcId;
    if (!npcId) return;
    const ids = activeList();
    for (let i = 0; i < ids.length; i++) {
      const qid = ids[i];
      const st = curStage(qid);
      if (st && st.type === 'talk' && st.npc === npcId && !st.viaDialogue) completeStage(qid);
    }
  }

  function onMoved(p) {
    if (!p) return;
    const ids = activeList();
    for (let i = 0; i < ids.length; i++) {
      const qid = ids[i];
      const st = curStage(qid);
      if (!st || st.type !== 'goto' || !Array.isArray(st.pos)) continue;
      if (st.night && !isNight()) continue;
      const r = st.radius ?? st.marker?.radius ?? 25;
      if (dist2D(p.x, p.z, st.pos[0], st.pos[1]) <= r) completeStage(qid);
    }
  }

  function onPoiUsed(p) {
    const poiId = p?.poiId;
    if (!poiId) return;
    const ids = activeList();
    for (let i = 0; i < ids.length; i++) {
      const qid = ids[i];
      const q = qs()[qid];
      const st = curStage(qid);
      if (!st || st.type !== 'use') continue;
      if (st.poi) {
        if (st.poi === poiId) completeStage(qid);
      } else if (Array.isArray(st.pois) && st.pois.includes(poiId)) {
        const used = Array.isArray(q.progress.used) ? q.progress.used : (q.progress.used = []);
        if (used.includes(poiId)) continue;
        used.push(poiId);
        const need = st.count ?? st.pois.length;
        emitProgress(qid, q.stage, Math.min(need, used.length), need);
        if (used.length >= need) completeStage(qid);
      }
    }
  }

  function onGameStarted(p) {
    poiIndex = null;
    pollAcc = 0;
    // mq01 starts by talking to Maren — nudge new players toward her after a moment
    hintT = p?.newGame ? 4 : 0;
    markDirty();
  }

  // re-sync silently: sanitize restored entries; the 1 Hz poll settles satisfied collects
  function onGameLoaded() {
    hintT = 0;
    poiIndex = null;
    pollAcc = 0;
    const all = qs();
    for (const qid in all) {
      const q = all[qid];
      if (!q || typeof q !== 'object') { delete all[qid]; continue; }
      const def = defs()[qid];
      if (!def) continue; // unknown id in the save: leave it untouched
      if (typeof q.stage !== 'number' || q.stage < 0) q.stage = 0;
      if (q.status === 'active' && q.stage >= def.stages.length) q.stage = def.stages.length - 1;
      if (!q.progress || typeof q.progress !== 'object') q.progress = {};
      const st = q.status === 'active' ? def.stages[q.stage] : null;
      if (st?.type === 'kill' && typeof q.progress.n !== 'number') q.progress.n = 0;
      if (st?.type === 'collect') q.progress.n = Math.min(st.count ?? 1, invCount(st.item));
      if (st?.type === 'use' && Array.isArray(st.pois) && !Array.isArray(q.progress.used)) {
        q.progress.used = [];
      }
    }
    markDirty();
  }

  // ------------------------------------------------------------ tracker + markers
  function trackerInfo() {
    if (trackerDirty) {
      trackerDirty = false;
      trackerRows = [];
      const ids = activeList();
      for (let i = 0; i < ids.length && trackerRows.length < 3; i++) {
        const qid = ids[i];
        const def = defs()[qid];
        const q = qs()[qid];
        const st = def?.stages?.[q.stage];
        if (!st) continue;
        let have = 0, need = 1;
        if (st.type === 'kill' || st.type === 'collect') {
          need = st.count ?? 1;
          have = Math.min(need, q.progress?.n ?? 0);
        } else if (st.type === 'use' && Array.isArray(st.pois)) {
          need = st.count ?? st.pois.length;
          have = Math.min(need, q.progress?.used?.length ?? 0);
        }
        trackerRows.push({ qid, name: def.name, objective: st.objective ?? '', have, need, type: st.type });
      }
    }
    return trackerRows;
  }

  function poiById(id) {
    if (!poiIndex) {
      poiIndex = new Map();
      const pois = Game.data.WORLD?.pois;
      if (Array.isArray(pois)) for (const p of pois) if (p?.id) poiIndex.set(p.id, p);
    }
    return poiIndex.get(id) ?? null;
  }

  // writes the npc's live (or home) ground position into row.x/row.z
  function resolveNpcXZ(id, row) {
    let e = null;
    const npcs = Game.systems?.npcs;
    if (npcs?.get) { try { e = npcs.get(id); } catch { e = null; } }
    if (e && !e.object3D && e.entity?.object3D) e = e.entity;
    if (!e?.object3D) {
      const list = Game.entities?.list;
      if (Array.isArray(list)) {
        for (const cand of list) {
          if (cand.kind === 'npc' && cand.alive !== false && (cand.npcId === id || cand.id === id)) {
            e = cand; break;
          }
        }
      }
    }
    const p = e?.object3D?.position;
    if (p) { row.x = p.x; row.z = p.z; return true; }
    const home = Game.data.NPCS?.[id]?.home;
    const poi = home ? poiById(home) : null;
    if (Array.isArray(poi?.pos)) { row.x = poi.pos[0]; row.z = poi.pos[1]; return true; }
    return false;
  }

  function activeMarkers() {
    const ids = activeList();
    let n = 0;
    for (let i = 0; i < ids.length; i++) {
      const qid = ids[i];
      const def = defs()[qid];
      const q = qs()[qid];
      const st = def?.stages?.[q.stage];
      const mk = st?.marker;
      if (!mk) continue;
      const row = markerPool[n] ?? (markerPool[n] = { x: 0, z: 0, kind: 'side', questId: '' });
      let ok = false;
      if (mk.type === 'npc') {
        ok = resolveNpcXZ(mk.id, row);
      } else if (mk.type === 'poi') {
        const poi = poiById(mk.id);
        if (Array.isArray(poi?.pos)) { row.x = poi.pos[0]; row.z = poi.pos[1]; ok = true; }
      } else if (mk.type === 'pos' && Array.isArray(mk.pos)) {
        row.x = mk.pos[0]; row.z = mk.pos[1]; ok = true;
      }
      if (!ok) continue;
      const lastStage = q.stage >= ((def.stages?.length ?? 1) - 1);
      row.kind = (lastStage && st.type === 'talk') ? 'turnin' : (def.kind === 'main' ? 'main' : 'side');
      row.questId = qid;
      n++;
    }
    markersOut.length = n;
    for (let i = 0; i < n; i++) markersOut[i] = markerPool[i];
    return markersOut;
  }

  // ------------------------------------------------------------ module api
  return {
    name: 'quests',

    init() {
      bus.on(EVT.ENTITY_DIED, onEntityDied);
      bus.on(EVT.ITEM_PICKED, onItemPicked);
      bus.on(EVT.DIALOGUE_STARTED, (p) => { talkingNpc = p?.npcId ?? null; });
      bus.on(EVT.DIALOGUE_ENDED, () => { talkingNpc = null; });
      bus.on(EVT.DIALOGUE_TALKED, onTalked);
      bus.on(EVT.PLAYER_MOVED, onMoved);
      bus.on(EVT.POI_USED, onPoiUsed);
      bus.on(EVT.GAME_STARTED, onGameStarted);
      bus.on(EVT.GAME_LOADED, onGameLoaded);

      Game.debug.questState = () => {
        const out = {};
        const all = qs();
        for (const qid in all) {
          const q = all[qid];
          out[qid] = {
            status: q?.status,
            stage: q?.stage,
            objective: q?.status === 'active'
              ? (defs()[qid]?.stages?.[q.stage]?.objective ?? '') : '',
            progress: q?.progress,
          };
        }
        if (typeof console.table === 'function') console.table(out);
        return out;
      };
      Game.debug.advanceQuest = (qid) => advance(qid);
    },

    update(dt) {
      if (hintT > 0) {
        hintT -= dt;
        if (hintT <= 0 && defs().mq01_first_frost && !qs().mq01_first_frost) {
          bus.emit(EVT.NOTIFY, { text: 'Speak with Elder Maren.', type: 'quest' });
        }
      }
      // slow safety poll: collect counts can drift without an ITEM_PICKED (sell, scripted takes)
      pollAcc += dt;
      if (pollAcc >= 1) {
        pollAcc = 0;
        const ids = activeList();
        for (let i = 0; i < ids.length; i++) {
          const st = curStage(ids[i]);
          if (st && st.type === 'collect') recountCollect(ids[i]);
        }
      }
    },

    start,
    advance,
    completeStage,
    isActive: (qid) => qs()[qid]?.status === 'active',
    isDone: (qid) => qs()[qid]?.status === 'done',
    stageOf: (qid) => { const q = qs()[qid]; return q ? (q.stage ?? 0) : -1; },
    trackerInfo,
    activeMarkers,
  };
}
