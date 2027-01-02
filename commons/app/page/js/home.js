/* The host's home page. Everything it shows comes from /api/host/... and is put in as plain text, never as HTML. */
import * as folders from './home-folders.js';
import * as finds from './home-search.js';
import * as own from './home-templates.js';
import * as joins from './home-join.js';
import { LET_IN, LINKS as ROLES, LOCK_OUT, NEW_LINKS, ONLY_HERE, WHERE as KIND, WITH, passWord } from './links.js';
const S = window.Suite, { el, icon, btn } = S, $ = (s, n = document) => n.querySelector(s);

// ---- the key: it comes once in the address and is taken out of it at once; the board page reads it from the same place
let key = '';
function takeKey() {
  const m = /^#host=([\w-]{16,200})$/.exec(location.hash);
  if (m) { key = m[1]; try { localStorage.setItem('hostkey', key); } catch (e) { console.error(e); } history.replaceState(null, '', '/'); return true; }
  try { key ||= localStorage.getItem('hostkey') || ''; } catch (e) { console.error(e); }
  return false;
}
takeKey();
let oldOf = ''; // the board whose older versions the board page sent us here for: /#old=<id>
function takeOld() { const m = /^#old=([\w-]{6,24})$/.exec(location.hash); if (m) { oldOf = m[1]; history.replaceState(null, '', '/'); } return !!m; }
takeOld();
let shareOf = '', cameFrom = ''; // the board whose Share window sent us here for the ways in: /#sharing=<id>
function takeShare() { const m = /^#sharing=([\w-]{6,24})$/.exec(location.hash); if (m) { shareOf = m[1]; history.replaceState(null, '', '/'); } return !!m; }
takeShare();
addEventListener('hashchange', () => { if (takeKey() || takeOld() || takeShare()) load(); });

// ---- asking the host
const SAY = {
  bad: 'This file is not a saved board.', big: 'This file is too big.', disk: 'The disk is full or does not take the file.', full: 'There is no more room.',
  busy: 'Too many boards are open at once. Close one and try again.', wait: 'Too many tries. Wait a minute.', key: 'This page may no longer do that. Open the app again.',
  address: 'This is not a web address. Example: https://boards.example.org', version: 'This older version cannot be read any more.', board: 'This board is gone.',
  unread: 'The file of this board cannot be read right now. Older versions are in its menu.', net: 'The host does not answer.', name: 'Give it a name first.', folder: 'This folder is gone.', template: 'This template is gone.', empty: 'There is nothing on this board yet.', picture: 'This picture cannot be used.', error: 'Something went wrong. Try again. If it stays, close the app and open it again.',
};
const say = (e) => SAY[e.why] || SAY.error;
class Trouble extends Error { constructor(why) { super(why); this.why = why; } }
async function ask(what, body, raw) {
  let r; try { r = await fetch('/api/host/' + what, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-key': key }, body: body === undefined || typeof body === 'string' || body instanceof Blob ? body : JSON.stringify(body), cache: 'no-store' }); } catch { throw new Trouble('net'); }
  if (raw && r.ok) return r;
  let v = null; try { v = await r.json(); } catch { /* cut off, or not ours */ }
  if (!r.ok || !v) throw new Trouble(v?.why || (r.ok ? 'net' : 'error'));
  return v;
}
// Short messages: at the bottom (home.css), never more than two
const said = [];
function toast(text, o) {
  const t = S.toast(text, o); if (!t) return;
  said.push(t); while (said.filter((x) => x.el.isConnected).length > 2) said.shift().el.remove();
  for (let i = said.length - 1; i >= 0; i--) if (!said[i].el.isConnected) said.splice(i, 1);
}
// Short messages: at the bottom (home.css), never more than two
async function busy(b, run) {
  if (b?.getAttribute('aria-disabled') === 'true') return undefined;
  b?.setAttribute('aria-disabled', 'true');
  try { return await run(); } catch (e) { if (!(e instanceof Trouble)) console.error(e); toast(say(e), { kind: 'error' }); return undefined; } finally { b?.removeAttribute('aria-disabled'); }
}

// ---- words
const time = (ms, exact) => { const d = new Date(ms), s = S.when(d, exact), day = (n) => new Date(Date.now() - n * 864e5).toDateString() === d.toDateString(); return day(0) ? 'today, ' + s.slice(11) : day(1) ? 'yesterday, ' + s.slice(11) : s.slice(0, 10) + ', ' + s.slice(11); };
const narrow = matchMedia('(max-width:640px)');
// The parts of the line under a name: with a dot between them, and each on its own line on a phone (home.css)
function parts(n, list) { if (n.dataset.said === list.join('\n')) return; n.dataset.said = list.join('\n'); n.replaceChildren(...list.flatMap((t, i) => [...(i ? [el('i', 'sep', ' · ')] : []), el('span', '', t)])); }
const size = (n) => (n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const people = (n) => (n === 1 ? '1 person on it now' : `${n} people on it now`);

// ---- what is shown
let state = null, view = 'boards', lost = 0, timer = 0, turn = 0;
try { view = sessionStorage.getItem('view') || 'boards'; } catch (e) { console.error(e); }
const INSIDE = ['boards', 'templates', 'sharing', 'bin'], sections = ['wait', 'nokey', ...INSIDE], tabs = $('.tabs');
function show(name) {
  for (const s of sections) $('#v-' + s).hidden = s !== name;
  const inside = INSIDE.includes(name); if (name === 'templates') own.load(); tabs.hidden = !inside; $('#settings').hidden = !inside;
  if (inside) S.pick(tabs, $(`[data-v=${name}]`, tabs));
}
function go(name) { view = name; try { sessionStorage.setItem('view', name); } catch (e) { console.error(e); } S.page(() => { show(name); draw(); }, $('.scroller')); }
tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.dataset.v !== view) go(b.dataset.v); });
new ResizeObserver(() => S.fit(tabs)).observe(tabs);
function locked(title, text) { state = null; clearTimeout(timer); $('#notes').replaceChildren(); $('#nk-title').textContent = title; $('#nk-text').textContent = text; show('nokey'); }

async function load() {
  clearTimeout(timer); const mine = ++turn;
  if (!key) return locked('You need a link to a board', 'Only the host can see the list of boards. Ask them for a board\'s link.');
  try {
    const s = await ask('state'); if (mine !== turn) return; // a newer answer is on its way
    const first = !state; state = s; lost = 0;
    if (first) show(INSIDE.includes(view) ? view : 'boards');
    draw(); if (oldOf) { const b = s.boards.find((x) => x.id === oldOf); oldOf = ''; if (b) versions(b, null); }
    if (shareOf) { cameFrom = s.boards.some((x) => x.id === shareOf) ? shareOf : ''; shareOf = ''; go('sharing'); }
  } catch (e) {
    if (mine !== turn) return;
    if (e.why === 'key') return locked('This page is locked', 'This browser may not open your boards any more. Open the app again, or use the address that the start window shows.');
    if (++lost > 1 || !state) { note([['bad', 'The host does not answer. This page tries again by itself.']]); if (!state) $('#v-wait .empty').textContent = 'Waiting for the host…'; }
  }
  timer = setTimeout(load, lost ? 1500 : state?.tunnel.state === 'starting' ? 1000 : document.hidden ? 15_000 : 4000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && key) load(); });

const now = {}; // what is drawn already: only what changed is drawn again, so nothing flickers and the keyboard's place stays
const fresh = (k, v) => { const s = JSON.stringify(v); if (now[k] === s) return false; now[k] = s; return true; };
function note(list) { if (fresh('notes', list)) $('#notes').replaceChildren(...list.map(([k, text]) => { const n = el('div', 'notice', text); n.dataset.k = k; return n; })); }
function draw() {
  if (!state) return;
  note(state.boards.filter((b) => b.trouble).map((b) => ['bad', `Changes on “${b.name}” are not being saved right now. Is the disk full? The host keeps trying. Leave it running.`]));
  drawBoards(); joins.draw(); drawWays(); drawBin();
}

// ---- boards
const like = { sort: 'opened', grid: true }; // how this browser likes the list
try { const v = JSON.parse(localStorage.getItem('home')); if (v && ['opened', 'changed', 'made', 'name'].includes(v.sort)) like.sort = v.sort; if (v && typeof v.grid === 'boolean') like.grid = v.grid; } catch (e) { console.error(e); }
const keepLike = () => { try { localStorage.setItem('home', JSON.stringify(like)); } catch (e) { console.error(e); } };
const SORT = { opened: 'Last opened', changed: 'Last changed', made: 'Made', name: 'Name' }, abc = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const ORDER = { opened: (a, b) => (b.opened || b.created || 0) - (a.opened || a.created || 0), changed: (a, b) => b.changed - a.changed, made: (a, b) => (b.created || 0) - (a.created || 0), name: (a, b) => abc.compare(a.name, b.name) };
let starred = false;

// Small pictures: asked for with the key when their row comes into sight, and again when the board has a newer one
const pics = new Map(), queue = []; let loading = 0;
const seer = new IntersectionObserver((l) => { for (const e of l) { const x = rows.get(e.target.dataset.id); if (x) { x.seen = e.isIntersecting; if (x.seen) picture(x); } } }, { root: $('.scroller'), rootMargin: '300px' });
function picture(x) {
  const { id, thumb } = x.b, have = pics.get(id); if (have && have.at === thumb) { wear(x); return; }
  if (!thumb) { if (have) { URL.revokeObjectURL(have.url); pics.delete(id); wear(x); } return; }
  if (x.asked === thumb) return; x.asked = thumb; queue.push([id, thumb]); fetchPics();
}
async function fetchPics() {
  if (loading >= 4) return; const next = queue.shift(); if (!next) return; loading++; const [id, at] = next;
  try { const b = await (await ask(`boards/${id}/thumb`, undefined, true)).blob(), old = pics.get(id); if (old) URL.revokeObjectURL(old.url); pics.set(id, { at, url: URL.createObjectURL(b) }); const x = rows.get(id); if (x) wear(x); } catch { const x = rows.get(id); if (x) setTimeout(() => { x.asked = 0; }, 20_000); } finally { loading--; fetchPics(); }
}
function wear(x) {
  const p = pics.get(x.b.id), url = p ? p.url : ''; if (x.url === url) return; x.url = url; x.pic.classList.toggle('has', !!p);
  if (!p) { x.pic.replaceChildren(icon('sticky')); return; } const i = el('img'); i.alt = ''; i.decoding = 'async'; i.draggable = false; i.src = url; x.pic.replaceChildren(i);
}

const rows = new Map();
function row(b) {
  const r = el('div', 'row'); r.setAttribute('role', 'listitem'); r.dataset.id = b.id; const pic = el('div', 'pic'), txt = el('div', 'txt'), nm = el(b.broken ? 'span' : 'a', 'nm'), meta = el('div', 'meta'), bad = el('span', 'badge');
  pic.append(icon(b.broken ? 'alert' : 'sticky')); if (!b.broken) { nm.href = '/b/' + b.id; nm.draggable = false; } txt.append(nm, meta); r.append(pic, txt, bad);
  const me = { r, pic, txt, nm, meta, bad, broken: !!b.broken, b, url: '' };
  if (!b.broken) {
    const st = el('button', 'star'); st.type = 'button'; st.append(icon('star')); st.onclick = () => star(me.b); me.star = st; r.append(st);
    const s = btn('', 'share', () => share(me.b, s)); s.append(icon('share'), el('span', '', 'Share')); s.title = 'Links to this board'; me.share = s; r.append(s);
    nm.addEventListener('keydown', (e) => { if (e.key === 'F2') { e.preventDefault(); rename(me.b); } if (e.key === 'Delete') { e.preventDefault(); toBin(me.b, null); } });
  }
  const m = el('button', 'iconbtn'); m.type = 'button'; m.append(icon('more')); m.onclick = () => more(me.b, m); me.more = m; r.append(m);
  r.addEventListener('contextmenu', (e) => { if (e.target.closest('input')) return; e.preventDefault(); more(me.b, { x: e.clientX, y: e.clientY }); });
  if (!b.broken) folders.drags(r, () => me.b); seer.observe(r); return me;
}
const drop = (id, x) => { seer.unobserve(x.r); x.r.remove(); rows.delete(id); };
function told(b) { // the line under the name
  if (b.broken) return ['Its files cannot be read.']; if (b.unread) return ['Its file cannot be read right now.'];
  const opened = b.opened ? `opened ${time(b.opened)}` : 'never opened', changed = `changed ${time(b.changed)}`, made = `made ${time(b.created)}`, first = b.people ? [people(b.people)] : [];
  if (like.grid || narrow.matches) { // little room: only the time the boards are ordered by
    const t = like.sort === 'opened' ? b.opened : like.sort === 'made' ? b.created : b.changed, short = t ? time(t) : 'never opened';
    return b.people ? (like.grid ? first : [...first, short]) : [short];
  }
  return [...first, ...(like.sort === 'made' ? [made, changed] : like.sort === 'opened' ? [opened, changed] : [changed, opened])];
}
function drawBoards() {
  folders.draw(); const some = finds.draw(), all = state.boards, want = $('#find').value.trim().toLowerCase().split(/\s+/).filter(Boolean), box = $('#boards'), stars = all.filter((b) => b.star).length;
  const list = all.filter((b) => (!starred || b.star) && folders.folder.has(b) && want.every((w) => b.name.toLowerCase().includes(w))).sort((a, b) => !!a.broken - !!b.broken || ORDER[like.sort](a, b) || (a.id < b.id ? -1 : 1));
  $('#bar').hidden = !all.length; $('#count').textContent = all.length ? (list.length < all.length ? `${list.length} of ${all.length}` : all.length === 1 ? '1 board' : all.length + ' boards') : ''; box.classList.toggle('asgrid', like.grid);
  const seen = new Set(list.map((b) => b.id)), there = new Set(all.map((b) => b.id)); for (const [id, x] of rows) if (!seen.has(id)) drop(id, x);
  for (const [id, p] of pics) if (!there.has(id)) { URL.revokeObjectURL(p.url); pics.delete(id); }
  const held = document.activeElement; // a row that is moved loses the keyboard's place
  list.forEach((b, i) => {
    let x = rows.get(b.id); if (x && x.broken !== !!b.broken) { drop(b.id, x); x = null; } if (!x) rows.set(b.id, x = row(b)); x.b = b;
    const put = (n, t) => { if (n.textContent !== t) n.textContent = t; };
    put(x.nm, b.name); x.nm.title = b.broken ? b.name : `${b.name}\nMade ${time(b.created)}\nChanged ${time(b.changed)}\n${b.opened ? 'Opened ' + time(b.opened) : 'Never opened'}`; parts(x.meta, told(b));
    const says = b.broken ? 'Damaged' : b.unread ? 'Cannot be read' : b.trouble ? 'Not saving' : b.pass ? 'Password' : ''; put(x.bad, says); x.bad.hidden = !says; x.bad.dataset.k = b.broken || b.unread || b.trouble ? 'bad' : 'info';
    x.more.setAttribute('aria-label', 'More for ' + b.name); x.more.title = 'More'; x.share?.setAttribute('aria-label', 'Share ' + b.name);
    if (x.star) { x.star.classList.toggle('on', !!b.star); x.star.setAttribute('aria-pressed', String(!!b.star)); x.star.title = b.star ? 'Take the star away' : 'Star'; x.star.setAttribute('aria-label', 'Star for ' + b.name); if (x.seen) picture(x); }
    if (box.children[i] !== x.r) box.insertBefore(x.r, box.children[i] || null);
  });
  if (held && held !== document.activeElement && box.contains(held)) held.focus({ preventScroll: true });
  box.hidden = !list.length; $('#first').hidden = !!all.length; $('#new').hidden = !all.length;
  const none = $('#none'); none.hidden = !!list.length || !all.length; none.hidden ||= !!some; none.textContent = want.length ? (want.join(' ').length > 1 ? 'No board has this in its name or on it.' : 'No board has this name.') : folders.folder.id && !starred ? 'This folder is empty. Drag boards onto it, or use “Move to a folder…” in the menu of a board.' : 'No starred boards yet. Press the star on a board to find it here.';
  if (fresh('bar', [like, starred, stars > 0])) {
    const s = $('#sort'); s.replaceChildren(SORT[like.sort], S.arrow()); s.setAttribute('aria-label', 'Order: ' + SORT[like.sort]);
  }
  const kinds = new Set(state.at.map((a) => a.kind)), far = state.listen !== '127.0.0.1', line = $('#reachline');
  if (fresh('reach', [[...kinds], far])) {
    line.classList.toggle('open', kinds.size > 1 || far); line.firstChild.replaceWith(icon(kinds.has('internet') || kinds.has('own') ? 'globe' : kinds.has('home') || far ? 'wifi' : 'monitor'));
    $('span', line).textContent = kinds.has('internet') ? 'Links work from the internet right now' : kinds.has('own') ? 'Links work at your own address' : kinds.has('home') || far ? 'Links work on your home network' : 'Links work on this PC only. Change this under Sharing';
  }
}
$('#which').append(S.seg([['all', 'All'], ['star', 'Starred']], 'all', (v) => { starred = v === 'star'; if (state) drawBoards(); }, 'Which boards'));
$('#find').addEventListener('input', () => { if (state) { finds.look(); drawBoards(); joins.draw(); } });
$('#find').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.target.value = ''; finds.look(); drawBoards(); joins.draw(); } if (e.key === 'Enter') { const a = $('#boards a.nm'); if (a && e.target.value.trim()) location.href = a.href; } });
$('#sort').onclick = async (e) => { const v = await S.menu(e.currentTarget, Object.entries(SORT).map(([value, text]) => ({ value, text, on: value === like.sort })), { list: true, label: 'Order' }); if (v && v !== like.sort) { like.sort = v; keepLike(); drawBoards(); } };
const shape = S.seg([['grid', ''], ['list', '']], like.grid ? 'grid' : 'list', (v) => { like.grid = v === 'grid'; keepLike(); drawBoards(); }, 'How the boards are shown');
for (const [v, ic, t] of [['grid', 'grid', 'Show as pictures'], ['list', 'list', 'Show as a list']]) { const b = $(`[data-v=${v}]`, shape); b.append(icon(ic)); b.title = t; b.setAttribute('aria-label', t); }
$('#shape').append(shape);
narrow.addEventListener('change', () => state && drawBoards());
$('#reachline').onclick = () => go('sharing');
const star = (b) => busy(null, async () => { const on = !b.star; await ask(`boards/${b.id}/star`, { on }); await load(); });

