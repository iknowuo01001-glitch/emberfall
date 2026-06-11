// entities/creatureMesh.js — procedural monster rigs + keyframe anims (owner: creature-mesh agent)
// Builders keyed by ENEMIES[id].body: wolf, boar, bear, skeleton, wraith, bogHorror, hollowKing,
// humanoid (delegates to Game.factories.characterMesh). Rig interface mirrors characterMesh:
// { group (feet origin, +Z fwd), update(dt,t), playAnim(name), setMoveBlend(v,fast),
//   getChestWorld(out?), setTint(color|null), dispose() } (+ setPhased(bool) on wraiths).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp } from '../core/utils.js';

const PI = Math.PI;
const _chestTmp = new THREE.Vector3();
const _bm4 = new THREE.Matrix4(); // build-time only temps
const _bq = new THREE.Quaternion();
const _be = new THREE.Euler();
const _bv = new THREE.Vector3();
const _bs = new THREE.Vector3();
const _bc = new THREE.Color();

// ---------------------------------------------------------------- shared caches
const GEO = new Map();
const MATS = new Map();
let _jitterSeq = 0;

function cacheGeo(key, make) {
  let g = GEO.get(key);
  if (!g) { g = make(); GEO.set(key, g); }
  return g;
}
const gBox = (w, h, d) => cacheGeo(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const gCone = (r, h, s = 6) => cacheGeo(`c${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s));
const gCyl = (rt, rb, h, s = 7) => cacheGeo(`y${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const gIco = (r, det = 1) => cacheGeo(`i${r},${det}`, () => new THREE.IcosahedronGeometry(r, det));
const gTetra = (r) => cacheGeo(`t${r}`, () => new THREE.TetrahedronGeometry(r));
const gPlane = (w, h) => cacheGeo(`p${w},${h}`, () => new THREE.PlaneGeometry(w, h));
const gTorus = (r, t, arc) => cacheGeo(`o${r},${t},${arc}`, () =>
  new THREE.TorusGeometry(r, t, 4, 10, arc ?? PI * 2));

// Merge transformed copies of cached geometries into one (cached by key).
// parts: [geo, x, y, z, rx, ry, rz, sx?, sy?, sz?]
function gMerged(key, parts) {
  return cacheGeo(`m:${key}`, () => {
    const list = [];
    for (const p of parts) {
      // polyhedra are non-indexed while box/cyl/torus are — normalize before merging
      const g = p[0].index ? p[0].toNonIndexed() : p[0].clone();
      _be.set(p[4] || 0, p[5] || 0, p[6] || 0);
      _bq.setFromEuler(_be);
      _bv.set(p[1] || 0, p[2] || 0, p[3] || 0);
      _bs.set(p[7] ?? 1, p[8] ?? p[7] ?? 1, p[9] ?? p[7] ?? 1);
      _bm4.compose(_bv, _bq, _bs);
      g.applyMatrix4(_bm4);
      list.push(g);
    }
    const merged = mergeGeometries(list, false);
    merged.computeVertexNormals();
    return merged;
  });
}

// Lumpy organic blob: merged icosahedra with deterministic vertex displacement.
function gBlob(key, lumps, rough = 0.13) {
  return cacheGeo(`bl:${key}`, () => {
    const list = [];
    for (const [x, y, z, r] of lumps) {
      const g = gIco(r, 1).clone();
      g.translate(x, y, z);
      list.push(g);
    }
    const merged = mergeGeometries(list, false);
    const pos = merged.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const n = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
      const d = 1 + ((n - Math.floor(n)) - 0.5) * 2 * rough;
      pos.setXYZ(i, pos.getX(i) * d, pos.getY(i) * d, pos.getZ(i) * d);
    }
    pos.needsUpdate = true;
    merged.computeVertexNormals();
    return merged;
  });
}

function mat(color, o = {}) {
  const rough = o.rough ?? 0.9, metal = o.metal ?? 0, flat = o.flat ?? true;
  const em = o.emissive ?? 0, ei = o.ei ?? 1, op = o.opacity ?? 1, ds = o.double ?? false;
  const key = `${color}|${rough}|${metal}|${flat}|${em}|${ei}|${op}|${ds}`;
  let m = MATS.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color, roughness: rough, metalness: metal, flatShading: flat,
      emissive: em, emissiveIntensity: ei,
      transparent: op < 1, opacity: op,
      side: ds ? THREE.DoubleSide : THREE.FrontSide,
    });
    MATS.set(key, m);
  }
  return m;
}
const matE = (color, ei = 2.2) => mat(color, { emissive: color, ei, rough: 0.4, flat: false });

// ±6% lightness jitter quantized to 5 buckets so caches still share across a pack.
function jitter(hex) {
  const step = ((_jitterSeq++) % 5) - 2;
  if (step === 0) return hex;
  _bc.setHex(hex).offsetHSL(0, 0, step * 0.025);
  return _bc.getHex();
}

function M(parent, geo, material, x = 0, y = 0, z = 0, o = {}) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  if (o.rx || o.ry || o.rz) m.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0);
  if (o.s) m.scale.setScalar(o.s);
  if (o.sx !== undefined || o.sy !== undefined || o.sz !== undefined)
    m.scale.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  m.castShadow = o.shadow !== false;
  m.receiveShadow = o.recv ?? true;
  if (o.noTint) m.userData.noTint = true;
  parent.add(m);
  return m;
}

// ---------------------------------------------------------------- pose helpers
const eIO = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const seg = (k, a, b) => eIO(clamp((k - a) / (b - a), 0, 1));

function newBuild() {
  const group = new THREE.Group();
  const bones = [];
  const bone = (parent, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.set(rx, ry, rz);
    parent.add(g);
    bones.push(g);
    return g;
  };
  return { group, bones, bone };
}

// blend a bone toward rest+delta rotation by weight w
function rotR(b, x, y, z, w) {
  const r = b.userData.rest, e = b.rotation;
  e.x += (r.rx + x - e.x) * w;
  e.y += (r.ry + y - e.y) * w;
  e.z += (r.rz + z - e.z) * w;
}
function posR(b, x, y, z, w) {
  const r = b.userData.rest, p = b.position;
  p.x += (r.px + x - p.x) * w;
  p.y += (r.py + y - p.y) * w;
  p.z += (r.pz + z - p.z) * w;
}
function sclR(b, s, w) {
  const c = b.scale;
  c.x += (s - c.x) * w; c.y += (s - c.y) * w; c.z += (s - c.z) * w;
}

const GENERIC_ALIAS = Object.freeze({
  heavy: 'attack2', attack3: 'attack1', lunge: 'attack1', cast: 'special',
  special1: 'special', special2: 'special', blockHit: 'hit', roar: 'special',
});

// ---------------------------------------------------------------- rig driver
function makeRig(def, built) {
  const { group, bones } = built;
  if (def?.scale) group.scale.setScalar(def.scale);
  for (const b of bones) {
    b.userData.rest = {
      px: b.position.x, py: b.position.y, pz: b.position.z,
      rx: b.rotation.x, ry: b.rotation.y, rz: b.rotation.z,
    };
  }
  let blend = 0, blendT = 0, fast = 0, fastT = 0, phase = 0, selfT = 0;
  let act = null, actT = 0, actSpd = 1, dead = false, frozen = false;
  const ctx = { blend: 0, fast: 0, dead: false, t: 0, dt: 0 };

  function resetPose() {
    for (const b of bones) {
      const r = b.userData.rest;
      b.position.set(r.px, r.py, r.pz);
      b.rotation.set(r.rx, r.ry, r.rz);
    }
  }

  function resolve(name) {
    const a = built.actions[name] ?? built.actions[built.alias?.[name]];
    if (a) return a;
    const g = GENERIC_ALIAS[name];
    return g ? (built.actions[g] ?? built.actions[built.alias?.[g]] ?? null) : null;
  }

  const rig = {
    group,
    bones: built.named || {},

    setMoveBlend(v, sprinting) {
      if (dead) return;
      blendT = clamp(+v || 0, 0, 1);
      fastT = sprinting ? 1 : 0;
    },

    playAnim(name, opts) {
      if (dead || !name) return 0;
      if (name === 'idle') { blendT = 0; return 0; }
      if (name === 'walk') { blendT = 0.5; fastT = 0; return 0; }
      if (name === 'run') { blendT = 1; fastT = 0; return 0; }
      if (name === 'sprint') { blendT = 1; fastT = 1; return 0; }
      const a = resolve(name);
      if (!a) return 0;
      act = a; actT = 0;
      actSpd = opts?.speed > 0 ? opts.speed : 1;
      if (a.death) { dead = true; ctx.dead = true; blendT = 0; }
      a.start?.(ctx);
      return a.dur / actSpd;
    },

    update(dt, t) {
      if (frozen) return;
      dt = Math.min(dt || 0.016, 0.1);
      selfT += dt;
      const tt = t ?? selfT;
      const k1 = 1 - Math.exp(-9 * dt);
      blend += (blendT - blend) * k1;
      fast += (fastT - fast) * k1;
      const hz = built.stepHz ? built.stepHz(blend, fast) : 1.4 + 1.2 * fast;
      phase += dt * PI * 2 * hz * blend;
      ctx.blend = blend; ctx.fast = fast; ctx.t = tt; ctx.dt = dt;

      resetPose();
      built.loco(phase, blend, fast, tt, ctx);
      if (act) {
        actT += dt * actSpd;
        const k = clamp(actT / act.dur, 0, 1);
        const w = act.death
          ? clamp(actT / 0.1, 0, 1)
          : clamp(Math.min(actT / (act.fadeIn ?? 0.08), (act.dur - actT) / (act.fadeOut ?? 0.2), 1), 0, 1);
        act.apply(k, w, ctx);
        if (k >= 1) {
          if (act.death) frozen = true;
          else act = null;
        }
      }
      built.tick?.(dt, tt, ctx);
    },

    getChestWorld(out) {
      out = out || _chestTmp;
      out.copy(group.position);
      out.y += (built.chestH ?? 1) * group.scale.y;
      return out;
    },

    setTint: null, // installed below
    dispose() {
      for (const m of rig._owned) m.dispose?.();
      rig._owned.length = 0;
    },
    _owned: built.owned || [],
  };
  installTint(rig);
  built.extend?.(rig, ctx);
  return rig;
}

// Lazy per-rig material clones for damage tint; shared bases stay untouched.
function installTint(rig) {
  const entries = [];
  rig.group.traverse((o) => {
    if (o.isMesh && o.material && !o.userData.noTint) entries.push([o, o.material]);
  });
  let clones = null;
  rig.setTint = (color) => {
    if (color == null) {
      for (const [mesh, base] of entries) mesh.material = base;
      return;
    }
    if (!clones) clones = new Map();
    for (const [mesh, base] of entries) {
      let c = clones.get(base);
      if (!c) {
        c = base.clone();
        clones.set(base, c);
        rig._owned.push(c);
      }
      c.emissive.set(color);
      c.emissiveIntensity = 0.55;
      mesh.material = c;
    }
  };
}

