/* What can be done with things that are selected: copy beside, delete, group, lock, order, align, spread. */
import { canHold, isBox, lineEnds, over, settle, union } from './geo.js';
import { list as asList, paint as paintRun } from './rich.js';
import { listed, look1, makeList, part } from './text.js';
import { B, S, add, boxOf, canEdit, change, comments, covered, edit, frameAt, frames, gesture, get, isHost, layers, lowZ, movable, round, select, selected, topZ } from './core.js';
import { textSize } from './draw.js';
import { tallFor } from './thing-text.js';
import { FILLS, INKS, NOTE_COLORS, TYPES, cellId, empty, newId } from '../shared/schema.js';
import { fieldOf, kind } from './kinds.js';
import { cardFrom, wordsOf } from './kind-card.js';
import { inKan, seatsAfter } from './kind-kanban.js';
import { cellsOf } from './kind-table.js';
import { evenFor, hangs, home1, isNode, kin, loosened, mapIds } from './kind-mind.js';

export const inside = (id) => layers().filter((x) => get(x)?.f === id); // what a frame or a kanban carries
export const withInside = (ids) => { const s = new Set(ids); for (const id of s) { const k = kind(get(id) || {}); if (k.holds) for (const x of inside(id)) s.add(x); if (k.train) for (const x of k.train(id)) s.add(x); } return [...s]; }; // the set grows while it is gone through
const inOrder = (ids) => { const s = new Set(ids); return layers().filter((id) => s.has(id)); };

const shiftPt = (pt, dx, dy) => pt.map((v, i) => round(v + (i % 2 ? dy : dx)));
// New objects like these, with new names for everything they point at. A line whose partner is not among them gets a loose end; cells go with their table.
export function copies(list, dx = 0, dy = 0, find = get) {
  const cells = list.filter((o) => o.t === 'cell'); if (cells.length) list = list.filter((o) => o.t !== 'cell');
  const ids = new Map(list.map((o) => [o.id, newId()])), groups = new Map(), away = (p, at) => ({ ...p, ...(p.o && ids.has(p.o) ? { o: ids.get(p.o), x: round(p.x + dx), y: round(p.y + dy) } : { o: '', u: -1, v: -1, x: round(at.x + dx), y: round(at.y + dy) }) });
  const inner = cells.filter((c) => ids.has(c.o)).map(({ by, at, ...c }) => ({ ...c, o: ids.get(c.o), id: cellId(ids.get(c.o), c.r, c.c) }));
  return list.map((o) => {
    const { by, at, ...v } = o; v.id = ids.get(o.id); v.lk = 0; if (o.g) { if (!groups.has(o.g)) groups.set(o.g, newId()); v.g = groups.get(o.g); }
    if (o.f && ids.has(o.f)) v.f = ids.get(o.f); else { delete v.f; if (o.t !== 'node') { delete v.col; delete v.no; } } if (o.t === 'node') v.p = ids.get(o.p) || '';
    if (v.url?.[0] === '#' && ids.has(v.url.slice(1))) v.url = '#' + ids.get(v.url.slice(1)); if (v.pt) v.pt = shiftPt(v.pt, dx, dy);
    if (o.t === 'line') { const [a, e] = lineEnds(o, find); v.a = away(o.a, a); v.e = away(o.e, e); } else { v.x = round(o.x + dx); v.y = round(o.y + dy); } return v;
  }).concat(inner);
}
export function duplicate(ids = [...B.sel], dx = 24, dy = 24, g = gesture()) { const l = inOrder(withInside(ids)).map(get), out = add(l.every(inKan) ? seatsAfter(l, copies(l)) : kin(l, copies([...l, ...cellsOf(l)], dx, dy)), { gesture: g }); if (out.some(isNode)) { const s = new Set(out.map((o) => o.id)); select(out.filter((o) => !isNode(o) || !s.has(o.p)).map((o) => o.id)); } return out; }