// the name is changed where it stands: Enter or a press elsewhere keeps it, Esc doesn't
function rename(b) {
  const x = rows.get(b.id); if (!x || x.broken || $('.rename', x.txt)) return;
  const i = el('input', 'rename'); i.type = 'text'; i.value = b.name; i.maxLength = 80; i.spellcheck = false; i.autocomplete = 'off'; i.setAttribute('aria-label', 'New name'); x.nm.hidden = true; x.txt.prepend(i); i.focus(); i.select();
  let over = false; const end = async (save, stay) => {
    if (over) return; over = true; const name = i.value.trim(); i.remove(); x.nm.hidden = false; if (stay) x.nm.focus({ preventScroll: true });
    if (save && name && name !== b.name) { x.nm.textContent = name; await busy(null, async () => { if (!(await ask(`boards/${b.id}/name`, { name })).ok) throw new Trouble('error'); }); await load(); }
  };
  i.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(e.key === 'Enter', true); } }); i.addEventListener('blur', () => end(true));
}

// asks for one line of text; gives undefined when it was closed
function line(title, label, value, ok, more = []) {
  const f = el('label', 'field'), i = el('input'), b = btn(ok, 'primary', () => done()), row = el('div', 'btns'); i.type = 'text'; i.value = i.defaultValue = value; i.maxLength = 80; i.autocomplete = 'off'; i.spellcheck = false; i.setAttribute('autofocus', '');
  f.append(el('span', '', label), i); row.append(btn('Cancel', '', () => d.close()), b);
  const done = () => { const v = i.value.trim(); if (v) d.close(v); else i.focus(); };
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(); } });
  const d = S.dialog({ title, quick: true, body: [f, ...more, row] }); d.el.classList.add('asks'); i.select(); return d.done;
}
$('#new').onclick = (e) => own.fresh(e.currentTarget);
$('#first .btn').onclick = $('#new').onclick;
$('#first .ic-at').append(icon('sticky'));
$('#import').onclick = () => $('#file').click();
$('#file').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  await busy($('#import'), async () => { if (f.size > 260_000_000) throw new Trouble('big'); const { missing } = await ask('put-in', f); await load(); toast(`“${f.name}” is now a board of its own` + (missing ? `. ${missing === 1 ? 'One picture is' : missing + ' pictures are'} missing: damaged in the file, or too big` : ''), missing ? { kind: 'warn', ms: 12_000 } : { kind: 'ok' }); });
};
// A long menu that fits neither above nor below its button stands beside it, as high as it has to be: all of it is seen, and the button too
function whole(p, at) { const m = [...document.querySelectorAll('.menu')].pop(); if (m && m.scrollHeight > m.clientHeight + 1) { m.style.maxHeight = innerHeight - 16 + 'px'; m.style.top = Math.round(Math.max(8, Math.min(m.getBoundingClientRect().top, innerHeight - 8 - m.offsetHeight))) + 'px'; if (at instanceof Element) { const A = at.getBoundingClientRect(), w = m.offsetWidth, right = A.right + 6; m.style.left = Math.round(right + w <= innerWidth - 8 ? right : Math.max(8, A.left - 6 - w)) + 'px'; } m.dispatchEvent(new Event('scroll')); /* it looks again whether more rows are below */ } return p; }
async function more(b, at) {
  const tab = document.documentElement.classList.contains('inwin') ? [] : [{ text: 'Open in a new tab', value: 'tab', icon: 'openlink' }];
  const what = await whole(S.menu(at, b.broken || b.unread ? [...(b.broken ? [] : [{ text: 'Try to open it', value: 'open', icon: 'right' }]), { text: 'Older versions', value: 'old', icon: 'history' }, '-', { text: 'Move to Bin', value: 'bin', icon: 'trash', danger: true }] : [
    { text: 'Open', value: 'open', icon: 'right' }, ...tab, '-', { text: 'Rename', value: 'name', icon: 'edit' }, { text: b.star ? 'Take the star away' : 'Star', value: 'star', icon: 'star' }, { text: 'Duplicate', value: 'copy', icon: 'copy' }, { text: 'Move to a folder…', value: 'folder', icon: 'folder' }, { text: 'Make a template…', value: 'tpl', icon: 'template' }, { text: 'Change the picture…', value: 'cover', icon: 'picture' }, ...(b.cover ? [{ text: 'Use the board’s own picture', value: 'uncover', icon: 'undo' }] : []), '-',
    { text: 'Share', value: 'share', icon: 'share' }, { text: 'Copy link to edit', value: 'link', icon: 'link' }, '-',
    { text: 'Older versions', value: 'old', icon: 'history' }, { text: 'Save as a file', value: 'file', icon: 'download' }, { text: 'Details', value: 'info', icon: 'note' }, '-',
    { text: 'Move to Bin', value: 'bin', icon: 'trash', danger: true }], { label: b.name }), at);
  const ctl = at instanceof Element ? at : null;
  if (what === 'open') location.href = '/b/' + b.id;
  if (what === 'tab') open('/b/' + b.id, '_blank', 'noopener');
  if (what === 'name') rename(b);
  if (what === 'star') star(b);
  if (what === 'folder') folders.choose(b, at);
  if (what === 'tpl') own.from(b);
  if (what === 'cover') own.cover(b);
  if (what === 'uncover') own.uncover(b);
  if (what === 'share') share(b, ctl);
  if (what === 'old') versions(b, ctl);
  if (what === 'info') details(b);
  if (what === 'file') busy(ctl, () => save(b));
  if (what === 'bin') toBin(b, ctl);
  if (what === 'copy') busy(ctl, async () => { const { id } = await ask(`boards/${b.id}/copy`, {}); await load(); made(`“${b.name}” is duplicated`, id); });
  if (what === 'link') busy(ctl, async () => { const got = await ask(`boards/${b.id}/links`); if (got.shut.includes('edit')) { share(b, ctl); return; } const at = best(got.at)[0]; copied(await copy(`${at.url}/b/${b.id}#${got.links.edit}`), at.kind === 'pc' ? 'Link copied. It works on this PC only' : 'Link copied: can edit'); });
}
const made = (text, id) => toast(text, { kind: 'ok', ms: 6000, button: { text: 'Open', run: () => { location.href = '/b/' + id; } } });
async function toBin(b, ctl) {
  const sure = !b.people || await S.confirm({ title: `Move “${b.name}” to Bin?`, text: `It closes for the ${b.people === 1 ? 'person' : b.people + ' people'} on it now. You can put it back for 90 days.`, ok: 'Move to Bin', danger: true }); // with nobody on it, the message takes it back
  if (sure) await busy(ctl, async () => { await ask(`boards/${b.id}/remove`, {}); await load(); toast(`“${b.name}” moved to Bin`, { kind: 'ok', ms: 8000, button: { text: 'Undo', run: () => busy(null, async () => { const x = state.bin.find((f) => f.id === b.id); if (x) await back(x); }) } }); });
}
function details(b) {
  const say = (t) => el('span', 'mute', t); S.dialog({ title: b.name, quick: true, body: [S.row('Made', say(time(b.created))), S.row('Last changed', say(time(b.changed))), S.row('Last opened by you', say(b.opened ? time(b.opened) : 'never')), ...(b.objects === undefined ? [] : [S.row('Things on it', say(String(b.objects)))]), S.row('On it now', say(b.people ? String(b.people) : 'nobody')), S.row('Password', say(b.pass ? 'yes' : 'no')), S.row('Folder', say(b.folder ? folders.folder.name(b.folder) : 'none'))] });
}
async function save(b) {
  const r = await ask(`boards/${b.id}/file`, undefined, true), blob = await r.blob().catch(() => { throw new Trouble('net'); }), a = el('a'), name = `${b.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 60) || 'Board'} ${S.when(new Date()).slice(0, 10)}.json`;
  if (window.saveFile) { window.saveFile(name, blob); return; } // the app's own window
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
async function versions(b, ctl) {
  let got = await busy(ctl, () => ask(`boards/${b.id}/versions`)); if (!got) return;
  const V = `boards/${b.id}/versions`, list = el('div', 'vers'), top = el('div', 'keepnow'), again = async () => { got = await ask(V); fill(); };
  const keep = btn('Keep this version…', 'primary', async () => { const name = await line('Keep this version', 'Name for it', '', 'Keep'); if (name) await busy(keep, async () => { await ask(V, { keep: name }); await again(); toast(`Kept: “${name}”`, { kind: 'ok' }); }); });
  top.append(el('p', 'mute', 'Older versions are kept by themselves. Named ones stay until you take the name away.'), keep);
  if (got.unread) top.replaceChildren(el('p', 'mute', 'The file of this board cannot be read right now. It stays as it is. An older version can be opened as a new board.'));
  // seconds only where two versions in the list would read the same
  const when = (v) => time(v.at, got.versions.filter((x) => time(x.at) === time(v.at)).length > 1);
  const asNew = (v, c) => busy(c, async () => { const { id, hidden } = await ask(V, { at: v.at, as: 'new', name: `${b.name.slice(0, 50)} (${v.name ? v.name.slice(0, 24) : S.when(new Date(v.at))})` }); await load(); made('The older version is now a board of its own' + (hidden ? `. ${hidden === 1 ? 'One private note' : hidden + ' private notes'} came without the words` : ''), id); });
  const goBack = async (v, c) => { if (await S.confirm({ title: 'Go back to this version?', text: `“${b.name}” becomes what it was ${when(v)}, for everybody. The board as it is now is kept as a version first.`, ok: 'Go back' })) await busy(c, async () => { await ask(V, { at: v.at }); d.close(); await load(); toast(`“${b.name}” is back to ${when(v)}`, { kind: 'ok' }); }); };
  const call = async (v, c) => { const name = await line(v.name ? 'Change the name' : 'Give it a name', 'Name', v.name, 'Save'); if (name && name !== v.name) await busy(c, async () => { await ask(V, { at: v.at, name }); await again(); }); };
  const fill = () => {
    list.replaceChildren(...got.versions.map((v) => {
      const r = el('div', 'row'), t = el('div', 'txt'), n = btn('', 'asnew', () => asNew(v, n)), m = el('button', 'iconbtn'); t.append(el('b', '', v.name || when(v))); if (v.name) t.append(el('small', '', when(v)));
      n.append(el('span', 'long', 'Open as a new board'), el('span', 'short', 'Open')); n.setAttribute('aria-label', 'Open as a new board'); if (got.unread) { r.append(t, n); return r; }
      m.type = 'button'; m.title = 'More'; m.setAttribute('aria-label', 'More for this version'); m.append(icon('more')); const menu = async (at) => {
        const what = await S.menu(at, [{ text: 'Open as a new board', value: 'new', icon: 'copy' }, { text: 'Go back to this', value: 'back', icon: 'undo' }, '-', { text: v.name ? 'Change the name…' : 'Give it a name…', value: 'name', icon: 'edit' }, ...(v.name ? [{ text: 'Take the name away', value: 'none', icon: 'x' }] : [])]);
        if (what === 'new') asNew(v, m); if (what === 'back') goBack(v, m); if (what === 'name') call(v, m); if (what === 'none') busy(m, async () => { await ask(V, { at: v.at, name: '' }); await again(); });
      };
      m.onclick = () => menu(m); r.addEventListener('contextmenu', (e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }); }); r.append(t, n, m); return r;
    }));
    if (!got.versions.length) list.append(el('p', 'empty', got.unread ? 'There are no older versions of this board.' : 'No older versions yet. The first one is made after some work on the board.'));
  };
  fill(); const d = S.dialog({ title: `Older versions of “${b.name}”`, quick: true, body: [top, list] });
}

