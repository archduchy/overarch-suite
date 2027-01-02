/* The hand on the board: mouse, touch and pen, and what each tool does with them. */
import { color, drawObject, look } from './draw.js';
import { inked } from './thing-look.js';
import { around, canHold, edgeOf, linePath, local, nearest, settle, sides, snap, spin, union, world } from './geo.js';
import { newId } from '../shared/schema.js';
import { bend, bends, captionAt, trace } from './thing-line.js';
import { guess, inLoop, penOf, pointsOf, rub, scribble, share } from './thing-ink.js';
import { linkPin, openLink } from './thing-link.js';
import { within } from './thing-places.js';
import { ringOf, sizeOf } from './thing-size.js';
import { flatEnds, outlined } from './thing-outline.js';
import { textAt } from './thing-text.js';
import { gripsOf, kind } from './kinds.js';
import { $, B, add, change, covered, nav, boxOf, canEdit, canTalk, edit, frameAt, frames, gesture, get, inView, mates, movable, on, round, saveStyle, say, select, selected, shift, toBoard, toScreen, unshift, viewBox } from './core.js';
import { cursors, env, inBox, label, overlays, paint, pan, ring, showBox, stage, stopGlide, thingAt, zoomAt } from './view.js';
import { adopt, carried, duplicate, fitText, moveSteps, reflow, reframe, remove, withInside } from './acts.js';
import { foldPin, liftNodes, startMap } from './kind-mind.js';
import { carry, dropNew, inKan, newKan } from './kind-kanban.js';
import { beside, canWrite, finish, newText, nextTo, write } from './text.js';

// One table of tools (their work is at the bottom of this file). key: its letter; need: the right it takes; stays: the tool stays in the hand
// after use; cursor: over the board; start(e, x, y, sx, sy): a press, gives {move, up, tap, cancel, ...}
export const TOOLS = {};
export const mayUse = (t) => ({ edit: canEdit, comment: canTalk })[TOOLS[t].need]?.() ?? true;
export function setTool(t, keep) { // keep: what is selected stays selected. B.stay: the tool stays in the hand until Escape or Select (thing-quick.js)
  if (!mayUse(t)) t = 'select'; if (t === 'select') B.stay = false; if (B.editing) finish(); stop(true); if (t === 'pen' && B.tool !== 'pen' && !keep) drawn = []; B.tool = t; if (t !== 'select' && !keep) select([]); say('tool'); cursor(); paint(false); }

export const toolList = () => { const off = B.style.off || [], own = (B.style.order || []).filter((t) => TOOLS[t]); return [...own, ...Object.keys(TOOLS).filter((t) => !own.includes(t))].filter((t) => !TOOLS[t].hidden && (t === 'select' || !off.includes(t))); }; // the tools in the bar, in the order this person gave them
const GROUPS = [['select', 'hand'], ['note', 'text', 'shape', 'line'], ['pen', 'marker', 'eraser'], ['card', 'tab', 'kan', 'node'], ['frame', 'comment']]; export const groupOf = (t) => GROUPS.findIndex((g) => g.includes(t)); // thin lines stand between them
let drawn = []; export const lastDrawn = () => drawn.filter((id) => get(id)); // what the pen drew since it was taken up
let act = null, lastE = null, space = false, ghost = null, tag = null, lines = [], gaps = [], hover = null, target = null; // ghost: a thing that is just being drawn; lines: where a move snaps to
export const hands = new Map(); // pointers that are down
export const busy = () => !!act;
const at = (e) => [e.clientX - B.size.left, e.clientY - B.size.top];
export function stop(cancel) { letGo(); const x = act; act = null; ghost = tag = null; lines = []; gaps = []; target = null; B.dragging = false; if (x) { if (cancel) x.cancel?.(); say('drag'); } paint(); }

// Sends while the hand moves: calmly, and the slower the more things move (the host lets a guest do 3000 steps a second)
const letGo = () => { if (B.hand) { B.hand = null; say('hand'); } };
export class Flow {
  constructor(ids) { if (ids?.length) { B.hand = ids; say('hand'); } this.g = gesture(); this.last = performance.now(); } // ids: what is in the hand now; nobody else can take it meanwhile
  push(steps) { const t = performance.now(); if (!steps.length || t - this.last < Math.max(70, steps.length * 0.8)) return; this.last = t; this.sent = true; edit(steps, { gesture: this.g }); }
  end(steps) { edit(steps, { gesture: this.g }); }
  back(steps) { if (!this.sent) return; B.sync.edit(steps, { undo: false }); const u = B.sync.undos; if (u[u.length - 1]?.gesture === this.g) u.pop(); }
}

// ---- moving what is selected
const GRID = 24, toGrid = (v) => (B.set.gridsnap ? Math.round(v / GRID) * GRID : v);
const others = (ids) => { const set = new Set(ids), out = [], v = viewBox(); for (const id of within(v.x, v.y, v.w, v.h, { small: 4 / B.cam.z })) { if (set.has(id)) continue; const o = get(id); if (!o || o.t === 'line' || o.t === 'pen' || inKan(o)) continue; const b = boxOf(o); if (inView(b)) out.push(b); if (out.length > 400) break; } return out; };
export function move(e, x0, y0) {
  const ids = withInside([...B.sel]).filter((id) => movable(get(id))); if (!ids.length) return null;
  const more = carried(ids), was = new Map(); for (const id of [...ids, ...more]) was.set(id, get(id)); for (const o of B.sync.view.values()) if (o.t === 'cmt' && o.o) was.set(o.id, o);
  const look = (id) => was.get(id), solid = ids.map(look).filter((o) => o.t !== 'line'), box = union((solid.length ? solid : ids.map(look)).map(boxOf)), near = others(ids), flow = new Flow([...ids, ...more]), lift = carry(ids) || liftNodes(ids, x0, y0), also = () => lift?.even?.() || []; let dx = 0, dy = 0;
  return { edge: true, move(e, x, y) {
    dx = x - x0; dy = y - y0; if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } lines = []; gaps = []; const land = lift?.over(x, y, e);
    if (!land && B.set.snap && !e.ctrlKey && !e.metaKey) { const s = snap({ ...box, x: box.x + dx, y: box.y + dy }, near, 6 / B.cam.z); if (!(e.shiftKey && !dx)) dx += s.dx; if (!(e.shiftKey && !dy)) dy += s.dy; lines = s.lines; gaps = s.gaps; }
    if (!land && B.set.gridsnap && !e.ctrlKey && !e.metaKey && !lines.length && !gaps.length) { if (!(e.shiftKey && !dx)) dx = Math.round((box.x + dx) / GRID) * GRID - box.x; if (!(e.shiftKey && !dy)) dy = Math.round((box.y + dy) / GRID) * GRID - box.y; }
    const steps = moveSteps(ids, dx, dy, look, more); for (const s of steps) shift(s[1], s[2]); flow.push([...also(), ...steps]); paint();
  }, up() { const steps = moveSteps(ids, dx, dy, look, more); for (const s of steps) shift(s[1], s[2]); const fr = new Map((lift?.drop() || reframe(ids)).map((s) => [s[1], s[2]])); for (const s of steps) if (fr.has(s[1])) { s[2] = { ...s[2], ...fr.get(s[1]) }; fr.delete(s[1]); } const more1 = also(); unshift(); flow.end([...more1, ...steps, ...[...fr].map(([id, p]) => ['=', id, p])]); },
  cancel() { unshift(); const s = moveSteps(ids, 0, 0, look, more); flow.back(lift ? lift.back(s) : s); } };
}