export function remove(ids = [...B.sel], o = {}) {
  if (!canEdit()) return; const all = new Set(o.all ? withInside(ids) : ids), steps = []; for (const id of [...all]) if (get(id)?.t === 'kan') for (const x of inside(id)) all.add(x); for (const id of [...all]) for (const x of kind(get(id) || {}).train?.(id) || []) all.add(x); let held = 0;
  for (const id of [...all]) { const x = get(id); if (!x || x.lk) { all.delete(id); held++; } }
  for (const id of layers()) { const l = get(id); if (!l || l.t !== 'line' || all.has(id) || l.lk || !(all.has(l.a.o) || all.has(l.e.o))) continue; const [a, e] = lineEnds(l, get), p = {}; if (all.has(l.a.o)) p.a = { o: '', x: round(a.x), y: round(a.y), u: -1, v: -1 }; if (all.has(l.e.o)) p.e = { o: '', x: round(e.x), y: round(e.y), u: -1, v: -1 }; steps.push(['=', id, p]); }
  const upper = (f) => { for (let n = 0; f && all.has(f) && n < 8; n++) f = get(f)?.f || ''; return f || ''; }; // what lay in a deleted frame lies in the one around it now
  for (const id of all) if (get(id).t === 'frame') for (const x of inside(id)) if (!all.has(x) && !get(x).lk) steps.push(['=', x, { f: upper(id) }]);
  const cells = cellsOf([...all].map(get)); for (const id of all) steps.push(['-', id]); for (const c of cells) steps.push(['-', c.id]); if (held) S.toast(held === 1 ? 'A locked thing was not deleted' : 'Locked things were not deleted');
  edit(steps, { gesture: o.gesture || gesture() });
}

export const group = () => { const l = selected().filter((o) => movable(o) && !inKan(o) && !hangs(o)); if (l.length > 1) { const g = newId(); change(l.map((o) => o.id), { g }, { gesture: gesture() }); } };
export const ungroup = () => change([...B.sel], { g: '' }, { gesture: gesture() });
export function lock(n) { const steps = []; for (const o of new Set(selected().flatMap((q) => (inKan(q) ? get(q.f) : isNode(q) ? mapIds(q).map(get) : q)))) if (o.lk !== n && (isHost() || o.lk !== 2)) steps.push(['=', o.id, { lk: n }]); edit(steps, { gesture: gesture() }); }

// where: 'front' | 'back' | 'up' | 'down' (past the next thing that lies over or under it)
export function order(where, ids = [...B.sel]) {
  const l = inOrder(ids).filter((id) => movable(get(id))); if (!l.length) return; const n = l.length, set = new Set(l); let from, step;
  if (where === 'front') { from = topZ() + 1; step = 1; } else if (where === 'back') { from = lowZ() - n; step = 1; }
  else {
    const all = layers().map(get).filter((o) => o && !set.has(o.id)), box = union(l.map((id) => boxOf(get(id)))), z = where === 'up' ? get(l[n - 1]).z : get(l[0]).z, near = all.filter((o) => over(box, boxOf(o)) && (where === 'up' ? o.z > z : o.z < z));
    if (!near.length) return; const next = where === 'up' ? near[0].z : near[near.length - 1].z, rest = all.map((o) => o.z), far = where === 'up' ? Math.min(...rest.filter((v) => v > next), next + 2) : Math.max(...rest.filter((v) => v < next), next - 2);
    const a = Math.min(next, far), b = Math.max(next, far); step = (b - a) / (n + 1); from = a + step;
  }
  const steps = []; l.forEach((id, i) => steps.push(['=', id, { z: from + i * step }])); edit(steps, { gesture: gesture() });
}

