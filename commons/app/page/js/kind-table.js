/* Tables on the page: drawn from one thing for the table and one for each cell that has something in it, so two people in different cells never
   meet. The numbers come from grid.js. Rows are as high as their text needs: that is worked out here and never saved, so it can't be undone by
   somebody else. Which cells are picked is known only to this page (B.cells); names of rows and columns, so that it survives a new row above. */
import * as G from './grid.js';
import { INNER, KINDS } from './kinds.js';
import { B, S, add, canEdit, covered, download, edit, gesture, get, inView, on, say, select, shift, toBoard, toScreen, unshift, watch } from './core.js';
import { FILLS, INKS, LIMITS, cellId, cleanProps, cleanText, newId } from '../shared/schema.js';
import { camFor, goTo, label, overlays, paint, showBox } from './view.js';
import { textAt, textSize, words } from './thing-text.js';
import { color, look } from './thing-look.js';
import { common, follow, paint as paintRun } from './rich.js';
import { finish, insertText, write } from './text.js';
import { Flow, move as moveThings } from './tools.js';

const PX = 10, PY = 7, FS = 14, TITLE = 16, CELLS = 'application/x-commons-cells';
const raw = (id) => B.sync.view.get(id), cellOf = (id) => { const c = raw(id); return c?.t === 'cell' ? c : undefined; };
const free = (o) => !!o && o.t === 'tab' && canEdit() && !o.lk;

// ---- where everything lies. Kept until a cell of the table changes; places count from the corner of the table.
const kept = new Map(), ticks = new Map(), whose = new Map(); // table -> {cl, rw, n, out (the rows as high as they are shown), L}; table -> number; cell -> table
watch((ids) => { if (!ids) { kept.clear(); whose.clear(); shown = new WeakMap(); return; } for (const id of ids) { const c = raw(id), t = c?.t === 'cell' ? c.o : whose.get(id); if (t) ticks.set(t, (ticks.get(t) || 0) + 1); } });
const standIn = (o, p) => { const q = p.cell || {}, head = o.hd && !p.r; return { id: p.id, t: 'text', x: p.x + PX, y: p.y + PY, w: Math.max(12, p.w - 2 * PX), h: p.h - 2 * PY, aw: 0, tx: q.tx || '', rt: q.rt, b: q.b || head ? 1 : 0, i: q.i || 0, u: q.u || 0, al: q.al || 'l', fs: q.fs || FS, c: q.tc || 'auto', bg: q.fl || (head ? 'softgray' : ''), tr: 0 }; };
function build(o, find) {
  const at0 = { ...o, x: 0, y: 0 }; let L = G.lay(at0, find), out = o.rw, h = null; const need = (p) => { p.text = standIn(o, p); p.th = textSize(p.text).h; return p.th + 2 * PY; };
  const grow = (r, v) => { h ||= o.rw.map((q) => q.h); if (v > h[r]) h[r] = v; }, tall = L.all.filter((p) => p.cell?.tx); for (const p of tall) if (p.rs === 1) { const n = need(p); if (n > o.rw[p.r].h) grow(p.r, n); }
  for (const p of tall) if (p.rs > 1) { const n = need(p), l = h || o.rw.map((q) => q.h), has = l.slice(p.r, p.r + p.rs).reduce((a, b) => a + b, 0); if (n > has) grow(p.r + p.rs - 1, l[p.r + p.rs - 1] + n - has); }
  if (h && h.some((v, i) => v > o.rw[i].h)) { out = o.rw.map((q, i) => (h[i] > q.h ? { ...q, h: h[i] } : q)); const was = new Map(L.all.map((p) => [p.id, p.th])); L = G.lay({ ...at0, rw: out }, find); for (const p of L.all) p.th = was.get(p.id); }
  for (const p of L.all) if (p.cell?.tx) { p.text = standIn(o, p); p.text.y = p.y + Math.max(PY, (p.h - p.th) / 2); p.text.h = p.th; }
  L.joined = L.all.some((p) => p.rs > 1 || p.cs > 1); return { L, out };
}
function kept1(o) {
  const n = ticks.get(o.id) || 0, had = kept.get(o.id); if (had && had.cl === o.cl && had.n === n && had.hd === o.hd && (had.rw === o.rw || had.out === o.rw)) return had;
  const v = { ...build(o, cellOf), cl: o.cl, rw: o.rw, hd: o.hd, n }; for (const p of v.L.all) if (p.cell) whose.set(p.id, o.id); if (kept.size > 400) kept.clear(); kept.set(o.id, v); return v;
}
export const layOf = (o) => kept1(o).L;
let shown = new WeakMap(); const real = (o) => { if (!o.cl.length || !o.rw.length) return o; const v = kept1(o), had = shown.get(o); if (had && had.rw === v.out) return had; const s = G.size({ cl: o.cl, rw: v.out }), r = { ...o, rw: v.out, w: s.w, h: s.h }; shown.set(o, r); return r; };
const placed = (o, p) => ({ x: o.x + p.x, y: o.y + p.y, w: p.w, h: p.h }), abs = (o, p) => ({ ...p.text, x: o.x + p.text.x, y: o.y + p.text.y });
export const cellsOf = (list) => { const t = new Set(list.filter((o) => o?.t === 'tab').map((o) => o.id)); return t.size ? [...B.sync.view.values()].filter((c) => c.t === 'cell' && t.has(c.o)) : []; }; // what belongs to these tables

