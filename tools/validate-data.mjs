// Content cross-reference validator: imports every data file and verifies that all
// ids referenced anywhere (items, enemies, npcs, quests, dialogues, pois, loot tables,
// skills, abilities, classes) resolve. Run: node tools/validate-data.mjs
// Prints PASS/FAIL per check; exits 1 if anything fails.

import { WORLD } from '../src/data/worldLayout.js';
import { BALANCE } from '../src/data/balance.js';
import { ITEMS } from '../src/data/items.js';
import { ENEMIES, LOOT_TABLES } from '../src/data/enemies.js';
import { NPCS } from '../src/data/npcs.js';
import { QUESTS } from '../src/data/quests.js';
import { DIALOGUES } from '../src/data/dialogues.js';
import { SKILLS, ABILITIES } from '../src/data/skills.js';
import { CLASSES } from '../src/data/classes.js';
import { LORE } from '../src/data/lore.js';

// ---------------------------------------------------------------- id universes
const HALF = (WORLD.size ?? 1600) / 2;
const itemIds = new Set(Object.keys(ITEMS));
const enemyIds = new Set(Object.keys(ENEMIES));
const npcIds = new Set(Object.keys(NPCS));
const questIds = new Set(Object.keys(QUESTS));
const lootIds = new Set(Object.keys(LOOT_TABLES));
const abilityIds = new Set(Object.keys(ABILITIES));
const skillIds = new Set(Object.keys(SKILLS));
const classIds = new Set(Object.keys(CLASSES));
const dialogueRoots = new Set(Object.keys(DIALOGUES));
const regionIds = new Set(WORLD.regions.map((r) => r.id));
const poiIds = new Set(WORLD.pois.map((p) => p.id));
const PROJECTILES = new Set(['arrow', 'firebolt', 'shadowbolt', 'frostShard', 'rock']);
const ACTION_TYPES = new Set(['startQuest', 'advanceQuest', 'setFlag', 'giveItem', 'takeItem',
  'giveGold', 'takeGold', 'openShop', 'heal', 'end']);
const COND_KEYS = new Set(['questAt', 'questActive', 'questDone', 'flag', 'notFlag',
  'level', 'hasItem', 'clazz']);
// virtual dialogue roots with no NPCS entry (started by quest scripting, documented in dialogues.js)
const VIRTUAL_DIALOGUES = new Set(['npc_deserter']);

// every flag that data itself can set (quests onComplete/onStage + dialogue setFlag actions);
// fl_chest_* are runtime flags set by the loot system when a chest opens.
const settableFlags = new Set();
for (const q of Object.values(QUESTS)) {
  for (const f of q.onComplete?.setFlags ?? []) settableFlags.add(f);
  for (const st of Object.values(q.onStage ?? {})) for (const f of st.setFlags ?? []) settableFlags.add(f);
}
for (const d of Object.values(DIALOGUES)) {
  for (const node of Object.values(d.nodes)) {
    for (const c of node.choices ?? []) {
      for (const a of c.actions ?? []) if (a.type === 'setFlag' && a.flag) settableFlags.add(a.flag);
    }
  }
}
for (const p of WORLD.pois) if (p.flag) settableFlags.add(p.flag);

// ----------------------------------------------------------------- harness
let passCount = 0, failCount = 0;
const failLines = [];
function check(name, errs) {
  if (errs.length === 0) {
    passCount++;
    console.log(`  PASS  ${name}`);
  } else {
    failCount++;
    console.log(`  FAIL  ${name}`);
    for (const e of errs) console.log(`        - ${e}`);
    failLines.push(`${name}: ${errs.length} problem(s)`);
  }
}
function section(title) { console.log(`\n== ${title} ${'='.repeat(Math.max(2, 64 - title.length))}`); }
const inBounds = ([x, z]) => Math.abs(x) <= HALF && Math.abs(z) <= HALF;

