/* Kanban: columns with cards. A card belongs to one by its fields f (the kanban), col (the column) and no (its place there); where it stands
   is worked out from these on every screen (place), so two people who drop cards at once end with the same order, and a moved kanban takes
   its cards along without a word about them. A column carries its limit (`mx`) and whether it is folded (`fd`). */
import { B, S, $, add, canEdit, covered, edit, el, get, gesture, layers, movable, on, round, select, selected, watch } from './core.js';
import { KINDS } from './kinds.js';
import { FONT } from './thing-text.js';
import { look, paper } from './thing-look.js';
import { short } from './draw.js';
import { LIMITS, NOTE_COLORS } from '../shared/schema.js';
import { finish, write } from './text.js';
import { closePop, dot, pop, swatches } from './ui.js';
import { heightOf, newCard, setPlace } from './kind-card.js';
import { paint } from './view.js';

const PAD = 12, HEAD = 46, TOP = 40, GAP = 8, IN = 8, ADD = 34, SLIM = 44, LEAST = 170, STEP = 1024, MAX = 20;
const RAW = Symbol('raw'), rawOf = (k) => (k[RAW]?.id === k.id ? k[RAW] : k); // the kanban as the board has it, before it grew with its cards
export const inKan = (o) => !!o?.f && o.t === 'card' && B.sync.view.get(o.f)?.t === 'kan';
// ---- the title of a column holds more than its name
export function readCol(c) { return { i: c.i, c: c.c, name: c.tx || '', limit: c.mx || 0, shut: !!c.fd }; }
const column = (v) => ({ i: v.i, tx: v.name.replace(/\s+/g, ' ').trim().slice(0, LIMITS.title), c: v.c, ...(v.limit ? { mx: v.limit } : {}), ...(v.shut ? { fd: 1 } : {}) });
const newCol = (cl) => { let i; do i = Math.random().toString(36).slice(2, 6).padEnd(4, '0'); while (cl.some((c) => c.i === i)); return i; };

// ---- which cards lie in which kanban, and how often one changed
let where = null, kids = new Map(), all = 0; const times = new Map(), bump = (id) => times.set(id, (times.get(id) || 0) + 1);
function put1(id) { const o = B.sync.view.get(id), was = where.get(id), now = o?.t === 'card' && o.f ? o.f : ''; if (was) bump(was); if (was && was !== now) { kids.get(was)?.delete(id); where.delete(id); } if (now) { bump(now); if (was !== now) { if (!kids.has(now)) kids.set(now, new Set()); kids.get(now).add(id); where.set(id, now); } } }
const index = () => { if (where) return; where = new Map(); kids = new Map(); all++; for (const id of B.sync.view.keys()) put1(id); };
watch((ids) => { if (!ids) { where = null; return; } if (!where) return; for (const id of ids) { const t = B.sync.view.get(id)?.t; if (!t || t === 'tag') all++; if (t === 'card' || where.has(id)) put1(id); } });
export const cardsOf = (id) => { index(); return [...(kids.get(id) || [])]; };
const byNo = (p, q) => (p.no || 0) - (q.no || 0) || (p.id < q.id ? -1 : 1);