// =============================================================================
//  QUADRUPEDS — wolf / boar / bear share bone layout + gait
// =============================================================================
function quadBones(B, p) {
  const body = B.bone(B.group, 0, p.bodyY, 0);
  const chest = B.bone(body, 0, p.chestY ?? 0, p.chestZ);
  const hind = B.bone(body, 0, p.hindY ?? 0, p.hindZ);
  const neck = B.bone(chest, 0, p.neckUp, p.neckFwd, p.neckRX ?? -0.35);
  const head = B.bone(neck, 0, p.headUp, p.headFwd, -(p.neckRX ?? -0.35));
  const legs = [];
  const mkLeg = (parent, x, y, z, up, lo) => {
    const hip = B.bone(parent, x, y, z);
    const knee = B.bone(hip, 0, -up, 0);
    legs.push({ hip, knee, up, lo });
    return { hip, knee };
  };
  mkLeg(chest, -p.legX, p.legY, p.legZF, p.upF, p.loF);
  mkLeg(chest, p.legX, p.legY, p.legZF, p.upF, p.loF);
  mkLeg(hind, -p.legXH, p.legYH, p.legZH, p.upH, p.loH);
  mkLeg(hind, p.legXH, p.legYH, p.legZH, p.upH, p.loH);
  // gait phase offsets: trot = diagonal pairs, gallop = front/back pairs
  legs[0].offT = 0; legs[1].offT = PI; legs[2].offT = PI; legs[3].offT = 0;
  legs[0].offG = 0; legs[1].offG = 0.5; legs[2].offG = PI + 0.4; legs[3].offG = PI;
  return { body, chest, hind, neck, head, legs };
}

function quadLoco(q, p) {
  return (ph, bl, fa, t) => {
    const amp = lerp(p.swing, p.swing * 1.45, fa) * bl;
    for (const L of q.legs) {
      const off = lerp(L.offT, L.offG, fa);
      L.hip.rotation.x += Math.sin(ph + off) * amp;
      L.knee.rotation.x += Math.max(0, -Math.cos(ph + off)) * amp * 1.15 * bl + 0.04;
    }
    const bob = Math.abs(Math.sin(ph)) * p.bob * bl;
    q.body.position.y += bob + Math.sin(t * 1.6) * 0.01 * (1 - bl);
    q.body.rotation.x += Math.sin(ph) * 0.05 * fa * bl;
    q.body.rotation.z += Math.sin(ph * 0.5) * 0.02 * bl;
    q.neck.rotation.x += -Math.sin(ph) * 0.04 * fa * bl + Math.sin(t * 0.9) * 0.03 * (1 - bl);
    q.head.rotation.y += Math.sin(t * 0.43) * 0.08 * (1 - bl);
    q.chest.rotation.y += Math.sin(ph) * 0.03 * bl;
    q.hind.rotation.y -= Math.sin(ph) * 0.03 * bl;
  };
}

function quadHit(q) {
  return {
    dur: 0.34, fadeIn: 0.04,
    apply(k, w) {
      const p = Math.sin(Math.min(k, 1) * PI);
      posR(q.body, 0, 0, -0.1 * p, w);
      rotR(q.body, -0.12 * p, 0, 0.14 * p, w);
      rotR(q.neck, 0.22 * p, 0.3 * p, 0, w);
    },
  };
}

function quadDeath(q, p) {
  return {
    dur: 1.15, death: true,
    apply(k, w) {
      const a = seg(k, 0, 0.35), b = seg(k, 0.3, 0.85);
      posR(q.body, 0, -a * 0.12 - b * (p.bodyY - p.deathY), 0, w);
      rotR(q.body, 0.12 * a - 0.06 * b, 0.15 * b, -a * 0.35 - b * 1.22, w);
      rotR(q.neck, 0.35 * b, 0, -0.3 * b, w);
      rotR(q.head, 0.3 * b, -0.4 * b, 0, w);
      for (const L of q.legs) {
        rotR(L.hip, -0.5 * b, 0, (L.hip.position.x < 0 ? -0.35 : 0.5) * b, w);
        rotR(L.knee, 1.5 * b, 0, 0, w);
      }
      if (q.jaw) rotR(q.jaw, 0.25 * b, 0, 0, w);
      if (q.tail1) rotR(q.tail1, 0.5 * b, 0, 0.3 * b, w);
    },
  };
}

// ------------------------------------------------------------------ wolf
function buildWolf(def) {
  const pal = def.palette || {};
  const fur = mat(jitter(pal.fur ?? 0x5a554c));
  const belly = mat(pal.belly ?? 0x6e685c);
  const dark = mat(0x26231f);
  const eyeI = def.id === 'direwolf' ? 3.2 : 2.2;
  const eyes = matE(pal.eyes ?? 0xc8a24a, eyeI);
  const B = newBuild();
  const p = {
    bodyY: 0.58, chestZ: 0.16, hindZ: -0.26, neckUp: 0.1, neckFwd: 0.3,
    headUp: 0.14, headFwd: 0.2, legX: 0.15, legY: -0.03, legZF: 0.16,
    upF: 0.27, loF: 0.3, legXH: 0.14, legYH: -0.06, legZH: -0.12,
    upH: 0.24, loH: 0.26, swing: 0.55, bob: 0.035, deathY: 0.24,
  };
  const q = quadBones(B, p);

  M(q.chest, gMerged('wolfChest', [
    [gBox(0.36, 0.38, 0.52), 0, 0.02, 0.04],
    [gBox(0.3, 0.12, 0.2), 0, 0.22, 0.06],
  ]), fur);
  M(q.chest, gBox(0.28, 0.12, 0.4), belly, 0, -0.18, 0.04);
  M(q.hind, gBox(0.32, 0.34, 0.4), fur, 0, 0, -0.04);
  M(q.neck, gBox(0.17, 0.19, 0.3), fur, 0, 0.04, 0.1);
  M(q.head, gMerged('wolfHead', [
    [gBox(0.2, 0.18, 0.2), 0, 0, 0.02],
    [gBox(0.11, 0.09, 0.2), 0, -0.045, 0.18],
    [gBox(0.05, 0.1, 0.03), -0.07, 0.13, -0.02, 0, 0, 0.2],
    [gBox(0.05, 0.1, 0.03), 0.07, 0.13, -0.02, 0, 0, -0.2],
  ]), fur);
  M(q.head, gBox(0.05, 0.04, 0.04), dark, 0, -0.02, 0.28);
  M(q.head, gMerged('wolfEyes', [
    [gBox(0.035, 0.03, 0.025), -0.066, 0.05, 0.121],
    [gBox(0.035, 0.03, 0.025), 0.066, 0.05, 0.121],
  ]), eyes, 0, 0, 0, { shadow: false, noTint: true });
  q.jaw = B.bone(q.head, 0, -0.07, 0.05);
  M(q.jaw, gBox(0.09, 0.045, 0.17), belly, 0, -0.01, 0.08);
  q.tail1 = B.bone(q.hind, 0, 0.06, -0.22, 0.62);
  M(q.tail1, gBox(0.07, 0.07, 0.26), fur, 0, 0, -0.12);
  q.tail2 = B.bone(q.tail1, 0, 0, -0.25, 0.25);
  M(q.tail2, gBox(0.055, 0.055, 0.22), fur, 0, 0, -0.1);
  for (const L of q.legs) {
    const front = L.up === p.upF;
    M(L.hip, gBox(front ? 0.09 : 0.11, L.up + 0.06, front ? 0.11 : 0.14), fur, 0, -L.up / 2, 0);
    M(L.knee, gMerged(front ? 'wolfLegF' : 'wolfLegH', [
      [gBox(0.065, L.lo, 0.075), 0, -L.lo / 2, 0],
      [gBox(0.08, 0.055, 0.12), 0, -L.lo + 0.027, 0.025],
    ]), fur);
  }

  const actions = {
    attack1: { // lunge bite
      dur: 0.62, fadeOut: 0.16,
      apply(k, w) {
        const wu = seg(k, 0, 0.32), st = seg(k, 0.32, 0.55), rc = seg(k, 0.6, 1);
        posR(q.body, 0, -0.06 * wu + 0.1 * st - 0.04 * rc, -0.14 * wu + 0.58 * st - 0.44 * rc, w);
        rotR(q.body, 0.1 * wu - 0.22 * st + 0.12 * rc, 0, 0, w);
        rotR(q.neck, -0.35 * wu + 0.55 * st - 0.2 * rc, 0, 0, w);
        rotR(q.head, 0.15 * wu - 0.2 * st + 0.05 * rc, 0, 0, w);
        rotR(q.jaw, 0.55 * wu - 0.5 * st - 0.05 * rc, 0, 0, w);
        rotR(q.legs[0].hip, -0.5 * st + 0.5 * rc, 0, 0, w);
        rotR(q.legs[1].hip, -0.5 * st + 0.5 * rc, 0, 0, w);
      },
    },
    attack2: { // paw swipe
      dur: 0.55,
      apply(k, w) {
        const wu = seg(k, 0, 0.3), st = seg(k, 0.3, 0.55), rc = seg(k, 0.6, 1);
        posR(q.body, 0, 0.04 * wu - 0.04 * rc, -0.08 * wu + 0.08 * rc, w);
        rotR(q.body, -0.08 * wu + 0.08 * rc, 0, -0.12 * wu + 0.2 * st - 0.08 * rc, w);
        rotR(q.legs[1].hip, -1.7 * wu + 0.9 * st + 0.8 * rc, 0, -0.5 * wu + 1.1 * st - 0.6 * rc, w);
        rotR(q.legs[1].knee, 0.9 * wu - 0.6 * st - 0.3 * rc, 0, 0, w);
        rotR(q.neck, -0.15 * wu + 0.25 * st - 0.1 * rc, -0.2 * wu + 0.35 * st - 0.15 * rc, 0, w);
      },
    },
    special: { // howl
      dur: 1.7, fadeIn: 0.25, fadeOut: 0.35,
      apply(k, w) {
        const up = seg(k, 0, 0.3) - seg(k, 0.82, 1);
        posR(q.body, 0, -0.05 * up, -0.06 * up, w);
        rotR(q.body, 0.22 * up, 0, 0, w);
        rotR(q.neck, -0.95 * up, 0, 0, w);
        rotR(q.head, -0.35 * up, 0, 0, w);
        rotR(q.jaw, 0.5 * up, 0, 0, w);
        rotR(q.tail1, -0.3 * up, 0, 0, w);
      },
    },
    hit: quadHit(q),
    death: quadDeath(q, p),
  };

  return {
    group: B.group, bones: B.bones, named: q, chestH: 0.6,
    stepHz: (bl, fa) => 1.5 + 1.3 * fa,
    loco: quadLoco(q, p),
    actions, alias: { howl: 'special', bite: 'attack1', swipe: 'attack2' },
    tick(dt, t, ctx) {
      if (ctx.dead) return;
      const wag = 0.2 + ctx.blend * 0.35;
      q.tail1.rotation.y += Math.sin(t * 3.1) * wag * 0.6;
      q.tail2.rotation.y += Math.sin(t * 3.1 - 0.6) * wag;
    },
  };
}