// =================================================================== WORLD
section('WORLD (worldLayout.js)');
{
  const errs = [];
  const seen = new Set();
  for (const list of [WORLD.regions, WORLD.pois, WORLD.spawners, WORLD.roads]) {
    for (const e of list) {
      if (!e.id) errs.push(`entry missing id: ${JSON.stringify(e).slice(0, 60)}`);
      else if (seen.has(e.id)) errs.push(`duplicate id '${e.id}'`);
      else seen.add(e.id);
    }
  }
  check('region/poi/spawner/road ids unique', errs);
}
{
  // region centers are FIXED by ARCHITECTURE §3 — guard against drift
  const fixed = {
    village: [0, 0, 150], thornwood: [-460, -240, 340], lake: [430, 80, 250],
    mirefen: [390, -470, 310], greyspine: [-300, 510, 380], keep: [-560, -570, 190],
    crypt: [660, 660, 130],
  };
  const errs = [];
  for (const [id, [cx, cz, r]] of Object.entries(fixed)) {
    const reg = WORLD.regions.find((x) => x.id === id);
    if (!reg) { errs.push(`region '${id}' missing`); continue; }
    if (reg.center[0] !== cx || reg.center[1] !== cz || reg.radius !== r)
      errs.push(`region '${id}' moved: ${JSON.stringify(reg.center)} r${reg.radius} != [${cx},${cz}] r${r}`);
  }
  if (!WORLD.regions.some((r) => r.default)) errs.push(`no default region (meadows) flagged`);
  check('region centers mirror ARCHITECTURE §3', errs);
}
{
  const errs = [];
  for (const p of WORLD.pois) {
    if (p.region && !regionIds.has(p.region)) errs.push(`poi '${p.id}' region '${p.region}' unknown`);
    if (!inBounds(p.pos)) errs.push(`poi '${p.id}' pos ${JSON.stringify(p.pos)} out of world bounds`);
  }
  check('poi regions + positions valid', errs);
}
{
  const errs = [];
  for (const s of WORLD.spawners) {
    if (!enemyIds.has(s.enemyType)) errs.push(`spawner '${s.id}' enemyType '${s.enemyType}' not in ENEMIES`);
    if (!inBounds(s.pos)) errs.push(`spawner '${s.id}' pos out of bounds`);
    if (!(s.count > 0)) errs.push(`spawner '${s.id}' count ${s.count} invalid`);
    if (!Array.isArray(s.levelRange) || s.levelRange[0] > s.levelRange[1])
      errs.push(`spawner '${s.id}' levelRange ${JSON.stringify(s.levelRange)} invalid`);
  }
  check('spawners: enemyType in ENEMIES, pos/count/levelRange sane', errs);
}
{
  const errs = [];
  for (const p of WORLD.pois.filter((p) => p.type === 'chest')) {
    if (!p.lootTier) { errs.push(`chest '${p.id}' missing lootTier`); continue; }
    if (!lootIds.has(`lt_chest_${p.lootTier}`)) errs.push(`chest '${p.id}' lootTier '${p.lootTier}' has no lt_chest_${p.lootTier} table`);
    if (!p.flag) errs.push(`chest '${p.id}' missing one-time flag`);
  }
  check('chest pois resolve to lt_chest_* tables + carry flags', errs);
}
{
  const errs = [];
  const gates = WORLD.pois.filter((p) => p.type === 'cryptGate');
  if (gates.length < 2) errs.push(`expected 2 cryptGate pois (entrance+exit), found ${gates.length}`);
  for (const g of gates) {
    if (!g.teleportTo) { errs.push(`cryptGate '${g.id}' missing teleportTo`); continue; }
    if (!inBounds(g.teleportTo)) errs.push(`cryptGate '${g.id}' teleportTo out of bounds`);
    // destination should land near the OTHER gate's region
    const dest = g.teleportTo;
    const near = WORLD.regions.some((r) => !r.default &&
      Math.hypot(dest[0] - r.center[0], dest[1] - r.center[1]) <= r.radius);
    if (!near) errs.push(`cryptGate '${g.id}' teleportTo ${JSON.stringify(dest)} lands in no named region`);
  }
  check('cryptGate teleportTo targets exist and land in a region', errs);
}

