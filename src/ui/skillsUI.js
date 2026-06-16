// ui/skillsUI.js — skill tree screen: 3 branch columns × 6 rune rows, ranking, tooltips (owner: skills-ui)
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';
import { SKILLS, ABILITIES } from '../data/skills.js';
import { CLASSES } from '../data/classes.js';

const BRANCHES = {
  blade: { name: 'The Blade', sub: 'Steel remembers.', color: '#b8502f', glow: 'rgba(184,80,47,0.45)' },
  sorcery: { name: 'Sorcery', sub: 'Cold fire answers.', color: '#5d8fc2', glow: 'rgba(93,143,194,0.45)' },
  survival: { name: 'Survival', sub: 'Outlast the dark.', color: '#6f9152', glow: 'rgba(111,145,82,0.45)' },
};
const BRANCH_ORDER = ['blade', 'sorcery', 'survival'];

const STAT_TEXT = {
  meleeDmgMult: 'melee damage', spellDmgMult: 'spell damage', critChance: 'critical chance',
  blockEfficiency: 'block absorption', moveSpeedMult: 'movement speed', healMult: 'healing received',
  maxHp: 'maximum health', maxStamina: 'maximum stamina', maxMana: 'maximum mana',
  staminaRegen: 'stamina per second', manaRegen: 'mana per second', dodgeCost: 'dodge stamina cost',
};

