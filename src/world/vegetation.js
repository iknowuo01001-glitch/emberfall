// world/vegetation.js — all flora + rocks: seeded instanced scatter, wind sway shader, camera-ring grass (owner: vegetation)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bus, EVT } from '../core/events.js';
import { RNG, FBM, clamp, lerp, smoothstep, damp, dist2D, pickWeighted, yieldMacro } from '../core/utils.js';
import { WORLD } from '../data/worldLayout.js';

const SEED = (WORLD.seed ?? 20260611) >>> 0;
const TWO_PI = Math.PI * 2;
const MAX_TILT = (2.5 * Math.PI) / 180;
const WORLD_EDGE = 790;
const VILLAGE_R = 90;

// grass ring
const GRASS_RADIUS = 45;
const GRASS_CELL = 9;
const GRASS_BASE_BUDGET = 7000;
const GRASS_MAX = 9100; // 7000 * ultra grassMult 1.3
const GRASS_PER_CELL = 88; // tuned: ~79 cells in the 45 m ring -> ~7000 at meadow density
const CELL_MAX_BLADES = 150;
const GRASS_REFRESH_SEC = 0.25; // 4 Hz
const GRASS_FADE_NEAR = 38.0, GRASS_FADE_FAR = 45.5;

// wind strength by weather type (scaled by intensity in update)
const WIND_BASE = { clear: 0.16, overcast: 0.34, fog: 0.12, rain: 0.62, storm: 1.0, snow: 0.5 };

// species acceptance weight per biome id (terrain.getBiome blends these)
const BIOME_W = {
  pine:        { darkforest: 1.0, highlands: 0.3, meadow: 0.16, lake: 0.14, marsh: 0.04, ruins: 0.12, crypt: 0.05 },
  deadOak:     { ruins: 1.0, crypt: 0.85, darkforest: 0.3, meadow: 0.015, highlands: 0.03, marsh: 0.05, lake: 0.01 },
  birch:       { meadow: 0.85, lake: 1.0, darkforest: 0.06, highlands: 0.06, marsh: 0.02, ruins: 0.02, crypt: 0 },
  marshWillow: { marsh: 1.0, lake: 0.12, meadow: 0.01, darkforest: 0.01, highlands: 0, ruins: 0, crypt: 0 },
  bush:        { meadow: 1.0, darkforest: 0.85, highlands: 0.7, marsh: 0.55, lake: 0.8, ruins: 0.45, crypt: 0.25 },
  rock:        { highlands: 1.0, ruins: 0.8, crypt: 0.75, darkforest: 0.45, meadow: 0.3, marsh: 0.25, lake: 0.35 },
  flowers:     { meadow: 1.0, lake: 0.3, darkforest: 0.04, highlands: 0.12, marsh: 0.03, ruins: 0.02, crypt: 0 },
};
const GRASS_DENSITY = { meadow: 1.0, darkforest: 0.55, lake: 0.7, marsh: 0.65, highlands: 0.45, ruins: 0.25, crypt: 0.07 };
const GRASS_TINT = {
  meadow: [1.0, 1.0, 0.92], darkforest: [0.72, 0.8, 0.74], lake: [0.92, 1.0, 0.88],
  marsh: [0.82, 0.88, 0.66], highlands: [0.95, 0.9, 0.74], ruins: [0.82, 0.82, 0.76], crypt: [0.58, 0.62, 0.6],
};

// keep-clear radius per POI type (+4 m margin added on top, per spec)
const POI_PAD = {
  house: 9, inn: 12, forge: 10, chapel: 12, stall: 4, well: 5, gate: 8, towerRuin: 9,
  keepGate: 13, keepHall: 17, bridge: 11, shrine: 6, graveyard: 15, camp_bandit: 13,
  camp_cult: 13, mill: 12, dock: 11, hut_marsh: 8, monolith: 7, cryptGate: 9,
  arena_crypt: 26, arena_bog: 22, chest: 3, lamppost: 2.5, signpost: 2.5, mausoleum: 9, ore: 5,
};

// 5 muted flower colors (multiplied onto near-white bloom heads via instanceColor)
const FLOWER_COLORS = [
  [0.71, 0.5, 0.5],   // dusty rose
  [0.76, 0.68, 0.42], // pale gold
  [0.56, 0.53, 0.68], // faded lavender
  [0.78, 0.76, 0.64], // bone white
  [0.46, 0.56, 0.62], // veiled blue
];

const ROCK_SIZES = [0.55, 1.05, 2.0];

// module-scope reusable temps (zero per-frame allocation)
const _m4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scl = new THREE.Vector3();
const _eul = new THREE.Euler();
const _col = new THREE.Color();
const _tint = [1, 1, 1];

