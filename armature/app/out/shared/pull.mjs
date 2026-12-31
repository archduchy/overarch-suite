// Pulling the end of a limb: which bones bend, and how they turn so that the end comes to a place. Both sides use this file: the window while the
// owner drags (renderer/studio/pull.js), the main process for Claude's op "pull". Numbers only; no document is changed here.
//
// The rules, so that nothing flips or jumps:
// - The whole limb points at the target by the smallest turn from where it began, and its bend follows the distance alone. So the way there doesn't matter.
// - Close to the joint the direction of a target can turn round at once. There the limb turns at most as fast as the pointer moves (NEAR), and catches up beyond it.
// - A bend grows without end just before the limb is straight (and just before it is folded shut). There the end trails the target by less than 1 % (SOFT).
// - A straight limb has no bend to go by: it takes the one of the rest pose, else a knee goes to the front and an elbow to the back.
import { restFor } from "./kinds.mjs";

const EPS = 1e-9, NEAR = .2, SOFT = .03, FULL = 1 - 1e-5, FLAT = 1e-4, EDGE = .5, CATCH = 2;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const n = len(a); return n > 1e-12 ? mul(a, 1 / n) : null; }, off = (a, u) => add(a, u, -dot(a, u)), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** Any direction square to u. */
const square = (u) => unit(cross(u, Math.abs(u[1]) < .9 ? [0, 1, 0] : [1, 0, 0]));
/** Turns are [w, x, y, z]. */
const ONE = [1, 0, 0, 0], turn = (axis, a) => { const s = Math.sin(a / 2); return [Math.cos(a / 2), axis[0] * s, axis[1] * s, axis[2] * s]; }, back = (q) => [q[0], -q[1], -q[2], -q[3]];
const by = (a, b) => { const q = [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]], n = Math.hypot(...q); return q.map((v) => v / n); };
const spin = (q, v) => { const u = [q[1], q[2], q[3]], t = mul(cross(u, v), 2); return add(add(v, t, q[0]), cross(u, t)); };
/** How much was worked out so far: steps of a chain of three bones and more, times its bones. For whoever has to keep a limit (main/pull-op.cjs). */
export const effort = { done: 0 };
const between = (a, b) => Math.atan2(len(cross(a, b)), dot(a, b));
/** The smallest turn from a to b; from one end to the other round `prefer`, as far as that is square to a. */
const swing = (a, b, prefer) => { const c = cross(a, b), n = len(c); return n > 1e-9 ? turn(mul(c, 1 / n), between(a, b)) : dot(a, b) > 0 ? ONE : turn(around(a, prefer), Math.PI); };
const around = (a, prefer) => (prefer && unit(off(prefer, a))) ?? square(a);
export const math = { add, sub, mul, dot, cross, len, unit, off, turn, by, spin, back, swing };

// --- the bend: how the bones stand to each other when the end is `d` away from the joint -------------------------------------------------------

