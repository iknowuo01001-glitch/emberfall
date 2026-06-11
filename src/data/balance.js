// data/balance.js — global tuning constants: progression curve, derived-stat formulas, combat math, economy (owner: balance data)

export const BALANCE = Object.freeze({

  // xpForLevel[n] = total XP to advance from level n to n+1.
  // Precomputed floor(80 * n^1.55) for n = 1..13 (data files carry no computed values).
  xpForLevel: [0, 80, 234, 439, 685, 969, 1285, 1633, 2008, 2410, 2838, 3290, 3765, 4262],
  attrPointsPerLevel: 2,
  skillPointsPerLevel: 1,

  derived: {
    maxHp: { base: 90, perVig: 12, perLevel: 8 },
    maxStamina: { base: 80, perAgi: 4, perVig: 2 },
    maxMana: { base: 40, perInt: 10 },
    meleeDmgMult: { perStr: 0.02 },
    spellDmgMult: { perInt: 0.025 },
    critChance: { base: 0.05, perAgi: 0.005 },
    critMult: 1.6,
    armorK: 100,
    moveSpeed: { base: 4.3, sprintMult: 1.55 },
  },

  regen: {
    staminaPerSec: 18,
    staminaDelay: 0.8,
    manaPerSec: 3,
    hpOutOfCombatPerSec: 2.5,
  },

  costs: {
    attackStamina: 12,
    heavyStamina: 25,
    dodgeStamina: 20,
    blockHitStamina: 14,
    sprintPerSec: 11,
  },

  combat: {
    heavyMult: 1.9,
    blockReduction: 0.75,
    parryWindowMs: 150,
    parryRiposteMult: 1.5,
    comboWindowMs: 900,
    iframesDodgeMs: 400,
    comboBonus: [1, 1.05, 1.15],
  },

  tierColor: {
    common: '#9aa0a6',
    fine: '#6fbf73',
    rare: '#5a8fd6',
    epic: '#a96fd6',
    legendary: '#d6932f',
  },

  sellRate: 0.4,
  deathGoldLossPct: 0.1,
  restHealCost: 15,
  quickSlotCount: 4,
});
