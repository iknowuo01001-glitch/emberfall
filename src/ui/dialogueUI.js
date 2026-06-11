// ui/dialogueUI.js — cinematic dialogue overlay: letterbox bars, typewriter lines, numbered choices (owner: dialogue-ui agent)
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';

const CPS = 28;             // typewriter characters per second
const END_RE = /\b(leave|farewell|goodbye|good-?bye|begone|another time|not now|nothing more|never ?mind|i (should|must) go|safe roads|walk warm|end)\b/i;

export function createDialogueUI(Game) {
  let root = null, barTop = null, barBot = null, panel = null;
  let spkName = null, spkTitle = null, textSpan = null, caret = null, choicesEl = null;

  let visible = false;
  let fullText = '';
  let revealAcc = 0;          // fractional chars revealed
  let lastN = -1;             // last written char count
  let typing = false;
  let choices = [];
  let choicesShown = false;
  let curTitle = '';
  let lastSpeaker = null;
  let lastEscMs = -1e9;

  const sfx = (name) => bus.emit(EVT.SFX, { name });
  const dlg = () => Game.systems?.dialogue;

  // ------------------------------------------------------------ dom
  function injectStyle() {
    if (document.getElementById('dlgui-style')) return;
    const s = document.createElement('style');
    s.id = 'dlgui-style';
    s.textContent = `
#dlgui-root { position: fixed; inset: 0; pointer-events: none; z-index: 40; }
#dlgui-root .dlg-bar { position: absolute; left: 0; right: 0; height: 11vh; background: #000;
  transition: transform .55s cubic-bezier(.33,0,.2,1); pointer-events: auto; }
#dlgui-root .dlg-bar.top { top: 0; transform: translateY(-102%);
  box-shadow: 0 6px 24px rgba(0,0,0,.55); }
#dlgui-root .dlg-bar.bot { bottom: 0; transform: translateY(102%);
  box-shadow: 0 -6px 24px rgba(0,0,0,.55); }
#dlgui-root.open .dlg-bar { transform: translateY(0); }
#dlgui-root .dlg-panel { position: absolute; left: 50%; bottom: calc(11vh + 14px);
  transform: translate(-50%, 26px); width: min(860px, 94vw); opacity: 0;
  transition: opacity .35s ease .12s, transform .45s ease .12s; pointer-events: auto;
  background: var(--panel); border: 1px solid var(--panel-border);
  padding: 15px 26px 11px; cursor: pointer;
  box-shadow: 0 12px 44px rgba(0,0,0,.7), inset 0 0 70px rgba(0,0,0,.35); }
#dlgui-root.open .dlg-panel { opacity: 1; transform: translate(-50%, 0); }
#dlgui-root:not(.open) .dlg-panel, #dlgui-root:not(.open) .dlg-bar { pointer-events: none; }
#dlgui-root .dlg-speaker { font-variant: small-caps; letter-spacing: .14em; color: var(--gold);
  font-size: 17px; padding-bottom: 6px; margin-bottom: 9px;
  background: linear-gradient(90deg, var(--gold-dim), rgba(138,111,51,0)) bottom left / 100% 1px no-repeat; }
#dlgui-root .dlg-speaker .dlg-title { color: var(--gold-dim); font-size: 13px; letter-spacing: .1em; margin-left: 10px; }
#dlgui-root .dlg-text { font-size: 16.5px; line-height: 1.6; color: var(--parchment);
  min-height: 3.3em; text-shadow: 0 1px 2px #000; cursor: pointer; }
#dlgui-root .dlg-caret { display: inline-block; width: .5em; color: var(--gold);
  animation: dlgCaret 1s steps(2) infinite; }
@keyframes dlgCaret { 50% { opacity: 0; } }
#dlgui-root .dlg-choices { display: flex; flex-direction: column; gap: 6px; margin-top: 12px;
  opacity: 0; pointer-events: none; transition: opacity .25s ease; }
#dlgui-root .dlg-choices.on { opacity: 1; pointer-events: auto; }
#dlgui-root .dlg-choice { display: flex; align-items: center; gap: 11px; width: 100%;
  text-align: left; font-size: 14.5px; }
#dlgui-root .dlg-choice .dlg-num { flex: 0 0 auto; }
#dlgui-root .dlg-choice .dlg-cost { margin-left: auto; color: var(--gold-dim); font-size: 12.5px; }
#dlgui-root .dlg-choice.disabled { opacity: .42; pointer-events: none; filter: saturate(.35); }
#dlgui-root .dlg-hint { display: flex; gap: 14px; justify-content: flex-end; align-items: center;
  margin-top: 9px; opacity: .5; font-size: 11px; letter-spacing: .06em; color: var(--parchment); }
`;
    document.head.appendChild(s);
  }

  function buildDom() {
    injectStyle();
    root = document.createElement('div');
    root.id = 'dlgui-root';

    barTop = document.createElement('div');
    barTop.className = 'dlg-bar top';
    barBot = document.createElement('div');
    barBot.className = 'dlg-bar bot';

    panel = document.createElement('div');
    panel.className = 'dlg-panel ef-panel';

    const spk = document.createElement('div');
    spk.className = 'dlg-speaker';
    spkName = document.createElement('span');
    spkTitle = document.createElement('span');
    spkTitle.className = 'dlg-title';
    spk.appendChild(spkName);
    spk.appendChild(spkTitle);

    const txt = document.createElement('div');
    txt.className = 'dlg-text';
    textSpan = document.createElement('span');
    caret = document.createElement('span');
    caret.className = 'dlg-caret';
    caret.textContent = '▌';
    txt.appendChild(textSpan);
    txt.appendChild(caret);

    choicesEl = document.createElement('div');
    choicesEl.className = 'dlg-choices';

    const hint = document.createElement('div');
    hint.className = 'dlg-hint';
    hint.innerHTML =
      '<span><span class="ef-kbd">Space</span> skip</span>' +
      '<span><span class="ef-kbd">1–9</span> choose</span>' +
      '<span><span class="ef-kbd">Esc</span> leave</span>';

    panel.appendChild(spk);
    panel.appendChild(txt);
    panel.appendChild(choicesEl);
    panel.appendChild(hint);

    root.appendChild(barTop);
    root.appendChild(barBot);
    root.appendChild(panel);
    (document.getElementById('ui-root') || document.body).appendChild(root);

    // click anywhere on the panel / bars: skip typewriter, or continue when no choices
    const clickAdvance = () => {
      if (!visible) return;
      if (typing) skipReveal();
      else if (!choices.length) tryContinue();
    };
    panel.addEventListener('mousedown', clickAdvance);
    barTop.addEventListener('mousedown', clickAdvance);
    barBot.addEventListener('mousedown', clickAdvance);
  }

  // ------------------------------------------------------------ flow
  function show() {
    if (visible) return;
    visible = true;
    root.classList.add('open');
    sfx('ui_open');
  }

  function hide(silent) {
    if (!visible) return;
    visible = false;
    root.classList.remove('open');
    if (!silent) sfx('ui_close');
  }

  function setLine(p) {
    if (!p) return;
    const name = p.speaker ?? lastSpeaker ?? '';
    if (name !== lastSpeaker) {
      lastSpeaker = name;
      spkName.textContent = name;
      spkTitle.textContent = curTitle && name ? '— ' + curTitle : '';
      spkName.parentElement.style.display = name ? '' : 'none';
    }
    fullText = String(p.text ?? '');
    revealAcc = 0;
    lastN = -1;
    typing = true;
    caret.style.display = '';
    choices = Array.isArray(p.choices) ? p.choices : [];
    choicesShown = false;
    renderChoices();
    writeReveal(0);
  }

  function renderChoices() {
    choicesEl.classList.remove('on');
    const btns = [];
    for (let i = 0; i < choices.length; i++) {
      const c = choices[i] || {};
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ef-btn dlg-choice' + (c.disabled ? ' disabled' : '');
      const num = document.createElement('span');
      num.className = 'ef-kbd dlg-num';
      num.textContent = String(i + 1);
      const label = document.createElement('span');
      label.textContent = c.text ?? '…';
      b.appendChild(num);
      b.appendChild(label);
      const cost = c.cost ?? c.gold ?? c.price;
      if (typeof cost === 'number' && cost > 0) {
        const cs = document.createElement('span');
        cs.className = 'dlg-cost';
        cs.textContent = cost + 'g';
        b.appendChild(cs);
      }
      if (!c.disabled) {
        b.addEventListener('click', () => tryChoose(i));
        b.addEventListener('mouseenter', () => sfx('ui_hover'));
      }
      btns.push(b);
    }
    choicesEl.replaceChildren(...btns);
  }

  function revealChoices() {
    if (choicesShown) return;
    choicesShown = true;
    typing = false;
    caret.style.display = 'none';
    if (choices.length) choicesEl.classList.add('on');
  }

  function writeReveal(n) {
    if (n === lastN) return;
    lastN = n;
    textSpan.textContent = fullText.substring(0, n);
    if (n >= fullText.length) revealChoices();
  }

  function skipReveal() {
    revealAcc = fullText.length;
    writeReveal(fullText.length);
  }

  function tryChoose(i) {
    if (!visible || !choicesShown) return;
    const c = choices[i];
    if (!c || c.disabled) return;
    sfx('ui_click');
    dlg()?.choose?.(i);
  }

  function tryContinue() {
    const d = dlg();
    if (!d) return;
    if (typeof d.next === 'function') d.next();
    else if (typeof d.advance === 'function') d.advance();
    else if (typeof d.skip === 'function') d.skip();
  }

  // Esc: route through the engine — pick an ending choice rather than hard-closing.
  function escEnd() {
    const now = performance.now();
    if (now - lastEscMs < 350) return;
    lastEscMs = now;
    const d = dlg();
    if (choices.length) {
      let idx = -1;
      for (let i = 0; i < choices.length; i++) {
        const c = choices[i];
        if (!c || c.disabled) continue;
        if (c.end === true || END_RE.test(c.text || '')) { idx = i; break; }
      }
      if (idx < 0) {
        for (let i = choices.length - 1; i >= 0; i--) {
          if (choices[i] && !choices[i].disabled) { idx = i; break; }
        }
      }
      if (idx >= 0) {
        skipReveal();
        sfx('ui_click');
        d?.choose?.(idx);
        return;
      }
    }
    if (typeof d?.end === 'function') d.end();
    else if (typeof d?.stop === 'function') d.stop();
  }

  // ------------------------------------------------------------ per-frame (event-driven, zero alloc when idle)
  function onTick(p) {
    if (!visible) return;
    if (typing) {
      revealAcc += (p?.dt ?? 0.016) * CPS;
      const n = revealAcc >= fullText.length ? fullText.length : (revealAcc | 0);
      writeReveal(n);
    }
    if (Game.state?.mode === MODES.DIALOGUE && Game.input?.pressed?.('pause')) escEnd();
  }

  function onKeyDown(e) {
    if (!visible || Game.state?.mode !== MODES.DIALOGUE) return;
    if (e.repeat) return;
    if (e.code === 'Space' || e.code === 'Enter') {
      if (typing) skipReveal();
      else if (!choices.length) tryContinue();
      e.preventDefault();
    } else if (e.code.length === 6 && e.code.startsWith('Digit')) {
      const i = e.code.charCodeAt(5) - 49; // '1' -> 0
      if (i >= 0 && i <= 8) tryChoose(i);
    }
  }

  return {
    name: 'dialogueUI',

    init() {
      buildDom();

      bus.on(EVT.DIALOGUE_STARTED, (p) => {
        curTitle = Game.data?.NPCS?.[p?.npcId]?.title || '';
        lastSpeaker = null;
        setLine({ speaker: p?.npcName ?? '', text: '', choices: [] });
        show();
      });

      bus.on(EVT.DIALOGUE_LINE, (p) => {
        if (!visible) show();
        setLine(p);
      });

      bus.on(EVT.DIALOGUE_ENDED, () => hide(false));

      // belt and braces: if anything else yanks the mode away, fold the letterbox quietly
      bus.on(EVT.MODE_CHANGED, ({ mode }) => {
        if (mode !== MODES.DIALOGUE && visible) hide(true);
      });

      window.addEventListener('keydown', onKeyDown);
      bus.on(EVT.TICK, onTick);
    },

    isOpen: () => visible,
  };
}