// ---- where everything stands, counted from the corner of the kanban
let lifted = new Set(), mark = null, ticks = 0; const lays = new Map(); // lifted: cards in the hand; mark: {kan, col, i, h} where they would land
export function layoutOf(k) {
  index(); const ver = (times.get(k.id) || 0) + all * 1e6, here = mark?.kan === k.id ? mark : null, key = here || lifted.size ? ticks : 0, had = lays.get(k.id); if (had && had.cl === k.cl && had.sw === k.w && had.sh === k.h && had.ver === ver && had.key === key) return had;
  const cols = k.cl.map(readCol), open = cols.filter((c) => !c.shut).length, gaps = PAD * 2 + Math.max(0, cols.length - 1) * GAP + (cols.length - open) * SLIM, cw = open ? Math.max(LEAST, (k.w - gaps) / open) : 0, L = { cl: k.cl, sw: k.w, sh: k.h, ver, key, cols, cw, at: new Map(), slot: null }, by = new Map(cols.map((c) => [c.i, c])); let x = PAD, low = 0;
  for (const c of cols) { c.x = x; c.w = c.shut ? SLIM : cw; c.cards = []; x += c.w + GAP; } L.w = cols.length ? Math.max(open ? 0 : k.w, x - GAP + PAD) : Math.max(300, k.w);
  if (cols.length) for (const id of kids.get(k.id) || []) { const o = B.sync.view.get(id); if (o && !lifted.has(id)) (by.get(o.col) || cols[0]).cards.push(o); }
  for (const c of cols) {
    c.cards.sort(byNo); let y = HEAD + TOP; const w = c.w - 2 * IN, slot = (i) => { if (here && here.col === c.i && here.i === i && !c.shut) { L.slot = { x: c.x + IN, y, w, h: here.h }; y += here.h + GAP; } };
    c.cards.forEach((o, i) => { if (c.shut) { L.at.set(o.id, { x: c.x, y: HEAD + TOP, w: LEAST, shut: true }); return; } slot(i); const h = heightOf(o, w); L.at.set(o.id, { x: c.x + IN, y, w, h }); y += h + GAP; }); slot(c.cards.length); c.end = y; low = Math.max(low, y + (c.shut ? 0 : ADD));
  }
  L.h = Math.max(k.h, 200, low + PAD); lays.set(k.id, L); return L;
}
setPlace((o) => { if (!inKan(o) || lifted.has(o.id)) return null; const k = get(o.f), p = k && layoutOf(rawOf(k)).at.get(o.id); return p ? { x: k.x + p.x, y: k.y + p.y, w: p.w, lk: k.lk } : null; });
const reals = new WeakMap();
function real(k) { const L = layoutOf(k); if (L.w === k.w && L.h === k.h) return k; const had = reals.get(k); if (had && had.w === L.w && had.h === L.h) return had; const v = { ...k, w: L.w, h: L.h, [RAW]: k }; reals.set(k, v); return v; }
const hides = (k, o) => !!layoutOf(rawOf(k)).at.get(o.id)?.shut;

// ---- drawing
let naming = ''; on('editing', () => { if (!B.editing) naming = ''; }); // which column's title is being written
const box = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); }, mute = () => (look.light ? '#67676c' : '#a5a5b2');
function draw(c, o, env, s) {
  const L = layoutOf(rawOf(o)), { x, y, w, h } = o, tiny = h * s < 60, live = env.live && canEdit() && !o.lk && !env.rough && s > 0.3; box(c, x, y, w, h, tiny ? 0 : 14); c.fillStyle = look.light ? '#f7f7fa' : '#17171c'; c.fill(); c.strokeStyle = look.light ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.17)'; c.lineWidth = Math.max(1, 0.7 / s); c.stroke(); c.textBaseline = 'middle'; c.textAlign = 'left';
  const small = 16 * s < 5; if (!small && !(env.editing === o.id && !naming)) { c.font = `700 16px ${FONT}`; c.fillStyle = look.ink; if (!o.tx) c.globalAlpha *= 0.5; c.fillText(short(c, o.tx || 'Kanban', w - 2 * PAD - 110), x + PAD + 4, y + HEAD / 2 + 1); if (!o.tx) c.globalAlpha /= 0.5; }
  if (live && L.cols.length < MAX) { c.font = `600 13px ${FONT}`; c.fillStyle = mute(); c.textAlign = 'right'; c.fillText('+ Column', x + w - PAD - 6, y + HEAD / 2 + 1); c.textAlign = 'left'; }
  for (const v of L.cols) {
    const X = x + v.x, Y = y + HEAD, H = h - HEAD - PAD, hue = paper(v.c), n = v.cards.length, over = v.limit && n > v.limit, count = v.limit ? `${n} / ${v.limit}` : String(n); box(c, X, Y, v.w, H, tiny ? 0 : 10); c.fillStyle = look.light ? '#ebebf0' : '#212128'; c.fill(); if (v.c !== 'white') { c.globalAlpha *= look.light ? 0.28 : 0.1; c.fillStyle = hue; c.fill(); c.globalAlpha /= look.light ? 0.28 : 0.1; }
    c.save(); box(c, X, Y, v.w, H, tiny ? 0 : 10); c.clip(); c.fillStyle = v.c === 'white' ? (look.light ? '#c9c9d2' : '#4a4a55') : hue; c.fillRect(X, Y, v.w, 4); c.restore(); if (small) continue;
    c.font = `600 13px ${FONT}`; const cw = c.measureText(count).width; if (v.shut) { c.fillStyle = over ? '#e5484d' : mute(); c.textAlign = 'center'; c.fillText(String(n), X + SLIM / 2, Y + 22); c.save(); c.translate(X + SLIM / 2, Y + 40); c.rotate(Math.PI / 2); c.textAlign = 'left'; c.font = `600 14px ${FONT}`; c.fillStyle = look.ink; c.fillText(short(c, v.name || 'Column', H - 56), 0, 0); c.restore(); c.textAlign = 'left'; continue; }
    if (!(env.editing === o.id && naming === v.i)) { c.font = `600 14px ${FONT}`; c.fillStyle = look.ink; const room = v.w - cw - 26 - (live ? 26 : 0), t = short(c, v.name || 'Column', room), tw = c.measureText(t).width; if (!v.name) c.globalAlpha *= 0.5; c.fillText(t, X + 13, Y + 23); if (!v.name) c.globalAlpha /= 0.5; c.font = `600 12.5px ${FONT}`; if (over) { box(c, X + 13 + tw + 6, Y + 13, cw + 10, 20, 6); c.fillStyle = look.light ? '#ffe3e3' : '#54262a'; c.fill(); } c.fillStyle = over ? (look.light ? '#b4232a' : '#ffb3b3') : mute(); c.fillText(count, X + 13 + tw + 11, Y + 23.5); }
    if (live) { c.fillStyle = mute(); for (const d of [-5, 0, 5]) { c.beginPath(); c.arc(X + v.w - 19 + d, Y + 23, 1.7, 0, 7); c.fill(); } c.font = `500 13px ${FONT}`; c.fillText('+  Add a card', X + 14, y + v.end + ADD / 2 - 2); }
  }
  if (L.slot) { const q = L.slot; box(c, x + q.x, y + q.y, q.w, q.h, 8); c.globalAlpha *= 0.16; c.fillStyle = look.blue; c.fill(); c.globalAlpha /= 0.16; c.strokeStyle = look.blue; c.lineWidth = 2; c.setLineDash([6, 5]); c.stroke(); c.setLineDash([]); }
  if (mark?.kan === o.id && mark.line !== undefined) { c.fillStyle = look.blue; c.fillRect(x + mark.line - 2, y + HEAD, 4, h - HEAD - PAD); }
}

