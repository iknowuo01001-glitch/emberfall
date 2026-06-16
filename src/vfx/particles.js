// vfx/particles.js — pooled billboard particle engine + ambient emitters + weather precipitation (owner: particles)
import * as THREE from 'three';
import { clamp, lerp, damp, mulberry32 } from '../core/utils.js';

// ---------------------------------------------------------------- module temps (reused, zero per-frame alloc)
const _col = new THREE.Color();
const _v = new THREE.Vector3();

// particle scratch — presets fill this, commit() copies into pool arrays
const P = {
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
  life: 1, size0: 0.2, size1: 0.05, a0: 1, a1: 0,
  r0: 1, g0: 1, b0: 1, r1: 1, g1: 1, b1: 1, colLerp: 0,
  grav: 0, drag: 0, swayAmp: 0, swayFreq: 1, phase: 0, blinkAmp: 0,
  angle: 0, angVel: 0, splash: 0,
};
function pReset() {
  P.x = P.y = P.z = 0; P.vx = P.vy = P.vz = 0;
  P.life = 1; P.size0 = 0.2; P.size1 = 0.05; P.a0 = 1; P.a1 = 0;
  P.r0 = P.g0 = P.b0 = 1; P.r1 = P.g1 = P.b1 = 1; P.colLerp = 0;
  P.grav = 0; P.drag = 0; P.swayAmp = 0; P.swayFreq = 1;
  P.phase = Math.random() * 6.2832; P.blinkAmp = 0;
  P.angle = 0; P.angVel = 0; P.splash = 0;
}

// spawn-options scratch
const _o = {
  count: 0, scale: 1, dx: 0, dy: 0, dz: 1, hasDir: false,
  hasCol: false, cr: 1, cg: 1, cb: 1, follow: null, arcDeg: 0,
};
function oReset() {
  _o.count = 0; _o.scale = 1; _o.dx = 0; _o.dy = 0; _o.dz = 1; _o.hasDir = false;
  _o.hasCol = false; _o.cr = 1; _o.cg = 1; _o.cb = 1; _o.follow = null; _o.arcDeg = 0;
}

const rr = (a, b) => a + Math.random() * (b - a);
const jit = (m) => (Math.random() * 2 - 1) * m;

const BLOOD_COLS = [0x7e2020, 0x6e1c1c, 0x8c2a22];
const EMBER_COLS = [0xffa040, 0xd97a2b, 0xc8a24a];
const LEAF_COLS = [0x8a7a3f, 0x75683a, 0x6e5a40, 0x5d6b3a];
const WISP_COLS = [0x9fd8c8, 0x7fb8d8];
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

// terrain biome ids vs region ids — normalize either to a biome id
const BIOME_ALIAS = {
  village: 'meadow', meadows: 'meadow', thornwood: 'darkforest', forest: 'darkforest',
  keep: 'ruins', mirefen: 'marsh', greyspine: 'highlands',
};

const VERT = /* glsl */ `
uniform float uScale;
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
attribute float aAngle;
varying vec3 vColor;
varying float vAlpha;
varying float vAngle;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vAngle = aAngle;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float ps = aSize * uScale / max(0.12, -mv.z);
  gl_PointSize = min(ps, 360.0);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uMap;
varying vec3 vColor;
varying float vAlpha;
varying float vAngle;
void main() {
  if (vAlpha < 0.004) discard;
  vec2 uv = gl_PointCoord - 0.5;
  uv.y = -uv.y;
  float c = cos(vAngle), s = sin(vAngle);
  uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y) + 0.5;
  vec4 tx = texture2D(uMap, uv);
  float a = tx.a * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor * tx.rgb, a);
}`;

