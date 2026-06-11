// systems/progression.js — xp/levels, attribute & skill points, derived-stat recompute (owner: progression)
import { bus, EVT } from '../core/events.js';
import { clamp } from '../core/utils.js';

const EQUIP_SLOTS = ['weapon', 'head', 'chest', 'legs', 'trinket'];

export function createProgression(Game) {
  const sp = () => Game.state.player;
  const BAL = () => Game.data?.BALANCE;
  const SKILLS = () => Game.data?.SKILLS ?? {};
  const ABILITIES = () => Game.data?.ABILITIES ?? {};
  const ITEMS = () => Game.data?.ITEMS ?? {};

  // buff-change detection (war cry etc.) — recompute when the set changes
  let buffSig = 0;
  let buffAcc = 0;

  // {stat, add:n} flat | {stat, pct:n} percentage-point — shared by skill tree
  // ranks and ability buffs.
  function applyEffect(d, e) {
    if (!e || !e.stat || !(e.stat in d)) return;
    if (typeof e.add === 'number') d[e.stat] += e.add;
    if (typeof e.pct === 'number') d[e.stat] += e.pct / 100;
  }

  // ---------------------------------------------------------------- derived
  function recompute() {
    const p = sp();
    if (!p) return;
    const bal = BAL();
    const df = bal?.derived ?? {};
    const items = ITEMS();

    // effective attributes: base + equipment bonus:{attr} adds
    let vig = p.attributes?.vig ?? 5, str = p.attributes?.str ?? 5;
    let agi = p.attributes?.agi ?? 5, intel = p.attributes?.int ?? 5;
    let armor = 0, weaponDmg = 0;
    for (const slot of EQUIP_SLOTS) {
      const ref = p.equipment?.[slot];
      const id = typeof ref === 'string' ? ref : ref?.id;
      const it = id ? items[id] : null;
      if (!it) continue;
      if (it.armor > 0) armor += it.armor;
      if (slot === 'weapon' && it.dmg > 0) weaponDmg = it.dmg;
      const b = it.bonus;
      if (b) { vig += b.vig ?? 0; str += b.str ?? 0; agi += b.agi ?? 0; intel += b.int ?? 0; }
    }

    const d = {
      maxHp: (df.maxHp?.base ?? 90) + (df.maxHp?.perVig ?? 12) * vig
        + (df.maxHp?.perLevel ?? 8) * (p.level - 1),
      maxStamina: (df.maxStamina?.base ?? 80) + (df.maxStamina?.perAgi ?? 4) * agi
        + (df.maxStamina?.perVig ?? 2) * vig,
      maxMana: (df.maxMana?.base ?? 40) + (df.maxMana?.perInt ?? 10) * intel,
      meleeDmgMult: 1 + (df.meleeDmgMult?.perStr ?? 0.02) * str,
      spellDmgMult: 1 + (df.spellDmgMult?.perInt ?? 0.025) * intel,
      rangedDmgMult: 1 + (df.rangedDmgMult?.perAgi ?? 0.02) * agi,
      critChance: (df.critChance?.base ?? 0.05) + (df.critChance?.perAgi ?? 0.005) * agi,
      critMult: df.critMult ?? 1.6,
      armor,
      weaponDmg,
      moveSpeedMult: 1,
      staminaRegen: bal?.regen?.staminaPerSec ?? 18,
      manaRegen: bal?.regen?.manaPerSec ?? 3,
      blockEfficiency: bal?.combat?.blockReduction ?? 0.75,
      dodgeCost: bal?.costs?.dodgeStamina ?? 20,
      healMult: 1,
    };

    // skill-tree ranks: sum incremental effects up to current rank
    const tree = SKILLS();
    const ranks = p.skills ?? {};
    for (const nodeId in ranks) {
      const node = tree[nodeId];
      const rank = ranks[nodeId] | 0;
      if (!node || rank <= 0 || !Array.isArray(node.effects)) continue;
      const n = Math.min(rank, node.effects.length);
      for (let i = 0; i < n; i++) {
        const e = node.effects[i];
        if (e && !e.unlockAbility) applyEffect(d, e);
      }
    }

    // temporary buffs (abilities module may be absent during partial boots)
    let buffs = null;
    if (typeof Game.abilities?.activeBuffs === 'function') {
      try { buffs = Game.abilities.activeBuffs(); } catch { buffs = null; }
    }
    if (Array.isArray(buffs)) {
      for (const b of buffs) {
        if (!b) continue;
        const mult = b.dmgMult ?? b.params?.dmgMult ?? 0;
        if (mult > 0 && mult !== 1) {
          d.meleeDmgMult *= mult;
          d.spellDmgMult *= mult;
          d.rangedDmgMult *= mult;
        }
        if (Array.isArray(b.effects)) for (const e of b.effects) applyEffect(d, e);
      }
    }

    d.maxHp = Math.max(1, Math.round(d.maxHp));
    d.maxStamina = Math.max(1, Math.round(d.maxStamina));
    d.maxMana = Math.max(0, Math.round(d.maxMana));
    d.critChance = clamp(d.critChance, 0, 0.75);
    d.blockEfficiency = clamp(d.blockEfficiency, 0.1, 0.95);
    d.dodgeCost = Math.max(4, d.dodgeCost);
    d.moveSpeedMult = clamp(d.moveSpeedMult, 0.4, 1.8);
    d.healMult = Math.max(0.1, d.healMult);

    p.derived = d;
    p.hp = Math.min(p.hp, d.maxHp);
    p.stamina = Math.min(p.stamina, d.maxStamina);
    p.mana = Math.min(p.mana, d.maxMana);
    bus.emit(EVT.ATTR_CHANGED, {});
  }

  // --------------------------------------------------------------------- xp
  // Per data/balance.js: xpForLevel[n] = total XP at which level n advances to
  // n+1 (xpForLevel[1] = 80 is the first level-up). xp is cumulative, never reset.
  function grantXP(n) {
    n = Math.round(n ?? 0);
    if (n <= 0) return;
    const p = sp();
    p.xp += n;
    bus.emit(EVT.XP_GAINED, { amount: n, total: p.xp });
    const curve = BAL()?.xpForLevel;
    if (!Array.isArray(curve)) return;
    while (p.level < curve.length - 1 && p.xp >= curve[p.level]) {
      p.level += 1;
      p.unspentAttr += BAL()?.attrPointsPerLevel ?? 2;
      p.unspentSkill += BAL()?.skillPointsPerLevel ?? 1;
      recompute(); // maxima reflect the new level
      p.hp = p.derived.maxHp;
      p.stamina = p.derived.maxStamina;
      p.mana = p.derived.maxMana;
      bus.emit(EVT.LEVEL_UP, { level: p.level });
      bus.emit(EVT.SFX, { name: 'levelup' });
      bus.emit(EVT.NOTIFY, { text: `Level ${p.level}`, type: 'levelup' });
    }
  }

  // hud helper: xp marks bracketing the current level (next null at the cap)
  function levelProgress() {
    const p = sp();
    const curve = BAL()?.xpForLevel ?? [];
    return {
      level: p.level, xp: p.xp,
      prev: curve[p.level - 1] ?? 0,
      next: p.level < curve.length - 1 ? curve[p.level] : null,
    };
  }

  // --------------------------------------------------------------- attr/skills
  function spendAttr(attr) {
    const p = sp();
    if (p.unspentAttr <= 0 || !p.attributes || !(attr in p.attributes)) return false;
    p.attributes[attr] += 1;
    p.unspentAttr -= 1;
    recompute();
    return true;
  }

  function canRankSkill(nodeId) {
    const node = SKILLS()[nodeId];
    const p = sp();
    if (!node || p.unspentSkill <= 0) return false;
    if ((p.skills[nodeId] ?? 0) >= (node.maxRank ?? 1)) return false;
    for (const req of node.requires ?? []) if ((p.skills[req] ?? 0) < 1) return false;
    return true;
  }

  function rankSkill(nodeId) {
    if (!canRankSkill(nodeId)) return false;
    const p = sp();
    const node = SKILLS()[nodeId];
    const rank = (p.skills[nodeId] ?? 0) + 1;
    p.skills[nodeId] = rank;
    p.unspentSkill -= 1;
    const eff = node.effects?.[rank - 1];
    if (eff?.unlockAbility) unlockAbility(eff.unlockAbility);
    recompute();
    return true;
  }

  function unlockAbility(abilityId) {
    const p = sp();
    const name = ABILITIES()[abilityId]?.name ?? abilityId;
    const slots = p.abilities;
    if (!Array.isArray(slots) || slots.includes(abilityId)) return;
    const idx = slots.indexOf(null);
    if (idx >= 0) {
      slots[idx] = abilityId;
      bus.emit(EVT.NOTIFY, { text: `New ability: ${name} — key ${idx + 1}`, type: 'levelup' });
    } else {
      bus.emit(EVT.NOTIFY, { text: `Ability learned: ${name}`, type: 'levelup' });
    }
  }

  // ----------------------------------------------------------------- module
  return {
    name: 'progression',

    grantXP, levelProgress,
    spendAttr, canRankSkill, rankSkill,
    recompute,

    init() {
      bus.on(EVT.GAME_STARTED, (p) => {
        recompute();
        if (p?.newGame) {
          const pl = sp();
          pl.hp = pl.derived.maxHp;
          pl.stamina = pl.derived.maxStamina;
          pl.mana = pl.derived.maxMana;
        }
      });
      bus.on(EVT.GAME_LOADED, () => recompute());
      bus.on(EVT.ITEM_EQUIPPED, () => recompute());
      // self-buff casts apply immediately (expiry caught by the update poll)
      bus.on(EVT.ABILITY_USED, (p) => {
        if (ABILITIES()[p?.id]?.kind === 'selfBuff') recompute();
      });

      Game.debug.grantXP = (n = 100) => grantXP(n);
      Game.debug.grantGold = (n = 100) => Game.systems?.inventory?.addGold?.(n);
      Game.debug.giveItem = (id, count = 1) => Game.systems?.inventory?.addItem?.(id, count);

      recompute();
    },

    // throttled poll: recompute when the active-buff set changes (e.g. expiry)
    update(dt) {
      buffAcc += dt;
      if (buffAcc < 0.25) return;
      buffAcc = 0;
      let sig = 0;
      if (typeof Game.abilities?.activeBuffs === 'function') {
        const buffs = Game.abilities.activeBuffs();
        if (Array.isArray(buffs)) {
          for (let i = 0; i < buffs.length; i++) {
            const b = buffs[i];
            sig += 1 + (b?.dmgMult ?? b?.params?.dmgMult ?? 0) * 31;
          }
        }
      }
      if (sig !== buffSig) {
        buffSig = sig;
        recompute();
      }
    },
  };
}
