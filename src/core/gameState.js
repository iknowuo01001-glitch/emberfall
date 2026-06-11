// core/gameState.js — game modes and central mutable state (spine)
import { bus, EVT } from './events.js';

export const MODES = Object.freeze({
  BOOT: 'boot',
  TITLE: 'title',
  CHARCREATE: 'charcreate',
  PLAYING: 'playing',
  PAUSED: 'paused',
  INVENTORY: 'inventory',
  MAP: 'map',
  JOURNAL: 'journal',
  SKILLS: 'skills',
  DIALOGUE: 'dialogue',
  SHOP: 'shop',
  DEAD: 'dead',
  CREDITS: 'credits',
});

const UI_MODES = new Set([
  MODES.INVENTORY, MODES.MAP, MODES.JOURNAL, MODES.SKILLS,
  MODES.SHOP, MODES.PAUSED, MODES.DIALOGUE,
]);

export function createState() {
  const state = {
    mode: MODES.BOOT,
    prevMode: null,
    setMode(m) {
      if (m === state.mode) return;
      state.prevMode = state.mode;
      state.mode = m;
      bus.emit(EVT.MODE_CHANGED, { mode: m, prev: state.prevMode });
    },
    worldActive() { return state.mode === MODES.PLAYING || state.mode === MODES.DIALOGUE; },
    uiOpen() { return UI_MODES.has(state.mode); },

    seed: 20260611,
    time: { day: 1, hour: 9.0, daySeconds: 600 },
    weather: { type: 'clear', intensity: 0 },

    player: {
      name: 'Wanderer',
      clazz: 'knight',
      level: 1,
      xp: 0,
      attributes: { vig: 5, str: 5, agi: 5, int: 5 },
      unspentAttr: 0,
      unspentSkill: 0,
      skills: {},
      abilities: [null, null, null, null],
      hp: 100, stamina: 100, mana: 50,
      derived: {},
      inventory: [],
      equipment: { weapon: null, head: null, chest: null, legs: null, trinket: null },
      gold: 0,
      pos: [0, 1, 8],
      rotY: 0,
      quests: {},
      flags: {},
      discovered: [],
      kills: {},
      playSeconds: 0,
    },

    settings: {
      quality: 'high',
      sensitivity: 1.0,
      invertY: false,
      volMaster: 0.8,
      volMusic: 0.7,
      volSfx: 0.9,
      showDamageNumbers: true,
    },
  };
  return state;
}
