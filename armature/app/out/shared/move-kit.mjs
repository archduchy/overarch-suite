// The ground the movement effects stand on. Numbers only: no window, no Math.random, nothing remembered from the picture before.
//
// A LAYER is one number of a part (a place or a turn along one axis) at every moment. The first one reads the keys, and every effect makes a new one from the one before it:
//   at(t)          the value at any time, in any order of asking
//   nodes(a, b)    moments between which the value runs (nearly) straight
//   jumps(a, b)    moments at which it jumps; the new value is there AT that moment, the old one JUST before it
//   marks(a, b)    moments worth a key when the movement is written down as keyframes
//   moves()        its movements, each from one rest to the next: see move()
//   span           [first, last]: from the first key of the part to its last one, for Loop; null without keys
//   still          true when it never changes
import { shownAt } from "./shake.mjs";
/** Two moments nearer than this are one (as in the app's own evaluate); JUST before a jump is far enough away to see the old value. */
export const SAME = 1e-6, JUST = 3e-6, NEAR = 4e-6;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const own = (o, k) => o != null && Object.hasOwn(o, k);
export const mod = (v, d) => (v % d + d) % d;
/** The first place in a sorted list whose number is not below t. */
export function from(list, t) { let a = 0, b = list.length; while (a < b) { const m = a + b >> 1; if (list[m] < t) a = m + 1; else b = m; } return a; }
export const between = (list, a, b) => list.slice(from(list, a), from(list, b));
/** Two sorted lists as one; a moment that is in both is there once. */
function merged(a, b) { const out = []; let i = 0, j = 0; while (i < a.length && j < b.length) { const x = a[i], y = b[j]; if (x <= y) { out.push(x); i++; if (x === y) j++; } else { out.push(y); j++; } } while (i < a.length) out.push(a[i++]); while (j < b.length) out.push(b[j++]); return out; }
const sorted = (l) => { for (let i = 1; i < l.length; i++) if (l[i] < l[i - 1]) return [...l].sort((a, b) => a - b); return l; };
export const joined = (...lists) => joinedAll(lists);
/** The same for a list of lists, as many as there are: a loop of a short stretch has some hundred thousand. */
export function joinedAll(lists) { const l = lists.filter((x) => x.length).map(sorted); if (!l.length) return []; let i = 0; for (; l.length - i > 1; i += 2) { l.push(merged(l[i], l[i + 1])); l[i] = l[i + 1] = null; } return l[i]; }
/** Evenly spaced moments, always the same ones, wherever the range begins. */
export function even(a, b, rate) { const out = []; for (let i = Math.ceil(a * rate - 1e-9); i / rate < b; i++) out.push(i / rate); return out; }
/** How finely a curve is looked at: often enough for the fastest movement at this frame rate. */
export const fineOf = (comp) => clamp(4 * comp.fps, 240, 960);

// --- the keys ---
const readers = new WeakMap(), FLAT = [.25, .5, .75];
/**
 * A track, found in few steps however many keys it has: the app's own evaluate (shake.mjs has it; without a shake its shownAt is valueAt) gets only the keys around the moment, with one more on each side, so it says the same as with all of them.
 * line[i]: 0 when the piece after key i is held, 1 when it is straight, 2 when it is a curve.
 */
export function reader(track) {
	let r = readers.get(track); if (r) return r;
	const ts = Float64Array.from(track, (k) => k.t), n = track.length, docs = new Array(n), last = n - 1;
	const line = track.map((k, i) => i === last ? 0 : k.outInterp === "hold" ? 0 : k.outInterp === "linear" && track[i + 1].inInterp === "linear" ? 1 : 2);
	const at = (t) => {
		if (n === 0) return 0; if (t <= ts[0]) return finite(track[0].v); if (t >= ts[last] - SAME) return finite(track[last].v);
		const i = Math.max(0, from(ts, t + SAME + 1e-12) - 1), d = docs[i] ??= { tracks: { x: track.slice(Math.max(0, i - 1), i + 3) }, statics: {} };
		return shownAt(d, "x", t);
	};
	readers.set(track, r = { track, ts, line, at }); return r;
}
const finite = (v) => Number.isFinite(v) ? v : 0;
/** A curve between two keys is cut into this many straight pieces at most, and half of `fine` a second: a quick arm is off by less than a fiftieth of a degree. */
const CUTS = 120;

/**
 * One movement: it begins at a and ends at b, with a rest before and after it. d: how far it went since it last turned round, m: how long that took (0: it jumped there);
 * l: how long its last piece took, on: that piece carried on from the one before it, so it didn't begin from a stand. da, ma, la and ona: the same seen backwards, for a movement that is played back.
 * mono: it never turned round.
 */