// ---- what lies under the hand
function zone(o, x, y) {
  const L = layoutOf(rawOf(o)), X = x - o.x, Y = y - o.y; if (Y < HEAD) return X > o.w - PAD - 84 && L.cols.length < MAX ? { k: 'new' } : { k: 'title' };
  for (const c of L.cols) if (X >= c.x && X <= c.x + c.w) return c.shut ? { k: 'open', c } : Y < HEAD + TOP ? (X > c.x + c.w - 36 ? { k: 'menu', c } : { k: 'col', c }) : Y >= c.end && Y < c.end + ADD ? { k: 'add', c } : { k: 'body', c }; return { k: '' };
}
const free = (o) => !!o && canEdit() && !o.lk;
const at = (o, x, y) => { const z = zone(o, x, y), run = { new: () => addCol(o.id), menu: (e) => colMenu(o.id, z.c.i, x, y), open: () => setCol(o.id, z.c.i, { shut: false }), add: () => newIn(o.id, z.c.i) }[z.k]; return run ? { run: () => { if (!free(get(o.id))) return false; run(); return true; } } : null; };
const rename = (id, i = '') => { naming = i; const read = () => { const o = get(id); if (!i) return o; const c = o?.cl.find((q) => q.i === i); return c ? { ...o, part: i, tx: readCol(c).name } : null; }; if (!write(id, { spot: read })) naming = ''; else naming = i; paint(); };
function twice(o, x, y) { if (!free(o)) return false; const z = zone(o, x, y); if (z.k === 'title') rename(o.id); else if (z.k === 'col') rename(o.id, z.c.i); else if (z.k === 'body') newIn(o.id, z.c.i); return true; }
function wordBox(v) { const o = v.part ? layoutOf(B.sync.view.get(B.editing) || v).cols.find((c) => c.i === v.part) : null, k = get(B.editing) || v, b = o ? { x: k.x + o.x + 13, y: k.y + HEAD + 23 - 9.24, w: Math.max(60, o.w - 26), h: 18.48, fs: 14 } : { x: k.x + PAD + 4, y: k.y + HEAD / 2 + 1 - 10.56, w: k.w - 2 * PAD - 110, h: 21.12, fs: 16 }; return { id: v.id, t: 'text', tx: v.tx, aw: 0, b: 1, i: 0, al: 'l', c: 'auto', ...b }; }
// A press on a selected kanban's column title pulls the column to another place
let tapAt = 0, tapOn = '';
function grab(o, x, y) {
  if (!free(o) || !B.sel.has(o.id) || B.sel.size > 1) return null; const z = zone(o, x, y); if (z.k !== 'col') return null; const L = layoutOf(rawOf(o)); let to = -1;
  return { edge: true, tap() { const t = performance.now(); if (t - tapAt < 400 && tapOn === z.c.i) { tapAt = 0; rename(o.id, z.c.i); } else { tapAt = t; tapOn = z.c.i; } },
    move(e, X) { const q = X - o.x; to = L.cols.findIndex((c) => q < c.x + c.w / 2); if (to < 0) to = L.cols.length; const n = L.cols[to]; mark = { kan: o.id, col: '', i: -1, h: 0, line: n ? n.x - GAP / 2 : L.cols[L.cols.length - 1].x + L.cols[L.cols.length - 1].w + GAP / 2 }; ticks++; paint(); },
    up() { mark = null; ticks++; if (to >= 0) moveCol(o.id, z.c.i, to); }, cancel() { mark = null; ticks++; paint(); } };
}
const hand = (o, x, y) => (free(o) && B.sel.has(o.id) && B.sel.size === 1 && zone(o, x, y).k === 'col' ? 'grab' : '');

