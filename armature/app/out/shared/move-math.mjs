// The movement effects themselves. Each takes the layer before it (move-kit.mjs) and gives the next one, from that layer, its own numbers and the comp alone.
// p: its numbers over time (at(t), keyed, still). tables: an object that lives as long as the layer before and all numbers but Amount stay the same. docs/120-move.md says how each works and why.
import { gone, mostAt, offsetAt, ampOf, freqOf } from "./shake.mjs";
import { JUST, NEAR, PIECE, SAME, cellAt, cells, clamp, even, fineOf, from, joined, mapped, mod, move, piece, touching } from "./move-kit.mjs";

const TURN = 2 * Math.PI;
/** The layer before with something added: its keys, jumps and rests stay where they are. */
const added = (prev, by, comp, more = {}) => { const fine = fineOf(comp); return { ...prev, still: false, at: (t) => prev.at(t) + by(t), nodes: (a, b) => joined(prev.nodes(a, b), even(a, b, fine)), ...more }; };
/** The work area, or null when it is too short to repeat. */
const area = (comp) => { const [x, y] = comp.workArea; return y - x >= 1e-3 ? { x, y, d: y - x, wrap: (t) => t >= x && t <= y ? t : x + mod(t - x, y - x) } : null; };
const horizonOf = (comp, prev) => Math.max(comp.length, prev.span?.[1] ?? 0);

// --- Shake: as shake.mjs has it ---
/** row: the row whose numbers are used; doc: only what the shake needs (see move-stack.mjs). */
export const shake = (prev, { comp, doc, id }) => added(prev, (t) => offsetAt(doc, id, t), comp);
export { ampOf, freqOf };

// --- Sway: evenly to and fro ---
export function sway(prev, { comp, p, size, times, phase, loop }) {
	if (size === 0 || times === 0) return prev;
	const track = p.speed.track, still = p.speed.still, cap = mostAt(comp.fps), most = cap / times, turns = (t) => gone(track, still, most, t), start = phase / 360, w = loop ? area(comp) : null;
	if (!track?.length && !(still > 0)) return start % .5 === 0 ? prev : added(prev, (t) => size * p.amount.at(t) * Math.sin(TURN * start), comp);
	if (!w) return added(prev, (t) => size * p.amount.at(t) * Math.sin(TURN * (start + mod(times * turns(t), 1))), comp);
	// a loop: a whole number of turns from the start of the work area to its end
	const first = turns(w.x), whole = turns(w.y) - first; if (!(whole > 1e-9)) return prev;
	const n = Math.max(1, Math.min(Math.round(times * whole + 1e-6), Math.floor(cap * w.d + 1e-9)));
	return added(prev, (t) => size * p.amount.at(t) * Math.sin(TURN * (start + mod(n * (turns(w.wrap(t)) - first) / whole, 1))), comp);
}