// ---- a new size: h is the grip, 0 / 0.5 / 1 across and down
const ratio = (l) => l.length > 1 || !!kind(l[0]).ratio || !!l[0].ra;
const far1 = (o) => (kind(o).dots > 1 ? kind(o).dots : 22); // how far off its dots lie
const nodeNear = (x, y, not) => { const m = 8 / B.cam.z; return within(x - m, y - m, 2 * m, 2 * m).some((id) => { const q = id !== not && get(id); return q && q.t === 'node' && x > q.x - m && x < q.x + q.w + m && y > q.y - m && y < q.y + q.h + m; }); };
const dotsOf = (o) => (movable(o) && !B.crop && kind(o).dots && !inKan(o) && Math.min(o.w, o.h) * B.cam.z > 30 ? sides(o).map((p) => ({ ...p, sx: p.x + (p.dx * far1(o)) / B.cam.z, sy: p.y + (p.dy * far1(o)) / B.cam.z })).filter((d) => o.t !== 'node' || !nodeNear(d.sx, d.sy, o.id)) : []); // in a mind map the next thought is often that near: it stays free to press
// pull one for a line, click one for the next thing
const past = (p, head, end) => { const n = p.length, [i, j] = end ? [n - 2, n - 1] : [0, 1], x = p[i], y = p[j]; if (!head) return [x, y]; let q = end ? n - 4 : 2; while (q > 0 && q < n - 2 && Math.hypot(p[q] - x, p[q + 1] - y) < 0.5) q += end ? -2 : 2; const d = Math.hypot(x - p[q], y - p[q + 1]) || 1, off = 12 / B.cam.z; return [x + ((x - p[q]) / d) * off, y + ((y - p[q + 1]) / d) * off]; }; // the handle of an end lies just past its head, so that both can be seen
export function selBox() {
  const l = selected(); if (!l.length) return null; const free = canEdit() && !B.crop && l.every(movable), z = B.cam.z;
  if (l.length === 1 && l[0].t === 'line') { const p = linePath(l[0], get); return { l, line: p, box: boxOf(l[0]), free, grips: free ? [...bends(l[0], get, z).map((h) => [h, h.x, h.y]), ['a', ...past(p.pts, l[0].ha, false)], ['e', ...past(p.pts, l[0].he, true)]] : [] }; }
  const box = union(l.map(boxOf)), c = [[0, 0], [1, 0], [1, 1], [0, 1]], s = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], one = l.length === 1 ? kind(l[0]) : null; let g = l.every((o) => o.t === 'line') ? [] : one ? { 8: [...c, ...s], 6: [...c, s[1], s[3]], 4: c, 0: [] }[gripsOf(l[0])] : c;
  const o = l.length === 1 ? l[0] : null, raw = o || box, small = Math.min(raw.w, raw.h) * z < 34, put = (x, y) => (o ? world(o, x, y) : [x, y]); if (small) g = g.filter(([u, v]) => u === 1 && v === 1);
  return { l, box, raw, free, grips: free ? g.map((h) => [h, ...put(raw.x + h[0] * raw.w, raw.y + h[1] * raw.h)]) : [], turn: free && g.length && l.every((q) => kind(q).spin || (!o && q.t === 'line')) ? put(raw.x - 16 / z, raw.y + raw.h + 16 / z) : null, flow: free && !o && l.length <= 300 && l.some((q) => q.t !== 'line') ? [box.x + box.w + 18 / z, box.y - 18 / z] : null, dots: o ? dotsOf(o) : [] };
}
// The handle at the top right of several things: pulled sideways it puts them into more or fewer columns
function reflowing(x0) {
  const R = reflow(); if (!R) return null; const flow = new Flow([...B.sel]); let n = R.cols, any = false; return { move(e, x) { const c = Math.max(1, Math.min(R.n, Math.round(R.cols + (x - x0) / R.wide))); if (c !== n || !any) { any = true; n = c; unshift(); for (const s of R.to(c)) shift(s[1], s[2]); } const b = union(selected().map(boxOf)); tag = [b.x + b.w / 2, b.y + b.h, `${n} ${n === 1 ? 'column' : 'columns'}`]; paint(); }, up() { unshift(); if (any) flow.end(R.to(n)); }, cancel() { unshift(); } };
}
function size(h, b) {
  const list = b.l, ids = list.map((o) => o.id), was = new Map(list.map((o) => [o.id, o])), box = b.raw, one = list.length === 1 ? list[0] : null, askew = one?.rot, near = askew ? [] : others(ids), flow = new Flow(ids), corner = h[0] !== 0.5 && h[1] !== 0.5, px = box.x + h[0] * box.w, py = box.y + h[1] * box.h; let steps = [];
  const calc = (e, x, y) => {
    const fix = corner && ratio(list) !== e.shiftKey, mid = e.altKey ? 2 : 1; lines = []; if (askew) [x, y] = local(one, x, y);
    if (B.set.snap && !e.ctrlKey && !fix && !askew) { const s = snap({ x, y, w: 0, h: 0 }, near, 6 / B.cam.z); if (h[0] !== 0.5) x += s.dx; if (h[1] !== 0.5) y += s.dy; lines = s.lines.filter((q) => (q[0] === q[2] ? h[0] !== 0.5 : h[1] !== 0.5)); }
    let w = Math.max(4, box.w + (h[0] === 1 ? x - px : h[0] === 0 ? px - x : 0) * mid), v = Math.max(4, box.h + (h[1] === 1 ? y - py : h[1] === 0 ? py - y : 0) * mid);
    if (fix) { const s = Math.max(w / box.w, v / box.h, 4 / Math.min(box.w, box.h)); w = box.w * s; v = box.h * s; } else if (one?.ra && !corner) { if (h[0] !== 0.5) v = w / one.ra; else w = v * one.ra; }
    const low = Math.max(1, ...list.map((o) => (o.t !== 'frame' ? 1 : Math.max(Math.min(100, o.w) / (one ? w : (o.w * w) / box.w), Math.min(100, o.h) / (one ? v : (o.h * v) / box.h))))); if (low > 1) { if (fix || one?.ra || !one) { w *= low; v *= low; } else { w = Math.max(Math.min(100, one.w), w); v = Math.max(Math.min(100, one.h), v); } } // no frame smaller than 100
    const kx = w / box.w, ky = v / box.h;
    const nx = mid === 2 ? box.x + (box.w - w) / 2 : h[0] === 0 ? box.x + box.w - w : box.x, ny = mid === 2 ? box.y + (box.h - v) / 2 : h[1] === 0 ? box.y + box.h - v : box.y;
    steps = []; const X = (q) => round(nx + (q - box.x) * kx), Y = (q) => round(ny + (q - box.y) * ky);
    for (const o of list) {
      if (o.t === 'line') { const p = {}; if (!canHold(get(o.a.o))) p.a = { ...o.a, x: X(o.a.x), y: Y(o.a.y) }; if (!canHold(get(o.e.o))) p.e = { ...o.e, x: X(o.e.x), y: Y(o.e.y) }; if (o.pt) p.pt = o.pt.map((q, i) => (i % 2 ? Y(q) : X(q))); if (p.a || p.e || p.pt) steps.push(['=', o.id, p]); continue; }
      if (o.rot && !one) { const s = Math.sqrt(kx * ky), W = Math.max(1, round(o.w * s)), H = Math.max(1, round(o.h * s)), p = { x: round(X(o.x + o.w / 2) - W / 2), y: round(Y(o.y + o.h / 2) - H / 2), w: W, h: H }; if (o.t === 'text') Object.assign(p, { fs: Math.max(4, Math.min(2000, round(o.fs * s))) }, o.aw ? {} : null); steps.push(['=', o.id, p]); continue; } // turned things keep their form
      const p = { x: X(o.x), y: Y(o.y), w: Math.max(1, round(o.w * kx)), h: Math.max(1, round(o.h * ky)) };
      if (o.t === 'text') { if (corner) { p.fs = Math.max(4, Math.min(2000, round(o.fs * kx))); Object.assign(p, fitText({ ...o, ...p })); if (h[0] === 0 && list.length === 1) p.x = round(o.x + o.w - p.w); } else { p.aw = 0; p.w = Math.max(20, p.w); Object.assign(p, fitText({ ...o, ...p })); p.y = o.y; } } else if (list.length > 1 && o.fs && fix) p.fs = Math.max(4, Math.min(2000, round(o.fs * kx)));
      steps.push(['=', o.id, kind(o).size ? kind(o).size(o, p, h) : one ? settle(o, p) : p]);
    }
    const p = one && steps[0]?.[2], q = p && p.w ? around({ ...one, ...p }) : { x: nx, y: ny, w, h: v }; tag = [q.x + q.w / 2, q.y + q.h, `${Math.round(p?.w ?? w)} × ${Math.round(p?.h ?? v)}`];
  };
  return { move(e, x, y) { calc(e, x, y); for (const s of steps) shift(s[1], s[2]); flow.push(steps); paint(); }, up() { const fr = [...(list.length === 1 && list[0].t === 'frame' ? adopt(ids[0]) : reframe(ids))]; unshift(); if (list.length === 1 && list[0].t === 'note' && steps[0]) { B.style.size = Math.max(20, Math.min(4000, Math.round(steps[0][2].h))); saveStyle(); } flow.end([...steps, ...fr]); }, cancel() { unshift(); flow.back(steps.map((s) => ['=', s[1], Object.fromEntries(Object.keys(s[2]).map((k) => [k, was.get(s[1])[k] ?? 0]))])); } };
}

