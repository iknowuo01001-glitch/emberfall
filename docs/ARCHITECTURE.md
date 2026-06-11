# EMBERFALL — Architecture Contract

This document is the **binding contract** for every module in the codebase. If you are an agent
implementing a module: read this fully, implement EXACTLY the interfaces assigned to you, and do
not edit files owned by other modules. Cross-module access goes through the `Game` registry and
the event bus — **never** import another gameplay module directly.

## 0. Tech ground rules

- **Vanilla JavaScript ES modules. No build step, no TypeScript, no JSX.** The game is served
  statically and runs from `index.html` via an import map.
- Imports allowed in any module: `three`, `three/addons/...`, `../core/utils.js`,
  `../core/events.js`, `../data/*.js`. **Nothing else.** (UI modules may also read
  `../core/gameState.js` constants like `MODES`.)
- Three.js version is **r184**. Conventions:
  - `renderer.outputColorSpace = THREE.SRGBColorSpace` (already set by engine).
  - Shadow type is `THREE.PCFShadowMap` (`PCFSoftShadowMap` is deprecated in r184).
  - Use `MeshStandardMaterial` (or `MeshLambertMaterial`/custom shader where justified) and
    `InstancedMesh` for anything repeated > 5 times.
  - Postprocessing addons that exist and may be used: `EffectComposer`, `RenderPass`,
    `UnrealBloomPass`, `ShaderPass`, `OutputPass`, `FXAAPass`, `SMAAPass`, `GTAOPass`.
  - Noise: `three/addons/math/SimplexNoise.js` (seed it — see utils), `ImprovedNoise.js`.
- Every module file starts with a one-line comment: purpose + owner module name.
- **No `Math.random()` for world generation** — use the seeded RNG from utils so the world is
  identical every session. `Math.random()` is acceptable for transient combat/VFX jitter only.
- No network calls, no external assets, no CDN. Everything procedural.
- Code style: modern ES2022, `const`/`let`, arrow functions fine, no semicolon-free style,
  descriptive names. Comment sparsely — only non-obvious math/constraints.

## 1. Module shape & the Game registry

Every gameplay module exports a single factory:

```js
export function createTerrain(Game) {
  // private state in closure
  return {
    name: 'terrain',
    init() { /* build meshes, add to Game.engine.scene, register colliders */ },
    update(dt, t) { /* optional per-frame */ },
    // ...public API listed in your section
  };
}
```

`main.js` (owned by the integrator — do not edit) constructs everything in boot order, assigns
APIs onto the `Game` registry, then calls `init()` in order, then registers `update` systems.

The `Game` registry shape (assembled by main.js):

```js
Game = {
  engine,            // core/engine.js api
  state, MODES,      // core/gameState.js
  input,             // core/input.js
  bus, EVT,          // core/events.js
  saveload,          // core/saveload.js
  audio,             // core/audio.js
  world: {
    layout,          // data/worldLayout.js WORLD object
    terrain, sky, water, weather, vegetation, structures,
    colliders,       // SpatialGrid of static colliders (utils)
  },
  factories: { characterMesh, creatureMesh },
  player,            // entities/player.js
  entities,          // entity registry (in spine, see §4)
  combat, abilities, projectiles,
  systems: { quests, dialogue, inventory, progression, loot, spawner, npcs },
  ui: { hud, menus, charCreate, dialogueUI, inventoryUI, questUI, mapUI, skillsUI, shopUI },
  vfx: { particles, postfx },
  data: { WORLD, ITEMS, ENEMIES, NPCS, QUESTS, DIALOGUES, SKILLS, ABILITIES, CLASSES, LORE, BALANCE },
  debug: {},         // each module may register debug fns: Game.debug.teleport = ...
}
```

Access pattern: `Game.world.terrain.getHeight(x, z)`, `Game.systems.inventory.addItem('itm_x', 1)`.
If you need another module at `init()` time that may not be initialized yet, defer to first
`update()` or listen for `EVT.GAME_READY`.

`window.EMBER = Game` is set in main.js for debugging.

## 2. Core spine APIs (already implemented — consume, don't modify)

### core/utils.js
```js
mulberry32(seed) -> () => float[0,1)
class RNG { constructor(seed); next(); range(a,b); int(a,b); pick(arr); chance(p); gauss(mu,sigma) }
class FBM { constructor(seed, {octaves=4, lacunarity=2, gain=0.5, scale=1});
            get2(x, y) -> [-1,1] }   // simplex fBm
clamp(v,a,b); lerp(a,b,t); invLerp(a,b,v); smoothstep(a,b,v);
damp(current, target, lambda, dt);          // framerate-independent smoothing
dampAngle(current, target, lambda, dt);     // shortest-arc angle smoothing
angleTo(ax, az, bx, bz);                    // y-rotation from a to b
dist2D(ax, az, bx, bz);
class SpatialGrid {
  constructor(cellSize=10);
  insert(item)            // item must have {x, z, r}; returns item
  remove(item);
  query(x, z, radius) -> item[];   // broadphase, caller narrows
  rebuild(items);
}
resolveCollisions2D(pos /*THREE.Vector3*/, radius, colliderGrid) // mutates pos.x/z pushing out
  // colliders: {x, z, r}                cylinders (trees, posts, small props)
  //            {x, z, hx, hz, rotY}     boxes (buildings, walls)  — has .box === true
pickWeighted(rng, entries /*[{w, v}]*/) -> v
uuid() -> short unique id string
```

