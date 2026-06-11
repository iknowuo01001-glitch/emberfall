// data/lore.js — region blurbs, gravestone epitaphs, sign texts, readable notes, death lines, credits (lore data module)

export const LORE = Object.freeze({

  // ---- Region blurbs (map UI — two quiet sentences each) ----
  regions: {
    village: {
      name: "Emberhollow",
      blurb: "A ring of timber roofs around the chapel whose flame kept the dark off for a generation. Three weeks ago it went out, and no one says so above a whisper.",
    },
    thornwood: {
      name: "Thornwood Forest",
      blurb: "Old pines stand close enough to swallow the west road whole. The warden of this wood was gentle once; what wears its shape now is not.",
    },
    lake: {
      name: "Lake Veyl",
      blurb: "Broad cold water east of the village, with one leaning dock and no ferryman since autumn. At night the moon lies on it like a coin nobody will pick up.",
    },
    mirefen: {
      name: "The Mirefen",
      blurb: "Reeds, black water, and drowned Saltreed somewhere under both. The mist here remembers voices, and it is not careful whose.",
    },
    greyspine: {
      name: "Greyspine Highlands",
      blurb: "Bare ridges climbing south until the grass gives up trying. Olda's forge smoke is the only warm thing on the whole stone shoulder.",
    },
    keep: {
      name: "Vael Moran",
      blurb: "Seat of the Order of the Ember, broken since the year of the sealing. The walls fell from within, which the masons would never discuss.",
    },
    crypt: {
      name: "The Hollow Crypt",
      blurb: "A sunken vale where daylight arrives tired and leaves early. The Order buried a door here, and called the burying a victory.",
    },
    meadows: {
      name: "Amber Meadows",
      blurb: "Open country of hedgerows, sheep runs, and amber grass between the wilder places. The blight creeps in from the edges like grey water through cloth.",
    },
  },

  // ---- Gravestone epitaphs (graveyard interactables pick from these) ----
  gravestones: [
    "SER ALDREC OF THE EMBER ORDER\nHe went down with his torch still lit.",
    "IN THE YEAR OF THE SEALING — NINE OF THIS VILLAGE\nOne stone for all. Stone was scarce that winter.",
    "SER VANNE, KNIGHT OF THE EMBER\nHer sword stays in the crypt. Do not fetch it.",
    "BREC, SEVEN SUMMERS\nThe mire gave back his boots and nothing more.",
    "MAUD THE WEAVER\nLaid facing the chapel, so the flame would be the last thing over her.",
    "SER CALDUS OF THE ORDER\nHe agreed to it too. Forgive him.",
    "TWO SONS OF FARMER HEW, TAKEN BY WOLVES\nThe third does not go out past dusk.",
    "GRETTA, MIDWIFE\nFour hundred born onto her hands. Buried by the last of them.",
    "A STRANGER, FOUND ON THE WEST ROAD\nNo name. The frost knew him; we did not.",
    "HALLA, ONE WINTER OLD\nThe ground should never need to open this small.",
    "EDRIC THE LAMPLIGHTER\nThirty years he lit the road home. Walk it sometimes.",
    "OSWIN THE MILLER\nThe mill still turns. He does not.",
    "TAM THE ELDER, GRAVEDIGGER\nDug every grave in this yard but one. We did our best.",
    "WIT — A GOOD DOG\nBetter company than most buried here.",
  ],

  // ---- Sign texts (road signposts + village signs) ----
  signs: {
    sign_west: "WEST ROAD — THORNWOOD\nKeep to the stones. The wood keeps everything else.",
    sign_east: "EAST ROAD — LAKE VEYL\nFish, dock, and ferry. No ferryman since autumn.",
    sign_north: "NORTH ROAD — THE MIREFEN\nSaltreed lies drowned past the reeds. Let it lie.",
    sign_south: "SOUTH ROAD — THE GREYSPINE\nSteep miles and weather. Olda's forge is past the third ridge, if she will have you.",
    sign_well: "EMBERHOLLOW WELL\nSweet water yet. Mind the rope — it is older than you.",
    sign_inn: "THE EMBER HEARTH\nBeds, bread, small beer. Osric keeps no tab past three nights.",
    sign_chapel: "CHAPEL OF THE EMBERHEART\nEnter quiet. Leave your blade at the door; it kept us all.",
  },

  // ---- Readable notes & books ----
  books: [
    {
      id: "bk_watch_log",
      title: "The Watch-Captain's Last Log",
      text: "Third night. The knights came up the processional road at dusk, near eighty, and not one spoke. Ser Aldrec took my report and did not read it. They have walled the king — the thing wearing him — into the under-crypt, and the chanting from below has stopped, which is somehow worse.\n\nI asked Ser Vanne what would hold him. A fire, she said. I asked what would feed the fire. She looked at me a long while. The village will, she said, and asked had I family there. No, I told her. Good, she said.\n\nOrders posted this morning: garrison dismissed at dawn, the keep to stand empty, no man to ask after the Order again.\n\nWe were not defeated. We were spent, like coin, and I should like to know by whom.",
    },
    {
      id: "bk_choir_hymn",
      title: "A Hymn of the Quiet Choir",
      text: "Be still, be still: the dark is a patient father.\nHe asked for nothing and was given a door instead.\nWe do not sing. We only leave off breathing, in his name.\n\nThe flame they keep is a hand pressed over our mouths.\nHands grow tired. Hands do.\nWhen the last ember stutters, raise no cheer — be quiet, be quiet,\nfor the first thing through the door will be listening for joy.\n\n(The page is burned below this. Under it, in a rougher hand: found on the cultist taken at the old mill. it rhymed, before the fire got to it. burn the rest of him too.)",
    },
    {
      id: "bk_olda_notes",
      title: "Olda's Forging Notes",
      text: "Shard-iron will not melt for hate nor charcoal. It wants ember-heat — the old flame or a piece of it — and it knows the difference the way a dog knows its own family.\n\nThree failures. The first cracked along the grain, singing. The second took the quench and went grey and dead as keep-stone; that one frightened me. The third I did not finish. The metal was warm in the morning, and unworked metal has no business being warm.\n\nA blade of this would hold an ember the way a wick holds flame. Hold, mind — not own. Whoever carries such a sword had better mean to spend it, not keep it. Keeping is how kings go hollow.\n\nIf anyone reads this: bring courage, and wear gloves.",
    },
    {
      id: "bk_saltreed_flood",
      title: "The Drowning of Saltreed",
      text: "Set down by Sella of the Mirefen, who saw it as a girl.\n\nThe water did not rush. That is the first lie people tell, that it came like a wall. It came up through the floors over three nights, quiet, the way sleep comes. The marsh had been held back with dikes for forty years, and it had been counting them.\n\nWe took the boats, the pigs, the chapel bell. Old Hewett would not leave his door; he said a house is a promise. His lamp burned underwater for a while after. I have never told anyone that part, because lamps do not do so.\n\nSaltreed is still down there, doors open, table laid. When the mist gets into your ears at night, do not answer it in your own name.",
    },
    {
      id: "bk_order_bargain",
      title: "A Letter Under Ember Wax",
      text: "To the Prioress, by safe hand. Unsigned, and you know why.\n\nIt is done. I will write it once and never speak it.\n\nHe could not be killed; the whole Order bled to learn that much. But what cannot be killed can be forgotten. That was the doorkeeper's price, and we paid it on the village's behalf without once asking them.\n\nThe world will lose Emberhollow the way a man loses a coin in the lining of his coat. No map will hold it, no king will tax it, no road will quite arrive. In exchange, the world keeps its mornings.\n\nThey will call what we did duty. Let them. Duty is only what we named the bill.\n\nKeep the flame fed. While it burns, the forgetting holds — and so does the door.",
    },
    {
      id: "bk_maren_letter",
      title: "Maren's Unsent Letter",
      text: "Anselm —\n\nThe frost came early, and a stranger with it. I have hired the stranger. The wolves hold the west road, and Hale's militia is six farmers and a flag.\n\nI am writing to you because you are dead, and the dead are the only ones I can tell: the flame is out. Three weeks now. Say nothing, even down there. Edda keeps the chapel shut at the front and weeps at the back, and I let the village believe the grey in the fields is only the cold.\n\nYou always said Emberhollow was lucky past all reason. Forgotten or not, we were warm.\n\nIf the stranger proves worth their bread, you will not need to make room for me yet. Keep my side of the bed cold a while longer.\n\n— M.",
    },
  ],

  // ---- Death-screen lines ----
  deathQuotes: [
    "The frost keeps what the flame forgets.",
    "Even embers rest a while.",
    "The dark is old. You were not.",
    "Cold ground — but not yours yet. Get up.",
    "The mist tries on your voice.",
    "Somewhere a small flame is still lit.",
    "Maren waits. The bread goes cold.",
    "You let go of the road. The road did not let go of you.",
  ],

  // ---- Credits roll ----
  credits: {
    title: "EMBERFALL",
    lines: [
      "A tale told by Claude",
      "Built with Three.js",
      "Code, world, and words — Claude Code",
      "Every stone, tree, and song raised from a single seed",
      "Music and weather performed live by your own machine",
      "Stonework — the masons of Vael Moran, who kept no notes",
      "Mist — the Mirefen, by grudging permission",
      "Wolves — themselves",
      "Epitaphs cut by Gravedigger Tam, who asks that you read them slowly",
      "The Ember Hearth thanks you for settling your tab",
      "Thanks to the Order of the Ember, who paid for everything",
      "Thanks to every keeper of a small flame",
      "No map holds Emberhollow. Do not go looking; be found instead.",
      "The seal holds. The dawn comes up gold.",
    ],
  },
});