// ------------------------------------------------------------------ boar
function buildBoar(def) {
  const pal = def.palette || {};
  const hide = mat(jitter(pal.hide ?? 0x6e5a40));
  const brist = mat(pal.bristles ?? 0x4a3c2a, { rough: 1 });
  const tusk = mat(pal.tusks ?? 0xd8cdb4, { rough: 0.6 });
  const dark = mat(0x2a221a);
  const B = newBuild();
  const p = {
    bodyY: 0.42, chestZ: 0.13, hindZ: -0.22, neckUp: 0.03, neckFwd: 0.24,
    neckRX: -0.15, headUp: 0.02, headFwd: 0.1, legX: 0.16, legY: -0.08,
    legZF: 0.12, upF: 0.17, loF: 0.19, legXH: 0.15, legYH: -0.08, legZH: -0.08,
    upH: 0.17, loH: 0.19, swing: 0.62, bob: 0.03, deathY: 0.2,
  };
  const q = quadBones(B, p);

  M(q.chest, gBox(0.42, 0.42, 0.5), hide, 0, 0, 0.02);
  M(q.chest, gBox(0.07, 0.09, 0.62), brist, 0, 0.24, -0.08);
  M(q.hind, gBox(0.4, 0.38, 0.38), hide, 0, -0.01, -0.04);
  M(q.hind, gBox(0.04, 0.05, 0.12), brist, 0, 0.14, -0.24, { rx: 0.8 });
  M(q.head, gMerged('boarHead', [
    [gBox(0.26, 0.28, 0.24), 0, 0, 0.06],
    [gBox(0.15, 0.13, 0.16), 0, -0.05, 0.24],
    [gBox(0.06, 0.1, 0.03), -0.11, 0.16, 0, 0, 0, 0.55],
    [gBox(0.06, 0.1, 0.03), 0.11, 0.16, 0, 0, 0, -0.55],
  ]), hide);
  M(q.head, gBox(0.13, 0.11, 0.035), dark, 0, -0.05, 0.33);
  M(q.head, gBox(0.026, 0.026, 0.02), dark, -0.09, 0.07, 0.17);
  M(q.head, gBox(0.026, 0.026, 0.02), dark, 0.09, 0.07, 0.17);
  M(q.head, gCone(0.026, 0.16, 5), tusk, -0.085, -0.1, 0.26, { rx: -1.9, rz: 0.35 });
  M(q.head, gCone(0.026, 0.16, 5), tusk, 0.085, -0.1, 0.26, { rx: -1.9, rz: -0.35 });
  for (const L of q.legs) {
    M(L.hip, gBox(0.1, L.up + 0.06, 0.12), hide, 0, -L.up / 2, 0);
    M(L.knee, gMerged('boarLeg', [
      [gBox(0.07, 0.19, 0.08), 0, -0.095, 0],
      [gBox(0.085, 0.05, 0.1), 0, -0.18, 0.01],
    ]), hide);
  }

  const gore = (mirror) => ({
    dur: 0.6,
    apply(k, w) {
      const wu = seg(k, 0, 0.32), st = seg(k, 0.32, 0.55), rc = seg(k, 0.62, 1);
      const m = mirror ? -1 : 1;
      posR(q.body, 0, -0.04 * wu, -0.08 * wu + 0.3 * st - 0.22 * rc, w);
      rotR(q.neck, 0.45 * wu - 0.7 * st + 0.25 * rc, 0.3 * m * wu - 0.55 * m * st + 0.25 * m * rc, 0, w);
      rotR(q.head, 0.2 * wu - 0.45 * st + 0.25 * rc, 0, 0.3 * m * st - 0.3 * m * rc, w);
      rotR(q.body, 0.08 * wu - 0.1 * st + 0.02 * rc, 0, 0, w);
    },
  });

  const actions = {
    attack1: gore(false),
    attack2: gore(true),
    special: { // charge brace — AI drives the actual movement
      dur: 1.0, fadeIn: 0.12, fadeOut: 0.25,
      apply(k, w) {
        const c = seg(k, 0, 0.25) - seg(k, 0.85, 1);
        rotR(q.body, 0.12 * c, 0, 0, w);
        rotR(q.neck, 0.4 * c, 0, 0, w);
        rotR(q.head, 0.15 * c, 0, 0, w);
        posR(q.body, 0, -0.05 * c, 0.05 * c, w);
      },
    },
    hit: quadHit(q),
    death: quadDeath(q, p),
  };

  return {
    group: B.group, bones: B.bones, named: q, chestH: 0.45,
    stepHz: (bl, fa) => 1.6 + 1.2 * fa,
    loco: quadLoco(q, p),
    actions, alias: { charge: 'special', gore: 'attack1' },
    tick(dt, t, ctx) {
      if (ctx.dead) return;
      q.head.rotation.z += Math.sin(t * 0.9) * 0.04 * (1 - ctx.blend);
    },
  };
}

// ------------------------------------------------------------- bear / warden
function buildBear(def) {
  const pal = def.palette || {};
  const corrupted = pal.thorns !== undefined;
  const furHex = jitter(pal.fur ?? 0x4a3c30);
  const fur = mat(furHex);
  _bc.setHex(pal.hide ?? 0x5c4a3a).lerp(_bc.clone().setHex(0x57633c), corrupted ? 0.35 : 0);
  const hideMoss = mat(_bc.getHex());
  const dark = mat(0x241d16);
  const eyes = matE(pal.eyes ?? 0xd97a2b, 2.6);
  const B = newBuild();
  const p = {
    bodyY: 1.18, chestY: 0.06, chestZ: 0.24, hindY: -0.04, hindZ: -0.38,
    neckUp: 0.34, neckFwd: 0.42, headUp: 0.1, headFwd: 0.26, legX: 0.33,
    legY: -0.36, legZF: 0.2, upF: 0.44, loF: 0.46, legXH: 0.3, legYH: -0.32,
    legZH: -0.08, upH: 0.42, loH: 0.44, swing: 0.42, bob: 0.05, deathY: 0.5,
  };
  const q = quadBones(B, p);

  M(q.chest, gMerged('bearChest', [
    [gBox(0.82, 0.92, 0.85), 0, 0.08, 0],
    [gBox(0.56, 0.3, 0.5), 0, 0.6, -0.06],
  ]), fur);
  M(q.hind, gBox(0.74, 0.8, 0.62), hideMoss, 0, -0.02, -0.06);
  M(q.neck, gBox(0.42, 0.42, 0.4), fur, 0, 0.02, 0.08);
  M(q.head, gMerged('bearHead', [
    [gBox(0.4, 0.36, 0.34), 0, 0, 0.04],
    [gBox(0.21, 0.18, 0.22), 0, -0.07, 0.28],
    [gBox(0.09, 0.09, 0.05), -0.15, 0.22, -0.02],
    [gBox(0.09, 0.09, 0.05), 0.15, 0.22, -0.02],
  ]), fur);
  M(q.head, gBox(0.09, 0.06, 0.05), dark, 0, -0.04, 0.39);
  M(q.head, gMerged('bearEyes', [
    [gBox(0.05, 0.04, 0.03), -0.12, 0.05, 0.212],
    [gBox(0.05, 0.04, 0.03), 0.12, 0.05, 0.212],
  ]), eyes, 0, 0, 0, { shadow: false, noTint: true });
  q.jaw = B.bone(q.head, 0, -0.13, 0.1);
  M(q.jaw, gBox(0.17, 0.08, 0.24), dark, 0, -0.02, 0.1);
  q.tail1 = B.bone(q.hind, 0, 0.12, -0.36);
  M(q.tail1, gBox(0.12, 0.12, 0.12), fur, 0, 0, -0.04);
  for (const L of q.legs) {
    const front = L.up === p.upF;
    M(L.hip, gBox(front ? 0.27 : 0.3, L.up + 0.12, front ? 0.3 : 0.34), fur, 0, -L.up / 2 + 0.02, 0);
    M(L.knee, gMerged(front ? 'bearLegF' : 'bearLegH', [
      [gBox(0.21, L.lo, 0.24), 0, -L.lo / 2, 0],
      [gBox(0.25, 0.1, 0.32), 0, -L.lo + 0.05, 0.03],
    ]), hideMoss);
  }
  if (corrupted) {
    const thorn = mat(pal.thorns, { rough: 0.7 });
    const vein = matE(0x8aa050, 1.5);
    const spots = [
      [-0.22, 0.72, -0.1, -0.5, 0, -0.5, 0.45], [0.2, 0.76, 0.02, -0.4, 0, 0.45, 0.55],
      [0, 0.74, -0.32, -0.8, 0, 0.1, 0.5], [-0.3, 0.5, -0.3, -0.9, 0, -0.7, 0.38],
      [0.32, 0.52, -0.24, -0.9, 0, 0.7, 0.4], [-0.14, 0.6, 0.3, -0.2, 0, -0.35, 0.34],
    ];
    for (const [x, y, z, rx, ry, rz, h] of spots)
      M(q.chest, gCone(0.075, h, 5), thorn, x, y, z, { rx: rx + PI, ry, rz });
    M(q.hind, gCone(0.07, 0.42, 5), thorn, -0.2, 0.42, -0.1, { rx: PI - 0.6, rz: -0.4 });
    M(q.hind, gCone(0.06, 0.36, 5), thorn, 0.22, 0.4, 0, { rx: PI - 0.5, rz: 0.5 });
    M(q.chest, gBox(0.035, 0.5, 0.045), vein, -0.3, 0.1, 0.41, { rz: 0.3, shadow: false, noTint: true });
    M(q.chest, gBox(0.035, 0.44, 0.045), vein, 0.26, 0.0, 0.41, { rz: -0.25, shadow: false, noTint: true });
    M(q.legs[0].hip, gBox(0.03, 0.3, 0.04), vein, -0.13, -0.2, 0.12, { rz: 0.2, shadow: false, noTint: true });
    M(q.legs[3].hip, gBox(0.03, 0.28, 0.04), vein, 0.14, -0.18, -0.14, { rz: -0.2, shadow: false, noTint: true });
  }

  const actions = {
    attack1: { // heavy claw swipe
      dur: 0.75,
      apply(k, w) {
        const wu = seg(k, 0, 0.36), st = seg(k, 0.36, 0.58), rc = seg(k, 0.64, 1);
        rotR(q.body, -0.1 * wu + 0.12 * st - 0.02 * rc, -0.3 * wu + 0.62 * st - 0.32 * rc, 0, w);
        rotR(q.legs[1].hip, -1.9 * wu + 1.1 * st + 0.8 * rc, 0, -0.6 * wu + 1.3 * st - 0.7 * rc, w);
        rotR(q.legs[1].knee, 1.0 * wu - 0.7 * st - 0.3 * rc, 0, 0, w);
        posR(q.body, 0, 0.08 * wu - 0.06 * st - 0.02 * rc, -0.06 * wu + 0.2 * st - 0.14 * rc, w);
        rotR(q.neck, -0.2 * wu + 0.3 * st - 0.1 * rc, -0.25 * wu + 0.5 * st - 0.25 * rc, 0, w);
        rotR(q.jaw, 0.3 * wu - 0.2 * st - 0.1 * rc, 0, 0, w);
      },
    },
    attack2: { // rear up + slam
      dur: 1.45, fadeOut: 0.25,
      apply(k, w) {
        const up = seg(k, 0, 0.4), hold = seg(k, 0.4, 0.55), dn = seg(k, 0.55, 0.68), rc = seg(k, 0.78, 1);
        const rear = up - dn;
        posR(q.body, 0, 0.55 * rear + 0.02 * hold - 0.12 * dn + 0.1 * rc, -0.25 * rear + 0.3 * dn - 0.3 * rc, w);
        rotR(q.body, -1.05 * rear + 0.25 * dn - 0.25 * rc, 0, 0, w);
        rotR(q.legs[0].hip, 0.9 * rear - 1.3 * dn + 1.3 * rc, 0, -0.25 * rear + 0.25 * dn, w);
        rotR(q.legs[1].hip, 0.8 * rear - 1.3 * dn + 1.3 * rc, 0, 0.25 * rear - 0.25 * dn, w);
        rotR(q.legs[0].knee, 0.6 * rear - 0.4 * dn - 0.2 * rc, 0, 0, w);
        rotR(q.legs[1].knee, 0.6 * rear - 0.4 * dn - 0.2 * rc, 0, 0, w);
        rotR(q.legs[2].knee, 0.5 * rear - 0.5 * dn, 0, 0, w);
        rotR(q.legs[3].knee, 0.5 * rear - 0.5 * dn, 0, 0, w);
        rotR(q.neck, 0.55 * rear - 0.35 * dn - 0.2 * rc, 0, 0, w);
        rotR(q.jaw, 0.45 * rear - 0.35 * dn - 0.1 * rc, 0, 0, w);
      },
    },
    special: { // territorial roar
      dur: 1.3, fadeIn: 0.15, fadeOut: 0.3,
      apply(k, w) {
        const c = seg(k, 0, 0.3) - seg(k, 0.8, 1);
        posR(q.body, 0, 0.1 * c, -0.08 * c, w);
        rotR(q.body, -0.3 * c, 0, 0, w);
        rotR(q.neck, -0.45 * c, 0, 0, w);
        rotR(q.jaw, 0.6 * c, 0, 0, w);
        rotR(q.legs[0].hip, 0.3 * c, 0, 0, w);
        rotR(q.legs[1].hip, 0.3 * c, 0, 0, w);
      },
    },
    hit: quadHit(q),
    death: quadDeath(q, p),
  };

  return {
    group: B.group, bones: B.bones, named: q, chestH: 1.25,
    stepHz: (bl, fa) => 1.05 + 0.85 * fa,
    loco: quadLoco(q, p),
    actions, alias: { slam: 'attack2', rear: 'attack2' },
    tick(dt, t, ctx) {
      if (ctx.dead) return;
      q.head.rotation.y += Math.sin(t * 0.37) * 0.07 * (1 - ctx.blend);
      q.tail1.rotation.y += Math.sin(t * 2.1) * 0.15;
    },
  };
}

