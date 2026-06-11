// core/saveload.js — localStorage save slots, autosave (spine)
import { bus, EVT } from './events.js';

const KEY = (slot) => `emberfall_save_${slot}`;
const VERSION = 1;

export function createSaveLoad(Game) {
  let autosaveTimer = 0;

  function snapshot() {
    const s = Game.state;
    // player.pos is refreshed from the live entity right before save
    if (Game.player?.entity?.object3D) {
      const p = Game.player.entity.object3D.position;
      s.player.pos = [p.x, p.y, p.z];
      s.player.rotY = Game.player.entity.object3D.rotation.y;
    }
    return {
      version: VERSION,
      savedAt: new Date().toISOString(),
      time: s.time,
      weather: s.weather,
      player: s.player,
      settings: s.settings,
    };
  }

  const api = {
    name: 'saveload',

    save(slot) {
      try {
        localStorage.setItem(KEY(slot), JSON.stringify(snapshot()));
        bus.emit(EVT.SAVE_DONE, { slot });
        return true;
      } catch (err) {
        console.error('[saveload] save failed:', err);
        bus.emit(EVT.NOTIFY, { text: 'Save failed', type: 'warning' });
        return false;
      }
    },

    load(slot) {
      try {
        const raw = localStorage.getItem(KEY(slot));
        if (!raw) return false;
        const data = JSON.parse(raw);
        if (data.version !== VERSION) return false;
        const s = Game.state;
        Object.assign(s.time, data.time);
        Object.assign(s.weather, data.weather);
        // replace player wholesale (schema-stable), keep object identity
        Object.assign(s.player, data.player);
        Object.assign(s.settings, data.settings || {});
        bus.emit(EVT.GAME_LOADED, { slot });
        return true;
      } catch (err) {
        console.error('[saveload] load failed:', err);
        return false;
      }
    },

    slots() {
      const out = [];
      for (const slot of [1, 2, 3, 'auto']) {
        try {
          const raw = localStorage.getItem(KEY(slot));
          if (!raw) { out.push(null); continue; }
          const d = JSON.parse(raw);
          out.push({
            slot,
            name: d.player?.name ?? '?',
            clazz: d.player?.clazz ?? '?',
            level: d.player?.level ?? 1,
            day: d.time?.day ?? 1,
            playSeconds: d.player?.playSeconds ?? 0,
            savedAt: d.savedAt,
          });
        } catch { out.push(null); }
      }
      return out; // [slot1, slot2, slot3, auto]
    },

    deleteSlot(slot) { localStorage.removeItem(KEY(slot)); },
    hasAnySave() { return api.slots().some(Boolean); },

    update(dt) {
      // periodic autosave during play
      autosaveTimer += dt;
      if (autosaveTimer >= 90) {
        autosaveTimer = 0;
        if (Game.state.mode === 'playing' && Game.state.player.hp > 0) api.save('auto');
      }
    },
  };

  bus.on(EVT.QUEST_COMPLETED, () => { if (Game.state.worldActive()) api.save('auto'); });

  return api;
}
