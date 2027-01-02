/* Mind maps: thoughts (t: 'node') that hang on one another by p. Where they lie comes from mind.js and is worked out anew on every page, so two
   people who write in one map never pull it to and fro; the saved place counts for the middle of a map and for what somebody put down by hand.
   The middle one keeps what holds for its whole map, in fields that mean nothing else there: va its lines ('' curved, 't' straight, 'b' with corners),
   sd where its branches go (0 both sides, 1 right, -1 left), fr: nothing in it is arranged by itself. fs 0: as big as its level says. */
import { B, S, add, boxOf, canEdit, edit, frameAt, gesture, get, inView, on, round, select, selected, toBoard, toScreen, watch } from './core.js';
import { KINDS } from './kinds.js';
import { arrange, branch, family, sides, target } from './mind.js';
import { blend, color, dark, look } from './thing-look.js';
import { FONT, textAt, textSize, words } from './thing-text.js';
import { follow } from './rich.js';
import { finish, flush, reLay, writtenNow, write } from './text.js';
import { overlays, paint, ring, showBox } from './view.js';
import { remove } from './acts.js';
import { cleanText, LIMITS, newId } from '../shared/schema.js';

const HUES = ['orange', 'green', 'violet', 'teal', 'pink', 'blue', 'red', 'yellow'], FS = [20, 16, 14], PAD = [[22, 12], [14, 7], [10, 5]], GAP = 60, step = (l) => Math.min(l, 2);
const raw = (id) => B.sync.view.get(id), same = (a, b) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;

// ---- all maps of the board, worked out once after each change
let N = null; const none = { all: new Map(), kids: new Map(), tops: [], par: new Map(), top: new Map(), deep: new Map(), at: new Map(), hid: new Set() };
watch((ids) => { if (!N) return; if (!ids) { N = null; return; } for (const id of ids) if (N.all.has(id) || raw(id)?.t === 'node') { N = null; return; } });
function now() {
  if (N) return N; const l = []; if (!B.sync) return none; for (const o of B.sync.view.values()) if (o.t === 'node') l.push(o); if (!l.length) return (N = none);
  const f = family(l), par = new Map(), top = new Map(), deep = new Map(), at = new Map(), hid = new Set();
  for (const t of f.tops) {
    const map = [], todo = [[t, 0, false]]; while (todo.length) { const [n, d, h] = todo.pop(); map.push(n); top.set(n.id, t.id); deep.set(n.id, d); if (h) hid.add(n.id); for (const k of f.kids.get(n.id)) { par.set(k.id, n.id); todo.push([k, d + 1, h || !!n.cd]); } }
    if (map.length < 2) { at.set(t.id, { x: t.x, y: t.y, side: 0 }); continue; } for (const [id, p] of arrange(t.fr ? map.map((n) => (n === t ? n : { ...n, fr: 1 })) : map, { oneSide: t.sd || 0 })) at.set(id, p);
  } return (N = { ...f, par, top, deep, at, hid });
}
export const topOf = (id) => get(now().top.get(id) || id);
const isTop = (id) => !now().par.has(id), upOf = (id) => get(now().par.get(id)), sideOf = (id) => now().at.get(id)?.side || 0, level = (id) => now().deep.get(id) || 0, loose = (id) => isTop(id) || !!raw(id).fr || !!raw(now().top.get(id)).fr;
const kidsOf = (id, side = 0) => (now().kids.get(id) || []).filter((k) => !side || sideOf(k.id) === side).map((k) => get(k.id)); // side counts under the middle one only
export const train = (id) => { const out = [], go = (i) => { for (const k of now().kids.get(i) || []) { out.push(k.id); go(k.id); } }; go(id); return out; }; // everything that hangs on it
export const isNode = (o) => o?.t === 'node', hangs = (o) => isNode(o) && !isTop(o.id), mapIds = (o) => [now().top.get(o.id), ...train(now().top.get(o.id))]; // mapIds: its whole map
export const home1 = (o) => (isNode(o) ? topOf(o.id) : o); // what decides in which frame it lies: a map lies in one as a whole
const placed = new WeakMap(); // the thing as saved -> the same at its place
function real(o) { const p = now().at.get(o.id); if (!p || same(p, o)) return o; let v = placed.get(o); if (!v || !same(v, p)) placed.set(o, v = { ...o, x: round(p.x), y: round(p.y) }); return v; }
// The saved places of a map made the same as the shown ones: before something in it is put down by hand, since that is kept in relation to what it hangs on
function even(ids, but = new Set()) { const steps = [], done = new Set(); for (const id of ids) { const t = now().top.get(id); if (!t || done.has(t)) continue; done.add(t); for (const n of [t, ...train(t)]) if (!but.has(n)) { const o = raw(n), p = now().at.get(n); if (!same(o, p)) steps.push(['=', n, { x: round(p.x), y: round(p.y) }]); } } return steps; }
export const loosened = (id, set) => { const p = now().par.get(id); return !!p && !set.has(p); }; // moved without what it hangs on
export const evenFor = (ids) => { const set = new Set(ids), l = ids.filter((id) => isNode(raw(id)) && loosened(id, set)); return l.length ? even(l, set) : []; };