// ---- drawing
function draw(c, o, env, s) {
  if (!o.cl.length || !o.rw.length) { c.strokeStyle = look.blue; c.lineWidth = 1 / s; c.strokeRect(o.x, o.y, o.w, o.h); return; }
  const own = env.get === get, L = own ? layOf(o) : build(o, env.get).L, view = env.live && s === B.cam.z ? { x: B.cam.x - o.x, y: B.cam.y - o.y, w: B.size.w / s, h: B.size.h / s } : null, line = o.bc ? color(o.bc) : look.light ? '#d3d3da' : '#3d3d47', w = L.xs[L.xs.length - 1], h = L.ys[L.ys.length - 1];
  const seen = view ? L.all.filter((p) => p.x < view.x + view.w && p.y < view.y + view.h && p.x + p.w > view.x && p.y + p.h > view.y) : L.all;
  c.save(); c.translate(o.x, o.y); c.fillStyle = look.card; c.fillRect(0, 0, w, h);
  let last = ''; for (const p of seen) { const f = p.cell?.fl || (o.hd && !p.r ? 'softgray' : ''); if (!f || f === 'none') continue; if (f !== last) { c.fillStyle = color(f) || look.card; last = f; } c.fillRect(p.x, p.y, p.w, p.h); }
  if (Math.min(w / o.cl.length, h / o.rw.length) * s > 3) { c.beginPath(); if (L.joined) for (const p of seen) c.rect(p.x, p.y, p.w, p.h); else { for (let i = 1; i < L.xs.length - 1; i++) { c.moveTo(L.xs[i], 0); c.lineTo(L.xs[i], h); } for (let i = 1; i < L.ys.length - 1; i++) { c.moveTo(0, L.ys[i]); c.lineTo(w, L.ys[i]); } } c.strokeStyle = line; c.lineWidth = Math.max(1, 0.6 / s); c.stroke(); }
  c.strokeStyle = line; c.lineWidth = Math.max(1.2, 0.8 / s); c.strokeRect(0, 0, w, h);
  if (FS * s > 1.6) for (const p of seen) if (p.text && p.id !== env.editing) words(c, p.text, s, env.rough);
  c.restore(); if (o.tx && !(env.editing && env.editing === o.id)) { const t = titleBox(o, env.live); if (t.fs * s > 3) words(c, t, s, env.rough); }
}
const titleBox = (o, live) => { const up = live && B.sel.size === 1 && B.sel.has(o.id) ? Math.max(10, 26 / B.cam.z) : 8; return { id: o.id + 't', t: 'text', aw: 1, w: Math.max(200, o.w), h: TITLE * 1.32, x: o.x, y: o.y - up - TITLE * 1.32, tx: o.tx, fs: TITLE, b: 1, i: 0, al: 'l', c: 'auto', bg: '', tr: 0 }; };

// ---- which cells are picked: {tab, a: [row, column], b: the other corner, k: 'c' or 'r' for whole columns or rows}
export function picks() {
  const q = B.cells; if (!q || B.sel.size !== 1 || !B.sel.has(q.tab)) return null; const o = get(q.tab); if (o?.t !== 'tab' || !o.cl.length || !o.rw.length) return null; const L = layOf(o), R = (i) => o.rw.findIndex((x) => x.i === i), C = (i) => o.cl.findIndex((x) => x.i === i), r1 = R(q.a[0]), r2 = R(q.b[0]), c1 = C(q.a[1]), c2 = C(q.b[1]);
  if (Math.min(r1, r2, c1, c2) < 0) return null; const a = L.at[r1][c1], b = L.at[r2][c2], box = q.k === 'c' ? G.box(L, L.at[0][c1], L.at[o.rw.length - 1][c2]) : q.k === 'r' ? G.box(L, L.at[r1][0], L.at[r2][o.cl.length - 1]) : G.box(L, a, b); return { o, L, T: raw(o.id), k: q.k, a, b, box, l: G.inside(L, box) };
}
export const unpick = () => { if (B.cells) { B.cells = null; say('sel'); paint(false); } };
const tell = () => { say('sel'); paint(false); }, spotIds = (o, p) => [o.rw[p.r].i, o.cl[p.c].i];
export function pick(o, a, b = a, k = '', quiet = false) { if (B.sel.size !== 1 || !B.sel.has(o.id)) select([o.id]); B.cells = { tab: o.id, a: spotIds(o, a), b: spotIds(o, b), k }; if (quiet) paint(false); else tell(); }
on('sel', () => { if (B.cells && !(B.sel.size === 1 && B.sel.has(B.cells.tab))) B.cells = null; });
const see = (o, p) => { const b = placed(o, p); if (!inView(b, -16 / B.cam.z) && b.w * B.cam.z < B.size.w && b.h * B.cam.z < B.size.h) showBox(b, 110, B.cam.z); };
function step1(P, dr, dc, more) { // one cell further; more: the other corner goes, so that more is picked
  const p = more ? P.b : P.a, r = dr > 0 ? p.r + p.rs : p.r + dr, c = dc > 0 ? p.c + p.cs : p.c + dc, q = P.L.at[r]?.[c]; if (!q) { if (!more && P.l.length > 1) pick(P.o, P.a); return false; } if (more) pick(P.o, P.a, q); else pick(P.o, q); see(P.o, q); return true;
}
function onward(P, back) { // Tab: the next one as one reads; after the last one comes a new row
  const i = P.L.all.findIndex((p) => p.id === P.a.id), q = P.L.all[i + (back ? -1 : 1)]; if (q) { pick(P.o, q); see(P.o, q); return; } if (back) return; if (put(P.o.id, 'r', P.o.rw.length)) { const o = get(P.o.id), L = layOf(o), n = L.at[o.rw.length - 1][0]; pick(o, n); see(o, n); }
}

