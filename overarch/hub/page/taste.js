'use strict';
const TasteLogic = { // no page in here, so Node can check it (tests/test_taste_page.py)
  // the size a picture is drawn at in a box: never cut off, never blown up soft; a tiny one grows by whole steps
  fit(w, h, W, H) {
    if (!(w > 0 && h > 0 && W > 0 && H > 0)) return { w: 0, h: 0, hard: false };
    const k = Math.min(W / w, H / h);
    if (k >= 2 && Math.max(w, h) <= 160) { const n = Math.min(8, Math.floor(k)); return { w: w * n, h: h * n, hard: true }; }
    const s = Math.min(1, k); return { w: Math.round(w * s), h: Math.round(h * s), hard: false };
  },
  // the box between two points of a picture, as parts of it; null when it is only a press
  box(a, b, r, least = 6) {
    const cut = (v) => Math.max(0, Math.min(1, v)), x1 = cut((Math.min(a.x, b.x) - r.left) / r.width), x2 = cut((Math.max(a.x, b.x) - r.left) / r.width);
    const y1 = cut((Math.min(a.y, b.y) - r.top) / r.height), y2 = cut((Math.max(a.y, b.y) - r.top) / r.height);
    if (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) < least || x2 <= x1 || y2 <= y1) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  },
  // what a key does. at: {board, one, field, sounds}. '' when it is not ours
  key(e, at) {
    if (e.isComposing || e.metaKey || e.altKey) return '';
    if (at.field) return e.key === 'Escape' ? 'leave' : '';
    if (e.ctrlKey) return at.board && !e.shiftKey && e.key.toLowerCase() === 'z' ? 'undo' : '';
    if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return e.key.slice(5).toLowerCase();
    if (e.key === 'Enter') return 'enter';
    if (e.key === 'Escape') return 'back';
    if (!at.board) return e.key.length === 1 && e.key !== ' ' ? 'search' : '';
    if (e.key === ' ') return at.sounds ? 'play' : '';
    if (/^[1-9]$/.test(e.key)) return e.key;
    return { y: 'yes', n: 'no', m: 'maybe' }[e.key.toLowerCase()] || '';
  },
  step(i, dir, n, cols) { // the next one of a grid; from nowhere it is the first
    if (!n) return -1; if (i < 0) return 0;
    const to = i + ({ left: -1, right: 1, up: -cols, down: cols }[dir] || 0);
    return to >= 0 && to < n ? to : i;
  },
  match(b, q) {
    const t = [b.title, b.question, b.project, b.find].join(' ').toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w));
  },
  time(ms) { const s = Math.round(ms / 1000); return ms < 9950 ? (ms / 1000).toFixed(1) + ' s' : s < 60 ? s + ' s' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); },
  shape(items) { // width by height of the stages of a board: that of its tallest picture, within reason
    const r = items.filter((i) => i.width && i.height).map((i) => i.width / i.height);
    return r.length ? Math.max(0.85, Math.min(1.9, Math.min(...r))) : 1.2;
  },
};
if (typeof module !== 'undefined') module.exports = TasteLogic;
else window.Taste = (() => {
  const { el, btn, icon, when } = Suite, L = TasteLogic, $ = (id) => document.getElementById(id);
  const UNDO = ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11']; // Lucide undo-2
  const REPEAT = ['m17 2l4 4l-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'm7 22l-4-4l4-4', 'M21 13v1a4 4 0 0 1-4 4H3'], STOP = ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z']; // Lucide repeat, square
  const VOTES = [['yes', 'Yes'], ['no', 'No'], ['maybe', 'Maybe']];
  const root = $('tasteview'), apps = $('appsview'), tabs = $('views'), q = $('q'), box = document.querySelector('.scroller');
  let view = 'apps', rev = -1, listed = null, cards = new Map(), at = '', all = false;
  let cur = null; // the open board: {b, tiles: Map, sel, one, real, ...its nodes}
  const drafts = new Map(); // board/picture -> what is typed and not kept yet
  let bg = 'dark'; try { bg = localStorage.getItem('taste-bg') || (document.documentElement.classList.contains('light') ? 'light' : 'dark'); } catch (e) { console.warn(e); }
  if (!['dark', 'light', 'checker'].includes(bg)) bg = 'dark';
  let volume = 70, again = false; try { const v = parseInt(localStorage.getItem('taste-volume'), 10); if (v >= 0 && v <= 100) volume = v; } catch (e) { console.warn(e); }

  const iconbtn = (what, title, run) => { const b = el('button', 'iconbtn'); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.append(icon(what)); b.onclick = run; return b; };
  const thing = (b) => b.kind === 'sounds' ? 'sound' : 'picture';
  const many = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
  const say = (t) => { $('say').textContent = t; };
  async function ask(word, args = {}) { // null: it did not work, and he has been told
    const r = await Suite.call('hub_taste', word, args);
    if (r && r.ok) { if (r.rev) rev = r.rev; return r; }
    Suite.toast((word === 'board' || word === 'boards' ? 'Could not open it: ' : 'Not saved: ') + (r && r.text || 'no answer from Overarch.'), { kind: 'error' });
    return null;
  }

  // ---- the two views
  function go(to) {
    if (to === view) { if (cur) back(); else box.scrollTop = 0; return; }
    view = to; Suite.pick(tabs, tabs.querySelector(`[data-v=${to}]`));
    if (q.value) { q.value = ''; if (to === 'taste') q.dispatchEvent(new Event('input')); }
    Suite.page(() => { apps.hidden = to !== 'apps'; root.hidden = to !== 'taste'; box.scrollTop = 0; if (to === 'taste') drawList(); else leave(); });
    if (to === 'taste') load();
  }
  let inSettings = false; // a press on the lit tab while Settings is open only closes Settings
  tabs.addEventListener('pointerdown', () => { inSettings = $('gear').getAttribute('aria-pressed') === 'true'; });
  tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !(inSettings && b.dataset.v === view)) go(b.dataset.v); inSettings = false; });

  // ---- the list
  async function load() { const r = await ask('boards'); if (r) { listed = r.boards; if (!cur && view === 'taste') Suite.list(root, drawList); } }
  function boardCard(b) {
    const c = el('section', 'card bcard' + (b.done ? ' done' : '') + (b.kind === 'sounds' ? ' waves' : '')), strip = el('div', 'strip'), foot = el('div', 'foot');
    c.tabIndex = 0; c.setAttribute('role', 'button'); c.dataset.id = b.id; c.setAttribute('aria-label', b.title + ', ' + many(b.count, thing(b)));
    for (const p of b.pictures) {
      const d = el('div'); d.dataset.v = p.verdict || 'none'; if (!b.done || !b.judged) delete d.dataset.v;
      if (p.small) { const i = el('img'); i.alt = ''; i.draggable = false; i.decoding = 'async'; i.onerror = () => i.replaceWith(icon(thing(b))); i.src = p.small; d.append(i); } else d.append(icon(b.kind === 'sounds' ? 'sound' : 'video'));
      strip.append(d);
    }
    c.append(strip, el('h2', '', b.title));
    if (!b.done) c.append(el('p', 'q', b.question)); else if (b.said) c.append(el('p', 'q', '\u201c' + b.said + '\u201d'));
    c.append(el('p', 'where', b.project + ' \u00b7 ' + when(b.done ? b.changed / 1000 : b.made / 1000)));
    if (b.done) for (const [v, word, k] of [['yes', 'yes', 'ok'], ['no', 'no', 'bad'], ['maybe', 'maybe', 'warn']]) { if (b.votes[v]) { const s = el('span', 'badge', b.votes[v] + ' ' + word); s.dataset.k = k; foot.append(s); } }
    else foot.append(el('span', 'badge', b.judged ? b.judged + ' of ' + b.count + ' answered' : many(b.count, thing(b))));
    if (foot.childNodes.length) c.append(foot);
    c.onclick = () => openBoard(b.id);
    return c;
  }
  function drawList() {
    root.className = 'shell'; root.style.removeProperty('--shape');
    const some = (listed || []).filter((b) => L.match(b, q.value)), waits = some.filter((b) => !b.done), done = some.filter((b) => b.done);
    const shown = all || q.value ? done : done.slice(0, 9), old = cards; cards = new Map();
    const grid = (l) => { const g = el('div', 'boards'); for (const b of l) { const sig = JSON.stringify(b), k = old.get(b.id), n = k && k.sig === sig ? k.n : boardCard(b); cards.set(b.id, { sig, n }); g.append(n); } return g; };
    const top = el('div', 'titlerow'), parts = [top]; top.append(el('h1', '', 'Taste'));
    if (waits.length) parts.push(grid(waits));
    if (shown.length) { parts.push(el('h2', 'sect', 'Done'), grid(shown)); if (shown.length < done.length) { const m = btn('Show all ' + done.length, 'show-all', () => { all = true; drawList(); }); parts.push(m); } }
    if (!some.length && listed) parts.push(el('p', 'empty', listed.length ? 'Nothing matches.' : 'Nothing to look at or listen to yet.'));
    else if (!waits.length && listed && !q.value) top.after(parts.splice(1, 0, el('p', 'empty', 'Nothing waits for you.'))[0] || '');
    root.replaceChildren(...parts.filter(Boolean));
  }
  q.addEventListener('input', () => { if (view !== 'taste') return; if (cur) leave(); drawList(); });
  const inOrder = () => [...root.querySelectorAll('.bcard')];

  // ---- one board
  async function openBoard(id) {
    const r = await ask('board', { id }); if (!r || view !== 'taste') return;
    at = id;
    Suite.page(() => { build(r.board); box.scrollTop = 0; });
  }
  function leave() { if (!cur) return; hush(); cur.watch.disconnect(); for (const x of cur.tiles.values()) if (x.play) { x.play.removeAttribute('src'); x.play.load(); } for (const v of root.querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); } cur = null; root.replaceChildren(); }
  function back() {
    if (cur.one) { full(''); return; }
    Suite.page(() => { leave(); drawList(); box.scrollTop = 0; });
    const c = root.querySelector(`[data-id="${at}"]`); if (c) c.focus({ preventScroll: true });
    load();
  }
  function build(b) {
    cur = { b, tiles: new Map(), sounds: b.kind === 'sounds', on: null, sel: b.items.length === 1 ? b.items[0].id : '', one: false, real: false, watch: new ResizeObserver(() => { for (const t of cur ? cur.tiles.values() : []) size(t); }) };
    const top = el('div', 'titlerow bhead'), t = el('div', 'titlebox'), ctl = el('div', 'ctrls'), grid = el('div', 'shots');
    const h = el('h1', 'btitle', b.title); h.title = b.title; cur.count = el('span', 'count'); t.append(h, cur.count);
    cur.size = Suite.seg([['fit', 'Fit'], ['real', 'Real size']], 'fit', (v) => { cur.real = v === 'real'; for (const x of cur.tiles.values()) size(x); }, 'Size'); cur.size.hidden = true;
    cur.sound = iconbtn('mute', 'Sound', () => { const v = cur.tiles.get(cur.sel).media; v.muted = !v.muted; sound(); }); cur.sound.hidden = true;
    cur.undo = iconbtn(UNDO, 'Undo (Ctrl+Z)', undo);
    cur.done = btn('Done', '', finish);
    const behind = Suite.seg([['dark', 'Dark'], ['light', 'Light'], ['checker', 'Checker']], bg, (v) => { bg = v; try { localStorage.setItem('taste-bg', v); } catch (e) { console.warn(e); } for (const x of cur.tiles.values()) x.stage.dataset.bg = v; }, 'Background behind the pictures');
    behind.title = 'Background behind the pictures';
    if (cur.sounds) ctl.append(...loudness(), cur.undo, cur.done); else ctl.append(cur.sound, cur.size, behind, cur.undo, cur.done);
    top.append(iconbtn('back', 'Back (Esc)', back), t, ctl);
    root.className = 'shell' + (cur.sounds ? ' sounds' : ''); root.style.setProperty('--shape', L.shape(b.items)); grid.style.setProperty('--least', b.items.length <= 2 ? '340px' : '290px');
    b.items.forEach((i, k) => { const x = tile(i, k); cur.tiles.set(i.id, x); grid.append(x.n); });
    cur.before = iconbtn('back', 'Previous picture (Left arrow)', () => turn('left')); cur.after = iconbtn('next', 'Next picture (Right arrow)', () => turn('right'));
    cur.before.classList.add('turn', 'before'); cur.after.classList.add('turn', 'after'); cur.before.hidden = cur.after.hidden = true; grid.append(cur.before, cur.after); cur.grid = grid;
    cur.all = el('ul', 'said');
    const bar = el('form', 'saybar'), lab = el('label'), f = cur.field = el('textarea'); f.rows = 1; f.maxLength = 2000;
    const ok = btn('Save', 'primary'); ok.type = 'submit'; cur.ok = ok; lab.append(f, ok); bar.append(lab);
    bar.onsubmit = (e) => { e.preventDefault(); keep(); };
    f.oninput = () => { drafts.set(key(), f.value); ok.disabled = !f.value.trim(); };
    f.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); keep(); } };
    root.replaceChildren(top, el('p', 'question', b.question), grid, cur.all, bar);
    for (const x of cur.tiles.values()) { cur.watch.observe(x.stage); size(x); }
    choose(cur.sel); update(b);
  }
  // ---- sounds: nothing plays by itself, one at a time, always from the start
  function loudness() { // the volume, and whether a sound starts again at its end
    const v = el('input'); v.type = 'range'; v.min = 0; v.max = 100; v.value = volume; v.title = 'Volume'; v.setAttribute('aria-label', 'Volume'); v.style.setProperty('--p', volume + '%');
    v.oninput = () => { volume = +v.value; v.style.setProperty('--p', volume + '%'); for (const x of cur.tiles.values()) x.play.volume = volume / 100; try { localStorage.setItem('taste-volume', volume); } catch (e) { console.warn(e); } };
    v.addEventListener('pointerup', () => v.blur()); // the keys belong to the sounds again
    const r = iconbtn(REPEAT, 'Repeat', () => { again = !again; r.classList.toggle('on', again); r.setAttribute('aria-pressed', String(again)); for (const x of cur.tiles.values()) x.play.loop = again; });
    r.classList.toggle('on', again); r.setAttribute('aria-pressed', String(again));
    const s = el('span', 'volume'); s.append(icon('sound'), v);
    return [r, s];
  }
  function hush() { const x = cur && cur.on; if (!x) return; cur.on = null; x.play.pause(); x.play.currentTime = 0; heard(x); }
  function heard(x) { // the button and the line on the wave, as they are now
    const on = cur && cur.on === x, all = x.play.duration > 0 && isFinite(x.play.duration) ? x.play.duration : x.i.ms / 1000;
    if (x.lit !== on) { x.lit = on; const t = on ? 'Stop' : 'Play'; x.go.replaceChildren(icon(on ? STOP : 'play')); x.go.title = t + ' (Space)'; x.go.setAttribute('aria-label', t + ', ' + x.i.label); x.now.hidden = !on; }
    if (on) { x.now.style.left = Math.min(100, all ? x.play.currentTime / all * 100 : 0) + '%'; requestAnimationFrame(() => { if (cur && cur.on === x) heard(x); }); }
  }
  function listen(x, part = 0) {
    hush(); cur.on = x; const mine = cur;
    const start = () => { if (part && x.play.duration > 0 && isFinite(x.play.duration)) x.play.currentTime = part * x.play.duration; };
    if (x.play.readyState) start(); else x.play.addEventListener('loadedmetadata', () => { if (cur === mine && cur.on === x) start(); }, { once: true });
    x.play.play().catch((e) => { if (e.name === 'AbortError') return; if (cur === mine && cur.on === x) hush(); Suite.toast('Could not play \u201c' + x.i.label + '\u201d.', { kind: 'error' }); console.warn(e); });
    heard(x);
  }
  const toggle = (x) => cur.on === x ? hush() : listen(x);
  function player(x, stage) {
    const i = x.i, a = x.play = new Audio(); a.preload = 'none'; a.volume = volume / 100; a.loop = again; a.src = i.url; a.onended = () => { if (cur && cur.on === x) hush(); };
    const wave = el('div', 'wave'), pic = i.small ? el('img') : icon('sound'); x.now = el('i', 'now'); x.go = el('button', 'iconbtn go'); x.go.type = 'button';
    if (i.small) { pic.alt = ''; pic.draggable = false; pic.decoding = 'async'; pic.onerror = () => pic.replaceWith(icon('sound')); pic.src = i.small; }
    wave.append(pic, x.now); x.go.onclick = () => { choose(i.id); toggle(x); };
    wave.addEventListener('click', (e) => { const r = wave.getBoundingClientRect(); listen(x, Math.max(0, Math.min(.99, (e.clientX - r.left) / r.width))); });
    stage.append(x.go, wave); if (i.ms) stage.append(el('span', 'time', L.time(i.ms))); heard(x);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) hush(); });

  function tile(i, k) {
    const n = el('section', 'card shot'), stage = el('div', 'stage'), pic = el('div', 'pic'), cap = el('div', 'cap'), name = el('div', 'name'), votes = el('div', 'votes');
    const media = el(i.film ? 'video' : 'img'); if (!cur.sounds) stage.dataset.bg = bg;
    if (i.film) { media.loop = media.autoplay = media.muted = media.playsInline = true; media.disablePictureInPicture = true; } else { media.alt = i.label; media.draggable = false; media.decoding = 'async'; }
    const x = { i, n, stage, pic, media, w: i.width, h: i.height, votes: {} };
    media.addEventListener(i.film ? 'loadedmetadata' : 'load', () => { x.w = media.videoWidth || media.naturalWidth || x.w; x.h = media.videoHeight || media.naturalHeight || x.h; size(x); });
    media.onerror = () => { if (cur && media.getAttribute('src')) { media.hidden = true; pic.append(el('span', 'gone', 'Could not be shown')); } };
    if (cur.sounds) player(x, stage); else { media.src = i.url; pic.append(media); stage.append(pic); }
    const h = el('h2', '', i.label); h.title = i.label; h.id = 'shot-' + i.id; n.setAttribute('aria-labelledby', h.id);
    if (k < 9 && cur.b.items.length > 1) name.append(el('kbd', '', String(k + 1))); name.append(h); cap.append(name);
    if (i.about) cap.append(el('p', 'about mute', i.about));
    x.said = el('ul', 'said'); cap.append(x.said);
    for (const [v, word] of VOTES) { const b = btn(word, '', () => { choose(i.id); judge(v); }); b.dataset.v = v; b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', word + ', ' + i.label); x.votes[v] = b; votes.append(b); }
    cap.append(votes); n.append(stage, cap);
    n.addEventListener('pointerdown', (e) => { if (!e.target.closest('button,input')) choose(i.id); });
    if (!cur.sounds) pic.addEventListener('pointerdown', (e) => draw(e, x));
    return x;
  }
  function size(x) { // the frame lies exactly on the picture, so a mark means a place in it
    if (!cur || cur.sounds || !x.stage.clientWidth) return;
    const real = cur.one && cur.real, gap = 56, side = cur.one ? 120 : 32, // room for the marks' numbers and the two buttons
       dpr = devicePixelRatio || 1;
    x.stage.classList.toggle('real', real);
    const s = real ? { w: x.w / dpr, h: x.h / dpr, hard: dpr % 1 === 0 } : L.fit(x.w, x.h, x.stage.clientWidth - side, x.stage.clientHeight - gap);
    x.pic.style.width = (s.w || 160) + 'px'; x.pic.style.height = (s.h || 120) + 'px'; x.pic.style.margin = real ? '28px' : ''; x.pic.classList.toggle('hard', s.hard);
    if (cur.one && x.i.id === cur.sel) cur.grid.style.setProperty('--mid', x.stage.clientHeight / 2 + 'px');
  }
  function sound() { const x = cur.tiles.get(cur.sel), on = x && !x.media.muted; cur.sound.replaceChildren(icon(on ? 'sound' : 'mute')); cur.sound.classList.toggle('on', !!on); }

  // what he said, put into the tiles that are there
  function update(b) {
    cur.b = b;
    for (const i of b.items) {
      const x = cur.tiles.get(i.id); if (!x) continue;
      for (const [v] of VOTES) x.votes[v].setAttribute('aria-pressed', String(i.verdict === v));
      const rows = [], spots = [];
      i.marks.forEach((m, k) => {
        const s = el('i', 'spot'); Object.assign(s.style, { left: m.x * 100 + '%', top: m.y * 100 + '%', width: m.w * 100 + '%', height: m.h * 100 + '%' }); s.append(el('b', '', String(k + 1))); spots.push(s);
        rows.push(line(m.words || 'Marked', m.n, k + 1));
      });
      for (const t of i.notes) rows.push(line(t.words, t.n));
      for (const s of x.pic.querySelectorAll('.spot:not(.new)')) s.remove();
      x.pic.append(...spots); x.said.replaceChildren(...rows); x.said.hidden = !rows.length;
    }
    cur.all.replaceChildren(...b.notes.map((t) => line(t.words, t.n))); cur.all.hidden = !b.notes.length;
    cur.count.textContent = b.judged + ' of ' + b.items.length + ' answered';
    cur.undo.disabled = !b.last; cur.done.classList.toggle('primary', !!b.last);
  }
  function line(text, n, no) {
    const li = el('li'), x = el('button', 'x'); x.type = 'button'; x.title = 'Remove'; x.setAttribute('aria-label', 'Remove: ' + text); x.append(icon('x')); x.onclick = () => send('remove', { n });
    if (no) li.append(el('b', 'no', String(no))); li.append(el('span', '', text), x); return li;
  }

  // ---- choosing, and one picture over the whole view
  const key = () => cur.b.id + '/' + cur.sel;
  function choose(id) {
    cur.sel = id; for (const [k, x] of cur.tiles) x.n.classList.toggle('sel', k === id && cur.tiles.size > 1);
    const x = cur.tiles.get(id), hint = 'Say something about ' + (cur.tiles.size < 2 ? 'it' : !x ? 'all of them' : x.i.label.length > 40 ? x.i.label.slice(0, 39).trim() + '\u2026' : x.i.label);
    cur.field.placeholder = hint; cur.field.setAttribute('aria-label', hint); cur.field.value = drafts.get(key()) || ''; cur.ok.disabled = !cur.field.value.trim();
    if (cur.one) { for (const [k, t] of cur.tiles) { t.n.hidden = k !== id; if (k !== id && t.i.film) t.media.muted = true; } cur.sound.hidden = !x.i.sound; sound(); size(x); const l = cur.b.items, k = l.findIndex((t) => t.id === id); cur.before.disabled = !k; cur.after.disabled = k === l.length - 1; }
    if (x) { if (!cur.one) x.n.scrollIntoView({ block: 'nearest' }); say(x.i.label + (x.i.verdict ? ', ' + x.i.verdict : '')); }
  }
  function turn(dir) { const l = cur.b.items; choose(l[L.step(l.findIndex((x) => x.id === cur.sel), dir, l.length, 1)].id); }
  function full(id) { // '' goes back to all of them
    const was = cur.sel;
    Suite.page(() => {
      cur.one = !!id; cur.real = false; Suite.pick(cur.size, cur.size.querySelector('[data-v=fit]')); root.classList.toggle('one', cur.one); cur.size.hidden = !cur.one; cur.before.hidden = cur.after.hidden = !cur.one || cur.tiles.size < 2; cur.sound.hidden = true;
      for (const t of cur.tiles.values()) { t.n.hidden = false; if (t.i.film) t.media.muted = true; }
      choose(id || was); for (const t of cur.tiles.values()) size(t); if (cur.one) box.scrollTop = 0; else cur.tiles.get(was).n.scrollIntoView({ block: 'nearest' });
    });
  }

  // ---- what he clicks. The board that comes back is what is really kept
  // One after the other, as he clicked. `more` as a function is asked when its turn comes: Undo means the newest line then
  let queue = Promise.resolve();
  function send(word, more = {}) {
    const mine = cur, id = cur.b.id;
    const job = queue.then(async () => {
      const m = typeof more === 'function' ? cur === mine && more() : more; if (!m) return false;
      const r = await ask(word, { id, ...m });
      if (r && cur === mine) update(r.board);
      return !!r;
    });
    queue = job.catch(() => {}); return job; // whoever sent it gets its error, the next one goes out anyway
  }
  function judge(verdict) { // the button that is lit takes the verdict back. What is sent is the verdict he wants, so a second or late call changes nothing
    const now = cur.b.items.find((i) => i.id === cur.sel).verdict;
    return send('judge', { item: cur.sel, verdict: now === verdict ? '' : verdict });
  }
  const undo = () => { if (cur.b.last) send('undo', () => cur.b.last && { n: cur.b.last }); };
  async function keep() {
    const k = key(), words = (drafts.get(k) || '').trim(); if (!words || cur.saving) return false;
    const mine = cur; cur.saving = true; const ok = await send('say', { item: cur.sel, words }); mine.saving = false;
    if (ok) { drafts.delete(k); if (cur === mine && key() === k) { cur.field.value = ''; cur.ok.disabled = true; } }
    return ok;
  }
  async function finish() { // a sentence he typed and did not save yet counts too
    const mine = cur, id = cur.b.id;
    for (const [k, words] of [...drafts]) if (k.startsWith(id + '/') && words.trim()) { if (!await send('say', { item: k.slice(id.length + 1), words: words.trim() })) return; drafts.delete(k); }
    if (!await send('done') || cur !== mine) return;
    hush();
    cur.one = false; back();
  }
  function draw(e, x) { // a drag marks a spot, a press alone opens the picture
    if (e.button || e.target.closest('.askmark')) return;
    e.preventDefault(); if (document.activeElement) document.activeElement.blur();
    const from = { x: e.clientX, y: e.clientY }, id = e.pointerId; let spot = null, m = null; x.pic.setPointerCapture(id);
    const move = (v) => {
      m = L.box(from, { x: v.clientX, y: v.clientY }, x.pic.getBoundingClientRect());
      if (m && !spot) { spot = el('i', 'spot new'); x.pic.append(spot); }
      if (m) Object.assign(spot.style, { left: m.x * 100 + '%', top: m.y * 100 + '%', width: m.w * 100 + '%', height: m.h * 100 + '%' });
    };
    const end = (v) => {
      x.pic.removeEventListener('pointermove', move); x.pic.removeEventListener('pointerup', end); x.pic.removeEventListener('pointercancel', end);
      if (v.type === 'pointercancel' || !m) { if (spot) spot.remove(); if (v.type === 'pointerup' && !spot && !cur.one) full(x.i.id); return; }
      words(x, spot, m);
    };
    x.pic.addEventListener('pointermove', move); x.pic.addEventListener('pointerup', end); x.pic.addEventListener('pointercancel', end);
  }
  function words(x, spot, m) { // Enter or a press elsewhere keeps the mark, with or without words; Esc drops it
    const f = el('input', 'askmark'), r = spot.getBoundingClientRect(), wide = 240; let over = false;
    f.type = 'text'; f.maxLength = 2000; f.placeholder = 'What about this spot?'; f.setAttribute('aria-label', f.placeholder);
    f.style.position = 'fixed'; f.style.zIndex = 50; f.style.left = Math.max(12, Math.min(innerWidth - wide - 12, r.left)) + 'px'; f.style.top = (r.bottom + 45 < innerHeight ? r.bottom + 8 : Math.max(100, r.top - 39)) + 'px';
    const shut = async (keepIt) => { if (over) return; over = true; const w = f.value.trim(); f.remove(); if (keepIt && cur) await send('mark', { item: x.i.id, ...m, words: w }); spot.remove(); };
    f.onkeydown = (e) => { if (e.isComposing) return; if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(e.key === 'Enter'); } };
    f.onblur = () => { if (document.hasFocus()) shut(true); }; // another window in front (Windows' dictation too) keeps it open
    document.body.append(f); f.focus({ preventScroll: true });
  }

  // ---- keys
  document.addEventListener('keydown', (e) => {
    if (view !== 'taste' || e.defaultPrevented || Suite.busy()) return;
    const a = document.activeElement, field = !!a && a.matches('textarea,input') && a !== q, does = L.key(e, { board: !!cur, one: cur && cur.one, field, sounds: !!cur && cur.sounds });
    if (!does || (a === q && !/^(back|enter|up|down)$/.test(does)) || (a && a.tagName === 'BUTTON' && (does === 'enter' || (does === 'play' && a.matches(':focus-visible')))) || (e.repeat && !/^(left|right|up|down)$/.test(does))) return;
    if (does === 'search') { q.focus(); return; } // the letter itself still lands in the field
    if (!cur) {
      const l = inOrder(), i = l.indexOf(a);
      if (does === 'back') { if (!q.value && a !== q) return; q.value = ''; q.blur(); drawList(); } else if (does === 'enter') { const c = i >= 0 ? l[i] : q.value ? l[0] : null; if (!c) return; openBoard(c.dataset.id); } else if (l.length) {
        const c = l[L.step(i, does, l.length, new Set(l.map((n) => n.offsetLeft)).size)]; c.focus(); c.scrollIntoView({ block: 'nearest' });
      }
      e.preventDefault(); return;
    }
    e.preventDefault();
    if (does === 'leave') { a.blur(); return; }
    const l = cur.b.items, i = l.findIndex((x) => x.id === cur.sel);
    if (does === 'back') { if (!cur.one && cur.sel && l.length > 1) choose(''); else back(); } else if (does === 'undo') undo();
    else if (/^\d$/.test(does)) { if (l[does - 1]) choose(l[does - 1].id); } else if (/^(yes|no|maybe)$/.test(does)) { if (cur.sel) judge(does); } else if (does === 'play' || (does === 'enter' && cur.sounds)) { if (cur.sel) toggle(cur.tiles.get(cur.sel)); } else if (does === 'enter') {
      if (cur.one) { cur.real = !cur.real; Suite.pick(cur.size, cur.size.querySelector(cur.real ? '[data-v=real]' : '[data-v=fit]')); size(cur.tiles.get(cur.sel)); } else if (cur.sel) full(cur.sel);
    } else {
      if (a && a.tagName === 'BUTTON') a.blur();
      const cols = cur.one ? 1 : new Set([...cur.tiles.values()].map((x) => x.n.offsetLeft)).size; choose(l[L.step(i, does, l.length, cols)].id);
    }
  });
  const keys = () => {
    const l = el('dl', 'kbds');
    for (const [k, what] of [['1 to 9', 'Choose a picture or sound'], ['Y  N  M', 'Yes, no, maybe'], ['Enter', 'Open it large, then its real size'], ['Space', 'Play or stop a sound'], ['Ctrl Z', 'Undo'], ['Esc', 'Back']]) { const t = el('dt'); t.append(el('kbd', '', k)); l.append(t, el('dd', '', what)); }
    return Suite.card('Keys in Taste', l);
  };

  // ---- news: one small question every few seconds, only while the window can be seen
  let timer = 0;
  async function poll() {
    clearTimeout(timer);
    const s = await Suite.call('hub_taste', 'state', {});
    if (s && s.ok) {
      const n = $('tasten'), t = s.open ? String(s.open) : '';
      if (n.textContent !== t) { n.textContent = t; n.hidden = !t; Suite.fit(tabs); }
      tabs.querySelector('[data-v=taste]').setAttribute('aria-label', 'Taste' + (s.open ? ', ' + many(s.open, 'board') + ' to look at' : ''));
      if (s.rev !== rev && view === 'taste' && !Suite.busy()) {
        if (!cur) { rev = s.rev; load(); } else { const mine = cur, r = await Suite.call('hub_taste', 'board', { id: cur.b.id }); if (r && r.ok && cur === mine) { rev = r.rev; update(r.board); } }
      }
    }
    clearTimeout(timer); if (!document.hidden) timer = setTimeout(poll, 4000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  Suite.ready(poll);
  return { on: () => view === 'taste', go, open: openBoard, keys, full: (id) => cur && !cur.sounds && full(id), poll };
})();
