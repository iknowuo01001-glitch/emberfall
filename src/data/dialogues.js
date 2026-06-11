// data/dialogues.js — every conversation tree, keyed by npc id (owner: dialogue content agent)
// Pure data, no imports, no functions. Consumed by systems/dialogue.js + ui/dialogueUI.js.
//
// Shape per npc:
//   { startRules: [ { cond?, node } ],   // evaluated top-down, FIRST match wins; last rule
//     nodes: { id: { speaker, text, choices: [ { text, next?, cond?, actions? } ] } } }
//       // a rule with no cond always matches (place it last as the default)
//
// cond — declarative AND of any of (same vocabulary as quests.js prereq):
//   questAt:[qid, stageIndex]  quest is ACTIVE and at exactly that stage
//   questActive:'qid'          quest is active at any stage
//   questDone:'qid'            quest completed
//   flag:'fl_x' / notFlag:'fl_x'   player flag set / unset
//   level:n                    player level >= n
//   hasItem:['itm_x', count]   inventory holds at least count
// Choices carry the same cond vocabulary; the UI hides choices whose cond fails.
//
// actions — executed in order when the choice is picked (ARCHITECTURE §8 registry only):
//   {type:'startQuest',   questId}        {type:'advanceQuest', questId}
//   {type:'setFlag',      flag}           {type:'giveItem', id, count}
//   {type:'takeItem',     id, count}      {type:'giveGold', amount}
//   {type:'takeGold',     amount}         {type:'openShop'}   // current npc's merchant list
//   {type:'heal'}                         {type:'end'}        // close the dialogue
// Engine contract notes:
//   - takeGold in a chain: verify funds FIRST; if short, NOTIFY a warning and abort the
//     whole action chain (do not start half a bargain).
//   - viaDialogue talk stages (sq05 stage 2, sq08 stage 3) are completed ONLY by the
//     advanceQuest actions below, never by mere talking.
//   - 'npc_deserter' is a virtual speaker: no NPCS entry, no body. The quest/structures
//     side starts dialogue 'npc_deserter' when the Old Mill is searched (sq05).
//   - speaker is the display string for the UI nameplate ('—' = unvoiced narration beat).