// =============================================================================
//  BIPEDS — shared skeleton for restless dead, fallback humanoids, Hollow King
// =============================================================================
function bipedBones(B, p) {
  const root = B.bone(B.group, 0, 0, 0);
  const pelvis = B.bone(root, 0, p.hipY, 0);
  const torso = B.bone(pelvis, 0, p.torsoLift, 0);
  const neck = B.bone(torso, 0, p.neckY, 0);
  const head = B.bone(neck, 0, p.headLift, 0);
  const armL = B.bone(torso, -p.shX, p.shY, 0, 0, 0, 0.1);
  const armR = B.bone(torso, p.shX, p.shY, 0, 0, 0, -0.1);
  const foreL = B.bone(armL, 0, -p.upArm, 0, -0.15);
  const foreR = B.bone(armR, 0, -p.upArm, 0, -0.15);
  const handL = B.bone(foreL, 0, -p.foreArm, 0);
  const handR = B.bone(foreR, 0, -p.foreArm, 0);
  const legL = B.bone(pelvis, -p.legX, 0, 0);
  const legR = B.bone(pelvis, p.legX, 0, 0);
  const shinL = B.bone(legL, 0, -p.thigh, 0);
  const shinR = B.bone(legR, 0, -p.thigh, 0);
  return { root, pelvis, torso, neck, head, armL, armR, foreL, foreR, handL, handR, legL, legR, shinL, shinR };
}

function bipedLoco(h, p) {
  return (ph, bl, fa, t) => {
    const sw = lerp(0.5, 0.85, fa) * bl;
    h.legL.rotation.x += Math.sin(ph) * sw;
    h.legR.rotation.x += Math.sin(ph + PI) * sw;
    h.shinL.rotation.x += Math.max(0, -Math.cos(ph)) * sw * 1.3 + 0.03;
    h.shinR.rotation.x += Math.max(0, -Math.cos(ph + PI)) * sw * 1.3 + 0.03;
    h.armL.rotation.x += Math.sin(ph + PI) * sw * (p.armSwing ?? 0.55);
    h.armR.rotation.x += Math.sin(ph) * sw * (p.armSwing ?? 0.55) * (p.weaponArm ? 0.35 : 1);
    h.torso.rotation.y += Math.sin(ph) * 0.07 * bl;
    h.torso.rotation.x += 0.07 * bl * fa + (p.hunch ?? 0);
    h.pelvis.position.y += Math.abs(Math.sin(ph)) * 0.045 * bl + Math.sin(t * 1.5) * 0.01 * (1 - bl);
    h.head.rotation.y += Math.sin(t * 0.4) * 0.06 * (1 - bl) - Math.sin(ph) * 0.05 * bl;
    h.armL.rotation.z += -0.04 + Math.sin(t * 1.5) * 0.015 * (1 - bl);
    h.armR.rotation.z += 0.04 - Math.sin(t * 1.5) * 0.015 * (1 - bl);
  };
}

function bipedActions(h, o = {}) {
  const two = !!o.twoHanded;
  return {
    attack1: { // horizontal slash, right arm
      dur: o.slow ? 0.85 : 0.6,
      apply(k, w) {
        const wu = seg(k, 0, 0.36), st = seg(k, 0.36, 0.58), rc = seg(k, 0.64, 1);
        rotR(h.torso, 0.05 * wu, 0.55 * wu - 1.1 * st + 0.55 * rc, 0, w);
        rotR(h.armR, -2.3 * wu + 1.5 * st + 0.8 * rc, -0.5 * wu + 0.9 * st - 0.4 * rc, -0.7 * wu + 0.85 * st - 0.15 * rc, w);
        rotR(h.foreR, -0.8 * wu + 0.7 * st + 0.1 * rc, 0, 0, w);
        if (two) {
          rotR(h.armL, -1.7 * wu + 1.2 * st + 0.5 * rc, 0.4 * wu - 0.7 * st + 0.3 * rc, 0.5 * wu - 0.5 * st, w);
          rotR(h.foreL, -0.9 * wu + 0.8 * st + 0.1 * rc, 0, 0, w);
        } else {
          rotR(h.armL, 0.3 * wu - 0.45 * st + 0.15 * rc, 0, 0.3 * wu - 0.2 * st - 0.1 * rc, w);
        }
        posR(h.root, 0, 0, 0.2 * st - 0.2 * rc, w);
        rotR(h.pelvis, 0, 0.25 * wu - 0.5 * st + 0.25 * rc, 0, w);
      },
    },
    attack2: { // overhead chop
      dur: o.slow ? 1.0 : 0.7,
      apply(k, w) {
        const wu = seg(k, 0, 0.4), st = seg(k, 0.4, 0.6), rc = seg(k, 0.68, 1);
        rotR(h.torso, -0.25 * wu + 0.55 * st - 0.3 * rc, 0, 0, w);
        rotR(h.armR, -2.9 * wu + 2.5 * st + 0.4 * rc, 0, -0.25 * wu + 0.25 * st, w);
        rotR(h.foreR, -0.6 * wu + 0.5 * st + 0.1 * rc, 0, 0, w);
        rotR(h.armL, two ? -2.7 * wu + 2.4 * st + 0.3 * rc : -0.5 * wu + 0.6 * st - 0.1 * rc, 0, two ? 0.3 * wu - 0.3 * st : 0.2 * wu, w);
        if (two) rotR(h.foreL, -0.7 * wu + 0.6 * st + 0.1 * rc, 0, 0, w);
        posR(h.pelvis, 0, -0.1 * st + 0.1 * rc, 0, w);
        rotR(h.legL, -0.25 * st + 0.25 * rc, 0, 0, w);
        rotR(h.shinL, 0.3 * st - 0.3 * rc, 0, 0, w);
      },
    },
    special: o.cast ? { // two-hand shadow cast
      dur: 1.1, fadeOut: 0.25,
      apply(k, w) {
        const wu = seg(k, 0, 0.4), st = seg(k, 0.4, 0.62), rc = seg(k, 0.72, 1);
        rotR(h.armR, -1.1 * wu - 0.9 * st + 2.0 * rc, 0, -0.4 * wu + 0.3 * st + 0.1 * rc, w);
        rotR(h.armL, -0.9 * wu - 1.1 * st + 2.0 * rc, 0, 0.4 * wu - 0.3 * st - 0.1 * rc, w);
        rotR(h.foreR, -0.9 * wu + 0.55 * st + 0.35 * rc, 0, 0, w);
        rotR(h.foreL, -0.9 * wu + 0.55 * st + 0.35 * rc, 0, 0, w);
        rotR(h.torso, -0.1 * wu + 0.2 * st - 0.1 * rc, 0, 0, w);
        posR(h.pelvis, 0, -0.06 * st + 0.06 * rc, 0, w);
      },
    } : { // unsettling rattle / war shout
      dur: 1.1, fadeIn: 0.12, fadeOut: 0.25,
      apply(k, w, ctx) {
        const c = seg(k, 0, 0.25) - seg(k, 0.8, 1);
        const sh = Math.sin(ctx.t * 34) * 0.1 * c;
        rotR(h.armL, -0.6 * c + sh, 0, 1.0 * c, w);
        rotR(h.armR, -0.6 * c - sh, 0, -1.0 * c, w);
        rotR(h.head, -0.3 * c + sh * 0.7, 0, sh, w);
        rotR(h.torso, -0.15 * c, sh * 0.5, 0, w);
      },
    },
    hit: {
      dur: 0.32, fadeIn: 0.04,
      apply(k, w) {
        const pl = Math.sin(Math.min(k, 1) * PI);
        rotR(h.torso, -0.3 * pl, 0.12 * pl, 0, w);
        rotR(h.head, -0.25 * pl, -0.2 * pl, 0, w);
        posR(h.root, 0, 0, -0.1 * pl, w);
        rotR(h.armL, 0.3 * pl, 0, 0.25 * pl, w);
        rotR(h.armR, 0.3 * pl, 0, -0.25 * pl, w);
      },
    },
    death: {
      dur: 1.25, death: true,
      apply(k, w) {
        const a = seg(k, 0, 0.35), b = seg(k, 0.3, 0.9);
        // root pitch does most of the work; pelvis only sags to ~0.3 local
        posR(h.pelvis, 0, -(0.25 * a * (1 - b)) - (h.pelvis.userData.rest.py - 0.3) * b, -0.15 * b, w);
        rotR(h.legL, -1.15 * a - 0.25 * b, 0, -0.25 * b, w);
        rotR(h.legR, -1.2 * a - 0.2 * b, 0.2 * b, 0.3 * b, w);
        rotR(h.shinL, 1.9 * a, 0, 0, w);
        rotR(h.shinR, 2.0 * a, 0, 0, w);
        rotR(h.root, 0.35 * a + 1.05 * b, 0, 0.2 * b, w);
        rotR(h.torso, 0.3 * a - 0.1 * b, 0.15 * b, 0, w);
        rotR(h.head, -0.4 * a + 0.6 * b, 0.3 * b, 0, w);
        rotR(h.armL, -0.3 * a + 0.6 * b, 0, 0.9 * b, w);
        rotR(h.armR, -0.3 * a + 0.5 * b, 0, -1.0 * b, w);
      },
    },
  };
}