// ---- columns
const setCl = (id, f, g = gesture()) => { const o = get(id); if (!free(o)) return false; const cl = f([...o.cl]); return !!cl && edit([['=', id, { cl }]], { gesture: g }); };
export const setCol = (id, i, p) => setCl(id, (cl) => cl.map((c) => { if (c.i !== i) return c; return column({ ...readCol(c), ...p }); }));
export function addCol(id, at = -1) { const o = get(id); if (!free(o)) return; if (o.cl.length >= MAX) { S.toast('20 columns at most', { kind: 'warn' }); return; } const i = newCol(o.cl), open = o.cl.filter((c) => !readCol(c).shut).length, g = gesture(), raw = B.sync.view.get(id), cl = [...o.cl]; cl.splice(at < 0 ? cl.length : at, 0, { i, tx: '', c: 'gray' }); if (edit([['=', id, { cl, ...(open ? { w: round(o.w + layoutOf(raw).cw + GAP) } : {}) }]], { gesture: g })) { select([id]); rename(id, i); } }
const moveCol = (id, i, to) => setCl(id, (cl) => { const a = cl.findIndex((c) => c.i === i); if (a < 0 || to === a || to === a + 1) return null; const [c] = cl.splice(a, 1); cl.splice(to > a ? to - 1 : to, 0, c); return cl; });
function dropCol(id, i, keepCards) {
  const o = get(id); if (!free(o)) return; const L = layoutOf(rawOf(o)), n = L.cols.findIndex((c) => c.i === i), to = L.cols[n + 1] || L.cols[n - 1]; if (!to) { S.toast('A kanban keeps one column', { kind: 'warn' }); return; } const last = to.cards[to.cards.length - 1]?.no || 0, w = L.cols[n].shut ? SLIM : L.cw;
  edit([...L.cols[n].cards.map((c, j) => (keepCards ? ['=', c.id, { col: to.i, no: round(last + (j + 1) * STEP) }] : ['-', c.id])), ['=', id, { cl: o.cl.filter((c) => c.i !== i), w: round(Math.max(300, o.w - w - GAP)) }]], { gesture: gesture() });
}
const SORT = [['title', 'Title', (o) => o.tx.toLowerCase()], ['day', 'Day', (o) => o.d2 || o.d1 || '9999'], ['who', 'Person', (o) => (o.wh || '\uffff').toLowerCase()], ['done', 'Open ones first', (o) => (o.dn ? '1' : '0')], ['colour', 'Colour', (o) => String(NOTE_COLORS.indexOf(o.c)).padStart(3, '0')]];
export function sortCol(id, i, key) { const o = get(id); if (!free(o)) return; const c = layoutOf(rawOf(o)).cols.find((q) => q.i === i), f = SORT.find((q) => q[0] === key)[2], l = c.cards.map((q, n) => [f(q), n, q]).sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] - q[1])); edit(l.map(([, , q], n) => ['=', q.id, { no: (n + 1) * STEP }]), { gesture: gesture() }); }
export function colMenu(id, i, x, y) {
  const o = get(id), L = layoutOf(rawOf(o)), n = L.cols.findIndex((c) => c.i === i), c = L.cols[n]; if (!c) return; const r = $('#stage').getBoundingClientRect(), p = { x: r.left + (x - B.cam.x) * B.cam.z, y: r.top + (y - B.cam.y) * B.cam.z + 8 };
  S.menu(p, [{ text: 'Rename', icon: 'edit', run: () => rename(id, i) }, { text: 'Colour', icon: 'palette', run: () => colourPop(id, i, p) }, { text: 'Limit of cards', icon: 'weight', count: c.limit || 'none', run: () => limitPop(id, i, p) }, { text: 'Sort the cards', icon: 'updown', disabled: c.cards.length < 2, run: () => S.menu(p, SORT.map(([k, t]) => ({ text: t, run: () => sortCol(id, i, k) })), { label: 'Sort by' }) }, { text: 'Fold up', icon: 'hide', run: () => setCol(id, i, { shut: true }) }, '-',
    { text: 'New column to the left', icon: 'plus', run: () => addCol(id, n) }, { text: 'New column to the right', icon: 'plus', run: () => addCol(id, n + 1) }, { text: 'Move to the left', icon: 'left', disabled: !n, run: () => moveCol(id, i, n - 1) }, { text: 'Move to the right', icon: 'right', disabled: n === L.cols.length - 1, run: () => moveCol(id, i, n + 2) }, '-',
    { text: c.cards.length ? 'Delete, keep the cards' : 'Delete', icon: 'trash', danger: true, disabled: L.cols.length < 2, run: () => dropCol(id, i, true) }, ...(c.cards.length ? [{ text: 'Delete with its cards', icon: 'trash', danger: true, disabled: L.cols.length < 2, run: () => dropCol(id, i, false) }] : [])], { label: c.name || 'Column' });
}
const colourPop = (id, i, p) => pop(dot(p.x, p.y), swatches(NOTE_COLORS, get(id)?.cl.find((c) => c.i === i)?.c, (c) => { setCol(id, i, { c }); closePop(); }, { note: true, cols: 7, label: 'Colour of the column' }), { label: 'Colour of the column', focus: true });
function limitPop(id, i, p) { const n = el('input'), now = readCol(get(id).cl.find((c) => c.i === i)); n.type = 'text'; n.inputMode = 'numeric'; n.maxLength = 3; n.value = now.limit || ''; n.placeholder = 'No limit'; n.setAttribute('aria-label', 'Cards at most'); const go = () => { const v = Math.min(999, parseInt(n.value, 10) || 0); closePop(); setCol(id, i, { limit: v }); }; n.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }; pop(dot(p.x, p.y), [n, S.btn('Save', 'small full', go)], { label: 'Cards at most', focus: true }); }