/**
* `pts`: the joint, the joints after it, the end. `way`: where the middle goes when the limb is straight. `along`: where the end goes when it lies on the joint. Gives { far, near, start, toward, within(d), at(d) },
* where at(d) is a turn for each bone, with the end still in the direction `toward`; at(start) is every bone as it is; within(d) is d kept between near and far.
* With three bones and more, asking for `far` or `near` costs the whole way there; within(d) and at(d) go only as far as d.
*/
export function bend(pts, way, along = null) {
	const n = pts.length - 1, segs = pts.slice(1).map((p, i) => sub(p, pts[i])), lens = segs.map(len), whole = lens.reduce((a, b) => a + b, 0), most = Math.max(...lens), start = len(sub(pts[n], pts[0]));
	const toward = start > 1e-6 * whole ? unit(sub(pts[n], pts[0])) : null, still = segs.map(() => ONE);
	if (n === 1) return { whole, far: whole, near: whole, start, toward: toward ?? [0, -1, 0], within: () => whole, at: () => still };
	const u = toward ?? along ?? unit(off(way ?? [0, 0, 1], unit(segs[0]) ?? [0, 1, 0])) ?? square(unit(segs[0]) ?? [0, 1, 0]);
	const far = Math.max(whole * FULL, start), near = Math.min(Math.max(n > 2 ? .02 * whole : 0, 2 * most - whole), start);
	// where the bend goes: the joint that stands out most, else `way`
	let v = null, out = FLAT * whole;
	for (let i = 1; i < n; i++) { const o = off(sub(pts[i], pts[0]), u), l = len(o); if (l > out) { out = l; v = mul(o, 1 / l); } }
	const flat = v === null;
	v ??= (way && unit(off(way, u))) ?? square(u);
	const hinge = cross(u, v);
	if (n === 2 && Math.min(...lens) > 1e-6 * whole) {
		const [a, b] = lens, angle = (s) => Math.atan2(dot(s, v), dot(s, u)), first = angle(segs[0]), second = angle(segs[1]);
		// the way back out: a middle joint that stands out to `v` turns to it, and the second bone back from it
		const at = (d) => {
			const x = d > 1e-9 * whole ? clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1) : a > b ? 1 : a < b ? -1 : 0, mid = Math.acos(x), m = [a * Math.cos(mid), a * Math.sin(mid)];
			return [turn(hinge, mid - first), turn(hinge, Math.atan2(-m[1], d - m[0]) - second)];
		};
		return { whole, far, near, start, toward: u, way: v, within: (d) => clamp(d, near, far), at: (d) => d === start ? still : at(d) };
	}
	// three bones and more: every joint gives a little, those farther from the line more. The poses on the way in and out are made once, from the start on, so
	// the way a pull goes doesn't matter; a distance between two of them is looked for between them.
	const place = (q) => { let e = [0, 0, 0]; const p = segs.map((s, i) => { const was = e; e = add(e, spin(q[i], s)); return was; }); p.push(e); return p; };
	/**
	* Every joint turned a little, by `most` at most, so that the end goes straight towards (sign -1) or away from (1) the first joint: the least turning that
	* does it. What is left of being off that line goes by turning it all.
	*/
	const flow = (from, sign) => {
		const p = place(from.q), e = p[n], r = segs.map((_, i) => sub(e, p[i])), f = mul(pushed(r, u), sign), w = []; r.forEach((x, i) => w.push(add(cross(x, f), w[i - 1] ?? [0, 0, 0]))); const big = Math.max(...w.map(len));
		let bent = 0;
		segs.forEach((s, i) => { bent = Math.max(bent, len(cross(spin(from.q[i], s), u)) / (lens[i] || 1)); });
		return {
			most: big > 1e-12 * whole ? Math.min(.05, .3 * bent) : 0,
			to(most) {
				let q = from.q.map((was, i) => { const a = len(w[i]); return a > 0 ? by(turn(mul(w[i], 1 / a), a / big * most), was) : was; });
				const end = place(q)[n], d = len(end); if (dot(end, u) <= 0) return null;
				const c = swing(mul(end, 1 / d), u, null); return { d, q: q.map((x) => by(c, x)) };
			}
		};
	};
	const first = { d: start, q: still };
	if (flat) { let q = ONE; first.q = segs.map((_, i) => i ? q = by(turn(hinge, -2e-3 / n), q) : q = turn(hinge, 1e-3)); const e = place(first.q)[n], c = swing(unit(e), u, null); first.q = first.q.map((x) => by(c, x)); first.d = len(e); }
	/** The poses one way, made as far as they are asked for: `list`; `to(d)` goes on until d is passed or it goes no farther, and gives the last distance. */
	const line = (sign, stop) => {
		const list = [{ ...first }]; let over = false;
		const to = (d) => {
			for (; ;) {
				const last = list[list.length - 1]; if (over || sign * (last.d - d) >= 0) return last.d;
				if (list.length > 600 || !(sign * (stop - last.d) > 0)) { over = true; continue; }
				const f = flow(last, sign); let most = f.most, next = null; effort.done += n;
				for (; most > 1e-4; most /= 2) { next = f.to(most); if (next && sign * (next.d - last.d) > 0 && sign * (next.d - f.to(most / 2).d) > 0) break; next = null; }
				if (!next) { over = true; continue; }
				last.on = f; last.most = most; list.push(next);
			}
		};
		return { list, to };
	};
	const inward = line(-1, near), outward = start < far ? line(1, far) : { list: [first], to: () => first.d };
	const least = (d) => Math.max(near, inward.to(d)), longest = (d) => Math.max(start, Math.min(far, outward.to(d)));
	const at = (d) => {
		if (d === start) return still;
		const run = d < first.d ? inward : outward, sign = d < first.d ? -1 : 1, past = (x) => sign * (x.d - d) >= 0; run.to(d); const { list } = run;
		let lo = 0, hi = list.length - 1; if (!past(list[hi])) return list[hi].q; if (hi === 0) return first.q;
		while (hi - lo > 1) { const m = lo + hi >> 1; if (past(list[m])) hi = m; else lo = m; }
		const { on, most } = list[lo]; let a = 0, b = most, da = list[lo].d - d, db = list[hi].d - d, got = list[hi], side = 0;
		for (let k = 0; k < 60 && Math.abs(got.d - d) > 1e-13 * whole && b - a > 1e-16; k++) {
			const x = da === db ? (a + b) / 2 : a + (b - a) * da / (da - db); got = on.to(x); const y = got.d - d;
			if (y * db > 0) { b = x; db = y; if (side === 1) da /= 2; side = 1; } else { a = x; da = y; if (side === -1) db /= 2; side = -1; }
		}
		return got.q;
	};
	return { whole, get far() { return longest(Infinity); }, get near() { return least(-Infinity); }, start, toward: u, way: v, within: (d) => clamp(d, least(d), longest(d)), at };
}