export function createParticles(Game) {
  // ---------------------------------------------------------------- state
  let ready = false;
  let renderer = null, camera = null, scene = null;
  const pools = {};       // name -> pool record
  const poolOrder = [];   // update order (rain first so splashes land same frame)
  const uScale = { value: 800 }; // shared size-attenuation uniform (px per meter at 1 m)

  let qMult = 1;          // quality budget multiplier (engine grassMult)
  let qCount = 1;         // burst count multiplier derived from qMult

  // weather precip
  let pTarget = 0, pI = 0, pStorm = false, rainAcc = 0, rainAngle = 0;
  // per-frame camera basis
  let camX = 0, camY = 0, camZ = 0, rightX = 1, rightZ = 0, fwdX = 0, fwdZ = -1;
  let windX = 0, windZ = 0;
  let splashBudget = 0;

  // torches
  const torches = [];
  const TORCH_MAX = 24, TORCH_RANGE2 = 70 * 70;
  const bestD2 = new Float32Array(TORCH_MAX);
  const bestIdx = new Int32Array(TORCH_MAX);

  // followers (projectile trails / boss auras)
  const FOLLOW_MAX = 24;
  const FOLLOW_RATE = [55, 24, 30, 30]; // fire, aura, shadow, frost
  const followers = [];
  for (let i = 0; i < FOLLOW_MAX; i++) {
    followers.push({ on: false, obj: null, kind: 0, scale: 1, acc: 0, ttl: 0, lx: 0, ly: 0, lz: 0 });
  }

  // ambient emitters
  let ambTimer = 0;
  let fireflyRate = 0, wispRate = 0, leafRate = 0, pollenRate = 0;
  let fireflyAcc = 0, wispAcc = 0, leafAcc = 0, pollenAcc = 0;

  // ---------------------------------------------------------------- helpers
  const gh = (x, z) => Game.world.terrain?.getHeight?.(x, z) ?? 0;

  function isNight() {
    const n = Game.world.sky?.isNight?.();
    if (n !== undefined) return n;
    const h = Game.state?.time?.hour ?? 12;
    return h < 5.5 || h > 19.5;
  }

  function biomeAt(x, z) {
    const tb = Game.world.terrain?.getBiome?.(x, z);
    let id = tb?.id;
    if (!id) {
      let bestR = Infinity;
      const regs = Game.data.WORLD?.regions;
      if (regs) {
        for (const r of regs) {
          const dx = x - r.center[0], dz = z - r.center[1];
          if (dx * dx + dz * dz <= r.radius * r.radius && r.radius < bestR) {
            bestR = r.radius; id = r.biome;
          }
        }
      }
    }
    if (!id) return 'meadow';
    return BIOME_ALIAS[id] || id;
  }

  // start color (honors spawn() color override) with per-particle lightness jitter
  function colA(o, hex, j = 0.07) {
    if (o && o.hasCol) _col.setRGB(o.cr, o.cg, o.cb);
    else _col.setHex(hex);
    const f = 1 + jit(j);
    P.r0 = clamp(_col.r * f, 0, 1);
    P.g0 = clamp(_col.g * f, 0, 1);
    P.b0 = clamp(_col.b * f, 0, 1);
  }
  function colB(hex) {
    _col.setHex(hex);
    P.r1 = _col.r; P.g1 = _col.g; P.b1 = _col.b; P.colLerp = 1;
  }
  const num = (o, def) => (o.count > 0 ? Math.round(o.count) : Math.max(1, Math.round(def * qCount)));

  // ---------------------------------------------------------------- textures (canvas, generated once in init)
  function canvasTex(size, draw) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function makeTextures() {
    const softCircle = canvasTex(64, (ctx) => {
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.4, 'rgba(255,255,255,0.65)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
    });
    const sparkStreak = canvasTex(64, (ctx) => {
      ctx.save(); ctx.translate(32, 32); ctx.scale(0.22, 1);
      let g = ctx.createRadialGradient(0, 0, 0, 0, 0, 29);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.3, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(-150, -32, 300, 64); ctx.restore();
      ctx.save(); ctx.translate(32, 32); ctx.scale(0.08, 0.8);
      g = ctx.createRadialGradient(0, 0, 0, 0, 0, 30);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(-420, -34, 840, 68); ctx.restore();
    });
    const smokePuff = canvasTex(64, (ctx) => {
      const rnd = mulberry32(1337); // deterministic blob layout
      for (let k = 0; k < 8; k++) {
        const cx = 32 + (rnd() * 2 - 1) * 10;
        const cy = 32 + (rnd() * 2 - 1) * 10;
        const r = 9 + rnd() * 12;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, 'rgba(255,255,255,0.42)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.fill();
      }
    });
    const leaf = canvasTex(64, (ctx) => {
      ctx.translate(32, 32);
      const g = ctx.createLinearGradient(0, -26, 0, 26);
      g.addColorStop(0, '#fdf4dd');
      g.addColorStop(1, '#c9c0a6');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, -26);
      ctx.bezierCurveTo(13, -12, 13, 11, 0, 26);
      ctx.bezierCurveTo(-13, 11, -13, -12, 0, -26);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110,100,80,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, -21); ctx.lineTo(0, 23); ctx.stroke();
    });
    const ember = canvasTex(32, (ctx) => {
      const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.22, 'rgba(255,238,205,0.9)');
      g.addColorStop(0.55, 'rgba(255,210,140,0.35)');
      g.addColorStop(1, 'rgba(255,190,110,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
    });
    return { softCircle, sparkStreak, smokePuff, leaf, ember };
  }

  // ---------------------------------------------------------------- pools
  function makePool(name, tex, blending, cap, renderOrder) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(cap * 3);
    const col = new Float32Array(cap * 3);
    const size = new Float32Array(cap);
    const alpha = new Float32Array(cap);
    const angle = new Float32Array(cap);
    const mk = (arr, itemSize) => {
      const a = new THREE.BufferAttribute(arr, itemSize);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    geo.setAttribute('position', mk(pos, 3));
    geo.setAttribute('aColor', mk(col, 3));
    geo.setAttribute('aSize', mk(size, 1));
    geo.setAttribute('aAlpha', mk(alpha, 1));
    geo.setAttribute('aAngle', mk(angle, 1));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 4000);

    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex }, uScale },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending,
      fog: false,
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = renderOrder;
    points.matrixAutoUpdate = false;
    points.updateMatrix();
    points.visible = false;
    scene.add(points);

    const pool = {
      name, cap, points,
      pos, col, size, alpha, angle,
      vx: new Float32Array(cap), vy: new Float32Array(cap), vz: new Float32Array(cap),
      life: new Float32Array(cap), maxLife: new Float32Array(cap),
      size0: new Float32Array(cap), size1: new Float32Array(cap),
      a0: new Float32Array(cap), a1: new Float32Array(cap),
      grav: new Float32Array(cap), drag: new Float32Array(cap),
      swayAmp: new Float32Array(cap), swayFreq: new Float32Array(cap),
      phase: new Float32Array(cap), blinkAmp: new Float32Array(cap),
      angVel: new Float32Array(cap),
      r0: new Float32Array(cap), g0: new Float32Array(cap), b0: new Float32Array(cap),
      r1: new Float32Array(cap), g1: new Float32Array(cap), b1: new Float32Array(cap),
      flags: new Uint8Array(cap), // bit0 = color lerp, bit1 = splash on death
      cursor: 0, live: 0, high: 0,
    };
    pools[name] = pool;
    poolOrder.push(pool);
    return pool;
  }

  // write scratch P into a pool slot (ring buffer — oldest slot is stolen when full)
  function commit(pool) {
    const i = pool.cursor;
    pool.cursor = (i + 1) % pool.cap;
    if (pool.life[i] <= 0) pool.live++;
    const i3 = i * 3;
    pool.life[i] = P.life; pool.maxLife[i] = P.life;
    pool.pos[i3] = P.x; pool.pos[i3 + 1] = P.y; pool.pos[i3 + 2] = P.z;
    pool.vx[i] = P.vx; pool.vy[i] = P.vy; pool.vz[i] = P.vz;
    pool.size0[i] = P.size0; pool.size1[i] = P.size1;
    pool.a0[i] = P.a0; pool.a1[i] = P.a1;
    pool.grav[i] = P.grav; pool.drag[i] = P.drag;
    pool.swayAmp[i] = P.swayAmp; pool.swayFreq[i] = P.swayFreq; pool.phase[i] = P.phase;
    pool.blinkAmp[i] = P.blinkAmp; pool.angVel[i] = P.angVel;
    pool.r0[i] = P.r0; pool.g0[i] = P.g0; pool.b0[i] = P.b0;
    pool.r1[i] = P.r1; pool.g1[i] = P.g1; pool.b1[i] = P.b1;
    pool.flags[i] = (P.colLerp ? 1 : 0) | (P.splash ? 2 : 0);
    pool.col[i3] = P.r0; pool.col[i3 + 1] = P.g0; pool.col[i3 + 2] = P.b0;
    pool.size[i] = P.size0;
    pool.alpha[i] = P.a0 * 0.2; // soft first frame; update pass takes over
    pool.angle[i] = P.angle;
    if (i + 1 > pool.high) pool.high = i + 1;
  }

  // ---------------------------------------------------------------- presets
  // every preset: (px, py, pz, o) where o is the normalized _o scratch
  const PRESETS = {
    blood(px, py, pz, o) {
      const n = num(o, 12), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(null, pick(BLOOD_COLS), 0.1);
        P.x = px + jit(0.1); P.y = py + jit(0.12); P.z = pz + jit(0.1);
        const sp = rr(0.8, 3.0);
        P.vx = o.dx * sp + jit(1.5); P.vz = o.dz * sp + jit(1.5);
        P.vy = rr(0.8, 2.6);
        P.grav = -7.5; P.drag = 1.2;
        P.life = rr(0.4, 0.85);
        P.size0 = rr(0.07, 0.15) * s; P.size1 = P.size0 * 0.35;
        P.a0 = 0.92;
        commit(pools.softNorm);
      }
    },

    spark(px, py, pz, o) {
      const n = num(o, 10), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xfff2d8, 0.05); colB(0xd97a2b);
        P.x = px; P.y = py; P.z = pz;
        const a = Math.random() * 6.2832, sp = rr(2.5, 6) * s;
        P.vx = Math.sin(a) * sp; P.vz = Math.cos(a) * sp;
        P.vy = rr(0.5, 3.2);
        P.grav = -9; P.drag = 2;
        P.life = rr(0.14, 0.38);
        P.size0 = rr(0.1, 0.18) * s; P.size1 = 0.03;
        P.angle = Math.random() * 6.2832; P.angVel = rr(-6, 6);
        commit(pools.sparkAdd);
      }
    },

    slashArc(px, py, pz, o) {
      const wide = o.arcDeg >= 300;
      const n = num(o, wide ? 26 : 14), s = o.scale;
      const arc = (o.arcDeg > 0 ? o.arcDeg : 110) * 0.0174533;
      const facing = Math.atan2(o.dx, o.dz);
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xfff8ec, 0.04);
        const a = facing + (n > 1 ? (k / (n - 1) - 0.5) : 0) * arc;
        const r = rr(0.95, 1.3) * s;
        P.x = px + Math.sin(a) * r; P.y = py + jit(0.12); P.z = pz + Math.cos(a) * r;
        const sp = rr(1.6, 3.0);
        P.vx = Math.sin(a) * sp; P.vz = Math.cos(a) * sp; P.vy = rr(0.2, 0.8);
        P.drag = 3;
        P.life = rr(0.13, 0.24);
        P.size0 = rr(0.16, 0.26) * s; P.size1 = 0.04;
        P.a0 = 0.85;
        P.angle = Math.random() * 6.2832; P.angVel = rr(-3, 3);
        commit(pools.sparkAdd);
      }
    },

    fireball(px, py, pz, o) {
      const n = num(o, 7), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xffb050, 0.08); colB(0x8c2a16);
        P.x = px + jit(0.12 * s); P.y = py + jit(0.12 * s); P.z = pz + jit(0.12 * s);
        P.vx = jit(1.4); P.vy = rr(0.2, 1.4); P.vz = jit(1.4);
        P.drag = 1.5;
        P.life = rr(0.22, 0.45);
        P.size0 = rr(0.22, 0.36) * s; P.size1 = 0.07;
        commit(pools.softAdd);
      }
      const ne = Math.max(2, Math.round(4 * qCount));
      for (let k = 0; k < ne; k++) {
        pReset();
        colA(null, pick(EMBER_COLS));
        P.x = px; P.y = py; P.z = pz;
        P.vx = jit(2); P.vy = rr(0.8, 2.2); P.vz = jit(2);
        P.grav = -1.5; P.drag = 0.8;
        P.life = rr(0.4, 0.9);
        P.size0 = rr(0.04, 0.08) * s; P.size1 = 0.015;
        commit(pools.ember);
      }
      if (o.follow) addFollower(o.follow, 0, s);
    },

    fireTrail(px, py, pz, o) {
      const n = num(o, 4), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xffa040, 0.1); colB(0x7e2a14);
        P.x = px + jit(0.06); P.y = py + jit(0.06); P.z = pz + jit(0.06);
        P.vx = -o.dx * 0.6 + jit(0.4); P.vy = rr(0.1, 0.6); P.vz = -o.dz * 0.6 + jit(0.4);
        P.life = rr(0.22, 0.45);
        P.size0 = rr(0.09, 0.15) * s; P.size1 = 0.02;
        commit(pools.softAdd);
      }
      if (o.follow) addFollower(o.follow, 0, s);
    },

    frostBurst(px, py, pz, o) {
      const n = num(o, 22), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xcfe6f7, 0.06); colB(0x6f9fc8);
        const a = (k / n) * 6.2832 + jit(0.2);
        P.x = px; P.y = py + rr(0, 0.3); P.z = pz;
        const sp = rr(3, 5.5) * s;
        P.vx = Math.sin(a) * sp; P.vz = Math.cos(a) * sp; P.vy = rr(0.3, 1.2);
        P.grav = -2; P.drag = 3.5;
        P.life = rr(0.35, 0.7);
        P.size0 = rr(0.1, 0.17) * s; P.size1 = 0.04;
        commit(pools.softAdd);
      }
      pReset();
      colA(o, 0xdef0ff, 0.02);
      P.x = px; P.y = py + 0.2; P.z = pz;
      P.life = 0.25; P.size0 = 0.9 * s; P.size1 = 1.6 * s; P.a0 = 0.5;
      commit(pools.softAdd);
      if (o.follow) addFollower(o.follow, 3, s);
    },

    shadowMist(px, py, pz, o) {
      const n = num(o, 9), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0x40324e, 0.12); colB(0x1c1626);
        P.x = px + jit(0.3 * s); P.y = py + rr(0, 0.5); P.z = pz + jit(0.3 * s);
        const a = Math.random() * 6.2832, sp = rr(0.3, 1.0);
        P.vx = Math.sin(a) * sp; P.vz = Math.cos(a) * sp; P.vy = rr(0.1, 0.5);
        P.drag = 0.8;
        P.life = rr(0.9, 1.6);
        P.size0 = 0.35 * s; P.size1 = 1.3 * s;
        P.a0 = 0.32; P.angVel = rr(-0.8, 0.8);
        commit(pools.smoke);
      }
      if (o.follow) addFollower(o.follow, 2, s);
    },

    heal(px, py, pz, o) {
      const n = num(o, 16), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, k % 2 ? 0xc8a24a : 0x86a85a, 0.08);
        const a = Math.random() * 6.2832, r = rr(0.15, 0.6) * s;
        P.x = px + Math.sin(a) * r; P.y = py + rr(0, 0.6); P.z = pz + Math.cos(a) * r;
        P.vy = rr(0.8, 1.6);
        P.swayAmp = 0.25; P.swayFreq = 2;
        P.life = rr(1.0, 1.7);
        P.size0 = rr(0.09, 0.14) * s; P.size1 = 0.03;
        P.a0 = 0.9;
        commit(pools.softAdd);
      }
    },

    levelup(px, py, pz, o) {
      const n = num(o, 46), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xe8c060, 0.07); colB(0xc8742a);
        const a = Math.random() * 6.2832, r = Math.random() * 0.55 * s;
        P.x = px + Math.sin(a) * r; P.y = py + rr(0, 2.2); P.z = pz + Math.cos(a) * r;
        P.vy = rr(1.2, 2.6);
        P.swayAmp = 0.12; P.swayFreq = 3;
        P.life = rr(0.9, 1.7);
        P.size0 = rr(0.1, 0.17) * s; P.size1 = 0.04;
        commit(pools.softAdd);
      }
      const n2 = Math.max(6, Math.round(18 * qCount));
      for (let k = 0; k < n2; k++) {
        pReset();
        colA(o, 0xe8c060, 0.07);
        const a = (k / n2) * 6.2832;
        P.x = px + Math.sin(a) * 0.5; P.y = py + 0.15; P.z = pz + Math.cos(a) * 0.5;
        P.vx = Math.sin(a) * 2.6; P.vz = Math.cos(a) * 2.6; P.vy = 0.5;
        P.drag = 3;
        P.life = rr(0.4, 0.6);
        P.size0 = 0.14; P.size1 = 0.03;
        commit(pools.softAdd);
      }
    },

    embers(px, py, pz, o) {
      const n = num(o, 12), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o.hasCol ? o : null, pick(EMBER_COLS), 0.1);
        P.x = px + jit(0.5 * s); P.y = py + rr(0, 0.4); P.z = pz + jit(0.5 * s);
        P.vy = rr(0.5, 1.4); P.vx = jit(0.3); P.vz = jit(0.3);
        P.swayAmp = 0.35; P.swayFreq = 1.2; P.drag = 0.3;
        P.life = rr(1.8, 3.2);
        P.size0 = rr(0.05, 0.1) * s; P.size1 = P.size0 * 0.5;
        P.a0 = 0.9;
        commit(pools.ember);
      }
    },

    smoke(px, py, pz, o) {
      const n = num(o, 7), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0x6a675f, 0.08); colB(0x4a4742);
        P.x = px + jit(0.25 * s); P.y = py + rr(0, 0.3); P.z = pz + jit(0.25 * s);
        P.vy = rr(0.4, 0.8); P.vx = jit(0.15); P.vz = jit(0.15);
        P.swayAmp = 0.15; P.swayFreq = 0.8;
        P.life = rr(1.4, 2.6);
        P.size0 = 0.4 * s; P.size1 = 1.5 * s;
        P.a0 = 0.22; P.angVel = rr(-0.5, 0.5);
        commit(pools.smoke);
      }
    },

    leaves(px, py, pz, o) {
      const n = num(o, 10), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o.hasCol ? o : null, pick(LEAF_COLS), 0.12);
        P.x = px + jit(2.5 * s); P.y = py + rr(0, 2); P.z = pz + jit(2.5 * s);
        P.vx = jit(0.3); P.vy = rr(-0.9, -0.5); P.vz = jit(0.3);
        P.swayAmp = 1.1; P.swayFreq = rr(0.7, 1.4);
        P.life = rr(3.5, 6);
        P.size0 = rr(0.1, 0.16); P.size1 = P.size0;
        P.a0 = 0.95; P.a1 = 0.4;
        P.angle = Math.random() * 6.2832; P.angVel = rr(-2.5, 2.5);
        commit(pools.leaf);
      }
    },

    rainSplash(px, py, pz, o) {
      const n = num(o, 3);
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xaebbd0, 0.05);
        P.x = px + jit(0.1); P.y = py + 0.02; P.z = pz + jit(0.1);
        P.vx = jit(0.6); P.vy = rr(0.8, 1.6); P.vz = jit(0.6);
        P.grav = -7;
        P.life = rr(0.15, 0.28);
        P.size0 = 0.05; P.size1 = 0.12;
        P.a0 = 0.5;
        commit(pools.softNorm);
      }
    },

    dust(px, py, pz, o) {
      const n = num(o, 9), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0x9a8b6f, 0.1);
        P.x = px + jit(0.25 * s); P.y = py + rr(0, 0.25); P.z = pz + jit(0.25 * s);
        const a = Math.random() * 6.2832, sp = rr(0.6, 1.8) * s;
        P.vx = Math.sin(a) * sp; P.vz = Math.cos(a) * sp; P.vy = rr(0.2, 0.7);
        P.grav = -0.8; P.drag = 2.2;
        P.life = rr(0.5, 1.0);
        P.size0 = 0.22 * s; P.size1 = 0.6 * s;
        P.a0 = 0.26;
        commit(pools.softNorm);
      }
    },

    soulWisp(px, py, pz, o) {
      const n = num(o, 3), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o.hasCol ? o : null, pick(WISP_COLS), 0.08);
        P.x = px + jit(0.5 * s); P.y = py + rr(0, 0.6); P.z = pz + jit(0.5 * s);
        P.vy = rr(0.1, 0.25);
        P.swayAmp = 0.5; P.swayFreq = 0.5;
        P.blinkAmp = 0.4;
        P.life = rr(4, 7);
        P.size0 = 0.14 * s; P.size1 = 0.09 * s;
        P.a0 = 0.75; P.a1 = 0.1;
        commit(pools.softAdd);
      }
    },

    torchFlame(px, py, pz, o) {
      const n = num(o, 4), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xffc173, 0.08); colB(0xa83a14);
        P.x = px + jit(0.06 * s); P.y = py + jit(0.04); P.z = pz + jit(0.06 * s);
        P.vy = rr(0.55, 1.0) * s; P.vx = jit(0.12); P.vz = jit(0.12);
        P.drag = 0.5;
        P.life = rr(0.22, 0.42);
        P.size0 = rr(0.16, 0.24) * s; P.size1 = 0.05;
        P.a0 = 0.9;
        commit(pools.softAdd);
      }
    },

    bossAura(px, py, pz, o) {
      const n = num(o, 22), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o.hasCol ? o : null, k % 2 ? 0xa83232 : 0x6a4080, 0.1);
        const a = Math.random() * 6.2832, r = rr(0.8, 1.4) * s;
        P.x = px + Math.sin(a) * r; P.y = py + rr(0, 1.6); P.z = pz + Math.cos(a) * r;
        P.vx = Math.cos(a) * rr(1, 2); P.vz = -Math.sin(a) * rr(1, 2); P.vy = rr(0.2, 0.8);
        P.drag = 0.5;
        P.blinkAmp = 0.2;
        P.life = rr(1.0, 1.8);
        P.size0 = rr(0.12, 0.2) * s; P.size1 = 0.05;
        P.a0 = 0.8;
        commit(pools.softAdd);
      }
      if (o.follow) addFollower(o.follow, 1, s);
    },

    fireflies(px, py, pz, o) {
      const n = num(o, 5), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o.hasCol ? o : null, k % 3 ? 0xffe08a : 0xd8e87a, 0.1);
        P.x = px + jit(1.5 * s); P.y = py + rr(0, 1); P.z = pz + jit(1.5 * s);
        P.vy = jit(0.1);
        P.swayAmp = 0.8; P.swayFreq = 0.7;
        P.blinkAmp = 1;
        P.life = rr(4, 8);
        P.size0 = rr(0.05, 0.08); P.size1 = P.size0;
        P.a0 = 0.85; P.a1 = 0.5;
        commit(pools.softAdd);
      }
    },

    lightningFlash(px, py, pz, o) {
      const n = num(o, 16), s = o.scale;
      for (let k = 0; k < n; k++) {
        pReset();
        colA(o, 0xeaf2ff, 0.04);
        P.x = px; P.y = py; P.z = pz;
        const a = Math.random() * 6.2832, sp = rr(6, 12) * s;
        P.vx = Math.sin(a) * sp; P.vz = Math.cos(a) * sp; P.vy = rr(-2, 5);
        P.drag = 4;
        P.life = rr(0.1, 0.25);
        P.size0 = rr(0.2, 0.34) * s; P.size1 = 0.05;
        P.angle = Math.random() * 6.2832;
        commit(pools.sparkAdd);
      }
      pReset();
      colA(o, 0xeaf2ff, 0);
      P.x = px; P.y = py; P.z = pz;
      P.life = 0.16; P.size0 = 1.6 * s; P.size1 = 2.6 * s; P.a0 = 0.65;
      commit(pools.softAdd);
    },
  };

  // internal fast burst (listeners) — fills _o then calls a preset
  function burst(name, x, y, z, count, scale, dx, dy, dz, colorHex) {
    if (!ready) return;
    const fn = PRESETS[name];
    if (!fn) return;
    oReset();
    if (count) _o.count = count;
    _o.scale = scale || 1;
    if (dx !== undefined) {
      _o.dx = dx; _o.dy = dy || 0; _o.dz = dz === undefined ? 1 : dz; _o.hasDir = true;
    }
    if (colorHex !== undefined) {
      _col.setHex(colorHex);
      _o.hasCol = true; _o.cr = _col.r; _o.cg = _col.g; _o.cb = _col.b;
    }
    fn(x, y, z, _o);
  }

  // ---------------------------------------------------------------- followers
  function addFollower(target, kind, scale) {
    const obj = target.isObject3D ? target : target?.object3D;
    if (!obj) return;
    for (let i = 0; i < FOLLOW_MAX; i++) {
      const f = followers[i];
      if (f.on) continue;
      f.on = true; f.obj = obj; f.kind = kind; f.scale = scale || 1;
      f.acc = 0; f.ttl = kind === 1 ? 14 : 8;
      obj.getWorldPosition(_v);
      f.lx = _v.x; f.ly = _v.y; f.lz = _v.z;
      return;
    }
  }

  function emitFollow(kind, x, y, z, s) {
    pReset();
    if (kind === 0) { // fire trail
      const r = Math.random();
      if (r < 0.62) {
        colA(null, 0xffa050, 0.1); colB(0x8c2a16);
        P.x = x + jit(0.05); P.y = y + jit(0.05); P.z = z + jit(0.05);
        P.vx = jit(0.5); P.vy = rr(0.1, 0.7); P.vz = jit(0.5);
        P.life = rr(0.18, 0.34);
        P.size0 = rr(0.12, 0.2) * s; P.size1 = 0.03;
        commit(pools.softAdd);
      } else if (r < 0.92) {
        colA(null, pick(EMBER_COLS));
        P.x = x; P.y = y; P.z = z;
        P.vx = jit(1.2); P.vy = rr(0.2, 1.2); P.vz = jit(1.2);
        P.grav = -2; P.drag = 0.8;
        P.life = rr(0.3, 0.7);
        P.size0 = rr(0.03, 0.06) * s; P.size1 = 0.012;
        commit(pools.ember);
      } else {
        colA(null, 0x55504a, 0.08); colB(0x3a3733);
        P.x = x; P.y = y + 0.05; P.z = z;
        P.vy = rr(0.2, 0.5);
        P.life = rr(0.5, 0.9);
        P.size0 = 0.15 * s; P.size1 = 0.5 * s; P.a0 = 0.14;
        commit(pools.smoke);
      }
    } else if (kind === 1) { // boss aura
      colA(null, Math.random() < 0.5 ? 0xa83232 : 0x6a4080, 0.1);
      const a = Math.random() * 6.2832, r = 0.9 * s;
      P.x = x + Math.sin(a) * r; P.y = y + rr(0.1, 1.7); P.z = z + Math.cos(a) * r;
      P.vx = Math.cos(a) * rr(0.6, 1.4); P.vz = -Math.sin(a) * rr(0.6, 1.4); P.vy = rr(0.2, 0.7);
      P.blinkAmp = 0.25;
      P.life = rr(0.7, 1.2);
      P.size0 = rr(0.1, 0.18) * s; P.size1 = 0.04;
      P.a0 = 0.7;
      commit(pools.softAdd);
    } else if (kind === 2) { // shadow trail
      colA(null, 0x35294a, 0.12); colB(0x18121f);
      P.x = x + jit(0.08); P.y = y + jit(0.08); P.z = z + jit(0.08);
      P.vx = jit(0.3); P.vy = rr(0, 0.3); P.vz = jit(0.3);
      P.life = rr(0.5, 0.9);
      P.size0 = 0.22 * s; P.size1 = 0.65 * s; P.a0 = 0.28;
      P.angVel = rr(-1, 1);
      commit(pools.smoke);
    } else { // frost trail
      colA(null, 0xcfe6f7, 0.06); colB(0x6f9fc8);
      P.x = x + jit(0.06); P.y = y + jit(0.06); P.z = z + jit(0.06);
      P.vx = jit(0.4); P.vy = rr(-0.5, 0.1); P.vz = jit(0.4);
      P.life = rr(0.4, 0.8);
      P.size0 = rr(0.07, 0.12) * s; P.size1 = 0.025;
      commit(pools.softAdd);
    }
  }

  function updateFollowers(dt) {
    for (let i = 0; i < FOLLOW_MAX; i++) {
      const f = followers[i];
      if (!f.on) continue;
      f.ttl -= dt;
      const ob = f.obj;
      if (f.ttl <= 0 || !ob || !ob.parent || ob.visible === false || ob.userData?.dead) {
        f.on = false; f.obj = null;
        continue;
      }
      ob.getWorldPosition(_v);
      f.acc += dt * FOLLOW_RATE[f.kind];
      let steps = f.acc | 0;
      if (steps > 0) {
        f.acc -= steps;
        if (steps > 10) steps = 10;
        for (let k = 1; k <= steps; k++) {
          const u = k / steps;
          emitFollow(f.kind, lerp(f.lx, _v.x, u), lerp(f.ly, _v.y, u), lerp(f.lz, _v.z, u), f.scale);
        }
      }
      f.lx = _v.x; f.ly = _v.y; f.lz = _v.z;
    }
  }

  // ---------------------------------------------------------------- torches
  function registerTorch(pos, opts) {
    const t = {
      x: pos?.x ?? pos?.[0] ?? 0,
      y: pos?.y ?? pos?.[1] ?? 0,
      z: pos?.z ?? pos?.[2] ?? 0,
      scale: opts?.scale ?? 1,
      flameCol: opts?.color ?? 0xffc173,
      on: false, accF: 0, accE: 0, accS: 0, dead: false,
    };
    torches.push(t);
    return { remove() { t.dead = true; t.on = false; } };
  }

  function evalTorches() {
    // compact out removed torches (in place)
    let w = 0;
    for (let i = 0; i < torches.length; i++) {
      if (!torches[i].dead) torches[w++] = torches[i];
    }
    torches.length = w;

    const maxActive = qMult >= 1 ? TORCH_MAX : qMult >= 0.7 ? 18 : 10;
    let count = 0;
    for (let i = 0; i < torches.length; i++) {
      const t = torches[i];
      t.on = false;
      const dx = t.x - camX, dz = t.z - camZ;
      const d2 = dx * dx + dz * dz;
      if (d2 > TORCH_RANGE2) continue;
      // insertion into nearest-N list
      let j = count < maxActive ? count : maxActive - 1;
      if (j === maxActive - 1 && count >= maxActive && d2 >= bestD2[j]) continue;
      while (j > 0 && bestD2[j - 1] > d2) {
        bestD2[j] = bestD2[j - 1]; bestIdx[j] = bestIdx[j - 1]; j--;
      }
      bestD2[j] = d2; bestIdx[j] = i;
      if (count < maxActive) count++;
    }
    for (let k = 0; k < count; k++) torches[bestIdx[k]].on = true;
  }

  function updateTorches(dt) {
    for (let i = 0; i < torches.length; i++) {
      const t = torches[i];
      if (!t.on) continue;
      const s = t.scale;
      t.accF += dt * (11 + 7 * s) * qCount;
      while (t.accF >= 1) {
        t.accF -= 1;
        pReset();
        colA(null, t.flameCol ?? 0xffc173, 0.1); colB(0xa83a14);
        P.x = t.x + jit(0.05 * s); P.y = t.y + jit(0.03); P.z = t.z + jit(0.05 * s);
        P.vy = rr(0.55, 1.05) * s; P.vx = jit(0.1); P.vz = jit(0.1);
        P.drag = 0.5;
        P.life = rr(0.22, 0.42);
        P.size0 = rr(0.16, 0.26) * s; P.size1 = 0.05;
        P.a0 = 0.9;
        commit(pools.softAdd);
      }
      t.accE += dt * 1.1;
      while (t.accE >= 1) {
        t.accE -= 1;
        pReset();
        colA(null, pick(EMBER_COLS), 0.1);
        P.x = t.x + jit(0.05); P.y = t.y + 0.1; P.z = t.z + jit(0.05);
        P.vy = rr(0.6, 1.2); P.vx = jit(0.2); P.vz = jit(0.2);
        P.swayAmp = 0.3; P.swayFreq = 1.4;
        P.life = rr(0.8, 1.8);
        P.size0 = rr(0.03, 0.06) * s; P.size1 = 0.015;
        commit(pools.ember);
      }
      if (qMult >= 0.6) {
        t.accS += dt * 1.7;
        while (t.accS >= 1) {
          t.accS -= 1;
          pReset();
          colA(null, 0x55504a, 0.08); colB(0x3a3733);
          P.x = t.x + jit(0.06); P.y = t.y + 0.3 * s; P.z = t.z + jit(0.06);
          P.vy = rr(0.4, 0.7); P.vx = jit(0.1); P.vz = jit(0.1);
          P.swayAmp = 0.12; P.swayFreq = 0.7;
          P.life = rr(1.0, 1.8);
          P.size0 = 0.22 * s; P.size1 = 0.75 * s;
          P.a0 = 0.1;
          commit(pools.smoke);
        }
      }
    }
  }

  // ---------------------------------------------------------------- ambient biome systems
  function evalAmbient() {
    const biome = biomeAt(camX, camZ);
    const night = isNight();
    const ws = Game.world.weather?.windStrength?.() ?? 0.15;
    fireflyRate = (night && pI < 0.25 && (biome === 'meadow' || biome === 'darkforest' || biome === 'lake'))
      ? 16 * qMult : 0;
    wispRate = biome === 'crypt' ? 2.2 : 0;
    leafRate = biome === 'darkforest' ? 5 * qMult * (0.7 + ws) : 0;
    pollenRate = (!night && pI < 0.1 && biome === 'meadow') ? 12 * qMult : 0;
  }

  function emitAmbient(dt) {
    if (fireflyRate > 0) {
      fireflyAcc += dt * fireflyRate;
      while (fireflyAcc >= 1) {
        fireflyAcc -= 1;
        const a = Math.random() * 6.2832, d = rr(7, 36);
        const x = camX + Math.sin(a) * d, z = camZ + Math.cos(a) * d;
        const y = Math.max(gh(x, z), 0) + rr(0.4, 2.2);
        oReset(); _o.count = 1;
        PRESETS.fireflies(x, y, z, _o);
      }
    }
    if (wispRate > 0) {
      wispAcc += dt * wispRate;
      while (wispAcc >= 1) {
        wispAcc -= 1;
        const a = Math.random() * 6.2832, d = rr(6, 30);
        const x = camX + Math.sin(a) * d, z = camZ + Math.cos(a) * d;
        const y = gh(x, z) + rr(0.5, 2.5);
        oReset(); _o.count = 1;
        PRESETS.soulWisp(x, y, z, _o);
      }
    }
    if (leafRate > 0) {
      leafAcc += dt * leafRate;
      while (leafAcc >= 1) {
        leafAcc -= 1;
        const a = Math.random() * 6.2832, d = rr(4, 28);
        const x = camX + Math.sin(a) * d, z = camZ + Math.cos(a) * d;
        const y = gh(x, z) + rr(5, 10);
        oReset(); _o.count = 1;
        PRESETS.leaves(x, y, z, _o);
      }
    }
    if (pollenRate > 0) {
      pollenAcc += dt * pollenRate;
      while (pollenAcc >= 1) {
        pollenAcc -= 1;
        const a = Math.random() * 6.2832, d = rr(3, 20);
        const x = camX + Math.sin(a) * d, z = camZ + Math.cos(a) * d;
        const y = Math.max(gh(x, z), 0) + rr(0.3, 2.5);
        pReset();
        colA(null, 0xe8d8a0, 0.1);
        P.x = x; P.y = y; P.z = z;
        P.vx = jit(0.15); P.vy = rr(-0.08, 0.12); P.vz = jit(0.15);
        P.swayAmp = 0.4; P.swayFreq = 0.5;
        P.life = rr(3.5, 5.5);
        P.size0 = rr(0.03, 0.05); P.size1 = P.size0;
        P.a0 = 0.35; P.a1 = 0.1;
        commit(pools.softAdd);
      }
    }
  }

  // ---------------------------------------------------------------- weather precipitation
  function setWeatherPrecip(type, intensity) {
    if (type === 'none' || !type) {
      pTarget = 0;
    } else {
      pTarget = clamp(intensity ?? 0, 0, 1);
      pStorm = type === 'storm';
    }
  }

  function emitRain(dt) {
    pI = damp(pI, pTarget, 2.0, dt);
    if (pI < 0.004) { pI = pTarget > 0 ? pI : 0; return; }

    const stormy = pStorm || Game.state?.weather?.type === 'storm';
    const ws = Game.world.weather?.windStrength?.() ?? 0.2;
    const driftMag = stormy ? 2 + 6.5 * ws : 2.2 * ws;
    windX = 0.8 * driftMag; windZ = 0.6 * driftMag;
    rainAngle = Math.atan2((windX * rightX + windZ * rightZ) * 0.8, 19);

    rainAcc += dt * 1400 * pI * qMult;
    let k = rainAcc | 0;
    rainAcc -= k;
    if (k > 90) k = 90;
    for (let i = 0; i < k; i++) {
      const x = camX + rr(-26, 26) + fwdX * 8;
      const z = camZ + rr(-26, 26) + fwdZ * 8;
      const gy = Math.max(gh(x, z), 0);
      let sy = camY + rr(9, 16);
      if (sy < gy + 3) sy = gy + rr(6, 10);
      const fall = rr(17, 21);
      pReset();
      colA(null, 0x9fb0c8, 0.06);
      P.x = x; P.y = sy; P.z = z;
      P.vx = windX + jit(0.4); P.vy = -fall; P.vz = windZ + jit(0.4);
      P.life = (sy - gy) / fall;
      P.size0 = rr(0.3, 0.44) * (stormy ? 1.25 : 1); P.size1 = P.size0;
      P.a0 = rr(0.16, 0.3); P.a1 = P.a0;
      P.angle = rainAngle;
      P.splash = 1;
      commit(pools.rain);
    }
  }

  function emitSplash(x, y, z) {
    pReset();
    colA(null, 0xaebbd0, 0.05);
    P.x = x; P.y = y + 0.03; P.z = z;
    P.vx = jit(0.6); P.vy = rr(0.8, 1.5); P.vz = jit(0.6);
    P.grav = -7;
    P.life = rr(0.14, 0.26);
    P.size0 = 0.05; P.size1 = 0.12;
    P.a0 = 0.45;
    commit(pools.softNorm);
  }

  // ---------------------------------------------------------------- pool simulation
  function updatePool(pool, dt, t) {
    if (pool.live === 0 && pool.high === 0) { pool.points.visible = false; return; }
    const { pos, col, size, alpha, angle, vx, vy, vz, life, maxLife, size0, size1,
      a0, a1, grav, drag, swayAmp, swayFreq, phase, blinkAmp, angVel,
      r0, g0, b0, r1, g1, b1, flags } = pool;

    const n = pool.high;
    let lastAlive = -1;
    for (let i = 0; i < n; i++) {
      let L = life[i];
      if (L <= 0) continue;
      L -= dt;
      if (L <= 0) {
        life[i] = 0;
        pool.live--;
        alpha[i] = 0;
        size[i] = 0;
        if ((flags[i] & 2) && splashBudget > 0) {
          splashBudget--;
          const i3d = i * 3;
          emitSplash(pos[i3d], pos[i3d + 1], pos[i3d + 2]);
        }
        continue;
      }
      life[i] = L;
      const age = 1 - L / maxLife[i];
      const ph = phase[i];

      let svx = vx[i], svy = vy[i], svz = vz[i];
      const dr = drag[i];
      if (dr > 0) {
        const f = 1 - dr * dt;
        if (f > 0) { svx *= f; svy *= f; svz *= f; } else { svx = svy = svz = 0; }
      }
      svy += grav[i] * dt;
      vx[i] = svx; vy[i] = svy; vz[i] = svz;

      const i3 = i * 3;
      let ox = 0, oz = 0;
      const sw = swayAmp[i];
      if (sw > 0) {
        const fq = swayFreq[i];
        ox = Math.sin(t * fq + ph) * sw * dt;
        oz = Math.cos(t * fq * 0.83 + ph * 1.7) * sw * dt;
      }
      pos[i3] += svx * dt + ox;
      pos[i3 + 1] += svy * dt;
      pos[i3 + 2] += svz * dt + oz;

      size[i] = lerp(size0[i], size1[i], age);

      let a = lerp(a0[i], a1[i], age) * Math.min(1, age * 12 + 0.15);
      const bA = blinkAmp[i];
      if (bA > 0) a *= 1 - bA * (0.5 + 0.5 * Math.sin(t * 2.7 + ph * 1.31));
      alpha[i] = a;

      if (flags[i] & 1) {
        col[i3] = lerp(r0[i], r1[i], age);
        col[i3 + 1] = lerp(g0[i], g1[i], age);
        col[i3 + 2] = lerp(b0[i], b1[i], age);
      }
      const av = angVel[i];
      if (av !== 0) angle[i] += av * dt;

      lastAlive = i;
    }
    pool.high = lastAlive + 1;

    const geo = pool.points.geometry;
    geo.setDrawRange(0, pool.high);
    pool.points.visible = pool.live > 0;
    if (pool.high > 0) {
      const at = geo.attributes;
      markRange(at.position, pool.high * 3);
      markRange(at.aColor, pool.high * 3);
      markRange(at.aSize, pool.high);
      markRange(at.aAlpha, pool.high);
      markRange(at.aAngle, pool.high);
    }
  }

  function markRange(attr, count) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count);
    attr.needsUpdate = true;
  }

  // ---------------------------------------------------------------- public spawn
  function spawn(name, pos, opts) {
    if (!ready || !pos) return;
    const fn = PRESETS[name];
    if (!fn) return;
    const px = pos.x ?? pos[0] ?? 0;
    const py = pos.y ?? pos[1] ?? 0;
    const pz = pos.z ?? pos[2] ?? 0;
    oReset();
    if (opts) {
      if (opts.count > 0) _o.count = Math.min(Math.round(opts.count), 400);
      if (opts.scale > 0) _o.scale = opts.scale;
      if (opts.arcDeg > 0) _o.arcDeg = opts.arcDeg;
      const d = opts.dir;
      if (d) {
        let dx = d.x ?? d[0] ?? 0, dy = d.y ?? d[1] ?? 0, dz = d.z ?? d[2] ?? 0;
        const len = Math.hypot(dx, dy, dz);
        if (len > 1e-5) {
          _o.dx = dx / len; _o.dy = dy / len; _o.dz = dz / len; _o.hasDir = true;
        }
      }
      if (opts.color !== undefined && opts.color !== null) {
        _col.set(opts.color);
        _o.hasCol = true; _o.cr = _col.r; _o.cg = _col.g; _o.cb = _col.b;
      }
      if (opts.follow) _o.follow = opts.follow;
    }
    fn(px, py, pz, _o);
  }

  // ---------------------------------------------------------------- event listeners
  function attachListeners() {
    const { bus, EVT } = Game;

    bus.on(EVT.DAMAGE_DEALT, (e) => {
      if (!e) return;
      let px, py, pz;
      const pt = e.point;
      if (pt) { px = pt.x ?? pt[0] ?? 0; py = pt.y ?? pt[1] ?? 0; pz = pt.z ?? pt[2] ?? 0; }
      else {
        const p = e.target?.object3D?.position;
        if (!p) return;
        px = p.x; py = p.y + 1.1; pz = p.z;
      }
      const type = e.type;
      const elemental = type === 'fire' || type === 'frost' || type === 'shadow' || type === 'poison' || type === 'arcane';
      const s = clamp(0.75 + (e.amount || 10) / 55, 0.75, 1.6) * (e.crit ? 1.3 : 1);
      const n = Math.round((e.crit ? 20 : 12) * (elemental ? 0.55 : 1));
      burst('blood', px, py, pz, n, s);
      if (type === 'fire') burst('embers', px, py, pz, 5, 0.7);
      else if (type === 'frost') burst('frostBurst', px, py, pz, 8, 0.5);
      else if (type === 'shadow') burst('shadowMist', px, py, pz, 4, 0.6);
      else if (type === 'poison') burst('dust', px, py, pz, 5, 0.7, undefined, undefined, undefined, 0x6a8a4a);
    });

    bus.on(EVT.BLOCKED, (e) => {
      const p = e?.target?.object3D?.position;
      if (!p) return;
      burst('spark', p.x, p.y + 1.15, p.z, e.perfect ? 22 : 9, e.perfect ? 1.3 : 1);
      if (e.perfect) {
        pReset();
        colA(null, 0xfff6e0, 0);
        P.x = p.x; P.y = p.y + 1.15; P.z = p.z;
        P.life = 0.14; P.size0 = 0.9; P.size1 = 1.5; P.a0 = 0.6;
        commit(pools.softAdd);
      }
    });

    bus.on(EVT.MELEE_SWING, (e) => {
      const ob = e?.source?.object3D;
      if (!ob) return;
      const ry = ob.rotation.y;
      const dx = Math.sin(ry), dz = Math.cos(ry);
      const heavy = e.kind === 'heavy';
      burst('slashArc', ob.position.x + dx * 0.3, ob.position.y + 1.25, ob.position.z + dz * 0.3,
        heavy ? 18 : 11, heavy ? 1.2 : 0.85, dx, 0, dz);
    });

    bus.on(EVT.ABILITY_USED, (e) => {
      if (!e) return;
      const ab = Game.data.ABILITIES?.[e.id];
      const preset = ab?.vfx;
      if (!preset || !PRESETS[preset]) return;
      const ob = e.source?.object3D ?? Game.entities?.player?.object3D;
      if (!ob) return;
      const ry = ob.rotation.y;
      const dx = Math.sin(ry), dz = Math.cos(ry);
      const feet = preset === 'heal' || preset === 'levelup' || preset === 'dust' || preset === 'frostBurst';
      oReset();
      _o.dx = dx; _o.dz = dz; _o.hasDir = true;
      if (ab.params?.arcDeg) _o.arcDeg = ab.params.arcDeg;
      PRESETS[preset](ob.position.x, ob.position.y + (feet ? 0.15 : 1.1), ob.position.z, _o);
    });

    bus.on(EVT.PROJECTILE_HIT, (e) => {
      const pt = e?.point;
      if (!pt) return;
      const px = pt.x ?? pt[0] ?? 0, py = pt.y ?? pt[1] ?? 0, pz = pt.z ?? pt[2] ?? 0;
      const kind = String(e.proj?.type ?? e.proj?.kind ?? '');
      if (kind.indexOf('fire') >= 0) {
        burst('fireball', px, py, pz, 6, 0.85);
        burst('embers', px, py, pz, 4, 0.6);
      } else if (kind.indexOf('frost') >= 0) {
        burst('frostBurst', px, py, pz, 12, 0.7);
      } else if (kind.indexOf('shadow') >= 0) {
        burst('shadowMist', px, py, pz, 6, 0.7);
      } else {
        burst('spark', px, py, pz, 7, 0.9);
        burst('dust', px, py, pz, 4, 0.7);
      }
    });

    bus.on(EVT.LEVEL_UP, () => {
      const p = Game.entities?.player?.object3D?.position;
      if (!p) return;
      burst('levelup', p.x, p.y + 0.1, p.z, 0, 1);
    });

    bus.on(EVT.BOSS_PHASE, (e) => {
      const ob = e?.entity?.object3D;
      if (!ob) return;
      oReset();
      _o.scale = 1 + 0.15 * (e.phase || 1);
      _o.follow = ob;
      PRESETS.bossAura(ob.position.x, ob.position.y + 0.2, ob.position.z, _o);
    });

    bus.on(EVT.QUALITY_CHANGED, (e) => {
      qMult = e?.q?.grassMult ?? Game.engine.quality?.grassMult ?? 1;
      qCount = 0.55 + 0.45 * qMult;
    });
  }

  // ---------------------------------------------------------------- module api
  return {
    name: 'particles',
    alwaysTick: true,

    init() {
      renderer = Game.engine.renderer;
      camera = Game.engine.camera;
      scene = Game.engine.scene;

      const tex = makeTextures();
      // pools by texture × blending — rain FIRST so death-splashes land in softNorm the same frame
      makePool('rain', tex.sparkStreak, THREE.NormalBlending, 1536, 20);
      makePool('softNorm', tex.softCircle, THREE.NormalBlending, 768, 18);
      makePool('smoke', tex.smokePuff, THREE.NormalBlending, 512, 18);
      makePool('leaf', tex.leaf, THREE.NormalBlending, 384, 18);
      makePool('softAdd', tex.softCircle, THREE.AdditiveBlending, 1536, 19);
      makePool('sparkAdd', tex.sparkStreak, THREE.AdditiveBlending, 768, 19);
      makePool('ember', tex.ember, THREE.AdditiveBlending, 512, 19);

      qMult = Game.engine.quality?.grassMult ?? 1;
      qCount = 0.55 + 0.45 * qMult;

      attachListeners();

      Game.debug.particleStats = () => {
        const out = { totalLive: 0 };
        for (const p of poolOrder) { out[p.name] = p.live; out.totalLive += p.live; }
        out.torches = torches.length;
        return out;
      };

      ready = true;
    },

    update(dt, t) {
      if (!ready) return;

      // shared size-attenuation factor (physical px per meter at 1 m distance)
      uScale.value = renderer.domElement.height / (2 * Math.tan(camera.fov * 0.00872665));

      // camera basis from world matrix (camera may be parented)
      const me = camera.matrixWorld.elements;
      rightX = me[0]; rightZ = me[2];
      fwdX = -me[8]; fwdZ = -me[10];
      camX = me[12]; camY = me[13]; camZ = me[14];

      splashBudget = 40;

      ambTimer -= dt;
      if (ambTimer <= 0) {
        ambTimer = 0.25;
        evalAmbient();
        evalTorches();
      }

      updateFollowers(dt);
      updateTorches(dt);
      emitAmbient(dt);
      emitRain(dt);

      for (let i = 0; i < poolOrder.length; i++) updatePool(poolOrder[i], dt, t);
    },

    spawn,
    registerTorch,
    setWeatherPrecip,
  };
}