// ============================================================ ENEMIES + LOOT
section('ENEMIES + LOOT_TABLES (enemies.js)');
{
  const errs = [];
  for (const e of Object.values(ENEMIES)) {
    if (!e.loot) errs.push(`enemy '${e.id}' has no loot table`);
    else if (!lootIds.has(e.loot)) errs.push(`enemy '${e.id}' loot '${e.loot}' not in LOOT_TABLES`);
  }
  check('ENEMIES.loot in LOOT_TABLES', errs);
}
{
  const errs = [];
  for (const [tid, table] of Object.entries(LOOT_TABLES)) {
    for (const entry of table) {
      if (entry.item !== 'gold' && !itemIds.has(entry.item))
        errs.push(`${tid}: item '${entry.item}' not in ITEMS`);
      if (!(entry.w > 0)) errs.push(`${tid}: '${entry.item}' weight ${entry.w} invalid`);
      if (!(entry.min <= entry.max)) errs.push(`${tid}: '${entry.item}' min ${entry.min} > max ${entry.max}`);
    }
  }
  check("LOOT_TABLES items in ITEMS (or 'gold'), w/min/max sane", errs);
}
{
  const errs = [];
  for (const e of Object.values(ENEMIES)) {
    if (e.boss && !poiIds.has(e.arena)) errs.push(`boss '${e.id}' arena '${e.arena}' not a poi`);
    for (const ph of e.phases ?? []) {
      if (ph.addSpawn && !enemyIds.has(ph.addSpawn.type))
        errs.push(`boss '${e.id}' addSpawn type '${ph.addSpawn.type}' not in ENEMIES`);
    }
    if (e.projectile && !PROJECTILES.has(e.projectile))
      errs.push(`enemy '${e.id}' projectile '${e.projectile}' not a pooled type`);
  }
  check('boss arenas are pois; addSpawn types + projectiles resolve', errs);
}

// ==================================================================== NPCS
section('NPCS (npcs.js)');
{
  const errs = [];
  for (const n of Object.values(NPCS)) {
    if (!poiIds.has(n.home)) errs.push(`npc '${n.id}' home '${n.home}' not a poi`);
    const night = n.schedule?.nightPos;
    if (night && night !== 'home' && !poiIds.has(night))
      errs.push(`npc '${n.id}' schedule.nightPos '${night}' not a poi`);
  }
  check('NPCS.home + schedule.nightPos are poi ids', errs);
}
{
  const errs = [];
  for (const n of Object.values(NPCS)) {
    if (!dialogueRoots.has(n.dialogue)) errs.push(`npc '${n.id}' dialogue '${n.dialogue}' not in DIALOGUES`);
  }
  for (const root of dialogueRoots) {
    if (!npcIds.has(root) && !VIRTUAL_DIALOGUES.has(root))
      errs.push(`dialogue root '${root}' has no NPCS entry and is not a known virtual speaker`);
  }
  check('NPCS.dialogue in DIALOGUES (and roots accounted for)', errs);
}
{
  const errs = [];
  for (const n of Object.values(NPCS)) {
    for (const it of n.merchant ?? []) {
      if (!itemIds.has(it)) errs.push(`merchant '${n.id}' stocks unknown item '${it}'`);
    }
  }
  check('merchant stock in ITEMS', errs);
}