// --- Delay: the same, a little later ---
export function delay(prev, { comp, p, loop }) {
	if (prev.still || !p.time.keyed && p.time.still === 0) return prev;
	const w = loop ? area(comp) : null, horizon = horizonOf(comp, prev), last = p.time.keyed ? Math.max(...p.time.track.map((k) => k.v), 0) : p.time.still, end = horizon + Math.min(last, 10);
	if (!p.time.keyed) {
		const d = p.time.still, span = prev.span && [prev.span[0] + d, prev.span[1] + d], one = (t0, t1, by) => ({ t0, t1, u0: t0 - by, u1: t1 - by, s: 1, c: -by, add: 0 });
		if (!w) { const all = one(-Infinity, Infinity, d); return mapped(prev, () => all, () => [all], span, end); }
		// what falls out at the start of the work area comes in at its end
		const m = mod(d, w.d), all = [one(-Infinity, w.x, d), one(w.x, w.x + m, m - w.d), one(w.x + m, w.y, m), one(w.y, Infinity, d)];
		// the frame that stands on the seam shows the start, however its time was worked out
		const pick = (t) => t < w.x ? all[0] : t < w.x + m - SAME ? all[1] : t <= w.y ? all[2] : all[3], live = all.filter((g) => g.t1 - g.t0 > NEAR);
		live.at(-1).late = true;
		return mapped(prev, pick, (a, b) => live.filter((g) => g.t1 > a && g.t0 < b), span, end);
	}
	const when = (t) => { const u = t - p.time.at(t); return w && t >= w.x && t <= w.y && u < w.x ? w.x + mod(u - w.x, w.d) : u; }, fine = fineOf(comp), time = p.time.layer;
	/** The moments at which the moments of a list are shown. */
	const shown = (a, b, list) => {
		const ts = joined([a], even(a + NEAR, b, fine), [b]), out = [];
		for (let i = 1; i < ts.length; i++) {
			const x = when(ts[i - 1]), y = when(ts[i]); if (Math.abs(y - x) > .5 * (w?.d ?? Infinity)) continue; const lo = Math.min(x, y), hi = Math.max(x, y);
			for (const u of list(lo, hi)) { let p0 = ts[i - 1], p1 = ts[i]; for (let k = 0; k < 40; k++) { const m = (p0 + p1) / 2; if (when(m) < u === x < y) p0 = m; else p1 = m; } out.push({ t: p1, on: x < y }); }
		}
		return out;
	};
	const wraps = (a, b) => { if (!w) return []; const out = [], ts = joined([a], even(a + NEAR, b, fine), [b]); for (let i = 1; i < ts.length; i++) { const x = when(ts[i - 1]), y = when(ts[i]); if (Math.abs(y - x) > .5 * w.d) { let p0 = ts[i - 1], p1 = ts[i]; for (let k = 0; k < 40; k++) { const m = (p0 + p1) / 2; if (Math.abs(when(m) - x) < .5 * w.d) p0 = m; else p1 = m; } out.push(p1); } } return out; };
	let all;
	const at = (t) => prev.at(when(t)), self = {
		at, still: false, span: prev.span?.map((t) => t + p.time.at(t)) ?? null,
		nodes: (a, b) => joined(even(a, b, fine), self.jumps(a, b)),
		jumps: (a, b) => joined(shown(a, b, prev.jumps).map((x) => x.t + (x.on ? 0 : JUST)), [...time.jumps(a, b), ...wraps(a, b)].filter((t) => Math.abs(at(t) - at(t - JUST)) > 1e-3)).filter((t) => t >= a && t < b),
		marks: (a, b) => joined(shown(a, b, prev.marks).map((x) => x.t), time.marks(a, b), wraps(a, b)),
		// each movement ends when its end is seen for the last time
		moves() {
			if (all) return all; const src = prev.moves(), seen = (u) => { const l = shown(0, end, (x, y) => u >= x && u < y ? [u] : []); return l.at(-1)?.t; };
			return all = src.length > 2000 ? [] : touching(src.map((x) => { const b = seen(x.b), a = seen(x.a) ?? 0; return b === undefined ? null : { ...x, a: Math.min(a, b), b, m: Math.min(x.m, b - a), l: Math.min(x.l, b - a), ma: Math.min(x.ma, b - a), la: Math.min(x.la, b - a) }; }).filter(Boolean).sort((x, y) => x.b - y.b));
		}
	};
	return self;
}

// --- Stepped Time: so many pictures a second ---
export function steps(prev, { rate }) {
	if (prev.still) return prev; const step = (t) => Math.floor((t + SAME) * rate) / rate, up = (t) => Math.ceil((t - SAME) * rate) / rate, at = (t) => prev.at(step(t)); let all;
	const turns = (a, b) => { const out = []; for (let i = Math.ceil(a * rate - 1e-9); i / rate < b; i++) if (Math.abs(prev.at(i / rate) - prev.at((i - 1) / rate)) > 1e-12) out.push(i / rate); return out; };
	return { at, still: false, span: prev.span?.map(up) ?? null, nodes: turns, jumps: turns, marks: turns, moves: () => all ??= touching(prev.moves().map((x) => { const b = up(x.b); return { ...move(b, b, x.d), da: x.da, mono: false }; })) };
}

// --- Loop: the keys again and again ---
export function repeat(prev, { comp, mode, before, after }) {
	// keys closer together than two pictures of any speed can show: nothing to repeat, only some hundred thousand rounds to work out
	const span = prev.span, d = span ? span[1] - span[0] : 0; if (prev.still || d < 1 / Math.max(comp.fps, 60) - 1e-4 || !before && !after) return prev;
	const [p, q] = span, by = mode === "on" ? prev.at(q) - prev.at(p) : 0, horizon = Math.max(comp.length, q) + 2 * d; // two rounds more, so that its last movement in sight is seen to go on
	// round 0 is the keys themselves. A later round begins JUST after the end of the one before, so the last pose is seen too
	const round = (t) => t > q + SAME && after ? Math.floor((t - p - 2 * SAME) / d) : t < p && before ? Math.floor((t - p) / d) : 0;
	const make = (k) => {
		const t0 = k === 0 && !before ? -Infinity : p + k * d, t1 = k === 0 && !after ? Infinity : p + (k + 1) * d, turned = mode === "back" && k % 2 !== 0;
		return { t0, t1, late: k > 0, u0: turned ? q : t0 === -Infinity ? t0 : p, u1: turned ? p : t1 === Infinity ? t1 : q, s: turned ? -1 : 1, c: turned ? p + q + k * d : -k * d, add: k * by };
	};
	return mapped(prev, (t) => make(round(t)), (a, b) => { const out = [], end = after ? Math.floor((Math.max(b, p) - p) / d) : 0; for (let k = before ? Math.min(0, Math.floor((a - p) / d)) : 0; k <= end; k++) { const g = make(k); if (g.t1 > a && g.t0 < b) out.push(g); } return out; }, [before ? Math.min(0, p) : p, after ? Math.max(comp.length, q) : q], horizon);
}