export const move = (a, b, by) => ({ a, b, d: by, m: b - a, l: b - a, on: false, da: -by, ma: b - a, la: b - a, ona: false, mono: true });
export const turned = (x) => ({ d: x.da, m: x.ma, l: x.la, on: x.ona, da: x.d, ma: x.m, la: x.l, ona: x.on, mono: x.mono });
/** Two movements without a rest between them. */
export function join(c, n) {
	const same = c.d !== 0 && Math.sign(c.d) === -Math.sign(n.da) && c.m > 0 && n.m > 0;
	return { a: c.a, b: n.b, d: same && n.mono ? c.d + n.d : n.d, m: same && n.mono ? c.m + n.m : n.m, l: n.l, on: n.on || same && n.l === n.m, da: same && c.mono ? c.da + n.da : c.da, ma: same && c.mono ? c.ma + n.ma : c.ma, la: c.la, ona: c.ona || same && c.la === c.ma, mono: c.mono && n.mono && same };
}
/** Movements in order, those that touch each other put together. */
export function touching(list) { const out = []; for (const x of list) { const l = out.length - 1; if (l >= 0 && x.a - out[l].b < NEAR) out[l] = join(out[l], x); else out.push(x); } return out; }

const NOTHING = Object.freeze([]), none = () => NOTHING;
/** A value that never changes. */
export const constant = (v, span = null) => ({ at: () => v, nodes: none, jumps: none, marks: none, moves: none, span, still: true });
/** The first layer: what the keys say. */
export function keyed(track, still, span, comp) {
	if (!track?.length) return constant(still, span);
	const { ts, line, at } = reader(track), n = track.length, fine = fineOf(comp); if (track.every((k, i) => k.v === track[0].v && (i === n - 1 || line[i] < 2))) return constant(finite(track[0].v), span);
	const jumpy = Float64Array.from(ts.filter((_, i) => i && line[i - 1] === 0 && track[i].v !== track[i - 1].v)); let all;
	return {
		at, span, still: false,
		nodes(a, b) {
			const out = [];
			for (let i = Math.max(0, from(ts, a) - 1); i < n && ts[i] < b; i++) {
				if (ts[i] >= a) out.push(ts[i]); if (line[i] !== 2) continue;
				const d = ts[i + 1] - ts[i], c = clamp(Math.ceil(d * fine / 2), 8, CUTS); for (let k = Math.max(1, Math.floor((a - ts[i]) / d * c)); k < c; k++) { const t = ts[i] + d * k / c; if (t >= b) break; if (t >= a) out.push(t); }
			}
			return out;
		},
		jumps: (a, b) => Array.from(between(jumpy, a, b)), marks: (a, b) => Array.from(between(ts, a, b)),
		moves() {
			if (all) return all; const list = [];
			for (let i = 0; i < n; i++) {
				if (i && line[i - 1] === 0 && track[i].v !== track[i - 1].v) list.push(move(ts[i], ts[i], track[i].v - track[i - 1].v));
				if (i === n - 1 || line[i] === 0) continue; const x = track[i], y = track[i + 1];
				if (x.v === y.v && (line[i] === 1 || FLAT.every((u) => Math.abs(at(ts[i] + (ts[i + 1] - ts[i]) * u) - x.v) < 1e-9))) continue;
				list.push(move(ts[i], ts[i + 1], y.v - x.v));
			}
			return all = touching(list);
		}
	};
}

// --- a layer looked at once and kept, for the effects that need more of it than one moment ---
/** At most this many numbers are kept in all (96 MB): enough for one picture of a hundred parts with three effects each, or every picture would make them all anew. The oldest go first, and are made again when they are needed. */
let most = 12e6, held = 0; const kept = [];
let oldest = 0;
/** Only for tests: how much is kept, and another limit. */
export const memory = (limit) => { if (limit !== undefined) most = limit; return held; };
/** Piece k of an owner's tables. make() gives an object of typed arrays with its `size`. */
export function piece(owner, k, make) {
	let p = owner.get(k); if (p) return p;
	owner.set(k, p = make()); held += p.size; kept.push({ of: new WeakRef(owner), k, p: new WeakRef(p), size: p.size });
	while (held > most && kept.length - oldest > 1) { const o = kept[oldest]; kept[oldest++] = undefined; held -= o.size; const w = o.of.deref(); if (w && w.get(o.k) === o.p.deref()) w.delete(o.k); }
	if (oldest > 1000 && oldest * 2 > kept.length) { kept.splice(0, oldest); oldest = 0; } return p;
}
/** How long one piece is, in seconds. */
export const PIECE = 10;
/**
 * A layer from a to b as straight cells: cell i runs from T[i] to T[i + 1], and from the value V[i] to W[i]; J[i] is how far it jumps at T[i]. step: more moments, so many a second.
 */
