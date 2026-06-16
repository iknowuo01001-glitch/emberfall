# Publishing Emberfall on itch.io

itch.io is the best place to reach people who play browser games — a real game page with
screenshots, a rating, comments, and a big "Run game" button. Here's everything you need.

## Step by step

1. Make an account at **https://itch.io** (free), then go to **Dashboard → Create new project**.
2. **Kind of project:** choose **HTML**.
3. **Upload:** drag in **`emberfall-web.zip`** (build it with `bash tools/package.sh`). Tick the
   **“This file will be played in the browser”** checkbox that appears.
4. **Embed options:**
   - Viewport dimensions: **1280 × 720** (or tick *Fullscreen button* and *Mobile friendly: off*).
   - Tick **“Click to launch in fullscreen”** — Emberfall uses pointer lock, which works best
     fullscreen.
5. Fill in the text fields with the copy below. Upload the screenshots from `docs/media/` as the
   cover image and gallery (use `greyspine.jpg` as the cover).
6. Set **Pricing** to *No payments* (or “name your own price” if you like), set **Visibility** to
   **Public**, and **Save & view page**.

> The zip is fully self-contained (it vendors three.js), so itch serves it with no extra setup.

---

## Ready-to-paste copy

**Title:** `Emberfall`

**Short tagline / subtitle:**
> A dark-fantasy action RPG in your browser. Keep a small flame.

**Genre / tags:**
`action-rpg`, `dark-fantasy`, `third-person`, `open-world`, `singleplayer`, `webgl`, `threejs`,
`fantasy`, `rpg`, `atmospheric`

**Description (paste into the page body):**

> The flame went out three weeks ago.
>
> A generation ago the Order of the Ember burned themselves out to seal **Morvane, the Hollow
> King**, beneath the crypt — their seal a living flame kept in the chapel of Emberhollow. Now that
> flame has died, and the Blight is creeping out of the old keep: crops grey, wolves turn strange,
> the dead grow restless, and a mist moves through the valleys that remembers the voices of the
> lost.
>
> You arrive with the first frost. Elder Maren offers you bread and a bed. The chores will become
> rescues. The rescues will become a war for the dawn.
>
> **Emberfall** is a fully-rendered, real-time action RPG that runs entirely in your browser —
> no install, nothing to download.
>
> - ⚔️ **Real-time combat** — light & heavy combos, dodge rolls, hold-to-block with perfect-parry
>   staggers, lock-on, fire and frost. 15 enemy types and 4 bosses, ending in a three-phase duel
>   with the Hollow King.
> - 🗺️ **A seamless open world** — a village, a dark forest, a drowned marsh, a lake, jagged
>   highlands, a ruined keep, and a crypt. Real day/night and weather.
> - 🛡️ **Build your wanderer** — Knight, Ranger, or Mage; an 18-node skill tree, attributes, and
>   70+ items across five tiers.
> - 📜 **A real story** — a three-act main quest, eight side quests, and a village full of people
>   with their own troubles, all in branching dialogue.
> - 🎵 Generative dark-fantasy music and fully procedural sound. Three save slots + autosave.
>
> **Controls:** WASD move · Shift sprint · Space dodge · Left-click attack (hold = heavy) ·
> Right-click block/parry · 1–4 abilities · Q lock-on · E interact · R heal · I/M/J/K menus ·
> Esc pause. Best on desktop with a mouse — click the game to capture the cursor.
>
> Built with Three.js. Carry the flame — the dawn is waiting.

**Cover image:** `docs/media/greyspine.jpg`
**Screenshots:** `docs/media/combat.jpg`, `docs/media/hero-village.jpg`, `docs/media/thornwood.jpg`

---

A full **player's manual** ships in the repo at `docs/EMBERFALL_Manual.pdf` if you want to attach
it as a downloadable bonus.