// =================================================================== QUESTS
section('QUESTS (quests.js)');
{
  const errs = [];
  for (const q of Object.values(QUESTS)) {
    if (!npcIds.has(q.giver)) errs.push(`quest '${q.id}' giver '${q.giver}' not in NPCS`);
    if (q.turnIn && !npcIds.has(q.turnIn)) errs.push(`quest '${q.id}' turnIn '${q.turnIn}' not in NPCS`);
    if (q.prereq?.questDone && !questIds.has(q.prereq.questDone))
      errs.push(`quest '${q.id}' prereq quest '${q.prereq.questDone}' unknown`);
  }
  check('quest giver/turnIn in NPCS; prereq quests exist', errs);
}
{
  const errs = [];
  for (const q of Object.values(QUESTS)) {
    q.stages.forEach((st, i) => {
      const tag = `quest '${q.id}' stage ${i}`;
      switch (st.type) {
        case 'kill': {
          const targets = Array.isArray(st.target) ? st.target : [st.target];
          for (const t of targets) if (!enemyIds.has(t)) errs.push(`${tag} kill target '${t}' not in ENEMIES`);
          if (!(st.count > 0)) errs.push(`${tag} kill count invalid`);
          break;
        }
        case 'collect':
          if (!itemIds.has(st.item)) errs.push(`${tag} collect item '${st.item}' not in ITEMS`);
          if (!(st.count > 0)) errs.push(`${tag} collect count invalid`);
          break;
        case 'talk':
          if (!npcIds.has(st.npc)) errs.push(`${tag} talk npc '${st.npc}' not in NPCS`);
          break;
        case 'use': {
          const pois = st.pois ?? (st.poi ? [st.poi] : []);
          if (pois.length === 0) errs.push(`${tag} use stage names no poi`);
          for (const p of pois) if (!poiIds.has(p)) errs.push(`${tag} use poi '${p}' not in WORLD.pois`);
          if (st.pois && !(st.count > 0 && st.count <= st.pois.length))
            errs.push(`${tag} multi-use count ${st.count} vs ${st.pois.length} pois`);
          break;
        }
        case 'goto':
          if (!Array.isArray(st.pos) || st.pos.length !== 2 || !inBounds(st.pos))
            errs.push(`${tag} goto pos invalid`);
          if (!(st.radius > 0)) errs.push(`${tag} goto radius invalid`);
          break;
        default:
          errs.push(`${tag} unknown stage type '${st.type}'`);
      }
    });
  }
  check('stage targets resolve (kill/collect/talk/use/goto)', errs);
}
{
  const errs = [];
  for (const q of Object.values(QUESTS)) {
    q.stages.forEach((st, i) => {
      const m = st.marker;
      const tag = `quest '${q.id}' stage ${i} marker`;
      if (!m) { errs.push(`${tag} missing`); return; }
      if (m.type === 'npc' && !npcIds.has(m.id)) errs.push(`${tag} npc '${m.id}' unknown`);
      else if (m.type === 'poi' && !poiIds.has(m.id)) errs.push(`${tag} poi '${m.id}' unknown`);
      else if (m.type === 'pos' && (!Array.isArray(m.pos) || !inBounds(m.pos))) errs.push(`${tag} pos invalid`);
      else if (!['npc', 'poi', 'pos'].includes(m.type)) errs.push(`${tag} type '${m.type}' unknown`);
    });
  }
  check('stage markers resolve', errs);
}
{
  const errs = [];
  for (const q of Object.values(QUESTS)) {
    for (const it of q.rewards?.items ?? []) {
      if (!itemIds.has(it.id)) errs.push(`quest '${q.id}' reward item '${it.id}' not in ITEMS`);
      if (!(it.count > 0)) errs.push(`quest '${q.id}' reward item '${it.id}' count invalid`);
    }
    if (!(q.rewards?.xp > 0)) errs.push(`quest '${q.id}' has no xp reward`);
    for (const [idx, st] of Object.entries(q.onStage ?? {})) {
      if (!(Number(idx) >= 0 && Number(idx) < q.stages.length))
        errs.push(`quest '${q.id}' onStage index ${idx} out of range`);
      for (const gi of st.giveItems ?? []) {
        if (!itemIds.has(gi.id)) errs.push(`quest '${q.id}' onStage[${idx}] giveItem '${gi.id}' not in ITEMS`);
      }
    }
  }
  check('rewards + onStage giveItems resolve', errs);
}

