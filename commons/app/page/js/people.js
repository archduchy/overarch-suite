/* The others: where I am for them, following somebody, the list of people, the links to share. */
import { $, B, S, canEdit, colorOf, el, get, icon, isHost, keep, me, nameOf, on, PEOPLE, saveSet, say, toBoard, viewBox } from './core.js';
import { camFor, goTo, loose } from './view.js';
import { boardColor, takenBy, wear } from './together-colour.js';
import { boss, leads, may, rights } from './together-rights.js';
import { face, field, iconBtn, plural, redraw, side } from './ui.js';

// ---- what the others see of me: cursor, part of the board, selection, what I write in
const r2 = (n) => Math.round(n * 100) / 100;
export function tell() {
  const s = B.sync; if (!s || s.state !== 'live') return; const v = viewBox(), at = { v: [v.x, v.y, v.w, v.h].map(r2), s: [...B.sel].slice(0, 30) }, m = B.mouse || (B.words !== undefined && B.wordsAt); if (m) { const [x, y] = toBoard(...m); at.x = r2(x); at.y = r2(y); }
  if (B.editing) at.e = B.editing; if (B.words) at.c = B.words; if (B.tool === 'pointer' && B.mouse) at.l = 1; if (B.follow) at.f = B.follow; s.at(at);
}
for (const n of ['mouse', 'cam', 'sel', 'editing', 'live', 'tool', 'words', 'follow']) on(n, tell);

// ---- following: the screen shows at least what the other one sees. Whoever shows the frames leads from frame to frame.
const ring = $('#ring'); ring.firstElementChild.setAttribute('role', 'status'); const myPeer = () => B.sync.me?.peer;
const loops = (id) => { for (let i = 0; i < 12 && id; i++) { if (id === myPeer()) return true; id = B.sync.peers.get(id)?.f; } return false; }; // two who follow each other would drift apart for ever
export function follow(peer) { if (B.follow !== peer && loops(peer)) { S.toast(`${nameOf(B.sync.peers.get(peer)?.m)} follows you already`); return; } B.follow = B.follow === peer ? '' : peer; say('follow'); step(); }
const see = (v, t) => goTo(camFor({ x: v[0], y: v[1], w: v[2], h: v[3] }, 0, 16), t);
export const FRAME = 28, shown = () => { const s = B.sync?.side.show, f = s && get(s.id); return f?.t === 'frame' ? f : null; }; // the frame that is being shown
export const onFrame = (v, f) => { const q = Math.max(f.w / v[2], f.h / v[3]); return q > 0.55 && q < 1.12 && Math.abs(v[0] + v[2] / 2 - f.x - f.w / 2) < f.w * 0.1 + v[2] * 0.03 && Math.abs(v[1] + v[3] / 2 - f.y - f.h / 2) < f.h * 0.1 + v[3] * 0.09; };
const LOW = 62; // room under the slide for the bar of whoever shows, and for the line "… is presenting"; the same for all, so that they see the same
export const toFrame = (f, t) => { const p = innerWidth > 640 ? FRAME : 8, w = B.size.w - 2 * p, h = B.size.h - p - LOW, z = Math.max(0.02, Math.min(16, w / f.w, h / f.h)); goTo({ x: f.x + f.w / 2 - B.size.w / 2 / z, y: f.y + f.h / 2 - (p + h / 2) / z, z }, t); };
function step() {
  if (!B.follow) return; const p = B.sync.peers.get(B.follow); if (!p) { const m = B.sync.side.show?.by, q = m && m !== me() && here().get(m); B.follow = q || ''; say('follow'); if (!q) S.toast('That person has left', { kind: 'warn' }); return; }
  if (loops(p.f) && p.f) { B.follow = ''; say('follow'); return; } const f = B.sync.side.show?.by === p.m ? shown() : null; if (f && p.v && onFrame(p.v, f)) toFrame(f, 110); else if (p.v) see(p.v, 110);
}
on('follow', () => { const p = B.sync.peers.get(B.follow), leads = p && B.sync.side.show?.by === p.m; ring.hidden = !p; if (p) { ring.style.setProperty('--c', colorOf(p.m)); ring.firstElementChild.replaceChildren(leads ? `${nameOf(p.m)} is presenting` : `Following ${nameOf(p.m)}`, S.btn(leads ? 'Look around' : 'Stop', 'small', loose)); } again(); });
export function here() { const by = new Map(); for (const [id, p] of B.sync.peers) if (!by.has(p.m)) by.set(p.m, id); by.delete(me()); return by; } // member -> one of its open pages
const watchers = () => [...new Set([...B.sync.peers.values()].filter((p) => p.f && p.f === myPeer() && p.m !== me()).map((p) => p.m))]; // who follows me now
const hands = () => [...B.sync.members.values()].filter((m) => m.hand).sort((a, b) => a.hand - b.hand); // in the order in which they went up
export const myHand = () => !!B.sync.members.get(me())?.hand;
export const raise = (on = !myHand()) => B.sync.send({ t: 'hand', on });
const asks = new Map(); // who asked for the right to edit -> when

