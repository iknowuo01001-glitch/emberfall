// Integration smoke test: import every module in node, report failures.
// Run: node tools/smoke-imports.mjs
const FILES = [
  'src/core/utils.js', 'src/core/events.js', 'src/core/gameState.js',
  'src/core/engine.js', 'src/core/input.js', 'src/core/saveload.js', 'src/core/audio.js',
  'src/data/worldLayout.js', 'src/data/balance.js', 'src/data/items.js', 'src/data/enemies.js',
  'src/data/npcs.js', 'src/data/quests.js', 'src/data/dialogues.js', 'src/data/skills.js',
  'src/data/classes.js', 'src/data/lore.js',
  'src/world/terrain.js', 'src/world/sky.js', 'src/world/water.js', 'src/world/weather.js',
  'src/world/vegetation.js', 'src/world/structures.js',
  'src/entities/characterMesh.js', 'src/entities/creatureMesh.js', 'src/entities/player.js',
  'src/entities/npc.js', 'src/entities/enemy.js', 'src/entities/spawner.js',
  'src/combat/combat.js', 'src/combat/abilities.js', 'src/combat/projectiles.js',
  'src/systems/quests.js', 'src/systems/dialogue.js', 'src/systems/inventory.js',
  'src/systems/progression.js', 'src/systems/loot.js',
  'src/ui/hud.js', 'src/ui/menus.js', 'src/ui/charCreate.js', 'src/ui/dialogueUI.js',
  'src/ui/inventoryUI.js', 'src/ui/questUI.js', 'src/ui/mapUI.js', 'src/ui/skillsUI.js',
  'src/ui/shopUI.js', 'src/ui/icons.js',
];

import { existsSync } from 'node:fs';
let missing = 0, failed = 0, ok = 0;
for (const f of FILES) {
  if (!existsSync(new URL('../' + f, import.meta.url))) { console.log(`◌ MISSING  ${f}`); missing++; continue; }
  try { await import('../' + f); ok++; console.log(`✓ ok       ${f}`); }
  catch (err) { failed++; console.log(`✖ FAILED   ${f}\n           ${String(err.message).split('\n')[0]}`); }
}
console.log(`\n${ok} ok, ${failed} failed, ${missing} missing of ${FILES.length}`);
process.exit(failed > 0 ? 1 : 0);
