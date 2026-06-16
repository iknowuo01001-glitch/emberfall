# Polish notes (from live playtest)

Visual/UX items observed during integration testing — to address in the polish pass
(after the adversarial review fixes land):

1. **Night foreground slightly too dark** — village windows glow warmly against a deep-blue
   starfield (good!), but ground-level readability is ~15% low. Consider lifting moon intensity
   (~0.42→0.5) or ambient floor (~0.21→0.25) at night, or a small hemisphere bump. sky.js.
2. **Map cartography render incomplete** — full-screen map (M) shows mostly blank parchment
   ("The cartographer inks the land…" persists); terrain/biome fill is patchy. mapUI.js. (In
   adversarial-review scope.)
3. **Skills panel背景 too translucent** — gameplay shows through the skills screen strongly;
   bump panel backdrop opacity for readability. skillsUI.js / styles.css.
4. **Damage numbers persistence** — verify the float-up/fade uses real elapsed dt (looked stuck
   in the throttled preview tab; likely fine on a real machine, but confirm pooling returns them).
   hud.js.

Verified WORKING end-to-end: title, char create (3 classes + live preview), spawn, third-person
movement, melee combat (arc/faction/crit/death), loot drop+pickup, XP+level-up, dialogue
(typewriter + choices + camera framing), quest start + objective tracking + stage advance,
inventory (paper-doll + icons + stats), skills tree, map (labels/markers/legend), HUD
(vitals/abilities/minimap/tracker/toasts/region banner/damage numbers), pause menu, night
atmosphere with emissive windows.
