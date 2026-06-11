// ui/hud.js — in-game HUD: vitals, ability bar, minimap, quest tracker, toasts, damage
// numbers, boss bar, region banner, interact prompt, crosshair/lock-on, save tick (owner: hud)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';
import { clamp, damp } from '../core/utils.js';
import { buildIcon } from './icons.js';

const TIER_FALLBACK = {
  common: '#9aa0a6', fine: '#6fbf73', rare: '#5a8fd6', epic: '#a96fd6', legendary: '#d6932f',
};

// minimap biome underlay colors (dark, painterly)
const BIOME_RGB = {
  meadow: [44, 53, 33],
  darkforest: [27, 37, 23],
  marsh: [34, 42, 34],
  highlands: [53, 55, 57],
  lake: [27, 38, 46],
  ruins: [48, 46, 41],
  crypt: [37, 30, 43],
};
const WATER_RGB = [16, 32, 46];

const MAP_PX = 168;     // CSS size of the minimap disc
const MAP_VIEW_R = 70;  // meters shown from center to rim
const UNDERLAY_STEP = 8;

const HUD_CSS = `
#hud { position: absolute; inset: 0; pointer-events: none; z-index: 10; font-family: inherit; }
#hud, #hud * { pointer-events: none !important; }
#hud.hidden { display: none; }

/* ------------------------------------------------------------------ vitals */
#hud-vitals { position: absolute; left: 18px; bottom: 16px; width: 252px; display: flex; flex-direction: column; gap: 6px; }
.hud-vital .ef-bar { height: 15px; }
.hud-vital.st { width: 86%; } .hud-vital.st .ef-bar { height: 11px; }
.hud-vital.mp { width: 72%; } .hud-vital.mp .ef-bar { height: 11px; }
.hud-vital .ef-bar-fill { transition: width 0.15s ease-out; }
.hud-vital.hp .ef-bar-fill { background: linear-gradient(180deg, #b8392b, #6e1a12); }
.hud-vital.st .ef-bar-fill { background: linear-gradient(180deg, #b09339, #6e5a1e); }
.hud-vital.mp .ef-bar-fill { background: linear-gradient(180deg, #4173a3, #1f3c5c); }
.hud-vital .hud-num { position: absolute; right: 6px; top: 50%; transform: translateY(-52%); font-size: 10.5px; letter-spacing: 0.04em; color: rgba(232, 222, 198, 0.95); text-shadow: 0 1px 2px #000; }
.hud-vital.hp.low .ef-bar-fill { animation: ef-pulse 1.05s ease-in-out infinite; box-shadow: 0 0 12px rgba(184, 57, 43, 0.85), inset 0 1px 0 rgba(255, 246, 220, 0.2); }

/* ------------------------------------------------------------- ability bar */
#hud-abilities { position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; gap: 11px; }
.hud-slot { position: relative; }
.hud-slot.empty { opacity: 0.45; }
.hud-slot canvas { position: absolute; left: 3px; top: 3px; }
.hud-slot .hud-cd { position: absolute; inset: 0; border-radius: 2px; }
.hud-slot .hud-cd-txt { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 15px; color: #ffdf9e; text-shadow: 0 1px 3px #000, 0 0 6px rgba(0,0,0,0.8); }
.hud-slot .hud-key { position: absolute; bottom: -10px; left: 50%; transform: translateX(-50%); font-size: 10px; padding: 1px 5px; }
.hud-slot.lack canvas { filter: grayscale(0.8) brightness(0.5); }
.hud-slot.flash { animation: hud-slot-flash 0.45s ease-out; }
@keyframes hud-slot-flash {
  0% { box-shadow: 0 0 20px 5px rgba(236, 188, 100, 0.85), inset 0 2px 7px rgba(0,0,0,0.85); }
  100% { box-shadow: inset 0 2px 7px rgba(0,0,0,0.85); }
}

/* ------------------------------------------------------------------- belt */
#hud-belt { position: absolute; right: 18px; bottom: 16px; display: flex; flex-direction: column; align-items: flex-end; gap: 7px; font-size: 14px; }
.hud-belt-row { display: flex; align-items: center; gap: 8px; background: rgba(10, 8, 5, 0.58); border: 1px solid rgba(74, 59, 34, 0.65); border-radius: 3px; padding: 3px 10px; box-shadow: inset 0 1px 0 rgba(200, 162, 74, 0.08); }
.hud-belt-row canvas { display: block; }
#hud-gold-num { color: var(--gold); letter-spacing: 0.04em; text-shadow: 0 1px 2px #000; }
.hud-coin { width: 12px; height: 12px; border-radius: 50%; background: radial-gradient(circle at 36% 32%, #ecd28a, #c8a24a 52%, #6e5520); box-shadow: 0 0 5px rgba(200, 162, 74, 0.5); }

/* ---------------------------------------------------------------- minimap */
#hud-minimap { position: absolute; top: 14px; right: 14px; width: ${MAP_PX}px; height: ${MAP_PX}px; }
#hud-minimap canvas { position: absolute; inset: 0; border-radius: 50%; }
.hud-map-ring { position: absolute; inset: -4px; border-radius: 50%; border: 2px solid #4a3b22; box-shadow: 0 0 0 1px rgba(8, 6, 4, 0.9), 0 6px 20px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(200, 162, 74, 0.22), inset 0 0 24px rgba(0, 0, 0, 0.8); }

/* ---------------------------------------------------------------- tracker */
#hud-tracker { position: absolute; top: 14px; left: 16px; width: 278px; display: flex; flex-direction: column; gap: 7px; }
.hud-quest { background: linear-gradient(90deg, rgba(12, 9, 6, 0.68), rgba(12, 9, 6, 0)); border-left: 2px solid var(--gold-dim); padding: 6px 10px 7px; animation: ef-fade-in 0.3s ease-out; }
.hud-quest-name { color: var(--gold); font-variant: small-caps; letter-spacing: 0.08em; font-size: 15px; text-shadow: 0 1px 2px #000; }
.hud-quest-obj { font-size: 12.5px; line-height: 1.35; color: rgba(216, 205, 180, 0.88); margin-top: 2px; text-shadow: 0 1px 2px #000; }
.hud-quest-obj b { color: #ead9a4; font-weight: normal; }

/* ----------------------------------------------------------------- toasts */
#hud-toasts { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 6px; }
.hud-toast { display: flex; align-items: center; gap: 9px; max-width: 430px; padding: 7px 15px; font-size: 14px; color: var(--parchment); background: rgba(14, 11, 8, 0.9); border: 1px solid var(--panel-border); border-radius: 3px; box-shadow: inset 0 0 0 1px rgba(200, 162, 74, 0.1), 0 6px 18px rgba(0, 0, 0, 0.55); animation: ef-toast-in 0.32s ease-out; text-shadow: 0 1px 2px #000; }
.hud-toast.out { animation: ef-toast-out 0.38s ease-in forwards; }
.hud-toast canvas { display: block; }
.hud-toast.quest { border-color: var(--gold-dim); }
.hud-toast.quest::before { content: '\\2756'; color: var(--gold); font-size: 13px; }
.hud-toast.warning { border-color: #6e2424; color: #e6b9b1; box-shadow: inset 0 0 0 1px rgba(140, 31, 31, 0.35), 0 6px 18px rgba(0, 0, 0, 0.55); }
.hud-toast.levelup { border-color: var(--gold); color: var(--gold); font-variant: small-caps; letter-spacing: 0.1em; font-size: 16px; box-shadow: 0 0 22px rgba(200, 162, 74, 0.4), inset 0 0 14px rgba(200, 162, 74, 0.12); }

/* --------------------------------------------------------- damage numbers */
#hud-dmg { position: absolute; inset: 0; overflow: hidden; }
.hud-dmg-n { position: absolute; left: 0; top: 0; font-size: 17px; color: #f0e6c8; text-shadow: 0 1px 2px #000, 0 0 7px rgba(0, 0, 0, 0.65); visibility: hidden; will-change: transform, opacity; white-space: nowrap; }
.hud-dmg-n.crit { font-size: 25px; color: var(--gold); text-shadow: 0 1px 2px #000, 0 0 12px rgba(216, 164, 60, 0.75); }
.hud-dmg-n.taken { color: #e0584a; }

/* ---------------------------------------------------------- region banner */
#hud-banner { position: absolute; top: 24%; left: 0; right: 0; text-align: center; opacity: 0; }
#hud-banner.show { animation: hud-banner 2.8s ease forwards; }
#hud-banner-name { font-variant: small-caps; font-size: 46px; letter-spacing: 0.22em; text-indent: 0.22em; color: var(--gold); text-shadow: 0 2px 4px #000, 0 0 34px rgba(200, 130, 40, 0.4); }
#hud-banner-rule { width: 300px; height: 1px; margin: 6px auto 8px; background: linear-gradient(90deg, transparent, var(--gold-dim), transparent); }
#hud-banner-blurb { font-size: 15px; font-style: italic; color: rgba(216, 205, 180, 0.9); text-shadow: 0 1px 3px #000; }
@keyframes hud-banner {
  0% { opacity: 0; transform: translateY(10px); }
  14% { opacity: 1; transform: none; }
  78% { opacity: 1; }
  100% { opacity: 0; }
}

/* --------------------------------------------------------------- boss bar */
#hud-boss { position: absolute; top: 58px; left: 50%; transform: translateX(-50%); width: min(560px, 58vw); display: none; }
#hud-boss.show { display: block; animation: ef-fade-in 0.4s ease-out; }
#hud-boss-name { text-align: center; font-variant: small-caps; letter-spacing: 0.16em; font-size: 19px; color: var(--gold); text-shadow: 0 1px 3px #000, 0 0 14px rgba(200, 162, 74, 0.35); margin-bottom: 4px; }
.hud-boss-frame { position: relative; height: 17px; background: #120d08; border: 1px solid #4a3b22; border-radius: 2px; box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.9), inset 0 0 0 1px rgba(200, 162, 74, 0.12), 0 4px 14px rgba(0, 0, 0, 0.6); padding: 2px; }
.hud-boss-frame::before, .hud-boss-frame::after { content: ''; position: absolute; top: 50%; width: 9px; height: 9px; background: #14100a; border: 1px solid var(--gold-dim); transform: translateY(-50%) rotate(45deg); }
.hud-boss-frame::before { left: -7px; } .hud-boss-frame::after { right: -7px; }
#hud-boss-fill { height: 100%; width: 100%; background: linear-gradient(180deg, #a32a22, #5a1310); box-shadow: inset 0 1px 0 rgba(255, 210, 190, 0.25); transition: width 0.2s ease-out; }
.hud-boss-tick { position: absolute; top: 2px; bottom: 2px; width: 2px; background: rgba(200, 162, 74, 0.55); }
#hud-boss.phasing .hud-boss-frame { animation: ef-shake 0.4s ease; }

/* ---------------------------------------------------------------- interact */
#hud-interact { position: absolute; left: 50%; bottom: 152px; transform: translateX(-50%); display: none; align-items: center; gap: 9px; font-size: 14px; color: var(--parchment); background: rgba(10, 8, 5, 0.66); border: 1px solid rgba(74, 59, 34, 0.75); border-radius: 3px; padding: 5px 13px; text-shadow: 0 1px 2px #000; box-shadow: inset 0 1px 0 rgba(200, 162, 74, 0.1); }
#hud-interact.show { display: flex; animation: ef-fade-in 0.15s ease-out; }

/* ------------------------------------------------------ crosshair / lockon */
#hud-cross { position: absolute; left: 50%; top: 50%; width: 4px; height: 4px; margin: -2px 0 0 -2px; border-radius: 50%; background: rgba(234, 222, 192, 0.85); box-shadow: 0 0 4px rgba(0, 0, 0, 0.95), 0 0 2px rgba(255, 240, 200, 0.65); display: none; }
#hud-cross.show { display: block; }
#hud-lock { position: absolute; left: 0; top: 0; width: 46px; height: 46px; display: none; will-change: transform; animation: ef-pulse 1.6s ease-in-out infinite; }
#hud-lock.show { display: block; }
#hud-lock span { position: absolute; width: 13px; height: 13px; border: 2px solid var(--gold); filter: drop-shadow(0 0 3px rgba(200, 162, 74, 0.7)); }
#hud-lock span:nth-child(1) { left: 0; top: 0; border-right: none; border-bottom: none; }
#hud-lock span:nth-child(2) { right: 0; top: 0; border-left: none; border-bottom: none; }
#hud-lock span:nth-child(3) { left: 0; bottom: 0; border-right: none; border-top: none; }
#hud-lock span:nth-child(4) { right: 0; bottom: 0; border-left: none; border-top: none; }

/* ------------------------------------------------------------- saved tick */
#hud-saved { position: absolute; top: ${MAP_PX + 26}px; right: 20px; display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-variant: small-caps; letter-spacing: 0.1em; color: var(--gold-dim); opacity: 0; text-shadow: 0 1px 2px #000; }
#hud-saved.show { animation: hud-saved 1.9s ease forwards; }
.hud-ember { width: 7px; height: 7px; border-radius: 50%; background: radial-gradient(circle at 40% 35%, #ffd084, #d97a2b 55%, #7a3c12); box-shadow: 0 0 7px rgba(217, 122, 43, 0.8); }
@keyframes hud-saved { 0% { opacity: 0; } 18% { opacity: 1; } 75% { opacity: 1; } 100% { opacity: 0; } }

/* ----------------------------------------------------------- dialogue mode */
#hud.in-dialogue #hud-cross, #hud.in-dialogue #hud-interact, #hud.in-dialogue #hud-abilities,
#hud.in-dialogue #hud-belt, #hud.in-dialogue #hud-lock { display: none; }
`;

