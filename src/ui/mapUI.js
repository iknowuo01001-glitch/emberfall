// ui/mapUI.js — full-screen parchment world map: background terrain bake, markers, fast travel
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';
import { yieldMacro } from '../core/utils.js';
import { WORLD } from '../data/worldLayout.js';

const CANVAS = 768;
const SAMPLES = 384;
const CELL = CANVAS / SAMPLES;
const WORLD_SIZE = 1600;
const HALF = WORLD_SIZE / 2;
const BAKE_BUDGET_MS = 7;
const OVERLAY_PERIOD = 0.25;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const hash2 = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
};
const toMap = (w) => ((w + HALF) / WORLD_SIZE) * CANVAS;

function esc(s) {
  return String(s ?? '').replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c]));
}

export function createMapUI(Game) {
  let root = null, canvas = null, ctx = null;
  let baseCv = null, baseCtx = null, rowImg = null;
  let heights = null, waterF = null;
  let bakeRow = 0, baked = false, baking = false, bakeFailed = false;
  let visible = false;
  let overlayAcc = OVERLAY_PERIOD;
  let bakeCap = null, timeEl = null, tipEl = null, confirmEl = null, confirmName = null;
  let hoverPoi = null, pendingPoi = null, confirmOpen = false;
  const shrineHits = [];

  const sfx = (name) => bus.emit(EVT.SFX, { name });
  const notify = (text, type = 'info') => bus.emit(EVT.NOTIFY, { text, type });
  const world = () => Game.data?.WORLD || Game.world?.layout || WORLD;
  const player = () => Game.state?.player ?? {};

  function regionCenter(id, fx, fz) {
    const r = (world().regions ?? []).find((q) => q.id === id);
    return (r && Array.isArray(r.center)) ? r.center : [fx, fz];
  }

  function inCombat() {
    try { return !!Game.combat?.playerInCombat?.(); } catch { return false; }
  }

  function shrineUnlocked(poi) {
    if (poi.unlocked) return true;
    try { if (Game.world?.structures?.isShrineUnlocked?.(poi.id)) return true; } catch { /* optional */ }
    const flags = player().flags || {};
    const suffix = poi.id.startsWith('poi_shrine_') ? poi.id.slice('poi_shrine_'.length) : poi.id;
    return !!(flags['fl_shrine_' + poi.id] || flags['fl_shrine_' + suffix] || flags['fl_' + poi.id] || flags[poi.id]);
  }

  function startBake() {
    if (baked || baking) return;
    const terrain = Game.world?.terrain;
    if (!terrain?.getHeight || !terrain?.getBiome) return;

    baking = true;
    bakeFailed = false;
    bakeRow = 0;
    baseCv = document.createElement('canvas');
    baseCv.width = CANVAS;
    baseCv.height = CANVAS;
    baseCtx = baseCv.getContext('2d');
    if (!baseCtx) {
      baking = false;
      bakeFailed = true;
      return;
    }
    baseCtx.fillStyle = '#cfc4a4';
    baseCtx.fillRect(0, 0, CANVAS, CANVAS);
    rowImg = baseCtx.createImageData(CANVAS, CELL);
    heights = new Float32Array(SAMPLES * SAMPLES);
    waterF = new Uint8Array(SAMPLES * SAMPLES);
    updateBakeCaption();
    void runBake();
  }

  function updateBakeCaption() {
    if (!bakeCap) return;
    if (baked) {
      bakeCap.style.display = 'none';
      return;
    }
    bakeCap.style.display = visible || baking ? 'block' : 'none';
    if (bakeFailed) bakeCap.textContent = 'The map could not be inked.';
    else {
      const pct = Math.min(100, Math.round((bakeRow / SAMPLES) * 100));
      bakeCap.textContent = `The cartographer inks the land… ${pct}%`;
    }
  }

  let _r = 0, _g = 0, _b = 0;
  function mixTo(cr, cg, cb, t) {
    if (t <= 0) return;
    if (t > 1) t = 1;
    _r += (cr - _r) * t;
    _g += (cg - _g) * t;
    _b += (cb - _b) * t;
  }

  function bakeOneRow(j) {
    const terrain = Game.world.terrain;
    const getH = terrain.getHeight;
    const getB = terrain.getBiome;
    const [LX, LZ] = regionCenter('lake', 430, 80);
    const [MX, MZ] = regionCenter('mirefen', 390, -470);
    const step = WORLD_SIZE / SAMPLES;
    const wz = -HALF + (j + 0.5) * step;
    const row = j * SAMPLES;
    const data = rowImg.data;

    for (let i = 0; i < SAMPLES; i++) {
      const wx = -HALF + (i + 0.5) * step;
      const h = getH(wx, wz);
      heights[row + i] = h;

      let water = false;
      if (h < -0.045) {
        let dx = wx - LX, dz = wz - LZ;
        if (dx * dx + dz * dz < 300 * 300) water = true;
        else {
          dx = wx - MX; dz = wz - MZ;
          water = dx * dx + dz * dz < 330 * 330;
        }
      }
      waterF[row + i] = water ? 1 : 0;

      const bw = getB(wx, wz).weights;
      const wMeadow = bw.meadow, wForest = bw.darkforest, wMarsh = bw.marsh;
      const wHigh = bw.highlands, wRuins = bw.ruins, wCrypt = bw.crypt;

      if (water) {
        const t = clamp(-h / 6, 0, 1);
        _r = 90 + (66 - 90) * t;
        _g = 122 + (94 - 122) * t;
        _b = 140 + (110 - 140) * t;
        if (hash2(i * 3.1, j * 3.1) > 0.94) mixTo(140, 168, 182, 0.35);
      } else {
        _r = 216; _g = 205; _b = 180;
        mixTo(199, 193, 156, wMeadow * 0.28);
        mixTo(150, 148, 112, wForest * 0.48);
        mixTo(172, 165, 120, wMarsh * 0.42);
        mixTo(160, 152, 130, wRuins * 0.45);
        mixTo(150, 144, 140, wCrypt * 0.55);
        mixTo(170, 162, 142, wHigh * smooth(6, 26, h) * 0.55);

        const st = hash2(i, j);
        if (wForest > 0.08 && st < 0.30 * wForest) mixTo(88, 94, 64, 0.8);
        else if (wMarsh > 0.08 && st < 0.24 * wMarsh) mixTo(110, 109, 72, 0.75);

        const bandGate = Math.max(wHigh, smooth(16, 32, h));
        if (bandGate > 0.04) {
          const band = Math.floor(h / 8);
          const bandL = i > 0 ? Math.floor(heights[row + i - 1] / 8) : band;
          const bandU = j > 0 ? Math.floor(heights[row - SAMPLES + i] / 8) : band;
          if (band !== bandL || band !== bandU) mixTo(104, 88, 60, 0.55 * bandGate);
        }
        mixTo(236, 236, 232, smooth(62, 75, h));

        const wL = i > 0 ? waterF[row + i - 1] : 0;
        const wU = j > 0 ? waterF[row - SAMPLES + i] : 0;
        if (wL || wU) mixTo(94, 76, 52, 0.55);

        const hL = i > 0 ? heights[row + i - 1] : h;
        const hU = j > 0 ? heights[row - SAMPLES + i] : h;
        const shade = clamp((hL - h) * 0.035 + (hU - h) * 0.035, -0.16, 0.16);
        const tone = (1 + shade) * (1 - 0.10 * clamp(h / 85, 0, 1));
        _r *= tone; _g *= tone; _b *= tone;
      }

      const grain = 0.965 + 0.06 * hash2(i * 1.7 + 13, j * 1.7 - 7);
      _r = clamp(_r * grain, 0, 255);
      _g = clamp(_g * grain, 0, 255);
      _b = clamp(_b * grain, 0, 255);

      for (let py = 0; py < CELL; py++) {
        let k = (py * CANVAS + i * CELL) * 4;
        for (let px = 0; px < CELL; px++, k += 4) {
          data[k] = _r; data[k + 1] = _g; data[k + 2] = _b; data[k + 3] = 255;
        }
      }
    }
    baseCtx.putImageData(rowImg, 0, j * CELL);
  }

  async function runBake() {
    try {
      while (baking && bakeRow < SAMPLES) {
        const t0 = performance.now();
        do {
          bakeOneRow(bakeRow++);
        } while (bakeRow < SAMPLES && performance.now() - t0 < BAKE_BUDGET_MS);

        updateBakeCaption();
        if (visible) refreshOverlay();

        // MessageChannel-based yielding is not tied to requestAnimationFrame, so
        // cartography still completes in throttled preview/background tabs.
        if (bakeRow < SAMPLES) await yieldMacro();
      }
      if (baking && bakeRow >= SAMPLES) finishBake();
    } catch (err) {
      console.error('[mapUI] cartography bake failed:', err);
      baking = false;
      bakeFailed = true;
      heights = null;
      waterF = null;
      rowImg = null;
      updateBakeCaption();
    }
  }

  function finishBake() {
    baking = false;
    baked = true;
    heights = null;
    waterF = null;
    rowImg = null;
    drawRoads(baseCtx);
    drawBakedIcons(baseCtx);
    drawCompass(baseCtx);
    drawFrame(baseCtx);
    updateBakeCaption();
    if (visible) refreshOverlay();
  }

  function drawRoads(g) {
    g.save();
    g.strokeStyle = 'rgba(96,66,40,0.9)';
    g.lineWidth = 2.4;
    g.lineCap = 'round';
    g.setLineDash([4, 6]);
    for (const rd of world().roads ?? []) {
      const pts = rd.pts ?? [];
      if (pts.length < 2) continue;
      g.beginPath();
      g.moveTo(toMap(pts[0][0]), toMap(pts[0][1]));
      for (let i = 1; i < pts.length; i++) g.lineTo(toMap(pts[i][0]), toMap(pts[i][1]));
      g.stroke();
    }
    g.restore();
  }

  function inkStyle(g) {
    g.fillStyle = 'rgba(56,42,24,0.95)';
    g.strokeStyle = 'rgba(56,42,24,0.95)';
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
  }

  function drawHouse(g, x, y, s) {
    g.beginPath();
    g.moveTo(x - 4 * s, y);
    g.lineTo(x, y - 4.4 * s);
    g.lineTo(x + 4 * s, y);
    g.closePath();
    g.fill();
    g.fillRect(x - 3 * s, y, 6 * s, 4 * s);
  }

  function drawTower(g, x, y, s) {
    g.fillRect(x - 3.4 * s, y - 7 * s, 6.8 * s, 10 * s);
    g.fillRect(x - 4.6 * s, y - 9 * s, 2.6 * s, 2.6 * s);
    g.fillRect(x - 1.3 * s, y - 9 * s, 2.6 * s, 2.6 * s);
    g.fillRect(x + 2 * s, y - 9 * s, 2.6 * s, 2.6 * s);
  }

  function drawArch(g, x, y, s) {
    g.beginPath();
    g.moveTo(x - 4 * s, y + 3 * s);
    g.lineTo(x - 4 * s, y - s);
    g.arc(x, y - s, 4 * s, Math.PI, 0);
    g.lineTo(x + 4 * s, y + 3 * s);
    g.closePath();
    g.fill();
  }

  function drawBakedIcons(g) {
    g.save();
    inkStyle(g);
    const [vx, vz] = regionCenter('village', 0, 0);
    const cx = toMap(vx), cy = toMap(vz);
    drawHouse(g, cx - 8, cy + 2, 1);
    drawHouse(g, cx + 7, cy + 4, 1.25);
    drawHouse(g, cx, cy - 6, 1);
    const [kx, kz] = regionCenter('keep', -560, -570);
    drawTower(g, toMap(kx), toMap(kz), 1.25);
    const [hx, hz] = regionCenter('crypt', 660, 660);
    drawArch(g, toMap(hx), toMap(hz), 1.15);
    g.restore();
  }

  function drawCompass(g) {
    const x = CANVAS - 54, y = 60;
    g.save();
    g.strokeStyle = 'rgba(74,59,34,0.85)';
    g.fillStyle = 'rgba(74,59,34,0.85)';
    g.lineWidth = 1.4;
    g.beginPath(); g.arc(x, y, 17, 0, Math.PI * 2); g.stroke();
    g.beginPath();
    g.moveTo(x, y - 14); g.lineTo(x + 4.4, y + 7); g.lineTo(x, y + 3); g.lineTo(x - 4.4, y + 7);
    g.closePath(); g.fill();
    g.font = 'small-caps 600 13px Palatino, Georgia, serif';
    g.textAlign = 'center';
    g.fillText('N', x, y - 22);
    g.restore();
  }

  function drawFrame(g) {
    g.save();
    const grd = g.createRadialGradient(CANVAS / 2, CANVAS / 2, CANVAS * 0.42, CANVAS / 2, CANVAS / 2, CANVAS * 0.72);
    grd.addColorStop(0, 'rgba(60,45,25,0)');
    grd.addColorStop(1, 'rgba(46,33,17,0.32)');
    g.fillStyle = grd;
    g.fillRect(0, 0, CANVAS, CANVAS);
    g.strokeStyle = 'rgba(74,59,34,0.9)';
    g.lineWidth = 2;
    g.strokeRect(5, 5, CANVAS - 10, CANVAS - 10);
    g.lineWidth = 1;
    g.strokeRect(10, 10, CANVAS - 20, CANVAS - 20);
    g.restore();
  }

  function drawFlame(g, x, y) {
    g.save();
    g.translate(x, y);
    g.fillStyle = 'rgba(232,160,60,0.28)';
    g.beginPath(); g.arc(0, -3, 10, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(56,42,24,0.9)';
    g.fillRect(-4, 3, 8, 3);
    g.beginPath();
    g.moveTo(0, -12);
    g.quadraticCurveTo(5.4, -4, 3.6, 0.6);
    g.quadraticCurveTo(2.4, 3.4, 0, 4);
    g.quadraticCurveTo(-2.4, 3.4, -3.6, 0.6);
    g.quadraticCurveTo(-5.4, -4, 0, -12);
    g.closePath();
    g.fillStyle = '#d97a2b'; g.fill();
    g.strokeStyle = 'rgba(56,42,24,0.9)'; g.lineWidth = 1.2; g.stroke();
    g.restore();
  }

  function drawDiamond(g, x, y) {
    g.save(); g.translate(x, y); g.beginPath();
    g.moveTo(0, -7); g.lineTo(5.4, 0); g.lineTo(0, 7); g.lineTo(-5.4, 0); g.closePath();
    g.fillStyle = '#c8a24a'; g.fill();
    g.strokeStyle = 'rgba(40,28,12,0.95)'; g.lineWidth = 1.6; g.stroke(); g.restore();
  }

  function drawPlayerArrow(g, x, y, ang) {
    g.save(); g.translate(x, y); g.rotate(ang); g.beginPath();
    g.moveTo(0, -10); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath();
    g.fillStyle = '#e8c06a'; g.fill();
    g.strokeStyle = 'rgba(30,20,8,0.95)'; g.lineWidth = 1.8; g.stroke(); g.restore();
  }

  function refreshOverlay() {
    if (!ctx || !baseCv) return;
    ctx.clearRect(0, 0, CANVAS, CANVAS);
    ctx.drawImage(baseCv, 0, 0);

    const discovered = player().discovered ?? [];
    ctx.save();
    ctx.textAlign = 'center';
    for (const rg of world().regions ?? []) {
      let [x, z] = rg.center ?? [0, 0];
      if (rg.id === 'meadows') { x = 150; z = 295; }
      let my = toMap(z);
      if (rg.id === 'village' || rg.id === 'keep' || rg.id === 'crypt') my += 22;
      const known = discovered.includes(rg.id);
      ctx.font = `small-caps 600 ${rg.id === 'meadows' ? 13 : 15}px Palatino, Georgia, serif`;
      ctx.strokeStyle = 'rgba(216,205,180,0.55)';
      ctx.lineWidth = 3;
      ctx.fillStyle = known ? 'rgba(52,40,22,0.95)' : 'rgba(52,40,22,0.38)';
      const label = known ? (rg.name ?? rg.id) : '???';
      ctx.strokeText(label, toMap(x), my);
      ctx.fillText(label, toMap(x), my);
    }
    ctx.restore();

    shrineHits.length = 0;
    for (const poi of world().pois ?? []) {
      if (poi.type !== 'shrine' || !Array.isArray(poi.pos) || !shrineUnlocked(poi)) continue;
      const x = toMap(poi.pos[0]), y = toMap(poi.pos[1]);
      drawFlame(ctx, x, y);
      shrineHits.push({ x, y, poi });
    }

    let markers = null;
    try { markers = Game.systems?.quests?.activeMarkers?.(); } catch { markers = null; }
    if (Array.isArray(markers)) {
      for (const m of markers) {
        if (Number.isFinite(m?.x) && Number.isFinite(m?.z)) drawDiamond(ctx, toMap(m.x), toMap(m.z));
      }
    }

    const pe = Game.entities?.player;
    let px = null, pz = null, yaw = 0;
    if (pe?.object3D) {
      px = pe.object3D.position.x; pz = pe.object3D.position.z; yaw = pe.object3D.rotation?.y ?? 0;
    } else if (Array.isArray(player().pos)) {
      px = player().pos[0]; pz = player().pos[2]; yaw = player().rotY ?? 0;
    }
    if (px != null) drawPlayerArrow(ctx, toMap(px), toMap(pz), Math.PI - yaw);

    if (timeEl) {
      const tm = Game.state?.time;
      if (tm) {
        const hh = String(Math.floor(tm.hour ?? 0)).padStart(2, '0');
        const mm = String(Math.floor(((tm.hour ?? 0) % 1) * 60)).padStart(2, '0');
        timeEl.textContent = `Day ${tm.day ?? 1} · ${hh}:${mm}`;
      }
    }
  }

  function hitShrine(sx, sy) {
    for (const h of shrineHits) {
      const dx = sx - h.x, dy = sy - h.y;
      if (dx * dx + dy * dy < 14 * 14) return h.poi;
    }
    return null;
  }

  function openConfirm(poi) {
    pendingPoi = poi;
    confirmOpen = true;
    if (confirmName) confirmName.textContent = poi.name ?? 'the shrine';
    if (confirmEl) confirmEl.style.display = 'flex';
    sfx('ui_open');
  }

  function closeConfirm(playSfx = true) {
    confirmOpen = false;
    pendingPoi = null;
    if (confirmEl) confirmEl.style.display = 'none';
    if (playSfx) sfx('ui_click');
  }

  function doTravel() {
    const poi = pendingPoi;
    closeConfirm(false);
    if (!poi || !Array.isArray(poi.pos)) return;
    if (inCombat()) {
      notify('You cannot fast travel while in combat.', 'warning');
      sfx('ui_close');
      return;
    }
    const x = poi.pos[0] + 1.6, z = poi.pos[1] + 1.6;
    closeUI();
    if (typeof Game.player?.teleportTo === 'function') {
      Game.player.teleportTo(x, z, { sfx: 'shrine' });
    } else {
      const e = Game.entities?.player;
      if (e?.object3D) {
        const y = Game.world?.terrain?.getHeight?.(x, z) ?? 0;
        e.object3D.position.set(x, y, z);
        sfx('shrine');
      }
    }
    notify(`You travel to ${poi.name ?? 'the shrine'}.`, 'info');
  }

  function canvasPoint(e) {
    const r = canvas.getBoundingClientRect();
    return [
      (e.clientX - r.left) * (CANVAS / Math.max(1, r.width)),
      (e.clientY - r.top) * (CANVAS / Math.max(1, r.height)),
    ];
  }

  function setHover(poi, e) {
    if (poi !== hoverPoi) {
      hoverPoi = poi;
      canvas.style.cursor = poi ? 'pointer' : 'default';
      if (tipEl) {
        if (poi) {
          tipEl.innerHTML = `<b>${esc(poi.name ?? 'Shrine')}</b><span>Fast travel</span>`;
          tipEl.style.display = 'block';
          sfx('ui_hover');
        } else tipEl.style.display = 'none';
      }
    }
    if (poi && tipEl && e) {
      const rr = root.getBoundingClientRect();
      tipEl.style.left = `${Math.round(e.clientX - rr.left + 16)}px`;
      tipEl.style.top = `${Math.round(e.clientY - rr.top + 12)}px`;
    }
  }

  function onCanvasMove(e) {
    if (!baked || confirmOpen) { setHover(null, e); return; }
    const [sx, sy] = canvasPoint(e);
    setHover(hitShrine(sx, sy), e);
  }

  function onCanvasClick(e) {
    if (!baked || confirmOpen) return;
    const [sx, sy] = canvasPoint(e);
    const poi = hitShrine(sx, sy);
    if (!poi) return;
    if (inCombat()) {
      notify('You cannot fast travel while in combat.', 'warning');
      sfx('ui_close');
      return;
    }
    openConfirm(poi);
  }

  function injectStyle() {
    const css = `
#ef-map{position:fixed;inset:0;display:none;align-items:center;justify-content:center;z-index:60;background:radial-gradient(ellipse at 50% 42%,rgba(20,14,8,.66) 0%,rgba(4,3,2,.88) 80%);font-family:Palatino,'Palatino Linotype','Book Antiqua',Georgia,serif;color:var(--parchment,#d8cdb4)}
#ef-map .mp-panel{position:relative;background:var(--panel,rgba(14,11,8,.92));border:1px solid var(--panel-border,#4a3b22);box-shadow:0 24px 70px rgba(0,0,0,.78),inset 0 0 90px rgba(0,0,0,.55);padding:14px 18px 12px;max-width:96vw;max-height:96vh;display:flex;flex-direction:column}
#ef-map .mp-head{display:flex;align-items:baseline;gap:16px;border-bottom:1px solid var(--panel-border,#4a3b22);padding-bottom:8px;margin-bottom:12px}
#ef-map .ef-title{font-variant:small-caps;letter-spacing:.22em;color:var(--gold,#c8a24a);font-size:20px}
#ef-map .mp-time{font-size:12.5px;color:#a39377;letter-spacing:.1em}
#ef-map .mp-hints{margin-left:auto;display:flex;gap:10px;font-size:11.5px;color:#8d8166}
#ef-map .ef-kbd{display:inline-block;padding:1px 5px;border:1px solid #5d4d2c;border-radius:3px;background:#1d160d;color:var(--gold,#c8a24a);font-size:10.5px}
#ef-map .mp-wrap{position:relative;align-self:center;border:1px solid #2c2212;box-shadow:0 8px 30px rgba(0,0,0,.6)}
#ef-map canvas.mp-canvas{display:block;width:min(74vh,72vw,740px);height:min(74vh,72vw,740px);background:#cfc4a4}
#ef-map .mp-baking{position:absolute;left:0;right:0;bottom:10px;text-align:center;font-style:italic;font-size:12.5px;color:rgba(52,40,22,.78);letter-spacing:.06em;pointer-events:none;display:none}
#ef-map .mp-tip{position:absolute;display:none;z-index:5;pointer-events:none;background:rgba(16,12,7,.96);border:1px solid #4a3b22;padding:6px 10px;font-size:12px}
#ef-map .mp-tip b{display:block;color:#c8a24a} #ef-map .mp-tip span{color:#9c8f74;font-size:10.5px;text-transform:uppercase}
#ef-map .mp-legend{display:flex;gap:22px;justify-content:center;margin-top:10px;font-size:11.5px;color:#9c8f74}
#ef-map .mp-confirm{position:absolute;inset:0;display:none;align-items:center;justify-content:center;z-index:8;background:rgba(6,4,2,.55)}
#ef-map .mp-confirm-box{background:rgba(14,11,8,.97);border:1px solid #4a3b22;padding:20px 26px;text-align:center;max-width:320px}
#ef-map .mp-btns{display:flex;gap:12px;justify-content:center}.ef-btn{font-family:inherit;padding:7px 20px;cursor:pointer;color:#d8cdb4;background:#1d160d;border:1px solid #5d4d2c}.ef-btn.primary{color:#1d1407;background:#c8a24a}
`;
    const st = document.createElement('style');
    st.id = 'ef-map-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  function buildDOM() {
    root = document.createElement('div');
    root.id = 'ef-map';
    root.addEventListener('contextmenu', (e) => e.preventDefault());

    const panel = document.createElement('div');
    panel.className = 'mp-panel ef-panel';
    root.appendChild(panel);

    const head = document.createElement('div');
    head.className = 'mp-head';
    head.innerHTML = `<div class="ef-title">The Known Lands</div><div class="mp-time"></div><div class="mp-hints"><span>Click a lit shrine to travel</span><span><span class="ef-kbd">M</span> <span class="ef-kbd">Esc</span> close</span></div>`;
    panel.appendChild(head);
    timeEl = head.querySelector('.mp-time');

    const wrap = document.createElement('div');
    wrap.className = 'mp-wrap';
    panel.appendChild(wrap);

    canvas = document.createElement('canvas');
    canvas.className = 'mp-canvas';
    canvas.width = CANVAS;
    canvas.height = CANVAS;
    ctx = canvas.getContext('2d');
    wrap.appendChild(canvas);
    canvas.addEventListener('mousemove', onCanvasMove);
    canvas.addEventListener('mouseleave', () => setHover(null, null));
    canvas.addEventListener('click', onCanvasClick);

    bakeCap = document.createElement('div');
    bakeCap.className = 'mp-baking';
    wrap.appendChild(bakeCap);

    tipEl = document.createElement('div');
    tipEl.className = 'mp-tip';
    root.appendChild(tipEl);

    confirmEl = document.createElement('div');
    confirmEl.className = 'mp-confirm';
    confirmEl.innerHTML = `<div class="mp-confirm-box ef-panel"><h3>Fast Travel</h3><p>Travel to <b class="cf-name"></b>?</p><p><i>The road folds beneath the flame.</i></p><div class="mp-btns"><button type="button" class="ef-btn primary cf-go">Travel</button><button type="button" class="ef-btn cf-stay">Stay</button></div></div>`;
    wrap.appendChild(confirmEl);
    confirmName = confirmEl.querySelector('.cf-name');
    confirmEl.querySelector('.cf-go').addEventListener('click', doTravel);
    confirmEl.querySelector('.cf-stay').addEventListener('click', () => closeConfirm());
    confirmEl.addEventListener('click', (e) => { if (e.target === confirmEl) closeConfirm(); });

    const legend = document.createElement('div');
    legend.className = 'mp-legend';
    legend.innerHTML = '<span>You</span><span>Shrine — fast travel</span><span>Quest</span><span>Road</span><span>??? — undiscovered</span>';
    panel.appendChild(legend);

    (document.getElementById('ui-root') || document.body).appendChild(root);
  }

  function show() {
    if (!root || visible) return;
    visible = true;
    root.style.display = 'flex';
    if (!baked && !baking) startBake();
    updateBakeCaption();
    overlayAcc = OVERLAY_PERIOD;
    refreshOverlay();
    sfx('ui_open');
  }

  function hide() {
    if (!root || !visible) return;
    visible = false;
    closeConfirm(false);
    setHover(null, null);
    root.style.display = 'none';
    sfx('ui_close');
  }

  function openUI() {
    const st = Game.state;
    if (!st || st.mode === MODES.MAP) return;
    st.setMode(MODES.MAP);
  }

  function closeUI() {
    const st = Game.state;
    if (st?.mode === MODES.MAP) st.setMode(MODES.PLAYING);
    else hide();
  }

  function onTick(p) {
    const st = Game.state, inp = Game.input;
    if (!st || !inp) return;
    const m = st.mode;
    if (m === MODES.MAP) {
      if (confirmOpen && (inp.pressed('pause') || inp.pressed('map'))) closeConfirm();
      else if (inp.pressed('map') || inp.pressed('pause')) closeUI();
    } else if (m === MODES.PLAYING || m === MODES.INVENTORY || m === MODES.SKILLS || m === MODES.JOURNAL) {
      if (inp.pressed('map')) openUI();
    }

    if (visible) {
      overlayAcc += p?.dt ?? 0.016;
      if (overlayAcc >= OVERLAY_PERIOD) {
        overlayAcc = 0;
        refreshOverlay();
      }
    }
  }

  function kickPrebake() {
    if (!baked && !baking && Game.world?.terrain?.getHeight) startBake();
  }

  return {
    name: 'mapUI',
    init() {
      injectStyle();
      buildDOM();
      bus.on(EVT.MODE_CHANGED, ({ mode }) => { if (mode === MODES.MAP) show(); else hide(); });
      bus.on(EVT.SHRINE_UNLOCKED, () => { if (visible) refreshOverlay(); });
      bus.on(EVT.GAME_LOADED, () => { kickPrebake(); if (visible) refreshOverlay(); });
      bus.on(EVT.GAME_STARTED, kickPrebake);
      bus.on(EVT.TICK, onTick);
    },
    open: openUI,
    close: closeUI,
    isOpen: () => visible,
    isBaked: () => baked,
    refresh: refreshOverlay,
    bakeProgress: () => ({ row: bakeRow, total: SAMPLES, baking, baked, failed: bakeFailed }),
  };
}