// ---- cards in it
const roomIn = (l, i, n) => { // n places before the card with number i: [their numbers, steps for the others when there is no room left]
  const a = l[i - 1]?.no || 0, b = l[i] ? l[i].no || 0 : null; if (b === null) return [Array.from({ length: n }, (x, j) => round(a + (j + 1) * STEP)), []]; const lo = i ? a : b - STEP * (n + 1), step = (b - lo) / (n + 1); if (step > 0.001) return [Array.from({ length: n }, (x, j) => Math.round((lo + (j + 1) * step) * 1e6) / 1e6), []];
  return [Array.from({ length: n }, (x, j) => (i + j + 1) * STEP), l.map((o, j) => ['=', o.id, { no: (j + 1 + (j >= i ? n : 0)) * STEP }])];
};
export function newIn(id, i, before = -1, more = {}) {
  const k = get(id); if (!free(k)) return null; if (B.editing) finish(); const c = layoutOf(rawOf(k)).cols.find((q) => q.i === i); if (!c) return null; const g = gesture(), [no, others] = roomIn(c.cards, before < 0 ? c.cards.length : before, 1); if (others.length) edit(others, { gesture: g });
  const [o] = add([newCard({ x: k.x + c.x + IN, y: k.y + c.end, f: id, col: i, no: no[0], ...more })], { gesture: g }); if (o && !more.tx) write(o.id, { gesture: g }); return o;
}
const seat = (o) => { const k = get(o.f), L = layoutOf(rawOf(k)), c = L.cols.find((q) => q.cards.some((x) => x.id === o.id)); return c && { k, L, c, i: c.cards.findIndex((x) => x.id === o.id) }; };
export const below = (o) => { const s = seat(o); return s && newIn(o.f, s.c.i, s.i + 1); };
export const seatsAfter = (l, made) => made.map((v, i) => { const s = seat(l[i]); if (!s) return v; const [no] = roomIn(s.c.cards, s.i + 1, 1); return { ...v, f: l[i].f, col: s.c.i, no: no[0], g: '' }; }); // copies stand right below the first ones
export function sendTo(list, col, id = list[0]?.f, i = -1) { // cards into a column, one under the other
  const k = get(id); if (!free(k)) return; const c = layoutOf(rawOf(k)).cols.find((q) => q.i === col); if (!c) return; const set = new Set(list.map((o) => o.id)), rest = c.cards.filter((o) => !set.has(o.id)), [no, others] = roomIn(rest, i < 0 ? rest.length : Math.min(i, rest.length), list.length); return [...list.map((o, j) => ['=', o.id, { f: id, col, no: no[j], ...(o.g ? { g: '' } : {}) }]), ...others];
}
// The arrow keys: up and down in the column, left and right into the next one
function nudge(dx, dy, g) {
  const l = selected(); if (!l.length || !l.every(inKan) || new Set(l.map((o) => o.f)).size > 1) return false; if (!l.every(movable)) return true; const s = seat(l[0]); if (!s) return false; l.sort((p, q) => p.y - q.y); let steps;
  if (dx) { const open = s.L.cols.filter((c) => !c.shut), to = open[open.findIndex((c) => c.i === s.c.i) + Math.sign(dx)]; if (to) steps = sendTo(l, to.i, l[0].f, s.i); } else { const set = new Set(l.map((o) => o.id)), i = s.c.cards.filter((o) => !set.has(o.id) && byNo(o, B.sync.view.get(l[0].id)) < 0).length + Math.sign(dy); if (i >= 0) steps = sendTo(l, s.c.i, l[0].f, i); } if (steps) edit(steps, { gesture: g }); return true;
}
function colBtn(o) { // in the panel and the bar: which column
  if (!inKan(o)) return null; const s = seat(o); if (!s) return null; const b = S.btn(s.c.name || 'Column', 'small'); b.title = 'Column'; b.dataset.k = 'col'; b.onclick = () => S.menu(b, s.L.cols.map((c) => ({ text: c.name || 'Column', on: c.i === s.c.i, count: c.cards.length, run: () => { const l = selected().filter((x) => x.t === 'card' && x.f === o.f), steps = sendTo(l.some((x) => x.id === o.id) ? l : [get(o.id)], c.i, o.f); if (steps) edit(steps, { gesture: gesture() }); } })), { label: 'Move to a column' }); return b;
}
export function seatsNow(n) { // where n new cards go: into the column of what is selected
  const l = selected(), o = l[0], k = l.length !== 1 || !o ? null : o.t === 'kan' ? o : inKan(o) ? get(o.f) : null; if (!free(k)) return null; const c = o.t === 'kan' ? layoutOf(rawOf(k)).cols.find((q) => !q.shut) : seat(o)?.c; if (!c) return null;
  return roomIn(c.cards, c.cards.length, n)[0].map((no) => ({ f: k.id, col: c.i, no }));
}
export function dropNew(x, y) { // a new card is put down over a column
  const k = kanAt(x, y), c = k && layoutOf(rawOf(k)).cols.find((q) => !q.shut && x - k.x >= q.x && x - k.x <= q.x + q.w); if (!c) return false; const L = layoutOf(rawOf(k)), i = c.cards.findIndex((o) => { const p = L.at.get(o.id); return y - k.y < p.y + p.h / 2; }); return !!newIn(k.id, c.i, i);
}
const kanAt = (x, y) => layers().map(get).filter((o) => o?.t === 'kan' && !o.lk && !covered(o) && x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h).pop();