// Grouped things count as one when things are lined up
function parts() { const by = new Map(); for (const o of selected()) { if (o.t === 'line' || !movable(o) || inKan(o) || hangs(o)) continue; const k = o.g || o.id; if (!by.has(k)) by.set(k, []); by.get(k).push(o); } return [...by.values()].map((l) => ({ l, b: union(l.map(boxOf)) })); }
function placing(list) { // [[part, x, y]] -> the steps
  const steps = [], ids = new Set(); for (const [p, x, y] of list) { const dx = x - p.b.x, dy = y - p.b.y; if (dx || dy) for (const o of p.l) { steps.push(['=', o.id, { x: round(o.x + dx), y: round(o.y + dy) }]); ids.add(o.id); if (o.t === 'frame' || isNode(o)) for (const c of withInside([o.id])) { const q = get(c); if (!ids.has(c) && !B.sel.has(c) && isBox(q) && movable(q)) { steps.push(['=', c, { x: round(q.x + dx), y: round(q.y + dy) }]); ids.add(c); } } } }
  for (const c of comments()) if (c.o && ids.has(c.o)) { const s = steps.find((q) => q[1] === c.o), o = get(c.o); steps.push(['=', c.id, { x: round(c.x + s[2].x - o.x), y: round(c.y + s[2].y - o.y) }]); }
  return steps;
}
const place = (list) => edit(placing(list), { gesture: gesture() });
export function align(how) {
  const l = parts(); if (l.length < 2) return; const u = union(l.map((p) => p.b));
  place(l.map((p) => [p, how === 'left' ? u.x : how === 'center' ? u.x + (u.w - p.b.w) / 2 : how === 'right' ? u.x + u.w - p.b.w : p.b.x, how === 'top' ? u.y : how === 'middle' ? u.y + (u.h - p.b.h) / 2 : how === 'bottom' ? u.y + u.h - p.b.h : p.b.y]));
}
export function spread(k) { // equal gaps; k: 'x' or 'y'
  const s = k === 'x' ? 'w' : 'h', l = parts().sort((p, q) => p.b[k] - q.b[k]); if (l.length < 3) return; const u = union(l.map((p) => p.b)), gap = (u[s] - l.reduce((n, p) => n + p.b[s], 0)) / (l.length - 1); let at = u[k];
  place(l.map((p) => { const v = at; at += p.b[s] + gap; return k === 'x' ? [p, v, p.b.y] : [p, p.b.x, v]; }));
}
// The selection in so many columns, every column as wide as its widest thing: {n: how many things, x, cols: how many it has now, to(cols) -> steps}. For the handle that is dragged sideways and for frames.
const read = (l) => { const u = union(l.map((p) => p.b)), H = Math.max(...l.map((p) => p.b.h)), row = (p) => Math.round((p.b.y - u.y) / (H * 0.6)); return [...l].sort((p, q) => row(p) - row(q) || p.b.x - q.b.x); };
const inCols = (l, cols, x0, y0, gap = 20) => { const W = [], out = []; l.forEach((p, i) => { W[i % cols] = Math.max(W[i % cols] || 0, p.b.w); }); let y = y0; for (let i = 0; i < l.length; i += cols) { const row = l.slice(i, i + cols); let x = x0; row.forEach((p, j) => { out.push([p, x, y]); x += W[j] + gap; }); y += Math.max(...row.map((p) => p.b.h)) + gap; } return out; };
export function reflow() { const l = parts(); if (l.length < 2 || l.length > 1000) return null; const r = read(l), u = union(l.map((p) => p.b)); let cols = 1; while (cols < r.length && Math.abs(r[cols].b.y - r[0].b.y) < r[0].b.h * 0.6) cols++; return { cols, n: r.length, wide: u.w / cols, to: (c) => placing(inCols(r, c, u.x, u.y)) }; }
export function gridIn(id, cols = 0) { // what lies in a frame, in rows; the frame gets as big as it has to be
  const f = get(id), had = [...B.sel], l = f ? inside(id).filter((x) => get(x)?.f === id) : []; B.sel.clear(); for (const x of l) B.sel.add(x); const p = parts(), r = p.length ? read(p) : [], steps = []; if (r.length) { const n = Math.min(r.length, cols || Math.max(1, Math.round(Math.sqrt((r.length * f.w) / f.h)))), at = inCols(r, n, f.x + 32, f.y + 32); steps.push(...placing(at)); const w = Math.max(...at.map(([p, x]) => x + p.b.w)) - f.x + 32, h = Math.max(...at.map(([p, , y]) => y + p.b.h)) - f.y + 32; if (w > f.w || h > f.h) steps.push(['=', id, f.ra ? { w: round(Math.max(f.w, w, h * f.ra)), h: round(Math.max(f.w, w, h * f.ra) / f.ra) } : { w: round(Math.max(f.w, w)), h: round(Math.max(f.h, h)) }]); }
  B.sel.clear(); for (const x of had) B.sel.add(x); if (steps.length) edit(steps, { gesture: gesture() });
}
export function reshape(ids, size) { // frames in another form, as wide as before; null: free
  const g = gesture(), ra = size ? Math.round((size[0] / size[1]) * 1000) / 1000 : 0, steps = ids.map((id) => ['=', id, ra ? (() => { const f = get(id), k = Math.max(1, 100 / f.w, (100 * ra) / f.w); return { w: round(f.w * k), h: round((f.w * k) / ra), ra }; })() : { ra: 0 }]); edit(steps, { gesture: g }); if (ra) for (const id of ids) edit(adopt(id), { gesture: g });
}
export function tidy() { // in rows and columns, in the order in which they are read
  const l = parts(); if (l.length < 2) return; const u = union(l.map((p) => p.b)), W = Math.max(...l.map((p) => p.b.w)), H = Math.max(...l.map((p) => p.b.h)), cols = Math.max(1, Math.min(l.length, Math.round(u.w / (W * 1.1)) || 1, Math.ceil(Math.sqrt(l.length) * 1.7)));
  const row = (p) => Math.round((p.b.y - u.y) / (H * 0.6)); l.sort((p, q) => row(p) - row(q) || p.b.x - q.b.x); place(l.map((p, i) => [p, u.x + (i % cols) * (W + 20), u.y + Math.floor(i / cols) * (H + 20)]));
}

