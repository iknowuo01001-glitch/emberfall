// data/enemies.js — enemy stat blocks + loot tables (owner: enemies content agent)
// Pure data, no imports, no functions. Consumed by entities/enemy.js, entities/spawner.js,
// systems/loot.js, factories.creatureMesh.
//
// Conventions:
// - Stats are the BASELINE at `level`. Spawners pass a levelRange; the enemy module scales
//   hp/dmg/xp per level delta using BALANCE curves. Curve bands (GDD): act 1 lvl 1-4
//   hp 40-90 / dmg 8-16; act 2 lvl 4-8 hp 110-260 / dmg 18-34; act 3 lvl 8-12 hp 280-520 /
//   dmg 36-60 (act-3 mobs are the same types at spawner-scaled levels).
// - speed in m/s, aggro/attackRange in meters, attackCd in seconds.
// - body matches creatureMesh builders. Shared bodies use `scale` (direwolf, bogTyrant).
// - behavior: pack | melee | ranged | caster | wraith | neutral | boss.
//   neutral (boar): ignores the player until damaged, then retaliates within aggro radius.
//   ranged/caster: `projectile` + `minRange` (kites back inside minRange).
//   wraith: `phaseDuration`/`phaseCooldown` (translucent, untargetable immune window).
// - bosses: boss:true, bossName, arena (poi id from data/worldLayout.js), phases sorted by
//   descending `at` (hp fraction). addSpawn types reference ids in this file.
// - sounds use canonical SFX names (core/audio.js synth bank); enemy module may pitch-shift.
// - palette: 2-4 desaturated hex colors per the style bible; `eyes` keys are emissive accents.

