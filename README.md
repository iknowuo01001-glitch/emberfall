# EMBERFALL

A fully-rendered, real-time **dark-fantasy action RPG** that runs in your browser. Built with
Three.js (r184) and vanilla JavaScript — no build step, no installs, no network. Everything is
procedural: the 1.6 km² open world, the characters, the music, the weather, the sky.

> *The flame went out three weeks ago. The Blight creeps from the old keep. Elder Maren hires a
> wanderer for bread and a bed — and the chores become a war for the dawn.*

---

## Run it

The game is served as static files; any local web server works. From the project root:

```bash
python3 tools/serve.py 8742
```

Then open **http://127.0.0.1:8742** in a modern browser (Chrome, Safari, Edge, Firefox).

> `tools/serve.py` is a tiny static server that mtime-versions the ES modules so edits always
> reload fresh. A plain `python3 -m http.server 8742` works too if you hard-reload after changes.

First launch drops you on the title screen over a live view of Emberhollow. **New Game →** pick a
class → **Begin the Tale.** Click the screen to capture the mouse (pointer lock) and play.

## Controls

| | |
|---|---|
| **Move** | W A S D |
| **Sprint** | Shift (drains stamina) |
| **Dodge roll** | Space (i-frames) |
| **Light attack** | Left Mouse (chains a 3-hit combo) |
| **Heavy attack** | Hold Left Mouse |
| **Block / parry** | Hold Right Mouse (a parry in the first 150 ms staggers the foe) |
| **Abilities** | 1 – 4 |
| **Lock on** | Q |
| **Interact / talk** | E |
| **Quick heal** | R |
| **Inventory** | I &nbsp;·&nbsp; **Map** M &nbsp;·&nbsp; **Journal** J &nbsp;·&nbsp; **Skills** K |
| **Pause** | Esc |

Bows and staves replace the melee combo with aimed shots / bolts. Hold to draw a bow; tap to cast.

## What's in it

- **Three acts, one questline** — *The Guttered Flame* → *Ashes and Mire* → *The Hollow Crown*,
  ending in a three-phase duel with Morvane, the Hollow King. Plus **8 side quests**, each with a
  small story and a reward that matters.
- **A seamless open world** — Emberhollow village, the Thornwood, Lake Veyl, the Mirefen, the
  Greyspine Highlands, ruined Vael Moran, and the Hollow Crypt. Real day/night (a full cycle every
  10 minutes), region-driven weather (rain, storm, fog, marsh-mist), and analytic terrain you can
  query anywhere.
- **Visceral real-time combat** — light/heavy combos, dodge i-frames, hold-to-block with
  perfect-parry stagger, lock-on, status effects (burn / bleed / chill / stun), hit-stop and
  camera shake. **15 enemy types** with distinct AI (wolf packs that flank, archers that kite,
  cultist casters that blink) and **4 bosses** with scripted phases.
- **Progression & loot** — 3 classes (Knight / Ranger / Mage), an 18-node skill tree across three
  branches, attributes, **70+ items** across five tiers with procedural icons, a paper-doll
  equipment screen, merchants, and a gold economy.
- **The full RPG shell** — character creation, a cartographer's world map with shrine fast-travel,
  a quest journal with readable lore, dialogue with 150+ branching nodes, generative dark-fantasy
  music that shifts with the moment, fully procedural sound, and **three save slots + autosave.**

## How it's built

- `index.html` boots an import map → `src/main.js`, which loads every module and wires the **`Game`
  registry** (the only way modules talk to each other, alongside a global **event bus**).
- `docs/ARCHITECTURE.md` is the binding contract — module boundaries, the event registry, data
  schemas, the visual style bible, and the performance budget.
- `docs/GDD.md` is the story & tone bible. `docs/EMBERFALL_Manual.pdf` is the player's manual.
- `src/core/` engine, events, input, state, save/load, audio, utils ·
  `src/world/` terrain, sky, water, weather, vegetation, structures ·
  `src/entities/` character & creature rigs, player controller, enemy AI, NPCs, spawner ·
  `src/combat/` damage resolution, abilities, projectiles ·
  `src/systems/` quests, dialogue, inventory, progression, loot ·
  `src/ui/` HUD, menus, and every screen ·
  `src/vfx/` particles & post-processing ·
  `src/data/` all content (world, items, enemies, quests, dialogue, skills, classes, lore).

Tools: `node tools/smoke-imports.mjs` (import check), `node tools/validate-data.mjs` (cross-checks
every content reference — 28 checks).

## Performance

Targets 60 fps on Apple-Silicon integrated GPUs at the **High** preset. Quality presets
(Low / Medium / High / Ultra in Settings) scale pixel ratio, shadow resolution, grass density,
ambient occlusion, and bloom. Vegetation and props are instanced; buildings are merged; lights and
particles are pooled.

---

*A tale told by Claude. Built with Three.js. For the one who asked for everything.*