/** The push on the end that moves it along u when every joint gives by its lever `r` alone, of length 1. */
function pushed(r, u) {
	let a = 0, d = 0, f = 0, x = 0, y = 0, z = 0;
	for (const v of r) { const s = dot(v, v); a += s - v[0] * v[0]; d += s - v[1] * v[1]; f += s - v[2] * v[2]; x -= v[0] * v[1]; y -= v[0] * v[2]; z -= v[1] * v[2]; }
	const soft = 1e-9 * (a + d + f); a += soft; d += soft; f += soft;
	const A = d * f - z * z, B = y * z - x * f, C = x * z - d * y, E = x * y - a * z;
	return unit([A * u[0] + B * u[1] + C * u[2], B * u[0] + (a * f - y * y) * u[1] + E * u[2], C * u[0] + E * u[1] + (a * d - x * x) * u[2]]) ?? u;
}

// --- the distance the bend is asked for --------------------------------------------------------------------------------------------------------

/** 0 below 0 and x above, with the corner between rounded over `y` to either side. */
const rounded = (x, y) => x <= -y ? 0 : x >= y ? x : (x + y) * (x + y) / (4 * y);
/** Where `rounded` gives v. */
const unrounded = (v, y) => v >= y ? v : 2 * Math.sqrt(y * v) - y;
function distances(b) {
	const top = Math.min(SOFT * b.whole, (b.far - b.near) / 4), low = Math.min(top, b.near), f = (x) => { const d = b.far - (top > 0 ? rounded(b.far - x, top) : Math.max(0, b.far - x)); return low > 0 ? b.near + rounded(d - b.near, low) : Math.max(b.near, d); };
	// a limb that starts straight (or folded shut) starts on the rounded corner: the difference goes over the first .15 of its length
	let from = b.start;
	if (top > 0 && b.far - b.start < top) from = b.far - unrounded(b.far - b.start, top); else if (low > 0 && b.start - b.near < low) from = b.near + unrounded(b.start - b.near, low);
	const gap = from - b.start;
	return (d, moved) => { if (moved === 0) return b.start; const k = Math.min(1, moved / (.15 * b.whole)); return clamp(f(d + gap * (1 - k * k * (3 - 2 * k))), b.near, b.far); };
}

// --- a pull ------------------------------------------------------------------------------------------------------------------------------------