export const ENEMIES = Object.freeze({

  // ------------------------------------------------------------- beasts (act 1)
  wolf: {
    id: 'wolf', name: 'Grey Wolf', body: 'wolf',
    level: 2, hp: 46, dmg: 9, speed: 5.2,
    aggro: 18, attackRange: 1.7, attackCd: 1.6, xp: 26,
    behavior: 'pack', radius: 0.6,
    palette: { fur: 0x5a554c, belly: 0x6e685c, eyes: 0xc8a24a },
    loot: 'lt_wolf',
    sounds: { aggro: 'growl', die: 'whineDie' },
  },

  direwolf: {
    id: 'direwolf', name: 'Direwolf', body: 'wolf', scale: 1.35,
    level: 4, hp: 88, dmg: 15, speed: 5.5,
    aggro: 22, attackRange: 1.9, attackCd: 1.5, xp: 55,
    behavior: 'pack', radius: 0.75,
    palette: { fur: 0x33312f, belly: 0x4a4540, eyes: 0xd97a2b },
    loot: 'lt_wolf',
    sounds: { aggro: 'growl', die: 'whineDie' },
  },

  boar: {
    // Neutral: grazes until struck, then charges. aggro = retaliation chase radius.
    id: 'boar', name: 'Wild Boar', body: 'boar',
    level: 2, hp: 52, dmg: 10, speed: 4.6,
    aggro: 12, attackRange: 1.6, attackCd: 2.0, xp: 22,
    behavior: 'neutral', radius: 0.55,
    palette: { hide: 0x6e5a40, bristles: 0x4a3c2a, tusks: 0xd8cdb4 },
    loot: 'lt_wolf',
    sounds: { aggro: 'growl', die: 'whineDie' },
  },

  // ---------------------------------------------------- bandits (acts 1 and 2)
  bandit: {
    id: 'bandit', name: 'Bandit', body: 'humanoid',
    level: 3, hp: 60, dmg: 12, speed: 3.6,
    aggro: 20, attackRange: 1.9, attackCd: 1.8, xp: 34,
    behavior: 'melee', radius: 0.4,
    palette: { cloth: 0x6e5a40, leather: 0x4a3c2a, skin: 0xc4a584 },
    loot: 'lt_bandit',
    sounds: { aggro: 'growl', die: 'whineDie' },
  },

  banditArcher: {
    id: 'banditArcher', name: 'Bandit Archer', body: 'humanoid',
    level: 3, hp: 48, dmg: 13, speed: 3.6,
    aggro: 28, attackRange: 24, attackCd: 2.6, xp: 36,
    behavior: 'ranged', projectile: 'arrow', minRange: 8, radius: 0.4,
    palette: { cloth: 0x4d5a35, leather: 0x5c4a36, skin: 0xb89878 },
    loot: 'lt_bandit',
    sounds: { aggro: 'growl', die: 'whineDie' },
  },

  banditBrute: {
    id: 'banditBrute', name: 'Bandit Brute', body: 'humanoid', scale: 1.12,
    level: 4, hp: 90, dmg: 16, speed: 3.0,
    aggro: 18, attackRange: 2.2, attackCd: 2.8, xp: 48,
    behavior: 'melee', radius: 0.5,
    palette: { cloth: 0x5c6358, leather: 0x3e342a, metal: 0x7a7d80, skin: 0xc4a584 },
    loot: 'lt_bandit',
    sounds: { aggro: 'growl', die: 'whineDie' },
  },

  // ------------------------------------------- the Quiet Choir (acts 2 and 3)
  cultist: {
    id: 'cultist', name: 'Choir Cultist', body: 'humanoid',
    level: 7, hp: 150, dmg: 27, speed: 3.6,
    aggro: 24, attackRange: 20, attackCd: 2.8, xp: 84,
    behavior: 'caster', projectile: 'shadowbolt', minRange: 6, radius: 0.4,
    palette: { robe: 0x2e2a33, trim: 0x8c7a4a, skin: 0xb0a290 },
    loot: 'lt_cultist',
    sounds: { aggro: 'wraith_moan', die: 'whineDie' },
  },

  cultistAcolyte: {
    id: 'cultistAcolyte', name: 'Choir Acolyte', body: 'humanoid',
    level: 6, hp: 170, dmg: 24, speed: 3.6,
    aggro: 20, attackRange: 2.0, attackCd: 2.0, xp: 72,
    behavior: 'melee', radius: 0.4,
    palette: { robe: 0x3a3340, trim: 0x6e5a40, skin: 0xb0a290 },
    loot: 'lt_cultist',
    sounds: { aggro: 'growl', die: 'whineDie' },
  },

  // ------------------------------------------------- the restless dead
  skeleton: {
    id: 'skeleton', name: 'Restless Skeleton', body: 'skeleton',
    level: 5, hp: 120, dmg: 18, speed: 3.3,
    aggro: 16, attackRange: 1.9, attackCd: 2.0, xp: 56,
    behavior: 'melee', radius: 0.4,
    palette: { bone: 0xd8cdb4, rags: 0x4a4540, eyes: 0x8fd0b6 },
    loot: 'lt_skeleton',
    sounds: { aggro: 'skel_rattle', die: 'skel_rattle' },
  },

  wraith: {
    id: 'wraith', name: 'Mist Wraith', body: 'wraith',
    level: 7, hp: 180, dmg: 28, speed: 4.0,
    aggro: 24, attackRange: 1.8, attackCd: 2.2, xp: 92,
    behavior: 'wraith', phaseDuration: 2.2, phaseCooldown: 7.5, radius: 0.5,
    palette: { shroud: 0x1c2638, cloth: 0x2e3442, eyes: 0x8fd0b6 },
    loot: 'lt_wraith',
    sounds: { aggro: 'wraith_moan', die: 'wraith_moan' },
  },

  // ------------------------------------------------------------ the Mirefen
  bogHorror: {
    id: 'bogHorror', name: 'Bog Horror', body: 'bogHorror',
    level: 5, hp: 160, dmg: 21, speed: 2.7,
    aggro: 14, attackRange: 2.2, attackCd: 2.4, xp: 64,
    behavior: 'melee', radius: 0.8,
    palette: { hide: 0x424d36, moss: 0x57633c, maw: 0x6e2a24, eyes: 0xc2d98a },
    loot: 'lt_bog',
    sounds: { aggro: 'bog_gurgle', die: 'bog_gurgle' },
  },

  // ------------------------------------------------------------------ bosses
  wardenBeast: {
    // Act 1 boss: the corrupted bear guarding the Thornwood shrine ember shard.
    id: 'wardenBeast', name: 'Warden-Beast', body: 'bear',
    boss: true, bossName: 'The Warden of Thornwood', arena: 'poi_shrine_warden',
    level: 4, hp: 460, dmg: 18, speed: 4.4,
    aggro: 24, attackRange: 2.7, attackCd: 2.2, xp: 220,
    behavior: 'boss', radius: 1.1,
    phases: [
      { at: 1.0, note: 'Claw swipes and lunging charges; circles before each rush.' },
      { at: 0.5, abilityUnlock: 'slam', note: 'Thorned hide bristles — ground slams and longer, wilder charges.' },
    ],
    palette: { fur: 0x4a3c30, hide: 0x5c4a3a, thorns: 0x3a4030, eyes: 0xd97a2b },
    loot: 'lt_boss_warden',
    sounds: { aggro: 'boss_roar', die: 'whineDie' },
  },

  bogTyrant: {
    // Act 2 miniboss in the Sunken Ring at drowned Saltreed; holds the mire shard.
    id: 'bogTyrant', name: 'Bog Tyrant', body: 'bogHorror', scale: 1.55,
    boss: true, bossName: 'The Tyrant of Saltreed', arena: 'poi_arena_bog',
    level: 7, hp: 850, dmg: 30, speed: 3.2,
    aggro: 26, attackRange: 2.8, attackCd: 2.6, xp: 420,
    behavior: 'boss', radius: 1.2,
    phases: [
      { at: 1.0, note: 'Heavy tendril sweeps; wades slow between attacks.' },
      { at: 0.5, abilityUnlock: 'slam', addSpawn: { type: 'bogHorror', count: 2 }, note: 'Calls the drowned up from the marsh; slams throw black water.' },
    ],
    palette: { hide: 0x39432f, moss: 0x4d5a35, maw: 0x8c1f1f, eyes: 0xd9c25a },
    loot: 'lt_boss_bog',
    sounds: { aggro: 'boss_roar', die: 'bog_gurgle' },
  },

  banditChief: {
    // Act 2 boss at the ruined monastery; sold his company to the Choir.
    id: 'banditChief', name: 'Bandit Chief', body: 'humanoid', scale: 1.1,
    boss: true, bossName: 'Roderic the Red', arena: 'poi_ruin_monastery',
    level: 8, hp: 1200, dmg: 34, speed: 3.8,
    aggro: 26, attackRange: 2.1, attackCd: 1.7, xp: 650,
    behavior: 'boss', radius: 0.5,
    phases: [
      { at: 1.0, note: 'Duelist: feints, quick axe combos, shield raised between swings.' },
      { at: 0.5, addSpawn: { type: 'bandit', count: 2 }, note: 'War cry — two of his company answer; he fights reckless and fast.' },
    ],
    palette: { cloth: 0x7a2a26, leather: 0x3e342a, metal: 0x7a7d80, skin: 0xc4a584 },
    loot: 'lt_boss_chief',
    sounds: { aggro: 'boss_roar', die: 'whineDie' },
  },

  hollowKing: {
    // Final boss on the Hollow Throne: Morvane, who tried to cheat death and
    // became its doorway. Three phases per the GDD.
    id: 'hollowKing', name: 'Hollow King', body: 'hollowKing',
    boss: true, finalBoss: true, bossName: 'Morvane, the Hollow King', arena: 'poi_arena_crypt',
    level: 12, hp: 2600, dmg: 70, speed: 3.5,
    aggro: 30, attackRange: 3.0, attackCd: 2.0, xp: 2000,
    behavior: 'boss', radius: 1.2,
    phases: [
      { at: 1.0, note: 'The blade king — sweeping greatsword arcs, slow and certain steps.' },
      { at: 0.66, abilityUnlock: 'summon', addSpawn: { type: 'wraith', count: 2 }, note: 'Calls the restless out of the mausoleums; blade work turns hurried.' },
      { at: 0.33, abilityUnlock: 'emberstorm', note: 'Desperation — the crown burns and an ember storm rakes the arena.' },
    ],
    palette: { armor: 0x2e3236, cloak: 0x1c2230, crown: 0xd97a2b, eyes: 0xe8943a },
    loot: 'lt_boss_king',
    sounds: { aggro: 'boss_roar', die: 'wraith_moan' },
  },
});

