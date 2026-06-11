// data/items.js — every item definition: weapons, armor, trinkets, consumables, materials (owner: items content agent)
// Pure data, no imports. Schema per ARCHITECTURE §8. Conventions consumed by engines:
//   speed = attack-rate multiplier; scaling = attribute that boosts weapon damage;
//   level = required player level to equip; bonus = flat attribute adds while equipped;
//   status = on-hit effect {type:'burn'|'bleed'|'poison', chance, dps, dur} resolved by combat;
//   use = consumable effect {heal, mana, stamina, regen:{hps,dur}, cure} resolved by inventory;
//   quest:true = cannot be sold or dropped. Tiers: common | fine | rare | epic | legendary.

export const ITEMS = Object.freeze({

  // ================================================================ weapons — swords (str, 1.0)
  itm_sword_worn: { id: 'itm_sword_worn', name: 'Worn Longsword', slot: 'weapon', wtype: 'sword',
    tier: 'common', level: 1, dmg: 12, speed: 1.0, scaling: 'str', stack: 1, value: 18,
    icon: { base: 'sword', hue: 210 }, desc: 'Nicked and oiled a hundred times.' },

  itm_sword_militia: { id: 'itm_sword_militia', name: 'Militia Arming Sword', slot: 'weapon', wtype: 'sword',
    tier: 'fine', level: 3, dmg: 18, speed: 1.0, scaling: 'str', stack: 1, value: 52,
    icon: { base: 'sword', hue: 215 }, desc: 'Issued in better years, to luckier men.' },

  itm_sword_veylsteel: { id: 'itm_sword_veylsteel', name: 'Veylsteel Longsword', slot: 'weapon', wtype: 'sword',
    tier: 'rare', level: 6, dmg: 30, speed: 1.0, scaling: 'str', stack: 1, value: 150,
    icon: { base: 'sword', hue: 200 }, desc: 'Lake-quenched steel, grey as morning fog.' },

  itm_sword_choirbane: { id: 'itm_sword_choirbane', name: 'Choirbane', slot: 'weapon', wtype: 'sword',
    tier: 'epic', level: 9, dmg: 43, speed: 1.0, scaling: 'str', stack: 1, value: 320,
    icon: { base: 'sword', hue: 46 }, desc: 'Order steel. It warms when the Choir sings.' },

  itm_kings_edge: { id: 'itm_kings_edge', name: "King's Edge", slot: 'weapon', wtype: 'sword',
    tier: 'legendary', level: 12, dmg: 58, speed: 1.0, scaling: 'str', bonus: { str: 2 },
    status: { type: 'burn', chance: 0.3, dps: 6, dur: 3 }, stack: 1, value: 560,
    icon: { base: 'sword', hue: 25 }, desc: "The Hollow King's blade. It still expects kneeling." },

  // ================================================================ weapons — axes (str, 0.9)
  itm_axe_woodsman: { id: 'itm_axe_woodsman', name: "Woodsman's Axe", slot: 'weapon', wtype: 'axe',
    tier: 'common', level: 1, dmg: 13, speed: 0.9, scaling: 'str', stack: 1, value: 16,
    icon: { base: 'axe', hue: 30 }, desc: 'Meant for timber. It does not mind bone.' },

  itm_axe_bearded: { id: 'itm_axe_bearded', name: 'Bearded Axe', slot: 'weapon', wtype: 'axe',
    tier: 'fine', level: 4, dmg: 23, speed: 0.9, scaling: 'str', stack: 1, value: 66,
    icon: { base: 'axe', hue: 212 }, desc: 'Raider-pattern, hooked to drag shields down.' },

  itm_wardens_claw: { id: 'itm_wardens_claw', name: "Warden's Claw", slot: 'weapon', wtype: 'axe',
    tier: 'rare', level: 5, dmg: 29, speed: 0.9, scaling: 'str',
    status: { type: 'bleed', chance: 0.35, dps: 4, dur: 4 }, stack: 1, value: 180,
    icon: { base: 'axe', hue: 95 }, desc: 'Cut from the warden-beast. The sap has not dried.' },

  itm_axe_ravager: { id: 'itm_axe_ravager', name: 'Ravager Axe', slot: 'weapon', wtype: 'axe',
    tier: 'rare', level: 7, dmg: 36, speed: 0.9, scaling: 'str', stack: 1, value: 175,
    icon: { base: 'axe', hue: 10 }, desc: 'Bandit work: ugly, heavy, effective.' },

  itm_axe_pyrecleaver: { id: 'itm_axe_pyrecleaver', name: 'Pyrecleaver', slot: 'weapon', wtype: 'axe',
    tier: 'epic', level: 10, dmg: 49, speed: 0.9, scaling: 'str',
    status: { type: 'burn', chance: 0.25, dps: 5, dur: 3 }, stack: 1, value: 335,
    icon: { base: 'axe', hue: 22 }, desc: 'Its edge keeps a heat the forge never gave it.' },

  // ========================================================= weapons — greatswords (str, 0.7)
  itm_gs_rusted: { id: 'itm_gs_rusted', name: 'Rusted Greatsword', slot: 'weapon', wtype: 'greatsword',
    tier: 'common', level: 2, dmg: 18, speed: 0.7, scaling: 'str', stack: 1, value: 24,
    icon: { base: 'greatsword', hue: 18 }, desc: 'Taken from a cairn. The owner kept still.' },

  itm_gs_quarry: { id: 'itm_gs_quarry', name: "Quarryman's Greatblade", slot: 'weapon', wtype: 'greatsword',
    tier: 'fine', level: 5, dmg: 31, speed: 0.7, scaling: 'str', stack: 1, value: 90,
    icon: { base: 'greatsword', hue: 220 }, desc: 'Square slab steel from the quarry sheds.' },

  itm_gs_oathkeeper: { id: 'itm_gs_oathkeeper', name: 'Oathkeeper', slot: 'weapon', wtype: 'greatsword',
    tier: 'rare', level: 8, dmg: 46, speed: 0.7, scaling: 'str', stack: 1, value: 210,
    icon: { base: 'greatsword', hue: 210 }, desc: 'An Ember knight carried this home, and nothing else.' },

  itm_emberbrand: { id: 'itm_emberbrand', name: 'Emberbrand', slot: 'weapon', wtype: 'greatsword',
    tier: 'epic', level: 8, dmg: 52, speed: 0.7, scaling: 'str', quest: true,
    status: { type: 'burn', chance: 0.5, dps: 8, dur: 3 }, stack: 1, value: 400,
    icon: { base: 'greatsword', hue: 24 }, desc: "Olda's last work. The old flame sleeps in the fuller." },

  // ============================================================= weapons — daggers (agi, 1.5)
  itm_dagger_rust: { id: 'itm_dagger_rust', name: 'Rustpitted Knife', slot: 'weapon', wtype: 'dagger',
    tier: 'common', level: 1, dmg: 8, speed: 1.5, scaling: 'agi', stack: 1, value: 12,
    icon: { base: 'dagger', hue: 18 }, desc: "A farmhand's knife, kept for worse than rope." },

  itm_dagger_skinner: { id: 'itm_dagger_skinner', name: "Skinner's Dirk", slot: 'weapon', wtype: 'dagger',
    tier: 'fine', level: 3, dmg: 12, speed: 1.5, scaling: 'agi', stack: 1, value: 46,
    icon: { base: 'dagger', hue: 30 }, desc: 'Thin, sharp, and honest about its trade.' },

  itm_mire_kris: { id: 'itm_mire_kris', name: 'Mire Kris', slot: 'weapon', wtype: 'dagger',
    tier: 'rare', level: 6, dmg: 20, speed: 1.5, scaling: 'agi',
    status: { type: 'poison', chance: 0.4, dps: 3, dur: 6 }, stack: 1, value: 165,
    icon: { base: 'dagger', hue: 130 }, desc: "Wave-bladed, pried from a drowned man's grip." },

  itm_dagger_nightthorn: { id: 'itm_dagger_nightthorn', name: 'Nightthorn', slot: 'weapon', wtype: 'dagger',
    tier: 'epic', level: 9, dmg: 29, speed: 1.5, scaling: 'agi',
    status: { type: 'bleed', chance: 0.3, dps: 3, dur: 4 }, stack: 1, value: 300,
    icon: { base: 'dagger', hue: 275 }, desc: 'A thorn the forest grew on purpose.' },

  // ================================================================ weapons — bows (agi, 0.85)
  itm_bow_hunting: { id: 'itm_bow_hunting', name: 'Hunting Shortbow', slot: 'weapon', wtype: 'bow',
    tier: 'common', level: 1, dmg: 11, speed: 0.85, scaling: 'agi', stack: 1, value: 15,
    icon: { base: 'bow', hue: 30 }, desc: 'Short-drawn and quick to the shoulder.' },

  itm_bow_yew: { id: 'itm_bow_yew', name: 'Yew Longbow', slot: 'weapon', wtype: 'bow',
    tier: 'fine', level: 4, dmg: 24, speed: 0.85, scaling: 'agi', stack: 1, value: 64,
    icon: { base: 'bow', hue: 28 }, desc: 'Good yew, cut from a churchyard tree.' },

  itm_bow_warbow: { id: 'itm_bow_warbow', name: 'Thornwood Warbow', slot: 'weapon', wtype: 'bow',
    tier: 'rare', level: 7, dmg: 37, speed: 0.85, scaling: 'agi', stack: 1, value: 170,
    icon: { base: 'bow', hue: 18 }, desc: 'Thornwood heartwood, strung with wolf-gut.' },

  itm_bow_gravewind: { id: 'itm_bow_gravewind', name: 'Gravewind', slot: 'weapon', wtype: 'bow',
    tier: 'epic', level: 10, dmg: 52, speed: 0.85, scaling: 'agi', stack: 1, value: 330,
    icon: { base: 'bow', hue: 250 }, desc: 'The string sighs like wind over graves.' },

  itm_bow_dawnfeather: { id: 'itm_bow_dawnfeather', name: 'Dawnfeather', slot: 'weapon', wtype: 'bow',
    tier: 'legendary', level: 11, dmg: 56, speed: 0.85, scaling: 'agi', bonus: { agi: 2 },
    stack: 1, value: 470,
    icon: { base: 'bow', hue: 42 }, desc: 'Fletched pale. It remembers the sun kindly.' },

  // ================================================================ weapons — staves (int, 0.95)
  itm_staff_ashwood: { id: 'itm_staff_ashwood', name: 'Ashwood Staff', slot: 'weapon', wtype: 'staff',
    tier: 'common', level: 1, dmg: 11, speed: 0.95, scaling: 'int', stack: 1, value: 15,
    icon: { base: 'staff', hue: 32 }, desc: 'An ash stave, more walking than wizardry.' },

  itm_staff_hedgemage: { id: 'itm_staff_hedgemage', name: "Hedge-Mage's Staff", slot: 'weapon', wtype: 'staff',
    tier: 'fine', level: 3, dmg: 18, speed: 0.95, scaling: 'int', stack: 1, value: 50,
    icon: { base: 'staff', hue: 100 }, desc: 'Knot-carved by a hedge-mage, paid in eggs.' },

  itm_staff_veilwood: { id: 'itm_staff_veilwood', name: 'Veilwood Staff', slot: 'weapon', wtype: 'staff',
    tier: 'rare', level: 6, dmg: 31, speed: 0.95, scaling: 'int', stack: 1, value: 145,
    icon: { base: 'staff', hue: 200 }, desc: 'Grown in the fog and never quite dry.' },

  itm_staff_cinder: { id: 'itm_staff_cinder', name: 'Cinder Crozier', slot: 'weapon', wtype: 'staff',
    tier: 'epic', level: 9, dmg: 45, speed: 0.95, scaling: 'int',
    status: { type: 'burn', chance: 0.3, dps: 5, dur: 3 }, stack: 1, value: 310,
    icon: { base: 'staff', hue: 24 }, desc: 'Chapel work. The cinder in its crown never cools.' },

  itm_staff_hollow: { id: 'itm_staff_hollow', name: 'Hollow Sceptre', slot: 'weapon', wtype: 'staff',
    tier: 'legendary', level: 12, dmg: 57, speed: 0.95, scaling: 'int', bonus: { int: 2 },
    stack: 1, value: 540,
    icon: { base: 'staff', hue: 268 }, desc: "A king's sceptre, hollowed to the pith." },

  // ================================================================ armor — padded (common)
  itm_helm_padded: { id: 'itm_helm_padded', name: 'Padded Cap', slot: 'head',
    tier: 'common', level: 1, armor: 2, stack: 1, value: 8,
    icon: { base: 'helm', hue: 38 }, desc: 'Quilted wool, smelling of older wars.' },

  itm_chest_padded: { id: 'itm_chest_padded', name: 'Padded Gambeson', slot: 'chest',
    tier: 'common', level: 1, armor: 4, stack: 1, value: 14,
    icon: { base: 'chest', hue: 38 }, desc: 'Stuffed with rags and a little courage.' },

  itm_legs_padded: { id: 'itm_legs_padded', name: 'Padded Trews', slot: 'legs',
    tier: 'common', level: 1, armor: 3, stack: 1, value: 10,
    icon: { base: 'legs', hue: 38 }, desc: 'Thick-sewn against cold and worse.' },

  // ================================================================ armor — wanderer (common)
  itm_helm_wanderer: { id: 'itm_helm_wanderer', name: "Wanderer's Hood", slot: 'head',
    tier: 'common', level: 2, armor: 2, stack: 1, value: 10,
    icon: { base: 'helm', hue: 35 }, desc: 'Deep enough to go unrecognized.' },

  itm_chest_wanderer: { id: 'itm_chest_wanderer', name: "Wanderer's Coat", slot: 'chest',
    tier: 'common', level: 2, armor: 4, stack: 1, value: 16,
    icon: { base: 'chest', hue: 35 }, desc: 'Road dust in every seam.' },

  itm_legs_wanderer: { id: 'itm_legs_wanderer', name: 'Road-Worn Breeches', slot: 'legs',
    tier: 'common', level: 2, armor: 3, stack: 1, value: 12,
    icon: { base: 'legs', hue: 35 }, desc: 'Patched at knee and seat. Miles left in them.' },

  // ================================================================ armor — leather (fine)
  itm_helm_leather: { id: 'itm_helm_leather', name: 'Leather Helm', slot: 'head',
    tier: 'fine', level: 3, armor: 4, stack: 1, value: 30,
    icon: { base: 'helm', hue: 28 }, desc: 'Boiled ox-hide, hard as bad bread.' },

  itm_chest_leather: { id: 'itm_chest_leather', name: 'Leather Cuirass', slot: 'chest',
    tier: 'fine', level: 3, armor: 7, stack: 1, value: 48,
    icon: { base: 'chest', hue: 28 }, desc: 'Layered hide, waxed against the wet.' },

  itm_legs_leather: { id: 'itm_legs_leather', name: 'Leather Greaves', slot: 'legs',
    tier: 'fine', level: 3, armor: 5, stack: 1, value: 38,
    icon: { base: 'legs', hue: 28 }, desc: 'Scuffed pale at the shin by underbrush.' },

  // ================================================================ armor — hunter (fine, agi)
  itm_helm_hunter: { id: 'itm_helm_hunter', name: "Hunter's Hood", slot: 'head',
    tier: 'fine', level: 4, armor: 3, bonus: { agi: 1 }, stack: 1, value: 42,
    icon: { base: 'helm', hue: 95 }, desc: 'Smells of pine and patience.' },

  itm_chest_hunter: { id: 'itm_chest_hunter', name: "Hunter's Jack", slot: 'chest',
    tier: 'fine', level: 4, armor: 6, bonus: { agi: 2 }, stack: 1, value: 62,
    icon: { base: 'chest', hue: 95 }, desc: 'Cut loose at the shoulder for the draw.' },

  itm_legs_hunter: { id: 'itm_legs_hunter', name: "Hunter's Leggings", slot: 'legs',
    tier: 'fine', level: 4, armor: 5, bonus: { agi: 1 }, stack: 1, value: 50,
    icon: { base: 'legs', hue: 95 }, desc: 'Quiet in bracken, quick over stone.' },

  // ================================================================ armor — iron (rare)
  itm_helm_iron: { id: 'itm_helm_iron', name: 'Iron Helm', slot: 'head',
    tier: 'rare', level: 6, armor: 6, stack: 1, value: 80,
    icon: { base: 'helm', hue: 212 }, desc: 'A plain bowl of iron. It has done its work.' },

  itm_chest_iron: { id: 'itm_chest_iron', name: 'Iron Cuirass', slot: 'chest',
    tier: 'rare', level: 6, armor: 10, stack: 1, value: 120,
    icon: { base: 'chest', hue: 212 }, desc: "Brann's pattern: plain, heavy, dependable." },

  itm_legs_iron: { id: 'itm_legs_iron', name: 'Iron Greaves', slot: 'legs',
    tier: 'rare', level: 6, armor: 8, stack: 1, value: 100,
    icon: { base: 'legs', hue: 212 }, desc: 'They ring on stone like a slow bell.' },

  // ================================================================ armor — mirewalker (rare, vig)
  itm_helm_mirewalker: { id: 'itm_helm_mirewalker', name: 'Mirewalker Cowl', slot: 'head',
    tier: 'rare', level: 7, armor: 5, bonus: { vig: 1 }, stack: 1, value: 95,
    icon: { base: 'helm', hue: 150 }, desc: 'Oiled against a fog that remembers voices.' },

  itm_chest_mirewalker: { id: 'itm_chest_mirewalker', name: 'Mirewalker Harness', slot: 'chest',
    tier: 'rare', level: 7, armor: 9, bonus: { vig: 2 }, stack: 1, value: 135,
    icon: { base: 'chest', hue: 150 }, desc: 'Waxed hide and bog-tar. The damp gives up.' },

  itm_legs_mirewalker: { id: 'itm_legs_mirewalker', name: 'Mirewalker Waders', slot: 'legs',
    tier: 'rare', level: 7, armor: 7, bonus: { vig: 1 }, stack: 1, value: 110,
    icon: { base: 'legs', hue: 150 }, desc: 'Laced high against leeches and worse.' },

  // ================================================================ armor — emberplate (epic)
  itm_helm_emberplate: { id: 'itm_helm_emberplate', name: 'Emberplate Helm', slot: 'head',
    tier: 'epic', level: 9, armor: 9, stack: 1, value: 235,
    icon: { base: 'helm', hue: 24 }, desc: 'Order plate, ember-etched at the brow.' },

  itm_chest_emberplate: { id: 'itm_chest_emberplate', name: 'Emberplate Cuirass', slot: 'chest',
    tier: 'epic', level: 9, armor: 15, bonus: { str: 2 }, stack: 1, value: 310,
    icon: { base: 'chest', hue: 24 }, desc: "Knight's plate, veined with cooling fire." },

  itm_legs_emberplate: { id: 'itm_legs_emberplate', name: 'Emberplate Greaves', slot: 'legs',
    tier: 'epic', level: 9, armor: 12, stack: 1, value: 265,
    icon: { base: 'legs', hue: 24 }, desc: 'The steel remembers the processional road.' },

  // ================================================================ armor — choir vestments (epic, int)
  itm_helm_choir: { id: 'itm_helm_choir', name: 'Choir Cowl', slot: 'head',
    tier: 'epic', level: 9, armor: 7, bonus: { int: 2 }, stack: 1, value: 225,
    icon: { base: 'helm', hue: 268 }, desc: 'The hood is sewn shut at the mouth.' },

  itm_chest_choir: { id: 'itm_chest_choir', name: 'Choir Vestment', slot: 'chest',
    tier: 'epic', level: 9, armor: 12, bonus: { int: 2 }, stack: 1, value: 290,
    icon: { base: 'chest', hue: 268 }, desc: 'Grey silk, stitched with unsounded hymns.' },

  itm_legs_choir: { id: 'itm_legs_choir', name: 'Choir Wraps', slot: 'legs',
    tier: 'epic', level: 9, armor: 10, bonus: { int: 1 }, stack: 1, value: 250,
    icon: { base: 'legs', hue: 268 }, desc: 'Wound tight, in the manner of the silent dead.' },

  // ================================================================ armor — kingsguard (legendary)
  itm_helm_kingsguard: { id: 'itm_helm_kingsguard', name: 'Kingsguard Helm', slot: 'head',
    tier: 'legendary', level: 11, armor: 13, bonus: { vig: 2 }, stack: 1, value: 410,
    icon: { base: 'helm', hue: 228 }, desc: 'Worn by those who watched the king go hollow.' },

  itm_chest_kingsguard: { id: 'itm_chest_kingsguard', name: 'Kingsguard Plate', slot: 'chest',
    tier: 'legendary', level: 11, armor: 22, bonus: { str: 2, vig: 2 }, stack: 1, value: 520,
    icon: { base: 'chest', hue: 228 }, desc: 'Black plate that never rusted. It would not dare.' },

  itm_legs_kingsguard: { id: 'itm_legs_kingsguard', name: 'Kingsguard Greaves', slot: 'legs',
    tier: 'legendary', level: 11, armor: 17, bonus: { str: 1 }, stack: 1, value: 450,
    icon: { base: 'legs', hue: 228 }, desc: 'Greaves that knelt too long at a hollow throne.' },

  // ================================================================ trinkets
  itm_ring_copper: { id: 'itm_ring_copper', name: 'Copper Ring', slot: 'trinket',
    tier: 'common', level: 1, bonus: { vig: 1 }, stack: 1, value: 20,
    icon: { base: 'ring', hue: 30 }, desc: 'Green where it kisses the finger.' },

  itm_ring_huntsman: { id: 'itm_ring_huntsman', name: "Huntsman's Band", slot: 'trinket',
    tier: 'fine', level: 4, bonus: { agi: 2 }, stack: 1, value: 80,
    icon: { base: 'ring', hue: 90 }, desc: 'Antler-carved, worn smooth by worry.' },

  itm_amulet_riverpearl: { id: 'itm_amulet_riverpearl', name: 'Riverpearl Amulet', slot: 'trinket',
    tier: 'rare', level: 6, bonus: { int: 2, vig: 1 }, stack: 1, value: 170,
    icon: { base: 'amulet', hue: 195 }, desc: 'A Veyl pearl, cool as deep water.' },

  itm_amulet_ashen: { id: 'itm_amulet_ashen', name: 'Ashen Reliquary', slot: 'trinket',
    tier: 'epic', level: 9, bonus: { str: 2, vig: 2 }, stack: 1, value: 330,
    icon: { base: 'amulet', hue: 24 }, desc: 'Holds the ash of an Ember knight. It is warm.' },

  itm_ring_hollow: { id: 'itm_ring_hollow', name: 'Hollow Band', slot: 'trinket',
    tier: 'legendary', level: 11, bonus: { str: 2, agi: 2, int: 2 }, stack: 1, value: 470,
    icon: { base: 'ring', hue: 260 }, desc: 'A wedding band grown too wide and too cold.' },

  // ================================================================ consumables
  itm_potion_hp_s: { id: 'itm_potion_hp_s', name: 'Small Healing Potion', slot: 'consumable',
    tier: 'common', use: { heal: 45 }, stack: 10, value: 14,
    icon: { base: 'potion', hue: 0 }, desc: 'Bitter red. It knits the small hurts.' },

  itm_potion_hp_m: { id: 'itm_potion_hp_m', name: 'Healing Potion', slot: 'consumable',
    tier: 'fine', use: { heal: 90 }, stack: 10, value: 32,
    icon: { base: 'potion', hue: 0 }, desc: "Wren's good red, brewed strong." },

  itm_potion_hp_l: { id: 'itm_potion_hp_l', name: 'Strong Healing Potion', slot: 'consumable',
    tier: 'rare', use: { heal: 160 }, stack: 10, value: 70,
    icon: { base: 'potion', hue: 0 }, desc: 'Thick as blood, and kinder.' },

  itm_potion_mana_s: { id: 'itm_potion_mana_s', name: 'Small Mana Potion', slot: 'consumable',
    tier: 'common', use: { mana: 60 }, stack: 10, value: 18,
    icon: { base: 'potion', hue: 220 }, desc: 'Cold on the tongue, bright behind the eyes.' },

  itm_potion_mana_m: { id: 'itm_potion_mana_m', name: 'Mana Potion', slot: 'consumable',
    tier: 'fine', use: { mana: 120 }, stack: 10, value: 42,
    icon: { base: 'potion', hue: 220 }, desc: 'Deep blue, bottled under a new moon.' },

  itm_draught_stamina: { id: 'itm_draught_stamina', name: 'Stamina Draught', slot: 'consumable',
    tier: 'common', use: { stamina: 100 }, stack: 10, value: 16,
    icon: { base: 'potion', hue: 95 }, desc: 'A sour brew that wakes the legs.' },

  itm_stew_hearty: { id: 'itm_stew_hearty', name: 'Hearty Stew', slot: 'consumable',
    tier: 'common', use: { heal: 60, regen: { hps: 3, dur: 30 } }, stack: 10, value: 24,
    icon: { base: 'stew', hue: 35 }, desc: "Osric's stew. It forgives a hard day." },

  itm_antidote: { id: 'itm_antidote', name: 'Antidote', slot: 'consumable',
    tier: 'common', use: { cure: 'poison' }, stack: 10, value: 20,
    icon: { base: 'potion', hue: 130 }, desc: 'Chalky and vile. It works.' },

  // ================================================================ materials
  itm_wolf_pelt: { id: 'itm_wolf_pelt', name: 'Wolf Pelt', slot: 'material',
    tier: 'common', stack: 10, value: 6,
    icon: { base: 'pelt', hue: 30 }, desc: 'A grey winter coat, thick at the collar.' },

  itm_pelt_dire: { id: 'itm_pelt_dire', name: 'Direwolf Pelt', slot: 'material',
    tier: 'fine', stack: 10, value: 16,
    icon: { base: 'pelt', hue: 240 }, desc: 'Black-hackled, broad as a door.' },

  itm_boar_tusk: { id: 'itm_boar_tusk', name: 'Boar Tusk', slot: 'material',
    tier: 'common', stack: 10, value: 5,
    icon: { base: 'ore', hue: 45 }, desc: 'Yellowed ivory, chipped on something harder.' },

  itm_grave_ash: { id: 'itm_grave_ash', name: 'Grave Ash', slot: 'material',
    tier: 'fine', stack: 10, value: 12,
    icon: { base: 'herb', hue: 260 }, desc: 'Fine grey ash. It falls upward, slowly.' },

  itm_bog_root: { id: 'itm_bog_root', name: 'Bogroot', slot: 'material',
    tier: 'common', stack: 10, value: 7,
    icon: { base: 'herb', hue: 130 }, desc: 'A black root that bleeds when cut.' },

  itm_emberbloom: { id: 'itm_emberbloom', name: 'Emberbloom', slot: 'material',
    tier: 'fine', quest: true, stack: 10, value: 9,
    icon: { base: 'herb', hue: 22 }, desc: 'It blooms only where something burned.' },

  itm_rare_ore: { id: 'itm_rare_ore', name: 'Cold Iron Ore', slot: 'material',
    tier: 'rare', stack: 10, value: 45,
    icon: { base: 'ore', hue: 215 }, desc: 'Highland iron, cold even in the fist.' },

  itm_shard_iron: { id: 'itm_shard_iron', name: 'Shard-Iron', slot: 'material',
    tier: 'rare', quest: true, stack: 10, value: 60,
    icon: { base: 'ore', hue: 25 }, desc: 'Star-grey metal that can hold a living flame.' },

  itm_shard_thorn: { id: 'itm_shard_thorn', name: 'Thornwood Ember Shard', slot: 'material',
    tier: 'epic', quest: true, stack: 1, value: 250,
    icon: { base: 'shard', hue: 22 }, desc: 'The Thornwood shard. Warm, like a held bird.' },

  itm_shard_mire: { id: 'itm_shard_mire', name: 'Saltreed Ember Shard', slot: 'material',
    tier: 'epic', quest: true, stack: 1, value: 250,
    icon: { base: 'shard', hue: 24 }, desc: 'The Saltreed shard. The damp never touched it.' },

  itm_shard_grey: { id: 'itm_shard_grey', name: 'Greyspine Ember Shard', slot: 'material',
    tier: 'epic', quest: true, stack: 1, value: 250,
    icon: { base: 'shard', hue: 26 }, desc: 'The mountain shard. It brightens near iron.' },

  itm_old_key_mill: { id: 'itm_old_key_mill', name: 'Old Mill Key', slot: 'material',
    tier: 'common', quest: true, stack: 1, value: 2,
    icon: { base: 'key', hue: 42 }, desc: 'Rust scales off it like dried blood.' },

  itm_choir_sigil: { id: 'itm_choir_sigil', name: 'Choir Sigil', slot: 'material',
    tier: 'rare', quest: true, stack: 10, value: 15,
    icon: { base: 'sigil', hue: 268 }, desc: 'A sewn-shut mouth, worked in silver thread.' },

  itm_lantern_drowned: { id: 'itm_lantern_drowned', name: 'Lantern for the Drowned', slot: 'material',
    tier: 'common', quest: true, stack: 10, value: 10,
    icon: { base: 'lantern', hue: 45 }, desc: 'A small lamp for those the water kept.' },

  itm_brann_shipment: { id: 'itm_brann_shipment', name: "Brann's Shipment", slot: 'material',
    tier: 'fine', quest: true, stack: 1, value: 30,
    icon: { base: 'ore', hue: 210 }, desc: 'A crate of good iron, three weeks overdue.' },

  itm_morvane_crown: { id: 'itm_morvane_crown', name: "Morvane's Crown", slot: 'material',
    tier: 'legendary', quest: true, stack: 1, value: 600,
    icon: { base: 'crown', hue: 28 }, desc: 'Lighter than a crown should be. Hollow.' },
});
