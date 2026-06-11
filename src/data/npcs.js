// data/npcs.js — every named NPC: homes, schedules, merchant stock, appearance, voice (owner: npcs content agent)
// Pure data, no imports. Conventions consumed by engines (entities/npc.js, systems/dialogue.js, ui/shopUI.js):
//   home = poi id from data/worldLayout.js — the NPC's day anchor (spawn at that POI's pad);
//   wanderRadius = max meters the NPC strays from the anchor while idling by day (3–15);
//   schedule.nightPos = where the NPC heads when sunUp is false: 'poi_inn' or 'home';
//   dialogue = root key in data/dialogues.js (always the NPC's own id);
//   merchant = item ids from data/items.js stocked when dialogue opens the shop; absent = not a merchant;
//   appearance.palette = muted hex tints for characterMesh (cloth/hair/skin), desaturated per style bible;
//   appearance.hood / appearance.apron = optional costume flags for characterMesh build;
//   voicePitch = dialogue blip pitch multiplier, 0.7 (low) – 1.3 (high).

export const NPCS = Object.freeze({

  npc_maren: { id: 'npc_maren', name: 'Maren', title: 'Elder of Emberhollow',
    home: 'poi_well', wanderRadius: 12,
    schedule: { nightPos: 'poi_inn' },
    dialogue: 'npc_maren',
    appearance: { palette: { cloth: 0x55616e, hair: 0x968f82, skin: 0xc4ab92 } },
    voicePitch: 1.0 },

  npc_brann: { id: 'npc_brann', name: 'Brann', title: 'Village Smith',
    home: 'poi_forge', wanderRadius: 6,
    schedule: { nightPos: 'poi_inn' },
    dialogue: 'npc_brann',
    merchant: [
      'itm_sword_worn', 'itm_sword_militia', 'itm_sword_veylsteel',
      'itm_axe_woodsman', 'itm_axe_bearded', 'itm_bow_hunting', 'itm_staff_hedgemage',
      'itm_helm_padded', 'itm_chest_padded', 'itm_chest_leather',
      'itm_helm_iron', 'itm_chest_iron',
    ],
    appearance: { palette: { cloth: 0x474039, hair: 0x3b352e, skin: 0xa9866a }, apron: true },
    voicePitch: 0.72 },

  npc_wren: { id: 'npc_wren', name: 'Wren', title: 'Herbalist',
    home: 'poi_house_4', wanderRadius: 14,
    schedule: { nightPos: 'poi_inn' },
    dialogue: 'npc_wren',
    merchant: [
      'itm_potion_hp_s', 'itm_potion_hp_m', 'itm_potion_hp_l',
      'itm_potion_mana_s', 'itm_potion_mana_m', 'itm_draught_stamina',
      'itm_antidote', 'itm_stew_hearty', 'itm_emberbloom',
    ],
    appearance: { palette: { cloth: 0x6b7245, hair: 0x77512f, skin: 0xc9ae93 } },
    voicePitch: 1.12 },

  npc_osric: { id: 'npc_osric', name: 'Osric', title: 'Keeper of the Ember Hearth',
    home: 'poi_inn', wanderRadius: 4,
    schedule: { nightPos: 'poi_inn' },
    dialogue: 'npc_osric',
    appearance: { palette: { cloth: 0x7d5f3e, hair: 0x6d5c45, skin: 0xbf9b80 }, apron: true },
    voicePitch: 0.88 },

  npc_edda: { id: 'npc_edda', name: 'Edda', title: 'Priestess of the Emberheart',
    home: 'poi_chapel', wanderRadius: 5,
    schedule: { nightPos: 'home' },
    dialogue: 'npc_edda',
    appearance: { palette: { cloth: 0xb5aa8e, hair: 0xb1a17b, skin: 0xd1bda4 }, hood: true },
    voicePitch: 1.05 },

  npc_kell: { id: 'npc_kell', name: 'Kell', title: 'Hunter of Thornwood',
    home: 'poi_camp_hunter', wanderRadius: 10,
    schedule: { nightPos: 'home' },
    dialogue: 'npc_kell',
    appearance: { palette: { cloth: 0x3e4a33, hair: 0x4b3c2b, skin: 0x9c7e60 } },
    voicePitch: 0.8 },

  npc_tam: { id: 'npc_tam', name: 'Tam', title: 'Gravedigger',
    home: 'poi_graveyard', wanderRadius: 8,
    schedule: { nightPos: 'home' },
    dialogue: 'npc_tam',
    appearance: { palette: { cloth: 0x5a5142, hair: 0x837b6c, skin: 0xb39478 } },
    voicePitch: 0.92 },

  npc_sella: { id: 'npc_sella', name: 'Sella', title: 'Mirewife',
    home: 'poi_hut_sella', wanderRadius: 7,
    schedule: { nightPos: 'home' },
    dialogue: 'npc_sella',
    appearance: { palette: { cloth: 0x4f6058, hair: 0xa8a294, skin: 0xb5a48d }, hood: true },
    voicePitch: 1.18 },

  npc_olda: { id: 'npc_olda', name: 'Olda', title: 'Smith-Hermit of the Greyspine',
    home: 'poi_forge_olda', wanderRadius: 5,
    schedule: { nightPos: 'home' },
    dialogue: 'npc_olda',
    appearance: { palette: { cloth: 0x70432b, hair: 0xcfc8ba, skin: 0xab9075 } },
    voicePitch: 0.95 },

  npc_hale: { id: 'npc_hale', name: 'Hale', title: 'Captain of the Militia',
    home: 'poi_sign_south', wanderRadius: 15,
    schedule: { nightPos: 'poi_inn' },
    dialogue: 'npc_hale',
    appearance: { palette: { cloth: 0x74463f, hair: 0x554938, skin: 0xb08f72 } },
    voicePitch: 0.84 },

  npc_mab: { id: 'npc_mab', name: 'Mab', title: 'Village Child',
    home: 'poi_house_2', wanderRadius: 13,
    schedule: { nightPos: 'poi_inn' },
    dialogue: 'npc_mab',
    appearance: { palette: { cloth: 0x9c7468, hair: 0xc2a566, skin: 0xd6c0a8 } },
    voicePitch: 1.3 },

  npc_finn: { id: 'npc_finn', name: 'Finn', title: 'Farmer',
    home: 'poi_house_6', wanderRadius: 14,
    schedule: { nightPos: 'poi_inn' },
    dialogue: 'npc_finn',
    appearance: { palette: { cloth: 0x756b4e, hair: 0x8d7149, skin: 0xa6845f } },
    voicePitch: 0.78 },
});