export function createHUD(Game) {
  // ------------------------------------------------------------ private state
  let root = null;
  const el = {}; // dom refs

  // vitals
  const vit = {
    hp: { frac: 1, txt: '', low: false },
    st: { frac: 1, txt: '' },
    mp: { frac: 1, txt: '' },
  };

  // ability bar
  const slots = []; // {root, iconBox, cd, cdTxt, id, lastDeg, lastTxt, lack}

  // belt
  let goldShown = -1;
  let potShown = -1;

  // minimap
  let mapCtx = null;
  let underlay = null;
  let shrinePois = [];
  const mapDpr = Math.min(window.devicePixelRatio || 1, 2);

  // toasts
  const toastsLive = []; // {el, expire, out}
  const toastsWait = [];

  // damage numbers
  const DMG_POOL = 24;
  const dmgPool = [];
  let dmgIdx = 0;

  // boss
  let boss = null;
  let bossFrac = -1;

  // lock-on
  let lockShown = false;

  // throttle accumulators
  let tAbil = 9, tMap = 9, tBoss = 9, tLock = 9, tPot = 9;
  let shown = false;

  const _v = new THREE.Vector3();
  const _proj = { x: 0, y: 0, vis: false };

  const state = () => Game.state;
  const playerData = () => Game.state?.player;
  const tierColor = (t) => Game.data?.BALANCE?.tierColor?.[t] ?? TIER_FALLBACK[t] ?? TIER_FALLBACK.common;

  // ------------------------------------------------------------ tiny helpers
  function div(cls, parent, id) {
    const d = document.createElement('div');
    if (cls) d.className = cls;
    if (id) d.id = id;
    (parent || root).appendChild(d);
    return d;
  }

  function restartAnim(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth; // reflow to restart the CSS animation
    node.classList.add(cls);
  }

  function project(wx, wy, wz) {
    const cam = Game.engine?.camera;
    if (!cam) { _proj.vis = false; return _proj; }
    _v.set(wx, wy, wz).applyMatrix4(cam.matrixWorldInverse);
    if (_v.z > -0.05) { _proj.vis = false; return _proj; } // behind the camera
    _v.applyMatrix4(cam.projectionMatrix);
    _proj.x = (_v.x * 0.5 + 0.5) * window.innerWidth;
    _proj.y = (-_v.y * 0.5 + 0.5) * window.innerHeight;
    _proj.vis = true;
    return _proj;
  }

  // ---------------------------------------------------------------- styles
  function injectStyles() {
    if (!document.getElementById('ef-ui-kit')) {
      const link = document.createElement('link');
      link.id = 'ef-ui-kit';
      link.rel = 'stylesheet';
      link.href = './src/ui/styles.css';
      document.head.appendChild(link);
    }
    if (!document.getElementById('hud-style')) {
      const s = document.createElement('style');
      s.id = 'hud-style';
      s.textContent = HUD_CSS;
      document.head.appendChild(s);
    }
  }

  // ------------------------------------------------------------------- DOM
  function buildDom() {
    const host = document.getElementById('ui-root') || document.body;
    root = document.createElement('div');
    root.id = 'hud';
    root.className = 'hidden';
    host.appendChild(root);

    // vitals
    el.vitals = div(null, root, 'hud-vitals');
    for (const k of ['hp', 'st', 'mp']) {
      const v = div('hud-vital ' + k, el.vitals);
      const bar = div('ef-bar', v);
      vit[k].fill = div('ef-bar-fill', bar);
      vit[k].num = document.createElement('span');
      vit[k].num.className = 'hud-num';
      bar.appendChild(vit[k].num);
      vit[k].rootEl = v;
      vit[k].fill.style.width = '100%';
    }

    // ability bar
    el.abilities = div(null, root, 'hud-abilities');
    for (let i = 0; i < 4; i++) {
      const s = { id: undefined, lastDeg: -1, lastTxt: '', lack: false };
      s.root = div('ef-slot hud-slot empty', el.abilities);
      s.iconBox = div(null, s.root);
      s.cd = div('hud-cd', s.root);
      s.cdTxt = div('hud-cd-txt', s.root);
      const key = document.createElement('span');
      key.className = 'ef-kbd hud-key';
      key.textContent = String(i + 1);
      s.root.appendChild(key);
      s.root.addEventListener('animationend', () => s.root.classList.remove('flash'));
      slots.push(s);
    }

    // belt: quickheal + gold
    el.belt = div(null, root, 'hud-belt');
    const potRow = div('hud-belt-row', el.belt);
    potRow.appendChild(buildIcon({ base: 'potion', hue: 0 }, 22));
    el.potNum = document.createElement('span');
    potRow.appendChild(el.potNum);
    const potKey = document.createElement('span');
    potKey.className = 'ef-kbd';
    potKey.textContent = Game.input?.actionLabel?.('quickheal') ?? 'R';
    potRow.appendChild(potKey);
    const goldRow = div('hud-belt-row', el.belt);
    const coin = document.createElement('span');
    coin.className = 'hud-coin';
    goldRow.appendChild(coin);
    el.goldNum = document.createElement('span');
    el.goldNum.id = 'hud-gold-num';
    goldRow.appendChild(el.goldNum);

    // minimap
    el.minimap = div(null, root, 'hud-minimap');
    div('hud-map-ring', el.minimap);
    const mc = document.createElement('canvas');
    mc.width = Math.round(MAP_PX * mapDpr);
    mc.height = Math.round(MAP_PX * mapDpr);
    el.minimap.appendChild(mc);
    mapCtx = mc.getContext('2d');
    mapCtx.scale(mapDpr, mapDpr);

    // tracker
    el.tracker = div(null, root, 'hud-tracker');

    // toasts
    el.toasts = div(null, root, 'hud-toasts');

    // damage numbers
    el.dmg = div(null, root, 'hud-dmg');
    for (let i = 0; i < DMG_POOL; i++) {
      const n = div('hud-dmg-n', el.dmg);
      dmgPool.push({ el: n, v: new THREE.Vector3(), age: 0, dur: 0.9, active: false, ox: 0, rise: 40 });
    }

    // region banner
    el.banner = div(null, root, 'hud-banner');
    el.bannerName = div(null, el.banner, 'hud-banner-name');
    div(null, el.banner, 'hud-banner-rule');
    el.bannerBlurb = div(null, el.banner, 'hud-banner-blurb');

    // boss bar
    el.boss = div(null, root, 'hud-boss');
    el.bossName = div(null, el.boss, 'hud-boss-name');
    el.bossFrame = div('hud-boss-frame', el.boss);
    el.bossFill = div(null, el.bossFrame, 'hud-boss-fill');

    // interact prompt
    el.interact = div(null, root, 'hud-interact');
    el.interactKey = document.createElement('span');
    el.interactKey.className = 'ef-kbd';
    el.interact.appendChild(el.interactKey);
    el.interactLabel = document.createElement('span');
    el.interact.appendChild(el.interactLabel);

    // crosshair + lock-on
    el.cross = div(null, root, 'hud-cross');
    el.lock = div(null, root, 'hud-lock');
    for (let i = 0; i < 4; i++) el.lock.appendChild(document.createElement('span'));

    // saved tick
    el.saved = div(null, root, 'hud-saved');
    const ember = document.createElement('span');
    ember.className = 'hud-ember';
    el.saved.appendChild(ember);
    el.saved.appendChild(document.createTextNode('Saved'));
  }

  // ---------------------------------------------------------------- vitals
  function updateVitals(dt, snap) {
    const p = playerData();
    if (!p) return;
    const d = p.derived || {};
    const maxes = { hp: d.maxHp ?? 100, st: d.maxStamina ?? 100, mp: d.maxMana ?? 50 };
    const cur = { hp: p.hp ?? 0, st: p.stamina ?? 0, mp: p.mana ?? 0 };
    for (const k of ['hp', 'st', 'mp']) {
      const v = vit[k];
      const target = clamp(cur[k] / Math.max(1, maxes[k]), 0, 1);
      v.frac = snap ? target : damp(v.frac, target, 14, dt);
      const pct = Math.round(v.frac * 250) / 2.5; // 0.4% quantize → fewer style writes
      if (pct !== v.lastPct) {
        v.lastPct = pct;
        v.fill.style.width = pct + '%';
      }
      const txt = Math.round(cur[k]) + ' / ' + Math.round(maxes[k]);
      if (txt !== v.txt) {
        v.txt = txt;
        v.num.textContent = txt;
      }
    }
    const low = cur.hp / Math.max(1, maxes.hp) < 0.28;
    if (low !== vit.hp.low) {
      vit.hp.low = low;
      vit.hp.rootEl.classList.toggle('low', low);
    }
  }

  // ------------------------------------------------------------ ability bar
  function updateAbilities() {
    const p = playerData();
    if (!p) return;
    const ids = p.abilities;
    const ABILITIES = Game.data?.ABILITIES;
    for (let i = 0; i < 4; i++) {
      const s = slots[i];
      const id = ids?.[i] ?? null;
      if (id !== s.id) {
        s.id = id;
        s.root.classList.toggle('empty', !id);
        if (id) {
          const ab = ABILITIES?.[id];
          s.iconBox.replaceChildren(buildIcon(ab ?? { base: 'ability', glyph: id }, 40));
        } else {
          s.iconBox.replaceChildren();
        }
        s.lastDeg = -1;
        s.lastTxt = ' ';
      }
      if (!id) {
        if (s.lastDeg !== 0) { s.lastDeg = 0; s.cd.style.background = 'none'; }
        if (s.lastTxt !== '') { s.lastTxt = ''; s.cdTxt.textContent = ''; }
        if (s.lack) { s.lack = false; s.root.classList.remove('lack'); }
        continue;
      }
      let info = null;
      try { info = Game.abilities?.cooldownInfo?.(i) ?? null; } catch { info = null; }
      const ab = ABILITIES?.[id];
      let remaining = 0, total = 0, cost = 0, costType = 'stamina';
      if (info) {
        remaining = info.ready ? 0 : (info.remaining ?? 0);
        total = info.total ?? ab?.cooldown ?? 0;
        cost = info.cost ?? 0;
        costType = info.costType ?? (ab?.manaCost != null ? 'mana' : 'stamina');
      } else if (ab) {
        total = ab.cooldown ?? 0;
        cost = ab.manaCost ?? ab.staminaCost ?? 0;
        costType = ab.manaCost != null ? 'mana' : 'stamina';
      }
      // radial sweep — dark sector shrinks clockwise as the cooldown runs out
      const deg = total > 0 && remaining > 0 ? Math.ceil(clamp(remaining / total, 0, 1) * 360) : 0;
      if (deg !== s.lastDeg) {
        s.lastDeg = deg;
        s.cd.style.background = deg > 0
          ? `conic-gradient(rgba(7,5,3,0.82) ${deg}deg, rgba(7,5,3,0) ${deg}deg)`
          : 'none';
      }
      const txt = remaining > 0 ? (remaining < 3 ? remaining.toFixed(1) : String(Math.ceil(remaining))) : '';
      if (txt !== s.lastTxt) {
        s.lastTxt = txt;
        s.cdTxt.textContent = txt;
      }
      const pool = costType === 'mana' ? (p.mana ?? 0) : (p.stamina ?? 0);
      const lack = cost > 0 && pool < cost;
      if (lack !== s.lack) {
        s.lack = lack;
        s.root.classList.toggle('lack', lack);
      }
    }
  }

  // ----------------------------------------------------------------- belt
  function refreshGold() {
    const g = playerData()?.gold ?? 0;
    if (g !== goldShown) {
      goldShown = g;
      el.goldNum.textContent = String(g);
    }
  }

  function refreshPotions() {
    const inv = playerData()?.inventory;
    let n = 0;
    if (Array.isArray(inv)) {
      for (let i = 0; i < inv.length; i++) {
        const it = inv[i];
        if (it && typeof it.id === 'string' && it.id.startsWith('itm_potion_hp')) n += it.count ?? 1;
      }
    }
    if (n !== potShown) {
      potShown = n;
      el.potNum.textContent = '× ' + n;
    }
  }

  // ---------------------------------------------------------------- minimap
  function buildUnderlay() {
    const terrain = Game.world?.terrain;
    const n = Math.round(1600 / UNDERLAY_STEP); // 200
    underlay = document.createElement('canvas');
    underlay.width = n;
    underlay.height = n;
    const ctx = underlay.getContext('2d');
    if (!terrain?.getHeight || !terrain.getBiome) {
      ctx.fillStyle = '#16120c';
      ctx.fillRect(0, 0, n, n);
      return;
    }
    const img = ctx.createImageData(n, n);
    const data = img.data;
    let o = 0;
    for (let iz = 0; iz < n; iz++) {
      const z = -800 + iz * UNDERLAY_STEP + UNDERLAY_STEP / 2;
      for (let ix = 0; ix < n; ix++) {
        const x = -800 + ix * UNDERLAY_STEP + UNDERLAY_STEP / 2;
        let r = 0, g = 0, b = 0;
        const bw = terrain.getBiome(x, z).weights;
        for (const id in BIOME_RGB) {
          const w = bw[id] ?? 0;
          if (w <= 0) continue;
          const c = BIOME_RGB[id];
          r += c[0] * w; g += c[1] * w; b += c[2] * w;
        }
        const h = terrain.getHeight(x, z);
        if (h <= 0.05 && terrain.isWater?.(x, z)) {
          r = r * 0.15 + WATER_RGB[0] * 0.85;
          g = g * 0.15 + WATER_RGB[1] * 0.85;
          b = b * 0.15 + WATER_RGB[2] * 0.85;
        } else {
          const shade = clamp(0.72 + h * 0.0085, 0.5, 1.45);
          r *= shade; g *= shade; b *= shade;
        }
        data[o++] = r; data[o++] = g; data[o++] = b; data[o++] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // cache shrine POIs once
    const pois = Game.world?.layout?.pois;
    shrinePois = Array.isArray(pois) ? pois.filter((p) => p.type === 'shrine') : [];
  }

  function shrineUnlocked(poi) {
    const st = Game.world?.structures;
    if (st?.isShrineUnlocked) return st.isShrineUnlocked(poi.id);
    return !!(poi.unlocked || playerData()?.flags?.['fl_shrine_' + poi.id]);
  }

  function drawMinimap() {
    const ctx = mapCtx;
    if (!ctx) return;
    const pe = Game.player?.entity;
    const pp = pe?.object3D?.position;
    if (!pp) return;
    const c = MAP_PX / 2;
    const scale = c / MAP_VIEW_R;

    ctx.clearRect(0, 0, MAP_PX, MAP_PX);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, c - 1, 0, Math.PI * 2);
    ctx.clip();

    // terrain underlay (north-up; world +z maps to screen down)
    if (underlay) {
      const u = (pp.x + 800) / UNDERLAY_STEP;
      const v = (pp.z + 800) / UNDERLAY_STEP;
      const half = MAP_VIEW_R / UNDERLAY_STEP;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(underlay, u - half, v - half, half * 2, half * 2, 0, 0, MAP_PX, MAP_PX);
    } else {
      ctx.fillStyle = '#14100b';
      ctx.fillRect(0, 0, MAP_PX, MAP_PX);
    }

    const sx = (wx) => c + (wx - pp.x) * scale;
    const sy = (wz) => c + (wz - pp.z) * scale;
    const R2 = MAP_VIEW_R * MAP_VIEW_R;

    // loot bags (tiny warm squares)
    const loot = Game.systems?.loot?.interactables;
    if (Array.isArray(loot)) {
      ctx.fillStyle = '#c8893a';
      for (let i = 0; i < loot.length; i++) {
        const it = loot[i];
        const x = it.x ?? it.pos?.x, z = it.z ?? it.pos?.z;
        if (x == null) continue;
        const dx = x - pp.x, dz = z - pp.z;
        if (dx * dx + dz * dz > R2) continue;
        ctx.fillRect(sx(x) - 1.5, sy(z) - 1.5, 3, 3);
      }
    }

    // shrines — tiny flame when unlocked
    for (let i = 0; i < shrinePois.length; i++) {
      const poi = shrinePois[i];
      if (!shrineUnlocked(poi)) continue;
      const x = poi.pos[0], z = poi.pos[1];
      const dx = x - pp.x, dz = z - pp.z;
      if (dx * dx + dz * dz > R2) continue;
      const mx = sx(x), my = sy(z);
      ctx.fillStyle = '#3a2c18';
      ctx.fillRect(mx - 2.4, my + 1.6, 4.8, 2);
      ctx.fillStyle = '#e8a03a';
      ctx.beginPath();
      ctx.moveTo(mx, my - 4.4);
      ctx.quadraticCurveTo(mx + 2.8, my - 0.5, mx, my + 2);
      ctx.quadraticCurveTo(mx - 2.8, my - 0.5, mx, my - 4.4);
      ctx.fill();
    }

    // entities
    const list = Game.entities?.list;
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e.alive || e === pe) continue;
        const epos = e.object3D?.position;
        if (!epos) continue;
        const dx = epos.x - pp.x, dz = epos.z - pp.z;
        if (dx * dx + dz * dz > R2) continue;
        if (e.kind === 'enemy') {
          const aggro = !!(e.aggro || e.target || e.threatTarget || e.state === 'chase' || e.state === 'attack');
          ctx.fillStyle = aggro ? '#ff5240' : '#9c2b22';
          ctx.beginPath();
          ctx.arc(sx(epos.x), sy(epos.z), aggro ? 2.6 : 2.1, 0, Math.PI * 2);
          ctx.fill();
        } else if (e.kind === 'npc') {
          ctx.fillStyle = '#c8a24a';
          ctx.beginPath();
          ctx.arc(sx(epos.x), sy(epos.z), 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // quest markers (gold diamonds, clamped to the rim when out of range)
    let markers = null;
    try { markers = Game.systems?.quests?.activeMarkers?.() ?? null; } catch { markers = null; }
    if (Array.isArray(markers)) {
      for (let i = 0; i < markers.length; i++) {
        const m = markers[i];
        if (m?.x == null) continue;
        let dx = m.x - pp.x, dz = m.z - pp.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        const rim = MAP_VIEW_R * 0.9;
        let mx, my;
        if (d > rim) {
          mx = c + (dx / d) * rim * scale;
          my = c + (dz / d) * rim * scale;
        } else {
          mx = sx(m.x);
          my = sy(m.z);
        }
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#ecc25e';
        ctx.fillRect(-3, -3, 6, 6);
        ctx.strokeStyle = 'rgba(10,7,4,0.9)';
        ctx.lineWidth = 1;
        ctx.strokeRect(-3, -3, 6, 6);
        ctx.restore();
      }
    }

    // player arrow (rotates; map stays north-up)
    const yaw = pe.object3D.rotation.y;
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(Math.atan2(Math.sin(yaw), -Math.cos(yaw)));
    ctx.fillStyle = '#ecd28a';
    ctx.strokeStyle = 'rgba(10,7,4,0.9)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -6.2);
    ctx.lineTo(4.4, 5);
    ctx.lineTo(0, 2.4);
    ctx.lineTo(-4.4, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // inner vignette
    const vg = ctx.createRadialGradient(c, c, c * 0.55, c, c, c);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, MAP_PX, MAP_PX);
    ctx.restore();

    // north marker
    ctx.fillStyle = '#c8a24a';
    ctx.font = '11px Palatino, Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', c, 9);
  }

  // ---------------------------------------------------------------- tracker
  function renderTracker() {
    let info = null;
    try { info = Game.systems?.quests?.trackerInfo?.() ?? null; } catch { info = null; }
    if (!Array.isArray(info) || info.length === 0) {
      if (el.tracker.childNodes.length) el.tracker.replaceChildren();
      return;
    }
    const frag = document.createDocumentFragment();
    const max = Math.min(info.length, 3);
    for (let i = 0; i < max; i++) {
      const q = info[i];
      const box = document.createElement('div');
      box.className = 'hud-quest';
      const name = document.createElement('div');
      name.className = 'hud-quest-name';
      name.textContent = q.name ?? q.qid ?? 'Quest';
      box.appendChild(name);
      const obj = document.createElement('div');
      obj.className = 'hud-quest-obj';
      obj.textContent = q.objective ?? '';
      if (q.need != null && q.need > 0) {
        const b = document.createElement('b');
        b.textContent = '  ' + (q.have ?? 0) + ' / ' + q.need;
        obj.appendChild(b);
      }
      box.appendChild(obj);
      frag.appendChild(box);
    }
    el.tracker.replaceChildren(frag);
  }

  // ----------------------------------------------------------------- toasts
  function pushToast(opts) {
    if (toastsLive.length >= 4) {
      if (toastsWait.length < 8) toastsWait.push(opts);
      return;
    }
    const t = document.createElement('div');
    t.className = 'hud-toast' + (opts.type && opts.type !== 'info' ? ' ' + opts.type : '');
    if (opts.icon) t.appendChild(opts.icon);
    const span = document.createElement('span');
    span.textContent = opts.text;
    if (opts.color) span.style.color = opts.color;
    t.appendChild(span);
    el.toasts.appendChild(t);
    toastsLive.push({ el: t, expire: performance.now() + 3200, out: false });
  }

  function updateToasts() {
    const now = performance.now();
    for (let i = toastsLive.length - 1; i >= 0; i--) {
      const t = toastsLive[i];
      if (!t.out && now >= t.expire) {
        t.out = true;
        t.el.classList.add('out');
      } else if (t.out && now >= t.expire + 380) {
        t.el.remove();
        toastsLive.splice(i, 1);
      }
    }
    while (toastsWait.length && toastsLive.length < 4) pushToast(toastsWait.shift());
  }

  function clearToasts() {
    for (const t of toastsLive) t.el.remove();
    toastsLive.length = 0;
    toastsWait.length = 0;
  }

  // --------------------------------------------------------- damage numbers
  function spawnDamage(p) {
    if (!state()?.settings?.showDamageNumbers) return;
    if (!p || !(p.amount > 0)) return;
    const d = dmgPool[dmgIdx];
    dmgIdx = (dmgIdx + 1) % DMG_POOL;
    const pt = p.point;
    if (pt && pt.x != null) {
      d.v.set(pt.x, pt.y ?? 1, pt.z);
    } else {
      const tp = p.target?.object3D?.position;
      if (!tp) return;
      d.v.set(tp.x, tp.y + (p.target.radius ?? 0.45) * 2.2, tp.z);
    }
    const taken = p.target === Game.player?.entity || p.target?.kind === 'player';
    d.el.className = 'hud-dmg-n' + (p.crit ? ' crit' : '') + (taken ? ' taken' : '');
    d.el.textContent = String(Math.max(1, Math.round(p.amount)));
    d.age = 0;
    d.dur = p.crit ? 1.05 : 0.85;
    d.ox = (Math.random() - 0.5) * 34;
    d.rise = 36 + Math.random() * 16;
    d.active = true;
    d.el.style.visibility = 'visible';
  }

  function updateDamage(dt) {
    for (let i = 0; i < DMG_POOL; i++) {
      const d = dmgPool[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.dur) {
        d.active = false;
        d.el.style.visibility = 'hidden';
        continue;
      }
      const pr = project(d.v.x, d.v.y, d.v.z);
      if (!pr.vis) {
        d.el.style.visibility = 'hidden';
        continue;
      }
      d.el.style.visibility = 'visible';
      const k = d.age / d.dur;
      const ease = 1 - (1 - k) * (1 - k);
      d.el.style.transform =
        'translate(-50%, -100%) translate(' + (pr.x + d.ox * k).toFixed(1) + 'px,' +
        (pr.y - ease * d.rise).toFixed(1) + 'px)';
      d.el.style.opacity = String(1 - k * k);
    }
  }

  function clearDamage() {
    for (const d of dmgPool) {
      if (d.active) {
        d.active = false;
        d.el.style.visibility = 'hidden';
      }
    }
  }

  // --------------------------------------------------------------- boss bar
  function engageBoss(p) {
    if (!p?.entity) return;
    boss = p.entity;
    bossFrac = -1;
    el.bossName.textContent = p.name ?? boss.name ?? 'Unknown Horror';
    // phase ticks from enemy data
    for (const tick of el.bossFrame.querySelectorAll('.hud-boss-tick')) tick.remove();
    const phases = Game.data?.ENEMIES?.[boss.enemyType]?.phases;
    if (Array.isArray(phases)) {
      for (const ph of phases) {
        if (!(ph?.at > 0) || ph.at >= 1) continue;
        const tick = document.createElement('div');
        tick.className = 'hud-boss-tick';
        tick.style.left = (ph.at * 100).toFixed(1) + '%';
        el.bossFrame.appendChild(tick);
      }
    }
    el.boss.classList.add('show');
  }

  function hideBoss() {
    boss = null;
    el.boss.classList.remove('show', 'phasing');
  }

  function updateBoss() {
    if (!boss) return;
    if (!boss.alive) { hideBoss(); return; }
    const frac = clamp((boss.hp ?? 0) / Math.max(1, boss.maxHp ?? 1), 0, 1);
    if (Math.abs(frac - bossFrac) > 0.003) {
      bossFrac = frac;
      el.bossFill.style.width = (frac * 100).toFixed(1) + '%';
    }
  }

  // ------------------------------------------------------ crosshair/lock-on
  function updateLock(mode) {
    const playing = mode === MODES.PLAYING;
    const crossOn = playing && !!Game.input?.pointerLocked;
    if (crossOn !== el.cross.classList.contains('show')) el.cross.classList.toggle('show', crossOn);

    const lt = playing ? Game.player?.lockTarget : null;
    if (lt?.alive && lt.object3D) {
      const tp = lt.object3D.position;
      const pr = project(tp.x, tp.y + Math.min(1.1, (lt.radius ?? 0.4) * 2.4), tp.z);
      if (pr.vis) {
        if (!lockShown) {
          lockShown = true;
          el.lock.classList.add('show');
        }
        el.lock.style.transform =
          'translate(' + (pr.x - 23).toFixed(1) + 'px,' + (pr.y - 23).toFixed(1) + 'px)';
        return;
      }
    }
    if (lockShown) {
      lockShown = false;
      el.lock.classList.remove('show');
    }
  }

  // ------------------------------------------------------------ region banner
  function showBanner(p) {
    if (!p?.name) return;
    el.bannerName.textContent = p.name;
    const blurb = Game.data?.LORE?.regions?.[p.regionId]?.blurb;
    if (blurb) {
      const stop = blurb.indexOf('. ');
      el.bannerBlurb.textContent = stop > 0 ? blurb.slice(0, stop + 1) : blurb;
    } else {
      el.bannerBlurb.textContent = '';
    }
    restartAnim(el.banner, 'show');
  }

  // ---------------------------------------------------------------- refresh
  function refreshAll(snap) {
    refreshGold();
    refreshPotions();
    renderTracker();
    updateVitals(0.016, snap);
    updateAbilities();
    el.interact.classList.remove('show');
    el.banner.classList.remove('show');
    hideBoss();
    clearDamage();
    clearToasts();
  }

  // -------------------------------------------------------------- main tick
  function onTick(p) {
    const dt = p?.dt ?? 0.016;
    const mode = state()?.mode;
    const visible = mode === MODES.PLAYING || mode === MODES.DIALOGUE;
    if (visible !== shown) {
      shown = visible;
      root.classList.toggle('hidden', !visible);
    }
    if (!visible) return;

    updateVitals(dt, false);
    updateToasts();
    updateDamage(dt);

    tAbil += dt; tMap += dt; tBoss += dt; tLock += dt; tPot += dt;
    if (tAbil >= 0.1) { tAbil = 0; updateAbilities(); }
    if (tLock >= 0.1) { tLock = 0; updateLock(mode); }
    if (tBoss >= 0.1) { tBoss = 0; updateBoss(); }
    if (tMap >= 0.2) { tMap = 0; drawMinimap(); }
    if (tPot >= 0.5) { tPot = 0; refreshPotions(); refreshGold(); }
  }

  // ------------------------------------------------------------------ wiring
  function wireEvents() {
    bus.on(EVT.TICK, onTick);

    bus.on(EVT.MODE_CHANGED, (p) => {
      root.classList.toggle('in-dialogue', p?.mode === MODES.DIALOGUE);
      if (p?.mode === MODES.TITLE) refreshAll(true);
    });

    bus.on(EVT.GAME_STARTED, () => refreshAll(true));
    bus.on(EVT.GAME_LOADED, () => refreshAll(true));
    bus.on(EVT.PLAYER_RESPAWN, () => { clearDamage(); hideBoss(); });

    // toasts
    bus.on(EVT.NOTIFY, (p) => {
      if (p?.text) pushToast({ text: p.text, type: p.type ?? 'info' });
    });
    bus.on(EVT.ITEM_PICKED, (p) => {
      if (!p?.id) return;
      const item = Game.data?.ITEMS?.[p.id];
      const count = p.count ?? 1;
      pushToast({
        text: (p.name ?? item?.name ?? p.id) + (count > 1 ? ' ×' + count : ''),
        type: 'item',
        color: tierColor(p.tier ?? item?.tier ?? 'common'),
        icon: item?.icon ? buildIcon(item.icon, 24) : null,
      });
      refreshPotions();
    });
    bus.on(EVT.LEVEL_UP, (p) => pushToast({ text: 'Level ' + (p?.level ?? '?') + ' reached', type: 'levelup' }));
    bus.on(EVT.QUEST_STARTED, (p) => { pushToast({ text: 'New quest — ' + (p?.name ?? ''), type: 'quest' }); renderTracker(); });
    bus.on(EVT.QUEST_ADVANCED, (p) => {
      if (p?.objective) pushToast({ text: p.objective, type: 'quest' });
      renderTracker();
    });
    bus.on(EVT.QUEST_COMPLETED, (p) => { pushToast({ text: 'Quest complete — ' + (p?.name ?? ''), type: 'quest' }); renderTracker(); });
    bus.on(EVT.OBJECTIVE_PROGRESS, renderTracker);
    bus.on(EVT.SHRINE_UNLOCKED, (p) => {
      if (p?.name) pushToast({ text: p.name + ' kindled — fast travel unlocked', type: 'quest' });
    });

    // combat
    bus.on(EVT.ABILITY_USED, (p) => {
      if (!p?.id) return;
      if (p.source && Game.player?.entity && p.source !== Game.player.entity) return;
      for (let i = 0; i < 4; i++) {
        if (slots[i].id === p.id) {
          restartAnim(slots[i].root, 'flash');
          break;
        }
      }
      updateAbilities(); // cooldown sweep starts immediately, not at next throttle tick
    });
    bus.on(EVT.DAMAGE_DEALT, spawnDamage);
    bus.on(EVT.BOSS_ENGAGED, engageBoss);
    bus.on(EVT.BOSS_PHASE, (p) => {
      if (boss && p?.entity === boss) restartAnim(el.boss, 'phasing');
    });
    bus.on(EVT.BOSS_DEFEATED, (p) => { if (!boss || p?.entity === boss) hideBoss(); });
    bus.on(EVT.ENTITY_DIED, (p) => { if (boss && p?.entity === boss) hideBoss(); });
    bus.on(EVT.PLAYER_DIED, () => hideBoss());

    // world / interaction
    bus.on(EVT.REGION_ENTERED, showBanner);
    bus.on(EVT.INTERACT_FOCUS, (p) => {
      if (p?.label) {
        el.interactKey.textContent = p.key ?? 'E';
        el.interactLabel.textContent = p.label;
        el.interact.classList.add('show');
      } else {
        el.interact.classList.remove('show');
      }
    });

    // economy
    bus.on(EVT.GOLD_CHANGED, (p) => {
      const g = p?.gold ?? playerData()?.gold ?? 0;
      if (g !== goldShown) {
        goldShown = g;
        el.goldNum.textContent = String(g);
      }
    });
    bus.on(EVT.ITEM_USED, () => refreshPotions());

    // save tick
    bus.on(EVT.SAVE_DONE, () => restartAnim(el.saved, 'show'));
  }

  // -------------------------------------------------------------- module api
  return {
    name: 'hud',

    init() {
      injectStyles();
      buildDom();
      buildUnderlay();
      wireEvents();
      refreshGold();
      refreshPotions();
    },

    // small public surface for siblings (menus may want a toast while hud hidden, etc.)
    toast(text, type = 'info') { pushToast({ text, type }); },
    rebuildMinimap() { buildUnderlay(); },
  };
}
