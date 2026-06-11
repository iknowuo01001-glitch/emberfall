// core/utils.js — seeded RNG, noise, math helpers, spatial grid, collision resolution (spine)
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class RNG {
  constructor(seed) { this._r = mulberry32(seed); }
  next() { return this._r(); }
  range(a, b) { return a + (b - a) * this._r(); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  pick(arr) { return arr[Math.floor(this._r() * arr.length)]; }
  chance(p) { return this._r() < p; }
  gauss(mu = 0, sigma = 1) {
    // Box-Muller
    const u1 = Math.max(this._r(), 1e-9), u2 = this._r();
    return mu + sigma * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
}

export class FBM {
  constructor(seed, { octaves = 4, lacunarity = 2, gain = 0.5, scale = 1 } = {}) {
    this.noise = new SimplexNoise({ random: mulberry32(seed) });
    this.octaves = octaves; this.lacunarity = lacunarity; this.gain = gain; this.scale = scale;
  }
  // fractal brownian motion, output roughly [-1, 1]
  get2(x, y) {
    let amp = 1, freq = this.scale, sum = 0, norm = 0;
    for (let i = 0; i < this.octaves; i++) {
      sum += amp * this.noise.noise(x * freq, y * freq);
      norm += amp;
      amp *= this.gain; freq *= this.lacunarity;
    }
    return sum / norm;
  }
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => clamp((v - a) / (b - a), 0, 1);
export const smoothstep = (a, b, v) => {
  const t = invLerp(a, b, v);
  return t * t * (3 - 2 * t);
};
// frame-rate independent exponential smoothing toward target
export const damp = (current, target, lambda, dt) =>
  lerp(current, target, 1 - Math.exp(-lambda * dt));

export function dampAngle(current, target, lambda, dt) {
  let d = (target - current) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return current + d * (1 - Math.exp(-lambda * dt));
}

// y-rotation that faces from (ax,az) toward (bx,bz) for objects whose forward is +Z
export const angleTo = (ax, az, bx, bz) => Math.atan2(bx - ax, bz - az);
export const dist2D = (ax, az, bx, bz) => Math.hypot(bx - ax, bz - az);

export function pickWeighted(rng, entries) {
  let total = 0;
  for (const e of entries) total += e.w;
  let roll = (rng.next ? rng.next() : rng()) * total;
  for (const e of entries) { roll -= e.w; if (roll <= 0) return e.v; }
  return entries[entries.length - 1].v;
}

let _uid = 0;
export const uuid = () => 'e' + (++_uid).toString(36) + (Date.now() % 1e6).toString(36);

// Yield to the event loop WITHOUT setTimeout — background tabs clamp timers to ~1s,
// which turns chunked boot work into minutes. MessageChannel posts are not throttled.
let _yieldChannel = null;
export function yieldMacro() {
  if (typeof MessageChannel === 'undefined') return Promise.resolve();
  if (!_yieldChannel) _yieldChannel = new MessageChannel();
  return new Promise((resolve) => {
    _yieldChannel.port1.onmessage = () => resolve();
    _yieldChannel.port2.postMessage(0);
  });
}

// Broadphase grid for static colliders and queries. Items need {x, z, r}.
export class SpatialGrid {
  constructor(cellSize = 10) {
    this.cell = cellSize;
    this.map = new Map(); // "cx,cz" -> Set(items)
  }
  _key(cx, cz) { return cx + ',' + cz; }
  _cellsFor(x, z, r) {
    const out = [];
    const minX = Math.floor((x - r) / this.cell), maxX = Math.floor((x + r) / this.cell);
    const minZ = Math.floor((z - r) / this.cell), maxZ = Math.floor((z + r) / this.cell);
    for (let cx = minX; cx <= maxX; cx++)
      for (let cz = minZ; cz <= maxZ; cz++) out.push(this._key(cx, cz));
    return out;
  }
  insert(item) {
    const r = item.r ?? 0.5;
    item._cells = this._cellsFor(item.x, item.z, Math.max(r, item.hx ?? 0, item.hz ?? 0));
    for (const k of item._cells) {
      let set = this.map.get(k);
      if (!set) { set = new Set(); this.map.set(k, set); }
      set.add(item);
    }
    return item;
  }
  remove(item) {
    if (!item._cells) return;
    for (const k of item._cells) this.map.get(k)?.delete(item);
    item._cells = null;
  }
  query(x, z, radius) {
    const found = [];
    const seen = new Set();
    for (const k of this._cellsFor(x, z, radius)) {
      const set = this.map.get(k);
      if (!set) continue;
      for (const item of set) {
        if (seen.has(item)) continue;
        seen.add(item);
        found.push(item);
      }
    }
    return found;
  }
  rebuild(items) {
    this.map.clear();
    for (const it of items) this.insert(it);
  }
}

// Push a moving capsule (pos mutated) out of static colliders.
// Cylinders: {x, z, r}. Boxes: {box:true, x, z, hx, hz, rotY}.
export function resolveCollisions2D(pos, radius, colliderGrid) {
  const near = colliderGrid.query(pos.x, pos.z, radius + 3);
  for (const c of near) {
    if (c.box) {
      // transform into box local space
      const cos = Math.cos(-(c.rotY || 0)), sin = Math.sin(-(c.rotY || 0));
      const dx = pos.x - c.x, dz = pos.z - c.z;
      let lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
      const cx = clamp(lx, -c.hx, c.hx), cz = clamp(lz, -c.hz, c.hz);
      let ddx = lx - cx, ddz = lz - cz;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < radius * radius) {
        let push, px, pz;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          push = radius - d; px = ddx / d; pz = ddz / d;
        } else {
          // center inside box: push out along shallowest axis
          const ox = c.hx - Math.abs(lx), oz = c.hz - Math.abs(lz);
          if (ox < oz) { px = Math.sign(lx) || 1; pz = 0; push = ox + radius; }
          else { px = 0; pz = Math.sign(lz) || 1; push = oz + radius; }
        }
        lx += px * push; lz += pz * push;
        const cos2 = Math.cos(c.rotY || 0), sin2 = Math.sin(c.rotY || 0);
        pos.x = c.x + (lx * cos2 - lz * sin2);
        pos.z = c.z + (lx * sin2 + lz * cos2);
      }
    } else {
      const dx = pos.x - c.x, dz = pos.z - c.z;
      const rr = radius + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = (rr - d) / d;
        pos.x += dx * push;
        pos.z += dz * push;
      } else if (d2 <= 1e-8) {
        pos.x += rr; // degenerate overlap: shove east
      }
    }
  }
}
