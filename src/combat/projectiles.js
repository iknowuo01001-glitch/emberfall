// combat/projectiles.js — pooled flying projectiles (arrows, bolts), collision + damage (owner: projectiles)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';

const MAX = 64;
const _v = new THREE.Vector3();
const _seg = new THREE.Vector3();
const _to = new THREE.Vector3();

// per-kind visual + physics defaults
const KINDS = {
  arrow:     { color: 0xcaa46a, emissive: 0x000000, emis: 0, len: 0.9, rad: 0.035, speed: 38, gravity: true,  trail: null,        light: false },
  magicbolt: { color: 0x9b6bff, emissive: 0x7a4dff, emis: 2.4, len: 0.5, rad: 0.13, speed: 26, gravity: false, trail: 'shadowMist', light: false },
  firebolt:  { color: 0xff7a2b, emissive: 0xff5a18, emis: 3.0, len: 0.5, rad: 0.15, speed: 24, gravity: false, trail: 'fireTrail',  light: false },
  shadowbolt:{ color: 0x6a3fa0, emissive: 0x4a2080, emis: 2.6, len: 0.5, rad: 0.14, speed: 22, gravity: false, trail: 'shadowMist', light: false },
  frostShard:{ color: 0x9fd8ff, emissive: 0x6fbfff, emis: 2.4, len: 0.6, rad: 0.11, speed: 28, gravity: false, trail: 'frostBurst', light: false },
  rock:      { color: 0x6e6a60, emissive: 0x000000, emis: 0, len: 0.5, rad: 0.32, speed: 18, gravity: true,  trail: null,        light: false },
};