/** Whether there is anything to pull: several bones that all lie on one spot have no end that could go anywhere. (One such bone is turned as if it pointed down.) */
export const hasLength = (pts) => pts.some((p, i) => i > 0 && len(sub(p, pts[i - 1])) > EPS);
/**
* One pull, from the pose where it begins. `to(target)` gives a turn for each bone (to be done after the turn it had), going there from the last target;
* `once(target)` goes straight there. `prefer`: the axis to turn round when the target is exactly opposite (the line of sight).
*/
export function pulling(pts, way, prefer = null) {
	if (pts.length > 2 && !hasLength(pts)) { const still = pts.slice(1).map(() => ONE), end = pts[pts.length - 1], stay = () => ({ turns: still, end, aim: [0, -1, 0], bent: () => still }); return { begun: end, to: stay, once: stay }; }
	let b = bend(pts, way), dist = null; const n = pts.length - 1, slow = NEAR * b.whole, begun = pts[n];
	let aim = b.toward, all = ONE, last = begun, lag = false, side = 1, fixed = b.start > 1e-6 * b.whole;
	const result = (target) => { const d = n === 1 ? b.whole : (dist ??= distances(b))(len(sub(target, pts[0])), len(sub(target, begun))), q = b.at(d); return { turns: all === ONE ? q : q.map((x) => by(all, x)), end: add(pts[0], aim, d), ...bent(d) }; };
	/**
	* For `mender`. `bent(x)`: the pose with the end at another distance than d, in the same direction. `within(x)`: the nearest distance there is. `soft(x)`: beside d the same
	* as x, then ever slower towards the limb's longest or shortest, for just before those a bend grows without end.
	*/
	const bent = (d) => { const at = b, turn = all; const soft = (x) => { const room = x > d ? at.far - d : d - at.near; return room > 0 ? d + Math.sign(x - d) * room * (1 - Math.exp(-Math.abs(x - d) / room)) : d; }; return { aim, within: at.within, soft, bent: (x) => at.at(at.within(x)).map((q) => by(turn, q)) }; };
	/** The limb began with its end on the joint: the first real direction is where it points. */
	const first = (v) => { if (!fixed) { const w = unit(v); if (w) { if (n > 1) { b = bend(pts, way, w); dist = null; } else all = swing(b.toward, w, prefer); aim = w; fixed = true; } } };
	function stepTo(v, moved) {
		const rho = len(v), want = rho > EPS * b.whole ? mul(v, 1 / rho) : aim, angle = between(aim, want), most = moved / slow, a = Math.min(angle, most);
		if (a > 0) {
			const c = cross(aim, want), l = len(c), q = turn(l > 1e-7 ? mul(c, 1 / l) : around(aim, prefer), a);
			all = by(q, all); aim = a === angle ? want : unit(spin(q, aim)); all = by(swing(unit(spin(all, b.toward)), aim, prefer), all);
		}
		lag = angle - a > 1e-9;
		// no spin of its own: back to the smallest turn from the start, except near the far side, where that one goes round and round
		const far = between(b.toward, aim), w = clamp((2.97 - far) / .7, 0, 1);
		if (w > 0) {
			const d = by(all, back(swing(b.toward, aim, prefer)));
			let s = 2 * Math.atan2(dot([d[1], d[2], d[3]], aim), d[0]); if (s > Math.PI) s -= 2 * Math.PI; else if (s <= -Math.PI) s += 2 * Math.PI;
			if (Math.abs(s) > 3 && Math.sign(s) !== side) s += side * 2 * Math.PI; else if (s !== 0) side = Math.sign(s);
			const c = clamp(-s, -1, 1) === -s && far < 2.27 && Math.abs(s) <= 2.6 * a + 1e-12 ? -s : clamp(-s, -(2.6 * a + .5 * most) * w, (2.6 * a + .5 * most) * w);
			if (c !== 0) all = by(turn(aim, c), all);
			if (Math.abs(s + c) > 1e-9) lag = true;
		}
	}
	return {
		begun,
		to(target) {
			const from = sub(last, pts[0]), v = sub(target, pts[0]), way = sub(v, from), moved = len(way);
			if (!fixed) first(v);
			else if (moved > 0) {
				const k = clamp(-dot(from, way) / (moved * moved), 0, 1), closest = len(add(from, way, k)), steps = lag || closest < 2 * slow ? Math.min(2000, Math.ceil(moved / (slow / 8))) : 1;
				for (let i = 1; i <= steps; i++) stepTo(i === steps ? v : add(from, way, i / steps), moved / steps);
			}
			last = target;
			if (n > 0 && len(sub(target, begun)) === 0 && !lag) { all = ONE; aim = b.toward; }
			return result(target);
		},
		once(target) {
			const v = sub(target, pts[0]), w = unit(v);
			if (!fixed) first(v); else if (w) { all = swing(b.toward, w, prefer); aim = w; }
			const d = b.within(len(v)), q = b.at(d);
			return { turns: q.map((x) => by(all, x)), end: add(pts[0], aim, d), ...bent(d) };
		}
	};
}