// ---- cards in the hand (tools.js, move): they leave their column, a mark shows where they would land
export function carry(ids) {
  const set = new Set(ids), all = ids.map(get).filter((o) => o.t !== 'line'), l = all.filter((o) => o.t === 'card' && !(o.f && set.has(o.f))); if (!l.length) return null; const lands = l.length === all.length, raw = new Map(l.map((o) => [o.id, B.sync.view.get(o.id)])); l.sort((p, q) => p.y - q.y || p.x - q.x); lifted = B.lift = new Set(l.map((o) => o.id)); ticks++;
  const end = () => { lifted = new Set(); B.lift = null; mark = null; ticks++; };
  return {
    over(x, y) {
      const k = lands && kanAt(x, y); let m = null;
      if (k) { const L = layoutOf(rawOf(k)), X = x - k.x, Y = y - k.y, c = L.cols.find((q) => X < q.x + q.w + GAP / 2) || L.cols[L.cols.length - 1]; if (c) { let i = c.cards.length; if (!c.shut) for (let j = 0, top = HEAD + TOP; j < c.cards.length; j++) { const h = L.at.get(c.cards[j].id).h; if (Y < top + h / 2) { i = j; break; } top += h + GAP; } m = { kan: k.id, col: c.i, i, h: l.reduce((n, o) => n + heightOf(o, (c.shut ? LEAST : c.w) - 2 * IN) + GAP, -GAP) }; } }
      if (m?.kan !== mark?.kan || m?.col !== mark?.col || m?.i !== mark?.i) { mark = m; ticks++; } return !!m;
    },
    drop() { const m = mark; end(); if (!m) return null; return sendTo(l.map((o) => get(o.id)).filter(Boolean), m.col, m.kan, m.i); },
    back(steps) { end(); return steps.map((s) => { const o = raw.get(s[1]); return o && inKan(o) ? ['=', s[1], { x: o.x, y: o.y, w: o.w, f: o.f }] : s; }); },
  };
}