// ================================================================ DIALOGUES
section('DIALOGUES (dialogues.js)');
function validateCond(cond, where, errs) {
  for (const [k, v] of Object.entries(cond)) {
    if (!COND_KEYS.has(k)) { errs.push(`${where}: unknown cond key '${k}'`); continue; }
    if (k === 'questAt') {
      const [qid, stage] = v;
      if (!questIds.has(qid)) errs.push(`${where}: questAt quest '${qid}' unknown`);
      else if (!(stage >= 0 && stage < QUESTS[qid].stages.length))
        errs.push(`${where}: questAt ['${qid}', ${stage}] stage out of range (0..${QUESTS[qid].stages.length - 1})`);
    } else if (k === 'questActive' || k === 'questDone') {
      if (!questIds.has(v)) errs.push(`${where}: ${k} quest '${v}' unknown`);
    } else if (k === 'hasItem') {
      if (!itemIds.has(v[0])) errs.push(`${where}: hasItem '${v[0]}' not in ITEMS`);
    } else if (k === 'flag' || k === 'notFlag') {
      if (!settableFlags.has(v)) errs.push(`${where}: ${k} '${v}' is never set by any quest/dialogue/poi`);
    } else if (k === 'clazz') {
      if (!classIds.has(v)) errs.push(`${where}: clazz '${v}' unknown`);
    }
  }
}
{
  const errsRules = [], errsNext = [], errsActions = [], errsConds = [];
  for (const [root, d] of Object.entries(DIALOGUES)) {
    const nodeIds = new Set(Object.keys(d.nodes));
    if (!d.startRules?.length) errsRules.push(`'${root}' has no startRules`);
    else {
      for (const r of d.startRules) {
        if (!nodeIds.has(r.node)) errsRules.push(`'${root}' startRule -> node '${r.node}' missing`);
        if (r.cond) validateCond(r.cond, `'${root}' startRule(${r.node})`, errsConds);
      }
      if (d.startRules[d.startRules.length - 1].cond)
        errsRules.push(`'${root}' last startRule has a cond — no unconditional default`);
    }
    for (const [nid, node] of Object.entries(d.nodes)) {
      if (!node.choices?.length) errsNext.push(`'${root}.${nid}' has no choices (dead end)`);
      for (const c of node.choices ?? []) {
        const where = `'${root}.${nid}' choice "${String(c.text).slice(0, 28)}…"`;
        if (c.next && !nodeIds.has(c.next)) errsNext.push(`${where} next '${c.next}' missing`);
        // openShop is terminal like end: SHOP mode takes over and closes the conversation
        if (!c.next && !(c.actions ?? []).some((a) => a.type === 'end' || a.type === 'openShop'))
          errsNext.push(`${where} has neither next nor an end/openShop action`);
        if (c.cond) validateCond(c.cond, where, errsConds);
        for (const a of c.actions ?? []) {
          if (!ACTION_TYPES.has(a.type)) errsActions.push(`${where} unknown action '${a.type}'`);
          if ((a.type === 'startQuest' || a.type === 'advanceQuest') && !questIds.has(a.questId))
            errsActions.push(`${where} ${a.type} quest '${a.questId}' unknown`);
          if ((a.type === 'giveItem' || a.type === 'takeItem') && !itemIds.has(a.id))
            errsActions.push(`${where} ${a.type} item '${a.id}' unknown`);
          if ((a.type === 'giveGold' || a.type === 'takeGold') && !(a.amount > 0))
            errsActions.push(`${where} ${a.type} amount invalid`);
        }
      }
    }
  }
  check('startRules nodes exist + last rule unconditional', errsRules);
  check('every choice.next resolves; every leaf ends', errsNext);
  check('dialogue actions reference real quests/items', errsActions);
  check('dialogue conds reference real quests/items/flags', errsConds);
}
{
  // every non-autoStart quest must be startable from its giver's dialogue
  const errs = [];
  for (const q of Object.values(QUESTS)) {
    if (q.autoStart) continue; // engine starts it on prereq satisfaction
    const d = DIALOGUES[NPCS[q.giver]?.dialogue ?? q.giver];
    if (!d) { errs.push(`quest '${q.id}' giver '${q.giver}' has no dialogue tree`); continue; }
    const found = Object.values(d.nodes).some((n) =>
      (n.choices ?? []).some((c) => (c.actions ?? []).some(
        (a) => a.type === 'startQuest' && a.questId === q.id)));
    if (!found) errs.push(`quest '${q.id}' (giver '${q.giver}'): no startQuest action in giver dialogue`);
  }
  check("every non-autoStart quest's giver dialogue starts it", errs);
}
{
  // reverse: startQuest actions should live in the quest giver's own tree
  const errs = [];
  for (const [root, d] of Object.entries(DIALOGUES)) {
    for (const [nid, node] of Object.entries(d.nodes)) {
      for (const c of node.choices ?? []) {
        for (const a of c.actions ?? []) {
          if (a.type === 'startQuest' && questIds.has(a.questId) && QUESTS[a.questId].giver !== root)
            errs.push(`'${root}.${nid}' starts '${a.questId}' but its giver is '${QUESTS[a.questId].giver}'`);
        }
      }
    }
  }
  check('startQuest actions live in the giver dialogue', errs);
}
{
  // viaDialogue talk stages must have an advanceQuest action somewhere
  const errs = [];
  for (const q of Object.values(QUESTS)) {
    q.stages.forEach((st, i) => {
      if (st.type !== 'talk' || !st.viaDialogue) return;
      const found = Object.values(DIALOGUES).some((d) =>
        Object.values(d.nodes).some((n) => (n.choices ?? []).some((c) =>
          (c.actions ?? []).some((a) => a.type === 'advanceQuest' && a.questId === q.id))));
      if (!found) errs.push(`quest '${q.id}' stage ${i} is viaDialogue but no advanceQuest action exists`);
    });
  }
  check('viaDialogue stages are advanced by some dialogue action', errs);
}