// ---- writing in a cell
let quick = false; // begun by typing: the arrow keys go on to the next cell
const spot = (tab, id) => { const o = get(tab), p = o?.t === 'tab' && layOf(o).all.find((q) => q.id === id); return p ? { rt: [], ...(p.cell || {}), id, t: 'cell', o: tab, r: o.rw[p.r].i, c: o.cl[p.c].i, tx: p.cell?.tx || '', lk: o.lk } : null; };
export function writeIn(o, p, how = {}) {
  if (!free(o)) return false; const z = B.cam.z, b = placed(o, p); pick(o, p, p, '', true); if (p.w * z < 60 || (p.cell?.fs || FS) * z < 8) goTo(camFor(b, 90, 1)); else see(o, p); const ok = write(p.id, { spot: () => spot(o.id, p.id), holder: o.id, ...how }); quick = !!ok && !!how.add; return ok;
}
export const open = (o) => { const P = picks(); writeIn(o, P ? P.a : layOf(o).all[0]); };
function wordBox(v) { const o = get(v.o), p = o?.t === 'tab' && layOf(o).all.find((q) => q.id === v.id0); if (!p) return { ...v, t: 'text', x: 0, y: 0, w: 100, h: 20, aw: 0, al: 'l', fs: FS, c: 'auto' }; const t = { ...standIn(o, { ...p, cell: v }), id: 'writing' }, h = textSize(t).h; return { ...t, x: o.x + t.x, y: o.y + p.y + Math.max(PY, (p.h - h) / 2), h }; }
const saveCell = (v, { tx, rt }) => (raw(v.id) ? [['=', v.id, { tx, rt }]] : tx || rt.length ? [['+', { id: v.id, t: 'cell', o: v.o, r: v.r, c: v.c, tx, rt }]] : []);
const STEP = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
function cellKey(e) {
  const plain = !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey, on = (f) => { finish(); const P = picks(); if (P) f(P); return true; };
  if (e.key === 'Tab') return on((P) => onward(P, e.shiftKey)); if (e.key === 'Enter' && e.altKey) { insertText('\n'); return true; } if (e.key === 'Enter' && plain) return on((P) => step1(P, 1, 0)); if (quick && plain && STEP[e.key]) return on((P) => step1(P, ...STEP[e.key])); return false;
}
Object.assign(INNER, { cell: { name: 'Cell', style: ['b', 'i', 'u'], grips: 0, write: true, words: (v) => wordBox({ ...v, id0: B.editing || v.id }), save: saveCell, key: cellKey, max: 5000 } });
const placeOf = (id) => { const t = whose.get(id) || raw(id)?.o || id.slice(0, -8), o = get(t), p = o?.t === 'tab' && layOf(o).all.find((q) => q.id === id); return p ? { id, t: 'shape', k: 'rect', ...placed(o, p) } : null; }; // for the sign that somebody writes there

// ---- a key while the table is selected
function press(e, o) {
  const P = picks(), ctrl = e.ctrlKey || e.metaKey, k = e.key; if (!free(o)) return false; if (!P) { if ((k === 'Enter' || k === 'F2') && !ctrl && !e.shiftKey && !e.altKey) { pick(o, layOf(o).all[0]); see(o, layOf(o).all[0]); return true; } if (k.length === 1 && !ctrl && !e.altKey) return !!B.set.letters && writeIn(o, layOf(o).all[0], { add: k, all: true }); return false; }
  if (k === 'Escape') { unpick(); return true; } if (e.altKey) return false;
  if (STEP[k]) { const [dr, dc] = STEP[k]; if (ctrl) { const p = e.shiftKey ? P.b : P.a, q = P.L.at[dr ? (dr > 0 ? o.rw.length - 1 : 0) : p.r][dc ? (dc > 0 ? o.cl.length - 1 : 0) : p.c]; pick(o, e.shiftKey ? P.a : q, q); see(o, q); } else step1(P, dr, dc, e.shiftKey); return true; }
  if (k === 'Tab' && !ctrl) { onward(P, e.shiftKey); return true; } if (k === 'Enter' && !ctrl) { if (e.shiftKey) step1(P, -1, 0); else writeIn(o, P.a); return true; } if (k === 'F2') { writeIn(o, P.a); return true; }
  if ((k === 'Delete' || k === 'Backspace') && !ctrl) { if (P.k && !all(P)) drop(P, P.k); else clear(P); return true; } if (ctrl && !e.shiftKey && k.toLowerCase() === 'a') { pick(o, P.L.at[0][0], P.L.at[o.rw.length - 1][o.cl.length - 1]); return true; }
  if (k.length === 1 && !ctrl && B.set.letters) { writeIn(o, P.a, { add: k, all: true }); return true; } return false;
}
const all = (P) => P.box.r1 === 0 && P.box.c1 === 0 && P.box.r2 === P.o.rw.length - 1 && P.box.c2 === P.o.cl.length - 1;

