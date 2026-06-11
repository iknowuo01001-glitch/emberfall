// ui/charCreate.js — character creation: name, class cards, live pedestal preview (owner: charCreate)
import * as THREE from 'three';
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';
import { mulberry32 } from '../core/utils.js';

const ATTR_ROWS = [['vig', 'VIG'], ['str', 'STR'], ['agi', 'AGI'], ['int', 'INT']];
const ATTR_MAX = 12;

const CSS = `
#cc-root { position: absolute; inset: 0; pointer-events: none; z-index: 55; opacity: 0; transition: opacity .45s ease; }
#cc-root.open { opacity: 1; pointer-events: auto; }
#cc-root .cc-shade {
  position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(90deg, rgba(2,1,0,.32) 0%, rgba(2,1,0,0) 26%, rgba(2,1,0,0) 46%, rgba(4,3,2,.55) 62%, rgba(4,3,2,.92) 100%);
}
#cc-root .cc-panel {
  position: absolute; top: 0; right: 0; bottom: 0; width: min(560px, 47vw); min-width: 420px;
  padding: 26px 34px 22px; overflow-y: auto; pointer-events: auto;
  background: linear-gradient(270deg, rgba(14,11,8,.97) 72%, rgba(14,11,8,.78));
  border-left: 1px solid var(--panel-border);
  box-shadow: -20px 0 60px rgba(0,0,0,.55), inset 1px 0 0 rgba(200,162,74,.14);
  scrollbar-width: thin; scrollbar-color: var(--gold-dim) #1a1410;
}
#cc-root .cc-panel::-webkit-scrollbar { width: 8px; }
#cc-root .cc-panel::-webkit-scrollbar-track { background: #14100a; }
#cc-root .cc-panel::-webkit-scrollbar-thumb { background: #4a3b22; border: 1px solid #2a2010; }
#cc-root .cc-h {
  font-variant: small-caps; letter-spacing: .3em; text-indent: .3em; color: var(--gold);
  font-size: 22px; text-align: center; margin-bottom: 4px; text-shadow: 0 0 16px rgba(200,162,74,.3);
}
#cc-root .cc-sub { text-align: center; font-style: italic; color: #8a7a5c; font-size: 12.5px; margin-bottom: 18px; }
#cc-root .cc-label { font-size: 11px; letter-spacing: .3em; text-transform: uppercase; color: var(--gold-dim); margin: 12px 0 6px; }
#cc-root .cc-name {
  width: 100%; background: #16100a; border: 1px solid #4a3b22; color: var(--parchment);
  font: inherit; font-size: 18px; padding: 9px 12px; letter-spacing: .08em;
}
#cc-root .cc-name:focus { border-color: var(--gold-dim); outline: none; box-shadow: 0 0 12px rgba(200,162,74,.18); }
#cc-root .cc-cards { display: flex; flex-direction: column; gap: 11px; margin: 6px 0 16px; }
#cc-root .cc-card {
  border: 1px solid #3a2e1a; background: rgba(255,240,200,.025); padding: 13px 16px 11px;
  cursor: pointer; position: relative; transition: border-color .2s, background .2s, box-shadow .2s;
}
#cc-root .cc-card:hover { border-color: var(--gold-dim); background: rgba(200,162,74,.05); }
#cc-root .cc-card.sel {
  border-color: var(--gold); background: rgba(200,162,74,.07);
  box-shadow: 0 0 18px rgba(200,162,74,.18), inset 0 0 26px rgba(200,162,74,.05);
}
#cc-root .cc-card.sel::after { content: ''; position: absolute; inset: 4px; border: 1px solid rgba(200,162,74,.28); pointer-events: none; }
#cc-root .cc-card-name { color: var(--gold); font-variant: small-caps; font-size: 19px; letter-spacing: .18em; }
#cc-root .cc-card-tag { font-style: italic; color: #b9a98a; font-size: 12.5px; margin: 1px 0 8px; }
#cc-root .cc-card-desc { font-size: 12.5px; color: #a89c80; line-height: 1.55; margin-bottom: 10px; }
#cc-root .cc-attrs { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 18px; margin-bottom: 10px; }
#cc-root .cc-attr { display: flex; align-items: center; gap: 7px; font-size: 10.5px; color: #8a7a5c; letter-spacing: .12em; }
#cc-root .cc-attr b { width: 27px; font-weight: 400; color: #8a7a5c; }
#cc-root .cc-attr em { width: 16px; font-style: normal; color: var(--parchment); text-align: right; }
#cc-root .cc-bar { flex: 1; height: 5px; background: #241c10; border: 1px solid rgba(58,46,26,.8); position: relative; }
#cc-root .cc-bar i {
  position: absolute; top: 0; bottom: 0; left: 0;
  background: linear-gradient(90deg, #7a5c20, var(--gold)); box-shadow: 0 0 6px rgba(200,162,74,.4);
}
#cc-root .cc-abil { display: flex; align-items: center; gap: 11px; padding-top: 9px; border-top: 1px solid rgba(74,59,34,.5); }
#cc-root .cc-abil svg { width: 27px; height: 27px; color: var(--gold); flex: none; filter: drop-shadow(0 0 5px rgba(200,162,74,.4)); }
#cc-root .cc-abil .lbl { display: block; color: #8a7a5c; font-size: 10px; letter-spacing: .24em; text-transform: uppercase; }
#cc-root .cc-abil .nm { font-size: 14px; color: var(--parchment); letter-spacing: .06em; }
#cc-root .cc-begin {
  display: block; width: 100%; margin-top: 4px; padding: 13px; cursor: pointer;
  font: inherit; font-size: 17px; font-variant: small-caps; letter-spacing: .26em; text-indent: .26em;
  color: #1a1206; background: linear-gradient(180deg, #d8b56a, #9a7a32);
  border: 1px solid #e8cd8a; font-weight: 600; transition: all .18s;
}
#cc-root .cc-begin:hover { filter: brightness(1.12); box-shadow: 0 0 22px rgba(200,162,74,.5); }
#cc-root .cc-begin:disabled { opacity: .4; cursor: default; filter: none; box-shadow: none; }
#cc-root .cc-foot { margin-top: 14px; text-align: center; color: #6b5f4b; font-size: 11.5px; letter-spacing: .12em; }
#cc-root .cc-kbd {
  display: inline-block; min-width: 30px; text-align: center; padding: 1px 7px; margin-right: 6px;
  border: 1px solid var(--gold-dim); border-radius: 3px; background: #1a1410; color: var(--gold); font-size: 11px;
}
`;

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function abilityIconSVG(ab) {
  const head = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">';
  const id = ab?.id ?? '', kind = ab?.kind ?? '';
  if (id === 'cleave' || kind === 'meleeArc') {
    return head +
      '<path d="M4.5 4.5a15 15 0 0 1 15 15" stroke-dasharray="2.4 3.2" opacity=".6"/>' +
      '<path d="M5.5 18.5L14.5 9.5"/>' +
      '<path d="M14.5 9.5l4-5.5-5.5 4z" fill="currentColor" stroke="none" opacity=".85"/>' +
      '<path d="M8.2 13.4l2.4 2.4M5.5 18.5l-2 .6.6-2z"/></svg>';
  }
  if (id === 'firebolt' || kind === 'groundAoe') {
    return head +
      '<path d="M12 2.6c2.5 4 6 6 6 10.9a6 6 0 1 1-12 0c0-4.9 3.5-6.9 6-10.9Z"/>' +
      '<path d="M12 11.2c1.4 1.7 2.4 2.7 2.4 4.4a2.4 2.4 0 1 1-4.8 0c0-1.7 1-2.7 2.4-4.4Z" fill="currentColor" stroke="none" opacity=".8"/></svg>';
  }
  if (id === 'piercingShot' || kind === 'projectile') {
    return head +
      '<path d="M3.5 12h15.2"/>' +
      '<path d="M19.5 12l-4.6-3.7M19.5 12l-4.6 3.7"/>' +
      '<path d="M3.5 12l3-2.4M3.5 12l3 2.4M6.8 12l2.7-2.1M6.8 12l2.7 2.1" opacity=".65"/></svg>';
  }
  return head +
    '<path d="M12 3v18M3 12h18" opacity=".5"/>' +
    '<path d="M12 6.5l1.6 3.9 3.9 1.6-3.9 1.6-1.6 3.9-1.6-3.9L6.5 12l3.9-1.6z" fill="currentColor" stroke="none" opacity=".85"/></svg>';
}

