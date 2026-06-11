// data/classes.js — player class definitions: attributes, starting kit, appearance options (owner: classes data)

export const CLASSES = Object.freeze({

  knight: {
    id: 'knight',
    name: 'Knight',
    tagline: 'Strong arm, old scars, no questions.',
    desc: 'A sellsword who outlived three banners and never speaks of them. What remains is simple: a strong arm, a steady shield, and the habit of standing where others break.',
    attributes: { vig: 7, str: 8, agi: 4, int: 3 },
    startAbility: 'cleave',
    startGear: {
      weapon: 'itm_sword_worn',
      chest: 'itm_chest_padded',
      legs: 'itm_legs_padded',
    },
    startItems: [{ id: 'itm_potion_hp_s', count: 3 }],
    appearance: {
      hair: ['#2b2620', '#4a3b28', '#6e5a40', '#8a7a5c', '#9a9a94', '#5c4332'],
      skin: ['#d9b899', '#c9a07e', '#b08a64', '#8a6a4c', '#6e523c'],
      cloth: ['#5c6358', '#7a4a38', '#46505e', '#6e5a40'],
    },
  },

  ranger: {
    id: 'ranger',
    name: 'Ranger',
    tagline: 'Quick feet and an arrow that asks once.',
    desc: 'A warden of the old roads, paid in bread and quiet. The wood taught patience; hunger taught the rest.',
    attributes: { vig: 5, str: 5, agi: 9, int: 3 },
    startAbility: 'piercingShot',
    startGear: {
      weapon: 'itm_bow_hunting',
      chest: 'itm_chest_padded',
      legs: 'itm_legs_padded',
    },
    startItems: [{ id: 'itm_potion_hp_s', count: 3 }],
    appearance: {
      hair: ['#2b2620', '#4a3b28', '#6e5a40', '#8a7a5c', '#9a9a94', '#5c4332'],
      skin: ['#d9b899', '#c9a07e', '#b08a64', '#8a6a4c', '#6e523c'],
      cloth: ['#4d5a35', '#3d4a30', '#6e5a40', '#544636'],
    },
  },

  mage: {
    id: 'mage',
    name: 'Mage',
    tagline: 'The last embers answer when called.',
    desc: 'A hedge-mage schooled on a dead order\'s leavings — candle-tricks, salt circles, and one true word of fire. The hands are frail, but the cold has learned to keep its distance.',
    attributes: { vig: 4, str: 3, agi: 4, int: 11 },
    startAbility: 'firebolt',
    startGear: {
      weapon: 'itm_staff_ashwood',
      chest: 'itm_chest_padded',
      legs: 'itm_legs_padded',
    },
    startItems: [{ id: 'itm_potion_hp_s', count: 3 }],
    appearance: {
      hair: ['#2b2620', '#4a3b28', '#6e5a40', '#8a7a5c', '#9a9a94', '#5c4332'],
      skin: ['#d9b899', '#c9a07e', '#b08a64', '#8a6a4c', '#6e523c'],
      cloth: ['#3a3f52', '#4a3a52', '#5a5a5c', '#1c2638'],
    },
  },

});