// ---- changes
const run = (id, steps, no) => { if (!free(get(id))) return false; if (!steps) { if (no) S.toast(no, { kind: 'warn' }); return false; } return steps.length ? edit(steps, { gesture: gesture() }) : false; };
const TORN = 'Split the joined cells first', FULL = '200 rows, 50 columns and 2,500 cells at most';
export const put = (id, k, i, n = 1) => run(id, G.insert(raw(id), cellOf, k, i, n), FULL);
export function insertBeside(P, k, after) { const [a, b] = k === 'c' ? [P.box.c1, P.box.c2] : [P.box.r1, P.box.r2], n = b - a + 1, i = after ? b + 1 : a; if (!put(P.o.id, k, i, n)) return; const o = get(P.o.id), L = layOf(o); if (k === 'c') pick(o, L.at[0][i], L.at[0][i + n - 1], 'c'); else pick(o, L.at[i][0], L.at[i + n - 1][0], 'r'); }
export function drop(P, k) { const [a, b] = k === 'c' ? [P.box.c1, P.box.c2] : [P.box.r1, P.box.r2]; if (run(P.o.id, G.remove(P.T, cellOf, k, a, b - a + 1), 'A table keeps one row and one column')) unpick(); }
export const clear = (P) => run(P.o.id, P.l.filter((p) => p.cell?.tx).map((p) => ['=', p.id, { tx: '', rt: [] }]));
function moveMany(id, k, a, n, to) { // rows or columns a..a+n-1 go before the place `to`
  const T0 = raw(id); let T = T0; if (to >= a && to <= a + n) return; for (let j = 0; j < n; j++) { const s = G.move(T, cellOf, k, to > a ? a : a + j, to > a ? to : to + j); if (!s) { run(id, null, TORN); return; } if (s.length) T = { ...T, ...s[0][2] }; } const f = k === 'c' ? 'cl' : 'rw'; run(id, [['=', id, { [f]: T[f] }]]);
}
export function shiftLines(P, k, by) { const [a, b, m] = k === 'c' ? [P.box.c1, P.box.c2, P.o.cl.length] : [P.box.r1, P.box.r2, P.o.rw.length], to = by < 0 ? a - 1 : b + 2; if (to >= 0 && to <= m) moveMany(P.o.id, k, a, b - a + 1, to); }
export const joinUp = (P) => { if (run(P.o.id, G.join(P.T, cellOf, P.box))) { const o = get(P.o.id); pick(o, layOf(o).at[P.box.r1][P.box.c1]); } };
export const splitUp = (P) => run(P.o.id, P.l.flatMap((p) => G.split(p) || []));
function sort(P, down) { // the rows by the words in this column; a heading stays on top, empty ones go to the end
  const T = P.T, c = P.a.c, from = T.hd ? 1 : 0; if (P.L.all.some((p) => p.rs > 1)) { run(T.id, null, TORN); return; } const l = T.rw.slice(from).map((x, i) => [P.L.at[i + from][c].cell?.tx?.trim() || '', i, x]).sort((p, q) => (!p[0] || !q[0] ? !p[0] - !q[0] : p[0].localeCompare(q[0], undefined, { numeric: true, sensitivity: 'base' }) * (down ? -1 : 1)) || p[1] - q[1]); run(T.id, [['=', T.id, { rw: [...T.rw.slice(0, from), ...l.map((q) => q[2])] }]]);
}
const wide = (o, L, c) => { let w = 60; for (const p of L.all) if (p.c === c && p.cs === 1 && p.text) w = Math.max(w, textSize({ ...p.text, id: 'measure', aw: 1 }).w + 2 * PX); return Math.min(600, w + 1); };
function fit(o, k, i) { const T = raw(o.id), P = picks(), L = layOf(o), many = P?.k === k && (k === 'c' ? i >= P.box.c1 && i <= P.box.c2 : i >= P.box.r1 && i <= P.box.r2) ? (k === 'c' ? [P.box.c1, P.box.c2] : [P.box.r1, P.box.r2]) : [i, i]; let N = T; for (let j = many[0]; j <= many[1]; j++) N = { ...N, ...G.resize(N, k, j, k === 'c' ? wide(o, L, j) : 32)[0][2] }; run(o.id, [['=', o.id, k === 'c' ? { cl: N.cl, w: N.w } : { rw: N.rw, h: N.h }]]); }
function even(P, k) { const T = P.T, [f, s, a, b] = k === 'c' ? ['cl', 'w', P.box.c1, P.box.c2] : ['rw', 'h', P.box.r1, P.box.r2], src = k === 'c' ? P.o.cl : P.o.rw, v = Math.round(src.slice(a, b + 1).reduce((n, q) => n + q[s], 0) / (b - a + 1)), l = T[f].map((q, i) => (i >= a && i <= b ? { ...q, [s]: v } : q)); run(T.id, [['=', T.id, { [f]: l, [s]: l.reduce((n, q) => n + q[s], 0) }]]); }
export const heading = (o) => run(o.id, [['=', o.id, { hd: o.hd ? 0 : 1 }]]);
export const border = (o, c) => run(o.id, [['=', o.id, { bc: c === 'auto' ? '' : c }]]);

// ---- the looks of cells
const BIT = { b: 1, i: 2, u: 4 }; const has = (p, k) => !!(p.cell?.[k] || (p.cell?.rt?.length && common(p.cell.tx, p.cell.rt, 0, p.cell.tx.length).bits & BIT[k]));
export function dress(patch) { // no part of a text keeps a look of its own for what is set now
  const P = picks(); if (!P) return false; const off = Object.keys(BIT).reduce((n, k) => (k in patch ? n | BIT[k] : n), 0), steps = [];
  for (const p of P.l) { const q = p.cell, v = { ...(typeof patch === 'function' ? patch(p) : patch) }; if (!q) { if (Object.values(v).some(Boolean)) steps.push(G.step(P.T, p.r, p.c, { tx: '', ...v })); continue; } if (q.rt?.length && (off || 'tc' in patch)) Object.assign(v, { tx: q.tx, rt: paintRun(q.tx, q.rt, 0, q.tx.length, { off, ...('tc' in patch ? { colour: '' } : {}) }) }); steps.push(['=', p.id, v]); } return run(P.o.id, steps);
}
export const sizeIn = (p) => p.cell?.fs || FS;
export const flagOn = (k) => { const P = picks(), l = P ? P.l.filter((p) => p.cell?.tx) : []; return BIT[k] && (l.length ? l.every((p) => has(p, k)) : !!P?.a.cell?.[k]); };
export const flagCells = (k) => { if (!BIT[k] || !picks()) return false; dress({ [k]: flagOn(k) ? 0 : 1 }); return true; };
export const lookOf = (k) => { const P = picks(); if (!P) return undefined; const f = (p) => p.cell?.[k] || (k === 'al' ? 'l' : k === 'fs' ? FS : ''), v = f(P.l[0]); return P.l.every((p) => f(p) === v) ? v : undefined; };
const bar = (o) => { const P = picks(); return [o.hd, o.bc, P && [P.l.length, P.k, P.l.length < 60 && P.l.map((p) => [p.cs + p.rs > 2, ...['fl', 'tc', 'fs', 'al', 'b', 'i', 'u'].map((k) => p.cell?.[k] || 0), p.cell?.rt])]]; };

