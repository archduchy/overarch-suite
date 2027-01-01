// The tabs, reading, drawing and the app's own keys. Title bar, full screen, theme and Settings are the suite kit's (suite.js).
// A new screen: a function that gives a list of nodes (title(...) first), and a line here.
const TABS = [['today', 'Today', () => todayView()], ['calendar', 'Calendar', () => calendarView()], ['drafts', 'Drafts', () => draftsView()], ['results', 'Results', () => resultsView()], ['ideas', 'Ideas', () => ideasView()], ['goingon', 'Going on', () => goingonView()], ['system', 'System', () => systemView()]];
const COUNTS = { drafts: () => [waiting().length, 'waiting'], goingon: () => [((S.d.going_on || {}).items || []).filter((i) => i.tone === 'bad').length, 'not working'],
  calendar: () => { const p = S.d.posting || {}; return [(p.waiting_for_user || []).length + (p.problems || []).length, 'posts need you']; } };
const tabCount = (k) => { const c = S.d && COUNTS[k] && COUNTS[k](); return c && c[0] ? h('span.n', { 'aria-label': c.join(' '), title: c.join(' ') }, c[0]) : null; };
// a redraw makes new controls: the one with the same name gets the focus (and the caret) back
const nameOf = (n) => n.tagName + (n.getAttribute('aria-label') || n.textContent);
function keepFocus(box, change) {
  const f = document.activeElement, had = f && f !== box && box.contains(f), name = had && nameOf(f), at = had && [f.selectionStart, f.selectionEnd];
  const nth = had ? [...box.querySelectorAll(f.tagName)].filter((n) => nameOf(n) === name).indexOf(f) : 0;
  change();
  if (!had) return;
  const all = [...box.querySelectorAll(f.tagName)].filter((n) => nameOf(n) === name), n = all[nth] || all[0] || box.querySelector('button');
  if (n) { n.focus({ preventScroll: true }); if (n.tagName === 'TEXTAREA') n.setSelectionRange(...at); }
}
let reading = null, again = false, readAt = 0, drawn = '';

