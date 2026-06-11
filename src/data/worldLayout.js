// data/worldLayout.js — static world definition: regions, roads, POIs, spawners (owner: worldLayout content agent)
// Pure data. No imports, no functions. Coordinates in meters, world 1600x1600 centered at origin,
// north = -Z. Region centers/radii mirror ARCHITECTURE.md §3 exactly — do not move them.

export const WORLD = Object.freeze({
  size: 1600,
  seed: 20260611,

  // ---------------------------------------------------------------- regions
  // 'meadows' is the catch-all countryside: default:true, listed LAST with a
  // radius that covers the whole map so first-match region scans always resolve.
  regions: [
    { id: 'village',   name: 'Emberhollow',          center: [0, 0],        radius: 150,  biome: 'meadow',     discoverXP: 40,  ambience: 'village' },
    { id: 'thornwood', name: 'Thornwood Forest',     center: [-460, -240],  radius: 340,  biome: 'darkforest', discoverXP: 60,  ambience: 'forest' },
    { id: 'lake',      name: 'Lake Veyl',            center: [430, 80],     radius: 250,  biome: 'lake',       discoverXP: 50,  ambience: 'lake' },
    { id: 'mirefen',   name: 'The Mirefen',          center: [390, -470],   radius: 310,  biome: 'marsh',      discoverXP: 80,  ambience: 'marsh' },
    { id: 'greyspine', name: 'Greyspine Highlands',  center: [-300, 510],   radius: 380,  biome: 'highlands',  discoverXP: 80,  ambience: 'highlands' },
    { id: 'keep',      name: 'Vael Moran',           center: [-560, -570],  radius: 190,  biome: 'ruins',      discoverXP: 100, ambience: 'ruins' },
    { id: 'crypt',     name: 'The Hollow Crypt',     center: [660, 660],    radius: 130,  biome: 'crypt',      discoverXP: 120, ambience: 'crypt' },
    { id: 'meadows',   name: 'Amber Meadows',        center: [0, 0],        radius: 1200, biome: 'meadow',     discoverXP: 25,  ambience: 'meadow', default: true },
  ],

  // ------------------------------------------------------------------ roads
  // Width 5, gentle Catmull-friendly polylines. All village roads start at the
  // square (well at [0,0]). The mirefen road crosses the lake outflow stream at
  // the bridge [240,-40]; no road enters the lake basin proper.
  roads: [
    { id: 'rd_west',  pts: [[0, 8], [-60, -6], [-120, -30], [-200, -72], [-260, -120], [-350, -170], [-430, -220]], width: 5 },
    { id: 'rd_east',  pts: [[4, 6], [80, 30], [150, 42], [220, 50], [290, 46]], width: 5 },
    { id: 'rd_mire',  pts: [[6, 0], [90, -8], [165, -22], [240, -40], [268, -47], [300, -120], [335, -235], [390, -455]], width: 5 },
    { id: 'rd_south', pts: [[0, 14], [-30, 100], [-80, 200], [-150, 300], [-200, 380], [-260, 440], [-300, 490]], width: 5 },
    { id: 'rd_keep',  pts: [[-430, -220], [-455, -295], [-478, -370], [-508, -448], [-540, -518]], width: 5, name: 'Processional Road' },
    { id: 'rd_grave', pts: [[8, 14], [40, 40], [62, 72], [88, 98]], width: 5 },
  ],

  // ------------------------------------------------------------------- POIs
  pois: [
    // ---- Emberhollow village (square at the well, lanes radiating to the roads)
    { id: 'poi_inn',     type: 'inn',    pos: [18, 26],   rotY: 1.6,  name: 'The Ember Hearth',        region: 'village' },
    { id: 'poi_forge',   type: 'forge',  pos: [-26, 22],  rotY: 2.3,  name: "Brann's Forge",           region: 'village' },
    { id: 'poi_chapel',  type: 'chapel', pos: [-44, 52],  rotY: 2.4,  name: 'Chapel of the Emberheart', region: 'village', elevated: true },
    { id: 'poi_well',    type: 'well',   pos: [0, 0],     rotY: 0,    name: 'Village Well',            region: 'village' },
    { id: 'poi_house_1', type: 'house',  pos: [30, -12],  rotY: -1.2, region: 'village' },
    { id: 'poi_house_2', type: 'house',  pos: [-32, -18], rotY: 1.1,  region: 'village' },
    { id: 'poi_house_3', type: 'house',  pos: [46, 38],   rotY: 3.1,  region: 'village' },
    { id: 'poi_house_4', type: 'house',  pos: [-38, 84],  rotY: 1.5,  region: 'village' },
    { id: 'poi_house_5', type: 'house',  pos: [34, -40],  rotY: -0.7, region: 'village' },
    { id: 'poi_house_6', type: 'house',  pos: [58, 8],    rotY: -2.9, region: 'village', variant: 'barn' },
    { id: 'poi_stall_1', type: 'stall',  pos: [-14, 12],  rotY: 2.3,  region: 'village' },
    { id: 'poi_stall_2', type: 'stall',  pos: [14, -6],   rotY: -1.2, region: 'village' },
    { id: 'poi_stall_3', type: 'stall',  pos: [-8, -14],  rotY: 0.5,  region: 'village' },
    { id: 'poi_mill',    type: 'mill',   pos: [-80, -26], rotY: 3.1,  name: 'Old Mill',                region: 'village' },
    { id: 'poi_lamp_1',  type: 'lamppost', pos: [6, 14],    rotY: 0.3,  region: 'village' },
    { id: 'poi_lamp_2',  type: 'lamppost', pos: [-14, -4],  rotY: 1.8,  region: 'village' },
    { id: 'poi_lamp_3',  type: 'lamppost', pos: [20, -16],  rotY: -0.9, region: 'village' },
    { id: 'poi_lamp_4',  type: 'lamppost', pos: [36, 22],   rotY: 2.6,  region: 'village' },
    { id: 'poi_lamp_5',  type: 'lamppost', pos: [70, 32],   rotY: -2.2, region: 'village' },
    { id: 'poi_lamp_6',  type: 'lamppost', pos: [-38, 4],   rotY: 0.9,  region: 'village' },
    { id: 'poi_lamp_7',  type: 'lamppost', pos: [-8, 60],   rotY: -1.5, region: 'village' },
    { id: 'poi_lamp_8',  type: 'lamppost', pos: [-16, 32],  rotY: 2.1,  region: 'village' },
    { id: 'poi_sign_west',  type: 'signpost', pos: [-96, -15], rotY: -0.4, name: 'To Thornwood',     region: 'village' },
    { id: 'poi_sign_east',  type: 'signpost', pos: [92, 37],   rotY: -1.7, name: 'To Lake Veyl',     region: 'village' },
    { id: 'poi_sign_ne',    type: 'signpost', pos: [100, -15], rotY: 1.5,  name: 'To the Mirefen',   region: 'village' },
    { id: 'poi_sign_south', type: 'signpost', pos: [-28, 108], rotY: 1.4,  name: 'To the Greyspine', region: 'village' },
    { id: 'poi_graveyard', type: 'graveyard', pos: [92, 104], rotY: -2.5, name: 'Emberhollow Graveyard', region: 'village' },
    { id: 'poi_shrine_village', type: 'shrine', pos: [-30, 40], rotY: 0, name: 'Hearth Shrine', region: 'village', unlocked: true },
    { id: 'chest_vil_1', type: 'chest', pos: [-82, -34], rotY: 0.4,  region: 'village', lootTier: 'common', flag: 'fl_chest_vil1' },
    { id: 'chest_vil_2', type: 'chest', pos: [64, 15],   rotY: -1.2, region: 'village', lootTier: 'fine',   flag: 'fl_chest_vil2' },

    // ---- Thornwood Forest (act 1)
    { id: 'poi_shrine_thorn',  type: 'shrine',      pos: [-478, -162], rotY: 0.8,  name: 'Thornwood Shrine',     region: 'thornwood', unlocked: false },
    { id: 'poi_shrine_warden', type: 'monolith',    pos: [-560, -300], rotY: 1.6,  name: "Warden's Monolith",    region: 'thornwood' },
    { id: 'poi_camp_hunter',   type: 'camp_bandit', pos: [-300, -160], rotY: 2.0,  name: "Kell's Camp",          region: 'thornwood', variant: 'hunter' },
    { id: 'poi_camp_bandit_1', type: 'camp_bandit', pos: [-420, -90],  rotY: -0.8, name: 'Thornwood Bandit Camp', region: 'thornwood' },
    { id: 'chest_thorn_1', type: 'chest', pos: [-388, -301], rotY: 0.9,  region: 'thornwood', lootTier: 'fine', flag: 'fl_chest_th1' },
    { id: 'chest_thorn_2', type: 'chest', pos: [-540, -210], rotY: -2.1, region: 'thornwood', lootTier: 'fine', flag: 'fl_chest_th2' },
    { id: 'chest_thorn_3', type: 'chest', pos: [-590, -330], rotY: 1.7,  region: 'thornwood', lootTier: 'rare', flag: 'fl_chest_th3' },
    { id: 'poi_tower_thorn', type: 'towerRuin', pos: [-520, -180], rotY: 0.7, name: 'Thornwood Watchtower', region: 'thornwood' },

    // ---- Lake Veyl
    { id: 'poi_dock_lake',   type: 'dock',      pos: [320, 60],  rotY: 1.4,  name: 'Veyl Dock',       region: 'lake' },
    { id: 'poi_hut_lake',    type: 'hut_marsh', pos: [300, 170], rotY: 2.2,  name: "Fisher's Hut",    region: 'lake', variant: 'lake' },
    { id: 'poi_bridge_lake', type: 'bridge',    pos: [240, -40], rotY: 1.8,  name: 'Outflow Bridge',  region: 'lake' },
    { id: 'chest_lake_1',    type: 'chest',     pos: [560, 140], rotY: -2.0, region: 'lake', lootTier: 'rare', flag: 'fl_chest_lk1' },
    { id: 'poi_shrine_lake', type: 'shrine',    pos: [300, 30],  rotY: 1.2,  name: 'Lakeshore Shrine', region: 'lake', unlocked: false },

    // ---- The Mirefen (act 2) — Saltreed, the drowned hamlet, clusters near [420,-500]
    { id: 'poi_hut_marsh_1', type: 'hut_marsh', pos: [408, -486], rotY: 0.7,  region: 'mirefen', ruined: true },
    { id: 'poi_hut_marsh_2', type: 'hut_marsh', pos: [434, -492], rotY: -2.3, region: 'mirefen', ruined: true },
    { id: 'poi_hut_marsh_3', type: 'hut_marsh', pos: [418, -516], rotY: 1.9,  region: 'mirefen', ruined: true },
    { id: 'poi_hut_marsh_4', type: 'hut_marsh', pos: [442, -524], rotY: -0.6, region: 'mirefen', ruined: true },
    { id: 'poi_monolith_mire', type: 'monolith', pos: [350, -420], rotY: 0,   name: 'Drowned Circle', region: 'mirefen', variant: 'circle' },
    { id: 'poi_hut_sella',   type: 'hut_marsh', pos: [300, -380], rotY: 1.6,  name: "Sella's Hut",    region: 'mirefen' },
    { id: 'poi_arena_bog',   type: 'arena_bog', pos: [480, -560], rotY: 0,    name: 'The Sunken Ring', region: 'mirefen', radius: 24 },
    { id: 'poi_shrine_mire', type: 'shrine',    pos: [330, -350], rotY: -0.4, name: 'Mire Shrine',    region: 'mirefen', unlocked: false },
    { id: 'chest_mire_1', type: 'chest', pos: [430, -478], rotY: 2.6,  region: 'mirefen', lootTier: 'fine', flag: 'fl_chest_mr1' },
    { id: 'chest_mire_2', type: 'chest', pos: [342, -432], rotY: -0.8, region: 'mirefen', lootTier: 'rare', flag: 'fl_chest_mr2' },
    { id: 'chest_mire_3', type: 'chest', pos: [502, -574], rotY: 1.3,  region: 'mirefen', lootTier: 'rare', flag: 'fl_chest_mr3' },
    { id: 'poi_lantern_1', type: 'lamppost', pos: [400, -470], rotY: 0.2,  region: 'mirefen', variant: 'lantern' },
    { id: 'poi_lantern_2', type: 'lamppost', pos: [428, -470], rotY: 1.1,  region: 'mirefen', variant: 'lantern' },
    { id: 'poi_lantern_3', type: 'lamppost', pos: [450, -505], rotY: -0.7, region: 'mirefen', variant: 'lantern' },
    { id: 'poi_lantern_4', type: 'lamppost', pos: [430, -540], rotY: 2.4,  region: 'mirefen', variant: 'lantern' },
    { id: 'poi_lantern_5', type: 'lamppost', pos: [400, -528], rotY: -1.8, region: 'mirefen', variant: 'lantern' },

    // ---- Greyspine Highlands (act 2)
    { id: 'poi_forge_olda',     type: 'forge',       pos: [-260, 460], rotY: -0.9, name: "Olda's Hearth",     region: 'greyspine', variant: 'hermitage' },
    { id: 'poi_ruin_monastery', type: 'keepHall',    pos: [-380, 560], rotY: 2.1,  name: 'Ruined Monastery',  region: 'greyspine', variant: 'monastery', arenaRadius: 22 },
    { id: 'poi_tower_grey',     type: 'towerRuin',   pos: [-180, 420], rotY: -0.9, name: 'Greyspine Watchtower', region: 'greyspine' },
    { id: 'poi_shrine_grey',    type: 'shrine',      pos: [-300, 430], rotY: 2.0,  name: 'Highland Shrine',   region: 'greyspine', unlocked: false },
    { id: 'poi_ore_1',          type: 'ore',         pos: [-420, 470], rotY: 0.3,  name: 'Cold Iron Vein',    region: 'greyspine' },
    { id: 'chest_grey_1', type: 'chest', pos: [-158, 572], rotY: -2.7, region: 'greyspine', lootTier: 'rare', flag: 'fl_chest_gr1' },
    { id: 'chest_grey_2', type: 'chest', pos: [-392, 576], rotY: 0.6,  region: 'greyspine', lootTier: 'epic', flag: 'fl_chest_gr2' },
    { id: 'poi_camp_bandit_2',  type: 'camp_bandit', pos: [-150, 560], rotY: 0.9,  name: 'Highland Bandit Camp', region: 'greyspine' },

    // ---- Vael Moran, the ruined keep (act 3). Broken curtain boxes ~r120 around
    // [-560,-570]; the southeast corner is a collapsed gap where the road enters.
    { id: 'poi_keep_gate',   type: 'keepGate', pos: [-540, -520], rotY: 0.42,  name: 'Gates of Vael Moran', region: 'keep' },
    { id: 'poi_wall_keep_1', type: 'wall',     pos: [-560, -690], rotY: 0,     region: 'keep', len: 100 },
    { id: 'poi_wall_keep_2', type: 'wall',     pos: [-680, -570], rotY: 1.57,  region: 'keep', len: 100 },
    { id: 'poi_wall_keep_3', type: 'wall',     pos: [-575, -452], rotY: 3.14,  region: 'keep', len: 95 },
    { id: 'poi_wall_keep_4', type: 'wall',     pos: [-442, -580], rotY: -1.57, region: 'keep', len: 95 },
    { id: 'poi_keep_hall',   type: 'keepHall', pos: [-580, -600], rotY: 0.5,   name: 'Great Hall', region: 'keep' },
    { id: 'poi_tower_keep_1', type: 'towerRuin', pos: [-665, -665], rotY: 0.3,  region: 'keep' },
    { id: 'poi_tower_keep_2', type: 'towerRuin', pos: [-460, -660], rotY: -2.4, region: 'keep' },
    { id: 'poi_camp_cult',   type: 'camp_cult', pos: [-520, -560], rotY: 0.7,  name: 'Choir Camp', region: 'keep' },
    { id: 'poi_shrine_keep', type: 'shrine',    pos: [-510, -500], rotY: 0.4,  name: 'Gallows Shrine', region: 'keep', unlocked: false },
    { id: 'chest_keep_1',    type: 'chest',     pos: [-590, -612], rotY: 2.2,  region: 'keep', lootTier: 'epic', flag: 'fl_chest_kp1' },
    { id: 'poi_crypt_gate',  type: 'cryptGate', pos: [-600, -620], rotY: 0.7,  name: 'The Hollow Stair', region: 'keep', teleportTo: [660, 640] },

    // ---- Hollow Crypt vale (finale) — sunken bowl, mausoleums ring the arena
    { id: 'poi_arena_crypt',  type: 'arena_crypt', pos: [660, 680], rotY: -2.9, name: 'The Hollow Throne', region: 'crypt', radius: 28 },
    { id: 'poi_mausoleum_1',  type: 'mausoleum',   pos: [702, 696], rotY: -1.9, region: 'crypt' },
    { id: 'poi_mausoleum_2',  type: 'mausoleum',   pos: [688, 724], rotY: -2.6, region: 'crypt' },
    { id: 'poi_mausoleum_3',  type: 'mausoleum',   pos: [650, 730], rotY: 2.9,  region: 'crypt' },
    { id: 'poi_mausoleum_4',  type: 'mausoleum',   pos: [614, 700], rotY: 2.0,  region: 'crypt' },
    { id: 'poi_mausoleum_5',  type: 'mausoleum',   pos: [612, 656], rotY: 1.1,  region: 'crypt' },
    { id: 'poi_mausoleum_6',  type: 'mausoleum',   pos: [700, 652], rotY: -1.0, region: 'crypt' },
    { id: 'poi_crypt_exit',   type: 'cryptGate',   pos: [640, 580], rotY: 0.2,  name: 'The Hollow Stair', region: 'crypt', teleportTo: [-600, -600] },
    { id: 'chest_crypt_1',    type: 'chest',       pos: [668, 722], rotY: -2.9, region: 'crypt', lootTier: 'legendary', flag: 'fl_chest_cr1' },
  ],

  // --------------------------------------------------------------- spawners
  // enemyType ids match data/enemies.js exactly. Bosses: count 1, respawnSec
  // 999999, fixed level, positioned on their arena POI.
  spawners: [
    // wolves — west road + thornwood edges (act 1)
    { id: 'sp_wolves_w',       enemyType: 'wolf', pos: [-240, -130], radius: 60, count: 4, levelRange: [1, 3], respawnSec: 75,  nightOnly: false },
    { id: 'sp_wolves_thorn_e', enemyType: 'wolf', pos: [-300, -90],  radius: 55, count: 4, levelRange: [1, 3], respawnSec: 75,  nightOnly: false },
    { id: 'sp_wolves_thorn_s', enemyType: 'wolf', pos: [-380, -20],  radius: 60, count: 3, levelRange: [2, 3], respawnSec: 80,  nightOnly: false },
    // boars — east meadows (neutral until provoked)
    { id: 'sp_boar_east', enemyType: 'boar', pos: [150, 120], radius: 70, count: 3, levelRange: [1, 2], respawnSec: 90, nightOnly: false },
    { id: 'sp_boar_ne',   enemyType: 'boar', pos: [120, -90], radius: 60, count: 3, levelRange: [1, 3], respawnSec: 90, nightOnly: false },
    // bandits — thornwood camp (act 1 levels)
    { id: 'sp_bandit_thorn',        enemyType: 'bandit',       pos: [-420, -90], radius: 25, count: 3, levelRange: [2, 4], respawnSec: 120, nightOnly: false },
    { id: 'sp_bandit_thorn_archer', enemyType: 'banditArcher', pos: [-420, -90], radius: 25, count: 2, levelRange: [2, 4], respawnSec: 120, nightOnly: false },
    { id: 'sp_bandit_thorn_brute',  enemyType: 'banditBrute',  pos: [-424, -96], radius: 20, count: 1, levelRange: [3, 4], respawnSec: 150, nightOnly: false },
    // bandits — greyspine camp (act 2 levels)
    { id: 'sp_bandit_grey',        enemyType: 'bandit',       pos: [-150, 560], radius: 25, count: 3, levelRange: [6, 8], respawnSec: 120, nightOnly: false },
    { id: 'sp_bandit_grey_archer', enemyType: 'banditArcher', pos: [-150, 560], radius: 25, count: 2, levelRange: [6, 8], respawnSec: 120, nightOnly: false },
    { id: 'sp_bandit_grey_brute',  enemyType: 'banditBrute',  pos: [-144, 566], radius: 20, count: 2, levelRange: [7, 8], respawnSec: 150, nightOnly: false },
    // direwolf night pack — deep thornwood
    { id: 'sp_direwolf_thorn', enemyType: 'direwolf', pos: [-500, -130], radius: 70, count: 3, levelRange: [3, 5], respawnSec: 120, nightOnly: true },
    // cultists — keep camp + monastery
    { id: 'sp_cult_keep',              enemyType: 'cultist',        pos: [-520, -560], radius: 30, count: 2, levelRange: [8, 9], respawnSec: 140, nightOnly: false },
    { id: 'sp_cult_keep_acolyte',      enemyType: 'cultistAcolyte', pos: [-516, -554], radius: 30, count: 2, levelRange: [8, 9], respawnSec: 140, nightOnly: false },
    { id: 'sp_cult_monastery',         enemyType: 'cultist',        pos: [-360, 540],  radius: 25, count: 2, levelRange: [6, 8], respawnSec: 140, nightOnly: false },
    { id: 'sp_cult_monastery_acolyte', enemyType: 'cultistAcolyte', pos: [-396, 580],  radius: 25, count: 2, levelRange: [6, 8], respawnSec: 140, nightOnly: false },
    // skeletons — graveyard at night, crypt vale always
    { id: 'sp_skeleton_grave', enemyType: 'skeleton', pos: [92, 104],  radius: 25, count: 3, levelRange: [3, 5],  respawnSec: 100, nightOnly: true },
    { id: 'sp_skeleton_crypt', enemyType: 'skeleton', pos: [608, 640], radius: 35, count: 4, levelRange: [9, 11], respawnSec: 90,  nightOnly: false },
    // wraiths — haunted roads at night, crypt vale always
    { id: 'sp_wraith_road_w', enemyType: 'wraith', pos: [-350, -170], radius: 55, count: 2, levelRange: [5, 7],  respawnSec: 150, nightOnly: true },
    { id: 'sp_wraith_road_s', enemyType: 'wraith', pos: [-150, 300],  radius: 50, count: 2, levelRange: [6, 8],  respawnSec: 150, nightOnly: true },
    { id: 'sp_wraith_crypt',  enemyType: 'wraith', pos: [700, 610],   radius: 40, count: 3, levelRange: [9, 11], respawnSec: 110, nightOnly: false },
    // bog horrors — the Mirefen
    { id: 'sp_bog_1', enemyType: 'bogHorror', pos: [440, -430], radius: 50, count: 3, levelRange: [4, 6], respawnSec: 100, nightOnly: false },
    { id: 'sp_bog_2', enemyType: 'bogHorror', pos: [330, -520], radius: 60, count: 3, levelRange: [4, 6], respawnSec: 100, nightOnly: false },
    { id: 'sp_bog_3', enemyType: 'bogHorror', pos: [520, -630], radius: 55, count: 2, levelRange: [5, 7], respawnSec: 110, nightOnly: false },
    // bosses
    { id: 'sp_boss_warden',      enemyType: 'wardenBeast', pos: [-560, -300], radius: 5, count: 1, levelRange: [4, 4],   respawnSec: 999999, nightOnly: false },
    { id: 'sp_boss_bogtyrant',   enemyType: 'bogTyrant',   pos: [480, -560],  radius: 5, count: 1, levelRange: [7, 7],   respawnSec: 999999, nightOnly: false },
    { id: 'sp_boss_banditchief', enemyType: 'banditChief', pos: [-380, 560],  radius: 5, count: 1, levelRange: [8, 8],   respawnSec: 999999, nightOnly: false },
    { id: 'sp_boss_hollowking',  enemyType: 'hollowKing',  pos: [660, 680],   radius: 3, count: 1, levelRange: [12, 12], respawnSec: 999999, nightOnly: false },
  ],
});

export const REGION_IDS = Object.freeze([
  'village', 'thornwood', 'lake', 'mirefen', 'greyspine', 'keep', 'crypt', 'meadows',
]);