### core/events.js
```js
bus.on(evt, fn); bus.off(evt, fn); bus.emit(evt, payload); bus.once(evt, fn);
EVT = { /* frozen registry — §6 lists every event + payload */ }
```

### core/engine.js
```js
createEngine(canvas) -> {
  name:'engine', renderer, scene, camera /*PerspectiveCamera 55°*/, clock,
  addSystem(sys)        // {name, update(dt,t), alwaysTick?:bool}
                        // default systems tick only when state.worldActive() (PLAYING/DIALOGUE);
                        // alwaysTick:true => ticks in every mode (sky, water, vfx, ui, audio)
  setRenderHook(fn)     // postfx replaces default renderer.render(scene,camera)
  applyQuality(name)    // 'low'|'medium'|'high'|'ultra' — sets pixelRatio, shadow size, emits EVT.QUALITY_CHANGED
  start();              // begins setAnimationLoop
  fps                   // rolling fps number, updated 1/s
}
```
Render order: systems update in registration order, then render hook. Engine fires
`EVT.TICK {dt,t}` after systems each frame (UI may listen instead of being a system).

### core/input.js
```js
createInput(Game) -> {
  name:'input',
  isDown(action); pressed(action); released(action);   // edge flags valid during current frame
  mouse: {dx, dy, wheel};                               // deltas this frame (pointer-locked)
  setPointerLockDesired(bool); pointerLocked: bool;
  bindings;                                             // {action: keyCode(s)} from settings
  actionLabel(action) -> 'W' / 'Mouse 1' display string
}
```
Actions: `forward back left right sprint dodge jump attack block ability1..ability4 interact
lockon inventory map journal skills pause quickheal`.
Defaults: WASD, Shift, Space(dodge), (no jump key — dodge doubles as mobility), Mouse0 attack
(hold ≥350ms = heavy), Mouse2 hold block, 1-4 abilities, E interact, Q lockon, I inventory,
M map, J journal, K skills, Esc pause, R quickheal.
UI capture: when `state.mode !== MODES.PLAYING`, gameplay modules must ignore input themselves
(input still reports keys; check mode).

### core/gameState.js
```js
MODES = { BOOT, TITLE, CHARCREATE, PLAYING, PAUSED, INVENTORY, MAP, JOURNAL, SKILLS,
          DIALOGUE, SHOP, DEAD, CREDITS }
createState() -> state = {
  mode, prevMode, setMode(m) /* emits EVT.MODE_CHANGED {mode, prev} */,
  worldActive() -> mode === PLAYING || mode === DIALOGUE,
  uiOpen()     -> INVENTORY/MAP/JOURNAL/SKILLS/SHOP/PAUSED/DIALOGUE,
  seed: 20260611,
  time: { day:1, hour:9.0, daySeconds:600 /* full 24h cycle = 10 real minutes */ },
  weather: { type:'clear', intensity:0 },     // owned by world/weather
  player: {
    name:'Wanderer', clazz:'knight', level:1, xp:0,
    attributes:{vig:5,str:5,agi:5,int:5}, unspentAttr:0, unspentSkill:0,
    skills:{},                    // nodeId -> rank
    abilities:[null,null,null,null],   // equipped ability ids for keys 1-4
    hp:100, stamina:100, mana:50,      // current values; maxima derived by progression
    derived:{},                   // progression.recompute() fills: maxHp, maxStamina, maxMana,
                                  // meleeDmgMult, spellDmgMult, critChance, armor, moveSpeedMult...
    inventory:[],                 // [{id, count, affix?}] max 40 slots, stackables stack
    equipment:{weapon:null, head:null, chest:null, legs:null, trinket:null}, // inventory-item refs
    gold:0,
    pos:[0,1,8], rotY:0,
    quests:{},                    // qid -> {status:'active'|'done'|'failed', stage:0, progress:{}}
    flags:{},                     // string -> true/value (quest scripting)
    discovered:[],                // region ids seen
    kills:{},                     // enemyType -> count
    playSeconds:0,
  },
  settings: { quality:'high', sensitivity:1.0, invertY:false,
              volMaster:0.8, volMusic:0.7, volSfx:0.9, showDamageNumbers:true },
}
```

