// data/skills.js — skill tree (3 branches × 6 rows) + ability definitions (owner: skills content agent)
// Pure data. No imports, no functions. Consumed by systems/progression.js (tree ranks, derived
// stats), combat/abilities.js (ability execution), ui/skillsUI.js, ui/hud.js.
//
// ABILITY SCHEMA
//   { id, name, kind, scaling, cooldown, staminaCost|manaCost, range, params, anim, vfx, sfx, desc }
//   kind:     'meleeArc' | 'projectile' | 'selfBuff' | 'groundAoe' | 'dash'
//   scaling:  'str' | 'agi' | 'int' — attribute the abilities engine scales damage/heal with
//   cooldown: seconds (6–30). range: meters (0 = self-centered).
//   params:
//     dmgMult   multiplier on the caster's scaled base damage (1.6 = 160%). 0 = deals no damage.
//               For selfBuff with dur: outgoing-damage multiplier while the buff lasts.
//     heal      flat self-heal before int/healMult scaling.
//     radius    meters — aoe radius (groundAoe) or shockwave radius (selfBuff stagger).
//     arcDeg    meleeArc sweep width in degrees (combat.meleeStrike arcDeg).
//     dur       selfBuff duration in seconds.
//     status    { type:'burn'|'chill'|'stun'|'bleed'|'poison', dur:s, dps?:n } applied to victims.
//     projectile  pooled projectile type in combat/projectiles.js ('firebolt'|'arrow').
//     pierce    max bodies an arrow passes through.
//     iframes   dash untargetable window in seconds.
//   anim: 'attack' | 'cast' | 'bowDraw'. vfx: particles preset name. sfx: audio synth name.
//
// cleave, firebolt and piercingShot are CLASS STARTERS (granted by data/classes.js),
// never unlocked through the tree. warcry/whirlwind live in blade, frostnova/emberstorm
// in sorcery, heal/shadowstep in survival.

export const ABILITIES = Object.freeze({
  cleave: {
    id: 'cleave', name: 'Cleave', kind: 'meleeArc', scaling: 'str',
    cooldown: 6, staminaCost: 22, range: 3.0,
    params: { dmgMult: 1.6, arcDeg: 140 },
    anim: 'attack', vfx: 'slashArc', sfx: 'swingHeavy',
    desc: 'One wide stroke from the hip. Everything in the arc answers for it.',
  },
  warcry: {
    id: 'warcry', name: 'War Cry', kind: 'selfBuff', scaling: 'str',
    cooldown: 20, staminaCost: 20, range: 0,
    // dmgMult/dur = the buff (+15% outgoing damage for 12 s);
    // radius/status = the stagger shock on foes within 4 m.
    params: { dmgMult: 1.15, dur: 12, radius: 4, status: { type: 'stun', dur: 1.2 } },
    anim: 'cast', vfx: 'dust', sfx: 'warcry',
    desc: 'The old muster-shout. Nearby foes flinch, and your arm remembers the war.',
  },
  whirlwind: {
    id: 'whirlwind', name: 'Whirlwind', kind: 'meleeArc', scaling: 'str',
    cooldown: 12, staminaCost: 35, range: 3.4,
    params: { dmgMult: 2.0, arcDeg: 360 },
    anim: 'attack', vfx: 'slashArc', sfx: 'whirlwind',
    desc: 'Plant the heel and let the steel orbit. Bad news for a crowd.',
  },
  firebolt: {
    id: 'firebolt', name: 'Firebolt', kind: 'projectile', scaling: 'int',
    cooldown: 6, manaCost: 14, range: 30,
    params: { dmgMult: 1.5, projectile: 'firebolt', status: { type: 'burn', dur: 4, dps: 5 } },
    anim: 'cast', vfx: 'fireball', sfx: 'fireCast',
    desc: 'A snap of stolen hearth-fire. It flies flat, and it clings.',
  },
  frostnova: {
    id: 'frostnova', name: 'Frost Nova', kind: 'groundAoe', scaling: 'int',
    cooldown: 14, manaCost: 26, range: 0,
    params: { dmgMult: 1.2, radius: 5, status: { type: 'chill', dur: 5 } },
    anim: 'cast', vfx: 'frostBurst', sfx: 'frostCast',
    desc: 'Winter leaves you all at once. What it touches forgets how to run.',
  },
  emberstorm: {
    id: 'emberstorm', name: 'Emberstorm', kind: 'groundAoe', scaling: 'int',
    cooldown: 30, manaCost: 55, range: 22,
    params: { dmgMult: 2.4, radius: 6, status: { type: 'burn', dur: 6, dps: 10 } },
    anim: 'cast', vfx: 'embers', sfx: 'emberRoar',
    desc: 'Calls down a piece of the Emberfall. The ground keeps burning after.',
  },
  heal: {
    id: 'heal', name: 'Mend', kind: 'selfBuff', scaling: 'int',
    cooldown: 18, manaCost: 30, range: 0,
    params: { heal: 40 },
    anim: 'cast', vfx: 'heal', sfx: 'healChime',
    desc: 'Warmth gathered in the palms and pressed back into the wound.',
  },
  shadowstep: {
    id: 'shadowstep', name: 'Shadowstep', kind: 'dash', scaling: 'agi',
    cooldown: 10, staminaCost: 18, range: 8,
    params: { dmgMult: 0, iframes: 0.3 },
    anim: 'cast', vfx: 'shadowMist', sfx: 'shadowDash',
    desc: 'A step taken sideways through the dark. For a breath, the world loses you.',
  },
  piercingShot: {
    id: 'piercingShot', name: 'Piercing Shot', kind: 'projectile', scaling: 'agi',
    cooldown: 8, staminaCost: 16, range: 35,
    params: { dmgMult: 1.8, projectile: 'arrow', pierce: 3 },
    anim: 'bowDraw', vfx: 'spark', sfx: 'bowShot',
    desc: 'Drawn past the ear and loosed. The shaft does not stop at the first body.',
  },
});