// ---- links
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* a page without https may not: the old way */ }
  const t = el('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; (document.querySelector('.dialog') || document.body).append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok;
}
const BEST = ['internet', 'own', 'home', 'pc'];
const best = (at) => [...at].sort((x, y) => BEST.indexOf(x.kind) - BEST.indexOf(y.kind)), copied = (ok, text) => toast(ok ? text : 'Could not copy. Mark the link and press Ctrl+C.', { kind: ok ? 'ok' : 'error' });
async function share(b, ctl) {
  let got = await busy(ctl, () => ask(`boards/${b.id}/links`)); if (!got) return;
  const L = `boards/${b.id}/links`, ats = best(got.at); let at = ats[0];
  const box = el('div'), pick = el('div', 'from'), boxes = {};
  const fill = () => { only.hidden = at.kind !== 'pc'; boxes.edit.copy.classList.toggle('primary', at.kind !== 'pc'); for (const [r] of ROLES) { const x = boxes[r], off = got.shut.includes(r); x.box.textContent = `${at.url}/b/${b.id}#${got.links[r]}`; x.l.classList.toggle('off', off); x.copy.disabled = off; x.on.setAttribute('aria-checked', String(!off)); x.on.title = off ? 'Switched off: nobody new can come in with it' : 'Switched on'; } word(); };
  const only = el('div', 'notice', ONLY_HERE); only.dataset.k = 'info'; box.append(only); if (ats.every((x) => x.kind === 'pc')) { const r = el('div', 'btns'); r.append(btn(LET_IN, 'primary', () => { d.close(); cameFrom = ''; go('sharing'); })); only.append(r); }
  if (ats.length > 1) {
    const c = btn('', '', async () => { const v = await S.menu(c, ats.map((x) => ({ text: `${KIND[x.kind]}: ${x.url}`, value: x.url, on: x === at })), { list: true }); const x = ats.find((y) => y.url === v); if (x) { at = x; name(); fill(); } });
    const name = () => c.replaceChildren(KIND[at.kind] + (ats.filter((x) => x.kind === at.kind).length > 1 ? ' ' + new URL(at.url).host : ''), S.arrow()); name(); pick.append('Links for', c); box.append(pick);
  }
  box.append(el('h3', 'sect', WITH));
  for (const [r, title, hint] of ROLES) {
    const l = el('div', 'linkrow'), h = el('div', 'hd'), t = el('div'), c = btn('Copy link', '', async () => copied(await copy(boxes[r].box.textContent), `Link copied: ${title.toLowerCase()}`));
    const on = S.toggle(true, () => {}, `Link “${title}” works`); on.onclick = () => busy(on, async () => { const off = !got.shut.includes(r); got = await ask(L, { shut: off ? [...got.shut, r] : got.shut.filter((x) => x !== r) }); fill(); toast(off ? 'Link switched off. People who were here can still come back' : 'Link switched on', { kind: 'ok' }); });
    t.append(el('b', '', title), el('small', '', hint)); h.append(t, c, on); const box2 = el('div', 'linkbox copyable'); box2.dataset.role = r; boxes[r] = { box: box2, l, copy: c, on }; l.append(h, box2); box.append(l);
  }
  // The password goes into this one request and nowhere else; the host keeps only a print of it
  const pw = el('div', 'passrow'); let changing = false;
  const setPass = (pass, text, c) => busy(c, async () => { got = await ask(L, { pass }); changing = false; fill(); toast(text, { kind: 'ok' }); load(); });
  function word() {
    if (pw.firstChild && pw.contains(document.activeElement) && document.activeElement.value && !changing) return;
    const l = el('div', 'line'), i = el('input'); pw.replaceChildren(el('b', '', 'Password'), el('small', '', passWord(got.pass)), l);
    if (got.pass && !changing) { const c = btn('Change', '', () => { changing = true; word(); $('input', pw).focus(); }), n = btn('Remove', '', () => setPass('', 'Password removed', n)); l.append(c, n); return; }
    const set = () => { const v = i.value; if (!v.trim()) { i.focus(); return; } i.value = ''; setPass(v, 'Password set', c); }, c = btn('Set', '', set);
    i.type = 'password'; i.maxLength = 200; i.autocomplete = 'new-password'; i.placeholder = 'New password'; i.setAttribute('aria-label', 'Password for this board'); i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); set(); } }); l.append(i, c); if (changing) l.append(btn('Cancel', '', () => { changing = false; word(); }));
  }
  box.append(pw);
  const foot = el('div', 'foot'), again = async (q, all, done) => { if (!(await S.confirm(q))) return; await busy(null, async () => { got = await ask(L, all ? { all: true } : {}); fill(); toast(done, { kind: 'ok' }); }); };
  foot.append(btn('Make new links', '', () => again(NEW_LINKS, false, 'New links are ready')),
    btn('Lock everybody out', '', () => again(LOCK_OUT, true, 'Everybody is out. New links are ready')));
  box.append(foot); fill(); const d = S.dialog({ title: `Share “${b.name}”`, quick: true, body: box });
}