export function cells(layer, a, b, step = 0) {
	const js = layer.jumps(a - NEAR / 2, b + NEAR / 2), ts = joined(layer.nodes(a, b), step ? even(a, b, step) : [], js), leap = new Set(js), T = [a], J = [false];
	for (const t of ts) {
		const l = T.length - 1, near = t - T[l] < NEAR, jump = leap.has(t); if (b - t < NEAR) break;
		if (!near) { T.push(t); J.push(jump); } else if (jump && !J[l]) { if (l) T[l] = t; J[l] = true; }
	}
	const n = T.length, end = js.length > 0 && b - js[js.length - 1] < NEAR; T.push(b);
	const c = { n, T: Float64Array.from(T), V: new Float64Array(n), W: new Float64Array(n), J: new Float64Array(n), size: 4 * n + 1 };
	for (let i = 0; i < n; i++) { c.V[i] = layer.at(T[i]); const old = J[i] ? layer.at(T[i] - JUST) : c.V[i]; c.J[i] = c.V[i] - old; if (i) c.W[i - 1] = old; }
	c.W[n - 1] = layer.at(end ? b - JUST : b); return c;
}
/** The cell that holds t. */
export function cellAt(T, n, t) { let a = 0, b = n - 1; while (a < b) { const m = a + b + 1 >> 1; if (T[m] <= t) a = m; else b = m - 1; } return a; }

// --- another time for the same value ---
/**
 * A layer that shows the one before it at other times, in pieces: from t0 to t1 it shows the moment s * t + c (s: 1 forwards, -1 backwards), plus `add`.
 * piecesOf(a, b): those pieces, in order. Each piece also has u0 and u1, the moments its two ends show. A piece after another begins at t0 (or JUST after it: late).
 */
export function mapped(prev, pick, piecesOf, span, horizon) {
	const at = (t) => { const g = pick(t); return prev.at(g.s * t + g.c) + g.add; }; let all;
	const back = (g, u) => (u - g.c) / g.s, inside = (g, a, b, list) => {
		const lo = Math.max(a, g.t0), hi = Math.min(b, g.t1); if (!(hi > lo)) return []; const x = g.s * lo + g.c, y = g.s * hi + g.c, l = list(Math.min(x, y), Math.max(x, y) + (g.s < 0 ? 1e-12 : 0)).map((u) => back(g, u)); return g.s < 0 ? l.reverse() : l;
	};
	const seams = (a, b) => { const l = piecesOf(a - 2 * NEAR, b + 2 * NEAR), out = []; for (let i = 1; i < l.length; i++) { const t = l[i].t0 + (l[i].late ? JUST : 0); if (t >= a && t < b) out.push({ t, by: prev.at(l[i].u0) + l[i].add - prev.at(l[i - 1].u1) - l[i - 1].add }); } return out; };
	return {
		at, span, still: false,
		nodes: (a, b) => joinedAll([seams(a, b).map((x) => x.t), ...piecesOf(a, b).map((g) => inside(g, a, b, prev.nodes))]),
		// played backwards, the old value of a jump comes just after its moment
		jumps: (a, b) => joinedAll([seams(a, b).filter((x) => Math.abs(x.by) > 1e-9).map((x) => x.t), ...piecesOf(a - NEAR, b).map((g) => inside(g, a - (g.s < 0 ? JUST : 0), b - (g.s < 0 ? JUST : 0), prev.jumps).map((t) => g.s < 0 ? t + JUST : t))]),
		marks: (a, b) => joinedAll([seams(a, b).map((x) => x.t), ...piecesOf(a, b).map((g) => inside(g, a, b, prev.marks))]),
		moves() {
			if (all) return all; const l = piecesOf(0, horizon), src = prev.moves(), out = []; if (!src.length || l.length * src.length > 2e5) return all = [];
			l.forEach((g, i) => {
				const lo = Math.min(g.u0, g.u1), hi = Math.max(g.u0, g.u1), by = i ? prev.at(g.u0) + g.add - prev.at(l[i - 1].u1) - l[i - 1].add : 0; if (Math.abs(by) > 1e-9) out.push(move(g.t0, g.t0, by));
				const mine = []; for (const x of src) {
					if (x.b < lo - NEAR || x.a > hi + NEAR || x.m > 0 && (x.b <= lo + NEAR || x.a >= hi - NEAR)) continue; let y = x;
					if (x.a < lo - NEAR || x.b > hi + NEAR) { const a = Math.max(x.a, lo), b = Math.min(x.b, hi); y = move(a, b, prev.at(b) - prev.at(a)); }
					mine.push(g.s > 0 ? { ...y, a: back(g, y.a), b: back(g, y.b) } : { ...turned(y), a: back(g, y.b), b: back(g, y.a) });
				}
				out.push(...g.s > 0 ? mine : mine.reverse());
			});
			return all = touching(out);
		}
	};
}
