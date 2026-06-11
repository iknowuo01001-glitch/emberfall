// entities/player.js — third-person player controller, shoulder camera, player entity (owner: player)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import {
  clamp, lerp, damp, dampAngle, angleTo, dist2D, resolveCollisions2D, mulberry32,
} from '../core/utils.js';
import { MODES } from '../core/gameState.js';

// ---------------------------------------------------------------- constants
const RADIUS = 0.38;
const ACCEL = 28, DECEL = 22;
const GRAVITY = 24;
const DODGE_DIST = 5.2, DODGE_DUR = 0.42;
const SLOPE_COS = Math.cos((50 * Math.PI) / 180); // ground normal.y below this => slide
const WADE_DEPTH = 0.5, WADE_MULT = 0.45, PUSH_DEPTH = 1.1;
const STRIDE_WALK = 1.75, STRIDE_SPRINT = 2.3;
const HEAVY_HOLD_MS = 400, HEAVY_HOLD_CAP_MS = 1400;
const BOW_MIN_DRAW = 0.35;
const CAST_MANA = 8;
const CHEST_H = 1.25, LOOK_H = 1.55;
const CAM_DIST = 4.6, CAM_MIN = 2.2, CAM_MAX = 7;
const SHOULDER_X = 0.55;
const PITCH_MIN = (-65 * Math.PI) / 180, PITCH_MAX = (72 * Math.PI) / 180;
const FOV_BASE = 55, FOV_SPRINT = 62;
const LOCK_RANGE = 25, LOCK_BREAK = 30, LOCK_FOV_COS = Math.cos((60 * Math.PI) / 180);
const INTERACT_RANGE = 2.8, INTERACT_FOV_COS = Math.cos((50 * Math.PI) / 180);

// melee reach per weapon type
const REACH = {
  dagger: { range: 1.9, arc: 70 },
  sword: { range: 2.3, arc: 95 },
  axe: { range: 2.3, arc: 95 },
  greatsword: { range: 2.9, arc: 140 },
};
const FIST = { range: 1.6, arc: 70 };
const MELEE_TYPES = new Set(['sword', 'axe', 'greatsword', 'dagger']);

// modes in which the player module may drive the engine camera
const CAM_MODES = new Set([
  MODES.PLAYING, MODES.DIALOGUE, MODES.PAUSED, MODES.INVENTORY, MODES.MAP,
  MODES.JOURNAL, MODES.SKILLS, MODES.SHOP, MODES.DEAD,
]);

const POI_LABEL = {
  shrine: 'Pray at Shrine', chest: 'Open Chest', well: 'Draw Water', signpost: 'Read Sign',
  monolith: 'Examine Monolith', gravestone: 'Read Marker', door: 'Open Door',
};