// rune glyph per node (fallbacks derive from the node's first effect)
const GLYPHS = {
  sk_blade_edge: 'sword', sk_blade_warcry: 'shout', sk_blade_guard: 'shield',
  sk_blade_whirlwind: 'whirl', sk_blade_eye: 'eye', sk_blade_harvest: 'crossed',
  sk_sorc_kindle: 'flame', sk_sorc_frostnova: 'star', sk_sorc_wellspring: 'drop',
  sk_sorc_emberstorm: 'burst', sk_sorc_focus: 'spiral', sk_sorc_cinders: 'flame',
  sk_surv_hardliving: 'heart', sk_surv_mend: 'cross', sk_surv_longroad: 'path',
  sk_surv_shadowstep: 'dash', sk_surv_lightfoot: 'feather', sk_surv_emberveins: 'veins',
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

export function createSkillsUI(Game) {
  let root = null;
  let tip = null;
  let visible = false;
  let dirty = true;
  let pointsEl = null;
  let classEl = null;
  let lastHoverSfx = 0;
  const nodeCells = new Map(); // nodeId -> {btn, cv, pips:[], linkEl, capEl, key}

  const sfx = (name) => bus.emit(EVT.SFX, { name });
  const player = () => Game.state?.player ?? {};
  const skillsData = () => Game.data?.SKILLS || SKILLS;
  const abilityData = (id) => (Game.data?.ABILITIES?.[id]) || ABILITIES[id] || null;
  const progression = () => Game.systems?.progression ?? null;
  const rankOf = (id) => player().skills?.[id] ?? 0;

  // ----------------------------------------------------------- rank rules
  function prereqsMet(node) {
    return (node.requires ?? []).every((r) => rankOf(r) > 0);
  }
  function canRank(node) {
    const prog = progression();
    if (typeof prog?.canRankSkill === 'function') {
      try { return !!prog.canRankSkill(node.id); } catch { /* fall through */ }
    }
    return rankOf(node.id) < (node.maxRank ?? 1) && prereqsMet(node) && (player().unspentSkill ?? 0) > 0;
  }
  function tryRank(node) {
    if (!canRank(node)) {
      sfx('ui_close');
      const cell = nodeCells.get(node.id);
      if (cell) {
        cell.btn.classList.remove('deny');
        void cell.btn.offsetWidth; // restart the shake animation
        cell.btn.classList.add('deny');
      }
      return;
    }
    const prog = progression();
    let ok = true;
    if (typeof prog?.rankSkill === 'function') {
      try { ok = prog.rankSkill(node.id) !== false; } catch { ok = false; }
    } else {
      // partial-boot fallback — same bookkeeping progression performs
      const p = player();
      if (!p.skills) p.skills = {};
      p.skills[node.id] = rankOf(node.id) + 1;
      p.unspentSkill = Math.max(0, (p.unspentSkill ?? 0) - 1);
      const eff = node.effects?.[p.skills[node.id] - 1];
      if (eff?.unlockAbility && Array.isArray(p.abilities)) {
        const slot = p.abilities.indexOf(null);
        if (slot >= 0 && !p.abilities.includes(eff.unlockAbility)) p.abilities[slot] = eff.unlockAbility;
      }
      prog?.recompute?.();
      bus.emit(EVT.ATTR_CHANGED, {});
    }
    if (ok) {
      sfx('ui_click');
      const cell = nodeCells.get(node.id);
      if (cell) {
        cell.btn.classList.remove('flare');
        void cell.btn.offsetWidth;
        cell.btn.classList.add('flare');
      }
    } else {
      sfx('ui_close');
    }
    refreshAll();
    const cell = nodeCells.get(node.id);
    if (cell && tip.style.display === 'block') showTip(cell.btn, node);
  }

  // ------------------------------------------------------------ rune paint
  function paintRune(cv, node, state) {
    const S = 96;
    cv.width = S; cv.height = S;
    const g = cv.getContext('2d');
    if (!g) return;
    const acc = BRANCHES[node.branch]?.color ?? '#c8a24a';
    const ringCol = state === 'avail' ? '#c8a24a' : state === 'locked' ? '#4a4234' : acc;
    const glyphCol = state === 'locked' ? '#5b5342'
      : state === 'avail' ? '#e8d49a'
        : state === 'idle' ? '#9a8d6e' : '#efe6c8';
    g.clearRect(0, 0, S, S);
    g.save();
    g.translate(S / 2, S / 2);
    g.lineCap = 'round'; g.lineJoin = 'round';

    // stone disc
    const disc = g.createRadialGradient(-8, -10, 4, 0, 0, 40);
    if (state === 'ranked' || state === 'maxed') {
      disc.addColorStop(0, '#352a18'); disc.addColorStop(1, '#17110a');
    } else {
      disc.addColorStop(0, '#241c10'); disc.addColorStop(1, '#100c07');
    }
    g.beginPath(); g.arc(0, 0, 38, 0, Math.PI * 2);
    g.fillStyle = disc; g.fill();
    if (state === 'ranked' || state === 'maxed') {
      g.fillStyle = BRANCHES[node.branch]?.glow ?? 'rgba(200,162,74,0.3)';
      g.globalAlpha = 0.22;
      g.beginPath(); g.arc(0, 0, 34, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1;
    }
    // ring + notches
    g.strokeStyle = ringCol; g.lineWidth = state === 'maxed' ? 4 : 2.6;
    g.beginPath(); g.arc(0, 0, 38, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 1.4;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      g.beginPath();
      g.moveTo(Math.cos(a) * 33, Math.sin(a) * 33);
      g.lineTo(Math.cos(a) * 37, Math.sin(a) * 37);
      g.stroke();
    }

    // glyph strokes
    g.strokeStyle = glyphCol; g.fillStyle = glyphCol; g.lineWidth = 3.6;
    const L = (x1, y1, x2, y2) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
    const A = (x, y, r, a0, a1) => { g.beginPath(); g.arc(x, y, r, a0, a1); g.stroke(); };
    const glyph = GLYPHS[node.id]
      || (node.effects?.[0]?.unlockAbility ? 'burst' : 'cross');
    switch (glyph) {
      case 'sword': L(0, -20, 0, 12); L(-9, 4, 9, 4); L(-3.5, 17, 3.5, 17); break;
      case 'crossed': L(-13, -14, 11, 13); L(13, -14, -11, 13); L(-15, 9, -9, 15); L(15, 9, 9, 15); break;
      case 'shout': L(-4, -14, -4, 14); A(4, 0, 9, -Math.PI / 2.4, Math.PI / 2.4); A(6, 0, 15, -Math.PI / 2.7, Math.PI / 2.7); break;
      case 'shield': {
        g.beginPath(); g.moveTo(0, -17); g.quadraticCurveTo(15, -13, 14, -2);
        g.quadraticCurveTo(13, 11, 0, 18); g.quadraticCurveTo(-13, 11, -14, -2);
        g.quadraticCurveTo(-15, -13, 0, -17); g.closePath(); g.stroke();
        L(0, -10, 0, 10);
        break;
      }
      case 'whirl': A(0, 0, 13, 0.4, Math.PI * 1.25); A(0, 0, 13, Math.PI * 1.4, Math.PI * 2.25);
        L(13, -5, 17, -11); L(-13, 5, -17, 11); break;
      case 'eye': {
        g.beginPath(); g.moveTo(-17, 0); g.quadraticCurveTo(0, -15, 17, 0);
        g.quadraticCurveTo(0, 15, -17, 0); g.closePath(); g.stroke();
        g.beginPath(); g.arc(0, 0, 4.6, 0, Math.PI * 2); g.fill();
        break;
      }
      case 'flame': {
        g.beginPath(); g.moveTo(0, -19);
        g.quadraticCurveTo(12, -6, 8, 6); g.quadraticCurveTo(6, 14, 0, 17);
        g.quadraticCurveTo(-6, 14, -8, 6); g.quadraticCurveTo(-12, -6, 0, -19);
        g.closePath(); g.stroke();
        g.beginPath(); g.moveTo(0, -6); g.quadraticCurveTo(4, 2, 0, 9);
        g.quadraticCurveTo(-4, 2, 0, -6); g.closePath(); g.fill();
        break;
      }
      case 'star': for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        L(0, 0, Math.cos(a) * 16, Math.sin(a) * 16);
        L(Math.cos(a) * 16, Math.sin(a) * 16, Math.cos(a + 0.5) * 9, Math.sin(a + 0.5) * 9);
      } break;
      case 'drop': {
        g.beginPath(); g.moveTo(0, -17);
        g.quadraticCurveTo(13, 2, 8, 10); g.arc(0, 8, 9.4, -0.3, Math.PI + 0.3, false);
        g.quadraticCurveTo(-13, 2, 0, -17); g.stroke();
        break;
      }
      case 'burst': {
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          L(Math.cos(a) * 6, Math.sin(a) * 6, Math.cos(a) * (i % 2 ? 13 : 18), Math.sin(a) * (i % 2 ? 13 : 18));
        }
        g.beginPath(); g.arc(0, 0, 4, 0, Math.PI * 2); g.fill();
        break;
      }
      case 'spiral': {
        g.beginPath();
        for (let a = 0; a < Math.PI * 4.6; a += 0.15) {
          const r = 1.4 + a * 3.4 / Math.PI;
          const x = Math.cos(a) * r, y = Math.sin(a) * r;
          if (a === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
        break;
      }
      case 'heart': L(0, -16, 0, 8); L(-8, -8, 8, -8); A(0, 12, 4.4, 0, Math.PI * 2); break;
      case 'cross': L(0, -16, 0, 16); L(-12, -4, 12, -4); break;
      case 'path': {
        g.beginPath(); g.moveTo(-13, 16);
        g.quadraticCurveTo(2, 8, -6, 0); g.quadraticCurveTo(-14, -8, 4, -12);
        g.quadraticCurveTo(14, -14, 12, -18); g.stroke();
        g.beginPath(); g.arc(12, -18, 3, 0, Math.PI * 2); g.fill();
        break;
      }
      case 'dash': L(-14, -11, -3, 0); L(-3, 0, -14, 11); L(-1, -11, 10, 0); L(10, 0, -1, 11); L(13, -8, 13, 8); break;
      case 'feather': {
        g.beginPath(); g.moveTo(-12, 16); g.quadraticCurveTo(-2, 2, 13, -16); g.stroke();
        g.lineWidth = 2.4;
        for (let i = 0; i < 5; i++) {
          const t = 0.18 + i * 0.16;
          const x = -12 + 25 * t, y = 16 - 32 * t;
          L(x, y, x - 7 + i, y - 5 - i * 0.5);
        }
        break;
      }
      case 'veins': {
        L(0, 17, 0, -2); L(0, -2, -9, -12); L(0, -2, 9, -12);
        L(-9, -12, -13, -17); L(-9, -12, -4, -17); L(9, -12, 13, -17); L(9, -12, 4, -17);
        break;
      }
      default: L(-10, 0, 10, 0); L(0, -10, 0, 10); break;
    }
    g.restore();
  }

  // ----------------------------------------------------------- effect text
  function effectText(eff) {
    if (!eff) return '';
    if (eff.unlockAbility) {
      const ab = abilityData(eff.unlockAbility);
      return `Unlocks ${ab?.name ?? eff.unlockAbility}`;
    }
    const label = STAT_TEXT[eff.stat] ?? eff.stat;
    if (eff.pct != null) return `+${eff.pct}% ${label}`;
    if (eff.add != null) return `${eff.add > 0 ? '+' : ''}${eff.add} ${label}`;
    return '';
  }

  function tooltipHTML(node) {
    const rank = rankOf(node.id);
    const max = node.maxRank ?? 1;
    const acc = BRANCHES[node.branch]?.color ?? '#c8a24a';
    const lines = [];
    lines.push(`<div class="tt-name" style="color:${acc}">${esc(node.name)}</div>`);
    lines.push(`<div class="tt-kind">${esc(BRANCHES[node.branch]?.name ?? node.branch)} · Rank ${rank} / ${max}</div>`);
    if (node.desc) lines.push(`<div class="tt-desc">${esc(node.desc)}</div>`);
    if (rank > 0) {
      const got = (node.effects ?? []).slice(0, rank).map(effectText).filter(Boolean);
      if (got.length) lines.push(`<div class="tt-cur">Held: ${got.join(' · ')}</div>`);
    }
    if (rank < max) {
      const nxt = effectText(node.effects?.[rank]);
      if (nxt) lines.push(`<div class="tt-next">Next rank: <b>${esc(nxt)}</b></div>`);
      const ab = node.effects?.[rank]?.unlockAbility ? abilityData(node.effects[rank].unlockAbility) : null;
      if (ab) {
        const cost = ab.manaCost ? `${ab.manaCost} mana` : ab.staminaCost ? `${ab.staminaCost} stamina` : '';
        lines.push(`<div class="tt-ab">${esc(ab.desc ?? '')}<br><span>${cost}${cost ? ' · ' : ''}${ab.cooldown}s cooldown</span></div>`);
      }
      if (!prereqsMet(node)) {
        const reqNames = (node.requires ?? []).map((r) => skillsData()[r]?.name ?? r).join(', ');
        lines.push(`<div class="tt-req bad">Requires ${esc(reqNames)}</div>`);
      } else if ((player().unspentSkill ?? 0) <= 0) {
        lines.push('<div class="tt-req">No skill points to spend</div>');
      } else {
        lines.push('<div class="tt-req ok">Click to learn — 1 skill point</div>');
      }
    } else {
      lines.push('<div class="tt-req max">Mastered</div>');
    }
    return lines.join('');
  }

  function showTip(anchorEl, node) {
    if (!tip) return;
    tip.innerHTML = tooltipHTML(node);
    tip.style.display = 'block';
    const r = anchorEl.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = r.right + 12, y = r.top - 8;
    if (x + tw > window.innerWidth - 8) x = r.left - tw - 12;
    if (x < 8) x = 8;
    if (y + th > window.innerHeight - 8) y = window.innerHeight - th - 8;
    if (y < 8) y = 8;
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }
  function hideTip() { if (tip) tip.style.display = 'none'; }
  function hoverSfx() {
    const t = performance.now();
    if (t - lastHoverSfx > 70) { lastHoverSfx = t; sfx('ui_hover'); }
  }

  // ------------------------------------------------------------------ build
  function injectStyle() {
    const css = `
#ef-skills{position:fixed;inset:0;display:none;align-items:center;justify-content:center;z-index:60;
  background:radial-gradient(ellipse at 50% 42%,rgba(18,13,7,0.88) 0%,rgba(3,2,1,0.96) 80%);
  font-family:'Palatino','Palatino Linotype','Book Antiqua',Georgia,serif;color:var(--parchment,#d8cdb4)}
#ef-skills.open .sk-panel{opacity:1;transform:translateY(0) scale(1)}
#ef-skills .sk-panel{position:relative;width:min(1020px,96vw);max-height:94vh;overflow:hidden auto;background:var(--panel,rgba(14,11,8,.92));
  border:1px solid var(--panel-border,#4a3b22);box-shadow:0 0 0 1px rgba(0,0,0,.7),0 24px 70px rgba(0,0,0,.75),inset 0 0 90px rgba(0,0,0,.55);
  padding:18px 26px 20px;opacity:0;transform:translateY(10px) scale(.985);transition:opacity .18s ease,transform .22s ease}
#ef-skills .sk-panel::before,#ef-skills .sk-panel::after{content:'';position:absolute;width:14px;height:14px;pointer-events:none;
  border-color:var(--gold,#c8a24a);border-style:solid}
#ef-skills .sk-panel::before{top:5px;left:5px;border-width:1px 0 0 1px}
#ef-skills .sk-panel::after{bottom:5px;right:5px;border-width:0 1px 1px 0}
#ef-skills .sk-head{display:flex;align-items:baseline;gap:18px;border-bottom:1px solid var(--panel-border,#4a3b22);padding-bottom:10px;margin-bottom:6px}
#ef-skills .ef-title{font-variant:small-caps;letter-spacing:.22em;color:var(--gold,#c8a24a);font-size:21px;text-shadow:0 1px 2px #000}
#ef-skills .sk-class{font-size:12.5px;color:#a39377;letter-spacing:.08em}
#ef-skills .sk-points{margin-left:auto;font-size:13.5px;color:#8d8166;letter-spacing:.1em}
#ef-skills .sk-points b{color:#e8d49a;font-size:17px;text-shadow:0 0 8px rgba(200,162,74,.5)}
#ef-skills .sk-points.zero b{color:#8d8166;text-shadow:none}
#ef-skills .sk-hints{display:flex;gap:10px;font-size:11.5px;color:#8d8166}
#ef-skills .ef-kbd{display:inline-block;min-width:17px;text-align:center;padding:1.5px 5px;border:1px solid #5d4d2c;border-bottom-width:2px;border-radius:3px;
  background:#1d160d;color:var(--gold,#c8a24a);font-size:10.5px}
#ef-skills .sk-cols{display:flex;gap:16px;justify-content:center}
#ef-skills .sk-col{flex:1;max-width:300px;padding:10px 8px 14px;display:flex;flex-direction:column;align-items:center;position:relative;
  background:linear-gradient(180deg,rgba(26,19,10,.45),rgba(10,7,4,.3));border:1px solid #2c2212;border-top:2px solid var(--acc)}
#ef-skills .sk-col-head{text-align:center;margin-bottom:6px}
#ef-skills .sk-col-name{font-variant:small-caps;letter-spacing:.2em;font-size:16px;color:var(--acc);text-shadow:0 0 10px var(--accGlow),0 1px 2px #000}
#ef-skills .sk-col-sub{font-style:italic;font-size:11px;color:#8d8166;margin-top:1px}
#ef-skills .sk-cell{position:relative;display:flex;flex-direction:column;align-items:center;margin-top:24px}
#ef-skills .sk-cell.row0{margin-top:6px}
#ef-skills .sk-link{width:2px;height:24px;position:absolute;top:0;left:50%;transform:translate(-50%,-100%);
  background:#3a2f1c}
#ef-skills .sk-link.lit{background:linear-gradient(180deg,var(--acc),#c8a24a);box-shadow:0 0 6px var(--accGlow)}
#ef-skills .sk-node{position:relative;width:58px;height:58px;border-radius:50%;padding:0;border:none;background:transparent;cursor:pointer;outline:none}
#ef-skills .sk-node canvas{width:58px;height:58px;display:block;filter:drop-shadow(0 3px 4px rgba(0,0,0,.7))}
#ef-skills .sk-node.locked{cursor:default;opacity:.55;filter:saturate(.4)}
#ef-skills .sk-node.avail canvas{animation:efRunePulse 1.7s ease-in-out infinite}
#ef-skills .sk-node:hover canvas{filter:drop-shadow(0 3px 4px rgba(0,0,0,.7)) drop-shadow(0 0 6px var(--accGlow))}
#ef-skills .sk-node.deny{animation:efDeny .3s ease}
#ef-skills .sk-node.flare::after{content:'';position:absolute;inset:-8px;border-radius:50%;border:2px solid var(--gold,#c8a24a);
  animation:efFlare .55s ease-out forwards;pointer-events:none}
@keyframes efRunePulse{0%,100%{filter:drop-shadow(0 3px 4px rgba(0,0,0,.7)) drop-shadow(0 0 2px rgba(200,162,74,.4))}
  50%{filter:drop-shadow(0 3px 4px rgba(0,0,0,.7)) drop-shadow(0 0 9px rgba(200,162,74,.85))}}
@keyframes efDeny{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}
@keyframes efFlare{from{opacity:.9;transform:scale(.7)}to{opacity:0;transform:scale(1.5)}}
#ef-skills .sk-pips{display:flex;gap:4px;margin-top:5px;height:8px}
#ef-skills .sk-pip{width:7px;height:7px;border-radius:50%;border:1px solid #5d4d2c;background:#17110a;box-sizing:border-box}
#ef-skills .sk-pip.on{background:radial-gradient(circle at 35% 30%,#f0d489,#a87e2c);border-color:#a87e2c;box-shadow:0 0 4px rgba(200,162,74,.6)}
#ef-skills .sk-cap{font-size:11px;letter-spacing:.06em;color:#9a8d6e;margin-top:3px;text-align:center;max-width:110px;line-height:1.25}
#ef-skills .sk-cap.lit{color:#cfc2a0}
#ef-skills .ef-tooltip{position:fixed;display:none;width:258px;z-index:80;pointer-events:none;background:rgba(16,12,7,.97);
  border:1px solid var(--panel-border,#4a3b22);box-shadow:0 10px 26px rgba(0,0,0,.8),inset 0 0 24px rgba(0,0,0,.5);padding:11px 13px;font-size:12.5px;line-height:1.5}
#ef-skills .ef-tooltip .tt-name{font-size:15.5px;font-variant:small-caps;letter-spacing:.06em}
#ef-skills .ef-tooltip .tt-kind{color:#8d8166;font-size:11px;letter-spacing:.1em;margin-bottom:6px}
#ef-skills .ef-tooltip .tt-desc{font-style:italic;color:#9c8f74;margin-bottom:6px}
#ef-skills .ef-tooltip .tt-cur{color:#a8b894;font-size:11.5px;margin-bottom:4px}
#ef-skills .ef-tooltip .tt-next{color:#cfc2a0}
#ef-skills .ef-tooltip .tt-next b{color:#efe6c8}
#ef-skills .ef-tooltip .tt-ab{color:#9c8f74;font-style:italic;font-size:11.5px;margin-top:4px}
#ef-skills .ef-tooltip .tt-ab span{font-style:normal;color:#8aa0b8}
#ef-skills .ef-tooltip .tt-req{margin-top:7px;font-size:11.5px;color:#8d8166;border-top:1px solid #2c2212;padding-top:6px}
#ef-skills .ef-tooltip .tt-req.bad{color:#c66a5a}
#ef-skills .ef-tooltip .tt-req.ok{color:#e0c987}
#ef-skills .ef-tooltip .tt-req.max{color:#b39bd0}
`;
    const st = document.createElement('style');
    st.id = 'ef-skills-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  function buildDOM() {
    root = document.createElement('div');
    root.id = 'ef-skills';
    root.addEventListener('contextmenu', (e) => e.preventDefault());

    const panel = document.createElement('div');
    panel.className = 'sk-panel ef-panel ef-scroll';
    root.appendChild(panel);

    const head = document.createElement('div');
    head.className = 'sk-head';
    head.innerHTML = `<div class="ef-title">Skills</div><div class="sk-class"></div>
      <div class="sk-points">Skill points <b>0</b></div>
      <div class="sk-hints"><span><span class="ef-kbd">K</span><span class="ef-kbd">Esc</span> close</span></div>`;
    panel.appendChild(head);
    pointsEl = head.querySelector('.sk-points');
    classEl = head.querySelector('.sk-class');

    const cols = document.createElement('div');
    cols.className = 'sk-cols';
    panel.appendChild(cols);

    // nodes grouped by branch, ordered by row
    const byBranch = { blade: [], sorcery: [], survival: [] };
    for (const node of Object.values(skillsData())) {
      (byBranch[node.branch] ?? (byBranch[node.branch] = [])).push(node);
    }
    for (const b of Object.keys(byBranch)) byBranch[b].sort((a, z) => (a.row ?? 0) - (z.row ?? 0));

    for (const branch of BRANCH_ORDER) {
      const meta = BRANCHES[branch];
      const col = document.createElement('div');
      col.className = 'sk-col';
      col.style.setProperty('--acc', meta.color);
      col.style.setProperty('--accGlow', meta.glow);
      col.innerHTML = `<div class="sk-col-head"><div class="sk-col-name">${esc(meta.name)}</div>
        <div class="sk-col-sub">${esc(meta.sub)}</div></div>`;
      cols.appendChild(col);

      for (const node of byBranch[branch] ?? []) {
        const cell = document.createElement('div');
        cell.className = (node.row ?? 0) === 0 ? 'sk-cell row0' : 'sk-cell';
        col.appendChild(cell);
        let linkEl = null;
        if ((node.row ?? 0) > 0) {
          linkEl = document.createElement('div');
          linkEl.className = 'sk-link';
          cell.appendChild(linkEl);
        }
        const btn = document.createElement('button');
        btn.className = 'sk-node';
        btn.type = 'button';
        const cv = document.createElement('canvas');
        btn.appendChild(cv);
        cell.appendChild(btn);
        const pipsBox = document.createElement('div');
        pipsBox.className = 'sk-pips';
        const pips = [];
        for (let r = 0; r < (node.maxRank ?? 1); r++) {
          const pip = document.createElement('span');
          pip.className = 'sk-pip';
          pipsBox.appendChild(pip);
          pips.push(pip);
        }
        cell.appendChild(pipsBox);
        const capEl = document.createElement('div');
        capEl.className = 'sk-cap';
        capEl.textContent = node.name;
        cell.appendChild(capEl);

        btn.addEventListener('click', () => tryRank(node));
        btn.addEventListener('pointerenter', () => { hoverSfx(); showTip(btn, node); });
        btn.addEventListener('pointerleave', hideTip);
        nodeCells.set(node.id, { node, btn, cv, pips, linkEl, capEl, key: '' });
      }
    }

    tip = document.createElement('div');
    tip.className = 'ef-tooltip';
    root.appendChild(tip);

    (document.getElementById('ui-root') || document.body).appendChild(root);
  }

  // ---------------------------------------------------------------- refresh
  function nodeState(node) {
    const rank = rankOf(node.id);
    const max = node.maxRank ?? 1;
    if (rank >= max) return 'maxed';
    if (rank > 0) return 'ranked';
    if (!prereqsMet(node)) return 'locked';
    return canRank(node) ? 'avail' : 'idle';
  }

  function refreshAll() {
    if (!root) return;
    const p = player();
    const pts = p.unspentSkill ?? 0;
    const b = pointsEl?.querySelector('b');
    if (b && b.textContent !== String(pts)) b.textContent = String(pts);
    pointsEl?.classList.toggle('zero', pts <= 0);
    if (classEl) {
      const cls = (Game.data?.CLASSES?.[p.clazz]) || CLASSES[p.clazz];
      const txt = `${cls?.name ?? p.clazz ?? ''} · Level ${p.level ?? 1}`;
      if (classEl.textContent !== txt) classEl.textContent = txt;
    }
    for (const cell of nodeCells.values()) {
      const node = cell.node;
      const rank = rankOf(node.id);
      const state = nodeState(node);
      const key = `${state}:${rank}`;
      if (cell.key !== key) {
        cell.key = key;
        paintRune(cell.cv, node, state);
        cell.btn.className = `sk-node ${state}`;
        cell.capEl.classList.toggle('lit', rank > 0 || state === 'avail');
        for (let i = 0; i < cell.pips.length; i++) cell.pips[i].classList.toggle('on', i < rank);
        if (cell.linkEl) {
          const lit = (node.requires ?? []).every((r) => rankOf(r) > 0);
          cell.linkEl.classList.toggle('lit', lit);
        }
      }
    }
    dirty = false;
  }

  // ------------------------------------------------------------- open/close
  function show() {
    if (!root || visible) return;
    visible = true;
    root.style.display = 'flex';
    requestAnimationFrame(() => root.classList.add('open'));
    refreshAll();
    sfx('ui_open');
  }
  function hide() {
    if (!root || !visible) return;
    visible = false;
    hideTip();
    root.classList.remove('open');
    root.style.display = 'none';
    sfx('ui_close');
  }
  function openUI() {
    const st = Game.state;
    if (!st || st.mode === MODES.SKILLS) return;
    st.setMode(MODES.SKILLS);
  }
  function closeUI() {
    const st = Game.state;
    if (st?.mode === MODES.SKILLS) st.setMode(MODES.PLAYING);
    else hide();
  }

  function onTick() {
    const st = Game.state, inp = Game.input;
    if (!st || !inp) return;
    const m = st.mode;
    if (m === MODES.SKILLS) {
      if (inp.pressed('skills') || inp.pressed('pause')) closeUI();
    } else if (m === MODES.PLAYING || m === MODES.INVENTORY || m === MODES.MAP || m === MODES.JOURNAL) {
      if (inp.pressed('skills')) openUI();
    }
    if (visible && dirty) refreshAll();
  }

  // -------------------------------------------------------------- module api
  return {
    name: 'skillsUI',

    init() {
      injectStyle();
      buildDOM();
      bus.on(EVT.MODE_CHANGED, ({ mode }) => {
        if (mode === MODES.SKILLS) show();
        else hide();
      });
      const markDirty = () => { if (visible) refreshAll(); else dirty = true; };
      for (const e of [EVT.LEVEL_UP, EVT.ATTR_CHANGED, EVT.XP_GAINED, EVT.GAME_LOADED, EVT.GAME_STARTED]) {
        bus.on(e, markDirty);
      }
      bus.on(EVT.TICK, onTick);
    },

    open: openUI,
    close: closeUI,
    isOpen: () => visible,
    refresh: refreshAll,
  };
}