// ---- sharing
function way(ic, title, text, ctl) { const c = el('section', 'card'), h = el('div', 'chead'), t = el('h3'); t.append(icon(ic), title); h.append(t); if (ctl) h.append(ctl); c.append(h, el('p', '', text)); return c; }
const alertNote = (text, k = 'warn') => { const n = el('div', 'notice', text); n.dataset.k = k; return n; };
async function reach(body, done) { return busy(null, async () => { Object.assign(state, await ask('reach', body)); draw(); if (done) toast(done, { kind: 'ok' }); load(); return true; }); }
function flip(on, label, q, name) { // a switch that asks before it goes on, and only moves when the host has done it
  const b = S.toggle(on, () => {}, label); b.id = 'way-' + name;
  b.onclick = async () => { if (!on && !(await S.confirm(q))) return; b.disabled = true; await reach({ [name]: !on }, on ? 'Switched off' : ''); b.disabled = false; };
  return b;
}
// The way back to the board somebody came from; blue once its links open somewhere else too
function drawBack() {
  const b = state.boards.find((x) => x.id === cameFrom), box = $('#waysback'), ready = state.at.some((a) => a.kind !== 'pc'); if (!fresh('waysback', [b?.id, b?.name, ready])) return; box.hidden = !b; box.replaceChildren(); if (!b) return;
  const k = btn('', ready ? 'primary' : '', () => { try { sessionStorage.setItem('view', 'boards'); } catch (e) { console.error(e); } location.href = '/b/' + b.id; }); k.append(icon('back'), el('span', '', `Back to “${b.name}”`)); box.append(k);
}
const aside = (n, text) => { const d = el('details'); d.append(el('summary', '', 'Details'), text); n.append(d); return n; }; // what only some people want to know
function drawWays() {
  drawBack();
  const { at, home, homeWhy, address, tunnel: t, listen } = state, box = $('#ways'); if (box.contains(document.activeElement) && document.activeElement.type === 'text') return; // somebody is typing the address
  if (!fresh('ways', [at, home, homeWhy, address, t, listen])) return;
  const had = document.activeElement && box.contains(document.activeElement) ? document.activeElement.id : '', urls = (k) => at.filter((a) => a.kind === k).map((a) => el('div', 'at copyable', a.url)), always = el('span', 'badge', 'Always on'); always.dataset.k = 'ok';
  const pc = way('monitor', 'This PC only', 'Links open only in browsers on this PC. Nothing goes out to anybody.', always); pc.append(...urls('pc'));

  const far = listen !== '127.0.0.1', on = el('span', 'badge', 'On'); on.dataset.k = 'warn';
  const net = way('wifi', 'Home network', 'Everybody on the same Wi-Fi or cable network can open the links you give them.', far ? on : flip(home, 'Home network', { title: 'Open it to your home network?', text: 'Phones and PCs on your network can then open your links. The way there is not encrypted, so only do this in a network you trust.\n\nWindows may ask whether to let the program through: allow it for private networks only.', ok: 'Switch on' }, 'home'));
  if (far) net.append(aside(alertNote('This PC was set to let the whole network in. That ends when the app is closed and opened the usual way.'), `The host was started with --listen ${listen}.`)); else if (home) net.append(...(urls('home').length ? urls('home') : [homeWhy ? aside(alertNote('That did not work. Switch it off and on again.'), homeWhy) : alertNote('This PC has no network right now.')]));

  const going = t.state !== 'off', web = way('globe', 'Internet', 'Anybody with a link can open that board from anywhere, through a free tunnel by Cloudflare.', t.found || going ? flip(going, 'Internet', { title: 'Open it to the internet?', text: 'Everybody who has a link can then open that board, wherever they are. The links are long and cannot be guessed, but they can be passed on.\n\nEverything runs through the company Cloudflare. The address is new each time, so give out new links each time. It ends when you switch this off or close the app.', ok: 'Switch on' }, 'internet') : null);
  if (t.state === 'starting') web.append(alertNote('Getting an address. This can take up to a minute…', 'info')); web.append(...urls('internet'));
  if (!going && !t.found) web.append(aside(alertNote('This needs a small free program by Cloudflare that is not on this PC yet.', 'info'), 'The program is called cloudflared. The guide “hosting.md” in the folder “docs” of this app says how to get it.')); else if (!going && t.why) web.append(alertNote(t.why === 'ended' ? 'The tunnel stopped by itself. Switch it on again; the address will be a new one.' : 'No address came. Is this PC online? Try again in a few minutes.'));

  const line = el('div', 'line'), i = el('input'), set = async () => { const v = i.value.trim(); if (v === address) return; if (v && !(await S.confirm({ title: 'Use this address?', text: `Links are then made with ${v}, and this app answers at that address. It works only if you have set the address up to lead to this PC.`, ok: 'Use it' }))) return; i.blur(); if (!(await reach({ address: v }, v ? 'Address saved' : 'Address removed'))) i.focus(); };
  i.type = 'text'; i.id = 'way-address'; i.placeholder = 'https://boards.example.org'; i.value = address; i.spellcheck = false; i.setAttribute('aria-label', 'Your own address'); i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); set(); } });
  line.append(i, btn('Save', '', set)); if (address) line.append(btn('Remove', '', () => { i.value = ''; set(); }));
  const own = way('link', 'Your own address', 'For a web address of yours that already leads to this PC; links are made with it.'); own.append(line);
  box.replaceChildren(pc, net, web, own); if (had) document.getElementById(had)?.focus({ preventScroll: true });
}