// ---- faces in the bar at the top: press one to follow
export const faces = el('div', 'faces'); let print = '';
const all = iconBtn('userplus', 'People', () => people(all), 'facebtn allfaces'), rest = el('span', 'face more'), num = el('span', 'num'); num.hidden = true; rest.append(all.firstChild); all.append(rest, num); // the last one in the row opens the list of everybody
export { all as peopleButton };
// While the mouse is on the bar the row keeps its length: somebody who comes or goes would push another button under the pointer
let over = false, inRow = 0; { const bar = document.querySelector('#right'); bar.addEventListener('pointerenter', (e) => { over = e.pointerType === 'mouse'; }); bar.addEventListener('pointerleave', () => { over = false; if (B.sync?.me) drawFaces(); }); }
function drawFaces(sized = false) {
  const small = innerWidth <= 640, w = watchers(), up = new Set(hands().map((m) => m.id)), l = [...here()].sort((p, q) => (up.has(q[0]) ? 1 : 0) - (up.has(p[0]) ? 1 : 0)), p = JSON.stringify([l.map(([m, id]) => [m, id, nameOf(m), colorOf(m), up.has(m)]), B.sync.members.get(me()), B.follow, small, w, asks.size]), most = small ? 1 : 5, n = up.size + asks.size; if (p === print) return;
  num.hidden = !n; num.textContent = n; const long = Math.min(l.length, most + 1); if (over && print && !sized && long !== inRow) return; print = p; inRow = long; const had = faces.contains(document.activeElement) ? document.activeElement.dataset.k : ''; faces.replaceChildren();
  const sign = (b, ic, label) => { const i = el('span', 'sign'); i.append(icon(ic)); i.title = label; b.append(i); };
  for (const [m, id] of l.slice(0, most)) { const b = el('button', 'facebtn'), f = face(nameOf(m), colorOf(m)); b.type = 'button'; b.dataset.k = m; b.title = (B.follow === id ? `Stop following ${nameOf(m)}` : `${nameOf(m)}: press to follow`) + (up.has(m) ? '. Hand is up' : ''); b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', String(B.follow === id)); if (B.follow === id) f.classList.add('led'); b.append(f); if (up.has(m)) sign(b, 'hand', 'Hand is up'); const name = nameOf(m); b.onclick = () => { if (here().get(m) === id) follow(id); else S.toast(`${name} has left`); }; faces.append(b); }
  rest.replaceChildren(l.length > most ? '+' + (l.length - most) : icon('userplus')); all.classList.toggle('hidesmall', l.length <= most);
  if (!small || !l.length) { const b = el('button', 'facebtn'); b.type = 'button'; b.dataset.k = 'me'; b.title = `${nameOf(me())} (you): change name or colour${w.length ? `. ${plural(w.length, 'person follows', 'people follow')} your view` : ''}`; b.setAttribute('aria-label', b.title); b.append(face(nameOf(me()), colorOf(me()))); if (up.has(me())) sign(b, 'hand', 'Your hand is up'); else if (w.length) sign(b, 'follow', `${w.map(nameOf).join(', ')} see your part of the board`); b.onclick = rename; faces.append(b); }
  if (had) [...faces.children].find((n) => n.dataset.k === had)?.focus({ preventScroll: true }); all.title = 'People'; all.setAttribute('aria-label', plural(l.length + 1, 'person', 'people') + ' here' + (up.size ? `, ${plural(up.size, 'hand')} up` : '') + (asks.size ? `, ${asks.size} asking to edit` : ''));
}
function again() { drawFaces(); redraw('people'); }
let watched = new Set(), raised = null;
function news() { // who began to follow me, whose hand went up: said once
  const w = new Set(watchers()); for (const m of w) if (!watched.has(m) && B.sync.side.show?.by !== me()) S.toast(`${nameOf(m)} follows your view`); watched = w;
  const l = hands().map((m) => m.id); if (raised && canEdit()) for (const id of l) if (!raised.has(id) && id !== me()) S.toast(`${nameOf(id)} raised a hand`, { ms: 9000, button: { text: 'Lower', run: () => B.sync.send({ t: 'lower', id }) } }); raised = new Set(l);
}
let count = ''; on('members', () => { for (const id of asks.keys()) if (['edit', 'host', undefined].includes(B.sync.members.get(id)?.role)) asks.delete(id); news(); again(); }); on('peers', () => { const n = [...B.sync.peers].map(([id, p]) => id + (p.f || '')).join(); if (n !== count) { count = n; news(); again(); } if (B.follow) step(); }); on('clock', () => { if (B.follow) { say('follow'); step(); } }); on('welcome', () => { print = ''; count = ''; again(); }); addEventListener('resize', () => { if (B.sync?.me) drawFaces(true); });

const ANIMALS = ['Fox', 'Owl', 'Otter', 'Heron', 'Lynx', 'Badger', 'Robin', 'Seal', 'Hare', 'Finch', 'Beaver', 'Swan'].map((a) => 'Guest ' + a); // whoever gives no name
export const GUEST = () => ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
export const ROLE = { host: 'Host', edit: 'Can edit', comment: 'Can comment', view: 'Can only look' };
export function askName(o = {}) { // -> {name, color} or null
  return new Promise((done) => {
    const f = el('form', 'askname'), t = el('input'); t.type = 'text'; t.maxLength = 40; t.value = t.defaultValue = o.erased ? '' : keep.get('name', '') || ''; t.placeholder = 'Your name'; t.setAttribute('aria-label', 'Your name'); t.autocomplete = 'nickname'; let c = boardColor(), d = null, chose = false; const taken = takenBy(), all = taken.size >= PEOPLE.length;
    const g = el('div', 'swatches'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Your colour'); g.style.gridTemplateColumns = 'repeat(6,28px)'; PEOPLE.forEach((p, i) => { const b = el('button', 'sw' + (i === c ? ' on' : '')); b.type = 'button'; b.style.setProperty('--c', p); b.setAttribute('aria-label', 'Colour ' + (i + 1)); if (taken.has(i) && !all) { b.disabled = true; b.title = `${taken.get(i)} has this one`; } b.setAttribute('aria-pressed', String(i === c)); b.onclick = () => { c = i; chose = true; [...g.children].forEach((x, j) => { x.classList.toggle('on', j === i); x.setAttribute('aria-pressed', String(j === i)); }); }; g.append(b); });
    const go = S.btn(o.ok || 'Join', 'primary'), row = el('div', 'btns'); go.type = 'submit'; row.append(go); f.append(el('p', 'ask', o.erased ? 'The host has erased your name on this board. Under which name do you want to go on? Without one you are “Guest”.' : 'The others see this name beside your mouse and your notes.'), t, field('Colour', g), row);
    f.onsubmit = (e) => { e.preventDefault(); if (o.erased && !t.value.trim()) { d.close(false); return; } const name = t.value.replace(/\s+/g, ' ').trim() || GUEST(); keep.set('name', name); if (chose) { keep.set('color', c); keep.set('ownColor', true); keep.set('color:' + B.id, c); } d?.close(true); done({ name, color: c }); };
    if (o.inside) { o.inside.append(f); t.focus(); } else { d = S.dialog({ title: 'Your name', body: f, quick: true }); d.done.then((v) => { if (!v) done(null); }); t.focus(); }
  });
}
export async function rename() { const v = await askName({ ok: 'Save', erased: !!B.sync.me?.ask }); if (v) { wear(v.color, v.name, true); if (B.sync.me) B.sync.me.ask = 0; asked = false; } }
// The host has erased my name: asked once for a new one, as soon as nothing else is being done here. Once more only when the new one was erased too
let asked = false; function askAgain() { if (asked || !B.sync?.me?.ask) return; if (B.sync.state !== 'live' || B.editing || B.dragging || $('.veil')) { setTimeout(askAgain, 1000); return; } asked = true; rename(); }
on('live', askAgain);

const bringTo = (to) => { const v = viewBox(); B.sync.send({ t: 'come', v: [v.x, v.y, v.x + v.w, v.y + v.h].map(r2), ...(to ? { to } : {}) }); S.toast(to ? `${nameOf(to)} sees your part of the board now` : 'Everyone sees your part of the board now', { kind: 'ok' }); };
const allow = (id) => { asks.delete(id); B.sync.setRole(id, 'edit'); again(); }, notNow = (id) => { asks.delete(id); again(); };
let who = '';
export function people(at) {
  side('people', 'People', (b) => {
    const now = here(), l = [...B.sync.members.values()], mine = l.find((m) => m.id === me()), V = B.sync.side.vote, done = new Set(V?.open ? V.done : []), up = hands(), q = who.trim().toLowerCase(), live = B.sync.state === 'live';
    const rest = l.filter((m) => m.id !== me() && !m.ban && (!q || m.name.toLowerCase().includes(q))).sort((p, q) => (now.has(q.id) ? 1 : 0) - (now.has(p.id) ? 1 : 0) || (p.hand || Infinity) - (q.hand || Infinity) || p.name.localeCompare(q.name)), out = l.filter((m) => m.ban);
    const row = (m, more = []) => { const r = el('div', 'prow'), t = el('span', 'lt'), y = m.id === me() || now.has(m.id), f = face(m.name, PEOPLE[m.color % 12]); t.append(el('b', '', m.name + (m.id === me() ? ' (you)' : '')), el('small', '', [m.co ? 'Co-host' : ROLE[m.role] || '', y || m.ban ? '' : 'not here now', m.hand ? `hand${up.length > 1 ? `\u00a0${up.findIndex((x) => x.id === m.id) + 1}` : ' up'}` : '', done.has(m.id) ? 'done voting' : ''].filter(Boolean).join(' · '))); if (!y) f.classList.add('off'); r.append(f, t, ...more); return r; };
    if (l.length > 9) { const s = el('input'); s.type = 'search'; s.placeholder = 'Find a person'; s.setAttribute('aria-label', s.placeholder); s.value = who; s.oninput = () => { who = s.value; for (const r of b.querySelectorAll('.prow[data-name]')) r.hidden = !r.dataset.name.includes(who.trim().toLowerCase()); }; b.append(s); }
    for (const id of asks.keys()) { const r = el('div', 'notice asks'), k = el('div', 'btns'); r.append(el('span', '', `${nameOf(id)} wants to edit`)); k.append(S.btn('Allow', 'small primary', () => allow(id)), S.btn('Not now', 'small', () => notNow(id))); r.append(k); b.append(r); }
    const top = el('div', 'btns'); if (leads() && now.size) { const c = S.btn('Bring everyone to me', 'small', () => bringTo('')); c.dataset.k = 'bring'; c.prepend(icon('bring')); top.append(c); }
    const h = S.btn(myHand() ? 'Lower my hand' : 'Raise hand', 'small', () => raise()); h.dataset.k = 'hand'; h.prepend(icon('hand')); top.append(h); if (canEdit() && up.length > (myHand() ? 1 : 0)) { const c = S.btn('Lower all hands', 'small', () => B.sync.send({ t: 'lower', id: 'all' })); c.dataset.k = 'lower'; top.append(c); } b.append(top); for (const x of top.children) x.disabled = !live; if (boss()) { const c = S.btn('Who may do what', 'small', rights); c.dataset.k = 'may'; c.prepend(icon('shield')); top.append(c); }
    if (now.size) b.append(S.row('Show others\u2019 cursors', S.toggle(B.set.cursors, (v) => { B.set.cursors = v; saveSet(); }, 'Show others\u2019 cursors')));
    if (mine) b.append(row(mine, [iconBtn('edit', 'Change your name', rename, 'x')]));
    for (const m of rest) {
      const more = [], p = now.get(m.id); if (m.hand && canEdit()) { const k = iconBtn('hand', 'Lower this hand', () => B.sync.send({ t: 'lower', id: m.id }), 'x on'); more.push(k); }
      if (p) { const f = iconBtn('follow', B.follow === p ? 'Stop following' : 'Follow', () => follow(p), 'x'); f.dataset.k = 'f' + m.id; f.classList.toggle('on', B.follow === p); more.push(f); if (leads()) { const k = iconBtn('bring', 'Bring here', () => bringTo(m.id), 'x'); k.dataset.k = 'b' + m.id; more.push(k); } }
      const wipe = mayWipe(m) ? [{ text: 'Erase this person’s name…', icon: 'eraser', danger: true, run: () => wipeName(m) }] : []; if (boss() && m.role !== 'host' && (isHost() || !m.co)) { const k = iconBtn('more', 'What this person may do', () => S.menu(k, [...['edit', 'comment', 'view'].map((r) => ({ text: ROLE[r], on: m.role === r && !m.co, run: () => { if (m.co) B.sync.coHost(m.id, false); if (r !== 'edit' || !m.co) B.sync.setRole(m.id, r); } })), ...(isHost() && (m.co || m.role === 'edit') ? ['-', { text: m.co ? 'No longer co-host' : 'Make co-host', icon: 'usercheck', run: () => cohost(m) }] : []), '-', { text: 'Remove from this board', icon: 'userx', danger: true, run: () => kick(m) }, ...wipe], { label: m.name }), 'x'); k.dataset.k = 'm' + m.id; more.push(k); } const r = row(m, more); r.dataset.name = m.name.toLowerCase(); b.append(r);
    }
    if (!l.some((m) => m.id !== me() && !m.ban)) b.append(el('p', 'empty', isHost() ? 'Nobody else was here yet. Press Share to invite people.' : 'Nobody else is here.'));
    if (boss() && out.length) { b.append(el('h3', 'sect', 'Removed')); for (const m of out) b.append(row(m, [...(isHost() || m.ban === 2 ? [S.btn('Let back in', 'small', () => B.sync.letBack(m.id))] : []), ...(mayWipe(m) ? [wipeBtn(m)] : [])])); }
  }, at);
}
on('ask', (id) => { asks.set(id, Date.now()); again(); S.toast(`${nameOf(id)} asks to edit this board`, { ms: 20_000, button: { text: 'Allow', run: () => allow(id) } }); });
// Out of the board for good, a name or things: the host program does it in every file the board has. look: only what would go. Null when it didn't work
export async function erase(what, look = false) {
  try { const r = await (await api(`boards/${B.id}/erase`, { ...what, ...(look ? { look: 1 } : {}) })).json(); if (look) return r; say('erased'); if (!r.done) S.toast('It is decided, but not every file could be written yet. The board stays closed until that is done. It is tried again each time somebody opens it.', { kind: 'warn', ms: 15_000 }); return r; } catch (e) {
    S.toast({ disk: 'The host cannot save right now. Nothing was changed.', gone: 'It is not in the bin any more', who: 'That person is not on this board any more', busy: 'Too much at once. Wait a moment.', files: 'Nothing was changed: one of the files of this board can’t be read or changed right now. Another program may have it open. Try again in a moment.', changed: 'This person has another name now. Nothing was changed. Look again.' }[e.message] || (look || !(e instanceof TypeError) ? 'That did not work. Try again later.' : 'No answer came from the host. It may be done all the same: look again once the board is back.'), { kind: 'error' }); return null; }
}
export const AFTER = 'The board loads again for everybody. This can’t be undone.', hurtFiles = (n) => (n ? ` ${plural(n, 'copy', 'copies')} of damaged files ${n === 1 ? 'goes' : 'go'} too.` : '');
const mayWipe = (m) => isHost() && !!B.key && m.role !== 'host' && m.name !== 'Guest', wipeBtn = (m) => { const k = iconBtn('eraser', 'Erase this person’s name', () => wipeName(m), 'x'); k.dataset.k = 'w' + m.id; return k; };
async function wipeName(m) {
  const r = await erase({ who: m.id }, true); if (!r) return; if (!(await S.confirm({ title: `Erase the name ${m.name}?`, text: `It becomes “Guest” everywhere on this board: in the list of people, on things and comments, after an @, under “Who” on cards, in the activity list and in all older versions. What this person wrote and made stays.\n\nOther text that happens to hold the name is not changed, and neither is a name they had before this one. Other boards and copies of this one keep it. The small picture of the board is made anew${r.cover ? ', and the one you chose is taken off' : ''}.${hurtFiles(r.hurt)}\n\nThey are asked for a new name. The old one comes back only if they type it in again. ${AFTER}`, ok: 'Erase the name', danger: true }))) return;
  if ((await erase({ who: m.id, name: m.name }))?.done) S.toast('The name is erased', { kind: 'ok' });
}
async function cohost(m) { if (m.co) { B.sync.coHost(m.id, false); return; } if (await S.confirm({ title: `Make ${m.name} co-host?`, text: 'Co-hosts let people edit, send guests away, set who may do what, and end timers and votes. They cannot delete the board, see its links or make other co-hosts. You can take it back at any time.', ok: 'Make co-host' })) B.sync.coHost(m.id, true); }
async function kick(m) { if (await S.confirm({ title: 'Remove ' + m.name + '?', text: `They are out at once. All links change too, so ${isHost() ? 'give out the new ones under Share' : 'new people need a new link from the host'}. People who are here now stay.`, ok: 'Remove', danger: true })) B.sync.sendAway(m.id); }

// ---- the host program, for the host's own page only
export async function api(path, body) { const r = await fetch('/api/host/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-key': B.key }, body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body) }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).why || r.status); return r; }
on('come', (m) => { const [a, b, c, d] = m.v, p = B.sync.peers.has(m.p) && !loops(m.p) ? m.p : ''; B.follow = p; say('follow'); see([Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)]); S.toast(`${nameOf(m.m)} brought you here`); }); // and they lead until the own hand moves the board
on('people', () => people(all));
on('may', again); on('press', () => { if (B.follow) loose(); }); // a press on the board: from here on by oneself
// Following also ends when the own mouse is really moved over the board, not by a nudge of the table. A presentation is only left by a press or by moving the board.
let since = 0, from = null; on('follow', () => { since = performance.now(); from = null; }); on('mouse', () => {
  if (!B.follow || !B.mouse) { from = null; return; } const now = performance.now(), [x, y] = B.mouse; if (now - since < 1500 || B.sync.side.show?.by === B.sync.peers.get(B.follow)?.m) return; if (!from || now - from.at > 600) { from = { x, y, at: now }; return; }
  if (Math.hypot(x - from.x, y - from.y) < 60) return; const p = B.follow, name = nameOf(B.sync.peers.get(p)?.m); loose(); S.toast(`You stopped following ${name}`, { button: { text: 'Follow again', run: () => { if (!B.follow && B.sync.peers.has(p)) follow(p); } } });
});
