// ui/shopUI.js — merchant screen: stock grid, player sell grid, gold, tooltips, confirms (owner: shop-ui agent)
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';

const SLOT_LABEL = {
  weapon: 'Weapon', head: 'Head', chest: 'Chest', legs: 'Legs',
  trinket: 'Trinket', consumable: 'Consumable', material: 'Material',
};
const WTYPE_LABEL = {
  sword: 'Sword', axe: 'Axe', greatsword: 'Greatsword',
  dagger: 'Dagger', bow: 'Bow', staff: 'Staff',
};
const ATTR_LABEL = { vig: 'VIG', str: 'STR', agi: 'AGI', int: 'INT' };
const CONFIRM_OVER = 100; // gold — purchases above this ask first

export function createShopUI(Game) {
  let root = null, panelTitle = null, panelSub = null, goldEl = null;
  let stockGrid = null, bagGrid = null, tip = null;
  let confirmWrap = null, confirmText = null;

  let visible = false;
  let openedAt = 0;
  let npcId = null;
  let pendingBuy = null;
  let lastGoldShown = -1;

  const iconCache = new Map();

  const sfx = (name) => bus.emit(EVT.SFX, { name });
  const notify = (text, type) => bus.emit(EVT.NOTIFY, { text, type });
  const ITEMS = () => Game.data?.ITEMS || {};
  const BAL = () => Game.data?.BALANCE || {};
  const playerData = () => Game.state?.player;
  const tierColor = (t) => BAL().tierColor?.[t] || '#9aa0a6';
  const sellPriceOf = (def) =>
    Math.max(1, Math.floor((def?.value || 0) * (BAL().sellRate ?? 0.4)));

  // ============================================================ procedural icons
  // Painted once per item/size into a cached canvas. Shared with questUI via api.iconFor.
  function iconFor(def, size = 40) {
    const base = def?.icon?.base || 'gem';
    const hue = def?.icon?.hue ?? 40;
    const key = base + '|' + hue + '|' + size;
    let c = iconCache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    ctx.scale(size / 40, size / 40);
    paintIcon(ctx, base, hue);
    iconCache.set(key, c);
    return c;
  }

  function paintIcon(ctx, base, hue) {
    const h = ((hue % 360) + 360) % 360;
    const main = `hsl(${h},34%,55%)`;
    const dark = `hsl(${h},36%,24%)`;
    const lite = `hsl(${h},46%,78%)`;
    const gold = 'hsl(43,42%,52%)';
    const wood = 'hsl(28,32%,34%)';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const poly = (pts, fill, stroke, w = 1.4) => {
      ctx.beginPath();
      ctx.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = w; ctx.stroke(); }
    };
    const circle = (x, y, r, fill, stroke, w = 1.4) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = w; ctx.stroke(); }
    };
    const line = (x1, y1, x2, y2, col, w = 1.4, alpha = 1) => {
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = col;
      ctx.lineWidth = w;
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    const glow = (c, b) => { ctx.shadowColor = c; ctx.shadowBlur = b; };
    const noglow = () => { ctx.shadowBlur = 0; };
    const rot = (a) => { ctx.translate(20, 20); ctx.rotate(a); ctx.translate(-20, -20); };

    ctx.save();
    switch (base) {
      case 'sword':
        rot(-Math.PI / 4);
        poly([20, 3, 22.2, 7, 22.2, 24.6, 17.8, 24.6, 17.8, 7], lite, dark);
        line(20, 7.5, 20, 24, `hsl(${h},20%,46%)`, 1);
        poly([13, 24.6, 27, 24.6, 27, 27, 13, 27], gold, dark);
        poly([18.6, 27, 21.4, 27, 21.4, 33.4, 18.6, 33.4], wood, dark, 1.1);
        circle(20, 35, 1.8, gold, dark, 1.1);
        break;
      case 'greatsword':
        poly([20, 2, 23.6, 6, 23.2, 25.5, 16.8, 25.5, 16.4, 6], lite, dark);
        line(20, 6, 20, 25, `hsl(${h},20%,46%)`, 1.1);
        poly([10.5, 25.5, 29.5, 25.5, 29.5, 28.2, 10.5, 28.2], gold, dark);
        poly([18.4, 28.2, 21.6, 28.2, 21.6, 35.6, 18.4, 35.6], wood, dark, 1.1);
        circle(20, 37.2, 2, gold, dark, 1.1);
        break;
      case 'dagger':
        rot(-Math.PI / 4);
        poly([20, 9, 21.9, 12, 21.9, 23, 18.1, 23, 18.1, 12], lite, dark);
        poly([15.4, 23, 24.6, 23, 24.6, 25, 15.4, 25], gold, dark, 1.1);
        poly([18.7, 25, 21.3, 25, 21.3, 30.6, 18.7, 30.6], wood, dark, 1);
        circle(20, 31.9, 1.5, gold, dark, 1);
        break;
      case 'axe':
        line(15.5, 35, 24, 8, wood, 2.6);
        ctx.beginPath();
        ctx.moveTo(22.5, 4.5);
        ctx.quadraticCurveTo(33, 8, 31, 19);
        ctx.quadraticCurveTo(26.5, 15.5, 22, 16.5);
        ctx.quadraticCurveTo(20.5, 9.5, 22.5, 4.5);
        ctx.fillStyle = lite; ctx.fill();
        ctx.strokeStyle = dark; ctx.lineWidth = 1.4; ctx.stroke();
        break;
      case 'bow':
        line(15, 5.5, 15, 34.5, lite, 1);
        ctx.beginPath();
        ctx.moveTo(15, 5.5);
        ctx.quadraticCurveTo(33, 20, 15, 34.5);
        ctx.strokeStyle = wood; ctx.lineWidth = 2.6; ctx.stroke();
        line(11.5, 20, 26, 20, `hsl(${h},18%,68%)`, 1.6);
        poly([26, 17.6, 30.5, 20, 26, 22.4], lite, dark, 1);
        break;
      case 'staff':
        line(16.5, 37, 22, 10, wood, 2.6);
        glow(main, 5);
        circle(22.8, 7.8, 3.6, main, dark, 1.2);
        noglow();
        circle(21.6, 6.8, 1.1, lite);
        break;
      case 'helm':
        ctx.beginPath();
        ctx.arc(20, 19, 9.6, Math.PI, 0);
        ctx.lineTo(29.6, 27.5);
        ctx.lineTo(10.4, 27.5);
        ctx.closePath();
        ctx.fillStyle = main; ctx.fill();
        ctx.strokeStyle = dark; ctx.lineWidth = 1.4; ctx.stroke();
        poly([13.2, 20, 26.8, 20, 26.8, 22.6, 13.2, 22.6], '#0c0a08');
        line(20, 9.4, 20, 19, lite, 1.6);
        break;
      case 'chest':
        poly([20, 8.5, 27.5, 11.5, 29, 16.5, 27, 29.5, 23, 33, 17, 33, 13, 29.5, 11, 16.5, 12.5, 11.5], main, dark);
        poly([16.5, 10.5, 23.5, 10.5, 20, 15], dark);
        line(20, 15, 20, 33, dark, 1);
        poly([12.2, 26, 27.8, 26, 27.6, 28.4, 12.4, 28.4], dark);
        break;
      case 'legs':
        poly([13, 7.5, 18.6, 7.5, 18, 21, 18.4, 33, 13.8, 33, 13.2, 21], main, dark);
        poly([27, 7.5, 21.4, 7.5, 22, 21, 21.6, 33, 26.2, 33, 26.8, 21], main, dark);
        line(13.8, 21.5, 18.2, 21.5, dark, 1);
        line(21.8, 21.5, 26.2, 21.5, dark, 1);
        break;
      case 'ring':
        ctx.beginPath();
        ctx.arc(20, 23.5, 7.6, 0, Math.PI * 2);
        ctx.strokeStyle = gold; ctx.lineWidth = 3.2; ctx.stroke();
        glow(main, 5);
        poly([20, 8.5, 23.6, 12.5, 20, 16.5, 16.4, 12.5], main, dark, 1.1);
        noglow();
        circle(18.9, 11.5, 0.8, lite);
        break;
      case 'amulet':
        ctx.beginPath();
        ctx.moveTo(10, 5.5);
        ctx.quadraticCurveTo(20, 19, 30, 5.5);
        ctx.strokeStyle = gold; ctx.lineWidth = 1.6; ctx.stroke();
        glow(main, 5);
        ctx.beginPath();
        ctx.moveTo(20, 18.5);
        ctx.quadraticCurveTo(26.5, 24, 20, 31.5);
        ctx.quadraticCurveTo(13.5, 24, 20, 18.5);
        ctx.fillStyle = main; ctx.fill();
        ctx.strokeStyle = dark; ctx.lineWidth = 1.2; ctx.stroke();
        noglow();
        circle(18.6, 23.5, 1, lite);
        break;
      case 'potion':
        glow(main, 4);
        circle(20, 25.5, 8.6, main, dark, 1.4);
        noglow();
        poly([17.2, 10.5, 22.8, 10.5, 22.8, 18.5, 17.2, 18.5], main, dark, 1.2);
        poly([16.8, 7, 23.2, 7, 23.2, 10.8, 16.8, 10.8], wood, dark, 1.1);
        circle(16.6, 22.5, 1.7, lite);
        break;
      case 'stew': {
        ctx.beginPath();
        ctx.arc(20, 20.5, 11, 0, Math.PI);
        ctx.closePath();
        ctx.fillStyle = 'hsl(25,28%,36%)'; ctx.fill();
        ctx.strokeStyle = dark; ctx.lineWidth = 1.4; ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(20, 20.5, 11, 3.4, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'hsl(25,22%,24%)'; ctx.fill();
        ctx.beginPath();
        ctx.ellipse(20, 20.5, 8.4, 2.3, 0, 0, Math.PI * 2);
        ctx.fillStyle = main; ctx.fill();
        circle(17.5, 20.2, 1, lite);
        circle(22.5, 20.8, 1, lite);
        ctx.globalAlpha = 0.65;
        ctx.strokeStyle = lite; ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(16, 14.5); ctx.quadraticCurveTo(13.5, 11, 16, 7.5);
        ctx.moveTo(24, 14.5); ctx.quadraticCurveTo(26.5, 11, 24, 7.5);
        ctx.stroke();
        ctx.globalAlpha = 1;
        break;
      }
      case 'pelt':
        poly([20, 6.5, 26, 9, 28.5, 15.5, 33, 19, 28, 22, 29.5, 30.5, 23.8, 27.5, 20, 33.5,
          16.2, 27.5, 10.5, 30.5, 12, 22, 7, 19, 11.5, 15.5, 14, 9], main, dark);
        line(20, 11, 20, 28, dark, 1, 0.55);
        line(15.5, 14, 16.5, 25, dark, 0.8, 0.4);
        line(24.5, 14, 23.5, 25, dark, 0.8, 0.4);
        break;
      case 'ore':
        poly([11, 27, 15.5, 16.5, 23, 18.5, 21.5, 29], main, dark);
        poly([21, 28, 26, 15, 32.5, 23.5, 28.5, 30], lite, dark);
        poly([13.5, 30, 18, 25, 23, 30.5], `hsl(${h},30%,38%)`, dark, 1.1);
        line(15.5, 16.5, 17, 27, lite, 0.8, 0.5);
        line(26, 15, 27, 28, dark, 0.8, 0.5);
        break;
      case 'herb':
        ctx.beginPath();
        ctx.moveTo(20, 35.5);
        ctx.quadraticCurveTo(17.5, 26, 20, 17);
        ctx.strokeStyle = 'hsl(110,28%,36%)'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(19, 26); ctx.quadraticCurveTo(12, 24.5, 11, 18.5);
        ctx.quadraticCurveTo(17, 19.5, 19, 26);
        ctx.fillStyle = 'hsl(112,30%,40%)'; ctx.fill();
        ctx.strokeStyle = 'hsl(112,34%,24%)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(20.5, 23); ctx.quadraticCurveTo(27.5, 21.5, 28.5, 15.5);
        ctx.quadraticCurveTo(22.5, 16.8, 20.5, 23);
        ctx.fillStyle = 'hsl(112,30%,40%)'; ctx.fill();
        ctx.stroke();
        glow(main, 4);
        circle(20, 12.5, 4.4, main, dark, 1.2);
        noglow();
        circle(20, 12.5, 1.6, lite);
        break;
      case 'shard':
        glow(main, 6);
        poly([20, 3.5, 26.8, 18.5, 20, 36.5, 13.2, 18.5], main, dark);
        noglow();
        line(20, 3.5, 20, 36.5, lite, 0.9, 0.55);
        line(20, 3.5, 16.2, 18.5, lite, 0.7, 0.35);
        circle(22.3, 12, 0.9, lite);
        break;
      case 'key':
        circle(20, 11, 4.6, null, gold, 2.4);
        line(20, 15.6, 20, 33, gold, 2.4);
        line(20, 33, 25.5, 33, gold, 2.4);
        line(20, 28.6, 24, 28.6, gold, 2.4);
        break;
      case 'sigil':
        circle(20, 20, 11.2, `hsla(${h},30%,30%,.45)`, main, 1.8);
        line(13.5, 21, 26.5, 21, lite, 1.8);
        line(15.8, 18.4, 15.8, 23.6, lite, 1.1);
        line(18.6, 18.4, 18.6, 23.6, lite, 1.1);
        line(21.4, 18.4, 21.4, 23.6, lite, 1.1);
        line(24.2, 18.4, 24.2, 23.6, lite, 1.1);
        break;
      case 'lantern':
        circle(20, 5, 1.7, null, '#473c28', 1.3);
        poly([16.8, 6.8, 23.2, 6.8, 26.4, 11, 13.6, 11], '#3a3328', '#241e12', 1.1);
        glow('hsl(45,80%,60%)', 7);
        poly([16.2, 13.2, 23.8, 13.2, 23.8, 26, 16.2, 26], 'hsl(45,75%,62%)');
        noglow();
        poly([14, 11, 26, 11, 26, 28, 14, 28], null, '#473c28', 1.6);
        line(20, 11, 20, 28, '#473c28', 1.2);
        line(14, 19.5, 26, 19.5, '#473c28', 1.2);
        poly([12.8, 28, 27.2, 28, 27.2, 31, 12.8, 31], '#473c28', '#241e12', 1);
        break;
      case 'crown':
        poly([11, 26, 12.6, 13.5, 17, 22.5, 20, 11, 23, 22.5, 27.4, 13.5, 29, 26], gold, dark);
        poly([11, 26, 29, 26, 29, 31.5, 11, 31.5], gold, dark);
        glow(main, 3);
        circle(15, 28.7, 1.2, main);
        circle(20, 28.7, 1.5, main);
        circle(25, 28.7, 1.2, main);
        noglow();
        break;
      default:
        glow(main, 4);
        poly([20, 8, 30, 20, 20, 32, 10, 20], main, dark);
        noglow();
        line(10, 20, 30, 20, lite, 0.8, 0.5);
        line(20, 8, 20, 32, lite, 0.8, 0.4);
    }
    ctx.restore();
  }

  // ============================================================ dom
  function injectStyle() {
    if (document.getElementById('shopui-style')) return;
    const s = document.createElement('style');
    s.id = 'shopui-style';
    s.textContent = `
#shopui-root { position: fixed; inset: 0; z-index: 60; display: none;
  align-items: center; justify-content: center; background: rgba(5,4,2,.55); }
#shopui-root.on { display: flex; }
#shopui-root .shop-panel { width: min(1000px, 96vw); height: min(640px, 92vh);
  display: flex; flex-direction: column; padding: 18px 22px 14px; }
#shopui-root .shop-head { display: flex; align-items: baseline; gap: 14px;
  padding-bottom: 10px; margin-bottom: 12px;
  background: linear-gradient(90deg, var(--gold-dim), rgba(138,111,51,0)) bottom left / 100% 1px no-repeat; }
#shopui-root .shop-sub { color: var(--gold-dim); font-size: 13px; letter-spacing: .1em;
  font-variant: small-caps; }
#shopui-root .shop-gold { margin-left: auto; display: flex; align-items: center; gap: 7px;
  font-size: 16px; color: var(--gold); }
#shopui-root .shop-gold .shop-coin { width: 13px; height: 13px; border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #ecd28a, #c8a24a 55%, #6b5524);
  box-shadow: 0 0 6px rgba(200,162,74,.5); }
#shopui-root .shop-cols { display: flex; gap: 0; flex: 1; min-height: 0; }
#shopui-root .shop-col { flex: 1; display: flex; flex-direction: column; min-width: 0; }
#shopui-root .shop-col-h { font-variant: small-caps; letter-spacing: .16em; font-size: 13px;
  color: var(--gold-dim); margin-bottom: 9px; }
#shopui-root .shop-divider { width: 1px; margin: 0 18px;
  background: linear-gradient(180deg, rgba(74,59,34,0), var(--panel-border) 18%, var(--panel-border) 82%, rgba(74,59,34,0)); }
#shopui-root .shop-grid { display: grid; grid-template-columns: repeat(auto-fill, 52px);
  gap: 9px; align-content: start; overflow-y: auto; flex: 1; padding: 2px; }
#shopui-root .shop-grid .ef-slot { position: relative; cursor: pointer; }
#shopui-root .shop-grid .ef-slot canvas { position: absolute; left: 50%; top: 50%;
  transform: translate(-50%, -56%); pointer-events: none;
  filter: drop-shadow(0 2px 2px rgba(0,0,0,.6)); }
#shopui-root .shop-price { position: absolute; left: 0; right: 0; bottom: 1px;
  text-align: center; font-size: 10px; color: var(--gold); pointer-events: none;
  text-shadow: 0 1px 2px #000; letter-spacing: .03em; }
#shopui-root .shop-count { position: absolute; top: 1px; right: 3px; font-size: 10px;
  color: var(--parchment); pointer-events: none; text-shadow: 0 1px 2px #000; }
#shopui-root .ef-slot.shop-locked { cursor: default; opacity: .5; filter: saturate(.4); }
#shopui-root .ef-slot.shop-locked .shop-price { color: #756a55; }
#shopui-root .shop-empty { grid-column: 1 / -1; color: #756a55; font-style: italic;
  font-size: 13.5px; padding: 10px 4px; }
#shopui-root .shop-foot { display: flex; align-items: center; gap: 16px; margin-top: 12px;
  padding-top: 9px; font-size: 11.5px; opacity: .65; letter-spacing: .05em;
  background: linear-gradient(90deg, rgba(74,59,34,0), var(--panel-border), rgba(74,59,34,0)) top left / 100% 1px no-repeat; }
#shopui-root .shop-foot .shop-leave { margin-left: auto; }
#shopui-tip { position: fixed; z-index: 70; width: 248px; pointer-events: none; display: none;
  padding: 11px 13px; font-size: 12.5px; line-height: 1.45; }
#shopui-tip.on { display: block; }
#shopui-tip .tt-name { font-size: 14.5px; margin-bottom: 1px; }
#shopui-tip .tt-meta { color: #8d8168; font-variant: small-caps; letter-spacing: .08em;
  margin-bottom: 6px; }
#shopui-tip .tt-row { color: var(--parchment); }
#shopui-tip .tt-bonus { color: var(--gold); }
#shopui-tip .tt-status { color: #c75b4a; }
#shopui-tip .tt-use { color: #8ea06d; }
#shopui-tip .tt-req { color: var(--blood); }
#shopui-tip .tt-desc { color: #9b8f76; font-style: italic; margin-top: 6px; }
#shopui-tip .tt-price { color: var(--gold); margin-top: 7px; padding-top: 5px;
  background: linear-gradient(90deg, var(--panel-border), rgba(74,59,34,0)) top left / 100% 1px no-repeat; }
#shopui-confirm { position: absolute; inset: 0; z-index: 80; display: none;
  align-items: center; justify-content: center; background: rgba(5,4,2,.6); }
#shopui-confirm.on { display: flex; }
#shopui-confirm .shop-confirm-box { width: 330px; padding: 20px 22px 16px; text-align: center; }
#shopui-confirm .shop-confirm-text { font-size: 15px; line-height: 1.5; margin: 8px 0 16px; }
#shopui-confirm .shop-confirm-row { display: flex; gap: 10px; justify-content: center; }
`;
    document.head.appendChild(s);
  }

  function buildDom() {
    injectStyle();
    root = document.createElement('div');
    root.id = 'shopui-root';

    const panel = document.createElement('div');
    panel.className = 'ef-panel shop-panel';

    const head = document.createElement('div');
    head.className = 'shop-head';
    panelTitle = document.createElement('div');
    panelTitle.className = 'ef-title';
    panelSub = document.createElement('div');
    panelSub.className = 'shop-sub';
    const goldWrap = document.createElement('div');
    goldWrap.className = 'shop-gold';
    const coin = document.createElement('span');
    coin.className = 'shop-coin';
    goldEl = document.createElement('b');
    goldEl.textContent = '0';
    goldWrap.appendChild(coin);
    goldWrap.appendChild(goldEl);
    goldWrap.appendChild(document.createTextNode(' gold'));
    head.appendChild(panelTitle);
    head.appendChild(panelSub);
    head.appendChild(goldWrap);

    const cols = document.createElement('div');
    cols.className = 'shop-cols';
    const colL = document.createElement('div');
    colL.className = 'shop-col';
    const hL = document.createElement('div');
    hL.className = 'shop-col-h';
    hL.textContent = 'Wares';
    stockGrid = document.createElement('div');
    stockGrid.className = 'shop-grid ef-scroll';
    colL.appendChild(hL);
    colL.appendChild(stockGrid);

    const div = document.createElement('div');
    div.className = 'shop-divider';

    const colR = document.createElement('div');
    colR.className = 'shop-col';
    const hR = document.createElement('div');
    hR.className = 'shop-col-h';
    hR.textContent = 'Your Goods';
    bagGrid = document.createElement('div');
    bagGrid.className = 'shop-grid ef-scroll';
    colR.appendChild(hR);
    colR.appendChild(bagGrid);

    cols.appendChild(colL);
    cols.appendChild(div);
    cols.appendChild(colR);

    const foot = document.createElement('div');
    foot.className = 'shop-foot';
    foot.innerHTML =
      '<span><span class="ef-kbd">Click</span> left — buy</span>' +
      '<span><span class="ef-kbd">Click</span> right — sell</span>';
    const leave = document.createElement('button');
    leave.type = 'button';
    leave.className = 'ef-btn shop-leave';
    leave.textContent = 'Leave  (Esc)';
    leave.addEventListener('click', () => close());
    foot.appendChild(leave);

    panel.appendChild(head);
    panel.appendChild(cols);
    panel.appendChild(foot);

    // confirm overlay
    confirmWrap = document.createElement('div');
    confirmWrap.id = 'shopui-confirm';
    const cbox = document.createElement('div');
    cbox.className = 'ef-panel shop-confirm-box';
    const ct = document.createElement('div');
    ct.className = 'ef-title';
    ct.textContent = 'A Weighty Purchase';
    confirmText = document.createElement('div');
    confirmText.className = 'shop-confirm-text';
    const crow = document.createElement('div');
    crow.className = 'shop-confirm-row';
    const cb = document.createElement('button');
    cb.type = 'button';
    cb.className = 'ef-btn primary';
    cb.textContent = 'Buy';
    cb.addEventListener('click', () => {
      const def = pendingBuy;
      cancelConfirm(true);
      if (def) doBuy(def);
    });
    const cc = document.createElement('button');
    cc.type = 'button';
    cc.className = 'ef-btn';
    cc.textContent = 'Cancel';
    cc.addEventListener('click', () => cancelConfirm(false));
    crow.appendChild(cb);
    crow.appendChild(cc);
    cbox.appendChild(ct);
    cbox.appendChild(confirmText);
    cbox.appendChild(crow);
    confirmWrap.appendChild(cbox);

    tip = document.createElement('div');
    tip.id = 'shopui-tip';
    tip.className = 'ef-tooltip';

    root.appendChild(panel);
    root.appendChild(confirmWrap);
    (document.getElementById('ui-root') || document.body).appendChild(root);
    (document.getElementById('ui-root') || document.body).appendChild(tip);
  }

  // ============================================================ gold / inventory ops (defensive)
  function changeGold(delta) {
    const inv = Game.systems?.inventory;
    try {
      if (delta < 0) {
        if (typeof inv?.spendGold === 'function') return inv.spendGold(-delta) !== false;
        if (typeof inv?.takeGold === 'function') return inv.takeGold(-delta) !== false;
      }
      if (typeof inv?.addGold === 'function') return inv.addGold(delta) !== false;
    } catch (err) { console.error('[shopUI] gold op failed, falling back:', err); }
    const p = playerData();
    if (!p) return false;
    p.gold = Math.max(0, Math.round((p.gold || 0) + delta));
    bus.emit(EVT.GOLD_CHANGED, { gold: p.gold, delta });
    return true;
  }

  function giveItem(id) {
    const inv = Game.systems?.inventory;
    if (typeof inv?.addItem === 'function') {
      // addItem returns the count added (0 on a full pack); noDrop so a refused
      // buy does not spill a stray loot bag — doBuy refunds on the false return.
      try { return inv.addItem(id, 1, { noDrop: true }) > 0; }
      catch (err) { console.error('[shopUI] addItem failed:', err); return false; }
    }
    const p = playerData();
    const def = ITEMS()[id];
    if (!p || !def) return false;
    const max = def.stack ?? 1;
    if (max > 1) {
      const e = p.inventory.find((it) => it && it.id === id && (it.count || 1) < max);
      if (e) { e.count = (e.count || 1) + 1; return true; }
    }
    if (p.inventory.length >= 40) return false;
    p.inventory.push({ id, count: 1 });
    return true;
  }

  function takeItem(id) {
    const inv = Game.systems?.inventory;
    if (typeof inv?.removeItem === 'function') {
      try { return inv.removeItem(id, 1) > 0; }
      catch (err) { console.error('[shopUI] removeItem failed:', err); return false; }
    }
    const p = playerData();
    if (!p) return false;
    const i = p.inventory.findIndex((it) => it && it.id === id);
    if (i < 0) return false;
    const e = p.inventory[i];
    if ((e.count || 1) > 1) e.count -= 1;
    else p.inventory.splice(i, 1);
    return true;
  }

  // ============================================================ transactions
  function buyClicked(def) {
    if (!def) return;
    const price = def.value || 0;
    if (price > CONFIRM_OVER) {
      pendingBuy = def;
      confirmText.textContent = `Buy ${def.name} for ${price} gold?`;
      confirmWrap.classList.add('on');
      sfx('ui_click');
      return;
    }
    doBuy(def);
  }

  function doBuy(def) {
    const p = playerData();
    const price = def.value || 0;
    if (!p || (p.gold || 0) < price) {
      sfx('ui_click');
      notify('Not enough gold.', 'warning');
      return;
    }
    if (!changeGold(-price)) {
      notify('Not enough gold.', 'warning');
      return;
    }
    if (!giveItem(def.id)) {
      changeGold(price); // refund
      notify('Your pack is full.', 'warning');
      return;
    }
    sfx('coin');
    notify(`Bought ${def.name} — ${price}g.`, 'item');
    renderBag();
    refreshGold();
  }

  function sellClicked(entry, def) {
    if (!entry || !def) return;
    if (def.quest) {
      notify('That stays with you.', 'warning');
      return;
    }
    const price = sellPriceOf(def);
    if (!takeItem(def.id)) {
      notify('You no longer carry that.', 'warning');
      renderBag();
      return;
    }
    changeGold(price);
    sfx('coin');
    notify(`Sold ${def.name} — +${price}g.`, 'item');
    hideTip();
    renderBag();
    refreshGold();
  }

  function cancelConfirm(silent) {
    pendingBuy = null;
    if (confirmWrap?.classList.contains('on')) {
      confirmWrap.classList.remove('on');
      if (!silent) sfx('ui_click');
    }
  }

  // ============================================================ tooltip
  function showTip(def, ctxKind, extraNote) {
    const p = playerData();
    const rows = [];
    const wl = def.wtype ? WTYPE_LABEL[def.wtype] || def.wtype : null;
    const slotL = SLOT_LABEL[def.slot] || def.slot || '';
    const tier = def.tier || 'common';
    rows.push(`<div class="tt-name" style="color:${tierColor(tier)}">${def.name}</div>`);
    rows.push(`<div class="tt-meta">${tier} · ${wl ? slotL + ' — ' + wl : slotL}</div>`);
    if (def.dmg) rows.push(`<div class="tt-row">Damage ${def.dmg} · Speed ×${def.speed ?? 1}${def.scaling ? ' · scales ' + (ATTR_LABEL[def.scaling] || def.scaling) : ''}</div>`);
    if (def.armor) rows.push(`<div class="tt-row">Armor ${def.armor}</div>`);
    if (def.bonus) {
      const b = Object.entries(def.bonus).map(([k, v]) => `+${v} ${ATTR_LABEL[k] || k}`).join('  ');
      rows.push(`<div class="tt-bonus">${b}</div>`);
    }
    if (def.status) {
      rows.push(`<div class="tt-status">${Math.round((def.status.chance || 0) * 100)}% on hit — ${def.status.type} ${def.status.dps}/s for ${def.status.dur}s</div>`);
    }
    if (def.use) {
      const u = [];
      if (def.use.heal) u.push(`restores ${def.use.heal} health`);
      if (def.use.mana) u.push(`restores ${def.use.mana} mana`);
      if (def.use.stamina) u.push(`restores ${def.use.stamina} stamina`);
      if (def.use.regen) u.push(`+${def.use.regen.hps} hp/s for ${def.use.regen.dur}s`);
      if (def.use.cure) u.push(`cures ${def.use.cure}`);
      if (u.length) rows.push(`<div class="tt-use">Use: ${u.join(', ')}</div>`);
    }
    if (def.level && p && (p.level || 1) < def.level) {
      rows.push(`<div class="tt-req">Requires level ${def.level}</div>`);
    }
    if (def.desc) rows.push(`<div class="tt-desc">${def.desc}</div>`);
    if (extraNote) rows.push(`<div class="tt-req">${extraNote}</div>`);
    if (ctxKind === 'buy') rows.push(`<div class="tt-price">Price: ${def.value || 0}g</div>`);
    else if (ctxKind === 'sell') rows.push(`<div class="tt-price">Sells for: ${def.quest ? '—' : sellPriceOf(def) + 'g'}</div>`);
    tip.innerHTML = rows.join('');
    tip.classList.add('on');
  }

  function moveTip(e) {
    const w = tip.offsetWidth || 248;
    const hh = tip.offsetHeight || 120;
    let x = e.clientX + 16;
    let y = e.clientY + 18;
    if (x + w > window.innerWidth - 8) x = e.clientX - w - 14;
    if (y + hh > window.innerHeight - 8) y = e.clientY - hh - 12;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }

  function hideTip() { tip.classList.remove('on'); }

  // ============================================================ grids
  function makeSlot(def, opts) {
    const slot = document.createElement('div');
    slot.className = 'ef-slot' + (opts.locked ? ' shop-locked' : '');
    slot.dataset.tier = def.tier || 'common';
    slot.appendChild(iconFor(def, 40));
    const price = document.createElement('div');
    price.className = 'shop-price';
    price.textContent = opts.priceText;
    slot.appendChild(price);
    if (opts.count > 1) {
      const cnt = document.createElement('div');
      cnt.className = 'shop-count';
      cnt.textContent = '×' + opts.count;
      slot.appendChild(cnt);
    }
    slot.addEventListener('mouseenter', (e) => {
      sfx('ui_hover');
      showTip(def, opts.kind, opts.note);
      moveTip(e);
    });
    slot.addEventListener('mousemove', moveTip);
    slot.addEventListener('mouseleave', hideTip);
    if (!opts.locked && opts.onClick) slot.addEventListener('click', opts.onClick);
    return slot;
  }

  function renderStock() {
    const npc = Game.data?.NPCS?.[npcId];
    const ids = Array.isArray(npc?.merchant) ? npc.merchant : [];
    const nodes = [];
    for (const id of ids) {
      const def = ITEMS()[id];
      if (!def) continue;
      nodes.push(makeSlot(def, {
        kind: 'buy',
        priceText: (def.value || 0) + 'g',
        count: 1,
        onClick: () => buyClicked(def),
      }));
    }
    if (!nodes.length) {
      const empty = document.createElement('div');
      empty.className = 'shop-empty';
      empty.textContent = 'Nothing for sale today.';
      nodes.push(empty);
    }
    stockGrid.replaceChildren(...nodes);
  }

  function renderBag() {
    const p = playerData();
    const nodes = [];
    if (p && Array.isArray(p.inventory)) {
      const eqVals = Object.values(p.equipment || {}).filter(Boolean);
      for (const entry of p.inventory) {
        if (!entry) continue;
        const def = ITEMS()[entry.id];
        if (!def) continue;
        const equipped = eqVals.some((v) => v === entry || v === entry.id);
        const locked = !!def.quest || equipped;
        nodes.push(makeSlot(def, {
          kind: 'sell',
          priceText: locked ? '—' : '+' + sellPriceOf(def) + 'g',
          count: entry.count || 1,
          locked,
          note: equipped ? 'Equipped' : (def.quest ? 'Quest item — cannot be sold' : null),
          onClick: () => sellClicked(entry, def),
        }));
      }
    }
    if (!nodes.length) {
      const empty = document.createElement('div');
      empty.className = 'shop-empty';
      empty.textContent = 'Your pack is empty.';
      nodes.push(empty);
    }
    bagGrid.replaceChildren(...nodes);
  }

  function refreshGold() {
    const g = playerData()?.gold ?? 0;
    if (g !== lastGoldShown) {
      lastGoldShown = g;
      goldEl.textContent = g.toLocaleString('en-US');
    }
  }

  // ============================================================ open / close
  function open(id) {
    npcId = id;
    const npc = Game.data?.NPCS?.[id];
    panelTitle.textContent = npc?.name || 'Merchant';
    panelSub.textContent = npc?.title || '';
    cancelConfirm(true);
    renderStock();
    renderBag();
    lastGoldShown = -1;
    refreshGold();
    visible = true;
    openedAt = performance.now();
    root.classList.add('on');
    sfx('ui_open');
    if (Game.state && Game.state.mode !== MODES.SHOP) Game.state.setMode(MODES.SHOP);
  }

  function close() {
    if (!visible) return;
    visible = false;
    root.classList.remove('on');
    hideTip();
    cancelConfirm(true);
    sfx('ui_close');
    if (Game.state?.mode === MODES.SHOP) Game.state.setMode(MODES.PLAYING);
  }

  function hideSilent() {
    visible = false;
    root.classList.remove('on');
    hideTip();
    cancelConfirm(true);
  }

  function onTick() {
    if (!visible) return;
    if (Game.state?.mode !== MODES.SHOP) return;
    if (Game.input?.pressed?.('pause')) {
      if (confirmWrap.classList.contains('on')) cancelConfirm(false);
      else close();
    }
  }

  return {
    name: 'shopUI',

    init() {
      buildDom();

      bus.on(EVT.SHOP_OPENED, (p) => { if (p?.npcId) open(p.npcId); });

      bus.on(EVT.MODE_CHANGED, ({ mode }) => {
        if (mode === MODES.SHOP || !visible) return;
        // the dialogue engine may flip to PLAYING right after opening the shop — win that race once
        if (mode === MODES.PLAYING && performance.now() - openedAt < 800) {
          Game.state.setMode(MODES.SHOP);
          return;
        }
        hideSilent();
      });

      bus.on(EVT.GOLD_CHANGED, () => { if (visible) refreshGold(); });
      bus.on(EVT.ITEM_PICKED, () => { if (visible) renderBag(); });
      bus.on(EVT.ITEM_USED, () => { if (visible) renderBag(); });

      bus.on(EVT.TICK, onTick);
    },

    open,
    close,
    isOpen: () => visible,
    iconFor,
  };
}