export function createVegetation(Game) {
  // ---------------------------------------------------------------- state
  const uTime = { value: 0 };
  const uWind = { value: 0.15 };
  let timeWindMul = 1;
  let T = null;            // terrain api (captured at init)
  let placed = false;
  const counts = {};
  const meshes = [];

  const pads = [];         // {x, z, r2}
  const padSegs = [];      // wall capsules {x1, z1, x2, z2, r}
  const roadSegs = [];     // {x1, z1, dx, dz, l2, halfW, minx, maxx, minz, maxz}
  let clumpNoise = null, flowerNoise = null;

  // grass
  let grassMesh = null;
  let grassMult = Game.engine?.quality?.grassMult ?? 1;
  let grassBudget = Math.min(GRASS_MAX, Math.round(GRASS_BASE_BUDGET * grassMult));
  const cellCache = new Map();   // "cx,cz" -> {n, mats, cols, cx, cz}
  let cellOffsets = [];          // ring offsets sorted near->far
  let grassTimer = 0, grassDirty = true, lastGX = 1e9, lastGZ = 1e9;
  const scratchM = new Float32Array(CELL_MAX_BLADES * 16);
  const scratchC = new Float32Array(CELL_MAX_BLADES * 3);

  // materials
  let matFoliage = null, matStatic = null, matReed = null, matFlower = null, matGrass = null;

  // geometries
  let pineGeos = [], oakGeos = [], birchGeos = [], willowGeos = [], bushGeos = [], rockGeos = [];
  let reedGeo = null, flowerGeo = null, grassGeo = null;

  const _smp = [0, 0]; // shared sampler output

  // ------------------------------------------------------------- wind shader
  function windify(mat, { fade = false } = {}) {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uEmberTime = uTime;
      sh.uniforms.uEmberWind = uWind;
      sh.vertexShader =
        'uniform float uEmberTime;\nuniform float uEmberWind;\nattribute float aSway;\n' +
        sh.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 ewp = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          #else
            vec3 ewp = vec3(0.0);
          #endif
          float eph = ewp.x * 0.331 + ewp.z * 0.271;
          float eamp = aSway * (0.03 + uEmberWind * 0.17);
          transformed.x += (sin(uEmberTime * 1.4 + eph) + 0.45 * sin(uEmberTime * 2.9 + eph * 1.7)) * eamp;
          transformed.z += (cos(uEmberTime * 1.1 + eph * 1.3) + 0.45 * cos(uEmberTime * 2.3 + eph)) * eamp * 0.7;
          ${fade ? `transformed.y *= 1.0 - smoothstep(${GRASS_FADE_NEAR.toFixed(2)}, ${GRASS_FADE_FAR.toFixed(2)}, distance(ewp.xz, cameraPosition.xz));` : ''}`
        );
    };
    mat.customProgramCacheKey = () => (fade ? 'ember_wind_fade' : 'ember_wind');
    return mat;
  }

  function makeMaterials() {
    matFoliage = windify(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0 }));
    matStatic = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 });
    matReed = windify(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }));
    matFlower = windify(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 }));
    matGrass = windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1.0, metalness: 0, side: THREE.DoubleSide }), { fade: true });
  }

  // -------------------------------------------------------- geometry helpers
  // paints 'color' (gradient c1 bottom -> c2 top over the part's own y-range,
  // with per-vertex lightness jitter) and 'aSway' (sway bottom -> sway2 top).
  function paintPart(geo, { c1, c2 = null, sway = 0, sway2 = null, vjit = 0.04, rng = null }) {
    const pos = geo.attributes.position;
    const n = pos.count;
    let y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) { const y = pos.getY(i); if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const span = Math.max(1e-5, y1 - y0);
    const cols = new Float32Array(n * 3);
    const sw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = (pos.getY(i) - y0) / span;
      const l = 1 + (rng ? rng.range(-vjit, vjit) : 0);
      cols[i * 3] = (c2 ? lerp(c1[0], c2[0], t) : c1[0]) * l;
      cols[i * 3 + 1] = (c2 ? lerp(c1[1], c2[1], t) : c1[1]) * l;
      cols[i * 3 + 2] = (c2 ? lerp(c1[2], c2[2], t) : c1[2]) * l;
      sw[i] = sway2 === null ? sway : lerp(sway, sway2, t);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.setAttribute('aSway', new THREE.BufferAttribute(sw, 1));
    return geo;
  }

  function jitterVerts(geo, amt, rng, protectBaseY = 0) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const f = protectBaseY > 0 ? clamp(y / protectBaseY, 0, 1) : 1;
      pos.setXYZ(i,
        pos.getX(i) + rng.range(-amt, amt) * f,
        y + rng.range(-amt, amt) * 0.55 * f,
        pos.getZ(i) + rng.range(-amt, amt) * f);
    }
    return geo;
  }

  function mergeParts(parts) {
    // mergeGeometries requires uniform index-ness (icosahedra are non-indexed,
    // cylinders/planes are indexed) — de-index everything when mixed.
    let mixed = false;
    for (const p of parts) if (!!p.index !== !!parts[0].index) { mixed = true; break; }
    const list = mixed ? parts.map((p) => (p.index ? p.toNonIndexed() : p)) : parts;
    const geo = mergeGeometries(list, false);
    for (const p of list) p.dispose();
    if (mixed) for (const p of parts) p.dispose();
    return geo;
  }

  // ------------------------------------------------------------ tree builders
  function buildPine(rng, trunkH, tiers, baseR) {
    const parts = [];
    const trunk = new THREE.CylinderGeometry(0.1, 0.17 + trunkH * 0.013, trunkH, 5, 1, true);
    trunk.translate(0, trunkH / 2, 0);
    paintPart(trunk, { c1: [0.3, 0.24, 0.18], c2: [0.34, 0.28, 0.21], sway: 0, rng });
    parts.push(trunk);
    const tierH = trunkH * 0.55;
    let y = trunkH * 0.42;
    let r = baseR;
    for (let i = 0; i < tiers; i++) {
      const cone = new THREE.ConeGeometry(r, tierH, 6, 1, false);
      cone.translate(0, y + tierH / 2, 0);
      const g = lerp(0.27, 0.34, i / Math.max(1, tiers - 1)) + rng.range(-0.015, 0.015);
      const s = 0.05 + 0.1 * ((i + 1) / tiers);
      paintPart(cone, { c1: [g * 0.78, g, g * 0.58], c2: [g * 0.85, g * 1.1, g * 0.62], sway: s * 0.7, sway2: s, rng });
      parts.push(cone);
      y += tierH * 0.62;
      r *= 0.72;
    }
    const geo = mergeParts(parts);
    geo.rotateZ(rng.range(-0.05, 0.05)); // slight baked lean
    return geo;
  }

  function buildDeadOak(rng) {
    const parts = [];
    const trunkH = rng.range(3.0, 4.2);
    const trunk = new THREE.CylinderGeometry(0.15, 0.35, trunkH, 6, 3, true);
    trunk.translate(0, trunkH / 2, 0);
    jitterVerts(trunk, 0.07, rng, 0.5);
    paintPart(trunk, { c1: [0.24, 0.21, 0.18], c2: [0.3, 0.27, 0.23], sway: 0, rng, vjit: 0.06 });
    parts.push(trunk);
    const nb = rng.int(4, 6);
    for (let i = 0; i < nb; i++) {
      const len = rng.range(1.5, 2.7);
      const br = new THREE.CylinderGeometry(0.035, 0.11, len, 5, 2, true);
      br.translate(0, len / 2, 0);
      jitterVerts(br, 0.045, rng, 0);
      br.rotateZ(rng.range(0.55, 1.2));
      br.rotateY((i / nb) * TWO_PI + rng.range(-0.45, 0.45));
      br.translate(0, trunkH * rng.range(0.55, 0.96), 0);
      paintPart(br, { c1: [0.26, 0.23, 0.19], c2: [0.31, 0.28, 0.24], sway: 0, rng, vjit: 0.06 });
      parts.push(br);
    }
    const geo = mergeParts(parts);
    geo.rotateZ(rng.range(-0.06, 0.06));
    return geo;
  }

  function buildBirch(rng) {
    const parts = [];
    const trunkH = rng.range(3.6, 5.2);
    const trunk = new THREE.CylinderGeometry(0.07, 0.12, trunkH, 5, 1, true);
    trunk.translate(0, trunkH / 2, 0);
    paintPart(trunk, { c1: [0.68, 0.66, 0.59], c2: [0.74, 0.72, 0.65], sway: 0.012, rng, vjit: 0.07 });
    parts.push(trunk);
    const blobs = rng.int(2, 4);
    for (let i = 0; i < blobs; i++) {
      const r = rng.range(0.55, 0.95);
      const blob = new THREE.SphereGeometry(r, 5, 4);
      blob.scale(1, 1.3, 1);
      jitterVerts(blob, r * 0.1, rng, 0);
      blob.translate(rng.range(-0.45, 0.45), trunkH * rng.range(0.74, 1.0), rng.range(-0.45, 0.45));
      const g = rng.range(0.42, 0.5);
      paintPart(blob, { c1: [g * 0.96, g, g * 0.56], c2: [g * 1.12, g * 1.06, g * 0.6], sway: 0.09, sway2: 0.14, rng, vjit: 0.06 });
      parts.push(blob);
    }
    return mergeParts(parts);
  }

  function buildWillow(rng) {
    const parts = [];
    const trunkH = rng.range(2.8, 3.8);
    const trunk = new THREE.CylinderGeometry(0.13, 0.27, trunkH, 5, 2, true);
    trunk.translate(0, trunkH / 2, 0);
    jitterVerts(trunk, 0.05, rng, 0.5);
    paintPart(trunk, { c1: [0.25, 0.22, 0.17], c2: [0.29, 0.26, 0.2], sway: 0, rng });
    parts.push(trunk);
    // main drooping canopy cone + lower fringe cones; sway strongest at the low drape rim
    const mainR = rng.range(1.3, 1.7), mainH = rng.range(2.0, 2.8);
    const main = new THREE.ConeGeometry(mainR, mainH, 7, 2, false);
    main.translate(0, trunkH - 0.35 + mainH / 2, 0);
    paintPart(main, { c1: [0.3, 0.34, 0.24], c2: [0.34, 0.39, 0.27], sway: 0.2, sway2: 0.06, rng, vjit: 0.05 });
    parts.push(main);
    const fringe = rng.int(2, 3);
    for (let i = 0; i < fringe; i++) {
      const fr = rng.range(0.55, 0.85), fh = rng.range(1.2, 1.8);
      const cone = new THREE.ConeGeometry(fr, fh, 6, 1, false);
      const a = (i / fringe) * TWO_PI + rng.range(-0.5, 0.5);
      cone.translate(Math.cos(a) * mainR * 0.72, trunkH - 0.9 + fh / 2, Math.sin(a) * mainR * 0.72);
      paintPart(cone, { c1: [0.28, 0.32, 0.22], c2: [0.32, 0.37, 0.25], sway: 0.22, sway2: 0.08, rng, vjit: 0.05 });
      parts.push(cone);
    }
    const geo = mergeParts(parts);
    geo.rotateZ(rng.range(0.12, 0.28)); // baked lean toward the water
    return geo;
  }

  function buildBush(rng) {
    const parts = [];
    const blobs = rng.int(2, 3);
    for (let i = 0; i < blobs; i++) {
      const r = rng.range(0.45, 0.72);
      const g = new THREE.IcosahedronGeometry(r, 0);
      jitterVerts(g, r * 0.16, rng, 0);
      g.scale(1, rng.range(0.6, 0.78), 1);
      g.translate(rng.range(-0.38, 0.38), r * rng.range(0.42, 0.6), rng.range(-0.38, 0.38));
      const gr = rng.range(0.3, 0.36);
      paintPart(g, { c1: [gr * 0.82, gr, gr * 0.56], c2: [gr * 0.95, gr * 1.12, gr * 0.6], sway: 0.05, sway2: 0.09, rng, vjit: 0.07 });
      parts.push(g);
    }
    return mergeParts(parts);
  }

  function buildRock(rng, baseR) {
    const g = new THREE.IcosahedronGeometry(baseR, 1);
    jitterVerts(g, baseR * 0.26, rng, 0);
    g.scale(1, rng.range(0.62, 0.8), 1);
    g.translate(0, baseR * 0.45, 0);
    paintPart(g, { c1: [0.38, 0.39, 0.4], c2: [0.46, 0.46, 0.44], sway: 0, rng, vjit: 0.06 });
    return g;
  }

  function buildReeds(rng) {
    const parts = [];
    for (let k = 0; k < 6; k++) {
      const len = rng.range(1.1, 1.7);
      const g = new THREE.PlaneGeometry(0.075, len, 1, 3);
      g.translate(0, len / 2, 0);
      const bend = rng.range(-0.18, 0.22);
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const t = pos.getY(i) / len;
        pos.setX(i, pos.getX(i) * (1 - t * 0.5) + bend * t * t);
      }
      const a = rng.range(0, Math.PI);
      const xo = rng.range(-0.25, 0.25), zo = rng.range(-0.25, 0.25);
      g.rotateY(a);
      g.translate(xo, 0, zo);
      paintPart(g, { c1: [0.2, 0.23, 0.13], c2: [0.5, 0.49, 0.34], sway: 0, sway2: 0.42, rng, vjit: 0.05 });
      parts.push(g);
      if (k < 2) { // seed heads on two stalks
        const head = new THREE.CylinderGeometry(0.028, 0.034, 0.24, 4, 1, false);
        head.translate(bend, len + 0.1, 0);
        head.rotateY(a);
        head.translate(xo, 0, zo);
        paintPart(head, { c1: [0.3, 0.24, 0.17], sway: 0.42, rng });
        parts.push(head);
      }
    }
    return mergeParts(parts);
  }

  function buildFlowerClump(rng) {
    const parts = [];
    for (let k = 0; k < 3; k++) {
      const h = rng.range(0.24, 0.4);
      const xo = rng.range(-0.14, 0.14), zo = rng.range(-0.14, 0.14);
      const stem = new THREE.CylinderGeometry(0.012, 0.018, h, 4, 1, true);
      stem.translate(xo, h / 2, zo);
      paintPart(stem, { c1: [0.22, 0.28, 0.15], sway: 0, sway2: 0.28, rng });
      // bloom is near-white; instanceColor supplies the muted flower color
      const head = new THREE.IcosahedronGeometry(rng.range(0.045, 0.062), 0);
      head.scale(1, 0.72, 1);
      head.translate(xo, h + 0.03, zo);
      paintPart(head, { c1: [0.92, 0.9, 0.86], sway: 0.28, rng, vjit: 0.04 });
      parts.push(stem, head);
    }
    return mergeParts(parts);
  }

  function buildGrassClump(rng) {
    const parts = [];
    for (let k = 0; k < 3; k++) {
      const g = new THREE.PlaneGeometry(0.52, 0.6, 1, 2);
      g.translate(0, 0.3, 0);
      const bend = rng.range(-0.16, 0.16);
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const t = pos.getY(i) / 0.6;
        pos.setX(i, pos.getX(i) * (1 - t * 0.85) + bend * t * t);
      }
      g.rotateY(k * (Math.PI / 3) + rng.range(-0.2, 0.2));
      // dark base -> light tips vertex gradient; full sway at tips
      paintPart(g, { c1: [0.17, 0.21, 0.11], c2: [0.46, 0.52, 0.27], sway: 0, sway2: 1, rng, vjit: 0.06 });
      parts.push(g);
    }
    return mergeParts(parts);
  }

  function buildAllGeometries() {
    const g = new RNG((SEED ^ 0x07e0) >>> 0);
    pineGeos = [buildPine(g, 3.2, 3, 1.5), buildPine(g, 4.6, 4, 1.9), buildPine(g, 6.4, 4, 2.25)];
    oakGeos = [buildDeadOak(g), buildDeadOak(g), buildDeadOak(g)];
    birchGeos = [buildBirch(g), buildBirch(g)];
    willowGeos = [buildWillow(g), buildWillow(g)];
    bushGeos = [buildBush(g), buildBush(g)];
    rockGeos = ROCK_SIZES.map((s) => buildRock(g, s));
    reedGeo = buildReeds(g);
    flowerGeo = buildFlowerClump(g);
    grassGeo = buildGrassClump(g);
  }

  // --------------------------------------------------------- placement masks
  function buildPads() {
    for (const poi of WORLD.pois ?? []) {
      const [px, pz] = poi.pos;
      if (poi.type === 'wall') {
        const half = (poi.len ?? 30) / 2;
        const dx = Math.cos(poi.rotY ?? 0) * half, dz = -Math.sin(poi.rotY ?? 0) * half;
        padSegs.push({ x1: px - dx, z1: pz - dz, x2: px + dx, z2: pz + dz, r: 7 });
      } else {
        const r = (poi.radius ?? POI_PAD[poi.type] ?? 8) + 4;
        pads.push({ x: px, z: pz, r2: r * r });
      }
    }
  }

  function buildRoadSegs() {
    for (const road of WORLD.roads ?? []) {
      const halfW = (road.width ?? 5) * 0.5;
      const pts = road.pts;
      for (let i = 0; i < pts.length - 1; i++) {
        const x1 = pts[i][0], z1 = pts[i][1], x2 = pts[i + 1][0], z2 = pts[i + 1][1];
        const dx = x2 - x1, dz = z2 - z1;
        const m = halfW + 9;
        roadSegs.push({
          x1, z1, dx, dz, l2: dx * dx + dz * dz, halfW,
          minx: Math.min(x1, x2) - m, maxx: Math.max(x1, x2) + m,
          minz: Math.min(z1, z2) - m, maxz: Math.max(z1, z2) + m,
        });
      }
    }
  }

  function padBlocked(x, z) {
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      const dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz < p.r2) return true;
    }
    for (let i = 0; i < padSegs.length; i++) {
      const s = padSegs[i];
      const sdx = s.x2 - s.x1, sdz = s.z2 - s.z1;
      const l2 = sdx * sdx + sdz * sdz;
      let t = l2 > 0 ? ((x - s.x1) * sdx + (z - s.z1) * sdz) / l2 : 0;
      t = clamp(t, 0, 1);
      const cx = s.x1 + sdx * t - x, cz = s.z1 + sdz * t - z;
      if (cx * cx + cz * cz < s.r * s.r) return true;
    }
    return false;
  }

  function roadFactorAt(x, z) {
    if (T?.getRoadFactor) return T.getRoadFactor(x, z);
    if (T?.roadFactor) return T.roadFactor(x, z);
    let best = Infinity, bw = 2.5;
    for (let i = 0; i < roadSegs.length; i++) {
      const s = roadSegs[i];
      if (x < s.minx || x > s.maxx || z < s.minz || z > s.maxz) continue;
      let t = s.l2 > 0 ? ((x - s.x1) * s.dx + (z - s.z1) * s.dz) / s.l2 : 0;
      t = clamp(t, 0, 1);
      const cx = s.x1 + s.dx * t - x, cz = s.z1 + s.dz * t - z;
      const d2 = cx * cx + cz * cz;
      if (d2 < best) { best = d2; bw = s.halfW; }
    }
    if (best === Infinity) return 0;
    return 1 - smoothstep(bw, bw + 5, Math.sqrt(best));
  }

  function regionBiomeAt(x, z) {
    for (const r of WORLD.regions ?? []) {
      if (dist2D(x, z, r.center[0], r.center[1]) < r.radius) return r.biome;
    }
    return 'meadow';
  }

  function biomeWeight(table, x, z) {
    const b = T?.getBiome?.(x, z);
    if (b && b.weights) {
      let sum = 0, tot = 0;
      for (const k in b.weights) {
        const w = b.weights[k];
        tot += w;
        sum += w * (table[k] ?? 0);
      }
      if (tot > 0) return sum / tot;
    }
    const id = b?.id ?? (typeof b === 'string' ? b : regionBiomeAt(x, z));
    return table[id] ?? 0;
  }

  // density for grass + blended tint written into _tint
  function grassInfoAt(x, z) {
    const b = T?.getBiome?.(x, z);
    if (b && b.weights) {
      let d = 0, tot = 0;
      _tint[0] = 0; _tint[1] = 0; _tint[2] = 0;
      for (const k in b.weights) {
        const w = b.weights[k];
        const tt = GRASS_TINT[k];
        tot += w;
        d += w * (GRASS_DENSITY[k] ?? 0.4);
        if (tt) { _tint[0] += w * tt[0]; _tint[1] += w * tt[1]; _tint[2] += w * tt[2]; }
        else { _tint[0] += w; _tint[1] += w; _tint[2] += w; }
      }
      if (tot > 0) {
        _tint[0] /= tot; _tint[1] /= tot; _tint[2] /= tot;
        return d / tot;
      }
    }
    const id = b?.id ?? (typeof b === 'string' ? b : regionBiomeAt(x, z));
    const tt = GRASS_TINT[id] ?? GRASS_TINT.meadow;
    _tint[0] = tt[0]; _tint[1] = tt[1]; _tint[2] = tt[2];
    return GRASS_DENSITY[id] ?? 0.5;
  }

  function waterAt(x, z, h) {
    if (T?.isWater) return T.isWater(x, z);
    return h < 0;
  }

  // ----------------------------------------------------------- point samplers
  function sampleUniform(rng) {
    _smp[0] = rng.range(-WORLD_EDGE, WORLD_EDGE);
    _smp[1] = rng.range(-WORLD_EDGE, WORLD_EDGE);
  }
  function sampleDisc(rng, cx, cz, r) {
    const a = rng.next() * TWO_PI;
    const rad = r * Math.sqrt(rng.next());
    _smp[0] = cx + Math.cos(a) * rad;
    _smp[1] = cz + Math.sin(a) * rad;
  }

  // --------------------------------------------------------- generic scatter
  function scatterSpecies(cfg) {
    const rng = new RNG((SEED ^ cfg.seed) >>> 0);
    const perVariant = cfg.geos.map(() => ({ mats: [], cols: [] }));
    const maxAttempts = cfg.count * (cfg.tries ?? 10);
    let made = 0, attempts = 0;
    while (made < cfg.count && attempts < maxAttempts) {
      attempts++;
      cfg.sample(rng);
      const x = _smp[0], z = _smp[1];
      if (x < -WORLD_EDGE || x > WORLD_EDGE || z < -WORLD_EDGE || z > WORLD_EDGE) continue;
      if (!cfg.villageOK && dist2D(x, z, 0, 0) < VILLAGE_R) continue;
      const h = T.getHeight(x, z);
      if (cfg.heightBand && (h < cfg.heightBand[0] || h > cfg.heightBand[1])) continue;
      if (!cfg.allowWater && waterAt(x, z, h)) continue;
      if (padBlocked(x, z)) continue;
      if (roadFactorAt(x, z) > 0.25) continue;
      const w = cfg.weight(x, z);
      if (w <= 0) continue;
      if (w < 1 && !rng.chance(w)) continue;

      const v = cfg.pickVariant ? cfg.pickVariant(rng) : rng.int(0, cfg.geos.length - 1);
      const s = rng.range(0.8, 1.3);
      const ys = s * (cfg.yStretch ? rng.range(cfg.yStretch[0], cfg.yStretch[1]) : 1);
      _eul.set(rng.range(-MAX_TILT, MAX_TILT), rng.range(0, TWO_PI), rng.range(-MAX_TILT, MAX_TILT), 'XYZ');
      _quat.setFromEuler(_eul);
      const sink = cfg.sink ? cfg.sink(s, v) : rng.range(0.02, 0.06);
      _pos.set(x, h - sink, z);
      _scl.set(s, ys, s);
      _m4.compose(_pos, _quat, _scl);
      const d = perVariant[v];
      for (let k = 0; k < 16; k++) d.mats.push(_m4.elements[k]);
      if (cfg.colorPick) cfg.colorPick(rng, _col);
      else {
        const l = 1 + rng.range(-0.06, 0.06); // lightness jitter so repeats never read as clones
        _col.setRGB(l, l, l);
      }
      d.cols.push(_col.r, _col.g, _col.b);
      if (cfg.collider) {
        const cr = cfg.collider(s, v);
        if (cr > 0) Game.world.colliders?.insert({ x, z, r: cr });
      }
      made++;
    }
    counts[cfg.name] = made;

    for (let v = 0; v < cfg.geos.length; v++) {
      const d = perVariant[v];
      const n = d.mats.length / 16;
      if (!n) continue;
      const im = new THREE.InstancedMesh(cfg.geos[v], cfg.material, n);
      im.instanceMatrix.array.set(d.mats);
      im.instanceMatrix.needsUpdate = true;
      _col.setRGB(1, 1, 1);
      im.setColorAt(0, _col); // allocates the buffer
      im.instanceColor.array.set(d.cols);
      im.instanceColor.needsUpdate = true;
      im.castShadow = cfg.castShadow ?? true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      Game.engine.scene.add(im);
      meshes.push(im);
    }
  }

  function makeSpeciesConfigs() {
    return [
      {
        name: 'pine', seed: 0x9001, count: 2600, tries: 9, geos: pineGeos, material: matFoliage,
        pickVariant: (rng) => pickWeighted(rng, [{ w: 1, v: 0 }, { w: 1.25, v: 1 }, { w: 1, v: 2 }]),
        sample: (rng) => {
          const r = rng.next();
          if (r < 0.5) sampleDisc(rng, -460, -240, 360);       // thornwood, dense
          else if (r < 0.65) sampleDisc(rng, -300, 510, 390);  // highlands, sparse
          else sampleUniform(rng);                              // meadow groves
        },
        weight: (x, z) => biomeWeight(BIOME_W.pine, x, z) * (0.35 + 0.85 * smoothstep(-0.35, 0.55, clumpNoise.get2(x, z))),
        yStretch: [0.94, 1.14],
        collider: (s, v) => clamp(0.26 + 0.07 * v + 0.1 * (s - 0.8), 0.3, 0.5),
      },
      {
        name: 'deadOak', seed: 0x9002, count: 350, tries: 12, geos: oakGeos, material: matStatic,
        sample: (rng) => {
          const r = rng.next();
          if (r < 0.4) sampleDisc(rng, -560, -570, 200);        // keep
          else if (r < 0.62) sampleDisc(rng, 660, 660, 145);    // crypt vale
          else if (r < 0.92) sampleDisc(rng, -460, -240, 195);  // deep thornwood
          else sampleUniform(rng);
        },
        weight: (x, z) => {
          let w = biomeWeight(BIOME_W.deadOak, x, z);
          if (dist2D(x, z, -460, -240) < 195) w = Math.max(w, 0.5); // deep thornwood boost
          return w;
        },
        yStretch: [0.92, 1.12],
        collider: (s) => clamp(0.34 * s + 0.06, 0.3, 0.5),
      },
      {
        name: 'birch', seed: 0x9003, count: 500, tries: 10, geos: birchGeos, material: matFoliage,
        villageOK: true, // decorative birch allowed inside the village ring
        sample: (rng) => { if (rng.chance(0.45)) sampleDisc(rng, 430, 80, 270); else sampleUniform(rng); },
        weight: (x, z) => biomeWeight(BIOME_W.birch, x, z) * (0.4 + 0.6 * smoothstep(-0.5, 0.4, clumpNoise.get2(x + 500, z - 300))),
        yStretch: [0.96, 1.15],
        collider: (s) => clamp(0.3 * s, 0.3, 0.4),
      },
      {
        name: 'marshWillow', seed: 0x9004, count: 280, tries: 12, geos: willowGeos, material: matFoliage,
        sample: (rng) => sampleDisc(rng, 390, -470, 330),
        weight: (x, z) => biomeWeight(BIOME_W.marshWillow, x, z),
        yStretch: [0.95, 1.1],
        collider: (s) => clamp(0.32 * s + 0.04, 0.3, 0.5),
      },
      {
        name: 'bush', seed: 0x9005, count: 1200, tries: 8, geos: bushGeos, material: matFoliage,
        sample: (rng) => sampleUniform(rng),
        weight: (x, z) => biomeWeight(BIOME_W.bush, x, z) * 0.9,
        yStretch: [0.85, 1.05],
        collider: null,
      },
      {
        name: 'rock', seed: 0x9006, count: 900, tries: 8, geos: rockGeos, material: matStatic,
        pickVariant: (rng) => pickWeighted(rng, [{ w: 0.45, v: 0 }, { w: 0.35, v: 1 }, { w: 0.2, v: 2 }]),
        sample: (rng) => {
          const r = rng.next();
          if (r < 0.32) sampleDisc(rng, -300, 510, 390);
          else if (r < 0.45) sampleDisc(rng, -560, -570, 210);
          else if (r < 0.53) sampleDisc(rng, 660, 660, 150);
          else sampleUniform(rng);
        },
        weight: (x, z) => biomeWeight(BIOME_W.rock, x, z),
        yStretch: [0.8, 1.1],
        sink: (s, v) => ROCK_SIZES[v] * s * 0.2,
        // rocks larger than ~1.4 m get a collider
        collider: (s, v) => (ROCK_SIZES[v] * 2 * s * 0.8 > 1.4 ? clamp(ROCK_SIZES[v] * s * 0.85, 0.5, 2.2) : 0),
      },
      {
        name: 'reeds', seed: 0x9007, count: 800, tries: 14, geos: [reedGeo], material: matReed,
        allowWater: true, heightBand: [-0.4, 0.3], castShadow: false,
        sample: (rng) => { if (rng.chance(0.5)) sampleDisc(rng, 430, 80, 265); else sampleDisc(rng, 390, -470, 320); },
        weight: () => 1,
        sink: () => 0.05,
        collider: null,
      },
      {
        name: 'flowers', seed: 0x9008, count: 600, tries: 12, geos: [flowerGeo], material: matFlower,
        villageOK: true, castShadow: false,
        sample: (rng) => sampleUniform(rng),
        weight: (x, z) => biomeWeight(BIOME_W.flowers, x, z) * (flowerNoise.get2(x, z) > 0.18 ? 1 : 0.06),
        colorPick: (rng, out) => {
          const c = rng.pick(FLOWER_COLORS);
          const l = 1 + rng.range(-0.06, 0.06);
          out.setRGB(c[0] * l, c[1] * l, c[2] * l);
        },
        sink: () => 0.015,
        collider: null,
      },
    ];
  }

  // ------------------------------------------------------------------- grass
  function initGrass() {
    grassMesh = new THREE.InstancedMesh(grassGeo, matGrass, GRASS_MAX);
    grassMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    grassMesh.count = 0;
    grassMesh.castShadow = false;
    grassMesh.receiveShadow = true;
    grassMesh.frustumCulled = false; // always hugs the camera
    _col.setRGB(1, 1, 1);
    grassMesh.setColorAt(0, _col); // allocates instanceColor at full capacity
    grassMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    Game.engine.scene.add(grassMesh);

    const span = Math.ceil((GRASS_RADIUS + GRASS_CELL) / GRASS_CELL);
    cellOffsets = [];
    for (let dx = -span; dx <= span; dx++) {
      for (let dz = -span; dz <= span; dz++) {
        const d = Math.hypot(dx, dz) * GRASS_CELL;
        if (d <= GRASS_RADIUS + GRASS_CELL * 0.75) cellOffsets.push({ dx, dz, d });
      }
    }
    cellOffsets.sort((a, b) => a.d - b.d);
  }

  function buildCell(cx, cz) {
    const key = cx + ',' + cz;
    let cell = cellCache.get(key);
    if (cell) return cell;
    // deterministic per-cell hash -> identical scatter every visit, every session
    const seed = (SEED ^ Math.imul(cx, 0x9e3779b1) ^ Math.imul(cz, 0x85ebca77)) >>> 0;
    const rng = new RNG(seed);
    const wx = (cx + 0.5) * GRASS_CELL, wz = (cz + 0.5) * GRASS_CELL;
    let n = 0;
    if (Math.abs(wx) < WORLD_EDGE + GRASS_CELL && Math.abs(wz) < WORLD_EDGE + GRASS_CELL) {
      const density = grassInfoAt(wx, wz);
      const tr = _tint[0], tg = _tint[1], tb = _tint[2];
      const target = Math.min(CELL_MAX_BLADES, Math.round(GRASS_PER_CELL * density * grassMult));
      for (let k = 0; k < target; k++) {
        const x = (cx + rng.next()) * GRASS_CELL;
        const z = (cz + rng.next()) * GRASS_CELL;
        const s = rng.range(0.7, 1.35);
        const rotY = rng.next() * TWO_PI;
        const l = 1 + rng.range(-0.1, 0.1);
        if (x < -WORLD_EDGE || x > WORLD_EDGE || z < -WORLD_EDGE || z > WORLD_EDGE) continue;
        const h = T.getHeight(x, z);
        if (waterAt(x, z, h)) continue;
        if (padBlocked(x, z)) continue;
        if (roadFactorAt(x, z) > 0.25) continue;
        _eul.set(0, rotY, 0, 'XYZ');
        _quat.setFromEuler(_eul);
        _pos.set(x, h - 0.03, z);
        _scl.set(s, s * rng.range(0.85, 1.2), s);
        _m4.compose(_pos, _quat, _scl);
        for (let e = 0; e < 16; e++) scratchM[n * 16 + e] = _m4.elements[e];
        scratchC[n * 3] = tr * l;
        scratchC[n * 3 + 1] = tg * l;
        scratchC[n * 3 + 2] = tb * l;
        n++;
      }
    }
    cell = { n, mats: scratchM.slice(0, n * 16), cols: scratchC.slice(0, n * 3), cx, cz };
    cellCache.set(key, cell);
    return cell;
  }

  function refreshGrass(force) {
    if (!grassMesh || !placed) return;
    const cam = Game.engine?.camera;
    if (!cam) return;
    const px = cam.position.x, pz = cam.position.z;
    if (!force && !grassDirty) {
      const dx = px - lastGX, dz = pz - lastGZ;
      if (dx * dx + dz * dz < 4) return; // < 2 m of travel: keep current ring
    }
    lastGX = px; lastGZ = pz; grassDirty = false;
    const ccx = Math.floor(px / GRASS_CELL), ccz = Math.floor(pz / GRASS_CELL);
    const mArr = grassMesh.instanceMatrix.array;
    const cArr = grassMesh.instanceColor.array;
    let n = 0;
    for (let i = 0; i < cellOffsets.length; i++) {
      if (n >= grassBudget) break;
      const o = cellOffsets[i];
      const cell = buildCell(ccx + o.dx, ccz + o.dz);
      if (!cell.n) continue;
      const take = Math.min(cell.n, grassBudget - n);
      if (take === cell.n) {
        mArr.set(cell.mats, n * 16);
        cArr.set(cell.cols, n * 3);
      } else {
        mArr.set(cell.mats.subarray(0, take * 16), n * 16);
        cArr.set(cell.cols.subarray(0, take * 3), n * 3);
      }
      n += take;
    }
    grassMesh.count = n;
    grassMesh.instanceMatrix.needsUpdate = true;
    grassMesh.instanceColor.needsUpdate = true;
    if (cellCache.size > 360) {
      for (const [key, cell] of cellCache) {
        if (dist2D((cell.cx + 0.5) * GRASS_CELL, (cell.cz + 0.5) * GRASS_CELL, px, pz) > 110) cellCache.delete(key);
      }
    }
  }

  // -------------------------------------------------------------- module api
  return {
    name: 'vegetation',
    alwaysTick: true,   // grass must sway + follow the camera on the title/credits backdrop too

    async init() {
      const scene = Game.engine?.scene;
      makeMaterials();
      buildAllGeometries();
      buildPads();
      buildRoadSegs();
      clumpNoise = new FBM((SEED ^ 0xc1a3) >>> 0, { octaves: 3, scale: 1 / 140 });
      flowerNoise = new FBM((SEED ^ 0xf10e) >>> 0, { octaves: 2, scale: 1 / 26 });

      T = Game.world.terrain;
      if (!scene || !T?.getHeight) {
        console.warn('[vegetation] terrain/scene missing — skipping placement');
        return;
      }
      placed = true;

      const species = makeSpeciesConfigs();
      for (let i = 0; i < species.length; i++) {
        Game.bootProgress?.(0.9 + 0.06 * (i / species.length), `Sowing the ${species[i].name}…`);
        scatterSpecies(species[i]);
        await yieldMacro(); // keep the boot bar breathing (not timer-throttled in bg tabs)
      }

      initGrass();
      refreshGrass(true);

      bus.on(EVT.QUALITY_CHANGED, (p) => {
        grassMult = p?.q?.grassMult ?? Game.engine?.quality?.grassMult ?? 1;
        grassBudget = Math.min(GRASS_MAX, Math.round(GRASS_BASE_BUDGET * grassMult));
        cellCache.clear(); // per-cell blade counts depend on grassMult
        grassDirty = true;
        refreshGrass(true);
      });
      bus.on(EVT.TIME_OF_DAY, ({ hour }) => {
        timeWindMul = hour < 6 || hour > 20 ? 0.8 : 1; // night air sits stiller
      });

      Game.debug.vegCounts = () => ({ ...counts, grassVisible: grassMesh ? grassMesh.count : 0 });
    },

    update(dt) {
      uTime.value += dt;
      const w = Game.state?.weather;
      const base = WIND_BASE[w?.type] ?? 0.18;
      const target = clamp(base * (0.55 + 0.6 * (w?.intensity ?? 0)) * timeWindMul, 0.04, 1.2);
      uWind.value = damp(uWind.value, target, 1.2, dt);
      if (!grassMesh) return;
      grassTimer += dt;
      if (grassTimer >= GRASS_REFRESH_SEC) {
        grassTimer = 0;
        refreshGrass(false);
      }
    },

    counts: () => ({ ...counts, grassVisible: grassMesh ? grassMesh.count : 0 }),
    refreshGrass: () => refreshGrass(true),
  };
}
