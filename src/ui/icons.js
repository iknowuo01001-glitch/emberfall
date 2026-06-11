// ui/icons.js — procedural canvas icon painter for items and abilities (owner: hud)
// buildIcon(spec, size) -> HTMLCanvasElement. spec is an item icon spec {base, hue} from
// data/items.js, an ability object from data/skills.js (no icon field — a rune glyph is
// derived from its id), or a raw {base:'ability', glyph, hue} spec. Tier borders are drawn
// by the SLOT (.ef-slot[data-tier]), never by the icon itself. Painted masters are cached
// by spec key; every call returns a fresh canvas stamped from the cached master so the same
// icon may live in many DOM places at once.

import { mulberry32 } from '../core/utils.js';

const masters = new Map(); // key -> painted master canvas

const DEFAULT_HUE = {
  sword: 210, dagger: 210, greatsword: 210, axe: 210, bow: 30, staff: 270,
  helm: 215, chest: 215, legs: 215, ring: 46, amulet: 46, potion: 0, herb: 110,
  pelt: 28, ore: 210, key: 46, shard: 200, scroll: 36, crown: 46, lantern: 36,
  stew: 22, sigil: 270, ability: 40, unknown: 40,
};

// ability hue by vfx preset first, then by scaling attribute
const VFX_HUE = {
  fireball: 22, embers: 22, fireTrail: 22, frostBurst: 205, shadowMist: 272,
  heal: 95, levelup: 46, spark: 48, slashArc: 210, dust: 36, soulWisp: 190,
};
const SCALING_HUE = { str: 18, agi: 100, int: 210 };

function hueForAbility(ab) {
  if (ab.vfx != null && VFX_HUE[ab.vfx] != null) return VFX_HUE[ab.vfx];
  if (ab.scaling != null && SCALING_HUE[ab.scaling] != null) return SCALING_HUE[ab.scaling];
  return DEFAULT_HUE.ability;
}

function normalize(spec) {
  if (!spec) return { base: 'unknown', hue: DEFAULT_HUE.unknown, glyph: '' };
  if (typeof spec === 'string') return { base: 'ability', hue: DEFAULT_HUE.ability, glyph: spec };
  if (spec.base) {
    return {
      base: spec.base,
      hue: spec.hue ?? DEFAULT_HUE[spec.base] ?? 40,
      glyph: spec.glyph ?? spec.id ?? '',
    };
  }
  // full ability object from data/skills.js ({id, kind, cooldown, ...} — no icon field)
  if (spec.id && (spec.kind || spec.cooldown != null)) {
    return { base: 'ability', hue: spec.hue ?? hueForAbility(spec), glyph: spec.id };
  }
  // full item object passed instead of its .icon
  if (spec.icon) return normalize(spec.icon);
  return { base: 'unknown', hue: 40, glyph: String(spec.id ?? '') };
}

function strHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

function poly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

function outline(ctx, w = 1.6) {
  ctx.strokeStyle = 'rgba(8,6,4,0.85)';
  ctx.lineWidth = w;
  ctx.stroke();
}

// vertical steel gradient used for plate/blade fills
function steelGrad(ctx, hue, x1, y1, x2, y2) {
  const g = ctx.createLinearGradient(x1, y1, x2, y2);
  g.addColorStop(0, hsl(hue, 24, 62));
  g.addColorStop(0.55, hsl(hue, 22, 46));
  g.addColorStop(1, hsl(hue, 26, 30));
  return g;
}

// ------------------------------------------------------------------ painters
// all painters draw into a 100×100 space; (50,50) is center

function drawBlade(ctx, hue, { scale = 1, angle = -0.32, bladeW = 9, guardW = 26, tipY = -38, gripL = 14 } = {}) {
  ctx.save();
  ctx.translate(50, 51);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  const w = bladeW / 2;
  // blade
  poly(ctx, [[0, tipY], [w, tipY + 10], [w, 6], [-w, 6], [-w, tipY + 10]]);
  const g = ctx.createLinearGradient(-w, 0, w, 0);
  g.addColorStop(0, hsl(hue, 26, 38));
  g.addColorStop(0.5, hsl(hue, 22, 66));
  g.addColorStop(1, hsl(hue, 26, 44));
  ctx.fillStyle = g;
  ctx.fill();
  outline(ctx);
  // fuller + edge glint
  ctx.strokeStyle = hsl(hue, 24, 28, 0.8);
  ctx.lineWidth = 1.5;
  line(ctx, 0, tipY + 11, 0, 2);
  ctx.strokeStyle = hsl(hue, 28, 82, 0.75);
  ctx.lineWidth = 0.9;
  line(ctx, -w + 1, tipY + 11, -w + 1, 2);
  // crossguard (brass)
  poly(ctx, [[-guardW / 2, 6], [guardW / 2, 6], [guardW / 2 - 1.5, 11], [-guardW / 2 + 1.5, 11]]);
  ctx.fillStyle = steelGrad(ctx, 42, 0, 6, 0, 11);
  ctx.fill();
  outline(ctx, 1.3);
  // grip with wrap
  ctx.fillStyle = '#4d3a26';
  ctx.fillRect(-2.6, 11, 5.2, gripL);
  ctx.strokeStyle = 'rgba(15,10,6,0.7)';
  ctx.lineWidth = 1;
  for (let y = 14; y < 11 + gripL; y += 3.2) line(ctx, -2.6, y, 2.6, y);
  // pommel
  circle(ctx, 0, 11 + gripL + 3, 3.6);
  ctx.fillStyle = hsl(42, 32, 52);
  ctx.fill();
  outline(ctx, 1.2);
  ctx.restore();
}