// ------------------------------------------------------------------ skeleton
function buildSkeleton(def) {
  const pal = def.palette || {};
  const bone = mat(jitter(pal.bone ?? 0xcfc8b4), { rough: 0.85 });
  const rags = mat(pal.rags ?? 0x4a4540, { rough: 1, double: true });
  const rust = mat(0x6b4a33, { rough: 0.6, metal: 0.5 });
  const eyes = matE(pal.eyes ?? 0x8fd0b6, 2.4);
  const B = newBuild();
  const p = {
    hipY: 0.92, torsoLift: 0.08, neckY: 0.5, headLift: 0.1, shX: 0.21, shY: 0.42,
    upArm: 0.3, foreArm: 0.28, legX: 0.1, thigh: 0.45, shin: 0.46, armSwing: 0.4,
    hunch: 0.06, weaponArm: true,
  };
  const h = bipedBones(B, p);

  M(h.pelvis, gMerged('skelPelvis', [
    [gBox(0.26, 0.14, 0.14), 0, -0.02, 0],
    [gBox(0.08, 0.1, 0.1), -0.11, -0.1, 0],
    [gBox(0.08, 0.1, 0.1), 0.11, -0.1, 0],
  ]), bone);
  M(h.torso, gBox(0.07, 0.42, 0.08), bone, 0, 0.22, -0.01); // spine column
  const ribRZ = PI / 2 - (PI * 1.35) / 2; // arc gap centered at the spine (-Z)
  M(h.torso, gMerged('skelRibs', [
    [gTorus(0.15, 0.018, PI * 1.35), 0, 0.2, 0.01, PI / 2, 0, ribRZ],
    [gTorus(0.16, 0.018, PI * 1.35), 0, 0.28, 0.01, PI / 2, 0, ribRZ],
    [gTorus(0.15, 0.018, PI * 1.35), 0, 0.36, 0.01, PI / 2, 0, ribRZ],
    [gTorus(0.12, 0.016, PI * 1.35), 0, 0.43, 0.01, PI / 2, 0, ribRZ],
    [gBox(0.05, 0.26, 0.03), 0, 0.32, 0.16], // sternum
    [gBox(0.34, 0.05, 0.07), 0, 0.47, 0], // clavicle bar
  ]), bone);
  M(h.head, gMerged('skelSkull', [
    [gBox(0.17, 0.19, 0.18), 0, 0.08, 0],
    [gBox(0.1, 0.06, 0.05), 0, -0.005, 0.07],
  ]), bone);
  const jaw = B.bone(h.head, 0, -0.03, 0.02);
  M(jaw, gBox(0.12, 0.05, 0.12), bone, 0, -0.02, 0.02);
  M(h.head, gMerged('skelEyes', [
    [gBox(0.035, 0.035, 0.02), -0.045, 0.1, 0.092],
    [gBox(0.035, 0.035, 0.02), 0.045, 0.1, 0.092],
  ]), eyes, 0, 0, 0, { shadow: false, noTint: true });
  M(h.armR, gBox(0.14, 0.1, 0.16), rust, 0.01, 0.03, 0); // rusty pauldron
  for (const [arm, fore] of [[h.armL, h.foreL], [h.armR, h.foreR]]) {
    M(arm, gMerged('skelArm', [
      [gBox(0.05, 0.3, 0.05), 0, -0.15, 0],
      [gIco(0.04, 0), 0, -0.3, 0],
    ]), bone);
    M(fore, gBox(0.042, 0.28, 0.042), bone, 0, -0.14, 0);
  }
  M(h.foreL, gBox(0.06, 0.1, 0.05), rust, 0, -0.16, 0); // bent bracer
  M(h.handL, gBox(0.05, 0.08, 0.05), bone, 0, -0.03, 0);
  M(h.handR, gBox(0.05, 0.08, 0.05), bone, 0, -0.03, 0);
  for (const [leg, shin] of [[h.legL, h.shinL], [h.legR, h.shinR]]) {
    M(leg, gMerged('skelLeg', [
      [gBox(0.06, 0.45, 0.06), 0, -0.22, 0],
      [gIco(0.045, 0), 0, -0.45, 0],
    ]), bone);
    M(shin, gMerged('skelShin', [
      [gBox(0.05, 0.44, 0.05), 0, -0.22, 0],
      [gBox(0.06, 0.05, 0.14), 0, -0.44, 0.04],
    ]), bone);
  }
  M(h.pelvis, gPlane(0.22, 0.42), rags, 0, -0.26, 0.08, { rx: -0.1, shadow: false });
  M(h.pelvis, gPlane(0.2, 0.38), rags, 0.02, -0.24, -0.08, { rx: 0.12, shadow: false });
  M(h.armL, gPlane(0.14, 0.3), rags, -0.04, -0.1, 0.02, { rz: 0.15, shadow: false });
  // corroded blade, point-down grip
  M(h.handR, gMerged('skelSword', [
    [gCyl(0.016, 0.018, 0.1, 5), 0, 0, 0],
    [gBox(0.12, 0.025, 0.03), 0, -0.06, 0],
    [gBox(0.05, 0.5, 0.014), 0, -0.33, 0],
  ]), rust, 0, -0.04, 0);

  const actions = bipedActions(h, { cast: false });
  let twitchT = 0;

  return {
    group: B.group, bones: B.bones, named: h, chestH: 1.25,
    stepHz: (bl, fa) => 1.0 + 0.7 * fa,
    loco: bipedLoco(h, p),
    actions, alias: { rattle: 'special' },
    tick(dt, t, ctx) {
      if (ctx.dead) return;
      // restless jitter — unseeded randomness is fine for transient twitch
      if (twitchT > 0) twitchT -= dt;
      else if (Math.random() < dt * 1.3) twitchT = 0.14;
      const tw = twitchT > 0 ? 1 : 0;
      h.head.rotation.z += (Math.random() - 0.5) * (0.015 + 0.12 * tw);
      h.head.rotation.y += (Math.random() - 0.5) * 0.1 * tw;
      h.armL.rotation.x += (Math.random() - 0.5) * (0.012 + 0.1 * tw);
      h.foreR.rotation.x += (Math.random() - 0.5) * 0.08 * tw;
      jaw.rotation.x += Math.max(0, Math.sin(t * 5.3)) * 0.06 * tw + 0.02;
    },
  };
}

// ------------------------------------------------- fallback fleshed humanoid
// Used only when Game.factories.characterMesh is unavailable.
function buildFleshBiped(def, preset) {
  const pal = def.palette || {};
  const cloth = mat(jitter(pal.robe ?? pal.cloth ?? 0x5c6358));
  const leather = mat(pal.leather ?? 0x4a3c2a);
  const skin = mat(pal.skin ?? 0xc4a584, { rough: 0.85 });
  const metal = mat(pal.metal ?? 0x7a7d80, { rough: 0.45, metal: 0.7 });
  const B = newBuild();
  const p = {
    hipY: 0.95, torsoLift: 0.06, neckY: 0.52, headLift: 0.1, shX: 0.23, shY: 0.44,
    upArm: 0.3, foreArm: 0.27, legX: 0.11, thigh: 0.47, shin: 0.46, weaponArm: true,
  };
  const h = bipedBones(B, p);
  const robe = !!preset.robe;

  M(h.pelvis, gBox(0.3, 0.2, 0.2), leather, 0, -0.05, 0);
  M(h.torso, gBox(0.36, 0.5, 0.24), cloth, 0, 0.26, 0);
  if (robe) M(h.pelvis, gMerged('robeSkirt', [
    [gBox(0.38, 0.5, 0.26), 0, -0.4, 0],
    [gBox(0.42, 0.3, 0.3), 0, -0.62, 0],
  ]), cloth);
  M(h.head, gBox(0.2, 0.22, 0.2), skin, 0, 0.08, 0);
  if (preset.hood) M(h.head, gCone(0.19, 0.34, 7), cloth, 0, 0.18, -0.02, { rx: 0.18 });
  else M(h.head, gBox(0.21, 0.08, 0.21), leather, 0, 0.2, 0);
  if (preset.helm) M(h.head, gMerged('fbHelm', [
    [gBox(0.23, 0.18, 0.23), 0, 0.14, 0],
    [gBox(0.05, 0.12, 0.26), 0, 0.26, 0],
  ]), metal);
  for (const [arm, fore, hand] of [[h.armL, h.foreL, h.handL], [h.armR, h.foreR, h.handR]]) {
    M(arm, gBox(0.12, 0.32, 0.13), cloth, 0, -0.15, 0);
    M(fore, gBox(0.1, 0.28, 0.1), leather, 0, -0.13, 0);
    M(hand, gBox(0.08, 0.09, 0.08), skin, 0, -0.03, 0);
  }
  for (const [leg, shin] of [[h.legL, h.shinL], [h.legR, h.shinR]]) {
    M(leg, gBox(0.14, 0.46, 0.15), robe ? cloth : leather, 0, -0.23, 0);
    M(shin, gMerged('fbShin', [
      [gBox(0.11, 0.44, 0.12), 0, -0.22, 0],
      [gBox(0.12, 0.07, 0.2), 0, -0.42, 0.04],
    ]), leather);
  }
  if (preset.cloak) {
    const ck = mat(pal.cloth ?? 0x7a2a26, { rough: 1, double: true });
    M(h.torso, gPlane(0.42, 0.95), ck, 0, 0.05, -0.16, { rx: 0.12, shadow: false });
  }
  // simple weapon prop
  const wpn = preset.fallbackWeapon;
  if (wpn === 'bow') {
    M(h.handL, gMerged('fbBow', [
      [gBox(0.025, 0.45, 0.04), 0, 0.21, 0.05, -0.35],
      [gBox(0.025, 0.45, 0.04), 0, -0.21, 0.05, 0.35],
      [gBox(0.006, 0.78, 0.006), 0, 0, -0.025],
    ]), leather, 0, 0, 0);
  } else if (wpn) {
    const L = wpn === 'greatsword' ? 1.1 : wpn === 'dagger' ? 0.32 : 0.62;
    const parts = [[gCyl(0.016, 0.018, wpn === 'greatsword' ? 0.3 : 0.12, 5), 0, 0.02, 0]];
    if (wpn === 'axe') {
      parts.push([gCyl(0.02, 0.022, 0.62, 5), 0, -0.2, 0], [gBox(0.2, 0.16, 0.03), 0.1, -0.42, 0]);
    } else {
      parts.push([gBox(wpn === 'greatsword' ? 0.18 : 0.12, 0.03, 0.04), 0, -0.05, 0],
        [gBox(wpn === 'greatsword' ? 0.07 : 0.05, L, 0.015), 0, -0.07 - L / 2, 0]);
    }
    M(h.handR, gMerged('fbW' + wpn, parts), metal, 0, -0.02, 0);
  }
  if (preset.sigil) {
    const sg = matE(pal.trim ?? 0x8c7a4a, 1.8);
    M(h.torso, gTorus(0.06, 0.016), sg, 0, 0.3, 0.135, { shadow: false, noTint: true });
  }

  return {
    group: B.group, bones: B.bones, named: h, chestH: 1.18,
    stepHz: (bl, fa) => 1.05 + 0.75 * fa,
    loco: bipedLoco(h, p),
    actions: bipedActions(h, { cast: !!preset.cast, twoHanded: preset.fallbackWeapon === 'greatsword' }),
    alias: {},
    tick() {},
  };
}