// ---- menus
export function rowsMenu(P) {
  const n = (k) => (k === 'c' ? P.box.c2 - P.box.c1 : P.box.r2 - P.box.r1) + 1, many = (k, one, l) => (n(k) > 1 ? `${n(k)} ${l}` : one), C = many('c', 'column', 'columns'), R = many('r', 'row', 'rows'), joined = P.l.some((p) => p.cs + p.rs > 2);
  return [...(P.k !== 'c' ? [{ text: `New ${R} above`, icon: 'up', run: () => insertBeside(P, 'r', false) }, { text: `New ${R} below`, icon: 'down', run: () => insertBeside(P, 'r', true) }] : []), ...(P.k !== 'r' ? [{ text: `New ${C} to the left`, icon: 'left', run: () => insertBeside(P, 'c', false) }, { text: `New ${C} to the right`, icon: 'right', run: () => insertBeside(P, 'c', true) }] : []), '-',
    ...(P.l.length > 1 ? [{ text: 'Join these cells', icon: 'joincells', run: () => joinUp(P) }] : []), ...(joined ? [{ text: 'Split into single cells', icon: 'splitcells', run: () => splitUp(P) }] : []),
    ...(P.k !== 'r' ? [{ text: 'Sort rows, A to Z', icon: 'updown', run: () => sort(P, false) }, { text: 'Sort rows, Z to A', run: () => sort(P, true) }, { text: 'As wide as the words', run: () => fit(P.o, 'c', P.a.c) }] : []), ...(P.k !== 'r' && n('c') > 1 ? [{ text: 'All equally wide', run: () => even(P, 'c') }] : []), ...(P.k !== 'c' && n('r') > 1 ? [{ text: 'All equally high', run: () => even(P, 'r') }] : []),
    ...(P.k === 'c' ? [{ text: 'Move to the left', disabled: !P.box.c1, run: () => shiftLines(P, 'c', -1) }, { text: 'Move to the right', disabled: P.box.c2 === P.o.cl.length - 1, run: () => shiftLines(P, 'c', 1) }] : P.k === 'r' ? [{ text: 'Move up', disabled: !P.box.r1, run: () => shiftLines(P, 'r', -1) }, { text: 'Move down', disabled: P.box.r2 === P.o.rw.length - 1, run: () => shiftLines(P, 'r', 1) }] : []), '-',
    { text: 'Empty', disabled: !P.l.some((p) => p.cell?.tx), run: () => clear(P) }, ...(P.k !== 'c' ? [{ text: `Delete ${R}`, icon: 'trash', danger: true, disabled: n('r') >= P.o.rw.length, run: () => drop(P, 'r') }] : []), ...(P.k !== 'r' ? [{ text: `Delete ${C}`, icon: 'trash', danger: true, disabled: n('c') >= P.o.cl.length, run: () => drop(P, 'c') }] : [])];
}
function menu(o, [x, y]) { // the right mouse button on a cell
  if (!free(o) || !o.cl.length || !o.rw.length) return null; const p = G.hit(layOf(o), x - o.x, y - o.y); if (!p) return null; let P = picks(); if (!P || !P.l.some((q) => q.id === p.id)) { pick(o, p); P = picks(); } return P && [{ text: 'Write in it', icon: 'edit', count: 'Enter', run: () => writeIn(get(o.id), P.a) }, ...rowsMenu(P)];
}
export const saveCsv = (o) => { const T = raw(o.id); download((o.tx || 'Table') + '.csv', new Blob(['\ufeff' + G.write(G.texts(T, cellOf))], { type: 'text/csv' })); };

// ---- under the hand. A selected table: press a cell, drag over several; its borders can be pulled
const cellAt = (o, x, y) => (o.cl.length && o.rw.length ? G.hit(layOf(o), x - o.x, y - o.y) : null);
function at(o, x, y) {
  const p = cellAt(o, x, y); if (!p?.text) return null; const T = textAt(abs(o, p), x, y); if (!T?.check) return T; const [a] = T.check;
  return { run: () => { const q = cellOf(p.id); if (!free(get(o.id)) || !q) return false; edit([['=', q.id, { tx: q.tx.slice(0, a + 1) + (q.tx[a + 1] === 'x' ? ' ' : 'x') + q.tx.slice(a + 2), rt: q.rt || [] }]], { gesture: gesture() }); return true; } };
}
const twice = (o, x, y, e) => { const p = cellAt(o, x, y); if (!p || !free(o)) return false; writeIn(o, p, p.cell?.tx ? { at: [e.clientX, e.clientY] } : {}); return true; };
let tapAt = 0, tapOn = ''; const twiceOn = (key) => { const t = performance.now(), y = tapOn === key && t - tapAt < 400; tapAt = y ? 0 : t; tapOn = key; return y; };
function grab(o, x, y, had, e) {
  if (!had || !free(o) || B.sel.size !== 1 || !o.cl.length || !o.rw.length) return null; const L = layOf(o), pull = G.edge(L, x - o.x, y - o.y, (e?.pointerType === 'touch' ? 10 : 5) / B.cam.z); if (pull) return resizing(o, pull);
  const p = cellAt(o, x, y); if (!p) return null; const P = picks(), from = e?.shiftKey && P ? P.a : p; let last = null;
  return { edge: true, tap() { const T = at(get(o.id) || o, x, y); if (T?.run) { T.run(); return; } if (T?.link && (e?.ctrlKey || P?.a.id === p.id)) { B.openLink?.(T.link); return; } if (from === p && twiceOn(p.id)) { writeIn(get(o.id), p, p.cell?.tx ? { at: [e.clientX, e.clientY] } : {}); return; } pick(o, from, p); },
    move(ev, X, Y) { const now = get(o.id); if (!now) return; const l = layOf(now), q = G.hit(l, Math.max(0, Math.min(now.w - 0.01, X - now.x)), Math.max(0, Math.min(now.h - 0.01, Y - now.y))); if (q && q.id !== last) { last = q.id; const a = l.all.find((z) => z.id === from.id); if (a) pick(now, a, q, '', true); } }, up: tell, cancel: tell };
}
function resizing(o, { k, i }) {
  const T = raw(o.id), L = layOf(o), flow = new Flow([o.id]), start = k === 'c' ? L.xs[i] + o.x : L.ys[i] + o.y, f = k === 'c' ? 'cl' : 'rw', s = k === 'c' ? 'w' : 'h'; let steps = [];
  return { tap() { if (twiceOn(k + i + o.id)) fit(get(o.id), k, i); }, move(e, x, y) { steps = G.resize(T, k, i, (k === 'c' ? x : y) - start); shift(o.id, steps[0][2]); flow.push(steps); mark = { k, i, size: true }; paint(); }, up() { unshift(); mark = null; if (steps.length) flow.end(steps); }, cancel() { unshift(); mark = null; flow.back([['=', o.id, { [f]: T[f], [s]: T[s] }]]); } };
}
function hand(o, x, y) { if (!free(o) || B.sel.size !== 1 || !B.sel.has(o.id) || !o.cl.length) return ''; const q = G.edge(layOf(o), x - o.x, y - o.y, 5 / B.cam.z); return q ? (q.k === 'c' ? 'col-resize' : 'row-resize') : at(o, x, y) ? 'pointer' : 'cell'; }