function pSword(ctx, hue) { drawBlade(ctx, hue); }
function pDagger(ctx, hue) { drawBlade(ctx, hue, { scale: 0.8, angle: -0.55, bladeW: 8, guardW: 18, tipY: -32, gripL: 12 }); }
function pGreatsword(ctx, hue) { drawBlade(ctx, hue, { scale: 1.06, angle: -0.12, bladeW: 12, guardW: 31, tipY: -42, gripL: 17 }); }

function pAxe(ctx, hue) {
  ctx.save();
  ctx.translate(50, 52);
  ctx.rotate(0.5);
  // haft
  ctx.fillStyle = '#5a4328';
  ctx.fillRect(-2.8, -27, 5.6, 60);
  ctx.strokeStyle = 'rgba(10,7,4,0.8)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(-2.8, -27, 5.6, 60);
  ctx.strokeStyle = 'rgba(124,96,58,0.55)';
  ctx.lineWidth = 0.8;
  line(ctx, -0.6, -24, -0.6, 30);
  // bearded head
  poly(ctx, [[2, -27], [19, -33], [27, -20], [21, -1], [4, -12]]);
  ctx.fillStyle = steelGrad(ctx, hue, 4, -33, 24, -2);
  ctx.fill();
  outline(ctx);
  // edge highlight along the cutting arc
  ctx.strokeStyle = hsl(hue, 30, 84, 0.85);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(26, -19);
  ctx.quadraticCurveTo(26.5, -10, 20.5, -1.5);
  ctx.stroke();
  // lashing
  ctx.strokeStyle = '#33271a';
  ctx.lineWidth = 1.6;
  for (let y = -10; y <= -4; y += 3) line(ctx, -3.4, y, 3.4, y + 1.2);
  ctx.restore();
}

function pBow(ctx, hue) {
  ctx.save();
  ctx.translate(50, 50);
  // limb — D-curve bulging right
  ctx.strokeStyle = hsl(hue, 32, 36);
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-5, -38);
  ctx.quadraticCurveTo(31, 0, -5, 38);
  ctx.stroke();
  ctx.strokeStyle = hsl(hue, 34, 50, 0.55);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-3.6, -36);
  ctx.quadraticCurveTo(29, 0, -3.6, 36);
  ctx.stroke();
  // string
  ctx.strokeStyle = 'hsla(45,22%,82%,0.9)';
  ctx.lineWidth = 1.1;
  line(ctx, -5, -38, -5, 38);
  // grip wrap at the belly (t=0.5 of the curve ≈ x 13)
  ctx.fillStyle = '#3a2c1c';
  ctx.save();
  ctx.translate(13, 0);
  ctx.fillRect(-3.2, -6.5, 6.4, 13);
  ctx.strokeStyle = 'rgba(10,7,4,0.8)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(-3.2, -6.5, 6.4, 13);
  ctx.restore();
  // tip nocks
  ctx.fillStyle = hsl(45, 25, 70);
  circle(ctx, -5, -38, 1.7); ctx.fill();
  circle(ctx, -5, 38, 1.7); ctx.fill();
  ctx.restore();
}

function pStaff(ctx, hue) {
  ctx.save();
  // shaft
  ctx.strokeStyle = '#54402a';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  line(ctx, 53, 86, 46, 30);
  ctx.strokeStyle = 'rgba(130,100,62,0.5)';
  ctx.lineWidth = 1.2;
  line(ctx, 54.4, 84, 47.4, 32);
  // collar
  ctx.strokeStyle = hsl(42, 30, 48);
  ctx.lineWidth = 3;
  line(ctx, 42.5, 30.5, 49.5, 28.5);
  // orb with glow
  ctx.shadowColor = hsl(hue, 70, 58);
  ctx.shadowBlur = 11;
  const g = ctx.createRadialGradient(43, 18, 1.5, 45, 21, 9.5);
  g.addColorStop(0, hsl(hue, 70, 80));
  g.addColorStop(0.55, hsl(hue, 62, 58));
  g.addColorStop(1, hsl(hue, 64, 36));
  circle(ctx, 45, 21, 8.6);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = hsl(hue, 50, 30, 0.9);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // sparkle
  ctx.fillStyle = 'hsla(45,60%,92%,0.85)';
  circle(ctx, 42.4, 17.6, 1.5);
  ctx.fill();
  ctx.restore();
}

