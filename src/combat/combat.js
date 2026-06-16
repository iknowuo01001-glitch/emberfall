// combat/combat.js — central damage resolution: melee arcs, block/parry/armor/crit math, status effects, threat (owner: combat)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import { clamp, dist2D, angleTo } from '../core/utils.js';
import { MODES } from '../core/gameState.js';

const DEG = Math.PI / 180;
const COMBAT_LINGER_MS = 8000;   // "in combat" window after last damage event
const AGGRO_RADIUS = 40;         // hostile-aggro proximity that keeps combat music up
const STATUS_TICK = 0.5;         // 2 Hz status ticks
const BLOCK_FRONTAL_COS_DEG = 70; // half of the 140° frontal block arc

// damage type each status ticks as
const DOT_TYPE = { burn: 'fire', bleed: 'physical', poison: 'poison', chill: 'frost', stun: 'physical' };

// module-scope temps (zero per-frame allocations)
const _v = new THREE.Vector3();

function normAngle(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

export function createCombat(Game) {
  const nowMs = () => performance.now();
  const BAL = () => Game.data?.BALANCE;
  const side = (f) => (f === 'hostile' ? 1 : 0);

  // status effects: entity -> [{type, until, dps, source}]
  const statuses = new Map();
  // transient invulnerability granted by abilities (dash) — entity -> untilMs
  const extraIframes = new Map();
  // threat memory: entity -> {lastMs, total} (damage the player has done to it)
  const threat = new Map();

  let statusAcc = 0;
  let combatScanAcc = 0;
  let lastPlayerCombatMs = -1e9;
  let aggroNear = false;
  let inCombat = false;

  // ------------------------------------------------------------ small helpers
  function playerEntity() { return Game.entities?.player ?? null; }
  function isPlayer(e) { return !!e && e.kind === 'player'; }

  function armorOf(target) {
    if (isPlayer(target)) return Game.state?.player?.derived?.armor ?? 0;
    return target.armor ?? 0; // enemies default 0
  }

  function critChance() {
    let cc = Game.state?.player?.derived?.critChance;
    if (!(cc > 0)) {
      const f = BAL()?.derived?.critChance;
      const agi = Game.state?.player?.attributes?.agi ?? 5;
      cc = f ? f.base + f.perAgi * agi : 0.05;
    }
    if (cc > 1) cc /= 100; // tolerate percent-form derived values
    return clamp(cc, 0, 0.75);
  }

  function blockReductionFor(target) {
    const base = BAL()?.combat?.blockReduction ?? 0.75;
    let be = 1;
    if (isPlayer(target)) {
      be = Game.state?.player?.derived?.blockEfficiency ?? 1;
      if (be > 2) be = 1 + be / 100; // tolerate percent-form (e.g. 18 => 1.18)
      if (!(be > 0)) be = 1;
    }
    return clamp(base * be, 0, 0.92);
  }

  function emitSfx(name, pos, vol, pitch) {
    bus.emit(EVT.SFX, { name, pos, vol, pitch });
  }

  function markCombat(target, source, t) {
    if (isPlayer(target) || isPlayer(source)) lastPlayerCombatMs = t;
    if (isPlayer(source) && target && !isPlayer(target)) {
      let rec = threat.get(target);
      if (!rec) { rec = { lastMs: t, total: 0 }; threat.set(target, rec); }
      rec.lastMs = t;
    }
  }

  function hasIframes(target, t) {
    if ((target.iframesUntil ?? 0) > t) return true;
    const until = extraIframes.get(target);
    if (until !== undefined) {
      if (until > t) return true;
      extraIframes.delete(target);
    }
    return false;
  }

  // ------------------------------------------------------------ core damage path
  // The ONE path for melee / projectiles / abilities / status ticks.
  // info: { amount, type, source, point?:Vector3, knockback?:Vector3, status?, heavy?, dot? }
  // Returns the damage actually applied (0 when avoided).
  function applyDamage(target, info) {
    if (!target || !target.alive || typeof target.takeDamage !== 'function') return 0;
    if (!info) return 0;
    const t = nowMs();
    const source = info.source ?? null;
    if (target === source) return 0;
    const dot = !!info.dot;

    // i-frames (dodge roll / dash / respawn grace) — clean avoid, no event
    if (!dot && hasIframes(target, t)) return 0;

    let amount = Math.max(0, info.amount ?? 0);
    let blocked = false;

    // blocking — frontal 140° only, never against status ticks
    if (!dot && target.blocking && target.object3D && source?.object3D) {
      const tp = target.object3D.position;
      const spos = source.object3D.position;
      const toAtk = angleTo(tp.x, tp.z, spos.x, spos.z);
      const facing = target.object3D.rotation.y;
      if (Math.abs(normAngle(toAtk - facing)) <= BLOCK_FRONTAL_COS_DEG * DEG) {
        const windowMs = BAL()?.combat?.parryWindowMs ?? 150;
        if (t - (target.blockStartMs ?? -1e9) <= windowMs) {
          // perfect parry — no damage, attacker staggers
          bus.emit(EVT.BLOCKED, { target, source, amount: 0, perfect: true });
          emitSfx('parry', tp, 1);
          applyStatus(source, { type: 'stun', dur: 1.0 }, target);
          if (isPlayer(target)) bus.emit(EVT.CAMERA_SHAKE, { strength: 0.18, ms: 90 });
          markCombat(target, source, t);
          return 0;
        }
        blocked = true;
        amount *= 1 - blockReductionFor(target);
        bus.emit(EVT.BLOCKED, { target, source, amount: Math.round(amount), perfect: false });
        emitSfx('hit_block', tp, 0.9);
        // stamina drain: player.takeDamage handles it via the blocked flag
      }
    }

    // armor — flat mitigation curve, skipped for status ticks
    if (!dot) {
      const armor = armorOf(target);
      if (armor > 0) {
        const k = BAL()?.derived?.armorK ?? 100;
        amount *= 1 - armor / (armor + k);
      }
    }

    // crit — player-sourced direct hits only (Math.random fine: transient combat jitter)
    let crit = false;
    if (!dot && !blocked && isPlayer(source) && Math.random() < critChance()) {
      crit = true;
      amount *= BAL()?.derived?.critMult ?? 1.6;
    }

    amount = Math.max(1, Math.round(amount));

    target.takeDamage({
      amount,
      type: info.type ?? 'physical',
      source,
      crit,
      knockback: info.knockback,
      point: info.point ?? null,
      blocked,
    });
    // player.takeDamage emits PLAYER_DAMAGED itself — never double-emit here
    bus.emit(EVT.DAMAGE_DEALT, {
      target, source, amount, type: info.type ?? 'physical', crit, point: info.point ?? null,
    });

    if (!dot && !blocked) {
      const pos = info.point ?? target.object3D?.position;
      emitSfx('hit_flesh', pos, clamp(0.55 + amount / 45, 0.55, 1.1), crit ? 1.15 : 1);
    }

    // feel: hit-stop + shake on heavy/crit player-dealt hits; shake when player eats a big one
    if (isPlayer(source) && (crit || info.heavy)) {
      bus.emit(EVT.HITSTOP, { ms: 70 });
      bus.emit(EVT.CAMERA_SHAKE, { strength: crit ? 0.32 : 0.22, ms: 110 });
    }
    if (isPlayer(target) && amount >= 12) {
      bus.emit(EVT.CAMERA_SHAKE, { strength: clamp(amount / 70, 0.15, 0.5), ms: 160 });
    }

    if (info.status && target.alive) applyStatus(target, info.status, source);

    if (isPlayer(source) && target.alive === false) { /* death handled by entity itself */ }
    if (isPlayer(source)) {
      const rec = threat.get(target);
      if (rec) rec.total += amount;
    }
    markCombat(target, source, t);
    return amount;
  }

  // ------------------------------------------------------------ melee strike
  // opts: { source, origin:Vector3 (caller temp — copied), dirY, range, arcDeg,
  //         damage, type, knockback:number, status?, los?:bool }
  // Returns number of targets hit.
  function meleeStrike(opts) {
    if (!opts?.source?.alive) return 0;
    const source = opts.source;
    const so = source.object3D;
    const ox = opts.origin?.x ?? so?.position.x ?? 0;
    const oy = opts.origin?.y ?? (so ? so.position.y + 1.2 : 1.2);
    const oz = opts.origin?.z ?? so?.position.z ?? 0;
    const range = opts.range ?? 2.2;
    const halfArc = ((opts.arcDeg ?? 90) * DEG) / 2;
    const dirY = opts.dirY ?? so?.rotation.y ?? 0;
    const damage = opts.damage ?? 10;
    const kb = opts.knockback ?? 0;
    const mySide = side(source.faction);

    const found = Game.entities?.query?.(ox, oz, range + 1.6,
      (e) => e !== source && typeof e.takeDamage === 'function' &&
        (side(e.faction) !== mySide || (isPlayer(source) && e.faction === 'neutral')));
    if (!found || found.length === 0) return 0;

    const terrain = Game.world?.terrain;
    let hits = 0;
    for (let i = 0; i < found.length; i++) {
      const e = found[i];
      const ep = e.object3D.position;
      const dx = ep.x - ox, dz = ep.z - oz;
      const d = Math.hypot(dx, dz);
      if (d > range + (e.radius ?? 0.4)) continue;

      // arc test vs dirY (with slop for fat targets at close range)
      if (d > 0.25) {
        const ang = Math.atan2(dx, dz);
        const slop = Math.atan2((e.radius ?? 0.4) * 0.7, Math.max(d, 0.5));
        if (Math.abs(normAngle(ang - dirY)) > halfArc + slop) continue;
      }

      // cheap LOS: terrain lip between origin and target chest blocks the swing
      if (opts.los !== false && d > 1.5 && terrain?.getHeight) {
        const midH = terrain.getHeight(ox + dx * 0.5, oz + dz * 0.5);
        const lineY = (oy + ep.y + 1.0) * 0.5;
        if (midH > lineY + 0.4) continue;
      }

      let kbVec = null;
      if (kb > 0 && d > 1e-4) {
        kbVec = new THREE.Vector3(dx / d * kb, 0, dz / d * kb); // event-frequency alloc
      }
      const point = new THREE.Vector3(
        ep.x - (d > 1e-4 ? (dx / d) * (e.radius ?? 0.4) * 0.6 : 0),
        ep.y + Math.min(1.15, (e.radius ?? 0.4) * 2.2 + 0.35),
        ep.z - (d > 1e-4 ? (dz / d) * (e.radius ?? 0.4) * 0.6 : 0),
      );
      const applied = applyDamage(e, {
        amount: damage,
        type: opts.type ?? 'physical',
        source,
        point,
        knockback: kbVec,
        status: opts.status,
        heavy: kb >= 5,
      });
      if (applied > 0) hits++;
    }
    return hits;
  }

  // ------------------------------------------------------------ status effects
  // spec: { type:'burn'|'bleed'|'chill'|'stun'|'poison', dur:s, dps?:n }
  function applyStatus(target, spec, source) {
    if (!target?.alive || !spec?.type || !(spec.dur > 0)) return;
    const t = nowMs();
    let list = statuses.get(target);
    if (!list) { list = []; statuses.set(target, list); }
    const until = t + spec.dur * 1000;
    let st = null;
    for (let i = 0; i < list.length; i++) {
      if (list[i].type === spec.type) { st = list[i]; break; }
    }
    if (st) { // refresh, never stack the same type
      st.until = Math.max(st.until, until);
      st.dps = Math.max(st.dps, spec.dps ?? 0);
      st.source = source ?? st.source;
    } else {
      list.push({ type: spec.type, until, dps: spec.dps ?? 0, source: source ?? null });
    }
    if (spec.type === 'chill') target.speedMult = 0.5;
    if (spec.type === 'stun') target.stunnedUntil = until;
  }

  function getStatuses(target) {
    return statuses.get(target) ?? null;
  }

  function clearStatuses(target) {
    const list = statuses.get(target);
    if (!list) return;
    if (target.speedMult !== undefined) target.speedMult = 1;
    statuses.delete(target);
  }

  function tickStatuses() {
    if (statuses.size === 0) return;
    const t = nowMs();
    const particles = Game.vfx?.particles;
    for (const [e, list] of statuses) {
      if (!e.alive) { clearStatuses(e); continue; }
      for (let i = list.length - 1; i >= 0; i--) {
        const st = list[i];
        if (t >= st.until) {
          list[i] = list[list.length - 1];
          list.pop();
          if (st.type === 'chill') {
            let other = false;
            for (let j = 0; j < list.length; j++) if (list[j].type === 'chill') { other = true; break; }
            if (!other && e.speedMult !== undefined) e.speedMult = 1;
          }
          continue;
        }
        if (st.dps > 0) {
          // tick damage rides the one damage path; no re-crit, source preserved
          applyDamage(e, {
            amount: st.dps * STATUS_TICK,
            type: DOT_TYPE[st.type] ?? 'physical',
            source: st.source,
            dot: true,
          });
          // dps ticks already get DAMAGE_DEALT-driven particles
        } else if (st.type === 'chill' && particles?.spawn) {
          _v.copy(e.object3D.position); _v.y += 0.6;
          particles.spawn('frostBurst', _v, { count: 2, scale: 0.35 });
        }
        if (!e.alive) break; // tick killed it
      }
      if (list.length === 0) statuses.delete(e);
    }
  }

  // ------------------------------------------------------------ in-combat tracking
  function scanAggro() {
    aggroNear = false;
    const pl = playerEntity();
    if (!pl?.alive || !pl.object3D) return;
    const pp = pl.object3D.position;
    const found = Game.entities?.query?.(pp.x, pp.z, AGGRO_RADIUS,
      (e) => side(e.faction) === 1);
    if (!found) return;
    for (let i = 0; i < found.length; i++) {
      const e = found[i];
      const st = e.state;
      if (e.aggroed === true || e.inCombat === true ||
          e.target === pl || e.threatTarget === pl ||
          st === 'chase' || st === 'strafe' || st === 'attack' ||
          st === 'recover' || st === 'investigate') {
        aggroNear = true;
        return;
      }
      const rec = threat.get(e); // recently fought it — still counts as engaged
      if (rec && nowMs() - rec.lastMs < COMBAT_LINGER_MS) { aggroNear = true; return; }
    }
  }

  function playerInCombat() {
    return aggroNear || nowMs() - lastPlayerCombatMs < COMBAT_LINGER_MS;
  }

  function ambientMoodHere() {
    const pl = playerEntity();
    let id = null;
    if (pl?.object3D) {
      const pp = pl.object3D.position;
      let region = Game.world?.terrain?.getRegionAt?.(pp.x, pp.z);
      if (region && typeof region === 'object') region = region.id;
      if (typeof region === 'string') id = region;
      else {
        const regs = Game.data?.WORLD?.regions;
        if (regs) {
          for (const r of regs) {
            if (dist2D(pp.x, pp.z, r.center[0], r.center[1]) <= r.radius) { id = r.id; break; }
          }
        }
      }
    }
    return id === 'village' ? 'village' : id === 'crypt' ? 'dungeon' : 'explore';
  }

  function updateCombatState() {
    const was = inCombat;
    inCombat = playerInCombat();
    if (inCombat === was) return;
    if (Game.state?.mode !== MODES.PLAYING) return; // never stomp title/death/boss music
    bus.emit(EVT.MUSIC_MOOD, { mood: inCombat ? 'combat' : ambientMoodHere() });
  }

  // ------------------------------------------------------------ module api
  return {
    name: 'combat',

    meleeStrike,
    applyDamage,
    applyStatus,
    getStatuses,
    playerInCombat,
    // transient invulnerability for abilities (player iframesUntil is a closure getter)
    grantIframes(target, ms) {
      if (!target || !(ms > 0)) return;
      const until = nowMs() + ms;
      const cur = extraIframes.get(target) ?? 0;
      if (until > cur) extraIframes.set(target, until);
    },
    getThreat(target) { return threat.get(target) ?? null; },

    init() {
      bus.on(EVT.ENTITY_DIED, (p) => {
        const e = p?.entity;
        if (!e) return;
        clearStatuses(e);
        extraIframes.delete(e);
        threat.delete(e);
      });
      bus.on(EVT.GAME_STARTED, () => {
        statuses.clear(); extraIframes.clear(); threat.clear();
        lastPlayerCombatMs = -1e9; aggroNear = false; inCombat = false;
      });
      bus.on(EVT.GAME_LOADED, () => {
        statuses.clear(); extraIframes.clear(); threat.clear();
        lastPlayerCombatMs = -1e9; aggroNear = false; inCombat = false;
      });

      Game.debug.killAll = () => {
        const pl = playerEntity();
        if (!pl?.object3D) return 0;
        const pp = pl.object3D.position;
        const found = Game.entities?.query?.(pp.x, pp.z, 30, (e) => side(e.faction) === 1) ?? [];
        let n = 0;
        for (const e of found) {
          if (applyDamage(e, { amount: 1e9, type: 'physical', source: pl, dot: true }) > 0) n++;
        }
        console.log(`[combat] killAll: ${n} hostile(s) slain`);
        return n;
      };
    },

    update(dt) {
      statusAcc += dt;
      while (statusAcc >= STATUS_TICK) {
        statusAcc -= STATUS_TICK;
        tickStatuses();
      }
      combatScanAcc += dt;
      if (combatScanAcc >= 0.5) {
        combatScanAcc = 0;
        scanAggro();
        updateCombatState();
      }
    },
  };
}