export function createCharCreate(Game) {
  const state = Game.state;

  // dom
  let root = null, nameInput = null, beginBtn = null, cardsWrap = null;
  const cardEls = {};
  let selected = 'knight';

  // preview
  let rig = null, light = null;
  let rigRot = 0;
  let pedX = -27.2, pedY = 0, pedZ = 42.4, camBase = 0;
  let nameTimer = 0;

  const sfx = (name) => bus.emit(EVT.SFX, { name });

  // ------------------------------------------------------------ data helpers
  const classes = () => Game.data.CLASSES ?? {};

  function resolveItemId(id) {
    const ITEMS = Game.data.ITEMS;
    if (!id || !ITEMS || ITEMS[id]) return id;
    for (const k in ITEMS) if (k.startsWith(id)) return k; // tolerate data drift (itm_staff_ash -> itm_staff_ashwood)
    return id;
  }

  // exact same palette roll as entities/player.js buildRig, so the preview matches the spawn
  function pickPalette(cls, name) {
    const app = cls?.appearance;
    const rng = mulberry32(hashStr(`${name}|${cls?.id ?? ''}`));
    const pick = (arr) => (arr?.length ? arr[Math.floor(rng() * arr.length)] : undefined);
    return { hair: pick(app?.hair), skin: pick(app?.skin), cloth: pick(app?.cloth) };
  }

  const currentName = () => {
    let nm = (nameInput?.value ?? '').trim().slice(0, 16);
    return nm || 'Wanderer';
  };

  // ------------------------------------------------------------ preview rig
  function findPedestal() {
    let px = -30, pz = 40; // hearth shrine fallback (data/worldLayout.js)
    const pois = Game.data.WORLD?.pois;
    if (Array.isArray(pois)) {
      const shrine = pois.find((p) => p.id === 'poi_shrine_village') ??
        pois.find((p) => p.type === 'shrine' && p.region === 'village') ??
        pois.find((p) => p.type === 'shrine');
      if (Array.isArray(shrine?.pos)) { px = shrine.pos[0]; pz = shrine.pos[1]; }
    }
    // step a few paces off the shrine stone so the rig stands clear of it
    pedX = px + 2.8; pedZ = pz + 2.4;
    pedY = Game.world.terrain?.getHeight?.(pedX, pedZ) ?? 0;
    camBase = Math.atan2(pedX, pedZ); // outward from the village center -> camera looks back over the roofs
  }

  function disposeRig() {
    const scene = Game.engine?.scene;
    if (rig?.group) {
      scene?.remove(rig.group);
      rig.group.traverse((o) => {
        o.geometry?.dispose?.();
        const m = o.material;
        if (Array.isArray(m)) m.forEach((mm) => mm?.dispose?.());
        else m?.dispose?.();
      });
      rig.dispose?.();
    }
    rig = null;
  }

  function disposeLight() {
    const scene = Game.engine?.scene;
    if (light) { scene?.remove(light); light.dispose?.(); }
    light = null;
  }

  function buildPreview() {
    disposeRig();
    const scene = Game.engine?.scene;
    const cls = classes()[selected];
    if (!scene || !cls) return;
    const equipment = {};
    for (const [slot, id] of Object.entries(cls.startGear ?? {})) equipment[slot] = resolveItemId(id);
    try {
      rig = Game.factories.characterMesh?.build?.({
        kind: 'player',
        clazz: cls.id,
        name: currentName(),
        palette: pickPalette(cls, currentName()),
        equipment,
      }) ?? null;
    } catch (err) {
      console.error('[charCreate] preview build failed:', err);
      rig = null;
    }
    if (!rig?.group) { rig = null; return; }
    rig.group.position.set(pedX, pedY, pedZ);
    rig.group.rotation.y = rigRot;
    scene.add(rig.group);
    rig.playAnim?.('idle');
  }

  function buildLight() {
    disposeLight();
    const scene = Game.engine?.scene;
    if (!scene) return;
    light = new THREE.PointLight(0xe8b06a, 14, 11, 1.9);
    const a = camBase + 0.7;
    light.position.set(pedX + Math.sin(a) * 1.9, pedY + 2.3, pedZ + Math.cos(a) * 1.9);
    scene.add(light);
  }

  // ------------------------------------------------------------ starting kit (spec'd shapes + guards)
  function giveItem(id, count) {
    if (!id) return;
    const inv = Game.systems.inventory;
    if (inv?.addItem) {
      try { inv.addItem(id, count ?? 1); return; } catch (err) { console.error('[charCreate] addItem failed:', err); }
    }
    // direct-state fallback for partial boots (inventory module absent)
    const p = state.player;
    const def = Game.data.ITEMS?.[id];
    const stack = def?.stack ?? 1;
    if (stack > 1) {
      const existing = p.inventory.find((e) => e?.id === id);
      if (existing) { existing.count += count ?? 1; return; }
    }
    if (p.inventory.length < 40) p.inventory.push({ id, count: count ?? 1 });
  }

  const equippedId = (v) => (typeof v === 'string' ? v : v?.id);

  function equipItem(slot, id) {
    if (!id) return;
    const p = state.player;
    const inv = Game.systems.inventory;
    if (inv?.equip) {
      try { inv.equip(id); } catch { /* try other call shape below */ }
      if (equippedId(p.equipment?.[slot]) === id) return;
      const idx = p.inventory.findIndex((e) => (e?.id ?? e) === id);
      if (idx >= 0) {
        try { inv.equip(idx); } catch { /* fall through */ }
        if (equippedId(p.equipment?.[slot]) === id) return;
      }
    }
    // direct-state fallback: equipment holds the inventory-item ref
    const ref = p.inventory.find((e) => (e?.id ?? e) === id) ?? { id, count: 1 };
    p.equipment[slot] = ref;
    bus.emit(EVT.ITEM_EQUIPPED, { slot, id });
  }

  function fallbackMax(kind, attrs, level) {
    const f = Game.data.BALANCE?.derived;
    if (kind === 'hp') {
      const d = f?.maxHp;
      return d ? d.base + d.perVig * attrs.vig + d.perLevel * (level - 1) : 100;
    }
    if (kind === 'stamina') {
      const d = f?.maxStamina;
      return d ? d.base + d.perAgi * attrs.agi + d.perVig * attrs.vig : 100;
    }
    const d = f?.maxMana;
    return d ? d.base + d.perInt * attrs.int : 50;
  }

  // ------------------------------------------------------------ begin
  function begin() {
    const cls = classes()[selected];
    if (!cls) return;
    const nm = currentName();
    const p = state.player;

    // fresh-slate player (New Game semantics; object identity preserved for saveload)
    p.name = nm;
    p.clazz = cls.id;
    p.level = 1; p.xp = 0;
    p.attributes = { ...cls.attributes };
    p.unspentAttr = 0; p.unspentSkill = 0;
    p.skills = {};
    p.abilities = [cls.startAbility ?? null, null, null, null];
    p.derived = {};
    p.inventory.length = 0;
    p.equipment = { weapon: null, head: null, chest: null, legs: null, trinket: null };
    p.gold = 0;
    p.quests = {}; p.flags = {};
    p.discovered = []; p.kills = {};
    p.playSeconds = 0;
    state.time.day = 1; state.time.hour = 9.0;

    for (const [slot, id] of Object.entries(cls.startGear ?? {})) {
      const rid = resolveItemId(id);
      giveItem(rid, 1);
      equipItem(slot, rid);
    }
    for (const it of cls.startItems ?? []) giveItem(it.id, it.count ?? 1);

    Game.systems.progression?.recompute?.();
    p.hp = p.derived?.maxHp || fallbackMax('hp', p.attributes, p.level);
    p.stamina = p.derived?.maxStamina || fallbackMax('stamina', p.attributes, p.level);
    p.mana = p.derived?.maxMana || fallbackMax('mana', p.attributes, p.level);

    const h = Game.world.terrain?.getHeight?.(0, 14) ?? 1;
    p.pos = [0, h, 14];
    p.rotY = Math.PI; // facing the village well

    sfx('shrine');
    state.setMode(MODES.PLAYING); // MODE_CHANGED cleanup removes the temp rig
    bus.emit(EVT.GAME_STARTED, { newGame: true });
    Game.input?.setPointerLockDesired?.(true);
  }

  function back() {
    sfx('ui_close');
    if (Game.ui.menus?.showTitle) Game.ui.menus.showTitle();
    else state.setMode(MODES.TITLE);
  }

  // ------------------------------------------------------------ dom
  function el(tag, cls, parent, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    parent?.appendChild(n);
    return n;
  }

  function buildCards() {
    cardsWrap.replaceChildren();
    const all = classes();
    const ids = Object.keys(all);
    if (!ids.length) {
      el('div', 'cc-card-desc', cardsWrap, 'No classes data loaded — the road must wait.');
      if (beginBtn) beginBtn.disabled = true;
      return;
    }
    if (!all[selected]) selected = ids[0];
    const ABILITIES = Game.data.ABILITIES ?? {};
    for (const id of ids) {
      const cls = all[id];
      const card = el('div', 'cc-card', cardsWrap);
      cardEls[id] = card;
      el('div', 'cc-card-name', card, cls.name ?? id);
      el('div', 'cc-card-tag', card, cls.tagline ?? '');
      el('div', 'cc-card-desc', card, cls.desc ?? '');
      const attrs = el('div', 'cc-attrs', card);
      for (const [key, label] of ATTR_ROWS) {
        const rowEl = el('div', 'cc-attr', attrs);
        el('b', '', rowEl, label);
        const bar = el('span', 'cc-bar ef-bar', rowEl);
        const fill = el('i', 'ef-bar-fill', bar);
        const v = cls.attributes?.[key] ?? 0;
        fill.style.width = Math.round(Math.min(1, v / ATTR_MAX) * 100) + '%';
        el('em', '', rowEl, String(v));
      }
      const ab = ABILITIES[cls.startAbility];
      const abilRow = el('div', 'cc-abil', card);
      const ic = el('span', '', abilRow);
      ic.innerHTML = abilityIconSVG(ab ?? { id: cls.startAbility });
      const txt = el('span', '', abilRow);
      el('span', 'lbl', txt, 'Starting Art');
      el('span', 'nm', txt, ab?.name ?? cls.startAbility ?? '—');
      card.addEventListener('click', () => selectClass(id));
    }
    syncCardSel();
  }

  function syncCardSel() {
    for (const id in cardEls) cardEls[id].classList.toggle('sel', id === selected);
  }

  function selectClass(id) {
    if (id === selected || !classes()[id]) return;
    selected = id;
    sfx('ui_click');
    syncCardSel();
    buildPreview();
  }

  function buildDOM() {
    const host = document.getElementById('ui-root') ?? document.body;
    if (!document.getElementById('cc-style')) {
      const style = document.createElement('style');
      style.id = 'cc-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    root = el('div', '', host);
    root.id = 'cc-root';
    el('div', 'cc-shade', root);
    const panel = el('div', 'cc-panel ef-panel ef-scroll', root);
    el('div', 'cc-h ef-title', panel, 'The Wanderer');
    el('div', 'cc-sub', panel, 'Arrived with the first frost. The village does not ask about the road behind.');

    el('div', 'cc-label', panel, 'Name');
    nameInput = el('input', 'cc-name', panel);
    nameInput.type = 'text';
    nameInput.maxLength = 16;
    nameInput.value = 'Wanderer';
    nameInput.spellcheck = false;
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); nameInput.blur(); }
      if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); }
      e.stopPropagation();
    });
    nameInput.addEventListener('input', () => {
      // the palette roll is seeded by name|class — refresh the preview, gently
      clearTimeout(nameTimer);
      nameTimer = setTimeout(() => { if (state.mode === MODES.CHARCREATE) buildPreview(); }, 400);
    });

    el('div', 'cc-label', panel, 'Calling');
    cardsWrap = el('div', 'cc-cards', panel);

    beginBtn = el('button', 'cc-begin ef-btn primary', panel, 'Begin the Tale');
    beginBtn.type = 'button';
    beginBtn.addEventListener('click', () => { sfx('ui_click'); begin(); });

    const foot = el('div', 'cc-foot', panel);
    const kbd = el('span', 'cc-kbd ef-kbd', foot, 'Esc');
    foot.appendChild(kbd);
    foot.appendChild(document.createTextNode('Return to title'));

    root.addEventListener('mouseover', (e) => {
      if (e.target.closest?.('.cc-card, .cc-begin')) sfx('ui_hover');
    });

    buildCards();
  }

  // ------------------------------------------------------------ open / close
  function openUI() {
    if (!root) return;
    buildCards(); // refresh in case data arrived late
    root.classList.add('open');
    findPedestal();
    buildLight();
    buildPreview();
    sfx('ui_open');
    if (!Game.player) Game.input?.setPointerLockDesired?.(false);
  }

  function closeUI() {
    clearTimeout(nameTimer);
    root?.classList.remove('open');
    disposeRig();
    disposeLight();
  }

  // ------------------------------------------------------------ api
  return {
    name: 'charCreate',

    init() {
      buildDOM();
      bus.on(EVT.MODE_CHANGED, ({ mode, prev }) => {
        if (mode === MODES.CHARCREATE) openUI();
        else if (prev === MODES.CHARCREATE) closeUI();
      });

      bus.on(EVT.TICK, ({ dt, t }) => {
        if (state.mode !== MODES.CHARCREATE) return;
        if (Game.input?.pressed?.('pause')) { back(); return; }
        if (rig) {
          rigRot += dt * 0.35; // slow pedestal turn
          rig.group.rotation.y = rigRot;
          rig.update?.(dt);
        }
        const cam = Game.engine?.camera;
        if (cam) {
          const a = camBase + Math.sin(t * 0.13) * 0.16;
          const d = 3.25;
          cam.position.set(
            pedX + Math.sin(a) * d,
            pedY + 1.52 + Math.sin(t * 0.09) * 0.06,
            pedZ + Math.cos(a) * d,
          );
          cam.lookAt(pedX, pedY + 0.95, pedZ);
        }
      });
    },

    show() {
      if (state.mode !== MODES.CHARCREATE) state.setMode(MODES.CHARCREATE); // listener opens the UI
      else openUI();
    },
  };
}