export function createProjectiles(Game) {
  const scene = Game.engine.scene;
  const live = [];     // active projectile structs
  const pool = [];     // free meshes by kind cache
  const geoCache = new Map();
  const matCache = new Map();

  function getGeo(kind) {
    let g = geoCache.get(kind);
    if (!g) {
      const k = KINDS[kind] || KINDS.arrow;
      if (kind === 'arrow') {
        // a thin shaft (cylinder along +z) with a small head
        g = new THREE.CylinderGeometry(k.rad, k.rad, k.len, 5);
        g.rotateX(Math.PI / 2); // align length along z
      } else if (kind === 'rock') {
        g = new THREE.IcosahedronGeometry(k.rad, 0);
      } else {
        g = new THREE.SphereGeometry(k.rad, 8, 6);
      }
      geoCache.set(kind, g);
    }
    return g;
  }

  function getMat(kind) {
    let m = matCache.get(kind);
    if (!m) {
      const k = KINDS[kind] || KINDS.arrow;
      m = new THREE.MeshStandardMaterial({
        color: k.color, emissive: k.emissive, emissiveIntensity: k.emis,
        roughness: kind === 'arrow' || kind === 'rock' ? 0.85 : 0.4,
        flatShading: true,
      });
      matCache.set(kind, m);
    }
    return m;
  }

  function acquire(kind) {
    const stack = pool[kind] || (pool[kind] = []);
    let mesh = stack.pop();
    if (!mesh) {
      mesh = new THREE.Mesh(getGeo(kind), getMat(kind));
      mesh.castShadow = false;
      mesh.frustumCulled = false;
    }
    mesh.visible = true;
    scene.add(mesh);
    return mesh;
  }

  function release(p) {
    if (p.mesh) {
      scene.remove(p.mesh);
      (pool[p.kind] || (pool[p.kind] = [])).push(p.mesh);
      p.mesh = null;
    }
  }

  function spawn(opts) {
    if (!opts || !opts.from || !opts.dir) return null;
    const kind = KINDS[opts.kind] ? opts.kind : 'arrow';
    const k = KINDS[kind];
    if (live.length >= MAX) {
      // steal the oldest
      const old = live.shift();
      if (old) release(old);
    }
    const dir = _v.copy(opts.dir).normalize();
    const speed = opts.speed ?? k.speed;
    const mesh = acquire(kind);
    mesh.position.copy(opts.from);

    const p = {
      kind,
      mesh,
      pos: mesh.position,
      vel: new THREE.Vector3(dir.x * speed, dir.y * speed, dir.z * speed),
      gravity: opts.gravity ?? k.gravity,
      dmg: opts.dmg ?? 8,
      type: opts.type || 'physical',
      source: opts.source || null,
      friendly: (opts.source?.faction === 'player'),
      status: opts.status || (Game.data.ABILITIES?.[opts.abilityId]?.params?.status) || null,
      pierce: opts.pierce ?? 0,
      hitSet: null,
      life: 0,
      maxLife: opts.maxLife ?? 6,
      trail: k.trail,
    };
    orient(p);
    live.push(p);
    return p;
  }

  function orient(p) {
    // point the mesh along its velocity
    _to.copy(p.pos).add(p.vel);
    p.mesh.lookAt(_to);
  }

  function terrainY(x, z) {
    const t = Game.world?.terrain;
    return t?.getHeight ? t.getHeight(x, z) : 0;
  }

  function hitEntities(p, x0, y0, z0, x1, y1, z1) {
    const ents = Game.entities?.list;
    if (!ents) return false;
    // broadphase: midpoint query radius half segment + 1.5
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    const segLen = Math.hypot(x1 - x0, z1 - z0) + 1.6;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e.alive || e === p.source) continue;
      if (p.friendly ? e.faction === 'player' || e.faction === 'village' : e.faction !== 'player') continue;
      if (p.hitSet && p.hitSet.has(e)) continue;
      const ep = e.object3D?.position;
      if (!ep) continue;
      const er = (e.radius || 0.5) + 0.25;
      // distance from segment end (cheap point check at the new pos + body height band)
      const dx = ep.x - x1, dz = ep.z - z1;
      const dyTop = (ep.y + (e.height || 1.7)) - y1;
      const dyBot = ep.y - y1;
      const within = dx * dx + dz * dz < er * er && y1 >= ep.y - 0.4 && y1 <= ep.y + (e.height || 1.9);
      if (within) {
        const applied = Game.combat?.applyDamage?.(e, {
          amount: p.dmg, type: p.type, source: p.source,
          point: _seg.set(x1, y1, z1).clone(), status: p.status,
        });
        bus.emit(EVT.PROJECTILE_HIT, { proj: p, target: e, point: { x: x1, y: y1, z: z1 } });
        Game.vfx?.particles?.spawn?.(p.type === 'magic' ? 'shadowMist' : 'blood', _seg.set(x1, y1, z1), { count: 6 });
        if (p.pierce > 0) {
          if (!p.hitSet) p.hitSet = new Set();
          p.hitSet.add(e);
          p.pierce--;
          continue;
        }
        return true;
      }
    }
    return false;
  }

  return {
    name: 'projectiles',
    alwaysTick: true,
    spawn,

    update(dt) {
      if (!Game.state?.worldActive?.()) return;
      for (let i = live.length - 1; i >= 0; i--) {
        const p = live[i];
        p.life += dt;
        const x0 = p.pos.x, y0 = p.pos.y, z0 = p.pos.z;
        if (p.gravity) p.vel.y -= 22 * dt;
        p.pos.addScaledVector(p.vel, dt);
        orient(p);

        let dead = p.life >= p.maxLife;
        const x1 = p.pos.x, y1 = p.pos.y, z1 = p.pos.z;

        // terrain collision
        if (!dead && y1 <= terrainY(x1, z1) + 0.05) {
          dead = true;
          bus.emit(EVT.PROJECTILE_HIT, { proj: p, target: null, point: { x: x1, y: y1, z: z1 } });
          Game.vfx?.particles?.spawn?.('dust', _seg.set(x1, terrainY(x1, z1) + 0.05, z1), { count: 4 });
        }
        // map bounds
        if (!dead && (Math.abs(x1) > 820 || Math.abs(z1) > 820 || y1 > 300)) dead = true;
        // entity collision
        if (!dead && hitEntities(p, x0, y0, z0, x1, y1, z1)) dead = true;
        // trail particles
        if (!dead && p.trail && Game.vfx?.particles?.spawn) {
          Game.vfx.particles.spawn(p.trail, p.pos, { count: 1, scale: 0.5 });
        }

        if (dead) {
          release(p);
          live.splice(i, 1);
        }
      }
    },

    clear() {
      for (const p of live) release(p);
      live.length = 0;
    },
    count() { return live.length; },
  };
}
