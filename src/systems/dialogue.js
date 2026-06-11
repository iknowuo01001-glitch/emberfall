// systems/dialogue.js — dialogue tree runner: startRules, conditions, choice actions (owner: dialogue module)
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';

export function createDialogue(Game) {
  // cur = { npcId, npcName, tree, nodes, nodeId, choices:[raw choice objects in emitted order] }
  let cur = null;

  const FALLBACK_LEAVE = Object.freeze({ text: '[Leave]', _end: true });

  // ------------------------------------------------------------ helpers
  const flagsOf = () => {
    const p = Game.state.player;
    if (!p.flags || typeof p.flags !== 'object') p.flags = {};
    return p.flags;
  };

  function invCount(id) {
    const inv = Game.systems?.inventory;
    if (inv?.count) return inv.count(id) | 0;
    let n = 0;
    const list = Game.state.player.inventory;
    if (Array.isArray(list)) {
      for (const it of list) if (it && it.id === id) n += it.count ?? 1;
    }
    return n;
  }

  // §8 condition tags, AND semantics; arrays of conds AND together too
  function condMet(cond) {
    if (!cond) return true;
    if (Array.isArray(cond)) {
      for (const c of cond) if (!condMet(c)) return false;
      return true;
    }
    const p = Game.state.player;
    const quests = p.quests ?? {};
    if (cond.questAt) {
      const qid = cond.questAt[0], stage = cond.questAt[1];
      const q = quests[qid];
      if (!q || q.status !== 'active' || q.stage !== stage) return false;
    }
    if (cond.questActive && quests[cond.questActive]?.status !== 'active') return false;
    if (cond.questDone && quests[cond.questDone]?.status !== 'done') return false;
    if (cond.flag && !flagsOf()[cond.flag]) return false;
    if (cond.notFlag && flagsOf()[cond.notFlag]) return false;
    if (cond.level && (p.level ?? 1) < cond.level) return false;
    if (cond.hasItem) {
      const id = Array.isArray(cond.hasItem) ? cond.hasItem[0] : cond.hasItem;
      const count = Array.isArray(cond.hasItem) ? (cond.hasItem[1] ?? 1) : 1;
      if (invCount(id) < count) return false;
    }
    if (cond.clazz) {
      const ok = Array.isArray(cond.clazz)
        ? cond.clazz.includes(p.clazz) : p.clazz === cond.clazz;
      if (!ok) return false;
    }
    return true;
  }

  function template(text) {
    if (typeof text !== 'string') return '';
    if (text.indexOf('{') < 0) return text;
    const p = Game.state.player;
    const clsName = Game.data.CLASSES?.[p.clazz]?.name ?? p.clazz ?? '';
    return text.replaceAll('{name}', p.name ?? 'Wanderer').replaceAll('{class}', clsName);
  }

  function getNode(nodes, id) {
    if (!nodes || !id) return null;
    const n = nodes[id];
    return n && typeof n === 'object' && !Array.isArray(n) ? n : null;
  }

  // first startRule whose cond passes, with generous fallbacks for partial data
  function resolveStart(tree, nodes) {
    const rules = tree.startRules ?? tree.start ?? tree.rules;
    if (typeof rules === 'string' && getNode(nodes, rules)) return rules;
    if (Array.isArray(rules)) {
      for (const r of rules) {
        if (!r) continue;
        if (typeof r === 'string') { if (getNode(nodes, r)) return r; continue; }
        if (!condMet(r.cond ?? r.if ?? r.when)) continue;
        const id = r.node ?? r.goto ?? r.next ?? r.id;
        if (getNode(nodes, id)) return id;
      }
    }
    if (getNode(nodes, 'root')) return 'root';
    if (getNode(nodes, 'default')) return 'default';
    for (const k in nodes) {
      if (k === 'startRules' || k === 'start' || k === 'rules') continue;
      if (getNode(nodes, k)?.text != null) return k;
    }
    return null;
  }

  const actionsOf = (c) =>
    Array.isArray(c.actions) ? c.actions : (c.action ? [c.action] : []);

  // summed takeGold cost of a choice; affordability shows as a greyed choice, not a hidden one
  function goldCost(c) {
    let cost = 0;
    const acts = actionsOf(c);
    for (const a of acts) {
      if (a && (a.type ?? a.do) === 'takeGold') cost += a.amount ?? 0;
    }
    return cost;
  }

  function giveGold(amount) {
    if (!amount) return;
    const inv = Game.systems?.inventory;
    if (inv?.addGold) { inv.addGold(amount); return; }
    const p = Game.state.player;
    p.gold = Math.max(0, (p.gold ?? 0) + amount);
    bus.emit(EVT.GOLD_CHANGED, { gold: p.gold, delta: amount });
  }

  function takeGold(amount) {
    if (!amount) return true;
    const inv = Game.systems?.inventory;
    if (inv?.spendGold) return !!inv.spendGold(amount);
    if (inv?.addGold) { inv.addGold(-amount); return true; }
    const p = Game.state.player;
    if ((p.gold ?? 0) < amount) return false;
    p.gold -= amount;
    bus.emit(EVT.GOLD_CHANGED, { gold: p.gold, delta: -amount });
    return true;
  }

  function healFull() {
    const p = Game.state.player;
    p.hp = p.derived?.maxHp ?? Math.max(100, p.hp ?? 100);
    bus.emit(EVT.SFX, { name: 'potion' });
  }

  function runAction(type, a) {
    const sys = Game.systems ?? {};
    const qid = a.id ?? a.quest ?? a.questId;
    switch (type) {
      case 'startQuest': sys.quests?.start?.(qid); break;
      case 'advanceQuest': sys.quests?.advance?.(qid, a.toStage); break;
      case 'completeStage': sys.quests?.completeStage?.(qid); break;
      case 'setFlag': if (a.flag) flagsOf()[a.flag] = a.value ?? true; break;
      case 'giveItem': sys.inventory?.addItem?.(a.id ?? a.item, a.count ?? 1); break;
      case 'takeItem': sys.inventory?.removeItem?.(a.id ?? a.item, a.count ?? 1); break;
      case 'giveGold': giveGold(a.amount ?? 0); break;
      case 'takeGold': takeGold(a.amount ?? 0); break;
      case 'heal': healFull(); break;
      default: console.warn('[dialogue] unknown action type:', type);
    }
  }

  // ------------------------------------------------------------ flow
  function start(npcId) {
    if (!npcId || cur) return false;
    if (Game.state.mode !== MODES.PLAYING) return false;
    const npcDef = Game.data.NPCS?.[npcId];
    const npcName = npcDef?.name ?? 'Stranger';
    const trees = Game.data.DIALOGUES;
    const tree = trees?.[npcDef?.dialogue ?? npcId] ?? trees?.[npcId] ?? null;
    const nodes = tree?.nodes ?? tree;
    const startId = tree ? resolveStart(tree, nodes) : null;
    if (!startId) {
      // no usable tree — still let talk objectives progress, then bow out
      bus.emit(EVT.DIALOGUE_TALKED, { npcId });
      bus.emit(EVT.NOTIFY, { text: `${npcName} has nothing to say.`, type: 'info' });
      return false;
    }
    cur = { npcId, npcName, tree, nodes, nodeId: null, choices: [] };
    Game.state.setMode(MODES.DIALOGUE);
    bus.emit(EVT.DIALOGUE_STARTED, { npcId, npcName });
    bus.emit(EVT.SFX, { name: 'ui_open' });
    // quests listen to this — startRules were already evaluated, so turn-in text
    // chosen for the old quest state still shows while the stage completes beneath it
    bus.emit(EVT.DIALOGUE_TALKED, { npcId });
    if (cur) emitNode(startId);
    return true;
  }

  function emitNode(id) {
    if (!cur) return;
    const node = getNode(cur.nodes, id);
    if (!node) { end(); return; }
    cur.nodeId = id;
    cur.choices.length = 0;
    const visible = [];
    const raw = Array.isArray(node.choices) ? node.choices : [];
    const gold = Game.state.player.gold ?? 0;
    for (const c of raw) {
      if (!c || !condMet(c.cond)) continue; // unmet conds hide the choice...
      const cost = goldCost(c);
      cur.choices.push(c);
      const entry = { text: template(c.text ?? '…'), disabled: cost > gold };
      if (cost > 0) entry.costGold = cost; // ...but unaffordable gold costs grey it out
      visible.push(entry);
    }
    if (visible.length === 0) {
      cur.choices.push(FALLBACK_LEAVE);
      visible.push({ text: '[Leave]', disabled: false });
    }
    const speaker = node.speaker === 'player'
      ? (Game.state.player.name ?? 'You')
      : (node.speaker ?? cur.npcName);
    bus.emit(EVT.DIALOGUE_LINE, { speaker, text: template(node.text ?? ''), choices: visible });
  }

  function choose(i) {
    if (!cur) return false;
    const c = cur.choices[i];
    if (!c) return false;
    const cost = goldCost(c);
    if (cost > (Game.state.player.gold ?? 0)) {
      bus.emit(EVT.SFX, { name: 'ui_click', pitch: 0.6, vol: 0.5 });
      return false;
    }
    bus.emit(EVT.SFX, { name: 'ui_click' });
    let wantEnd = c._end === true || c.end === true;
    let wantShop = false;
    const acts = actionsOf(c);
    for (let k = 0; k < acts.length; k++) {
      const a = acts[k];
      if (!a) continue;
      const type = a.type ?? a.do;
      if (type === 'end') { wantEnd = true; continue; }
      if (type === 'openShop') { wantShop = true; continue; }
      runAction(type, a);
      if (!cur) return true; // an action closed the dialogue out from under us
    }
    if (!cur) return true;
    if (wantShop) { toShop(); return true; }
    const next = c.next ?? c.goto ?? c.node;
    if (wantEnd || next == null) { end(); return true; }
    emitNode(next);
    return true;
  }

  // close the conversation and hand straight to the shop — no PLAYING bounce between
  function toShop() {
    if (!cur) return;
    const npcId = cur.npcId;
    cur = null;
    bus.emit(EVT.DIALOGUE_ENDED, { npcId });
    Game.state.setMode(MODES.SHOP);
    bus.emit(EVT.SHOP_OPENED, { npcId });
  }

  function end() {
    if (!cur) return;
    const npcId = cur.npcId;
    cur = null;
    bus.emit(EVT.SFX, { name: 'ui_close' });
    if (Game.state.mode === MODES.DIALOGUE) Game.state.setMode(MODES.PLAYING);
    bus.emit(EVT.DIALOGUE_ENDED, { npcId });
  }

  // ------------------------------------------------------------ module api
  return {
    name: 'dialogue',

    init() {
      // something external (death, menus) yanked the mode while talking: clean up
      bus.on(EVT.MODE_CHANGED, (p) => {
        if (cur && p?.prev === MODES.DIALOGUE && p.mode !== MODES.DIALOGUE) {
          const npcId = cur.npcId;
          cur = null;
          bus.emit(EVT.DIALOGUE_ENDED, { npcId });
        }
      });
      Game.debug.talk = (npcId) => start(npcId);
    },

    update() {
      if (cur && Game.state.mode === MODES.DIALOGUE && Game.input?.pressed?.('pause')) end();
    },

    start,
    choose,
    end,
    isOpen: () => !!cur,
    current: () => (cur ? { npcId: cur.npcId, npcName: cur.npcName, nodeId: cur.nodeId } : null),
  };
}