// ---- bin
async function back(x) { const r = await ask('bin', { file: x.file }); await load(); if (r.ok) toast(`“${x.name}” is back`, { kind: 'ok' }); else toast('It could not be put back: this board is in your list already.', { kind: 'error' }); }
function drawBin() {
  const l = state.bin; if (!fresh('bin', [l, new Date().toDateString()])) return; $('#nobin').hidden = !!l.length; $('#emptybin').hidden = !l.length; $('#emptybin').textContent = l.length === 1 ? 'Delete 1 board' : `Delete all ${l.length} boards`; const box = $('#binned'); box.hidden = !l.length;
  box.replaceChildren(...l.map((x) => {
    const r = el('div', 'row'), p = el('div', 'pic'), t = el('div', 'txt'), n = el('span', 'nm', x.name), b = btn('Put back', '', () => busy(b, () => back(x))), g = el('button', 'iconbtn'); g.type = 'button'; g.title = 'Delete'; g.setAttribute('aria-label', `Delete ${x.name}`); g.append(icon('trash')); g.onclick = () => own.drop([x], g); p.append(icon('sticky')); n.title = x.name;
    const left = Math.max(0, Math.ceil(((x.until || x.at + 90 * 864e5) - Date.now()) / 864e5)); const meta = el('div', 'meta'); parts(meta, [`In the bin since ${time(x.at).replace(/ (?=[AP]M)/, "\u00a0")}`, `${left === 1 ? '1 day' : left + ' days'} left`]); t.append(n, meta); r.append(p, t, b, g); return r;
  }));
}

