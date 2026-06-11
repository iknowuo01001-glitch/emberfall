// systems/inventory.js — inventory model + item ops: stacks, equipment, consumables, gold, merchant helpers (owner: inventory)
import { bus, EVT } from '../core/events.js';

const MAX_SLOTS = 40;
const EQUIP_SLOTS = ['weapon', 'head', 'chest', 'legs', 'trinket'];
const EQUIP_SET = new Set(EQUIP_SLOTS);
const EMPTY_OPTS = Object.freeze({});

export function createInventory(Game) {
  // active consumable regen effects: [{hps, t}]
  const regenBuffs = [];

  const sp = () => Game.state.player;
  const BAL = () => Game.data?.BALANCE;
  const ITEMS = () => Game.data?.ITEMS;
  const def = (id) => (id && ITEMS()?.[id]) || null;
  const refId = (ref) => (typeof ref === 'string' ? ref : ref?.id) ?? null;

  // ---------------------------------------------------------- derived maxima
  // progression.recompute() owns derived; these fall back to BALANCE formulas
  // so consumables work even during partial boots.
  function maxHpOf(p) {
    const d = p.derived;
    if (d && d.maxHp > 0) return d.maxHp;
    const f = BAL()?.derived?.maxHp;
    return f ? f.base + f.perVig * p.attributes.vig + f.perLevel * (p.level - 1) : 100;
  }
  function maxStaminaOf(p) {
    const d = p.derived;
    if (d && d.maxStamina > 0) return d.maxStamina;
    const f = BAL()?.derived?.maxStamina;
    return f ? f.base + f.perAgi * p.attributes.agi + f.perVig * p.attributes.vig : 100;
  }
  function maxManaOf(p) {
    const d = p.derived;
    if (d && d.maxMana > 0) return d.maxMana;
    const f = BAL()?.derived?.maxMana;
    return f ? f.base + f.perInt * p.attributes.int : 50;
  }
  function healMultOf(p) {
    const d = p.derived;
    return d && d.healMult > 0 ? d.healMult : 1;
  }

  function notify(text, type) { bus.emit(EVT.NOTIFY, { text, type }); }
  function sfx(name) { bus.emit(EVT.SFX, { name }); }
  function playerPos() { return Game.player?.entity?.object3D?.position ?? null; }

  // --------------------------------------------------------------- core ops
  // Adds up to `count` of an item, stacking by ITEMS[id].stack into ≤40 slots.
  // opts: { sfx:false } mute pickup sound, { noDrop:true } keep overflow with
  // the caller (loot bags) instead of spilling a new bag at the player's feet.
  function addItem(id, count = 1, opts = EMPTY_OPTS) {
    const d = def(id);
    let remaining = Math.floor(count);
    if (!d || remaining <= 0) return 0;
    const inv = sp().inventory;
    const stack = Math.max(1, d.stack ?? 1);
    let added = 0;

    if (stack > 1) {
      for (const it of inv) {
        if (remaining <= 0) break;
        if (it.id !== id || it.count >= stack) continue;
        const take = Math.min(stack - it.count, remaining);
        it.count += take; remaining -= take; added += take;
      }
    }
    while (remaining > 0 && inv.length < MAX_SLOTS) {
      const take = Math.min(stack, remaining);
      inv.push({ id, count: take });
      remaining -= take; added += take;
    }

    if (added > 0) {
      bus.emit(EVT.ITEM_PICKED, { id, count: added, name: d.name ?? id, tier: d.tier ?? 'common' });
      if (opts.sfx !== false) sfx('pickup');
    }
    if (remaining > 0) {
      notify('Your pack is full.', 'warning');
      if (!opts.noDrop) {
        Game.systems?.loot?.dropBag?.(playerPos(), [{ id, count: remaining }], 0);
      }
    }
    return added;
  }

  function removeItem(id, count = 1) {
    const inv = sp().inventory;
    let remaining = Math.floor(count);
    let removed = 0;
    for (let i = inv.length - 1; i >= 0 && remaining > 0; i--) {
      const it = inv[i];
      if (it.id !== id) continue;
      const take = Math.min(it.count, remaining);
      it.count -= take; remaining -= take; removed += take;
      if (it.count <= 0) inv.splice(i, 1);
    }
    return removed;
  }

  function count(id) {
    let n = 0;
    for (const it of sp().inventory) if (it.id === id) n += it.count;
    return n;
  }
  const hasItem = (id, n = 1) => count(id) >= n;

  function hasRoomFor(id, n = 1) {
    const d = def(id);
    if (!d) return false;
    const inv = sp().inventory;
    const stack = Math.max(1, d.stack ?? 1);
    let space = (MAX_SLOTS - inv.length) * stack;
    if (stack > 1) for (const it of inv) if (it.id === id) space += stack - it.count;
    return space >= n;
  }

  // ------------------------------------------------------------------- gold
  function addGold(n) {
    n = Math.round(n ?? 0);
    const p = sp();
    if (!n) return p.gold;
    p.gold = Math.max(0, p.gold + n);
    bus.emit(EVT.GOLD_CHANGED, { gold: p.gold, delta: n });
    return p.gold;
  }

  function spendGold(n) {
    n = Math.round(n ?? 0);
    if (n <= 0) return true;
    const p = sp();
    if (p.gold < n) return false;
    p.gold -= n;
    bus.emit(EVT.GOLD_CHANGED, { gold: p.gold, delta: -n });
    return true;
  }

  // ------------------------------------------------------------ consumables
  function useItem(slotIndex) {
    const inv = sp().inventory;
    const it = inv[slotIndex];
    const d = it && def(it.id);
    if (!d) return false;
    if (EQUIP_SET.has(d.slot)) return equip(slotIndex); // convenience: gear "use" equips
    if (d.slot !== 'consumable' || !d.use) return false;

    const p = sp();
    const u = d.use;
    const maxHp = maxHpOf(p), maxSt = maxStaminaOf(p), maxMana = maxManaOf(p);

    let useful = false;
    if (u.heal > 0 && p.hp < maxHp - 0.5) useful = true;
    if (u.mana > 0 && p.mana < maxMana - 0.5) useful = true;
    if (u.stamina > 0 && p.stamina < maxSt - 0.5) useful = true;
    if (u.regen || u.cure) useful = true;
    if (!useful) { notify('No need for that now.', 'info'); return false; }

    if (u.heal > 0) p.hp = Math.min(maxHp, p.hp + u.heal * healMultOf(p));
    if (u.mana > 0) p.mana = Math.min(maxMana, p.mana + u.mana);
    if (u.stamina > 0) p.stamina = Math.min(maxSt, p.stamina + u.stamina);
    if (u.regen && u.regen.hps > 0) regenBuffs.push({ hps: u.regen.hps, t: u.regen.dur ?? 10 });
    if (u.cure) Game.combat?.clearStatus?.(Game.player?.entity ?? null, u.cure);

    it.count -= 1;
    if (it.count <= 0) inv.splice(slotIndex, 1);
    bus.emit(EVT.ITEM_USED, { id: d.id });
    sfx('potion');
    return true;
  }

  // R key: drink the smallest hp potion that covers the wound, else the
  // smallest one carried.
  function quickHeal() {
    const p = sp();
    const maxHp = maxHpOf(p);
    if (!Game.player?.entity?.alive && Game.player?.entity) return false;
    if (p.hp >= maxHp - 0.5) return false;
    const missing = maxHp - p.hp;
    const inv = p.inventory;
    let fitIdx = -1, fitHeal = Infinity;     // smallest sufficient
    let smallIdx = -1, smallHeal = Infinity; // smallest available
    for (let i = 0; i < inv.length; i++) {
      const d = def(inv[i].id);
      const h = d?.slot === 'consumable' ? d.use?.heal : 0;
      if (!(h > 0)) continue;
      if (h < smallHeal) { smallHeal = h; smallIdx = i; }
      if (h >= missing && h < fitHeal) { fitHeal = h; fitIdx = i; }
    }
    const idx = fitIdx >= 0 ? fitIdx : smallIdx;
    if (idx < 0) { notify('No healing potions left.', 'warning'); return false; }
    return useItem(idx);
  }

  // -------------------------------------------------------------- equipment
  function returnToInventory(id) {
    const inv = sp().inventory;
    if (inv.length < MAX_SLOTS) { inv.push({ id, count: 1 }); return; }
    notify('Your pack is full.', 'warning');
    Game.systems?.loot?.dropBag?.(playerPos(), [{ id, count: 1 }], 0);
  }

  function equip(slotIndex) {
    const p = sp();
    const inv = p.inventory;
    const it = inv[slotIndex];
    const d = it && def(it.id);
    if (!d || !EQUIP_SET.has(d.slot)) return false;
    if ((d.level ?? 1) > p.level) {
      notify(`Requires level ${d.level}.`, 'warning');
      return false;
    }
    const slot = d.slot;
    const prevId = refId(p.equipment[slot]);
    if (it.count > 1) {
      it.count -= 1;
      if (prevId) returnToInventory(prevId);
    } else if (prevId) {
      inv[slotIndex] = { id: prevId, count: 1 }; // swap in place, grid stays put
    } else {
      inv.splice(slotIndex, 1);
    }
    p.equipment[slot] = { id: d.id, count: 1 };
    bus.emit(EVT.ITEM_EQUIPPED, { slot, id: d.id });
    sfx('equip');
    Game.systems?.progression?.recompute?.();
    return true;
  }

  function unequip(slot) {
    const p = sp();
    const id = refId(p.equipment?.[slot]);
    if (!id) return false;
    if (p.inventory.length >= MAX_SLOTS) { notify('Your pack is full.', 'warning'); return false; }
    p.inventory.push({ id, count: 1 });
    p.equipment[slot] = null;
    bus.emit(EVT.ITEM_EQUIPPED, { slot, id: null });
    sfx('equip');
    Game.systems?.progression?.recompute?.();
    return true;
  }

  function dropItem(slotIndex) {
    const inv = sp().inventory;
    const it = inv[slotIndex];
    if (!it) return false;
    const d = def(it.id);
    if (d?.quest) { notify('That must not be left behind.', 'warning'); return false; }
    inv.splice(slotIndex, 1);
    Game.systems?.loot?.dropBag?.(playerPos(), [{ id: it.id, count: it.count }], 0);
    sfx('ui_click');
    return true;
  }

  // -------------------------------------------------------------- merchants
  function buyItem(id) {
    const d = def(id);
    if (!d) return false;
    const price = Math.max(1, Math.round(d.value ?? 1));
    if (!hasRoomFor(id, 1)) { notify('Your pack is full.', 'warning'); return false; }
    if (!spendGold(price)) { notify('Not enough gold.', 'warning'); return false; }
    addItem(id, 1, { sfx: false, noDrop: true });
    sfx('coin');
    return true;
  }

  function sellValue(id) {
    const d = def(id);
    if (!d || d.quest) return 0;
    return Math.max(1, Math.floor((d.value ?? 1) * (BAL()?.sellRate ?? 0.4)));
  }

  // Sells ONE unit from the slot; returns gold gained (0 = refused).
  function sellSlot(slotIndex) {
    const inv = sp().inventory;
    const it = inv[slotIndex];
    const d = it && def(it.id);
    if (!d) return 0;
    if (d.quest) { notify('That cannot be sold.', 'warning'); return 0; }
    const gold = sellValue(it.id);
    it.count -= 1;
    if (it.count <= 0) inv.splice(slotIndex, 1);
    addGold(gold);
    sfx('coin');
    return gold;
  }

  // ----------------------------------------------------------------- module
  return {
    name: 'inventory',
    maxSlots: MAX_SLOTS,

    addItem, removeItem, count, hasItem, hasRoomFor,
    addGold, spendGold,
    useItem, quickHeal,
    equip, unequip, dropItem,
    buyItem, sellSlot, sellValue,

    init() {
      const reset = () => { regenBuffs.length = 0; };
      bus.on(EVT.GAME_STARTED, reset);
      bus.on(EVT.GAME_LOADED, reset);
      bus.on(EVT.PLAYER_DIED, reset);
    },

    // ticks consumable regen-over-time effects (worldActive only via engine)
    update(dt) {
      if (!regenBuffs.length) return;
      const p = sp();
      if (p.hp <= 0) { regenBuffs.length = 0; return; }
      const maxHp = maxHpOf(p);
      const hm = healMultOf(p);
      for (let i = regenBuffs.length - 1; i >= 0; i--) {
        const b = regenBuffs[i];
        b.t -= dt;
        if (p.hp < maxHp) p.hp = Math.min(maxHp, p.hp + b.hps * hm * dt);
        if (b.t <= 0) { regenBuffs[i] = regenBuffs[regenBuffs.length - 1]; regenBuffs.pop(); }
      }
    },
  };
}