// ---------------------------------------------------- module-scope temps (zero per-frame allocs)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _move = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _rgt = new THREE.Vector3();
const _look = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _dlgPos = new THREE.Vector3();
const _dlgLook = new THREE.Vector3();
const _aimOut = new THREE.Vector3();
const _chest = new THREE.Vector3();

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function createPlayer(Game) {
  // ------------------------------------------------------------ closure state
  const group = new THREE.Group(); // feet-origin world anchor; rig group is a child
  group.name = 'player';
  let rig = null;
  let added = false;

  let yaw = 0;                 // rig facing
  const vel = new THREE.Vector3(); // horizontal velocity (y unused)
  const kbVel = new THREE.Vector3();
  let vy = 0, grounded = true;
  let wading = false;
  const lastShallow = { x: 0, z: 8 };
  let lastSplashMs = 0;

  // action state machine: none|charge|light|heavy|bowdraw|cast|dodge|hit|dead
  let action = 'none';
  let actionT = 0, actionDur = 0, strikeAt = 0, struck = false;
  let comboStep = 0, lastComboEndMs = -1e9, queuedAttack = false;
  let chargeStartMs = 0, heavyCommitted = false;
  const dodgeDir = new THREE.Vector3(0, 0, 1);
  let iframesUntil = 0;
  let godMode = false;

  let lockTarget = null;

  // timers / throttles
  let regionAcc = 99, interactAcc = 99, movedAcc = 99;
  let curRegionId = null;
  let focus = null, focusKey = '';
  let lastStaminaSpendMs = -1e9, lastCombatMs = -1e9, lastDamagedMs = -1e9;

  // locomotion anim bookkeeping
  let lastLoco = null;
  let stridePhase = 0;
  let moving = false, sprinting = false, sprintLocked = false;
  let speedNorm = 0;

  // camera
  let camYaw = Math.PI, camPitch = 0.22;
  let distTarget = CAM_DIST, dist = CAM_DIST, camCol = CAM_DIST;
  let fovCur = FOV_BASE;
  let bobAmp = 0;
  let shakeAmp = 0, shakeEnd = 0, shakeDur = 1;
  let dlgNpc = null, dlgBlend = 0;

  // ------------------------------------------------------------ small helpers
  const sp = () => Game.state.player;
  const BAL = () => Game.data.BALANCE;
  const now = () => performance.now();

  function maxHp() {
    const d = sp().derived;
    if (d && d.maxHp > 0) return d.maxHp;
    const f = BAL()?.derived?.maxHp;
    const a = sp().attributes;
    return f ? f.base + f.perVig * a.vig + f.perLevel * (sp().level - 1) : 100;
  }
  function maxStamina() {
    const d = sp().derived;
    if (d && d.maxStamina > 0) return d.maxStamina;
    const f = BAL()?.derived?.maxStamina;
    const a = sp().attributes;
    return f ? f.base + f.perAgi * a.agi + f.perVig * a.vig : 100;
  }
  function maxMana() {
    const d = sp().derived;
    if (d && d.maxMana > 0) return d.maxMana;
    const f = BAL()?.derived?.maxMana;
    return f ? f.base + f.perInt * sp().attributes.int : 50;
  }
  function meleeDmgMult() {
    const d = sp().derived;
    if (d && d.meleeDmgMult > 0) return d.meleeDmgMult;
    return 1 + sp().attributes.str * (BAL()?.derived?.meleeDmgMult?.perStr ?? 0.02);
  }
  function spellDmgMult() {
    const d = sp().derived;
    if (d && d.spellDmgMult > 0) return d.spellDmgMult;
    return 1 + sp().attributes.int * (BAL()?.derived?.spellDmgMult?.perInt ?? 0.025);
  }
  function baseSpeed() {
    const b = BAL();
    const base = b?.derived?.moveSpeed?.base ?? b?.moveSpeed?.base ?? 4.3;
    return base * (sp().derived?.moveSpeedMult || 1);
  }
  const sprintMult = () => BAL()?.derived?.moveSpeed?.sprintMult ?? 1.55;
  const cost = (k, dflt) => BAL()?.costs?.[k] ?? dflt;
  const cbt = (k, dflt) => BAL()?.combat?.[k] ?? dflt;

  function spendStamina(n) {
    sp().stamina = Math.max(0, sp().stamina - (godMode ? 0 : n));
    lastStaminaSpendMs = now();
  }
  function groundHeight(x, z) {
    return Game.world.terrain?.getHeight?.(x, z) ?? 0;
  }
  function curWeapon() {
    const w = sp().equipment?.weapon;
    const id = typeof w === 'string' ? w : w?.id;
    return (id && Game.data.ITEMS?.[id]) || null;
  }
  function weaponClass() {
    const w = curWeapon();
    if (!w) return 'fist';
    if (w.wtype === 'bow') return 'bow';
    if (w.wtype === 'staff') return 'staff';
    return MELEE_TYPES.has(w.wtype) ? 'melee' : 'fist';
  }

  // ------------------------------------------------------------ entity object
  const entity = {
    id: 'player',
    kind: 'player',
    object3D: group,
    radius: RADIUS,
    faction: 'player',
    alive: true,
    blocking: false,
    blockStartMs: 0,
    get iframesUntil() { return iframesUntil; },
    get hp() { return sp().hp; },
    set hp(v) { sp().hp = v; },
    get maxHp() { return maxHp(); },
    get level() { return sp().level; },
    get name() { return sp().name; },
    update() {}, // driven by the module system update
    takeDamage(info) {
      if (!entity.alive || godMode) return;
      const t = now();
      if (t < iframesUntil) return;
      const amount = Math.max(0, Math.round(info?.amount ?? 0));
      const wasBlocking = entity.blocking || info?.blocked;
      sp().hp = Math.max(0, sp().hp - amount);
      lastDamagedMs = t; lastCombatMs = t;
      bus.emit(EVT.PLAYER_DAMAGED, {
        amount, type: info?.type ?? 'physical', source: info?.source ?? null, hpAfter: sp().hp,
      });
      if (info?.knockback?.isVector3) {
        kbVel.x += info.knockback.x; kbVel.z += info.knockback.z;
      }
      if (wasBlocking) spendStamina(cost('blockHitStamina', 14));
      if (sp().hp <= 0) { die(info?.source ?? null); return; }
      // flinch only if not mid-attack/dodge
      if (action === 'none') {
        action = 'hit'; actionT = 0; actionDur = 0.3; struck = false;
        rig?.playAnim?.(wasBlocking ? 'blockHit' : 'hit');
      }
    },
    dispose() {
      if (added) { Game.entities?.remove?.(entity); added = false; }
      disposeRig();
    },
  };

  function die(killer) {
    entity.alive = false;
    entity.blocking = false;
    action = 'dead';
    lockTarget = null;
    vel.set(0, 0, 0);
    rig?.playAnim?.('death');
    bus.emit(EVT.PLAYER_DIED, { killer });
    Game.state.setMode(MODES.DEAD);
  }

  // ------------------------------------------------------------ rig lifecycle
  function disposeRig() {
    if (rig?.group) {
      group.remove(rig.group);
      rig.group.traverse((o) => {
        o.geometry?.dispose?.();
        const m = o.material;
        if (Array.isArray(m)) m.forEach((mm) => mm?.dispose?.());
        else m?.dispose?.();
      });
    }
    rig = null;
  }

  function buildFallbackRig() {
    const g = new THREE.Group();
    const cloth = new THREE.MeshStandardMaterial({ color: 0x5c6358, roughness: 0.9, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9a07e, roughness: 0.85, flatShading: true });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.85, 3, 8), cloth);
    body.position.y = 0.95; body.castShadow = true;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.32, 0.3), skin);
    head.position.y = 1.62; head.castShadow = true;
    g.add(body, head);
    return {
      group: g, bones: {},
      update() {}, playAnim() {}, setPose() {}, setMoveBlend() {}, equip() {}, setTint() {},
    };
  }

  function buildRig() {
    disposeRig();
    const p = sp();
    const cls = Game.data.CLASSES?.[p.clazz];
    const app = cls?.appearance;
    const pickRng = mulberry32(hashStr(`${p.name}|${p.clazz}`));
    const chosen = p.appearance || {};
    const pick = (arr, explicit) =>
      explicit ?? (arr?.length ? arr[Math.floor(pickRng() * arr.length)] : undefined);
    const opts = {
      kind: 'player',
      clazz: p.clazz,
      name: p.name,
      palette: {
        hair: pick(app?.hair, chosen.hair),
        skin: pick(app?.skin, chosen.skin),
        cloth: pick(app?.cloth, chosen.cloth),
      },
    };
    try { rig = Game.factories.characterMesh?.build?.(opts) ?? null; }
    catch (err) { console.error('[player] characterMesh.build failed:', err); rig = null; }
    if (!rig?.group) rig = buildFallbackRig();
    rig.group.position.set(0, 0, 0);
    group.add(rig.group);
    const eq = p.equipment || {};
    for (const slot of ['weapon', 'head', 'chest', 'legs', 'trinket']) {
      const it = eq[slot];
      const id = typeof it === 'string' ? it : it?.id;
      if (id) { try { rig.equip?.(slot, id); } catch { /* visual only */ } }
    }
    lastLoco = null;
  }

  function placeAt(x, z, keepYaw = true) {
    const pos = group.position;
    pos.set(x, groundHeight(x, z), z);
    vy = 0; grounded = true;
    vel.set(0, 0, 0); kbVel.set(0, 0, 0);
    lastShallow.x = x; lastShallow.z = z;
    if (!keepYaw) yaw = sp().rotY || 0;
    group.rotation.y = yaw;
    camYaw = yaw + Math.PI; // camera settles behind the player
    camCol = dist;
    syncPosToState();
    regionAcc = 99; interactAcc = 99; // re-evaluate immediately
  }

  function syncPosToState() {
    const p = sp(), pos = group.position;
    p.pos[0] = pos.x; p.pos[1] = pos.y; p.pos[2] = pos.z;
    p.rotY = yaw;
  }

  function spawnPlayer() {
    buildRig();
    const p = sp();
    entity.alive = true;
    action = 'none'; struck = false; queuedAttack = false;
    comboStep = 0; lockTarget = null; focus = null; focusKey = '';
    curRegionId = null;
    iframesUntil = 0;
    entity.blocking = false;
    if (p.hp <= 0) p.hp = maxHp();
    yaw = p.rotY || 0;
    if (!added) { Game.entities.add(entity); added = true; }
    placeAt(p.pos?.[0] ?? 0, p.pos?.[2] ?? 8);
    camPitch = 0.22; distTarget = CAM_DIST;
    rig?.playAnim?.('idle');
  }

  // ------------------------------------------------------------ aim / lockon
  function getChestWorld(out) {
    out = out || _chest;
    out.copy(group.position); out.y += CHEST_H;
    return out;
  }

  function getAimDir(out) {
    out = out || _aimOut;
    if (lockTarget?.alive) {
      const tp = lockTarget.object3D.position;
      out.set(tp.x, tp.y + Math.min(1.1, (lockTarget.radius ?? 0.4) * 2.4), tp.z);
      out.sub(getChestWorld(_v3)).normalize();
      return out;
    }
    const cam = Game.engine?.camera;
    if (cam) { out.set(0, 0, -1).applyQuaternion(cam.quaternion).normalize(); return out; }
    out.set(Math.sin(yaw), 0, Math.cos(yaw));
    return out;
  }

  function toggleLock() {
    if (lockTarget) { lockTarget = null; return; }
    const pos = group.position;
    // camera-forward horizontal
    getAimDir(_v1); _v1.y = 0;
    if (_v1.lengthSq() < 1e-6) _v1.set(Math.sin(yaw), 0, Math.cos(yaw));
    _v1.normalize();
    let best = null, bestD = LOCK_RANGE;
    const list = Game.entities?.list || [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive || e === entity) continue;
      if (e.faction !== 'hostile' && e.kind !== 'enemy') continue;
      const ep = e.object3D.position;
      const dx = ep.x - pos.x, dz = ep.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > bestD || d < 0.01) continue;
      const dot = (dx / d) * _v1.x + (dz / d) * _v1.z;
      if (dot < LOCK_FOV_COS) continue; // outside front 120°
      best = e; bestD = d;
    }
    lockTarget = best;
  }

  // ------------------------------------------------------------ attacks
  function startDodge() {
    if (sp().stamina < cost('dodgeStamina', 20)) return;
    spendStamina(cost('dodgeStamina', 20));
    // dodge along move input, default backward
    if (readMoveDir(_move)) dodgeDir.copy(_move);
    else dodgeDir.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    dodgeDir.y = 0; dodgeDir.normalize();
    action = 'dodge'; actionT = 0; actionDur = DODGE_DUR;
    iframesUntil = now() + cbt('iframesDodgeMs', 400);
    entity.blocking = false;
    rig?.playAnim?.('dodge');
    bus.emit(EVT.DODGED, {});
  }

  function faceForAttack() {
    if (lockTarget?.alive) {
      const tp = lockTarget.object3D.position;
      yaw = angleTo(group.position.x, group.position.z, tp.x, tp.z);
    } else if (readMoveDir(_move)) {
      yaw = Math.atan2(_move.x, _move.z);
    } else {
      yaw = camYaw + Math.PI;
    }
    group.rotation.y = yaw;
  }

  function startLight() {
    const w = curWeapon();
    if (sp().stamina < cost('attackStamina', 12)) return;
    const t = now();
    if (t - lastComboEndMs <= cbt('comboWindowMs', 900) && comboStep < 2) comboStep++;
    else comboStep = 0;
    spendStamina(cost('attackStamina', 12));
    faceForAttack();
    const speed = w?.speed || 1;
    action = 'light'; actionT = 0; struck = false; queuedAttack = false;
    actionDur = 0.52 / speed;
    strikeAt = actionDur * 0.45;
    rig?.playAnim?.('attack' + (comboStep + 1));
    bus.emit(EVT.MELEE_SWING, { source: entity, kind: 'light' });
  }

  function startHeavyStrike() {
    const w = curWeapon();
    spendStamina(cost('heavyStamina', 25));
    faceForAttack();
    const speed = w?.speed || 1;
    action = 'heavy'; actionT = 0; struck = false;
    actionDur = 0.5 / speed;
    strikeAt = 0.14 / speed;
    bus.emit(EVT.MELEE_SWING, { source: entity, kind: 'heavy' });
  }

  function doMeleeStrike(heavy) {
    const w = curWeapon();
    const reach = w ? (REACH[w.wtype] || FIST) : FIST;
    const dmgBase = (w?.dmg ?? 5) * meleeDmgMult();
    const bonus = cbt('comboBonus', [1, 1.05, 1.15])[heavy ? 0 : comboStep] ?? 1;
    const damage = dmgBase * bonus * (heavy ? cbt('heavyMult', 1.9) : 1);
    lastCombatMs = now();
    // small forward lunge for feel
    vel.x += Math.sin(yaw) * (heavy ? 3 : 2);
    vel.z += Math.cos(yaw) * (heavy ? 3 : 2);
    Game.combat?.meleeStrike?.({
      source: entity,
      origin: getChestWorld(_v1),
      dirY: yaw,
      range: reach.range,
      arcDeg: reach.arc,
      damage,
      type: 'physical',
      knockback: heavy ? 6 : 2.5,
      status: w?.status,
    });
  }

  function fireArrow() {
    if (sp().stamina < cost('attackStamina', 12)) return;
    const w = curWeapon();
    spendStamina(cost('attackStamina', 12));
    lastCombatMs = now();
    const d = sp().derived;
    const mult = (d && d.rangedDmgMult > 0) ? d.rangedDmgMult : 1 + sp().attributes.agi * 0.02;
    const dir = getAimDir(_v2).clone();
    const from = getChestWorld(_v1).clone().addScaledVector(dir, 0.4);
    Game.projectiles?.spawn?.({
      kind: 'arrow', from, dir,
      dmg: (w?.dmg ?? 10) * mult,
      speed: 38, gravity: true,
      source: entity, type: 'physical',
    });
    bus.emit(EVT.SFX, { name: 'bow_release', pos: group.position });
  }

  function startCast() {
    if (sp().mana < CAST_MANA) return;
    sp().mana -= CAST_MANA;
    faceForAttack();
    const w = curWeapon();
    action = 'cast'; actionT = 0; struck = false;
    actionDur = 0.48 / (w?.speed || 1);
    strikeAt = actionDur * 0.55;
    rig?.playAnim?.('cast');
  }

  function fireBolt() {
    const w = curWeapon();
    lastCombatMs = now();
    const dir = getAimDir(_v2).clone();
    const from = getChestWorld(_v1).clone().addScaledVector(dir, 0.4);
    Game.projectiles?.spawn?.({
      kind: 'magicbolt', from, dir,
      dmg: (w?.dmg ?? 8) * spellDmgMult(),
      speed: 26, gravity: false,
      source: entity, type: 'magic',
    });
    bus.emit(EVT.SFX, { name: 'cast', pos: group.position });
  }

  function endAction() {
    action = 'none'; actionT = 0; struck = false;
    lastLoco = null; // force locomotion anim refresh
  }

  function advanceAction(dt) {
    const ip = Game.input;
    const t = now();
    switch (action) {
      case 'dodge':
        actionT += dt;
        if (actionT >= actionDur) endAction();
        break;
      case 'charge': {
        const held = t - chargeStartMs;
        const released = !ip?.isDown('attack');
        if (!heavyCommitted && held >= HEAVY_HOLD_MS && sp().stamina >= cost('heavyStamina', 25)) {
          heavyCommitted = true;
          rig?.playAnim?.('heavy');
        }
        if (released) {
          if (heavyCommitted) startHeavyStrike();
          else { endAction(); startLight(); }
        } else if (heavyCommitted && held >= HEAVY_HOLD_CAP_MS) {
          startHeavyStrike();
        }
        break;
      }
      case 'light':
        actionT += dt;
        if (!struck && actionT >= strikeAt) { struck = true; doMeleeStrike(false); }
        if (actionT >= actionDur) {
          lastComboEndMs = t;
          const wantNext = queuedAttack && comboStep < 2 &&
            sp().stamina >= cost('attackStamina', 12);
          endAction();
          if (wantNext) startLight();
        }
        break;
      case 'heavy':
        actionT += dt;
        if (!struck && actionT >= strikeAt) { struck = true; doMeleeStrike(true); }
        if (actionT >= actionDur) { lastComboEndMs = t; comboStep = 0; endAction(); }
        break;
      case 'bowdraw': {
        if (!ip?.isDown('attack')) {
          const drawn = (t - chargeStartMs) / 1000;
          if (drawn >= BOW_MIN_DRAW) fireArrow();
          endAction();
        }
        break;
      }
      case 'cast':
        actionT += dt;
        if (!struck && actionT >= strikeAt) { struck = true; fireBolt(); }
        if (actionT >= actionDur) endAction();
        break;
      case 'hit':
        actionT += dt;
        if (actionT >= actionDur) endAction();
        break;
      default: break;
    }
  }

  // ------------------------------------------------------------ input actions
  function updateActions(dt) {
    const ip = Game.input;
    advanceAction(dt);
    if (!ip?.pointerLocked || !entity.alive) { updateBlocking(ip); return; }

    // queue combo follow-up while a light swing recovers
    if (action === 'light' && ip.pressed('attack') && actionT > actionDur * 0.4) {
      queuedAttack = true;
    }

    // dodge has priority over attacks: it may also cancel an uncommitted
    // charge or the recovery tail of a swing/cast that already struck
    if (ip.pressed('dodge') &&
        (action === 'none' ||
         (action === 'charge' && !heavyCommitted) ||
         ((action === 'light' || action === 'cast') && struck))) {
      startDodge();
    }

    if (action === 'none') {
      if (ip.pressed('attack') && !entity.blocking) {
        const wc = weaponClass();
        if (wc === 'bow') {
          action = 'bowdraw'; actionT = 0; chargeStartMs = now();
          rig?.playAnim?.('bowDraw');
          bus.emit(EVT.SFX, { name: 'bow_draw', pos: group.position });
        } else if (wc === 'staff') {
          startCast();
        } else {
          action = 'charge'; actionT = 0; chargeStartMs = now(); heavyCommitted = false;
        }
      }
      // abilities 1-4
      const ab = sp().abilities;
      for (let i = 0; i < 4; i++) {
        if (ip.pressed('ability' + (i + 1)) && ab?.[i]) Game.abilities?.cast?.(ab[i]);
      }
      if (ip.pressed('quickheal')) Game.systems.inventory?.quickHeal?.();
      if (ip.pressed('interact') && focus) doInteract();
    }

    if (ip.pressed('lockon')) toggleLock();
    updateBlocking(ip);

    // lock target validity
    if (lockTarget) {
      const tp = lockTarget.object3D?.position;
      if (!lockTarget.alive || !tp ||
          dist2D(group.position.x, group.position.z, tp.x, tp.z) > LOCK_BREAK) {
        lockTarget = null;
      }
    }
  }

  function updateBlocking(ip) {
    const want = !!ip?.pointerLocked && entity.alive && action === 'none' &&
      Game.state.mode === MODES.PLAYING && ip.isDown('block');
    if (want && !entity.blocking) {
      entity.blocking = true;
      entity.blockStartMs = now();
      rig?.playAnim?.('block');
      lastLoco = 'block';
    } else if (!want && entity.blocking) {
      entity.blocking = false;
      lastLoco = null;
    }
  }

  function findPoiById(id) {
    const pois = Game.data.WORLD?.pois;
    if (!Array.isArray(pois)) return null;
    for (const poi of pois) if (poi.id === id) return poi;
    return null;
  }

  function doInteract() {
    const f = focus;
    if (!f) return;
    if (f.kind === 'npc') {
      const id = f.ref.npcId ?? f.id;
      Game.systems.dialogue?.start?.(id);
    } else if (f.kind === 'poi') {
      const type = f.ref.type ?? f.ref.data?.type;
      bus.emit(EVT.POI_USED, { poiId: f.id, type });
      if (type === 'shrine') bus.emit(EVT.SFX, { name: 'shrine', pos: group.position });
      // gate-style POIs carry a teleport destination (e.g. the Hollow Stair)
      const tp = f.ref.teleportTo ?? f.ref.data?.teleportTo ?? findPoiById(f.id)?.teleportTo;
      if (Array.isArray(tp) && tp.length >= 2) teleportTo(tp[0], tp[1], { sfx: 'shrine' });
    } else if (f.kind === 'loot') {
      Game.systems.loot?.open?.(f.ref.bag ?? f.ref);
    }
    interactAcc = 99; // rescan next frame
  }

  // ------------------------------------------------------------ movement
  // writes normalized camera-relative input into out; returns true if any input
  function readMoveDir(out) {
    const ip = Game.input;
    out.set(0, 0, 0);
    if (!ip?.pointerLocked || Game.state.mode !== MODES.PLAYING) return false;
    const f = (ip.isDown('forward') ? 1 : 0) - (ip.isDown('back') ? 1 : 0);
    const r = (ip.isDown('right') ? 1 : 0) - (ip.isDown('left') ? 1 : 0);
    if (!f && !r) return false;
    _fwd.set(-Math.sin(camYaw), 0, -Math.cos(camYaw));
    _rgt.set(Math.cos(camYaw), 0, -Math.sin(camYaw));
    out.addScaledVector(_fwd, f).addScaledVector(_rgt, r);
    if (out.lengthSq() > 1e-6) out.normalize();
    return true;
  }

  function updateMovement(dt) {
    const pos = group.position;
    const t = now();
    const hasInput = readMoveDir(_move);

    // sprint gating
    const wantSprint = Game.input?.isDown('sprint') && hasInput && action === 'none' &&
      !entity.blocking && !wading;
    if (sprintLocked && sp().stamina >= 20) sprintLocked = false;
    sprinting = wantSprint && !sprintLocked && sp().stamina > 5;
    if (sprinting) {
      spendStamina(cost('sprintPerSec', 11) * dt);
      if (sp().stamina <= 5) sprintLocked = true;
    }

    // movement multiplier by action
    let mult = 1;
    if (action === 'bowdraw') mult = 0.6;
    else if (action === 'charge') mult = 0.5;
    else if (action === 'light' || action === 'heavy' || action === 'cast') mult = 0.12;
    else if (action === 'hit') mult = 0.35;
    if (entity.blocking) mult = Math.min(mult, 0.5);
    if (wading) mult *= WADE_MULT;

    const speed = baseSpeed() * mult * (sprinting ? sprintMult() : 1);

    if (action === 'dodge') {
      const ds = DODGE_DIST / DODGE_DUR;
      vel.x = dodgeDir.x * ds; vel.z = dodgeDir.z * ds;
    } else {
      // accelerate toward target velocity
      _v1.set(_move.x * speed, 0, _move.z * speed);
      _v2.set(_v1.x - vel.x, 0, _v1.z - vel.z);
      const dl = _v2.length();
      const rate = (hasInput && mult > 0.01 ? ACCEL : DECEL) * dt;
      if (dl <= rate || dl < 1e-5) { vel.x = _v1.x; vel.z = _v1.z; }
      else { vel.x += (_v2.x / dl) * rate; vel.z += (_v2.z / dl) * rate; }
    }

    pos.x += (vel.x + kbVel.x) * dt;
    pos.z += (vel.z + kbVel.z) * dt;
    kbVel.x = damp(kbVel.x, 0, 5, dt);
    kbVel.z = damp(kbVel.z, 0, 5, dt);

    // gravity + ground snap
    let ground = groundHeight(pos.x, pos.z);
    vy -= GRAVITY * dt;
    pos.y += vy * dt;
    if (pos.y <= ground) { pos.y = ground; vy = 0; grounded = true; }
    else if (grounded && pos.y - ground < 0.5) { pos.y = ground; vy = 0; }
    else grounded = pos.y - ground < 0.02;

    // steep slope slide
    if (grounded) {
      const n = Game.world.terrain?.getNormal?.(pos.x, pos.z, _v3);
      if (n && n.y < SLOPE_COS) {
        const k = 7 * (1 - n.y) * dt;
        pos.x += n.x * k * 60 * dt;
        pos.z += n.z * k * 60 * dt;
        pos.y = groundHeight(pos.x, pos.z);
      }
    }

    // water wading / pushback (water plane at y = 0)
    const wasWading = wading;
    const depth = ground < 0 ? -ground : 0;
    wading = grounded && depth > WADE_DEPTH;
    if (wading && !wasWading && t - lastSplashMs > 600) {
      lastSplashMs = t;
      bus.emit(EVT.SFX, { name: 'splash', pos: pos });
      Game.vfx.particles?.spawn?.('rainSplash', pos, { count: 10 });
    }
    if (grounded && depth <= 1.0) { lastShallow.x = pos.x; lastShallow.z = pos.z; }
    if (depth > PUSH_DEPTH) {
      _v1.set(lastShallow.x - pos.x, 0, lastShallow.z - pos.z);
      const dl = _v1.length();
      if (dl > 0.01) {
        const step = Math.min(dl, 8 * dt);
        pos.x += (_v1.x / dl) * step;
        pos.z += (_v1.z / dl) * step;
        pos.y = groundHeight(pos.x, pos.z);
      } else { pos.x = lastShallow.x; pos.z = lastShallow.z; }
      if (t - lastSplashMs > 900) {
        lastSplashMs = t;
        bus.emit(EVT.SFX, { name: 'splash', pos: pos });
        Game.vfx.particles?.spawn?.('rainSplash', pos, { count: 6 });
      }
    }

    // static collider push-out
    if (Game.world.colliders) resolveCollisions2D(pos, RADIUS, Game.world.colliders);

    // facing
    const hSpeed = Math.hypot(vel.x, vel.z);
    moving = hSpeed > 0.25;
    speedNorm = clamp(hSpeed / (baseSpeed() * sprintMult()), 0, 1);
    let targetYaw = yaw;
    if (action === 'dodge') targetYaw = Math.atan2(dodgeDir.x, dodgeDir.z);
    else if (action === 'bowdraw' || action === 'cast' || action === 'charge') targetYaw = camYaw + Math.PI;
    else if (lockTarget?.alive) {
      const tp = lockTarget.object3D.position;
      targetYaw = angleTo(pos.x, pos.z, tp.x, tp.z); // strafe-face while locked
    } else if (moving && hasInput) targetYaw = Math.atan2(_move.x, _move.z);
    yaw = dampAngle(yaw, targetYaw, 12, dt);
    group.rotation.y = yaw;

    // stride: footsteps + bob phase
    if (grounded && moving && action !== 'dodge') {
      const stride = sprinting ? STRIDE_SPRINT : STRIDE_WALK;
      stridePhase += (hSpeed * dt) / stride;
      if (stridePhase >= 1) {
        stridePhase -= 1;
        emitFootstep(pos);
      }
    } else {
      stridePhase = damp(stridePhase, 0, 8, dt);
    }

    // locomotion anim
    if (action === 'none' && !entity.blocking) {
      if (rig?.setMoveBlend) rig.setMoveBlend(speedNorm, sprinting);
      const name = !moving ? 'idle' : sprinting ? 'sprint' : speedNorm < 0.45 ? 'walk' : 'run';
      if (name !== lastLoco) { lastLoco = name; if (!rig?.setMoveBlend) rig?.playAnim?.(name); }
    }
  }

  function emitFootstep(pos) {
    let surface = 'grass';
    if (wading) surface = 'water';
    else {
      const ter = Game.world.terrain;
      const road = ter?.getRoadFactor?.(pos.x, pos.z) ?? 0;
      const biome = ter?.getBiome?.(pos.x, pos.z)?.id ?? 'meadow';
      if (road > 0.5 || biome === 'ruins' || biome === 'crypt') surface = 'stone';
      else if (biome === 'meadow' || biome === 'lake') surface = 'grass';
      else surface = 'dirt';
    }
    bus.emit(EVT.SFX, {
      name: 'foot_' + surface, pos: pos, vol: sprinting ? 0.9 : 0.6,
    });
  }

  // ------------------------------------------------------------ stats regen
  function updateStats(dt) {
    const p = sp();
    const t = now();
    if (t - lastStaminaSpendMs > (BAL()?.regen?.staminaDelay ?? 0.8) * 1000) {
      p.stamina = Math.min(maxStamina(), p.stamina + (BAL()?.regen?.staminaPerSec ?? 18) * dt);
    }
    p.mana = Math.min(maxMana(), p.mana + (BAL()?.regen?.manaPerSec ?? 3) * dt);
    if (t - Math.max(lastCombatMs, lastDamagedMs) > 6000 && p.hp > 0) {
      p.hp = Math.min(maxHp(), p.hp + (BAL()?.regen?.hpOutOfCombatPerSec ?? 2.5) * dt);
    }
    if (godMode) { p.hp = maxHp(); p.stamina = maxStamina(); p.mana = maxMana(); }
  }

  // ------------------------------------------------------------ throttled checks
  function updateTimers(dt) {
    regionAcc += dt; interactAcc += dt; movedAcc += dt;
    if (regionAcc >= 0.5) { regionAcc = 0; checkRegion(); }
    if (interactAcc >= 0.25) { interactAcc = 0; scanInteract(); }
    if (movedAcc >= 0.2) {
      movedAcc = 0;
      syncPosToState();
      bus.emit(EVT.PLAYER_MOVED, {
        x: group.position.x, z: group.position.z, moving, sprinting,
      });
    }
  }

  function findRegionById(id) {
    const regions = Game.data.WORLD?.regions;
    if (!regions) return null;
    for (const r of regions) if (r.id === id) return r;
    return null;
  }

  function checkRegion() {
    const pos = group.position;
    let region = Game.world.terrain?.getRegionAt?.(pos.x, pos.z);
    if (typeof region === 'string') region = findRegionById(region);
    if (!region) {
      const regions = Game.data.WORLD?.regions;
      if (regions) {
        for (const r of regions) {
          if (dist2D(pos.x, pos.z, r.center[0], r.center[1]) <= r.radius) { region = r; break; }
        }
        if (!region) region = regions[regions.length - 1];
      }
    }
    if (!region || region.id === curRegionId) return;
    curRegionId = region.id;
    bus.emit(EVT.REGION_ENTERED, { regionId: region.id, name: region.name ?? region.id });
    const disc = sp().discovered;
    if (!disc.includes(region.id)) {
      disc.push(region.id);
      Game.systems.progression?.grantXP?.(region.discoverXP ?? 25);
    }
  }

  // interactable position from any sibling shape: {pos:[x,z]}, {pos:[x,y,z]},
  // {pos:Vector3}, or flat {x, z} (structures registers the latter)
  function candPos(item, out) {
    const p = item.pos ?? item.position;
    if (Array.isArray(p)) { out.set(p[0], 0, p.length > 2 ? p[2] : p[1]); return true; }
    if (p && typeof p === 'object') { out.set(p.x ?? 0, 0, p.z ?? 0); return true; }
    if (typeof item.x === 'number' && typeof item.z === 'number') {
      out.set(item.x, 0, item.z);
      return true;
    }
    return false;
  }

  function scanInteract() {
    const pos = group.position;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let best = null, bestD = Infinity;

    const consider = (kind, ref, id, label, x, z, extraR = 0) => {
      const d = dist2D(pos.x, pos.z, x, z);
      if (d > INTERACT_RANGE + extraR || d >= bestD) return;
      if (d > 0.6) { // facing 100° check (skip when standing on top of it)
        const dot = ((x - pos.x) / d) * fx + ((z - pos.z) / d) * fz;
        if (dot < INTERACT_FOV_COS) return;
      }
      best = { kind, ref, id, label }; bestD = d;
    };

    const sIts = Game.world.structures?.interactables;
    if (Array.isArray(sIts)) {
      for (const it of sIts) {
        if (!candPos(it, _v1)) continue;
        const label = it.label ?? it.name ?? POI_LABEL[it.type] ?? 'Use';
        consider('poi', it, it.poiId ?? it.id, label, _v1.x, _v1.z, it.r ?? 0);
      }
    }
    const list = Game.entities?.list || [];
    for (const e of list) {
      if (e.kind !== 'npc' || !e.alive) continue;
      const ep = e.object3D.position;
      consider('npc', e, e.npcId ?? e.id, 'Talk to ' + (e.name ?? 'Stranger'), ep.x, ep.z, e.radius ?? 0);
    }
    const lIts = Game.systems.loot?.interactables;
    if (Array.isArray(lIts)) {
      for (const it of lIts) {
        if (!candPos(it, _v1)) continue;
        consider('loot', it, it.id ?? 'loot', it.label ?? 'Take Loot', _v1.x, _v1.z, it.r ?? 0);
      }
    }

    focus = best;
    const key = best ? `${best.kind}:${best.id}:${best.label}` : '';
    if (key !== focusKey) {
      focusKey = key;
      bus.emit(EVT.INTERACT_FOCUS, best
        ? { label: best.label, key: Game.input?.actionLabel?.('interact') ?? 'E' }
        : null);
    }
  }

  // ------------------------------------------------------------ camera
  function cameraObstruction(from, to, distAll) {
    // returns allowed fraction [0,1] of the from->to segment (sphere .25 clear)
    const steps = 10;
    let cols = null;
    if (Game.world.colliders) {
      _v3.copy(from).lerp(to, 0.5);
      cols = Game.world.colliders.query(_v3.x, _v3.z, distAll * 0.6 + 1.5);
    }
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      _v2.copy(from).lerp(to, f);
      const g = groundHeight(_v2.x, _v2.z);
      if (_v2.y < g + 0.25) return Math.max(0, (i - 1) / steps);
      if (cols) {
        for (let c = 0; c < cols.length; c++) {
          const col = cols[c];
          if (_v2.y > g + 3.6) continue; // colliders treated ~3.6 m tall
          if (col.box) {
            const cs = Math.cos(-(col.rotY || 0)), sn = Math.sin(-(col.rotY || 0));
            const dx = _v2.x - col.x, dz = _v2.z - col.z;
            const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
            if (Math.abs(lx) < col.hx + 0.25 && Math.abs(lz) < col.hz + 0.25) {
              return Math.max(0, (i - 1) / steps);
            }
          } else {
            const dx = _v2.x - col.x, dz = _v2.z - col.z;
            const rr = (col.r ?? 0.5) + 0.25;
            if (dx * dx + dz * dz < rr * rr) return Math.max(0, (i - 1) / steps);
          }
        }
      }
    }
    return 1;
  }

  function updateCamera(dt, mode) {
    const cam = Game.engine?.camera;
    if (!cam || !CAM_MODES.has(mode)) return;
    const ip = Game.input;
    const pos = group.position;

    if (mode === MODES.PLAYING && ip?.pointerLocked && entity.alive) {
      const sens = 0.0023 * (Game.state.settings?.sensitivity ?? 1);
      camYaw -= ip.mouse.dx * sens;
      const inv = Game.state.settings?.invertY ? -1 : 1;
      camPitch = clamp(camPitch + ip.mouse.dy * sens * inv, PITCH_MIN, PITCH_MAX);
      if (ip.mouse.wheel) distTarget = clamp(distTarget + ip.mouse.wheel * 0.55, CAM_MIN, CAM_MAX);
    }
    dist = damp(dist, distTarget, 8, dt);

    // soft yaw bias toward lock target
    if (lockTarget?.alive && mode === MODES.PLAYING) {
      const tp = lockTarget.object3D.position;
      const wantYaw = angleTo(tp.x, tp.z, pos.x, pos.z);
      camYaw = dampAngle(camYaw, wantYaw, 3, dt);
    }

    // look point: head + shoulder offset (+ lock bias ~25% toward target)
    _rgt.set(Math.cos(camYaw), 0, -Math.sin(camYaw));
    _look.set(pos.x, pos.y + LOOK_H, pos.z).addScaledVector(_rgt, SHOULDER_X);
    if (lockTarget?.alive && mode === MODES.PLAYING) {
      const tp = lockTarget.object3D.position;
      _v1.set(tp.x, tp.y + 1.1, tp.z);
      _look.lerp(_v1, 0.25);
    }

    const cp = Math.cos(camPitch), sp_ = Math.sin(camPitch);
    _desired.set(
      _look.x + Math.sin(camYaw) * cp * dist,
      _look.y + sp_ * dist,
      _look.z + Math.cos(camYaw) * cp * dist,
    );

    // collision pull-in: march head -> desired
    const frac = cameraObstruction(_look, _desired, dist);
    const allowed = clamp(frac * dist - 0.12, 0.45, dist);
    camCol = damp(camCol, allowed, allowed < camCol ? 28 : 4.5, dt);
    _camPos.copy(_look).lerp(_desired, camCol / Math.max(dist, 1e-4));

    // speed bob + sway
    const wantBob = grounded && moving && mode === MODES.PLAYING
      ? (sprinting ? 0.06 : 0.035) : 0;
    bobAmp = damp(bobAmp, wantBob, 6, dt);
    if (bobAmp > 0.001) {
      const ph = stridePhase * Math.PI * 2;
      const by = Math.sin(ph * 2) * bobAmp;
      const bx = Math.sin(ph) * bobAmp * 0.6;
      _camPos.y += by;
      _camPos.addScaledVector(_rgt, bx);
      _look.y += by * 0.4;
    }

    // camera shake (decaying noise; transient jitter — Math.random allowed)
    const t = now();
    if (t < shakeEnd && shakeAmp > 0) {
      const k = shakeAmp * ((shakeEnd - t) / shakeDur) * 0.22;
      _v1.set((Math.random() * 2 - 1) * k, (Math.random() * 2 - 1) * k, (Math.random() * 2 - 1) * k);
      _camPos.add(_v1);
      _look.addScaledVector(_v1, 0.5);
    }

    // dialogue framing: over-shoulder shot of the npc
    const inDlg = mode === MODES.DIALOGUE && dlgNpc?.object3D;
    dlgBlend = damp(dlgBlend, inDlg ? 1 : 0, 4, dt);
    if (dlgBlend > 0.003 && dlgNpc?.object3D) {
      const np = dlgNpc.object3D.position;
      _dlgLook.set(np.x, np.y + 1.55, np.z);
      _v1.set(pos.x - np.x, 0, pos.z - np.z);
      if (_v1.lengthSq() < 1e-4) _v1.set(0, 0, 1);
      _v1.normalize();
      _v2.set(-_v1.z, 0, _v1.x); // side vector
      _dlgPos.set(pos.x, pos.y + 1.62, pos.z)
        .addScaledVector(_v1, 1.0)
        .addScaledVector(_v2, 0.85);
      _dlgPos.y += 0.18;
      const g = groundHeight(_dlgPos.x, _dlgPos.z);
      if (_dlgPos.y < g + 0.4) _dlgPos.y = g + 0.4;
      _camPos.lerp(_dlgPos, dlgBlend);
      _look.lerp(_dlgLook, dlgBlend);
    }

    // never sink below terrain
    const gUnder = groundHeight(_camPos.x, _camPos.z);
    if (_camPos.y < gUnder + 0.3) _camPos.y = gUnder + 0.3;

    cam.position.copy(_camPos);
    cam.lookAt(_look);

    // sprint FOV kick
    const fovWant = sprinting && moving && mode === MODES.PLAYING ? FOV_SPRINT : FOV_BASE;
    fovCur = damp(fovCur, fovWant, 6, dt);
    if (Math.abs(cam.fov - fovCur) > 0.01) {
      cam.fov = fovCur;
      cam.updateProjectionMatrix();
    }
  }

  // ------------------------------------------------------------ teleport / respawn
  function teleportTo(x, z, opts = {}) {
    if (!added || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    const px = Game.vfx?.postfx;
    const move = () => {
      placeAt(x, z);
      if (action !== 'dead') endAction();
      if (opts.sfx) bus.emit(EVT.SFX, { name: opts.sfx, pos: group.position });
      try { px?.fade?.(false, 350); } catch { /* postfx optional */ }
    };
    if (opts.fade !== false && typeof px?.fade === 'function') {
      // postfx.fade(out, ms) resolves when the screen reaches black
      try { Promise.resolve(px.fade(true, 220)).then(move, move); }
      catch { move(); }
    } else {
      move();
    }
    return true;
  }

  function shrineUnlocked(poi) {
    if (poi.unlocked) return true;
    const flags = sp().flags || {};
    const suffix = poi.id.startsWith('poi_shrine_') ? poi.id.slice('poi_shrine_'.length) : poi.id;
    return !!(flags['fl_shrine_' + suffix] || flags['fl_' + poi.id] || flags[poi.id]);
  }

  function onRespawn() {
    if (!added) return;
    const p = sp();
    p.hp = Math.max(1, Math.round(maxHp() * 0.6));
    p.stamina = maxStamina();
    p.mana = maxMana();
    p.gold = Math.max(0, Math.floor(p.gold * (1 - (BAL()?.deathGoldLossPct ?? 0.1))));
    entity.alive = true;
    entity.blocking = false;
    action = 'none'; struck = false; queuedAttack = false; comboStep = 0;
    lockTarget = null;
    iframesUntil = now() + 1200; // brief respawn grace
    // nearest unlocked shrine, default village
    let sx = -30, sz = 40;
    const pois = Game.data.WORLD?.pois;
    if (Array.isArray(pois)) {
      let bestD = Infinity;
      for (const poi of pois) {
        if (poi.type !== 'shrine' || !shrineUnlocked(poi)) continue;
        const d = dist2D(group.position.x, group.position.z, poi.pos[0], poi.pos[1]);
        if (d < bestD) { bestD = d; sx = poi.pos[0]; sz = poi.pos[1]; }
      }
    }
    Game.state.setMode(MODES.PLAYING);
    rig?.playAnim?.('idle');
    lastLoco = null;
    teleportTo(sx + 1.6, sz + 1.6, { sfx: 'shrine' });
  }

  // ------------------------------------------------------------ module api
  return {
    name: 'player',
    alwaysTick: true,

    get entity() { return entity; },
    get lockTarget() { return lockTarget; },
    getAimDir,
    getChestWorld,
    teleportTo,

    init() {
      bus.on(EVT.GAME_STARTED, () => spawnPlayer());
      bus.on(EVT.GAME_LOADED, () => spawnPlayer());
      bus.on(EVT.PLAYER_RESPAWN, onRespawn);
      bus.on(EVT.ENTITY_DIED, (p) => { if (p?.entity === lockTarget) lockTarget = null; });
      bus.on(EVT.ITEM_EQUIPPED, (p) => {
        if (!p) return;
        try { rig?.equip?.(p.slot, p.id); } catch { /* visual only */ }
      });
      bus.on(EVT.MODE_CHANGED, (p) => {
        Game.input?.setPointerLockDesired?.(p?.mode === MODES.PLAYING);
        if (p?.mode === MODES.PLAYING) lastLoco = null;
      });
      bus.on(EVT.CAMERA_SHAKE, (p) => {
        shakeAmp = clamp(p?.strength ?? 0.3, 0, 1);
        shakeDur = Math.max(40, p?.ms ?? 250);
        shakeEnd = now() + shakeDur;
      });
      bus.on(EVT.DIALOGUE_STARTED, (p) => {
        const id = p?.npcId;
        let npc = null;
        try { npc = Game.systems.npcs?.get?.(id) ?? null; } catch { npc = null; }
        if (npc && !npc.object3D && npc.entity?.object3D) npc = npc.entity;
        if (!npc?.object3D) {
          const list = Game.entities?.list || [];
          npc = list.find((e) => e.kind === 'npc' && (e.npcId === id || e.id === id)) || null;
        }
        dlgNpc = npc;
        rig?.playAnim?.('talk');
        entity.blocking = false;
      });
      bus.on(EVT.DIALOGUE_ENDED, () => { dlgNpc = null; lastLoco = null; });

      Game.debug.teleport = (x, z) => teleportTo(x, z, { fade: false, sfx: null });
      Game.debug.god = () => {
        godMode = !godMode;
        if (godMode) { sp().hp = maxHp(); sp().stamina = maxStamina(); sp().mana = maxMana(); }
        console.log('[player] god mode', godMode ? 'ON' : 'OFF');
        return godMode;
      };
    },

    update(dt) {
      const mode = Game.state.mode;
      if (!added) return;

      // rig animation ticks whenever the world is visible behind gameplay/death
      if (mode === MODES.PLAYING || mode === MODES.DIALOGUE || mode === MODES.DEAD) {
        rig?.update?.(dt);
      }

      if (mode === MODES.PLAYING && entity.alive) {
        updateActions(dt);
        updateMovement(dt);
        updateStats(dt);
        updateTimers(dt);
      } else if (mode === MODES.DIALOGUE) {
        // frozen but grounded + idle
        entity.blocking = false;
        vel.set(0, 0, 0);
        moving = false; sprinting = false;
        const pos = group.position;
        const g = groundHeight(pos.x, pos.z);
        if (pos.y < g) pos.y = g;
        if (rig?.setMoveBlend) rig.setMoveBlend(0, false);
      } else if (mode === MODES.DEAD) {
        moving = false; sprinting = false;
      }

      updateCamera(dt, mode);
    },
  };
}