// ---- settings
$('#settings').onclick = () => {
  if (!state) return;
  const where = el('details', 'where'), text = (s) => el('span', 'mute', s);
  where.append(el('summary', '', 'Show'), el('span', 'path copyable', state.data)); const keys = btn('Show', 'small', allKeys); keys.setAttribute('aria-label', 'Show all keys');
  S.dialog({ title: 'Settings', quick: true, body: [
    S.row('Look', S.seg(Look.ways(), Look.now(), (v) => Look.set(v), 'Look'), Look.ways().length > 2 ? 'Automatic follows your system.' : ''),
    S.row('Less motion', S.toggle(Look.calm(), (on) => { Look.setCalm(on); dispatchEvent(new Event('look')); }, 'Less motion'), 'Nothing slides or grows.'), ...(window.wordsRow?.() || []),
    S.row('Your boards take up', text(size(state.size))), S.row('Where they are', where, 'Copy this folder to back everything up.'), S.row('Version', text(state.version || '?')), S.row('All keys', keys)] });
};

function allKeys() {
  const b = el('div', 'keys one'), s = el('section'); for (const [what, ...k] of [['Search in all boards', 'Ctrl+F', '/'], ['Settings', 'Ctrl+,'], ['Full screen', 'F11'], ['Close or leave', 'Esc'], ['This list', '?']]) { const r = el('div', 'keyrow'), q = el('span'); q.append(...k.map((x) => el('kbd', '', x))); r.append(el('span', '', what), q); s.append(r); } b.append(s); S.dialog({ title: 'All keys', body: b, quick: true });
}
addEventListener('keydown', (e) => { // the same keys as in all apps. Ctrl+E stays: it was the search before
  if (!state || e.defaultPrevented || e.isComposing || e.altKey || S.busy()) return; const k = e.key.toLowerCase(), ctrl = (e.ctrlKey || e.metaKey) && !e.shiftKey, plain = !e.ctrlKey && !e.metaKey && !e.target.closest('input,textarea,select,[contenteditable]');
  if ((ctrl && (k === 'f' || k === 'e')) || (plain && k === '/')) { if (!state.boards.length) return; e.preventDefault(); if (view !== 'boards') go('boards'); setTimeout(() => { $('#find').focus(); $('#find').select(); }); }
  else if (ctrl && k === ',') { e.preventDefault(); $('#settings').click(); } else if (plain && k === '?') { e.preventDefault(); allKeys(); }
});

$('#browse').onclick = () => own.browse();
$('#emptybin').onclick = (e) => own.drop(state.bin, e.currentTarget);
// what the parts in their own files need from here; a new board goes into the folder that is open
const parts2 = { ask, busy, copy, parts, toast, load, line, go, time, Trouble, say, state: () => state, draw: () => state && drawBoards(), settle: async (id) => { const f = folders.folder.id; if (f) try { await ask('folders/move', { boards: [id], folder: f }); } catch (e) { toast('The new board is not in the folder that is open. ' + say(e), { kind: 'error' }); } } };
for (const p of [folders, finds, own, joins]) p.start(parts2);
Look.icons(); load();