// --- Smooth: the mean of a stretch of time, its middle counting most ---
export function smooth(prev, { comp, p, loop, tables }) {
	if (prev.still || !p.time.keyed && p.time.still === 0) return prev;
	const w = loop ? area(comp) : null, owner = tables.cells ??= new Map(), get = (k) => piece(owner, k, () => {
		const c = cells(prev, k * PIECE, (k + 1) * PIECE), A = new Float64Array(c.n), F = new Float64Array(c.n);
		for (let i = 0; i + 1 < c.n; i++) { const x = c.T[i] - c.T[0], d = c.T[i + 1] - c.T[i], v = c.V[i], g = (c.W[i] - v) / d, s = d * (v + g * d / 2); A[i + 1] = A[i] + s; F[i + 1] = F[i] + x * s + d * d * (v / 2 + g * d / 3); }
		return { T: c.T, V: c.V, W: c.W, n: c.n, A, F, size: 5 * c.n };
	});
	/** The area under a piece up to s, and the same with each value times how far it is from the start of the piece: so a mean costs the same however long it is. */
	const upTo = (c, s, first) => {
		const i = cellAt(c.T, c.n, s), x = c.T[i], d = s - x, v = c.V[i], g = (c.W[i] - v) / (c.T[i + 1] - x), A = d * (v + g * d / 2);
		return first ? c.F[i] + (x - c.T[0]) * A + d * d * (v / 2 + g * d / 3) : c.A[i] + A;
	};
	/** Part of the mean at t: what lies between a and b. side: 1 before t, -1 after it. */
	const part = (a, b, t, half, side) => {
		let sum = 0;
		for (let k = Math.floor(a / PIECE); k * PIECE < b; k++) {
			const c = get(k), o = c.T[0], lo = Math.max(a, o), hi = Math.min(b, c.T[c.n]); if (!(hi > lo)) continue;
			sum += (upTo(c, hi, false) - upTo(c, lo, false)) * (1 + side * (o - t) / half) + side / half * (upTo(c, hi, true) - upTo(c, lo, true));
		}
		return sum;
	};
	/** From a to b, where the work area begins again at its ends. */
	const round = (a, b, t, half, side) => { if (!w) return part(a, b, t, half, side); let sum = 0; for (let k = Math.floor((a - w.x) / w.d); w.x + k * w.d < b; k++) { const by = k * w.d, lo = Math.max(a - by, w.x), hi = Math.min(b - by, w.y); if (hi > lo) sum += part(lo, hi, t - by, half, side); } return sum; };
	/** Half the stretch: shorter towards the ends, so that the first and the last pose stay. */
	const halfAt = (t) => { const h = p.time.at(t) / 2; return w ? Math.min(h, w.d / 2) : Math.min(h, t, comp.length - t); };
	const at = (t0) => {
		const amount = p.amount.at(t0); if (amount === 0) return prev.at(t0); const t = w ? w.wrap(t0) : t0, half = halfAt(t); if (!(half > 1e-5)) return prev.at(t0);
		const mean = (round(t - half, t, t, half, 1) + round(t, t + half, t, half, -1)) / half; if (amount === 1 && t === t0) return mean; return prev.at(t0) + amount * (mean - prev.at(t));
	};
	let all; const full = !p.amount.keyed && p.amount.still === 1, wide = (t) => Math.max(0, halfAt(clamp(t, 0, comp.length)));
	return added(prev, null, comp, {
		at,
		// at full strength nothing jumps any more
		...full && !p.time.keyed ? { jumps: (a, b) => prev.jumps(a, b).filter((t) => !(wide(t) > 1e-5)) } : {},
		moves: () => all ??= touching(prev.moves().map((x) => { const a = x.a - wide(x.a), b = x.b + wide(x.b); return { ...x, a, b, m: x.m + wide(x.b) * 2, l: x.l + wide(x.b) * 2, ma: x.ma + wide(x.a) * 2, la: x.la + wide(x.a) * 2 }; }))
	});
}