export const TEXT_SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80, 96, 144, 200]; // the steps in the menu and for the keys
// New values for the look of what is selected (patch: values, or a function that gives them for each thing). Things that don't know a value are left out; text boxes get their new size.
export function fitText(o) { if (o.t !== 'text') { const h = tallFor(o); return kind(o).fit?.(o) || (h ? { h } : {}); } const s = textSize({ ...o, id: 'measure' }); return o.aw ? s : { h: s.h }; }
const BITS = { b: 1, i: 2, u: 4, xs: 8 }, SIZED = ['fs', 'b', 'i', 'ff', 'lh'];
function whole(x, p) { // what the whole text has now, no part of it keeps differently: {tx, rt} or nothing
  if (!x.rt?.length) return {}; let off = 0; for (const k in BITS) if (k in p) off |= BITS[k]; const c = (x.t === 'text' ? 'c' : 'tc') in p; return off || c ? { tx: x.tx, rt: paintRun(x.tx, x.rt, 0, x.tx.length, { off, ...(c ? { colour: '' } : {}) }) } : {};
}
const allowed = (x, k, v) => { if (typeof v !== 'string' || v[0] === '#') return true; if (k === 'c') return (kind(x).paper ? NOTE_COLORS : INKS).includes(v); if (k === 'tc') return INKS.includes(v); return !['fl', 'st', 'bg', 'bc'].includes(k) || FILLS.includes(v); };
export function style(patch, o = { gesture: gesture() }) {
  change([...B.sel], (x) => {
    const want = typeof patch === 'function' ? patch(x) : patch, p = {}; if (!want) return null; for (const k in want) if (kind(x).style.includes(k) && !(k === 'fs' && !want.fs && x.t === 'text') && allowed(x, k, want[k])) p[fieldOf(k)] = want[k]; if (!Object.keys(p).length) return null;
    Object.assign(p, whole(x, p)); return x.t !== 'line' && SIZED.some((k) => k in p) ? settle(x, { ...p, ...fitText({ ...x, ...p }) }) : p;
  }, o);
}
export function nudge(dx, dy, g) { if (kind(selected()[0] || {}).nudge?.(dx, dy, g)) return; const ids = withInside([...B.sel]), steps = [...evenFor(ids), ...moveSteps(ids, dx, dy)]; edit(steps, { gesture: g }); }
// Lines with bends that aren't among them, but whose two ends hold on to things that are: their bends move along
export const carried = (ids) => { const s = new Set(ids), out = []; for (const o of B.sync.view.values()) if (o.t === 'line' && o.pt && !s.has(o.id) && s.has(o.a.o) && s.has(o.e.o)) out.push(o.id); return out; };
// Moving: what goes along, and its new values
export function moveSteps(ids, dx, dy, look = get, more = carried(ids)) {
  const set = new Set(ids), steps = [], hold = (p) => p.o && canHold(get(p.o));
  for (const id of ids) {
    const o = look(id); if (!o || !movable(o)) continue; if (inKan(o)) { if (!set.has(o.f)) steps.push(['=', id, { x: round(o.x + dx), y: round(o.y + dy), w: round(o.w), f: '' }]); continue; } if (o.t !== 'line') { steps.push(['=', id, { x: round(o.x + dx), y: round(o.y + dy), ...(isNode(o) && loosened(id, set) ? { fr: 1 } : {}) }]); continue; } // a card leaves its column; when the whole kanban moves, it goes along by itself
    const p = {}, a = hold(o.a), e = hold(o.e); if (!a) p.a = { ...o.a, x: round(o.a.x + dx), y: round(o.a.y + dy) }; if (!e) p.e = { ...o.e, x: round(o.e.x + dx), y: round(o.e.y + dy) }; if (o.pt && (!a || set.has(o.a.o)) && (!e || set.has(o.e.o))) p.pt = shiftPt(o.pt, dx, dy); if (p.a || p.e || p.pt) steps.push(['=', id, p]);
  }
  for (const id of more) { const o = look(id); if (o?.pt) steps.push(['=', id, { pt: shiftPt(o.pt, dx, dy) }]); }
  for (const c of comments()) if (c.o && set.has(c.o) && !get(c.o)?.lk) { const q = look(c.id) || c; steps.push(['=', c.id, { x: round(q.x + dx), y: round(q.y + dy) }]); }
  return steps;
}
// After a move or a new size: which frame each thing lies in now
export function reframe(ids) {
  const fr = frames(), set = new Set(ids), steps = []; let z = null; for (const id of ids) { const o = get(id); if (!o || !movable(o) || (o.f && set.has(o.f)) || inKan(o)) continue; const f = frameAt(home1(o), fr); if (f === (o.f || '')) continue; steps.push(['=', id, { f }]); if (o.t !== 'frame' || !f || get(f).z < o.z) continue; z ??= topZ(); for (const q of fr) if (q.id === id || within(q, id)) { const p = { z: ++z }, had = steps.find((s) => s[1] === q.id); if (had) Object.assign(had[2], p); else steps.push(['=', q.id, p]); } } return steps; // a frame lies over the one it lies in
}
const within = (o, id) => { for (let n = 0, f = o.f; f && n < 8; n++) { if (f === id) return true; f = get(f)?.f; } return false; };
export function adopt(id) { // a new or resized frame takes what lies in it and lets go of what does not
  const fr = frames(), me = get(id), steps = [], mine = []; for (const x of layers()) { const o = get(x); if (!o || x === id || !movable(o) || inKan(o) || (o.t === 'frame' && within(me, x))) continue; const f = frameAt(home1(o), fr); if (f !== (o.f || '') && (f === id || o.f === id)) { steps.push(['=', x, { f }]); if (o.t === 'frame' && f === id) mine.push(o.z); } }
  if (me && mine.some((z) => z <= me.z)) { const z = Math.min(...mine), low = fr.filter((q) => q.z < z && q.id !== id).pop(); steps.push(['=', id, { z: low ? (low.z + z) / 2 : z - 1 }]); } return steps;
}
// Ctrl+Shift+Down and Up: into the frame that lies nearest, and out of the one it lies in
export function toFrame(out) {
  const l = selected().filter((o) => movable(o) && o.t !== 'line' && !inKan(o)); if (!l.length) return false; const ids = l.map((o) => o.id), b = union(l.map(boxOf)), here = get(l[0].f || ''), far = (f) => Math.hypot(Math.max(f.x - b.x - b.w, b.x - f.x - f.w, 0), Math.max(f.y - b.y - b.h, b.y - f.y - f.h, 0));
  const f = out ? here : frames().filter((q) => !q.hd && !ids.includes(q.id) && !ids.some((id) => within(q, id)) && !l.every((o) => o.f === q.id) && b.w <= q.w && b.h <= q.h).sort((p, q) => far(p) - far(q) || p.w * p.h - q.w * q.h)[0]; if (!f || f.t !== 'frame') return false;
  const g = gesture(), to = (at, size, from, room) => (size + 32 > room ? from + (room - size) / 2 : Math.min(Math.max(at, from + 16), from + room - size - 16)) - at; nudge(out ? f.x + f.w + 24 - b.x : to(b.x, b.w, f.x, f.w), out ? 0 : to(b.y, b.h, f.y, f.h), g);
  const r = reframe(ids); edit(r, { gesture: g }); return true;
}
let brush = null; // the look that was copied: {c, fl, ...} and the kind it came from
export const hasStyle = () => !!brush;
export function copyStyle() { const o = selected()[0]; if (!o) return; brush = {}; for (const k of kind(o).style) if (k !== 'k') brush[k] = o[fieldOf(k)] ?? empty(o.t, fieldOf(k)); }
export function pasteStyle() { if (brush) style(brush); }
export const selectAll = () => select(layers().filter((id) => !get(id).lk && !covered(get(id))));
// Another kind for notes, texts and shapes: words, place and lines stay
export function turnInto(t, k) {
  const g = gesture(), steps = [], now = [];
  for (const o of selected()) {
    if (!movable(o) || !['note', 'text', 'shape', 'card'].includes(o.t) || (o.t === t && !k)) continue; if (o.t === t) { steps.push(['=', o.id, { k }]); now.push(o.id); continue; }
    const { x, y, w, h, z, f, g: grp, tx, al = 'l', b = 0, i = 0 } = o, id = newId(), v = { id, t, x, y, w, h, z, f: inKan(o) ? get(f).f : f, g: grp, tx, b, i }; for (const k of ['rt', 'u', 'xs', 'ff', 'lh', 'url', ...(t === 'text' ? [] : ['va'])]) if (o[k]) v[k] = o[k]; if (o.rot && t !== 'note' && t !== 'card') v.rot = o.rot;
    if (o.t === 'card') { v.tx = wordsOf(o); if (o.tg && t === 'note') v.tg = o.tg; } if (t === 'card') { for (const k of ['b', 'i', 'rt', 'u', 'xs', 'ff', 'lh', 'va']) delete v[k]; Object.assign(v, cardFrom(o)); } else if (t === 'note') { v.w = v.h = Math.max(w, h, 60); v.c = o.t === 'card' ? o.c : NOTE_COLORS.includes(o.fl) ? o.fl : B.style.note; if (o.t === 'card') v.w = v.h = 200; if (o.t === 'text') v.w = v.h = Math.max(200, Math.min(400, w)); } else if (t === 'shape') Object.assign(v, { k: k || B.style.kind, fl: o.t === 'note' && INKS.includes(o.c) ? 'soft' + o.c : 'none', st: 'auto', fs: 14 }); else Object.assign(v, { fs: 14, c: 'auto', al, aw: 0 }, { h: textSize({ ...v, t: 'text', fs: 14, al, aw: 0, id: 'measure' }).h });
    if (v.fl && !FILLS.includes(v.fl)) v.fl = 'none'; steps.push(['+', v]); now.push(id);
    for (const l of layers().map(get)) if (l?.t === 'line' && !l.lk && (l.a.o === o.id || l.e.o === o.id)) { const had = steps.find((s) => s[0] === '=' && s[1] === l.id), p = had ? had[2] : {}; if (l.a.o === o.id) p.a = { ...l.a, o: id }; if (l.e.o === o.id) p.e = { ...l.e, o: id }; if (!had) steps.push(['=', l.id, p]); }
    for (const c of comments()) if (c.o === o.id) steps.push(['=', c.id, { o: id }]); steps.push(['-', o.id]);
  }
  if (edit(steps, { gesture: g })) select(now);
}
export const turnRound = () => change([...B.sel], (o) => (o.t === 'line' ? { ha: o.he, he: o.ha } : null), { gesture: gesture() }); // its two ends change places
export const unlockAll = () => { const steps = layers().map(get).filter((o) => o?.lk === 1 || (o?.lk && isHost())).map((o) => ['=', o.id, { lk: 0 }]); edit(steps, { gesture: gesture() }); };
export function onward(back) { // the next thing in reading order
  const l = layers().map(get).filter((o) => o && !o.lk && o.t !== 'line').map((o) => ({ id: o.id, b: boxOf(o) })).sort((p, q) => (Math.abs(p.b.y - q.b.y) > Math.min(p.b.h, q.b.h) * 0.5 ? p.b.y - q.b.y : p.b.x - q.b.x)); if (!l.length) return null;
  const i = l.findIndex((p) => B.sel.has(p.id)), n = l[(i < 0 ? (back ? l.length - 1 : 0) : i + (back ? -1 : 1) + l.length) % l.length]; select([n.id]); return n.b;
}
export function toward(dx, dy) { // the nearest thing on that side
  const o = selected()[0]; if (!o) return null; const b = boxOf(o), cx = b.x + b.w / 2, cy = b.y + b.h / 2; let best = null, far = Infinity;
  for (const id of layers()) { const q = get(id); if (!q || q.lk || q.id === o.id || q.t === 'line') continue; const c = boxOf(q), x = c.x + c.w / 2 - cx, y = c.y + c.h / 2 - cy, along = x * dx + y * dy, off = Math.abs(x * dy) + Math.abs(y * dx); if (along <= 0 || off > along * 2) continue; const d = along + off * 2; if (d < far) { far = d; best = q; } }
  if (best) select([best.id]); return best && boxOf(best);
}