// ---- how big, which colour
function size(o, l) { const [px, py] = PAD[step(l)], fs = o.fs || FS[step(l)], most = Math.max(320, fs * 16), t = { t: 'text', id: 'measure', tx: o.tx || '', rt: o.rt, fs, b: o.b, i: o.i, ff: o.ff, lh: o.lh, al: 'l', aw: 1, x: 0, y: 0, w: 0, h: 0 }; let s = textSize(t); if (s.w > most) s = { w: most, h: textSize({ ...t, aw: 0, w: most }).h }; return { w: Math.max(l ? 40 : 60, s.w) + 2 * px, h: s.h + 2 * py }; }
const grown = (o, l = level(o.id), side = sideOf(o.id)) => { const s = size(o, l); return { x: round(side > 0 ? o.x : side < 0 ? o.x + o.w - s.w : o.x + (o.w - s.w) / 2), y: round(o.y + (o.h - s.h) / 2), ...s }; }; // the middle one grows to both sides, the others away from it
export function fit(o, p) { const g = grown({ ...o, ...p }), r = raw(o.id); return { ...p, w: g.w, h: g.h, ...(r && loose(o.id) ? { x: round(r.x + g.x - o.x), y: round(r.y + g.y - o.y) } : {}) }; } // p: new words or looks
const up = (o, find) => { const L = now(), p = L.all.has(o.id) ? L.par.get(o.id) : o.p, q = p && find(p); return isNode(q) ? q : null; };
export const thoughtSize = (o) => FS[step(level(o.id))]; // of one that has no size of its own
export function hueOf(o, find = get) { let q = o; for (let n = 0; q && n < 200; n++) { if (q.c && q.c !== 'auto') return q.c; q = up(q, find); } return 'blue'; }
const deepOf = (o, find) => { if (now().all.has(o.id)) return level(o.id); let n = 0, q = o; while (n < 3 && (q = up(q, find))) n++; return n; };
const nextHue = (id, taken = []) => { const l = [...kidsOf(id).map((k) => k.c), ...taken]; return [...HUES].sort((a, b) => l.filter((c) => c === a).length - l.filter((c) => c === b).length || HUES.indexOf(a) - HUES.indexOf(b))[0]; };
const back = (o, l, hue) => (l ? (l > 1 ? look.card : hue === 'white' ? look.card : blend(color(hue), look.light ? '#ffffff' : '#1a1a20', look.light ? 0.2 : 0.32)) : color(hue));