const tabOf = (k) => $('tabs').querySelector(`[data-tab=${k}]`);
function tabs() {
  if (!tabOf(S.tab)) $('tabs').append(...TABS.map(([k, t]) => h('button', { 'data-tab': k, onclick: () => (k === S.tab ? $('scroller').scrollTo({ top: 0, behavior: Suite.still() ? 'auto' : 'smooth' }) : go(k)) }, t)));
  for (const [k, t] of TABS) fill(tabOf(k), t, tabCount(k));
  Suite.pick($('tabs'), tabOf(S.tab)); Suite.fit($('tabs'));
}
const tabName = () => TABS.find(([k]) => k === S.tab)[1];
const trail = []; let landing = null; // landing: how far down the place he goes back to was
const hereNow = () => ({ tab: S.tab, brand: S.brand, platform: S.platform, q: S.q, pick: S.pick, res: res.part, gon: gon.part, mode: cal.mode, at: cal.at, top: $('scroller').scrollTop });
const trailAdd = (from) => { trail.push(from); if (trail.length > 30) trail.shift(); };
function goBack() {
  const p = trail.pop(); if (!p) return;
  const same = p.tab === S.tab;
  Object.assign(S, { tab: p.tab, brand: p.brand, platform: p.platform, pick: p.pick }); S.q = $('q').value = p.q;
  res.part = p.res; gon.part = p.gon; cal.mode = p.mode; cal.at = p.at; landing = p.top;
  tabs(); if (same) Suite.page(draw); else draw();
}
function go(tab, from = hereNow()) { // from: where he was, when something was changed for the new screen already
  if (tab !== S.tab) trailAdd(from);
  landing = null; S.tab = tab; if (tab !== 'drafts' && !N.BRANDS.includes(S.brand)) S.brand = 'all';
  S.q = $('q').value = ''; tabs(); draw();
}
function paused() {
  const m = S.d.mode, on = S.d.platforms_on;
  fill($('paused'), h('b', null, !m ? 'Whether content work is paused could not be read.' : m.paused ? 'Content work is paused.' : 'Content work is not paused.'), ' ',
    m && m.paused ? 'Nothing is being made or posted, and this app can\u2019t start it again.' : 'This app never posts anything itself.', on && on.length ? ' Automatic posting is switched on for ' + on.map((x) => x.replace('/', ' on ')).join(', ') + '.' : '');
}
let kept = '';
function keepView() { // brand, platform, range and what videos are compared on stay for the next start
  const v = [N.BRANDS.includes(S.brand) ? S.brand : 'all', S.platform, String(res.range || 'all'), wkS.metric], k = v.join();
  if (kept && kept !== k) call('app_view', ...v).then((r) => { if (!r || !r.ok) Suite.toast('These choices could not be kept for the next start.', { kind: 'error' }); }); kept = k;
}
let leftNow = '';
function keepLeft() { // the screen, and month, week or day, for the next start
  const k = S.tab + cal.mode; if (leftNow === k) return;
  if (leftNow) { Suite.keep('screen', S.tab); Suite.keep('calendar', cal.mode); } leftNow = k;
}
// A player and a note that stand for the same thing as before are taken over as they are: the video plays on, the note keeps its undo
// steps. In one go with fill(): Chromium stops a video that is still out of the page when the script ends
function stay(view, nodes) {
  const fresh = new Map(nodes.filter((n) => n?.querySelectorAll).flatMap((n) => [...n.querySelectorAll('[data-stay]')]).map((n) => [n.dataset.stay, n]));
  for (const old of [...view.querySelectorAll('[data-stay]')]) {
    const n = fresh.get(old.dataset.stay), film = old.classList.contains('player'), bar = film && old.nextElementSibling;
    if (!n || /^bar/.test(old.dataset.stay)) continue;
    if (!film) { if (old.value !== n.value) old.value = n.value; n.replaceWith(old); continue; }
    if (!old.querySelector('video') || old.querySelector('video').error) continue; // one that can't be played is tried anew
    if (!bar || !n.nextElementSibling) continue; // its file is gone, or is there again: what was just drawn says so
    n.nextElementSibling.replaceWith(bar); n.replaceWith(old); coverSay(old);
  }
}
function draw() {
  keepLeft();
  if (!S.d) return;
  keepView(); previewOff(); tipOff();
  const at = $('scroller').scrollTop, same = drawn === S.tab, view = $('view');
  let nodes;
  try { nodes = TABS.find((t) => t[0] === S.tab)[2](); } catch (e) { nodes = [title(tabName()), h('div.card.fail', null, h('b', null, 'This screen could not be drawn from the stored files'), h('span', null, e.message))]; }
  const top = landing ?? (same ? at : 0); landing = null;
  const put = () => { keepFocus(view, () => { if (same) stay(view, nodes); view.querySelectorAll('video').forEach((v) => v.pause()); fill(view, nodes); }); $('scroller').scrollTop = top; };
  drawn = S.tab;
  if (same) put(); else Suite.page(put);
}
const redrawn = (change) => { change(); Suite.page(draw); }; // week or day, another list: a new view on the same tab
function sources() {
  const bad = S.d.sources.filter((s) => s.state !== 'ok').length + S.d.problems.length, b = $('sources');
  fill(b, 'Sources', bad ? h('span.badge', { k: 'warn' }, bad) : null); b.title = bad ? plural(bad, 'source') + ' with a problem' : 'The files this app reads';
}
function showSources() {
  if (!S.d) return;
  const T = { ok: ['Read', 'ok'], missing: ['Missing', 'bad'], damaged: ['Partly unreadable', 'warn'] };
  panel('srcs', { title: 'Where this comes from', body: kidsOf([h('p.count', null, `Read ${when(S.d.read_at)} from ${S.d.folder}. Nothing is fetched from the internet.`),
    S.d.problems.map((p) => h('div.notice', { k: 'bad' }, h('b', null, p.part + ' could not be read. '), h('span.copyable', null, p.why))),
    h('div.rows', null, S.d.sources.map((s) => h('div.row', null, h('span.g', null, h('span.t', null, s.about), h('small.copyable', null, s.file + (s.changed ? ', changed ' + when(s.changed) : '') + (s.note ? '. ' + words(s.note) : ''))), h('span.badge', { k: T[s.state][1] }, T[s.state][0]))))]) });
}
const playing = () => [...document.querySelectorAll('video')].some((v) => !v.paused);
let folded = null;
document.addEventListener('click', (e) => { folded = e.target.closest && e.target.closest('summary'); }, true); // a key press on it is a click too
document.addEventListener('toggle', (e) => {
  const d = e.target; if (!folded || folded.parentNode !== d) return;
  folded = null; if (!d.open) return;
  for (const n of [...d.children]) if (n.tagName !== 'SUMMARY') { const r = n.getBoundingClientRect(); Suite.outline(n, { left: r.left, right: r.right, top: r.top, bottom: r.top + 2 }); }
}, true);
// the answer comes when the files have been read and the screen is drawn, also when another read was already under way
function load() {
  if (reading) { again = true; return reading; } // the read under way may be older than what was just saved
  return (reading = readAll());
}
// the parts that say when they were put together differ at every reading, also when nothing else does
const STAMPS = [['live', 'generated'], ['health', 'at'], ['posting', 'at'], ['going_on', 'at']];
const still = (d) => JSON.stringify({ ...d, read_at: 0, took: 0, ...Object.fromEntries(STAMPS.map(([k, t]) => [k, d[k] && { ...d[k], [t]: 0 }])) });
let afresh = false;
const loadAll = () => { afresh = true; return load(); };
async function readAll() {
  let r;
  do { again = false; r = await call('app_load'); } while (again);
  reading = null; readAt = Date.now();
  if (!r || !r.ok) {
    const why = (r && r.why) || '';
    if (S.d) Suite.toast((why || 'The content project could not be read.') + ' What you see is from the last time.', { kind: 'error' });
    else fill($('view'), title(tabName()), h('div.card.fail', null, h('b', null, 'The content project could not be read'), h('span', null, why), h('div.acts', null, h('button.btn', { onclick: loadAll }, 'Try again'))));
    return;
  }
  const busy = playing(), same = S.d && still(S.d) === still(r.data);
  if (afresh || !same) S.noThumbs = false; afresh = false;
  if (same) { S.d.read_at = r.data.read_at; for (const [k, t] of STAMPS) if (S.d[k]) S.d[k][t] = r.data[k][t]; covers(); return; } // nothing new: leave the page, a playing video and the note alone
  S.d = r.data; S.M = N.build({ analytics: S.d.analytics, videos: S.d.videos });
  tabs(); paused(); sources(); keptBar();
  if (busy && document.hasFocus() && $('sheet')) return;
  draw(); covers();
}
let coversSaid = false; // said once, until they could be read again
async function covers() {
  const asked = S.d.videos, anew = asked.some((v) => S.coverOf[v.id] && v.cover && S.coverOf[v.id] !== v.cover); // made again under the same video
  if (anew || (asked.some((v) => v.cover && !S.thumbs[v.id]) && !S.noThumbs)) {
    const t = await call('app_thumbs');
    if (!t || !t.ok) { if (!coversSaid) Suite.toast('The covers could not be read.', { kind: 'error' }); coversSaid = true; return; }
    const had = S.thumbs, now = t.thumbs, other = [...new Set([...Object.keys(had), ...Object.keys(now)])].some((i) => had[i] !== now[i]);
    coversSaid = false; S.thumbs = now; for (const v of asked) if (now[v.id]) S.coverOf[v.id] = v.cover; S.noThumbs = S.d.videos.some((v) => v.cover && !now[v.id]); if (other && !playing() && !$('ask')) draw();
  }
}
$('sources').onclick = showSources;
$('q').addEventListener('input', () => { Suite.settings(false); S.q = $('q').value; draw(); });
document.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey && !e.altKey && !e.shiftKey, typing = /^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName), key = e.key.toLowerCase(), plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
  const read = e.key === 'F5' || (ctrl && key === 'r');
  if (read) e.preventDefault(); // never the browser's own reload
  if (e.isComposing || Suite.busy()) return; // a menu, a dialog or Settings is open
  if (e.key === 'Escape' && (document.activeElement || {}).tagName === 'TEXTAREA') { e.preventDefault(); document.activeElement.blur(); return; } // out of the note, which keeps its words
  if (read) loadAll();
  else if (ctrl && key === 'k') { e.preventDefault(); if (!e.repeat) jumpShow(); }
  else if ((ctrl || (!typing && plain)) && /^[1-7]$/.test(e.key)) { e.preventDefault(); if (!e.repeat && TABS[+e.key - 1][0] !== S.tab) go(TABS[+e.key - 1][0]); }
  else if (e.key === '?' && !typing && !e.repeat) { e.preventDefault(); keysShow(); }
  else if (e.key === 'Escape' && document.activeElement === $('q')) { e.preventDefault(); if ($('q').value) { $('q').value = S.q = ''; draw(); } else $('q').blur(); }
  else if (!typing && S.tab === 'calendar' && S.d && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat && calKey(e)) e.preventDefault();
  else if ((!typing || document.activeElement.type === 'range') && S.tab === 'drafts' && S.d && !e.ctrlKey && !e.altKey && !e.metaKey && draftKey(e)) e.preventDefault(); // the player's slider is no text field
});
addEventListener('focus', () => { if (S.d && Date.now() - readAt > 60000 && !$('ask') && !playing()) load(); });
// while the window is in front it looks again every two minutes; a page that has not changed is left alone (load)
setInterval(() => { if (document.hasFocus() && S.d && Date.now() - readAt > 110000 && !Suite.busy() && !/^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName) && !playing()) load(); }, 30000);
document.addEventListener('dragover', (e) => e.preventDefault()); document.addEventListener('drop', (e) => e.preventDefault());