// Looks of all words of what is selected, or of the part somebody is writing: {on, off, link, colour, marker} or {list: a mark}
export function words(what, g = gesture()) {
  if (part()) { if (what.list) makeList(what.list); else look1(what); return; }
  change([...B.sel], (o) => { if (!('rt' in TYPES[o.t].more) || !o.tx) return null; let p; if (what.list) { const r = asList(o.tx, 0, o.tx.length, what.list), v = listed(o.tx, o.rt || [], r); p = { tx: v.tx, rt: v.rt }; if (o.t !== 'text' && o.al === 'c') p.al = 'l'; } else p = { tx: o.tx, rt: paintRun(o.tx, o.rt, 0, o.tx.length, what) }; return o.t === 'text' || kind(o).fit ? settle(o, { ...p, ...fitText({ ...o, ...p }) }) : p; }, { gesture: g });
}
// ---- stacks: notes one on the other, and spread out again
export function pile() { // the first one read lies on top
  const l = selected().filter((o) => o.t === 'note' && movable(o)); if (l.length < 2) return; const s = [...l].sort((p, q) => (Math.abs(p.y - q.y) > p.h * 0.5 ? p.y - q.y : p.x - q.x)), top = s[0], z = topZ(), g = gesture(), steps = []; s.forEach((o, i) => { const k = Math.min(i, 6) * top.h * 0.025; steps.push(['=', o.id, { x: round(top.x + k), y: round(top.y + k), z: z + s.length - i }]); }); const more = new Map(); edit(steps, { gesture: g }); for (const r of reframe(l.map((o) => o.id))) more.set(r[1], r); if (more.size) edit([...more.values()], { gesture: g });
}
export const piled = () => { const l = selected().filter((o) => o.t === 'note'); return l.length > 1 && l.length === B.sel.size && l.every((o) => Math.abs(o.x - l[0].x) < l[0].w * 0.3 && Math.abs(o.y - l[0].y) < l[0].h * 0.3); };
export function unpile() { // side by side, about as wide as high, without covering what lies near
  const l = inOrder(selected().filter((o) => o.t === 'note' && movable(o)).map((o) => o.id)).map(get).reverse(); if (l.length < 2) return; const W = Math.max(...l.map((o) => o.w)), H = Math.max(...l.map((o) => o.h)), n = Math.ceil(Math.sqrt((l.length * H) / W)), x0 = Math.min(...l.map((o) => o.x)), y0 = Math.min(...l.map((o) => o.y)), g = gesture();
  edit(l.map((o, i) => ['=', o.id, { x: round(x0 + (i % n) * W * 1.1), y: round(y0 + Math.floor(i / n) * H * 1.1) }]), { gesture: g }); const r = reframe(l.map((o) => o.id)); if (r.length) edit(r, { gesture: g });
}
// ---- what more things can have: only where the kind knows the field
export const has = (o, k) => { try { return empty(o.t, k) !== undefined; } catch { return false; } };
export const give = (patch, only = () => true, g = gesture()) => change([...B.sel], (o) => { if (!only(o)) return null; const p = {}; for (const k in patch) if (has(o, k)) p[k] = patch[k]; return Object.keys(p).length ? p : null; }, { gesture: g });