// ---- the strips beside a selected table: whole columns and rows, their order, and new ones at the plus
let mark = null, strip = ''; const NEAR = 5, FAR = 20;
function strips0() {
  if (B.tool !== 'select' || B.sel.size !== 1 || B.editing || B.crop || !canEdit()) return null; const o = get([...B.sel][0]); if (!free(o) || !o.cl.length || !o.rw.length || covered(o)) return null; const z = B.cam.z, w = o.w * z, h = o.h * z; if (w < 40 || h < 24) return null; const [x, y] = toScreen(o.x, o.y); return { o, L: layOf(o), x, y, w, h, z };
}
const nearest = (l, v, z) => { let n = 0; l.forEach((q, i) => { if (Math.abs(q * z - v) < Math.abs(l[n] * z - v)) n = i; }); return n; };
function stripAt(sx, sy) {
  const b = strips0(); if (!b) return null; const X = sx - b.x, Y = sy - b.y, up = Y <= -NEAR && Y >= -FAR, left = X <= -NEAR && X >= -FAR; if (up && left) return { b, k: 'all' };
  const on1 = (k, l, v) => { const i = nearest(l, v, b.z), n = l.length - 1, gap = Math.min(i ? (l[i] - l[i - 1]) * b.z : 1e9, i < n ? (l[i + 1] - l[i]) * b.z : 1e9); if (Math.abs(l[i] * b.z - v) <= Math.min(7, gap * 0.25)) return { b, k, add: i }; let j = 0; while (j < n - 1 && l[j + 1] * b.z <= v) j++; return { b, k, i: j }; };
  if (up && X >= -4 && X <= b.w + 4) return on1('c', b.L.xs, X); if (left && Y >= -4 && Y <= b.h + 4) return on1('r', b.L.ys, Y); if (X >= b.w + 9 && X <= b.w + 24 && Y >= 0 && Y <= b.h) return { b, k: 'c', add: b.o.cl.length, end: true }; if (Y >= b.h + 9 && Y <= b.h + 24 && X >= 0 && X <= b.w) return { b, k: 'r', add: b.o.rw.length, end: true }; return null;
}
const line1 = (o, k, i, j = i) => { const L = layOf(o); return k === 'c' ? [L.at[0][i], L.at[0][j]] : [L.at[i][0], L.at[j][0]]; };
export function strips(sx, sy) { // a press there
  const h = stripAt(sx, sy); if (!h) return null; const { k, b: { o, L } } = h, id = o.id;
  if (k === 'all') { let m = null; const [x, y] = toBoard(sx, sy); return { edge: true, tap: () => pick(get(id), L.at[0][0], L.at[o.rw.length - 1][o.cl.length - 1]), move(e, X, Y) { unpick(); m ||= moveThings(e, x, y); m?.move(e, X, Y); }, up: (e) => m?.up(e), cancel: () => m?.cancel() }; }
  if (h.add !== undefined) { const f = () => { if (put(id, k, h.add)) { const n = get(id); pick(n, ...line1(n, k, h.add), k); } }; return { tap: f, up: f }; }
  const P = picks(), i = h.i, [a, z] = P?.k === k ? (k === 'c' ? [P.box.c1, P.box.c2] : [P.box.r1, P.box.r2]) : [-1, -1], c = k === 'c', here = (X, Y) => { const n = get(id), l = c ? layOf(n).xs : layOf(n).ys, v = c ? X - n.x : Y - n.y; return { l, v }; };
  if (i >= a && i <= z && z - a + 1 < (c ? o.cl : o.rw).length) { let to = -1; return { edge: true, tap: () => pick(get(id), ...line1(get(id), k, i), k), move(e, X, Y) { const { l, v } = here(X, Y); to = nearest(l, v, 1); if (to >= a && to <= z + 1) to = -1; mark = { k, to, a, z }; paint(false); }, up() { mark = null; if (to >= 0) moveMany(id, k, a, z - a + 1, to); paint(); }, cancel() { mark = null; paint(); } }; }
  return { edge: true, tap(e) { const s = B.shiftDown && P?.k === k ? (c ? P.a.c : P.a.r) : i; pick(get(id), ...line1(get(id), k, s, i), k); }, move(e, X, Y) { const { l, v } = here(X, Y); let j = 0; while (j < l.length - 2 && l[j + 1] <= v) j++; pick(get(id), ...line1(get(id), k, i, j), k, true); }, up: tell, cancel: tell };
}
addEventListener('pointerdown', (e) => { B.shiftDown = e.shiftKey; }, true);
on('mouse', () => { const h = B.mouse && B.sel.size === 1 && !B.dragging ? stripAt(...B.mouse) : null, now = h ? `${h.k}${h.add ?? ''}/${h.i ?? ''}/${h.end || ''}` : ''; if (now !== strip) { strip = now; paint(false); } });