// the keys for searching, Settings, Back and the text size are the kit's (suite.js); the list of keys stays this app's own (KEYS in jump.js)
Suite.init({ back: goBack, search: '#q', settingsKey: true, cards: [() => Suite.card('Keys', [Suite.row('Everything the keyboard does', h('button.btn', { onclick: keysShow }, 'Show the keys'), 'Also with the ? key.')])] });
// A note that is not saved is lost with the window. Python calls this for every way of closing (Shell.on_close). 'asked': the question
// is up and the window stays; 'free': it may close; drop: it may, and these notes are not to be kept. Asked again while it is up, there is still one question.
let closing = false;
function closeAsk() {
  if (leave) { toWrite.clear(); return { drop: Object.keys(S.notes).filter((i) => !S.kept.has(i)) }; }
  if (!unsaved()) return 'free';
  if (!closing) {
    closing = true;
    if (document.querySelector('.menu:not(.leaving)')) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); // an open list would lie over it
    const inNote = (document.activeElement || {}).tagName === 'TEXTAREA';
    Suite.confirm({ title: 'Unsaved note', text: `Your note is not saved yet. Close ${INFO.name} and lose it?`, ok: 'Close without saving', cancel: 'Keep editing', danger: true })
      .then((yes) => {
        closing = false;
        if (yes) { leave = true; noteTell(false); Suite.call('win_close'); return; }
        const n = inNote && document.querySelector('.decide textarea'); // the screen may have been drawn again under the question (covers arriving, a new reading)
        if (n) n.focus({ preventScroll: true });
      });
  }
  return 'asked';
}
{ const v = INFO.view || {}; S.brand = v.brand || 'all'; S.platform = v.platform || 'all'; res.range = v.range || res.range; wkS.metric = v.metric || wkS.metric; S.notes = { ...INFO.notes }; S.kept = new Set(Object.keys(S.notes));
  const l = INFO.left || {}; S.tab = l.screen || S.tab; cal.mode = l.calendar || cal.mode; keepLeft(); }
tabs(); fill($('view'), title(tabName()), h('p.empty', null, 'Reading the content project…'));
Suite.ready(load);