/**
* The limb turned round the line from its joint to its end, which steers the bend. `out`: from that line to what is dragged. `to(target)` gives the
* angle; close to the line it follows as slowly as a pull does close to the joint.
*/
export function steering(joint, line, out) {
	const u = unit(line), size = len(out), a = mul(out, 1 / size), b = cross(u, a), slow = .5 * size;
	let last = [size, 0], angle = 0;
	const flat = (p) => { const v = sub(p, joint); return [dot(v, a), dot(v, b)]; };
	return {
		axis: u, size,
		to(target) {
			const v = flat(target), dx = v[0] - last[0], dy = v[1] - last[1], moved = Math.hypot(dx, dy), steps = Math.min(2000, Math.ceil(moved / (slow / 8)));
			for (let i = 1; i <= steps; i++) {
				const p = [last[0] + dx * i / steps, last[1] + dy * i / steps]; if (Math.hypot(...p) < EPS * size) continue;
				let d = Math.atan2(p[1], p[0]) - angle; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); angle += clamp(d, -moved / steps / slow, moved / steps / slow);
			}
			last = v; return angle;
		}
	};
}

/**
* Where a pointer's ray meets what can be reached: the target lies in the plane through the start; when that is farther than `reach` from `centre`, it
* slides along the ray, to about where the end can still be under the pointer, else to the place on the ray nearest to `centre`. `axis`: a line instead of a centre.
*/
export function reachable(target, ray, centre, reach, axis = null) {
	const flat = (v) => axis ? off(v, axis) : v, v = flat(sub(target, centre)), d = flat(ray), dd = dot(d, d);
	if (len(v) <= reach || dd < 1e-12) return target;
	// `gone`: how much of the way to the nearest place. Exactly under the pointer that would jump in the last point before the edge of what can be reached, most when
	// the whole limb lies nearly flat to the eye; so it is spread over at least a fifth of the reach beyond the edge, and rounded off at its end.
	const mid = -dot(v, d) / dd, deep = mid * mid * dd / (reach * reach), out = dot(v, v) / (reach * reach) - 1, left = Math.max(0, 1 - out / Math.hypot(deep, EDGE)), soft = EDGE / 4;
	const gone = 1 - (Math.sqrt(left * deep + soft * soft) - soft) / (Math.sqrt(deep + soft * soft) - soft || 1);
	return add(target, ray, mid * (deep > 1e-12 ? gone : 1));
}

// --- the bones of a model ----------------------------------------------------------------------------------------------------------------------

/** What is known of a model at rest, in its own space: where the joints and ends are, which children carry a bone on, how far it goes below. */
const known = new WeakMap();
const place = (cf, p) => [cf.p[0] + cf.r[0] * p[0] + cf.r[1] * p[1] + cf.r[2] * p[2], cf.p[1] + cf.r[3] * p[0] + cf.r[4] * p[1] + cf.r[5] * p[2], cf.p[2] + cf.r[6] * p[0] + cf.r[7] * p[1] + cf.r[8] * p[2]];
const times = (a, b) => { const r = []; for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) r.push(a.r[i] * b.r[j] + a.r[i + 1] * b.r[j + 3] + a.r[i + 2] * b.r[j + 6]); return { p: place(a, b.p), r }; };
const inverse = (r) => { const [a, b, c, d, e, f, g, h, i] = r, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, k = a * A + b * B + c * C; return Math.abs(k) < 1e-18 ? null : [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / k); };
const linear = (r, v) => place({ p: [0, 0, 0], r }, v);
/** The way between the world and a model whose place is `cf` (its sizes in it), for places (in, out) and directions (way, dir); null: the world itself. */
export function spaceOf(cf) {
	const same = (v) => v, r = cf && inverse(cf.r); if (!r) return { in: same, out: same, way: same, dir: same };
	return { in: (p) => linear(r, sub(p, cf.p)), out: (p) => place(cf, p), way: (d) => linear(r, d), dir: (d) => linear(cf.r, d) };
}
/** The directions of a place without its sizes, kept mirrored when it is: columns of length 1. */
const directions = (r) => { const n = [0, 1, 2].map((c) => Math.hypot(r[c], r[c + 3], r[c + 6]) || 1); return r.map((v, i) => v / n[i % 3]); };
const determinant = (r) => r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);

