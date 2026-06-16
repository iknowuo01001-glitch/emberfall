// entities/enemy.js — data-driven enemy AI: FSM, perception, pack/ranged/caster/wraith/boss scripts (owner: enemy-ai agent)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import {
  clamp, lerp, damp, dampAngle, angleTo, dist2D, resolveCollisions2D,
} from '../core/utils.js';
import { MODES } from '../core/gameState.js';

// ---------------------------------------------------------------- tuning
const LEASH_DIST = 38;
const OMNI_RANGE = 8;                         // smell/hearing radius (no FOV needed)
const FOV_COS = Math.cos((65 * Math.PI) / 180); // 130° vision cone
const TELEGRAPH = 0.45;                       // windup before the damage frame
const RECOVER = 0.6;
const CORPSE_TTL = 15, CORPSE_FADE_AT = 12;
const NAMEPLATE_DIST2 = 18 * 18;
const MAX_ATTACKERS = 2;                      // pack-slot tokens per target
const FLEE_DUR = 6;
const HIT_FLASH_MS = 110;
const KNOCKBACK_DECAY = 10;                   // ~1.2 m total drift over ~0.2 s at v≈6
const RIG_SLEEP_DIST2 = 120 * 120;            // beyond this skip rig animation
const SOFT_CAP = 52;                          // absolute safety on live enemies

// telegraph ring pool
const RING_COUNT = 12;

// nameplate anchor height by creature body (× def.scale)
const PLATE_H = {
  wolf: 1.25, boar: 1.1, bear: 2.45, skeleton: 2.1, wraith: 2.3,
  bogHorror: 1.95, hollowKing: 3.1, humanoid: 2.1,
};

// ---------------------------------------------------------------- temps (zero per-frame allocs)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _kb = new THREE.Vector3();
const _chest = new THREE.Vector3();