// ------------------------------------------------------------- Hollow King
function buildHollowKing(def) {
  const pal = def.palette || {};
  const armor = mat(pal.armor ?? 0x2e3236, { rough: 0.6, metal: 0.4 });
  const armor2 = mat(0x232629, { rough: 0.65, metal: 0.35 });
  const cloak = mat(pal.cloak ?? 0x1c2230, { rough: 1, double: true });
  const trim = matE(pal.crown ?? 0xd97a2b, 1.9);
  const eyes = matE(pal.eyes ?? 0xe8943a, 3.2);
  const blade = mat(0x3c4046, { rough: 0.35, metal: 0.85 });
  const B = newBuild();
  const p = {
    hipY: 1.38, torsoLift: 0.1, neckY: 0.74, headLift: 0.12, shX: 0.36, shY: 0.62,
    upArm: 0.52, foreArm: 0.5, legX: 0.17, thigh: 0.66, shin: 0.72,
    armSwing: 0.3, weaponArm: true,
  };
  const h = bipedBones(B, p);

  M(h.pelvis, gMerged('hkFaulds', [
    [gBox(0.5, 0.16, 0.34), 0, -0.02, 0],
    [gBox(0.56, 0.15, 0.38), 0, -0.16, 0],
    [gBox(0.62, 0.15, 0.42), 0, -0.3, 0],
  ]), armor2);
  M(h.torso, gBox(0.52, 0.62, 0.32), armor2, 0, 0.42, 0);
  M(h.torso, gBox(0.56, 0.4, 0.36), armor, 0, 0.52, 0.01);
  M(h.torso, gBox(0.3, 0.13, 0.24), armor, 0, 0.78, 0.02); // gorget
  M(h.torso, gBox(0.04, 0.52, 0.02), trim, 0, 0.44, 0.185, { shadow: false, noTint: true });
  M(h.torso, gBox(0.4, 0.03, 0.02), trim, 0, 0.66, 0.19, { shadow: false, noTint: true });
  // helm + furnace eyes + crown
  M(h.head, gMerged('hkHelm', [
    [gBox(0.27, 0.32, 0.29), 0, 0.12, 0],
    [gBox(0.31, 0.06, 0.33), 0, 0.0, 0],
  ]), armor);
  M(h.head, gMerged('hkEyes', [
    [gBox(0.06, 0.026, 0.02), -0.065, 0.13, 0.15],
    [gBox(0.06, 0.026, 0.02), 0.065, 0.13, 0.15],
  ]), eyes, 0, 0, 0, { shadow: false, noTint: true });
  M(h.head, gTorus(0.155, 0.025), armor2, 0, 0.27, 0, { rx: PI / 2 });
  M(h.head, gTorus(0.15, 0.012), trim, 0, 0.3, 0, { rx: PI / 2, shadow: false, noTint: true });
  M(h.head, gMerged('hkSpikes', [
    [gCone(0.025, 0.12, 4), 0, 0.36, 0.14],
    [gCone(0.025, 0.12, 4), -0.13, 0.36, -0.06],
    [gCone(0.025, 0.12, 4), 0.13, 0.36, -0.06],
  ]), armor2);
  // orbiting crown shards
  const crownOrbit = B.bone(h.head, 0, 0.46, 0);
  const shards = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * PI * 2;
    const sb = B.bone(crownOrbit, Math.cos(a) * 0.3, 0, Math.sin(a) * 0.3);
    M(sb, gTetra(0.07), trim, 0, 0, 0, { shadow: false, noTint: true });
    shards.push(sb);
  }
  // pauldrons + arms
  for (const [arm, fore, hand, sgn] of [[h.armL, h.foreL, h.handL, -1], [h.armR, h.foreR, h.handR, 1]]) {
    M(arm, gMerged('hkPauldron', [
      [gBox(0.32, 0.18, 0.36), 0, 0.08, 0],
      [gBox(0.26, 0.14, 0.3), 0, -0.06, 0],
    ]), armor, sgn * 0.04, 0.02, 0);
    M(arm, gBox(0.26, 0.025, 0.3), trim, sgn * 0.04, 0.13, 0, { shadow: false, noTint: true });
    M(arm, gBox(0.15, 0.5, 0.17), armor2, 0, -0.28, 0);
    M(fore, gMerged('hkFore', [
      [gBox(0.13, 0.46, 0.15), 0, -0.23, 0],
      [gBox(0.17, 0.18, 0.19), 0, -0.42, 0],
    ]), armor);
  }
  // legs
  for (const [leg, shin] of [[h.legL, h.shinL], [h.legR, h.shinR]]) {
    M(leg, gBox(0.21, 0.68, 0.23), armor2, 0, -0.32, 0);
    M(leg, gBox(0.23, 0.2, 0.25), armor, 0, -0.12, 0.01);
    M(shin, gMerged('hkShin', [
      [gBox(0.18, 0.7, 0.2), 0, -0.34, 0],
      [gBox(0.2, 0.12, 0.32), 0, -0.66, 0.05],
    ]), armor);
  }
  // tattered cape, three strips
  const cape = [];
  for (const [x, len] of [[-0.2, 1.5], [0, 1.62], [0.2, 1.45]]) {
    const cb = B.bone(h.torso, x, 0.7, -0.2, 0.14);
    M(cb, gPlane(0.21, len), cloak, 0, -len / 2, 0, { shadow: false });
    cape.push(cb);
  }
  // 2 m rune greatsword in right hand, point down at rest
  const sword = B.bone(h.handR, 0, -0.05, 0.02, -0.4);
  M(sword, gMerged('hkSword', [
    [gCyl(0.03, 0.034, 0.46, 6), 0, 0.18, 0],
    [gIco(0.05, 0), 0, 0.42, 0],
    [gBox(0.36, 0.06, 0.09), 0, -0.06, 0],
    [gBox(0.13, 1.42, 0.03), 0, -0.82, 0],
    [gCone(0.058, 0.14, 4), 0, -1.575, 0, PI, PI / 4],
  ]), blade);
  M(sword, gBox(0.035, 1.25, 0.034), trim, -0.035, -0.78, 0, { shadow: false, noTint: true });
  M(sword, gBox(0.035, 1.25, 0.034), trim, 0.035, -0.78, 0, { shadow: false, noTint: true });

  const actions = bipedActions(h, { twoHanded: true, slow: true });
  actions.special1 = { // summon — left hand raised, calling the restless
    dur: 2.1, fadeIn: 0.2, fadeOut: 0.35,
    apply(k, w) {
      const c = seg(k, 0, 0.3) - seg(k, 0.85, 1);
      rotR(h.armL, -2.9 * c, 0, 0.35 * c, w);
      rotR(h.foreL, -0.3 * c, 0, 0, w);
      rotR(h.torso, -0.12 * c, -0.2 * c, 0, w);
      rotR(h.head, -0.3 * c, 0, 0, w);
      rotR(h.armR, 0.25 * c, 0, -0.2 * c, w);
    },
  };
  actions.special2 = { // emberstorm — channel, then a full-body whirl
    dur: 2.6, fadeIn: 0.15, fadeOut: 0.3,
    apply(k, w) {
      const raise = seg(k, 0, 0.28) - seg(k, 0.86, 1);
      const spin = seg(k, 0.3, 0.82);
      rotR(h.armR, -2.4 * raise, 0, -0.9 * raise, w);
      rotR(h.armL, -1.2 * raise, 0, 0.9 * raise, w);
      rotR(h.torso, -0.1 * raise, spin * PI * 4, 0, w);
      rotR(h.pelvis, 0, spin * PI * 2, 0, w);
      rotR(h.head, -0.25 * raise, 0, 0, w);
      rotR(h.legL, -0.2 * raise, 0, -0.2 * raise, w);
      rotR(h.legR, -0.2 * raise, 0, 0.2 * raise, w);
      posR(h.pelvis, 0, -0.12 * raise, 0, w);
    },
  };
  actions.kneel = { // phase transition — down on one knee, blade planted
    dur: 2.4, fadeIn: 0.3, fadeOut: 0.45,
    apply(k, w) {
      const c = seg(k, 0, 0.3) - seg(k, 0.8, 1);
      posR(h.pelvis, 0, -0.52 * c, -0.05 * c, w);
      rotR(h.legR, -1.5 * c, 0, 0, w);
      rotR(h.shinR, 1.6 * c, 0, 0, w);
      rotR(h.legL, -0.5 * c, 0, -0.15 * c, w);
      rotR(h.shinL, 1.4 * c, 0, 0, w);
      rotR(h.torso, 0.3 * c, 0, 0, w);
      rotR(h.head, 0.45 * c, 0, 0, w);
      rotR(h.armR, -0.45 * c, 0, -0.25 * c, w);
      rotR(h.foreR, -0.5 * c, 0, 0, w);
      rotR(sword, 0.75 * c, 0, 0, w);
      rotR(h.armL, 0.2 * c, 0, 0.3 * c, w);
    },
  };
  actions.special = actions.special1;

  return {
    group: B.group, bones: B.bones, named: h, chestH: 1.72,
    stepHz: (bl, fa) => 0.8 + 0.55 * fa,
    loco: bipedLoco(h, p),
    actions,
    alias: { summon: 'special1', emberstorm: 'special2', phase: 'kneel', cast: 'special1' },
    tick(dt, t, ctx) {
      crownOrbit.rotation.y = t * 1.35;
      for (let i = 0; i < 3; i++) {
        shards[i].position.y = Math.sin(t * 2.2 + i * 2.1) * 0.05;
        shards[i].rotation.x = t * (1.6 + i * 0.35);
        shards[i].rotation.z = t * 0.9;
      }
      if (ctx.dead) return;
      for (let i = 0; i < cape.length; i++)
        cape[i].rotation.x += Math.sin(t * 1.25 + i * 0.9) * 0.05 + ctx.blend * 0.4;
      h.torso.position.y += Math.sin(t * 1.1) * 0.012 * (1 - ctx.blend);
    },
  };
}