// ---- turning: around the middle of the selection, with Shift in steps of 15 degrees
function spinning(b, x0, y0) {
  const l = b.l, ids = l.map((o) => o.id), r = b.raw, cx = r.x + r.w / 2, cy = r.y + r.h / 2, base = l.length === 1 ? l[0].rot || 0 : 0, a0 = Math.atan2(y0 - cy, x0 - cx), flow = new Flow(ids); let steps = [];
  const to = (d) => l.map((o) => {
    if (o.t === 'line') { const p = {}, go = (q) => { const [x, y] = spin(q.x, q.y, cx, cy, d); return { ...q, x: round(x), y: round(y) }; }; if (!canHold(get(o.a.o))) p.a = go(o.a); if (!canHold(get(o.e.o))) p.e = go(o.e); if (o.pt) { p.pt = []; for (let i = 0; i < o.pt.length; i += 2) p.pt.push(...spin(o.pt[i], o.pt[i + 1], cx, cy, d).map(round)); } return ['=', o.id, p]; }
    const p = { rot: Math.round(((((o.rot || 0) + d) % 360) + 360) * 10) / 10 % 360 }; if (l.length > 1) { const [x, y] = spin(o.x + o.w / 2, o.y + o.h / 2, cx, cy, d); p.x = round(x - o.w / 2); p.y = round(y - o.h / 2); } return ['=', o.id, p];
  }).filter((s) => Object.keys(s[2]).length);
  return { turns: true, move(e, x, y) {
    let v = base + ((Math.atan2(y - cy, x - cx) - a0) * 180) / Math.PI; if (e.shiftKey) v = Math.round(v / 15) * 15; else if (!e.ctrlKey) { const q = Math.round(v / 90) * 90; if (Math.abs(v - q) < 2.5) v = q; } v = Math.round(v);
    steps = to(v - base); for (const s of steps) shift(s[1], s[2]); tag = [cx, cy, (((v % 360) + 360) % 360) + '°', true]; flow.push(steps); paint();
  }, up() { const fr = reframe(ids); unshift(); flow.end([...steps, ...fr]); }, cancel() { unshift(); flow.back(to(0)); } };
}

// ---- lines: what an end holds on to here
function grip(x, y, not, loose = false) {
  if (loose) return { p: { o: '', x: round(x), y: round(y), u: -1, v: -1 }, o: null };
  const m = 16 / B.cam.z, o = thingAt(x, y, { near: 14, only: (q) => canHold(q) && q.id !== not }); if (!o || (o.t === 'frame' && !sides(o).some((p) => Math.hypot(p.x - x, p.y - y) < m))) return { p: { o: '', x: round(x), y: round(y), u: -1, v: -1 }, o: null };
  const s = sides(o).find((p) => Math.hypot(p.x - x, p.y - y) < m); return { o, side: s, p: { o: o.id, x: round(x), y: round(y), u: s ? s.u : -1, v: s ? s.v : -1 } };
}
function newLine(start, not, click, dir) {
  const o = { id: 'ghost', t: 'line', ...B.style.line, z: 0, tx: '', fs: 14, a: start, e: start }; let moved = false; const G = gesture();
  return { edge: true, move(e, x, y) { let g = grip(x, y, not, e.ctrlKey || e.metaKey); if (g.o && g.o.id === start.o) g = { p: { o: '', x: round(x), y: round(y), u: -1, v: -1 }, o: null }; if (e.shiftKey && !g.o) { const [ax, ay] = [start.x, start.y], a = Math.round(Math.atan2(y - ay, x - ax) / (Math.PI / 4)) * (Math.PI / 4), d = Math.hypot(x - ax, y - ay); g.p.x = round(ax + d * Math.cos(a)); g.p.y = round(ay + d * Math.sin(a)); } target = g.o; o.e = g.p; ghost = { ...o }; moved = true; paint(false); },
    up() { if (!moved) { click?.(); return; } const { id, ...v } = o, p = linePath(o, get); if (Math.hypot(p.a.x - p.e.x, p.a.y - p.e.y) * B.cam.z < 6) return; if (add([{ ...v, a: { ...o.a, x: round(p.a.x), y: round(p.a.y) }, e: { ...o.e, x: round(p.e.x), y: round(p.e.y) } }], { gesture: G }).length) { again(); if (o.a.o && !o.e.o && !B.stay) say('offer', { line: [...B.sel][0], from: o.a.o, x: p.e.x, y: p.e.y, d: dir || p.e, g: G }); } } };
}
function moveEnd(k, o) {
  const flow = new Flow([o.id]), other = k === 'a' ? 'e' : 'a'; let p = o[k]; return { edge: true, move(e, x, y) { const g = grip(x, y, '', e.ctrlKey || e.metaKey); if (g.o && g.o.id === o[other].o) { g.o = null; g.p = { o: '', x: round(x), y: round(y), u: -1, v: -1 }; } p = g.p; target = g.o; shift(o.id, { [k]: p }); flow.push([['=', o.id, { [k]: p }]]); paint(); }, up() { unshift(); flow.end([['=', o.id, { [k]: p }]]); }, cancel() { unshift(); flow.back([['=', o.id, { [k]: o[k] }]]); } };
}
function moveBend(h, o, tap) { const flow = new Flow([o.id]); let pt = o.pt || []; return { tap, move(e, x, y) { if (e.shiftKey && o.k !== 'e') { const p = linePath(o, get).a; if (Math.abs(x - p.x) < Math.abs(y - p.y)) x = p.x; else y = p.y; } pt = bend(o, h, x, y, get, 5 / B.cam.z); shift(o.id, { pt }); flow.push([['=', o.id, { pt }]]); paint(); }, up() { unshift(); flow.end([['=', o.id, { pt }]]); }, cancel() { unshift(); flow.back([['=', o.id, { pt: o.pt || [] }]]); } }; }
function moveCaption(c, o, tap) { // along its line
  const flow = new Flow([o.id]); let p = null; const as = (v) => (c.i < 0 ? { tp: v } : { cs: o.cs.map((q, i) => (i === c.i ? { ...q, p: v } : q)) }); return { tap, move(e, x, y) { let v = Math.max(-0.5, Math.min(0.5, Math.round((nearest(linePath(o, get).pts, x, y) - 0.5) * 1000) / 1000)); if (Math.abs(v) < 0.02 && !e.ctrlKey) v = 0; p = as(v); shift(o.id, p); flow.push([['=', o.id, p]]); paint(); }, up() { unshift(); if (p) flow.end([['=', o.id, p]]); }, cancel() { unshift(); flow.back([['=', o.id, as(c.p)]]); } };
}
const again = () => { if (B.stay) { select([]); return; } const l = [...B.sel]; B.tool = 'select'; say('tool'); select(l); cursor(); }; // back to the arrow, the new thing stays selected

// ---- things that are pulled open: shapes and frames. A press without a pull gives the usual size.
function pull(make, w0, h0, done) {
  let o = null; return { edge: true, move(e, x, y, x0, y0) { let w = x - x0, h = y - y0; if (make.ra) { const m = Math.max(Math.abs(w), Math.abs(h) * make.ra); w = m * (w < 0 ? -1 : 1); h = (m / make.ra) * (h < 0 ? -1 : 1); } else if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = m * (w < 0 ? -1 : 1); h = m * (h < 0 ? -1 : 1); } o = { ...make, id: 'ghost', x: round(Math.min(x0, x0 + w)), y: round(Math.min(y0, y0 + h)), w: Math.max(1, round(Math.abs(w))), h: Math.max(1, round(Math.abs(h))) }; if (make.t === 'frame' && (o.w > 20 || o.h > 20)) { const m = Math.max(1, 100 / o.w, 100 / o.h); if (make.ra) { o.w = round(o.w * m); o.h = round(o.h * m); } else { o.w = Math.max(100, o.w); o.h = Math.max(100, o.h); } } ghost = o; paint(false); },
    up(e, x, y) { if (!o || (o.w * B.cam.z < 8 && o.h * B.cam.z < 8)) o = { ...make, x: round(x - w0 / 2), y: round(y - h0 / 2), w: w0, h: h0 }; const { id, ...v } = o; done(v); } };
}
export const shapeOf = (k) => ({ t: 'shape', k, fl: B.style.fl, st: B.style.st, sw: B.style.sw || 2, ...B.style.edge, tx: '', fs: 14 });

