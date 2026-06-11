// core/audio.js — fully procedural WebAudio engine: SFX synth bank, ambient beds, generative music (audio module)
import { bus, EVT } from './events.js';
import { MODES } from './gameState.js';
import { clamp } from './utils.js';

// ---------- pure tuning data (node-safe at module top level) ----------
const A2 = 110;
const semi = (n) => A2 * Math.pow(2, n / 12);

// A-aeolian progression i - VI - III - VII (semitone offsets from A2), low root + triad above
const PROG = [
  { root: 0, tones: [0, 12, 15, 19] },   // Am
  { root: -4, tones: [-4, 8, 12, 15] },  // F
  { root: 3, tones: [3, 15, 19, 22] },   // C
  { root: -2, tones: [-2, 10, 14, 17] }, // G
];
const MOTIF_POOL = [12, 14, 15, 17, 19, 22, 24, 26, 27, 29, 31]; // aeolian, A3..E5

const MOOD_MIX = {
  title:   { pad: 0.9, drone: 0, motif: 0.55, perc: 0, choir: 0.12, timbre: 'bell' },
  explore: { pad: 0.75, drone: 0, motif: 0.45, perc: 0, choir: 0, timbre: 'pluck' },
  village: { pad: 0.8, drone: 0, motif: 0.7, perc: 0, choir: 0, timbre: 'bell' },
  combat:  { pad: 0.55, drone: 0.75, motif: 0.08, perc: 0.9, choir: 0, timbre: 'pluck' },
  boss:    { pad: 0.7, drone: 1, motif: 0, perc: 1, choir: 0.75, timbre: 'pluck' },
  dungeon: { pad: 0.55, drone: 0.32, motif: 0.2, perc: 0, choir: 0.55, timbre: 'pluck' },
  death:   { pad: 0, drone: 0, motif: 0, perc: 0, choir: 0, timbre: 'bell' },
};
const LAYER_BASE = { pad: 0.26, drone: 0.16, motif: 1.0, perc: 0.6, choir: 0.12 };

// 16-step percussion patterns. K/k kick, S snare-ish, T/t toms, '.' rest
const PAT_COMBAT = ['K', '.', '.', 'k', 'S', '.', 'K', '.', 'K', '.', 'k', '.', 'S', '.', 'k', '.'];
const PAT_BOSS = ['K', '.', 't', '.', 'S', '.', 't', 't', 'K', '.', 'T', '.', 'S', 't', '.', 'T'];

const AMBIENT_MOODS = new Set(['explore', 'village', 'dungeon']);