// ---------------------------------------------------------------------------
// Loot tables — consumed by systems/loot.js. Entry: { w, item, min, max }.
// w is the relative roll weight on a 0-100 scale (w:100 entries are effectively
// guaranteed — quest-critical boss drops use it). item is an ITEMS id or 'gold';
// min/max is the inclusive count (gold amount) range.
// Note: itm_shard_grey is deliberately in NO table — the third shard comes from
// the monastery chest/quest scripting, not a random roll.
// ---------------------------------------------------------------------------
export const LOOT_TABLES = Object.freeze({

  // ------------------------------------------------------------ enemy tables
  lt_wolf: [
    { w: 70, item: 'itm_wolf_pelt', min: 1, max: 2 },
    { w: 25, item: 'gold', min: 2, max: 7 },
    { w: 10, item: 'itm_potion_hp_s', min: 1, max: 1 },
  ],

  lt_bandit: [
    { w: 80, item: 'gold', min: 4, max: 12 },
    { w: 16, item: 'itm_potion_hp_s', min: 1, max: 1 },
    { w: 7, item: 'itm_sword_worn', min: 1, max: 1 },
    { w: 6, item: 'itm_helm_leather', min: 1, max: 1 },
    { w: 5, item: 'itm_bow_hunting', min: 1, max: 1 },
    { w: 5, item: 'itm_axe_woodsman', min: 1, max: 1 },
  ],

  lt_cultist: [
    { w: 75, item: 'gold', min: 8, max: 20 },
    { w: 16, item: 'itm_potion_mana_s', min: 1, max: 1 },
    { w: 10, item: 'itm_potion_hp_m', min: 1, max: 1 },
    { w: 6, item: 'itm_staff_ashwood', min: 1, max: 1 },
    { w: 5, item: 'itm_dagger_skinner', min: 1, max: 1 },
  ],

  lt_skeleton: [
    { w: 50, item: 'gold', min: 3, max: 10 },
    { w: 12, item: 'itm_potion_hp_s', min: 1, max: 1 },
    { w: 8, item: 'itm_sword_worn', min: 1, max: 1 },
    { w: 6, item: 'itm_helm_iron', min: 1, max: 1 },
    { w: 5, item: 'itm_legs_iron', min: 1, max: 1 },
  ],

  lt_wraith: [
    { w: 55, item: 'gold', min: 6, max: 16 },
    { w: 18, item: 'itm_potion_mana_s', min: 1, max: 1 },
    { w: 10, item: 'itm_potion_hp_m', min: 1, max: 1 },
    { w: 7, item: 'itm_ring_huntsman', min: 1, max: 1 },
  ],

  lt_bog: [
    { w: 55, item: 'gold', min: 5, max: 14 },
    { w: 14, item: 'itm_potion_hp_m', min: 1, max: 1 },
    { w: 10, item: 'itm_emberbloom', min: 1, max: 1 },
    { w: 6, item: 'itm_axe_bearded', min: 1, max: 1 },
  ],

  // ------------------------------------------------------------- boss tables
  lt_boss_warden: [
    { w: 100, item: 'itm_shard_thorn', min: 1, max: 1 },
    { w: 100, item: 'itm_wardens_claw', min: 1, max: 1 },
    { w: 100, item: 'gold', min: 40, max: 90 },
    { w: 40, item: 'itm_potion_hp_m', min: 1, max: 2 },
  ],

  lt_boss_bog: [
    { w: 100, item: 'itm_shard_mire', min: 1, max: 1 },
    { w: 100, item: 'gold', min: 60, max: 110 },
    { w: 40, item: 'itm_potion_hp_m', min: 1, max: 2 },
    { w: 25, item: 'itm_chest_iron', min: 1, max: 1 },
  ],

  lt_boss_chief: [
    { w: 100, item: 'itm_axe_ravager', min: 1, max: 1 },
    { w: 100, item: 'gold', min: 120, max: 220 },
    { w: 40, item: 'itm_potion_hp_l', min: 1, max: 1 },
    { w: 25, item: 'itm_helm_iron', min: 1, max: 1 },
  ],

  lt_boss_king: [
    { w: 100, item: 'itm_kings_edge', min: 1, max: 1 },
    { w: 100, item: 'itm_morvane_crown', min: 1, max: 1 },
    { w: 100, item: 'gold', min: 250, max: 500 },
    { w: 50, item: 'itm_potion_hp_l', min: 1, max: 2 },
  ],

  // ------------------------------------------------------------ chest tables
  lt_chest_common: [
    { w: 100, item: 'gold', min: 6, max: 18 },
    { w: 55, item: 'itm_potion_hp_s', min: 1, max: 2 },
    { w: 16, item: 'itm_sword_worn', min: 1, max: 1 },
    { w: 14, item: 'itm_helm_leather', min: 1, max: 1 },
    { w: 12, item: 'itm_legs_leather', min: 1, max: 1 },
  ],

  lt_chest_fine: [
    { w: 100, item: 'gold', min: 15, max: 35 },
    { w: 45, item: 'itm_potion_hp_m', min: 1, max: 1 },
    { w: 22, item: 'itm_draught_stamina', min: 1, max: 2 },
    { w: 16, item: 'itm_sword_militia', min: 1, max: 1 },
    { w: 14, item: 'itm_chest_leather', min: 1, max: 1 },
    { w: 12, item: 'itm_helm_iron', min: 1, max: 1 },
    { w: 10, item: 'itm_bow_hunting', min: 1, max: 1 },
  ],

  lt_chest_rare: [
    { w: 100, item: 'gold', min: 30, max: 70 },
    { w: 45, item: 'itm_potion_hp_m', min: 1, max: 2 },
    { w: 18, item: 'itm_sword_veylsteel', min: 1, max: 1 },
    { w: 16, item: 'itm_axe_ravager', min: 1, max: 1 },
    { w: 14, item: 'itm_chest_iron', min: 1, max: 1 },
    { w: 12, item: 'itm_bow_yew', min: 1, max: 1 },
    { w: 12, item: 'itm_staff_veilwood', min: 1, max: 1 },
    { w: 10, item: 'itm_amulet_riverpearl', min: 1, max: 1 },
  ],

  lt_chest_epic: [
    { w: 100, item: 'gold', min: 70, max: 150 },
    { w: 50, item: 'itm_potion_hp_l', min: 1, max: 2 },
    { w: 18, item: 'itm_sword_choirbane', min: 1, max: 1 },
    { w: 16, item: 'itm_gs_oathkeeper', min: 1, max: 1 },
    { w: 14, item: 'itm_chest_choir', min: 1, max: 1 },
    { w: 12, item: 'itm_helm_choir', min: 1, max: 1 },
    { w: 12, item: 'itm_amulet_ashen', min: 1, max: 1 },
  ],

  lt_chest_legendary: [
    { w: 100, item: 'gold', min: 150, max: 300 },
    { w: 60, item: 'itm_potion_hp_l', min: 2, max: 3 },
    { w: 25, item: 'itm_gs_oathkeeper', min: 1, max: 1 },
    { w: 22, item: 'itm_amulet_ashen', min: 1, max: 1 },
    { w: 20, item: 'itm_helm_kingsguard', min: 1, max: 1 },
    { w: 18, item: 'itm_chest_kingsguard', min: 1, max: 1 },
  ],
});