// ---- pen and marker
function draw(hl) {
  const s = hl ? B.style.mark : B.style.pen, p = []; let straight = null; const take = (e) => { const [sx, sy] = at(e), [x, y] = toBoard(sx, sy), n = p.length; if (n && Math.hypot(p[n - 2] - x, p[n - 1] - y) * B.cam.z < 0.8) return; p.push(x, y); };
  return { ink: { p, s, hl, get line() { return straight; } }, move(e) { const l = e.getCoalescedEvents?.() || []; if (e.shiftKey) { const [x, y] = toBoard(...at(e)); straight = [p[0], p[1], x, y]; } else { straight = null; for (const q of l.length ? l : [e]) take(q); } paint(false); }, start: take,
    up() {
      const q = straight || p; if (q.length < 2) return; const o = penOf(q, { ...s, hl }, B.cam.z), [n] = add([o], { select: false }); if (n && !hl) drawn.push(n.id); if (!n || hl || !s.smart) return;
      const all = scribble(q, B.cam.z), off = all ? within(o.x, o.y, o.w, o.h).filter((id) => { const o = get(id); return o && id !== n.id && !['frame', 'kan'].includes(o.t) && movable(o) && !covered(o) && share(all, boxOf(o)) >= 0.5; }) : []; if (off.length) { edit([['-', n.id]], { gesture: gesture() }); remove(off); return; } // scribbled over: away with it
      const g = guess(q, B.cam.z); if (!g) return; // undo brings the sketch back
      const { t, arrow: tip, ...v } = g, end = (x, y) => { const p = grip(x, y).p; return { ...p, x: round(x), y: round(y) }; }, made = t === 'line' ? { ...B.style.line, t, k: 's', ha: 0, he: tip ? 1 : 0, c: s.c, sw: s.sw, oc: s.oc || '', ow: s.ow || 0, a: end(v.x1, v.y1), e: end(v.x2, v.y2) } : { ...shapeOf(v.k), x: round(v.x), y: round(v.y), w: round(v.w), h: round(v.h), st: s.c, sw: s.sw, oc: s.oc || '', ow: s.ow || 0 };
      if (s.smart === 2 && t !== 'line') { const wide = v.w > v.h * 1.4, h = Math.max(20, wide ? Math.max(v.w / 1.75, v.h) : Math.max(v.w, v.h)); for (const k in made) delete made[k]; Object.assign(made, { t: 'note', x: round(v.x), y: round(v.y), w: round(wide ? h * 1.75 : h), h: round(h), c: B.style.note, tx: '', ...(B.style.author ? { sa: 1 } : {}) }); }
      if (made.a?.o && made.a.o === made.e.o) made.e = { o: '', x: made.e.x, y: made.e.y, u: -1, v: -1 }; edit([['-', n.id], ['+', { ...made, id: newId(), z: n.z, f: n.f || '' }]], { gesture: gesture() });
    } };
}
// Rubs out parts: what is left of each stroke, as lists of points, until the hand is lifted
function rubber() {
  const left = new Map(); let last = null; const R = () => sizeOf('eraser') / 2 / B.cam.z;
  const go = (e) => { for (const q of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const [x, y] = toBoard(...at(q)), way = last ? [...last, x, y] : [x, y], r = R(); last = [x, y]; const b = { x: Math.min(way[0], x) - r, y: Math.min(way[1], y) - r, w: Math.abs(way[0] - x) + 2 * r, h: Math.abs(way[1] - y) + 2 * r };
    for (const id of within(b.x, b.y, b.w, b.h)) { const o = get(id); if (!o || o.t !== 'pen' || o.lk) continue; const c = boxOf(o), m = o.sw / 2 + edgeOf(o); if (c.x - m > b.x + b.w || c.x + c.w + m < b.x || c.y - m > b.y + b.h || c.y + c.h + m < b.y) continue; const had = left.get(id), out = []; let any = false; for (const p of had?.parts || [pointsOf(o)]) { const k = rub(p, way, r + m); if (k) { any = true; out.push(...k); } else out.push(p); } if (any) { left.set(id, { o, parts: out }); B.gone.add(id); } } } paint(); };
  return { left, start: go, move: go, cancel() { B.gone.clear(); }, up() { const steps = []; for (const [id, { o, parts }] of left) { if (!get(id)) continue; steps.push(['-', id]); for (const p of parts.slice(0, 60)) steps.push(['+', { ...penOf(p, o, Math.max(2, B.cam.z)), id: newId(), z: o.z, f: o.f || '', g: o.g || '' }]); } B.gone.clear(); edit(steps, { gesture: gesture() }); } };
}
function erase() {
  let px = null, py = 0; const go = (x, y) => { const n = px === null ? 1 : Math.max(1, Math.ceil((Math.hypot(x - px, y - py) * B.cam.z) / 5)); for (let i = 1; i <= n; i++) { const qx = px === null ? x : px + ((x - px) * i) / n, qy = px === null ? y : py + ((y - py) * i) / n; let o; while ((o = thingAt(qx, qy, { near: sizeOf('eraser') / 2, only: (q) => q.t === 'pen' && !q.lk && !B.gone.has(q.id) }))) B.gone.add(o.id); } px = x; py = y; paint(); };
  return { start(e) { go(...toBoard(...at(e))); }, move(e) { for (const q of e.getCoalescedEvents?.() || [e]) go(...toBoard(...at(q))); }, up() { const l = [...B.gone]; B.gone.clear(); remove(l); }, cancel() { B.gone.clear(); } };
}