function pHelm(ctx, hue) {
  // dome + skirt
  ctx.beginPath();
  ctx.arc(50, 47, 21, Math.PI, 0);
  ctx.lineTo(71, 57);
  ctx.lineTo(29, 57);
  ctx.closePath();
  ctx.fillStyle = steelGrad(ctx, hue, 50, 26, 50, 57);
  ctx.fill();
  outline(ctx);
  // crest ridge
  ctx.strokeStyle = hsl(hue, 26, 76, 0.7);
  ctx.lineWidth = 1.4;
  line(ctx, 50, 27.5, 50, 45);
  // eye slit + nasal
  ctx.fillStyle = '#080604';
  ctx.fillRect(34, 46, 32, 5.2);
  ctx.fillStyle = hsl(hue, 24, 52);
  ctx.fillRect(47.6, 44, 4.8, 13);
  ctx.strokeStyle = 'rgba(8,6,4,0.8)';
  ctx.lineWidth = 1;
  ctx.strokeRect(47.6, 44, 4.8, 13);
  // cheek guards
  poly(ctx, [[29, 57], [41, 57], [39, 68], [31, 63.5]]);
  ctx.fillStyle = hsl(hue, 24, 40);
  ctx.fill();
  outline(ctx, 1.2);
  poly(ctx, [[71, 57], [59, 57], [61, 68], [69, 63.5]]);
  ctx.fillStyle = hsl(hue, 24, 40);
  ctx.fill();
  outline(ctx, 1.2);
  // rivets
  ctx.fillStyle = hsl(hue, 22, 70, 0.85);
  circle(ctx, 33.5, 52, 1.1); ctx.fill();
  circle(ctx, 66.5, 52, 1.1); ctx.fill();
}

