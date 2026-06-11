// ui/menus.js — title, pause, settings, death and credits screens (owner: menus)
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';

const SLOT_LABELS = { 1: 'Slot I', 2: 'Slot II', 3: 'Slot III', auto: 'Autosave' };

const ACTION_ROWS = [
  ['forward', 'Move Forward'], ['back', 'Move Back'],
  ['left', 'Move Left'], ['right', 'Move Right'],
  ['sprint', 'Sprint'], ['dodge', 'Dodge Roll'],
  ['attack', 'Attack (hold for Heavy)'], ['block', 'Block (hold)'],
  ['ability1', 'Ability 1'], ['ability2', 'Ability 2'],
  ['ability3', 'Ability 3'], ['ability4', 'Ability 4'],
  ['interact', 'Interact'], ['lockon', 'Lock On'],
  ['quickheal', 'Quick Heal'], ['inventory', 'Inventory'],
  ['map', 'Map'], ['journal', 'Journal'],
  ['skills', 'Skills'], ['pause', 'Pause Menu'],
];

const CSS = `
#mn-root { position: absolute; inset: 0; pointer-events: none; z-index: 60; }
#mn-root .mn-layer { position: absolute; inset: 0; opacity: 0; pointer-events: none; transition: opacity .4s ease; }
#mn-root .mn-layer.open { opacity: 1; pointer-events: auto; }

/* ---------- shared panel / buttons ---------- */
#mn-root .mn-panel {
  background: var(--panel); border: 1px solid var(--panel-border); position: relative;
  box-shadow: 0 0 0 1px rgba(0,0,0,.65), 0 18px 60px rgba(0,0,0,.6), inset 0 0 70px rgba(0,0,0,.35);
  padding: 26px 30px;
}
#mn-root .mn-panel::before {
  content: ''; position: absolute; inset: 5px; pointer-events: none;
  border: 1px solid rgba(200,162,74,.16);
}
#mn-root .mn-corner { position: absolute; width: 9px; height: 9px; border-color: var(--gold-dim); border-style: solid; pointer-events: none; }
#mn-root .mn-corner.tl { top: 2px; left: 2px; border-width: 1px 0 0 1px; }
#mn-root .mn-corner.tr { top: 2px; right: 2px; border-width: 1px 1px 0 0; }
#mn-root .mn-corner.bl { bottom: 2px; left: 2px; border-width: 0 0 1px 1px; }
#mn-root .mn-corner.br { bottom: 2px; right: 2px; border-width: 0 1px 1px 0; }
#mn-root .mn-h {
  font-variant: small-caps; letter-spacing: .32em; text-indent: .32em; color: var(--gold);
  font-size: 21px; text-align: center; margin-bottom: 16px; text-shadow: 0 0 14px rgba(200,162,74,.3);
}
#mn-root .mn-btn {
  display: block; width: 100%; padding: 10px 14px; margin: 4px 0; cursor: pointer; text-align: center;
  font: inherit; font-size: 17px; font-variant: small-caps; letter-spacing: .22em; text-indent: .22em;
  color: var(--parchment); background: linear-gradient(180deg, rgba(216,205,180,.045), rgba(216,205,180,0));
  border: 1px solid rgba(74,59,34,.55); border-left: none; border-right: none;
  transition: color .18s, border-color .18s, background .18s, text-shadow .18s;
}
#mn-root .mn-btn:hover, #mn-root .mn-btn:focus-visible {
  color: var(--gold); border-color: rgba(200,162,74,.55); outline: none;
  background: rgba(200,162,74,.07); text-shadow: 0 0 14px rgba(200,162,74,.55);
}
#mn-root .mn-btn .sub { display: block; font-size: 11px; letter-spacing: .14em; color: #8a7a5c; margin-top: 2px; font-variant: normal; text-indent: 0; }
#mn-root .mn-act {
  font: inherit; font-size: 13.5px; letter-spacing: .16em; font-variant: small-caps; cursor: pointer;
  color: var(--parchment); padding: 8px 18px; transition: all .18s;
  background: linear-gradient(180deg, rgba(216,205,180,.06), rgba(216,205,180,.02));
  border: 1px solid #4a3b22;
}
#mn-root .mn-act:hover { border-color: var(--gold); color: var(--gold); box-shadow: 0 0 12px rgba(200,162,74,.25), inset 0 0 12px rgba(200,162,74,.08); }
#mn-root .mn-act.primary { color: #1a1206; background: linear-gradient(180deg, #d8b56a, #9a7a32); border-color: #e8cd8a; font-weight: 600; }
#mn-root .mn-act.primary:hover { filter: brightness(1.12); box-shadow: 0 0 18px rgba(200,162,74,.5); }
#mn-root .mn-act.danger:hover { border-color: var(--blood); color: #d36a6a; box-shadow: 0 0 12px rgba(140,31,31,.3); }
#mn-root .mn-kbd {
  display: inline-block; min-width: 40px; text-align: center; padding: 2px 8px;
  border: 1px solid var(--gold-dim); border-radius: 3px; background: #1a1410;
  color: var(--gold); font-size: 12px; letter-spacing: .08em;
  box-shadow: 0 2px 0 rgba(0,0,0,.5);
}
#mn-root .mn-scroll { overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--gold-dim) #1a1410; }
#mn-root .mn-scroll::-webkit-scrollbar { width: 8px; }
#mn-root .mn-scroll::-webkit-scrollbar-track { background: #14100a; }
#mn-root .mn-scroll::-webkit-scrollbar-thumb { background: #4a3b22; border: 1px solid #2a2010; }

/* ---------- title ---------- */
#mn-title {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  background:
    radial-gradient(ellipse at 50% 36%, rgba(0,0,0,0) 0%, rgba(0,0,0,.38) 60%, rgba(2,1,0,.8) 100%),
    linear-gradient(to top, rgba(8,5,2,.85) 0%, rgba(8,5,2,0) 36%);
}
#mn-title .mn-logo {
  font-size: clamp(54px, 8.5vw, 96px); font-weight: 400; line-height: 1;
  font-variant: small-caps; letter-spacing: .32em; text-indent: .32em; color: var(--gold);
  text-shadow: 0 0 38px rgba(200,130,40,.5), 0 0 90px rgba(200,130,40,.22), 0 3px 3px #000;
}
#mn-title .mn-tagline {
  margin-top: 12px; font-size: 13px; letter-spacing: .52em; text-indent: .52em;
  text-transform: uppercase; color: #8a7a5c; text-shadow: 0 1px 2px #000;
}
#mn-title .mn-tview { margin-top: 44px; width: 320px; min-height: 320px; }
#mn-title .mn-tfoot {
  position: absolute; bottom: 16px; width: 100%; text-align: center;
  font-size: 11px; letter-spacing: .3em; color: #5c5240;
}
#mn-title .mn-loadpanel { padding: 18px 22px; }
.mn-ember {
  position: absolute; bottom: -8px; border-radius: 50%; pointer-events: none; opacity: 0;
  background: radial-gradient(circle at 35% 35%, #ffd9a0, #d97a2b 55%, rgba(217,122,43,0) 78%);
  filter: blur(.4px); animation: mn-rise var(--dur) linear infinite; animation-delay: var(--del);
}
@keyframes mn-rise {
  0% { transform: translate(0, 0) ; opacity: 0; }
  7% { opacity: .9; }
  55% { opacity: .45; }
  100% { transform: translate(var(--dx), -106vh); opacity: 0; }
}

/* ---------- slots ---------- */
#mn-root .mn-slot-row {
  display: flex; justify-content: space-between; align-items: center; gap: 14px;
  padding: 10px 14px; margin: 7px 0; border: 1px solid #3a2e1a; cursor: pointer;
  background: rgba(255,240,200,.03); transition: border-color .18s, background .18s;
}
#mn-root .mn-slot-row:hover { border-color: var(--gold-dim); background: rgba(200,162,74,.08); }
#mn-root .mn-slot-row.empty { opacity: .5; }
#mn-root .mn-slot-row.empty.noact { cursor: default; }
#mn-root .mn-slot-row.empty.noact:hover { border-color: #3a2e1a; background: rgba(255,240,200,.03); }
#mn-root .mn-slot-name { color: var(--gold); font-variant: small-caps; letter-spacing: .14em; font-size: 15px; white-space: nowrap; }
#mn-root .mn-slot-meta { font-size: 11.5px; color: #a09578; text-align: right; line-height: 1.5; }
#mn-root .mn-slot-row.justsaved { border-color: var(--gold); box-shadow: 0 0 12px rgba(200,162,74,.3); }

/* ---------- pause ---------- */
#mn-pause { display: flex; align-items: center; justify-content: center; background: rgba(4,2,1,.55); backdrop-filter: blur(2px); }
#mn-pause .mn-panel { width: 440px; max-height: 84vh; display: flex; flex-direction: column; }
#mn-pause .mn-page { display: none; }
#mn-pause .mn-page.open { display: block; }
#mn-pause .mn-pgbody { max-height: 56vh; }
#mn-pause .mn-back-row { display: flex; justify-content: center; margin-top: 16px; }
#mn-root .mn-ctl-row {
  display: flex; justify-content: space-between; align-items: center; gap: 10px;
  padding: 6px 10px; border-bottom: 1px solid rgba(74,59,34,.4); font-size: 13.5px; color: var(--parchment);
}
#mn-root .mn-ctl-note { font-size: 11.5px; color: #8a7a5c; padding: 10px 8px 2px; line-height: 1.6; font-style: italic; }

/* ---------- settings ---------- */
#mn-settings { display: flex; align-items: center; justify-content: center; background: rgba(2,1,0,.45); z-index: 80; }
#mn-settings .mn-panel { width: 470px; max-height: 86vh; }
#mn-root .mn-sect {
  margin: 16px 0 6px; font-size: 11px; letter-spacing: .34em; color: var(--gold-dim);
  text-transform: uppercase; border-bottom: 1px solid rgba(74,59,34,.5); padding-bottom: 4px;
}
#mn-root .mn-set-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 8px 2px; }
#mn-root .mn-set-label { font-size: 14px; color: var(--parchment); letter-spacing: .05em; }
#mn-root .mn-set-ctl { display: flex; align-items: center; gap: 10px; }
#mn-root .mn-val { width: 46px; text-align: right; font-size: 12px; color: var(--gold); }
#mn-root .mn-range { -webkit-appearance: none; appearance: none; width: 168px; height: 3px; background: #3a2e1a; outline: none; cursor: pointer; }
#mn-root .mn-range::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none; width: 13px; height: 13px; border-radius: 50%;
  background: var(--gold); border: 1px solid #7a5c20; box-shadow: 0 0 7px rgba(200,162,74,.6); cursor: pointer;
}
#mn-root .mn-range::-moz-range-thumb {
  width: 12px; height: 12px; border-radius: 50%; background: var(--gold);
  border: 1px solid #7a5c20; box-shadow: 0 0 7px rgba(200,162,74,.6); cursor: pointer;
}
#mn-root .mn-seg { display: flex; gap: 4px; }
#mn-root .mn-seg button {
  padding: 5px 11px; background: #1a1410; border: 1px solid #3a2e1a; color: #a09578;
  cursor: pointer; font: inherit; font-size: 12px; letter-spacing: .08em; text-transform: capitalize; transition: all .15s;
}
#mn-root .mn-seg button:hover { border-color: var(--gold-dim); color: var(--parchment); }
#mn-root .mn-seg button.on { color: #1a1206; background: linear-gradient(180deg, var(--gold), #9a7a32); border-color: var(--gold); }
#mn-root .mn-toggle { width: 40px; height: 20px; border-radius: 10px; background: #241c10; border: 1px solid #3a2e1a; position: relative; cursor: pointer; transition: all .2s; flex: none; }
#mn-root .mn-toggle::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%;
  background: #6b5f4b; transition: all .2s;
}
#mn-root .mn-toggle.on { background: #3a2c12; border-color: var(--gold-dim); }
#mn-root .mn-toggle.on::after { left: 22px; background: var(--gold); box-shadow: 0 0 7px rgba(200,162,74,.7); }

/* ---------- death ---------- */
#mn-death {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; text-align: center;
  background: radial-gradient(ellipse at 50% 44%, rgba(26,5,5,.78), rgba(0,0,0,.94) 76%);
  transition: opacity 2s ease;
}
#mn-death .mn-death-title {
  font-variant: small-caps; letter-spacing: .5em; text-indent: .5em; font-size: 36px; color: #a83232;
  text-shadow: 0 0 26px rgba(140,31,31,.65), 0 2px 2px #000;
  opacity: 0; transition: opacity 1.6s ease .35s;
}
#mn-death .mn-death-quote {
  font-style: italic; font-size: 20px; color: #b9a98a; max-width: 580px; line-height: 1.65;
  margin: 8px 24px 18px; opacity: 0; transition: opacity 1.8s ease 1s;
}
#mn-death .mn-death-btns { display: flex; gap: 14px; opacity: 0; transition: opacity 1.4s ease 1.8s; }
#mn-death.open .mn-death-title, #mn-death.open .mn-death-quote, #mn-death.open .mn-death-btns { opacity: 1; }

/* ---------- credits ---------- */
#mn-credits { background: radial-gradient(ellipse at 50% 50%, rgba(5,3,2,.88), rgba(0,0,0,.985) 74%); overflow: hidden; }
#mn-credits .mn-credits-scroll { position: absolute; left: 0; right: 0; top: 100%; text-align: center; will-change: transform; }
#mn-credits .mn-credits-logo {
  font-size: 52px; font-variant: small-caps; letter-spacing: .35em; text-indent: .35em; color: var(--gold);
  text-shadow: 0 0 30px rgba(200,130,40,.45); margin-bottom: 44px;
}
#mn-credits .mn-credit-line { font-size: 17px; color: #cdbfa0; margin: 22px 40px; letter-spacing: .08em; line-height: 1.6; }
#mn-credits .mn-endcard {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center;
  opacity: 0; transition: opacity 3s ease; font-size: 27px; font-style: italic; letter-spacing: .14em;
  color: var(--gold); text-shadow: 0 0 32px rgba(200,162,74,.5); padding: 0 30px;
}
#mn-credits .mn-endcard.on { opacity: 1; }
#mn-root .mn-esc-hint { position: absolute; bottom: 16px; right: 22px; font-size: 11.5px; color: #6b5f4b; letter-spacing: .18em; }

/* ---------- confirm ---------- */
#mn-confirm { display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.55); z-index: 90; }
#mn-confirm .mn-panel { width: 380px; text-align: center; }
#mn-confirm .mn-confirm-body { color: #b9ab8c; font-size: 14.5px; line-height: 1.6; margin: 6px 0 20px; font-style: italic; }
#mn-confirm .mn-confirm-btns { display: flex; gap: 12px; justify-content: center; }
`;