/** Where the drawing of an end bone stops, in its own space: on along the line from its parent, half as far. A bone alone goes up. */
export function leafEnd(bones, rest, i) {
	if (bones[i].parent < 0) return [0, 1, 0];
	const p = mul(rest[i].p, .5), v = inverse(rest[i].r);
	return v && len(p) > EPS ? linear(v, p) : [0, .5, 0];
}
export function rigOf(r) {
	let g = known.get(r); if (g) return g;
	const at = [], kids = r.bones.map(() => []), reach = [], ends = [], on = [], size = [];
	r.bones.forEach((b, i) => { at.push(b.parent < 0 ? r.rest[i] : times(at[b.parent], r.rest[i])); if (b.parent >= 0) kids[b.parent].push(i); });
	for (let i = r.bones.length - 1; i >= 0; i--) {
		const j = at[i].p, below = kids[i].map((k) => len(sub(at[k].p, j)) + reach[k]), most = Math.max(0, ...below), main = below.indexOf(most), l = main < 0 ? null : sub(at[kids[i][main]].p, j), long = l ? len(l) : 0;
		// helpers don't count: twist bones on the way to the next joint, and what goes less than a fifth as far
		on[i] = kids[i].filter((k, c) => {
			if (c === main) return true; if (below[c] < .2 * most) return false; if (kids[k].length || long < EPS) return true;
			const v = sub(at[k].p, j), t = dot(v, l) / (long * long); return !(t > -.02 && t < .98 && len(add(v, l, -t)) < .1 * long);
		});
		if (on[i].length) ends[i] = mul(on[i].reduce((s, k) => add(s, at[k].p), [0, 0, 0]), 1 / on[i].length); else ends[i] = place(at[i], leafEnd(r.bones, r.rest, i));
		size[i] = len(sub(ends[i], j)); reach[i] = kids[i].length ? most : size[i];
	}
	const ys = [...at.map((c) => c.p[1]), ...ends.map((e) => e[1])], low = Math.min(...ys);
	known.set(r, g = { bones: r.bones, rest: r.rest, at, kids, on, ends, size, reach, low, height: Math.max(...ys) - low, whole: Math.max(0, ...r.bones.map((b, i) => b.parent < 0 ? reach[i] : 0)) });
	return g;
}

/**
* Which bones bend when the end of bone i is pulled: { bones (from the top down, i the last), most, guess }. Without `count` a guess: up to where the
* skeleton branches; of a limb (two long bones, the rest short) those two, and a hand or foot below them turns alone. `limb`: the lower one of those two.
*/
export function chainOf(g, i, count = null) {
	const run = [i]; for (let p = g.bones[i].parent, c = i; p >= 0 && g.on[p].length === 1 && g.on[p][0] === c; c = p, p = g.bones[p].parent) run.unshift(p);
	const l = run.map((b, k) => k + 1 < run.length ? len(sub(g.at[run[k + 1]].p, g.at[b].p)) : g.size[b]), most = Math.max(...l);
	let first = 0, pair = -1, best = 0;
	for (let k = 0; k + 1 < l.length; k++) { const s = Math.min(l[k], l[k + 1]); if (s > best * (1 + 1e-6)) { best = s; pair = k; } }
	const limb = pair >= 0 && best >= .45 * Math.max(l[pair], l[pair + 1]) && best >= 1.4 * Math.max(0, ...l.filter((_, k) => k !== pair && k !== pair + 1));
	if (limb) first = pair + 1 < run.length - 1 ? run.length - 1 : pair; else while (first < run.length - 1 && l[first] < .5 * most) first++;
	const up = []; for (let b = i; b >= 0; b = g.bones[b].parent) up.unshift(b);
	const guess = run.length - first;
	return { bones: up.slice(-(count === null ? guess : clamp(Math.round(count), 1, up.length))), most: up.length, guess, limb: limb ? run[pair + 1] : null };
}
/** The bones whose ends are there to be pulled: for every last bone (fingers and the like taken together as their hand) the lower arm or leg above it, else itself. At most 24, the longest first. */
export function endsOf(g) {
	if (g.own) return g.own;
	const out = new Set(), parent = (i) => g.bones[i].parent;
	for (let i = 0; i < g.bones.length; i++) {
		if (g.kids[i].length || parent(i) >= 0 && !g.on[parent(i)].includes(i)) continue;
		let x = i;
		for (;;) { let b = parent(x); while (b >= 0 && g.on[b].length < 2) b = parent(b); if (b < 0 || parent(b) < 0 || g.reach[b] >= .2 * g.whole) break; x = b; }
		out.add(chainOf(g, x).limb ?? x);
	}
	const long = (i) => chainOf(g, i).bones.reduce((s, b) => s + g.size[b], 0);
	return g.own = [...out].map((i) => [i, long(i)]).filter(([, l]) => l > EPS).sort((a, b) => b[1] - a[1]).slice(0, 24).map(([i]) => i);
}
/** Where the end of bone i is, `world(b)` being the place of bone b (with its sizes): the joint that goes on from it, or where its drawing stops. */
export const endAt = (g, i, world) => g.on[i].length ? mul(g.on[i].reduce((s, k) => add(s, world(k).p), [0, 0, 0]), 1 / g.on[i].length) : place(world(i), leafEnd(g.bones, g.rest, i));
/** Where a straight limb bends, in its top bone's own directions at rest: as the rest pose has it, else a knee to the front (+z of a model file), an elbow to the back. */
export function wayOf(g, bones, i) {
	const top = g.at[bones[0]].p, end = g.ends[i], u = unit(sub(end, top)) ?? [0, -1, 0], size = len(sub(end, top));
	let v = null, out = 1e-3 * size;
	for (const b of bones.slice(1)) { const o = off(sub(g.at[b].p, top), u), l = len(o); if (l > out) { out = l; v = o; } }
	if (!v) { const leg = u[1] < -.5 && end[1] < g.low + .35 * g.height; v = off(Math.abs(u[2]) > .8 ? [0, leg ? 1 : -1, 0] : [0, 0, leg ? 1 : -1], u); }
	const r = directions(g.at[bones[0]].r), w = unit(v) ?? square(u);
	return [0, 1, 2].map((c) => r[c] * w[0] + r[c + 3] * w[1] + r[c + 6] * w[2]);
}