export const landing = () => mark && { kan: mark.kan, col: mark.col, i: mark.i }; // for the tests
const writeKey = (e) => { if (e.key === 'Enter' || e.key === 'Tab') { finish(); return true; } return false; };
const save = (o, v) => { const tx = v.tx.replace(/\s+/g, ' ').trim(); if (!o.part) return [['=', o.id, { tx: tx.slice(0, LIMITS.title) }]]; const k = B.sync.view.get(o.id); return [['=', o.id, { cl: k.cl.map((c) => { if (c.i !== o.part) return c; const was = readCol(c), m = /^(.*?)\s*\/\s*(\d{1,3})$/.exec(tx); return column({ ...was, name: m ? m[1] : tx, limit: m ? +m[2] : was.limit }); }) }]]; }; // "Doing /3" sets the limit
export const newKan = (more = {}) => ({ t: 'kan', w: 960, h: 520, tx: '', cl: [['To do', 'gray'], ['Doing', 'blue'], ['Done', 'green']].map(([tx, c], i) => ({ i: 'col' + (i + 1), tx, c })), ...more });
const texts = (o) => [o.tx, ...o.cl.map((c) => readCol(c).name)].join('\n'), swap = (o, to) => { const tx = to(o.tx, LIMITS.title, false), cl = o.cl.map((c) => { const v = readCol(c), n = to(v.name, 100, false); return n === null ? c : column({ ...v, name: n }); }), p = { ...(tx === null ? {} : { tx }), ...(cl.some((c, i) => c !== o.cl[i]) ? { cl } : {}) }; return Object.keys(p).length ? [['=', o.id, p]] : []; };
Object.assign(KINDS.kan, { real, draw, at, twice, grab, hand, words: wordBox, max: 110, key: writeKey, save, texts, swap, rename, bar: (o) => [o.cl.length] });
Object.assign(KINDS.card, { column: colBtn, away: (o) => { if (!inKan(o) || lifted.has(o.id)) return false; const k = get(o.f); return !!k && (covered(k) || hides(k, o)); }, nudge, pin: (o) => (inKan(o) ? [o.x + o.w, o.y] : null), grips: (o) => (inKan(o) ? 0 : 6), beside: (o) => inKan(o) && !!below(o) });