export function createMenus(Game) {
  const state = Game.state;

  // ---- dom refs (built in init; never touched at import time) ----
  let root = null;
  let elTitle = null, elPause = null, elSettings = null, elDeath = null, elCredits = null, elConfirm = null;
  let titleMenu = null, titleLoad = null, titleLoadList = null;
  let pausePages = {}, pausePage = 'main';
  let deathQuote = null, deathLoadBtn = null;
  let creditsScroller = null, creditsEnd = null;
  let confirmTitle = null, confirmBody = null, confirmYes = null;
  let confirmCb = null;
  let setCtl = {}; // settings controls

  let orbitA = 0.6;
  let creditsTimer = 0;
  let creditsQueued = false;

  // ------------------------------------------------------------ helpers
  const sfx = (name) => bus.emit(EVT.SFX, { name });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function el(tag, cls, parent, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    parent?.appendChild(n);
    return n;
  }
  function corners(panel) {
    for (const c of ['tl', 'tr', 'bl', 'br']) el('span', 'mn-corner ' + c, panel);
    return panel;
  }
  function btn(label, cls, parent, onClick, subText) {
    const b = el('button', cls, parent);
    b.type = 'button';
    b.textContent = label;
    if (subText) el('span', 'sub', b, subText);
    b.addEventListener('click', () => { sfx('ui_click'); onClick?.(); });
    return b;
  }
  const setOpen = (layer, open) => {
    if (!layer) return;
    if (layer.classList.contains('open') === !!open) return;
    layer.classList.toggle('open', !!open);
  };
  const isOpen = (layer) => !!layer?.classList.contains('open');

  const fmtPlay = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
  };
  const fmtDate = (iso) => {
    try {
      return new Date(iso).toLocaleString(undefined,
        { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch { return ''; }
  };
  const clazzName = (c) => Game.data.CLASSES?.[c]?.name ?? (c ? c[0].toUpperCase() + c.slice(1) : '?');
  const slotMetaHTML = (s) => s
    ? `${esc(s.name)} · Lv ${s.level} ${esc(clazzName(s.clazz))}<br>Day ${s.day} · ${fmtPlay(s.playSeconds)} · ${esc(fmtDate(s.savedAt))}`
    : '— empty —';
  function newestSlot() {
    const list = (Game.saveload?.slots?.() ?? []).filter(Boolean);
    if (!list.length) return null;
    list.sort((a, b) => String(b.savedAt ?? '').localeCompare(String(a.savedAt ?? '')));
    return list[0];
  }
  function loadSlot(slot) {
    if (!Game.saveload?.load?.(slot)) return false;
    closeSettings(true); closeConfirm(true);
    if (state.mode !== MODES.PLAYING) state.setMode(MODES.PLAYING);
    Game.input?.setPointerLockDesired?.(true);
    return true;
  }

  // ------------------------------------------------------------ title
  function buildTitle() {
    elTitle = el('div', 'mn-layer', root);
    elTitle.id = 'mn-title';
    // ember drift overlay (transient cosmetic — Math.random fine)
    const embers = el('div', '', elTitle);
    embers.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;';
    for (let i = 0; i < 26; i++) {
      const e = el('span', 'mn-ember', embers);
      const s = (2 + Math.random() * 3).toFixed(1);
      const dur = (9 + Math.random() * 9).toFixed(1);
      e.style.cssText =
        `left:${(Math.random() * 100).toFixed(1)}%;width:${s}px;height:${s}px;` +
        `--dur:${dur}s;--del:${(-Math.random() * dur).toFixed(1)}s;--dx:${(Math.random() * 120 - 60).toFixed(0)}px;`;
    }
    el('h1', 'mn-logo', elTitle, 'Emberfall');
    el('div', 'mn-tagline', elTitle, 'Keep a small flame');
    const view = el('div', 'mn-tview', elTitle);
    titleMenu = el('div', '', view);
    titleLoad = el('div', 'mn-panel mn-loadpanel ef-panel', view);
    corners(titleLoad);
    titleLoad.style.display = 'none';
    el('div', 'mn-h ef-title', titleLoad, 'Load Game');
    titleLoadList = el('div', '', titleLoad);
    const backRow = el('div', 'mn-back-row', titleLoad);
    backRow.style.cssText = 'display:flex;justify-content:center;margin-top:14px;';
    btn('Back', 'mn-act ef-btn', backRow, () => closeTitleLoad());
    el('div', 'mn-tfoot', elTitle, 'the flame went out three weeks ago');
  }

  function refreshTitleMenu() {
    if (!titleMenu) return;
    titleMenu.replaceChildren();
    btn('New Game', 'mn-btn', titleMenu, () => {
      if (Game.ui.charCreate?.show) Game.ui.charCreate.show();
      else { // dev fallback when charCreate module is missing
        state.setMode(MODES.PLAYING);
        bus.emit(EVT.GAME_STARTED, { newGame: true });
      }
    });
    if (Game.saveload?.hasAnySave?.()) {
      const ns = newestSlot();
      if (ns) {
        btn('Continue', 'mn-btn', titleMenu, () => loadSlot(ns.slot),
          `${ns.name} · Lv ${ns.level} · Day ${ns.day}`);
      }
      btn('Load Game', 'mn-btn', titleMenu, () => openTitleLoad());
    }
    btn('Settings', 'mn-btn', titleMenu, () => openSettings('title'));
    btn('Credits', 'mn-btn', titleMenu, () => state.setMode(MODES.CREDITS));
  }

  function openTitleLoad() {
    if (!titleLoad) return;
    buildSlotRows(titleLoadList, [1, 2, 3, 'auto'], 'load');
    titleMenu.style.display = 'none';
    titleLoad.style.display = 'block';
    sfx('ui_open');
  }
  function closeTitleLoad(silent) {
    if (!titleLoad || titleLoad.style.display === 'none') return;
    titleLoad.style.display = 'none';
    titleMenu.style.display = 'block';
    if (!silent) sfx('ui_close');
  }

  // ------------------------------------------------------------ slot rows
  function buildSlotRows(container, slotIds, kind) {
    container.replaceChildren();
    const metas = Game.saveload?.slots?.() ?? [null, null, null, null];
    const idxOf = { 1: 0, 2: 1, 3: 2, auto: 3 };
    for (const slot of slotIds) {
      const meta = metas[idxOf[slot]];
      const row = el('div', 'mn-slot-row', container);
      if (!meta) {
        row.classList.add('empty');
        if (kind === 'load' || slot === 'auto') row.classList.add('noact');
      }
      el('div', 'mn-slot-name', row, SLOT_LABELS[slot] ?? String(slot));
      const m = el('div', 'mn-slot-meta', row);
      m.innerHTML = meta ? slotMetaHTML(meta) : (kind === 'save' ? 'click to save here' : '— empty —');
      row.addEventListener('click', () => {
        if (kind === 'save') {
          if (slot === 'auto') return;
          if (Game.saveload?.save?.(slot)) {
            sfx('ui_click');
            const fresh = (Game.saveload.slots?.() ?? [])[idxOf[slot]];
            m.innerHTML = slotMetaHTML(fresh);
            row.classList.remove('empty');
            row.classList.add('justsaved');
            setTimeout(() => row.classList.remove('justsaved'), 1200);
          }
        } else if (meta) {
          sfx('ui_click');
          loadSlot(slot);
        }
      });
    }
  }

  // ------------------------------------------------------------ pause
  function buildPause() {
    elPause = el('div', 'mn-layer', root);
    elPause.id = 'mn-pause';
    const panel = corners(el('div', 'mn-panel ef-panel', elPause));
    el('div', 'mn-h ef-title', panel, 'Paused');
    pausePages = {};

    const page = (id, build) => {
      const pg = el('div', 'mn-page', panel);
      pausePages[id] = pg;
      build(pg);
      return pg;
    };

    page('main', (pg) => {
      btn('Resume', 'mn-btn', pg, resume);
      btn('Settings', 'mn-btn', pg, () => openSettings('pause'));
      btn('Save Game', 'mn-btn', pg, () => showPausePage('save'));
      btn('Load Game', 'mn-btn', pg, () => showPausePage('load'));
      btn('Controls', 'mn-btn', pg, () => showPausePage('controls'));
      btn('Quit to Title', 'mn-btn', pg, () =>
        openConfirm('Quit to Title', 'Anything unsaved is lost to the frost.', 'Quit', () => {
          closeConfirm(true);
          api.showTitle();
        }));
    });

    const subPage = (id, title) => page(id, (pg) => {
      el('div', 'mn-sect', pg, title);
      const body = el('div', 'mn-pgbody mn-scroll ef-scroll', pg);
      pg._body = body;
      const back = el('div', 'mn-back-row', pg);
      btn('Back', 'mn-act ef-btn', back, () => showPausePage('main'));
    });
    subPage('save', 'Save Game — choose a slot');
    subPage('load', 'Load Game');
    subPage('controls', 'Controls');
  }

  function showPausePage(id) {
    pausePage = id;
    for (const k in pausePages) pausePages[k].classList.toggle('open', k === id);
    const pg = pausePages[id];
    if (id === 'save' && pg?._body) buildSlotRows(pg._body, [1, 2, 3], 'save');
    if (id === 'load' && pg?._body) buildSlotRows(pg._body, [1, 2, 3, 'auto'], 'load');
    if (id === 'controls' && pg?._body && !pg._built) {
      pg._built = true;
      const body = pg._body;
      for (const [action, label] of ACTION_ROWS) {
        const row = el('div', 'mn-ctl-row', body);
        el('span', '', row, label);
        el('span', 'mn-kbd ef-kbd', row, Game.input?.actionLabel?.(action) ?? '?');
      }
      el('div', 'mn-ctl-note', body,
        'Hold attack to wind up a heavy strike. The mouse wheel draws the camera in and out. ' +
        'Held block turns aside frontal blows — a block in the first instant parries.');
    }
  }

  function resume() {
    sfx('ui_close');
    closeSettings(true); closeConfirm(true);
    state.setMode(MODES.PLAYING);
    Game.input?.setPointerLockDesired?.(true);
  }

  // ------------------------------------------------------------ settings
  function buildSettings() {
    elSettings = el('div', 'mn-layer', root);
    elSettings.id = 'mn-settings';
    const panel = corners(el('div', 'mn-panel ef-panel', elSettings));
    el('div', 'mn-h ef-title', panel, 'Settings');
    const body = el('div', 'mn-scroll ef-scroll', panel);
    body.style.maxHeight = '62vh';

    const row = (parent, label) => {
      const r = el('div', 'mn-set-row', parent);
      el('span', 'mn-set-label', r, label);
      return el('span', 'mn-set-ctl', r);
    };
    const slider = (parent, label, min, max, step, fmt) => {
      const ctl = row(parent, label);
      const input = el('input', 'mn-range', ctl);
      input.type = 'range'; input.min = min; input.max = max; input.step = step;
      const val = el('span', 'mn-val', ctl, '');
      input._fmt = fmt; input._val = val;
      return input;
    };
    const toggle = (parent, label) => {
      const ctl = row(parent, label);
      const t = el('button', 'mn-toggle', ctl);
      t.type = 'button';
      return t;
    };

    el('div', 'mn-sect', body, 'Video');
    const segWrap = row(body, 'Quality');
    const seg = el('span', 'mn-seg', segWrap);
    setCtl.quality = {};
    for (const q of ['low', 'medium', 'high', 'ultra']) {
      const b = el('button', '', seg, q);
      b.type = 'button';
      b.addEventListener('click', () => {
        sfx('ui_click');
        Game.engine?.applyQuality?.(q);
        syncSettingsUI();
      });
      setCtl.quality[q] = b;
    }

    el('div', 'mn-sect', body, 'Controls');
    setCtl.sens = slider(body, 'Mouse Sensitivity', 0.4, 2.2, 0.05, (v) => (+v).toFixed(2));
    setCtl.sens.addEventListener('input', () => {
      state.settings.sensitivity = parseFloat(setCtl.sens.value);
      setCtl.sens._val.textContent = setCtl.sens._fmt(setCtl.sens.value);
    });
    setCtl.invertY = toggle(body, 'Invert Y Axis');
    setCtl.invertY.addEventListener('click', () => {
      sfx('ui_click');
      state.settings.invertY = !state.settings.invertY;
      setCtl.invertY.classList.toggle('on', state.settings.invertY);
    });

    el('div', 'mn-sect', body, 'Audio');
    const volRow = (key, label) => {
      const s = slider(body, label, 0, 1, 0.01, (v) => Math.round(v * 100) + '%');
      s.addEventListener('input', () => {
        state.settings[key] = parseFloat(s.value);
        s._val.textContent = s._fmt(s.value);
        Game.audio?.setVolumes?.();
      });
      return s;
    };
    setCtl.volMaster = volRow('volMaster', 'Master Volume');
    setCtl.volMusic = volRow('volMusic', 'Music');
    setCtl.volSfx = volRow('volSfx', 'Effects');

    el('div', 'mn-sect', body, 'Interface');
    setCtl.dmgNums = toggle(body, 'Damage Numbers');
    setCtl.dmgNums.addEventListener('click', () => {
      sfx('ui_click');
      state.settings.showDamageNumbers = !state.settings.showDamageNumbers;
      setCtl.dmgNums.classList.toggle('on', state.settings.showDamageNumbers);
    });

    const backRow = el('div', 'mn-back-row', panel);
    backRow.style.cssText = 'display:flex;justify-content:center;margin-top:18px;';
    btn('Back', 'mn-act ef-btn', backRow, () => closeSettings());
  }

  function syncSettingsUI() {
    const s = state.settings;
    if (!setCtl.sens) return;
    for (const q in setCtl.quality) setCtl.quality[q].classList.toggle('on', s.quality === q);
    setCtl.sens.value = s.sensitivity;
    setCtl.sens._val.textContent = (+s.sensitivity).toFixed(2);
    setCtl.invertY.classList.toggle('on', !!s.invertY);
    for (const [k, ctl] of [['volMaster', setCtl.volMaster], ['volMusic', setCtl.volMusic], ['volSfx', setCtl.volSfx]]) {
      ctl.value = s[k];
      ctl._val.textContent = Math.round(s[k] * 100) + '%';
    }
    setCtl.dmgNums.classList.toggle('on', !!s.showDamageNumbers);
  }

  function openSettings() {
    syncSettingsUI();
    setOpen(elSettings, true);
    sfx('ui_open');
  }
  function closeSettings(silent) {
    if (!isOpen(elSettings)) return;
    setOpen(elSettings, false);
    if (!silent) sfx('ui_close');
  }

  // ------------------------------------------------------------ confirm
  function buildConfirm() {
    elConfirm = el('div', 'mn-layer', root);
    elConfirm.id = 'mn-confirm';
    const panel = corners(el('div', 'mn-panel ef-panel', elConfirm));
    confirmTitle = el('div', 'mn-h ef-title', panel, 'Are you sure?');
    confirmBody = el('div', 'mn-confirm-body', panel, '');
    const btns = el('div', 'mn-confirm-btns', panel);
    confirmYes = btn('Yes', 'mn-act danger ef-btn', btns, () => { const cb = confirmCb; closeConfirm(true); cb?.(); });
    btn('Stay', 'mn-act ef-btn', btns, () => closeConfirm());
  }
  function openConfirm(title, body, yesLabel, cb) {
    confirmTitle.textContent = title;
    confirmBody.textContent = body;
    confirmYes.textContent = yesLabel ?? 'Yes';
    confirmCb = cb;
    setOpen(elConfirm, true);
    sfx('ui_open');
  }
  function closeConfirm(silent) {
    if (!isOpen(elConfirm)) return;
    confirmCb = null;
    setOpen(elConfirm, false);
    if (!silent) sfx('ui_close');
  }

  // ------------------------------------------------------------ death
  function buildDeath() {
    elDeath = el('div', 'mn-layer', root);
    elDeath.id = 'mn-death';
    el('div', 'mn-death-title', elDeath, 'You Have Fallen');
    deathQuote = el('div', 'mn-death-quote', elDeath, '');
    const btns = el('div', 'mn-death-btns', elDeath);
    btn('Rise Again', 'mn-act primary ef-btn primary', btns, () => {
      bus.emit(EVT.PLAYER_RESPAWN, {});
      // defensive: if no player module answered, leave the grave anyway
      if (state.mode === MODES.DEAD) state.setMode(MODES.PLAYING);
    });
    deathLoadBtn = btn('Load Last Save', 'mn-act ef-btn', btns, () => {
      const ns = newestSlot();
      if (ns) loadSlot(ns.slot);
    });
  }
  function prepDeath() {
    const quotes = Game.data.LORE?.deathQuotes;
    const q = quotes?.length ? quotes[Math.floor(Math.random() * quotes.length)] : 'The road ends, for now.';
    deathQuote.textContent = '“' + q + '”';
    if (deathLoadBtn) deathLoadBtn.style.display = Game.saveload?.hasAnySave?.() ? '' : 'none';
  }

  // ------------------------------------------------------------ credits
  function buildCredits() {
    elCredits = el('div', 'mn-layer', root);
    elCredits.id = 'mn-credits';
    creditsScroller = el('div', 'mn-credits-scroll', elCredits);
    creditsEnd = el('div', 'mn-endcard', elCredits, 'The dawn comes up gold.');
    el('div', 'mn-esc-hint', elCredits, 'Esc — return');
    elCredits.addEventListener('click', () => { if (state.mode === MODES.CREDITS) exitCredits(); });
  }

  function startCreditsRoll() {
    const data = Game.data.LORE?.credits;
    creditsScroller.replaceChildren();
    el('div', 'mn-credits-logo', creditsScroller, data?.title ?? 'Emberfall');
    const lines = data?.lines ?? ['A tale told in embers.'];
    for (const line of lines) el('div', 'mn-credit-line', creditsScroller, line);
    creditsEnd.classList.remove('on');
    creditsScroller.style.transition = 'none';
    creditsScroller.style.transform = 'translateY(0)';
    bus.emit(EVT.MUSIC_MOOD, { mood: 'title' });
    sfx('ui_open');
    requestAnimationFrame(() => {
      if (state.mode !== MODES.CREDITS) return;
      const total = creditsScroller.offsetHeight + window.innerHeight;
      const dur = Math.max(24000, (lines.length + 2) * 2700);
      creditsScroller.style.transition = `transform ${dur}ms linear`;
      creditsScroller.style.transform = `translateY(${-total}px)`;
      clearTimeout(creditsTimer);
      creditsTimer = setTimeout(() => creditsEnd.classList.add('on'), dur - 600);
    });
  }
  function stopCreditsRoll() {
    clearTimeout(creditsTimer);
    creditsTimer = 0;
    if (creditsScroller) {
      creditsScroller.style.transition = 'none';
      creditsScroller.style.transform = 'translateY(0)';
    }
    creditsEnd?.classList.remove('on');
  }
  function exitCredits() {
    sfx('ui_close');
    api.showTitle();
  }

  // ------------------------------------------------------------ scenic title camera
  function driveOrbit(dt) {
    const cam = Game.engine?.camera;
    if (!cam) return;
    orbitA += dt * 0.021;
    const getH = Game.world.terrain?.getHeight;
    const baseY = getH ? getH(0, 0) : 0;
    const r = 88 + Math.sin(orbitA * 0.6) * 14;
    const cx = Math.sin(orbitA) * r;
    const cz = Math.cos(orbitA) * r;
    let cy = baseY + 60 + Math.sin(orbitA * 0.43) * 9;
    if (getH) {
      const under = getH(cx, cz);
      if (cy < under + 16) cy = under + 16;
    }
    cam.position.set(cx, cy, cz);
    cam.lookAt(Math.sin(orbitA * 0.31) * 26, baseY + 6, Math.cos(orbitA * 0.27) * 26);
  }

  // ------------------------------------------------------------ esc routing
  function handleEsc(mode) {
    if (isOpen(elConfirm)) { closeConfirm(); return; }
    if (isOpen(elSettings)) { closeSettings(); return; }
    if (mode === MODES.PLAYING) {
      if (Game.player?.entity && !Game.player.entity.alive) return;
      sfx('ui_open');
      state.setMode(MODES.PAUSED);
    } else if (mode === MODES.PAUSED) {
      if (pausePage !== 'main') { sfx('ui_close'); showPausePage('main'); }
      else resume();
    } else if (mode === MODES.CREDITS) {
      exitCredits();
    } else if (mode === MODES.TITLE) {
      closeTitleLoad();
    }
  }

  // ------------------------------------------------------------ mode sync
  function syncLayers(mode) {
    setOpen(elTitle, mode === MODES.TITLE);
    setOpen(elPause, mode === MODES.PAUSED);
    setOpen(elDeath, mode === MODES.DEAD);
    setOpen(elCredits, mode === MODES.CREDITS);
    if (mode !== MODES.PAUSED && mode !== MODES.TITLE) closeSettings(true);
    if (mode !== MODES.PAUSED) closeConfirm(true);
  }

  // ------------------------------------------------------------ api
  const api = {
    name: 'menus',

    init() {
      const host = document.getElementById('ui-root') ?? document.body;
      if (!document.getElementById('mn-style')) {
        const style = document.createElement('style');
        style.id = 'mn-style';
        style.textContent = CSS;
        document.head.appendChild(style);
      }
      root = el('div', '', host);
      root.id = 'mn-root';
      buildTitle();
      buildPause();
      buildSettings();
      buildDeath();
      buildCredits();
      buildConfirm();

      // hover ticks for every menu control (delegated)
      root.addEventListener('mouseover', (e) => {
        if (e.target.closest?.('.mn-btn, .mn-act, .mn-slot-row, .mn-toggle, .mn-seg button')) sfx('ui_hover');
      });

      bus.on(EVT.MODE_CHANGED, ({ mode, prev }) => {
        syncLayers(mode);
        if (mode === MODES.TITLE) {
          refreshTitleMenu();
          closeTitleLoad(true);
          bus.emit(EVT.MUSIC_MOOD, { mood: 'title' });
          if (!Game.player) Game.input?.setPointerLockDesired?.(false);
        }
        if (mode === MODES.PAUSED) showPausePage('main');
        if (mode === MODES.CREDITS) startCreditsRoll();
        else if (prev === MODES.CREDITS) stopCreditsRoll();
      });

      bus.on(EVT.PLAYER_DIED, () => prepDeath());

      bus.on(EVT.GAME_LOADED, () => {
        // loaded settings take effect immediately
        Game.engine?.applyQuality?.(state.settings.quality);
        Game.audio?.setVolumes?.();
      });

      // finale watcher: mq10 done -> linger six seconds in the gold dawn, then credits
      bus.on(EVT.QUEST_COMPLETED, (p) => {
        const qid = String(p?.questId ?? '');
        if (creditsQueued || !(qid === 'mq10' || qid.startsWith('mq10_'))) return;
        creditsQueued = true;
        setTimeout(() => {
          if (state.mode === MODES.PLAYING || state.mode === MODES.DIALOGUE) state.setMode(MODES.CREDITS);
        }, 6000);
      });

      bus.on(EVT.TICK, ({ dt }) => {
        const mode = state.mode;
        if (mode === MODES.TITLE || mode === MODES.CREDITS) driveOrbit(dt);
        if (Game.input?.pressed?.('pause')) handleEsc(mode);
      });
    },

    showTitle() {
      stopCreditsRoll();
      closeSettings(true);
      closeConfirm(true);
      if (state.mode !== MODES.TITLE) {
        state.setMode(MODES.TITLE); // MODE_CHANGED listener refreshes + music
      } else {
        syncLayers(MODES.TITLE);
        refreshTitleMenu();
        closeTitleLoad(true);
        bus.emit(EVT.MUSIC_MOOD, { mood: 'title' });
      }
      sfx('ui_open');
    },
  };

  return api;
}
