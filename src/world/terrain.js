// world/terrain.js — analytic FBM heightfield, biome painting, chunked ground meshes (owner: terrain)
// The height function is pure seeded math (no mesh sampling): any module may query any
// coordinate cheaply (< 0.01 ms). The EXACT same getHeight() displaces the chunk meshes.
import * as THREE from 'three';
import { FBM, clamp, lerp, smoothstep, yieldMacro } from '../core/utils.js';
import { WORLD } from '../data/worldLayout.js';

// ----------------------------------------------------------------- constants
const HALF = 800;            // world is 1600x1600 centered at origin
const CHUNKS = 8;            // 8x8 chunk grid
const CHUNK = 200;           // chunk size in meters
const STEP = 2;              // vertex spacing
const VERTS = CHUNK / STEP + 1;   // 101 verts per side
const QUADS = VERTS - 1;          // 100 quads per side
const PADG = VERTS + 2;           // padded height grid (1-ring for normals)
const CELL = 32;             // bucket cell size for road segments / poi pads
const FEATHER = 6;           // road edge feather beyond half-width (m)
const WATER_EPS = -0.045;    // water level is y=0; below this counts as wet

// flatten pad radius per POI type (poi.radius overrides, e.g. arenas)
const PAD_R = {
  inn: 14, forge: 13, chapel: 14, well: 8, house: 13, stall: 6, mill: 13,
  lamppost: 6, signpost: 6, graveyard: 14, shrine: 10, chest: 6,
  camp_bandit: 14, camp_cult: 14, monolith: 12, towerRuin: 11, dock: 8,
  hut_marsh: 10, bridge: 9, keepGate: 14, keepHall: 14, gate: 12, wall: 0,
  cryptGate: 12, mausoleum: 9, arena_bog: 24, arena_crypt: 28, ore: 8,
};

const MEADOWS_FALLBACK = Object.freeze({
  id: 'meadows', name: 'Amber Meadows', center: [0, 0], radius: 1200,
  biome: 'meadow', discoverXP: 25, ambience: 'meadow', default: true,
});

