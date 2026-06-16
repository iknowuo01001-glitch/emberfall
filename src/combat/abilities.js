// combat/abilities.js — executes player ABILITIES (cooldowns, costs, effects) (owner: abilities)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import { clamp } from '../core/utils.js';

const GCD = 0.4;
const _v = new THREE.Vector3();
const _aim = new THREE.Vector3();

export function createAbilities(Game) {
  const cooldowns = {};       // id -> seconds remaining
  let gcd = 0;
  const buffs = [];           // {stat:'meleeDmgMult', pct, until} active self-buffs
  const aoes = [];            // pending ground telegraphs {x,z,r,t,delay,dmg,status,mesh}
  let aoeMatCache = null;

  const ABIL = () => Game.data.ABILITIES || {};
  const sp = () => Game.state.player;
  const playerEntity = () => Game.entities?.player;

  function aoeMat() {
    if (!aoeMatCache) {
      aoeMatCache = new THREE.MeshBasicMaterial({
        color: 0xff7a2b, transparent: true, opacity: 0.35,
        depthWrite: false, side: THREE.DoubleSide,
      });
    }
    return aoeMatCache;
  }

  function cost(a) { return a.staminaCost != null ? a.staminaCost : (a.manaCost || 0); }
  function costType(a) { return a.staminaCost != null ? 'stamina' : 'mana'; }

  function canPay(a) {
    const p = sp();
    if (a.staminaCost != null) return p.stamina >= a.staminaCost;
    if (a.manaCost != null) return p.mana >= a.manaCost;
    return true;
  }
  function pay(a) {
    const p = sp();
    if (a.staminaCost != null) p.stamina = Math.max(0, p.stamina - a.staminaCost);
    else if (a.manaCost != null) p.mana = Math.max(0, p.mana - a.manaCost);
  }

  // melee scaling mirrors the player module's derived multipliers
  function dmgScalar(a) {
    const d = sp().derived || {};
    if (a.scaling === 'int') return d.spellDmgMult || 1;
    if (a.scaling === 'agi') return (d.rangedDmgMult > 0 ? d.rangedDmgMult : 1);
    return d.meleeDmgMult || 1;
  }

  // a baseline weapon-ish damage so abilities scale with the equipped weapon
  function weaponBase() {
    const eq = sp().equipment?.weapon;
    const item = eq ? Game.data.ITEMS?.[eq.id || eq] : null;
    return item?.dmg ?? 10;
  }

  function cast(id) {
    if (!id) return false;
    const a = ABIL()[id];
    if (!a) return false;
    if (Game.state.mode !== 'playing') return false;
    const pe = playerEntity();
    if (!pe || !pe.alive) return false;
    if ((cooldowns[id] || 0) > 0 || gcd > 0) {
      bus.emit(EVT.SFX, { name: 'ui_click', vol: 0.3 });
      return false;
    }
    if (!canPay(a)) {
      bus.emit(EVT.NOTIFY, { text: `Not enough ${costType(a)}.`, type: 'warning' });
      return false;
    }
    pay(a);
    cooldowns[id] = a.cooldown || 6;
    gcd = GCD;

    // animation: drive the player's rig directly (guarded)
    try { pe.rig?.playAnim?.(a.anim || 'cast', { once: true }); } catch { /* visual */ }
    bus.emit(EVT.ABILITY_USED, { id, source: pe, vfx: a.vfx });
    if (a.sfx) bus.emit(EVT.SFX, { name: a.sfx, pos: pe.object3D?.position });

    switch (a.kind) {
      case 'meleeArc': doMeleeArc(a, pe); break;
      case 'projectile': doProjectile(a, pe); break;
      case 'selfBuff': doSelfBuff(a, pe); break;
      case 'groundAoe': doGroundAoe(a, pe); break;
      case 'dash': doDash(a, pe); break;
      default: break;
    }
    return true;
  }

  function aimDir(pe) {
    if (Game.player?.getAimDir) return Game.player.getAimDir(_aim);
    const y = pe.object3D?.rotation.y ?? 0;
    return _aim.set(Math.sin(y), 0, Math.cos(y));
  }
  function chest(pe) {
    if (Game.player?.getChestWorld) return Game.player.getChestWorld(_v);
    return _v.copy(pe.object3D.position).add(new THREE.Vector3(0, 1.4, 0));
  }

  function doMeleeArc(a, pe) {
    const dmg = weaponBase() * (a.params?.dmgMult ?? 1) * dmgScalar(a);
    Game.combat?.meleeStrike?.({
      source: pe,
      origin: chest(pe).clone(),
      dirY: pe.object3D?.rotation.y ?? 0,
      range: a.range || 3,
      arcDeg: a.params?.arcDeg ?? 120,
      damage: dmg,
      type: a.scaling === 'int' ? 'magic' : 'physical',
      knockback: 4,
      status: a.params?.status,
    });
    Game.vfx?.particles?.spawn?.(a.vfx || 'slashArc', chest(pe), { dir: aimDir(pe), count: 10 });
  }

  function doProjectile(a, pe) {
    const dir = aimDir(pe).clone();
    const from = chest(pe).clone().addScaledVector(dir, 0.5);
    Game.projectiles?.spawn?.({
      kind: a.params?.projectile || 'magicbolt',
      from, dir,
      dmg: weaponBase() * (a.params?.dmgMult ?? 1) * dmgScalar(a),
      source: pe,
      type: a.scaling === 'int' ? 'magic' : 'physical',
      status: a.params?.status,
      pierce: a.params?.pierce ?? 0,
    });
  }

  function doSelfBuff(a, pe) {
    const p = a.params || {};
    if (p.heal != null) {
      const d = sp().derived || {};
      const amount = p.heal * (d.healMult || 1) * (a.scaling === 'int' ? (d.spellDmgMult || 1) : 1);
      sp().hp = Math.min(sp().hp + amount, d.maxHp || sp().hp + amount);
      Game.vfx?.particles?.spawn?.('heal', pe.object3D.position, { count: 18 });
      bus.emit(EVT.NOTIFY, { text: `+${Math.round(amount)} HP`, type: 'info' });
    }
    if (p.dmgMult) {
      buffs.push({ stat: 'meleeDmgMult', pct: (p.dmgMult - 1), until: p.dur || 10, id: a.id });
      buffs.push({ stat: 'spellDmgMult', pct: (p.dmgMult - 1), until: p.dur || 10, id: a.id });
      Game.systems?.progression?.recompute?.();
    }
    // warcry-style stagger pulse around the player
    if (p.radius && p.status) {
      const pp = pe.object3D.position;
      const hits = Game.entities?.query?.(pp.x, pp.z, p.radius, (e) => e.faction === 'hostile') || [];
      for (const e of hits) Game.combat?.applyStatus?.(e, p.status, pe);
    }
    Game.vfx?.particles?.spawn?.(a.vfx || 'levelup', pe.object3D.position, { count: 14 });
  }

  function doGroundAoe(a, pe) {
    const p = a.params || {};
    const dir = aimDir(pe);
    const lock = Game.player?.lockTarget;
    let tx, tz;
    if (lock?.object3D) { tx = lock.object3D.position.x; tz = lock.object3D.position.z; }
    else {
      const reach = Math.min(a.range || 10, 12);
      const pp = pe.object3D.position;
      tx = pp.x + dir.x * reach; tz = pp.z + dir.z * reach;
    }
    const ty = (Game.world?.terrain?.getHeight?.(tx, tz) ?? 0) + 0.06;
    const r = p.radius || 4;
    // telegraph ring
    const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.82, r, 28), aoeMat());
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(tx, ty, tz);
    Game.engine.scene.add(ring);
    aoes.push({
      x: tx, z: tz, y: ty, r, delay: 0.55, t: 0,
      dmg: weaponBase() * (p.dmgMult ?? 1) * dmgScalar(a),
      status: p.status, source: pe, mesh: ring, type: a.scaling === 'int' ? 'magic' : 'physical',
      vfx: a.vfx,
    });
  }

  function doDash(a, pe) {
    const dir = aimDir(pe).clone();
    const dist = a.range || 8;
    const obj = pe.object3D;
    const dur = 0.22;
    // grant i-frames via the entity contract
    pe.iframesUntil = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + (a.params?.iframes ?? 0.3) * 1000;
    // animate via a short tween stored on the entity-less local list
    dashes.push({ obj, dir, remain: dist, dur, t: 0, speed: dist / dur, pe });
    Game.vfx?.particles?.spawn?.('shadowMist', obj.position, { count: 12 });
  }
  const dashes = [];

  function activeBuffs() { return buffs; }

  function cooldownInfo(slot) {
    const id = sp().abilities?.[slot];
    if (!id) return null;
    const a = ABIL()[id];
    if (!a) return null;
    const rem = cooldowns[id] || 0;
    return {
      id, name: a.name, icon: a.icon || { base: 'ability', hue: 30 },
      remaining: rem, total: a.cooldown || 6, ready: rem <= 0 && canPay(a),
      cost: cost(a), costType: costType(a), vfx: a.vfx,
    };
  }

  return {
    name: 'abilities',
    alwaysTick: true,
    cast,
    cooldownInfo,
    activeBuffs,
    isReady: (id) => (cooldowns[id] || 0) <= 0,

    update(dt) {
      if (gcd > 0) gcd = Math.max(0, gcd - dt);
      for (const id in cooldowns) if (cooldowns[id] > 0) cooldowns[id] = Math.max(0, cooldowns[id] - dt);

      // self-buff expiry
      let buffChanged = false;
      for (let i = buffs.length - 1; i >= 0; i--) {
        buffs[i].until -= dt;
        if (buffs[i].until <= 0) { buffs.splice(i, 1); buffChanged = true; }
      }
      if (buffChanged) Game.systems?.progression?.recompute?.();

      // ground AoE telegraphs → detonation
      for (let i = aoes.length - 1; i >= 0; i--) {
        const z = aoes[i];
        z.t += dt;
        if (z.mesh) {
          const k = clamp(z.t / z.delay, 0, 1);
          z.mesh.material.opacity = 0.2 + 0.3 * Math.sin(k * Math.PI * 4) * (1 - k) + 0.2;
          z.mesh.scale.setScalar(0.85 + 0.15 * k);
        }
        if (z.t >= z.delay) {
          // detonate
          const hits = Game.entities?.query?.(z.x, z.z, z.r, (e) => e.faction === 'hostile') || [];
          for (const e of hits) {
            Game.combat?.applyDamage?.(e, {
              amount: z.dmg, type: z.type, source: z.source,
              point: e.object3D.position.clone(), status: z.status,
            });
          }
          Game.vfx?.particles?.spawn?.(z.vfx || 'fireball', _v.set(z.x, z.y + 0.5, z.z), { count: 24, scale: 1.5 });
          bus.emit(EVT.SFX, { name: 'fire_hit', pos: _v.set(z.x, z.y, z.z) });
          bus.emit(EVT.CAMERA_SHAKE, { strength: 0.4, ms: 220 });
          if (z.mesh) { Game.engine.scene.remove(z.mesh); z.mesh.geometry.dispose(); }
          aoes.splice(i, 1);
        }
      }

      // dash movement
      for (let i = dashes.length - 1; i >= 0; i--) {
        const d = dashes[i];
        d.t += dt;
        const step = Math.min(d.speed * dt, d.remain);
        d.obj.position.x += d.dir.x * step;
        d.obj.position.z += d.dir.z * step;
        d.remain -= step;
        // follow terrain
        const ty = Game.world?.terrain?.getHeight?.(d.obj.position.x, d.obj.position.z);
        if (ty != null) d.obj.position.y = ty;
        if (d.remain <= 0.01 || d.t >= d.dur) dashes.splice(i, 1);
      }
    },
  };
}