// ---- selecting
function loop(x0, y0, plus) { // a line drawn around things
  const before = plus ? [...B.sel] : [], p = [x0, y0]; return { round: p, move(e, x, y) { p.push(x, y); paint(false); }, up() { const ids = new Set(before); let a = p[0], b = p[1], c = a, d = b; for (let i = 2; i < p.length; i += 2) { a = Math.min(a, p[i]); c = Math.max(c, p[i]); b = Math.min(b, p[i + 1]); d = Math.max(d, p[i + 1]); } for (const id of within(a, b, c - a, d - b)) { const o = get(id); if (!o || o.lk) continue; let y; if (o.t === 'pen') { const q = pointsOf(o); let n = 0; for (let i = 0; i < q.length; i += 2) if (inLoop(p, q[i], q[i + 1])) n++; y = n > q.length / 4; } else { const b = boxOf(o); y = inLoop(p, b.x + b.w / 2, b.y + b.h / 2); } if (y) for (const m of mates(o)) ids.add(m); } B.tool = 'select'; say('tool'); select([...ids]); cursor(); }, tap() { select([]); } };
}
function lasso(x0, y0, plus) { const before = plus ? [...B.sel] : []; return { edge: true, move(e, x, y) { const b = (this.box = { x: Math.min(x0, x), y: Math.min(y0, y), w: Math.abs(x - x0), h: Math.abs(y - y0) }), ids = new Set(before); for (const id of inBox(b, this.whole)) { const o = get(id); if (o.lk || B.holder(id)) continue; for (const m of o.g ? mates(o) : [id]) ids.add(m); } B.sel.clear(); for (const id of ids) B.sel.add(id); paint(false); }, up() { say('sel'); }, cancel() { select(before); } }; }
const reach = (e) => (e.pointerType === 'touch' ? 18 : 8);
function handle(e, sx, sy) {
  const b = selBox(), r = reach(e), over1 = hover && get(hover.id); if (B.editing || !canEdit()) return null; // where it is now, not where it was before a drag
  if (b?.free) { let best = null, far = r; for (const [h, x, y] of b.grips) { const [X, Y] = toScreen(x, y), d = Math.hypot(X - sx, Y - sy); if (d <= far) { far = d; best = { h, b }; } } if (best) return best; if (b.turn) { const [X, Y] = toScreen(...b.turn); if (Math.hypot(X - sx, Y - sy) <= Math.max(11, r)) return { turn: true, b }; } if (b.flow) { const [X, Y] = toScreen(...b.flow); if (Math.hypot(X - sx, Y - sy) <= Math.max(12, r)) return { flow: true, b }; } }
  for (const [o, dots] of [[b?.l[0], b?.dots || []], [over1, over1 && e.pointerType !== 'touch' ? dotsOf(over1) : []]]) for (const d of dots) { const [X, Y] = toScreen(d.sx, d.sy); if (Math.hypot(X - sx, Y - sy) <= Math.max(10, r * 0.9)) return { dot: d, o }; }
  if (b?.free && b.l.length === 1 && b.grips.length > 1 && !b.line && b.l[0].t !== 'pen' && kind(b.l[0]).rims !== false) { const { x: rx, y: ry } = b.raw, p = local(b.l[0], ...toBoard(sx, sy)), X = (p[0] - rx) * B.cam.z, Y = (p[1] - ry) * B.cam.z; const x = 0, y = 0, w = b.raw.w * B.cam.z, h = b.raw.h * B.cam.z; [sx, sy] = [X, Y]; const inX = sx > x + 12 && sx < x + w - 12, inY = sy > y + 12 && sy < y + h - 12, tall = gripsOf(b.l[0]) !== 6; for (const [g, d] of [[[0, 0.5], inY && Math.abs(sx - x)], [[1, 0.5], inY && Math.abs(sx - x - w)], [[0.5, 0], tall && inX && Math.abs(sy - y)], [[0.5, 1], tall && inX && Math.abs(sy - y - h)]]) if (d !== false && d < 4) return { h: g, b }; }
  return null;
}
let tapAt = 0, tapX = 0, tapY = 0, tapped = null;
const pick = (e, x, y) => () => { const o = thingAt(x, y); select(o ? mates(o) : []); };
const slide = (e, tap) => ({ pan: true, tap, lx: e.clientX, ly: e.clientY, move(ev) { pan(ev.clientX - this.lx, ev.clientY - this.ly); this.lx = ev.clientX; this.ly = ev.clientY; } }); // the board under the hand
const once = (f) => ({ tap: f, up: f }); // a press that puts something down, also when the mouse moved a little
function begin(e, sx, sy) { const [x, y] = toBoard(sx, sy); if (space || e.button) return slide(e, e.button === 2 ? () => say('menu', { x: e.clientX, y: e.clientY, at: [x, y] }) : null); return TOOLS[B.tool].start(e, x, y, sx, sy); }
export const noteSize = () => { const h = B.style.size || 200; return [B.style.wide ? h * 1.75 : h, h]; };
export function newNote(x, y, more = {}) { const [w, h] = noteSize(), g = gesture(), [o] = add([{ t: 'note', x: toGrid(round(x - w / 2)), y: toGrid(round(y - h / 2)), w, h, c: B.style.note, tx: '', ...(B.style.author ? { sa: 1 } : {}), ...more }], { gesture: g }); if (o) { again(); write(o.id, { gesture: g }); } return o; }
// Dragging empty space: with a mouse it moves the board (Shift: selects), with a touchpad it selects. Held still first: only what lies wholly inside is taken.
function empty(e, x, y, tap) {
  const box = lasso(x, y, e.shiftKey); box.tap = tap; if (e.pointerType === 'touch') { const s = slide(e, tap); s.held = () => { box.tap = () => say('menu', { x: e.clientX, y: e.clientY, at: [x, y] }); return box; }; return s; } // a finger held still, then moved: selects. Lifted again: the menu
  box.held = () => { box.whole = true; stage.style.cursor = 'crosshair'; return box; }; if (e.shiftKey || nav() === 'touchpad') return box;
  const s = slide(e, tap); s.held = box.held; return s;
}
const axis = (d) => (Math.abs(d.dx) > Math.abs(d.dy) ? [Math.sign(d.dx), 0] : [0, Math.sign(d.dy)]);
const words = (o, x, y) => (kind(o).at || textAt)(o, ...local(o, x, y)); // a check box or a link in the text there
const tick = (o, [a]) => change([o.id], { tx: o.tx.slice(0, a + 1) + (o.tx[a + 1] === 'x' ? ' ' : 'x') + o.tx.slice(a + 2), rt: o.rt || [] }, { gesture: gesture() });
B.linkAt = (sx, sy) => { const p = toBoard(sx, sy), o = thingAt(...p); return o ? words(o, ...p)?.link : ''; };
function twice(o, x, y, e) { // a double click: into the text; on a line to its text there, or a new one
  if (kind(o).twice?.(o, x, y, e)) return;
  if (o.t === 'line' && canWrite(o)) { const b = B.sel.has(o.id) && bends(o, get, B.cam.z).find((h) => h.at !== null && Math.hypot(h.x - x, h.y - y) * B.cam.z < 9); if (b) { change([o.id], { pt: o.k === 'e' ? [] : o.pt.filter((v, i) => i !== b.at && i !== b.at + 1) }, { gesture: gesture() }); return; } const c = captionAt(o, x, y, get), p = Math.max(-0.5, Math.min(0.5, Math.round((nearest(linePath(o, get).pts, x, y) - 0.5) * 1000) / 1000)); if (c) write(o.id, { cap: c.i }); else if (!o.tx) write(o.id, { p: Math.abs(p) < 0.06 ? 0 : p }); else if ((o.cs || []).length < 9) write(o.id, { cap: (o.cs || []).length, p }); return; }
  if (canWrite(o)) write(o.id, o.t === 'frame' || !o.tx ? {} : { at: [e.clientX, e.clientY] }); else if (o.t === 'img') say('large', o);
}
function arrow(e, x, y, sx, sy) {
  for (const f of pins) { const p = f(sx, sy); if (p) return p; }
  const dbl = performance.now() - tapAt < 380 && Math.hypot(sx - tapX, sy - tapY) < 8, remember = (id) => { tapAt = performance.now(); tapX = sx; tapY = sy; tapped = id || null; };
  const h = handle(e, sx, sy); if (h) {
    if (h.turn) return spinning(h.b, x, y); if (h.flow) return reflowing(x); if (h.dot) { const d = h.dot, o = h.o; return newLine({ o: o.id, x: round(d.x), y: round(d.y), u: d.u, v: d.v }, o.id, () => beside(o.id, ...axis(d), true), d); }
    if (!h.b.line) return size(h.h, h.b); const l = h.b.l[0]; return typeof h.h === 'string' ? moveEnd(h.h, l) : moveBend(h.h, l, () => { if (dbl && tapped === l.id) { tapAt = 0; twice(l, x, y, e); } else remember(l.id); });
  }
  const o = thingAt(x, y, { near: e.pointerType === 'touch' ? 12 : 5 }), T = o && words(o, x, y), ctrl = e.ctrlKey || e.metaKey;
  const second = dbl && (o ? o.id === tapped : !tapped) && (() => { if (!o) { tapAt = 0; if (canEdit()) newText(round(x), round(y - B.style.text.fs * 0.66)); return; } if (o.g && B.sel.size > 1) { tapAt = performance.now(); select([o.id]); } else { tapAt = 0; twice(get(o.id) || o, x, y, e); } }); // first into the group, then into the text
  if (o && B.holder(o.id)) return empty(e, x, y, () => {}); // somebody else has it in the hand
  if (!o) return empty(e, x, y, second || (() => { if (!e.shiftKey) select([]); remember(); }));
  const had = B.sel.has(o.id), alone = had && o.g && B.sel.size === 1, plus = e.shiftKey || (ctrl && !T?.link), ids = alone ? [o.id] : mates(o); // alone: the hand is inside a group
  const inText = () => { if (e.shiftKey || !T) return false; if (T.run) return T.run(e); if (T.check) { if (!canEdit() || o.lk) return false; tick(get(o.id), T.check); return true; } if (!had && !ctrl && canEdit() && !o.lk) return false; openLink(T.link); return true; };
  const reach1 = had && e.shiftKey && B.cells && kind(o).grab?.(o, x, y, had, e); if (reach1) return reach1; // more cells
  if (second) { /* it is selected already; dragging still moves it */ } else if (plus) { if (had) { for (const id of ids) B.sel.delete(id); say('sel'); } else select(ids, true); } else if (!had) select(ids);
  if (o.lk || !canEdit()) return empty(e, x, y, () => { if (inText()) return; if (second) second(); else remember(o.id); });
  const cap = had && o.t === 'line' && B.sel.size === 1 && captionAt(o, x, y, get), tap = () => { if (inText()) return; if (second) { second(); return; } remember(o.id); if (had && !plus && B.sel.size > ids.length) select(ids); }; if (cap) return moveCaption(cap, o, tap);
  const own = !second && !plus && kind(o).grab?.(o, x, y, had, e); if (own) return own;
  let m = null, fresh = null; return { edge: true, tap, move(ev, X, Y) {
    if (!m) { if (o.sk && o.t === 'note' && !had && !e.altKey) { [fresh] = add([{ t: 'note', x: o.x, y: o.y, w: o.w, h: o.h, c: o.c, tx: '', ...(o.sa ? { sa: 1 } : {}) }]); if (!fresh) return; } else if (e.altKey && !duplicate([...B.sel], 0, 0).length) return; m = move(ev, x, y); if (!m) return; } // from a stack comes a new note
    m.move(ev, X, Y); }, up(ev) { m?.up(ev); if (fresh) write(fresh.id); }, cancel() { m?.cancel(); if (fresh) B.sync.undo(); } };
}
Object.assign(TOOLS, {
  select: { key: 'V', icon: 'cursor', name: 'Select', stays: true, start: arrow },
  hand: { key: 'H', icon: 'hand', name: 'Move the board', stays: true, cursor: 'grab', start: (e, x, y) => slide(e, pick(e, x, y)) },
  note: { key: 'N', icon: 'sticky', name: 'Note', need: 'edit', cursor: 'crosshair', start: (e, x, y) => once(() => { if (e.shiftKey && !B.stay) { B.stay = true; say('tool'); } newNote(x, y); }) },
  text: { key: 'T', icon: 'type', name: 'Text', need: 'edit', cursor: 'text', start(e, x, y) { let w = 0; const put = (X) => { const wide = w * B.cam.z > 20; again(); newText(round(Math.min(x, wide ? X : x)), round(wide ? y : y - B.style.text.fs * 0.66), wide ? round(w) : 0); }; return { move(ev, X) { w = Math.abs(X - x); this.box = { x: Math.min(x, X), y, w, h: B.style.text.fs * 1.32 }; paint(false); }, up: (ev, X) => put(X), tap: () => put(x) }; } },
  shape: { key: 'S', icon: 'shapes', name: 'Shapes', need: 'edit', cursor: 'crosshair', start() { return pull(shapeOf(B.style.kind), 100, 100, (o) => { if (add([o]).length) again(); }); } },
  line: { key: 'L', icon: 'connector', name: 'Line', need: 'edit', cursor: 'crosshair', start(e, x, y) { const g = grip(x, y); return newLine(g.p, g.o?.id); } },
  pen: { key: 'P', also: 'B', icon: 'pen', name: 'Pen', need: 'edit', stays: true, cursor: 'crosshair', start: () => draw(false) },
  marker: { key: 'Shift+P', icon: 'marker', name: 'Marker', need: 'edit', stays: true, cursor: 'crosshair', start: () => draw(true) },
  eraser: { key: 'E', icon: 'eraser', name: 'Eraser for drawings', need: 'edit', stays: true, cursor: 'cell', start: () => (B.style.rub === 'part' ? rubber() : erase()) },
  lasso: { key: 'Shift+L', icon: 'lasso', name: 'Select with a drawn line', need: 'edit', hidden: true, stays: true, cursor: 'crosshair', start: (e, x, y) => loop(x, y, e.shiftKey) },
  card: { key: 'D', icon: 'card', name: 'Card', need: 'edit', cursor: 'crosshair', start: (e, x, y) => once(() => { if (dropNew(x, y)) return; const g = gesture(), [o] = add([newCard({ x: toGrid(round(x - 140)), y: toGrid(round(y - 36)) })], { gesture: g }); if (o) { again(); write(o.id, { gesture: g }); } }) },
  tab: { key: 'Shift+T', icon: 'table', name: 'Table', need: 'edit', cursor: 'crosshair', start: (e, x, y) => once(() => { const [r, c] = B.style.table || [3, 3], T = newTable(r, c, { hd: 1 }), [o] = add([{ ...T, x: toGrid(round(x - T.w / 2)), y: toGrid(round(y - T.h / 2)) }]); if (o) { again(); showBox(boxOf(o), 80, B.cam.z); } }) },
  kan: { key: 'Shift+K', icon: 'kanban', name: 'Kanban', need: 'edit', cursor: 'crosshair', start: (e, x, y) => once(() => { const [o] = add([newKan({ x: toGrid(round(x - 480)), y: toGrid(round(y - 23)) })]); if (o) { again(); showBox(boxOf(o), 60, B.cam.z); } }) },
  node: { key: 'Shift+M', icon: 'mindmap', name: 'Mind map', need: 'edit', cursor: 'crosshair', start: (e, x, y) => once(() => { again(); startMap(toGrid(round(x)), toGrid(round(y))); }) },
  frame: { key: 'F', icon: 'frame', name: 'Frame', need: 'edit', cursor: 'crosshair', start: () => pull({ t: 'frame', ...(B.style.frame ? { ra: Math.round((B.style.frame[0] / B.style.frame[1]) * 1000) / 1000 } : {}), tx: 'Frame ' + (frames().length + 1), fl: 'none' }, ...(B.style.frame || [800, 600]), (o) => { const g = gesture(), [n] = add([o], { gesture: g }); if (n) { edit(adopt(n.id), { gesture: g }); again(); } }) },
  comment: { key: 'C', icon: 'talkadd', name: 'Comment', need: 'comment', cursor: 'crosshair', start: (e, x, y) => once(() => { const o = thingAt(x, y); if (!B.stay) { B.tool = 'select'; say('tool'); cursor(); } say('comment', { x, y, o: o?.id || '' }); }) },
});
import { newCard } from './kind-card.js';
import { newTable, strips } from './kind-table.js';
export const pins = [linkPin, (sx, sy) => strips(sx, sy), (sx, sy) => foldPin(sx, sy)]; // functions (sx, sy) -> what a press there starts, or nothing: comments and votes lie over the things