/**
* A limb of a posed model, ready to be pulled, all in the model's own space (its Scale left out, so that lengths stay the same).
* `local(b)`: bone b's own turn and place at that time as { p, r }. Gives { pts, way, turned(turns) }, where turned gives each bone's new own turn
* as { bone, q } from what `pulling` or `steering` say.
*/
export function limbOf(l, i, count, local, quat) {
	const r = restFor(l); if (!r) return null;
	const g = rigOf(r), { bones, most, guess } = chainOf(g, i, count), up = []; for (let b = i; b >= 0; b = g.bones[b].parent) up.unshift(b);
	const hang = new Map(), at = new Map(); let cf = null;
	for (const b of up) { const h = cf ? times(cf, g.rest[b]) : g.rest[b]; hang.set(b, h); at.set(b, cf = times(h, local(b))); }
	const end = endAt(g, i, (b) => at.get(b) ?? times(cf, times(g.rest[b], local(b))));
	const pts = [...bones.map((b) => at.get(b).p), end], had = bones.map((b) => quat(local(b).r)), dirs = bones.map((b) => directions(hang.get(b).r)), flip = dirs.map((d) => determinant(d) < 0 ? -1 : 1);
	/** Bone k's own turn once the bones above it have done theirs. */
	const own = (turns, k) => { const w = k ? by(back(turns[k - 1]), turns[k]) : turns[k], d = dirs[k], v = [0, 1, 2].map((c) => flip[k] * (d[c] * w[1] + d[c + 3] * w[2] + d[c + 6] * w[3])); return Math.abs(w[0]) === 1 ? had[k] : by([w[0], ...v], had[k]); };
	const last = bones[bones.length - 1], v = inverse(at.get(last).r), tip = v && linear(v, sub(end, at.get(last).p));
	const reached = (turns) => { let c = hang.get(bones[0]); bones.forEach((b, k) => { if (k) c = times(c, g.rest[b]); c = times(c, { p: local(b).p, r: matrix(own(turns, k)) }); }); return place(c, tip); };
	const wayNow = linear(directions(at.get(bones[0]).r), wayOf(g, bones, i));
	return { g, bones, most, guess, pts, way: wayNow, reached: tip ? reached : null, turned: (turns) => bones.map((bone, k) => ({ bone, q: own(turns, k) })) };
}
const matrix = ([w, x, y, z]) => [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];