// ------------------------------------------------------------------ wraith
function buildWraith(def) {
  const pal = def.palette || {};
  // per-rig clones — phasing and dissolve animate opacity per instance
  const owned = [];
  const own = (m) => { const c = m.clone(); owned.push(c); return c; };
  const shroud = own(mat(pal.shroud ?? 0x1c2638, { rough: 1, opacity: 0.82 }));
  const cloth = own(mat(pal.cloth ?? 0x2e3442, { rough: 1, opacity: 0.82, double: true }));
  const claw = own(mat(0xb8b2a4, { rough: 0.7, opacity: 0.82 }));
  const eyes = own(matE(pal.eyes ?? 0x8fd0b6, 2.8));
  eyes.transparent = true;
  for (const m of [shroud, cloth, claw]) { m.transparent = true; m.depthWrite = false; }
  const fadeMats = [shroud, cloth, claw];

  const B = newBuild();
  const body = B.bone(B.group, 0, 1.0, 0);
  M(body, gCyl(0.16, 0.3, 0.55, 7), shroud, 0, 0.1, 0, { shadow: false });
  M(body, gBox(0.42, 0.16, 0.24), shroud, 0, 0.38, 0);
  const head = B.bone(body, 0, 0.5, 0);
  M(head, gCone(0.21, 0.5, 7, 1), shroud, 0, 0.16, -0.01, { rx: 0.1, shadow: false });
  M(head, gIco(0.13, 0), own(mat(0x0a0c10, { rough: 1, opacity: 0.9 })), 0, 0.0, 0.04, { sz: 0.7, shadow: false });
  M(head, gMerged('wraithEyes', [
    [gBox(0.04, 0.035, 0.02), -0.055, 0.02, 0.17],
    [gBox(0.04, 0.035, 0.02), 0.055, 0.02, 0.17],
  ]), eyes, 0, 0, 0, { shadow: false, noTint: true });
  const armL = B.bone(body, -0.25, 0.36, 0.04, -0.3, 0, 0.35);
  const armR = B.bone(body, 0.25, 0.36, 0.04, -0.3, 0, -0.35);
  const foreL = B.bone(armL, 0, -0.32, 0, -0.5);
  const foreR = B.bone(armR, 0, -0.32, 0, -0.5);
  for (const [a, f] of [[armL, foreL], [armR, foreR]]) {
    M(a, gBox(0.07, 0.34, 0.07), cloth, 0, -0.16, 0, { shadow: false });
    M(f, gMerged('wraithClaw', [
      [gBox(0.055, 0.3, 0.055), 0, -0.14, 0],
      [gCone(0.012, 0.11, 4), -0.025, -0.33, 0.01, PI],
      [gCone(0.012, 0.12, 4), 0, -0.34, -0.015, PI],
      [gCone(0.012, 0.11, 4), 0.025, -0.33, 0.01, PI],
    ]), claw, 0, 0, 0, { shadow: false });
  }
  // 6 hanging tattered strips, two segments each
  const strips = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * PI * 2 + 0.26;
    const s1 = B.bone(body, Math.cos(a) * 0.18, -0.16, Math.sin(a) * 0.16, 0.06 * Math.sin(a));
    M(s1, gPlane(0.15, 0.5), i % 2 ? cloth : shroud, 0, -0.25, 0, { ry: a + PI / 2, shadow: false });
    const s2 = B.bone(s1, 0, -0.5, 0);
    M(s2, gPlane(0.12, 0.42), i % 2 ? shroud : cloth, 0, -0.21, 0, { ry: a + PI / 2, shadow: false });
    strips.push({ s1, s2, ph: i * 1.05 });
  }

  const ws = { phased: false, op: 0.82 };
  const named = { body, head, armL, armR, foreL, foreR };

  const actions = {
    attack1: { // claw rake
      dur: 0.55,
      apply(k, w) {
        const wu = seg(k, 0, 0.34), st = seg(k, 0.34, 0.56), rc = seg(k, 0.62, 1);
        rotR(armR, -2.2 * wu + 1.6 * st + 0.6 * rc, 0, -0.8 * wu + 1.2 * st - 0.4 * rc, w);
        rotR(foreR, -0.9 * wu + 0.6 * st + 0.3 * rc, 0, 0, w);
        rotR(body, 0.08 * wu - 0.16 * st + 0.08 * rc, 0.4 * wu - 0.8 * st + 0.4 * rc, 0, w);
        posR(body, 0, 0, -0.08 * wu + 0.34 * st - 0.26 * rc, w);
      },
    },
    attack2: { // both claws converge
      dur: 0.7,
      apply(k, w) {
        const wu = seg(k, 0, 0.38), st = seg(k, 0.38, 0.6), rc = seg(k, 0.66, 1);
        rotR(armL, -1.9 * wu + 1.4 * st + 0.5 * rc, 0, 1.4 * wu - 1.6 * st + 0.2 * rc, w);
        rotR(armR, -1.9 * wu + 1.4 * st + 0.5 * rc, 0, -1.4 * wu + 1.6 * st - 0.2 * rc, w);
        rotR(foreL, -0.8 * wu + 0.55 * st + 0.25 * rc, 0, 0, w);
        rotR(foreR, -0.8 * wu + 0.55 * st + 0.25 * rc, 0, 0, w);
        posR(body, 0, 0.1 * wu - 0.06 * st - 0.04 * rc, -0.1 * wu + 0.42 * st - 0.32 * rc, w);
        rotR(head, -0.25 * wu + 0.35 * st - 0.1 * rc, 0, 0, w);
      },
    },
    special: { // shriek
      dur: 1.2, fadeIn: 0.15, fadeOut: 0.3,
      apply(k, w) {
        const c = seg(k, 0, 0.3) - seg(k, 0.8, 1);
        rotR(armL, -1.1 * c, 0, 1.5 * c, w);
        rotR(armR, -1.1 * c, 0, -1.5 * c, w);
        rotR(head, -0.5 * c, 0, 0, w);
        posR(body, 0, 0.16 * c, 0, w);
        for (const s of strips) rotR(s.s1, 0.7 * c, 0, 0, w * 0.6);
      },
    },
    hit: {
      dur: 0.3, fadeIn: 0.04,
      apply(k, w) {
        const pl = Math.sin(Math.min(k, 1) * PI);
        posR(body, 0, 0.05 * pl, -0.16 * pl, w);
        rotR(body, -0.2 * pl, 0.3 * pl, 0, w);
      },
    },
    death: { // dissolve — scale down, fade out, slow spin upward
      dur: 1.7, death: true,
      apply(k, w) {
        const e = eIO(k);
        sclR(body, 1 - 0.55 * e, w);
        posR(body, 0, 0.5 * e, 0, w);
        rotR(body, 0, e * 2.6, 0, w);
        rotR(armL, -0.5 * e, 0, 1.2 * e, w);
        rotR(armR, -0.5 * e, 0, -1.2 * e, w);
        const op = 0.82 * (1 - e);
        for (const m of fadeMats) m.opacity = op;
        eyes.opacity = Math.max(0, 1 - e * 1.2);
        ws.op = op;
      },
    },
  };

  return {
    group: B.group, bones: B.bones, named, chestH: 1.15, owned,
    stepHz: () => 0,
    loco(ph, bl, fa, t) {
      body.rotation.x += 0.14 * bl;
      head.rotation.x -= 0.1 * bl;
      armL.rotation.x += -0.2 * bl;
      armR.rotation.x += -0.2 * bl;
      for (const s of strips) {
        s.s1.rotation.x += 0.45 * bl;
        s.s2.rotation.x += 0.3 * bl;
      }
    },
    actions, alias: { shriek: 'special' },
    tick(dt, t, ctx) {
      if (ctx.dead) return;
      body.position.y += Math.sin(t * 1.7) * 0.07 + Math.sin(t * 3.1) * 0.03 * ctx.blend;
      body.rotation.z += Math.sin(t * 0.9) * 0.03;
      for (const s of strips) {
        s.s1.rotation.x += Math.sin(t * 1.8 + s.ph) * 0.1;
        s.s1.rotation.z += Math.cos(t * 1.4 + s.ph) * 0.08;
        s.s2.rotation.x += Math.sin(t * 2.1 + s.ph + 0.7) * 0.12;
      }
      // phase shift: damp opacity toward target
      const target = ws.phased ? 0.25 : 0.82;
      ws.op += (target - ws.op) * (1 - Math.exp(-7 * dt));
      for (const m of fadeMats) m.opacity = ws.op;
      eyes.emissiveIntensity = ws.phased ? lerp(eyes.emissiveIntensity, 1.0, 0.1) : lerp(eyes.emissiveIntensity, 2.8, 0.1);
    },
    extend(rig) {
      rig.setPhased = (b) => { ws.phased = !!b; };
    },
  };
}

// --------------------------------------------------------------- bog horror
function buildBogHorror(def) {
  const pal = def.palette || {};
  const hide = mat(jitter(pal.hide ?? 0x424d36));
  const hideDark = mat(0x333d2a);
  const moss = mat(pal.moss ?? 0x57633c, { rough: 1 });
  const weed = mat(0x3d4a2c, { rough: 1, double: true });
  const maw = mat(pal.maw ?? 0x6e2a24, { rough: 0.95 });
  const eyes = matE(pal.eyes ?? 0xc2d98a, 2.4);
  const B = newBuild();
  const body = B.bone(B.group, 0, 0.78, 0, 0.12);

  M(body, gBlob('bogCore', [
    [0, 0, 0, 0.5], [-0.3, 0.24, -0.06, 0.34], [0.3, 0.27, 0, 0.36],
    [0, 0.3, -0.3, 0.38], [0, -0.28, 0.04, 0.42],
  ]), hide);
  M(body, gIco(0.22, 1), moss, -0.18, 0.42, -0.18, { sy: 0.5 });
  M(body, gIco(0.18, 1), moss, 0.3, 0.34, -0.22, { sy: 0.55 });
  M(body, gMerged('bogEyes', [
    [gBox(0.05, 0.045, 0.03), -0.11, 0.26, 0.43],
    [gBox(0.06, 0.05, 0.03), 0.13, 0.34, 0.4],
  ]), eyes, 0, 0, 0, { shadow: false, noTint: true });
  M(body, gBox(0.22, 0.07, 0.08), maw, 0.02, 0.12, 0.52, { rz: -0.12 });
  // big club arm (right)
  const armR = B.bone(body, 0.46, 0.26, 0.1, 0, 0, -0.5);
  M(armR, gBox(0.22, 0.5, 0.24), hide, 0, -0.22, 0);
  const club = B.bone(armR, 0, -0.5, 0, -0.25);
  M(club, gBlob('bogClub', [
    [0, -0.18, 0, 0.18], [0, -0.42, 0.02, 0.26], [0.05, -0.6, 0, 0.2],
  ]), hideDark);
  // tendril arm (left), three lashing segments
  const t1 = B.bone(body, -0.44, 0.24, 0.1, 0, 0, 0.6);
  M(t1, gBox(0.12, 0.36, 0.13), hide, 0, -0.16, 0);
  const t2 = B.bone(t1, 0, -0.35, 0, 0, 0, 0.25);
  M(t2, gBox(0.09, 0.34, 0.1), hideDark, 0, -0.15, 0);
  const t3 = B.bone(t2, 0, -0.33, 0, 0, 0, 0.25);
  M(t3, gMerged('bogTip', [
    [gBox(0.06, 0.3, 0.07), 0, -0.13, 0],
    [gCone(0.035, 0.14, 5), 0, -0.32, 0, PI],
  ]), hideDark);
  // weed strands
  const weeds = [];
  for (const [x, y, z, r] of [[-0.3, 0.45, 0.1, 0.3], [0.34, 0.42, -0.05, -0.4], [0.05, 0.5, -0.3, PI], [-0.15, 0.2, 0.4, 0.1]]) {
    const wb = B.bone(body, x, y, z, 0.15, r);
    M(wb, gPlane(0.12, 0.45), weed, 0, -0.22, 0, { shadow: false });
    weeds.push(wb);
  }
  // stumpy legs under the mass skirt
  const legL = B.bone(body, -0.22, -0.5, 0.02, -0.12);
  const legR = B.bone(body, 0.22, -0.5, 0.02, -0.12);
  M(legL, gBox(0.2, 0.42, 0.24), hideDark, 0, -0.1, 0);
  M(legR, gBox(0.2, 0.42, 0.24), hideDark, 0, -0.1, 0);

  const named = { body, armR, club, t1, t2, t3, legL, legR };

  const actions = {
    attack1: { // club slam
      dur: 0.95,
      apply(k, w) {
        const wu = seg(k, 0, 0.42), st = seg(k, 0.42, 0.6), rc = seg(k, 0.7, 1);
        rotR(armR, -2.5 * wu + 2.2 * st + 0.3 * rc, 0.3 * wu - 0.3 * st, 0.5 * wu - 0.35 * st - 0.15 * rc, w);
        rotR(club, -0.6 * wu + 0.5 * st + 0.1 * rc, 0, 0, w);
        rotR(body, -0.18 * wu + 0.4 * st - 0.22 * rc, -0.25 * wu + 0.45 * st - 0.2 * rc, 0, w);
        posR(body, 0, 0.1 * wu - 0.22 * st + 0.12 * rc, -0.05 * wu + 0.2 * st - 0.15 * rc, w);
      },
    },
    attack2: { // tendril whip
      dur: 0.72,
      apply(k, w) {
        const wu = seg(k, 0, 0.35), st = seg(k, 0.35, 0.58), rc = seg(k, 0.64, 1);
        rotR(t1, -1.2 * wu + 0.8 * st + 0.4 * rc, 0.9 * wu - 2.0 * st + 1.1 * rc, 0.4 * wu - 0.4 * st, w);
        rotR(t2, -0.8 * wu + 1.1 * st - 0.3 * rc, 0.4 * wu - 1.0 * st + 0.6 * rc, 0, w);
        rotR(t3, -0.6 * wu + 1.2 * st - 0.6 * rc, 0, 0, w);
        rotR(body, 0, 0.35 * wu - 0.7 * st + 0.35 * rc, -0.08 * wu + 0.12 * st - 0.04 * rc, w);
      },
    },
    special: { // rise from the marsh
      dur: 1.5, fadeIn: 0.05, fadeOut: 0.35,
      apply(k, w, ctx) {
        const up = 1 - seg(k, 0.1, 0.75);
        const shudder = Math.sin(ctx.t * 22) * 0.04 * up;
        posR(body, shudder, -0.95 * up, 0, w);
        sclR(body, 1 - 0.35 * up, w);
        rotR(body, 0.35 * up + shudder, 0, 0, w);
        rotR(armR, 0.5 * up, 0, -0.4 * up, w);
        rotR(t1, 0.5 * up, 0, 0.5 * up, w);
      },
    },
    hit: {
      dur: 0.34, fadeIn: 0.04,
      apply(k, w) {
        const pl = Math.sin(Math.min(k, 1) * PI);
        posR(body, 0, -0.06 * pl, -0.08 * pl, w);
        rotR(body, -0.14 * pl, 0.18 * pl, 0.06 * pl, w);
      },
    },
    death: { // slump into a heap
      dur: 1.3, death: true,
      apply(k, w) {
        const a = seg(k, 0, 0.4), b = seg(k, 0.35, 0.9);
        posR(body, 0, -0.12 * a - 0.34 * b, 0.05 * b, w);
        rotR(body, 0.3 * a + 0.5 * b, 0.2 * b, 0.15 * b, w);
        const sq = 1 - 0.3 * b;
        body.scale.y += (sq - body.scale.y) * w;
        body.scale.x += (1.18 - body.scale.x) * w * b;
        body.scale.z += (1.12 - body.scale.z) * w * b;
        rotR(armR, 0.6 * b, 0, -0.7 * b, w);
        rotR(t1, 0.5 * b, 0, 0.8 * b, w);
        rotR(t2, 0.6 * b, 0, 0, w);
      },
    },
  };

  return {
    group: B.group, bones: B.bones, named, chestH: 0.9,
    stepHz: () => 0.95,
    loco(ph, bl, fa, t) {
      legL.rotation.x += Math.sin(ph) * 0.4 * bl;
      legR.rotation.x += Math.sin(ph + PI) * 0.4 * bl;
      body.position.y += Math.abs(Math.sin(ph)) * 0.05 * bl + Math.sin(t * 1.1) * 0.012 * (1 - bl);
      body.rotation.z += Math.sin(ph) * 0.09 * bl;
      body.rotation.x += 0.06 * bl;
      armR.rotation.x += Math.sin(ph + PI) * 0.18 * bl;
    },
    actions, alias: { rise: 'special', emerge: 'special', slam: 'attack1', whip: 'attack2' },
    tick(dt, t, ctx) {
      if (ctx.dead) return;
      t2.rotation.z += Math.sin(t * 1.9) * 0.12;
      t3.rotation.z += Math.sin(t * 2.4 + 1.2) * 0.16;
      t3.rotation.x += Math.cos(t * 2.1) * 0.1;
      for (let i = 0; i < weeds.length; i++)
        weeds[i].rotation.x += Math.sin(t * 1.6 + i * 1.7) * 0.06;
    },
  };
}

