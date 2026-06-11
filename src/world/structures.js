// world/structures.js — builds every POI from data/worldLayout.js: buildings, ruins, camps, shrines, props (owner: structures)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RNG, clamp, damp } from '../core/utils.js';
import { bus, EVT } from '../core/events.js';

// ---- palette (ARCHITECTURE §9 + module spec) ----
const TIMBER = 0x4a3826, PLASTER = 0xb3a489, STONE = 0x6e7173, THATCH = 0x7a6433, SLATE = 0x4c5258;
const DARK = 0x32261b, ROT = 0x2c211a, IRON = 0x4b4f55, BONE = 0xc9c0a8, MUD = 0x4a4434;
const CLOTH = 0x8a6f4d, CLOTH2 = 0x55603f, CULTCLOTH = 0x232031, MOSS = 0x4d5a35, ROPE = 0x6e5a40;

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

  // __BUILDERS_B__

  // __BUILDERS_C__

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
    if (a) { a.color = 0xbcd6ff; a.base = 2.4; a.enabled = true; a.nightOnly = false; }
    if (emit) bus.emit(EVT.SHRINE_UNLOCKED, { poiId, name: s.poi.name || 'Shrine' });
  }

  function lightLantern(poiId) {
    const rec = lanterns.get(poiId);
    if (!rec || rec.lit) return;
    rec.lit = true;
    flags()['fl_lit_' + poiId] = true;
    rec.mat.emissiveIntensity = 2.3;
    const a = fireByKey.get(poiId + ':lamp');
    if (a) { a.enabled = true; a.nightOnly = false; }
  }

  function onPoiUsed(p) {
    if (!p) return;
    const id = p.poiId;
    if (shrines.has(id)) unlockShrine(id, true);
    const ch = chests.get(id);
    if (ch) ch.target = 1;
    if (lanterns.has(id)) lightLantern(id);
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
        for (let i = 0; i < fires.length; i++) Game.vfx.particles.registerTorch(fires[i].pos);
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