export const hoverNow = () => hover;
let pinch = null, held = 0, x0 = 0, y0 = 0, far = false, byPen = -1e9;
const noFinger = () => (B.set.fingers === 'never' || (B.set.fingers !== 'always' && performance.now() - byPen < 600_000)) && ['pen', 'marker', 'eraser'].includes(B.tool); // with a pen in use fingers only move the board, until ten minutes after its last stroke
stage.addEventListener('pointerdown', (e) => {
  if (e.target !== $('#above')) return; if (B.editing) finish(); stage.focus({ preventScroll: true }); stopGlide(); if (e.pointerType === 'pen') byPen = performance.now(); hands.set(e.pointerId, e); $('#above').setPointerCapture(e.pointerId); say('press');
  if (e.pointerType === 'touch' && hands.size === 2) { stop(true); clearTimeout(held); const [p, q] = [...hands.values()]; pinch = { d: Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY), x: (p.clientX + q.clientX) / 2, y: (p.clientY + q.clientY) / 2 }; return; }
  if (hands.size > 1 || act) return; if (e.button === 1) e.preventDefault(); if (e.button > 2) return; const [sx, sy] = at(e); [x0, y0] = toBoard(sx, sy); far = false; lastE = e;
  act = e.pointerType === 'touch' && noFinger() ? { pan: true, lx: e.clientX, ly: e.clientY, move(ev) { pan(ev.clientX - this.lx, ev.clientY - this.ly); this.lx = ev.clientX; this.ly = ev.clientY; } } : begin(e, sx, sy);
  if (act?.start) act.start(e); if (act?.held && e.pointerType !== 'touch') { clearTimeout(held); held = setTimeout(() => { if (act?.held && !far) act = act.held(); }, 450); } if (act && e.pointerType === 'touch' && !act.start) { clearTimeout(held); held = setTimeout(() => { if (act?.held && !far) { act = act.held(); navigator.vibrate?.(12); return; } if (act && !far) { stop(true); say('menu', { x: e.clientX, y: e.clientY, at: [x0, y0] }); } }, 550); } cursor(); paint(false);
});
stage.addEventListener('pointermove', (e) => {
  const [sx, sy] = at(e); if (e.target === $('#above')) { B.mouse = [sx, sy]; say('mouse'); } if (hands.has(e.pointerId)) hands.set(e.pointerId, e);
  if (pinch && hands.size === 2) { const [p, q] = [...hands.values()], d = Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY), x = (p.clientX + q.clientX) / 2, y = (p.clientY + q.clientY) / 2; pan(x - pinch.x, y - pinch.y); zoomAt(x - B.size.left, y - B.size.top, d / (pinch.d || 1), false); pinch = { d, x, y }; return; }
  if (!act || !hands.has(e.pointerId)) { if (e.pointerType !== 'touch') { cursor(e); if (ringOf() > 5) paint(false); } return; }
  if (!far) { if (Math.hypot(e.clientX - lastE.clientX, e.clientY - lastE.clientY) < (act.start ? 0 : e.pointerType === 'touch' ? 9 : 3.5)) return; far = true; clearTimeout(held); if (!act.pan) { B.dragging = true; say('drag'); } if (act.pan && e.pointerType === 'touch') { act.lx = e.clientX; act.ly = e.clientY; } }
  lastE = e; act.move?.(e, ...toBoard(sx, sy), x0, y0); cursor(e); if (!rim) rim = requestAnimationFrame(push);
});
// Something is dragged to the rim of the screen and held there: the board moves along
let rim = 0, rimAt = 0; const RIM = 26;
function push() {
  rim = 0; if (!act || !far || act.pan || pinch || B.tool !== 'select' || B.crop) { rimAt = 0; return; } const [sx, sy] = at(lastE), by = (v, max) => (v < RIM ? Math.min(1, (RIM - v) / RIM) : v > max - RIM ? -Math.min(1, (v - max + RIM) / RIM) : 0), dx = by(sx, B.size.w), dy = by(sy, B.size.h);
  if (!dx && !dy) { rimAt = 0; return; } rimAt ||= performance.now(); if (performance.now() - rimAt > 300) { pan(dx * 14, dy * 14); act.move?.(lastE, ...toBoard(sx, sy), x0, y0); } rim = requestAnimationFrame(push);
}
function release(e, cancel) {
  hands.delete(e.pointerId); clearTimeout(held); if (e.pointerType === 'touch') B.mouse = null; if (pinch) { if (!hands.size) pinch = null; return; } const x = act; if (!x || hands.size) return; act = null; const p = toBoard(...at(e)); // still counts as dragging until the last step is out
  if (cancel) x.cancel?.(); else if (!far && x.tap) x.tap(); else x.up?.(e, ...p); act = null; letGo(); ghost = tag = null; lines = []; gaps = []; target = null; B.dragging = false; say('drag'); cursor(e); paint();
}
stage.addEventListener('pointerup', (e) => { if (hands.has(e.pointerId)) release(e); }); stage.addEventListener('pointercancel', (e) => { if (hands.has(e.pointerId)) release(e, true); });
stage.addEventListener('pointerleave', () => { if (!act) { B.mouse = null; hover = null; say('mouse'); paint(false); } });
stage.addEventListener('contextmenu', (e) => { if (!e.target.closest('textarea,input,[contenteditable]')) e.preventDefault(); }); stage.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
stage.addEventListener('auxclick', (e) => e.preventDefault());

