'use strict';
// Draws what Python tells it, always as text, never as markup, and sends back an action with a game's id.
// Title bar, Settings, theme, menus, toasts and motion are Suite (suite.js).
(() => {
  const $ = (id) => document.getElementById(id);
  const { call, el, icon, toast, when } = Suite;
  const button = (label, cls, fn) => Suite.btn(label, cls, (e) => { e.stopPropagation(); fn(); });
  const KIND = { live: ['Live', 'ok'], 'in progress': ['In progress', 'info'], paused: ['Paused', 'warn'], idea: ['Idea', ''], retired: ['Retired', ''], '': ['Not known', 'none'] };
  const ORDER = ['live', 'in progress', 'paused', 'idea', 'retired', ''];
  let info = window.MQ || { games: [], unsorted: [], name: '', rev: -1 };
  let view = 'all', gid = '', game = null, file = null, only = null, sel = '', at = { all: 0, game: 0 }, looked = 0;
  let retired = false; // whether the retired games are unfolded
  let more = {}, first = []; // which long lists of the open game he has unfolded; the places at the top of its list
  let cards = new Map();

  // ---- words. Dates come as 2026-11-20 and are shown so
  const short = (rel) => rel.split('/').pop();
  const from = (p) => short(p.file) + (p.line ? ', line ' + p.line : '') + ', ' + p.date;
  const updated = (u) => !u ? 'Last update not known' : u.stated ? 'Updated ' + u.date : 'File changed ' + u.date;
  async function act(id, action, arg) {
    const r = await call('mq_do', id || '-', action, arg || '');
    if (r && r.say) toast(r.say, { kind: r.ok ? 'ok' : 'error' }); else if (!r || !r.ok) toast('That did not work. The details are in data/app.log.', { kind: 'error' });
    return r;
  }
  function badge(s) {
    const [word, kind] = KIND[s.is] || KIND[''], b = el('span', 'badge', word); b.dataset.k = kind;
    b.title = s.own ? 'Set by you' : s.is ? '\u201c' + s.quote + '\u201d (' + from(s) + ')' : s.why; return b;
  }
  function pin(g) {
    const b = el('button', 'pin'); b.type = 'button'; const s = icon('star'); s.classList.toggle('solid', g.pinned); b.append(s);
    b.setAttribute('aria-pressed', String(g.pinned)); b.title = g.pinned ? 'Unpin' : 'Pin to the top'; b.setAttribute('aria-label', b.title + ': ' + g.name);
    b.onclick = async (e) => { e.stopPropagation(); await act(g.id, g.pinned ? 'unpin' : 'pin'); await reload(); };
    return b;
  }
  async function open(id, p) { const r = await act(id, 'studio', p.id); if (r && r.ok) await reload(); }
  const studio = (id, p, label, cls) => { const b = button(label, cls, () => open(id, p)); b.dataset.place = p.id; b.title = 'Open \u201c' + p.name + '\u201d (' + p.id + ') in Roblox Studio'; b.setAttribute('aria-label', b.title); return b; };

  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); toast(what + ' copied', { kind: 'ok' }); } catch (e) { toast('Copying did not work. Try again.', { kind: 'error' }); }
  }
  const copier = (text, label, what) => { const b = button(label, '', () => copy(text, what)); b.title = 'Copy ' + text; b.setAttribute('aria-label', 'Copy the ' + what.toLowerCase() + ' ' + text); return b; };

  // ---- his own next step is older than what the notes name now
  async function useNotes(id) {
    await flush(); const r = await call('mq_do', id, 'use_notes', '');
    if (!r || !r.ok) { toast((r && r.say) || 'That did not work. The details are in data/app.log.', { kind: 'error' }); return; }
    await reload(); field('next', id);
    toast('The next step comes from the notes again', { kind: 'ok', ms: 8000, button: { text: 'Undo', run: async () => { const u = await call('mq_do', id, 'undo_notes', ''); if (u && u.say) toast(u.say, { kind: 'error' }); await reload(); field('next', id); } } });
  }
  function field(k, id) { const n = $('my-' + k); if (n && gid === id && !(k in dirty)) n.value = game.mine[k] ? game.mine[k].v : ''; } // it changed from outside the field
  function stale(g) {
    if (!g.newer) return []; const p = el('div', 'stale'), b = button('Use the notes', 'small', () => useNotes(g.id));
    b.title = 'The notes say: ' + g.newer.text; b.setAttribute('aria-label', 'Use the next step from the notes for ' + g.name); p.append(el('span', '', 'Your next step may be old: the notes are from ' + g.newer.date + '.'), b); return [p];
  }

  // ---- the menu of a right click, on a game or on one of its places
  const web = (id, p, uni) => [uni && { text: 'Open in Creator Hub', run: () => act(id, 'hub', p ? p.id : '') }, p && { text: 'Open the game\u2019s page', run: () => act(id, 'page', p.id) }];
  const ids = (p, uni) => [p && { text: 'Copy place id', title: p.name + ', ' + p.id, run: () => copy(p.id, 'Place id') }, uni && { text: 'Copy universe id', title: uni, run: () => copy(uni, 'Universe id') }];
  function menu(at, label, ...groups) { // groups without an entry leave no line behind
    const items = groups.map((l) => l.filter(Boolean)).filter((l) => l.length).flatMap((l, i) => (i ? ['-', ...l] : l));
    Suite.menu(at, items, { label });
  }
  function gameMenu(g, at) {
    const k = cards.get(g.id), p = target(k), uni = p ? g.places.find((x) => x.id === p.id).universe : g.universe, one = g.paths.length === 1, name = (f) => f.path.split('\\').pop();
    menu(at, g.name,
      [p && { text: 'Open \u201c' + p.name + '\u201d in Studio', run: () => open(g.id, p) }, { text: 'Details', run: () => openGame(g.id, k.hits) }, g.updated && { text: 'Newest notes', title: g.updated.file, run: () => newest(g) },
        ...g.paths.map((f, n) => ({ text: one ? 'Open folder' : 'Open folder \u201c' + name(f) + '\u201d', title: f.path, disabled: f.gone, run: () => act(g.id, 'folder', String(n)) }))],
      web(g.id, p, uni),
      [...ids(p, uni), ...g.paths.map((f) => ({ text: one ? 'Copy folder path' : 'Copy path of \u201c' + name(f) + '\u201d', title: f.path, run: () => copy(f.path, 'Folder path') }))],
      [{ text: g.pinned ? 'Unpin' : 'Pin to the top', run: async () => { await act(g.id, g.pinned ? 'unpin' : 'pin'); await reload(); } }]);
  }
  const placeMenu = (g, p, at) => menu(at, p.name, [{ text: 'Open in Studio', run: () => open(g.id, p) }], web(g.id, p, p.universe), ids(p, p.universe));
  // n: what was pressed, or what has the keyboard. at: the pointer; none from the keyboard. false: there is no menu for it
  function menuFor(n, at) {
    const under = (x) => { const r = x.getBoundingClientRect(); return { x: r.left + 24, y: Math.min(r.top + 40, r.bottom) }; };
    if (view === 'game') {
      const row = n && n.closest('[data-row]'), p = row && game.places.find((x) => x.id === row.dataset.row);
      if (p) placeMenu(game, p, at || under(row)); return !!p;
    }
    if (view !== 'all') return false;
    const c = n && n.closest('.card'), k = cards.get(c ? c.dataset.id : at ? '' : sel); if (!k || k.c.hidden) return false;
    if (at) { mark(k.g.id, true); gameMenu(k.g, at); return true; }
    const s = $('scroller'), y = s.scrollTop, go = () => { if (cards.get(k.g.id) === k && !Suite.busy()) gameMenu(k.g, under(k.c)); };
    mark(k.g.id); if (s.scrollTop === y) go(); else s.addEventListener('scroll', () => setTimeout(go), { once: true }); // scrolling closes a menu, so it comes after
    return true;
  }

  // ---- all games
  function chips() { // the row of statuses: made again only when another set of them is there
    const f = $('filter'), n = (s) => (s === null ? info.games.length : info.games.filter((g) => g.status.is === s).length);
    const l = [null, ...ORDER.filter((s) => n(s) || only === s)], sig = l.join();
    if (f.dataset.sig !== sig) {
      f.dataset.sig = sig; f.textContent = ''; f.classList.remove('gliding');
      for (const s of l) {
        const b = el('button', only === s ? 'on' : '', s === null ? 'All' : KIND[s][0]); b.type = 'button'; b.append(el('i')); b.setAttribute('aria-pressed', String(only === s));
        b.onclick = () => { if (only === s) return; only = s; Suite.pick(f, b); sift(); }; f.append(b);
      }
    }
    const count = f.querySelectorAll('button>i'); l.forEach((s, i) => { count[i].textContent = n(s); });
  }
  function strange() { // new Roblox games that are not in the list yet
    const nf = $('newf'), l = info.unsorted;
    if (l.length) {
      nf.textContent = '';
      nf.append(el('span', '', (l.length === 1 ? 'A new Roblox game' : l.length + ' new Roblox games') + ', not in the list yet. Add each folder to a game or to \u201cignored\u201d in games.json.'));
      for (const u of l.slice(0, 12)) { const b = button(u.folder, 'small', () => act('', 'new_folder', u.folder)); b.title = 'Open this folder'; nf.append(b); }
      if (l.length > 12) nf.append(el('em', '', 'and ' + (l.length - 12) + ' more'));
      nf.append(button('Edit games.json', 'small primary', () => act('', 'settings')));
    }
    if (cards.size) Suite.show(nf, !!l.length); else nf.hidden = !l.length;
  }
  function paint(c, g) {
    const top = el('div', 'ctop'), h = el('h2', '', g.name); h.title = g.name;
    top.append(h, badge(g.status), pin(g)); c.replaceChildren(top, el('p', 'about', g.about));
    if (g.status.own) c.append(el('p', 'src', 'Status set by you')); else if (!g.status.is) c.append(el('p', 'warn', g.status.why)); else if (g.status.doubt) c.append(el('p', 'warn', g.status.doubt));
    const it = g.next.items, first = it.find((i) => !i.head);
    c.append(el('span', 'lab', 'Next'), el('p', 'nx' + (first ? '' : ' no'), first ? first.card || first.text : g.next.why));
    if (first) c.append(el('p', 'src', g.next.own ? 'Set by you' : from({ ...g.next, line: 0 }) + (g.next.old ? ', older notes' : '')));
    c.append(...stale(g));
    if (g.held) c.append(el('p', 'warn', g.held + ' is being written right now; this is the last good reading.'));
    if (g.missing.length) c.append(el('p', 'warn', 'Folder not found: ' + g.missing.join(', ')));
    if (g.last && g.places.length > 1) c.append(el('p', 'src last', 'Studio opens ' + g.last.name + ', your last place'));
    const a = el('div', 'acts'); a.append(el('p', 'src', updated(g.updated)));
    const d = button('Details', '', () => openGame(g.id, cards.get(g.id).hits)); d.setAttribute('aria-label', 'Details of ' + g.name); a.append(d);
    if (g.start) a.append(studio(g.id, g.last || g.start, 'Studio'));
    c.append(a);
  }
  const folds = (g) => !g.pinned && g.status.is === 'retired'; // these lie behind a line at the end of the list
  function foldLine() {
    let b = $('fold'); if (b) return b;
    b = el('button', 'fold'); b.type = 'button'; b.id = 'fold'; b.append(icon('down'), el('span')); b.hidden = true;
    b.onclick = () => { retired = !retired; sift(); }; return b;
  }
  function drawAll(again) { // a card stays the same element for as long as its game is listed, so it can slide to its new place
    $('wtitle').textContent = document.title = info.name;
    chips(); strange();
    const grid = $('grid'), by = $('sort').value, up = (g) => (g.updated ? g.updated.date : ''), old = cards; cards = new Map();
    const cmp = { updated: (a, b) => up(b).localeCompare(up(a)), name: () => 0, status: (a, b) => ORDER.indexOf(a.status.is) - ORDER.indexOf(b.status.is) || up(b).localeCompare(up(a)), opened: (a, b) => b.opened - a.opened || up(b).localeCompare(up(a)) }[by];
    let last = null; const put = (n) => { const next = last ? last.nextElementSibling : grid.firstElementChild; if (next !== n) grid.insertBefore(n, next); last = n; }, fold = foldLine(); let folded = false;
    for (const g of [...info.games].sort((a, b) => b.pinned - a.pinned || folds(a) - folds(b) || cmp(a, b) || a.name.localeCompare(b.name))) {
      const was = old.get(g.id), c = was ? was.c : el('article', 'card'), sig = JSON.stringify(g); old.delete(g.id);
      if (!was) { c.dataset.id = g.id; c.onclick = () => { if (!String(getSelection())) openGame(g.id, cards.get(g.id).hits); }; }
      if (!was || was.sig !== sig) paint(c, g);
      if (folds(g) && !folded) { folded = true; put(fold); }
      put(c); cards.set(g.id, { g, c, sig, hits: [] });
    }
    if (!folded) put(fold);
    for (const { c } of old.values()) c.remove();
    filter(again);
  }
  const redraw = (again) => Suite.list($('grid'), () => drawAll(again)), sift = () => Suite.list($('grid'), () => filter());
  const q = $('q'), shown = () => [...cards.values()].filter((k) => !k.c.hidden);
  // The places the search means. A word that is in the game's own names points at no place, and a piece of an id only from
  // four digits on. The whole name typed out wins over names it is only a part of ("Map 1", "Map 10").
  function hits(g, words) {
    const own = words.filter((w) => !g.names.includes(w)); if (!own.length) return [];
    const has = (p, w) => p.name.toLowerCase().includes(w) || (/^\d{4,}$/.test(w) && p.id.includes(w)), n = (p) => own.filter((w) => has(p, w)).length;
    const most = Math.max(0, ...g.places.map(n)); if (!most) return [];
    const l = g.places.filter((p) => n(p) === most), whole = l.filter((p) => p.name.toLowerCase() === own.join(' ')); return whole.length ? whole : l;
  }
  function point(k) { // the line of a card that names them
    const l = k.hits, sig = l.map((p) => p.id).join(), old = k.c.querySelector('.hit'); if ((old ? old.dataset.sig : '') === sig) return;
    if (old) old.remove(); if (!l.length) return;
    const d = el('div', 'hit'); d.dataset.sig = sig; d.append(el('span', '', l.length === 1 ? 'Place: ' + l[0].name : l.length + ' places match'));
    const b = l.length === 1 ? studio(k.g.id, l[0], 'Studio', 'small') : button('See places', 'small', () => openGame(k.g.id, k.hits));
    if (l.length > 1) b.setAttribute('aria-label', 'See the ' + l.length + ' places of ' + k.g.name + ' that match'); d.append(b); k.c.insertBefore(d, k.c.querySelector('.last,.acts'));
  }
  const target = (k) => (k.hits.length === 1 ? k.hits[0] : k.g.last || k.g.start); // what Ctrl+Enter and the menu open
  function openPlace(k) {
    if (k.hits.length > 1) openGame(k.g.id, k.hits); else if (target(k)) open(k.g.id, target(k)); else toast('No place ids known for ' + k.g.name + '.');
  }
  function mark(id, still) { sel = id; for (const [k, v] of cards) v.c.classList.toggle('sel', k === id); if (id) { if (!still) cards.get(id).c.scrollIntoView({ block: 'nearest' }); $('say').textContent = cards.get(id).g.name; } left(); }
  function filter(again) { // again: nothing was typed or chosen, so the mark stays where he moved it
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    let match = 0, away = 0; const line = only !== 'retired' && !words.length;
    for (const k of cards.values()) {
      const { g, c } = k, off = !((only === null || g.status.is === only) && words.every((w) => (g.name.toLowerCase() + ' ' + g.words).includes(w))), behind = !off && line && folds(g);
      match += !off; away += behind; c.hidden = off || behind && !retired;
      k.hits = c.hidden ? [] : hits(g, words); point(k);
    }
    const f = $('fold'); f.hidden = !away; f.lastChild.textContent = 'Retired (' + away + ')'; f.setAttribute('aria-expanded', String(retired));
    const l = shown(), n = info.games.length; $('empty').hidden = !!match;
    $('empty').textContent = n ? 'Nothing matches.' : 'No games yet. They are listed in games.json.';
    $('count').textContent = match === n ? n + (n === 1 ? ' game' : ' games') : match + ' of ' + n; $('count').title = looked ? 'Notes last read at ' + when(looked) : '';
    const hit = words.length && (l.find((k) => k.g.name.toLowerCase().startsWith(words[0])) || l[0]);
    const stays = cards.has(sel) && !cards.get(sel).c.hidden && (again || !words.length); mark(stays ? sel : hit ? hit.g.id : ''); left();
  }

  // ---- it opens as he left it: which statuses, how far down, which game is marked, whether the retired ones are unfolded.
  // Never what he searched for. Only a real change is kept, so what can't be shown today (a game that is gone) isn't wiped.
  let was = null; // null until the last time is back
  const state = () => ({ status: only === null ? 'all' : only || 'unknown', game: sel || '-', retired });
  function left() { if (!was) return; const now = state(); for (const k in now) if (now[k] !== was[k]) { was[k] = now[k]; Suite.keep(k, now[k]); } }
  async function asLeft() {
    const has = (s) => s === 'all' || info.games.some((g) => (g.status.is || 'unknown') === s);
    const status = await Suite.kept('status', has), game = await Suite.kept('game', (i) => cards.has(i)), y = await Suite.kept('scroll'), open = await Suite.kept('retired');
    if (view === 'all' && !q.value && only === null && !sel) { // he hasn't done anything yet
      only = !status || status === 'all' ? null : status === 'unknown' ? '' : status; retired = open === true;
      delete $('filter').dataset.sig; drawAll(); if (game && !cards.get(game).c.hidden) mark(game, true); if (y) $('scroller').scrollTop = y;
    }
    was = state(); let top = $('scroller').scrollTop;
    $('scroller').addEventListener('scroll', () => { if (view !== 'all' || Suite.busy() || q.value) return; const y = Math.min(100000, Math.round($('scroller').scrollTop)); if (y !== top) { top = y; Suite.keep('scroll', y); } }, { passive: true });
  }

  // ---- one game
  const back = (label, fn) => { const b = button('', 'back', fn); b.append(icon('back'), el('span', '', label)); b.title = 'Back (Escape)'; return b; };
  // swap draws the view that comes; the old one is measured before
  function show(v, swap) {
    if (view !== 'file') at[view] = $('scroller').scrollTop;
    Suite.page(() => {
      if (view === 'file') clearFound();
      view = v; for (const x of ['all', 'game', 'file']) $('v-' + x).hidden = x !== v;
      if (swap) swap();
      $('scroller').scrollTop = v === 'file' ? 0 : at[v];
    });
  }
  async function openGame(id, found = []) { // found: the places the search meant, they come first
    const g = await call('mq_game', id); if (!g || !g.ok) { toast('That game could not be read. Try again.', { kind: 'error' }); return; }
    Suite.settings(false); game = g; gid = id; sel = id; had = JSON.stringify({ ...g, rev: 0, read: 0 });
    first = found.length ? found.map((p) => p.id) : g.last ? [g.last.id] : [];
    show('game', () => { at.game = 0; build(); }); $('scroller').focus({ preventScroll: true }); $('say').textContent = g.name; left();
  }
  async function newest(g) { // the game's own page is built behind it, so Back leads there
    const d = await call('mq_game', g.id); if (!d || !d.ok || !d.updated) { toast('That game could not be read. Try again.', { kind: 'error' }); return; }
    game = d; gid = sel = d.id; had = JSON.stringify({ ...d, rev: 0, read: 0 }); first = d.last ? [d.last.id] : []; at.game = 0; build();
    left(); if (!await openFile(d.updated.file, 0) && view === 'all') { game = null; gid = ''; }
  }
  function goAll() { flush(); game = null; gid = ''; show('all', () => drawAll()); }
  function list(p, none) {
    const out = document.createDocumentFragment();
    if (!p || !p.items.length) { out.append(el('p', 'no', p ? p.why : none)); return out; }
    const ul = el('ul', 'copyable');
    for (const i of p.items) ul.append(el('li', i.head ? 'hd' : i.deep ? 'deep' : '', i.text));
    out.append(ul);
    if (p.more) out.append(el('p', 'src', p.more + ' more in the file.'));
    out.append(source(p, 'From ')); if (p.old) out.append(el('p', 'warn', 'This is older than the latest notes, so it may be out of date.'));
    return out;
  }
  function source(p, word) { const s = el('p', 'src', word), b = el('button', 'link', from(p)); b.type = 'button'; b.title = 'Read it there'; b.onclick = () => openFile(p.file, p.line); s.append(b); return s; }
  const panel = (title, ...kids) => Suite.card(title, kids);
  function build() {
    more = {}; const v = $('v-game'); v.textContent = '';
    const top = el('div'), left = el('div', 'col'), right = el('div', 'col'), cols = el('div', 'cols'), rest = el('div', 'col'); top.id = 'g-top'; left.id = 'g-left'; rest.id = 'g-rest';
    right.append(own(), rest); cols.append(left, right); v.append(back('All games', goAll), top, cols); fill();
  }
  function fill() {
    const g = game, top = $('g-top'), left = $('g-left'), rest = $('g-rest'), a = document.activeElement, on = a && a.dataset.place, box = [top, left, rest].find((n) => n.contains(a)), nth = box ? [...box.querySelectorAll('button')].indexOf(a) : -1;
    for (const n of [top, left, rest]) n.textContent = '';
    const h = el('div', 'titlerow'); h.append(el('h1', '', g.name), badge(g.status), pin(g)); top.append(h, el('p', 'about', g.about));
    const also = [g.name !== g.real_name && g.real_name, ...g.also].filter(Boolean);
    top.append(el('p', 'src', updated(g.updated) + (g.updated ? ' (' + short(g.updated.file) + ')' : '') + (also.length ? ' \u00b7 also called ' + also.join(', ') : '')));
    if (g.held) top.append(el('p', 'warn', g.held + ' is being written right now; this is the last good reading.'));
    if (g.missing.length) top.append(el('p', 'warn', 'Folder not found: ' + g.missing.join(', ')));

    if (g.next.own) left.append(panel('Next step', el('p', 'copyable', g.next.items[0].text), el('p', 'src', 'Set by you, ' + when(g.next.own)), ...stale(g)), ...(g.read_next && g.read_next.items.length ? [panel('Next, from the notes', list(g.read_next))] : []));
    else left.append(panel('Next steps', list(g.read_next, 'Not read yet.')));
    left.append(panel('Open problems', list(g.problems, 'Not read yet.')), panel('Where it stands', list(g.stands, 'Not read yet.')));
    const s = g.read_status, st = panel('Status'), say = (...n) => { const d = el('p'); d.append(...n); st.append(d); return d; }; left.append(st);
    if (g.status.own) say('You set this to ' + KIND[g.status.is][0] + '. That wins over the notes.');
    if (s.is) { st.append(el('p', 'copyable', 'The notes say ' + KIND[s.is][0] + ', in this line: \u201c' + s.quote + '\u201d'), source(s, 'From ')); if (s.doubt) st.append(el('p', 'warn', s.doubt)); }
    else st.append(el('p', 'no', s.why));

    const rows = () => el('div', 'rows'), row = (box, t, sub, ...more) => { const d = el('div', 'row'), x = el('div', 't copyable', t); for (const y of [].concat(sub).filter(Boolean)) x.append(el('small', '', y)); d.append(x, ...more); box.append(d); };
    const pl = rows(), some = (all) => { if (all) more.places = true; pl.textContent = ''; const up = (p) => first.includes(p.id), many = g.places.length > 1, l = [...g.places].sort((a, b) => up(b) - up(a) || b.start - a.start), main = (l.find((p) => up(p)) || l.find((p) => p.start) || {}).id;
      for (const p of all ? l : l.slice(0, Math.max(6, first.length))) { row(pl, p.name, [p.id + (p.start && many ? ' \u00b7 start place' : '') + (g.last && g.last.id === p.id && many ? ' \u00b7 opened last' : ''), p.note, !p.in_notes && 'This id is not in the notes that were read, so check it.'], studio(g.id, p, 'Open in Studio', p.id === main ? 'primary' : ''), copier(p.id, 'Copy id', 'Place id')); pl.lastChild.dataset.row = p.id; }
      if (!all && l.length > Math.max(6, first.length)) { const d = el('div', 'row'); d.append(button('Show all ' + l.length + ' places', '', () => some(true))); pl.append(d); } }; some(!!more.places);
    const un = rows(), unis = [...new Set([...g.places.map((p) => p.universe), g.universe].filter(Boolean))]; for (const x of unis) row(un, 'Universe id', x + (unis.length > 1 ? ' \u00b7 ' + (g.places.filter((p) => p.universe === x).map((p) => p.name).slice(0, 3).join(', ') || 'the game itself') : ''), copier(x, 'Copy id', 'Universe id'));
    const pp = panel('Places', pl, ...(unis.length ? [un] : [])); if (!g.places.length) pp.append(el('p', 'no', 'No place ids known.')); if (g.places_note) pp.append(el('p', 'src', g.places_note)); rest.append(pp);
    if (g.figures) { const f = rows(); for (const [k, n] of g.figures.rows) row(f, k, '', el('b', '', n.toLocaleString('en-US'))); rest.append(panel('Player numbers', f, el('p', 'src', 'Stored on ' + g.figures.date + ' by the Roblox toolkit, for universe ' + g.figures.universe + '. Not live.'))); }
    const fo = rows(); for (const f of g.folders) { const b = button('Open folder', '', () => act(g.id, 'folder', String(f.n))); b.disabled = f.gone; row(fo, f.path, [f.note, f.gone && 'Not found'], b, copier(f.path, 'Copy path', 'Folder path')); } rest.append(panel('Folders', fo));
    const fi = rows(), many = (all) => {
      if (all) more.notes = true;
      fi.textContent = ''; const key = (f) => (/(^|\/)(CLAUDE|HANDOFF|PAUSED)\.md$/i.test(f.rel) ? 0 : 1), l = [...g.files].sort((a, b) => key(a) - key(b) || b.date.localeCompare(a.date));
      for (const f of all ? l : l.slice(0, 8)) { const b = el('button', 'link', short(f.rel)); b.type = 'button'; b.title = f.rel; b.onclick = () => openFile(f.rel, 0); const d = el('div', 'row'), t = el('div', 't'); t.append(b, el('small', '', (f.date ? f.date + (f.stated ? '' : ' (file date)') + ' \u00b7 ' : '') + (g.folders.length > 1 ? f.rel.split('/').slice(0, -1).join('/') + ' \u00b7 ' : '') + Math.max(1, Math.round(f.size / 1024)) + ' KB' + (g.changed.includes(f.rel) ? ' \u00b7 changed' : ''))); d.append(t); fi.append(d); }
      if (!all && l.length > 8) { const d = el('div', 'row'); d.append(button('Show all ' + l.length, '', () => many(true))); fi.append(d); }
    }; many(!!more.notes); const np = panel('Notes', fi), ch = g.changed; if (ch.length) np.append(el('p', 'src', 'Changed since Checkpoint was last open (read ' + when(g.before) + '): ' + ch.slice(0, 5).map(short).join(', ') + (ch.length > 5 ? ' and ' + (ch.length - 5) + ' more' : '') + '.')); if (!g.files.length) np.append(el('p', 'no', 'No CLAUDE.md or HANDOFF.md found.')); left.append(np);
    const b = nth >= 0 && ((on && box.querySelector('button[data-place="' + on + '"]')) || box.querySelectorAll('button')[nth]); if (b) b.focus({ preventScroll: true }); // the button he was on keeps the keyboard
  }

  // ---- his own entries: saved while he types, a moment after the last key
  let dirty = {}, dirtyFor = '', late = 0;
  function own() {
    const p = panel('Yours', el('p', 'no', 'What you enter here wins over the notes. Empty a field to go back to them.')), note = el('span'); note.id = 'saved'; p.firstChild.append(note);
    const m = game.mine, id = game.id, val = (k) => (m[k] ? m[k].v : '');
    const line = (label, k, n) => {
      const l = el('label', 'field', label); n.id = 'my-' + k; n.setAttribute('aria-label', label); l.append(n); p.append(l); n.value = val(k);
      n.addEventListener(n.tagName === 'SELECT' ? 'change' : 'input', () => { if (dirtyFor !== id) flush(); dirtyFor = id; dirty[k] = n.value; $('saved').textContent = 'Saving\u2026'; clearTimeout(late); late = setTimeout(flush, n.tagName === 'SELECT' ? 0 : 700); });
      n.addEventListener('blur', flush); if (n.tagName === 'TEXTAREA') n.setAttribute('spellcheck', 'true'); return n;
    };
    const s = el('select'); for (const x of ['', 'live', 'in progress', 'paused', 'idea', 'retired']) { const o = el('option', '', x ? KIND[x][0] : 'From the notes'); o.value = x; s.append(o); } line('Status', 'status', s);
    const n = el('input'); n.type = 'text'; n.maxLength = 80; n.placeholder = game.real_name; line('Name', 'name', n);
    const x = el('textarea'); x.maxLength = 600; x.placeholder = 'What you want to do next'; line('Next step', 'next', x);
    const t = el('textarea'); t.maxLength = 4000; t.rows = 4; t.placeholder = 'Anything to remember about this game'; line('Note', 'note', t);
    return p;
  }
  async function flush(closing) { // true: the window goes, nothing is drawn again
    clearTimeout(late); const f = dirty, id = dirtyFor; if (!Object.keys(f).length) return; dirty = {};
    const r = await call('mq_save', id, f), n = $('saved'), ok = r && r.ok;
    if (!ok) { if (dirtyFor === id) dirty = { ...f, ...dirty }; toast((r && r.say) || 'Not saved: the details are in data/app.log', { kind: 'error' }); }
    if (n && gid === id) n.textContent = ok ? 'Saved' : 'Not saved'; if (ok && closing !== true) await reload();
  }

  // ---- one notes file
  async function openFile(rel, line) {
    const f = await call('mq_file', gid, rel, line || 0); if (!f || !f.ok) { toast((f && f.why) || 'The file could not be read.', { kind: 'error' }); return false; }
    const v = el('div'), h = el('div', 'stick'); h.append(back(game.name, () => show('game')), el('b', '', short(rel)), findBar()); v.append(h, el('p', 'src', rel + (f.date ? ' \u00b7 ' + (f.stated ? 'dated ' : 'file changed ') + f.date : '') + ' \u00b7 read-only'));
    const last = f.from + f.lines.length - 1, part = f.from > 1 || last < f.total;
    if (part || f.cut) v.append(el('p', 'src', 'A long file: lines ' + f.from + ' to ' + last + ' of ' + f.total + (f.cut ? ' (its end is left out)' : '') + '.'));
    const nav = () => { const d = el('div', 'linenav'); if (f.from > 1) d.append(button('Earlier lines', '', () => openFile(rel, Math.max(0, f.from - 2600)))); if (last < f.total) d.append(button('Later lines', '', () => openFile(rel, Math.max(2500, last + 200)))); return d; };
    if (part) v.append(nav());
    const doc = el('div', 'card doc copyable'); let code = false, target = null;
    f.lines.forEach((t, i) => {
      const d = el('div'), s = el('span'), fence = /^\s*(>\s*)*```/.test(t), head = !code && !fence && /^#{1,6}\s/.test(t); d.dataset.n = f.from + i;
      if (code || fence) { d.className = 'c'; s.textContent = t || ' '; } else if (head) { d.className = 'h'; inline(s, t.replace(/^#+\s+/, '')); } else inline(s, t || ' ');
      if (fence) code = !code; if (f.from + i === line) { d.classList.add('at'); target = d; } d.append(s); doc.append(d);
    });
    v.append(doc); if (part) v.append(nav()); const word = view === 'file' && found.rel === rel ? $('find').value : ''; // other lines of the same file: he is still looking for it
    found = { doc, part, rel, l: [], i: -1, more: false };
    show('file', () => { $('v-file').replaceChildren(v); clearFound(); }); if (target) target.scrollIntoView({ block: 'center' }); if (word) { $('find').value = word; find(); } $('scroller').focus({ preventScroll: true }); $('say').textContent = short(rel); return true;
  }
  // ---- the search in it. The hits are ranges the browser colours in; the text itself stays as it is
  let found = null;
  const FOUND = 'mq-found', HERE = 'mq-here', MOST = 5000;
  const clearFound = () => { CSS.highlights.delete(FOUND); CSS.highlights.delete(HERE); };
  const step = (ic, label, d) => { const b = el('button', 'iconbtn'); b.type = 'button'; b.append(icon(ic)); b.title = label; b.setAttribute('aria-label', label); b.onclick = () => { move(d); }; b.disabled = true; b.dataset.step = d; return b; };
  function findBar() {
    const d = el('div', 'find'), l = el('label', 'search'), n = el('input'), k = el('span', 'count'); n.id = 'find'; n.type = 'search'; n.placeholder = 'Find in this file'; n.setAttribute('aria-label', 'Find in this file'); n.autocomplete = 'off'; n.spellcheck = false; n.maxLength = 200;
    k.id = 'found'; k.setAttribute('role', 'status'); l.append(icon('search'), n, el('kbd', '', 'Ctrl F')); d.append(l, k, step('up', 'Previous (Shift+Enter)', -1), step('down', 'Next (Enter)', 1));
    n.addEventListener('input', find);
    n.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); move(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); unfind(); $('scroller').focus({ preventScroll: true }); }
    });
    return d;
  }
  function unfind() { const n = $('find'), had = !!n.value; n.value = ''; find(); return had; }
  function find() { // the first hit is the one from what is on screen on
    const t = $('find').value, f = found; f.l = []; f.i = -1; f.more = false;
    if (t.trim()) {
      const re = new RegExp(t.trim().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+'), 'giu'); // the end of a line ends a hit too
      for (const s of f.doc.children) {
        const all = [], w = document.createTreeWalker(s.lastChild, 4); let text = ''; while (w.nextNode()) { all.push([text.length, w.currentNode]); text += w.currentNode.data; }
        const at = (i, end) => { let k = all.length - 1; while (k > 0 && (end ? all[k][0] >= i : all[k][0] > i)) k--; return [all[k][1], i - all[k][0]]; };
        for (const m of text.matchAll(re)) { if (f.l.length === MOST) { f.more = true; break; } const r = new Range(); r.setStart(...at(m.index)); r.setEnd(...at(m.index + m[0].length, true)); f.l.push(r); }
        if (f.more) break;
      }
      const top = edge(); f.i = f.l.findIndex((r) => r.getBoundingClientRect().bottom > top); if (f.i < 0 && f.l.length) f.i = 0;
    }
    at_();
  }
  const edge = () => document.querySelector('.stick').getBoundingClientRect().bottom;
  function move(d) { const f = found, n = f.l.length; if (!n) return; f.i = (f.i + d + n) % n; at_(); }
  function at_() { // colours the hits and brings the one he is at into view
    const { l, i, part, more } = found, t = $('find').value.trim(), k = $('found'), box = $('scroller').getBoundingClientRect(); clearFound();
    k.textContent = !t ? '' : l.length ? (i + 1) + ' of ' + l.length + (more ? '+' : '') : 'Not found'; k.title = t && part ? 'Only the lines shown here are searched' : '';
    if (t && part) k.textContent += ' in these lines'; for (const b of document.querySelectorAll('.find [data-step]')) b.disabled = !l.length;
    if (!l.length) return;
    CSS.highlights.set(FOUND, new Highlight(...l)); const h = new Highlight(l[i]); h.priority = 1; CSS.highlights.set(HERE, h);
    const r = l[i].getBoundingClientRect(); if (r.top < edge() + 8 || r.bottom > box.bottom - 8) $('scroller').scrollTop += r.top - (edge() + box.bottom) / 2;
  }

  function inline(n, t) { // **bold** and `code` as elements around plain text
    for (const x of t.split(/(`[^`]+`|\*\*[^*]+\*\*)/)) {
      if (!x) continue;
      if (x.length > 2 && x[0] === '`' && x.endsWith('`')) n.append(el('code', '', x.slice(1, -1))); else if (x.length > 4 && x.startsWith('**') && x.endsWith('**')) n.append(el('b', '', x.slice(2, -2))); else n.append(x);
    }
  }

  // ---- keeping up with Python
  let timer = 0, polling = false, had = '';
  const menuUp = () => !!document.querySelector('.menu:not(.leaving)'); // it belongs to what is on screen, and drawing anew can scroll, which closes it
  async function reload() { // nothing is drawn under an open menu: the next look at Python brings it
    const l = await call('mq_list'); if (!l || !l.games || menuUp()) return;
    info = l; const keep = $('scroller').scrollTop, focus = document.activeElement && document.activeElement.closest('.card'), inner = focus && [...focus.querySelectorAll('button')].indexOf(document.activeElement), fid = focus && focus.dataset.id;
    if (view === 'all') { redraw(true); $('scroller').scrollTop = keep; if (fid && cards.has(fid) && inner >= 0) { const b = cards.get(fid).c.querySelectorAll('button')[inner]; if (b) b.focus({ preventScroll: true }); } }
    if (gid) { const g = await call('mq_game', gid); if (menuUp()) info.rev = -1; else if (g && g.ok && g.id === gid) { const s = JSON.stringify({ ...g, rev: 0, read: 0 }); game = g; if (s !== had) { had = s; const y = $('scroller').scrollTop; fill(); if (view === 'game') $('scroller').scrollTop = y; } } }
  }
  async function poll() {
    clearTimeout(timer); if (polling) return; polling = true;
    const s = await call('mq_state');
    if (s && s.rev) {
      looked = s.looked; if (s.error) { $('bfix').hidden = !s.error.includes('games.json'); if ($('btext').textContent !== s.error) $('btext').textContent = s.error; } // the text stays while its box closes
      Suite.show($('banner'), !!s.error); again = again && (s.reading || Date.now() - again < 700) ? again : 0; if (looked) $('count').title = 'Notes last read at ' + when(looked);
      const selecting = String(getSelection()).length > 0; // not while he is marking text to copy
      if (s.rev !== info.rev && !selecting) await reload();
    }
    polling = false; clearTimeout(timer); if (!document.hidden) timer = setTimeout(poll, s && s.reading ? 600 : 2500);
  }
  // refresh: nothing moves and nothing is said when it works, as in Keystone; again holds back a second press during a reading
  const turn = $('refresh'); let again = 0;
  turn.onclick = async () => { if (again) return; again = Date.now(); await act('', 'refresh'); setTimeout(poll, 750); };
  $('bfix').onclick = () => act('', 'settings');
  $('sort').value = info.sort || 'updated'; $('sort').onchange = () => { redraw(); call('mq_set', 'sort', $('sort').value).then((r) => { if (!r || !r.ok) toast('This sorting could not be kept for the next start.', { kind: 'error' }); }); };
  q.addEventListener('input', () => { Suite.settings(false); if (view !== 'all') goAll(); else sift(); });
  const goBack = () => { if (view === 'file') show('game'); else if (view === 'game') goAll(); };
  function beside(l, k, down) { // the next row up or down, and there the card that stands nearest: the line of the retired games makes rows uneven
    const y = (x) => x.c.offsetTop, rows = l.map(y).filter((t) => (down ? t > y(k) : t < y(k))); if (!rows.length) return null;
    const row = down ? Math.min(...rows) : Math.max(...rows), far = (x) => Math.abs(x.c.offsetLeft - k.c.offsetLeft); return l.filter((x) => y(x) === row).reduce((a, b) => (far(b) < far(a) ? b : a));
  }
  function folder(e, a, typing) { // Ctrl+Shift+F: the first folder of the card with the keyboard, else of the marked one, else of the open game
    if (Suite.busy() || typing && a !== q) return; e.preventDefault(); if (e.repeat) return;
    const c = view === 'all' && a && a.closest('.card'), id = view !== 'all' ? gid : c ? c.dataset.id : sel; if (id) act(id, 'folder', '0');
  }
  document.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Alt') flush(); // Alt+F4 closes at once: what he just typed is saved first
    const a = document.activeElement, tag = a && a.tagName, typing = /INPUT|TEXTAREA|SELECT/.test(tag), ctrl = e.ctrlKey && !e.altKey && !e.shiftKey;
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'f') { folder(e, a, typing); return; }
    if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); Suite.settings(false); if (view !== 'all') goAll(); q.focus(); q.select(); return; }
    if (Suite.busy()) return;
    if (e.key === 'Escape') {
      if (typing && view !== 'all') { a.blur(); e.preventDefault(); return; }
      if (view === 'file' && unfind()) { /* the search goes first */ } else if (view !== 'all') goBack(); else if (q.value) { q.value = ''; sift(); } else if (sel || a === q) { mark(''); q.blur(); } else return; // what is left over leaves full screen
      e.preventDefault(); return;
    }
    if (e.key === 'F10' && e.shiftKey && !ctrl && !e.altKey) { if ((!typing || a === q) && (e.repeat || menuFor(a))) e.preventDefault(); return; }
    if (view !== 'all' && a === q && e.key === 'Enter') { goAll(); return; }
    if (view !== 'all' || tag === 'SELECT') return;
    const inQ = a === q;
    if (/^Arrow/.test(e.key) && !e.ctrlKey && !e.altKey && !(inQ && q.value && /Left|Right/.test(e.key))) {
      const l = shown(); if (!l.length) return;
      e.preventDefault(); if (tag === 'BUTTON') a.blur();
      const i = l.findIndex((k) => k.g.id === sel); if (i < 0) { mark(l[0].g.id); return; }
      const n = /Left|Right/.test(e.key) ? l[i + (e.key === 'ArrowLeft' ? -1 : 1)] : beside(l, l[i], e.key === 'ArrowDown'); if (n) mark(n.g.id);
      return;
    }
    if (e.key === 'Enter' && ctrl) { // the card with the keyboard, else the marked one; held down it counts once
      e.preventDefault(); const c = a && a.closest('.card'), k = cards.get(c ? c.dataset.id : sel); if (k && !e.repeat) openPlace(k); return;
    }
    if (e.key === 'Enter' && tag !== 'BUTTON' && sel && !e.repeat) { e.preventDefault(); openGame(sel, cards.get(sel).hits); return; }
    if (!inQ && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1 && !/[ /?]/.test(e.key)) q.focus(); // / and ? are the kit's: the search and the list of keys
  });
  const onMarked = (e) => { const s = getSelection(); return !s.isCollapsed && [...s.getRangeAt(0).getClientRects()].some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom); }; // marked text: the kit's Copy
  document.addEventListener('contextmenu', (e) => { // a mouse, or the keyboard's menu key (Shift+F10 is above)
    const mouse = e.button === 2, n = mouse ? e.target : document.activeElement; if (Suite.busy() || !(n instanceof Element) || (n !== q || mouse) && n.closest('input,textarea,select') || mouse && onMarked(e)) return;
    if (menuFor(n, mouse ? { x: e.clientX, y: e.clientY } : null)) e.preventDefault();
  });
  addEventListener('focus', poll); addEventListener('blur', flush);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  document.addEventListener('dragover', (e) => e.preventDefault()); document.addEventListener('drop', (e) => e.preventDefault());

  const games = () => Suite.card('Games list', [
    Suite.row('Games on this page', Suite.btn('Edit', '', () => act('', 'settings')), 'Opens the list (games.json) in Notepad. Save it and this window follows.'),
  ]);
  const keys = () => Suite.card('Keys', [Suite.row('All keys', Suite.btn('Show', '', () => Suite.keys()), 'Or press ? anywhere outside a text field.')]);
  const KEYS = [
    ['Games', [['Ctrl K', 'Search; typing does the same'], ['\u2190 \u2191 \u2192 \u2193', 'Move the mark'], ['Enter', 'Open the marked game'], ['Ctrl Enter', 'Open its last place, or the found one, in Studio'], ['Ctrl Shift F', 'Open the game\u2019s first folder'], ['Shift F10', 'The menu of a game or a place']]],
    ['In a notes file', [['Ctrl F', 'Find in this file'], ['Enter', 'Next hit'], ['Shift Enter', 'The hit before']]],
  ];
  Suite.init({ cards: [games, keys], beforeClose: flush, keys: KEYS, back: goBack, settingsKey: true, search: () => (view === 'file' ? $('find') : q) }); // what he just typed is saved first
  window.MQ_flush = () => flush(true); // Alt+F4 and the taskbar's Close: window.py asks for it (on_close)
  drawAll(); Suite.ready(async () => { try { await asLeft(); } finally { poll(); } });
})();