overlays.push((k) => {
  const P = picks(), z = B.cam.z, blue = look.blue; if (P) { const { o, L, box } = P, [x, y] = toScreen(o.x + L.xs[box.c1], o.y + L.ys[box.r1]), w = (L.xs[box.c2 + 1] - L.xs[box.c1]) * z, h = (L.ys[box.r2 + 1] - L.ys[box.r1]) * z; if (P.l.length > 1) { k.fillStyle = blue; k.globalAlpha = 0.12; k.fillRect(x, y, w, h); k.globalAlpha = 1; } k.strokeStyle = blue; k.lineWidth = 2; k.strokeRect(x, y, w, h); if (P.l.length > 1) { const a = placed(o, P.a), [ax, ay] = toScreen(a.x, a.y); k.lineWidth = 1; k.strokeRect(ax + 1.5, ay + 1.5, a.w * z - 3, a.h * z - 3); } }
  const b = strips0(); if (!b) return; const { o, L, x, y, w, h } = b, col = P?.box || { r1: 0, r2: -1, c1: 0, c2: -1 }, hot = !B.dragging && B.mouse ? stripAt(...B.mouse) : null, grey = look.light ? '#e4e4ea' : '#2c2c35', dark = look.light ? '#c9c9d3' : '#454552', S1 = FAR - NEAR - 2;
  const cellBox = (px, py, pw, ph, lit, warm) => { k.fillStyle = lit ? blue : warm ? dark : grey; k.beginPath(); k.roundRect(px + 0.75, py + 0.75, Math.max(1, pw - 1.5), Math.max(1, ph - 1.5), 4); k.fill(); };
  for (let i = 0; i < o.cl.length; i++) cellBox(x + L.xs[i] * z, y - FAR + 1, (L.xs[i + 1] - L.xs[i]) * z, S1, i >= col.c1 && i <= col.c2, hot?.k === 'c' && hot.i === i); for (let i = 0; i < o.rw.length; i++) cellBox(x - FAR + 1, y + L.ys[i] * z, S1, (L.ys[i + 1] - L.ys[i]) * z, i >= col.r1 && i <= col.r2, hot?.k === 'r' && hot.i === i);
  cellBox(x - FAR + 1, y - FAR + 1, S1, S1, !!P && all(P), hot?.k === 'all'); const plus = (px, py, on, r) => { k.strokeStyle = on ? '#fff' : look.ink; k.lineWidth = 1.6; k.lineCap = 'round'; k.beginPath(); k.moveTo(px - r, py); k.lineTo(px + r, py); k.moveTo(px, py - r); k.lineTo(px, py + r); k.stroke(); k.lineCap = 'butt'; };
  if (!B.dragging) { for (const [K, bx, by, bw, bh] of [['c', x + w + 9, y, 14, h], ['r', x, y + h + 9, w, 14]]) { const on = hot?.end && hot.k === K; k.globalAlpha = on ? 1 : 0.75; k.fillStyle = on ? blue : grey; k.beginPath(); k.roundRect(bx, by, bw, bh, 5); k.fill(); plus(bx + bw / 2, by + bh / 2, on, 4); k.globalAlpha = 1; }
    if (hot && hot.add !== undefined && !hot.end) { const c = hot.k === 'c', v = (c ? L.xs : L.ys)[hot.add] * z, px = c ? x + v : x - (NEAR + FAR) / 2, py = c ? y - (NEAR + FAR) / 2 : y + v; k.strokeStyle = blue; k.lineWidth = 2; k.beginPath(); if (c) { k.moveTo(px, y); k.lineTo(px, y + h); } else { k.moveTo(x, py); k.lineTo(x + w, py); } k.stroke(); k.fillStyle = blue; k.beginPath(); k.arc(px, py, 9, 0, 7); k.fill(); plus(px, py, true, 4); } }
  if (mark?.to >= 0) { const c = mark.k === 'c', v = (c ? L.xs : L.ys)[mark.to] * z; k.strokeStyle = blue; k.lineWidth = 4; k.beginPath(); if (c) { k.moveTo(x + v, y - FAR); k.lineTo(x + v, y + h + 4); } else { k.moveTo(x - FAR, y + v); k.lineTo(x + w + 4, y + v); } k.stroke(); }
  if (mark?.size) { const c = mark.k === 'c', v = (c ? L.xs[mark.i + 1] : L.ys[mark.i + 1]), n = Math.round(v - (c ? L.xs[mark.i] : L.ys[mark.i])); k.strokeStyle = blue; k.lineWidth = 2; k.beginPath(); if (c) { k.moveTo(x + v * z, y); k.lineTo(x + v * z, y + h); } else { k.moveTo(x, y + v * z); k.lineTo(x + w, y + v * z); } k.stroke(); if (B.mouse) label(k, String(n), B.mouse[0] + 14, B.mouse[1] + 14, blue, '#fff', 11); }
});