// ---- the wheel: a mouse zooms, a touchpad moves; "auto" tells them apart by their steps
let wheelAt = -1e9, wheelMouse = false;
stage.addEventListener('wheel', (e) => {
  if (e.target.closest('.scrolls')) return; e.preventDefault(); const t = performance.now(), [sx, sy] = at(e), k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1, dx = e.deltaX * k, dy = e.deltaY * k;
  if (t - wheelAt > 350) { const seen = e.deltaMode !== 0 || (!e.deltaX && Math.abs(e.wheelDeltaY || 0) >= 120 && (e.wheelDeltaY || 0) % 120 === 0) || (!e.deltaX && Math.abs(e.deltaY) >= 100) ? 'mouse' : 'touchpad'; if (!e.ctrlKey && seen !== B.device) { B.device = seen; try { localStorage.setItem('device', seen); } catch (e) { console.error(e); } } wheelMouse = nav() === 'mouse'; } wheelAt = t;
  if (e.ctrlKey || e.metaKey) zoomAt(sx, sy, Math.exp(-Math.max(-120, Math.min(120, dy)) * (Math.abs(dy) >= 50 ? 0.0022 : 0.01)), Math.abs(dy) >= 50); else if (wheelMouse && !e.shiftKey) zoomAt(sx, sy, Math.exp(-Math.max(-240, Math.min(240, dy)) * 0.0018)); else if (e.shiftKey && !dx) pan(-dy, 0); else pan(-dx, -dy);
}, { passive: false });
export function setSpace(v) { if (space !== v) { space = v; cursor(); } }

const TURN = ['ew', 'nwse', 'ns', 'nesw'], arrows = (h, rot) => TURN[Math.round((Math.atan2(h[1] - 0.5, h[0] - 0.5) * 180 / Math.PI + rot + 720) / 45) % 4]; // which way a grip pulls
const nearBy = (o, sx, sy) => { const q = get(o.id); if (!q || !dotsOf(q).length) return false; const b = boxOf(q), [x, y] = toScreen(b.x, b.y); const m = far1(q) + 12; return sx > x - m && sy > y - m && sx < x + b.w * B.cam.z + m && sy < y + b.h * B.cam.z + m; }; // on the way to one of its dots
export function cursor(e) {
  let k = 'default'; const t = B.tool, was = hover;
  if ((act?.pan || act?.turns) && far) k = 'grabbing'; else if (space) k = 'grab'; else if (act) k = stage.style.cursor || 'default'; else if (t !== 'select') { k = TOOLS[t].cursor; hover = null; if (TOOLS[t].marks && e && e.target === $('#above')) hover = thingAt(...toBoard(...at(e))) || null; if (t === 'line' && e) { const [x, y] = toBoard(...at(e)); hover = grip(x, y).o; } }
  else if (e && e.target === $('#above')) {
    const [sx, sy] = at(e), h = handle(e, sx, sy); if (h) { k = h.dot ? 'crosshair' : h.flow ? 'ew-resize' : h.turn ? 'grab' : h.b.line ? 'move' : arrows(h.h, h.b.l.length === 1 ? h.b.l[0].rot || 0 : 0) + '-resize'; if (!h.dot) hover = null; }
    else if (pins.some((f) => f(sx, sy))) { k = 'pointer'; hover = null; } else { const p = toBoard(sx, sy), o = thingAt(...p); if (o) { const w = words(o, ...p); k = kind(o).hand?.(o, ...p) || (w && (w.run ? canEdit() && !o.lk : w.link ? !movable(o) || B.sel.has(o.id) || e.ctrlKey : movable(o)) ? 'pointer' : movable(o) ? 'move' : 'default'); } if (o || !hover || !nearBy(hover, sx, sy)) hover = o && !B.sel.has(o.id) ? o : null; }
  }
  if (was !== hover) paint(false); stage.style.cursor = k;
}