// --- Overshoot: a spring that feels every change of speed ---
/** A held key has no speed; the spring gets a push as if the pose had been swung there. This makes the first swing about a sixth of the way. */
const PUSH = .24;
/** A spring left to itself: how it stands (r) and moves (v) after s seconds. */
function swing(r, v, w, z, s) {
	const wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * s), c = Math.cos(wd * s), n = Math.sin(wd * s) / wd;
	return [e * (r * c + (v + z * w * r) * n), e * (v * c - (w * w * r + z * w * v) * n)];
}
export function overshoot(prev, { comp, p, held, loop, tables }) {
	if (prev.still) return prev;
	const w = loop ? area(comp) : null, owner = tables.swings ??= new Map(), start = w ? w.x : 0, ends = tables.ends ??= [], changing = p.speed.keyed || p.damping.keyed, speed = (t) => TURN * p.speed.at(t), damp = (t) => Math.min(p.damping.at(t), .9999);
	const far = Math.max(comp.length, 3600) + 100, pieces = w ? Math.ceil(w.d / PIECE - 1e-9) : Infinity;
	/** One piece, from how the spring stands at its start. s: the speed of the movement just before. */
	const run = (k, { r, v, s }, keep) => {
		const c = cells(prev, start + k * PIECE, w ? Math.min(w.y, start + (k + 1) * PIECE) : start + (k + 1) * PIECE, changing ? 120 : 0), R = keep && new Float64Array(c.n), S = keep && new Float64Array(c.n), jumped = w && k === 0;
		for (let i = 0; i < c.n; i++) {
			const d = c.T[i + 1] - c.T[i], now = (c.W[i] - c.V[i]) / d, o = speed(c.T[i]); v -= now - s; if (held && c.J[i] !== 0 && !(jumped && i === 0)) v += PUSH * o * c.J[i];
			if (keep) { R[i] = r; S[i] = v; } [r, v] = swing(r, v, o, damp(c.T[i]), d); s = now;
		}
		return keep ? { T: c.T, n: c.n, R, S, size: 3 * c.n } : { r, v, s };
	};
	/** How the spring stands at the start of the first piece. In a loop: so that it stands the same at the end. */
	const first = () => {
		if (!w) return { r: 0, v: 0, s: 0 }; let q = { r: 0, v: 0, s: 0 }; for (let k = 0; k < pieces; k++) q = run(k, q); const s = q.s; q = { r: 0, v: 0, s }; for (let k = 0; k < pieces; k++) q = run(k, q);
		// what is left of a swing after once through
		let a = [1, 0], b = [0, 1]; if (!changing) { const o = speed(0), z = damp(0); a = swing(1, 0, o, z, w.d); b = swing(0, 1, o, z, w.d); }
		else for (let k = 0; k < pieces; k++) { const x = start + k * PIECE, y = Math.min(w.y, x + PIECE), T = cells(prev, x, y, 120).T; for (let i = 0; i + 1 < T.length; i++) { const o = speed(T[i]), z = damp(T[i]), d = T[i + 1] - T[i]; a = swing(...a, o, z, d); b = swing(...b, o, z, d); } }
		const det = (1 - a[0]) * (1 - b[1]) - b[0] * a[1]; if (!(Math.abs(det) > 1e-12)) return { r: 0, v: 0, s };
		return { r: ((1 - b[1]) * q.r + b[0] * q.v) / det, v: ((1 - a[0]) * q.v + a[1] * q.r) / det, s };
	};
	const standing = (k) => { if (!ends.length) ends.push(first()); while (ends.length <= k) ends.push(run(ends.length - 1, ends[ends.length - 1])); return ends[k]; };
	const by = (t) => {
		const amount = p.amount.at(t); if (amount === 0) return 0; if (w) t = w.wrap(t); else if (t < 0 || t > far) return 0;
		const k = Math.min(Math.floor((t - start) / PIECE), pieces - 1), c = piece(owner, k, () => run(k, standing(k), true)), i = cellAt(c.T, c.n, t); return amount * swing(c.R[i], c.S[i], speed(c.T[i]), damp(c.T[i]), t - c.T[i])[0];
	};
	return added(prev, by, comp);
}

