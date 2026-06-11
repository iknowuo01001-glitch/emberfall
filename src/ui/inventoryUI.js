// ui/inventoryUI.js — inventory screen: paper-doll equipment, 40-slot pack grid, character sheet (owner: inventory-ui)
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';
import { ITEMS } from '../data/items.js';
import { BALANCE } from '../data/balance.js';
import { CLASSES } from '../data/classes.js';

const EQUIP_SLOTS = ['weapon', 'head', 'chest', 'legs', 'trinket'];
const SLOT_LABELS = { weapon: 'Weapon', head: 'Head', chest: 'Chest', legs: 'Legs', trinket: 'Trinket' };
const GRID_SLOTS = 40;
const TIER_FALLBACK = { common: '#9aa0a6', fine: '#6fbf73', rare: '#5a8fd6', epic: '#a96fd6', legendary: '#d6932f' };
const ATTR_LABELS = { vig: 'Vigour', str: 'Strength', agi: 'Agility', int: 'Intellect' };
const SCALING_LABELS = { str: 'Strength', agi: 'Agility', int: 'Intellect' };
const STATUS_LABELS = { burn: 'Burn', bleed: 'Bleed', poison: 'Poison', chill: 'Chill', stun: 'Stun' };

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

export function createInventoryUI(Game) {
  // ------------------------------------------------------------ module state
  let root = null;
  let tip = null;
  let visible = false;
  let dirty = true;
  let lastHoverSfx = 0;
  let extBuildIcon = null; // optional shared icon painter from ./icons.js (adopted if present)

  // cached DOM refs (built once in init, mutated on refresh)
  const gridCells = [];   // {el, cv, ct, key}
  const dollCells = {};   // slotName -> {el, cv, lab, key}
  const sheet = {};       // named refs into the character sheet
  const attrRows = {};    // attrKey -> {valEl, btn}

  const tierColor = (t) => Game.data?.BALANCE?.tierColor?.[t] || BALANCE?.tierColor?.[t] || TIER_FALLBACK[t] || TIER_FALLBACK.common;
  const sfx = (name) => bus.emit(EVT.SFX, { name });
  const notify = (text, type = 'info') => bus.emit(EVT.NOTIFY, { text, type });
  const player = () => Game.state?.player ?? {};
  const itemDef = (id) => (Game.data?.ITEMS?.[id]) || ITEMS[id] || null;
  const refId = (ref) => (typeof ref === 'string' ? ref : ref?.id ?? null);

  // ----------------------------------------------------------- derived stats
  // Reads progression's recomputed values; falls back to BALANCE formulas so the
  // sheet stays meaningful during partial boots (display only).
  function equipmentArmor() {
    const eq = player().equipment || {};
    let armor = 0;
    for (const s of EQUIP_SLOTS) {
      const def = itemDef(refId(eq[s]));
      if (def?.armor) armor += def.armor;
    }
    return armor;
  }
  function getDerived() {
    const p = player();
    const d = p.derived;
    if (d && Number.isFinite(d.maxHp)) return d;
    const a = p.attributes || { vig: 5, str: 5, agi: 5, int: 5 };
    const f = BALANCE.derived;
    return {
      maxHp: f.maxHp.base + f.maxHp.perVig * (a.vig ?? 5) + f.maxHp.perLevel * ((p.level ?? 1) - 1),
      maxStamina: f.maxStamina.base + f.maxStamina.perAgi * (a.agi ?? 5) + f.maxStamina.perVig * (a.vig ?? 5),
      maxMana: f.maxMana.base + f.maxMana.perInt * (a.int ?? 5),
      meleeDmgMult: 1 + f.meleeDmgMult.perStr * (a.str ?? 5),
      spellDmgMult: 1 + f.spellDmgMult.perInt * (a.int ?? 5),
      critChance: f.critChance.base + f.critChance.perAgi * (a.agi ?? 5),
      armor: equipmentArmor(),
      moveSpeedMult: 1,
    };
  }
  function weaponDef() { return itemDef(refId(player().equipment?.weapon)); }

  function xpProgress() {
    const p = player();
    const steps = BALANCE.xpForLevel;
    const lvl = Math.max(1, p.level ?? 1);
    const need = steps[Math.min(lvl, steps.length - 1)] || 100;
    let have = p.xp ?? 0;
    if (have > need) {
      // progression may track lifetime XP — rebase onto the current level step
      let base = 0;
      for (let l = 1; l < lvl; l++) base += steps[l] ?? 0;
      if (have >= base) have -= base;
    }
    return { have: Math.max(0, Math.min(Math.round(have), need)), need };
  }

  // ------------------------------------------------------------- icon painter
  // Local procedural canvas icons (adopts ./icons.js buildIcon when available).
  function paintIcon(cv, def) {
    const S = 72;
    cv.width = S; cv.height = S;
    const g = cv.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, S, S);
    const hue = def?.icon?.hue ?? 40;
    const base = def?.icon?.base || 'ore';
    const main = `hsl(${hue},36%,56%)`;
    const mid = `hsl(${hue},32%,40%)`;
    const dark = `hsl(${hue},28%,22%)`;
    const lite = `hsl(${hue},48%,74%)`;
    g.save();
    g.translate(S / 2, S / 2);
    g.scale(1.32, 1.32);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    // grounding shadow
    g.fillStyle = 'rgba(0,0,0,0.30)';
    g.beginPath(); g.ellipse(0, 22, 15, 4, 0, 0, Math.PI * 2); g.fill();

    const poly = (pts, fill, stroke) => {
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.closePath();
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.4; g.stroke(); }
    };
    const line = (x1, y1, x2, y2, color, w) => {
      g.strokeStyle = color; g.lineWidth = w;
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    };
    const circle = (x, y, r, fill, stroke, w = 1.6) => {
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = w; g.stroke(); }
    };
    const blade = (wHalf, top, bottom) => {
      poly([[0, top], [wHalf, top + 7], [wHalf, bottom], [-wHalf, bottom], [-wHalf, top + 7]], main, dark);
      line(0, top + 3, 0, bottom - 1, lite, 1.1);
    };
    const hilt = (y, guardW) => {
      poly([[-guardW, y], [guardW, y], [guardW, y + 3.4], [-guardW, y + 3.4]], '#8a6f33', '#3a2c12');
      poly([[-2, y + 3.4], [2, y + 3.4], [2, y + 13], [-2, y + 13]], '#4a3322', '#241708');
      circle(0, y + 15.5, 2.8, '#c8a24a', '#3a2c12', 1.2);
    };

    switch (base) {
      case 'sword': blade(3.6, -23, 5); hilt(5, 9); break;
      case 'greatsword': blade(5, -26, 7); hilt(7, 12); break;
      case 'dagger': blade(3, -10, 6); hilt(6, 7); break;
      case 'axe': {
        line(-7, 21, 7, -17, '#5a4226', 3.4);
        poly([[5, -19], [21, -13], [17, 1], [3, -6]], main, dark);
        line(18, -10, 15, -2, lite, 1.2);
        break;
      }
      case 'bow': {
        g.strokeStyle = '#6e5230'; g.lineWidth = 3;
        g.beginPath(); g.arc(-3, 0, 21, -Math.PI / 2.6, Math.PI / 2.6); g.stroke();
        line(4.5, -19, 4.5, 19, '#cfc4a4', 1.1);
        line(-14, 0, 12, 0, main, 1.6);
        poly([[12, 0], [7, -2.6], [7, 2.6]], lite, null);
        break;
      }
      case 'staff': {
        line(-5, 22, 3, -14, '#5a4226', 3.2);
        circle(4.5, -17, 5, mid, dark, 1.6);
        circle(4.5, -17, 2.2, lite, null);
        line(0, -10, 8, -12, '#3a2c12', 1.6);
        break;
      }
      case 'helm': {
        g.beginPath(); g.arc(0, -1, 13, Math.PI, 0); g.lineTo(13, 10); g.lineTo(-13, 10); g.closePath();
        g.fillStyle = main; g.fill(); g.strokeStyle = dark; g.lineWidth = 1.6; g.stroke();
        poly([[-13, 2], [13, 2], [13, 5.4], [-13, 5.4]], dark, null);
        line(0, -14, 0, -19, mid, 2.6);
        break;
      }
      case 'chest': {
        poly([[-12, -14], [-4, -10], [4, -10], [12, -14], [14, -2], [9, 14], [-9, 14], [-14, -2]], main, dark);
        line(0, -10, 0, 13, dark, 1.4);
        line(-9, -2, 9, -2, mid, 1.4);
        break;
      }
      case 'legs': {
        poly([[-11, -14], [-3, -14], [-2, 4], [-4, 18], [-11, 18], [-12, 4]], main, dark);
        poly([[3, -14], [11, -14], [12, 4], [11, 18], [4, 18], [2, 4]], main, dark);
        line(-7.5, 2, -7.5, 6, dark, 1.4); line(7.5, 2, 7.5, 6, dark, 1.4);
        break;
      }
      case 'ring': {
        circle(0, 4, 10, null, main, 4.4);
        circle(0, 4, 10, null, dark, 1.1);
        poly([[0, -12], [5, -7], [0, -2], [-5, -7]], lite, dark);
        break;
      }
      case 'amulet': {
        g.strokeStyle = '#8a6f33'; g.lineWidth = 1.8;
        g.beginPath(); g.arc(0, -8, 12, Math.PI * 0.15, Math.PI * 0.85, true); g.stroke();
        poly([[0, -2], [7, 6], [0, 17], [-7, 6]], main, dark);
        circle(0, 6.5, 2.4, lite, null);
        break;
      }
      case 'potion': {
        poly([[-3.4, -18], [3.4, -18], [3.4, -10], [-3.4, -10]], '#7d7058', '#241708');
        circle(0, 6, 11.5, 'rgba(220,228,235,0.22)', '#404a50', 1.5);
        g.beginPath(); g.arc(0, 6, 9.4, Math.PI * 0.05, Math.PI * 0.95);
        g.lineTo(-9.3, 6); g.closePath(); g.fillStyle = main; g.fill();
        circle(-3.4, 1.6, 1.6, 'rgba(255,255,255,0.5)', null);
        poly([[-4, -21], [4, -21], [3.4, -17], [-3.4, -17]], '#5a4226', '#241708');
        break;
      }
      case 'stew': {
        g.beginPath(); g.arc(0, 2, 13, 0, Math.PI); g.closePath();
        g.fillStyle = '#5a4226'; g.fill(); g.strokeStyle = '#241708'; g.lineWidth = 1.6; g.stroke();
        g.beginPath(); g.ellipse(0, 2, 13, 3.4, 0, 0, Math.PI * 2); g.fillStyle = main; g.fill();
        g.strokeStyle = 'rgba(216,205,180,0.6)'; g.lineWidth = 1.4;
        for (const ox of [-5, 1, 7]) {
          g.beginPath(); g.moveTo(ox, -4); g.quadraticCurveTo(ox + 2.4, -9, ox, -14); g.stroke();
        }
        break;
      }
      case 'pelt': {
        poly([[-13, -12], [-4, -16], [5, -13], [13, -8], [10, 8], [3, 16], [-6, 13], [-12, 3]], main, dark);
        g.strokeStyle = mid; g.lineWidth = 1.1;
        for (let i = -2; i <= 2; i++) line(i * 4.4, -8, i * 4.4 + 2.4, 8, mid, 1.05);
        break;
      }
      case 'ore': {
        poly([[-13, 8], [-9, -6], [0, -2], [-2, 10]], mid, dark);
        poly([[-2, 10], [0, -7], [12, -2], [11, 11]], main, dark);
        poly([[1, -7], [6, -14], [11, -4]], lite, dark);
        break;
      }
      case 'herb': {
        line(0, 18, 1, -14, '#4d5a35', 2.2);
        for (const [ox, oy, rot] of [[-6, -2, -0.8], [6.4, -6, 0.85], [-1, -14, 0.06]]) {
          g.save(); g.translate(ox, oy); g.rotate(rot);
          g.beginPath(); g.ellipse(0, 0, 7, 3.2, 0, 0, Math.PI * 2);
          g.fillStyle = main; g.fill(); g.strokeStyle = dark; g.lineWidth = 1.1; g.stroke();
          g.restore();
        }
        break;
      }
      case 'key': {
        circle(0, -10, 6.4, null, main, 3.4);
        line(0, -3.6, 0, 17, main, 3.2);
        line(0, 11, 6, 11, main, 2.8);
        line(0, 16, 5, 16, main, 2.8);
        break;
      }
      case 'sigil': {
        circle(0, 0, 14, mid, dark, 1.7);
        line(-8, 1, 8, 1, lite, 1.7);
        for (const ox of [-6, -2, 2, 6]) line(ox, -2.6, ox, 4.6, lite, 1.3);
        break;
      }
      case 'lantern': {
        g.strokeStyle = '#5b513e'; g.lineWidth = 1.8;
        g.beginPath(); g.arc(0, -13, 5.4, Math.PI, 0); g.stroke();
        poly([[-8, -9], [8, -9], [10, 12], [-10, 12]], 'rgba(20,14,8,0.85)', '#5b513e');
        circle(0, 2, 4.6, '#e8b75a', null);
        circle(0, 2, 7.6, 'rgba(232,183,90,0.30)', null);
        poly([[-10, 12], [10, 12], [8, 16], [-8, 16]], '#5b513e', '#241708');
        break;
      }
      case 'shard': {
        poly([[0, -20], [8, -4], [3, 18], [-5, 14], [-8, -6]], main, dark);
        line(0, -16, -2, 12, lite, 1.3);
        circle(0, 0, 13, `hsla(${hue},70%,60%,0.16)`, null);
        break;
      }
      case 'crown': {
        poly([[-13, 10], [-13, -4], [-7, 3], [0, -12], [7, 3], [13, -4], [13, 10]], '#b08a3a', '#4a3312');
        line(-13, 10, 13, 10, '#4a3312', 2);
        for (const ox of [-8, 0, 8]) circle(ox, 7, 1.7, `hsl(${hue},75%,58%)`, null);
        break;
      }
      default: { // unknown base — humble sack
        poly([[-9, -10], [9, -10], [13, 14], [-13, 14]], mid, dark);
        line(-9, -10, 9, -10, dark, 3);
        break;
      }
    }
    g.restore();
  }

  function buildIconInto(holder, def) {
    if (extBuildIcon) {
      try {
        const n = extBuildIcon(def, 40);
        if (n instanceof HTMLElement) {
          holder.replaceChildren(n);
          n.classList.add('inv-ic');
          return;
        }
      } catch { /* fall through to local painter */ }
    }
    let cv = holder.firstChild;
    if (!(cv instanceof HTMLCanvasElement)) {
      cv = document.createElement('canvas');
      cv.className = 'inv-ic';
      holder.replaceChildren(cv);
    }
    paintIcon(cv, def);
  }

  // ------------------------------------------------------------ item actions
  function inventorySystem() { return Game.systems?.inventory ?? null; }
  function progression() { return Game.systems?.progression ?? null; }

  function localEquip(i) {
    const p = player();
    const ref = p.inventory?.[i];
    const def = itemDef(refId(ref));
    if (!def) return;
    const slot = def.slot;
    const prev = p.equipment[slot] ?? null;
    p.equipment[slot] = ref;
    if (prev) p.inventory[i] = prev;
    else p.inventory.splice(i, 1);
    progression()?.recompute?.();
    bus.emit(EVT.ITEM_EQUIPPED, { slot, id: def.id });
  }

  function localUnequip(slot) {
    const p = player();
    const ref = p.equipment?.[slot];
    if (!ref) return;
    if ((p.inventory?.length ?? 0) >= GRID_SLOTS) { notify('Your pack is full.', 'warning'); return; }
    p.inventory.push(ref);
    p.equipment[slot] = null;
    progression()?.recompute?.();
    bus.emit(EVT.ITEM_EQUIPPED, { slot, id: null });
  }

  function localUse(i) {
    const p = player();
    const ref = p.inventory?.[i];
    const def = itemDef(refId(ref));
    const use = def?.use;
    if (!use) return;
    const d = getDerived();
    if (use.heal) p.hp = Math.min(d.maxHp ?? 100, (p.hp ?? 0) + use.heal);
    if (use.mana) p.mana = Math.min(d.maxMana ?? 50, (p.mana ?? 0) + use.mana);
    if (use.stamina) p.stamina = Math.min(d.maxStamina ?? 100, (p.stamina ?? 0) + use.stamina);
    if (typeof ref === 'object' && ref) {
      ref.count = (ref.count ?? 1) - 1;
      if (ref.count <= 0) p.inventory.splice(i, 1);
    } else {
      p.inventory.splice(i, 1);
    }
    bus.emit(EVT.ITEM_USED, { id: def.id });
  }

  function localDrop(i) {
    const p = player();
    const ref = p.inventory?.[i];
    const def = itemDef(refId(ref));
    if (!def) return;
    p.inventory.splice(i, 1);
    notify(`Dropped ${def.name}.`, 'item');
  }

  function onGridClick(i) {
    const p = player();
    const ref = p.inventory?.[i];
    const def = itemDef(refId(ref));
    if (!def) return;
    if (EQUIP_SLOTS.includes(def.slot)) {
      if ((def.level ?? 1) > (p.level ?? 1)) {
        notify(`Requires level ${def.level}.`, 'warning');
        sfx('ui_close');
        return;
      }
      sfx('equip');
      const inv = inventorySystem();
      if (typeof inv?.equip === 'function') inv.equip(i);
      else localEquip(i);
    } else if (def.slot === 'consumable') {
      sfx('potion');
      const inv = inventorySystem();
      if (typeof inv?.useItem === 'function') inv.useItem(i);
      else localUse(i);
    } else {
      sfx('ui_click');
      return; // materials: nothing to do, tooltip explains
    }
    hideTip();
    refreshAll();
  }

  function onGridDrop(i) {
    const ref = player().inventory?.[i];
    const def = itemDef(refId(ref));
    if (!def) return;
    if (def.quest) {
      notify('That must not be cast aside.', 'warning');
      sfx('ui_close');
      return;
    }
    sfx('ui_click');
    const inv = inventorySystem();
    if (typeof inv?.dropItem === 'function') inv.dropItem(i);
    else localDrop(i);
    hideTip();
    refreshAll();
  }

  function onDollClick(slot) {
    const ref = player().equipment?.[slot];
    if (!ref) { sfx('ui_click'); return; }
    sfx('equip');
    const inv = inventorySystem();
    if (typeof inv?.unequip === 'function') inv.unequip(slot);
    else localUnequip(slot);
    hideTip();
    refreshAll();
  }

  function spendAttr(key) {
    const p = player();
    if ((p.unspentAttr ?? 0) <= 0) return;
    sfx('ui_click');
    const prog = progression();
    if (typeof prog?.spendAttr === 'function') {
      prog.spendAttr(key);
    } else {
      p.attributes[key] = (p.attributes[key] ?? 0) + 1;
      p.unspentAttr -= 1;
      prog?.recompute?.();
      bus.emit(EVT.ATTR_CHANGED, {});
    }
    refreshAll();
  }

  // ---------------------------------------------------------------- tooltip
  function tooltipHTML(def, ref) {
    const tc = tierColor(def.tier);
    const lines = [];
    const affixName = typeof ref === 'object' ? ref?.affix?.name : null;
    lines.push(`<div class="tt-name" style="color:${tc}">${esc(affixName ? `${affixName} ${def.name}` : def.name)}</div>`);
    const kind = def.slot === 'weapon'
      ? `${def.wtype ? def.wtype[0].toUpperCase() + def.wtype.slice(1) : 'Weapon'}`
      : def.slot === 'consumable' ? 'Consumable'
        : def.slot === 'material' ? 'Material'
          : `${SLOT_LABELS[def.slot] ?? def.slot} armor`;
    lines.push(`<div class="tt-kind"><span style="color:${tc}">${esc(def.tier ?? 'common')}</span> · ${esc(kind)}</div>`);
    const stats = [];
    if (def.dmg) stats.push(`Damage <b>${def.dmg}</b>`);
    if (def.speed && def.slot === 'weapon') stats.push(`Speed <b>×${def.speed}</b>`);
    if (def.scaling) stats.push(`Scales with <b>${esc(SCALING_LABELS[def.scaling] ?? def.scaling)}</b>`);
    if (def.armor) stats.push(`Armor <b>${def.armor}</b>`);
    if (def.bonus) for (const [k, v] of Object.entries(def.bonus)) stats.push(`<b>+${v}</b> ${esc(ATTR_LABELS[k] ?? k)}`);
    if (def.status) {
      const s = def.status;
      stats.push(`On hit: <b>${Math.round((s.chance ?? 1) * 100)}%</b> ${esc(STATUS_LABELS[s.type] ?? s.type)}${s.dps ? ` (${s.dps}/s` : ''}${s.dur ? `${s.dps ? ', ' : ' ('}${s.dur}s)` : s.dps ? ')' : ''}`);
    }
    if (def.use) {
      const u = def.use;
      const eff = [];
      if (u.heal) eff.push(`restores <b>${u.heal}</b> health`);
      if (u.mana) eff.push(`restores <b>${u.mana}</b> mana`);
      if (u.stamina) eff.push(`restores <b>${u.stamina}</b> stamina`);
      if (u.regen) eff.push(`<b>${u.regen.hps}</b> hp/s for ${u.regen.dur}s`);
      if (u.cure) eff.push(`cures ${esc(u.cure)}`);
      if (eff.length) stats.push(`Use: ${eff.join(', ')}`);
    }
    if (stats.length) lines.push(`<div class="tt-stats">${stats.join('<br>')}</div>`);
    if (def.level && def.level > 1) {
      const ok = (player().level ?? 1) >= def.level;
      lines.push(`<div class="tt-req${ok ? '' : ' bad'}">Requires level ${def.level}</div>`);
    }
    if (def.quest) lines.push('<div class="tt-quest">Quest item — cannot be dropped</div>');
    if (def.value) lines.push(`<div class="tt-val">Worth ${def.value} gold</div>`);
    if (def.desc) lines.push(`<div class="tt-desc">${esc(def.desc)}</div>`);
    return lines.join('');
  }

  function showTip(anchorEl, def, ref, hint) {
    if (!tip || !def) return;
    tip.innerHTML = tooltipHTML(def, ref) + (hint ? `<div class="tt-hint">${hint}</div>` : '');
    tip.style.display = 'block';
    const r = anchorEl.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = r.right + 12, y = r.top - 6;
    if (x + tw > window.innerWidth - 8) x = r.left - tw - 12;
    if (x < 8) x = 8;
    if (y + th > window.innerHeight - 8) y = window.innerHeight - th - 8;
    if (y < 8) y = 8;
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }
  function hideTip() { if (tip) tip.style.display = 'none'; }
  function hoverSfx() {
    const t = performance.now();
    if (t - lastHoverSfx > 70) { lastHoverSfx = t; sfx('ui_hover'); }
  }

  // ------------------------------------------------------------------ build
  function injectStyle() {
    const css = `
#ef-inventory{position:fixed;inset:0;display:none;align-items:center;justify-content:center;z-index:60;
  background:radial-gradient(ellipse at 50% 42%,rgba(20,14,8,0.62) 0%,rgba(4,3,2,0.86) 80%);
  font-family:'Palatino','Palatino Linotype','Book Antiqua',Georgia,serif;color:var(--parchment,#d8cdb4)}
#ef-inventory.open .inv-panel{opacity:1;transform:translateY(0) scale(1)}
#ef-inventory .inv-panel{position:relative;width:min(1120px,96vw);max-height:92vh;background:var(--panel,rgba(14,11,8,.92));
  border:1px solid var(--panel-border,#4a3b22);box-shadow:0 0 0 1px rgba(0,0,0,.7),0 24px 70px rgba(0,0,0,.75),inset 0 0 90px rgba(0,0,0,.55);
  padding:18px 22px 16px;opacity:0;transform:translateY(10px) scale(.985);transition:opacity .18s ease,transform .22s ease}
#ef-inventory .inv-panel::before,#ef-inventory .inv-panel::after{content:'';position:absolute;width:14px;height:14px;pointer-events:none;
  border-color:var(--gold,#c8a24a);border-style:solid}
#ef-inventory .inv-panel::before{top:5px;left:5px;border-width:1px 0 0 1px}
#ef-inventory .inv-panel::after{bottom:5px;right:5px;border-width:0 1px 1px 0}
#ef-inventory .inv-head{display:flex;align-items:baseline;gap:18px;border-bottom:1px solid var(--panel-border,#4a3b22);padding-bottom:10px;margin-bottom:14px}
#ef-inventory .ef-title{font-variant:small-caps;letter-spacing:.22em;color:var(--gold,#c8a24a);font-size:21px;text-shadow:0 1px 2px #000}
#ef-inventory .inv-gold{margin-left:auto;font-size:15px;color:#e0c987;letter-spacing:.06em;display:flex;align-items:center;gap:7px}
#ef-inventory .inv-coin{width:13px;height:13px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#f0d489,#a87e2c 70%,#5c4214);box-shadow:0 0 6px rgba(200,162,74,.5);display:inline-block}
#ef-inventory .inv-hints{display:flex;gap:10px;font-size:11.5px;color:#8d8166;align-items:center}
#ef-inventory .ef-kbd{display:inline-block;min-width:17px;text-align:center;padding:1.5px 5px;border:1px solid #5d4d2c;border-bottom-width:2px;border-radius:3px;
  background:#1d160d;color:var(--gold,#c8a24a);font-size:10.5px;letter-spacing:.04em}
#ef-inventory .inv-body{display:flex;gap:20px;align-items:stretch}
#ef-inventory .inv-col-t{font-variant:small-caps;letter-spacing:.18em;font-size:13px;color:var(--gold-dim,#8a6f33);margin-bottom:8px;text-align:center}
#ef-inventory .inv-doll{width:248px;flex:none;display:flex;flex-direction:column}
#ef-inventory .doll-stage{position:relative;flex:1;min-height:402px;border:1px solid #352a18;background:
  radial-gradient(ellipse at 50% 36%,rgba(200,162,74,0.07),transparent 65%),linear-gradient(180deg,rgba(26,19,10,.6),rgba(10,7,4,.7));}
#ef-inventory .doll-sil{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:128px;height:max(78%,300px);opacity:.9;pointer-events:none}
#ef-inventory .doll-slot{position:absolute;display:flex;flex-direction:column;align-items:center;gap:3px}
#ef-inventory .doll-slot .slot-lab{font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:#7d7058}
#ef-inventory .ef-slot{position:relative;width:48px;height:48px;flex:none;padding:0;cursor:pointer;background:linear-gradient(160deg,#1c150c,#0e0a06);
  border:1px solid #3c2f1a;box-shadow:inset 0 0 7px rgba(0,0,0,.85);transition:border-color .12s,box-shadow .12s;appearance:none;outline:none}
#ef-inventory .ef-slot:hover{border-color:var(--gold,#c8a24a);box-shadow:inset 0 0 7px rgba(0,0,0,.85),0 0 9px rgba(200,162,74,.35)}
#ef-inventory .ef-slot:active{transform:translateY(1px)}
#ef-inventory .ef-slot .inv-ic{position:absolute;inset:0;width:100%;height:100%;image-rendering:auto;pointer-events:none}
#ef-inventory .ef-slot .slot-ct{position:absolute;right:2px;bottom:1px;font-size:11px;color:#e8dcae;text-shadow:0 1px 1px #000,0 0 3px #000;font-weight:600;pointer-events:none}
#ef-inventory .ef-slot[data-tier="common"]{border-color:#4d5157}
#ef-inventory .ef-slot[data-tier="fine"]{border-color:#3f6b42;box-shadow:inset 0 0 7px rgba(0,0,0,.85),inset 0 0 9px rgba(111,191,115,.12)}
#ef-inventory .ef-slot[data-tier="rare"]{border-color:#3b5d8c;box-shadow:inset 0 0 7px rgba(0,0,0,.85),inset 0 0 9px rgba(90,143,214,.14)}
#ef-inventory .ef-slot[data-tier="epic"]{border-color:#6d4a8c;box-shadow:inset 0 0 7px rgba(0,0,0,.85),inset 0 0 10px rgba(169,111,214,.16)}
#ef-inventory .ef-slot[data-tier="legendary"]{border-color:#a8772a;box-shadow:inset 0 0 7px rgba(0,0,0,.85),inset 0 0 10px rgba(214,147,47,.22),0 0 8px rgba(214,147,47,.18)}
#ef-inventory .inv-grid-wrap{flex:none;display:flex;flex-direction:column}
#ef-inventory .inv-grid{display:grid;grid-template-columns:repeat(8,48px);grid-auto-rows:48px;gap:6px;align-content:start}
#ef-inventory .inv-count{font-size:11px;color:#7d7058;text-align:center;margin-top:8px;letter-spacing:.1em}
#ef-inventory .inv-sheet{flex:1;min-width:264px;border-left:1px solid #352a18;padding-left:20px;overflow-y:auto;max-height:64vh}
#ef-inventory .sh-name{font-size:22px;color:var(--gold,#c8a24a);font-variant:small-caps;letter-spacing:.1em;text-shadow:0 1px 2px #000}
#ef-inventory .sh-class{font-size:13px;color:#a39377;margin:2px 0 10px;letter-spacing:.08em}
#ef-inventory .ef-bar{position:relative;height:9px;background:#17110a;border:1px solid #3c2f1a;box-shadow:inset 0 1px 3px rgba(0,0,0,.9)}
#ef-inventory .ef-bar-fill{position:absolute;inset:1px auto 1px 1px;width:0%;background:linear-gradient(90deg,#7a5c20,var(--gold,#c8a24a));box-shadow:0 0 6px rgba(200,162,74,.45);transition:width .25s ease}
#ef-inventory .sh-xp-cap{font-size:11px;color:#8d8166;margin:4px 0 12px;letter-spacing:.06em}
#ef-inventory .sh-sec{font-variant:small-caps;letter-spacing:.2em;font-size:12.5px;color:var(--gold-dim,#8a6f33);
  margin:12px 0 7px;border-bottom:1px solid #2c2212;padding-bottom:3px}
#ef-inventory .sh-attr{display:flex;align-items:center;gap:8px;padding:2.5px 0;font-size:14.5px}
#ef-inventory .sh-attr .a-name{width:92px;color:#c9bb98}
#ef-inventory .sh-attr .a-val{width:30px;text-align:right;color:#efe6c8;font-weight:600}
#ef-inventory .a-plus{width:19px;height:19px;flex:none;border-radius:50%;border:1px solid var(--gold,#c8a24a);background:radial-gradient(circle at 35% 30%,#3a2c12,#1d160d);
  color:var(--gold,#c8a24a);font-size:14px;line-height:16px;cursor:pointer;display:none;align-items:center;justify-content:center;padding:0;
  animation:efAttrPulse 1.6s ease-in-out infinite}
#ef-inventory .a-plus.on{display:flex}
#ef-inventory .a-plus:hover{background:#3a2c12;box-shadow:0 0 8px rgba(200,162,74,.55)}
@keyframes efAttrPulse{0%,100%{box-shadow:0 0 3px rgba(200,162,74,.25)}50%{box-shadow:0 0 10px rgba(200,162,74,.6)}}
#ef-inventory .sh-unspent{font-size:11.5px;color:#e0c987;margin-top:4px;letter-spacing:.06em;display:none}
#ef-inventory .sh-unspent.on{display:block}
#ef-inventory .sh-stat{display:flex;justify-content:space-between;font-size:13.5px;padding:2px 0;color:#c9bb98}
#ef-inventory .sh-stat b{color:#efe6c8;font-weight:600}
#ef-inventory .ef-tooltip{position:fixed;display:none;width:262px;z-index:80;pointer-events:none;background:rgba(16,12,7,.97);
  border:1px solid var(--panel-border,#4a3b22);box-shadow:0 10px 26px rgba(0,0,0,.8),inset 0 0 24px rgba(0,0,0,.5);padding:11px 13px;font-size:12.5px;line-height:1.5}
#ef-inventory .ef-tooltip .tt-name{font-size:15.5px;font-variant:small-caps;letter-spacing:.06em}
#ef-inventory .ef-tooltip .tt-kind{color:#8d8166;font-size:11px;letter-spacing:.1em;text-transform:capitalize;margin-bottom:6px}
#ef-inventory .ef-tooltip .tt-stats{color:#cfc2a0;margin-bottom:5px}
#ef-inventory .ef-tooltip .tt-stats b{color:#efe6c8}
#ef-inventory .ef-tooltip .tt-req{color:#9aa68e;font-size:11.5px}
#ef-inventory .ef-tooltip .tt-req.bad{color:#c66a5a}
#ef-inventory .ef-tooltip .tt-quest{color:#b39bd0;font-size:11.5px}
#ef-inventory .ef-tooltip .tt-val{color:#e0c987;font-size:11.5px;margin-top:2px}
#ef-inventory .ef-tooltip .tt-desc{font-style:italic;color:#9c8f74;margin-top:7px;border-top:1px solid #2c2212;padding-top:6px}
#ef-inventory .ef-tooltip .tt-hint{color:#7d7058;font-size:10.5px;margin-top:7px;letter-spacing:.08em}
#ef-inventory .inv-sheet::-webkit-scrollbar{width:9px}
#ef-inventory .inv-sheet::-webkit-scrollbar-track{background:#150f08}
#ef-inventory .inv-sheet::-webkit-scrollbar-thumb{background:#3c2f1a;border:2px solid #150f08;border-radius:4px}
@media (max-width:1080px){#ef-inventory .inv-doll{display:none}}
`;
    const st = document.createElement('style');
    st.id = 'ef-inventory-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  const DOLL_POS = {
    head: 'left:50%;top:10px;transform:translateX(-50%)',
    weapon: 'left:12px;top:42%',
    chest: 'left:50%;top:42%;transform:translateX(-50%)',
    trinket: 'right:12px;top:42%',
    legs: 'left:50%;bottom:12px;transform:translateX(-50%)',
  };

  function buildDOM() {
    root = document.createElement('div');
    root.id = 'ef-inventory';
    root.addEventListener('contextmenu', (e) => e.preventDefault());

    const panel = document.createElement('div');
    panel.className = 'inv-panel ef-panel';
    root.appendChild(panel);

    // header
    const head = document.createElement('div');
    head.className = 'inv-head';
    head.innerHTML = `<div class="ef-title">Inventory</div>
      <div class="inv-gold"><span class="inv-coin"></span><span class="g-val">0</span> gold</div>
      <div class="inv-hints"><span><span class="ef-kbd">LMB</span> equip · use</span>
      <span><span class="ef-kbd">RMB</span> drop</span>
      <span><span class="ef-kbd">I</span><span class="ef-kbd">Esc</span> close</span></div>`;
    panel.appendChild(head);
    sheet.gold = head.querySelector('.g-val');

    const body = document.createElement('div');
    body.className = 'inv-body';
    panel.appendChild(body);

    // ---- left: paper doll
    const doll = document.createElement('div');
    doll.className = 'inv-doll';
    doll.innerHTML = `<div class="inv-col-t">Equipment</div>`;
    const stage = document.createElement('div');
    stage.className = 'doll-stage';
    stage.innerHTML = `<svg class="doll-sil" viewBox="0 0 120 210" xmlns="http://www.w3.org/2000/svg">
      <g fill="rgba(216,205,180,0.055)" stroke="rgba(216,205,180,0.16)" stroke-width="1.5" stroke-linejoin="round">
        <circle cx="60" cy="22" r="14"/>
        <path d="M52,36 L68,36 L70,44 L50,44 Z"/>
        <path d="M44,44 L76,44 L82,98 L60,107 L38,98 Z"/>
        <path d="M43,46 L29,92 L36,96 L48,58 Z"/>
        <path d="M77,46 L91,92 L84,96 L72,58 Z"/>
        <path d="M46,104 L58,108 L57,150 L60,198 L50,198 L46,150 L42,128 Z"/>
        <path d="M74,104 L62,108 L63,150 L60,198 L70,198 L74,150 L78,128 Z"/>
      </g></svg>`;
    doll.appendChild(stage);
    for (const slot of EQUIP_SLOTS) {
      const w = document.createElement('div');
      w.className = 'doll-slot';
      w.style.cssText = DOLL_POS[slot];
      const btn = document.createElement('button');
      btn.className = 'ef-slot';
      btn.type = 'button';
      const lab = document.createElement('span');
      lab.className = 'slot-lab';
      lab.textContent = SLOT_LABELS[slot];
      w.appendChild(btn); w.appendChild(lab);
      stage.appendChild(w);
      btn.addEventListener('click', () => onDollClick(slot));
      btn.addEventListener('pointerenter', () => {
        const def = itemDef(refId(player().equipment?.[slot]));
        if (def) { hoverSfx(); showTip(btn, def, player().equipment?.[slot], 'Click to unequip'); }
      });
      btn.addEventListener('pointerleave', hideTip);
      dollCells[slot] = { el: btn, key: '' };
    }
    body.appendChild(doll);

    // ---- center: 40-slot grid
    const gridWrap = document.createElement('div');
    gridWrap.className = 'inv-grid-wrap';
    gridWrap.innerHTML = `<div class="inv-col-t">Pack</div>`;
    const grid = document.createElement('div');
    grid.className = 'inv-grid';
    gridWrap.appendChild(grid);
    const countCap = document.createElement('div');
    countCap.className = 'inv-count';
    gridWrap.appendChild(countCap);
    sheet.packCount = countCap;
    for (let i = 0; i < GRID_SLOTS; i++) {
      const btn = document.createElement('button');
      btn.className = 'ef-slot';
      btn.type = 'button';
      const ct = document.createElement('span');
      ct.className = 'slot-ct';
      btn.appendChild(ct);
      grid.appendChild(btn);
      const idx = i;
      btn.addEventListener('click', () => onGridClick(idx));
      btn.addEventListener('contextmenu', (e) => { e.preventDefault(); onGridDrop(idx); });
      btn.addEventListener('pointerenter', () => {
        const ref = player().inventory?.[idx];
        const def = itemDef(refId(ref));
        if (def) {
          hoverSfx();
          const hint = EQUIP_SLOTS.includes(def.slot) ? 'Click to equip · right-click to drop'
            : def.slot === 'consumable' ? 'Click to use · right-click to drop'
              : def.quest ? 'A quest holds this.' : 'Right-click to drop';
          showTip(btn, def, ref, hint);
        }
      });
      btn.addEventListener('pointerleave', hideTip);
      gridCells.push({ el: btn, ct, key: '' });
    }
    body.appendChild(gridWrap);

    // ---- right: character sheet
    const sh = document.createElement('div');
    sh.className = 'inv-sheet ef-scroll';
    sh.innerHTML = `
      <div class="sh-name"></div>
      <div class="sh-class"></div>
      <div class="ef-bar"><div class="ef-bar-fill"></div></div>
      <div class="sh-xp-cap"></div>
      <div class="sh-sec">Attributes</div>
      <div class="sh-attrs"></div>
      <div class="sh-unspent"></div>
      <div class="sh-sec">Prowess</div>
      <div class="sh-stats"></div>`;
    body.appendChild(sh);
    sheet.name = sh.querySelector('.sh-name');
    sheet.clazz = sh.querySelector('.sh-class');
    sheet.xpFill = sh.querySelector('.ef-bar-fill');
    sheet.xpCap = sh.querySelector('.sh-xp-cap');
    sheet.unspent = sh.querySelector('.sh-unspent');
    const attrsBox = sh.querySelector('.sh-attrs');
    for (const k of ['vig', 'str', 'agi', 'int']) {
      const row = document.createElement('div');
      row.className = 'sh-attr';
      row.innerHTML = `<span class="a-name">${ATTR_LABELS[k]}</span><span class="a-val">5</span>`;
      const btn = document.createElement('button');
      btn.className = 'a-plus';
      btn.type = 'button';
      btn.textContent = '+';
      btn.title = `Raise ${ATTR_LABELS[k]}`;
      btn.addEventListener('click', () => spendAttr(k));
      row.appendChild(btn);
      attrsBox.appendChild(row);
      attrRows[k] = { valEl: row.querySelector('.a-val'), btn };
    }
    const statsBox = sh.querySelector('.sh-stats');
    sheet.statRows = {};
    for (const [key, label] of [
      ['hp', 'Health'], ['stam', 'Stamina'], ['mana', 'Mana'],
      ['mdmg', 'Melee damage'], ['sdmg', 'Spell power'], ['crit', 'Critical chance'],
      ['armor', 'Armor'], ['aspd', 'Attack speed'], ['mspd', 'Move speed'],
    ]) {
      const row = document.createElement('div');
      row.className = 'sh-stat';
      row.innerHTML = `<span>${label}</span><b>—</b>`;
      statsBox.appendChild(row);
      sheet.statRows[key] = row.querySelector('b');
    }

    // tooltip (shared, fixed-positioned)
    tip = document.createElement('div');
    tip.className = 'ef-tooltip';
    root.appendChild(tip);

    (document.getElementById('ui-root') || document.body).appendChild(root);
  }

  // ---------------------------------------------------------------- refresh
  function setText(el, v) { if (el && el.textContent !== String(v)) el.textContent = String(v); }

  function refreshSlot(cell, ref, labelFallback) {
    const def = itemDef(refId(ref));
    const count = (typeof ref === 'object' ? ref?.count : 1) ?? 1;
    const key = def ? `${def.id}:${count}:${def.tier}` : '';
    if (cell.key === key) return;
    cell.key = key;
    if (!def) {
      cell.el.removeAttribute('data-tier');
      if (cell.ct) setText(cell.ct, '');
      for (const n of [...cell.el.childNodes]) {
        if (n !== cell.ct && !(n.classList?.contains('slot-lab'))) n.remove();
      }
      cell.el.title = labelFallback || '';
      return;
    }
    cell.el.setAttribute('data-tier', def.tier || 'common');
    cell.el.title = '';
    let holder = cell.el.querySelector('.ic-holder');
    if (!holder) {
      holder = document.createElement('span');
      holder.className = 'ic-holder';
      holder.style.cssText = 'position:absolute;inset:3px;pointer-events:none';
      cell.el.insertBefore(holder, cell.ct || null);
    }
    buildIconInto(holder, def);
    if (cell.ct) setText(cell.ct, count > 1 ? count : '');
  }

  function refreshAll() {
    if (!root) return;
    const p = player();
    // grid
    const inv = p.inventory || [];
    for (let i = 0; i < GRID_SLOTS; i++) refreshSlot(gridCells[i], inv[i] ?? null);
    setText(sheet.packCount, `${inv.length} / ${GRID_SLOTS} slots`);
    // doll
    for (const s of EQUIP_SLOTS) refreshSlot(dollCells[s], p.equipment?.[s] ?? null, SLOT_LABELS[s]);
    // sheet
    setText(sheet.name, p.name || 'Wanderer');
    const cls = (Game.data?.CLASSES?.[p.clazz]) || CLASSES[p.clazz];
    setText(sheet.clazz, `${cls?.name ?? p.clazz ?? 'Wanderer'} · Level ${p.level ?? 1}`);
    const xp = xpProgress();
    const pct = Math.round((xp.have / Math.max(1, xp.need)) * 100);
    if (sheet.xpFill._pct !== pct) { sheet.xpFill._pct = pct; sheet.xpFill.style.width = `${pct}%`; }
    setText(sheet.xpCap, `${xp.have} / ${xp.need} experience to level ${(p.level ?? 1) + 1}`);
    const canSpend = (p.unspentAttr ?? 0) > 0;
    for (const k of ['vig', 'str', 'agi', 'int']) {
      setText(attrRows[k].valEl, p.attributes?.[k] ?? 0);
      attrRows[k].btn.classList.toggle('on', canSpend);
    }
    sheet.unspent.classList.toggle('on', canSpend);
    setText(sheet.unspent, canSpend ? `${p.unspentAttr} attribute point${p.unspentAttr > 1 ? 's' : ''} to spend` : '');
    const d = getDerived();
    const w = weaponDef();
    const wd = w?.dmg ?? 4;
    const r = sheet.statRows;
    setText(r.hp, `${Math.round(p.hp ?? 0)} / ${Math.round(d.maxHp ?? 0)}`);
    setText(r.stam, `${Math.round(p.stamina ?? 0)} / ${Math.round(d.maxStamina ?? 0)}`);
    setText(r.mana, `${Math.round(p.mana ?? 0)} / ${Math.round(d.maxMana ?? 0)}`);
    setText(r.mdmg, `${Math.round(wd * (d.meleeDmgMult ?? 1))}`);
    setText(r.sdmg, `+${Math.round(((d.spellDmgMult ?? 1) - 1) * 100)}%`);
    setText(r.crit, `${Math.round((d.critChance ?? 0.05) * 100)}%`);
    const armor = d.armor ?? equipmentArmor();
    const k = BALANCE.derived?.armorK ?? 100;
    setText(r.armor, `${Math.round(armor)} (−${Math.round((armor / (armor + k)) * 100)}%)`);
    setText(r.aspd, `×${(w?.speed ?? 1).toFixed(2)}`);
    setText(r.mspd, `×${(d.moveSpeedMult ?? 1).toFixed(2)}`);
    setText(sheet.gold, p.gold ?? 0);
    dirty = false;
  }

  // ------------------------------------------------------------- open/close
  function show() {
    if (!root || visible) return;
    visible = true;
    root.style.display = 'flex';
    requestAnimationFrame(() => root.classList.add('open'));
    refreshAll();
    sfx('ui_open');
  }
  function hide() {
    if (!root || !visible) return;
    visible = false;
    hideTip();
    root.classList.remove('open');
    root.style.display = 'none';
    sfx('ui_close');
  }
  function openUI() {
    const st = Game.state;
    if (!st || st.mode === MODES.INVENTORY) return;
    st.setMode(MODES.INVENTORY);
  }
  function closeUI() {
    const st = Game.state;
    if (st?.mode === MODES.INVENTORY) st.setMode(MODES.PLAYING);
    else hide();
  }

  function onTick() {
    const st = Game.state, inp = Game.input;
    if (!st || !inp) return;
    const m = st.mode;
    if (m === MODES.INVENTORY) {
      if (inp.pressed('inventory') || inp.pressed('pause')) closeUI();
    } else if (m === MODES.PLAYING || m === MODES.MAP || m === MODES.SKILLS || m === MODES.JOURNAL) {
      if (inp.pressed('inventory')) openUI();
    }
    if (visible && dirty) refreshAll();
  }

  // -------------------------------------------------------------- module api
  return {
    name: 'inventoryUI',

    async init() {
      injectStyle();
      buildDOM();

      // adopt the shared icon painter if the optional ./icons.js module exists
      try {
        const m = await import('./icons.js');
        if (typeof m?.buildIcon === 'function') extBuildIcon = m.buildIcon;
      } catch { /* not present — local painter covers it */ }

      bus.on(EVT.MODE_CHANGED, ({ mode }) => {
        if (mode === MODES.INVENTORY) show();
        else hide();
      });
      const markDirty = () => { if (visible) refreshAll(); else dirty = true; };
      for (const e of [EVT.ITEM_PICKED, EVT.ITEM_USED, EVT.ITEM_EQUIPPED, EVT.GOLD_CHANGED,
        EVT.ATTR_CHANGED, EVT.XP_GAINED, EVT.LEVEL_UP, EVT.GAME_LOADED, EVT.GAME_STARTED]) {
        bus.on(e, markDirty);
      }
      bus.on(EVT.TICK, onTick);
    },

    open: openUI,
    close: closeUI,
    isOpen: () => visible,
    refresh: refreshAll,
    // exported so sibling UIs (shop, loot) may reuse the same procedural item art
    buildIcon(defOrId, _size) {
      const def = typeof defOrId === 'string' ? itemDef(defOrId) : defOrId;
      const cv = document.createElement('canvas');
      cv.className = 'inv-ic';
      paintIcon(cv, def);
      return cv;
    },
  };
}