/** For one pose alone, where the end can't reach its place: the search for the nearest one begins on every side of it. */
const AROUND = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
/**
* Bones whose sizes differ by direction are sheared when they turn, so the limb goes for a place a little beside its target, such that the end is on the target, or as near
* as it gets. Gives (got) => got, `got` being what a pull gave; the same one when nothing is off. One `mender` serves one drag: each step begins where the last one ended,
* and what is added to the target changes at most CATCH times as fast as the target moves. So nothing jumps where the end can't get there; it catches up beyond.
* `once`: for one pose alone, all of it at once.
*/
export function mender(limb, once = false) {
	if (!limb.reached) return (got) => got;
	const size = limb.pts.reduce((s, p, k) => k ? s + len(sub(p, limb.pts[k - 1])) : 0, 0), joint = limb.pts[0]; let more = [0, 0, 0], was = limb.pts[limb.pts.length - 1];
	return (got) => {
		const want = sub(got.end, joint), least = 1e-7 * size, room = once ? Infinity : .5 * len(want), step = CATCH * len(sub(got.end, was)), first = limb.reached(got.turns);
		const held = (x, most) => { const l = len(x); return l > most ? mul(x, most / l) : x; };
		/** The pose that goes for `x` beside the target, as far as the limb can, and what its end misses. */
		const at = (x) => { const w = add(want, held(x, room)), u = unit(w) ?? got.aim, l = len(w), v = mul(u, once ? got.within(l) : l), all = swing(got.aim, u, null), turns = got.bent(once ? l : got.soft(l)).map((q) => by(all, q)), miss = sub(limb.reached(turns), got.end); return { v, x: sub(v, want), turns, miss, off: len(miss) }; };
		const solve = (from) => {
			let now = at(from), damp = 1e-6;
			for (let k = 0; k < 20 && now.off > least; k++) {
				// how the miss changes along the limb and to both sides of it
				const d = len(now.v), u = unit(now.v) ?? got.aim, a = square(u), b = cross(u, a), h = 1e-5 * size, inner = once && got.within(d + h) <= d ? -h : h;
				const by3 = [mul(u, inner), mul(a, h), mul(b, h)].map((y, i) => mul(sub(at(add(now.x, y)).miss, now.miss), 1 / (i ? h : inner))), down = by3.map((c) => -dot(c, now.miss));
				let next = null;
				for (; damp < 1e6; damp *= 8) {
					const s = solved(by3.map((c, i) => by3.map((e, j) => dot(c, e) + (i === j ? damp : 0))), down); if (!s) continue;
					const x = at(add(add(add(now.x, u, s[0]), a, s[1]), b, s[2])); if (x.off < now.off) { next = x; break; }
				}
				if (!next) break; const far = len(sub(next.v, now.v)); now = next; damp = Math.max(1e-9, damp / 16); if (far < 1e-9 * size) break;
			}
			return now;
		};
		was = got.end; let to = null; if (len(sub(first, got.end)) >= least) { to = solve(more); if (to.off > least) { for (const from of once ? AROUND.map((x) => mul(x, .3 * size)) : [[0, 0, 0]]) { const other = solve(from); if (other.off < to.off) to = other; } } }
		const wish = to ? to.x : [0, 0, 0], change = sub(wish, more); if (once || len(change) <= step) { more = wish; return to ? { ...got, turns: to.turns } : got; }
		more = add(more, held(change, step)); return { ...got, turns: at(more).turns };
	};
}
/** x of the three equations m x = b, or null. */
function solved(m, b) {
	const det = (a, b, c) => dot(a, cross(b, c)), [p, q, r] = [0, 1, 2].map((c) => m.map((row) => row[c])), d = det(p, q, r);
	return Math.abs(d) > 1e-300 ? [det(b, q, r) / d, det(p, b, r) / d, det(p, q, b) / d] : null;
}
/** The same pose (what a pull gave) with the limb swung round the line from its joint to its end, so that its bend is on the side of `towards`. */
export function facing(limb, got, towards) {
	const { turns } = got, p = limbPoints(limb, turns), n = p.length - 1, u = unit(sub(p[n], p[0])); if (!u) return got;
	const want = unit(off(sub(towards, p[0]), u)); let most = 1e-3 * len(sub(p[1], p[0])), out = null;
	for (let i = 1; i < n; i++) { const o = off(sub(p[i], p[0]), u), l = len(o); if (l > most) { most = l; out = mul(o, 1 / l); } }
	out ??= unit(off(spin(turns[0], limb.way), u)); if (!want || !out) return got;
	const q = turn(u, Math.atan2(dot(cross(out, want), u), dot(out, want))); return { ...got, turns: turns.map((x) => by(q, x)), bent: (d) => got.bent(d).map((x) => by(q, x)) };
}
/** The joints after a pull, were every bone as stiff as it should be. */
export const limbPoints = (limb, turns) => { const p = [limb.pts[0]]; turns.forEach((q, k) => p.push(add(p[k], spin(q, sub(limb.pts[k + 1], limb.pts[k]))))); return p; };
