'use strict';
// The page. It draws what Python tells it (text only, never markup) and sends back a name from a fixed list with ids.
// The bar, menus, dialogs, messages, Settings and all icons are the suite kit's (suite.js, icons.js): Suite.
(() => {
  const $ = (id) => document.getElementById(id);
  const { el, when } = Suite;
  let unsaved = null; // the volume, a moment before it is saved
  const saving = new Set(), save = (p) => { saving.add(p); const done = () => saving.delete(p); p.then(done, done); return p; }; // stars, collections and how it plays, not saved yet
  // no time limit: a copy, a sound or the folder window may take a while. A refused message is said in words
  const REFUSED = 'That did not work: too much at once, or something Foley does not know.';
  const BY_ITSELF = new Set(['scan_state', 'send_state', 'thumbs', 'plan']), mute = new Set(); // asked again and again without a click: said once, until they are answered again
  // null: no answer, and that has been said here, so nobody says it again. Anything else that is nothing comes as undefined
  const call = async (name, ...a) => {
    try { const f = window.pywebview && window.pywebview.api[name], r = f ? await (/^(star|coll_|listen|heard)/.test(name) ? save(f(...a)) : f(...a)) : undefined; mute.delete(name); return r === null ? undefined : r; }
    catch (e) { if (/refused|too long/.test(e)) return { ok: false, say: REFUSED }; console.error(name, e); if (!mute.has(name)) toast('Foley did not answer.', 'error'); if (BY_ITSELF.has(name)) mute.add(name); return null; }
  };
  window.FOLEY_flush = () => { if (unsaved) unsaved(); return Promise.allSettled([...saving]).then(() => 1); }; // the window closes: window.py waits for them (on_close)
  const icon = (name, fill) => { const s = Suite.icon(name); if (fill) s.classList.add('solid'); return s; };
  const btn = (cls, text, on, label) => { const b = el('button', cls, text); b.type = 'button'; if (on) b.onclick = on; if (label) { b.title = label; b.setAttribute('aria-label', label); } return b; };
  const TYPES = [['', 'All'], ['sound', 'Sounds'], ['music', 'Music'], ['icon', 'Icons'], ['texture', 'Textures'], ['model', 'Models'], ['effect', 'Effects'], ['other', 'Other']];
  const ONE = { sound: 'Sound', music: 'Music', icon: 'Icon', texture: 'Texture', model: 'Model', effect: 'Effect', other: 'Other' };
  const LIC = { cc0: ['CC0', 'CC0, no credit needed', 'ok'], free: ['Free use', 'Royalty-free', 'ok'], own: ['Yours', 'Your own work', 'ok'], credit: ['Credit', 'Free, credit needed', 'info'], other: ['See terms', 'Other terms', 'warn'], limited: ['Limited', 'Limited use', 'warn'], unknown: ['Unknown', 'License unknown', ''] };
  const LENGTH = [['1', 'Under 1 second'], ['5', '1 to 5 seconds'], ['30', '5 to 30 seconds'], ['120', '30 seconds to 2 minutes'], ['long', 'Over 2 minutes']];
  const SIZE = [['100k', 'Under 100 KB'], ['1m', '100 KB to 1 MB'], ['10m', '1 to 10 MB'], ['100m', '10 to 100 MB'], ['huge', 'Over 100 MB']];
  const SORT = [['', 'Best match'], ['name', 'Name'], ['new', 'Newest'], ['short', 'Shortest'], ['long', 'Longest'], ['small', 'Smallest'], ['big', 'Largest'], ['heard', 'Last played']];
  const VISUAL = new Set(['icon', 'texture', 'model', 'effect', 'other']);

  let info = window.START || {}, ears = { volume: 100, loop: false, follow: false, ...(info.listen || {}) }, q = {}, rows = [], more = false, loading = 0, cur = null, item = null, view = '', anchor = -1;
  const chosen = new Map(); // id -> row
  const pics = new Map();   // id -> data URI or null

  // ---- how things are written
  const n = (x) => (x || 0).toLocaleString('en-US');
  const size = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) + ' MB' : b >= 1e3 ? Math.round(b / 1e3) + ' KB' : b + ' B');
  const len = (s) => { if (s == null) return ''; if (s < 10) return s.toFixed(1) + ' s'; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x; };
  const stem = (name) => name.replace(/\.[^.]+$/, '');
  const title = (r) => r.title || stem(r.name);
  const sourceName = (id) => (info.sources.find((s) => s.id === id) || { name: id }).name;

  const toast = (text, kind = 'ok') => Suite.toast(text, { kind });
  const told = (r, fine) => { if (r && r.ok) { if (fine) toast(fine); return true; } if (r !== null) toast((r && r.say) || 'That did not work.', 'error'); return false; };
  function copy(text) {
    const t = el('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); toast(ok ? 'Copied' : 'Could not copy', ok ? 'ok' : 'error');
  }
  const badge = (text, kind) => { const b = el('span', 'badge', text); if (kind) b.dataset.k = kind; return b; };

  // ---- menus: [label, value, {n: count, on, icon, tip}], '-' for a line, {head} for a sentence; find: words for a search field
  async function menu(from, items, pick, find) {
    const v = await Suite.menu(from, items.map((i) => { if (!Array.isArray(i)) return i; const [text, value, o = {}] = i; return { text, value: { value }, on: o.on, icon: o.icon, title: o.tip, count: o.n == null ? undefined : n(o.n) }; }), find ? { filter: find } : {});
    if (v) pick(v.value);
  }

  // ---- the types are the tabs of the top bar
  function types(counts, all) {
    const host = $('types');
    if (!host.querySelector('button')) {
      for (const [v, text] of TYPES) { const b = btn('', text, () => { if (v === (q.type || '')) return; Suite.pick(host, b); set({ type: v, ...(VISUAL.has(v) ? { length: '' } : {}) }); }); b.dataset.v = v; b.append(el('span')); host.append(b); }
      host.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d || e.altKey) return; e.preventDefault(); e.stopPropagation(); const l = [...host.querySelectorAll('button')], t = l[(l.indexOf(document.activeElement) + d + l.length) % l.length]; t.click(); t.focus(); };
    }
    for (const b of host.querySelectorAll('button')) b.lastChild.textContent = n(b.dataset.v ? counts[b.dataset.v] || 0 : all);
    Suite.pick(host, host.querySelector('[data-v="' + (q.type || '') + '"]')); Suite.fit(host);
  }

  // ---- filters
  const label = (list, v) => (list.find((x) => x[0] === v) || ['', v])[1];
  function pills() {
    const host = $('pills'), sounds = !q.type || q.type === 'sound' || q.type === 'music', had = host.contains(document.activeElement) && document.activeElement.dataset.p; host.textContent = '';
    const coll = q.coll && info.colls.find((c) => String(c.id) === q.coll);
    const add = (key, name, value, onpick) => {
      const b = btn('pill' + (value ? ' on' : ''), null, () => onpick(b)); b.dataset.p = key; b.append(el('span', '', value || name));
      if (value) { const x = icon('x'); x.onclick = (e) => { e.stopPropagation(); set({ [key]: '', ...(key === 'source' ? { folder: '' } : key === 'heard' && q.sort === 'heard' ? { sort: '' } : {}) }); }; b.append(x); b.title = name + ': ' + value; } else b.append(Suite.arrow());
      host.append(b); return b;
    };
    const simple = (key, list) => (b) => menu(b, [['Any', '', { on: !q[key] }], ...list.map(([v, l, c]) => [l, v, { on: q[key] === v, n: c }])], (v) => set({ [key]: v }));
    add('source', 'Source', q.source && sourceName(q.source), (b) => menu(b, [['All sources', '', { on: !q.source }], ...info.sources.map((s) => [s.name + (s.here ? '' : ' (not there)'), s.id, { on: q.source === s.id, n: s.n, tip: s.folder }])], (v) => set({ source: v, folder: '' })));
    if (q.source) add('folder', 'Folder', q.folder && q.folder.split('\\').pop(), (b) => folderMenu(b, q.folder || ''));
    add('lic', 'License', q.lic && LIC[q.lic][1], simple('lic', Object.keys(LIC).filter((g) => info.groups[g]).map((g) => [g, LIC[g][1], info.groups[g]])));
    if (sounds) add('length', 'Length', q.length && label(LENGTH, q.length), simple('length', LENGTH));
    add('size', 'Size', q.size && label(SIZE, q.size), simple('size', SIZE));
    add('coll', 'Collection', q.coll && (coll ? coll.name : 'Collection'), collMenu);
    add('used', 'Used in', q.used && (q.used === 'any' ? 'Any project' : q.used), (b) => menu(b, [['Anywhere or not at all', '', { on: !q.used }], ['Any project', 'any', { on: q.used === 'any' }], ...(info.used.length ? ['-'] : [{ head: 'No copies found in your projects yet.' }]), ...info.used.map((u) => [u, u, { on: q.used === u }])], (v) => set({ used: v })));
    if (sounds || q.heard) add('heard', 'Played', q.heard && 'Played lately', (b) => menu(b, [['Played or not', '', { on: !q.heard }], ['Played lately', 'yes', { on: !!q.heard }]], (v) => set({ heard: v, sort: '' })));
    const usual = q.heard ? 'heard' : q.text ? '' : 'name', s = btn('pill', null, () => menu(s, SORT.filter((x) => (x[0] || q.text && !q.heard) && (x[0] !== 'heard' || q.heard)).map(([v, l]) => [l, v, { on: (q.sort || usual) === v }]), (v) => set({ sort: v })));
    s.append(el('span', '', 'Sort: ' + label(SORT, q.sort || usual).toLowerCase()), Suite.arrow()); s.dataset.p = 'sort'; host.append(s);
    if (['source', 'folder', 'lic', 'length', 'size', 'coll', 'used', 'heard'].some((k) => q[k])) host.append(btn('pill', 'Clear filters', () => set({ source: '', folder: '', lic: '', length: '', size: '', coll: '', used: '', heard: '', ...(q.sort === 'heard' ? { sort: '' } : {}) })));
    if (had && !document.documentElement.classList.contains('bym')) { const b = host.querySelector('[data-p=' + had + ']'); if (b) b.focus({ preventScroll: true }); } // the keyboard stays where it was
  }
  async function folderMenu(b, at) {
    const l = await call('folders', q.source, at); if (!l || !b.isConnected) return;
    const items = [[at ? 'All of ' + at.split('\\').pop() : 'All of ' + sourceName(q.source), ['here', at], { on: (q.folder || '') === at }]];
    if (at) items.push(['Back', ['go', at.split('\\').slice(0, -1).join('\\')], { icon: 'back' }]);
    if (l.length) items.push('-'); else items.push({ head: 'No folders in here.' });
    for (const f of l) items.push([f.name, ['go', f.path], { n: f.n, icon: 'folder' }]);
    menu(b, items, async ([what, path]) => { if (what === 'here') set({ folder: path }); else { before(); q.folder = path; if (!path) delete q.folder; pills(); await load(); const p = $('pills').querySelector('[data-p=folder]'); if (p && (q.folder || '') === path && !Suite.busy()) folderMenu(p, path); } }, l.length > 12 ? 'Find a folder' : '');
  }
  function collMenu(b) {
    const items = [['All files', '', { on: !q.coll }], ...info.colls.map((c) => [c.name, String(c.id), { on: q.coll === String(c.id), n: c.here }]), '-', ['New collection', '+', { icon: 'plus' }]];
    const mine = q.coll && q.coll !== 'stars' && info.colls.find((c) => String(c.id) === q.coll);
    if (mine) items.push(['Rename ' + mine.name, 'r'], ['Delete ' + mine.name, 'd']);
    menu(b, items, async (v) => {
      if (v === '+') return newColl([]);
      if (v === 'r') { const name = await ask('Rename collection', mine.name, 'Rename'); if (name && told(await call('coll_rename', mine.id, name), 'Renamed')) { await refresh(); pills(); } return; }
      if (v === 'd') { if (await Suite.confirm({ title: 'Delete collection', text: 'Delete ' + mine.name + '? Only the collection goes. Its ' + n(mine.n) + (mine.n === 1 ? ' file stays where it is.' : ' files stay where they are.'), ok: 'Delete', danger: true }) && told(await call('coll_delete', mine.id), 'Collection deleted')) { await refresh(); set({ coll: '' }); } return; }
      set({ coll: v });
    });
  }
  async function newColl(ids) {
    const name = await ask('New collection', '', 'Create'); if (!name) return;
    const r = await call('coll_new', name, ids); if (!told(r)) return; // name and files in one message: the window may close before the answer
    await refresh(); pills(); if (item) show(item.id, true); toast(ids.length ? 'Added to ' + r.name : r.name + ' created');
  }
  function set(p, typed) { before(typed); Object.assign(q, p); for (const k of Object.keys(q)) if (q[k] === '') delete q[k]; pills(); left(); load(); }
  // the type and the sort order stay until next time, what was searched for does not
  function left() { for (const [k, v] of [['kind', q.type || ''], ['sort', q.sort === 'heard' ? '' : q.sort || '']]) if (kept[k] !== v) Suite.keep(k, kept[k] = v); }
  const kept = { kind: '', sort: '' };

  // ---- back to the last search: the last 30, while the window is open
  const steps = []; let typedAt = -1e9;
  const same = (a, b) => { a = { ...a }; b = { ...b }; return Object.keys({ ...a, ...b }).every((k) => a[k] === b[k]); };
  function before(typed) { // called ahead of every change. What is typed in one go is one step
    const t = performance.now(), go = typed && t - typedAt < 2000; typedAt = typed ? t : -1e9; if (go) return;
    steps.push({ q: { ...q }, cur, n: rows.length, top: $('results').scrollTop }); if (steps.length > 30) steps.shift();
  }
  async function back() {
    clearTimeout(typing); typedAt = -1e9; let s;
    do s = steps.pop(); while (s && (same(s.q, q) || s.q.coll && !info.colls.some((c) => String(c.id) === s.q.coll))); // the same once more, or a collection that is gone
    if (!s) return;
    q = { ...s.q }; inp.value = q.text || ''; pills(); left(); const me = searchNo + 1; await load();
    for (let had = -1; me === searchNo && more && rows.length < s.n && rows.length > had;) { had = rows.length; await next(); }
    if (me !== searchNo) return;
    if (s.cur && s.cur !== cur) show(s.cur); $('results').scrollTop = s.top; if (s.cur) visible(s.cur); $('rows').focus({ preventScroll: true });
  }

  // ---- results
  let searchNo = 0;
  const nowView = () => view || (VISUAL.has(q.type) ? 'grid' : 'list');
  async function load(keep) {
    const me = ++searchNo; loading = 1; const r = await call('find', { ...q }); // no paging meanwhile
    if (me !== searchNo) return; loading = 0;
    if (!r || !r.rows) { more = false; if (r !== null) toast((r && r.say) || 'The search did not work.', 'error'); return; }
    rows = r.rows; more = r.more; anchor = -1;
    const c = r.counts, all = Object.values(c).reduce((a, b) => a + b, 0);
    types(c, all);
    if (!keep) { for (const id of [...chosen.keys()]) if (!rows.some((x) => x.id === id)) chosen.delete(id); }
    draw(); if (!keep) $('results').scrollTop = 0;
    empty(q.type ? c[q.type] || 0 : all);
    const typed = !!(q.text || q.type || Object.keys(q).length);
    $('count').textContent = typed ? n(q.type ? c[q.type] || 0 : all) + ' found' : info.total ? n(info.total) + ' files' : '';
  }
  async function empty(count) {
    const e = $('empty'); e.hidden = !!count; e.textContent = ''; if (count) { if (q.coll) lost(); return; }
    if (!info.total) { e.textContent = info.scanned ? 'Nothing was found in your folders. Check the list of folders in Settings, then scan again.' : scanning ? 'Files show up here as the scan finds them.' : 'Nothing is listed yet. Press Scan to look through your folders. The first scan takes a while; you can stop it, and the next one carries on.'; return; }
    e.textContent = q.coll && Object.keys(q).length === 1 ? 'Nothing in here yet. Choose files and add them.' : q.heard && Object.keys(q).length === 1 ? 'Nothing played yet. Sounds you play show up here.' : 'Nothing matches. ' + (Object.keys(q).some((k) => !['text', 'sort'].includes(k)) ? 'Try with fewer filters.' : 'Try fewer or shorter words.');
    if (q.coll) lost();
  }
  async function lost() {
    const l = await call('lost', q.coll); if (!l || !l.length || !q.coll) return;
    const e = $('empty'); e.hidden = false; e.textContent = n(l.length) + (l.length === 1 ? ' file of this collection is' : ' files of this collection are') + ' no longer where they were: ' + l.slice(0, 5).join(', ') + (l.length > 5 ? ' and more.' : '');
  }
  let paging = null;
  const next = () => paging || (paging = nextPage().finally(() => { paging = null; }));
  async function nextPage() {
    if (!more || loading) return; loading = 1; const me = searchNo;
    const r = await call('find', { ...q, offset: rows.length }); if (me !== searchNo) return;
    loading = 0; if (!r || !r.rows) return; more = r.more; const have = new Set(rows.map((x) => x.id)), add = r.rows.filter((x) => !have.has(x.id)); rows.push(...add); if (!near()) room();
  }
  const views = Suite.seg([['list', ''], ['grid', '']], 'list', (v) => { view = v; Suite.keep('view', v); draw(); }, 'View'); views.id = 'view';
  for (const b of views.children) { const t = b.dataset.v === 'list' ? 'List' : 'Tiles'; b.append(icon(b.dataset.v)); b.title = t; b.setAttribute('aria-label', t); }
  document.querySelector('.filters').append(views);
  function draw() {
    const host = $('rows'), box = $('results'), long = rows.length > WHOLE, top = long ? box.scrollTop : 0;
    host.textContent = ''; host.className = nowView() === 'grid' ? 'tiles' : 'list'; waiting.clear(); failed.clear(); retry(); from = pitch = 0; fit(0, long ? NEAR : rows.length);
    Suite.pick(views, views.querySelector('[data-v=' + nowView() + ']'));
    many(); if (long) { gauge(); room(); box.scrollTop = top; near(); }
  }
  function built(list) {
    const grid = nowView() === 'grid', f = document.createDocumentFragment();
    for (const r of list) f.append(grid ? tile(r) : line(r));
    return f;
  }
  // a long list: only the rows near the screen are in the page, and empty room above and below stands for the others
  const WHOLE = 300, NEAR = 100; let from = 0, across = 1, pitch = 0; // rows[from] is the first row in the page; how many stand side by side; from one line to the next
  const upTo = () => from + $('rows').children.length;
  function gauge() {
    const host = $('rows'), css = getComputedStyle(host); across = nowView() === 'grid' ? css.gridTemplateColumns.split(' ').length : 1;
    pitch = parseFloat(getComputedStyle(host.firstChild).height) + parseFloat(css.rowGap);
  }
  function room() {
    const host = $('rows'), lines = (k) => Math.ceil(k / across) * pitch, end = upTo(); let i = from;
    host.style.setProperty('--above', lines(from) + 'px'); host.style.setProperty('--below', lines(rows.length) - lines(end) + 'px');
    for (const node of host.children) { node.setAttribute('aria-posinset', ++i); node.setAttribute('aria-setsize', rows.length); }
    away();
  }
  function away() { const i = rows.findIndex((r) => r.id === cur); $('rows').classList.toggle('away', i >= 0 && (i < from || i >= upTo())); } // the selected row is not in the page (app.css)
  function fit(a, b) { // the rows a to b are in the page, no others
    const host = $('rows'), at = document.activeElement, held = at !== host && host.contains(at);
    if (a >= upTo() || b <= from) { host.textContent = ''; from = a; }
    for (; from < a; from++) host.firstChild.remove();
    while (upTo() > b) host.lastChild.remove();
    if (from > a) { host.prepend(built(rows.slice(a, from))); from = a; }
    if (upTo() < b) host.append(built(rows.slice(upTo(), b)));
    look(); room(); if (held && !host.contains(at)) host.focus({ preventScroll: true });
  }
  const about = (first, last) => fit(Math.max(0, Math.floor((first - NEAR) / across) * across), Math.min(rows.length, Math.ceil((last + NEAR) / across) * across));
  function near() { // true: other rows are in the page now
    const all = rows.length, end = upTo(), box = $('results'), tall = box.clientHeight;
    if (all <= WHOLE) { if (!from && end === all) return false; fit(0, all); return true; }
    if (!tall) return false; if (!pitch) gauge();
    const first = Math.floor(box.scrollTop / pitch) * across, last = first + Math.ceil(tall / pitch + 1) * across, least = NEAR / 2;
    if (from % across === 0 && (!from || first - from >= least) && (end === all || end - last >= least) && end - from <= last - first + WHOLE) return false;
    about(first, last); return true;
  }
  const reach = (i) => { if (i >= 0 && (i < from || i >= upTo())) about(i, i); };
  new ResizeObserver(() => { if (rows.length > WHOLE && $('results').clientHeight) { gauge(); if (!near()) room(); } }).observe($('results'));
  const isSound = (r) => r.type === 'sound' || r.type === 'music';
  function pic(r) { // a small picture where there is one, else a plain sign of the type
    const got = pics.get(r.id); if (got) return shown(got);
    const s = icon(r.type === 'model' ? 'model' : r.type === 'other' && !(r.thumb && got === undefined) ? 'file' : 'picture');
    if (r.thumb && got === undefined) s.dataset.want = r.id;
    return s;
  }
  function shown(src) { const i = el('img'); i.alt = ''; i.draggable = false; i.onload = () => tell(i); i.src = src; return i; }
  const probe = el('canvas').getContext('2d', { willReadFrequently: true }); probe.canvas.width = probe.canvas.height = 16;
  function tell(img) { // a drawing in white or black only: its box gets a ground it can be seen on (app.css)
    probe.clearRect(0, 0, 16, 16); probe.drawImage(img, 0, 0, 16, 16); const d = probe.getImageData(0, 0, 16, 16).data; let solid = 0, light = 0, clear = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 16) clear++; else { solid++; light += (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255; } }
    const box = img.parentElement; if (box && solid && clear > 25) { const l = light / solid; if (l > 0.82) box.dataset.g = 'pale'; else if (l < 0.2) box.dataset.g = 'dim'; }
  }
  function common(node, r) {
    node.dataset.id = r.id; node.setAttribute('role', 'option');
    node.classList.toggle('sel', cur === r.id); node.setAttribute('aria-selected', String(cur === r.id)); node.classList.toggle('on', chosen.has(r.id)); node.classList.toggle('playing', playing() && snd.id === r.id); node.classList.toggle('heard', !!r.heard);
    const ck = btn('ck', null, (e) => { e.stopPropagation(); choose(r, e.shiftKey); }, 'Choose ' + title(r)); ck.append(icon('check')); ck.tabIndex = -1; ck.setAttribute('role', 'checkbox'); ck.setAttribute('aria-checked', String(chosen.has(r.id)));
    const st = btn('st' + (r.star ? ' on' : ''), null, (e) => { e.stopPropagation(); star([r], !r.star); }, r.star ? 'Remove star' : 'Star'); st.append(icon('star')); st.tabIndex = -1;
    node.onclick = (e) => { $('rows').focus({ preventScroll: true }); if (e.ctrlKey || e.shiftKey) choose(r, e.shiftKey); else go(r); };
    node.ondblclick = () => { if (isSound(r)) { if (ears.follow) start(r.id); else toggle(r.id); } }; // there the first click has started it
    node.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); if (!Suite.busy()) rowMenu({ x: e.clientX, y: e.clientY }, chosen.has(r.id) ? [...chosen.values()] : [r]); };
    node.addEventListener('dragstart', (e) => { // the kit's own listener, which starts it, comes next
      out = chosen.has(r.id) ? [...chosen.keys()] : [r.id];
      if (out.length > 50) { e.preventDefault(); e.stopImmediatePropagation(); toast('You can drag 50 files at a time.', 'warn'); }
    });
    Suite.dragOut(node, () => out);
    return [ck, st];
  }
  const where = (r) => r.dir ? r.dir.split('\\').slice(-2).join(' › ') : sourceName(r.source);
  function line(r) {
    const node = el('div', 'r'), [ck, st] = common(node, r); let lead;
    if (isSound(r)) { lead = btn('lead', null, (e) => { e.stopPropagation(); toggle(r.id); }, 'Play ' + title(r)); lead.tabIndex = -1; lead.append(icon(playing() && snd.id === r.id ? 'pause' : 'play', true)); } else { lead = el('span', 'lead'); lead.append(pic(r)); if (given.has(r.id)) lead.title = UNLOADED; }
    const nm = el('div', 'nm'); nm.append(el('b', '', title(r)), el('small', '', (r.title ? r.name + ' · ' : '') + where(r))); nm.title = r.name + '\n' + r.dir;
    const lic = badge(LIC[r.grp][0], LIC[r.grp][2]); lic.classList.add('lic'); lic.title = r.lic || 'No license found for this file';
    node.append(ck, lead, nm, el('span', 'cell len', isSound(r) ? len(r.seconds) : r.width ? r.width + '×' + r.height : r.ext.slice(1).toUpperCase()), el('span', 'cell size', size(r.size)), lic, st);
    return node;
  }
  function tile(r) {
    const node = el('div', 'tile'), [ck, st] = common(node, r), ph = isSound(r) ? btn('ph', null, (e) => { e.stopPropagation(); toggle(r.id); }, 'Play ' + title(r)) : el('span', 'ph');
    ph.tabIndex = -1; ph.append(isSound(r) ? icon(playing() && snd.id === r.id ? 'pause' : 'play', true) : pic(r)); if (given.has(r.id)) ph.title = UNLOADED;
    const b = el('b', '', title(r)); node.title = r.name + '\n' + r.dir; node.append(ck, st, ph, b, el('small', '', (isSound(r) ? len(r.seconds) : r.sheet ? 'Flipbook' : r.width ? r.width + '×' + r.height : r.ext.slice(1).toUpperCase()) + ' · ' + LIC[r.grp][0])); return node;
  }
  // pictures are asked for in small groups, only for what is on screen
  const waiting = new Set(), failed = new Map(), given = new Set(); let asking = 0; // failed: id -> how often in a row it got no answer; given: given up after three tries, tried again in the next list
  const UNLOADED = 'This picture could not be loaded';
  const seen = new IntersectionObserver((es) => { for (const e of es) { const id = +e.target.dataset.want; if (!id) continue; if (e.isIntersecting) waiting.add(id); else waiting.delete(id); } ask4(); }, { root: $('results'), rootMargin: '300px' });
  function look() { for (const s of $('rows').querySelectorAll('svg[data-want]:not([data-seen])')) { s.dataset.seen = 1; seen.observe(s); } }
  const retry = () => { for (const i of given) pics.delete(i); };
  async function ask4() {
    if (asking >= 2 || !waiting.size) return; asking++;
    const ids = [...waiting].slice(0, 12); for (const i of ids) waiting.delete(i);
    const got = await call('thumbs', ids), fine = got && got.ok !== false; asking--;
    if (pics.size > 3000) pics.clear();
    if (fine) { retry(); given.clear(); }
    const first = !given.size;
    for (const i of ids) {
      const s = $('rows').querySelector('svg[data-want="' + i + '"]'), times = fine ? 0 : (failed.get(i) || 0) + 1;
      if (times && times < 3) { failed.set(i, times); if (s) waiting.add(i); continue; }
      failed.delete(i); pics.set(i, fine && got[i] || null); if (!fine) given.add(i);
      if (!s) continue; seen.unobserve(s); delete s.dataset.want;
      s.parentNode.title = fine ? '' : UNLOADED; if (fine && got[i]) s.replaceWith(shown(got[i]));
    }
    if (first && given.size && got) toast('Some pictures could not be loaded. ' + (got.say || ''), 'error');
    if (fine) ask4(); else setTimeout(ask4, 1000);
  }
  $('results').addEventListener('scroll', () => { const e = $('results'); near(); if (e.scrollTop + e.clientHeight > e.scrollHeight - 900) next(); }, { passive: true });

  // ---- choosing several
  function choose(r, range) {
    const i = rows.findIndex((x) => x.id === r.id);
    if (range && anchor >= 0) for (const x of rows.slice(Math.min(anchor, i), Math.max(anchor, i) + 1)) chosen.set(x.id, x);
    else if (chosen.has(r.id)) chosen.delete(r.id); else chosen.set(r.id, r);
    anchor = i;
    if (chosen.size > 500) { for (const k of [...chosen.keys()].slice(500)) chosen.delete(k); toast('500 files at a time is the limit.', 'warn'); }
    many();
  }
  function many() {
    for (const node of $('rows').children) { const on = chosen.has(+node.dataset.id); node.classList.toggle('on', on); node.querySelector('.ck').setAttribute('aria-checked', String(on)); }
    $('rows').classList.toggle('choosing', chosen.size > 0);
    const m = $('many'); if (!chosen.size) { Suite.show(m, false); return; }
    m.textContent = ''; const l = () => [...chosen.values()], add = btn('btn', 'Add to collection', () => addMenu(add, l().map((x) => x.id)));
    m.append(el('span', '', n(chosen.size) + ' chosen'), btn('btn', 'Star', () => star(l(), true)), add, btn('btn primary', 'Send to project', () => send(l().map((x) => x.id))), btn('btn', 'Clear', () => { chosen.clear(); many(); }));
    Suite.show(m, true);
  }
  async function star(list, on) {
    if (!told(await call('star', list.map((r) => r.id), on))) return;
    for (const r of list) r.star = on;
    for (const r of rows) if (list.some((x) => x.id === r.id)) { r.star = on; const node = $('rows').querySelector('[data-id="' + r.id + '"]'); if (node) { const s = node.querySelector('.st'); s.classList.toggle('on', on); s.title = on ? 'Remove star' : 'Star'; s.setAttribute('aria-label', s.title); } }
    if (item && list.some((x) => x.id === item.id)) { item.star = on; const s = $('side').querySelector('.star'); if (s) { s.classList.toggle('on', on); s.title = on ? 'Remove star' : 'Star'; s.setAttribute('aria-label', s.title); } }
    if (list.length > 1) toast(on ? n(list.length) + ' files starred' : 'Stars removed from ' + n(list.length) + ' files');
    await refresh(); if (q.coll === 'stars') load(true);
  }
  // what is chosen, or else the file that is selected; as the list knows it now
  const now = (r) => rows.find((x) => x.id === r.id) || r;
  const meant = () => { const r = rows.find((x) => x.id === cur); return chosen.size ? [...chosen.values()] : r ? [r] : []; };
  const starAll = (list) => { list = list.map(now); return star(list, !list.every((r) => r.star)); };
  // ---- files that leave without "Send to project": dragged into another program, or copied to be pasted there
  let out = [];
  window.FOLEY_dragged = (ok) => { if (!ok) return toast('That could not be dragged.', 'error'); owed(out); }; // window.py, when the button is let go
  async function copyFiles(ids) { const r = await call('copy_files', ids); if (told(r)) owed(ids, r.n === 1 ? 'File copied' : n(r.n) + ' files copied'); }
  async function owed(ids, done) { // the credit line goes along with "Send to project" only, so here a word says when one is needed
    const r = await call('credits', ids), l = r && r.ok ? r : { credit: 0, unknown: 0, lines: [] }, one = ids.length === 1;
    const say = [l.credit && (one ? 'Give credit when you use it.' : n(l.credit) + (l.credit === 1 ? ' file needs' : ' files need') + ' credit.'), l.unknown && (one ? 'No source states its license.' : n(l.unknown) + (l.unknown === 1 ? ' file has' : ' files have') + ' no known license.')].filter(Boolean);
    if (!say.length) { if (done) toast(done); return; }
    Suite.toast([done && done + '.', ...say].filter(Boolean).join(' '), { kind: 'warn', ms: 9000, ...(l.lines.length ? { button: { text: 'Copy the credit', run: () => copy(l.lines.join('\n')) } } : {}) });
  }

  // the right-click menu: only what the buttons can do too
  async function rowMenu(at, list) {
    list = list.map(now); const r = list[0], one = list.length === 1, ids = list.map((x) => x.id), many = n(list.length) + ' files', on = playing() && snd.id === r.id;
    if (one && r.id !== cur) { const s = $('side'); if (s.scrollTop) { s.scrollTop = 0; await new Promise((ok) => setTimeout(ok, 60)); } show(r.id); } // scrolling closes a menu, so the details go up first
    const items = one && isSound(r) ? [[on ? 'Pause' : 'Play', 'play', { icon: on ? 'pause' : 'play' }]] : [];
    items.push([(list.every((x) => x.star) ? 'Remove star' : 'Star') + (one ? '' : ', ' + many), 'star', { icon: 'star' }], ['Add to collection', 'add', { icon: 'plus' }], '-', ['Send ' + (one ? '' : many + ' ') + 'to project', 'send', { icon: 'right' }]);
    if (one) items.push(['Show in Explorer', 'reveal', { icon: 'folder' }]);
    items.push([one ? 'Copy file' : 'Copy ' + many, 'file', { icon: 'file' }]);
    items.push([one ? 'Copy path' : 'Copy ' + n(list.length) + ' paths', 'path', { icon: 'note' }]);
    menu(at, items, async (v) => {
      if (v === 'play') toggle(r.id); else if (v === 'star') starAll(list); else if (v === 'send') send(ids);
      else if (v === 'add') addMenu(at, ids, one && item && item.id === r.id ? item.colls : undefined);
      else if (v === 'file') copyFiles(ids);
      else if (v === 'reveal') { const x = await call('reveal', r.id); if (!x || !x.ok) told(x); }
      else { const x = await call('paths', ids); if (x && x.ok && x.paths.length) copy(x.paths.join('\n')); else told(x && x.ok ? undefined : x); }
    });
  }
  function keyMenu() { // Shift+F10 or the menu key: at the selected row
    const list = meant(); if (!list.length) return; const id = list.some((r) => r.id === cur) ? cur : list[0].id; reach(rows.findIndex((r) => r.id === id)); const node = $('rows').querySelector('[data-id="' + id + '"]'); if (!node) return;
    const open = () => { const b = node.getBoundingClientRect(); rowMenu({ x: Math.round(b.left + 48), y: Math.round(b.top + Math.min(b.height, 60) - 12) }, list); }, b = node.getBoundingClientRect(), v = $('results').getBoundingClientRect();
    if (b.top >= v.top && b.bottom <= v.bottom) open(); else { node.scrollIntoView({ block: 'nearest' }); setTimeout(open, 80); } // scrolling closes a menu, so it opens after that
  }
  function addMenu(from, ids, has) {
    const items = info.colls.filter((c) => c.id !== 'stars').map((c) => [c.name, c.id, { on: has && has.includes(c.id), n: c.here }]);
    menu(from, [...(items.length ? items : [{ head: 'No collections yet.' }]), '-', ['New collection', '+', { icon: 'plus' }]], async (v) => {
      if (v === '+') return newColl(ids);
      const on = !(has && has.includes(v)), name = info.colls.find((c) => c.id === v).name;
      if (told(await call('coll_put', v, ids, on), (on ? 'Added to ' : 'Removed from ') + name)) { await refresh(); if (item && ids.includes(item.id)) show(item.id, true); if (q.coll === String(v)) load(true); }
    });
  }

  // ---- sound: one player for everything
  const audio = new Audio(), snd = { no: 0, id: 0, want: 0, bars: [], url: '', busy: false };
  const playing = () => !!snd.id && !audio.paused;
  let soon = 0; audio.volume = ears.volume / 100; audio.loop = ears.loop;
  const start = (id) => { if (!(snd.id === id && playing())) toggle(id); };
  function go(r) { // picked by a key or a click; "Play on select" waits a moment, so running down the list doesn't stutter
    typedAt = -1e9; show(r.id); if (ears.follow && isSound(r)) soon = setTimeout(() => { if (cur === r.id && !Suite.busy()) start(r.id); }, 120);
  }
  function volume(v) {
    ears.volume = Math.max(0, Math.min(100, Math.round(v))); audio.volume = ears.volume / 100; volumeShown();
    const mine = unsaved = () => { clearTimeout(t); if (unsaved === mine) unsaved = null; call('listen', { volume: ears.volume }); }, t = setTimeout(() => { if (unsaved === mine) mine(); }, 300);
  }
  function volumeShown() {
    const s = $('side').querySelector('.vol input'); if (!s) return; s.value = ears.volume; s.style.setProperty('--p', ears.volume + '%'); s.title = 'Volume ' + ears.volume + '% (Ctrl+Up, Ctrl+Down)';
    const i = s.previousSibling, w = ears.volume ? 'sound' : 'mute'; if (i.dataset.is !== w) { const x = icon(w); x.dataset.is = w; i.replaceWith(x); }
  }
  function again(on) {
    ears.loop = audio.loop = on; call('listen', { loop: on }); const b = $('side').querySelector('.again');
    if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } else toast(on ? 'Sounds play again and again' : 'Sounds play once');
  }
  async function toggle(id) {
    clearTimeout(soon);
    if (cur !== id) show(id, false, true);
    if (snd.id === id && snd.url) { if (audio.paused) audio.play().catch((e) => { if (e.name !== 'AbortError') toast('This sound could not be played.', 'error'); }); else audio.pause(); return; }
    if (snd.busy && snd.want === id) return; // it is on its way
    halt(true); const me = ++snd.no; snd.want = id; snd.busy = true; wave();
    let r; for (let i = 0; i < 3; i++) { r = await call('sound', id); if (snd.no !== me) return; if (!r || !r.old) break; } // "old": an earlier stop got there late
    snd.busy = false;
    if (!r || !r.ok) { snd.want = 0; wave(); if (r !== null) toast((r && r.say) || 'This sound could not be played.', 'error'); return; }
    const [head, body] = r.src.split(','), bin = atob(body), b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    snd.url = URL.createObjectURL(new Blob([b], { type: head.slice(5).split(';')[0] })); snd.id = id; snd.bars = r.bars; snd.cut = r.cut; snd.note = r.note || '';
    audio.src = snd.url; try { await audio.play(); } catch (e) { if (snd.id === id && e.name !== 'AbortError') toast('This sound could not be played.', 'error'); }
    wave(); if (snd.id !== id || !playing()) return;
    call('heard', id); const h = rows.find((x) => x.id === id), node = $('rows').querySelector('[data-id="' + id + '"]'); if (h) h.heard = 1; if (node) node.classList.add('heard');
  }
  function halt(next) { const was = snd.want; snd.no++; audio.pause(); snd.want = 0; snd.busy = false; if (snd.url) { URL.revokeObjectURL(snd.url); audio.removeAttribute('src'); } snd.url = ''; snd.id = 0; snd.bars = []; mark(); if (was && !next) call('quiet'); }
  function mark() {
    for (const node of $('rows').children) {
      const on = playing() && +node.dataset.id === snd.id; if (node.classList.contains('playing') === on) continue;
      node.classList.toggle('playing', on); const b = node.querySelector('button.lead,button.ph'); if (b) b.firstChild.replaceWith(icon(on ? 'pause' : 'play', true));
    }
  }
  for (const e of ['play', 'pause', 'ended']) audio.addEventListener(e, () => { mark(); wave(); if (e === 'play') tick(); });
  function tick() { wave(); if (playing()) requestAnimationFrame(tick); }
  function wave() { // draws the bars and the time of the sound in the side panel
    const c = $('side').querySelector('.wave'); if (!c || !item) return;
    const mine = snd.id === item.id, w = c.clientWidth, h = c.clientHeight, k = devicePixelRatio || 1; if (!w) return;
    if (c.width !== Math.round(w * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); }
    const g = c.getContext('2d'), css = getComputedStyle(document.documentElement), blue = css.getPropertyValue('--blue'), mute = css.getPropertyValue('--mute'), total = mine && isFinite(audio.duration) ? audio.duration : item.seconds || 0, at = mine ? audio.currentTime : 0;
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
    const m = Math.floor(w / 4), part = total ? at / total : 0;
    for (let i = 0; i < m; i++) {
      let v = 0; if (mine && snd.bars.length) { const a = Math.floor(i * snd.bars.length / m), b = Math.max(a + 1, Math.floor((i + 1) * snd.bars.length / m)); for (let j = a; j < b; j++) v = Math.max(v, snd.bars[j]); }
      const y = Math.max(2, v / 100 * (h - 4)); g.fillStyle = part && i / m < part ? blue : mute; g.globalAlpha = part && i / m < part ? 1 : 0.55; g.beginPath(); g.roundRect(i * 4 + 0.5, (h - y) / 2, 2.4, y, 1.2); g.fill();
    }
    const s = $('side'), p = s.querySelector('.big-play'); if (p) { const t = (mine && playing() ? 'Pause' : 'Play') + ' (Space)'; if (p.title !== t) { p.title = t; p.setAttribute('aria-label', t.split(' ')[0]); p.firstChild.replaceWith(icon(t.startsWith('Pause') ? 'pause' : 'play', true)); } }
    s.querySelector('.time').textContent = snd.busy && snd.want === item.id ? 'Loading…' : (mine ? len(at) + ' / ' : '') + len(total);
    s.querySelector('.play small').textContent = mine && snd.cut ? 'Preview: first 10 minutes' : (mine && snd.note) || '';
    c.setAttribute('aria-valuenow', Math.round(part * 100));
  }

  // ---- details
  let showNo = 0;
  async function show(id, same, plays) {
    if (!same) clearTimeout(soon);
    if (!same && id !== cur && snd.want !== id && !plays) halt();
    cur = id; const me = ++showNo;
    for (const node of $('rows').children) { const on = +node.dataset.id === id; node.classList.toggle('sel', on); node.setAttribute('aria-selected', String(on)); } away();
    const d = await call('item', id); if (me !== showNo) return;
    if (!d || !d.id) { item = null; side(); return; }
    const top = same ? $('side').scrollTop : 0; item = d; side(); $('side').scrollTop = top;
  }
  let film = null;
  function side() {
    const s = $('side'), d = item; if (film) { film.stop(); film = null; } s.textContent = '';
    if (!d) { s.append(el('p', 'empty', 'Pick a file to see it here.')); return; }
    const box = el('div'); s.append(box);
    if (isSound(d)) box.append(player(d)); else box.append(...stage(d));
    box.append(el('h2', '', title(d))); const sub = [ONE[d.type], d.ext.slice(1).toUpperCase(), isSound(d) ? len(d.seconds) : d.width ? d.width + ' × ' + d.height : '', size(d.size)].filter(Boolean).join(' · '); box.append(el('p', 'sub', sub));
    if (!d.here) box.append(el('p', 'notice', 'The file is no longer there. Scan again to update the list.'));
    const acts = el('div', 'acts'), st = btn('iconbtn star' + (d.star ? ' on' : ''), null, () => star([d], !d.star), d.star ? 'Remove star' : 'Star'), co = btn('iconbtn', null, () => addMenu(co, [d.id], d.colls), 'Collections');
    st.append(icon('star')); co.append(icon('plus')); acts.append(btn('btn primary', 'Send to project', () => send([d.id])), st, co); box.append(acts);
    if (d.colls.length) box.append(el('p', 'sub', 'In ' + d.colls.map((c) => (info.colls.find((x) => x.id === c) || {}).name).filter(Boolean).join(', ')));
    const h = (t) => box.append(el('h3', '', t)), p = (t, cls) => { const x = el('p', cls || 't', t); box.append(x); return x; };
    h('License'); const ll = el('div', 'licline'), tag = badge(d.lic || 'Unknown', LIC[d.grp][2]); tag.classList.add('lic'); ll.append(tag); box.append(ll);
    if (d.grp === 'unknown') p('No source says what the license is. Find out before you publish this.');
    else { if (d.grp === 'cc0') p('No credit needed.'); if (d.grp === 'credit') p('Free to use when you give credit.'); if (d.lic_note) p(d.lic_note); p('Stated in ' + d.lic_from).style.fontSize = '12px'; }
    for (const o of d.others) p('Another source says: ' + o, 'notice');
    if (d.credit) { const c = el('div', 'credit'); c.append(el('p', 't', d.credit), btn('btn small', 'Copy', () => copy(d.credit), 'Copy the credit line')); box.append(c); }
    if (d.author || d.url) { h('Came from'); if (d.author) p(d.author); if (d.url) p(d.url); }
    h('Where it is'); p(d.path); const w = el('div', 'tags'); w.append(btn('btn small', 'Show in Explorer', async () => { const r = await call('reveal', d.id); if (!r || !r.ok) told(r); }), btn('btn small', 'Copy path', () => copy(d.path)), btn('btn small', 'Open this folder here', () => { before(); $('q').value = ''; q = { source: d.source, folder: d.dir }; for (const k of Object.keys(q)) if (!q[k]) delete q[k]; pills(); left(); load(); })); box.append(w);
    h('Used in'); const u = el('div', 'uses'); box.append(u);
    if (!d.uses.length) u.append(el('p', '', info.scanned ? 'No copy in your projects at the last scan.' : 'Not known yet. The scan looks for copies in your projects last.'));
    const by = new Map(); for (const x of d.uses) { if (!by.has(x.project)) by.set(x.project, []); by.get(x.project).push(x); }
    for (const [name, l] of by) { const x = el('p'), files = l.filter((y) => y.kind === 'copy'); x.append(el('b', '', name)); u.append(x); if (l.length > files.length) x.append(el('small', '', '  named in the toolkit registry')); for (const y of files.slice(0, 4)) { x.append(el('br'), el('small', '', y.path)); } if (files.length > 4) x.append(el('br'), el('small', '', 'and ' + (files.length - 4) + ' more copies')); }
    const part = Object.entries(info.limits || {}); if (part.length) u.append(el('p', '', 'Too many files to check them all: ' + part.map(([name, k]) => name + ' (only the first ' + n(k) + ')').join(', ') + '. More copies there would not be listed here.'));
    if (d.formats.length > 1) { h('Formats'); const t = el('div', 'tags'); for (const f of d.formats) { const b = btn('badge' + (f.id === d.id ? ' on' : ''), f.ext.slice(1).toUpperCase() + ' · ' + size(f.size), () => show(f.id)); b.title = f.dir; t.append(b); } box.append(t); }
    if (d.tags.length) { h('Tags'); const t = el('div', 'tags'); for (const x of d.tags.slice(0, 24)) t.append(btn('badge', x, () => { const v = 'tag:' + (/\s/.test(x) ? '"' + x + '"' : x); $('q').value = v; set({ text: v }); })); box.append(t); }
    h('Details'); const f = el('dl', 'facts'), fact = (a, b) => { if (b) f.append(el('dt', '', a), el('dd', '', b)); }; fact('File', d.name); fact('Source', sourceName(d.source)); fact('Sound', d.audio); fact('Changed', when(d.mtime)); box.append(f);
    if (isSound(d)) { volumeShown(); wave(); }
  }
  function player(d) {
    const b = el('div', 'wavebox'), c = el('canvas', 'wave'), p = el('div', 'play'), pl = btn('big-play', null, () => toggle(d.id), 'Play'); pl.append(icon('play', true));
    c.setAttribute('role', 'slider'); c.setAttribute('aria-label', 'Position'); c.setAttribute('aria-valuemin', '0'); c.setAttribute('aria-valuemax', '100'); c.tabIndex = 0;
    const to = (e) => { if (snd.id !== d.id) { toggle(d.id); return; } if (isFinite(audio.duration)) { audio.currentTime = Math.max(0, Math.min(1, e.offsetX / c.clientWidth)) * audio.duration; wave(); } };
    c.onpointerdown = (e) => { to(e); if (snd.id === d.id) { c.setPointerCapture(e.pointerId); c.onpointermove = to; } }; c.onpointerup = () => { c.onpointermove = null; };
    c.onkeydown = (e) => { const s = { ArrowRight: 0.05, ArrowLeft: -0.05 }[e.key]; if (s && !e.altKey && snd.id === d.id && isFinite(audio.duration)) { e.preventDefault(); e.stopPropagation(); audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + s * audio.duration)); wave(); } };
    p.append(pl, el('span', 'time'), el('small'));
    const v = el('div', 'vol'), s = el('input'), lo = btn('iconbtn again' + (ears.loop ? ' on' : ''), null, (e) => { again(!ears.loop); if (e.detail) $('rows').focus({ preventScroll: true }); }, 'Play again and again (Ctrl+Shift+L)'); // after a mouse the keys belong to the list again
    s.type = 'range'; s.min = 0; s.max = 100; s.step = 5; s.setAttribute('aria-label', 'Volume'); s.oninput = () => volume(+s.value); s.onpointerup = () => $('rows').focus({ preventScroll: true });
    lo.append(icon('refresh')); lo.setAttribute('aria-pressed', String(ears.loop)); const vi = icon('sound'); vi.dataset.is = 'sound'; v.append(vi, s, lo); b.append(c, p, v); return b;
  }
  function stage(d) {
    const out = [], st = btn('stage', null, null), sign = icon(d.type === 'model' ? 'model' : 'file'); out.push(st); st.append(sign);
    const id = d.thumb ? d.id : d.packpic;
    if (!id) { st.disabled = true; st.append(el('span', 'note', d.type === 'model' ? 'No picture of this model yet' : 'No preview for this kind of file')); return out; }
    st.classList.add('pic'); st.setAttribute('aria-label', 'Show large'); call('big', id).then((r) => { if (item !== d) return; if (r && r.src) { sign.replaceWith(shown(r.src)); st.onclick = () => large(r.src, title(d)); } else { st.classList.remove('pic'); st.disabled = true; st.append(el('span', 'note', 'This picture could not be read')); } });
    if (!d.thumb) out.push(el('div', 'filmbar', 'Picture of the whole pack. There is none of this model alone.'));
    else if (d.type === 'model') out.push(el('div', 'filmbar', 'Picture from its pack'));
    if (d.sheet) { const b = btn('btn small', 'Play flipbook', () => { if (film) { film.stop(); film = null; b.textContent = 'Play flipbook'; } else run(d, st, b, note); }), note = el('span', '', d.sheet.split(',')[2] + ' frames'), f = el('div', 'filmbar'); f.append(b, note); out.push(f); }
    return out;
  }
  async function run(d, st, b, note) {
    b.disabled = true; const r = await call('sheet', d.id); b.disabled = false; if (!r || !r.src || item !== d) { if (item === d && r !== null) toast('This flipbook could not be read.', 'error'); return; }
    const im = new Image(); im.src = r.src; try { await im.decode(); } catch (e) { if (item === d) toast('This flipbook could not be read.', 'error'); return; } if (item !== d) return;
    const c = el('canvas', 'film'), w = im.width / r.cols, h = im.height / r.rows, g = c.getContext('2d'), old = st.querySelector('img'); c.width = Math.round(w); c.height = Math.round(h); st.append(c); if (old) old.style.visibility = 'hidden';
    let at = 0, last = 0, on = true; b.textContent = 'Stop'; note.textContent = r.frames + ' frames at ' + r.fps + ' per second';
    const step = (t) => { if (!on) return; if (t - last >= 1000 / r.fps) { last = t; g.clearRect(0, 0, c.width, c.height); g.drawImage(im, (at % r.cols) * w, Math.floor(at / r.cols) * h, w, h, 0, 0, c.width, c.height); at = (at + 1) % r.frames; } requestAnimationFrame(step); };
    film = { stop() { on = false; c.remove(); if (old) old.style.visibility = ''; } }; requestAnimationFrame(step);
  }
  function large(src, name) { const b = el('div', 'bigpic'); b.append(shown(src)); Suite.dialog({ title: name, wide: true, body: b }); }

  // ---- dialogs
  function ask(name, value, yes) { // a name, or nothing
    const i = el('input', 'ask-name'), row = el('div', 'btns'); i.type = 'text'; i.defaultValue = value; i.maxLength = 60; i.spellcheck = false; i.setAttribute('aria-label', 'Name');
    const ok = btn('btn primary', yes, () => { const v = i.value.trim(); if (v) d.close(v); else i.focus(); }); row.append(btn('btn', 'Cancel', () => d.leave()), ok);
    const d = Suite.dialog({ title: name, body: [i, row] }); i.select(); i.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ok.click(); } };
    return d.done;
  }
  const STATE = { new: ['Copy', 'ok'], renamed: ['New name', 'info'], same: ['Already there', ''], clash: ['Not copied', 'warn'], gone: ['Missing', 'warn'], shut: ['Not readable', 'warn'] };
  async function send(ids) {
    const p = await call('projects'); if (!p || !p.projects) return told(p);
    const last = p.last && p.projects.some((x) => x.folder === p.last.project) ? p.last : null; let project = last ? last.project : '', plan = null, no = 0, busy = false, timer = 0;
    const b = el('div', 'send'), f = el('div', 'f'), pl = el('div', 'plan'), foot = el('div', 'btns foot'), say = el('span');
    const drop = btn('btn drop', null, () => menu(drop, [...p.projects.map((x) => [x.name, x.folder, { on: x.folder === project, tip: x.folder }]), '-', ['Pick another folder', '+', { icon: 'folder' }]], async (v) => { if (v === '+') { const r = await call('pick_folder'); if (!r || !r.ok) { if (r && r.say) told(r); return; } if (!p.projects.some((x) => x.folder === r.folder)) p.projects.push(r); v = r.folder; } if (v !== project) { project = v; sub.value = ''; } face(); check(); }, 'Find a project')), face = () => { drop.textContent = ''; drop.append(el('span', '', project ? (p.projects.find((x) => x.folder === project) || {}).name : 'Pick a project'), Suite.arrow()); };
    const sub = el('input'); sub.type = 'text'; sub.id = 'sub'; sub.placeholder = 'Subfolder, such as assets/sounds (empty: the project folder itself)'; sub.spellcheck = false; sub.maxLength = 300; sub.defaultValue = last ? last.sub : ''; sub.oninput = () => { no++; plan = null; go.disabled = true; clearTimeout(timer); timer = setTimeout(check, 350); };
    const browse = btn('iconbtn', null, async () => { if (!project) return; const r = await call('subfolders', project, sub.value); if (!told(r)) return; const at = sub.value.replace(/[\\/]+$/, ''), it = r.names.map((x) => [x, (at ? at + '/' : '') + x, { icon: 'folder' }]); if (at) it.unshift(['Back', at.includes('/') || at.includes('\\') ? at.replace(/[\\/][^\\/]*$/, '') : '', { icon: 'back' }]); menu(browse, it.length ? it : [{ head: 'No folders in here.' }], (v) => { sub.value = v; check(); }, r.names.length > 12 ? 'Find a folder' : ''); }, 'Pick a subfolder'); browse.append(icon('folder'));
    const l1 = el('label', '', 'Project'), l2 = el('label', '', 'Subfolder'), f1 = el('div', 'field'), f2 = el('div', 'field'); l2.htmlFor = 'sub'; drop.setAttribute('aria-label', 'Project'); f1.append(drop); f2.append(sub, browse); f.append(l1, f1, l2, f2);
    const go = btn('btn primary', 'Copy', doit), no1 = btn('btn', 'Cancel', () => w.leave()); foot.append(say, no1, go); b.append(f); for (const x of p.unread) b.append(el('p', 'notice', 'Not every project can be listed. ' + x)); b.append(pl, foot); go.disabled = true;
    const w = Suite.dialog({ title: ids.length === 1 ? 'Send to project' : 'Send ' + n(ids.length) + ' files to project', body: b, mayClose: () => { if (busy) call('send_stop'); return !busy; } }); // while it copies, every way out only stops the copying
    async function check() {
      const me = ++no; plan = null; go.disabled = true; say.textContent = ''; if (!project) { pl.textContent = ''; pl.append(el('p', 'to', 'Pick the project first. Nothing is copied until you press Copy.')); return; }
      say.textContent = 'Checking…'; const r = await call('plan', ids, project, sub.value.trim()); if (me !== no || busy) return; pl.textContent = ''; say.textContent = '';
      if (!r || !r.ok) { pl.append(el('p', 'notice', (r && r.say) || 'That did not work.')); return; }
      plan = r; pl.append(el('p', 'to', 'Into ' + r.folder + (r.makes ? ' (this folder will be made)' : '')));
      if (r.lics.unknown) pl.append(el('p', 'notice', n(r.lics.unknown) + (r.lics.unknown === 1 ? ' file has' : ' files have') + ' no known license.')); if (r.lics.limited) pl.append(el('p', 'notice', n(r.lics.limited) + ' with a license that limits use. Read it first.'));
      for (const t of r.say) pl.append(el('p', 'notice', t));
      for (const s of r.steps) { const x = el('div', 'pl' + (s.with ? ' w' : '')), t = el('div'), k = badge(...STATE[s.state]); t.append(el('b', '', s.name)); t.append(el('small', '', s.state === 'clash' ? 'A different ' + s.why + ' is already in that folder, and this model would show with it. Pick an empty subfolder.' : s.state === 'gone' ? 'No longer at ' + s.src : s.state === 'shut' ? 'Windows does not open it: ' + s.why + '. It is at ' + s.src : 'From ' + s.src)); if (s.to) t.append(el('small', '', 'To ' + s.to)); x.append(t, k); pl.append(x); }
      if (r.credits) { const x = el('div', 'pl'), t = el('div'), k = badge('New file', 'ok'); t.append(el('b', '', r.credits.split('\\').pop()), el('small', '', 'Licenses and credit lines of these files'), el('small', '', 'To ' + r.credits)); x.append(t, k); pl.append(x); }
      go.disabled = !r.count; go.textContent = r.count ? 'Copy ' + n(r.count) + (r.count === 1 ? ' file' : ' files') : 'Copy'; say.textContent = r.count ? size(r.size) + '. Nothing is replaced or deleted.' : 'Nothing to copy.';
    }
    async function doit() {
      if (!plan || busy) return; busy = true; go.disabled = drop.disabled = sub.disabled = browse.disabled = true; no1.textContent = 'Stop';
      const t = setInterval(async () => { const s = await call('send_state'); if (busy && s && s.on) say.textContent = size(s.done) + ' of ' + size(s.total) + ', ' + s.name; }, 300);
      const r = await call('send', plan.token); clearInterval(t); busy = false; no1.textContent = 'Close'; sub.defaultValue = sub.value;
      if (!r || !r.ok) { drop.disabled = sub.disabled = browse.disabled = false; told(r); check(); return; }
      pl.textContent = ''; pl.append(el('p', 'to', n(r.copied) + (r.copied === 1 ? ' file' : ' files') + ' copied into ' + r.folder + (r.stopped ? '. You stopped it before the rest.' : '')));
      for (const x of r.failed) pl.append(el('p', 'notice', x.name + ' was not copied: ' + x.why + '.')); if (r.credits) pl.append(el('p', 'to', 'Licenses and credits are in ' + r.credits.split('\\').pop() + '.'));
      say.textContent = ''; go.replaceWith(btn('btn primary', 'Open folder', async () => { const x = await call('sent_open'); if (!x || !x.ok) told(x); })); no1.focus();
      if (!r.failed.length && !r.stopped) toast(n(r.copied) + (r.copied === 1 ? ' file copied' : ' files copied'));
    }
    face(); check(); (project ? sub : drop).focus();
  }

  // ---- scan
  let scanning = false, begun = false, scanNo = 0, stopping = false, drawn = false;
  const head = () => { // a folder that is not there is told from what is there now, not from the last scan
    const bad = info.sources && info.sources.filter((s) => !s.here); const odd = (info.problems || []).filter((p) => !p.includes(': the folder is not there (')); const t = [info.error, odd.slice(0, 3).join(' ') + (odd.length > 3 ? ' And ' + (odd.length - 3) + ' more, listed in data\\scan.log.' : ''), bad && bad.length ? 'Not there right now: ' + bad.map((s) => s.name).join(', ') + '. What was found before stays listed.' : '', info.stopped && !scanning && info.total ? 'The last scan was not finished. Press Scan to carry on.' : ''].filter(Boolean).join(' ');
    if (t) $('banner').textContent = t; if (drawn) Suite.show($('banner'), !!t); else $('banner').hidden = !t; $('scan').title = info.scanned ? 'Last scan: ' + when(info.scanned) : 'Look through your folders';
  };
  async function refresh() { const i = await call('info'); if (i && i.sources) { info = i; head(); } }
  $('scan').onclick = async () => {
    if (scanning) { stopping = true; $('scan').disabled = true; $('scan').textContent = 'Stopping…'; await call('scan_stop'); return; }
    const r = await call('scan_start'); if (told(r)) { stopping = false; begun = true; watch(); } // begun: its end is told even if no answer came while it ran
  };
  async function watch() {
    const s = await call('scan_state'); if (!s || s.ok === false) { setTimeout(watch, 2000); return; }
    if (s.on) {
      const first = !scanning; scanning = true; if (!stopping) $('scan').textContent = 'Stop'; Suite.show($('scanline'), true); $('scantext').textContent = s.text + (s.total && !/ of | files$/.test(s.text) ? ', ' + n(s.done) + ' of ' + n(s.total) : ''); $('scanbar').style.setProperty('--p', (s.total ? s.done / s.total * 100 : 0) + '%');
      if (first) head(); if (++scanNo % 12 === 0 && !info.scanned) { await refresh(); if (rows.length < 200) load(true); } setTimeout(watch, 500); return;
    }
    if (scanning || begun) {
      scanning = begun = stopping = false; $('scan').disabled = false; $('scan').textContent = 'Scan'; Suite.show($('scanline'), false); await refresh(); pills(); await load(true); if (item) show(item.id, true);
      if (s.end === 'done') toast(s.changed ? 'Scan done. ' + n(s.changed) + (s.changed === 1 ? ' file' : ' files') + ' added, changed or gone.' : 'Scan done. Nothing changed.'); else if (s.end === 'stopped') toast('Scan stopped. The next one carries on from here.'); else toast(s.say, 'error');
    }
  }

  // ---- keys
  const inp = $('q'); let typing = 0;
  inp.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { const t = inp.value.replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 200); if (t !== (q.text || '')) set({ text: t }, true); }, 90); });
  const visible = (id) => { reach(rows.findIndex((r) => r.id === id)); const node = $('rows').querySelector('[data-id="' + id + '"]'); if (node) node.scrollIntoView({ block: 'nearest' }); };
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.defaultPrevented || Suite.busy()) return; const at = document.activeElement, inQ = at === inp, onBtn = at && /^(BUTTON|INPUT)$/.test(at.tagName), ctrl = e.ctrlKey && !e.altKey && !e.shiftKey;
    if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); inp.focus(); inp.select(); return; }
    if (ctrl && e.key.toLowerCase() === 'a' && !inQ) { e.preventDefault(); for (const r of rows) { if (chosen.size >= 500) { toast('500 files at a time is the limit.', 'warn'); break; } chosen.set(r.id, r); } many(); return; }
    const field = inQ || at && at.tagName === 'INPUT' && at.type !== 'range';
    if (ctrl && e.key.toLowerCase() === 'd' && !field) { e.preventDefault(); const l = meant(); if (l.length && !e.repeat) starAll(l); return; }
    if (ctrl && e.key.toLowerCase() === 'c' && !field && String(getSelection())) return; // marked text wins
    if (ctrl && e.key.toLowerCase() === 'c' && !field) { const l = meant().map((r) => r.id); if (!l.length && item) l.push(item.id); if (l.length) { e.preventDefault(); if (!e.repeat) copyFiles(l); } return; }
    if (ctrl && /^Arrow(Up|Down)$/.test(e.key) && !field) { e.preventDefault(); if ($('side').querySelector('.vol')) volume(ears.volume + (e.key === 'ArrowUp' ? 5 : -5)); return; }
    if (e.ctrlKey && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l' && !field) { e.preventDefault(); if (!e.repeat) again(!ears.loop); return; }
    if ((e.key === 'ContextMenu' || e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.altKey) && !onBtn) { e.preventDefault(); if (!e.repeat) keyMenu(); return; }
    if (e.key === 'Escape') { // what is not used here leaves full screen
      if (inp.value && (inQ || !chosen.size)) { clearTimeout(typing); inp.value = ''; if (q.text) { set({ text: '' }); typedAt = performance.now(); } } else if (inQ) inp.blur(); else if (chosen.size) { chosen.clear(); many(); } else return;
      e.preventDefault(); return;
    }
    if (/^Arrow(Up|Down|Left|Right)$/.test(e.key) && !e.ctrlKey && !e.altKey && !(inQ && /Left|Right/.test(e.key)) && !(onBtn && !inQ && at.closest('.side,.pills'))) {
      if (!rows.length) return; const kids = $('rows').children, cols = nowView() === 'grid' ? [...kids].findIndex((k, i) => i && k.offsetTop !== kids[0].offsetTop) : 1, w = cols < 1 ? kids.length : cols; const step = { ArrowLeft: nowView() === 'grid' ? -1 : 0, ArrowRight: nowView() === 'grid' ? 1 : 0, ArrowUp: -w, ArrowDown: w }[e.key]; if (!step) return;
      e.preventDefault(); const i = rows.findIndex((r) => r.id === cur), t = i < 0 ? 0 : i + step; if (t < 0) return; if (t >= rows.length - 5) next(); if (!rows[t]) return; go(rows[t]); visible(rows[t].id); $('rows').focus({ preventScroll: true }); return;
    }
    if (e.key === ' ' && !onBtn && item) { e.preventDefault(); if (isSound(item) && !e.repeat) toggle(item.id); return; }
    if (e.key === 'Enter' && inQ && rows.length) { go(rows[0]); $('rows').focus({ preventScroll: true }); return; }
    if (!onBtn && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1 && e.key !== ' ' && e.key !== '?') inp.focus(); // ? shows the keys
  });

  // ---- Settings, and what else follows the window
  const folders = () => Suite.card('Folders', [
    Suite.row('Folders to look through', btn('btn', 'Edit', async () => { const r = await call('settings_open'); if (!r || !r.ok) told(r); }), 'Opens the list (settings.json) in Notepad. Foley reads it again when you come back.'),
    Suite.row('Last scan', el('span', 'count', info.scanned ? when(info.scanned) : 'Never')),
    ...Object.entries(info.limits || {}).map(([name, k]) => Suite.row(name, el('span', 'count', 'Partly checked'), 'Holds too many files. Only the first ' + n(k) + ' were checked for copies, so "Used in" may miss some there.')),
  ]);
  const listening = () => Suite.card('Listening', [
    Suite.row('Play on select', Suite.toggle(ears.follow, (on) => { ears.follow = on; call('listen', { follow: on }); }, 'Play on select'), 'A sound plays as soon as you pick it with a click, the arrow keys or Enter.'),
    Suite.row('Played lately', btn('btn', 'Clear', async () => {
      if (!await Suite.confirm({ title: 'Clear what was played', text: 'Foley forgets which sounds you played. Files, stars and collections stay as they are.', ok: 'Clear' }) || !told(await call('heard_clear'), 'Cleared')) return;
      for (const r of rows) r.heard = 0; for (const x of $('rows').querySelectorAll('.heard')) x.classList.remove('heard'); if (q.heard) load();
    }), 'Sounds you played today look a little quieter in the list, and the filter "Played" finds them.'),
  ]);
  const keys = [
    ['Search', [['Ctrl K', 'Search. Typing anywhere does the same.'], ['door\u00a0-creak', 'Leave a word out'], ['Esc', 'Clear the search, or what is chosen']]],
    ['Listen', [['Space', 'Play or pause'], ['Ctrl \u2191', 'Louder'], ['Ctrl \u2193', 'Quieter'], ['Ctrl Shift L', 'Play again and again']]],
    ['Files', [['\u2191 \u2193', 'Next or previous file'], ['Ctrl C', 'Copy the file, to paste it in another program'], ['Drag', 'Take it into another program'], ['Ctrl D', 'Star, or take the star away'], ['Ctrl A', 'Choose all that are listed'], ['Shift F10', 'Menu of the file. A right click does the same.']]],
  ];
  const help = () => Suite.card('Keys', Suite.row('All keys', btn('btn', 'Show', () => Suite.keys()), 'Or press ? in the library.'));
  addEventListener('focus', async () => { const was = info.error; await refresh(); if (was !== info.error) pills(); });
  let rs = 0; addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(wave, 120); });
  new MutationObserver(wave).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); // the theme: the waveform is drawn in its colours
  $('rows').addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.button !== 2 && !Suite.busy()) keyMenu(); }); // the menu key, where the page got no key press for it
  document.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; }); // nothing can be dropped in here, its own files neither
  document.addEventListener('drop', (e) => e.preventDefault());

  document.title = info.name || '';
  Suite.init({ cards: [folders, listening, help], onSettings: (on) => { if (!on) wave(); }, keys, back, search: '#q', settingsKey: true, slash: false }); // / is a sign people search for
  head(); pills(); side(); drawn = true;
  Suite.ready(async () => { // as it was left: list or tiles, the type, the order
    const [v, k, o] = [await Suite.kept('view'), await Suite.kept('kind'), await Suite.kept('sort')]; if (v) view = v;
    if (k) q.type = kept.kind = k; if (o) q.sort = kept.sort = o; if (k || o) pills();
    load(); watch();
  });
})();
