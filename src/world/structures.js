// world/structures.js — builds every POI from data/worldLayout.js: buildings, ruins, camps, shrines, props (owner: structures)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RNG, clamp, damp } from '../core/utils.js';
import { bus, EVT } from '../core/events.js';

// ---- palette (ARCHITECTURE §9 + module spec) ----
const TIMBER = 0x4a3826, PLASTER = 0xb3a489, STONE = 0x6e7173, THATCH = 0x7a6433, SLATE = 0x4c5258;
const DARK = 0x32261b, ROT = 0x2c211a, IRON = 0x4b4f55, BONE = 0xc9c0a8, MUD = 0x4a4434;
const CLOTH = 0x8a6f4d, CLOTH2 = 0x55603f, CULTCLOTH = 0x232031, MOSS = 0x4d5a35, ROPE = 0x6e5a40;
// loot-tier glow accents for chest seams/locks (mirrors BALANCE.tierColor)
const TIER_GLOW = {
  common: 0x9aa0a6, fine: 0x6fbf73, rare: 0x5a8fd6, epic: 0xa96fd6, legendary: 0xd6932f,
};

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// extruded isoceles triangle (base w on y=0, apex at y=h, thickness d along z), non-indexed
function triPrismGeo(w, h, d) {
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
  const pos = [];
  const quad = (a, b, c, e) => { pos.push(...a, ...b, ...c, ...a, ...c, ...e); };
  pos.push(x0, 0, z1, x1, 0, z1, 0, h, z1);            // front cap
  pos.push(x1, 0, z0, x0, 0, z0, 0, h, z0);            // back cap
  quad([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]); // bottom
  quad([x1, 0, z1], [x1, 0, z0], [0, h, z0], [0, h, z1]);   // right slope
  quad([0, h, z1], [0, h, z0], [x0, 0, z0], [x0, 0, z1]);   // left slope
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

const SEAT_OFFS = [0, 0, 1, 1, 1, -1, -1, 1, -1, -1];
const FOOTPRINT = {
  house: 3.4, inn: 5, forge: 3.6, forge_olda: 4.5, chapel: 4.5, mill: 4, stall: 1.6, well: 1.4,
  lamppost: 0.5, signpost: 0.5, shrine: 2, graveyard: 10, monolith: 1.5, camp_bandit: 7,
  camp_cult: 7, camp_hunter: 6, towerRuin: 3, keepGate: 7, wall: 4, keepHall: 8,
  ruin_monastery: 9, bridge: 5, dock: 3, hut_marsh: 2.4, hut: 2.4, cryptGate: 4.5,
  arena_crypt: 18, arena_bog: 16, mausoleum: 2, chest: 0.7, ore: 1.4,
};
const _hsl = { h: 0, s: 0, l: 0 };
const byD2 = (a, b) => a.d2 - b.d2;
const MAX_LIGHTS = 8, LIGHT_MAX_DIST2 = 45 * 45;

export function createStructures(Game) {
  const scene = Game.engine.scene;

  // runtime registries
  const groups = [];
  const fires = [];            // {pos, base, range, color, nightOnly, enabled, phase, d2}
  const lights = [];           // pooled PointLights (≤8)
  const sways = [];            // {obj, axis, base, amp, speed, phase}
  const wheels = [];           // {obj, speed}
  const lids = [];             // chest lids {obj, cur, target}
  const flames = [];           // shrine flames {mesh, phase}
  const fireByKey = new Map(); // 'poiId:tag' -> anchor
  const shrines = new Map();   // poiId -> {flame, poi, unlocked}
  const chests = new Map();    // poiId -> lid record (+flag)
  const lanterns = new Map();  // poiId -> {mat, lit}
  const interactables = [];
  const poiById = new Map();
  const MAT = {};

  let glow = 0, glowTarget = 0, lastGlow = -1, lightTimer = 0, torchesRegistered = false;

  const getH = (x, z) => Game.world.terrain?.getHeight?.(x, z) ?? 0;
  const flags = () => Game.state?.player?.flags || {};

  function buildMaterials() {
    MAT.struct = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 });
    MAT.metal = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.35, metalness: 0.85 });
    MAT.window = new THREE.MeshStandardMaterial({ color: 0x241a10, emissive: 0xffb45e, emissiveIntensity: 0, roughness: 0.55, flatShading: true });
    MAT.ember = new THREE.MeshStandardMaterial({ color: 0x1a0d05, emissive: 0xd97a2b, emissiveIntensity: 2.3, roughness: 0.8, flatShading: true });
    MAT.rune = new THREE.MeshStandardMaterial({ color: 0x141820, emissive: 0xa8c0dd, emissiveIntensity: 1.15, roughness: 0.7, flatShading: true });
    MAT.portal = new THREE.MeshStandardMaterial({ color: 0x05060a, emissive: 0x0a0c14, emissiveIntensity: 2.0, roughness: 1 });
    MAT.flame = new THREE.MeshStandardMaterial({ color: 0xdfe9ff, emissive: 0xbcd6ff, emissiveIntensity: 2.8, transparent: true, opacity: 0.85, depthWrite: false });
  }

  function setShadow(mesh, key) {
    const solid = key === 'struct' || key === 'metal';
    mesh.castShadow = solid;
    mesh.receiveShadow = solid;
  }

  // geometry kit: accumulates color-baked geometries per material bucket, merges to ≤1 mesh/bucket
  function makeKit(rng) {
    const buckets = new Map();
    let capture = null;
    const col = new THREE.Color();
    function bake(geo, hex) {
      const g = geo.index ? geo.toNonIndexed() : geo;
      const n = g.attributes.position.count;
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
      col.setHex(hex);
      col.getHSL(_hsl);
      col.setHSL(_hsl.h, _hsl.s, clamp(_hsl.l * (1 + rng.range(-0.06, 0.06)), 0, 1));
      const cols = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { cols[i * 3] = col.r; cols[i * 3 + 1] = col.g; cols[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      if (geo !== g) geo.dispose();
      return g;
    }
    function push(key, g) {
      if (capture) { capture.push(g); return; }
      let arr = buckets.get(key);
      if (!arr) { arr = []; buckets.set(key, arr); }
      arr.push(g);
    }
    const k = {
      box(key, hex, w, h, d, x, y, z, ry = 0, rz = 0, rx = 0) {
        const g = bake(new THREE.BoxGeometry(w, h, d), hex);
        if (rz) g.rotateZ(rz);
        if (rx) g.rotateX(rx);
        if (ry) g.rotateY(ry);
        g.translate(x, y, z);
        push(key, g);
      },
      cyl(key, hex, rT, rB, h, seg, x, y, z, rx = 0, rz = 0, ry = 0) {
        const g = bake(new THREE.CylinderGeometry(rT, rB, h, seg), hex);
        if (rz) g.rotateZ(rz);
        if (rx) g.rotateX(rx);
        if (ry) g.rotateY(ry);
        g.translate(x, y, z);
        push(key, g);
      },
      tri(key, hex, w, h, d, x, y, z, ry = 0) {
        const g = bake(triPrismGeo(w, h, d), hex);
        if (ry) g.rotateY(ry);
        g.translate(x, y, z);
        push(key, g);
      },
      // capture parts into a standalone (animatable) mesh instead of the merged buckets
      part(key, fn) {
        capture = [];
        fn();
        const list = capture;
        capture = null;
        if (!list.length) return null;
        const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
        const mesh = new THREE.Mesh(merged, MAT[key] || MAT.struct);
        mesh.userData.dyn = true;
        setShadow(mesh, key);
        return mesh;
      },
      build(group) {
        for (const [key, arr] of buckets) {
          const merged = arr.length === 1 ? arr[0] : mergeGeometries(arr, false);
          if (!merged) continue;
          const mesh = new THREE.Mesh(merged, MAT[key] || MAT.struct);
          setShadow(mesh, key);
          group.add(mesh);
        }
        buckets.clear();
      },
    };
    return k;
  }

  // ------------------------------------------------ shared assembly helpers
  // gable roof: ridge along given axis, eaves overhang, triangle gable infills
  function gable(c, wallHex, roofHex, w, d, y0, rise, over = 0.35, axis = 'x') {
    const k = c.k, t = 0.13;
    if (axis === 'x') {
      const half = d / 2 + over;
      const pitch = Math.atan2(rise, half);
      const slope = Math.hypot(half, rise) + 0.18;
      k.box('struct', roofHex, w + over * 2, t, slope, 0, y0 + rise / 2 + 0.04, half / 2, 0, 0, pitch);
      k.box('struct', roofHex, w + over * 2, t, slope, 0, y0 + rise / 2 + 0.04, -half / 2, 0, 0, -pitch);
      k.box('struct', roofHex, w + over * 2 + 0.1, 0.17, 0.3, 0, y0 + rise + 0.05, 0);
      k.tri('struct', wallHex, d, rise, 0.2, w / 2 - 0.11, y0, 0, Math.PI / 2);
      k.tri('struct', wallHex, d, rise, 0.2, -w / 2 + 0.11, y0, 0, Math.PI / 2);
    } else {
      const half = w / 2 + over;
      const pitch = Math.atan2(rise, half);
      const slope = Math.hypot(half, rise) + 0.18;
      k.box('struct', roofHex, slope, t, d + over * 2, half / 2, y0 + rise / 2 + 0.04, 0, 0, -pitch, 0);
      k.box('struct', roofHex, slope, t, d + over * 2, -half / 2, y0 + rise / 2 + 0.04, 0, 0, pitch, 0);
      k.box('struct', roofHex, 0.3, 0.17, d + over * 2 + 0.1, 0, y0 + rise + 0.05, 0);
      k.tri('struct', wallHex, w, rise, 0.2, 0, y0, d / 2 - 0.11, 0);
      k.tri('struct', wallHex, w, rise, 0.2, 0, y0, -d / 2 + 0.11, 0);
    }
  }

  function winPane(c, lx, ly, lz, ry = 0, w = 0.7, h = 0.8) {
    c.k.box('struct', TIMBER, w + 0.16, h + 0.16, 0.1, lx, ly, lz, ry);
    c.k.box('window', 0x000000, w, h, 0.16, lx, ly, lz, ry);
  }

  function doorway(c, lx, lz, ry = 0, w = 1.05, h = 2.05) {
    c.k.box('struct', TIMBER, w + 0.26, h + 0.16, 0.12, lx, h / 2 + 0.06, lz, ry);
    c.k.box('struct', DARK, w, h, 0.2, lx, h / 2, lz, ry);
  }

  function rotXZ(x, z, lx, lz, ry) {
    const cs = Math.cos(ry), sn = Math.sin(ry);
    return [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
  }

  function tent(c, x, z, ry, clothHex) {
    const k = c.k, gy = c.ground(x, z);
    k.box('struct', clothHex, 1.8, 0.07, 2.3, x + 0.5 * Math.cos(ry), gy + 0.72, z - 0.5 * Math.sin(ry), ry, 0.95, 0);
    k.box('struct', clothHex, 1.8, 0.07, 2.3, x - 0.5 * Math.cos(ry), gy + 0.72, z + 0.5 * Math.sin(ry), ry, -0.95, 0);
    let p = rotXZ(x, z, 0, -1.08, ry);
    k.tri('struct', clothHex, 1.8, 1.32, 0.1, p[0], gy + 0.04, p[1], ry);
    p = rotXZ(x, z, 0, 1.08, ry);
    k.cyl('struct', DARK, 0.05, 0.06, 1.4, 5, p[0], gy + 0.7, p[1]);
    k.box('struct', ROT, 2, 0.07, 2.3, x, gy + 0.04, z, ry);
    c.colBox(x, z, 1.05, 1.2, ry);
  }

  function campfire(c, x, z, opt = {}) {
    const k = c.k, gy = c.ground(x, z);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      k.box('struct', STONE, 0.32, 0.24, 0.3, x + Math.cos(a) * 0.66, gy + 0.1, z + Math.sin(a) * 0.66, a);
    }
    k.cyl('struct', ROT, 0.07, 0.08, 0.9, 5, x - 0.1, gy + 0.18, z, Math.PI / 2 - 0.25, 0, 0.5);
    k.cyl('struct', ROT, 0.07, 0.08, 0.9, 5, x + 0.1, gy + 0.18, z, Math.PI / 2 + 0.2, 0, -0.7);
    k.cyl('ember', 0, 0.34, 0.42, 0.16, 7, x, gy + 0.12, z);
    c.fire(x, gy + 0.6, z, { base: opt.base ?? 2.0, range: opt.range ?? 11 });
  }

  function bench(c, x, z, ry) {
    const k = c.k, gy = c.ground(x, z);
    k.cyl('struct', DARK, 0.13, 0.13, 1.6, 6, x, gy + 0.42, z, 0, Math.PI / 2, ry);
    let p = rotXZ(x, z, -0.6, 0, ry);
    k.cyl('struct', ROT, 0.14, 0.16, 0.36, 5, p[0], gy + 0.18, p[1]);
    p = rotXZ(x, z, 0.6, 0, ry);
    k.cyl('struct', ROT, 0.14, 0.16, 0.36, 5, p[0], gy + 0.18, p[1]);
  }

  function rack(c, x, z, ry, hunter) {
    const k = c.k, gy = c.ground(x, z);
    let p = rotXZ(x, z, -0.8, 0, ry);
    k.cyl('struct', TIMBER, 0.06, 0.08, 1.9, 5, p[0], gy + 0.95, p[1]);
    p = rotXZ(x, z, 0.8, 0, ry);
    k.cyl('struct', TIMBER, 0.06, 0.08, 1.9, 5, p[0], gy + 0.95, p[1]);
    k.cyl('struct', TIMBER, 0.05, 0.05, 1.7, 5, x, gy + 1.8, z, 0, Math.PI / 2, ry);
    if (hunter) {
      p = rotXZ(x, z, -0.35, 0, ry);
      k.box('struct', ROT, 0.55, 0.85, 0.06, p[0], gy + 1.35, p[1], ry, 0.06);
      p = rotXZ(x, z, 0.4, 0, ry);
      k.box('struct', 0x6e5a40, 0.5, 0.7, 0.06, p[0], gy + 1.42, p[1], ry, -0.05);
    } else {
      p = rotXZ(x, z, -0.3, 0, ry);
      k.box('metal', IRON, 0.08, 1.0, 0.16, p[0], gy + 1.28, p[1], ry, 0.18);
      p = rotXZ(x, z, 0.35, 0, ry);
      k.box('metal', IRON, 0.08, 0.9, 0.14, p[0], gy + 1.32, p[1], ry, -0.12);
    }
  }

  function deadOak(c, x, z) {
    const k = c.k, rng = c.rng, gy = c.ground(x, z);
    const tl = rng.range(2.3, 3);
    k.cyl('struct', ROT, 0.12, 0.26, tl, 6, x, gy + tl / 2 - 0.1, z, rng.range(-0.08, 0.08), rng.range(-0.1, 0.1));
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, Math.PI * 2);
      k.cyl('struct', ROT, 0.03, 0.07, rng.range(0.9, 1.5), 5, x + Math.cos(a) * 0.45, gy + tl - rng.range(0.1, 0.9), z + Math.sin(a) * 0.45, Math.cos(a) * 0.8, Math.sin(a) * 0.8);
    }
    c.colCyl(x, z, 0.35);
  }

  function emberBowl(c, x, y, z, opt = {}) {
    const k = c.k;
    k.cyl('struct', STONE, 0.42, 0.26, 0.34, 7, x, y + 0.17, z);
    k.cyl('ember', 0, 0.3, 0.34, 0.1, 7, x, y + 0.32, z);
    c.fire(x, y + 0.72, z, opt);
  }

  // ------------------------------------------------ shared props
  function crate(c, x, z, s = 0.72) {
    const k = c.k, gy = c.ground(x, z), ry = c.rng.range(0, Math.PI);
    k.box('struct', ROT, s, s, s, x, gy + s / 2 - 0.04, z, ry);
    k.box('struct', TIMBER, s + 0.05, 0.1, s + 0.05, x, gy + s - 0.1, z, ry);
    c.colCyl(x, z, s * 0.7);
  }

  function barrel(c, x, z) {
    const k = c.k, gy = c.ground(x, z);
    k.cyl('struct', ROT, 0.29, 0.25, 0.8, 8, x, gy + 0.37, z);
    k.cyl('metal', IRON, 0.305, 0.305, 0.06, 8, x, gy + 0.6, z);
    k.cyl('metal', IRON, 0.3, 0.3, 0.06, 8, x, gy + 0.16, z);
    c.colCyl(x, z, 0.35);
  }

  function bonePile(c, x, z, s = 1) {
    const k = c.k, rng = c.rng, gy = c.ground(x, z);
    for (let i = 0; i < 5; i++) {
      k.cyl('struct', BONE, 0.03 * s, 0.05 * s, rng.range(0.3, 0.6) * s, 4,
        x + rng.range(-0.4, 0.4) * s, gy + 0.07, z + rng.range(-0.4, 0.4) * s,
        Math.PI / 2 + rng.range(-0.35, 0.35), 0, rng.range(0, Math.PI));
    }
    k.box('struct', BONE, 0.24 * s, 0.2 * s, 0.27 * s, x, gy + 0.1 * s, z, rng.range(0, 6));
    k.box('struct', BONE, 0.34 * s, 0.1 * s, 0.2 * s, x + 0.34 * s, gy + 0.06, z - 0.22 * s, rng.range(0, 6));
  }

  function gravestone(c, x, z) {
    const k = c.k, rng = c.rng, gy = c.ground(x, z);
    const ry = rng.range(0, Math.PI * 2), tz = rng.range(-0.15, 0.15), tx = rng.range(-0.13, 0.13);
    const kind = rng.int(0, 2);
    if (kind === 0) {
      k.box('struct', STONE, 0.6, 0.86, 0.15, x, gy + 0.33, z, ry, tz, tx);
      k.cyl('struct', STONE, 0.3, 0.3, 0.15, 8, x, gy + 0.7, z, Math.PI / 2 + tx, tz, ry);
    } else if (kind === 1) {
      k.box('struct', STONE, 0.17, 1.05, 0.15, x, gy + 0.42, z, ry, tz, tx);
      k.box('struct', STONE, 0.56, 0.16, 0.15, x, gy + 0.64, z, ry, tz, tx);
    } else {
      k.box('struct', STONE, 0.44, 0.55, 0.2, x, gy + 0.17, z, ry, tz, tx);
    }
    c.colCyl(x, z, 0.25);
  }

  // hanging lantern on a swaying pivot; glass shares MAT.window so it glows at night
  function hangLantern(c, lx, ly, lz, opt = {}) {
    const k = c.k;
    const body = k.part('metal', () => {
      k.box('metal', IRON, 0.05, 0.1, 0.05, 0, -0.05, 0);
      k.box('metal', IRON, 0.22, 0.05, 0.22, 0, -0.13, 0);
      k.box('metal', IRON, 0.26, 0.06, 0.26, 0, -0.42, 0);
    });
    const glass = k.part('window', () => {
      k.box('window', 0, 0.17, 0.26, 0.17, 0, -0.28, 0);
    });
    const piv = new THREE.Group();
    piv.add(body, glass);
    piv.position.set(lx, ly, lz);
    c.g.add(piv);
    sways.push({ obj: piv, axis: 'z', base: 0, amp: opt.amp ?? 0.07, speed: 1.4, phase: c.rng.range(0, 6) });
    c.fire(lx, ly - 0.28, lz, {
      base: opt.base ?? 1.4, range: opt.range ?? 9,
      nightOnly: opt.nightOnly !== false, key: opt.key,
    });
  }

  // ------------------------------------------------ builders: village & common
  function bHouse(c) {
    const k = c.k, rng = c.rng, barn = c.poi.variant === 'barn';
    const w = barn ? 6.2 : rng.range(4.3, 5.0), d = barn ? 4.6 : rng.range(3.5, 4.0);
    const wallH = barn ? 3.2 : 2.7, rise = barn ? 2.4 : 2.0;
    const wallHex = barn ? TIMBER : PLASTER, roofHex = barn || rng.chance(0.5) ? THATCH : SLATE;
    k.box('struct', STONE, w + 0.34, 1.8, d + 0.34, 0, -0.7, 0);          // plinth into the slope
    k.box('struct', wallHex, w, wallH, d, 0, wallH / 2 + 0.2, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      k.box('struct', TIMBER, 0.24, wallH + 0.08, 0.24, sx * (w / 2 - 0.05), wallH / 2 + 0.2, sz * (d / 2 - 0.05));
    k.box('struct', TIMBER, w + 0.08, 0.18, d + 0.08, 0, wallH + 0.16, 0);
    k.box('struct', TIMBER, w + 0.08, 0.16, d + 0.08, 0, 0.36, 0);
    gable(c, wallHex, roofHex, w, d, wallH + 0.2, rise, 0.42, 'x');
    if (barn) {
      doorway(c, 0, d / 2, 0, 1.9, 2.6);
      k.box('struct', TIMBER, 0.16, 2.7, 0.16, -1.1, 1.4, d / 2 + 0.04);
      k.box('struct', TIMBER, 0.16, 2.7, 0.16, 1.1, 1.4, d / 2 + 0.04);
      const hy = c.ground(w / 2 + 1.0, 0.2);
      k.box('struct', THATCH, 1.3, 0.8, 1.1, w / 2 + 1.0, hy + 0.36, 0.2, rng.range(0, 1));
      crate(c, w / 2 + 0.9, -1.3);
      c.colCyl(w / 2 + 1.0, 0.2, 0.8);
    } else {
      const ds = rng.chance(0.5) ? 1 : -1;
      doorway(c, 0.95 * ds, d / 2);
      winPane(c, -1.25 * ds, 1.75, d / 2);
      winPane(c, 0.3 * ds, 1.75, -d / 2);
      winPane(c, w / 2, 1.75, rng.range(-0.7, 0.7), Math.PI / 2);
      const cx = -w / 2 + 0.55;
      k.box('struct', STONE, 0.72, wallH + rise + 1.4, 0.72, cx, (wallH + rise) / 2 + 0.5, d * 0.12);
      k.box('struct', DARK, 0.5, 0.2, 0.5, cx, wallH + rise + 1.16, d * 0.12);
      if (rng.chance(0.5)) barrel(c, w / 2 + 0.7, d / 2 - 0.6);
    }
    c.colBox(0, 0, w / 2 + 0.2, d / 2 + 0.2);
  }

  function bInn(c) {
    const k = c.k, rng = c.rng;
    const w = 8.4, d = 6.2, h1 = 2.9, h2 = 2.5, jut = 0.42;
    k.box('struct', STONE, w + 0.4, 2.2, d + 0.4, 0, -0.85, 0);
    k.box('struct', STONE, w, h1, d, 0, h1 / 2 + 0.2, 0);                          // stone ground floor
    k.box('struct', PLASTER, w + jut * 2, h2, d + jut * 2, 0, h1 + h2 / 2 + 0.2, 0); // jettied upper
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      k.box('struct', TIMBER, 0.26, h2 + 0.1, 0.26, sx * (w / 2 + jut - 0.06), h1 + h2 / 2 + 0.2, sz * (d / 2 + jut - 0.06));
    k.box('struct', TIMBER, w + jut * 2 + 0.1, 0.22, d + jut * 2 + 0.1, 0, h1 + 0.28, 0);
    k.box('struct', TIMBER, w + jut * 2 + 0.1, 0.2, d + jut * 2 + 0.1, 0, h1 + h2 + 0.18, 0);
    for (let i = -2; i <= 2; i++)
      if (i) k.box('struct', TIMBER, 0.16, h2 - 0.1, 0.1, i * 1.55, h1 + h2 / 2 + 0.2, d / 2 + jut);
    gable(c, PLASTER, SLATE, w + jut * 2, d + jut * 2, h1 + h2 + 0.2, 2.7, 0.5, 'x');
    doorway(c, -2.2, d / 2, 0, 1.2, 2.2);
    winPane(c, 0.5, 1.8, d / 2, 0, 0.9, 1.0);
    winPane(c, 2.5, 1.8, d / 2, 0, 0.9, 1.0);
    for (const x of [-2.2, 0, 2.2]) winPane(c, x, h1 + 1.45, d / 2 + jut, 0, 0.8, 0.9);
    winPane(c, -w / 2, 1.8, -1.2, Math.PI / 2);
    winPane(c, w / 2, 1.8, 0.6, Math.PI / 2);
    winPane(c, -w / 2 - jut, h1 + 1.45, 0.4, Math.PI / 2);
    winPane(c, 1.1, h1 + 1.45, -d / 2 - jut);
    const ch = h1 + h2 + 4.2;
    k.box('struct', STONE, 0.95, ch, 0.95, w / 2 - 1.1, ch / 2 - 0.3, -d / 2 + 1.0);
    k.box('struct', DARK, 0.7, 0.24, 0.7, w / 2 - 1.1, ch - 0.36, -d / 2 + 1.0);
    // hanging sign over the door
    k.box('metal', IRON, 0.07, 0.07, 0.95, -2.2, h1 + 0.72, d / 2 + 0.42);
    k.box('metal', IRON, 0.06, 0.5, 0.06, -2.2, h1 + 0.5, d / 2 + 0.86);
    const sign = k.part('struct', () => {
      k.box('struct', DARK, 0.95, 0.68, 0.07, 0, -0.45, 0);
      k.box('struct', 0xc8a24a, 0.46, 0.3, 0.1, 0, -0.42, 0);     // ember-gold hearth emblem
      k.box('struct', 0xd97a2b, 0.18, 0.42, 0.11, 0, -0.4, 0);
    });
    sign.position.set(-2.2, h1 + 0.66, d / 2 + 0.88);
    c.g.add(sign);
    sways.push({ obj: sign, axis: 'z', base: 0, amp: 0.1, speed: 1.2, phase: rng.range(0, 6) });
    // door lantern + porch step
    k.box('metal', IRON, 0.05, 0.05, 0.4, -3.3, 2.45, d / 2 + 0.18);
    hangLantern(c, -3.3, 2.43, d / 2 + 0.4, { base: 1.6, range: 10 });
    k.box('struct', STONE, 1.7, 0.24, 0.9, -2.2, c.ground(-2.2, d / 2 + 0.5) + 0.1, d / 2 + 0.45);
    barrel(c, w / 2 - 0.4, d / 2 + 0.85);
    barrel(c, w / 2 - 1.25, d / 2 + 0.95);
    bench(c, 1.2, d / 2 + 0.85, 0);
    c.colBox(0, 0, w / 2 + jut + 0.1, d / 2 + jut + 0.1);
  }

  function bForge(c) {
    const k = c.k, rng = c.rng, herm = c.poi.variant === 'hermitage';
    const w = herm ? 5.4 : 4.8, d = herm ? 4.6 : 4.2, h = 2.8;
    k.box('struct', STONE, w + 0.3, 1.7, d + 0.3, 0, -0.68, 0);
    k.box('struct', STONE, w, 0.3, d, 0, 0.18, 0);
    // three stone walls, open smithy front (+z)
    k.box('struct', STONE, w, h, 0.45, 0, h / 2 + 0.2, -d / 2 + 0.22);
    k.box('struct', STONE, 0.45, h, d, -w / 2 + 0.22, h / 2 + 0.2, 0);
    k.box('struct', STONE, 0.45, h, d, w / 2 - 0.22, h / 2 + 0.2, 0);
    k.cyl('struct', TIMBER, 0.13, 0.16, h + 0.4, 6, -w / 2 + 0.3, h / 2 + 0.3, d / 2 - 0.22);
    k.cyl('struct', TIMBER, 0.13, 0.16, h + 0.4, 6, w / 2 - 0.3, h / 2 + 0.3, d / 2 - 0.22);
    gable(c, STONE, herm ? THATCH : SLATE, w, d, h + 0.2, herm ? 1.8 : 1.4, 0.55, 'x');
    // hearth, chimney, ember glow
    k.box('struct', STONE, 1.9, 1.05, 1.3, 0.9, 0.85, -d / 2 + 0.95);
    k.box('ember', 0, 1.3, 0.2, 0.85, 0.9, 1.42, -d / 2 + 0.95);
    k.box('struct', STONE, 1.0, h + 2.4, 1.0, 0.9, (h + 2.4) / 2 + 0.2, -d / 2 + 0.52);
    c.fire(0.9, 1.9, -d / 2 + 1.15, { base: 2.3, range: 12, color: 0xff8a30 });
    // anvil on a stump + quench barrel + bellows
    k.cyl('struct', ROT, 0.3, 0.37, 0.62, 7, -0.9, 0.62, 0.3);
    k.box('metal', IRON, 0.85, 0.28, 0.28, -0.9, 1.07, 0.3, 0.3);
    k.box('metal', IRON, 0.28, 0.2, 0.24, -0.9, 0.84, 0.3, 0.3);
    barrel(c, w / 2 - 0.95, 1.1);
    k.box('struct', TIMBER, 0.55, 0.22, 1.15, 1.9, 0.7, 0.3, -0.4, 0, 0.1);
    k.box('struct', DARK, 0.4, 0.14, 0.5, 1.62, 0.84, 0.62, -0.4);
    if (herm) {
      // Olda's hermitage: firewood stack, kettle fire, low fence stubs
      for (let i = 0; i < 5; i++)
        k.cyl('struct', ROT, 0.09, 0.1, 1.1, 5, -w / 2 - 0.55, c.ground(-w / 2 - 0.55, -0.6) + 0.14 + Math.floor(i / 3) * 0.19, -0.6 + (i % 3) * 0.24, Math.PI / 2);
      campfire(c, 1.2, d / 2 + 2.2, { base: 1.7, range: 9 });
      bench(c, -0.6, d / 2 + 2.4, 1.4);
      c.colCyl(-w / 2 - 0.55, -0.6, 0.7);
    }
    c.colBox(0, -d / 2 + 0.22, w / 2, 0.35);
    c.colBox(-w / 2 + 0.22, 0, 0.35, d / 2);
    c.colBox(w / 2 - 0.22, 0, 0.35, d / 2);
    c.colBox(0.9, -d / 2 + 0.95, 0.97, 0.68);
    c.colCyl(-0.9, 0.3, 0.45);
    c.inter('Work the Bellows', 'forge', 0.4, 1.4);
  }

  function bChapel(c) {
    const k = c.k, rng = c.rng;
    const w = 5.2, d = 7.4, h = 3.4, rise = 2.9;
    k.box('struct', STONE, w + 0.4, 1.8, d + 0.4, 0, -0.75, 0);
    k.box('struct', STONE, w, 0.3, d, 0, 0.18, 0);
    k.box('struct', STONE, 0.4, h, d, -(w / 2 - 0.2), h / 2 + 0.2, 0);
    k.box('struct', STONE, 0.4, h, d, w / 2 - 0.2, h / 2 + 0.2, 0);
    k.box('struct', STONE, w, h, 0.4, 0, h / 2 + 0.2, -d / 2 + 0.2);
    k.box('struct', STONE, 1.85, h, 0.5, -1.675, h / 2 + 0.2, d / 2 - 0.25);
    k.box('struct', STONE, 1.85, h, 0.5, 1.675, h / 2 + 0.2, d / 2 - 0.25);
    k.box('struct', STONE, 1.6, 1.1, 0.5, 0, h - 0.55 + 0.2, d / 2 - 0.25);
    k.tri('struct', DARK, 1.34, 0.55, 0.2, 0, 2.36, d / 2 - 0.02);        // pointed arch over the door
    k.box('struct', TIMBER, 0.18, 2.4, 0.22, -0.75, 1.4, d / 2 - 0.02);
    k.box('struct', TIMBER, 0.18, 2.4, 0.22, 0.75, 1.4, d / 2 - 0.02);
    gable(c, STONE, SLATE, w, d, h + 0.2, rise, 0.45, 'z');
    // buttresses + narrow lancet windows
    for (const sx of [-1, 1]) for (const z of [-2.3, 0, 2.3]) {
      k.box('struct', STONE, 0.5, h * 0.82, 0.55, sx * (w / 2 + 0.2), h * 0.41 + 0.1, z, 0, sx * -0.06);
      if (z !== 0) winPane(c, sx * (w / 2 - 0.2), 2.1, z + 1.15, Math.PI / 2, 0.45, 1.3);
    }
    k.cyl('rune', 0, 0.55, 0.55, 0.22, 9, 0, h + 1.5, -d / 2 + 0.18, Math.PI / 2);  // rose window
    // belfry astride the front ridge
    const ry0 = h + 0.2 + rise;
    k.box('struct', STONE, 1.3, 0.16, 1.3, 0, ry0 + 0.1, d / 2 - 1.2);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      k.box('struct', TIMBER, 0.14, 0.95, 0.14, sx * 0.5, ry0 + 0.62, d / 2 - 1.2 + sz * 0.5);
    k.cyl('metal', IRON, 0.13, 0.2, 0.3, 6, 0, ry0 + 0.62, d / 2 - 1.2);
    k.cyl('struct', SLATE, 0.03, 0.98, 0.75, 4, 0, ry0 + 1.45, d / 2 - 1.2);
    // interior: pews, dais, the Emberheart altar
    for (const sx of [-1, 1]) for (const z of [0.6, 1.9]) {
      k.box('struct', ROT, 1.7, 0.45, 0.45, sx * 1.2, 0.55, z);
      c.colBox(sx * 1.2, z, 0.85, 0.25);
    }
    k.box('struct', STONE, 3.2, 0.35, 1.9, 0, 0.5, -2.5);
    k.box('struct', STONE, 1.8, 0.95, 0.9, 0, 1.1, -2.7);
    k.box('struct', STONE, 2.0, 0.18, 1.05, 0, 1.62, -2.7);
    emberBowl(c, 0, 1.7, -2.7, { base: 2.1, range: 12, color: 0xff9a3c });
    k.box('rune', 0, 1.9, 0.14, 0.96, 0, 1.4, -2.7);                      // glowing seam in the altar
    c.colBox(-(w / 2 - 0.2), 0, 0.3, d / 2);
    c.colBox(w / 2 - 0.2, 0, 0.3, d / 2);
    c.colBox(0, -d / 2 + 0.2, w / 2, 0.3);
    c.colBox(-1.675, d / 2 - 0.25, 0.925, 0.33);
    c.colBox(1.675, d / 2 - 0.25, 0.925, 0.33);
    c.colBox(0, -2.65, 1.05, 0.55);
    c.inter('The Emberheart', 'chapel', 0, -1.4);
  }

  function bMill(c) {
    const k = c.k, rng = c.rng;
    // tapered stone tower + timber cap
    k.cyl('struct', STONE, 1.55, 2.15, 6.4, 9, 0, 2.9, 0);
    k.cyl('struct', STONE, 2.3, 2.5, 0.8, 9, 0, -0.2, 0);
    k.cyl('struct', TIMBER, 0.28, 1.78, 1.7, 9, 0, 6.95, 0);
    k.cyl('struct', DARK, 0.07, 0.07, 0.55, 5, 0, 7.95, 0);
    doorway(c, 0, 1.92, 0, 1.0, 1.95);
    winPane(c, 0, 3.5, -1.78, Math.PI, 0.55, 0.7);
    winPane(c, -1.8, 4.6, 0, Math.PI / 2, 0.5, 0.6);
    // axle + rotating sails (face +x)
    k.cyl('struct', DARK, 0.13, 0.13, 1.4, 6, 1.8, 5.6, 0, 0, Math.PI / 2);
    const sails = k.part('struct', () => {
      k.cyl('struct', DARK, 0.3, 0.34, 0.5, 7, 0, 0, 0, 0, Math.PI / 2);
      for (let i = 0; i < 4; i++) {
        const a = i * (Math.PI / 2);
        if (i < 2) k.box('struct', TIMBER, 0.17, 8.8, 0.17, 0, 0, 0, 0, 0, a);
        const cy = 2.6, cz = 0.62, s = Math.sin(a), co = Math.cos(a);
        k.box('struct', CLOTH, 0.07, 3.5, 1.05, 0, cy * co - cz * s, cy * s + cz * co, 0, 0, a);
      }
    });
    sails.position.set(2.5, 5.6, 0);
    c.g.add(sails);
    wheels.push({ obj: sails, speed: 0.5 });
    // millstone + sacks by the door
    k.cyl('struct', STONE, 0.6, 0.6, 0.22, 9, -2.55, c.ground(-2.55, 0.9) + 0.4, 0.9, 0.35, 1.25);
    k.box('struct', CLOTH, 0.5, 0.55, 0.45, 1.4, c.ground(1.4, 1.9) + 0.24, 1.9, 0.4);
    k.box('struct', CLOTH, 0.45, 0.45, 0.4, 1.0, c.ground(1.0, 2.2) + 0.2, 2.2, 1.1);
    crate(c, -1.6, 1.9);
    c.colCyl(0, 0, 2.35);
    c.inter('Search the Mill', 'mill', 0, 2.4);
  }

  function bStall(c) {
    const k = c.k, rng = c.rng;
    const cloth = (c.hash & 1) ? CLOTH : CLOTH2, cloth2 = (c.hash & 1) ? CLOTH2 : CLOTH;
    const w = 2.6, d = 1.8, gy = c.ground(0, 0);
    for (const sx of [-1, 1]) {
      k.cyl('struct', TIMBER, 0.07, 0.09, 2.4, 5, sx * (w / 2 - 0.1), gy + 1.2, -d / 2 + 0.1);
      k.cyl('struct', TIMBER, 0.07, 0.09, 1.95, 5, sx * (w / 2 - 0.1), gy + 0.97, d / 2 - 0.1);
    }
    k.box('struct', cloth, w + 0.5, 0.06, d + 0.75, 0, gy + 2.05, 0.12, 0, 0, 0.22);   // slanted canopy
    k.box('struct', cloth, w + 0.5, 0.2, 0.06, 0, gy + 1.76, d / 2 + 0.44);
    k.box('struct', TIMBER, w - 0.2, 0.1, 0.85, 0, gy + 0.98, d / 2 - 0.5);
    k.box('struct', ROT, w - 0.5, 0.92, 0.6, 0, gy + 0.46, d / 2 - 0.5);
    // wares
    k.box('struct', ROT, 0.5, 0.5, 0.5, -w / 2 + 0.42, gy + 0.22, -0.32, rng.range(0, 1));
    k.box('struct', ROT, 0.42, 0.42, 0.42, -w / 2 + 0.48, gy + 0.66, -0.34, rng.range(0, 1));
    k.cyl('struct', MUD, 0.16, 0.12, 0.3, 6, 0.32, gy + 1.18, d / 2 - 0.55);
    k.cyl('struct', MUD, 0.13, 0.1, 0.24, 6, 0.68, gy + 1.15, d / 2 - 0.38);
    k.box('struct', cloth2, 0.5, 0.32, 0.42, -0.6, gy + 1.19, d / 2 - 0.5, 0.2);
    k.box('struct', BONE, 0.4, 0.18, 0.3, 0.05, gy + 1.12, d / 2 - 0.32, -0.3);
    c.colBox(0, 0, w / 2, d / 2);
  }

  function bWell(c) {
    const k = c.k, rng = c.rng, gy = c.ground(0, 0);
    k.cyl('struct', STONE, 0.98, 1.1, 0.95, 9, 0, gy + 0.42, 0);
    k.cyl('struct', DARK, 0.74, 0.74, 0.14, 9, 0, gy + 0.84, 0);          // dark water disc
    k.cyl('struct', STONE, 1.18, 1.28, 0.18, 9, 0, gy + 0.04, 0);
    for (const sx of [-1, 1]) k.cyl('struct', TIMBER, 0.09, 0.11, 2.15, 5, sx * 0.95, gy + 1.05, 0);
    k.cyl('struct', TIMBER, 0.085, 0.085, 2.0, 6, 0, gy + 2.0, 0, 0, Math.PI / 2);  // windlass
    k.cyl('struct', ROPE, 0.115, 0.115, 0.42, 6, 0, gy + 2.0, 0, 0, Math.PI / 2);
    k.box('struct', TIMBER, 0.3, 0.06, 0.06, 1.05, gy + 2.0, 0.22, 0, 0, 0.9);      // crank
    k.cyl('struct', ROPE, 0.022, 0.022, 0.95, 4, 0, gy + 1.5, 0);
    k.cyl('struct', ROT, 0.17, 0.13, 0.26, 6, 0, gy + 1.0, 0);
    k.box('struct', SLATE, 2.6, 0.09, 1.05, 0, gy + 2.55, 0.44, 0, 0, 0.6);
    k.box('struct', SLATE, 2.6, 0.09, 1.05, 0, gy + 2.55, -0.44, 0, 0, -0.6);
    k.box('struct', SLATE, 2.7, 0.12, 0.24, 0, gy + 2.82, 0);
    c.colCyl(0, 0, 1.18);
    c.inter('Draw Water', 'well', 0, 1.0);
  }

  function bLamppost(c) {
    const k = c.k, rng = c.rng, gy = c.ground(0, 0);
    if (c.poi.variant === 'lantern') {
      // Saltreed grave-lantern: leaning driftwood post, unlit until the player sets its flame
      k.cyl('struct', ROT, 0.06, 0.11, 2.3, 5, 0, gy + 1.1, 0, rng.range(-0.1, 0.1), rng.range(-0.1, 0.1));
      k.cyl('struct', ROT, 0.04, 0.05, 0.75, 4, 0.22, gy + 2.08, 0, 0, Math.PI / 2 - 0.12);
      k.box('struct', ROPE, 0.03, 0.2, 0.03, 0.52, gy + 1.98, 0);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x1d2a26, emissive: 0x8fe3cf, emissiveIntensity: 0, roughness: 0.6, flatShading: true,
      });
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.24, 0.17), mat);
      glass.position.set(0.52, gy + 1.74, 0);
      c.g.add(glass);
      const cage = k.part('metal', () => {
        k.box('metal', IRON, 0.22, 0.05, 0.22, 0, 0.16, 0);
        k.box('metal', IRON, 0.25, 0.06, 0.25, 0, -0.17, 0);
      });
      cage.position.set(0.52, gy + 1.74, 0);
      c.g.add(cage);
      for (let i = 0; i < 4; i++) {
        const a = rng.range(0, Math.PI * 2), r = rng.range(0.2, 0.5);
        k.cyl('struct', MOSS, 0.015, 0.028, rng.range(0.6, 1.1), 3,
          Math.cos(a) * r, gy + 0.4, Math.sin(a) * r, rng.range(-0.15, 0.15), rng.range(-0.15, 0.15));
      }
      lanterns.set(c.poi.id, { mat, lit: false });
      c.fire(0.52, gy + 1.86, 0, {
        key: c.poi.id + ':lamp', enabled: false, nightOnly: false,
        color: 0x9fe8d8, base: 1.7, range: 9,
      });
      c.inter('Set the Lantern', 'lantern');
      c.colCyl(0, 0, 0.18);
      return;
    }
    k.cyl('metal', IRON, 0.045, 0.075, 3.1, 6, 0, gy + 1.55, 0);
    k.cyl('metal', IRON, 0.1, 0.14, 0.2, 6, 0, gy + 0.1, 0);
    k.cyl('metal', IRON, 0.035, 0.035, 0.6, 5, 0.28, gy + 3.02, 0, 0, Math.PI / 2);
    k.box('metal', IRON, 0.04, 0.1, 0.04, 0.55, gy + 2.96, 0);
    k.cyl('metal', IRON, 0.03, 0.03, 0.5, 5, 0.16, gy + 2.78, 0, 0, Math.PI / 4);
    hangLantern(c, 0.55, gy + 2.9, 0, {});
    c.colCyl(0, 0, 0.16);
  }

  function bSignpost(c) {
    const k = c.k, rng = c.rng, gy = c.ground(0, 0);
    k.cyl('struct', TIMBER, 0.07, 0.1, 2.5, 6, 0, gy + 1.2, 0, rng.range(-0.05, 0.05), rng.range(-0.05, 0.05));
    const n = 1 + (c.hash % 2);
    for (let i = 0; i <= n; i++) {
      const ry = i * rng.range(0.5, 1.0) * (i % 2 ? -1 : 1);
      const y = gy + 2.18 - i * 0.45;
      let p = rotXZ(0, 0, 0.38, 0, ry);
      k.box('struct', ROT, 1.1, 0.27, 0.07, p[0], y, p[1], ry);
      p = rotXZ(0, 0, 0.38, 0.045, ry);
      k.box('struct', DARK, 0.85, 0.13, 0.02, p[0], y, p[1], ry);
      if (i >= n) break;
    }
    k.box('struct', STONE, 0.5, 0.3, 0.42, 0.45, gy + 0.08, 0.32, rng.range(0, 3), rng.range(-0.1, 0.1));
    c.colCyl(0, 0, 0.16);
    c.inter('Read the Signpost', 'signpost');
  }

  function bShrine(c) {
    const k = c.k, rng = c.rng;
    // stepped dais + leaning rune stele + flame bowl (fast-travel stone)
    k.cyl('struct', STONE, 1.7, 2.0, 0.5, 9, 0, 0.05, 0);
    k.cyl('struct', STONE, 1.25, 1.45, 0.44, 9, 0, 0.46, 0);
    k.box('struct', STONE, 1.0, 2.6, 0.55, 0, 1.85, -0.55, 0, 0, -0.06);
    k.box('struct', STONE, 1.25, 0.35, 0.75, 0, 0.78, -0.55);
    k.box('struct', STONE, 0.8, 0.4, 0.52, 0, 3.16, -0.63, 0, 0, -0.06);
    k.box('rune', 0, 0.15, 1.5, 0.62, 0, 1.95, -0.55, 0, 0, -0.06);     // seams pierce the stele
    k.box('rune', 0, 0.45, 0.15, 0.62, 0, 2.52, -0.55, 0, 0, -0.06);
    k.box('rune', 0, 0.45, 0.15, 0.62, 0, 1.42, -0.55, 0, 0, -0.06);
    k.cyl('struct', STONE, 0.4, 0.3, 0.36, 7, 0, 0.86, 0.55);
    k.cyl('rune', 0, 0.29, 0.34, 0.1, 7, 0, 1.0, 0.55);
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, Math.PI * 2), r = rng.range(1.05, 1.3);
      k.cyl('struct', BONE, 0.045, 0.055, rng.range(0.14, 0.3), 5, Math.cos(a) * r, 0.74, Math.sin(a) * r);
    }
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.55, 6), MAT.flame);
    flame.geometry.translate(0, 0.275, 0);
    flame.position.set(0, 1.02, 0.55);
    flame.visible = false;
    flame.userData.dyn = true;
    c.g.add(flame);
    flames.push({ mesh: flame, phase: rng.range(0, 6) });
    shrines.set(c.poi.id, { flame, poi: c.poi, unlocked: false });
    c.fire(0, 1.5, 0.55, {
      key: c.poi.id + ':bowl', enabled: false, nightOnly: false,
      color: 0xbcd6ff, base: 2.2, range: 13,
    });
    c.colBox(0, -0.55, 0.72, 0.48);
    c.inter('Pray at the Shrine', 'shrine', 0, 1.3);
  }

  function bGraveyard(c) {
    const k = c.k, rng = c.rng;
    const R = 8.6, segs = 14, gateA = -Math.PI / 2;       // gate opens toward local -z
    const brokenSeg = 3 + (c.hash % 5);
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + Math.PI / segs;
      let da = Math.abs(a - (gateA + Math.PI * 2 * (a > Math.PI ? 1 : 0)));
      da = Math.min(Math.abs(a - gateA), Math.abs(a - gateA - Math.PI * 2), Math.abs(a - gateA + Math.PI * 2));
      if (da < 0.36 || i === brokenSeg) continue;
      const x = Math.cos(a) * R, z = Math.sin(a) * R, gy = c.ground(x, z);
      const len = (2 * Math.PI * R) / segs - 0.3, hh = rng.range(0.6, 0.95);
      k.box('struct', STONE, len, hh, 0.5, x, gy + hh / 2 - 0.12, z, -a + Math.PI / 2, rng.range(-0.05, 0.05));
      c.colBox(x, z, len / 2, 0.3, -a + Math.PI / 2);
    }
    // lych gate
    const ggy = c.ground(0, -R);
    for (const s of [-1, 1]) {
      k.box('struct', TIMBER, 0.26, 2.5, 0.26, s * 1.1, ggy + 1.18, -R);
      c.colCyl(s * 1.1, -R, 0.22);
    }
    k.box('struct', SLATE, 3.0, 0.1, 1.15, 0, ggy + 2.5, -R - 0.45, 0, 0, 0.55);
    k.box('struct', SLATE, 3.0, 0.1, 1.15, 0, ggy + 2.5, -R + 0.45, 0, 0, -0.55);
    k.box('struct', TIMBER, 3.0, 0.14, 0.2, 0, ggy + 2.76, -R);
    // tilted stones, tomb, dead oak, open grave
    for (let i = 0; i < 11; i++) {
      const a = rng.range(0, Math.PI * 2), r = rng.range(2.2, 7.2);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(x) < 1.4 && z < -1.2) continue;          // keep the gate path clear
      gravestone(c, x, z);
    }
    deadOak(c, 4.8, 3.6);
    const ty = c.ground(-3.4, 2.6);
    k.box('struct', STONE, 2.2, 0.85, 1.25, -3.4, ty + 0.38, 2.6, 0.3, 0, 0.03);
    k.box('struct', STONE, 2.4, 0.22, 1.45, -3.4, ty + 0.88, 2.6, 0.3, 0, 0.03);
    gravestone(c, -3.4, 1.55);
    c.colBox(-3.4, 2.6, 1.25, 0.8, 0.3);
    const my = c.ground(0.9, 0.5);
    k.box('struct', MUD, 1.05, 0.34, 1.95, 0.9, my + 0.05, 0.5, 0.25);   // fresh mound
    k.box('struct', DARK, 0.85, 0.1, 1.55, 2.4, c.ground(2.4, 0.8) + 0.02, 0.8, -0.2); // open pit
    k.cyl('struct', TIMBER, 0.035, 0.045, 1.5, 5, 1.7, c.ground(1.7, 1.6) + 0.7, 1.6, 0.5, 0.3);
    k.box('metal', IRON, 0.22, 0.3, 0.04, 1.38, c.ground(1.7, 1.6) + 0.12, 1.42, 0.3);  // shovel
    c.inter('Scatter Grave Ash', 'graveyard', 0.9, 0.5);
  }

  function bMonolith(c) {
    const k = c.k, rng = c.rng;
    if (c.poi.variant === 'circle') {
      // the Drowned Circle: half-sunk tilted ring + flat altar slab
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + 0.25;
        const r = rng.range(3.6, 4.4), x = Math.cos(a) * r, z = Math.sin(a) * r;
        const gy = c.ground(x, z), h = rng.range(1.3, 2.7);
        k.box('struct', STONE, rng.range(0.6, 0.95), h, 0.55, x, gy + h / 2 - rng.range(0.2, 0.55), z,
          a + rng.range(-0.3, 0.3), rng.range(-0.2, 0.2), rng.range(-0.16, 0.1));
        k.box('struct', MOSS, rng.range(0.5, 0.8), 0.1, 0.6, x, gy + 0.04, z, a);
        c.colCyl(x, z, 0.55);
      }
      const gy0 = c.ground(0, 0);
      k.cyl('struct', STONE, 1.35, 1.55, 0.5, 8, 0, gy0 + 0.1, 0);
      k.box('rune', 0, 1.7, 0.06, 0.15, 0, gy0 + 0.36, 0, 0.5);
      k.box('rune', 0, 1.7, 0.06, 0.15, 0, gy0 + 0.36, 0, -0.65);
      k.box('rune', 0, 0.15, 0.06, 1.7, 0, gy0 + 0.36, 0, 0.1);
      bonePile(c, 1.1, 1.4, 0.9);
      c.colCyl(0, 0, 1.45);
      c.inter('Examine the Drowned Circle', 'monolith', 0, 2.2);
    } else {
      // the Warden's Monolith: one great leaning stone, rune seams piercing it
      const gy = c.ground(0, 0);
      k.box('struct', STONE, 1.5, 4.6, 1.0, 0, gy + 2.05, 0, 0.3, 0.04, -0.05);
      k.box('struct', STONE, 1.8, 0.55, 1.3, 0, gy + 0.16, 0, 0.3);
      k.box('struct', STONE, 1.1, 0.6, 0.72, 0, gy + 4.42, -0.12, 0.3, 0.04, -0.05);
      k.box('rune', 0, 0.14, 3.4, 1.08, -0.3, gy + 2.0, 0, 0.3, 0.04, -0.05);
      k.box('rune', 0, 0.14, 2.6, 1.08, 0.32, gy + 2.2, 0, 0.3, 0.04, -0.05);
      k.box('rune', 0, 1.58, 0.16, 1.08, 0, gy + 3.3, 0, 0.3, 0.04, -0.05);
      k.box('struct', MOSS, 1.0, 1.1, 0.08, -0.2, gy + 1.0, 0.51, 0.3, 0.04, -0.05);
      k.box('struct', STONE, 0.8, 0.35, 0.6, -1.6, c.ground(-1.6, 1.3) + 0.1, 1.3, 0.8, 0, 0.06);
      bonePile(c, 1.5, 1.2, 0.9);
      c.colBox(0, 0, 0.95, 0.72, 0.3);
      c.inter('Examine the Monolith', 'monolith', 0, 1.6);
    }
  }

  function bCamp(c) {
    const k = c.k, rng = c.rng;
    const cult = c.poi.type === 'camp_cult';
    const hunter = c.poi.variant === 'hunter' || c.poi.type === 'camp_hunter';
    const cloth = cult ? CULTCLOTH : hunter ? CLOTH2 : CLOTH;
    campfire(c, 0, 0, {});
    const n = hunter ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.55 + rng.range(-0.25, 0.25);
      const r = rng.range(3.4, 4.6);
      tent(c, Math.cos(a) * r, Math.sin(a) * r, -a - Math.PI / 2 + rng.range(-0.15, 0.15), cloth);
    }
    bench(c, 1.7, -1.1, rng.range(0, 3.1));
    const sa = rng.range(0, 6.3), sx = Math.cos(sa) * 2.1, sz = Math.sin(sa) * 2.1;
    k.cyl('struct', ROT, 0.2, 0.24, 0.5, 6, sx, c.ground(sx, sz) + 0.22, sz);
    crate(c, -2.6, 1.8);
    rack(c, 2.8, 2.2, rng.range(0, 3), hunter);
    if (hunter) {
      k.box('struct', CLOTH2, 0.85, 0.07, 1.9, -1.3, c.ground(-1.3, 2.7) + 0.07, 2.7, 0.4);   // bedroll
      k.box('struct', CLOTH, 0.4, 0.16, 0.3, -1.7, c.ground(-1.3, 2.7) + 0.16, 3.3, 0.4);
      barrel(c, 3.3, -1.5);
    } else if (cult) {
      // the Choir: cold candle ring, bones, tattered banner
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.9, r = 1.95;
        const x = Math.cos(a) * r, z = Math.sin(a) * r, gy = c.ground(x, z);
        k.cyl('struct', BONE, 0.05, 0.06, rng.range(0.2, 0.42), 5, x, gy + 0.18, z);
        k.box('rune', 0, 0.07, 0.1, 0.07, x, gy + 0.44, z);
      }
      bonePile(c, -1.9, -2.3, 1.1);
      bonePile(c, 2.5, -2.0, 0.8);
      const bx = 3.4, bz = -1.6, by = c.ground(bx, bz);
      k.cyl('struct', DARK, 0.06, 0.09, 3.4, 5, bx, by + 1.68, bz);
      k.cyl('struct', DARK, 0.04, 0.04, 1.15, 4, bx, by + 3.24, bz, 0, Math.PI / 2);
      const ban = k.part('struct', () => {
        k.box('struct', CULTCLOTH, 0.92, 1.6, 0.05, 0, -0.78, 0);
        k.box('struct', 0x8a93b4, 0.34, 0.34, 0.08, 0, -0.72, 0);
      });
      ban.position.set(bx, by + 3.2, bz);
      c.g.add(ban);
      sways.push({ obj: ban, axis: 'x', base: 0, amp: 0.17, speed: 1.1, phase: rng.range(0, 6) });
      c.colCyl(bx, bz, 0.16);
    } else {
      barrel(c, -2.2, -2.4);
      // sharpened palisade arc on the exposed flank
      for (let i = 0; i < 7; i++) {
        const a = -0.5 + (i / 6) * 1.9 + rng.range(-0.06, 0.06);
        const r = 5.6, x = Math.cos(a) * r, z = Math.sin(a) * r, gy = c.ground(x, z);
        k.cyl('struct', ROT, 0.02, 0.14, rng.range(1.7, 2.2), 5, x, gy + 0.82, z,
          rng.range(-0.14, 0.14), rng.range(-0.14, 0.14));
        c.colCyl(x, z, 0.2);
      }
      crate(c, -3.1, 1.0, 0.6);
    }
  }

  // ------------------------------------------------ builders: ruins & dungeon
  function bTowerRuin(c) {
    const k = c.k, rng = c.rng;
    const R = rng.range(2.0, 2.6), wall = 0.55;
    const fullH = rng.range(8, 13);
    const segs = 11;
    // jagged broken crown: each wall column rises to a random height
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = Math.cos(a) * R, z = Math.sin(a) * R;
      const h = fullH * rng.range(0.42, 1.0);
      const gy = c.ground(x, z);
      k.box('struct', STONE, (2 * Math.PI * R) / segs + 0.14, h, wall,
        x, gy + h / 2, z, -a + Math.PI / 2, rng.range(-0.015, 0.015));
      if (rng.chance(0.5)) k.box('struct', MOSS, 0.5, rng.range(0.4, 1.0), 0.08, x, gy + h * 0.4, z, -a + Math.PI / 2);
    }
    // a doorway gap on the -z face (carve by overlaying DARK)
    k.box('struct', DARK, 1.0, 2.0, wall + 0.05, 0, 1.0, -R, 0);
    // rubble ring at the base
    for (let i = 0; i < 9; i++) {
      const a = rng.range(0, Math.PI * 2), r = R + rng.range(0.4, 2.6);
      const x = Math.cos(a) * r, z = Math.sin(a) * r, gy = c.ground(x, z);
      const s = rng.range(0.4, 1.1);
      k.box('struct', STONE, s, s * 0.7, s, x, gy + s * 0.3, z, rng.range(0, 6), rng.range(-0.3, 0.3), rng.range(-0.3, 0.3));
    }
    // collapsed floor inside, a little debris
    bonePile(c, rng.range(-0.6, 0.6), rng.range(-0.6, 0.6), 0.7);
    c.colCyl(0, 0, R + 0.4);
  }

  function bWall(c) {
    const k = c.k, rng = c.rng;
    // a curtain-wall segment: crenellated top, a tumbled breach by hash
    const len = 9, h = rng.range(3.6, 4.6), th = 0.9;
    const breach = (c.hash % 7) < 2;        // some segments are broken open
    if (breach) {
      // two stubs with a gap + rubble pile between
      for (const s of [-1, 1]) {
        const segLen = rng.range(2.4, 3.4);
        const cx = s * (len / 2 - segLen / 2);
        const hh = h * rng.range(0.5, 0.85);
        k.box('struct', STONE, segLen, hh, th, cx, hh / 2, 0);
        crenellate(c, cx, 0, segLen, hh, th);
        c.colBox(cx, 0, segLen / 2, th / 2);
      }
      for (let i = 0; i < 6; i++) {
        const x = rng.range(-1.6, 1.6), z = rng.range(-1.0, 1.0), s = rng.range(0.4, 0.9);
        k.box('struct', STONE, s, s * 0.7, s, x, c.ground(x, z) + s * 0.3, z, rng.range(0, 6), rng.range(-0.3, 0.3));
      }
    } else {
      k.box('struct', STONE, len, h, th, 0, h / 2, 0);
      crenellate(c, 0, 0, len, h, th);
      c.colBox(0, 0, len / 2, th / 2);
      // a few moss patches + arrow slits
      k.box('struct', DARK, 0.16, 0.8, th + 0.04, rng.range(-3, 3), h * 0.6, 0);
      k.box('struct', MOSS, 1.2, 0.9, 0.07, rng.range(-3, 3), h * 0.35, th / 2, 0);
    }
  }

  // merlons + crenels along the top edge of a wall segment
  function crenellate(c, cx, cz, len, h, th) {
    const k = c.k;
    const n = Math.max(2, Math.round(len / 1.2));
    const step = len / n;
    for (let i = 0; i < n; i += 1) {
      if (i % 2 === 1) continue;
      const x = cx - len / 2 + step * (i + 0.5);
      k.box('struct', STONE, step * 0.92, 0.55, th, x, h + 0.27, cz);
    }
  }

  function bKeepGate(c) {
    const k = c.k, rng = c.rng;
    const span = 5.0, towerR = 1.7, towerH = 9.5;
    // twin drum towers
    for (const s of [-1, 1]) {
      const tx = s * (span / 2 + towerR * 0.6);
      const segs = 9;
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const x = tx + Math.cos(a) * towerR, z = Math.sin(a) * towerR;
        const hh = towerH * rng.range(0.78, 1.0);
        k.box('struct', STONE, (2 * Math.PI * towerR) / segs + 0.12, hh, 0.5, x, hh / 2, z, -a + Math.PI / 2);
      }
      crenelRing(c, tx, 0, towerR, towerH * 0.8, segs);
      c.colCyl(tx, 0, towerR + 0.2);
    }
    // the arch over the gateway
    k.box('struct', STONE, span + 1.2, 1.4, 1.4, 0, towerH * 0.62, 0);
    for (let i = 0; i < 5; i++) {
      const t = i / 4, ax = (t - 0.5) * span;
      const ay = towerH * 0.5 + Math.sin(t * Math.PI) * 1.3;
      k.box('struct', STONE, span / 5 + 0.2, 0.7, 1.3, ax, ay, 0, 0, Math.cos(t * Math.PI) * 0.5);
    }
    // raised portcullis bars in the dark gateway
    for (let i = 0; i < 5; i++) {
      const bx = (i / 4 - 0.5) * (span - 0.6);
      k.box('metal', IRON, 0.1, 3.0, 0.1, bx, towerH * 0.5 + 2.0, 0);
    }
    for (let i = 0; i < 3; i++) k.box('metal', IRON, span - 0.4, 0.1, 0.1, 0, towerH * 0.5 + 1.2 + i * 0.9, 0);
    k.box('struct', DARK, span - 0.5, towerH * 0.5, 0.3, 0, towerH * 0.25, 0);   // shadowed passage
    // flanking wall stubs
    for (const s of [-1, 1]) {
      const wx = s * (span / 2 + towerR * 1.2 + 1.6);
      k.box('struct', STONE, 3.2, 4.2 * rng.range(0.7, 1), 0.85, wx, 2.0, 0);
      c.colBox(wx, 0, 1.6, 0.45);
    }
    c.inter('Pass the Gate', 'door', 0, 0);
  }

  function crenelRing(c, cx, cz, r, h, segs) {
    const k = c.k;
    for (let i = 0; i < segs; i += 2) {
      const a = (i / segs) * Math.PI * 2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      k.box('struct', STONE, (2 * Math.PI * r) / segs + 0.1, 0.5, 0.5, x, h + 0.25, z, -a + Math.PI / 2);
    }
  }

  function bKeepHall(c) {
    const k = c.k, rng = c.rng;
    const monastery = c.poi.type === 'ruin_monastery';
    const w = monastery ? 11 : 13, d = monastery ? 8 : 9, wallH = rng.range(5.5, 7);
    const th = 0.7;
    // four walls with window holes, one end collapsed
    const collapse = 0.4;     // fraction of the far wall that's rubble
    // long walls
    for (const s of [-1, 1]) {
      const zc = s * (d / 2);
      // build as merlon-broken top
      const cols = 9;
      for (let i = 0; i < cols; i++) {
        const x = (i / (cols - 1) - 0.5) * w;
        const hh = wallH * rng.range(0.62, 1.0);
        k.box('struct', STONE, w / cols + 0.1, hh, th, x, hh / 2, zc);
      }
      // arched window holes
      for (let i = 0; i < 3; i++) {
        const x = (i - 1) * (w / 3.2);
        k.box('struct', DARK, 1.2, 1.8, th + 0.05, x, wallH * 0.5, zc);
        k.box('struct', monastery ? 0x6f7d92 : DARK, 1.2, 0.5, th + 0.06, x, wallH * 0.5 + 1.1, zc);
      }
      c.colBox(0, zc, w / 2, th / 2);
    }
    // near end wall (with grand doorway), far end collapsed to stubs
    k.box('struct', STONE, th, wallH, d, -w / 2, wallH / 2, 0);
    c.colBox(-w / 2, 0, th / 2, d / 2);
    k.box('struct', DARK, th + 0.05, 2.4, 1.6, -w / 2, 1.2, 0);   // doorway
    // far end: rubble stubs
    for (let i = 0; i < 4; i++) {
      const z = (i / 3 - 0.5) * d;
      const hh = wallH * rng.range(0.2, 0.6) * (1 - collapse);
      k.box('struct', STONE, th, hh, d / 4.5, w / 2, hh / 2, z);
    }
    // fallen rubble + columns inside
    for (let i = 0; i < 7; i++) {
      const x = rng.range(-w / 2 + 1, w / 2 - 1), z = rng.range(-d / 2 + 1, d / 2 - 1);
      const s = rng.range(0.5, 1.2);
      k.box('struct', STONE, s, s * 0.6, s, x, c.ground(x, z) + s * 0.3, z, rng.range(0, 6), rng.range(-0.25, 0.25));
    }
    // a long table remnant + throne at the near end
    k.box('struct', TIMBER, 1.1, 0.5, 4.0, -w / 2 + 3.2, 0.4, 0, 0);
    k.box('struct', ROT, 1.1, 0.1, 4.0, -w / 2 + 3.2, 0.66, 0, 0);
    // throne
    const tx = -w / 2 + 1.4;
    k.box('struct', STONE, 1.3, 1.0, 1.2, tx, 0.5, 0);
    k.box('struct', STONE, 1.3, 2.2, 0.3, tx - 0.5, 1.1, 0);
    if (monastery) {
      // a broken altar + scattered candle stubs (cult holds it)
      k.box('struct', STONE, 2.0, 0.9, 1.0, 2.5, 0.45, 0);
      k.box('struct', DARK, 2.2, 0.16, 1.2, 2.5, 0.92, 0);
      for (let i = 0; i < 4; i++) {
        const x = 2.5 + rng.range(-1, 1), z = rng.range(-1, 1);
        k.cyl('struct', BONE, 0.05, 0.06, rng.range(0.15, 0.4), 5, x, c.ground(x, z) + 0.2, z);
      }
    }
    deadOak(c, w / 2 - 2, d / 2 - 1.5);
  }

  function bBridge(c) {
    const k = c.k, rng = c.rng;
    // a stone arch spanning a stream; length along local x
    const len = 9, wide = 3.0;
    const arcN = 9;
    for (let i = 0; i < arcN; i++) {
      const t = i / (arcN - 1);
      const x = (t - 0.5) * len;
      const drop = Math.sin(t * Math.PI) * 1.1;
      const y = 0.2 + drop * 0.4;
      k.box('struct', STONE, len / arcN + 0.12, 0.5, wide, x, y, 0, 0, 0);
      // underside arch stones
      if (i > 0 && i < arcN - 1) k.box('struct', STONE, len / arcN, 0.4, wide - 0.4, x, y - 0.5, 0, 0, Math.cos(t * Math.PI) * 0.4);
    }
    // parapet rails
    for (const s of [-1, 1]) {
      for (let i = 0; i < arcN; i++) {
        const t = i / (arcN - 1), x = (t - 0.5) * len;
        const y = 0.2 + Math.sin(t * Math.PI) * 1.1 * 0.4;
        k.box('struct', STONE, len / arcN + 0.1, 0.5, 0.25, x, y + 0.5, s * (wide / 2 - 0.12));
      }
    }
    // abutment colliders at the ends only (keep the deck walkable)
    c.colBox(-len / 2, 0, 0.4, wide / 2);
    c.colBox(len / 2, 0, 0.4, wide / 2);
  }

  function bDock(c) {
    const k = c.k, rng = c.rng;
    // planks on posts reaching toward local +z (water)
    const len = 7, wide = 2.2;
    const posts = 4;
    for (let i = 0; i <= posts; i++) {
      const z = (i / posts) * len;
      for (const s of [-1, 1]) {
        const x = s * (wide / 2 - 0.15);
        const gy = c.ground(x, z);
        const top = 0.3;
        k.cyl('struct', ROT, 0.13, 0.15, top - gy + 0.4, 6, x, (top + gy) / 2, z);
      }
    }
    // deck planks
    for (let i = 0; i < 12; i++) {
      const z = (i / 11) * len;
      k.box('struct', TIMBER, wide, 0.1, len / 12 + 0.02, 0, 0.34, z, 0, 0, rng.range(-0.01, 0.01));
    }
    // mooring post + crate + coil
    k.cyl('struct', ROT, 0.16, 0.18, 0.8, 6, wide / 2 - 0.2, 0.7, len - 0.5);
    crate(c, -wide / 2 + 0.4, 0.6, 0.6);
    c.colBox(0, len / 2, wide / 2, len / 2);
  }

  function bHut(c) {
    const k = c.k, rng = c.rng;
    // a small plain cottage (lakeside / hermit)
    const w = rng.range(3.4, 4.0), d = rng.range(3.0, 3.6), wallH = 2.5;
    k.box('struct', PLASTER, w, wallH, d, 0, wallH / 2, 0);
    k.box('struct', TIMBER, w + 0.1, 0.2, d + 0.1, 0, 0.1, 0);   // sill
    gable(c, PLASTER, THATCH, w, d, wallH, 1.5, 0.35, rng.chance(0.5) ? 'x' : 'z');
    doorway(c, 0, d / 2, 0, 0.95, 1.9);
    winPane(c, w / 2 - 0.01, 1.4, 0, Math.PI / 2, 0.6, 0.6);
    winPane(c, -w / 2 + 0.01, 1.4, 0.3, Math.PI / 2, 0.6, 0.6);
    // small chimney + smoke-stained stones
    k.box('struct', STONE, 0.6, 1.0, 0.6, w / 2 - 0.5, wallH + 1.0, -d / 2 + 0.5);
    c.fire(w / 2 - 0.5, wallH + 1.5, -d / 2 + 0.5, { base: 0.4, range: 4, nightOnly: true });
    c.colBox(0, 0, w / 2, d / 2);
  }

  function bHutMarsh(c) {
    const k = c.k, rng = c.rng;
    // stilted, leaning, rotted — some half-sunk by hash
    const sunk = (c.hash % 3) === 0 ? rng.range(0.6, 1.3) : 0;
    const lean = rng.range(-0.09, 0.09);
    const w = 3.2, d = 3.0, wallH = 2.3, stilt = 1.1 - sunk;
    // stilts
    if (stilt > 0.2) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const x = sx * (w / 2 - 0.3), z = sz * (d / 2 - 0.3), gy = c.ground(x, z);
        k.cyl('struct', ROT, 0.12, 0.15, stilt + 0.5, 6, x, gy + stilt / 2, z, lean);
      }
    }
    const baseY = stilt + 0.3;
    // body (leaning)
    const body = k.part('struct', () => {
      k.box('struct', ROT, w, wallH, d, 0, wallH / 2, 0);
      // plank gaps
      k.box('struct', DARK, w + 0.02, 0.12, 0.1, 0, wallH * 0.4, d / 2);
      k.box('struct', DARK, 0.1, wallH * 0.6, 0.1, w / 2, wallH * 0.5, d / 2 - 0.5);
    });
    body.position.set(0, baseY, 0);
    body.rotation.z = lean;
    c.g.add(body);
    // sagging thatch roof
    const roof = k.part('struct', () => {
      k.tri('struct', MUD, w + 0.5, 1.1, d + 0.5, 0, 0, 0);
    });
    roof.position.set(0, baseY + wallH, 0);
    roof.rotation.z = lean * 1.4;
    c.g.add(roof);
    doorway(c, 0, d / 2, 0, 0.9, 1.8);
    // reeds + a half-sunk barrel
    for (let i = 0; i < 5; i++) {
      const a = rng.range(0, 6.3), r = rng.range(2.2, 3.4);
      const x = Math.cos(a) * r, z = Math.sin(a) * r, gy = c.ground(x, z);
      k.box('struct', CLOTH2, 0.04, rng.range(0.8, 1.5), 0.04, x, gy + 0.6, z, rng.range(-0.2, 0.2), rng.range(-0.2, 0.2));
    }
    c.colBox(0, 0, w / 2, d / 2);
  }

  function bCryptGate(c) {
    const k = c.k, rng = c.rng;
    const exit = c.poi.id === 'poi_crypt_exit';
    // a massive standing double-arch over a descending dark portal
    const span = 3.6, pillarH = 6.5, pillarW = 1.4;
    for (const s of [-1, 1]) {
      const x = s * (span / 2 + pillarW / 2);
      k.box('struct', STONE, pillarW, pillarH, 1.6, x, pillarH / 2, 0);
      k.box('rune', 0, 0.18, pillarH * 0.7, 0.1, x, pillarH * 0.5, 0.81);
      c.colBox(x, 0, pillarW / 2, 0.8);
    }
    // lintel + keystone
    k.box('struct', STONE, span + pillarW * 2 + 0.6, 1.6, 1.8, 0, pillarH + 0.2, 0);
    k.box('struct', STONE, 1.2, 1.4, 2.0, 0, pillarH + 1.2, 0, 0, Math.PI / 4);
    k.box('rune', 0, 0.8, 0.8, 0.2, 0, pillarH + 0.3, 0.95);
    // descending stair into a dark portal plane
    for (let i = 0; i < 5; i++) {
      k.box('struct', STONE, span, 0.3, 0.6, 0, -i * 0.28 + 0.1, 0.4 + i * 0.55);
    }
    const portal = new THREE.Mesh(new THREE.PlaneGeometry(span, pillarH * 0.7), MAT.portal || MAT.struct);
    portal.position.set(0, pillarH * 0.35, -0.02);
    portal.userData.dyn = true;
    c.g.add(portal);
    // soul-wisp ambience at the threshold
    if (Game.vfx.particles?.spawn) {
      // registered as a fire anchor so the light pool gives it cold glow
    }
    c.fire(0, 1.6, 0, { color: 0x4a6cff, base: 1.2, range: 9, nightOnly: false });
    c.inter(exit ? 'Climb the Hollow Stair' : 'Descend into the Crypt', 'cryptGate', 0, 1.4);
  }

  function bArenaCrypt(c) {
    const k = c.k, rng = c.rng;
    // ring of broken columns around a central dais (the final arena)
    const R = 13, n = 12;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = Math.cos(a) * R, z = Math.sin(a) * R, gy = c.ground(x, z);
      const h = rng.range(2.0, 5.5);
      k.cyl('struct', STONE, 0.55, 0.62, h, 8, x, gy + h / 2, z, rng.range(-0.04, 0.04));
      k.cyl('struct', STONE, 0.75, 0.75, 0.3, 8, x, gy + 0.15, z);   // base
      if (rng.chance(0.5)) {
        // toppled capital nearby
        const a2 = a + rng.range(-0.2, 0.2), r2 = R + rng.range(-1.5, 1.5);
        const cx = Math.cos(a2) * r2, cz = Math.sin(a2) * r2;
        k.cyl('struct', STONE, 0.7, 0.7, 0.8, 8, cx, c.ground(cx, cz) + 0.35, cz, Math.PI / 2, rng.range(0, 3));
      }
      c.colCyl(x, z, 0.6);
    }
    // central dais
    k.cyl('struct', STONE, 4.5, 5.0, 0.4, 16, 0, 0.1, 0);
    k.cyl('struct', STONE, 3.6, 4.0, 0.35, 16, 0, 0.42, 0);
    k.box('rune', 0, 7.6, 0.04, 0.5, 0, 0.62, 0);
    k.box('rune', 0, 0.5, 0.04, 7.6, 0, 0.62, 0);
    // bone piles + the king's broken throne at the far edge
    for (let i = 0; i < 6; i++) {
      const a = rng.range(0, 6.3), r = rng.range(5, 11);
      bonePile(c, Math.cos(a) * r, Math.sin(a) * r, rng.range(0.7, 1.3));
    }
    k.box('struct', STONE, 2.4, 1.0, 1.6, 0, 0.5, -R + 1, 0);
    k.box('struct', STONE, 2.4, 3.0, 0.4, 0, 1.5, -R + 0.3, 0);
    c.inter('Enter the Hollow Crypt', 'arena', 0, R - 3);
  }

  function bArenaBog(c) {
    const k = c.k, rng = c.rng;
    // a ring of muddy mounds + half-sunk statues around an open killing floor
    const R = 11, n = 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = Math.cos(a) * R, z = Math.sin(a) * R, gy = c.ground(x, z);
      const s = rng.range(1.4, 2.4);
      k.cyl('struct', MUD, s, s * 1.3, s * 0.7, 7, x, gy + s * 0.2, z);
      k.cyl('struct', MOSS, s * 0.9, s * 1.1, 0.12, 7, x, gy + s * 0.45, z);
      if (rng.chance(0.45)) {
        // a sunken, leaning statue
        const a2 = a + rng.range(-0.25, 0.25), r2 = R - rng.range(1, 3);
        const sx = Math.cos(a2) * r2, sz = Math.sin(a2) * r2, sgy = c.ground(sx, sz);
        k.box('struct', STONE, 0.7, rng.range(1.8, 2.6), 0.7, sx, sgy + 0.6, sz, rng.range(0, 6), rng.range(0.1, 0.4));
        k.box('struct', STONE, 0.8, 0.5, 0.8, sx, sgy + 0.0, sz, 0, rng.range(0.1, 0.4));
      }
    }
    bonePile(c, 2, 1, 1.0);
    bonePile(c, -3, -2, 0.8);
    // murky water-stained altar in the middle
    k.cyl('struct', MUD, 1.6, 1.9, 0.4, 9, 0, 0.1, 0);
    k.box('struct', DARK, 1.8, 0.1, 1.8, 0, 0.32, 0);
  }

  function bMausoleum(c) {
    const k = c.k, rng = c.rng;
    const w = rng.range(2.6, 3.2), d = rng.range(3.0, 3.6), wallH = 2.6;
    k.box('struct', STONE, w, wallH, d, 0, wallH / 2, 0);
    // pitched stone roof
    k.tri('struct', SLATE, w + 0.4, 1.0, d + 0.3, 0, wallH, 0);
    k.box('struct', STONE, w + 0.2, 0.3, d + 0.2, 0, wallH - 0.1, 0);
    // iron door (slightly ajar variant)
    k.box('metal', IRON, 1.0, 1.9, 0.16, 0, 0.95, d / 2, rng.chance(0.4) ? 0.18 : 0);
    k.box('struct', STONE, 1.4, 2.2, 0.2, 0, 1.1, d / 2 + 0.02);   // frame
    k.box('rune', 0, 0.5, 0.5, 0.05, 0, 1.7, d / 2 + 0.12);
    // a gravestone pair flanking the door + moss
    gravestone(c, -w / 2 - 0.6, d / 2 + 0.3);
    gravestone(c, w / 2 + 0.6, d / 2 + 0.4);
    k.box('struct', MOSS, w, 0.7, 0.06, 0, wallH * 0.4, -d / 2, 0);
    c.colBox(0, 0, w / 2, d / 2);
  }

  function bChest(c) {
    const k = c.k, rng = c.rng;
    const tier = c.poi.lootTier || 'common';
    const glowHex = TIER_GLOW[tier] ?? 0x8a6f33;
    // base box
    k.box('struct', TIMBER, 1.1, 0.6, 0.75, 0, 0.3, 0);
    k.box('metal', IRON, 1.16, 0.12, 0.81, 0, 0.18, 0);
    k.box('metal', IRON, 0.14, 0.6, 0.81, 0.4, 0.3, 0);
    k.box('metal', IRON, 0.14, 0.6, 0.81, -0.4, 0.3, 0);
    // lid as an animatable part, pivoting at the back top edge
    const lid = k.part('struct', () => {
      k.box('struct', TIMBER, 1.1, 0.28, 0.75, 0, 0.14, 0.375);
      k.box('metal', IRON, 1.16, 0.1, 0.12, 0, 0.2, 0.375);
      k.box('metal', glowHex, 0.18, 0.18, 0.1, 0, 0.05, 0.78);   // tier-tinted lock
    });
    // shift so geometry sits in front of pivot (pivot at z=-0.375, top=0.6)
    lid.position.set(0, 0.6, -0.375);
    c.g.add(lid);
    const rec = { obj: lid, cur: 0, target: 0, flag: c.poi.flag };
    chests.set(c.poi.id, rec);
    lids.push(rec);
    // faint tier glow seam
    c.fire(0, 0.5, 0, { color: glowHex, base: 0.5, range: 4, nightOnly: false });
    c.colBox(0, 0, 0.6, 0.42);
    c.inter('Open the Chest', 'chest', 0, -0.8);
  }

  function bOre(c) {
    const k = c.k, rng = c.rng;
    // a rocky outcrop streaked with ore glints (sq08 mining node)
    for (let i = 0; i < 6; i++) {
      const a = rng.range(0, 6.3), r = rng.range(0, 1.4);
      const x = Math.cos(a) * r, z = Math.sin(a) * r, gy = c.ground(x, z);
      const s = rng.range(0.7, 1.5);
      k.box('struct', STONE, s, s * rng.range(0.7, 1.2), s, x, gy + s * 0.4, z,
        rng.range(0, 6), rng.range(-0.25, 0.25), rng.range(-0.25, 0.25));
      // ore veins
      if (rng.chance(0.7)) k.box('metal', 0x9a8458, 0.18, 0.5, 0.12, x + rng.range(-0.3, 0.3), gy + s * 0.5, z + s * 0.45, rng.range(0, 3));
    }
    k.box('metal', 0xb8a06a, 0.22, 0.22, 0.22, 0.3, c.ground(0.3, 0.2) + 0.7, 0.2, 0.6);
    c.colCyl(0, 0, 1.3);
    c.inter('Mine the Ore', 'ore', 0, 1.5);
  }

  const BUILDERS = {
    house: bHouse, inn: bInn, forge: bForge, forge_olda: bForge, chapel: bChapel, mill: bMill,
    stall: bStall, well: bWell, lamppost: bLamppost, signpost: bSignpost, shrine: bShrine,
    graveyard: bGraveyard, monolith: bMonolith, camp_bandit: bCamp, camp_cult: bCamp,
    camp_hunter: bCamp, towerRuin: bTowerRuin, keepGate: bKeepGate, wall: bWall,
    keepHall: bKeepHall, ruin_monastery: bKeepHall, bridge: bBridge, dock: bDock,
    hut_marsh: bHutMarsh, hut: bHut, cryptGate: bCryptGate, arena_crypt: bArenaCrypt,
    arena_bog: bArenaBog, mausoleum: bMausoleum, chest: bChest, ore: bOre,
  };

  // ------------------------------------------------------------ POI assembly
  function buildPoi(poi) {
    const builder = BUILDERS[poi.type];
    if (!builder) {
      console.warn(`[structures] unknown poi type "${poi.type}" — skipped (${poi.id})`);
      return;
    }
    const seed = ((Game.data.WORLD?.seed ?? 20260611) ^ hashStr(poi.id)) >>> 0;
    const rng = new RNG(seed);
    const ry = poi.rotY || 0;
    const px = poi.pos[0], pz = poi.pos[1];
    const cosR = Math.cos(ry), sinR = Math.sin(ry);
    const fp = FOOTPRINT[poi.type] ?? 3;
    let maxH = -Infinity;
    for (let i = 0; i < SEAT_OFFS.length; i += 2) {
      const lx = SEAT_OFFS[i] * fp, lz = SEAT_OFFS[i + 1] * fp;
      const h = getH(px + lx * cosR + lz * sinR, pz - lx * sinR + lz * cosR);
      if (h > maxH) maxH = h;
    }
    const seatY = maxH - 0.15;
    const group = new THREE.Group();
    const pendF = [], pendC = [], pendI = [];
    const ctx = {
      poi, rng, g: group, seatY,
      k: makeKit(rng),
      hash: hashStr(poi.id),
      ground(lx, lz) { return getH(px + lx * cosR + lz * sinR, pz - lx * sinR + lz * cosR) - seatY; },
      fire(lx, ly, lz, o = {}) {
        pendF.push({
          lx, ly, lz, base: o.base ?? 1.7, range: o.range ?? 10, color: o.color ?? 0xff9a3c,
          nightOnly: !!o.nightOnly, enabled: o.enabled !== false, key: o.key,
        });
      },
      colBox(lx, lz, hx, hz, lry = 0) { pendC.push({ box: true, lx, lz, hx, hz, lry }); },
      colCyl(lx, lz, r) { pendC.push({ lx, lz, r }); },
      inter(label, itype, lx = 0, lz = 0) { pendI.push({ label, itype, lx, lz }); },
    };
    builder(ctx);
    ctx.k.build(group);
    group.position.set(px, seatY, pz);
    group.rotation.y = ry;
    scene.add(group);
    group.updateMatrixWorld(true);
    group.traverse((o) => { if (o.isMesh && !o.userData.dyn) o.matrixAutoUpdate = false; });
    groups.push(group);

    for (const f of pendF) {
      const wx = px + f.lx * cosR + f.lz * sinR, wz = pz - f.lx * sinR + f.lz * cosR;
      const a = {
        pos: new THREE.Vector3(wx, seatY + f.ly, wz),
        base: f.base, range: f.range, color: f.color, nightOnly: f.nightOnly,
        enabled: f.enabled, phase: rng.range(0, Math.PI * 2), d2: Infinity,
      };
      fires.push(a);
      if (f.key) fireByKey.set(f.key, a);
    }
    for (const cc of pendC) {
      const wx = px + cc.lx * cosR + cc.lz * sinR, wz = pz - cc.lx * sinR + cc.lz * cosR;
      if (cc.box) Game.world.colliders?.insert({ box: true, x: wx, z: wz, hx: cc.hx, hz: cc.hz, rotY: ry + cc.lry });
      else Game.world.colliders?.insert({ x: wx, z: wz, r: cc.r });
    }
    for (const it of pendI) {
      const wx = px + it.lx * cosR + it.lz * sinR, wz = pz - it.lx * sinR + it.lz * cosR;
      interactables.push({ id: poi.id, type: it.itype, label: it.label, x: wx, z: wz, r: 2.2, data: poi });
    }
    poiById.set(poi.id, poi);
  }

  // ------------------------------------------------------------ state sync
  function unlockShrine(poiId, emit) {
    const s = shrines.get(poiId);
    if (!s || s.unlocked) return;
    s.unlocked = true;
    flags()['fl_shrine_' + poiId] = true;
    if (s.flame) s.flame.visible = true;
    const a = fireByKey.get(poiId + ':bowl');
    if (a) {
      a.color = 0xbcd6ff; a.base = 2.4; a.enabled = true; a.nightOnly = false;
      if (!a._torch) a._torch = Game.vfx?.particles?.registerTorch?.(a.pos, { color: a.color, scale: 1.3 });
    }
    if (emit) bus.emit(EVT.SHRINE_UNLOCKED, { poiId, name: s.poi.name || 'Shrine' });
  }

  function lightLantern(poiId) {
    const rec = lanterns.get(poiId);
    if (!rec || rec.lit) return;
    rec.lit = true;
    flags()['fl_lit_' + poiId] = true;
    rec.mat.emissiveIntensity = 2.3;
    const a = fireByKey.get(poiId + ':lamp');
    if (a) {
      a.enabled = true; a.nightOnly = false;
      if (!a._torch) a._torch = Game.vfx?.particles?.registerTorch?.(a.pos, { color: a.color, scale: clamp(a.base / 1.7, 0.5, 1.4) });
    }
  }

  function onPoiUsed(p) {
    if (!p) return;
    const id = p.poiId;
    if (shrines.has(id)) unlockShrine(id, true);
    const ch = chests.get(id);
    if (ch) ch.target = 1;
    if (lanterns.has(id)) lightLantern(id);
    // sq05: investigating the mill at night rouses the deserter hiding inside
    const t = p.type ?? poiById.get(id)?.type;
    if (t === 'mill' && Game.systems?.quests?.isActive?.('sq05_the_mill_grinds')) {
      Game.systems?.dialogue?.start?.('npc_deserter');
    }
  }

  function syncFromFlags() {
    const f = flags();
    for (const [id, s] of shrines) {
      const want = !!(s.poi.unlocked || f['fl_shrine_' + id]);
      if (want && !s.unlocked) unlockShrine(id, false);
    }
    for (const [id, ch] of chests) {
      const open = !!(ch.flag && f[ch.flag]);
      ch.target = open ? 1 : 0;
      ch.cur = ch.target;
      ch.obj.rotation.x = -1.92 * ch.cur;
    }
    for (const [id, rec] of lanterns) {
      if (f['fl_lit_' + id] && !rec.lit) lightLantern(id);
    }
  }

  function onTime(p) {
    const hour = p?.hour ?? Game.state?.time?.hour ?? 9;
    glowTarget = (hour >= 18 || hour < 6) ? 1 : 0;
  }

  // ------------------------------------------------------------ light pool
  function assignLights() {
    const cam = Game.engine.camera;
    const cp = cam.position;
    for (let i = 0; i < fires.length; i++) {
      const a = fires[i];
      if (!a.enabled || (a.nightOnly && glow < 0.25)) { a.d2 = Infinity; continue; }
      const dx = a.pos.x - cp.x, dz = a.pos.z - cp.z;
      const d2 = dx * dx + dz * dz;
      a.d2 = d2 > LIGHT_MAX_DIST2 ? Infinity : d2;
    }
    fires.sort(byD2);
    for (let i = 0; i < lights.length; i++) {
      const li = lights[i];
      const a = i < fires.length && fires[i].d2 < Infinity ? fires[i] : null;
      li.userData.anchor = a;
      if (a) {
        li.visible = true;
        li.position.copy(a.pos);
        li.color.setHex(a.color);
        li.distance = a.range;
      } else {
        li.visible = false;
        li.intensity = 0;
      }
    }
  }

  // ------------------------------------------------------------ public api
  return {
    name: 'structures',
    alwaysTick: true,
    interactables,

    async init() {
      buildMaterials();
      const layout = Game.world.layout || Game.data.WORLD;
      const pois = layout?.pois || [];
      const total = pois.length || 1;
      for (let i = 0; i < pois.length; i++) {
        if (!pois[i] || !pois[i].pos) continue;
        try { buildPoi(pois[i]); }
        catch (err) { console.error('[structures] build failed:', pois[i]?.id, err); }
        if (i % 6 === 5) {
          Game.bootProgress?.(0.9, `Raising structures ${i + 1}/${total}…`);
          await new Promise((r) => setTimeout(r));
        }
      }
      for (let i = 0; i < MAX_LIGHTS; i++) {
        const li = new THREE.PointLight(0xff9a3c, 0, 12, 2);
        li.castShadow = false;
        li.visible = false;
        scene.add(li);
        lights.push(li);
      }
      onTime({ hour: Game.state?.time?.hour ?? 9 });
      glow = glowTarget;
      lastGlow = -1;
      bus.on(EVT.TIME_OF_DAY, onTime);
      bus.on(EVT.POI_USED, onPoiUsed);
      bus.on(EVT.GAME_LOADED, syncFromFlags);
      syncFromFlags();
      Game.bootProgress?.(0.9, 'Structures raised');
    },

    update(dt, t) {
      glow = damp(glow, glowTarget, 2.2, dt);
      if (Math.abs(glow - lastGlow) > 0.004) {
        lastGlow = glow;
        MAT.window.emissiveIntensity = 2.4 * glow;
      }
      for (let i = 0; i < sways.length; i++) {
        const s = sways[i];
        s.obj.rotation[s.axis] = s.base + Math.sin(t * s.speed + s.phase) * s.amp;
      }
      for (let i = 0; i < wheels.length; i++) wheels[i].obj.rotation.x += wheels[i].speed * dt;
      for (let i = 0; i < lids.length; i++) {
        const l = lids[i];
        if (l.cur !== l.target) {
          l.cur = damp(l.cur, l.target, 6, dt);
          if (Math.abs(l.cur - l.target) < 0.012) l.cur = l.target;
          l.obj.rotation.x = -1.92 * l.cur;
        }
      }
      for (let i = 0; i < flames.length; i++) {
        const f = flames[i];
        if (!f.mesh.visible) continue;
        f.mesh.scale.y = 1 + 0.16 * Math.sin(t * 5.2 + f.phase) + 0.06 * Math.sin(t * 11.7 + f.phase * 2);
      }
      if (!torchesRegistered && Game.vfx.particles?.registerTorch) {
        torchesRegistered = true;
        for (let i = 0; i < fires.length; i++) {
          const a = fires[i];
          // skip locked shrines/lanterns (enabled=false), day-off anchors, and faint
          // chest/seam glints — those get their flame particles only once lit
          if (!a.enabled || a.nightOnly || a.base < 0.8) continue;
          a._torch = Game.vfx.particles.registerTorch(a.pos, { color: a.color, scale: clamp(a.base / 1.7, 0.5, 1.4) });
        }
      }
      lightTimer -= dt;
      if (lightTimer <= 0) { lightTimer = 0.5; assignLights(); }
      for (let i = 0; i < lights.length; i++) {
        const li = lights[i], a = li.userData.anchor;
        if (!a) continue;
        li.intensity = a.base * (0.82 + 0.13 * Math.sin(t * 11 + a.phase) + 0.05 * Math.sin(t * 23.7 + a.phase * 1.7));
      }
    },

    getFireAnchors() { return fires; },
    isShrineUnlocked(poiId) { return !!shrines.get(poiId)?.unlocked; },
    getPoi(poiId) { return poiById.get(poiId); },
  };
}