### core/saveload.js
```js
createSaveLoad(Game) -> {
  name:'saveload',
  save(slot /*1..3 | 'auto'*/) -> bool,    // serializes state.player + time + weather + settings
  load(slot) -> bool,                      // restores then emits EVT.GAME_LOADED
  slots() -> [{slot, name, level, clazz, day, playSeconds, savedAt} | null],
  deleteSlot(slot), hasAnySave() -> bool,
}
```
Autosaves on quest completion + every 90s during PLAYING (listens to events itself).

## 3. World coordinate system & scale

- 1 unit = 1 meter. World is **1600×1600 m**, centered at origin: x ∈ [-800, 800], z ∈ [-800, 800].
- Player capsule: radius 0.38, eye height 1.62, total height 1.8.
- North is **-Z**. The world map UI shows -Z up.
- Sea/lake water level: **y = 0.0** exactly. Terrain below 0 is underwater.
- Region centers are FIXED (data/worldLayout.js mirrors these — do not move them):

| id | name | center | radius | biome |
|---|---|---|---|---|
| village    | Emberhollow            | (0, 0)        | 150 | meadow |
| thornwood  | Thornwood Forest       | (-460, -240)  | 340 | darkforest |
| lake       | Lake Veyl              | (430, 80)     | 250 | lake |
| mirefen    | The Mirefen            | (390, -470)   | 310 | marsh |
| greyspine  | Greyspine Highlands    | (-300, 510)   | 380 | highlands |
| keep       | Vael Moran (ruined keep)| (-560, -570) | 190 | ruins |
| crypt      | The Hollow Crypt       | (660, 660)    | 130 | crypt (perpetual gloom dungeon vale) |
| meadows    | Amber Meadows (default countryside between regions) | — | — | meadow |

Travel flow: village → thornwood (act 1) → mirefen (act 2) → greyspine (act 2) → keep (act 3)
→ crypt (finale). Roads connect village to thornwood, lake, mirefen, greyspine, and keep.

## 4. Entity contract

The spine provides `Game.entities` (in main.js):
```js
entities = {
  list: [],                       // all live entities
  add(e) / remove(e),             // registers + adds e.object3D to scene, sets e.id if missing
  query(x, z, r, filter?) -> e[], // distance query (filter: e=>bool)
  player,                         // set by player module
}
```
Entity minimum interface (player, NPCs, enemies all satisfy):
```js
{
  id, kind: 'player'|'npc'|'enemy',
  object3D,                  // THREE.Group, position is world position (group origin at FEET)
  radius,                    // collision/selection radius (~0.4 humanoid, 0.6 wolf, 1.2 boss)
  alive: true, hp, maxHp, level,
  faction: 'player'|'village'|'hostile',
  name,                      // display name
  update(dt, t),
  takeDamage(info) ,         // info: {amount, type, source, crit, knockback?:THREE.Vector3, point?:Vector3}
  dispose(),
  // enemies additionally: enemyType (data id), threat target handling internal
  // npcs additionally: npcId
}
```
Death: entity sets `alive=false`, plays death anim, emits `EVT.ENTITY_DIED {entity, killer}`,
remains as corpse ~15s then fades and `entities.remove`.

## 5. File ownership map