// pure helpers (module level is THREE-object/DOM free by contract)
const TAU = Math.PI * 2;
function angDelta(a, b) {
  let d = Math.abs(a - b) % TAU;
  return d > Math.PI ? TAU - d : d;
}
// deterministic per-vertex jitter (NOT Math.random — world must be identical every session)
function vhash(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function createTerrain(Game) {
  const SEED = (WORLD.seed ?? 20260611) | 0;

  // ------------------------------------------------------------ noise stack
  const fbmBase = new FBM(SEED + 11, { octaves: 4, scale: 1 / 180 });  // rolling meadows
  const fbmDetail = new FBM(SEED + 23, { octaves: 2, scale: 1 / 26 }); // fine relief
  const fbmRidge = new FBM(SEED + 37, { octaves: 4, scale: 1 / 240, gain: 0.55 }); // |fbm| crests
  const fbmBog = new FBM(SEED + 51, { octaves: 2, scale: 1 / 60 });    // mirefen undulation
  const fbmPool = new FBM(SEED + 67, { octaves: 2, scale: 1 / 46 });   // pool pockets
  const fbmPatch = new FBM(SEED + 83, { octaves: 2, scale: 1 / 23 });  // color patchiness

  // ---------------------------------------------------------- region anchors
  function regionCenter(id, fx, fz) {
    const r = (WORLD.regions ?? []).find((q) => q.id === id);
    return (r && Array.isArray(r.center)) ? r.center : [fx, fz];
  }
  const [TX, TZ] = regionCenter('thornwood', -460, -240);
  const [GX, GZ] = regionCenter('greyspine', -300, 510);
  const [MX, MZ] = regionCenter('mirefen', 390, -470);
  const [LX, LZ] = regionCenter('lake', 430, 80);
  const [VX, VZ] = regionCenter('village', 0, 0);
  const [KX, KZ] = regionCenter('keep', -560, -570);
  const [CX, CZ] = regionCenter('crypt', 660, 660);

  // crypt rim gap opens toward the Hollow Stair exit
  let gapAng = Math.atan2(-20, -80);
  const exitPoi = (WORLD.pois ?? []).find((p) => p.id === 'poi_crypt_exit');
  if (exitPoi?.pos) gapAng = Math.atan2(exitPoi.pos[0] - CX, exitPoi.pos[1] - CZ);

  // -------------------------------------------------------- spatial buckets
  // single-cell lookup: items are inserted into every cell their inflated
  // bounds touch, so queries only ever read the cell containing (x, z).
  function gridKey(x, z) {
    return Math.floor((x + 832) / CELL) * 64 + Math.floor((z + 832) / CELL);
  }
  function bucketInsert(map, minX, minZ, maxX, maxZ, item) {
    const ix0 = Math.floor((minX + 832) / CELL), ix1 = Math.floor((maxX + 832) / CELL);
    const iz0 = Math.floor((minZ + 832) / CELL), iz1 = Math.floor((maxZ + 832) / CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = ix * 64 + iz;
        let arr = map.get(k);
        if (!arr) { arr = []; map.set(k, arr); }
        arr.push(item);
      }
    }
  }

  // ------------------------------------------------------------------ roads
  const roads = [];
  const segGrid = new Map();
  for (const rd of WORLD.roads ?? []) {
    const pts = rd.pts ?? [];
    if (pts.length < 2) continue;
    const road = { half: (rd.width ?? 5) / 2, total: 0, ds: 7, profile: null, segs: [] };
    let arc = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const ax = pts[s][0], az = pts[s][1];
      const dx = pts[s + 1][0] - ax, dz = pts[s + 1][1] - az;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 1e-6) continue;
      const seg = { ax, az, dx, dz, len, len2: len * len, arc0: arc, road };
      road.segs.push(seg);
      arc += len;
      const pad = road.half + FEATHER + 2;
      bucketInsert(segGrid,
        Math.min(ax, ax + dx) - pad, Math.min(az, az + dz) - pad,
        Math.max(ax, ax + dx) + pad, Math.max(az, az + dz) + pad, seg);
    }
    road.total = arc;
    if (road.segs.length) roads.push(road);
  }

  // nearest-road scratch (single-threaded; avoids per-call allocations)
  let _nrRoad = null, _nrArc = 0;
  function roadFactorAt(x, z) {
    _nrRoad = null;
    const list = segGrid.get(gridKey(x, z));
    if (!list) return 0;
    let bestD2 = Infinity, bestSeg = null, bestT = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      let t = ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.len2;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
      const px = s.ax + s.dx * t - x, pz = s.az + s.dz * t - z;
      const d2 = px * px + pz * pz;
      if (d2 < bestD2) { bestD2 = d2; bestSeg = s; bestT = t; }
    }
    if (!bestSeg) return 0;
    const road = bestSeg.road;
    const f = 1 - smoothstep(road.half, road.half + FEATHER, Math.sqrt(bestD2));
    if (f > 0) { _nrRoad = road; _nrArc = bestSeg.arc0 + bestT * bestSeg.len; }
    return f;
  }

  // ------------------------------------------------------ raw height field
  // Everything except road-profile blending and POI pads. roadF is supplied by
  // the caller (the keep approach ramp follows the road).
  function heightRaw(x, z, roadF) {
    const bN = fbmBase.get2(x, z);
    const dN = fbmDetail.get2(x, z);
    // rolling meadows, lifted slightly so casual dips rarely break the waterline
    let h = 1.4 + bN * 6 + dN * 1.2;
    let ridgeN = -1; // lazy: shared by greyspine / map edge / crypt rim

    // Thornwood — rumpled (amp ~x1.6) and lifted +4
    let dx = x - TX, dz = z - TZ, d = Math.sqrt(dx * dx + dz * dz);
    const wTh = 1 - smoothstep(170, 340, d);
    if (wTh > 0) h += wTh * (4 + bN * 3.6 + dN * 0.7);

    // Greyspine — ridged |fbm| crests climbing to ~90, valleys stay passable
    dx = x - GX; dz = z - GZ; d = Math.sqrt(dx * dx + dz * dz);
    const wGr = 1 - smoothstep(140, 380, d);
    if (wGr > 0) {
      ridgeN = 1 - Math.abs(fbmRidge.get2(x, z));
      h += wGr * (3 + Math.pow(ridgeN, 2.3) * 87);
    }

    // Mirefen — low bog 0.3..1.5 with pool pockets dipping to ~-0.55
    dx = x - MX; dz = z - MZ; d = Math.sqrt(dx * dx + dz * dz);
    const wMi = 1 - smoothstep(160, 310, d);
    if (wMi > 0) {
      let bog = 0.9 + fbmBog.get2(x, z) * 0.6;
      bog = lerp(bog, -0.55, smoothstep(0.34, 0.52, fbmPool.get2(x, z)));
      h = lerp(h, bog, wMi);
    }

    // Lake Veyl — smooth basin to -6 (waterline lands around r≈105-130)
    dx = x - LX; dz = z - LZ; d = Math.sqrt(dx * dx + dz * dz);
    const wLk = 1 - smoothstep(60, 150, d);
    if (wLk > 0) h = lerp(h, -6, wLk);

    // Emberhollow — near-flat pad at y≈2
    dx = x - VX; dz = z - VZ; d = Math.sqrt(dx * dx + dz * dz);
    const wVi = 1 - smoothstep(95, 150, d);
    if (wVi > 0) h = lerp(h, 2 + dN * 0.35, wVi);

    // Vael Moran — rocky plateau at 18; steep brink except the road-side ramp
    dx = x - KX; dz = z - KZ; d = Math.sqrt(dx * dx + dz * dz);
    if (d < 235) {
      const wK = Math.max(
        1 - smoothstep(126, 152, d),
        roadF * (1 - smoothstep(60, 235, d)),
      );
      if (wK > 0) h = lerp(h, 18 + dN * 1.4, wK);
    }

    // map-edge containment mountains
    const e = Math.abs(x) > Math.abs(z) ? Math.abs(x) : Math.abs(z);
    if (e > 718) {
      const wEd = smoothstep(718, 802, e);
      if (ridgeN < 0) ridgeN = 1 - Math.abs(fbmRidge.get2(x, z));
      h = lerp(h, 96 + ridgeN * 46, wEd);
    }

    // Hollow Crypt — sunken bowl (-10) with a steep rim to ~40; the rim parts
    // toward the exit stair so the vale can be walked out of
    dx = x - CX; dz = z - CZ; d = Math.sqrt(dx * dx + dz * dz);
    if (d < 200) {
      const bowlW = 1 - smoothstep(92, 122, d);
      if (bowlW > 0) h = lerp(h, -10 + dN * 0.8, bowlW);
      const rim = smoothstep(102, 134, d) * (1 - smoothstep(146, 186, d));
      if (rim > 0) {
        const wR = rim * smoothstep(0.32, 0.72, angDelta(Math.atan2(dx, dz), gapAng));
        if (wR > 0) {
          if (ridgeN < 0) ridgeN = 1 - Math.abs(fbmRidge.get2(x, z));
          h = lerp(h, 40 + ridgeN * 7, wR);
        }
      }
    }
    return h;
  }

  // ---------------------------------------------------- road height profiles
  // Each road carries a longitudinally smoothed height profile sampled from
  // heightRaw; near a road the terrain blends toward it (level crossfall,
  // eased grades — including the climb to the keep gate).
  const _pt = { x: 0, z: 0 };
  function roadPointAt(road, arc, out) {
    const segs = road.segs;
    let seg = segs[segs.length - 1];
    for (let i = 0; i < segs.length; i++) {
      if (arc <= segs[i].arc0 + segs[i].len) { seg = segs[i]; break; }
    }
    const t = clamp((arc - seg.arc0) / seg.len, 0, 1);
    out.x = seg.ax + seg.dx * t;
    out.z = seg.az + seg.dz * t;
    return out;
  }
  for (const road of roads) {
    const n = Math.max(2, Math.round(road.total / road.ds) + 1);
    const prof = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      roadPointAt(road, Math.min(road.total, k * road.ds), _pt);
      prof[k] = heightRaw(_pt.x, _pt.z, 1);
    }
    const tmp = new Float32Array(n);
    for (let p = 0; p < 4; p++) { // 1-2-1 box smoothing
      for (let k = 0; k < n; k++) {
        const a = prof[k > 0 ? k - 1 : 0], c = prof[k < n - 1 ? k + 1 : n - 1];
        tmp[k] = a * 0.25 + prof[k] * 0.5 + c * 0.25;
      }
      prof.set(tmp);
    }
    road.profile = prof;
  }
  function profileHeightAt(road, arc) {
    const prof = road.profile;
    const f = clamp(arc / road.ds, 0, prof.length - 1);
    const i = Math.floor(f);
    const b = prof[i < prof.length - 1 ? i + 1 : i];
    return prof[i] + (b - prof[i]) * (f - i);
  }

  function heightNoPads(x, z) {
    const f = roadFactorAt(x, z);
    let h = heightRaw(x, z, f);
    if (f > 0 && _nrRoad?.profile) h = lerp(h, profileHeightAt(_nrRoad, _nrArc), f);
    return h;
  }

  // --------------------------------------------------------------- POI pads
  const padGrid = new Map();
  for (const poi of WORLD.pois ?? []) {
    if (!Array.isArray(poi.pos)) continue;
    const r = poi.radius ?? PAD_R[poi.type] ?? 8;
    if (!(r > 0)) continue;
    const px = poi.pos[0], pz = poi.pos[1];
    let ph = heightNoPads(px, pz);
    if (poi.elevated) ph += 2.2; // e.g. the chapel knoll
    // deep open water (lake proper): let docks stand on posts, don't raise shelves
    const ldx = px - LX, ldz = pz - LZ;
    if (ph < -1.4 && ldx * ldx + ldz * ldz < 210 * 210) continue;
    const pad = { x: px, z: pz, r, inner: r * 0.45, h: ph };
    bucketInsert(padGrid, px - r, pz - r, px + r, pz + r, pad);
  }

  // ------------------------------------------------------------- PUBLIC math
  function getHeight(x, z) {
    let h = heightNoPads(x, z);
    const list = padGrid.get(gridKey(x, z));
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const dx = x - p.x, dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= p.r * p.r) continue;
        const w = 1 - smoothstep(p.inner, p.r, Math.sqrt(d2));
        if (w > 0) h = lerp(h, p.h, w);
      }
    }
    return h;
  }

  const _nrm = new THREE.Vector3();
  function getNormal(x, z, out) {
    const e = 0.75;
    const nx = getHeight(x - e, z) - getHeight(x + e, z);
    const nz = getHeight(x, z - e) - getHeight(x, z + e);
    const v = out ?? _nrm;
    v.set(nx, 2 * e, nz);
    return v.normalize();
  }

  function getRoadFactor(x, z) { return roadFactorAt(x, z); }

  function isWater(x, z) {
    if (getHeight(x, z) > WATER_EPS) return false;
    // radii must cover the full flooded extents (water planes span region+margin),
    // otherwise sub-waterline terrain at the basin fringe reads as dry land
    let dx = x - LX, dz = z - LZ;
    if (dx * dx + dz * dz < 300 * 300) return true;   // Lake Veyl basin
    dx = x - MX; dz = z - MZ;
    return dx * dx + dz * dz < 330 * 330;             // Mirefen pool pockets
  }

  // reused result object — callers must not retain it across calls
  const _biome = {
    id: 'meadow',
    weights: { meadow: 1, darkforest: 0, marsh: 0, highlands: 0, lake: 0, ruins: 0, crypt: 0 },
  };
  function getBiome(x, z) {
    const w = _biome.weights;
    let dx = x - TX, dz = z - TZ;
    w.darkforest = 1 - smoothstep(170, 340, Math.sqrt(dx * dx + dz * dz));
    dx = x - MX; dz = z - MZ;
    w.marsh = 1 - smoothstep(160, 310, Math.sqrt(dx * dx + dz * dz));
    dx = x - LX; dz = z - LZ;
    w.lake = 1 - smoothstep(90, 170, Math.sqrt(dx * dx + dz * dz));
    dx = x - KX; dz = z - KZ;
    w.ruins = 1 - smoothstep(130, 195, Math.sqrt(dx * dx + dz * dz));
    dx = x - CX; dz = z - CZ;
    w.crypt = 1 - smoothstep(118, 178, Math.sqrt(dx * dx + dz * dz));
    dx = x - GX; dz = z - GZ;
    const e = Math.abs(x) > Math.abs(z) ? Math.abs(x) : Math.abs(z);
    w.highlands = Math.max(
      1 - smoothstep(150, 380, Math.sqrt(dx * dx + dz * dz)),
      smoothstep(718, 802, e),
    );
    const sum = w.darkforest + w.marsh + w.lake + w.ruins + w.crypt + w.highlands;
    w.meadow = sum >= 1 ? 0 : 1 - sum;
    let id = 'meadow', best = w.meadow;
    if (w.darkforest > best) { id = 'darkforest'; best = w.darkforest; }
    if (w.marsh > best) { id = 'marsh'; best = w.marsh; }
    if (w.lake > best) { id = 'lake'; best = w.lake; }
    if (w.ruins > best) { id = 'ruins'; best = w.ruins; }
    if (w.crypt > best) { id = 'crypt'; best = w.crypt; }
    if (w.highlands > best) { id = 'highlands'; }
    _biome.id = id;
    return _biome;
  }

  function getRegionAt(x, z) {
    let fallback = null;
    const regions = WORLD.regions ?? [];
    for (let i = 0; i < regions.length; i++) {
      const r = regions[i];
      if (r.default) { if (!fallback) fallback = r; continue; }
      const dx = x - r.center[0], dz = z - r.center[1];
      if (dx * dx + dz * dz <= r.radius * r.radius) return r;
    }
    return fallback ?? MEADOWS_FALLBACK;
  }

  // stepped ray-march against the analytic field; fine for interact/projectiles
  function raycastGround(origin, dir) {
    let dx = dir.x, dy = dir.y, dz = dir.z;
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dl < 1e-8) return null;
    dx /= dl; dy /= dl; dz /= dl;
    const ox = origin.x, oy = origin.y, oz = origin.z;
    if (oy <= getHeight(ox, oz)) {
      return { point: new THREE.Vector3(ox, getHeight(ox, oz), oz) };
    }
    let t = 0, prevT = 0, step = 1.25;
    const maxT = 320;
    while (t < maxT) {
      t += step;
      const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
      if (x < -880 || x > 880 || z < -880 || z > 880) return null;
      const clearance = y - getHeight(x, z);
      if (clearance <= 0) {
        let lo = prevT, hi = t;
        for (let i = 0; i < 10; i++) { // bisect refine
          const mid = (lo + hi) * 0.5;
          if (oy + dy * mid - getHeight(ox + dx * mid, oz + dz * mid) <= 0) hi = mid;
          else lo = mid;
        }
        const fx = ox + dx * hi, fz = oz + dz * hi;
        return { point: new THREE.Vector3(fx, getHeight(fx, fz), fz) };
      }
      prevT = t;
      step = clearance * 0.5;
      if (step < 0.8) step = 0.8; else if (step > 6) step = 6;
    }
    return null;
  }

  // ------------------------------------------------------------ biome paint
  function P(hex) { const c = new THREE.Color(hex); return { r: c.r, g: c.g, b: c.b }; }
  const COL = {
    mossA: P(0x4d5a35), mossB: P(0x5c6a3e), dry: P(0x767049),
    forest: P(0x3e4a2e), litter: P(0x5e4f38),
    marshA: P(0x4f5434), marshB: P(0x3f4a30), mud: P(0x52483a),
    highGrass: P(0x555c40), rock: P(0x75777a), rockDark: P(0x5d6063),
    snow: P(0xd2d6da), dirt: P(0x6f5b41), dirtB: P(0x5f503a),
    sand: P(0x99886a), sandWet: P(0x6b6052), ruin: P(0x5f5b4d),
    ash: P(0x4c4a4e), ashPale: P(0x605d5b),
  };
  let _cr = 0, _cg = 0, _cb = 0;
  function mixTo(c, t) {
    if (t <= 0) return;
    if (t > 1) t = 1;
    _cr += (c.r - _cr) * t; _cg += (c.g - _cg) * t; _cb += (c.b - _cb) * t;
  }
  function mixMix(a, b, tt, w) { // target = lerp(a, b, tt), blended in at weight w
    if (w <= 0) return;
    if (w > 1) w = 1;
    _cr += (a.r + (b.r - a.r) * tt - _cr) * w;
    _cg += (a.g + (b.g - a.g) * tt - _cg) * w;
    _cb += (a.b + (b.b - a.b) * tt - _cb) * w;
  }

  function vertexColor(x, z, h, slope, roadF) {
    const p1 = fbmPatch.get2(x, z);                                // ~23 m patches
    const p2 = fbmPatch.get2(x * 0.21 + 47, z * 0.21 - 31);        // ~110 m swathes
    const p01 = p1 * 0.5 + 0.5, q01 = p2 * 0.5 + 0.5;

    let dx = x - TX, dz = z - TZ;
    const wTh = 1 - smoothstep(170, 340, Math.sqrt(dx * dx + dz * dz));
    dx = x - GX; dz = z - GZ;
    const wGr = 1 - smoothstep(140, 380, Math.sqrt(dx * dx + dz * dz));
    dx = x - MX; dz = z - MZ;
    const wMi = 1 - smoothstep(160, 310, Math.sqrt(dx * dx + dz * dz));
    dx = x - LX; dz = z - LZ;
    const wLk = 1 - smoothstep(95, 185, Math.sqrt(dx * dx + dz * dz));
    dx = x - KX; dz = z - KZ;
    const wKp = 1 - smoothstep(120, 170, Math.sqrt(dx * dx + dz * dz));
    dx = x - CX; dz = z - CZ;
    const wCr = 1 - smoothstep(125, 180, Math.sqrt(dx * dx + dz * dz));

    // meadow moss with dry swathes
    _cr = COL.mossA.r + (COL.mossB.r - COL.mossA.r) * p01;
    _cg = COL.mossA.g + (COL.mossB.g - COL.mossA.g) * p01;
    _cb = COL.mossA.b + (COL.mossB.b - COL.mossA.b) * p01;
    mixTo(COL.dry, smoothstep(0.55, 0.9, q01) * 0.65);
    mixTo(COL.highGrass, wGr * 0.5);
    // forest floor: darker greens + leaf-litter browns
    mixMix(COL.forest, COL.litter, smoothstep(0.35, 0.8, p01), wTh);
    // marsh olive murk, mud near standing water
    mixMix(COL.marshA, COL.marshB, q01, wMi);
    mixTo(COL.mud, wMi * (1 - smoothstep(-0.15, 0.5, h)));
    // keep grounds
    mixTo(COL.ruin, wKp * 0.7);
    // shore sand near the waterline; wet murk on the lakebed
    const shoreGate = Math.max(wLk, wMi * 0.4);
    if (shoreGate > 0.02 && h < 1.6) {
      mixTo(COL.sand, shoreGate * (1 - smoothstep(0.55, 1.6, h)));
      mixTo(COL.sandWet, shoreGate * (1 - smoothstep(-2.4, -0.25, h)));
    }
    // exposed rock on steep faces and above the treeline; snow on the peaks
    mixMix(COL.rock, COL.rockDark, p01, smoothstep(0.22, 0.52, slope) * 0.9);
    mixMix(COL.rock, COL.rockDark, q01, smoothstep(24, 31, h + p1 * 5) * 0.95);
    // crypt vale ash
    mixMix(COL.ash, COL.ashPale, p01, wCr * 0.9);
    mixTo(COL.snow, smoothstep(65, 76, h + p1 * 6));
    // packed road dirt last so it reads over everything
    mixMix(COL.dirt, COL.dirtB, p01, roadF * 0.9);
    // per-vertex lightness jitter ±6%
    const j = 0.94 + 0.12 * vhash(x, z);
    _cr = clamp(_cr * j, 0, 1); _cg = clamp(_cg * j, 0, 1); _cb = clamp(_cb * j, 0, 1);
  }

  // ------------------------------------------------------------- mesh build
  let group = null;
  let material = null;
  const hbuf = new Float32Array(PADG * PADG); // reused padded height grid

  function buildChunk(cx, cz) {
    const x0 = -HALF + cx * CHUNK, z0 = -HALF + cz * CHUNK;
    for (let j = 0; j < PADG; j++) {
      const z = z0 + (j - 1) * STEP;
      const row = j * PADG;
      for (let i = 0; i < PADG; i++) hbuf[row + i] = getHeight(x0 + (i - 1) * STEP, z);
    }
    const count = VERTS * VERTS;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    let k = 0;
    for (let j = 0; j < VERTS; j++) {
      const z = z0 + j * STEP;
      for (let i = 0; i < VERTS; i++, k += 3) {
        const x = x0 + i * STEP;
        const pi = (j + 1) * PADG + (i + 1);
        const h = hbuf[pi];
        positions[k] = x; positions[k + 1] = h; positions[k + 2] = z;
        // central differences over the padded grid: normal ∝ (hl-hr, 2*STEP, hd-hu)
        const nx = hbuf[pi - 1] - hbuf[pi + 1];
        const nz = hbuf[pi - PADG] - hbuf[pi + PADG];
        const inv = 1 / Math.sqrt(nx * nx + 16 + nz * nz);
        normals[k] = nx * inv; normals[k + 1] = 4 * inv; normals[k + 2] = nz * inv;
        vertexColor(x, z, h, 1 - 4 * inv, roadFactorAt(x, z));
        colors[k] = _cr; colors[k + 1] = _cg; colors[k + 2] = _cb;
      }
    }
    const idx = new Uint16Array(QUADS * QUADS * 6);
    let q = 0;
    for (let j = 0; j < QUADS; j++) {
      for (let i = 0; i < QUADS; i++) {
        const a = j * VERTS + i, b = a + VERTS, c = a + 1, d = b + 1;
        if (((i + j) & 1) === 0) {
          idx[q++] = a; idx[q++] = b; idx[q++] = c;
          idx[q++] = c; idx[q++] = b; idx[q++] = d;
        } else { // alternating diagonals: isotropic faceting under flat shading
          idx[q++] = a; idx[q++] = b; idx[q++] = d;
          idx[q++] = a; idx[q++] = d; idx[q++] = c;
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `terrain_${cx}_${cz}`;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false; // static, world-space baked
    group.add(mesh);
  }

  // ------------------------------------------------------------------- api
  const api = {
    name: 'terrain',

    async init() {
      group = new THREE.Group();
      group.name = 'terrain';
      material = new THREE.MeshStandardMaterial({
        vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0,
      });
      Game?.engine?.scene?.add(group);
      let built = 0;
      const total = CHUNKS * CHUNKS;
      for (let cz = 0; cz < CHUNKS; cz++) {
        for (let cx = 0; cx < CHUNKS; cx++) {
          buildChunk(cx, cz);
          built++;
          Game?.bootProgress?.(0.9 + 0.06 * (built / total), `Shaping the land… ${built}/${total}`);
          await yieldMacro(); // keep the boot bar alive (not timer-throttled in bg tabs)
        }
      }
    },

    getHeight,
    getNormal,
    getBiome,
    isWater,
    raycastGround,
    getRoadFactor,
    getRegionAt,
  };

  if (Game?.debug) {
    Game.debug.terrainProbe = (x, z) => ({
      h: getHeight(x, z),
      biome: getBiome(x, z).id,
      region: getRegionAt(x, z)?.id ?? null,
      road: getRoadFactor(x, z),
      water: isWater(x, z),
    });
  }

  return api;
}