export function createAudio(Game) {
  let ctx = null;
  let unlocked = false;
  let master = null, comp = null, busMusic = null, busSfx = null, busAmbient = null;
  const noiseBufs = {};

  // SFX voice bookkeeping
  const voices = [];   // { end, nodes:[...] } — counts toward the 24-voice cap
  const junkList = []; // { end, nodes:[...] } — scheduled-shot wrapper gains to disconnect
  const lastPlay = new Map();

  // volume polling
  let volKey = '';
  let volTimer = 0;

  // ambient
  const beds = {}; // name -> { g, target, base }
  let ambTimer = 0;
  let windLP = null;
  let forgePos; // undefined = not looked up yet, null = none in data
  let forgePan = null;
  const env_ = { biome: 'meadow', hour: 12, night: false, day: true, rain: 0 };
  const timers = { bird: 2, cricket: 2, marsh: 1.5, drip: 0.4, rattle: 8, owl: 18, anvil: 4 };
  const _pp = { x: 0, y: 0, z: 8 };

  // music
  let musicOn = false;
  let mood = 'title', regionMood = 'explore', bossActive = false, lastCombatT = -1e9;
  const layers = {};
  let padVoice = null;
  let chordIdx = 0, curChord = PROG[0], nextChordTime = 0;
  let nextMotifTime = 0, nextPercTime = 0, percStep = 0;
  let choirOscs = null;

  // ============================ small synth helpers ============================

  function envG(param, t0, a, peak, dur) {
    param.setValueAtTime(0.0008, t0);
    param.linearRampToValueAtTime(Math.max(0.001, peak), t0 + Math.max(0.002, a));
    param.exponentialRampToValueAtTime(0.0008, t0 + dur);
  }

  function srcNoise(buf) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBufs[buf] || noiseBufs.white;
    s.loop = true;
    return s;
  }

  // noise burst through a biquad with an envelope
  function nBurst(out, t0, { buf = 'white', dur = 0.2, type = 'bandpass', f = 1000, f1 = 0, Q = 1, a = 0.004, peak = 0.5 } = {}) {
    const s = srcNoise(buf);
    const flt = ctx.createBiquadFilter();
    flt.type = type;
    flt.Q.value = Q;
    flt.frequency.setValueAtTime(Math.max(20, f), t0);
    if (f1) flt.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    const g = ctx.createGain();
    envG(g.gain, t0, a, peak, dur);
    s.connect(flt); flt.connect(g); g.connect(out);
    s.start(t0, Math.random() * 1.5);
    s.stop(t0 + dur + 0.06);
  }

  // simple oscillator tone with pitch ramp, envelope, optional vibrato
  function oTone(out, t0, { type = 'sine', f = 440, f1 = 0, dur = 0.3, a = 0.004, peak = 0.3, detune = 0, vibHz = 0, vibCents = 0 } = {}) {
    const o = ctx.createOscillator();
    o.type = type;
    o.detune.value = detune;
    o.frequency.setValueAtTime(Math.max(1, f), t0);
    if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    if (vibHz) {
      const lf = ctx.createOscillator(); lf.frequency.value = vibHz;
      const lg = ctx.createGain(); lg.gain.value = vibCents;
      lf.connect(lg); lg.connect(o.detune);
      lf.start(t0); lf.stop(t0 + dur + 0.05);
    }
    const g = ctx.createGain();
    envG(g.gain, t0, a, peak, dur);
    o.connect(g); g.connect(out);
    o.start(t0); o.stop(t0 + dur + 0.06);
    return o;
  }

  // 2-op FM voice; idx = modulation depth in Hz, decaying to idxEnd
  function fmTone(out, t0, { fc = 440, fcEnd = 0, ratio = 1.4, idx = 200, idxEnd = 1, dur = 0.5, a = 0.004, peak = 0.3, type = 'sine' } = {}) {
    const car = ctx.createOscillator();
    car.type = type;
    car.frequency.setValueAtTime(Math.max(1, fc), t0);
    if (fcEnd) car.frequency.exponentialRampToValueAtTime(Math.max(1, fcEnd), t0 + dur);
    const mod = ctx.createOscillator();
    mod.frequency.setValueAtTime(Math.max(1, fc * ratio), t0);
    if (fcEnd) mod.frequency.exponentialRampToValueAtTime(Math.max(1, fcEnd * ratio), t0 + dur);
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(Math.max(0.01, idx), t0);
    mg.gain.exponentialRampToValueAtTime(Math.max(0.01, idxEnd), t0 + dur);
    mod.connect(mg); mg.connect(car.frequency);
    const g = ctx.createGain();
    envG(g.gain, t0, a, peak, dur);
    car.connect(g); g.connect(out);
    car.start(t0); car.stop(t0 + dur + 0.06);
    mod.start(t0); mod.stop(t0 + dur + 0.06);
  }

  // proper FM bell: inharmonic ratio + faint upper partial
  function bellTone(out, t0, { f = 440, dur = 2.2, peak = 0.3 } = {}) {
    fmTone(out, t0, { fc: f, ratio: 1.4007, idx: f * 1.7, idxEnd: f * 0.012, dur, a: 0.002, peak });
    fmTone(out, t0, { fc: f * 2.756, ratio: 1.79, idx: f * 0.5, idxEnd: 2, dur: dur * 0.55, a: 0.002, peak: peak * 0.2 });
  }

  function pluckTone(out, t0, f, peak = 0.18) {
    fmTone(out, t0, { fc: f, ratio: 2.0007, idx: f * 0.9, idxEnd: 1, dur: 0.55 + Math.random() * 0.35, a: 0.004, peak, type: 'triangle' });
  }

  function lfoTo(param, hz, depth, t0 = 0) {
    const o = ctx.createOscillator();
    o.frequency.value = hz;
    const g = ctx.createGain();
    g.gain.value = depth;
    o.connect(g); g.connect(param);
    o.start(t0 || ctx.currentTime);
    return o;
  }

  function makePanner(x, y, z) {
    const p = ctx.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 6;
    p.rolloffFactor = 1.6;
    p.maxDistance = 280;
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
    else p.setPosition(x, y, z);
    return p;
  }

  // wrapper gain for scheduled one-shots: auto-disconnected after `life` seconds
  function shot(out, life, pan) {
    const g = ctx.createGain();
    if (pan !== undefined && ctx.createStereoPanner) {
      const sp = ctx.createStereoPanner();
      sp.pan.value = clamp(pan, -1, 1);
      g.connect(sp); sp.connect(out);
      junkList.push({ end: ctx.currentTime + life, nodes: [g, sp] });
    } else {
      g.connect(out);
      junkList.push({ end: ctx.currentTime + life, nodes: [g] });
    }
    return g;
  }

  function pruneList(list, now) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].end <= now) {
        const ns = list[i].nodes;
        for (let j = 0; j < ns.length; j++) { try { ns[j].disconnect(); } catch (e) { /* gone */ } }
        list.splice(i, 1);
      }
    }
  }

  // ============================ SFX bank ============================
  // Each recipe: (t0, p /*pitch mult*/, out) -> duration seconds.

  const SFX = {
    // --- melee ---
    swing_light(t, p, o) {
      nBurst(o, t, { dur: 0.18, f: 500 * p, f1: 2300 * p, Q: 1.4, a: 0.012, peak: 0.5 });
      return 0.2;
    },
    swing_heavy(t, p, o) {
      nBurst(o, t, { buf: 'pink', dur: 0.32, f: 240 * p, f1: 1050 * p, Q: 1.2, a: 0.03, peak: 0.75 });
      nBurst(o, t, { buf: 'brown', dur: 0.3, type: 'lowpass', f: 420 * p, a: 0.02, peak: 0.35 });
      return 0.35;
    },
    hit_flesh(t, p, o) {
      nBurst(o, t, { dur: 0.11, type: 'lowpass', f: 950 * p, a: 0.002, peak: 0.6 });
      oTone(o, t, { f: 115 * p, f1: 52 * p, dur: 0.16, peak: 0.7 });
      return 0.2;
    },
    hit_metal(t, p, o) {
      nBurst(o, t, { dur: 0.07, f: 1900 * p, Q: 1, a: 0.002, peak: 0.45 });
      oTone(o, t, { f: 105 * p, f1: 55 * p, dur: 0.12, peak: 0.5 });
      oTone(o, t, { type: 'triangle', f: 2230 * p, dur: 0.24, a: 0.002, peak: 0.2, detune: -9 });
      oTone(o, t, { type: 'triangle', f: 2710 * p, dur: 0.2, a: 0.002, peak: 0.14, detune: 11 });
      return 0.28;
    },
    hit_block(t, p, o) {
      nBurst(o, t, { buf: 'pink', dur: 0.09, type: 'lowpass', f: 620 * p, a: 0.002, peak: 0.55 });
      oTone(o, t, { type: 'triangle', f: 300 * p, f1: 170 * p, dur: 0.1, peak: 0.4 });
      oTone(o, t, { f: 130 * p, f1: 70 * p, dur: 0.12, peak: 0.5 });
      return 0.16;
    },
    parry(t, p, o) {
      fmTone(o, t, { fc: 2520 * p, ratio: 1.41, idx: 2200, idxEnd: 8, dur: 0.4, a: 0.002, peak: 0.42 });
      nBurst(o, t, { dur: 0.05, type: 'highpass', f: 3200, a: 0.002, peak: 0.18 });
      return 0.45;
    },

    // --- footsteps by surface ---
    footstep_grass(t, p, o) {
      const j = p * (0.9 + Math.random() * 0.2);
      nBurst(o, t, { buf: 'pink', dur: 0.075, type: 'lowpass', f: 640 * j, a: 0.005, peak: 0.22 });
      nBurst(o, t + 0.012, { dur: 0.05, f: 1500 * j, Q: 0.6, a: 0.004, peak: 0.06 });
      return 0.1;
    },
    footstep_dirt(t, p, o) {
      const j = p * (0.9 + Math.random() * 0.2);
      nBurst(o, t, { buf: 'pink', dur: 0.08, type: 'lowpass', f: 380 * j, a: 0.003, peak: 0.28 });
      oTone(o, t, { f: 95 * j, f1: 58 * j, dur: 0.06, peak: 0.14 });
      return 0.1;
    },
    footstep_stone(t, p, o) {
      const j = p * (0.92 + Math.random() * 0.16);
      nBurst(o, t, { dur: 0.045, f: 1450 * j, Q: 1.2, a: 0.002, peak: 0.22 });
      oTone(o, t, { type: 'triangle', f: 720 * j, f1: 480 * j, dur: 0.04, peak: 0.08 });
      return 0.07;
    },
    footstep_wood(t, p, o) {
      const j = p * (0.9 + Math.random() * 0.2);
      oTone(o, t, { type: 'triangle', f: 195 * j, f1: 145 * j, dur: 0.09, peak: 0.26 });
      nBurst(o, t, { dur: 0.05, f: 950 * j, Q: 0.9, a: 0.003, peak: 0.12 });
      return 0.11;
    },
    footstep_water(t, p, o) {
      const j = p * (0.9 + Math.random() * 0.2);
      nBurst(o, t, { dur: 0.14, f: 1300 * j, f1: 2600 * j, Q: 0.7, a: 0.006, peak: 0.3 });
      nBurst(o, t, { buf: 'brown', dur: 0.12, type: 'lowpass', f: 320 * j, a: 0.008, peak: 0.16 });
      oTone(o, t + 0.05, { f: 900 * j, f1: 1500 * j, dur: 0.04, a: 0.003, peak: 0.07 });
      return 0.18;
    },
    dodge_roll(t, p, o) {
      nBurst(o, t, { buf: 'pink', dur: 0.26, f: 320 * p, f1: 760 * p, Q: 1, a: 0.03, peak: 0.3 });
      nBurst(o, t + 0.03, { dur: 0.12, type: 'highpass', f: 1200, a: 0.02, peak: 0.07 });
      return 0.3;
    },

    // --- ranged ---
    bow_draw(t, p, o) {
      nBurst(o, t, { buf: 'pink', dur: 0.34, f: 240 * p, f1: 430 * p, Q: 7, a: 0.05, peak: 0.35 });
      nBurst(o, t + 0.05, { buf: 'pink', dur: 0.26, f: 170 * p, f1: 300 * p, Q: 9, a: 0.04, peak: 0.2 });
      oTone(o, t, { type: 'sawtooth', f: 64 * p, f1: 82 * p, dur: 0.32, a: 0.06, peak: 0.05 });
      return 0.38;
    },
    bow_release(t, p, o) {
      nBurst(o, t, { dur: 0.07, type: 'highpass', f: 1500 * p, f1: 3600 * p, a: 0.002, peak: 0.5 });
      oTone(o, t, { type: 'triangle', f: 235 * p, f1: 165 * p, dur: 0.13, peak: 0.3, vibHz: 28, vibCents: 30 });
      return 0.18;
    },
    arrow_hit(t, p, o) {
      nBurst(o, t, { dur: 0.055, type: 'lowpass', f: 800 * p, a: 0.002, peak: 0.5 });
      oTone(o, t, { f: 230 * p, f1: 140 * p, dur: 0.07, peak: 0.35 });
      return 0.12;
    },

    // --- magic ---
    fire_cast(t, p, o) {
      const fs = [620, 930, 1240];
      for (let i = 0; i < 3; i++) {
        fmTone(o, t + i * 0.04, { fc: fs[i] * p, ratio: 1.42, idx: fs[i] * 1.8, idxEnd: fs[i] * 0.08, dur: 0.5, a: 0.02, peak: 0.16 });
      }
      nBurst(o, t, { dur: 0.42, f: 500 * p, f1: 1500 * p, Q: 1.4, a: 0.04, peak: 0.2 });
      for (let i = 0; i < 4; i++) {
        nBurst(o, t + 0.06 + Math.random() * 0.35, { dur: 0.025, type: 'highpass', f: 2800, a: 0.002, peak: 0.1 });
      }
      return 0.6;
    },
    fire_hit(t, p, o) {
      oTone(o, t, { f: 95 * p, f1: 46 * p, dur: 0.25, peak: 0.8 });
      nBurst(o, t, { buf: 'pink', dur: 0.35, type: 'lowpass', f: 1100 * p, f1: 300 * p, a: 0.004, peak: 0.7 });
      for (let i = 0; i < 5; i++) {
        nBurst(o, t + 0.03 + Math.random() * 0.3, { dur: 0.03, type: 'highpass', f: 3000, a: 0.002, peak: 0.14 });
      }
      return 0.45;
    },
    frost_cast(t, p, o) {
      const fs = [1180, 1770, 2360];
      for (let i = 0; i < 3; i++) {
        fmTone(o, t + i * 0.05, { fc: fs[i] * p, ratio: 3.97, idx: fs[i] * 0.4, idxEnd: 2, dur: 0.7, a: 0.05, peak: 0.12 });
      }
      for (let i = 0; i < 6; i++) {
        oTone(o, t + Math.random() * 0.45, { f: (3000 + Math.random() * 2800) * p, dur: 0.06, a: 0.003, peak: 0.05 });
      }
      nBurst(o, t, { dur: 0.55, type: 'highpass', f: 4200, a: 0.12, peak: 0.07 });
      return 0.8;
    },
    shadow_cast(t, p, o) {
      const dur = 0.65;
      const g = ctx.createGain();
      envG(g.gain, t, 0.05, 0.5, dur);
      const am = ctx.createGain(); am.gain.value = 0.6;
      const lf = ctx.createOscillator(); lf.frequency.value = 28;
      const lg = ctx.createGain(); lg.gain.value = 0.4;
      lf.connect(lg); lg.connect(am.gain); lf.start(t); lf.stop(t + dur);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 5;
      bp.frequency.setValueAtTime(260 * p, t);
      bp.frequency.exponentialRampToValueAtTime(130 * p, t + dur);
      const o1 = ctx.createOscillator(); o1.type = 'sawtooth';
      o1.frequency.setValueAtTime(95 * p, t);
      o1.frequency.exponentialRampToValueAtTime(60 * p, t + dur);
      o1.connect(bp); bp.connect(am); am.connect(g); g.connect(o);
      o1.start(t); o1.stop(t + dur + 0.05);
      oTone(o, t, { f: 55 * p, dur, a: 0.12, peak: 0.25 });
      nBurst(o, t, { buf: 'brown', dur: 0.55, f: 300 * p, f1: 150 * p, Q: 2, a: 0.22, peak: 0.22 });
      return 0.7;
    },
    heal_cast(t, p, o) {
      const fs = [440, 554.4, 659.3, 880];
      for (let i = 0; i < 4; i++) {
        oTone(o, t + i * 0.12, { type: 'triangle', f: fs[i] * p, dur: 0.55, a: 0.012, peak: 0.15 });
      }
      nBurst(o, t, { dur: 0.8, type: 'highpass', f: 2200, a: 0.3, peak: 0.05 });
      return 1.0;
    },

    // --- progress stingers ---
    levelup(t, p, o) {
      const fs = [220, 277.2, 329.6, 440, 554.4];
      for (let i = 0; i < 5; i++) bellTone(o, t + i * 0.1, { f: fs[i] * p, dur: 1.3, peak: 0.22 });
      nBurst(o, t + 0.1, { dur: 1.1, type: 'highpass', f: 1100, a: 0.45, peak: 0.07 });
      return 1.7;
    },
    quest_accept(t, p, o) {
      bellTone(o, t, { f: 220 * p, dur: 1.4, peak: 0.24 });
      bellTone(o, t + 0.02, { f: 329.63 * p, dur: 1.3, peak: 0.18 });
      return 1.5;
    },
    quest_complete(t, p, o) {
      const fs = [220, 277.18, 329.63];
      for (let i = 0; i < 3; i++) bellTone(o, t + i * 0.14, { f: fs[i] * p, dur: 1.6, peak: 0.2 });
      bellTone(o, t + 0.5, { f: 440 * p, dur: 2.0, peak: 0.24 });
      return 2.3;
    },
    quest_stage(t, p, o) {
      bellTone(o, t, { f: 659.3 * p, dur: 1.2, peak: 0.2 });
      return 1.3;
    },

    // --- UI ---
    ui_click(t, p, o) {
      oTone(o, t, { type: 'square', f: 940 * p, dur: 0.035, a: 0.002, peak: 0.1 });
      nBurst(o, t, { dur: 0.015, type: 'highpass', f: 2500, a: 0.001, peak: 0.05 });
      return 0.06;
    },
    ui_hover(t, p, o) {
      oTone(o, t, { f: 1280 * p, dur: 0.025, a: 0.003, peak: 0.05 });
      return 0.04;
    },
    ui_open(t, p, o) {
      oTone(o, t, { type: 'triangle', f: 520 * p, f1: 880 * p, dur: 0.1, a: 0.004, peak: 0.12 });
      nBurst(o, t, { dur: 0.06, f: 1800, Q: 1, a: 0.004, peak: 0.04 });
      return 0.12;
    },
    ui_close(t, p, o) {
      oTone(o, t, { type: 'triangle', f: 880 * p, f1: 520 * p, dur: 0.1, a: 0.004, peak: 0.12 });
      return 0.12;
    },

    // --- items / world ---
    coin(t, p, o) {
      fmTone(o, t, { fc: 2380 * p, ratio: 2.41, idx: 620, idxEnd: 4, dur: 0.14, a: 0.002, peak: 0.2 });
      fmTone(o, t + 0.07, { fc: 3050 * p, ratio: 2.41, idx: 700, idxEnd: 4, dur: 0.16, a: 0.002, peak: 0.16 });
      return 0.26;
    },
    pickup(t, p, o) {
      oTone(o, t, { f: 480 * p, f1: 820 * p, dur: 0.09, a: 0.005, peak: 0.2 });
      nBurst(o, t, { dur: 0.02, type: 'highpass', f: 2200, a: 0.002, peak: 0.05 });
      return 0.12;
    },
    potion(t, p, o) {
      for (let i = 0; i < 3; i++) {
        oTone(o, t + i * 0.12, { f: (330 - i * 38) * p, f1: (185 - i * 22) * p, dur: 0.07, a: 0.006, peak: 0.3, vibHz: 9, vibCents: 60 });
      }
      nBurst(o, t + 0.4, { buf: 'pink', dur: 0.12, type: 'lowpass', f: 520, a: 0.02, peak: 0.12 });
      return 0.56;
    },
    equip(t, p, o) {
      nBurst(o, t, { buf: 'pink', dur: 0.12, f: 620 * p, Q: 1, a: 0.006, peak: 0.25 });
      fmTone(o, t + 0.04, { fc: 1850 * p, ratio: 2.5, idx: 320, idxEnd: 3, dur: 0.12, a: 0.002, peak: 0.1 });
      return 0.2;
    },
    chest_open(t, p, o) {
      const dur = 0.45;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 3;
      bp.frequency.setValueAtTime(300 * p, t);
      const cg = ctx.createGain();
      envG(cg.gain, t, 0.05, 0.15, dur);
      bp.connect(cg); cg.connect(o);
      for (const d of [-8, 9]) {
        const cs = ctx.createOscillator();
        cs.type = 'sawtooth'; cs.detune.value = d;
        cs.frequency.setValueAtTime(78 * p, t);
        cs.frequency.exponentialRampToValueAtTime(132 * p, t + dur);
        cs.connect(bp); cs.start(t); cs.stop(t + dur + 0.05);
      }
      nBurst(o, t + 0.42, { dur: 0.03, type: 'highpass', f: 2300, a: 0.002, peak: 0.25 });
      oTone(o, t + 0.44, { f: 170 * p, f1: 120 * p, dur: 0.06, peak: 0.3 });
      return 0.6;
    },
    door(t, p, o) {
      const dur = 0.62;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 3;
      bp.frequency.setValueAtTime(240 * p, t);
      const cg = ctx.createGain();
      envG(cg.gain, t, 0.08, 0.16, dur);
      bp.connect(cg); cg.connect(o);
      for (const d of [-7, 8]) {
        const cs = ctx.createOscillator();
        cs.type = 'sawtooth'; cs.detune.value = d;
        cs.frequency.setValueAtTime(58 * p, t);
        cs.frequency.exponentialRampToValueAtTime(88 * p, t + dur);
        cs.connect(bp); cs.start(t); cs.stop(t + dur + 0.05);
      }
      oTone(o, t + 0.6, { f: 95 * p, f1: 58 * p, dur: 0.12, peak: 0.4 });
      nBurst(o, t + 0.6, { buf: 'pink', dur: 0.08, type: 'lowpass', f: 400, a: 0.003, peak: 0.2 });
      return 0.8;
    },
    shrine(t, p, o) {
      bellTone(o, t, { f: 110 * p, dur: 3.0, peak: 0.4 });
      bellTone(o, t + 0.06, { f: 165 * p, dur: 2.2, peak: 0.12 });
      nBurst(o, t, { dur: 2.4, type: 'highpass', f: 1300, a: 0.9, peak: 0.1 });
      return 3.1;
    },
    death_player(t, p, o) {
      fmTone(o, t, { fc: 76 * p, ratio: 1.483, idx: 130, idxEnd: 1, dur: 3.4, a: 0.005, peak: 0.55 });
      fmTone(o, t, { fc: 152 * p, ratio: 1.483, idx: 60, idxEnd: 1, dur: 2.2, a: 0.005, peak: 0.18 });
      nBurst(o, t + 0.35, { buf: 'pink', dur: 1.2, f: 650, f1: 330, Q: 1.4, a: 0.12, peak: 0.16 });
      return 3.5;
    },

    // --- creatures ---
    growl(t, p, o) {
      const dur = 0.85;
      const g = ctx.createGain();
      envG(g.gain, t, 0.06, 0.5, dur);
      const am = ctx.createGain(); am.gain.value = 0.55;
      const lf = ctx.createOscillator(); lf.frequency.value = 17 + Math.random() * 7;
      const lg = ctx.createGain(); lg.gain.value = 0.45;
      lf.connect(lg); lg.connect(am.gain); lf.start(t); lf.stop(t + dur);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 380 * p;
      for (const [f0, f1, d] of [[66, 48, -6], [99, 70, 8]]) {
        const os = ctx.createOscillator();
        os.type = 'sawtooth'; os.detune.value = d;
        os.frequency.setValueAtTime(f0 * p, t);
        os.frequency.exponentialRampToValueAtTime(f1 * p, t + dur);
        os.connect(lp); os.start(t); os.stop(t + dur + 0.05);
      }
      lp.connect(am); am.connect(g); g.connect(o);
      return 0.9;
    },
    whineDie(t, p, o) {
      oTone(o, t, { f: 740 * p, f1: 230 * p, dur: 0.6, a: 0.03, peak: 0.3, vibHz: 8, vibCents: 35 });
      nBurst(o, t + 0.1, { dur: 0.35, f: 800 * p, Q: 2, a: 0.06, peak: 0.05 });
      return 0.65;
    },
    skel_rattle(t, p, o) {
      const n = 5 + Math.floor(Math.random() * 4);
      let tt = t;
      for (let i = 0; i < n; i++) {
        nBurst(o, tt, { dur: 0.016, type: 'highpass', f: (2500 + Math.random() * 900) * p, a: 0.001, peak: 0.25 });
        if (Math.random() < 0.5) oTone(o, tt, { type: 'triangle', f: (230 + Math.random() * 90) * p, dur: 0.04, peak: 0.1 });
        tt += 0.04 + Math.random() * 0.06;
      }
      return 0.55;
    },
    wraith_moan(t, p, o) {
      const dur = 1.5;
      const g = ctx.createGain();
      envG(g.gain, t, 0.4, 0.4, dur);
      const s = srcNoise('pink');
      for (const [f0, f1, q] of [[520, 290, 12], [940, 520, 14]]) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.Q.value = q;
        bp.frequency.setValueAtTime(f0 * p, t);
        bp.frequency.exponentialRampToValueAtTime(f1 * p, t + dur);
        s.connect(bp); bp.connect(g);
      }
      g.connect(o);
      s.start(t, Math.random()); s.stop(t + dur + 0.05);
      oTone(o, t, { f: 130 * p, f1: 92 * p, dur, a: 0.35, peak: 0.12, vibHz: 5, vibCents: 25 });
      return 1.6;
    },
    bog_gurgle(t, p, o) {
      const n = 4 + Math.floor(Math.random() * 3);
      let tt = t;
      for (let i = 0; i < n; i++) {
        const f = (105 + Math.random() * 150) * p;
        oTone(o, tt, { f, f1: f * 2.2, dur: 0.07, a: 0.008, peak: 0.3 });
        tt += 0.09 + Math.random() * 0.09;
      }
      nBurst(o, t, { buf: 'brown', dur: 0.7, type: 'lowpass', f: 260 * p, a: 0.1, peak: 0.18 });
      return 0.85;
    },
    boss_roar(t, p, o) {
      const dur = 1.6;
      const g = ctx.createGain();
      envG(g.gain, t, 0.06, 0.9, dur);
      const am = ctx.createGain(); am.gain.value = 0.65;
      const lf = ctx.createOscillator(); lf.frequency.value = 24;
      const lg = ctx.createGain(); lg.gain.value = 0.3;
      lf.connect(lg); lg.connect(am.gain); lf.start(t); lf.stop(t + dur);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 1.3;
      bp.frequency.setValueAtTime(430 * p, t);
      bp.frequency.exponentialRampToValueAtTime(220 * p, t + dur);
      for (const d of [-14, 0, 11]) {
        const os = ctx.createOscillator();
        os.type = 'sawtooth'; os.detune.value = d;
        os.frequency.setValueAtTime(112 * p, t);
        os.frequency.exponentialRampToValueAtTime(62 * p, t + dur);
        os.connect(bp); os.start(t); os.stop(t + dur + 0.05);
      }
      const sub = ctx.createOscillator();
      sub.type = 'square';
      sub.frequency.setValueAtTime(56 * p, t);
      sub.frequency.exponentialRampToValueAtTime(31 * p, t + dur);
      const sg = ctx.createGain();
      envG(sg.gain, t, 0.08, 0.4, dur);
      sub.connect(sg); sg.connect(g);
      sub.start(t); sub.stop(t + dur + 0.05);
      bp.connect(am); am.connect(g); g.connect(o);
      nBurst(o, t, { buf: 'pink', dur: 1.3, f: 800 * p, f1: 380 * p, Q: 1, a: 0.05, peak: 0.5 });
      return 1.7;
    },
    thunder(t, p, o) {
      nBurst(o, t, { dur: 0.13, type: 'highpass', f: 2200, a: 0.002, peak: 0.55 });
      nBurst(o, t + 0.04, { buf: 'brown', dur: 2.5, type: 'lowpass', f: 380 * p, f1: 90 * p, a: 0.03, peak: 0.85 });
      nBurst(o, t + 0.55, { buf: 'brown', dur: 1.9, type: 'lowpass', f: 180 * p, a: 0.5, peak: 0.5 });
      return 2.6;
    },
    bell(t, p, o) {
      bellTone(o, t, { f: 440 * p, dur: 3.0, peak: 0.35 });
      return 3.0;
    },
  };

  // ============================ SFX playback ============================

  function play(name, opts) {
    if (!ctx || !unlocked || ctx.state !== 'running') return;
    const fn = SFX[name];
    if (!fn) return;
    const nowMs = performance.now();
    if (nowMs - (lastPlay.get(name) || 0) < 40) return;
    lastPlay.set(name, nowMs);
    if (voices.length >= 24) return;
    const vol = clamp(opts?.vol ?? 1, 0, 2);
    const pitch = clamp(opts?.pitch ?? 1, 0.25, 4);
    const g = ctx.createGain();
    g.gain.value = vol;
    let pan = null;
    const pos = opts?.pos;
    if (pos) {
      const px = pos.x ?? pos[0] ?? 0;
      const py = pos.y ?? pos[1] ?? 1.4;
      const pz = pos.z ?? pos[2] ?? 0;
      pan = makePanner(px, py, pz);
      g.connect(pan); pan.connect(busSfx);
    } else {
      g.connect(busSfx);
    }
    const t0 = ctx.currentTime + 0.003;
    let dur = 0.5;
    try { dur = fn(t0, pitch, g) || 0.5; }
    catch (e) { /* a bad recipe must never crash the game */ }
    voices.push({ end: t0 + dur + 0.3, nodes: pan ? [g, pan] : [g] });
  }

  // ============================ graph / noise setup ============================

  function buildBuses() {
    master = ctx.createGain();
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 22;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.26;
    master.connect(comp); comp.connect(ctx.destination);
    busMusic = ctx.createGain();
    busSfx = ctx.createGain();
    busAmbient = ctx.createGain();
    busMusic.connect(master);
    busSfx.connect(master);
    busAmbient.connect(master);
  }

  function makeNoise() {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2.2);
    const wB = ctx.createBuffer(1, len, sr);
    const pB = ctx.createBuffer(1, len, sr);
    const bB = ctx.createBuffer(1, len, sr);
    const w = wB.getChannelData(0), pk = pB.getChannelData(0), br = bB.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const x = Math.random() * 2 - 1;
      w[i] = x;
      // Paul Kellet pink approximation
      b0 = 0.99886 * b0 + x * 0.0555179;
      b1 = 0.99332 * b1 + x * 0.0750759;
      b2 = 0.969 * b2 + x * 0.153852;
      b3 = 0.8665 * b3 + x * 0.3104856;
      b4 = 0.55 * b4 + x * 0.5329522;
      b5 = -0.7616 * b5 - x * 0.016898;
      pk[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
      b6 = x * 0.115926;
      last = (last + 0.02 * x) / 1.02;
      br[i] = last * 3.5;
    }
    noiseBufs.white = wB;
    noiseBufs.pink = pB;
    noiseBufs.brown = bB;
  }

  // ============================ ambient beds ============================

  function mkBed(name, base) {
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(busAmbient);
    beds[name] = { g, target: 0, base };
    return g;
  }

  function startBeds() {
    const t = ctx.currentTime;
    // wind — filtered brown noise with slow gust LFO
    const windBed = mkBed('wind', 0.5);
    const ws = srcNoise('brown');
    windLP = ctx.createBiquadFilter();
    windLP.type = 'lowpass';
    windLP.frequency.value = 420;
    const gust = ctx.createGain();
    gust.gain.value = 0.75;
    lfoTo(gust.gain, 0.07, 0.28, t);
    lfoTo(gust.gain, 0.19, 0.12, t);
    ws.connect(windLP); windLP.connect(gust); gust.connect(windBed);
    ws.start(t, Math.random() * 2);

    // rain wash — band-shaped pink noise
    const rainBed = mkBed('rain', 0.55);
    const rs = srcNoise('pink');
    const rHP = ctx.createBiquadFilter(); rHP.type = 'highpass'; rHP.frequency.value = 380;
    const rLP = ctx.createBiquadFilter(); rLP.type = 'lowpass'; rLP.frequency.value = 2400;
    rs.connect(rHP); rHP.connect(rLP); rLP.connect(rainBed);
    rs.start(t, Math.random() * 2);

    // scheduled-shot beds (gain only; one-shots routed in)
    mkBed('drips', 0.5);
    mkBed('birds', 0.8);
    mkBed('crickets', 0.55);

    // marsh — faint low water rumble + scheduled bubbles
    const marshBed = mkBed('marsh', 0.6);
    const ms = srcNoise('brown');
    const mLP = ctx.createBiquadFilter(); mLP.type = 'lowpass'; mLP.frequency.value = 210;
    const mg = ctx.createGain(); mg.gain.value = 0.14;
    ms.connect(mLP); mLP.connect(mg); mg.connect(marshBed);
    ms.start(t, Math.random() * 2);

    // crypt — detuned low sines + faint formant "choir" + scheduled distant rattles
    const cryptBed = mkBed('crypt', 0.55);
    const cg = ctx.createGain(); cg.gain.value = 0.5;
    const cLP = ctx.createBiquadFilter(); cLP.type = 'lowpass'; cLP.frequency.value = 300;
    for (const [f, d, ty] of [[55, 0, 'sine'], [55.7, 0, 'sine'], [110, -9, 'sawtooth']]) {
      const o = ctx.createOscillator();
      o.type = ty; o.frequency.value = f; o.detune.value = d;
      o.connect(cLP); o.start(t);
    }
    cLP.connect(cg); cg.connect(cryptBed);
    const fOsc = ctx.createOscillator();
    fOsc.type = 'sawtooth'; fOsc.frequency.value = 82.4;
    const fBP = ctx.createBiquadFilter();
    fBP.type = 'bandpass'; fBP.Q.value = 11; fBP.frequency.value = 620;
    lfoTo(fBP.frequency, 0.05, 70, t);
    const fg = ctx.createGain(); fg.gain.value = 0.06;
    fOsc.connect(fBP); fBP.connect(fg); fg.connect(cryptBed);
    fOsc.start(t);
  }

  function setBed(name, v) {
    const b = beds[name];
    if (!b) return;
    b.target = clamp(v, 0, 1);
    b.g.gain.setTargetAtTime(b.target * b.base, ctx.currentTime, 1.4);
  }
  const bedT = (name) => beds[name]?.target || 0;

  function playerXYZ() {
    const o = Game.entities?.player?.object3D;
    if (o) { _pp.x = o.position.x; _pp.y = o.position.y; _pp.z = o.position.z; return _pp; }
    const sp = Game.state?.player?.pos;
    _pp.x = sp?.[0] || 0; _pp.y = sp?.[1] || 0; _pp.z = sp?.[2] || 0;
    return _pp;
  }

  function biomeAt(p) {
    const b = Game.world?.terrain?.getBiome?.(p.x, p.z);
    if (b?.id) return b.id;
    const regs = Game.world?.layout?.regions;
    if (regs) {
      for (let i = 0; i < regs.length; i++) {
        const r = regs[i];
        if (!r.center || !r.radius) continue;
        const dx = p.x - r.center[0], dz = p.z - r.center[1];
        if (dx * dx + dz * dz <= r.radius * r.radius) return r.biome || 'meadow';
      }
    }
    return 'meadow';
  }

  function evalAmbient() {
    const p = playerXYZ();
    const hour = Game.state?.time?.hour ?? 12;
    const w = Game.state?.weather || {};
    const wType = w.type || 'clear';
    const wInt = clamp(w.intensity ?? 0, 0, 1);
    const biome = biomeAt(p);
    const night = hour < 5.5 || hour >= 19.5;
    const day = hour >= 6.5 && hour < 19;
    const rainAmt = wType === 'rain' ? 0.45 + 0.55 * wInt : wType === 'storm' ? 0.8 + 0.2 * wInt : 0;
    const windW = wType === 'storm' ? 0.5 : wType === 'rain' ? 0.22 : wType === 'overcast' ? 0.12 : wType === 'fog' ? 0.05 : 0;
    const alt = clamp((p.y - 10) / 60, 0, 1);

    let wind = 0.3 + windW + alt * 0.3;
    if (biome === 'crypt') wind *= 0.35;
    setBed('wind', clamp(wind, 0, 1));
    setBed('rain', rainAmt);
    setBed('drips', rainAmt > 0 ? clamp(0.25 + 0.75 * wInt, 0, 1) : 0);
    const birdBiome = biome === 'meadow' || biome === 'darkforest';
    setBed('birds', day && birdBiome && rainAmt < 0.3 ? (hour < 9 ? 0.85 : 0.55) : 0);
    setBed('crickets', night && biome !== 'crypt' && rainAmt < 0.4 ? 0.6 : 0);
    setBed('marsh', biome === 'marsh' ? 0.8 : 0);
    setBed('crypt', biome === 'crypt' ? 0.9 : 0);
    windLP?.frequency.setTargetAtTime(340 + windW * 950 + alt * 260 + rainAmt * 150, ctx.currentTime, 1.2);

    env_.biome = biome; env_.hour = hour; env_.night = night; env_.day = day; env_.rain = rainAmt;
  }

  // ---- ambient one-shots ----

  function birdChirp(now) {
    const g = shot(beds.birds.g, 1.5, Math.random() * 1.6 - 0.8);
    const n = 2 + Math.floor(Math.random() * 3);
    const f0 = 2300 + Math.random() * 1500;
    let tt = now + 0.02;
    for (let i = 0; i < n; i++) {
      const f = f0 * (0.9 + Math.random() * 0.3);
      oTone(g, tt, { f, f1: f * (0.75 + Math.random() * 0.6), dur: 0.05 + Math.random() * 0.07, a: 0.008, peak: 0.14 });
      tt += 0.07 + Math.random() * 0.09;
    }
  }

  function cricketChirp(now) {
    const g = shot(beds.crickets.g, 0.8, Math.random() * 1.6 - 0.8);
    const f = 4200 + Math.random() * 600;
    const n = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      oTone(g, now + 0.01 + i * 0.038, { f, dur: 0.02, a: 0.004, peak: 0.08 });
    }
  }

  function marshBubble(now) {
    const g = shot(beds.marsh.g, 1.0, Math.random() * 1.2 - 0.6);
    const n = 1 + Math.floor(Math.random() * 3);
    let tt = now + 0.02;
    for (let i = 0; i < n; i++) {
      const f = 95 + Math.random() * 160;
      oTone(g, tt, { f, f1: f * 2.1, dur: 0.07, a: 0.008, peak: 0.3 });
      tt += 0.1 + Math.random() * 0.12;
    }
  }

  function rainDrip(now) {
    const g = shot(beds.drips.g, 0.5, Math.random() * 1.8 - 0.9);
    const f = 1300 + Math.random() * 1300;
    oTone(g, now + 0.01, { f, f1: f * 1.5, dur: 0.03, a: 0.002, peak: 0.09 });
  }

  function cryptRattle(now) {
    const g = shot(beds.crypt.g, 1.2, Math.random() * 1.4 - 0.7);
    let tt = now + 0.02;
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      nBurst(g, tt, { dur: 0.015, type: 'highpass', f: 2600 + Math.random() * 800, a: 0.001, peak: 0.06 });
      tt += 0.05 + Math.random() * 0.07;
    }
    oTone(g, now + 0.05, { type: 'triangle', f: 210, f1: 160, dur: 0.05, peak: 0.05 });
  }

  function owlHoot(now) {
    const g = shot(busAmbient, 1.8, Math.random() * 1.2 - 0.6);
    oTone(g, now + 0.02, { f: 345, f1: 305, dur: 0.3, a: 0.06, peak: 0.1, vibHz: 6, vibCents: 12 });
    oTone(g, now + 0.52, { f: 310, f1: 268, dur: 0.45, a: 0.07, peak: 0.12, vibHz: 6, vibCents: 12 });
  }

  function anvilClink(now) {
    if (forgePos === undefined) {
      const f = Game.world?.layout?.pois?.find?.((q) => q.type === 'forge');
      forgePos = f?.pos ? { x: f.pos[0], z: f.pos[1] } : null;
    }
    if (!forgePos) return;
    const p = playerXYZ();
    const dx = p.x - forgePos.x, dz = p.z - forgePos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist > 75) return;
    if (!forgePan) {
      forgePan = makePanner(forgePos.x, 2.5, forgePos.z);
      forgePan.connect(busAmbient);
    }
    const g = ctx.createGain();
    g.connect(forgePan);
    junkList.push({ end: ctx.currentTime + 1.2, nodes: [g] });
    const n = 1 + Math.floor(Math.random() * 3);
    let tt = now + 0.02;
    for (let i = 0; i < n; i++) {
      fmTone(g, tt, { fc: 1250 + Math.random() * 250, ratio: 2.51, idx: 700, idxEnd: 5, dur: 0.28, a: 0.002, peak: 0.12 });
      tt += 0.4 + Math.random() * 0.25;
    }
  }

  function tickShots(dt, now) {
    timers.bird -= dt;
    if (timers.bird <= 0) {
      timers.bird = 0.5 + Math.random() * 2.4;
      if (bedT('birds') > 0.05 && Math.random() < 0.85) birdChirp(now);
    }
    timers.cricket -= dt;
    if (timers.cricket <= 0) {
      timers.cricket = 0.22 + Math.random() * 0.55;
      if (bedT('crickets') > 0.05 && Math.random() < 0.8) cricketChirp(now);
    }
    timers.marsh -= dt;
    if (timers.marsh <= 0) {
      timers.marsh = 0.4 + Math.random() * 1.8;
      if (bedT('marsh') > 0.05) marshBubble(now);
    }
    timers.drip -= dt;
    if (timers.drip <= 0) {
      timers.drip = 0.08 + Math.random() * (0.6 - 0.45 * env_.rain);
      if (bedT('drips') > 0.05) rainDrip(now);
    }
    timers.rattle -= dt;
    if (timers.rattle <= 0) {
      timers.rattle = 5 + Math.random() * 12;
      if (bedT('crypt') > 0.05 && Math.random() < 0.6) cryptRattle(now);
    }
    timers.owl -= dt;
    if (timers.owl <= 0) {
      timers.owl = 12 + Math.random() * 26;
      if (env_.night && env_.rain < 0.3 && (env_.biome === 'darkforest' || env_.biome === 'meadow' || env_.biome === 'ruins') && Math.random() < 0.55) owlHoot(now);
    }
    timers.anvil -= dt;
    if (timers.anvil <= 0) {
      timers.anvil = 2.2 + Math.random() * 4;
      if (env_.day && env_.biome === 'meadow' && Math.random() < 0.7) anvilClink(now);
    }
  }

  // ============================ generative music ============================

  function startMusic() {
    const t = ctx.currentTime;
    for (const k of ['pad', 'drone', 'motif', 'perc', 'choir']) {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(busMusic);
      layers[k] = g;
    }
    // low drone — tonic pedal on A
    const dLP = ctx.createBiquadFilter();
    dLP.type = 'lowpass'; dLP.frequency.value = 240; dLP.Q.value = 0.5;
    lfoTo(dLP.frequency, 0.09, 55, t);
    for (const [f, d, ty] of [[55, -7, 'sawtooth'], [55, 9, 'sawtooth'], [110, 0, 'sine']]) {
      const o = ctx.createOscillator();
      o.type = ty; o.frequency.value = f; o.detune.value = d;
      o.connect(dLP); o.start(t);
    }
    dLP.connect(layers.drone);
    // formant choir pad — two detuned saws through "ah" formants, follows chord root
    const sum = ctx.createGain(); sum.gain.value = 1;
    choirOscs = [];
    for (const d of [-8, 8]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = 220; o.detune.value = d;
      lfoTo(o.detune, 4.2, 6, t);
      for (const [ff, q, gg] of [[650, 9, 1], [1050, 10, 0.55], [2550, 13, 0.18]]) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = ff; bp.Q.value = q;
        const bg = ctx.createGain(); bg.gain.value = gg * 0.5;
        o.connect(bp); bp.connect(bg); bg.connect(sum);
      }
      o.start(t);
      choirOscs.push(o);
    }
    sum.connect(layers.choir);

    nextChordTime = t + 0.15;
    nextMotifTime = t + 6;
    nextPercTime = t;
    percStep = 0;
    musicOn = true;
    applyMood();
  }

  function scheduleChord(t) {
    const prev = padVoice;
    curChord = PROG[chordIdx];
    chordIdx = (chordIdx + 1) % PROG.length;
    nextChordTime = t + 8 + Math.random() * 4;
    if (prev) {
      prev.g.gain.setTargetAtTime(0.0001, t, 1.1);
      for (let i = 0; i < prev.oscs.length; i++) { try { prev.oscs[i].stop(t + 4.5); } catch (e) { /* stopped */ } }
      junkList.push({ end: t + 4.8, nodes: [prev.g] });
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, t);
    g.gain.linearRampToValueAtTime(1, t + 2.6);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700 + Math.random() * 180;
    lp.Q.value = 0.4;
    lp.connect(g); g.connect(layers.pad);
    const oscs = [];
    for (let i = 0; i < curChord.tones.length; i++) {
      const f = semi(curChord.tones[i]);
      for (const d of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = i === 0 ? 'sawtooth' : Math.random() < 0.5 ? 'sawtooth' : 'triangle';
        o.frequency.value = f;
        o.detune.value = d + (Math.random() * 2 - 1);
        const og = ctx.createGain();
        og.gain.value = (i === 0 ? 0.3 : 0.2) / 2;
        o.connect(og); og.connect(lp);
        o.start(t);
        oscs.push(o);
      }
    }
    padVoice = { g, oscs };
    if (choirOscs) {
      const rf = semi(curChord.root + 12);
      for (let i = 0; i < choirOscs.length; i++) choirOscs[i].frequency.setTargetAtTime(rf, t, 1.6);
    }
  }

  function scheduleMotif(t) {
    const mix = MOOD_MIX[mood];
    const n = 3 + Math.floor(Math.random() * 4);
    let tt = t;
    for (let i = 0; i < n; i++) {
      let s;
      if (Math.random() < 0.55) {
        s = curChord.tones[1 + Math.floor(Math.random() * (curChord.tones.length - 1))] + 12;
      } else {
        s = MOTIF_POOL[Math.floor(Math.random() * MOTIF_POOL.length)];
      }
      const f = semi(s);
      const g = shot(layers.motif, tt - ctx.currentTime + 4);
      if (mix.timbre === 'bell') bellTone(g, tt, { f, dur: 1.4 + Math.random() * 0.9, peak: 0.15 });
      else pluckTone(g, tt, f, 0.16);
      tt += (0.32 + Math.random() * 0.5) * (Math.random() < 0.22 ? 2 : 1); // occasional rest
    }
    nextMotifTime = tt + 5 + Math.random() * 10;
  }

  function percHit(kind, t, v) {
    const g = shot(layers.perc, t - ctx.currentTime + 1.4);
    if (kind === 'K') {
      oTone(g, t, { f: 98, f1: 42, dur: 0.17, a: 0.002, peak: 0.95 * v });
      nBurst(g, t, { dur: 0.02, type: 'highpass', f: 2600, a: 0.001, peak: 0.1 * v });
      nBurst(g, t, { buf: 'brown', dur: 0.1, type: 'lowpass', f: 300, a: 0.002, peak: 0.3 * v });
    } else if (kind === 'k') {
      oTone(g, t, { f: 90, f1: 48, dur: 0.11, a: 0.002, peak: 0.5 * v });
    } else if (kind === 'S') {
      nBurst(g, t, { dur: 0.085, f: 1700, Q: 0.7, a: 0.002, peak: 0.4 * v });
      oTone(g, t, { f: 240, f1: 170, dur: 0.045, a: 0.002, peak: 0.1 * v });
    } else if (kind === 'T') {
      oTone(g, t, { f: 150, f1: 82, dur: 0.22, a: 0.002, peak: 0.6 * v });
    } else if (kind === 't') {
      oTone(g, t, { f: 122, f1: 70, dur: 0.15, a: 0.002, peak: 0.45 * v });
    }
  }

  function tickMusic(now) {
    // chord pad (runs in every mood; layer gains shape audibility)
    if (nextChordTime < now - 2) nextChordTime = now + 0.05; // recover after suspend
    if (now > nextChordTime - 3) scheduleChord(nextChordTime);

    const mix = MOOD_MIX[mood] || MOOD_MIX.explore;
    // sparse motif phrases
    if (mix.motif > 0.04) {
      if (nextMotifTime < now - 2) nextMotifTime = now + 1;
      if (now > nextMotifTime - 1.2) scheduleMotif(Math.max(nextMotifTime, now + 0.05));
    } else {
      nextMotifTime = Math.max(nextMotifTime, now + 2);
    }
    // percussion
    if (mix.perc > 0.04) {
      if (nextPercTime < now - 0.5) { nextPercTime = now; percStep = 0; }
      const step = mood === 'boss' ? 1 / 6 : 1 / 3; // 90 bpm 8ths; boss double-time
      const pat = mood === 'boss' ? PAT_BOSS : PAT_COMBAT;
      let guard = 0;
      while (nextPercTime < now + 1.3 && guard++ < 48) {
        const h = pat[percStep];
        if (h !== '.') percHit(h, nextPercTime, 1);
        else if (Math.random() < 0.05) percHit('k', nextPercTime, 0.4);
        percStep = (percStep + 1) & 15;
        nextPercTime += step;
      }
    } else {
      nextPercTime = now;
      percStep = 0;
    }
  }

  function applyMood() {
    if (!musicOn) return;
    const mix = MOOD_MIX[mood] || MOOD_MIX.explore;
    const now = ctx.currentTime;
    for (const k in layers) {
      layers[k].gain.setTargetAtTime((mix[k] || 0) * LAYER_BASE[k], now, 1.0); // ~3 s crossfade
    }
  }

  function deathSting() {
    const t = ctx.currentTime + 0.25;
    const g = shot(busMusic, 8.5);
    g.gain.value = 0.9;
    oTone(g, t, { type: 'sine', f: 55, dur: 5.5, a: 1.4, peak: 0.5 });
    oTone(g, t, { type: 'triangle', f: 110, dur: 5, a: 1.8, peak: 0.12, detune: 8 });
    bellTone(g, t + 1.3, { f: 220, dur: 4.5, peak: 0.2 });
  }

  function setMood(m) {
    if (!MOOD_MIX[m] || m === mood) return;
    mood = m;
    applyMood();
    if (m === 'death' && ctx && unlocked) deathSting();
  }

  // ============================ volumes / listener ============================

  function applyVolumes() {
    if (!ctx) return;
    const s = Game.state?.settings || {};
    const vm = clamp(s.volMaster ?? 0.8, 0, 1);
    const vmu = clamp(s.volMusic ?? 0.7, 0, 1);
    const vs = clamp(s.volSfx ?? 0.9, 0, 1);
    const now = ctx.currentTime;
    master.gain.setTargetAtTime(vm, now, 0.08);
    busMusic.gain.setTargetAtTime(vmu, now, 0.08);
    busSfx.gain.setTargetAtTime(vs, now, 0.08);
    busAmbient.gain.setTargetAtTime(vs * 0.9, now, 0.08);
    volKey = vm + '|' + vmu + '|' + vs;
  }

  function pollVolumes() {
    const s = Game.state?.settings || {};
    const key = (s.volMaster ?? 0.8) + '|' + (s.volMusic ?? 0.7) + '|' + (s.volSfx ?? 0.9);
    if (key !== volKey) applyVolumes();
  }

  function setVolumes(v) {
    if (v && typeof v === 'object' && Game.state?.settings) Object.assign(Game.state.settings, v);
    applyVolumes();
  }

  function updateListener() {
    const cam = Game.engine?.camera;
    const L = ctx.listener;
    if (!cam || !L) return;
    const e = cam.matrixWorld?.elements;
    if (!e) return;
    const fx = -e[8], fy = -e[9], fz = -e[10];
    if (L.positionX && L.forwardX) {
      L.positionX.value = e[12]; L.positionY.value = e[13]; L.positionZ.value = e[14];
      L.forwardX.value = fx; L.forwardY.value = fy; L.forwardZ.value = fz;
      L.upX.value = e[4]; L.upY.value = e[5]; L.upZ.value = e[6];
    } else if (L.setPosition) {
      L.setPosition(e[12], e[13], e[14]);
      L.setOrientation(fx, fy, fz, e[4], e[5], e[6]);
    }
  }

  // ============================ events / lifecycle ============================

  function wireEvents() {
    bus.on(EVT.SFX, (p) => { if (p && p.name) play(p.name, p); });
    bus.on(EVT.MUSIC_MOOD, (p) => { if (p?.mood) setMood(p.mood); });
    bus.on(EVT.MODE_CHANGED, (p) => {
      const m = p?.mode;
      if (m === MODES.TITLE || m === MODES.CREDITS) { bossActive = false; setMood('title'); }
      else if (m === MODES.DEAD) setMood('death');
      else if (m === MODES.PLAYING && (mood === 'title' || mood === 'death')) setMood(regionMood);
    });
    bus.on(EVT.REGION_ENTERED, (p) => {
      const id = p?.regionId;
      regionMood = id === 'village' ? 'village' : id === 'crypt' ? 'dungeon' : 'explore';
      if (AMBIENT_MOODS.has(mood)) setMood(regionMood);
    });
    bus.on(EVT.BOSS_ENGAGED, () => { bossActive = true; setMood('boss'); });
    bus.on(EVT.BOSS_DEFEATED, () => { bossActive = false; setMood(regionMood); });
    bus.on(EVT.GAME_STARTED, () => { regionMood = 'explore'; setMood('explore'); });
    bus.on(EVT.DAMAGE_DEALT, (p) => {
      if (!ctx) return;
      const pl = Game.entities?.player;
      const hitPlayer = (pl && (p?.target === pl || p?.source === pl)) ||
        p?.target?.kind === 'player' || p?.source?.kind === 'player';
      if (!hitPlayer) return;
      lastCombatT = ctx.currentTime;
      if (!bossActive && AMBIENT_MOODS.has(mood)) setMood('combat');
    });
  }

  return {
    name: 'audio',
    alwaysTick: true,

    init() {
      if (typeof window === 'undefined') return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC({ latencyHint: 'interactive' });
      buildBuses();
      makeNoise();
      applyVolumes();
      wireEvents();

      const begin = () => {
        if (unlocked || !ctx || ctx.state !== 'running') return;
        unlocked = true;
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
        startBeds();
        startMusic();
        evalAmbient();
      };
      const unlock = () => { ctx?.resume().then(begin).catch(() => {}); };
      window.addEventListener('pointerdown', unlock, true);
      window.addEventListener('keydown', unlock, true);
      document.addEventListener('visibilitychange', () => {
        if (!ctx || !unlocked) return;
        if (document.hidden) ctx.suspend().catch(() => {});
        else ctx.resume().catch(() => {});
      });
      if (ctx.state === 'running') begin();

      Game.debug.playSfx = (name, opts) => play(name, opts);
      Game.debug.musicMood = (m) => setMood(m);
    },

    update(dt) {
      if (!ctx) return;
      updateListener();
      if (!unlocked || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      pruneList(voices, now);
      pruneList(junkList, now);
      volTimer -= dt;
      if (volTimer <= 0) { volTimer = 1; pollVolumes(); }
      ambTimer -= dt;
      if (ambTimer <= 0) { ambTimer = 0.5; evalAmbient(); }
      tickShots(dt, now);
      if (musicOn) tickMusic(now);
      if (mood === 'combat' && !bossActive && now - lastCombatT > 8) setMood(regionMood);
    },

    setVolumes,
  };
}
