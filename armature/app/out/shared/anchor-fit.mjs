// Position gets another course so that a thing stays where it is while the point it turns round is moved (1.2.0, docs/120-anchor.md): from p(t) to p(t) + by(t), where
// `by` follows from the turn, the size and, in 2D, the anchor's own keys. Numbers only, for both sides; anchor.mjs (3D) and flat.mjs (2D) say what `by` is.
// As few keys as will do: a course that keys can say exactly is said exactly (a size, a turn that rests, a hold); only an arc is approached, by curves that begin and end
// with the arc's own speed. One key for about every 30 degrees of a turn is enough for that.
import { reach } from "./one-side.mjs";
/** More keys than this are not made for one move of an anchor: something that turns that often would hold the window up. */
export const MANY = 5000;
const HAIR = 1e-6, THIRD = 1 / 3, close = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
/**
 * A key that was put here only for an arc says so in its influences: a thousandth of a percent and then 0.0000331, which no field, no handle and no command writes.
 * Such a key may go again with the next move; what the owner made stays.
 */
const MARK = .0331, sign = (part) => (Math.round(Math.min(1, Math.max(.001, part)) * 1e5) + MARK) / 1e3, signed = (influence) => Math.abs(influence * 1e3 - Math.floor(influence * 1e3) - MARK) < 1e-5;
export const isMade = (k) => k.inInterp === "bezier" && k.outInterp === "bezier" && signed(k.inEase.influence) && signed(k.outEase.influence);
const tidy = (v) => Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(12)) + 0, infl = (p) => Math.min(1, Math.max(.001, p / 100)), bezier = (a, b, c, d, s) => { const u = 1 - s; return u * u * u * a + 3 * u * u * s * b + 3 * u * s * s * c + s * s * s * d; };
const slope = (a, b, c, d, s) => { const u = 1 - s; return 3 * u * u * (b - a) + 6 * u * s * (c - b) + 3 * s * s * (d - c); };
const mix = (a, b, s) => a + (b - a) * s;

/** From key a to key b as four points of a curve [x, y]; null while it holds. The same sums as the app's own (core/curves.ts). */
function curve(a, b) {
	if (a.outInterp === "hold") return null;
	const dt = b.t - a.t, k = (b.v - a.v) / dt, o = a.outInterp === "bezier", i = b.inInterp === "bezier", x = o ? infl(a.outEase.influence) : i ? reach(b.inEase) : THIRD, y = i ? infl(b.inEase.influence) : o ? reach(a.outEase) : THIRD;
	return { t: [a.t, a.t + x * dt, b.t - y * dt, b.t], v: [a.v, a.v + (o ? a.outEase.speed : k) * x * dt, b.v - (i ? b.inEase.speed : k) * y * dt, b.v], straight: !o && !i };
}
/** Which part of the curve belongs to the time t. */
function solve({ t: [a, b, c, d] }, t) {
	let lo = 0, hi = 1, s = Math.min(1, Math.max(0, (t - a) / (d - a)));
	for (let n = 0; n < 40; n++) {
		const e = bezier(a, b, c, d, s) - t; if (Math.abs(e) < 1e-12) return s; if (e > 0) hi = s; else lo = s;
		const k = slope(a, b, c, d, s); let to = k !== 0 ? s - e / k : NaN; if (!(to > lo && to < hi)) to = (lo + hi) / 2; if (to === s) return s; s = to;
	}
	return s;
}
/** The piece of a curve from the time A to B, as a curve of its own: nothing is lost by cutting it. */
function cut(c, A, B) {
	if (c.straight) { const [a, , , d] = c.t, at = (t) => mix(c.v[0], c.v[3], (t - a) / (d - a)); return { t: [A, mix(A, B, THIRD), mix(B, A, THIRD), B], v: [at(A), mix(at(A), at(B), THIRD), mix(at(B), at(A), THIRD), at(B)], straight: true }; }
	const half = (p, s, last) => { const [a, b, c1, d] = p, ab = mix(a, b, s), bc = mix(b, c1, s), cd = mix(c1, d, s), abc = mix(ab, bc, s), bcd = mix(bc, cd, s), m = mix(abc, bcd, s); return last ? [m, bcd, cd, d] : [a, ab, abc, m]; };
	const s0 = close(A, c.t[0], HAIR) ? 0 : solve(c, A), s1 = close(B, c.t[3], HAIR) ? 1 : solve(c, B); let { t, v } = c;
	if (s1 < 1) { t = half(t, s1); v = half(v, s1); } if (s0 > 0) { const s = s0 / s1; t = half(t, s, true); v = half(v, s, true); }
	return { t, v, straight: false };
}
/** A number over time, `o`: { track, v }. on(A, B) gives it between two moments with no key of it in between: { rest: v } or { curve }; null when a key lies in between. */
function reader({ track, v = 0 }) {
	if (!track?.length) return { times: [], on: () => ({ rest: v }) };
	const first = track[0], last = track.at(-1);
	return {
		times: track.map((k) => k.t),
		on(A, B) {
			if (B <= first.t + HAIR) return { rest: first.v }; if (A >= last.t - HAIR) return { rest: last.v };
			let i = track.length - 2; while (i > 0 && track[i].t > A + HAIR) i--;
			const a = track[i], b = track[i + 1]; if (a.t > A + HAIR || b.t < B - HAIR) return null;
			const c = curve(a, b); return !c || c.v.every((y) => y === a.v) ? { rest: a.v } : { curve: cut(c, A, B) };
		}
	};
}
const atOf = (p, t) => { if (p.curve === undefined) return [p.rest, 0]; const c = p.curve; if (c.straight) { const k = (c.v[3] - c.v[0]) / (c.t[3] - c.t[0]); return [c.v[0] + k * (t - c.t[0]), k]; } const s = solve(c, t), dx = slope(...c.t, s); return [bezier(...c.v, s), dx === 0 ? 0 : slope(...c.v, s) / dx]; };
const startOf = ({ curve: c, rest }) => c ? [c.v[0], (c.v[1] - c.v[0]) / (c.t[1] - c.t[0])] : [rest, 0], endOf = ({ curve: c, rest }) => c ? [c.v[3], (c.v[3] - c.v[2]) / (c.t[3] - c.t[2])] : [rest, 0];