// ---- drawing
const boxes = new WeakMap();
function inner(o, l, hue) { // the box of its words
  let b = boxes.get(o); if (b && b.l === l && b.hue === hue && b.light === look.light) return b.v; const [px, py] = PAD[step(l)], ink = l ? look.ink : dark(color(hue)) ? '#ffffff' : '#1d1d1f';
  const w = Math.max(o.w, size(o, l).w); // letters a little wider on this PC than where it was measured: over the edge a little, never a second line that has no room
  const v = { t: 'text', id: o.id, x: o.x + px - (w - o.w) / 2, y: o.y + py, w: w - 2 * px, h: o.h - 2 * py, aw: 0, tx: o.tx, rt: o.rt, fs: o.fs || FS[step(l)], al: o.al, b: o.b, i: o.i, u: o.u, xs: o.xs, ff: o.ff, lh: o.lh, c: ink }; boxes.set(o, { l, hue, light: look.light, v }); return v;
}
const wordBox = (o) => { const v = { ...o, ...grown(o) }; return inner(v, level(o.id), hueOf(o)); };
function way(c, p, n, kind) { // the line from what it hangs on
  const [x1, y1, cx, , , , x2, y2] = branch(p, n); c.beginPath(); c.moveTo(x1, y1); if (kind === 't') c.lineTo(x2, y2);
  else if (kind === 'b') { const r = Math.min(10, Math.abs(y2 - y1) / 2, Math.abs(cx - x1)); c.arcTo(cx, y1, cx, y2, r); c.arcTo(cx, y2, x2, y2, r); c.lineTo(x2, y2); } else c.bezierCurveTo(cx, y1, cx, y2, x2, y2); c.stroke();
}
const pillAt = (o) => { const s = sideOf(o.id) || (kidsOf(o.id, 1).length || !kidsOf(o.id).length ? 1 : -1); return [s > 0 ? o.x + o.w + 13 : o.x - 13, o.y + o.h / 2]; };
function draw(c, o, env, s) {
  const l = deepOf(o, env.get), P = up(o, env.get), hue = hueOf(o, env.get), h = color(hue); if (env.live && env.editing === o.id) { const t = writtenNow(); if (t?.id === o.id) o = { ...o, ...grown({ ...o, tx: t.tx, rt: t.rt }) }; }
  if (P && !(mark && lifted.has(o.id) && !lifted.has(P.id))) { let t = P; for (let n = 0, q; n < 200 && (q = up(t, env.get)); n++) t = q; c.strokeStyle = h; c.lineWidth = l > 1 ? 2 : 3; c.lineJoin = c.lineCap = 'round'; way(c, P, o, t.va); }
  const full = c.globalAlpha; if (mark && lifted.has(o.id)) c.globalAlpha = full * 0.6; // what is under it stays to be seen
  c.beginPath(); if (env.rough || o.h * s < 5) c.rect(o.x, o.y, o.w, o.h); else c.roundRect(o.x, o.y, o.w, o.h, Math.min(l ? 9 : 16, o.h / 2)); c.fillStyle = back(o, l, hue); c.fill(); if (l) { c.strokeStyle = h; c.lineWidth = l > 1 ? 1.25 : 2; c.stroke(); }
  if (env.editing !== o.id) words(c, inner(o, l, hue), s, env.rough);
  if (o.cd && now().kids.get(o.id)?.length) pill(c, ...pillAt(o), 1, h, String(train(o.id).length), s); c.globalAlpha = full;
}
function pill(c, x, y, z, h, text, s = 1) { const r = 9 * z; c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = h; c.fill(); if (r * s < 4) return; c.fillStyle = dark(h) ? '#ffffff' : '#1d1d1f'; c.font = `700 ${(text.length > 2 ? 8 : 11) * z}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, x, y + 0.5 * z); }

// ---- new thoughts
const free = (o) => isNode(o) && canEdit() && !o.lk, fresh = new Set(); // fresh: just made and still without a word
function seat(P, side, s) { const l = kidsOf(P.id).filter((k) => sideOf(k.id) === side), low = l.length ? Math.max(...l.map((k) => k.y + k.h)) + 16 : P.y + P.h / 2 - s.h / 2; return { x: round(side > 0 ? P.x + P.w + GAP : P.x - GAP - s.w), y: round(low) }; }
export const lesser = (id) => topOf(id).sd || (kidsOf(id, 1).length <= kidsOf(id, -1).length ? 1 : -1); // the side of the middle one with less on it
// Places in the order of brothers and sisters: n of them before the i-th of l
function rowOf(l, i, n) { const a = l[i - 1]?.no, b = l[i]?.no; if (a === undefined) return { at: b === undefined ? 0 : b - n, by: 1, steps: [] }; if (b === undefined) return { at: a + 1, by: 1, steps: [] }; const by = (b - a) / (n + 1); return by > 1e-4 ? { at: a + by, by, steps: [] } : { at: i, by: 1, steps: l.map((k, j) => ['=', k.id, { no: j < i ? j : j + n }]) }; }
export function plant(pid, i, side = 0, more = {}, g = gesture()) { // a new one under pid, before the i-th on its side
  const P = get(pid); if (!free(P)) return null; const l = level(pid) + 1, sd = l === 1 ? side || lesser(pid) : sideOf(pid), sibs = kidsOf(pid, l === 1 ? sd : 0), r = rowOf(sibs, i ?? sibs.length, 1), v = { t: 'node', p: pid, no: r.at, sd: l === 1 ? sd : 0, tx: '', fs: 0, al: 'l', b: 0, i: 0, c: l === 1 ? nextHue(pid) : 'auto', f: P.f || '', ...more }, s = size(v, l);
  const steps = [...r.steps, ...(P.cd ? [['=', pid, { cd: 0 }]] : [])]; if (steps.length) edit(steps, { gesture: g }); const [o] = add([{ ...v, ...s, ...seat(P, sd, s) }], { gesture: g }); return o || null;
}
const start = (o, g) => { if (!o) return; fresh.add(o.id); see(o.id); write(o.id, { gesture: g }); }, see = (id) => { const b = boxOf(get(id)); if (!inView(b, -16 / B.cam.z)) showBox(b, 120, B.cam.z); };
export function child(id, side) { const g = gesture(); if (B.editing) finish(); if (get(id)) start(plant(id, undefined, side, {}, g), g); }
export function sibling(id, after = true) { if (B.editing) finish(); if (!get(id)) return; if (isTop(id)) { child(id); return; } const P = now().par.get(id), sd = isTop(P) ? sideOf(id) : 0, i = kidsOf(P, sd).findIndex((k) => k.id === id), g = gesture(); start(plant(P, i + (after ? 1 : 0), sd, {}, g), g); }
export const newMap = (x, y, more = {}) => { const v = { t: 'node', p: '', no: 0, tx: 'Main idea', fs: 0, al: 'c', b: 1, i: 0, c: 'blue', ...more }, s = size(v, 0); return { ...v, ...s, x: round(x - s.w / 2), y: round(y - s.h / 2) }; };
export function startMap(x, y) { const g = gesture(), [o] = add([newMap(x, y)], { gesture: g }); if (o) write(o.id, { gesture: g, all: true }); return o; }

// ---- hanging somewhere else
function hang(ids, pid, i, side, c) { // -> steps: these, with all that hangs on them, before the i-th under pid
  const set = new Set(ids), t = level(pid), P = get(pid), r = rowOf(kidsOf(pid, t ? 0 : side).filter((k) => !set.has(k.id)), i, ids.length), steps = [...r.steps], used = [];
  if (P.cd) steps.push(['=', pid, { cd: 0 }]);
  ids.forEach((id, n) => { const o = get(id), was = level(id), p = { p: pid, no: r.at + n * r.by, sd: t ? 0 : side, fr: 0, f: P.f || '' }; if (!was) { p.b = 0; p.va = ''; if (o.al === 'c') p.al = 'l'; } if (t) { if (was < 2) p.c = 'auto'; } else if (was !== 1) { p.c = c || nextHue(pid, used); used.push(p.c); } steps.push(['=', id, { ...p, ...(step(was) === step(t + 1) ? {} : size({ ...o, ...p }, t + 1)) }]); steps.push(...levels(id, t + 1 - was, P.f || '')); });
  return steps;
}
function levels(id, by, f) { const out = []; for (const k of train(id)) { const o = get(k), l = level(k), p = {}; if (step(l) !== step(l + by)) Object.assign(p, size(o, l + by)); if (f !== (o.f || '')) p.f = f; if (Object.keys(p).length) out.push(['=', k, p]); } return out; } // what hangs on it comes to another level
export function outdent(id, g = gesture()) { const P = now().par.get(id), G = now().par.get(P); if (!G || !free(get(id))) return false; const sd = isTop(G) ? sideOf(P) : 0, i = kidsOf(G, sd).findIndex((k) => k.id === P) + 1; return edit(hang([id], G, i, sd), { gesture: g }); }
export function indent(id, g = gesture()) { const P = now().par.get(id); if (!P || !free(get(id))) return false; const l = kidsOf(P, isTop(P) ? sideOf(id) : 0), q = l[l.findIndex((k) => k.id === id) - 1]; return !!q && edit(hang([id], q.id, kidsOf(q.id).length, 0), { gesture: g }); }
function between(id) { const P = now().par.get(id), sd = isTop(P) ? sideOf(id) : 0, i = kidsOf(P, sd).findIndex((k) => k.id === id), g = gesture(), c = raw(id).c, o = plant(P, i, sd, isTop(P) ? { c } : {}, g); if (o) { edit(hang([id], o.id, 0, 0), { gesture: g }); start(o, g); } } // a new one between it and what it hangs on
export function own(id) { // it leaves its map and becomes the middle of a map below
  const o = get(id); if (!hangs(o) || !free(o)) return; const m = mapIds(o).filter((q) => !now().hid.has(q)).map(get), t = topOf(id), l = [id, ...train(id)], g = gesture(), p = { p: '', no: 0, sd: 0, fr: 0, b: 1, al: 'c', c: hueOf(o), va: t.va || '' }, s = size({ ...o, ...p }, 0), dx = t.x + t.w / 2 - o.x - o.w / 2, dy = Math.max(...m.map((q) => q.y + q.h)) + 80 - o.y, used = [];
  const steps = l.map((k) => { const q = get(k); return ['=', k, { x: round(q.x + dx), y: round(q.y + dy) }]; }); Object.assign(steps[0][2], p, s, { x: round(t.x + t.w / 2 - s.w / 2) }); for (const k of kidsOf(id)) { const c = k.c !== 'auto' ? k.c : HUES.find((h) => !used.includes(h)) || HUES[used.length % 8]; used.push(c); steps.find((q) => q[1] === k.id)[2] = { ...steps.find((q) => q[1] === k.id)[2], c, sd: sideOf(k.id) }; }
  const more = new Map(levels(id, -level(id), t.f || '').map((q) => [q[1], q[2]])); for (const q of steps) Object.assign(q[2], more.get(q[1])); edit(steps, { gesture: g }); const f = frameAt(get(id)); if (f !== (get(id).f || '')) edit(l.map((k) => ['=', k, { f }]), { gesture: g }); select([id]); showBox(boxOf(get(id)), 160, B.cam.z);
}
export function only(id) { const P = now().par.get(id), o = get(id); if (!P || !free(o)) return; const l = kidsOf(id).map((k) => k.id), sd = isTop(P) ? sideOf(id) : 0, i = kidsOf(P, sd).findIndex((k) => k.id === id), g = gesture(); if (l.length) edit(hang(l, P, i, sd, hueOf(o)), { gesture: g }); remove([id], { gesture: g }); select([l[0] || P]); } // what hangs on it stays, one level higher
export function away1(id) { const P = now().par.get(id), l = P ? kidsOf(P, isTop(P) ? sideOf(id) : 0) : [], i = l.findIndex((k) => k.id === id), n = (l[i + 1] || l[i - 1])?.id || P; remove([id]); if (n && get(n)) select([n]); }

// ---- folding, and what holds for a whole map
export function fold(ids, v) { const l = ids.map(get).filter((o) => free(o) && now().kids.get(o.id)?.length); if (!l.length) return; v ??= l.some((o) => !o.cd) ? 1 : 0; edit(l.map((o) => ['=', o.id, { cd: v }]), { gesture: gesture() }); const s = [...B.sel]; if (s.some((id) => now().hid.has(id))) select([...new Set(s.map((id) => { while (now().hid.has(id)) id = now().par.get(id); return id; }))]); }
const tops = () => [...new Set(selected().filter(isNode).map((o) => now().top.get(o.id)))].map(get);
export const lineKind = (va) => edit(tops().map((t) => ['=', t.id, { va }]), { gesture: gesture() });
export function setSides(sd) { const steps = []; for (const t of tops()) { steps.push(['=', t.id, { sd }]); const l = kidsOf(t.id); if (!sd && new Set(l.map((k) => sideOf(k.id))).size < 2) for (const [id, s] of sides(t, l.map((k) => ({ ...k, sd: 0 })))) steps.push(['=', id, { sd: s }]); } edit(steps, { gesture: gesture() }); }
export function auto(y) { const steps = []; for (const t of tops()) if (y) { for (const id of train(t.id)) if (raw(id).fr) steps.push(['=', id, { fr: 0 }]); steps.push(['=', t.id, { fr: 0 }]); } else steps.push(...even([t.id]), ['=', t.id, { fr: 1 }]); edit(steps, { gesture: gesture() }); }
export function arrangeAgain() { const steps = []; for (const t of tops()) { const l = [t.id, ...train(t.id)].map(raw), at = arrange(l.map((n) => ({ ...n, fr: 0 })), { oneSide: t.sd || 0 }); for (const n of l) { if (n.id === t.id) continue; const p = at.get(n.id), q = {}; if (n.fr) q.fr = 0; if (t.fr && !same(n, p)) Object.assign(q, { x: round(p.x), y: round(p.y) }); if (Object.keys(q).length) steps.push(['=', n.id, q]); } } if (!steps.length) S.toast('It is in order already'); edit(steps, { gesture: gesture() }); }
export const byHand = () => tops().some((t) => train(t.id).some((id) => raw(id).fr) || t.fr);

// ---- keys
const ARROW = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function walk(o, dx, dy) {
  const s = sideOf(o.id), mid = (q) => q.y + q.h / 2, near = (l) => l.sort((a, b) => Math.abs(mid(a) - mid(o)) - Math.abs(mid(b) - mid(o)))[0]; let n = null;
  if (dx) { if (s && dx !== s) n = upOf(o.id); else { if (o.cd) { if (free(o)) fold([o.id], 0); else return; } n = near(kidsOf(o.id, s ? 0 : dx)); } }
  else if (s) { const l = [...now().deep].filter(([id, d]) => d === level(o.id) && id !== o.id && !now().hid.has(id) && now().top.get(id) === now().top.get(o.id) && sideOf(id) === s).map(([id]) => get(id)).filter((q) => (mid(q) - mid(o)) * dy > 0); n = near(l); }
  if (n) { select([n.id]); see(n.id); }
}
function press(e, o) {
  if (e.ctrlKey || e.metaKey || e.altKey) return false; const a = ARROW[e.key]; if (a && !e.shiftKey) { walk(o, ...a); return true; } if (!free(o)) return false;
  if (e.key === 'Tab') { if (e.shiftKey) outdent(o.id); else child(o.id); return true; } if (e.key === 'Enter') { sibling(o.id, !e.shiftKey); return true; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && !e.shiftKey) { away1(o.id); return true; } return false;
}
function writeKey(e, o, w) { // while it is written: Return the next one, Tab one that hangs on it; Return without a word ends
  if (e.ctrlKey || e.metaKey || e.altKey) return false; const id = o.id, bare = !w.tx.trim();
  if (e.key === 'Tab') { if (e.shiftKey || (bare && !isTop(id))) { flush(); if (e.shiftKey ? outdent(id, w.g) : indent(id, w.g)) { reLay(); see(id); } return true; } child(id); return true; }
  if (e.key === 'Enter' && !e.shiftKey) { if (bare) finish(); else sibling(id); return true; } return false;
}
function left(o, g) { // writing has ended: a new one without a word goes again
  if (!fresh.delete(o.id) || o.tx.trim() || now().kids.get(o.id)?.length) return; const P = now().par.get(o.id); edit([['-', o.id]], { gesture: g }); if (P && get(P)) select([P]);
}
function beside(o, dx, dy) { if (dy) sibling(o.id, dy > 0); else { const s = sideOf(o.id); if (s && dx !== s) between(o.id); else child(o.id, dx); } return true; }

// ---- in the hand: where it would hang when it is let go
let mark = null, lifted = new Set();
export function liftNodes(ids, x0, y0) {
  const set = new Set(ids), heads = ids.filter((id) => isNode(raw(id)) && !set.has(now().par.get(id))).sort((a, b) => get(a).y - get(b).y); if (!heads.length) return null; const pure = ids.every((id) => isNode(raw(id))), top = heads.some(isTop), h = get(heads[0]), mx = h.x + h.w / 2, my = h.y + h.h / 2, was = new Map(ids.map((id) => { const o = raw(id), q = get(id); return [id, isNode(o) ? { x: q.x, y: q.y, fr: o.fr || 0 } : null]; }));
  const others = pure && !(top && heads.length > 1), end = () => { mark = null; lifted = new Set(); }; lifted = set;
  return {
    even: () => evenFor(ids),
    over(x, y, e) {
      mark = null; if (!others || e.ctrlKey || e.metaKey) return false; const l = []; for (const n of now().all.values()) if (!set.has(n.id) && !now().hid.has(n.id) && !n.lk) { const q = get(n.id); if (inView(boxOf(q), 200 / B.cam.z)) l.push(q); }
      const [X, Y] = top ? [x, y] : [mx + x - x0, my + y - y0], hit = (o) => X >= o.x && X <= o.x + o.w && Y >= o.y && Y <= o.y + o.h, t = target(l, heads[0], X, Y, top ? 1 : 160); if (!t) return false; let P = get(t.p); const out = sideOf(t.p), over1 = upOf(t.p);
      if (out && over1 && !hit(P) && (out > 0 ? X <= P.x + P.w : X >= P.x)) { t.p = over1.id; P = over1; } // above or below one: beside it, not under it
      if ((top || topOf(t.p).fr) && !(X >= P.x && X <= P.x + P.w && Y >= P.y && Y <= P.y + P.h)) return false;
      const T = level(t.p), side = T ? 0 : topOf(t.p).sd || (X >= P.x + P.w / 2 ? 1 : -1), kin = kidsOf(t.p, side).filter((k) => !set.has(k.id)); let i = 0; while (i < kin.length && kin[i].y + kin[i].h / 2 < Y) i++; mark = { p: t.p, i, side, kin, w: h.w }; return true;
    },
    drop() { const m = mark; end(); return m && now().all.has(m.p) ? hang(heads.filter((id) => raw(id)), m.p, m.i, m.side) : null; },
    back(steps) { end(); return steps.map((s) => (was.get(s[1]) ? ['=', s[1], was.get(s[1])] : s)); },
  };
}
export const landing = () => mark && { p: mark.p, i: mark.i, side: mark.side }; // for the tests
overlays.push((k) => {
  if (!B.sync) return; const z = B.cam.z, P = mark && get(mark.p); if (P) {
    const s = mark.side || sideOf(P.id) || 1, { kin, i } = mark, a = kin[i - 1], b = kin[i], y = a && b ? (a.y + a.h + b.y) / 2 : a ? a.y + a.h + 9 : b ? b.y - 9 : P.y + P.h / 2, w = Math.min(mark.w, 160), x = s > 0 ? P.x + P.w + GAP : P.x - GAP - w; k.strokeStyle = k.fillStyle = look.blue; k.lineWidth = 2; ring(k, P, 4);
    const [X, Y] = toScreen(x, y), [px, py] = toScreen(s > 0 ? P.x + P.w : P.x, P.y + P.h / 2), ex = s > 0 ? X : X + w * z, m = (px + ex) / 2; k.lineWidth = 3; k.beginPath(); k.moveTo(px, py); k.bezierCurveTo(m, py, m, Y, ex, Y); k.stroke(); k.beginPath(); k.roundRect(X, Y - 4, w * z, 8, 4); k.fill();
  }
  if (canEdit() && !B.dragging && !B.editing) for (const id of B.sel) { const o = get(id); if (!isNode(o) || o.cd || o.lk || now().hid.has(id) || !now().kids.get(id)?.length) continue; const [x, y] = toScreen(...pillAt(o)); pill(k, x, y, z, color(hueOf(o)), '−', 1); }
});
export function foldPin(sx, sy) { // the round sign at its side folds it
  if (!B.sync || !canEdit() || B.editing || !now().all.size) return null; const [x, y] = toBoard(sx, sy), r = Math.max(10, 11 / B.cam.z); for (const n of now().all.values()) { if (!(n.cd || B.sel.has(n.id)) || n.lk || now().hid.has(n.id) || !now().kids.get(n.id).length) continue; const [X, Y] = pillAt(get(n.id)); if (Math.hypot(X - x, Y - y) <= r) return { tap: () => { select([n.id]); fold([n.id]); }, up() {} }; } return null;
}

export function touched() { // before a step back: gives what to select after it, without what only had its saved place set right and what hangs on a selected one
  const was = new Map(now().all); return (ids) => { const l = ids.filter((id) => { const o = raw(id), b = was.get(id); return !isNode(o) || !b || loose(id) || Object.keys({ ...o, ...b }).some((k) => k !== 'x' && k !== 'y' && JSON.stringify(o[k]) !== JSON.stringify(b[k])); }), s = new Set(l), out = l.filter((id) => !s.has(now().par.get(id))); return out.length ? out : ids; };
}

// ---- as a list: with each level further in, and back
export function outline(ids) { const set = new Set(ids), out = [], go = (id, d) => { const o = get(id); out.push('\t'.repeat(d) + (o.tx || '').replace(/\s*\n\s*/g, ' ').trim()); for (const k of now().kids.get(id)) go(k.id, d + 1); }; for (const id of ids) if (isNode(raw(id)) && !set.has(now().par.get(id))) go(id, 0); return out.join('\n'); }
export function listOf(text, flat = false) { // -> [{d, tx}] or null when it is not a list with levels
  const l = text.replace(/\r\n?/g, '\n').split('\n').filter((s) => s.trim()); if (!l.length || l.length > 3000 || l.some((s) => /\S.*\t/.test(s)) || (!flat && l.filter((s) => /[{};]\s*$|=>|^\s*<\/?\w|^\s*(?:import|const|let|var|def|function|class|return|if|for)\b.*[(:={]/.test(s)).length > l.length * 0.15)) return null; const deep = [], out = [];
  for (const s of l) { let n = 0; for (const c of /^\s*/.exec(s)[0]) n += c === '\t' ? 4 : 1; while (deep.length && deep[deep.length - 1] >= n) deep.pop(); deep.push(n); const tx = (cleanText(s.replace(/^\s*(?:[-*+•–◦▪]|\d+[.)])\s+/, ''), LIMITS.text) || '').trim(); if (tx) out.push({ d: deep.length - 1, tx }); }
  return out.length && (flat || out.some((r) => r.d)) ? out : null;
}
export function treeOf(rows, x, y, P = null) { // nodes for such a list: a map of their own around x, y, or under P
  const one = !P && rows.filter((r) => !r.d).length === 1 && !rows[0].d, g = [], add1 = (tx, p, l, more = {}) => { const v = { id: newId(), t: 'node', z: 0, p, no: g.length, sd: 0, tx, fs: 0, al: 'l', b: 0, i: 0, c: 'auto', x: 0, y: 0, ...more }; Object.assign(v, size(v, l)); g.push(v); return v; };
  let top = P; if (!P) { top = add1(one ? rows[0].tx : 'Main idea', '', 0, { b: 1, al: 'c', c: 'blue' }); top.x = round(x - top.w / 2); top.y = round(y - top.h / 2); }
  const l0 = P ? level(P.id) + 1 : 1, line = [], first = [], last = P ? Math.max(0, ...kidsOf(P.id).map((k) => k.no + 1)) : 0, taken = []; for (const r of one ? rows.slice(1).map((q) => ({ ...q, d: Math.max(0, q.d - 1) })) : rows) { const d = Math.min(r.d, line.length), v = add1(r.tx, d ? line[d - 1].id : top.id, l0 + d); v.no += last; line.length = d; line.push(v); if (!d) first.push(v); if (l0 + d === 1) { v.c = P ? nextHue(P.id, taken) : HUES[(first.length - 1) % 8]; taken.push(v.c); } }
  if (l0 === 1) { const s = P ? null : sides(top, first); first.forEach((v, i) => { v.sd = s ? s.get(v.id) : topOf(P.id).sd || (i < first.length / 2 ? 1 : -1); }); }
  if (P) { const s = l0 === 1 ? 0 : sideOf(P.id), at = arrange([{ ...P, p: '', fr: 0, cd: 0 }, ...g], { oneSide: s }), dy = kidsOf(P.id).length ? seat(P, s || 1, { w: 0, h: 0 }).y - Math.min(...g.map((v) => at.get(v.id).y)) : 0; for (const v of g) { const p = at.get(v.id); Object.assign(v, { f: P.f || '', x: round(p.x), y: round(p.y + dy) }); } } else for (const [id, p] of arrange(g)) { const v = g.find((q) => q.id === id); v.x = round(p.x); v.y = round(p.y); if (id !== top.id && !v.sd) v.sd = 0; } return g;
}
export function plantList(rows, at, P = null) { const g = gesture(), l = treeOf(rows, ...at, P); if (!P) { const f = frameAt(l[0]); for (const v of l) v.f = f; } else if (P.cd) edit([['=', P.id, { cd: 0 }]], { gesture: g }); const out = add(l, { gesture: g, select: false }); if (out.length) select([P ? P.id : out[0].id]); return out; }

// ---- copies: one whose thought above stays behind becomes the middle of its own map; a duplicate hangs beside the first
export const topped = (o) => (hangs(o) ? { ...o, p: '', no: 0, sd: 0, fr: 0, b: 1, al: 'c', c: hueOf(o), ...size({ ...o, b: 1 }, 0) } : o);
export function kin(list, made) { // list: what is copied, made: the copies in the same order
  const set = new Set(list.map((o) => o.id)); return made.map((v, n) => { const o = list[n]; if (!o || !hangs(o) || set.has(now().par.get(o.id))) return v; const P = now().par.get(o.id), l = kidsOf(P, isTop(P) ? sideOf(o.id) : 0), i = l.findIndex((k) => k.id === o.id), b = l[i + 1]?.no; return { ...v, p: P, no: b === undefined ? o.no + 1 : (o.no + b) / 2, f: o.f || '' }; });
}

Object.assign(KINDS.node, { real, draw, at: (o, x, y) => textAt(inner(o, level(o.id), hueOf(o)), x, y), words: wordBox, key: writeKey, press, left, beside, train, away: (o) => now().hid.has(o.id) && !lifted.has(o.id), pin: (o) => [o.x + o.w, o.y], fit: (o) => fit(o, {}), save: (o, v) => { const p = fit(o, v), s = sideOf(o.id), by = p.w - o.w; return [['=', o.id, p], ...(s && Math.abs(by) > 0.5 && raw(now().top.get(o.id)).fr ? train(o.id).map((k) => ['=', k, { x: round(raw(k).x + s * by) }]) : [])]; }, // where nothing is arranged, what hangs on it keeps its distance
  swap: (o, to) => { const tx = to(o.tx, LIMITS.text); return tx === null ? [] : [['=', o.id, fit(o, { tx, rt: follow(o.tx, o.rt || [], tx) })]]; }, bar: (o) => { const t = topOf(o.id); return [o.cd, now().kids.get(o.id)?.length, t?.va, t?.sd, t?.fr, byHand()]; },
  size: (o, p) => (p.fs ? { fs: p.fs, ...size({ ...o, fs: p.fs }, level(o.id)), ...(isTop(o.id) ? { x: p.x, y: p.y } : {}) } : isTop(o.id) ? { x: p.x, y: p.y } : {}), wide: (o) => { const p = upOf(o.id); return p ? Math.max(Math.abs(p.x - o.x) + p.w, Math.abs(p.y - o.y) + p.h) + 20 : 24; } });
on('drag', () => { if (!B.dragging && mark) { mark = null; lifted = new Set(); paint(); } });