// ---- new tables, and what comes from and goes to spreadsheets
export const newTable = (rows, cols, more = {}) => G.make(newId(), 0, 0, Math.max(1, Math.min(G.MOST.r, rows)), Math.max(1, Math.min(G.MOST.c, cols)), more);
const clean = (rows) => rows.map((r) => r.map((v) => (cleanText(v, 5000) || '').trim()));
export function tableFrom(rows, [x, y], more = {}) { // a new table with these words, its middle at x, y
  rows = clean(rows).filter((r, i, l) => r.some(Boolean) || i < l.length - 1); if (!rows.length) return []; const C = Math.min(G.MOST.c, Math.max(...rows.map((r) => r.length))), R = Math.min(G.MOST.r, rows.length, Math.floor(G.MOST.cells / C)); if (R < rows.length || rows.some((r) => r.length > C)) S.toast('Only a part of it fits: ' + FULL, { kind: 'warn' });
  const T = newTable(R, C, more); T.cl = T.cl.map((c, i) => { let w = 60; for (const r of rows.slice(0, 80)) if (r[i]) w = Math.max(w, textSize({ id: 'measure', t: 'text', tx: r[i], fs: FS, aw: 1, w: 10, h: 10, b: 0, i: 0, al: 'l' }).w + 2 * PX + 6); return { ...c, w: Math.min(320, Math.ceil(w)) }; }); T.w = T.cl.reduce((n, c) => n + c.w, 0); T.x = Math.round(x - T.w / 2); T.y = Math.round(y - T.h / 2);
  const cells = rows.slice(0, R).flatMap((r, j) => r.slice(0, C).map((tx, i) => tx && G.step(T, j, i, { tx })[1]).filter(Boolean)); return add([T, ...cells], { gesture: gesture() });
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function words1(o, box) { // {text, html, own} for the clipboard: the picked cells, or the whole table
  const T = raw(o.id), L = layOf(o), b = box || { r1: 0, c1: 0, r2: o.rw.length - 1, c2: o.cl.length - 1 }, rows = G.texts(T, cellOf, b), own = [], tr = [];
  for (let r = b.r1; r <= b.r2; r++) { const line = [], td = []; for (let c = b.c1; c <= b.c2; c++) { const p = L.at[r][c], first = p.r === r && p.c === c, q = first ? p.cell : null; line.push(q ? Object.fromEntries(['tx', 'rt', 'b', 'i', 'u', 'al', 'fs', 'fl', 'tc'].filter((k) => q[k] !== undefined).map((k) => [k, q[k]])) : { tx: '' }); if (first) td.push(`<td${p.cs > 1 ? ` colspan="${p.cs}"` : ''}${p.rs > 1 ? ` rowspan="${p.rs}"` : ''}>${q?.b ? '<b>' : ''}${esc(q?.tx || '').replace(/\n/g, '<br>')}${q?.b ? '</b>' : ''}</td>`); } own.push(line); tr.push(`<tr>${td.join('')}</tr>`); }
  return { text: G.write(rows, '\t'), html: `<table>${tr.join('')}</table>`, own: JSON.stringify(own) };
}
export function copyCells(d) { const P = picks(); if (!P) return false; const w = words1(P.o, P.box); d.setData('text/plain', w.text); try { d.setData('text/html', w.html); d.setData(CELLS, w.own); } catch { /* this browser takes only text */ } return true; }
export const cutCells = () => { const P = picks(); if (P) clear(P); };
const looks = (v) => { const p = {}; for (const k of ['tx', 'rt', 'b', 'i', 'u', 'al', 'fs', 'fl', 'tc']) if (v?.[k] !== undefined && !((k === 'fl') && v[k] && v[k][0] !== '#' && !FILLS.includes(v[k])) && !(k === 'tc' && v[k] && v[k][0] !== '#' && !INKS.includes(v[k]))) p[k] = v[k]; try { return cleanProps('cell', p) || { tx: '' }; } catch { return { tx: '' }; } };
const tabbed = (s) => (/\t/.test(s) || /^"/.test(s) ? G.read(/\t/.test(s) ? s : s + '\t').map((r) => (/\t/.test(s) ? r : r.slice(0, -1).length ? [r[0]] : r)) : s.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((l) => [l]));
export function pasteCells(d) { // into the table, from the picked cell on; it grows when it has to
  const P = picks(); if (!P || !free(P.o)) return false; let rows = null, own = ''; try { own = d.getData(CELLS); } catch { /* an old browser */ } if (own) try { const l = JSON.parse(own); if (Array.isArray(l) && l.length && l.every(Array.isArray)) rows = l.slice(0, G.MOST.r).map((r) => r.slice(0, G.MOST.c).map(looks)); } catch { /* not ours after all */ }
  if (!rows) { const s = d.getData('text/plain'); if (!s) return false; rows = clean(tabbed(s)).map((r) => r.map((tx) => ({ tx, rt: [] }))); } if (!rows.length || !rows[0].length) return false;
  const { T, L, o } = P, one = rows.length === 1 && rows[0].length === 1; if (one && P.l.length > 1) { run(o.id, P.l.map((p) => G.step(T, p.r, p.c, rows[0][0]))); return true; }
  const { r1, c1 } = P.box, grow = G.fill(T, cellOf, r1, c1, rows.map((r) => r.map((v) => v.tx || ' '))).filter((s) => s[1] === T.id), N = grow.length ? { ...T, ...grow[0][2] } : T, steps = [...grow]; let end = [r1, c1];
  rows.forEach((r, j) => r.forEach((v, i) => { const y = r1 + j, x = c1 + i, p = L.at[y]?.[x]; if (y >= N.rw.length || x >= N.cl.length || (p && (p.r !== y || p.c !== x))) return; end = [Math.max(end[0], y), Math.max(end[1], x)]; if (v.tx || Object.keys(v).length > 2 || cellOf(G.idOf(N, y, x))) steps.push(G.step(N, y, x, { rt: [], ...v })); }));
  if (r1 + rows.length > N.rw.length || c1 + Math.max(...rows.map((r) => r.length)) > N.cl.length) S.toast('Only a part of it fits: ' + FULL, { kind: 'warn' }); if (run(o.id, steps)) { const n = get(o.id), l = layOf(n); pick(n, l.at[r1][c1], l.at[end[0]][end[1]]); } return true;
}

const texts = (o) => [o.tx, ...(o.cl.length && o.rw.length ? layOf(o).all.map((p) => p.cell?.tx || '') : [])].filter(Boolean).join('\n');
const swap = (o, to) => { const out = [], t = to(o.tx, LIMITS.title, false); if (t !== null) out.push(['=', o.id, { tx: t }]); for (const c of cellsOf([o])) { const tx = c.tx && to(c.tx, 5000, true); if (typeof tx === 'string') out.push(['=', c.id, { tx, rt: tx && c.rt?.length ? follow(c.tx, c.rt, tx) : [] }]); } return out; };
const size = (o, p) => { const s = G.scale(o, p.w, p.h)[2]; return { x: p.x, y: p.y, ...s }; };
const titleKey = (e) => { if (e.key === 'Enter' || e.key === 'Tab') { finish(); return true; } return false; };
export const rename = (id) => { unpick(); write(id); };
Object.assign(KINDS.tab, { real, draw, at, twice, grab, hand, press, open, menu, bar, texts, swap, size, place: placeOf, key: titleKey, words: (v) => ({ ...titleBox({ ...v, tx: v.tx }, true), id: v.id, aw: 0 }), save: (o, v) => [['=', o.id, { tx: v.tx.replace(/\s+/g, ' ').trim().slice(0, LIMITS.title) }]], pin: (o) => [o.x + o.w, o.y] });
