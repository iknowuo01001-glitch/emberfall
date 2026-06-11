// data/quests.js — main questline (mq01..mq10) + side quests (sq01..sq08), declarative stage data (owner: quests content agent)
// Pure data, no imports, no functions. Consumed by systems/quests.js (engine), ui/questUI.js
// (journal), systems/dialogue.js (startQuest/advanceQuest actions reference these ids).
//
// Quest shape:
//   { id, name, kind:'main'|'side', act?, giver, desc, prereq?, autoStart?, stages:[...],
//     onStage?, onComplete?, rewards }
//
// prereq — declarative AND-conditions, every field optional:
//   { questDone:'qid', level:n, flag:'fl_x' } — engine checks before the quest may start.
//
// autoStart:true — the engine starts the quest itself as soon as its prereq is satisfied
//   (check on QUEST_COMPLETED). Keeps the main chain moving without needing a giver
//   conversation after field objectives. Side quests never autoStart — their giver's
//   dialogue uses the startQuest action.
//
// Stage shape by type (objective = journal/tracker line; marker = hud/map hint):
//   talk    { type:'talk', npc, viaDialogue? } — completes on DIALOGUE_TALKED with that npc.
//             viaDialogue:true → the engine must NOT auto-complete on mere talking; the
//             dialogue tree advances it explicitly (advanceQuest/completeStage action on a
//             chosen branch, e.g. paying a fee). If a quest is started during a conversation
//             with the stage-0 npc, engines should complete that talk stage in the same
//             breath so the player is not sent back to re-talk.
//   kill    { type:'kill', target, count } — target is an enemy id or an array (any-of).
//             Counted from ENTITY_DIED where the killer is the player.
//   collect { type:'collect', item, count } — satisfied by inventory count. Engines must
//             evaluate on stage ENTRY as well as on ITEM_PICKED, because scripted
//             onStage.giveItems may pre-satisfy the stage.
//   goto    { type:'goto', pos:[x,z], radius, night? } — completes when the player stands
//             within radius of pos (PLAYER_MOVED test). night:true → only while sun is down.
//   use     { type:'use', poi } — completes on POI_USED with that poi id.
//           { type:'use', pois:[...], count } — multi-use: count DISTINCT pois from the list,
//             reporting have/need via OBJECTIVE_PROGRESS.
//   marker  { type:'npc'|'pos'|'poi', id?, pos?, radius? } — where hud tracker / map points.
//
// onStage — { [stageIndex]: { setFlags?:['fl_x'], giveItems?:[{id,count}] } } applied when
//   that stage COMPLETES (just before the next activates; for the final stage, alongside
//   quest completion). Used for quest scripting: shard-iron, the grey shard, the Emberbrand
//   and other quest:true materials deliberately absent from loot tables are granted here.
// onComplete — { setFlags?:[...] } applied at quest completion together with rewards.
// rewards — { xp, gold?, items?:[{id,count}] } granted by the engine on completion.
//   (Morvane's Crown is NOT a reward — it stays a guaranteed drop in lt_boss_king.)
//
// Every npc/item/enemy/poi id below exists in data/npcs.js, data/items.js, data/enemies.js,
// data/worldLayout.js. Coordinates mirror data/worldLayout.js spawners/POIs.