// --- Bounce: where a movement comes to rest it is thrown back, less each time ---
/** A bounce lower than this share of the movement can't be seen; how the last piece of a movement speeds up: like something that falls (2), at most a little harder (3). */
const LOW = 1e-3, FALL = [2, 3];
export function bounce(prev, { comp, p, loop, tables }) {
	if (prev.still) return prev; const w = loop ? area(comp) : null;
	/**
	 * What happens at the end of one movement, at t. The first bounce lasts 1 / speed and goes `high` of the way back, each one after it `high` of the one before, and so q times as long. They end when the
	 * next movement begins (free: the time until then); one that would last longer is shorter, and lower as gravity has it. To be thrown back it has to arrive fast, eased or not:
	 * so the last piece of the movement (fall: its time) becomes a fall onto the key.
	 */
	const one = (x, free) => {
		const high = p.bounciness.at(x.b), first = 1 / p.speed.at(x.b), q = Math.sqrt(high), whole = first / (1 - q); let hops = [], at = 0;
		for (let k = 0, d = first, h = high; k < 200 && h > LOW / 10 && free - at > 1e-3; k++, d *= q, h *= high) { const s = Math.min(1, (free - at) / d); hops.push([at, d * s, h * s * s]); at += d; if (s < 1) break; }
		const fall = x.l > 1e-4 ? x.l : 0, a = x.b - fall, va = prev.at(a + 1e-9), far = prev.at(x.b) - va, came = fall && x.on && far !== 0 ? clamp((prev.at(a + 2e-4) - prev.at(a + 1e-4)) / 1e-4 * fall / far, 0, 1) : 0;
		return { t: x.b, d: x.d, hops, end: Math.min(whole, free), fall: far === 0 ? 0 : fall, a, va, far, came, power: clamp(4 * q / first * fall, ...FALL) };
	};
	const events = () => {
		if (tables.events) return tables.events; const all = prev.moves().filter((x) => !w || x.b > w.x + NEAR && x.b <= w.y + NEAR); let l = [];
		all.forEach((x, i) => { const next = all[i + 1]?.a ?? (w && all[0].a >= w.x - NEAR ? all[0].a + w.d : w ? Math.max(all[0].a, w.x) + w.d : Infinity); if (Math.abs(x.d) > 1e-9 && p.bounciness.at(x.b) > 1e-6) l.push(one(x, Math.max(0, next - x.b))); });
		// in a loop the bounces of its end go on at its start, and a fall that begins before its end lands after its start
		if (w) l = l.flatMap((e) => [0, 1, ...Array.from({ length: Math.min(1000, Math.ceil(e.end / w.d)) }, (_, k) => -1 - k)].map((k) => ({ ...e, by: k * w.d }))); else for (const e of l) e.by = 0;
		l.sort((a, b) => a.t + a.by - a.fall - b.t - b.by + b.fall); let far = -Infinity;
		return tables.events = { l, T: Float64Array.from(l, (e) => e.t + e.by - e.fall), until: l.map((e) => far = Math.max(far, e.t + e.by + e.end)) };
	};
	const of = (e, t, amount) => {
		const s = t - e.by - e.t; if (s >= e.end) return 0;
		if (s < 0) { if (-s >= e.fall) return 0; const u = 1 + s / e.fall; return Math.min(1, amount) * (e.va + e.far * (e.came * u + (1 - e.came) * u ** e.power) - prev.at(t - e.by)); }
		let k = 0, n = e.hops.length - 1; while (k < n) { const m = k + n + 1 >> 1; if (e.hops[m][0] <= s) k = m; else n = m - 1; } if (n < 0) return 0;
		const [at, d, h] = e.hops[k], u = (s - at) / d; return u >= 1 ? 0 : -e.d * amount * h * 4 * u * (1 - u);
	};
	const by = (t) => {
		const amount = p.amount.at(t); if (amount === 0) return 0; const { l, until, T } = events(); if (w) t = w.wrap(t); let sum = 0;
		for (let i = from(T, t + 1e-12) - 1; i >= 0 && until[i] > t; i--) sum += of(l[i], t, amount); return sum;
	};
	/** The moments it touches the end again, as long as the bounce can be seen. */
	const landings = (a, b) => { const out = []; for (const e of events().l) { const t = e.t + e.by; if (t - e.fall >= b || t + e.end <= a) continue; for (const x of [t - e.fall, t, ...e.hops.filter((h) => h[2] > LOW).map(([at, d]) => t + at + d)]) if (x >= a && x < b) out.push(x); } return out.sort((x, y) => x - y); };
	return added(prev, by, comp, { nodes: (a, b) => joined(prev.nodes(a, b), even(a, b, fineOf(comp)), landings(a, b)), marks: (a, b) => joined(prev.marks(a, b), landings(a, b)) });
}