export const DIALOGUES = Object.freeze({

  // ===================================================================== MAREN
  // Elder of Emberhollow. Steel under wool. Gives mq01; anchor for mq09/mq10 nudges.
  npc_maren: {
    startRules: [
      { cond: { questAt: ['mq01_first_frost', 0] }, node: 'cull' },
      { cond: { questAt: ['mq01_first_frost', 1] }, node: 'cull' },
      { cond: { questAt: ['mq01_first_frost', 2] }, node: 'done' },
      { cond: { flag: 'fl_game_complete' }, node: 'end1' },
      { cond: { questActive: 'mq09_the_descent' }, node: 'descent' },
      { cond: { questActive: 'mq10_the_hollow_king' }, node: 'last' },
      { cond: { flag: 'fl_truth_known' }, node: 'truth' },
      { cond: { questDone: 'mq01_first_frost' }, node: 'post' },
      { node: 'hello' },
    ],
    nodes: {
      hello: { speaker: 'Maren',
        text: "You're the stranger the frost blew in. I'm Maren. This village is mine to worry over, so here is the only question that matters: are you for hire?",
        choices: [
          { text: "I'm listening.", next: 'hire' },
          { text: 'Just passing through.', next: 'refused' },
        ] },
      hire: { speaker: 'Maren',
        text: 'Wolves hold the west road — five at least, bold as tax collectors. Cull them. The pay is bread, a bed, and thirty silver, and we ask no questions of our help.',
        choices: [
          { text: "Done. I'll see to the wolves.",
            actions: [{ type: 'startQuest', questId: 'mq01_first_frost' }], next: 'sworn' },
          { text: 'Find another blade.', next: 'refused' },
        ] },
      sworn: { speaker: 'Maren',
        text: "Good. West, past the last fence — you'll hear them before you see them. Come back whole; I have buried enough strangers this year.",
        choices: [{ text: "I'll manage.", actions: [{ type: 'end' }] }] },
      refused: { speaker: 'Maren',
        text: 'Then warm yourself at the well and be gone by dusk. The wolves work nights, and they are less polite than I am.',
        choices: [{ text: 'Noted.', actions: [{ type: 'end' }] }] },
      cull: { speaker: 'Maren',
        text: 'The west road, wanderer. Five wolves — or as many as it takes for the rest to remember fear.',
        choices: [{ text: 'On my way.', actions: [{ type: 'end' }] }] },
      done: { speaker: 'Maren',
        text: "Back, and whole, and the road is quiet enough to hear the carts again. The silver is yours, and the inn's best worst bed.",
        choices: [
          { text: 'There is more wrong here than wolves.', next: 'done2' },
          { text: 'A pleasure doing honest work.', actions: [{ type: 'end' }] },
        ] },
      done2: { speaker: 'Maren',
        text: 'There is. Go to Edda at the chapel — see what the village prays to now. And wanderer: what you will see stays inside our walls.',
        choices: [{ text: 'Inside the walls. Understood.', actions: [{ type: 'end' }] }] },
      post: { speaker: 'Maren',
        text: "There is always another wolf — that is eldering, in five words. Eat when you can, sleep where it's dry, and don't die on us. Training new help is a misery.",
        choices: [
          { text: 'Any counsel?', next: 'counsel' },
          { text: "I'll keep breathing.", actions: [{ type: 'end' }] },
        ] },
      counsel: { speaker: 'Maren',
        text: 'The wood, the mire, the mountain — the year will walk you through all of them. Go where the need shouts loudest, and come back where the bread is.',
        choices: [{ text: 'Plain enough.', actions: [{ type: 'end' }] }] },
      truth: { speaker: 'Maren',
        text: "So now you know what we cost the world — or what the world cost us; I have stopped sorting it. Forgotten, and warm. We WERE warm, wanderer. I won't pretend that is nothing.",
        choices: [{ text: 'It still is something.', actions: [{ type: 'end' }] }] },
      descent: { speaker: 'Maren',
        text: 'The stair under Vael Moran stands open. I will not order anyone down it — so I am asking, which is worse, and I know it. Finish this.',
        choices: [{ text: 'For Emberhollow.', actions: [{ type: 'end' }] }] },
      last: { speaker: 'Maren',
        text: 'End him, wanderer. And listen to an old woman: come BACK. That is the entire order.',
        choices: [{ text: 'Both halves. I swear it.', actions: [{ type: 'end' }] }] },
      end1: { speaker: 'Maren',
        text: 'Look east of the well — green, actual green, creeping back like it is embarrassed. The grey gives up slow, but it gives up.',
        choices: [
          { text: 'And you?', next: 'end2' },
          { text: 'Good soil wins in the end.', actions: [{ type: 'end' }] },
        ] },
      end2: { speaker: 'Maren',
        text: 'Me? I have started planning past the winter. You did that — you, and a flame with our own choice in it instead of their bargain. Whatever name you left behind, in Emberhollow you have one. Both doors stand open, always.',
        choices: [{ text: 'Then I will use them.', actions: [{ type: 'end' }] }] },
    },
  },

  // ===================================================================== BRANN
  // Village smith, weapons/armor merchant. Few words, all of them load-bearing. Gives sq02.
  npc_brann: {
    startRules: [
      { cond: { questAt: ['sq02_lost_shipment', 2] }, node: 'thanks' },
      { cond: { flag: 'fl_game_complete' }, node: 'after' },
      { cond: { questAt: ['sq02_lost_shipment', 0] }, node: 'wait' },
      { cond: { questAt: ['sq02_lost_shipment', 1] }, node: 'wait' },
      { cond: { questDone: 'sq02_lost_shipment' }, node: 'post' },
      { cond: { level: 2 }, node: 'offer' },
      { node: 'forge' },
    ],
    nodes: {
      forge: { speaker: 'Brann',
        text: "Forge's lit, which is more than the chapel can say. Buying, or just warming your hands?",
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'Anything good on the anvil?', next: 'iron' },
          { text: 'Warm hands are fine hands.', actions: [{ type: 'end' }] },
        ] },
      iron: { speaker: 'Brann',
        text: 'Plain and dependable, same as ever. Fancy steel gets people killed slower, and they confuse that with safety.',
        choices: [
          { text: 'Show me the plain and dependable.', actions: [{ type: 'openShop' }] },
          { text: 'Wise anvil.', actions: [{ type: 'end' }] },
        ] },
      offer: { speaker: 'Brann',
        text: "You walk roads I can't leave the forge for. My iron is three weeks overdue and the carter came home barefoot and babbling. West-road bandits have my shipment in their camp.",
        choices: [
          { text: "I'll fetch your crate.",
            actions: [{ type: 'startQuest', questId: 'sq02_lost_shipment' }], next: 'offer2' },
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: "Can't help you.", next: 'no' },
        ] },
      offer2: { speaker: 'Brann',
        text: "Mind the big one with the maul. And wanderer — bring the CRATE, not just vengeance. Vengeance doesn't smelt.",
        choices: [{ text: 'Crate first, vengeance as seasoning.', actions: [{ type: 'end' }] }] },
      no: { speaker: 'Brann',
        text: "Hm. Then it's pots and nails till spring, and the village fights the year with kitchenware.",
        choices: [{ text: 'Maybe later.', actions: [{ type: 'end' }] }] },
      wait: { speaker: 'Brann',
        text: 'Camp sits south off the west road — the smoke gives it away. My crate carries my mark: an anvil, struck twice.',
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'Anvil, struck twice. Got it.', actions: [{ type: 'end' }] },
        ] },
      thanks: { speaker: 'Brann',
        text: 'That shape under your arm had better be what I think it is.',
        choices: [
          { text: 'Your iron, as marked.', cond: { hasItem: ['itm_brann_shipment', 1] },
            actions: [{ type: 'takeItem', id: 'itm_brann_shipment', count: 1 }], next: 'thanks2' },
          { text: 'Soon. It is heavier than it looks.', actions: [{ type: 'end' }] },
        ] },
      thanks2: { speaker: 'Brann',
        text: 'Ha! Knew the anvil mark would outlive the carter's nerve. The bearded axe is yours — bandit pattern, but I have reground the sin out of it.',
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'It will sin responsibly.', actions: [{ type: 'end' }] },
        ] },
      post: { speaker: 'Brann',
        text: 'Iron is singing again, thanks to you. You want plain and dependable, you have come to the right anvil.',
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'Keep it ringing.', actions: [{ type: 'end' }] },
        ] },
      after: { speaker: 'Brann',
        text: 'First commission since the dawn came up gold: a plough. A PLOUGH, wanderer. I nearly wept on the blank. Best steel I ever burned.',
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'Beat every sword into one.', actions: [{ type: 'end' }] },
        ] },
    },
  },

  // ===================================================================== WREN
  // Herbalist, potions merchant. Brisk, kind underneath. Gives sq03; marsh hints.
  npc_wren: {
    startRules: [
      { cond: { questAt: ['sq03_embergather', 1] }, node: 'thanks' },
      { cond: { questAt: ['sq03_embergather', 0] }, node: 'wait' },
      { cond: { questDone: 'sq03_embergather' }, node: 'post' },
      { cond: { level: 3 }, node: 'offer' },
      { node: 'shop' },
    ],
    nodes: {
      shop: { speaker: 'Wren',
        text: 'Mind the drying racks. Cut yourself on anything out there, I have a salve for it — for coin.',
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'What is good for the road?', next: 'advice' },
          { text: 'What do you know of the Mirefen?', next: 'mist' },
          { text: 'Just looking in.', actions: [{ type: 'end' }] },
        ] },
      advice: { speaker: 'Wren',
        text: "Red for blood, blue for the head, green against poison. Stew for the soul, but that is Osric's stall, not mine.",
        choices: [
          { text: 'Red it is.', actions: [{ type: 'openShop' }] },
          { text: 'My soul thanks you anyway.', actions: [{ type: 'end' }] },
        ] },
      mist: { speaker: 'Wren',
        text: 'Good roots, bad water, worse fog. The mist out there borrows voices it has no right to. If it calls you by name, it is not your mother. Do not answer it.',
        choices: [{ text: 'I never answer fog.', actions: [{ type: 'end' }] }] },
      offer: { speaker: 'Wren',
        text: 'You range further than my legs do. Emberbloom — it grows only where something burned, and the surest burns are out in the Mirefen. Five heads, and I will make it worth the wet boots.',
        choices: [
          { text: 'Five heads. Consider it picked.',
            actions: [{ type: 'startQuest', questId: 'sq03_embergather' }], next: 'offer2' },
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'My boots stay dry.', next: 'no' },
        ] },
      offer2: { speaker: 'Wren',
        text: 'Cut them low on the stem — the heat lives in the root end. And mind the water; the Mirefen keeps careless pickers.',
        choices: [{ text: 'Low on the stem.', actions: [{ type: 'end' }] }] },
      no: { speaker: 'Wren',
        text: 'Then they will bloom for the frogs. Frogs never appreciate anything.',
        choices: [{ text: 'Poor frogs.', actions: [{ type: 'end' }] }] },
      wait: { speaker: 'Wren',
        text: 'Five heads, low on the stem. Burned ground, black water — you will smell the old fires before you see the flowers.',
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'On it.', actions: [{ type: 'end' }] },
        ] },
      thanks: { speaker: 'Wren',
        text: 'Well? Open the satchel, road-legs.',
        choices: [
          { text: 'Five emberbloom, picked low.', cond: { hasItem: ['itm_emberbloom', 5] },
            actions: [{ type: 'takeItem', id: 'itm_emberbloom', count: 5 }], next: 'thanks2' },
          { text: 'A moment more.', actions: [{ type: 'end' }] },
        ] },
      thanks2: { speaker: 'Wren',
        text: 'Still warm — good. Cold blooms are liars' blooms. Here: the strong red, brewed for people who do not listen about the mist. You listened. Drink it anyway.',
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'To your health, then mine.', actions: [{ type: 'end' }] },
        ] },
      post: { speaker: 'Wren',
        text: 'The blooms took beautifully. Whatever I owe the Mirefen for them, kindly do not tell it my name.',
        choices: [
          { text: 'Let me see your wares.', actions: [{ type: 'openShop' }] },
          { text: 'Your secret rots with me.', actions: [{ type: 'end' }] },
        ] },
    },
  },

  // __MORE__
});