// =============================================================================
//  HUMANOIDS — delegate to characterMesh with def-driven palette + equipment
// =============================================================================
const HUMANOID = Object.freeze({
  bandit: {
    fallbackWeapon: 'sword',
    equip: { weapon: 'itm_sword_worn', chest: 'itm_chest_leather' },
  },
  banditArcher: {
    hood: true, fallbackWeapon: 'bow',
    equip: { weapon: 'itm_bow_hunting', legs: 'itm_legs_leather' },
    animMap: { attack1: 'bowDraw', attack2: 'attack1' },
  },
  banditBrute: {
    scale: 1.15, fallbackWeapon: 'greatsword',
    equip: { weapon: 'itm_gs_rusted', chest: 'itm_chest_iron' },
  },
  cultist: {
    hood: true, robe: true, sigil: true, cast: true, fallbackWeapon: null,
    animMap: { attack1: 'cast', attack2: 'cast', special: 'cast' },
  },
  cultistAcolyte: {
    robe: true, cast: false, fallbackWeapon: 'dagger',
    equip: { weapon: 'itm_dagger_rust' },
  },
  banditChief: {
    scale: 1.15, helm: true, cloak: true, fallbackWeapon: 'axe',
    equip: { weapon: 'itm_axe_ravager', head: 'itm_helm_iron' },
  },
});

function buildHumanoidRig(Game, def) {
  const preset = HUMANOID[def.id] || { fallbackWeapon: 'sword' };
  const pal = def.palette || {};
  const scl = def.scale ?? preset.scale ?? 1;
  const cm = Game?.factories?.characterMesh;
  let inner = null;
  if (cm?.build) {
    try {
      inner = cm.build({
        kind: 'enemy', enemyType: def.id, name: def.name,
        palette: {
          skin: pal.skin ?? 0xc4a584,
          cloth: pal.robe ?? pal.cloth ?? 0x5c6358,
          leather: pal.leather ?? 0x4a3c2a,
          metal: pal.metal ?? 0x7a7d80,
          trim: pal.trim,
          hair: 0x3a3128,
        },
        hood: !!preset.hood,
        robe: !!preset.robe,
        cloak: preset.cloak ? (pal.cloth ?? 0x7a2a26) : null,
        helmet: preset.helm ? 'iron' : null,
      }) ?? null;
    } catch (err) {
      console.warn('[creatureMesh] characterMesh.build failed for', def.id, err);
      inner = null;
    }
  }
  if (!inner?.group) {
    // sibling missing or failed — use the built-in fleshed biped
    const rig = makeRig(def, buildFleshBiped(def, preset));
    if (scl !== 1 && !def.scale) rig.group.scale.setScalar(scl);
    return rig;
  }

  const outer = new THREE.Group();
  outer.add(inner.group);
  if (scl !== 1) outer.scale.setScalar(scl);
  inner.group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  if (preset.equip) {
    for (const slot of Object.keys(preset.equip)) {
      try { inner.equip?.(slot, preset.equip[slot]); } catch { /* visual only */ }
    }
  }

  const owned = [];
  let sigilMat = null;
  if (preset.sigil) {
    sigilMat = matE(pal.trim ?? 0x8c7a4a, 1.8).clone();
    owned.push(sigilMat);
    const host = inner.bones?.chest || inner.bones?.torso || inner.bones?.spine || null;
    const sigil = new THREE.Mesh(gTorus(0.055, 0.015), sigilMat);
    sigil.userData.noTint = true;
    sigil.castShadow = false;
    if (host) { sigil.position.set(0, 0.28, 0.15); host.add(sigil); }
    else { sigil.position.set(0, 1.32, 0.16); inner.group.add(sigil); }
  }

  let selfT = 0, lastLoco = '';
  const rig = {
    group: outer,
    bones: inner.bones || {},
    setMoveBlend(v, sprinting) {
      if (inner.setMoveBlend) { inner.setMoveBlend(v, sprinting); return; }
      const name = v < 0.05 ? 'idle' : v < 0.7 ? 'walk' : sprinting ? 'sprint' : 'run';
      if (name !== lastLoco) { lastLoco = name; inner.playAnim?.(name); }
    },
    playAnim(name, opts) {
      const mapped = preset.animMap?.[name] ?? name;
      try { return inner.playAnim?.(mapped, opts) ?? 0; } catch { return 0; }
    },
    update(dt, t) {
      selfT += dt || 0;
      const tt = t ?? selfT;
      try { inner.update?.(dt, tt); } catch { /* sibling-owned */ }
      if (sigilMat) sigilMat.emissiveIntensity = 1.6 + Math.sin(tt * 2.4) * 0.5;
    },
    getChestWorld(out) {
      out = out || _chestTmp;
      out.copy(outer.position);
      out.y += 1.18 * outer.scale.y;
      return out;
    },
    setTint(color) {
      if (inner.setTint) { try { inner.setTint(color); return; } catch { /* fall through */ } }
      rig._fallbackTint?.(color);
    },
    dispose() {
      try { inner.dispose?.(); } catch { /* sibling-owned */ }
      for (const m of owned) m.dispose?.();
      owned.length = 0;
    },
    _owned: owned,
  };
  if (!inner.setTint) {
    installTint(rig);
    rig._fallbackTint = rig.setTint;
    rig.setTint = (color) => rig._fallbackTint(color); // keep single entry point
  }
  return rig;
}

// ---------------------------------------------------------------- last resort
function buildMinimalRig(def) {
  const group = new THREE.Group();
  const body = M(group, gBox(0.5, 0.9, 0.5), mat(0x5c6358), 0, 0.55, 0);
  M(group, gBox(0.3, 0.3, 0.3), mat(0x4a4540), 0, 1.2, 0.05);
  let dead = false;
  return {
    group, bones: {},
    update(dt, t) { if (!dead) body.rotation.y = Math.sin((t ?? 0) * 0.7) * 0.1; },
    playAnim(name) { if (name === 'death') dead = true; return 0; },
    setMoveBlend() {}, setTint() {},
    getChestWorld(out) { out = out || _chestTmp; out.copy(group.position); out.y += 0.9; return out; },
    dispose() {},
  };
}

// ================================================================== factory
export function createCreatureMeshFactory(Game) {
  const BUILDERS = {
    wolf: buildWolf,
    boar: buildBoar,
    bear: buildBear,
    skeleton: buildSkeleton,
    wraith: buildWraith,
    bogHorror: buildBogHorror,
    hollowKing: buildHollowKing,
  };

  return {
    name: 'creatureMesh',

    // build(enemyDef | enemyTypeId) -> rig
    build(defOrId) {
      let def = typeof defOrId === 'string' ? Game?.data?.ENEMIES?.[defOrId] : defOrId;
      if (!def) def = { id: String(defOrId || 'unknown'), body: 'humanoid', palette: {} };
      try {
        if (def.body === 'humanoid') return buildHumanoidRig(Game, def);
        const builder = BUILDERS[def.body];
        if (builder) return makeRig(def, builder(def));
        return buildHumanoidRig(Game, def); // unknown body — best-effort biped
      } catch (err) {
        console.error('[creatureMesh] build failed for', def?.id, err);
        return buildMinimalRig(def);
      }
    },
  };
}
