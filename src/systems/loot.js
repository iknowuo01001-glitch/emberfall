// systems/loot.js — loot tables, glowing drop bags, one-time chests, ore veins (owner: loot)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import { RNG, pickWeighted, uuid } from '../core/utils.js';
import { LOOT_TABLES } from '../data/enemies.js';

const BAG_TTL = 90;        // seconds before an unclaimed bag fades
const MAX_BAGS = 14;
const ORE_COOLDOWN = 60;   // seconds between pulls from the same vein
const TIER_RANK = { common: 0, fine: 1, rare: 2, epic: 3, legendary: 4 };
const FALLBACK_GOLD_PER = 12; // dangling ITEMS id in a table → coin instead

export function createLoot(Game) {
  const bags = [];          // {id, items, gold, group, mat, baseY, phase, ttl, it}
  const interactables = []; // [{id, label:'Take loot', x, z, r, bag}] — player scans this
  const poiById = new Map();
  const oreTimes = new Map();
  const warned = new Set(); // table item ids we already complained about
  const rng = new RNG(((Game.state?.seed ?? 20260611) ^ (Date.now() & 0x7fffffff)) >>> 0);
  let clockT = 0;

  // shared geometry; material is cloned per bag for its own ember pulse
  let bodyGeo = null, knotGeo = null;

  const sp = () => Game.state.player;
  const ITEMS = () => Game.data?.ITEMS ?? {};
  const scene = () => Game.engine?.scene;

  function ensureGeo() {
    if (bodyGeo) return;
    bodyGeo = new THREE.SphereGeometry(0.26, 7, 5);
    bodyGeo.scale(1, 0.82, 1);
    knotGeo = new THREE.SphereGeometry(0.09, 5, 4);
  }

  // ----------------------------------------------------------------- tables
  function grantEntry(out, e) {
    const lo = e.min ?? 1;
    const n = rng.int(lo, Math.max(lo, e.max ?? lo));
    if (n <= 0) return;
    if (e.item === 'gold') { out.gold += n; return; }
    if (!ITEMS()[e.item]) {
      if (!warned.has(e.item)) {
        warned.add(e.item);
        console.warn(`[loot] table references unknown item "${e.item}" — paying gold instead`);
      }
      out.gold += n * FALLBACK_GOLD_PER;
      return;
    }
    for (const it of out.items) {
      if (it.id === e.item) { it.count += n; return; }
    }
    out.items.push({ id: e.item, count: n });
  }

  // LOOT_TABLES[tableId] = [{w, item|'gold', min, max}]. Entries at w ≥ 100 are
  // guaranteed (boss/quest drops); the rest get two weighted rolls, deduped.
  function rollTable(tableId) {
    const out = { items: [], gold: 0 };
    const table = LOOT_TABLES?.[tableId];
    if (!Array.isArray(table) || !table.length) return out;
    const pool = [];
    for (const e of table) {
      if (!e || !(e.w > 0)) continue;
      if (e.w >= 100) grantEntry(out, e);
      else pool.push({ w: e.w, v: e });
    }
    if (pool.length) {
      const first = pickWeighted(rng, pool);
      grantEntry(out, first);
      const second = pickWeighted(rng, pool);
      if (second !== first) grantEntry(out, second);
    }
    return out;
  }

  // ------------------------------------------------------------------- bags
  function bestTier(items) {
    let best = 'common', rank = -1;
    for (const it of items) {
      const t = ITEMS()[it.id]?.tier ?? 'common';
      const r = TIER_RANK[t] ?? 0;
      if (r > rank) { rank = r; best = t; }
    }
    return best;
  }

  function dropBag(pos, items, gold = 0) {
    const x = pos?.x ?? (Array.isArray(pos) ? pos[0] : null);
    const z = pos?.z ?? (Array.isArray(pos) ? pos[pos.length > 2 ? 2 : 1] : null);
    if (typeof x !== 'number' || typeof z !== 'number') return null;

    const list = [];
    for (const it of items ?? []) {
      if (it && it.count > 0 && ITEMS()[it.id]) list.push({ id: it.id, count: Math.floor(it.count) });
    }
    gold = Math.max(0, Math.round(gold || 0));
    if (!list.length && gold <= 0) return null;
    if (bags.length >= MAX_BAGS) removeBag(bags[0]); // oldest gives way

    ensureGeo();
    const tierColor = Game.data?.BALANCE?.tierColor?.[bestTier(list)] ?? '#c8a24a';
    const mat = new THREE.MeshStandardMaterial({
      color: 0x4a3c2a, roughness: 0.9, metalness: 0.05, flatShading: true,
      emissive: new THREE.Color(tierColor), emissiveIntensity: 0.7,
    });
    const group = new THREE.Group();
    const body = new THREE.Mesh(bodyGeo, mat);
    body.position.y = 0.18;
    body.castShadow = true;
    const knot = new THREE.Mesh(knotGeo, mat);
    knot.position.y = 0.4;
    group.add(body, knot);
    group.rotation.y = Math.random() * Math.PI * 2;

    const ground = Game.world?.terrain?.getHeight?.(x, z) ?? (pos?.y ?? 0);
    group.position.set(x, ground, z);
    scene()?.add(group);

    const bag = {
      id: uuid(), items: list, gold, group, mat,
      baseY: ground, phase: Math.random() * Math.PI * 2, ttl: BAG_TTL, it: null,
    };
    bag.it = { id: bag.id, label: 'Take loot', x, z, r: 2, bag };
    bags.push(bag);
    interactables.push(bag.it);
    bus.emit(EVT.LOOT_DROPPED, { pos: { x, y: ground, z }, items: list, gold });
    return bag;
  }

  function removeBag(bag) {
    if (!bag) return;
    const bi = bags.indexOf(bag);
    if (bi >= 0) bags.splice(bi, 1);
    const ii = interactables.indexOf(bag.it);
    if (ii >= 0) interactables.splice(ii, 1);
    if (bag.group) {
      scene()?.remove(bag.group);
      bag.group.scale.setScalar(1);
    }
    bag.mat?.dispose?.();
  }

  function dropFor(enemyEntity) {
    const type = enemyEntity?.enemyType;
    const def = type ? Game.data?.ENEMIES?.[type] : null;
    if (!def?.loot) return null;
    const roll = rollTable(def.loot);
    if (!roll.items.length && roll.gold <= 0) return null;
    const pos = enemyEntity.object3D?.position ?? enemyEntity.pos;
    return dropBag(pos, roll.items, roll.gold);
  }

  // Player interact → auto-grant everything that fits; leftovers stay bagged.
  function open(target) {
    const bag = target?.bag ?? target;
    if (!bag || bags.indexOf(bag) < 0) return false;
    const inv = Game.systems?.inventory;
    const granted = [];
    let grantedGold = 0;
    if (bag.gold > 0 && inv?.addGold) {
      grantedGold = bag.gold;
      inv.addGold(bag.gold);
      bag.gold = 0;
    }
    if (inv?.addItem) {
      for (let i = bag.items.length - 1; i >= 0; i--) {
        const it = bag.items[i];
        const added = inv.addItem(it.id, it.count, { sfx: false, noDrop: true });
        if (added > 0) {
          granted.push({ id: it.id, count: added, name: ITEMS()[it.id]?.name ?? it.id });
        }
        if (added >= it.count) bag.items.splice(i, 1);
        else it.count -= added;
      }
    }
    if (!granted.length && grantedGold <= 0) return false; // pack full / no inventory
    bus.emit(EVT.LOOT_OPENED, { items: granted, gold: grantedGold });
    bus.emit(EVT.SFX, { name: 'coin', pos: bag.group?.position });
    if (!bag.items.length) removeBag(bag);
    else bag.ttl = Math.max(bag.ttl, 30); // give the leftovers a fresh grace
    return true;
  }

  // ------------------------------------------------------------ chests/ore
  function openChest(poi) {
    const p = sp();
    const flags = p.flags ?? (p.flags = {});
    const flag = poi.flag ?? ('fl_' + poi.id);
    if (flags[flag]) {
      bus.emit(EVT.NOTIFY, { text: 'Empty.', type: 'info' });
      return;
    }
    flags[flag] = true;
    const roll = rollTable('lt_chest_' + (poi.lootTier ?? 'common'));
    const inv = Game.systems?.inventory;
    const granted = [];
    for (const it of roll.items) {
      // overflow spills a bag at the player's feet (inventory handles it)
      const added = inv?.addItem?.(it.id, it.count, { sfx: false }) ?? 0;
      if (added > 0) granted.push({ id: it.id, count: added, name: ITEMS()[it.id]?.name ?? it.id });
    }
    if (roll.gold > 0) {
      inv?.addGold?.(roll.gold);
      bus.emit(EVT.NOTIFY, { text: `${roll.gold} gold`, type: 'item' });
    }
    bus.emit(EVT.SFX, { name: 'chest_open' });
    bus.emit(EVT.LOOT_OPENED, { items: granted, gold: roll.gold });
  }

  function mineOre(poi) {
    const last = oreTimes.get(poi.id);
    if (last != null && clockT - last < ORE_COOLDOWN) {
      bus.emit(EVT.NOTIFY, { text: 'The vein is spent. Give it time.', type: 'info' });
      return;
    }
    oreTimes.set(poi.id, clockT);
    Game.systems?.inventory?.addItem?.('itm_rare_ore', 1);
  }

  function onPoiUsed(p) {
    if (!p?.poiId) return;
    const poi = poiById.get(p.poiId);
    const type = p.type ?? poi?.type;
    if (type === 'chest') openChest(poi ?? { id: p.poiId });
    else if (type === 'ore') mineOre(poi ?? { id: p.poiId });
  }

  function clearAll() {
    for (let i = bags.length - 1; i >= 0; i--) removeBag(bags[i]);
    oreTimes.clear();
    clockT = 0;
  }

  // ----------------------------------------------------------------- module
  return {
    name: 'loot',
    interactables,

    rollTable, dropFor, dropBag, open,

    init() {
      const pois = Game.data?.WORLD?.pois;
      if (Array.isArray(pois)) for (const poi of pois) poiById.set(poi.id, poi);
      bus.on(EVT.ENTITY_DIED, (p) => {
        const e = p?.entity;
        if (e?.kind === 'enemy') dropFor(e);
      });
      bus.on(EVT.POI_USED, onPoiUsed);
      bus.on(EVT.GAME_STARTED, clearAll);
      bus.on(EVT.GAME_LOADED, clearAll);
    },

    // bob + ember pulse + despawn (engine gates this to worldActive modes)
    update(dt, t) {
      clockT += dt;
      for (let i = bags.length - 1; i >= 0; i--) {
        const b = bags[i];
        b.ttl -= dt;
        if (b.ttl <= 0) { removeBag(b); continue; }
        b.group.position.y = b.baseY + 0.05 * Math.sin(t * 2.2 + b.phase);
        b.group.rotation.y += dt * 0.6;
        b.mat.emissiveIntensity = 0.55 + 0.35 * (0.5 + 0.5 * Math.sin(t * 3.1 + b.phase));
        if (b.ttl < 1) b.group.scale.setScalar(Math.max(0.02, b.ttl)); // sink away
      }
    },
  };
}