| File | Owner agent | Status |
|---|---|---|
| index.html, src/main.js, src/core/* (except audio.js) | integrator (hand-written) | spine |
| src/core/audio.js | audio agent | wave 1 |
| src/world/terrain.js | terrain agent | wave 1 |
| src/world/sky.js | sky agent | wave 1 |
| src/world/water.js | water agent | wave 1 |
| src/world/weather.js | weather agent | wave 1 |
| src/world/vegetation.js | vegetation agent | wave 1 |
| src/world/structures.js | structures agent | wave 1 |
| src/entities/characterMesh.js | character-mesh agent | wave 1 |
| src/entities/creatureMesh.js | creature-mesh agent | wave 1 |
| src/entities/player.js | player agent | wave 1 |
| src/vfx/particles.js | particles agent | wave 1 |
| src/vfx/postfx.js | postfx agent | wave 1 |
| src/entities/enemy.js | enemy-ai agent | wave 2 |
| src/entities/npc.js | npc agent | wave 2 |
| src/entities/spawner.js | spawner agent | wave 2 |
| src/combat/combat.js | combat agent | wave 2 |
| src/combat/abilities.js | abilities agent | wave 2 |
| src/combat/projectiles.js | projectiles agent | wave 2 |
| src/systems/quests.js | quest-engine agent | wave 2 |
| src/systems/dialogue.js | dialogue-engine agent | wave 2 |
| src/systems/inventory.js | inventory agent | wave 2 |
| src/systems/progression.js | progression agent | wave 2 |
| src/systems/loot.js | loot agent | wave 2 |
| src/ui/styles.css + src/ui/hud.js | hud agent | wave 2 |
| src/ui/menus.js | menus agent | wave 2 |
| src/ui/charCreate.js | charcreate agent | wave 2 |
| src/ui/dialogueUI.js | dialogue-ui agent | wave 2 |
| src/ui/inventoryUI.js + src/ui/icons.js | inventory-ui agent | wave 2 |
| src/ui/questUI.js | quest-ui agent | wave 2 |
| src/ui/mapUI.js | map-ui agent | wave 2 |
| src/ui/skillsUI.js | skills-ui agent | wave 2 |
| src/ui/shopUI.js | shop-ui agent | wave 2 |
| src/data/* | content agents | content wave |

## 6. Event registry (complete — emit/consume exactly these)

Payloads are plain objects. `e` = entity per §4.

| EVT key | payload | emitted by → consumed by |
|---|---|---|
| MODE_CHANGED | {mode, prev} | state → ui, input, audio, player |
| GAME_READY | {} | main after all init → any |
| GAME_STARTED | {newGame:bool} | menus/charCreate when entering PLAYING first time → hud, audio, quests |
| GAME_LOADED | {slot} | saveload → player (reposition), quests, hud, inventoryUI |
| TICK | {dt, t} | engine → ui (throttle yourself) |
| QUALITY_CHANGED | {quality} | engine → postfx, vegetation, weather |
| TIME_OF_DAY | {hour, day, sunUp} | sky (each ~minute change) → audio, weather, vegetation, npcs |
| WEATHER_CHANGED | {type, intensity} | weather → audio, sky, particles |
| REGION_ENTERED | {regionId, name} | player → hud (banner), audio, quests |
| PLAYER_MOVED | {x, z, moving, sprinting} | player (throttled ~5/s) → quests(goto), audio(footsteps handled internally though) |
| PLAYER_DAMAGED | {amount, type, source, hpAfter} | combat → hud, postfx (red vignette), audio |
| PLAYER_DIED | {killer} | player → menus (death screen), audio |
| PLAYER_RESPAWN | {} | menus → player, hud |
| DAMAGE_DEALT | {target, source, amount, type, crit, point} | combat → hud (damage numbers), particles, audio |
| ENTITY_DIED | {entity, killer} | entity → loot, quests, spawner, combat(clear lock), hud |
| MELEE_SWING | {source, kind:'light'\|'heavy'} | player/enemy anim start → audio, particles(arc swoosh) |
| BLOCKED | {target, source, amount, perfect} | combat → audio, particles, hud |
| DODGED | {} | player → audio |
| ABILITY_USED | {id, source} | abilities → hud (cooldown), audio, particles |
| PROJECTILE_HIT | {proj, target?, point} | projectiles → particles, audio |
| XP_GAINED | {amount, total} | progression → hud |
| LEVEL_UP | {level} | progression → hud, particles, audio |
| ATTR_CHANGED | {} | progression (after recompute) → hud, inventoryUI |
| ITEM_PICKED | {id, count, name, tier} | inventory → hud (toast), quests |
| ITEM_USED | {id} | inventory → audio, hud |
| ITEM_EQUIPPED | {slot, id} | inventory → player (visual), hud |
| GOLD_CHANGED | {gold, delta} | inventory → hud, shopUI |
| LOOT_DROPPED | {pos, items, gold} | loot (spawns bag) → minimap |
| LOOT_OPENED | {items, gold} | loot → hud, audio |
| QUEST_STARTED | {questId, name} | quests → hud (toast), questUI, audio |
| QUEST_ADVANCED | {questId, stage, objective} | quests → hud, questUI, audio |
| QUEST_COMPLETED | {questId, name, rewards} | quests → hud, questUI, audio, saveload(autosave) |
| OBJECTIVE_PROGRESS | {questId, stage, have, need} | quests → hud tracker |
| DIALOGUE_STARTED | {npcId, npcName} | dialogue → dialogueUI, player(freeze), audio |
| DIALOGUE_LINE | {speaker, text, choices} | dialogue → dialogueUI |
| DIALOGUE_ENDED | {npcId} | dialogue → dialogueUI, player |
| DIALOGUE_TALKED | {npcId} | dialogue (on start) → quests (talk objectives) |
| SHOP_OPENED | {npcId} | dialogue action → shopUI |
| POI_USED | {poiId, type} | player interact → quests, structures (door/shrine fx) |
| SHRINE_UNLOCKED | {poiId, name} | quests/structures → hud, mapUI (fast travel) |
| BOSS_ENGAGED | {entity, name} | enemy → hud (boss bar), audio (boss music) |
| BOSS_PHASE | {entity, phase} | enemy → hud, particles |
| BOSS_DEFEATED | {entity, name} | enemy → hud, audio, quests |
| NOTIFY | {text, type:'info'\|'item'\|'quest'\|'warning'\|'levelup'} | anyone → hud toast queue |
| SFX | {name, pos?, vol?, pitch?} | anyone → audio (see audio §7 for names) |
| MUSIC_MOOD | {mood:'explore'\|'village'\|'combat'\|'boss'\|'dungeon'\|'title'\|'death'} | combat/menus/regions → audio |
| CAMERA_SHAKE | {strength /*0..1*/, ms} | combat/abilities → player camera |
| HITSTOP | {ms} | combat → engine (brief timeScale dip; engine handles) |
| INTERACT_FOCUS | {label, key} \| null | player raycast → hud ("E — Talk to Maren") |
| SAVE_DONE | {slot} | saveload → hud toast |

