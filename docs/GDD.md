# EMBERFALL — Game Design & Story Bible

Read together with ARCHITECTURE.md (schemas there are binding). This file defines tone, story,
and content targets so every content agent writes the same world.

## Tone

Grounded dark fantasy. Grief, duty, and embers against the cold — not grimdark edginess.
People are tired but kind; the horror is quiet and old. Writing style: plain, concrete, a little
archaic in rhythm but never "thee/thou" pastiche. Sentences short. Names Anglo-Saxon/Norse-ish.
Humor exists but dry and rare (the innkeeper, the gravedigger). No modern idioms, no breaking
the fourth wall, no lore dumps over three sentences — players learn the world through chores,
complaints, and grave markers.

## The premise

A generation ago the knightly **Order of the Ember** burned themselves out sealing **Morvane,
the Hollow King** — a king who tried to cheat death and became its doorway — beneath the Hollow
Crypt. The seal was a living flame: the **Emberheart**, kept burning in the chapel of
Emberhollow. Three weeks ago the Emberheart guttered out. Now the **Blight** creeps outward
from the old keep: crops grey, wolves strange, the dead restless, a mist that remembers voices.

The player is a **wanderer** who arrives with the first frost — a sellsword/hedge-mage/warden
(class flavor) with no past the village asks about. Elder **Maren** hires them for bread and a
bed. Chores become rescues; rescues become war.

## The three acts (main questline, ids mq01..mq10)

- **Act 1 — The Guttered Flame (village/thornwood):** prove yourself (wolves on the west road),
  learn the Emberheart died, recover the **first ember shard** from the Thornwood shrine guarded
  by the corrupted warden-beast. Discover the seal is failing and cultists ("the Quiet Choir")
  are feeding it.
- **Act 2 — Ashes and Mire (mirefen/greyspine):** two shards remain. In the Mirefen, the drowned
  hamlet of Saltreed hides the second shard — and the **Bog Tyrant**. In the Greyspine, the
  hermit smith **Olda** reforges the **Emberbrand** (quest weapon) if you bring shard-iron and
  courage; the third shard sits in a monastery ruin held by the Choir and **Roderic the Red**,
  a bandit chief who sold his company to them.
- **Act 3 — The Hollow Crown (keep/crypt):** relight the Emberheart in the chapel; the relighting
  reveals the truth — the Order didn't seal Morvane out of duty but bargained: one village
  forgotten by the world in exchange for the world. March the old processional road to Vael
  Moran, break the Choir's vigil, descend into the Hollow Crypt, and face **Morvane** (3 phases).
  Ending: the player may feed the Emberbrand to the flame (sacrifice the weapon, true ending) —
  the dawn comes up gold for the first time in the game. Credits.

## Key NPCs (ids npc_*)

- **Elder Maren** (npc_maren) — village head, main quest giver acts 1–3. Steel under wool.
- **Brann the Smith** (npc_brann) — forge, merchant (weapons/armor), side quest (lost shipment).
- **Herbalist Wren** (npc_wren) — potions merchant, tutorial-ish gathering quest, marsh hints.
- **Innkeeper Osric** (npc_osric) — rumors (side quest pointers), dry jokes, bed = heal.
- **Priestess Edda** (npc_edda) — chapel, the Emberheart truth, act 3 pivot.
- **Hunter Kell** (npc_kell) — wolf quests, teaches about the warden-beast, thornwood guide.
- **Gravedigger Tam** (npc_tam) — graveyard side quest (restless dead), gallows humor.
- **Mirewife Sella** (npc_sella) — marsh hermit, Saltreed history, bog quests.
- **Olda the Smith-Hermit** (npc_olda) — greyspine, Emberbrand forging.
- **Captain Hale** (npc_hale) — militia, bandit-camp side quests, dies in act 3 assault (scripted
  dialogue, not cutscene).
- A couple of flavor villagers (npc_mab child, npc_finn farmer) for life.

## Side quests (ids sq01..): targets ≥ 7

Wolf cull; missing child in the marsh (Mab's brother — found hiding, escort-lite via follow);
Brann's stolen shipment (bandit camp); Wren's emberbloom gathering; Tam's restless graves
(night wraiths); Osric's "the mill grinds at night" (haunted mill, good twist: just a hungry
deserter — choice: turn in or feed); Hale's bandit-camp clearances (2); Sella's lantern for the
drowned (place lights in Saltreed); optional: Olda's masterwork commission (rare ore in highlands).
Each side quest: 2–4 stages, a small story, a reward that matters (gear/recipe/ability points).

## Enemies (ids in data/enemies.js)

wolf, direwolf (night/pack alpha), boar (neutral until provoked), bandit (sword), banditArcher,
banditBrute (heavy), cultist (shadowbolt caster), cultistAcolyte (melee + buff), skeleton
(graveyard/crypt), wraith (night roads + crypt, phasing), bogHorror (marsh), bogTyrant (miniboss),
wardenBeast (corrupted bear, act 1 boss), banditChief Roderic (act 2 boss), hollowKing Morvane
(final, 3 phases: blade king → summoner of wraiths → ember storm desperation).

## Numbers (targets)

Player levels 1–12 across the game. Act 1 enemies lvl 1–4, act 2 lvl 4–8, act 3 lvl 8–12.
~60–80 items across 5 tiers; gold economy: wolf pelt 6 g, common sword 18 g, epic 300+ g.
Main quest ~10 quests/35 stages; sides ~7–9 quests/22 stages. Dialogue: every named NPC has a
default chat + quest states; total ~120+ written nodes. Lore: 12+ readable gravestones/signs/notes.

## Naming conventions

items `itm_*`, quests `mq##_slug`/`sq##_slug`, npcs `npc_*`, pois `poi_*`, chests `chest_*`,
flags `fl_*`, dialogue node ids short slugs. Region ids per ARCHITECTURE §3. Display names are
proper words ("Worn Longsword"), never ids.