// ---- drawn over the board
const inBoard = (k, f) => { k.save(); k.scale(B.cam.z, B.cam.z); k.translate(-B.cam.x, -B.cam.y); f(); k.restore(); };
const frameOf = (k, o, wide = 1.5) => { if (o.t === 'line') { const way = linePath(o, get), p = way.pts; inBoard(k, () => { k.beginPath(); trace(k, { k: o.k }, way, p[0], p[1], p[p.length - 2], p[p.length - 1], {}); k.lineWidth = wide / B.cam.z; k.stroke(); }); return; } k.lineWidth = wide; ring(k, o, 1); };
const spot = (k, d) => { const [X, Y] = toScreen(d.sx, d.sy), near = B.mouse && Math.hypot(B.mouse[0] - X, B.mouse[1] - Y) < 11; k.fillStyle = look.blue; k.globalAlpha = near ? 1 : 0.6; k.beginPath(); k.arc(X, Y, near ? 9 : 4.5, 0, 7); k.fill(); if (near) { k.strokeStyle = '#fff'; k.lineWidth = 1.8; k.lineCap = 'round'; const a = X + d.dx * 4, b = Y + d.dy * 4; k.beginPath(); k.moveTo(X - d.dx * 4, Y - d.dy * 4); k.lineTo(a, b); k.moveTo(a - (d.dx + d.dy) * 3.5, b - (d.dy - d.dx) * 3.5); k.lineTo(a, b); k.lineTo(a - (d.dx - d.dy) * 3.5, b - (d.dy + d.dx) * 3.5); k.stroke(); k.lineCap = 'butt'; } k.globalAlpha = 1; if (near && !act) before(k, d); };
function before(k, d) { const o = hover || selected()[0], p = o && kind(o).next && nextTo(o, ...axis(d), 80); if (p) inBoard(k, () => { k.globalAlpha = 0.35; drawObject(k, { ...o, id: 'ghost', tx: '', rt: undefined, tg: undefined, x: p[0], y: p[1] }, { ...env, scale: B.cam.z }); k.globalAlpha = 1; }); } // what a click there would make
const same = (v) => v, trail = (k, q, sw, hl, more) => { k.beginPath(); k.moveTo(q[0], q[1]); if (q.length < 3) k.lineTo(q[0] + 0.01, q[1]); for (let i = 2; i < q.length; i += 2) k.lineTo(q[i], q[i + 1]); k.lineWidth = sw + more * 2; k.lineCap = hl ? 'butt' : 'round'; k.lineJoin = 'round'; if (more && hl && q.length > 3) flatEnds(k, q, same, same, more); k.stroke(); }; // a stroke that is not on the board yet
overlays.push((k) => {
  const { z } = B.cam; k.strokeStyle = look.blue; k.fillStyle = look.blue; const list = selected(), quiet = B.dragging && !ghost;
  if (hover && !act && get(hover.id)) { k.globalAlpha = 0.55; frameOf(k, get(hover.id)); if (B.tool === 'select') for (const d of dotsOf(get(hover.id))) spot(k, d); k.globalAlpha = 1; }
  if (list.length <= 200 && !B.crop) for (const o of list) if (o.id !== B.editing || o.t !== 'text') frameOf(k, o, list.length > 1 ? 1 : 1.5);
  const b = selBox(); if (b && !B.editing) {
    if (list.length > 1) { const [x, y] = toScreen(b.box.x, b.box.y); k.lineWidth = 1.5; k.setLineDash([5, 4]); k.strokeRect(x - 3, y - 3, b.box.w * z + 6, b.box.h * z + 6); k.setLineDash([]); }
    if (!quiet && !act?.box) { for (const [h, x, y] of b.grips) { const [X, Y] = toScreen(x, y); k.fillStyle = '#fff'; k.strokeStyle = look.blue; k.lineWidth = 1.5; k.beginPath(); if (b.line) { const soft = h.at === null; k.globalAlpha = soft ? 0.55 : 1; if (typeof h !== 'string') k.fillStyle = soft ? '#fff' : look.blue; k.arc(X, Y, typeof h === 'string' ? 5.5 : 4.2, 0, 7); } else if (list.length === 1 && list[0].rot) { k.save(); k.translate(X, Y); k.rotate((list[0].rot * Math.PI) / 180); k.roundRect(-4.5, -4.5, 9, 9, 2.5); k.restore(); } else k.roundRect(X - 4.5, Y - 4.5, 9, 9, 2.5); k.fill(); k.stroke(); k.globalAlpha = 1; }
      const disc = (X, Y) => { k.save(); k.shadowColor = 'rgba(20,24,40,.35)'; k.shadowBlur = 5; k.shadowOffsetY = 1; k.fillStyle = '#fff'; k.beginPath(); k.arc(X, Y, 10, 0, 7); k.fill(); k.restore(); k.strokeStyle = 'rgba(20,24,40,.22)'; k.lineWidth = 1; k.stroke(); };
      if (b.flow) { const [X, Y] = toScreen(...b.flow); disc(X, Y); k.fillStyle = look.blue; for (const [u, v] of [[-4.5, -4.5], [0.8, -4.5], [-4.5, 0.8], [0.8, 0.8]]) { k.beginPath(); k.roundRect(X + u, Y + v, 3.8, 3.8, 1); k.fill(); } }
      if (b.turn) { const [X, Y] = toScreen(...b.turn); disc(X, Y); k.strokeStyle = look.blue; k.lineWidth = 1.7; k.lineCap = 'round'; k.beginPath(); k.arc(X, Y, 4.6, -0.6, 4.2); k.stroke(); k.beginPath(); k.moveTo(X + 4.6, Y - 6); k.lineTo(X + 4, Y - 2.4); k.lineTo(X + 0.6, Y - 3); k.stroke(); k.lineCap = 'butt'; }
      for (const d of b.dots || []) spot(k, d); }
  }
  for (const o of [target, hover && B.tool === 'line' ? hover : null]) if (o && get(o.id)) { const q = get(o.id); k.strokeStyle = look.blue; frameOf(k, q, 2); for (const p of sides(q)) { const [X, Y] = toScreen(p.x, p.y); k.fillStyle = '#fff'; k.lineWidth = 2; k.beginPath(); k.arc(X, Y, 5, 0, 7); k.fill(); k.stroke(); } }
  if (tag) { const t = tag[2], [x, y] = tag[3] && B.mouse ? [B.mouse[0] + 26, B.mouse[1]] : toScreen(tag[0], tag[1]); label(k, t, x - t.length * 3.4 - 6, y + 10, look.blue, '#fff', 11); }
  if (ghost) inBoard(k, () => { drawObject(k, ghost, { ...env, get: (id) => get(id), scale: z }); });
  if (act?.box) { const g = act.box, [x, y] = toScreen(g.x, g.y); k.fillStyle = look.blue; k.strokeStyle = look.blue; k.globalAlpha = 0.12; k.fillRect(x, y, g.w * z, g.h * z); k.globalAlpha = 1; k.lineWidth = 1; k.strokeRect(x, y, g.w * z, g.h * z); }
  if (act?.ink) { const { p, s, hl, line } = act.ink, q = line || p; inBoard(k, () => { outlined(k, s, inked({ t: 'pen', f: frameAt({ x: q[0], y: q[1], w: 0, h: 0 }) }, get, () => color(s.c)), hl ? 0.4 : 1, null, (k, more) => { trail(k, q, s.sw, hl, more); }); }); }
  if (act?.round) { const p = act.round; inBoard(k, () => { k.beginPath(); k.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) k.lineTo(p[i], p[i + 1]); k.closePath(); k.globalAlpha = 0.1; k.fillStyle = look.blue; k.fill(); k.globalAlpha = 1; k.strokeStyle = look.blue; k.lineWidth = 1.5 / z; k.setLineDash([6 / z, 5 / z]); k.stroke(); k.setLineDash([]); }); }
  if (act?.left) inBoard(k, () => { for (const { o, parts } of act.left.values()) for (const p of parts) outlined(k, o, inked(o, get, () => color(o.c)), o.hl ? 0.4 : 1, null, (k, more) => trail(k, p, o.sw, o.hl, more)); k.globalAlpha = 1; k.lineCap = 'butt'; });
  const wide = B.mouse && !space && !act?.pan ? ringOf() : 0; if (wide > 5) { k.strokeStyle = look.ink; k.globalAlpha = 0.6; k.lineWidth = 1.2; k.beginPath(); k.arc(B.mouse[0], B.mouse[1], wide / 2, 0, 7); k.stroke(); k.globalAlpha = 1; }
  k.strokeStyle = '#ec4899'; k.lineWidth = 1; for (const [x1, y1, x2, y2] of lines) { const [ax, ay] = toScreen(x1, y1), [bx, by] = toScreen(x2, y2); k.beginPath(); k.moveTo(ax, ay); k.lineTo(bx, by); k.stroke(); }
  for (const [x1, y1, x2, y2] of gaps) { const [ax, ay] = toScreen(x1, y1), [bx, by] = toScreen(x2, y2), t = ay === by ? [0, 5] : [5, 0]; k.beginPath(); k.moveTo(ax, ay); k.lineTo(bx, by); for (const [x, y] of [[ax, ay], [bx, by]]) { k.moveTo(x - t[0], y - t[1]); k.lineTo(x + t[0], y + t[1]); } k.stroke(); }
  if (act?.edge && far && lastE) { const [sx, sy] = at(lastE), m = 26, d = (v, n) => (v < m ? Math.min(1, (m - v) / m) : v > n - m ? -Math.min(1, (v - n + m) / m) : 0), dx = d(sx, B.size.w) * 14, dy = d(sy, B.size.h) * 14; if (dx || dy) { pan(dx, dy); act.move(lastE, ...toBoard(sx, sy), x0, y0); return true; } }
});
export const lastOverlay = () => overlays.push(cursors); // cursors of the others lie on top of everything
on('change', () => { if (hover && !get(hover.id)) hover = null; }); on('role', () => { if (!mayUse(B.tool)) setTool('select'); else stop(true); });