## 7. Module specs (summaries — full specs in your agent prompt)

(Each agent receives this doc + a detailed per-module spec. Key cross-module facts:)

- **terrain** exposes `getHeight(x,z)`, `getNormal(x,z,out?)`, `getBiome(x,z) -> {id, weights}`,
  `isWater(x,z)`, `raycastGround(origin,dir)`. Heightfield is analytic (FBM + region shaping),
  NOT mesh-sampled, so any module can query any coordinate cheaply. Village/roads/POI pads are
  flattened. Crypt vale is a sunken bowl with steep walls. Lake basin below y=0 around lake center.
- **sky** owns the lighting rig (sun directional + moon + hemisphere + ambient), sky dome shader
  (day gradient, sunset bands, night stars + moon disc, cloud layer), fog color/density curve by
  hour & weather, advances `state.time`, emits TIME_OF_DAY. Exposes `getSunDir()`, `isNight()`.
- **water** renders Lake Veyl + marsh pools: animated normal-perturbed plane, shore fade,
  emissive moon glints at night. Exposes `setQuality(q)`.
- **weather** state machine (clear→overcast→rain→storm→fog cycles, region-biased: mirefen foggy,
  highlands stormy), drives rain/snow particles via Game.vfx.particles, lightning flashes via sky,
  emits WEATHER_CHANGED. Marsh has persistent ground-mist planes.
- **vegetation** instanced trees ×4 species (pine, dead oak, birch, marsh willow), rocks,
  bushes, grass patches (camera-near shells with wind sway shader), flowers, reeds; biome-driven
  seeded scatter avoiding roads/POIs/water; registers tree/rock colliders; wind uniform from
  weather. LOD: grass ≤ 45 m, tree density by quality.
- **structures** builds every POI from data/worldLayout.js: timber-frame houses, inn w/ sign,
  forge (ember glow), chapel, market stalls, stone walls/gates, well, bridges (road-over-river),
  watchtowers, the ruined keep complex (broken curtain walls, gate, courtyard, great hall), crypt
  vale (mausoleums, bone pits, final arena), shrines (fast-travel stones), lampposts + torches
  (point lights pooled, flicker), gravestones, fences, crates/barrels, chests. Registers box
  colliders + interactables (`{poiId, type, label, pos, r}` via `Game.world.structures.interactables`).
- **characterMesh** `build(opts)` → rigged humanoid Group (head/torso/pelvis/arms/legs/hands,
  feet-origin) with palette/armor/cloak/helmet options + equipment visuals (sword/axe/greatsword/
  dagger/bow/staff/shield models attached to hands/back); returns `{group, bones, setPose, playAnim,
  update(dt), equip(slot, itemId), setTint}`. Anim set: idle, walk, run, sprint, attack1/2/3,
  heavy, block, blockHit, dodge, hit, death, cast, bowDraw, talk, sit. Procedural keyframe poses
  with cross-fade blending. Cloth = slightly flared lower-torso box + cloak plane w/ sway.
- **creatureMesh** same pattern for: wolf, direwolf, boar, bear (quadruped rig), skeleton
  (reuses humanoid proportions, bone palette), wraith (hooded floater, tattered cloth planes,
  emissive eyes), bogHorror (hunched mass w/ tendrils), cultist (humanoid robed), banditChief,
  hollowKing (2.6 m armored revenant, crown embers). Anims: idle, walk, run, attack1/2, hit,
  death, special (lunge/howl/cast).
- **player** third-person controller: camera-relative WASD w/ acceleration, sprint (stamina),
  dodge roll (i-frames 0.4 s, stamina 20), gravity + terrain follow + collider push-out, light/heavy
  combo (3-hit chain windows), hold-block (frontal 70°, perfect-parry first 150 ms), abilities 1-4
  cast, lock-on (Q toggles nearest enemy ≤ 25 m, camera bias), interact raycast → INTERACT_FOCUS,
  footstep SFX by biome, camera: shoulder offset, collision (sphere-cast pull-in), mouse sens,
  FOV kick when sprinting, head-bob subtle, water wading slow + splash. Swim? No — water blocks at
  waist depth (pushback at y < -0.4 wade limit).