export const QUESTS = Object.freeze({

  // ===================================================================== ACT 1
  mq01_first_frost: {
    id: 'mq01_first_frost', name: 'First Frost', kind: 'main', act: 1, giver: 'npc_maren',
    desc: 'Wolves came down with the first frost and the west road is theirs now. '
      + 'Elder Maren pays in bread, a bed, and a little silver — and asks no questions.',
    stages: [
      { type: 'talk', npc: 'npc_maren', objective: 'Speak with Elder Maren.',
        marker: { type: 'npc', id: 'npc_maren' } },
      { type: 'kill', target: 'wolf', count: 5, objective: 'Cull the wolves on the west road.',
        marker: { type: 'pos', pos: [-240, -130], radius: 60 } },
      { type: 'talk', npc: 'npc_maren', objective: 'Bring word back to Maren.',
        marker: { type: 'npc', id: 'npc_maren' } },
    ],
    rewards: { xp: 120, gold: 30, items: [{ id: 'itm_potion_hp_s', count: 2 }] },
  },

  mq02_guttered_flame: {
    id: 'mq02_guttered_flame', name: 'The Guttered Flame', kind: 'main', act: 1, giver: 'npc_edda',
    prereq: { questDone: 'mq01_first_frost' }, autoStart: true,
    desc: 'Three weeks past, the Emberheart guttered out. Maren says Priestess Edda has not '
      + 'slept since. Go and see what the village prays to now.',
    stages: [
      { type: 'talk', npc: 'npc_edda', objective: 'Speak with Priestess Edda at the chapel.',
        marker: { type: 'npc', id: 'npc_edda' } },
      { type: 'use', poi: 'poi_chapel', objective: 'Look on the Emberheart.',
        marker: { type: 'poi', id: 'poi_chapel' } },
    ],
    onComplete: { setFlags: ['fl_seen_emberheart'] },
    rewards: { xp: 150, gold: 20, items: [{ id: 'itm_potion_hp_m', count: 1 }] },
  },

  mq03_thorn_and_shadow: {
    id: 'mq03_thorn_and_shadow', name: 'Thorn and Shadow', kind: 'main', act: 1, giver: 'npc_kell',
    prereq: { questDone: 'mq02_guttered_flame' }, autoStart: true,
    desc: 'The seal wants its flame back. The first ember shard lies at an old shrine deep in '
      + 'the Thornwood, and something the forest loved has gone wrong guarding it. '
      + 'The hunter Kell knows the way.',
    stages: [
      { type: 'talk', npc: 'npc_kell', objective: 'Find Kell at his camp in the Thornwood.',
        marker: { type: 'npc', id: 'npc_kell' } },
      { type: 'goto', pos: [-560, -300], radius: 35,
        objective: "Go deep into the Thornwood, to the Warden's Monolith.",
        marker: { type: 'pos', pos: [-560, -300], radius: 35 } },
      { type: 'kill', target: 'wardenBeast', count: 1, objective: 'Slay the warden-beast.',
        marker: { type: 'pos', pos: [-560, -300], radius: 35 } },
      { type: 'collect', item: 'itm_shard_thorn', count: 1,
        objective: 'Take up the Thornwood ember shard.',
        marker: { type: 'pos', pos: [-560, -300], radius: 35 } },
      { type: 'use', poi: 'poi_shrine_thorn', objective: 'Kindle the Thornwood shrine.',
        marker: { type: 'poi', id: 'poi_shrine_thorn' } },
    ],
    rewards: { xp: 300, gold: 60, items: [{ id: 'itm_sword_militia', count: 1 }] },
  },

  // ===================================================================== ACT 2
  mq04_voices_in_the_mire: {
    id: 'mq04_voices_in_the_mire', name: 'Voices in the Mire', kind: 'main', act: 2, giver: 'npc_sella',
    prereq: { questDone: 'mq03_thorn_and_shadow' }, autoStart: true,
    desc: 'Two shards remain. One drowned with Saltreed when the Mirefen took the hamlet. '
      + 'The mirewife Sella has lived beside its voices for years; start with her.',
    stages: [
      { type: 'talk', npc: 'npc_sella', objective: 'Seek Sella at her hut on the edge of the Mirefen.',
        marker: { type: 'npc', id: 'npc_sella' } },
      { type: 'goto', pos: [420, -500], radius: 45, objective: 'Wade out to drowned Saltreed.',
        marker: { type: 'pos', pos: [420, -500], radius: 45 } },
      { type: 'kill', target: 'bogTyrant', count: 1,
        objective: 'Slay the Tyrant of Saltreed in the Sunken Ring.',
        marker: { type: 'pos', pos: [480, -560], radius: 30 } },
      { type: 'collect', item: 'itm_shard_mire', count: 1,
        objective: 'Take up the Saltreed ember shard.',
        marker: { type: 'pos', pos: [480, -560], radius: 30 } },
    ],
    rewards: { xp: 420, gold: 80, items: [{ id: 'itm_helm_mirewalker', count: 1 }] },
  },

  mq05_the_smith_of_greyspine: {
    id: 'mq05_the_smith_of_greyspine', name: 'The Smith of Greyspine', kind: 'main', act: 2, giver: 'npc_olda',
    prereq: { questDone: 'mq04_voices_in_the_mire' }, autoStart: true,
    desc: 'Only Olda, smith to the old Order, can make a blade fit to carry living flame. '
      + 'She will want shard-iron — star-grey metal the Order left in its watchtowers — '
      + 'and she will want to see your nerve.',
    stages: [
      { type: 'talk', npc: 'npc_olda', objective: "Find Olda's hearth in the Greyspine.",
        marker: { type: 'npc', id: 'npc_olda' } },
      { type: 'goto', pos: [-180, 420], radius: 25,
        objective: 'Search the Order watchtower for shard-iron.',
        marker: { type: 'pos', pos: [-180, 420], radius: 25 } },
      { type: 'collect', item: 'itm_shard_iron', count: 3,
        objective: 'Gather three pieces of shard-iron.',
        marker: { type: 'pos', pos: [-180, 420], radius: 25 } },
      { type: 'use', poi: 'poi_forge_olda', objective: "Work the bellows at Olda's hearth.",
        marker: { type: 'poi', id: 'poi_forge_olda' } },
    ],
    onStage: {
      1: { giveItems: [{ id: 'itm_shard_iron', count: 3 }] },     // the Order's strongbox in the tower
      3: { giveItems: [{ id: 'itm_emberbrand', count: 1 }] },     // Olda quenches the Emberbrand
    },
    onComplete: { setFlags: ['fl_emberbrand_forged'] },
    rewards: { xp: 520, gold: 50 },
  },

  mq06_the_quiet_choir: {
    id: 'mq06_the_quiet_choir', name: 'The Quiet Choir', kind: 'main', act: 2, giver: 'npc_olda',
    prereq: { questDone: 'mq05_the_smith_of_greyspine' }, autoStart: true,
    desc: 'The last shard sits in a ruined monastery above the Greyspine, behind the Quiet '
      + "Choir's vigil and the axe of Roderic the Red — a chief who sold his whole company "
      + 'to the silence.',
    stages: [
      { type: 'goto', pos: [-380, 560], radius: 30, objective: 'Climb to the ruined monastery.',
        marker: { type: 'pos', pos: [-380, 560], radius: 30 } },
      { type: 'kill', target: ['cultist', 'cultistAcolyte'], count: 6,
        objective: "Break the Choir's vigil at the monastery.",
        marker: { type: 'pos', pos: [-380, 560], radius: 30 } },
      { type: 'kill', target: 'banditChief', count: 1, objective: 'Slay Roderic the Red.',
        marker: { type: 'pos', pos: [-380, 560], radius: 30 } },
      { type: 'collect', item: 'itm_shard_grey', count: 1,
        objective: "Take the Greyspine ember shard from Roderic's strongbox.",
        marker: { type: 'pos', pos: [-380, 560], radius: 30 } },
    ],
    onStage: {
      2: { giveItems: [{ id: 'itm_shard_grey', count: 1 }] },     // pried from the chief's strongbox
    },
    onComplete: { setFlags: ['fl_roderic_dead'] },
    rewards: { xp: 650, gold: 120, items: [{ id: 'itm_helm_emberplate', count: 1 }] },
  },

  // ===================================================================== ACT 3
  mq07_relight: {
    id: 'mq07_relight', name: 'Relight', kind: 'main', act: 3, giver: 'npc_edda',
    prereq: { questDone: 'mq06_the_quiet_choir' }, autoStart: true,
    desc: 'Three shards, one cold hearth. Bring them to Edda and give the village back its '
      + 'flame — and whatever truth the light shows, hold steady.',
    stages: [
      { type: 'talk', npc: 'npc_edda', objective: 'Bring the three shards to Edda.',
        marker: { type: 'npc', id: 'npc_edda' } },
      { type: 'use', poi: 'poi_chapel', objective: 'Relight the Emberheart.',
        marker: { type: 'poi', id: 'poi_chapel' } },
    ],
    onComplete: { setFlags: ['fl_emberheart_lit', 'fl_truth_known'] },
    rewards: { xp: 700, items: [{ id: 'itm_amulet_ashen', count: 1 }] },
  },

  mq08_processional_road: {
    id: 'mq08_processional_road', name: 'The Processional Road', kind: 'main', act: 3, giver: 'npc_hale',
    prereq: { questDone: 'mq07_relight' }, autoStart: true,
    desc: 'The Order bought the world with one forgotten village, and Morvane means to take '
      + 'the bargain back. Captain Hale is mustering what militia there is to march on Vael Moran.',
    stages: [
      { type: 'talk', npc: 'npc_hale', objective: 'Muster with Captain Hale.',
        marker: { type: 'npc', id: 'npc_hale' } },
      { type: 'goto', pos: [-540, -520], radius: 30,
        objective: 'March the processional road to the gates of Vael Moran.',
        marker: { type: 'pos', pos: [-540, -520], radius: 30 } },
      { type: 'kill', target: ['cultist', 'cultistAcolyte'], count: 8,
        objective: 'Break the Choir at the keep.',
        marker: { type: 'pos', pos: [-520, -560], radius: 40 } },
    ],
    onComplete: { setFlags: ['fl_crypt_open'] },
    rewards: { xp: 850, gold: 150, items: [{ id: 'itm_chest_emberplate', count: 1 }] },
  },

  mq09_the_descent: {
    id: 'mq09_the_descent', name: 'The Descent', kind: 'main', act: 3, giver: 'npc_maren',
    prereq: { questDone: 'mq08_processional_road' }, autoStart: true,
    desc: 'Beneath the keep the Hollow Stair winds down to the crypt vale, where the Order '
      + 'laid its dead and its king. The dead, at least, have not kept to it.',
    stages: [
      { type: 'use', poi: 'poi_crypt_gate', objective: 'Descend the Hollow Stair.',
        marker: { type: 'poi', id: 'poi_crypt_gate' } },
      { type: 'goto', pos: [660, 660], radius: 80,
        objective: 'Walk the vale of the Hollow Crypt.',
        marker: { type: 'pos', pos: [660, 660], radius: 80 } },
      { type: 'kill', target: 'skeleton', count: 6,
        objective: "Put the crypt's dead back to rest.",
        marker: { type: 'pos', pos: [608, 640], radius: 40 } },
    ],
    rewards: { xp: 1000, gold: 200, items: [{ id: 'itm_legs_emberplate', count: 1 }] },
  },

  mq10_the_hollow_king: {
    id: 'mq10_the_hollow_king', name: 'The Hollow King', kind: 'main', act: 3, giver: 'npc_edda',
    prereq: { questDone: 'mq09_the_descent' }, autoStart: true,
    desc: 'Morvane waits on the Hollow Throne, wearing a crown with nothing under it. End him. '
      + 'If the Emberbrand asks for more than your arm, give that too — then go home, '
      + 'and see what colour the dawn comes up.',
    stages: [
      { type: 'use', poi: 'poi_arena_crypt', objective: 'Stand before the Hollow Throne.',
        marker: { type: 'poi', id: 'poi_arena_crypt' } },
      { type: 'kill', target: 'hollowKing', count: 1,
        objective: 'Slay Morvane, the Hollow King.',
        marker: { type: 'pos', pos: [660, 680], radius: 30 } },
      { type: 'talk', npc: 'npc_edda', objective: 'Return to Edda with the dawn.',
        marker: { type: 'npc', id: 'npc_edda' } },
    ],
    onStage: {
      1: { setFlags: ['fl_morvane_dead'] },
    },
    onComplete: { setFlags: ['fl_game_complete'] },
    rewards: { xp: 1500, gold: 500, items: [{ id: 'itm_helm_kingsguard', count: 1 }] },
  },

  // ================================================================ SIDE QUESTS
  sq01_wolf_cull: {
    id: 'sq01_wolf_cull', name: 'Wolf Cull', kind: 'side', giver: 'npc_kell',
    prereq: { questDone: 'mq01_first_frost' },
    desc: 'Kell hunts alone, and the packs have stopped fearing him. Thin them out, '
      + 'and bring him pelts worth the name.',
    stages: [
      { type: 'kill', target: 'wolf', count: 8,
        objective: 'Thin the wolf packs along the Thornwood edge.',
        marker: { type: 'pos', pos: [-300, -90], radius: 55 } },
      { type: 'collect', item: 'itm_wolf_pelt', count: 3, objective: 'Skin three clean pelts.',
        marker: { type: 'pos', pos: [-300, -90], radius: 55 } },
      { type: 'talk', npc: 'npc_kell', objective: 'Bring the pelts to Kell.',
        marker: { type: 'npc', id: 'npc_kell' } },
    ],
    rewards: { xp: 140, gold: 40, items: [{ id: 'itm_helm_hunter', count: 1 }] },
  },

  sq02_lost_shipment: {
    id: 'sq02_lost_shipment', name: 'The Lost Shipment', kind: 'side', giver: 'npc_brann',
    prereq: { level: 2 },
    desc: "Brann's iron is three weeks overdue and the carter came home barefoot. "
      + 'The west-road bandits have it in their camp.',
    stages: [
      { type: 'goto', pos: [-420, -90], radius: 30,
        objective: 'Find the bandit camp off the west road.',
        marker: { type: 'pos', pos: [-420, -90], radius: 30 } },
      { type: 'collect', item: 'itm_brann_shipment', count: 1,
        objective: "Recover Brann's shipment.",
        marker: { type: 'pos', pos: [-420, -90], radius: 30 } },
      { type: 'talk', npc: 'npc_brann', objective: 'Carry the crate back to Brann.',
        marker: { type: 'npc', id: 'npc_brann' } },
    ],
    onStage: {
      0: { giveItems: [{ id: 'itm_brann_shipment', count: 1 }] },  // found among the spoils
    },
    rewards: { xp: 160, gold: 60, items: [{ id: 'itm_axe_bearded', count: 1 }] },
  },

  sq03_embergather: {
    id: 'sq03_embergather', name: 'Embergather', kind: 'side', giver: 'npc_wren',
    prereq: { level: 3 },
    desc: 'Emberbloom grows only where something burned. Wren wants five heads for her '
      + 'brewing, and the surest burns are out in the Mirefen. Mind the water.',
    stages: [
      { type: 'collect', item: 'itm_emberbloom', count: 5,
        objective: 'Gather five emberbloom from the Mirefen.',
        marker: { type: 'pos', pos: [390, -470], radius: 70 } },
      { type: 'talk', npc: 'npc_wren', objective: 'Bring the blooms to Wren.',
        marker: { type: 'npc', id: 'npc_wren' } },
    ],
    rewards: { xp: 150, gold: 30, items: [{ id: 'itm_potion_hp_m', count: 3 }] },
  },

  sq04_restless_graves: {
    id: 'sq04_restless_graves', name: 'Restless Graves', kind: 'side', giver: 'npc_tam',
    prereq: { questDone: 'mq03_thorn_and_shadow' },
    desc: 'Tam keeps a tidy yard, and the dead keep leaving it. Put them down some night, '
      + 'then ash the earth so they remember which side of it is theirs.',
    stages: [
      { type: 'kill', target: 'skeleton', count: 6,
        objective: 'Put down the restless dead in the graveyard, by night.',
        marker: { type: 'pos', pos: [92, 104], radius: 30 } },
      { type: 'use', poi: 'poi_graveyard',
        objective: 'Scatter grave ash over the broken earth.',
        marker: { type: 'poi', id: 'poi_graveyard' } },
      { type: 'talk', npc: 'npc_tam', objective: 'Tell Tam the yard is quiet.',
        marker: { type: 'npc', id: 'npc_tam' } },
    ],
    onComplete: { setFlags: ['fl_graves_at_rest'] },
    rewards: { xp: 320, gold: 50, items: [{ id: 'itm_gs_quarry', count: 1 }] },
  },

  sq05_the_mill_grinds: {
    id: 'sq05_the_mill_grinds', name: 'The Mill Grinds at Night', kind: 'side', giver: 'npc_osric',
    prereq: { questDone: 'mq03_thorn_and_shadow' },
    desc: 'Osric swears the Old Mill grinds at night with no wind and no miller. '
      + "He would call it a ghost, but ghosts do not eat his missing loaves.",
    stages: [
      { type: 'goto', pos: [-80, -26], radius: 20, night: true,
        objective: 'Watch the Old Mill after dark.',
        marker: { type: 'pos', pos: [-80, -26], radius: 20 } },
      { type: 'use', poi: 'poi_mill', objective: 'Search the mill.',
        marker: { type: 'poi', id: 'poi_mill' } },
      { type: 'talk', npc: 'npc_osric', viaDialogue: true,
        objective: "Settle the deserter's fate with Osric.",
        marker: { type: 'npc', id: 'npc_osric' } },
    ],
    rewards: { xp: 300, gold: 70, items: [{ id: 'itm_stew_hearty', count: 3 }] },
  },

  sq06_lanterns_for_the_drowned: {
    id: 'sq06_lanterns_for_the_drowned', name: 'Lanterns for the Drowned', kind: 'side', giver: 'npc_sella',
    prereq: { questDone: 'mq04_voices_in_the_mire' },
    desc: "Saltreed's dead never got their lights. Sella has kept five lanterns dry for "
      + 'years, waiting on hands steady enough to set them.',
    stages: [
      { type: 'talk', npc: 'npc_sella', objective: 'Take the lanterns from Sella.',
        marker: { type: 'npc', id: 'npc_sella' } },
      { type: 'use',
        pois: ['poi_lantern_1', 'poi_lantern_2', 'poi_lantern_3', 'poi_lantern_4', 'poi_lantern_5'],
        count: 5, objective: 'Set the five lanterns in drowned Saltreed.',
        marker: { type: 'pos', pos: [420, -500], radius: 50 } },
      { type: 'talk', npc: 'npc_sella', objective: 'Tell Sella it is done.',
        marker: { type: 'npc', id: 'npc_sella' } },
    ],
    onStage: {
      0: { giveItems: [{ id: 'itm_lantern_drowned', count: 5 }] },
    },
    onComplete: { setFlags: ['fl_drowned_at_rest'] },
    rewards: { xp: 420, gold: 60, items: [{ id: 'itm_amulet_riverpearl', count: 1 }] },
  },

  sq07_clear_the_camps: {
    id: 'sq07_clear_the_camps', name: 'Clear the Camps', kind: 'side', giver: 'npc_hale',
    prereq: { questDone: 'mq03_thorn_and_shadow' },
    desc: 'Hale has a list and no men to spend on it. The camps in the Thornwood and the '
      + "Greyspine come first; ten fewer bandits is ten fewer knives at the village's back.",
    stages: [
      { type: 'kill', target: ['bandit', 'banditArcher', 'banditBrute'], count: 10,
        objective: 'Clear the bandit camps in the Thornwood and the Greyspine.',
        marker: { type: 'pos', pos: [-420, -90], radius: 30 } },
      { type: 'talk', npc: 'npc_hale', objective: 'Report to Captain Hale.',
        marker: { type: 'npc', id: 'npc_hale' } },
    ],
    rewards: { xp: 450, gold: 120, items: [{ id: 'itm_sword_veylsteel', count: 1 }] },
  },

  sq08_masterwork: {
    id: 'sq08_masterwork', name: 'Masterwork', kind: 'side', giver: 'npc_olda',
    prereq: { questDone: 'mq05_the_smith_of_greyspine' },
    desc: 'Olda has one piece left in her hands and means it to outlast her. Cold iron from '
      + 'the high vein, and two hundred in gold for the years it costs her. '
      + 'She keeps the fee either way.',
    stages: [
      { type: 'talk', npc: 'npc_olda', objective: "Hear Olda's commission.",
        marker: { type: 'npc', id: 'npc_olda' } },
      { type: 'goto', pos: [-420, 470], radius: 18,
        objective: 'Cut cold iron from the vein in the high Greyspine.',
        marker: { type: 'pos', pos: [-420, 470], radius: 18 } },
      { type: 'collect', item: 'itm_rare_ore', count: 2,
        objective: 'Carry two lodes of cold iron.',
        marker: { type: 'npc', id: 'npc_olda' } },
      { type: 'talk', npc: 'npc_olda', viaDialogue: true,
        objective: 'Deliver the iron and pay the fee of two hundred gold.',
        marker: { type: 'npc', id: 'npc_olda' } },
    ],
    onStage: {
      1: { giveItems: [{ id: 'itm_rare_ore', count: 2 }] },
    },
    rewards: { xp: 600, items: [{ id: 'itm_ring_hollow', count: 1 }] },
  },
});
