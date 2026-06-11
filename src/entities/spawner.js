// entities/spawner.js — world population: per-zone counts, respawn timers, night sets, despawn (owner: spawner agent)
import { bus, EVT } from '../core/events.js';
import { clamp, dist2D, RNG } from '../core/utils.js';

const ACTIVATE_DIST = 180;        // spawners wake when the player is this close
const DESPAWN_DIST = 260;         // strays beyond this are quietly recycled
const MIN_SPAWN_GAP = 20;         // never pop an enemy closer than this to the player
const WORLD_CAP = 40;             // regular-enemy budget (bosses always allowed)
const BURST_BUDGET = 12;          // prewarm after game start / load / fast travel
const TRICKLE_BUDGET = 1;         // steady-state: one spawn per 1 Hz scan

export function createSpawner(Game) {
  const zones = [];               // {d, slots:[{e,nextAt}], boss}
  let clock = 0;                  // game-time seconds (pauses with the world)
  let scanAcc = 0.6;              // first scan shortly after entering the world
  let burst = BURST_BUDGET;       // remaining instant-fill budget
  let rng = new RNG(20260611);

  const enemies = () => Game.systems?.enemies ?? null;
  const playerEnt = () => Game.entities?.player ?? null;
  const isNight = () => Game.world?.sky?.isNight?.() ?? false;
  const isWater = (x, z) => Game.world?.terrain?.isWater?.(x, z) ?? false;

  // ------------------------------------------------------------ helpers
  function bossBlocked(d) {
    // hollow king stays down once felled; other bosses rely on huge respawnSec
    if (d.enemyType === 'hollowKing' && Game.state?.player?.flags?.fl_king_down) return true;
    return false;
  }

  // pick a point on the zone edge, biased away from the player, off water
  function pickSpawnPos(d, px, pz, out) {
    const cx = d.pos[0], cz = d.pos[1];
    const r = Math.max(2, d.radius ?? 10);
    let away = Math.atan2(cz - pz, cx - px); // angle pointing from player through center
    if (!Number.isFinite(away)) away = rng.range(0, Math.PI * 2);
    for (let i = 0; i < 5; i++) {
      const a = away + rng.range(-1.1, 1.1) + (i > 2 ? rng.range(0, Math.PI * 2) : 0);
      const rad = r * rng.range(0.7, 0.98);
      const x = cx + Math.cos(a) * rad;
      const z = cz + Math.sin(a) * rad;
      if (dist2D(x, z, px, pz) < MIN_SPAWN_GAP) continue;
      if (isWater(x, z)) continue;
      out[0] = x; out[1] = z;
      return true;
    }
    // fallback: zone center jitter (bosses use this — tiny radii)
    out[0] = cx + rng.range(-1, 1);
    out[1] = cz + rng.range(-1, 1);
    return dist2D(out[0], out[1], px, pz) >= 4;
  }

  const _pos = [0, 0];

  function trySpawn(zone, slot, px, pz) {
    const d = zone.d;
    const api = enemies();
    if (!api?.spawn) return false;
    if (!zone.boss && api.count() >= WORLD_CAP) return false;
    if (zone.boss && bossBlocked(d)) return false;
    if (zone.boss) { _pos[0] = d.pos[0]; _pos[1] = d.pos[1]; }
    else if (!pickSpawnPos(d, px, pz, _pos)) return false;
    const lvl = rng.int(d.levelRange?.[0] ?? 1, d.levelRange?.[1] ?? (d.levelRange?.[0] ?? 1));
    const e = api.spawn(d.enemyType, [_pos[0], _pos[1]], lvl);
    if (!e) return false;
    slot.e = e;
    e._spSlot = slot;
    return true;
  }

  function recycle(slot) {
    // silent removal — no death events, no loot
    const e = slot.e;
    slot.e = null;
    slot.nextAt = clock; // eligible again as soon as the player is near
    try { e?.dispose?.(); } catch (err) { console.warn('[spawner] recycle failed', err); }
  }

  // ------------------------------------------------------------ 1 Hz scan
  function scan() {
    const player = playerEnt();
    if (!player?.alive) return;
    const px = player.object3D.position.x;
    const pz = player.object3D.position.z;
    const night = isNight();
    let budget = burst > 0 ? Math.min(burst, BURST_BUDGET) : TRICKLE_BUDGET;

    for (let zi = 0; zi < zones.length; zi++) {
      const zone = zones[zi];
      const d = zone.d;
      const dPlayer = dist2D(px, pz, d.pos[0], d.pos[1]);
      const inRange = dPlayer <= ACTIVATE_DIST;
      const nightOk = !d.nightOnly || night;

      for (let si = 0; si < zone.slots.length; si++) {
        const slot = zone.slots[si];
        const e = slot.e;

        if (e) {
          if (!e.alive) continue; // corpse — ENTITY_DIED already armed the timer
          // dawn sends the night sets back below
          if (d.nightOnly && !night && !(e.inCombat ?? false)) { recycle(slot); continue; }
          // strays far behind the player are recycled (never bosses, never mid-fight)
          if (!zone.boss && !(e.inCombat ?? false)) {
            const ep = e.object3D.position;
            if (dist2D(px, pz, ep.x, ep.z) > DESPAWN_DIST) { recycle(slot); continue; }
          }
          continue;
        }

        // empty slot — spawn when near, allowed, and off cooldown
        if (!inRange || !nightOk || budget <= 0) continue;
        if (clock < slot.nextAt) continue;
        if (trySpawn(zone, slot, px, pz)) {
          budget--;
          if (burst > 0) burst--;
        }
      }
    }
  }

  // ------------------------------------------------------------ events
  function onDied(p) {
    const e = p?.entity;
    const slot = e?._spSlot;
    if (!slot || slot.e !== e) return;
    slot.e = null;
    slot.nextAt = clock + (slotRespawn(slot));
  }
  function slotRespawn(slot) {
    return clamp(slot.zone?.d?.respawnSec ?? 90, 5, 1e9);
  }

  function resetAll() {
    for (const zone of zones) {
      for (const slot of zone.slots) {
        slot.e = null;     // enemies module clears the world itself on these events
        slot.nextAt = 0;
      }
    }
    burst = BURST_BUDGET; // refill the nearby world quickly
    scanAcc = 0.9;        // give other modules a beat to settle first
  }

  // ------------------------------------------------------------ module api
  const api = {
    name: 'spawner',

    init() {
      rng = new RNG((Game.state?.seed ?? 20260611) ^ 0x2c1b3c6d);
      const defs = Game.data?.WORLD?.spawners ?? [];
      const ENEMIES = Game.data?.ENEMIES ?? {};
      for (const d of defs) {
        if (!ENEMIES[d.enemyType]) {
          console.warn('[spawner] skipping unknown enemyType', d.enemyType, 'in', d.id);
          continue;
        }
        const zone = {
          d,
          boss: !!ENEMIES[d.enemyType].boss,
          slots: [],
        };
        const n = Math.max(1, d.count ?? 1);
        for (let i = 0; i < n; i++) {
          const slot = { e: null, nextAt: 0, zone };
          zone.slots.push(slot);
        }
        zones.push(zone);
      }

      bus.on(EVT.ENTITY_DIED, onDied);
      bus.on(EVT.GAME_STARTED, resetAll);
      bus.on(EVT.GAME_LOADED, resetAll);

      // dev helper: conjure an enemy 5 m ahead of the player
      Game.debug.spawn = (type, level) => {
        const player = playerEnt();
        const apiE = enemies();
        if (!player || !apiE?.spawn) return null;
        const p = player.object3D.position;
        const ry = player.object3D.rotation.y;
        return apiE.spawn(type, [p.x + Math.sin(ry) * 5, p.z + Math.cos(ry) * 5], level);
      };
    },

    update(dt) {
      clock += dt;
      scanAcc += dt;
      if (scanAcc < 1) return;
      scanAcc = 0;
      try { scan(); } catch (err) {
        if (!api._errOnce) { api._errOnce = true; console.error('[spawner] scan error:', err); }
      }
    },

    // introspection for debugging / map overlays
    zoneStates() {
      const out = [];
      for (const zone of zones) {
        let live = 0;
        for (const slot of zone.slots) if (slot.e?.alive) live++;
        out.push({ id: zone.d.id, type: zone.d.enemyType, live, max: zone.slots.length });
      }
      return out;
    },
  };

  return api;
}