- **particles** pooled CPU-billboard system (THREE.Points groups per texture): presets
  `blood, spark, slashArc, fireball, fireTrail, frostBurst, shadowMist, heal, levelup, embers,
  smoke, leaves, rainSplash, dust, soulWisp, torchFlame, lightningFlash, bossAura`.
  API: `spawn(preset, pos, opts)`, ambient emitters (torch registration), max ~6k particles.
- **postfx** EffectComposer: RenderPass → GTAO (high/ultra only) → UnrealBloom (subtle,
  threshold .82) → color grade ShaderPass (lift/gamma/gain per time-of-day + damage vignette +
  film grain + corner vignette) → FXAA → OutputPass. API: `flashDamage()`, `setGrade(mood)`,
  quality switches. Death = desaturate slow.
- **audio** WebAudio, all procedural: SFX synth bank (see EVT SFX names in your spec: swings,
  impacts by material, footsteps grass/dirt/stone/wood/water, UI ticks, quest stingers, ambient
  one-shots crow/owl/thunder), 3D panner for positional ones; ambient beds layered by biome+hour+
  weather (wind base, birds day, crickets night, rain layer, marsh bubbles, dungeon drone); music:
  generative dark-fantasy system (aeolian/dorian pads, slow arps, low strings via detuned saws +
  lowpass, sparse bell motifs; mood crossfade matrix per MUSIC_MOOD; combat adds percussion +
  tremolo layer; boss adds choir-ish formant pad). Buses: master/music/sfx with settings volumes.
  Must `resume()` AudioContext on first user gesture.
- **enemy** data-driven AI FSM per §4: states idle/patrol/investigate/chase/strafe/attack/
  recover/flee/dead; perception (range + 120° FOV + hearing on player SFX near), leashing to
  spawn, pack flanking (wolves claim attack slots around target), archer kite + min range, caster
  projectiles + teleport blink, wraith phase-shift (translucent, immune windows, night-only spawns
  surface), boss scripts: BanditChief (phase 2 at 50%: war cry, adds), BogTyrant (marsh miniboss),
  HollowKing 3 phases (sword → summons wraiths → ember storm + desperation). Telegraphs: windup
  color pulse + audio cue ≥ 450 ms before hit. Health bars via hud. Hit reactions, knockback.
- **spawner** reads WORLD.spawners: maintains population per zone when player within 180 m,
  respawn timers, despawn > 260 m, night-only sets (wraiths on roads), level from zone range.
- **combat** central damage resolution: `meleeStrike({source, origin, dirY, range, arcDeg, damage,
  type, knockback, status})` queries entities, friendly-fire off, LOS check, applies armor/block/
  crit math from BALANCE, i-frames respect, emits DAMAGE_DEALT/BLOCKED, hit-stop + shake on player
  hits, status effects engine (bleed/burn/chill/stun/poison ticks), threat memory for AI.
  `applyDamage(target, info)` shared by projectiles/abilities.
- **abilities** executes data/skills.js ABILITIES: validates cost/cooldown/GCD, anim trigger,
  then effect by kind (meleeArc/projectile/selfBuff/groundAoe/dash/summon?); cooldown state for
  hud; scaling via progression derived stats.
- **projectiles** pooled: arrow (gravity arc), firebolt (light + trail), shadowbolt, frostShard
  (slow), rock (boss). Spawn/step/collide vs terrain/entities/colliders, max 64 live.
- **quests** engine: start/advance/complete from declarative data (§8), objective listeners
  (kill via ENTITY_DIED, collect via inventory count polling on ITEM_PICKED, talk via
  DIALOGUE_TALKED, goto via PLAYER_MOVED region test, use via POI_USED), marker provider for
  hud/map (`activeMarkers() -> [{x, z, kind, questId}]`), rewards via inventory/progression,
  autosave trigger.
- **dialogue** engine: startRules cond eval (§8 conds), node traversal, action execution
  (startQuest, advanceQuest(questId, toStage?), completeStage, setFlag, giveItem, takeItem,
  giveGold, takeGold, openShop, end, teleport?), camera: dialogue framing handled by player module
  listening to DIALOGUE_STARTED (look at npc).
- **inventory** model + ops: addItem (stack, 40-slot cap, overflow → NOTIFY warning + drop),
  removeItem, hasItem, count, useItem (consumable effects via BALANCE), equip/unequip (slot
  validation, stat recompute, ITEM_EQUIPPED for visuals), gold ops, sellValue (×0.4).
- **progression** XP/levels (BALANCE curve), attr points (2/level) + skill points (1/level),
  `recompute()` derived stats from attrs+equipment+skills (formulas in BALANCE), skill tree
  rank-up validation (prereqs), ability unlock → auto-equip first empty slot.