// ========================================================== CLASSES + SKILLS
section('CLASSES + SKILLS (classes.js, skills.js)');
{
  const errs = [];
  for (const c of Object.values(CLASSES)) {
    for (const [slot, id] of Object.entries(c.startGear ?? {})) {
      if (!itemIds.has(id)) { errs.push(`class '${c.id}' startGear.${slot} '${id}' not in ITEMS`); continue; }
      if (ITEMS[id].slot !== slot) errs.push(`class '${c.id}' startGear.${slot} '${id}' is slot '${ITEMS[id].slot}'`);
    }
    for (const it of c.startItems ?? []) {
      if (!itemIds.has(it.id)) errs.push(`class '${c.id}' startItem '${it.id}' not in ITEMS`);
    }
    if (!abilityIds.has(c.startAbility)) errs.push(`class '${c.id}' startAbility '${c.startAbility}' not in ABILITIES`);
  }
  check('CLASSES startGear/startItems in ITEMS, startAbility in ABILITIES', errs);
}
{
  const errs = [];
  for (const s of Object.values(SKILLS)) {
    for (const req of s.requires ?? []) {
      if (!skillIds.has(req)) errs.push(`skill '${s.id}' requires unknown node '${req}'`);
      else if (SKILLS[req].branch !== s.branch) errs.push(`skill '${s.id}' requires '${req}' from another branch`);
    }
    if (s.row > 0 && (s.requires ?? []).length === 0) errs.push(`skill '${s.id}' row ${s.row} has no requires`);
    if ((s.effects ?? []).length !== s.maxRank)
      errs.push(`skill '${s.id}' effects length ${(s.effects ?? []).length} != maxRank ${s.maxRank}`);
    for (const eff of s.effects ?? []) {
      if (eff.unlockAbility && !abilityIds.has(eff.unlockAbility))
        errs.push(`skill '${s.id}' unlockAbility '${eff.unlockAbility}' not in ABILITIES`);
    }
  }
  check('SKILLS requires resolve; effects==maxRank; unlockAbility in ABILITIES', errs);
}
{
  const errs = [];
  for (const a of Object.values(ABILITIES)) {
    if (a.kind === 'projectile' && !PROJECTILES.has(a.params?.projectile))
      errs.push(`ability '${a.id}' projectile '${a.params?.projectile}' not a pooled type`);
    if (!(a.cooldown > 0)) errs.push(`ability '${a.id}' cooldown invalid`);
    if (a.staminaCost == null && a.manaCost == null) errs.push(`ability '${a.id}' has no cost`);
  }
  check('ABILITIES costs/cooldowns/projectiles sane', errs);
}

// =========================================================== BALANCE + LORE
section('BALANCE + LORE (balance.js, lore.js)');
{
  const errs = [];
  for (let i = 1; i < BALANCE.xpForLevel.length; i++) {
    if (BALANCE.xpForLevel[i] <= BALANCE.xpForLevel[i - 1])
      errs.push(`xpForLevel not increasing at index ${i}`);
  }
  const tiersUsed = new Set(Object.values(ITEMS).map((it) => it.tier).filter(Boolean));
  for (const t of tiersUsed) if (!BALANCE.tierColor[t]) errs.push(`tier '${t}' used by ITEMS has no tierColor`);
  check('xp curve monotonic; tierColor covers all item tiers', errs);
}
{
  const errs = [];
  for (const rid of Object.keys(LORE.regions)) {
    if (!regionIds.has(rid)) errs.push(`LORE.regions '${rid}' not a world region`);
  }
  for (const rid of regionIds) {
    if (!LORE.regions[rid]) errs.push(`region '${rid}' has no LORE blurb`);
  }
  check('LORE region blurbs match world regions', errs);
}

// ------------------------------------------------------------------ summary
console.log('\n' + '='.repeat(70));
console.log(`${passCount + failCount} checks: ${passCount} PASS, ${failCount} FAIL`);
if (failCount) {
  console.log('Failing checks:');
  for (const l of failLines) console.log(`  - ${l}`);
}
process.exit(failCount ? 1 : 0);