export function createEnemies(Game) {
  const list = [];                  // live + corpse enemy entities
  const tokens = new Map();         // target entity -> Set(enemy entity)
  const rings = [];                 // telegraph ring pool
  let ringsReady = false;
  let seq = 0;

  // player velocity estimate (for projectile lead)
  let pvx = 0, pvz = 0, prevPx = 0, prevPz = 0, prevPT = -1;

  const nowMs = () => performance.now();
  const terrainH = (x, z) => Game.world?.terrain?.getHeight?.(x, z) ?? 0;
  const playerEnt = () => Game.entities?.player ?? null;

  // ------------------------------------------------------------ pack tokens
  function acquireToken(target, e) {
    if (!target) return false;
    let set = tokens.get(target);
    if (!set) { set = new Set(); tokens.set(target, set); }
    if (set.has(e)) return true;
    if (set.size >= MAX_ATTACKERS) return false;
    set.add(e);
    return true;
  }
  function releaseToken(e) {
    const set = e._ai?.target ? tokens.get(e._ai.target) : null;
    if (set) {
      set.delete(e);
      if (set.size === 0) tokens.delete(e._ai.target);
    } else {
      // target may already be cleared — sweep (rare path, small maps)
      for (const [k, s] of tokens) { s.delete(e); if (s.size === 0) tokens.delete(k); }
    }
  }

  // ------------------------------------------------------------ telegraph rings
  function initRings() {
    const scene = Game.engine?.scene;
    if (!scene || ringsReady) return;
    for (let i = 0; i < RING_COUNT; i++) {
      const geo = new THREE.RingGeometry(0.82, 1.0, 36);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xd97a2b, transparent: true, opacity: 0, depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      rings.push({ mesh, mat, active: false, t: 0, dur: 1 });
    }
    ringsReady = true;
  }

  function showRing(x, z, radius, dur, color) {
    if (!ringsReady) initRings();
    let r = null;
    for (let i = 0; i < rings.length; i++) if (!rings[i].active) { r = rings[i]; break; }
    if (!r) return;
    r.active = true; r.t = 0; r.dur = Math.max(0.15, dur);
    r.mesh.position.set(x, terrainH(x, z) + 0.07, z);
    r.mesh.scale.setScalar(radius);
    r.mat.color.setHex(color ?? 0xd97a2b);
    r.mat.opacity = 0;
    r.mesh.visible = true;
  }

  function updateRings(dt) {
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      if (!r.active) continue;
      r.t += dt;
      const k = r.t / r.dur;
      if (k >= 1) { r.active = false; r.mesh.visible = false; r.mat.opacity = 0; continue; }
      // urgency pulse that quickens toward the strike
      r.mat.opacity = (0.32 + 0.42 * k) * (0.72 + 0.28 * Math.sin(r.t * (14 + 16 * k)));
    }
  }

  // ------------------------------------------------------------ nameplates
  function makePlate(def, level) {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    const spr = new THREE.Sprite(mat);
    spr.scale.set(1.55, 0.39, 1);
    spr.visible = false;
    spr.renderOrder = 4;
    const plate = { canvas, ctx, tex, mat, spr, lastFrac: -1, label: `${def.name}  ·  ${level}` };
    drawPlate(plate, 1);
    return plate;
  }

  function drawPlate(p, frac) {
    const { ctx, canvas } = p;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(14,11,8,0.78)';
    ctx.fillRect(8, 6, 240, 52);
    ctx.strokeStyle = 'rgba(74,59,34,0.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(9, 7, 238, 50);
    ctx.font = '600 21px Palatino, serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#d8cdb4';
    ctx.fillText(p.label, 128, 30, 226);
    // hp track + fill
    ctx.fillStyle = 'rgba(40,30,24,0.95)';
    ctx.fillRect(20, 40, 216, 9);
    ctx.fillStyle = '#8c1f1f';
    ctx.fillRect(20, 40, Math.max(0, Math.round(216 * frac)), 9);
    ctx.strokeStyle = 'rgba(200,162,74,0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(20.5, 40.5, 215, 8);
    p.tex.needsUpdate = true;
    p.lastFrac = frac;
  }

  // ------------------------------------------------------------ helpers
  function loseTarget(e) {
    releaseToken(e);
    e._ai.target = null;
  }

  // cheap terrain LOS for ranged attacks: sample 3 midpoints chest→chest
  function hasLOS(e, target) {
    const a = e.object3D.position, b = target.object3D.position;
    const ay = a.y + 1.2, by = b.y + 1.2;
    for (let i = 1; i <= 3; i++) {
      const f = i / 4;
      const x = a.x + (b.x - a.x) * f;
      const z = a.z + (b.z - a.z) * f;
      if (terrainH(x, z) > ay + (by - ay) * f + 0.5) return false;
    }
    return true;
  }

  function chestOf(e, out) {
    if (e.rig?.getChestWorld) return e.rig.getChestWorld(out);
    out.copy(e.object3D.position); out.y += 1.1;
    return out;
  }

  function refreshTint(e) {
    const s = e._ai;
    const t = nowMs();
    let want = null;
    if (t < s.hitFlashUntil) want = 0xffffff;
    else if (s.telegraphing) want = 0xff5533;
    if (want !== s.curTint) {
      s.curTint = want;
      try { e.rig?.setTint?.(want); } catch { /* rig owned by factory */ }
    }
  }

  function playSnd(e, name, vol = 1, pitch = 1) {
    if (!name) return;
    bus.emit(EVT.SFX, { name, pos: e.object3D.position, vol, pitch });
  }

  // humanoid rigs (characterMesh) lack a 'special' clip — use the heavy windup
  const flourishAnim = (e) => (e.def.body === 'humanoid' ? 'heavy' : 'special');

  // count nearby living packmates hunting the same target (throttled by caller)
  function packCount(e) {
    const s = e._ai;
    let n = 0;
    const p = e.object3D.position;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!o.alive || o.def.behavior !== 'pack') continue;
      if (o._ai.target !== s.target || !s.target) continue;
      const op = o.object3D.position;
      const dx = op.x - p.x, dz = op.z - p.z;
      if (dx * dx + dz * dz < 900) n++;
    }
    return n;
  }

  // steer + slide along terrain toward (tx,tz); returns remaining distance
  function moveToward(e, tx, tz, speed, dt, face = true) {
    const s = e._ai;
    const pos = e.object3D.position;
    const dx = tx - pos.x, dz = tz - pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4) {
      const sm = e.speedMult ?? 1;   // chill/frost slow
      s.vx = damp(s.vx, (dx / d) * speed * sm, 8, dt);
      s.vz = damp(s.vz, (dz / d) * speed * sm, 8, dt);
      pos.x += s.vx * dt;
      pos.z += s.vz * dt;
      if (face) s.wantYaw = Math.atan2(dx, dz);
    } else {
      s.vx = damp(s.vx, 0, 10, dt);
      s.vz = damp(s.vz, 0, 10, dt);
    }
    return d;
  }

  function brake(e, dt) {
    const s = e._ai;
    s.vx = damp(s.vx, 0, 12, dt);
    s.vz = damp(s.vz, 0, 12, dt);
  }

  // ------------------------------------------------------------ aggro / boss engage
  function aggroOn(e, target, silent = false) {
    const s = e._ai;
    if (!target || !target.alive || s.state === 'dead') return;
    const had = !!s.target;
    s.target = target;
    if (s.state === 'idle' || s.state === 'patrol' || s.state === 'return' || s.state === 'flee') {
      s.state = 'chase'; s.stateT = 0;
    }
    if (!had && !silent) playSnd(e, e.def.sounds?.aggro, 1, 0.92 + Math.random() * 0.16);
    if (e.def.boss && !s.bossEngaged) {
      s.bossEngaged = true;
      bus.emit(EVT.BOSS_ENGAGED, { entity: e, name: e.def.bossName ?? e.name });
      bus.emit(EVT.MUSIC_MOOD, { mood: 'boss' });
      playSnd(e, 'boss_roar', 1, e.def.finalBoss ? 0.8 : 1);
      if (s.state !== 'dead') {
        s.state = 'roar'; s.stateT = 0;
        e.rig?.playAnim?.(flourishAnim(e));
      }
    }
  }

  function bossReset(e) {
    const s = e._ai;
    if (s.bossEngaged) {
      s.bossEngaged = false;
      s.phaseIdx = 0;
      s.abilities.clear();
      s.stormAcc = 0;
      bus.emit(EVT.MUSIC_MOOD, { mood: 'explore' });
    }
  }

  function enterPhase(e, idx) {
    const s = e._ai;
    s.phaseIdx = idx;
    const ph = e.def.phases?.[idx];
    if (!ph) return;
    releaseToken(e);
    s.telegraphing = false; // cancel any windup the threshold interrupted
    s.struck = true;
    bus.emit(EVT.BOSS_PHASE, { entity: e, phase: idx + 1 });
    playSnd(e, 'boss_roar', 1, 0.9);
    if (ph.abilityUnlock) {
      s.abilities.add(ph.abilityUnlock);
      s.abilityCd = 1.2; // use the new trick soon
      if (ph.abilityUnlock === 'emberstorm') s.stormAcc = 5.5; // first storm ~1.5 s in
    }
    if (ph.addSpawn?.type && ph.addSpawn.count > 0) {
      const p = e.object3D.position;
      for (let i = 0; i < ph.addSpawn.count; i++) {
        const a = (i / ph.addSpawn.count) * Math.PI * 2 + Math.random();
        const add = api.spawn(ph.addSpawn.type, [p.x + Math.cos(a) * 3.5, p.z + Math.sin(a) * 3.5],
          Math.max(1, e.level - 1));
        if (add) {
          aggroOn(add, s.target ?? playerEnt(), true);
          Game.vfx?.particles?.spawn?.('shadowMist', add.object3D.position, { count: 10 });
        }
      }
    }
    // phase-transition flourish
    e.rig?.playAnim?.(e.def.id === 'hollowKing' ? 'phase' : flourishAnim(e));
    s.state = 'roar'; s.stateT = -0.4; // slightly longer pause on phase shifts
    brakeHard(e);
  }

  function brakeHard(e) { e._ai.vx = 0; e._ai.vz = 0; }

  // ------------------------------------------------------------ attacks
  function startAttack(e, anim, dur = TELEGRAPH + RECOVER) {
    const s = e._ai;
    s.state = 'attack'; s.stateT = 0; s.struck = false;
    s.attackAnim = anim;
    s.telegraphing = true;
    e.rig?.playAnim?.(anim);
    playSnd(e, e.def.sounds?.aggro, 0.85, 1.05);
    void dur;
  }

  function meleeStrike(e, dmgMult = 1, kbPower = 3, range0 = 0) {
    const s = e._ai;
    const def = e.def;
    const range = (range0 || def.attackRange) + 0.8;
    const dmg = e.dmg * dmgMult * (0.9 + Math.random() * 0.2);
    if (Game.combat?.meleeStrike) {
      Game.combat.meleeStrike({
        source: e, origin: chestOf(e, _v1), dirY: e._ai.yaw,
        range, arcDeg: 110, damage: dmg, type: 'physical', knockback: kbPower,
      });
      return;
    }
    // fallback: direct hit on the current target if in reach and roughly ahead
    const target = s.target;
    if (!target?.alive) return;
    const p = e.object3D.position, tp = target.object3D.position;
    const d = dist2D(p.x, p.z, tp.x, tp.z);
    if (d > range + (target.radius ?? 0.4)) return;
    if (d > 0.4) {
      const dot = ((tp.x - p.x) / d) * Math.sin(s.yaw) + ((tp.z - p.z) / d) * Math.cos(s.yaw);
      if (dot < 0.25) return;
    }
    _kb.set(tp.x - p.x, 0, tp.z - p.z);
    if (_kb.lengthSq() > 1e-6) _kb.normalize().multiplyScalar(kbPower * 1.6);
    target.takeDamage?.({
      amount: dmg, type: 'physical', source: e, crit: false, knockback: _kb,
    });
    playSnd(e, 'hit_flesh', 0.9, 1);
  }

  function fireProjectile(e, kind, speed, gravity, type, dmgMult = 1) {
    const s = e._ai;
    const target = s.target;
    if (!target?.alive) return;
    chestOf(e, _v1);
    chestOf(target, _v2);
    // lead the player by estimated travel time
    if (target === playerEnt()) {
      const tt = Math.min(1.2, _v1.distanceTo(_v2) / Math.max(1, speed));
      _v2.x += pvx * tt; _v2.z += pvz * tt;
    }
    _v2.sub(_v1);
    if (_v2.lengthSq() < 1e-6) return;
    _v2.normalize();
    if (Game.projectiles?.spawn) {
      Game.projectiles.spawn({
        kind, from: _v1.clone(), dir: _v2.clone(),
        dmg: e.dmg * dmgMult * (0.9 + Math.random() * 0.2),
        speed, gravity, source: e, type,
      });
      return;
    }
    // fallback: instant hit with LOS + range already validated by caller
    target.takeDamage?.({ amount: e.dmg * dmgMult, type, source: e, crit: false });
  }

  // ============================================================ spawn
  function spawn(enemyType, pos, level) {
    const def = Game.data?.ENEMIES?.[enemyType];
    if (!def) { console.warn('[enemies] unknown enemyType', enemyType); return null; }
    if (list.length >= SOFT_CAP && !def.boss) return null;

    const lvl = Math.max(1, Math.round(level ?? def.level ?? 1));
    const statK = Math.max(0.4, 1 + 0.08 * (lvl - (def.level ?? lvl)));

    let rig = null;
    try { rig = Game.factories?.creatureMesh?.build?.(def) ?? null; }
    catch (err) { console.error('[enemies] rig build failed', enemyType, err); }
    if (!rig?.group) rig = fallbackRig();

    const group = new THREE.Group();
    group.name = 'enemy_' + enemyType;
    group.add(rig.group);
    const x = pos?.[0] ?? 0, z = pos?.[1] ?? 0;
    group.position.set(x, terrainH(x, z), z);
    const yaw0 = Math.random() * Math.PI * 2;
    group.rotation.y = yaw0;

    const s = {
      state: 'idle', stateT: 0,
      homeX: x, homeZ: z,
      wanderX: x, wanderZ: z,
      pauseT: 0.5 + Math.random() * 2.5,
      target: null,
      thinkAcc: Math.random() * 0.15,
      packAcc: Math.random() * 0.5,
      packBoost: 1,
      flankSign: Math.random() < 0.5 ? -1 : 1,
      attackCd: def.attackCd * (0.4 + Math.random() * 0.5),
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      strafeFlipT: 1.5 + Math.random() * 1.5,
      altAttack: false,
      vx: 0, vz: 0, kbx: 0, kbz: 0,
      yaw: yaw0, wantYaw: yaw0,
      telegraphing: false, struck: false, attackAnim: 'attack1',
      hitFlashUntil: 0, curTint: null,
      fleeUsed: false,
      deadT: 0, fadeMats: null,
      // wraith
      phaseCd: (def.phaseCooldown ?? 0) * (0.3 + Math.random() * 0.6),
      phasedLeft: 0,
      // caster
      blinkCd: 0,
      // boar
      chargeCd: 0, chargeT: 0, chargeDX: 0, chargeDZ: 0, chargeHit: false,
      // boss
      bossEngaged: false, phaseIdx: 0, abilities: new Set(),
      abilityCd: 3, stormAcc: 0, stormState: 0, slamX: 0, slamZ: 0,
      storm: def.finalBoss ? [
        { x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 },
      ] : null,
      plate: null, plateShown: false,
    };

    const entity = {
      id: 'en_' + enemyType + '_' + (++seq),
      kind: 'enemy',
      enemyType,
      def,
      name: def.name,
      level: lvl,
      object3D: group,
      rig,
      radius: def.radius ?? 0.5,
      alive: true,
      faction: def.behavior === 'neutral' ? 'neutral' : 'hostile',
      maxHp: Math.round(def.hp * statK),
      hp: Math.round(def.hp * statK),
      dmg: def.dmg * statK,
      xpValue: Math.round(def.xp * Math.max(0.5, statK)),
      iframesUntil: 0,
      _ai: s,
      get inCombat() { return entity.alive && !!s.target; },
      update() {}, // driven by the module system update
      takeDamage(info) { damageEnemy(entity, info); },
      dispose() { removeEnemy(entity, true); },
    };

    if (!def.boss) {
      s.plate = makePlate(def, lvl);
      if (s.plate) {
        s.plate.spr.position.y = (PLATE_H[def.body] ?? 2.0) * (def.scale ?? 1) + 0.35;
        group.add(s.plate.spr);
      }
    }

    list.push(entity);
    Game.entities?.add?.(entity);
    rig.playAnim?.('idle');
    return entity;
  }

  function fallbackRig() {
    const g = new THREE.Group();
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 1.1, 0.6),
      new THREE.MeshStandardMaterial({ color: 0x5c6358, roughness: 0.9, flatShading: true }),
    );
    m.position.y = 0.55; m.castShadow = true;
    g.add(m);
    return {
      group: g, bones: {},
      update() {}, playAnim() { return 0; }, setMoveBlend() {}, setTint() {},
      getChestWorld(out) { out = out || _chest; out.copy(g.position); out.y += 1; return out; },
      dispose() {},
    };
  }

  // ------------------------------------------------------------ damage / death
  function damageEnemy(e, info) {
    if (!e.alive) return;
    const t = nowMs();
    if (t < e.iframesUntil) return;
    const amount = Math.max(0, Math.round(info?.amount ?? 0));
    e.hp = Math.max(0, e.hp - amount);
    const s = e._ai;
    s.hitFlashUntil = t + HIT_FLASH_MS;

    const kb = info?.knockback;
    if (kb && kb.isVector3) {
      const resist = e.def.boss ? 0.2 : 1;
      s.kbx = clamp(s.kbx + kb.x * resist, -7, 7);
      s.kbz = clamp(s.kbz + kb.z * resist, -7, 7);
    }

    const src = info?.source;
    if (src && src !== e && src.alive !== false) {
      if (e.faction === 'neutral') e.faction = 'hostile'; // the boar remembers
      // returning enemies only re-engage near home (prevents leash ping-pong)
      const dHome = dist2D(e.object3D.position.x, e.object3D.position.z, s.homeX, s.homeZ);
      if (s.state !== 'return' || dHome < LEASH_DIST * 0.75) aggroOn(e, src);
    }

    const busyStates = s.state === 'attack' || s.state === 'slam' || s.state === 'summon' ||
      s.state === 'charging' || s.state === 'roar';
    if (e.hp > 0 && !busyStates && amount > 0) e.rig?.playAnim?.('hit');

    // morale break
    if (e.hp > 0 && !e.def.boss && !s.fleeUsed &&
        e.def.body !== 'skeleton' && e.def.body !== 'wraith' &&
        e.hp < e.maxHp * 0.15) {
      s.fleeUsed = true;
      releaseToken(e);
      s.state = 'flee'; s.stateT = 0;
      s.telegraphing = false;
      playSnd(e, e.def.sounds?.aggro, 0.8, 1.3);
    }

    if (e.hp <= 0) die(e, src ?? null);
  }

  function die(e, killer) {
    if (!e.alive) return;
    const s = e._ai;
    e.alive = false;
    s.state = 'dead'; s.stateT = 0; s.deadT = 0;
    s.telegraphing = false;
    s.curTint = null;
    try { e.rig?.setTint?.(null); } catch { /* shared rig */ }
    releaseToken(e);
    tokens.delete(e); // in case others were attacking this enemy
    brakeHard(e);
    if (s.plate) { s.plate.spr.visible = false; s.plateShown = false; }

    e.rig?.playAnim?.('death');
    playSnd(e, e.def.sounds?.die, 1, 0.95 + Math.random() * 0.1);

    const isPlayerKill = killer && (killer.kind === 'player' || killer.faction === 'player');
    if (isPlayerKill) {
      const kills = Game.state?.player?.kills;
      if (kills) kills[e.enemyType] = (kills[e.enemyType] ?? 0) + 1;
      Game.systems?.progression?.grantXP?.(e.xpValue);
    }

    bus.emit(EVT.ENTITY_DIED, { entity: e, killer: killer ?? null });
    Game.systems?.loot?.dropFor?.(e);

    if (e.def.boss) {
      bus.emit(EVT.BOSS_DEFEATED, { entity: e, name: e.def.bossName ?? e.name });
      bus.emit(EVT.MUSIC_MOOD, { mood: 'explore' });
      if (e.def.id === 'hollowKing' && Game.state?.player?.flags) {
        Game.state.player.flags.fl_king_down = true;
      }
    }
  }

  function startCorpseFade(e) {
    const s = e._ai;
    s.fadeMats = [];
    e.rig?.group?.traverse?.((o) => {
      if (o.isMesh && o.material && !Array.isArray(o.material)) {
        const c = o.material.clone();
        c.transparent = true;
        c.depthWrite = false;
        c.userData.op0 = c.opacity ?? 1;
        o.material = c;
        s.fadeMats.push(c);
      }
    });
  }

  function removeEnemy(e, silent) {
    const i = list.indexOf(e);
    if (i >= 0) list.splice(i, 1);
    releaseToken(e);
    tokens.delete(e);
    e.alive = false;
    Game.entities?.remove?.(e);
    const s = e._ai;
    if (s.fadeMats) { for (const m of s.fadeMats) m.dispose?.(); s.fadeMats = null; }
    if (s.plate) {
      s.plate.mat.dispose?.();
      s.plate.tex.dispose?.();
      s.plate = null;
    }
    try { e.rig?.dispose?.(); } catch { /* factory owned */ }
    void silent;
  }

  // ============================================================ per-enemy update
  function updateEnemy(e, dt, t, frozen, player, px, pz) {
    const s = e._ai;
    const pos = e.object3D.position;

    // ---------- corpse ----------
    if (!e.alive) {
      s.deadT += dt;
      if (s.deadT < 3.2) e.rig?.update?.(dt, t);
      if (s.deadT >= CORPSE_FADE_AT && !s.fadeMats) startCorpseFade(e);
      if (s.fadeMats) {
        const k = clamp(1 - (s.deadT - CORPSE_FADE_AT) / (CORPSE_TTL - CORPSE_FADE_AT), 0, 1);
        for (let i = 0; i < s.fadeMats.length; i++) {
          const m = s.fadeMats[i];
          m.opacity = (m.userData.op0 ?? 1) * k;
        }
      }
      if (s.deadT >= CORPSE_TTL) removeEnemy(e, true);
      return;
    }

    const dP2 = (pos.x - px) * (pos.x - px) + (pos.z - pz) * (pos.z - pz);

    // knockback drift (terrain-clamped below with everything else)
    if (s.kbx !== 0 || s.kbz !== 0) {
      pos.x += s.kbx * dt; pos.z += s.kbz * dt;
      s.kbx = damp(s.kbx, 0, KNOCKBACK_DECAY, dt);
      s.kbz = damp(s.kbz, 0, KNOCKBACK_DECAY, dt);
      if (Math.abs(s.kbx) < 0.05) s.kbx = 0;
      if (Math.abs(s.kbz) < 0.05) s.kbz = 0;
    }

    // ---------- AI (frozen during dialogue; halted while stunned) ----------
    const stunned = nowMs() < (e.stunnedUntil ?? 0);
    if (!frozen && !stunned) {
      s.thinkAcc += dt;
      if (s.thinkAcc >= 0.15) { s.thinkAcc = 0; think(e, player, dP2); }
      act(e, dt, player);
    } else {
      if (stunned) {
        // cancel any in-flight windup so a perfect parry / War Cry stagger opens them up
        s.telegraphing = false; s.struck = true;
        if (s.state === 'attack' || s.state === 'strafe') { s.state = 'chase'; s.stateT = 0; }
      }
      brake(e, dt);
    }

    // integrate facing + ground + colliders
    pos.y = terrainH(pos.x, pos.z);
    if (Game.world?.colliders) resolveCollisions2D(pos, e.radius, Game.world.colliders);
    s.yaw = dampAngle(s.yaw, s.wantYaw, 10, dt);
    e.object3D.rotation.y = s.yaw;

    // locomotion blend
    const sp = Math.hypot(s.vx, s.vz);
    const norm = clamp(sp / Math.max(0.1, e.def.speed), 0, 1);
    e.rig?.setMoveBlend?.(norm, norm > 0.85);

    // rig animation (skip far offscreen)
    if (dP2 < RIG_SLEEP_DIST2) e.rig?.update?.(dt, t);

    refreshTint(e);
    updatePlate(e, dP2);
  }

  function updatePlate(e, dP2) {
    const s = e._ai;
    const p = s.plate;
    if (!p) return;
    const show = dP2 < NAMEPLATE_DIST2 && (s.target !== null || e.hp < e.maxHp);
    if (show !== s.plateShown) { s.plateShown = show; p.spr.visible = show; }
    if (!show) return;
    const frac = clamp(e.hp / e.maxHp, 0, 1);
    if (Math.abs(frac - p.lastFrac) > 0.008) drawPlate(p, frac);
  }

  // ---------- perception + transitions that only need ~7 Hz ----------
  function think(e, player, dP2) {
    const s = e._ai;
    const def = e.def;
    const pos = e.object3D.position;

    // validate target
    if (s.target && !s.target.alive) loseTarget(e);

    // acquire: sight only — range + 130° FOV, 8 m omnidirectional
    if (!s.target && player?.alive && e.faction === 'hostile' &&
        s.state !== 'return' && s.state !== 'dead') {
      const d = Math.sqrt(dP2);
      if (d <= def.aggro) {
        let seen = d <= OMNI_RANGE;
        if (!seen && d > 0.01) {
          const dot = ((player.object3D.position.x - pos.x) / d) * Math.sin(s.yaw) +
                      ((player.object3D.position.z - pos.z) / d) * Math.cos(s.yaw);
          seen = dot >= FOV_COS;
        }
        if (seen) aggroOn(e, player);
      }
    }

    // boar calms down when the player breaks away
    if (def.behavior === 'neutral' && s.target) {
      const tp = s.target.object3D.position;
      if (!s.target.alive || dist2D(pos.x, pos.z, tp.x, tp.z) > def.aggro * 2.2) {
        loseTarget(e);
        e.faction = 'neutral';
        s.state = 'return'; s.stateT = 0;
      }
    }

    // leash — applies to bosses too (full reset if the fight is abandoned).
    // Bosses get a much wider leash: an open-field boss (e.g. the Warden in its
    // monolith clearing) must not reset when the player sprint-kites ~40 m to
    // dodge a charge. 90 m stays well inside every boss arena.
    if (s.target && s.state !== 'return') {
      const dHome = dist2D(pos.x, pos.z, s.homeX, s.homeZ);
      const leash = def.boss ? 90 : LEASH_DIST;
      if (dHome > leash) {
        loseTarget(e);
        s.telegraphing = false;
        s.state = 'return'; s.stateT = 0;
        if (def.boss) bossReset(e);
      }
    }

    // pack census (cheap O(n), ~7 Hz, behind its own gate)
    if (def.behavior === 'pack' && s.target) {
      s.packAcc += 0.15;
      if (s.packAcc >= 0.5) {
        s.packAcc = 0;
        s.packBoost = packCount(e) >= 2 ? 1.2 : 1;
      }
    }

    // boss phase thresholds
    if (def.boss && s.bossEngaged && def.phases) {
      const frac = e.hp / e.maxHp;
      const next = s.phaseIdx + 1;
      if (def.phases[next] && frac <= def.phases[next].at) enterPhase(e, next);
    }
  }

  // ---------- per-frame state behavior ----------
  function act(e, dt, player) {
    const s = e._ai;
    const def = e.def;
    const pos = e.object3D.position;
    s.stateT += dt;
    s.attackCd -= dt;
    s.blinkCd -= dt;
    s.chargeCd -= dt;
    s.abilityCd -= dt;

    const target = s.target;
    const tp = target?.alive ? target.object3D.position : null;
    const dT = tp ? dist2D(pos.x, pos.z, tp.x, tp.z) : Infinity;

    switch (s.state) {
      case 'idle': {
        brake(e, dt);
        s.pauseT -= dt;
        if (s.pauseT <= 0) {
          const r = 6 + Math.random() * 6;
          const a = Math.random() * Math.PI * 2;
          s.wanderX = s.homeX + Math.cos(a) * r * Math.random();
          s.wanderZ = s.homeZ + Math.sin(a) * r * Math.random();
          s.state = 'patrol'; s.stateT = 0;
        }
        break;
      }

      case 'patrol': {
        const d = moveToward(e, s.wanderX, s.wanderZ, def.speed * 0.42, dt);
        if (d < 0.8 || s.stateT > 14) {
          s.state = 'idle'; s.stateT = 0;
          s.pauseT = 1.6 + Math.random() * 3.4;
          // sniff / howl / rattle, creature bodies only (humanoids just pause)
          if (e.def.body !== 'humanoid' && Math.random() < 0.12) e.rig?.playAnim?.('special');
        }
        break;
      }

      case 'return': {
        const d = moveToward(e, s.homeX, s.homeZ, def.speed * 0.9, dt);
        e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.3 * dt);
        if (d < 2) {
          e.hp = e.maxHp;
          s.state = 'idle'; s.stateT = 0; s.pauseT = 1 + Math.random() * 2;
          s.fleeUsed = false;
          if (def.behavior === 'neutral') e.faction = 'neutral';
        }
        break;
      }

      case 'flee': {
        if (!tp) { s.state = 'return'; s.stateT = 0; break; }
        // run from the threat
        const ax = pos.x + (pos.x - tp.x), az = pos.z + (pos.z - tp.z);
        moveToward(e, ax, az, def.speed * 1.05, dt);
        if (s.stateT >= FLEE_DUR) { s.state = 'chase'; s.stateT = 0; }
        break;
      }

      case 'roar': {
        brake(e, dt);
        if (tp) s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
        if (s.stateT >= 1.25) { s.state = 'chase'; s.stateT = 0; }
        break;
      }

      case 'chase': {
        if (!tp) { s.state = 'return'; s.stateT = 0; break; }
        if (behaviorChase(e, dt, target, dT)) break;
        break;
      }

      case 'strafe': {
        if (!tp) { releaseToken(e); s.state = 'return'; s.stateT = 0; break; }
        s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
        if (dT > def.attackRange + 2.6) {
          releaseToken(e);
          s.state = 'chase'; s.stateT = 0;
          break;
        }
        // circle: tangential + radial correction toward preferred ring
        s.strafeFlipT -= dt;
        if (s.strafeFlipT <= 0) {
          s.strafeFlipT = 1.6 + Math.random() * 1.8;
          if (Math.random() < 0.45) s.strafeDir *= -1;
        }
        const ideal = def.attackRange + 0.7;
        const ux = (tp.x - pos.x) / Math.max(dT, 1e-4), uz = (tp.z - pos.z) / Math.max(dT, 1e-4);
        const txp = tp.x - ux * ideal - uz * s.strafeDir * 2.2;
        const tzp = tp.z - uz * ideal + ux * s.strafeDir * 2.2;
        moveToward(e, txp, tzp, def.speed * 0.5, dt, false);

        // boss specials take priority over plain swings
        if (def.boss && bossAbilities(e, dT)) break;

        if (s.attackCd <= 0 && dT <= def.attackRange + 1.1 && acquireToken(target, e)) {
          s.altAttack = !s.altAttack;
          startAttack(e, s.altAttack ? 'attack2' : 'attack1');
        }
        break;
      }

      case 'attack': {
        // windup → strike → recover
        if (tp && !s.struck) s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
        brake(e, dt);
        if (!s.struck && s.stateT >= TELEGRAPH) {
          s.struck = true;
          s.telegraphing = false;
          const heavy = def.behavior === 'boss';
          if (def.behavior === 'ranged') {
            fireProjectile(e, def.projectile ?? 'arrow', 30, true, 'physical');
            playSnd(e, 'bow_release', 0.9, 1);
          } else if (def.behavior === 'caster') {
            fireProjectile(e, def.projectile ?? 'shadowbolt', 16, false, 'shadow');
            playSnd(e, 'shadow_cast', 0.9, 1);
          } else {
            meleeStrike(e, heavy ? 1.1 : 1, heavy ? 4.5 : 2.5);
          }
        }
        if (s.stateT >= TELEGRAPH + RECOVER) {
          releaseToken(e);
          s.attackCd = def.attackCd * (0.85 + Math.random() * 0.3);
          s.state = (def.behavior === 'ranged' || def.behavior === 'caster') ? 'chase' : 'strafe';
          s.stateT = 0;
        }
        break;
      }

      // ---- boar ----
      case 'charge_wind': {
        brake(e, dt);
        if (tp) s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
        if (s.stateT >= 0.5) {
          if (!tp) { s.state = 'return'; s.stateT = 0; break; }
          s.telegraphing = false;
          const d = Math.max(dT, 1e-4);
          s.chargeDX = (tp.x - pos.x) / d;
          s.chargeDZ = (tp.z - pos.z) / d;
          s.chargeT = Math.min(2.4, d / (def.speed * 2.1) + 0.45);
          s.chargeHit = false;
          s.state = 'charging'; s.stateT = 0;
        }
        break;
      }
      case 'charging': {
        const csm = e.speedMult ?? 1;   // chill/frost slow
        s.vx = s.chargeDX * def.speed * 2.1 * csm;
        s.vz = s.chargeDZ * def.speed * 2.1 * csm;
        pos.x += s.vx * dt; pos.z += s.vz * dt;
        s.wantYaw = Math.atan2(s.chargeDX, s.chargeDZ);
        if (!s.chargeHit && tp && dT < 1.5 + (target?.radius ?? 0.4)) {
          s.chargeHit = true;
          meleeStrike(e, 1.4, 6, 1.8);
        }
        if (s.stateT >= s.chargeT || s.chargeHit) {
          s.chargeCd = 5;
          s.state = 'strafe'; s.stateT = 0;
          brakeHard(e);
        }
        break;
      }

      // ---- wraith phase drift ----
      case 'phased': {
        s.phasedLeft -= dt;
        if (tp) {
          s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
          const ux = (tp.x - pos.x) / Math.max(dT, 1e-4), uz = (tp.z - pos.z) / Math.max(dT, 1e-4);
          // sideways drift closing slowly
          const txp = tp.x - ux * 1.6 - uz * s.strafeDir * 3.2;
          const tzp = tp.z - uz * 1.6 + ux * s.strafeDir * 3.2;
          moveToward(e, txp, tzp, def.speed * 1.15, dt, false);
        } else brake(e, dt);
        if (s.phasedLeft <= 0) {
          try { e.rig?.setPhased?.(false); } catch { /* rig */ }
          e.iframesUntil = 0;
          s.phaseCd = def.phaseCooldown ?? 7.5;
          // materialize right into a strike when possible
          if (tp && dT <= def.attackRange + 1.2 && acquireToken(s.target, e)) {
            s.altAttack = !s.altAttack;
            startAttack(e, s.altAttack ? 'attack2' : 'attack1');
          } else { s.state = 'chase'; s.stateT = 0; }
        }
        break;
      }

      // ---- boss specials ----
      case 'slam': {
        brake(e, dt);
        if (!s.struck && s.stateT >= 0.8) {
          s.struck = true;
          s.telegraphing = false;
          playSnd(e, 'boss_roar', 0.8, 1.25);
          bus.emit(EVT.CAMERA_SHAKE, { strength: 0.55, ms: 300 });
          Game.vfx?.particles?.spawn?.('dust', pos, { count: 26, scale: 1.4 });
          const pl = playerEnt();
          if (pl?.alive) {
            const d = dist2D(s.slamX, s.slamZ, pl.object3D.position.x, pl.object3D.position.z);
            if (d <= 4 + (pl.radius ?? 0.4)) {
              _kb.set(pl.object3D.position.x - s.slamX, 0, pl.object3D.position.z - s.slamZ);
              if (_kb.lengthSq() > 1e-6) _kb.normalize().multiplyScalar(8);
              else _kb.set(0, 0, 8);
              pl.takeDamage?.({ amount: e.dmg * 1.35, type: 'physical', source: e, knockback: _kb });
            }
          }
        }
        if (s.stateT >= 1.6) { s.state = 'strafe'; s.stateT = 0; }
        break;
      }

      case 'summon': {
        brake(e, dt);
        if (!s.struck && s.stateT >= 1.1) {
          s.struck = true;
          s.telegraphing = false;
          playSnd(e, 'wraith_moan', 1, 0.85);
          let adds = 0;
          for (let i = 0; i < list.length; i++) {
            if (list[i].alive && list[i].enemyType === 'wraith' && list[i]._ai.summonedBy === e.id) adds++;
          }
          for (let i = 0; i < 3 && adds < 5; i++, adds++) {
            const a = Math.random() * Math.PI * 2;
            const w = api.spawn('wraith', [pos.x + Math.cos(a) * 4, pos.z + Math.sin(a) * 4],
              Math.max(7, e.level - 3));
            if (w) {
              w._ai.summonedBy = e.id;
              aggroOn(w, s.target ?? playerEnt(), true);
              Game.vfx?.particles?.spawn?.('soulWisp', w.object3D.position, { count: 12 });
            }
          }
        }
        if (s.stateT >= 2.1) { s.state = 'strafe'; s.stateT = 0; }
        break;
      }

      case 'storm': {
        brake(e, dt);
        if (tp) s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
        if (!s.struck && s.stateT >= 1.0 && s.storm) {
          s.struck = true;
          const pl = playerEnt();
          for (let i = 0; i < s.storm.length; i++) {
            const c = s.storm[i];
            _v1.set(c.x, terrainH(c.x, c.z) + 0.5, c.z);
            Game.vfx?.particles?.spawn?.('fireball', _v1, { count: 16, scale: 1.2 });
            Game.vfx?.particles?.spawn?.('embers', _v1, { count: 10 });
            if (pl?.alive &&
                dist2D(c.x, c.z, pl.object3D.position.x, pl.object3D.position.z) <= 3 + (pl.radius ?? 0.4)) {
              pl.takeDamage?.({ amount: e.dmg * 0.8, type: 'fire', source: e });
            }
          }
          playSnd(e, 'fire_hit', 1, 0.8);
          bus.emit(EVT.CAMERA_SHAKE, { strength: 0.35, ms: 220 });
        }
        if (s.stateT >= 1.5) { s.state = 'strafe'; s.stateT = 0; }
        break;
      }

      default:
        s.state = 'idle';
        break;
    }

    // wraith phase trigger runs alongside chase/strafe
    if (def.behavior === 'wraith' && e.alive && s.target &&
        (s.state === 'chase' || s.state === 'strafe')) {
      s.phaseCd -= dt;
      if (s.phaseCd <= 0) {
        releaseToken(e);
        s.phasedLeft = def.phaseDuration ?? 2.2;
        e.iframesUntil = nowMs() + s.phasedLeft * 1000;
        try { e.rig?.setPhased?.(true); } catch { /* rig */ }
        s.telegraphing = false;
        s.state = 'phased'; s.stateT = 0;
        playSnd(e, 'wraith_moan', 0.8, 1.2);
      }
    }

    // hollow king ember storm cadence (phase 3)
    if (def.finalBoss && e.alive && s.bossEngaged && s.abilities.has('emberstorm') &&
        s.state !== 'storm' && s.state !== 'roar') {
      s.stormAcc += dt;
      if (s.stormAcc >= 7 && s.storm) {
        s.stormAcc = 0;
        const pl = playerEnt();
        for (let i = 0; i < s.storm.length; i++) {
          const c = s.storm[i];
          if (i < 2 && pl?.alive) {
            c.x = pl.object3D.position.x + (Math.random() * 2 - 1) * 2.5;
            c.z = pl.object3D.position.z + (Math.random() * 2 - 1) * 2.5;
          } else {
            const a = Math.random() * Math.PI * 2;
            const r = 3 + Math.random() * 9;
            c.x = pos.x + Math.cos(a) * r;
            c.z = pos.z + Math.sin(a) * r;
          }
          showRing(c.x, c.z, 3, 1.0, 0xd97a2b);
        }
        e.rig?.playAnim?.('emberstorm');
        playSnd(e, 'fire_cast', 1, 0.9);
        s.telegraphing = true;
        s.struck = false;
        s.state = 'storm'; s.stateT = 0;
      }
    }
  }

  // behavior-specific approach; returns true if it changed state
  function behaviorChase(e, dt, target, dT) {
    const s = e._ai;
    const def = e.def;
    const pos = e.object3D.position;
    const tp = target.object3D.position;

    switch (def.behavior) {
      case 'ranged': {
        // kite band 12–18 m, fire from standoff
        const lo = Math.max(def.minRange ?? 8, 12), hi = Math.min(def.attackRange, 18);
        if (dT < lo - 1) {
          // backpedal away while facing the target
          moveToward(e, pos.x + (pos.x - tp.x), pos.z + (pos.z - tp.z), def.speed * 0.95, dt, false);
          s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
        } else if (dT > hi) {
          moveToward(e, tp.x, tp.z, def.speed, dt);
        } else {
          brake(e, dt);
          s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
          if (s.attackCd <= 0 && hasLOS(e, target)) {
            startAttack(e, 'attack1'); // archer preset maps to bowDraw
            playSnd(e, 'bow_draw', 0.8, 1);
            return true;
          }
        }
        return false;
      }

      case 'caster': {
        // blink away when crowded
        if (dT < 4 && s.blinkCd <= 0) {
          s.blinkCd = 8;
          Game.vfx?.particles?.spawn?.('shadowMist', pos, { count: 14 });
          const d = Math.max(dT, 1e-4);
          const ux = (pos.x - tp.x) / d, uz = (pos.z - tp.z) / d;
          const lat = (Math.random() * 2 - 1) * 2.5;
          pos.x += ux * 6 - uz * lat;
          pos.z += uz * 6 + ux * lat;
          pos.y = terrainH(pos.x, pos.z);
          if (Game.world?.colliders) resolveCollisions2D(pos, e.radius, Game.world.colliders);
          brakeHard(e);
          Game.vfx?.particles?.spawn?.('shadowMist', pos, { count: 14 });
          playSnd(e, 'shadow_cast', 0.9, 1.2);
          return false;
        }
        const range = Math.min(def.attackRange, 14);
        if (dT > range) { moveToward(e, tp.x, tp.z, def.speed, dt); return false; }
        brake(e, dt);
        s.wantYaw = angleTo(pos.x, pos.z, tp.x, tp.z);
        if (s.attackCd <= 0 && hasLOS(e, target)) {
          startAttack(e, 'attack1'); // cultist preset maps to cast
          return true;
        }
        return false;
      }

      case 'neutral': {
        // provoked boar: charge from afar, gore up close
        if (dT > 5 && s.chargeCd <= 0) {
          s.telegraphing = true;
          s.struck = false;
          e.rig?.playAnim?.('charge');
          playSnd(e, def.sounds?.aggro, 1, 0.9);
          s.state = 'charge_wind'; s.stateT = 0;
          return true;
        }
        if (dT <= def.attackRange + 1.5) { s.state = 'strafe'; s.stateT = 0; return true; }
        moveToward(e, tp.x, tp.z, def.speed, dt);
        return false;
      }

      default: {
        // melee / pack / wraith / boss
        if (dT <= def.attackRange + 1.5) { s.state = 'strafe'; s.stateT = 0; return true; }
        let ax = tp.x, az = tp.z;
        if (def.behavior === 'pack' && dT > 5) {
          // flank: angle the approach to the target's side
          const ux = (tp.x - pos.x) / dT, uz = (tp.z - pos.z) / dT;
          const off = Math.min(dT * 0.42, 4) * s.flankSign;
          ax = tp.x - uz * off;
          az = tp.z + ux * off;
        }
        moveToward(e, ax, az, def.speed * (s.packBoost ?? 1), dt);
        return false;
      }
    }
  }

  // boss ability launcher; returns true if a special started
  function bossAbilities(e, dT) {
    const s = e._ai;
    if (s.abilityCd > 0) return false;
    const pos = e.object3D.position;

    if (s.abilities.has('slam') && dT <= 5.5) {
      s.abilityCd = 7;
      s.slamX = pos.x; s.slamZ = pos.z;
      showRing(pos.x, pos.z, 4, 0.8, 0xc23b2a);
      s.telegraphing = true;
      s.struck = false;
      e.rig?.playAnim?.('slam');
      playSnd(e, e.def.sounds?.aggro, 1, 0.8);
      s.state = 'slam'; s.stateT = 0;
      return true;
    }
    if (s.abilities.has('summon')) {
      s.abilityCd = 16;
      s.telegraphing = true;
      s.struck = false;
      e.rig?.playAnim?.('summon');
      s.state = 'summon'; s.stateT = 0;
      return true;
    }
    return false;
  }

  // ============================================================ module api
  const api = {
    name: 'enemies',

    spawn,
    count() {
      let n = 0;
      for (let i = 0; i < list.length; i++) if (list[i].alive) n++;
      return n;
    },
    get list() { return list; },

    removeAll() {
      for (let i = list.length - 1; i >= 0; i--) removeEnemy(list[i], true);
      tokens.clear();
      for (let i = 0; i < rings.length; i++) {
        rings[i].active = false;
        rings[i].mesh.visible = false;
      }
    },

    init() {
      initRings();
      // fresh world population on new game / load (spawner repopulates)
      bus.on(EVT.GAME_STARTED, () => api.removeAll());
      bus.on(EVT.GAME_LOADED, () => api.removeAll());
      bus.on(EVT.PLAYER_DIED, () => {
        // stand down: everyone disengages and walks home
        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          if (!e.alive) continue;
          const s = e._ai;
          if (s.target) {
            loseTarget(e);
            s.telegraphing = false;
            if (s.state !== 'dead') { s.state = 'return'; s.stateT = 0; }
            if (e.def.boss) bossReset(e);
          }
        }
      });
      Game.debug.killAllEnemies = () => {
        let n = 0;
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].alive) { die(list[i], playerEnt()); n++; }
        }
        return n;
      };
    },

    update(dt, t) {
      const player = playerEnt();
      const frozen = Game.state?.mode === MODES.DIALOGUE || !player?.alive;
      let px = 0, pz = 0;
      if (player) {
        px = player.object3D.position.x;
        pz = player.object3D.position.z;
        // velocity estimate for projectile lead (clamped so teleports don't spike)
        if (prevPT >= 0 && t > prevPT) {
          const inv = 1 / Math.max(1e-3, t - prevPT);
          pvx = clamp((px - prevPx) * inv, -10, 10);
          pvz = clamp((pz - prevPz) * inv, -10, 10);
        }
        prevPx = px; prevPz = pz; prevPT = t;
      }
      for (let i = list.length - 1; i >= 0; i--) {
        updateEnemy(list[i], dt, t, frozen, player, px, pz);
      }
      updateRings(dt);
    },
  };

  return api;
}