- **loot** tables from data (enemy drops + chest contents + affix rolls: prefix/suffix add small
  stats), spawns loot-bag prop (glowing tier color), interact → LOOT_OPENED modal-less auto-pickup,
  chests one-time via flags.
- **ui/** all DOM in #ui-root, styled by src/ui/styles.css (dark parchment/ember theme, CSS vars
  in index.html). hud: bars (hp/stamina/mana smooth), ability bar w/ radial cooldowns, minimap
  (canvas, rotates? no — north-up, player arrow), quest tracker, toasts, damage numbers (world→
  screen projection), boss bar, region banner, interact prompt, crosshair dot + lockon marker,
  low-hp pulse. menus: title (logo + New/Continue/Settings/Credits over live scenic backdrop),
  pause, settings (sliders/toggles incl. keybind list display, quality), death screen, credits
  roll. charCreate: name input + 3 class cards (stat preview, starting kit) + confirm → spawn.
  inventoryUI: 40-slot grid + paper-doll + stats panel + tooltips + context (use/equip/drop) +
  gold. icons.js: procedural canvas icons per item (shape painter per `icon.base`, tier border).
  questUI: journal list + stage checkmarks + lore text. mapUI: full-screen canvas map rendered
  from terrain.getHeight/getBiome at low res once (cache), region labels, markers, player, fast
  travel to unlocked shrines (click → confirm). skillsUI: 3-column tree, node states, rank pips,
  tooltips, spend points. shopUI: merchant inventory grid + buy/sell tabs + prices.
- **npc** wander/home behavior, day/night schedule (inn at night), face player in dialogue,
  nameplate sprite ≤ 12 m, interactable registration.

## 8. Data schemas (content agents implement; engines consume)

All data files export plain frozen objects/arrays. No functions. Conditions and actions are
declarative tags interpreted by engines.

### data/worldLayout.js
```js
export const WORLD = {
  size: 1600, seed: 20260611,
  regions: [ {id:'village', name:'Emberhollow', center:[0,0], radius:150, biome:'meadow',
              discoverXP:40, ambience:'village'}, ... /* §3 table EXACTLY */ ],
  roads: [ {id:'rd_west', pts:[[0,8],[-120,-30],[-260,-120],[-430,-220]], width:5}, ... ],
  // POI types structures.js implements:
  // house, inn, forge, chapel, stall, well, wall, gate, towerRuin, keepGate, keepHall, bridge,
  // shrine, graveyard, camp_bandit, camp_cult, mill, dock, hut_marsh, monolith, cryptGate,
  // arena_crypt, chest, lamppost, signpost
  pois: [ {id:'poi_inn', type:'inn', pos:[18,26], rotY:1.6, name:'The Ember Hearth',
           region:'village'},
          {id:'poi_shrine_village', type:'shrine', pos:[-30,40], rotY:0, name:'Hearth Shrine',
           unlocked:true}, ,
          {id:'chest_thorn_1', type:'chest', pos:[-388,-301], lootTier:'fine', flag:'chest_th1'},
          ... ],
  spawners: [ {id:'sp_wolves_w', enemyType:'wolf', pos:[-240,-130], radius:60, count:4,
               levelRange:[1,3], respawnSec:75, nightOnly:false}, ... ],
}
```

### data/items.js
```js
export const ITEMS = {
  itm_sword_worn: { id:'itm_sword_worn', name:'Worn Longsword', slot:'weapon', wtype:'sword',
    tier:'common', dmg:12, speed:1.0, scaling:'str', value:18, icon:{base:'sword', hue:210},
    desc:'Nicked and oiled a hundred times.' },
  itm_helm_iron: { slot:'head', armor:6, tier:'fine', value:40, icon:{base:'helm'}, ... },
  itm_potion_hp_s: { slot:'consumable', use:{heal:45}, stack:10, value:14,
    icon:{base:'potion', hue:0}, ... },
  itm_emberbloom: { slot:'material', quest:true, ... },
  // tiers: common(grey) fine(green) rare(blue) epic(purple) legendary(orange) — tint via BALANCE.tierColor
  // wtype: sword|axe|greatsword|dagger|bow|staff  (greatsword/bow/staff change anim+range/projectile)
}
```

### data/enemies.js
```js
export const ENEMIES = {
  wolf: { id:'wolf', name:'Grey Wolf', body:'wolf', level:2, hp:46, dmg:9, speed:5.2,
    aggro:18, attackRange:1.7, attackCd:1.6, xp:26, behavior:'pack',
    palette:{fur:0x5a554c}, loot:'lt_wolf', sounds:{aggro:'growl', die:'whineDie'} },
  banditChief: { boss:true, bossName:'Roderic the Red', phases:[{at:1.0},{at:0.5, addSpawn:...}], ... },
  hollowKing: { boss:true, finalBoss:true, phases:[...3 phases...], arena:'crypt', ... }
}
```

### data/quests.js / data/dialogues.js / data/skills.js / data/npcs.js / data/classes.js / data/balance.js / data/lore.js
(Schemas as described — see content workflow prompts. Conditions:
`{flag, notFlag, questAt:[qid,stage], questActive, questDone, level, hasItem:[id,count], clazz}`.
Actions: `{type:'startQuest'|'advanceQuest'|'setFlag'|'giveItem'|'takeItem'|'giveGold'|'takeGold'|
'openShop'|'end'|'heal', ...params}`.)

## 9. Visual style bible (BINDING for all mesh/material/light work)

The look: **painterly low-poly realism** — simple geometry, sophisticated atmosphere. Quality
comes from lighting, fog, color harmony, silhouettes, and motion, not poly count.

- Palette: desaturated moss greens `#4d5a35`, slate `#5c6358`, earth browns `#6e5a40`,
  cold stone `#7a7d80`, parchment `#d8cdb4`, ember accents `#d97a2b`/`#c8a24a`, night blues
  `#1c2638`, blood `#8c1f1f`. NOTHING fully saturated; mix toward grey.