function pChest(ctx, hue) {
  poly(ctx, [[32, 28], [43, 23.5], [57, 23.5], [68, 28], [65.5, 47], [60, 67], [40, 67], [34.5, 47]]);
  ctx.fillStyle = steelGrad(ctx, hue, 50, 23, 50, 67);
  ctx.fill();
  outline(ctx);
  // neck hole
  ctx.fillStyle = '#0a0805';
  ctx.beginPath();
  ctx.ellipse(50, 25.5, 7.5, 3.6, 0, 0, Math.PI * 2);
  ctx.fill();
  // center ridge
  ctx.strokeStyle = hsl(hue, 26, 26, 0.85);
  ctx.lineWidth = 1.6;
  line(ctx, 50, 29, 50, 64.5);
  ctx.strokeStyle = hsl(hue, 26, 76, 0.55);
  ctx.lineWidth = 0.9;
  line(ctx, 51.4, 29.5, 51.4, 64);
  // pectoral curves + belly lames
  ctx.strokeStyle = hsl(hue, 24, 30, 0.75);
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(42, 36, 7.5, -0.7, 1.45); ctx.stroke();
  ctx.beginPath(); ctx.arc(58, 36, 7.5, Math.PI - 1.45, Math.PI + 0.7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(37.5, 52); ctx.quadraticCurveTo(50, 56.5, 62.5, 52); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(38.8, 58.5); ctx.quadraticCurveTo(50, 62.5, 61.2, 58.5); ctx.stroke();
  // shoulder rivets
  ctx.fillStyle = hsl(hue, 22, 72, 0.9);
  circle(ctx, 35.5, 30.5, 1.2); ctx.fill();
  circle(ctx, 64.5, 30.5, 1.2); ctx.fill();
}

function pLegs(ctx, hue) {
  const leg = (x0, mirror) => {
    const m = (v) => (mirror ? 100 - v : v);
    poly(ctx, [[m(x0), 27], [m(x0 + 9), 27], [m(x0 + 10), 50], [m(x0 + 8), 69], [m(x0 + 1), 69], [m(x0 - 1), 50]]);
    ctx.fillStyle = steelGrad(ctx, hue, 50, 27, 50, 69);
    ctx.fill();
    outline(ctx, 1.4);
    // knee cop
    ctx.beginPath();
    ctx.ellipse(m(x0 + 4.5), 48, 4.6, 3.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = hsl(hue, 25, 58);
    ctx.fill();
    outline(ctx, 1.1);
    // cuff + sabaton
    ctx.fillStyle = hsl(hue, 24, 34);
    ctx.fillRect(m(x0 - 1) - (mirror ? 11 : 0), 25, 11, 4);
    ctx.fillRect(m(x0) - (mirror ? 10.5 : 0), 68.5, 10.5, 4.5);
  };
  leg(37.5, false);
  leg(37.5, true);
}

function pRing(ctx, hue) {
  // band — light upper arc, dark lower arc for a metal read
  ctx.lineCap = 'round';
  ctx.strokeStyle = hsl(hue, 38, 34);
  ctx.lineWidth = 7;
  circle(ctx, 50, 57, 14.5);
  ctx.stroke();
  ctx.strokeStyle = hsl(hue, 42, 58);
  ctx.lineWidth = 4.4;
  ctx.beginPath();
  ctx.arc(50, 57, 14.5, Math.PI * 0.95, Math.PI * 1.9);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(8,6,4,0.75)';
  ctx.lineWidth = 1.1;
  circle(ctx, 50, 57, 18.2); ctx.stroke();
  circle(ctx, 50, 57, 10.9); ctx.stroke();
  // gem
  ctx.shadowColor = hsl(hue, 75, 58);
  ctx.shadowBlur = 9;
  poly(ctx, [[50, 30], [58, 39.5], [50, 49], [42, 39.5]]);
  ctx.fillStyle = hsl(hue, 62, 54);
  ctx.fill();
  ctx.shadowBlur = 0;
  outline(ctx, 1.3);
  ctx.strokeStyle = hsl(hue, 70, 82, 0.8);
  ctx.lineWidth = 0.9;
  line(ctx, 50, 30, 50, 49);
  line(ctx, 42, 39.5, 58, 39.5);
}

function pAmulet(ctx, hue) {
  // chain
  ctx.strokeStyle = hsl(45, 28, 56);
  ctx.lineWidth = 1.8;
  ctx.setLineDash([3, 2.6]);
  ctx.beginPath();
  ctx.moveTo(28, 20);
  ctx.quadraticCurveTo(50, 42, 72, 20);
  ctx.stroke();
  ctx.setLineDash([]);
  // pendant mount
  circle(ctx, 50, 35.5, 2.6);
  ctx.fillStyle = hsl(45, 30, 48);
  ctx.fill();
  outline(ctx, 1);
  // teardrop gem
  ctx.shadowColor = hsl(hue, 75, 56);
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.moveTo(50, 66);
  ctx.quadraticCurveTo(38.5, 52, 50, 39.5);
  ctx.quadraticCurveTo(61.5, 52, 50, 66);
  ctx.fillStyle = hsl(hue, 58, 50);
  ctx.fill();
  ctx.shadowBlur = 0;
  outline(ctx, 1.4);
  ctx.strokeStyle = hsl(hue, 70, 84, 0.7);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(46.5, 45);
  ctx.quadraticCurveTo(44.5, 52, 47.5, 59);
  ctx.stroke();
}

function pPotion(ctx, hue) {
  // cork + lip
  ctx.fillStyle = '#6b4e30';
  ctx.fillRect(45, 18, 10, 8);
  ctx.strokeStyle = 'rgba(10,7,4,0.8)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(45, 18, 10, 8);
  ctx.fillStyle = 'hsla(190,12%,70%,0.35)';
  ctx.fillRect(43, 25.5, 14, 3.6);
  // neck
  ctx.fillStyle = 'hsla(190,12%,72%,0.22)';
  ctx.fillRect(45.4, 28.6, 9.2, 13);
  // bulb glass
  circle(ctx, 50, 57, 17);
  ctx.fillStyle = 'hsla(190,14%,75%,0.13)';
  ctx.fill();
  // liquid (clipped to bulb)
  ctx.save();
  circle(ctx, 50, 57, 16);
  ctx.clip();
  ctx.shadowColor = hsl(hue, 72, 52);
  ctx.shadowBlur = 9;
  ctx.fillStyle = hsl(hue, 64, 46);
  ctx.fillRect(32, 52, 36, 24);
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.ellipse(50, 52, 14.5, 3.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = hsl(hue, 70, 60);
  ctx.fill();
  // bubbles
  ctx.fillStyle = hsl(hue, 75, 76, 0.8);
  circle(ctx, 45, 60, 1.4); ctx.fill();
  circle(ctx, 54, 64, 1.1); ctx.fill();
  circle(ctx, 50, 56.5, 0.9); ctx.fill();
  ctx.restore();
  // glass outline + glint
  circle(ctx, 50, 57, 17);
  ctx.strokeStyle = 'hsla(190,18%,80%,0.75)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.strokeStyle = 'hsla(45,30%,94%,0.5)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(50, 57, 12.5, Math.PI * 1.12, Math.PI * 1.48);
  ctx.stroke();
}

function pHerb(ctx, hue) {
  ctx.lineCap = 'round';
  // stems
  ctx.strokeStyle = 'hsl(115,28%,28%)';
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(50, 79); ctx.quadraticCurveTo(47.5, 54, 51.5, 30); ctx.stroke();
  ctx.lineWidth = 1.7;
  ctx.beginPath(); ctx.moveTo(49.4, 64); ctx.quadraticCurveTo(41, 56, 36.5, 45); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(49.8, 58); ctx.quadraticCurveTo(58.5, 52, 63, 42.5); ctx.stroke();
  // pointed leaves
  const leaf = (x, y, ang, len) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len * 0.42, -len * 0.36, len, 0);
    ctx.quadraticCurveTo(len * 0.42, len * 0.36, 0, 0);
    ctx.fillStyle = hsl(hue, 36, 36);
    ctx.fill();
    ctx.strokeStyle = hsl(hue, 40, 52, 0.7);
    ctx.lineWidth = 0.8;
    line(ctx, 1.5, 0, len - 2, 0);
    ctx.restore();
  };
  leaf(36.5, 45, -2.1, 15);
  leaf(63, 42.5, -0.85, 15);
  leaf(51.5, 30, -1.7, 17);
  leaf(47, 50, 2.8, 12);
  leaf(53.5, 44, 0.45, 12);
  // bloom dots at the crown
  ctx.shadowColor = hsl(hue, 70, 60);
  ctx.shadowBlur = 6;
  ctx.fillStyle = hsl(hue, 58, 58);
  circle(ctx, 51.5, 28, 2.2); ctx.fill();
  circle(ctx, 47.5, 31.5, 1.5); ctx.fill();
  ctx.shadowBlur = 0;
}

function pPelt(ctx, hue) {
  // hide silhouette with leg stubs
  poly(ctx, [
    [33, 30], [42, 25.5], [58, 25.5], [67, 30], [73, 44], [68, 58], [70, 70],
    [58, 66], [50, 73], [42, 66], [30, 70], [32, 58], [27, 44],
  ]);
  ctx.fillStyle = hsl(hue, 30, 35);
  ctx.fill();
  outline(ctx, 1.6);
  // darker patches
  ctx.fillStyle = hsl(hue, 28, 26, 0.7);
  ctx.beginPath(); ctx.ellipse(43, 42, 7.5, 5, 0.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(58, 53, 6, 4.4, -0.5, 0, Math.PI * 2); ctx.fill();
  // fur strokes
  ctx.strokeStyle = hsl(hue, 32, 48, 0.55);
  ctx.lineWidth = 0.9;
  for (let i = 0; i < 9; i++) {
    const x = 34 + i * 4;
    line(ctx, x, 33 + (i % 3), x - 1.5, 39 + (i % 2) * 2);
  }
  ctx.strokeStyle = hsl(hue, 26, 18, 0.6);
  for (let i = 0; i < 7; i++) {
    const x = 37 + i * 4.2;
    line(ctx, x, 56 + (i % 2) * 2, x - 1.5, 62 + (i % 3));
  }
}

function pOre(ctx, hue) {
  const chunk = (pts, lit) => {
    poly(ctx, pts);
    ctx.fillStyle = lit ? '#5d5852' : '#46423c';
    ctx.fill();
    outline(ctx, 1.4);
  };
  chunk([[36, 44], [52, 38], [58, 50], [48, 60], [33, 56]], true);
  chunk([[54, 48], [70, 46], [73, 60], [60, 67], [52, 60]], false);
  chunk([[40, 58], [54, 56], [57, 68], [43, 71], [36, 66]], true);
  // facet highlights
  poly(ctx, [[52, 38], [58, 50], [48, 47]]);
  ctx.fillStyle = 'rgba(255,244,220,0.14)';
  ctx.fill();
  // glinting mineral veins
  ctx.shadowColor = hsl(hue, 70, 60);
  ctx.shadowBlur = 7;
  ctx.fillStyle = hsl(hue, 55, 58);
  poly(ctx, [[44, 47], [49, 44], [51, 50], [46, 53]]);
  ctx.fill();
  poly(ctx, [[60, 52], [65, 51], [66, 57], [61, 58]]);
  ctx.fill();
  circle(ctx, 47, 63, 2); ctx.fill();
  ctx.shadowBlur = 0;
  // sparkle
  ctx.strokeStyle = 'hsla(45,50%,92%,0.85)';
  ctx.lineWidth = 1.1;
  line(ctx, 62, 36, 62, 43);
  line(ctx, 58.5, 39.5, 65.5, 39.5);
}

function pKey(ctx, hue) {
  ctx.lineCap = 'round';
  // bow (head)
  ctx.strokeStyle = hsl(hue, 42, 46);
  ctx.lineWidth = 5.4;
  circle(ctx, 50, 30, 9.4);
  ctx.stroke();
  ctx.strokeStyle = hsl(hue, 48, 66, 0.8);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(50, 30, 9.4, Math.PI * 0.85, Math.PI * 1.55);
  ctx.stroke();
  // collar + shaft
  ctx.fillStyle = hsl(hue, 40, 42);
  ctx.fillRect(46.8, 40, 6.4, 4.6);
  const g = ctx.createLinearGradient(47.5, 0, 52.5, 0);
  g.addColorStop(0, hsl(hue, 44, 58));
  g.addColorStop(1, hsl(hue, 42, 34));
  ctx.fillStyle = g;
  ctx.fillRect(47.5, 44, 5, 27);
  ctx.strokeStyle = 'rgba(10,7,4,0.8)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(47.5, 44, 5, 27);
  // teeth
  ctx.fillStyle = hsl(hue, 42, 48);
  ctx.fillRect(52.5, 61, 8.5, 4.6);
  ctx.fillRect(52.5, 67, 5.8, 4);
  ctx.strokeRect(52.5, 61, 8.5, 4.6);
  ctx.strokeRect(52.5, 67, 5.8, 4);
}

function pShard(ctx, hue) {
  // crystal body with glow
  ctx.shadowColor = hsl(hue, 80, 58);
  ctx.shadowBlur = 12;
  poly(ctx, [[50, 14], [61, 38], [56.5, 77], [43.5, 77], [39, 38]]);
  const g = ctx.createLinearGradient(39, 14, 61, 77);
  g.addColorStop(0, hsl(hue, 58, 66, 0.95));
  g.addColorStop(1, hsl(hue, 62, 32, 0.95));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = hsl(hue, 70, 80, 0.9);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // facet lines + lit face
  poly(ctx, [[50, 14], [61, 38], [52, 41]]);
  ctx.fillStyle = hsl(hue, 72, 78, 0.45);
  ctx.fill();
  ctx.strokeStyle = hsl(hue, 65, 86, 0.55);
  ctx.lineWidth = 0.9;
  line(ctx, 50, 14, 45.5, 76);
  line(ctx, 50, 14, 52.5, 40.5);
  // base rubble
  ctx.fillStyle = '#3a352e';
  poly(ctx, [[38, 77], [62, 77], [58, 82], [42, 82]]);
  ctx.fill();
  outline(ctx, 1.1);
}

function pScroll(ctx, hue) {
  // sheet
  ctx.fillStyle = '#c9bb98';
  ctx.fillRect(33, 36, 34, 30);
  ctx.strokeStyle = 'rgba(10,7,4,0.8)';
  ctx.lineWidth = 1.3;
  ctx.strokeRect(33, 36, 34, 30);
  // rolled ends
  const roll = (x, light) => {
    ctx.beginPath();
    ctx.ellipse(x, 51, 5, 16.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = light ? '#d6c9a6' : '#a89878';
    ctx.fill();
    outline(ctx, 1.2);
    ctx.beginPath();
    ctx.ellipse(x, 51, 1.9, 13.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#7a6c50';
    ctx.fill();
  };
  roll(33, false);
  roll(67, true);
  // text lines
  ctx.strokeStyle = '#6b5b41';
  ctx.lineWidth = 1.2;
  line(ctx, 40, 43, 61, 43);
  line(ctx, 40, 48.5, 58, 48.5);
  line(ctx, 40, 54, 60, 54);
  line(ctx, 40, 59.5, 53, 59.5);
  // wax seal tinted by hue
  ctx.shadowColor = hsl(hue, 60, 45);
  ctx.shadowBlur = 5;
  circle(ctx, 58.5, 60, 3.6);
  ctx.fillStyle = hsl(hue, 52, 40);
  ctx.fill();
  ctx.shadowBlur = 0;
  outline(ctx, 1);
}

function pCrown(ctx, hue) {
  const g = ctx.createLinearGradient(50, 32, 50, 68);
  g.addColorStop(0, hsl(hue, 52, 56));
  g.addColorStop(1, hsl(hue, 46, 30));
  // points + band as one zigzag silhouette
  poly(ctx, [
    [31, 56], [33.5, 38], [42, 53], [50, 31], [58, 53], [66.5, 38], [69, 56],
    [69, 67], [31, 67],
  ]);
  ctx.fillStyle = g;
  ctx.fill();
  outline(ctx, 1.6);
  // tip orbs
  ctx.fillStyle = hsl(hue, 55, 72);
  circle(ctx, 33.5, 37, 2); ctx.fill();
  circle(ctx, 50, 30, 2.3); ctx.fill();
  circle(ctx, 66.5, 37, 2); ctx.fill();
  // band line + gems
  ctx.strokeStyle = hsl(hue, 40, 22, 0.8);
  ctx.lineWidth = 1.2;
  line(ctx, 31.5, 58.5, 68.5, 58.5);
  const gem = (x, gh) => {
    ctx.shadowColor = hsl(gh, 65, 50);
    ctx.shadowBlur = 5;
    circle(ctx, x, 62.5, 2.5);
    ctx.fillStyle = hsl(gh, 55, 46);
    ctx.fill();
    ctx.shadowBlur = 0;
    outline(ctx, 0.9);
  };
  gem(39, 0);
  gem(50, 200);
  gem(61, 0);
}

function pLantern(ctx, hue) {
  // handle + cap
  ctx.strokeStyle = '#3a322a';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(50, 24, 7.5, Math.PI, 0);
  ctx.stroke();
  poly(ctx, [[41, 31], [59, 31], [55, 24.5], [45, 24.5]]);
  ctx.fillStyle = '#3a322a';
  ctx.fill();
  outline(ctx, 1.2);
  // glowing glass
  const g = ctx.createRadialGradient(50, 48, 2, 50, 48, 17);
  g.addColorStop(0, hsl(hue, 85, 66, 0.95));
  g.addColorStop(0.55, hsl(hue, 70, 46, 0.55));
  g.addColorStop(1, hsl(hue, 60, 30, 0.12));
  ctx.shadowColor = hsl(hue, 80, 55);
  ctx.shadowBlur = 12;
  ctx.fillStyle = g;
  ctx.fillRect(40.5, 33.5, 19, 28);
  ctx.shadowBlur = 0;
  // flame
  ctx.fillStyle = 'hsl(44,90%,76%)';
  ctx.beginPath();
  ctx.moveTo(50, 42);
  ctx.quadraticCurveTo(54, 50, 50, 55);
  ctx.quadraticCurveTo(46, 50, 50, 42);
  ctx.fill();
  // frame
  ctx.strokeStyle = '#443a2e';
  ctx.lineWidth = 3;
  ctx.strokeRect(39, 32, 22, 31);
  ctx.lineWidth = 1.6;
  line(ctx, 46, 32, 46, 63);
  line(ctx, 54, 32, 54, 63);
  // base
  ctx.fillStyle = '#322a20';
  ctx.fillRect(36.5, 63, 27, 5.5);
  outline(ctx, 1.1);
}

function pStew(ctx, hue) {
  // bowl body
  ctx.beginPath();
  ctx.moveTo(29.5, 48);
  ctx.bezierCurveTo(31, 62, 40, 69, 50, 69);
  ctx.bezierCurveTo(60, 69, 69, 62, 70.5, 48);
  ctx.closePath();
  ctx.fillStyle = hsl(25, 26, 30);
  ctx.fill();
  outline(ctx, 1.5);
  // foot
  ctx.fillStyle = hsl(25, 24, 22);
  ctx.fillRect(43, 69, 14, 4);
  // rim + stew surface
  ctx.beginPath();
  ctx.ellipse(50, 48, 20.5, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = hsl(25, 22, 20);
  ctx.fill();
  outline(ctx, 1.3);
  ctx.beginPath();
  ctx.ellipse(50, 48, 16.5, 4.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = hsl(hue, 48, 36);
  ctx.fill();
  // chunks + sheen
  ctx.fillStyle = hsl(hue, 44, 52);
  ctx.beginPath(); ctx.ellipse(44, 47.5, 2.6, 1.7, 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(54, 49, 2.4, 1.6, -0.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(50, 46.4, 2, 1.3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = hsl(hue, 60, 62, 0.6);
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(46, 48.5, 6, Math.PI * 1.15, Math.PI * 1.6); ctx.stroke();
  // steam
  ctx.strokeStyle = 'hsla(40,18%,86%,0.3)';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(44.5, 40); ctx.quadraticCurveTo(41, 33.5, 45, 27); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(56, 39); ctx.quadraticCurveTo(59.5, 32.5, 55.5, 26); ctx.stroke();
}

function pSigil(ctx, hue) {
  ctx.shadowColor = hsl(hue, 65, 52);
  ctx.shadowBlur = 8;
  ctx.strokeStyle = hsl(hue, 46, 54);
  ctx.lineWidth = 2.4;
  circle(ctx, 50, 50, 22.5);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = hsl(hue, 40, 50, 0.5);
  ctx.lineWidth = 0.9;
  circle(ctx, 50, 50, 18.6);
  ctx.stroke();
  // triangle emblem + warded eye
  ctx.strokeStyle = hsl(hue, 50, 60);
  ctx.lineWidth = 2;
  poly(ctx, [[50, 33.5], [65.5, 61.5], [34.5, 61.5]]);
  ctx.stroke();
  circle(ctx, 50, 52.5, 5.4);
  ctx.fillStyle = '#0b0806';
  ctx.fill();
  ctx.stroke();
  ctx.shadowColor = hsl(hue, 80, 60);
  ctx.shadowBlur = 6;
  circle(ctx, 50, 52.5, 2);
  ctx.fillStyle = hsl(hue, 70, 64);
  ctx.fill();
  ctx.shadowBlur = 0;
  // vertex dots
  ctx.fillStyle = hsl(hue, 55, 58, 0.9);
  circle(ctx, 50, 30, 1.4); ctx.fill();
  circle(ctx, 68.5, 63.5, 1.4); ctx.fill();
  circle(ctx, 31.5, 63.5, 1.4); ctx.fill();
}

function pAbility(ctx, hue, glyph) {
  // soft under-glow
  const g = ctx.createRadialGradient(50, 50, 4, 50, 50, 24);
  g.addColorStop(0, hsl(hue, 70, 50, 0.26));
  g.addColorStop(1, hsl(hue, 70, 50, 0));
  circle(ctx, 50, 50, 24);
  ctx.fillStyle = g;
  ctx.fill();
  // rune ring + ticks
  ctx.shadowColor = hsl(hue, 70, 55);
  ctx.shadowBlur = 7;
  ctx.strokeStyle = hsl(hue, 55, 56);
  ctx.lineWidth = 2.2;
  circle(ctx, 50, 50, 24);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    line(ctx, 50 + c * 21.2, 50 + s * 21.2, 50 + c * 24, 50 + s * 24);
  }
  ctx.strokeStyle = hsl(hue, 45, 52, 0.35);
  ctx.lineWidth = 0.8;
  circle(ctx, 50, 50, 17);
  ctx.stroke();
  // deterministic rune strokes from the glyph hash
  const rng = mulberry32(strHash(String(glyph || 'rune')));
  const pt = () => {
    const a = rng() * Math.PI * 2;
    const r = 3 + rng() * 10.5;
    return [50 + Math.cos(a) * r, 50 + Math.sin(a) * r];
  };
  ctx.strokeStyle = hsl(hue, 62, 70);
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.shadowColor = hsl(hue, 75, 58);
  ctx.shadowBlur = 8;
  const strokes = 3 + Math.floor(rng() * 3);
  let prev = pt();
  for (let i = 0; i < strokes; i++) {
    const next = pt();
    ctx.beginPath();
    ctx.moveTo(prev[0], prev[1]);
    if (rng() < 0.45) {
      const c = pt();
      ctx.quadraticCurveTo(c[0], c[1], next[0], next[1]);
    } else {
      ctx.lineTo(next[0], next[1]);
    }
    ctx.stroke();
    prev = rng() < 0.6 ? next : pt();
  }
  circle(ctx, 50, 50, 1.8);
  ctx.fillStyle = hsl(hue, 70, 78);
  ctx.fill();
  ctx.shadowBlur = 0;
}

function pUnknown(ctx) {
  ctx.strokeStyle = '#4a3b22';
  ctx.lineWidth = 1.6;
  circle(ctx, 50, 50, 20);
  ctx.stroke();
  ctx.fillStyle = '#8a7c5f';
  ctx.font = '34px Palatino, "Palatino Linotype", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 50, 52);
}

const PAINTERS = {
  sword: pSword, dagger: pDagger, greatsword: pGreatsword, axe: pAxe, bow: pBow,
  staff: pStaff, helm: pHelm, chest: pChest, legs: pLegs, ring: pRing, amulet: pAmulet,
  potion: pPotion, herb: pHerb, pelt: pPelt, ore: pOre, key: pKey, shard: pShard,
  scroll: pScroll, crown: pCrown, lantern: pLantern, stew: pStew, sigil: pSigil,
};

function paintMaster(n, px) {
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  ctx.scale(px / 100, px / 100);

  // dark vignette ground
  const bg = ctx.createRadialGradient(50, 42, 6, 50, 50, 64);
  bg.addColorStop(0, '#241c12');
  bg.addColorStop(0.62, '#15100b');
  bg.addColorStop(1, '#0a0806');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 100, 100);
  // faint inner rim
  ctx.strokeStyle = 'rgba(200,162,74,0.1)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(2.5, 2.5, 95, 95);

  ctx.lineJoin = 'round';
  if (n.base === 'ability') pAbility(ctx, n.hue, n.glyph);
  else (PAINTERS[n.base] || pUnknown)(ctx, n.hue);
  return canvas;
}

/**
 * Build a procedural icon canvas.
 * @param {object|string} spec item icon spec {base, hue}, ability object, or {base:'ability', glyph}
 * @param {number} size CSS pixel size (canvas backing store is 2×)
 * @returns {HTMLCanvasElement}
 */
export function buildIcon(spec, size = 44) {
  const n = normalize(spec);
  const px = Math.max(8, Math.round(size * 2));
  const key = `${n.base}|${n.hue}|${n.glyph}|${px}`;
  let master = masters.get(key);
  if (!master) {
    try {
      master = paintMaster(n, px);
    } catch {
      master = paintMaster({ base: 'unknown', hue: 40, glyph: '' }, px);
    }
    masters.set(key, master);
  }
  // fresh canvas per call so one icon can appear in several DOM nodes
  const out = document.createElement('canvas');
  out.width = px;
  out.height = px;
  out.style.width = size + 'px';
  out.style.height = size + 'px';
  out.getContext('2d').drawImage(master, 0, 0);
  return out;
}