// SKILL NODE SCHEMA
//   { id:'sk_*', branch:'blade'|'sorcery'|'survival', row:0–5, name, maxRank,
//     desc, requires:[prev node id, same branch — empty at row 0],
//     effects: [ rankEffect, ... ] }   // effects.length === maxRank
//   effects[i] is the INCREMENTAL effect granted by taking rank i+1; progression sums
//   entries up to the current rank. Each entry is either
//     { stat, add:n }  flat bonus   (maxHp, maxStamina, maxMana, armor, staminaRegen,
//                                    manaRegen, dodgeCost — negative add = cheaper dodge)
//     { stat, pct:n }  percentage   (meleeDmgMult, spellDmgMult, critChance, moveSpeedMult,
//                                    blockEfficiency, healMult)
//     { unlockAbility:'<ability id>' }
//   Each branch totals 11 ranks (3+1+3+1+2+1) — a full playthrough (~12 points) maxes one.

export const SKILLS = Object.freeze({
  // ------------------------------------------------------------------ blade
  sk_blade_edge: {
    id: 'sk_blade_edge', branch: 'blade', row: 0, name: 'Honed Edge', maxRank: 3,
    desc: 'Whetstone hours before first light. +4% melee damage per rank (+12% at rank 3).',
    requires: [],
    effects: [
      { stat: 'meleeDmgMult', pct: 4 },
      { stat: 'meleeDmgMult', pct: 4 },
      { stat: 'meleeDmgMult', pct: 4 },
    ],
  },
  sk_blade_warcry: {
    id: 'sk_blade_warcry', branch: 'blade', row: 1, name: 'War Cry', maxRank: 1,
    desc: 'Unlocks War Cry — stagger foes within 4 m and deal +15% damage for 12 s.',
    requires: ['sk_blade_edge'],
    effects: [{ unlockAbility: 'warcry' }],
  },
  sk_blade_guard: {
    id: 'sk_blade_guard', branch: 'blade', row: 2, name: 'Shield Discipline', maxRank: 3,
    desc: 'Feet set, elbow tucked. Blocking absorbs +6% more damage per rank (+18% at rank 3).',
    requires: ['sk_blade_warcry'],
    effects: [
      { stat: 'blockEfficiency', pct: 6 },
      { stat: 'blockEfficiency', pct: 6 },
      { stat: 'blockEfficiency', pct: 6 },
    ],
  },
  sk_blade_whirlwind: {
    id: 'sk_blade_whirlwind', branch: 'blade', row: 3, name: 'Whirlwind', maxRank: 1,
    desc: 'Unlocks Whirlwind — a full-circle cut striking everything within 3.4 m.',
    requires: ['sk_blade_guard'],
    effects: [{ unlockAbility: 'whirlwind' }],
  },
  sk_blade_eye: {
    id: 'sk_blade_eye', branch: 'blade', row: 4, name: "Killer's Eye", maxRank: 2,
    desc: 'Read the gap in the guard. +3% critical chance per rank (+6% at rank 2).',
    requires: ['sk_blade_whirlwind'],
    effects: [
      { stat: 'critChance', pct: 3 },
      { stat: 'critChance', pct: 3 },
    ],
  },
  sk_blade_harvest: {
    id: 'sk_blade_harvest', branch: 'blade', row: 5, name: 'Red Harvest', maxRank: 1,
    desc: "The drillyard's last lesson, taught nowhere else. +12% melee damage.",
    requires: ['sk_blade_eye'],
    effects: [{ stat: 'meleeDmgMult', pct: 12 }],
  },

  // ---------------------------------------------------------------- sorcery
  sk_sorc_kindle: {
    id: 'sk_sorc_kindle', branch: 'sorcery', row: 0, name: 'Kindled Mind', maxRank: 3,
    desc: 'A coal kept alive behind the eyes. +4% spell damage per rank (+12% at rank 3).',
    requires: [],
    effects: [
      { stat: 'spellDmgMult', pct: 4 },
      { stat: 'spellDmgMult', pct: 4 },
      { stat: 'spellDmgMult', pct: 4 },
    ],
  },
  sk_sorc_frostnova: {
    id: 'sk_sorc_frostnova', branch: 'sorcery', row: 1, name: 'Frost Nova', maxRank: 1,
    desc: 'Unlocks Frost Nova — a burst of cold that chills every foe within 5 m for 5 s.',
    requires: ['sk_sorc_kindle'],
    effects: [{ unlockAbility: 'frostnova' }],
  },
  sk_sorc_wellspring: {
    id: 'sk_sorc_wellspring', branch: 'sorcery', row: 2, name: 'Deep Wellspring', maxRank: 3,
    desc: 'Draw from further down than most dare. +12 maximum mana per rank (+36 at rank 3).',
    requires: ['sk_sorc_frostnova'],
    effects: [
      { stat: 'maxMana', add: 12 },
      { stat: 'maxMana', add: 12 },
      { stat: 'maxMana', add: 12 },
    ],
  },
  sk_sorc_emberstorm: {
    id: 'sk_sorc_emberstorm', branch: 'sorcery', row: 3, name: 'Emberstorm', maxRank: 1,
    desc: 'Unlocks Emberstorm — rain fire on ground up to 22 m away, burning all within 6 m.',
    requires: ['sk_sorc_wellspring'],
    effects: [{ unlockAbility: 'emberstorm' }],
  },
  sk_sorc_focus: {
    id: 'sk_sorc_focus', branch: 'sorcery', row: 4, name: 'Ashen Focus', maxRank: 2,
    desc: 'Breath measured, thought banked like a fire. +0.8 mana per second, per rank.',
    requires: ['sk_sorc_emberstorm'],
    effects: [
      { stat: 'manaRegen', add: 0.8 },
      { stat: 'manaRegen', add: 0.8 },
    ],
  },
  sk_sorc_cinders: {
    id: 'sk_sorc_cinders', branch: 'sorcery', row: 5, name: 'Heart of Cinders', maxRank: 1,
    desc: 'What the Order burned for, you now carry. +12% spell damage.',
    requires: ['sk_sorc_focus'],
    effects: [{ stat: 'spellDmgMult', pct: 12 }],
  },

  // --------------------------------------------------------------- survival
  sk_surv_hardliving: {
    id: 'sk_surv_hardliving', branch: 'survival', row: 0, name: 'Hard Living', maxRank: 3,
    desc: 'Cold camps and short rations made you. +15 maximum health per rank (+45 at rank 3).',
    requires: [],
    effects: [
      { stat: 'maxHp', add: 15 },
      { stat: 'maxHp', add: 15 },
      { stat: 'maxHp', add: 15 },
    ],
  },
  sk_surv_mend: {
    id: 'sk_surv_mend', branch: 'survival', row: 1, name: 'Mend', maxRank: 1,
    desc: 'Unlocks Mend — close your own wounds for 40 health, more with intellect.',
    requires: ['sk_surv_hardliving'],
    effects: [{ unlockAbility: 'heal' }],
  },
  sk_surv_longroad: {
    id: 'sk_surv_longroad', branch: 'survival', row: 2, name: 'Long Road', maxRank: 3,
    desc: 'A thousand miles live in the legs. +10 maximum stamina per rank (+30 at rank 3).',
    requires: ['sk_surv_mend'],
    effects: [
      { stat: 'maxStamina', add: 10 },
      { stat: 'maxStamina', add: 10 },
      { stat: 'maxStamina', add: 10 },
    ],
  },
  sk_surv_shadowstep: {
    id: 'sk_surv_shadowstep', branch: 'survival', row: 3, name: 'Shadowstep', maxRank: 1,
    desc: 'Unlocks Shadowstep — blink 8 m and slip all harm for a third of a second.',
    requires: ['sk_surv_longroad'],
    effects: [{ unlockAbility: 'shadowstep' }],
  },
  sk_surv_lightfoot: {
    id: 'sk_surv_lightfoot', branch: 'survival', row: 4, name: 'Light Foot', maxRank: 2,
    desc: 'Spend nothing you need not. Dodging costs 3 less stamina per rank (-6 at rank 2).',
    requires: ['sk_surv_shadowstep'],
    effects: [
      { stat: 'dodgeCost', add: -3 },
      { stat: 'dodgeCost', add: -3 },
    ],
  },
  sk_surv_emberveins: {
    id: 'sk_surv_emberveins', branch: 'survival', row: 5, name: 'Ember in the Veins', maxRank: 1,
    desc: 'The flame keeps what it has marked. +25% to all healing you receive.',
    requires: ['sk_surv_lightfoot'],
    effects: [{ stat: 'healMult', pct: 25 }],
  },
});
