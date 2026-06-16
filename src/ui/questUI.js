// ui/questUI.js — journal screen: quest log with stages/rewards + readable lore tab (owner: quest-ui agent)
import { bus, EVT } from '../core/events.js';
import { MODES } from '../core/gameState.js';

const ACT_ROMAN = { 1: 'I', 2: 'II', 3: 'III' };

export function createQuestUI(Game) {
  let root = null, tabQuestsBtn = null, tabLoreBtn = null, listEl = null, detailEl = null;

  let visible = false;
  let tab = 'quests';            // 'quests' | 'lore'
  let selQuest = null;
  let selBook = null;
  let tracked = null;            // locally-preferred tracked quest id
  const progCache = new Map();   // questId -> {stage, have, need}
  const badgeCache = new Map();

  const sfx = (name) => bus.emit(EVT.SFX, { name });
  const QUESTS = () => Game.data?.QUESTS || {};
  const NPCS = () => Game.data?.NPCS || {};
  const ITEMS = () => Game.data?.ITEMS || {};
  const LORE = () => Game.data?.LORE || {};
  const qstates = () => Game.state?.player?.quests || {};
  const tierColor = (t) => Game.data?.BALANCE?.tierColor?.[t] || '#9aa0a6';

  // ------------------------------------------------------------ icons (shared painter via registry, local fallback)
  function rewardIcon(def, size) {
    const ext = Game.ui?.icons?.iconFor || Game.ui?.shopUI?.iconFor;
    if (typeof ext === 'function') {
      try {
        const c = ext(def, size);
        if (c) return c;
      } catch (err) { /* fall through to badge */ }
    }
    const key = (def?.id || '?') + '|' + size;
    let c = badgeCache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d');
    x.fillStyle = 'rgba(20,15,9,.9)';
    x.fillRect(0, 0, size, size);
    x.strokeStyle = tierColor(def?.tier);
    x.lineWidth = Math.max(1, size / 16);
    x.strokeRect(1, 1, size - 2, size - 2);
    x.fillStyle = '#d8cdb4';
    x.font = `${Math.round(size * 0.52)}px Palatino, Georgia, serif`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText((def?.name || '?')[0], size / 2, size / 2 + 1);
    badgeCache.set(key, c);
    return c;
  }

  // ------------------------------------------------------------ dom
  function injectStyle() {
    if (document.getElementById('questui-style')) return;
    const s = document.createElement('style');
    s.id = 'questui-style';
    s.textContent = `
#questui-root { position: fixed; inset: 0; z-index: 60; display: none;
  align-items: center; justify-content: center; background: rgba(5,4,2,.55); }
#questui-root.on { display: flex; }
#questui-root .qj-panel { width: min(980px, 96vw); height: min(680px, 92vh);
  display: flex; flex-direction: column; padding: 18px 22px 14px; }
#questui-root .qj-head { display: flex; align-items: baseline; gap: 22px;
  padding-bottom: 10px; margin-bottom: 12px;
  background: linear-gradient(90deg, var(--gold-dim), rgba(138,111,51,0)) bottom left / 100% 1px no-repeat; }
#questui-root .qj-tabs { display: flex; gap: 4px; }
#questui-root .qj-tab { background: none; border: none; cursor: pointer; padding: 4px 12px;
  font-family: inherit; font-size: 14px; color: #8d8168; font-variant: small-caps;
  letter-spacing: .14em; }
#questui-root .qj-tab:hover { color: var(--parchment); }
#questui-root .qj-tab.on { color: var(--gold);
  background: linear-gradient(90deg, rgba(138,111,51,0), var(--gold-dim), rgba(138,111,51,0)) bottom left / 100% 1px no-repeat; }
#questui-root .qj-hint { margin-left: auto; display: flex; gap: 12px; font-size: 11px;
  opacity: .55; letter-spacing: .05em; align-items: center; }
#questui-root .qj-body { display: flex; gap: 0; flex: 1; min-height: 0; }
#questui-root .qj-list { flex: 0 0 290px; overflow-y: auto; padding-right: 10px; }
#questui-root .qj-div { width: 1px; margin: 0 16px;
  background: linear-gradient(180deg, rgba(74,59,34,0), var(--panel-border) 18%, var(--panel-border) 82%, rgba(74,59,34,0)); }
#questui-root .qj-detail { flex: 1; overflow-y: auto; min-width: 0; padding-right: 8px; }
#questui-root .qj-sec { font-variant: small-caps; letter-spacing: .18em; font-size: 12px;
  color: #8d8168; margin: 14px 0 6px 2px; }
#questui-root .qj-sec:first-child { margin-top: 2px; }
#questui-root .qj-q { display: flex; align-items: center; gap: 9px; padding: 7px 9px;
  cursor: pointer; border-left: 3px solid transparent; font-size: 14px; color: var(--parchment); }
#questui-root .qj-q:hover { background: rgba(200,162,74,.07); }
#questui-root .qj-q.sel { background: rgba(200,162,74,.13); border-left-color: var(--gold); }
#questui-root .qj-q .qj-dot { font-size: 11px; flex: 0 0 auto; }
#questui-root .qj-q.main .qj-dot { color: var(--gold); }
#questui-root .qj-q.side .qj-dot { color: #b9bdc4; }
#questui-root .qj-q.over { opacity: .5; }
#questui-root .qj-q .qj-track-mark { margin-left: auto; color: var(--gold); font-size: 11px; }
#questui-root .qj-q .qj-fail { margin-left: auto; color: var(--blood); font-size: 11px; }
#questui-root .qj-empty { color: #756a55; font-style: italic; font-size: 13.5px; padding: 8px 4px; }
#questui-root .qj-name { color: var(--gold); font-size: 22px; font-variant: small-caps;
  letter-spacing: .06em; margin-bottom: 2px; text-shadow: 0 1px 3px #000; }
#questui-root .qj-meta { color: #8d8168; font-variant: small-caps; letter-spacing: .1em;
  font-size: 12.5px; margin-bottom: 12px; }
#questui-root .qj-desc { color: #b8ac90; font-style: italic; font-size: 14px; line-height: 1.6;
  margin-bottom: 14px; }
#questui-root .qj-sthead { font-variant: small-caps; letter-spacing: .16em; font-size: 12px;
  color: #8d8168; margin: 12px 0 7px;
  background: linear-gradient(90deg, var(--panel-border), rgba(74,59,34,0)) bottom left / 100% 1px no-repeat;
  padding-bottom: 5px; }
#questui-root .qj-st { display: flex; gap: 10px; padding: 4px 0; font-size: 14px;
  align-items: baseline; }
#questui-root .qj-st .qj-st-ico { flex: 0 0 14px; text-align: center; }
#questui-root .qj-st.done { color: #756a55; }
#questui-root .qj-st.done .qj-st-ico { color: var(--gold-dim); }
#questui-root .qj-st.cur { color: var(--gold); text-shadow: 0 0 10px rgba(200,162,74,.25); }
#questui-root .qj-st.cur .qj-st-ico { color: var(--gold); }
#questui-root .qj-st .qj-st-prog { color: var(--parchment); opacity: .8; font-size: 12.5px; }
#questui-root .qj-st-hint { color: #756a55; font-style: italic; font-size: 12.5px;
  margin: 0 0 4px 24px; }
#questui-root .qj-done-line { color: var(--gold-dim); font-variant: small-caps;
  letter-spacing: .14em; margin-top: 6px; }
#questui-root .qj-fail-line { color: var(--blood); font-variant: small-caps;
  letter-spacing: .14em; margin-top: 6px; }
#questui-root .qj-rw { display: flex; align-items: center; gap: 9px; flex-wrap: wrap;
  margin-top: 6px; }
#questui-root .qj-rw-chip { font-size: 13px; color: var(--gold); padding: 3px 9px;
  border: 1px solid var(--panel-border); background: rgba(200,162,74,.06); }
#questui-root .qj-rw-slot { position: relative; width: 34px; height: 34px;
  border: 1px solid var(--panel-border); background: rgba(20,15,9,.8);
  display: flex; align-items: center; justify-content: center; }
#questui-root .qj-rw-slot .qj-rw-n { position: absolute; bottom: -1px; right: 1px;
  font-size: 10px; color: var(--parchment); text-shadow: 0 1px 2px #000; }
#questui-root .qj-trackrow { margin-top: 16px; }
#questui-root .qj-page { background: linear-gradient(160deg, #ddd2b8, #cabd9e 70%, #c0b292);
  color: #241c10; padding: 26px 30px 30px; min-height: 100%;
  box-shadow: inset 0 0 46px rgba(96,74,40,.35), 0 4px 18px rgba(0,0,0,.5); }
#questui-root .qj-page-title { font-variant: small-caps; letter-spacing: .1em; font-size: 21px;
  color: #4a3414; margin-bottom: 4px; }
#questui-root .qj-page-rule { height: 1px; margin: 8px 0 16px;
  background: linear-gradient(90deg, #8a6f33, rgba(138,111,51,0)); }
#questui-root .qj-page-text { font-size: 15px; line-height: 1.65; white-space: pre-wrap; }
#questui-root .qj-page-text::first-letter { float: left; font-size: 46px; line-height: .85;
  padding: 3px 8px 0 0; color: #6b2a18; font-weight: bold; }
#questui-root .qj-book { padding: 7px 9px; cursor: pointer; font-size: 14px;
  color: var(--parchment); border-left: 3px solid transparent; }
#questui-root .qj-book:hover { background: rgba(200,162,74,.07); }
#questui-root .qj-book.sel { background: rgba(200,162,74,.13); border-left-color: var(--gold); }
#questui-root .qj-book .qj-book-ico { color: var(--gold-dim); margin-right: 8px; }
`;
    document.head.appendChild(s);
  }

  function buildDom() {
    injectStyle();
    root = document.createElement('div');
    root.id = 'questui-root';

    const panel = document.createElement('div');
    panel.className = 'ef-panel qj-panel';

    const head = document.createElement('div');
    head.className = 'qj-head';
    const title = document.createElement('div');
    title.className = 'ef-title';
    title.textContent = 'Journal';
    const tabs = document.createElement('div');
    tabs.className = 'qj-tabs';
    tabQuestsBtn = document.createElement('button');
    tabQuestsBtn.type = 'button';
    tabQuestsBtn.className = 'qj-tab on';
    tabQuestsBtn.textContent = 'Quests';
    tabLoreBtn = document.createElement('button');
    tabLoreBtn.type = 'button';
    tabLoreBtn.className = 'qj-tab';
    tabLoreBtn.textContent = 'Lore';
    tabQuestsBtn.addEventListener('click', () => setTab('quests'));
    tabLoreBtn.addEventListener('click', () => setTab('lore'));
    tabs.appendChild(tabQuestsBtn);
    tabs.appendChild(tabLoreBtn);
    const hint = document.createElement('div');
    hint.className = 'qj-hint';
    hint.innerHTML =
      '<span><span class="ef-kbd">J</span> close</span>' +
      '<span><span class="ef-kbd">Esc</span> close</span>';
    head.appendChild(title);
    head.appendChild(tabs);
    head.appendChild(hint);

    const body = document.createElement('div');
    body.className = 'qj-body';
    listEl = document.createElement('div');
    listEl.className = 'qj-list ef-scroll';
    const div = document.createElement('div');
    div.className = 'qj-div';
    detailEl = document.createElement('div');
    detailEl.className = 'qj-detail ef-scroll';
    body.appendChild(listEl);
    body.appendChild(div);
    body.appendChild(detailEl);

    panel.appendChild(head);
    panel.appendChild(body);
    root.appendChild(panel);
    (document.getElementById('ui-root') || document.body).appendChild(root);
  }

  // ------------------------------------------------------------ quests tab
  function questEntries() {
    const out = { active: [], over: [] };
    for (const [qid, st] of Object.entries(qstates())) {
      if (!st) continue;
      const data = QUESTS()[qid] || null;
      const rec = { qid, st, data };
      if (st.status === 'active') out.active.push(rec);
      else out.over.push(rec);
    }
    const order = (r) => {
      const main = r.data?.kind === 'main' ? 0 : 1;
      const act = r.data?.act || 9;
      return main * 100 + act;
    };
    const byName = (a, b) => (a.data?.name || a.qid).localeCompare(b.data?.name || b.qid);
    out.active.sort((a, b) => order(a) - order(b) || byName(a, b));
    out.over.sort((a, b) => order(a) - order(b) || byName(a, b));
    return out;
  }

  function renderQuestList() {
    const { active, over } = questEntries();
    const nodes = [];

    const addRow = (rec, isOver) => {
      const kind = rec.data?.kind === 'main' ? 'main' : 'side';
      const row = document.createElement('div');
      row.className = 'qj-q ' + kind + (rec.qid === selQuest ? ' sel' : '') + (isOver ? ' over' : '');
      const dot = document.createElement('span');
      dot.className = 'qj-dot';
      dot.textContent = kind === 'main' ? '◆' : '◇';
      const nm = document.createElement('span');
      nm.textContent = rec.data?.name || rec.qid;
      row.appendChild(dot);
      row.appendChild(nm);
      if (!isOver && rec.qid === tracked) {
        const tm = document.createElement('span');
        tm.className = 'qj-track-mark';
        tm.textContent = '◈';
        row.appendChild(tm);
      }
      if (rec.st.status === 'failed') {
        const fm = document.createElement('span');
        fm.className = 'qj-fail';
        fm.textContent = '✕';
        row.appendChild(fm);
      }
      row.addEventListener('click', () => {
        if (selQuest === rec.qid) return;
        selQuest = rec.qid;
        sfx('ui_click');
        renderQuestList();
        renderQuestDetail();
      });
      row.addEventListener('mouseenter', () => sfx('ui_hover'));
      nodes.push(row);
    };

    if (active.length) {
      const h = document.createElement('div');
      h.className = 'qj-sec';
      h.textContent = 'Active';
      nodes.push(h);
      for (const r of active) addRow(r, false);
    }
    if (over.length) {
      const h = document.createElement('div');
      h.className = 'qj-sec';
      h.textContent = 'Completed';
      nodes.push(h);
      for (const r of over) addRow(r, true);
    }
    if (!nodes.length) {
      const e = document.createElement('div');
      e.className = 'qj-empty';
      e.textContent = 'No work yet. The village will find some for a stranger soon enough.';
      nodes.push(e);
    }
    listEl.replaceChildren(...nodes);
  }

  function itemCount(id) {
    const inv = Game.systems?.inventory;
    if (typeof inv?.count === 'function') {
      try {
        const n = inv.count(id);
        if (typeof n === 'number') return n;
      } catch (err) { /* fall through */ }
    }
    let n = 0;
    for (const e of Game.state?.player?.inventory || []) {
      if (e && e.id === id) n += e.count || 1;
    }
    return n;
  }

  function stageProgress(qid, st, stage, stageIdx) {
    const pc = progCache.get(qid);
    if (pc && pc.stage === stageIdx && pc.need > 0) return { have: pc.have, need: pc.need };
    const pr = st.progress;
    if (pr && typeof pr.have === 'number' && typeof pr.need === 'number' && pr.need > 0) {
      return { have: pr.have, need: pr.need };
    }
    if (stage?.type === 'collect' && stage.count > 1) {
      return { have: Math.min(itemCount(stage.item), stage.count), need: stage.count };
    }
    if ((stage?.type === 'kill' || stage?.type === 'use') && stage.count > 1) {
      return null; // engine-tracked; only show when an OBJECTIVE_PROGRESS arrived
    }
    return null;
  }

  function stageHint(stage) {
    if (!stage) return '';
    const m = stage.marker;
    let s = '';
    if (m?.type === 'npc' && m.id) {
      const n = NPCS()[m.id];
      s = n ? `Seek ${n.name}${n.title ? ', ' + n.title.toLowerCase() : ''}. ` : '';
    }
    if (m) s += 'Marked on your map.';
    if (stage.night) s += ' Go by night.';
    return s;
  }

  function giverLine(data) {
    const g = NPCS()[data?.giver];
    if (!g) return '';
    return ` · Given by ${g.name}${g.title ? ' — ' + g.title : ''}`;
  }

  function renderQuestDetail() {
    if (!selQuest) {
      detailEl.innerHTML = '<div class="qj-empty">The page is blank. Take up a task, and it will be written here.</div>';
      return;
    }
    const st = qstates()[selQuest];
    const data = QUESTS()[selQuest];
    if (!st) { selQuest = null; renderQuestDetail(); return; }

    const name = data?.name || selQuest;
    const isMain = data?.kind === 'main';
    const meta = (isMain ? `Main Quest · Act ${ACT_ROMAN[data?.act] || data?.act || '?'}` : 'Side Quest') + giverLine(data);
    const cur = st.stage ?? 0;
    const isOver = st.status !== 'active';
    const stages = Array.isArray(data?.stages) ? data.stages : [];

    const frag = document.createDocumentFragment();
    const h = document.createElement('div');
    h.className = 'qj-name';
    h.textContent = name;
    frag.appendChild(h);
    const m = document.createElement('div');
    m.className = 'qj-meta';
    m.textContent = meta;
    frag.appendChild(m);
    if (data?.desc) {
      const d = document.createElement('div');
      d.className = 'qj-desc';
      d.textContent = data.desc;
      frag.appendChild(d);
    }

    const sh = document.createElement('div');
    sh.className = 'qj-sthead';
    sh.textContent = 'Undertakings';
    frag.appendChild(sh);

    const lastShown = isOver ? stages.length - 1 : Math.min(cur, stages.length - 1);
    for (let i = 0; i <= lastShown; i++) {
      const stage = stages[i];
      if (!stage) continue;
      const doneStage = isOver ? (st.status === 'done' || i < cur) : i < cur;
      const isCur = !isOver && i === cur;
      const row = document.createElement('div');
      row.className = 'qj-st ' + (isCur ? 'cur' : 'done');
      const ico = document.createElement('span');
      ico.className = 'qj-st-ico';
      ico.textContent = isCur ? '►' : (doneStage ? '✓' : '✕');
      const tx = document.createElement('span');
      tx.textContent = stage.objective || '…';
      row.appendChild(ico);
      row.appendChild(tx);
      if (isCur) {
        const prog = stageProgress(selQuest, st, stage, i);
        if (prog) {
          const pr = document.createElement('span');
          pr.className = 'qj-st-prog';
          pr.textContent = `(${prog.have}/${prog.need})`;
          row.appendChild(pr);
        }
      }
      frag.appendChild(row);
      if (isCur) {
        const hint = stageHint(stage);
        if (hint) {
          const hn = document.createElement('div');
          hn.className = 'qj-st-hint';
          hn.textContent = hint;
          frag.appendChild(hn);
        }
      }
    }
    if (st.status === 'done') {
      const dl = document.createElement('div');
      dl.className = 'qj-done-line';
      dl.textContent = '— done —';
      frag.appendChild(dl);
    } else if (st.status === 'failed') {
      const dl = document.createElement('div');
      dl.className = 'qj-fail-line';
      dl.textContent = '— failed —';
      frag.appendChild(dl);
    }

    // rewards
    const rw = data?.rewards;
    if (rw && (rw.xp || rw.gold || rw.items?.length)) {
      const rh = document.createElement('div');
      rh.className = 'qj-sthead';
      rh.textContent = st.status === 'done' ? 'Rewarded' : 'Reward';
      frag.appendChild(rh);
      const row = document.createElement('div');
      row.className = 'qj-rw';
      if (rw.xp) {
        const c = document.createElement('span');
        c.className = 'qj-rw-chip';
        c.textContent = `✦ ${rw.xp} XP`;
        row.appendChild(c);
      }
      if (rw.gold) {
        const c = document.createElement('span');
        c.className = 'qj-rw-chip';
        c.textContent = `${rw.gold}g`;
        row.appendChild(c);
      }
      for (const it of rw.items || []) {
        const def = ITEMS()[it.id];
        if (!def) continue;
        const slot = document.createElement('span');
        slot.className = 'qj-rw-slot';
        slot.style.borderColor = tierColor(def.tier);
        slot.title = def.name + (it.count > 1 ? ` ×${it.count}` : '');
        slot.appendChild(rewardIcon(def, 26));
        if (it.count > 1) {
          const n = document.createElement('span');
          n.className = 'qj-rw-n';
          n.textContent = '×' + it.count;
          slot.appendChild(n);
        }
        row.appendChild(slot);
      }
      frag.appendChild(row);
    }

    if (!isOver) {
      const tr = document.createElement('div');
      tr.className = 'qj-trackrow';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ef-btn' + (tracked === selQuest ? ' primary' : '');
      btn.textContent = tracked === selQuest ? '◈ Tracking' : 'Track';
      btn.addEventListener('click', () => {
        tracked = tracked === selQuest ? null : selQuest;
        sfx('ui_click');
        renderQuestList();
        renderQuestDetail();
      });
      tr.appendChild(btn);
      frag.appendChild(tr);
    }

    detailEl.replaceChildren(frag);
  }

  // ------------------------------------------------------------ lore tab
  function renderLoreList() {
    const books = Array.isArray(LORE().books) ? LORE().books : [];
    const nodes = [];
    const h = document.createElement('div');
    h.className = 'qj-sec';
    h.textContent = 'Writings';
    nodes.push(h);
    for (const b of books) {
      const row = document.createElement('div');
      row.className = 'qj-book' + (b.id === selBook ? ' sel' : '');
      const ico = document.createElement('span');
      ico.className = 'qj-book-ico';
      ico.textContent = '❧';
      row.appendChild(ico);
      row.appendChild(document.createTextNode(b.title || b.id));
      row.addEventListener('click', () => {
        if (selBook === b.id) return;
        selBook = b.id;
        sfx('ui_click');
        renderLoreList();
        renderLorePage();
      });
      row.addEventListener('mouseenter', () => sfx('ui_hover'));
      nodes.push(row);
    }
    if (books.length === 0) {
      const e = document.createElement('div');
      e.className = 'qj-empty';
      e.textContent = 'Nothing readable yet.';
      nodes.push(e);
    }
    listEl.replaceChildren(...nodes);
  }

  function renderLorePage() {
    const books = Array.isArray(LORE().books) ? LORE().books : [];
    const b = books.find((x) => x.id === selBook) || books[0];
    if (!b) {
      detailEl.innerHTML = '<div class="qj-empty">The shelf is bare.</div>';
      return;
    }
    selBook = b.id;
    const page = document.createElement('div');
    page.className = 'qj-page';
    const t = document.createElement('div');
    t.className = 'qj-page-title';
    t.textContent = b.title || '';
    const rule = document.createElement('div');
    rule.className = 'qj-page-rule';
    const tx = document.createElement('div');
    tx.className = 'qj-page-text';
    tx.textContent = b.text || '';
    page.appendChild(t);
    page.appendChild(rule);
    page.appendChild(tx);
    detailEl.replaceChildren(page);
  }

  // ------------------------------------------------------------ render / tabs / open-close
  function setTab(t) {
    if (tab === t) return;
    tab = t;
    sfx('ui_click');
    render();
  }

  function render() {
    tabQuestsBtn.classList.toggle('on', tab === 'quests');
    tabLoreBtn.classList.toggle('on', tab === 'lore');
    if (tab === 'quests') {
      if (!selQuest || !qstates()[selQuest]) {
        const { active, over } = questEntries();
        selQuest = tracked && qstates()[tracked] ? tracked
          : (active[0]?.qid || over[0]?.qid || null);
      }
      renderQuestList();
      renderQuestDetail();
    } else {
      renderLoreList();
      renderLorePage();
    }
  }

  function show() {
    if (visible) return;
    visible = true;
    render();
    root.classList.add('on');
    sfx('ui_open');
  }

  function hideSilent() {
    if (!visible) return;
    visible = false;
    root.classList.remove('on');
  }

  function open(whichTab) {
    if (whichTab === 'quests' || whichTab === 'lore') tab = whichTab;
    if (Game.state && Game.state.mode !== MODES.JOURNAL) Game.state.setMode(MODES.JOURNAL);
  }

  function close() {
    if (Game.state?.mode === MODES.JOURNAL) {
      sfx('ui_close');
      Game.state.setMode(MODES.PLAYING);
    } else {
      hideSilent();
    }
  }

  function onTick() {
    const ip = Game.input;
    const mode = Game.state?.mode;
    if (mode === MODES.PLAYING) {
      if (ip?.pressed?.('journal')) open();
    } else if (mode === MODES.JOURNAL) {
      if (ip?.pressed?.('journal') || ip?.pressed?.('pause')) close();
    } else if (mode === MODES.INVENTORY || mode === MODES.SKILLS || mode === MODES.MAP) {
      if (ip?.pressed?.('journal')) open();   // cross-open from sibling full-screen UIs
    }
  }

  return {
    name: 'questUI',

    init() {
      buildDom();

      bus.on(EVT.MODE_CHANGED, ({ mode }) => {
        if (mode === MODES.JOURNAL) show();
        else hideSilent();
      });

      bus.on(EVT.OBJECTIVE_PROGRESS, (p) => {
        if (!p?.questId) return;
        progCache.set(p.questId, { stage: p.stage ?? 0, have: p.have ?? 0, need: p.need ?? 0 });
        if (visible && tab === 'quests' && selQuest === p.questId) renderQuestDetail();
      });

      bus.on(EVT.QUEST_STARTED, (p) => {
        if (p?.questId && !selQuest) selQuest = p.questId;
        if (visible && tab === 'quests') render();
      });

      bus.on(EVT.QUEST_ADVANCED, (p) => {
        if (p?.questId) progCache.delete(p.questId);
        if (visible && tab === 'quests') render();
      });

      bus.on(EVT.QUEST_COMPLETED, (p) => {
        if (p?.questId) {
          progCache.delete(p.questId);
          if (tracked === p.questId) tracked = null;
        }
        if (visible && tab === 'quests') render();
      });

      bus.on(EVT.GAME_LOADED, () => {
        progCache.clear();
        tracked = null;
        selQuest = null;
        if (visible) render();
      });

      bus.on(EVT.TICK, onTick);
    },

    open,
    close,
    toggle() { (Game.state?.mode === MODES.JOURNAL ? close : open)(); },
    isOpen: () => visible,
    trackedQuest: () => tracked,
  };
}