/**
 * place: the tracks of Position, one { track, v } for each of its numbers. from: the numbers that `by` is made of, the same way. by(values) gives how far each number of
 * Position goes; `turns`: which of `from` are angles (or anything else that `by` doesn't follow in a straight line). near: how far off an arc may be. fps: new keys lie on whole frames.
 * Gives { place: the new { track } or { v } for each number, added: at how many moments there is a key that wasn't there, off: the greatest distance left between, as far as measured }.
 * Null when it would take more than MANY keys.
 */
// The shape of an arc in time is that of the turn it comes from: a curve with the turn's own two influences follows an eased turn with a few keys, where thirds would need many.
export function refit({ place, from, by, turns, near, fps }) {
	const P = place.map(reader), X = from.map(reader), xTimes = distinct(X.flatMap((r) => r.times)), zero = by(X.map((r) => startOf(r.on(-Infinity, xTimes[0] ?? 0))[0]));
	// numbers that all go the same way at every moment: their keys are just shifted, and that is exact
	const spans = (ts) => ts.slice(1).map((b, i) => [ts[i], b]), moves = place.map(() => false), seen = (o) => o.forEach((v, i) => { if (!close(v, zero[i], 1e-9 * Math.max(1, Math.abs(v)))) moves[i] = true; });
	if (xTimes.length > 1) for (const [A, B] of spans(xTimes)) { const x = X.map((r) => r.on(A, B)); for (const u of [0, .13, .31, .5, .62, .83, 1]) { seen(by(x.map((p) => (u === 0 ? startOf(p) : u === 1 ? endOf(p) : atOf(p, mix(A, B, u)))[0]))); } }
	if (xTimes.length) seen(by(X.map((r) => r.on(xTimes.at(-1), Infinity).rest)));
	const shift = (o, d) => d === 0 ? o : o.track?.length ? { track: o.track.map((k) => ({ ...k, v: tidy(k.v + d) })) } : { v: tidy(o.v + d) };
	if (!moves.some(Boolean)) return { place: place.map((o, i) => shift(o, zero[i])), added: 0, off: 0 };

	const on = place.map((_, i) => i).filter((i) => moves[i]), was = distinct(on.flatMap((i) => P[i].times));
	// a key that was made here for an arc, and that nothing else needs, doesn't have to be there again
	const made = (t) => on.every((i) => { const k = place[i].track?.find((q) => close(q.t, t, HAIR)); return !k || isMade(k); });
	const loose = was.filter((t) => made(t) && !xTimes.some((x) => close(x, t, HAIR))), T = distinct([...xTimes, ...was.filter((t) => !loose.includes(t))]), all = distinct([...T, ...loose]), sides = on.map(() => new Map()); let off = 0;
	const side = (n, t) => { const m = sides[n], k = [...m.keys()].find((x) => close(x, t, HAIR)) ?? t; if (!m.has(k)) m.set(k, {}); return m.get(k); };
	/** All numbers of a stretch: where it begins and ends with which speed, and what they are in between. */
	const look = (A, B) => {
		const ts = [A, ...all.filter((t) => t > A + HAIR && t < B - HAIR), B], parts = spans(ts).map(([a, b]) => ({ a, b, p: on.map((i) => P[i].on(a, b)), x: X.map((r) => r.on(a, b)) }));
		const sums = (part, get) => { const x = part.x.map(get), p = part.p.map(get), o = by(x.map((y) => y[0])); let rate = o.map(() => 0); const fast = Math.max(...x.map((y) => Math.abs(y[1]))); if (fast > 0) { const e = 1e-3 / Math.max(1e-3, fast) , a = by(x.map((y) => y[0] + y[1] * e)), b = by(x.map((y) => y[0] - y[1] * e)); rate = a.map((v, i) => (v - b[i]) / (2 * e)); } return on.map((i, n) => [p[n][0] + o[i], p[n][1] + rate[i]]); };
		return { parts, start: sums(parts[0], startOf), end: sums(parts.at(-1), endOf), at: (t) => sums(parts.find((q) => t <= q.b) ?? parts.at(-1), (p) => atOf(p, t)) };
	};
	/** The stretch as one curve each, when that is exact: no angle moves, and all that moves does so in the same rhythm. Else null. */
	const exact = (s) => {
		if (s.parts.length > 1) return null; const [{ a, b, p, x }] = s.parts; if (x.some((q, k) => turns.includes(k) && q.curve)) return null;
		const base = by(x.map((q) => startOf(q)[0])), given = x.map((q, k) => q.curve ? { k, c: q.curve } : null).filter(Boolean);
		const share = given.map(({ k }) => { const o = by(x.map((q, j) => startOf(q)[0] + (j === k ? 1 : 0))); return o.map((v, i) => v - base[i]); }), out = [];
		for (const [n, i] of on.entries()) {
			const list = [...p[n].curve ? [{ c: p[n].curve, k: 1 }] : [], ...given.map(({ c }, j) => ({ c, k: share[j][i] })).filter((q) => Math.abs(q.k) > 1e-12)], one = list[0]?.c, rest = startOf(p[n])[0] + base[i];
			if (!one) { out.push({ v: [rest, rest, rest, rest], still: true }); continue; }
			if (list.some(({ c }) => !close(c.t[1], one.t[1], 1e-9 * (b - a)) || !close(c.t[2], one.t[2], 1e-9 * (b - a)))) return null;
			out.push({ t: one.t, straight: list.every(({ c }) => c.straight), v: [0, 1, 2, 3].map((m) => rest + list.reduce((sum, { c, k }) => sum + k * (c.v[m] - c.v[0]), 0)) });
		}
		// a size and an anchor that move at once are multiplied: that is no such curve
		return [.25, .5, .75].every((u) => { const w = s.at(mix(a, b, u)); return out.every((c, n) => close(c.still ? c.v[0] : c.straight ? mix(c.v[0], c.v[3], u) : bezier(...c.v, solve(c, mix(a, b, u))), w[n][0], 1e-7 * Math.max(1, Math.abs(w[n][0])))); }) ? out : null;
	};
	/** Of the curves with the right places and speeds at both ends the one that strays least in between: { off, a, b }, a and b its influences there. */
	const best = (s, A, B, far = Infinity) => {
		const h = B - A, n = Math.min(48, Math.max(8, Math.ceil(h * fps * 2))), ways = [[THIRD, THIRD]]; let least = null;
		for (const r of X) { const { curve: c } = r.on(A, B); if (!c || c.straight || ways.length > 3) continue; const w = [(c.t[1] - A) / h, (B - c.t[2]) / h]; if (!ways.some((q) => close(q[0], w[0], 1e-4) && close(q[1], w[1], 1e-4))) ways.unshift(w); }
		for (const way of ways) {
			const [ia, ib] = way.map(sign), a = ia / 100, b = ib / 100; let worst = 0;
			for (let i = 1; i < n; i++) { const u = i / n, want = s.at(bezier(A, A + a * h, B - b * h, B, u)); let d = 0; for (const m of on.keys()) { const [p, dp] = s.start[m], [q, dq] = s.end[m]; d += (bezier(p, p + dp * a * h, q - dq * b * h, q, u) - want[m][0]) ** 2; } worst = Math.max(worst, Math.sqrt(d)); if (worst > Math.min(far, least?.off ?? Infinity)) break; }
			if (least === null || worst < least.off) least = { off: worst, a: ia, b: ib }; if (worst <= near) break;
		}
		return least;
	};
	const arc = (s, A, B, w) => { off = Math.max(off, w.off); for (const n of on.keys()) { const [a, da] = s.start[n], [b, db] = s.end[n]; Object.assign(side(n, A), { v: a, out: ease(da, w.a) }); Object.assign(side(n, B), { v: b, in: ease(db, w.b) }); } };
	const ease = (speed, influence) => ({ interp: "bezier", ease: { speed: tidy(speed), influence } }), still = { interp: "linear", ease: { speed: 0, influence: 33.33 } }, held = { interp: "hold", ease: { speed: 0, influence: 33.33 } };
	let count = 0;
	function fit(A, B) {
		for (;;) {
			const s = look(A, B), whole = exact(s);
			if (whole) {
				for (const [n, c] of whole.entries()) {
					const h = B - A; if (c.still || c.straight) { Object.assign(side(n, A), { v: c.v[0], out: still }); Object.assign(side(n, B), { v: c.v[3], in: still }); continue; }
					Object.assign(side(n, A), { v: c.v[0], out: { interp: "bezier", ease: { speed: tidy((c.v[1] - c.v[0]) / (c.t[1] - A)), influence: tidy((c.t[1] - A) / h * 100) } } });
					Object.assign(side(n, B), { v: c.v[3], in: { interp: "bezier", ease: { speed: tidy((c.v[3] - c.v[2]) / (B - c.t[2])), influence: tidy((B - c.t[2]) / h * 100) } } });
				}
				return;
			}
			const w = best(s, A, B); if (w.off <= near) { arc(s, A, B, w); return; }
			// the farthest whole frame up to which one curve is enough; the rest begins there
			let lo = Math.floor(A * fps + HAIR) + 1, hi = Math.ceil(B * fps - HAIR) - 1; if (lo > hi) { arc(s, A, B, w); return; }
			let to = lo; while (lo <= hi) { const m = lo + hi >> 1; if (best(look(A, m / fps), A, m / fps, near).off <= near) { to = m; lo = m + 1; } else hi = m - 1; }
			const first = look(A, to / fps); arc(first, A, to / fps, best(first, A, to / fps)); A = to / fps; if (++count > MANY) return;
		}
	}
	for (const [A, B] of spans(T)) {
		if (count > MANY) return null;
		// a hold ends in a jump: up to there it stays what it was
		const here = look(A, B), next = T.find((t) => t > B + HAIR), then = next === undefined ? on.map((i) => [startOf(P[i].on(B, Infinity))[0] + by(X.map((r) => startOf(r.on(B, Infinity))[0]))[i]]) : look(B, next).start, jumps = here.end.some(([v], n) => !close(v, then[n][0], 1e-7 * Math.max(1, Math.abs(v))));
		if (!jumps) { fit(A, B); continue; }
		const rests = here.parts.every((q) => [...q.p, ...q.x].every((c) => c.curve === undefined)), f = (Math.ceil(B * fps - HAIR) - 1) / fps;
		if (rests || f <= A + HAIR) { for (const n of on.keys()) { Object.assign(side(n, A), { v: here.start[n][0], out: held }); Object.assign(side(n, B), { v: then[n][0], in: still }); } if (!rests) off = Math.max(off, Math.hypot(...here.end.map(([v], n) => v - here.start[n][0]))); continue; }
		fit(A, f); const at = look(A, B).at(f); for (const n of on.keys()) { Object.assign(side(n, f), { v: at[n][0], out: held }); Object.assign(side(n, B), { v: then[n][0], in: still }); } off = Math.max(off, Math.hypot(...here.end.map(([v], n) => v - at[n][0])));
	}
	if (count > MANY) return null;
	const out = place.map((o, i) => {
		const n = on.indexOf(i); if (n < 0) return shift(o, zero[i]);
		const track = [...sides[n]].sort((a, b) => a[0] - b[0]).map(([t, s]) => {
			const k = o.track?.find((q) => close(q.t, t, HAIR)), mine = (e) => k && !isMade(k) && signed(e.ease.influence) ? { ...e.ease, influence: Math.round(e.ease.influence * 1e3) / 1e3 } : { ...e.ease };
			const a = s.in ?? (s.out.interp === "bezier" ? ease(s.out.ease.speed, s.out.ease.influence) : still), b = s.out ?? (s.in.interp === "bezier" ? ease(s.in.ease.speed, s.in.ease.influence) : still);
			const { auto, ...old } = k ?? {}; return { ...old, t: k?.t ?? t, v: tidy(s.v), inInterp: a.interp === "hold" ? "linear" : a.interp, outInterp: b.interp, inEase: mine(a), outEase: mine(b), continuous: (k?.continuous ?? true) && !(a.interp === "bezier" && b.interp === "bezier" && !close(a.ease.speed, b.ease.speed, 1e-6 * Math.max(1, Math.abs(a.ease.speed)))) };
		});
		// back where nothing moves, and only keys of its own making: no keys at all
		return track.every((k) => close(k.v, track[0].v, 2 * near)) && track.every((k) => !(k.inInterp === "bezier" && k.inEase.speed !== 0 && Math.abs(k.inEase.speed) > 100 * near)) && !(o.track?.some((k) => !made(k.t))) && o.track?.length ? { v: tidy(track[0].v) } : { track };
	});
	const now = distinct(out.flatMap((o) => o.track?.map((k) => k.t) ?? [])); return { place: out, added: now.filter((t) => !was.some((x) => close(x, t, HAIR))).length, off };
}
/** The other choice: every key that is there goes its own way, and none is added. Right at the keys only; without keys right at `t`. */
export function nudged({ place, from, by }, t) { const at = going({ from, by }), kept = from.some((o) => o.track?.length > 1) && place.some((o) => o.track?.length > 1); return { place: moveKeys(place, at, t, (k) => at(k.t)), added: 0, off: 0, kept }; }
/** While the hand still moves and a fit would take too long: all of Position goes as far as it has to at the time t. Right there, and nowhere else. */
export function shifted({ place, from, by }, t) { const at = going({ from, by }), d = at(t); return { place: moveKeys(place, at, t, () => d), added: 0, off: 0 }; }
const moveKeys = (place, at, t, to) => place.map((o, i) => o.track?.length ? { track: o.track.map((k) => ({ ...k, v: tidy(k.v + to(k)[i]) })) } : { v: tidy(o.v + at(t)[i]) });
/** by() at a moment. */
function going({ from, by }) {
	const X = from.map(reader); return (u) => by(X.map((r) => { const ts = r.times, a = [...ts].reverse().find((x) => x <= u + HAIR) ?? -Infinity, b = ts.find((x) => x > u + HAIR) ?? Infinity; return atOf(r.on(a, b), u)[0]; }));
}
/** Puts what a fit gave into the document. */
export function placed(doc, ids, place) {
	const tracks = { ...doc.tracks }, statics = { ...doc.statics };
	ids.forEach((id, i) => { if (place[i].track) { tracks[id] = place[i].track; delete statics[id]; } else { delete tracks[id]; statics[id] = place[i].v; } });
	return { ...doc, tracks, statics };
}
function distinct(list) { const out = []; for (const t of [...list].sort((a, b) => a - b)) if (!out.length || t - out.at(-1) > HAIR) out.push(t); return out; }