- Materials: `roughness ≥ 0.8` for organic/stone/wood; metal `roughness .35, metalness .85`
  only on blades/trim. `flatShading: true` is the default aesthetic for rocks/structures/characters.
  Per-instance color jitter ±6% lightness so repeats never read as clones.
- Every placed object sits ~2-6 cm INTO the ground and gets random rotY + tilt ≤ 2.5°.
  Nothing floats. Scale jitter 0.85–1.25.
- Fog ALWAYS on (FogExp2), density per biome/hour (marsh 2.2×, crypt 3×, clear noon 0.8×) —
  fog color must equal horizon sky color (sky module provides `getFogColor()`).
- One sun shadow (2048/4096 by quality) following player within 90 m bounds; everything casts.
- Character proportions: ~7 heads tall, chunky hands/forearms (reads at distance), big
  silhouette items (hoods, pauldrons, weapon scale ×1.15).
- Emissives: torch flames, forge, magic, eyes of undead, ember particles — these are the color
  accents that sell night scenes. Bloom catches them (emissiveIntensity ≥ 2).
- Animation: 12-24 keyframe poses/sec feel, ease-in-out, anticipation on attacks (windup back,
  fast strike), follow-through. Idle has breath sway. NOTHING static: trees sway, grass waves,
  cloaks flutter, water moves, particles drift.
- Composition targets (used in screenshot reviews): readable depth layers (lit subject /
  mid fog / faded horizon), warm-vs-cool contrast (ember lights vs blue dusk), god-light at dawn.

## 10. Performance budget (hard limits)

- 60 fps target on Apple Silicon integrated GPU at 'high'. Draw calls < 350, triangles < 1.2 M.
- All vegetation/rocks/props: InstancedMesh. Structures: merged geometry per POI
  (BufferGeometryUtils.mergeGeometries) — ≤ 3 draw calls per building.
- Point lights: ≤ 10 active (pool by distance, torches swap to emissive-only beyond 40 m).
- Grass within 45 m only. Entities: ≤ 45 active. Particles ≤ 6k. No per-frame allocations in
  update loops (reuse Vector3 temps — module-scope `const _v = new THREE.Vector3()`).
- UI: no innerHTML rebuilds per frame; mutate textContent/style only on change; minimap redraw
  ≤ 10 Hz; damage numbers pooled DOM nodes.
- terrain.getHeight must be < 0.01 ms (pure math, no raycast).

## 11. Boot order (main.js)

utils/state/events → engine → input → audio → data load → terrain → sky → water → weather →
vegetation → structures → particles → postfx → factories (characterMesh, creatureMesh) → player →
combat → abilities → projectiles → progression → inventory → loot → quests → dialogue → npc →
enemy/spawner → ui (styles, hud, menus, charCreate, dialogueUI, inventoryUI, questUI, mapUI,
skillsUI, shopUI) → GAME_READY → TITLE mode.

Boot must complete < 4 s; heavy generation (terrain chunks, vegetation scatter) reports progress
to the boot screen via `Game.bootProgress(pct, label)` and yields to the event loop between
chunks (`await new Promise(r=>setTimeout(r))`) so the boot bar animates.

## 12. Definition of done (whole game)

Title → char create → spawn in Emberhollow → full main questline (3 acts, ends defeating the
Hollow King, credits) + ≥ 7 side quests; ≥ 10 enemy types + 3 bosses; ≥ 10 dialogue NPCs +
2 merchants; skill tree 3×6; ≥ 60 items; day/night/weather; save/load 3 slots + autosave;
death/respawn at shrines; fast travel; full UI suite; generative audio; 60 fps high preset;
zero console errors.
