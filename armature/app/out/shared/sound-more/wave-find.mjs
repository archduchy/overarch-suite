// What the wave editor looks for in a sound (docs/180-wave.md): places without a jump, where it begins and ends, good loops, places to slice at, levels. Pure; gives places, changes nothing.
import { dbOf } from "../sound.mjs";
import { joined, loopFade, piece } from "./wave-parts.mjs";

const { abs, floor, max, min, round, sqrt } = Math, clamp = (v, a, b) => min(b, max(a, v));
/** The place nearest to `at` where the sound goes through nothing, at most `within` samples away: between two samples of different sign the smaller one. With two sides both count: the place where they are quietest together among the crossings of their middle. */
export function zeroNear(a, at, within = 480) {
	const [x, y = x] = a.channels, n = a.frames; if (at <= 0) return 0; if (at >= n) return n; const mid = (i) => x[i] + y[i], lo = max(1, at - within), hi = min(n - 1, at + within); let best = -1, cost = Infinity;
	for (let i = lo; i <= hi; i++) { const v = mid(i), w = mid(i - 1); if (v !== 0 && v > 0 === w > 0 && w !== 0) continue; const p = abs(v) <= abs(w) ? i : i - 1, c = abs(p - at) + 4 * within * (abs(x[p]) + abs(y[p])); if (c < cost) { cost = c; best = p; } }
	return best < 0 ? at : best;
}
/** The next (way 1) or the one before (-1) of those places; the edge when there is none. */
export function zeroNext(a, at, way) { const [x, y = x] = a.channels, mid = (i) => x[i] + y[i]; for (let i = at + way; i > 0 && i < a.frames; i += way) { const v = mid(i), w = mid(i - 1); if (v === 0 || v > 0 !== w > 0 && abs(v) <= abs(w)) return i; } return way > 0 ? a.frames : 0; }

/** What a stretch holds: { peak, rms, dc } in dB and as a share, for both sides together and each. */
export function levelsOf(a, from = 0, to = a.frames) {
	const n = max(1, to - from), each = a.channels.map((x) => { let p = 0, s = 0, d = 0; for (let i = from; i < to; i++) { const v = x[i]; if (abs(v) > p) p = abs(v); s += v * v; d += v; } return { peak: p, power: s / n, dc: d / n }; }), all = { peak: max(...each.map((e) => e.peak)), power: each.reduce((s, e) => s + e.power, 0) / each.length };
	return { peak: dbOf(all.peak), rms: dbOf(sqrt(all.power)), each: each.map((e) => ({ peak: dbOf(e.peak), rms: dbOf(sqrt(e.power)), dc: e.dc })) };
}
/** Where the sound begins and ends: { from, to }. It opens where 5 ms are louder than `db`, and ends where they stay 6 dB quieter than that; `before` and `after` samples are kept. null when nothing is that loud. */
export function soundIn(a, { db = -60, before = 240, after = 960, from = 0, to = a.frames } = {}) {
	const W = 240, H = 48, open = 10 ** (db / 20), shut = open / 2, n = floor((to - from + H - 1) / H), loud = new Float32Array(n); for (let k = 0; k < n; k++) { const s = from + k * H, e = min(to, s + W); let m = 0; for (const x of a.channels) { let p = 0; for (let i = s; i < e; i++) p += x[i] * x[i]; m = max(m, p / (e - s)); } loud[k] = sqrt(m); }
	let k = 0; while (k < n && loud[k] < open) k++; if (k === n) return null; let z = n - 1; while (z > k && loud[z] < shut) z--; const quiet = (i) => a.channels.every((x) => abs(x[i]) < shut);
	let s = from + k * H, e = min(to, from + z * H + W); while (s < e - 1 && quiet(s)) s++; while (e > s + 1 && quiet(e - 1)) e--; return { from: max(from, s - before), to: min(to, e + after) };
}
/** The stretches of silence of at least `least` samples inside, for taking them out: [[from, to], …], with `keep` samples left at both their ends. */
export function silencesIn(a, { db = -60, least = 9600, keep = 960 } = {}) {
	const out = [], line = 10 ** (db / 20); let s = -1; const end = (e) => { if (s >= 0 && e - s >= max(least, 2 * keep + 1)) out.push([s === 0 ? 0 : s + keep, e === a.frames ? e : e - keep]); s = -1; };
	for (let i = 0; i < a.frames; i++) { if (a.channels.every((x) => abs(x[i]) < line)) { if (s < 0) s = i; } else if (s >= 0 && i - s > 0) end(i); } end(a.frames); return out;
}

// --- loops -------------------------------------------------------------------------------------------------------------------------------------------
const middle = (a) => { const [x, y = x] = a.channels, o = new Float32Array(a.frames); for (let i = 0; i < o.length; i++) o[i] = (x[i] + y[i]) / 2; return o; };
const sums = (x) => { const o = new Float64Array(x.length + 1); for (let i = 0; i < x.length; i++) o[i + 1] = o[i] + x[i] * x[i]; return o; };
/** How alike the sound is round two places, -1 to 1: w samples before and after each. */
function match(x, s, p, q, w) { const l = min(w, p, q), r = min(w, x.length - p, x.length - q); let c = 0; for (let i = -l; i < r; i++) c += x[p + i] * x[q + i]; const e = (s[p + r] - s[p - l]) * (s[q + r] - s[q - l]); return e > 1e-20 ? c / sqrt(e) : 0; }
/**
 * The best loops inside from..to: [{ from, to, match: 0 to 1, jump: dB between its two ends }, …], the best first, each at another place. The start is looked for in the first part, the end in the last
 * (`reach`: how big a share of the stretch each of them is), and no loop is shorter than `least`. Both ends lie where the middle of the sound goes up through nothing.
 */
export function findLoops(a, { from = 0, to = a.frames, least = 4800, reach = .3, count = 5 } = {}) {
	const n = to - from; if (n < max(960, least)) return []; const D = 8, x = middle(a), full = sums(x), m = floor(a.frames / D), y = new Float32Array(m); for (let i = 0; i < m; i++) { let s = 0; for (let k = 0; k < D; k++) s += x[i * D + k]; y[i] = s / D; }
	const ys = sums(y), W = clamp(floor(n / 8 / D), 30, 240), big = 4800, level = (p) => { const l = max(0, p - big), r = min(a.frames, p + big); return dbOf(sqrt((full[r] - full[l]) / (r - l))); }; let whole = -99; for (let p = from; p < to; p += big) whole = max(whole, level(p));
	const span = max(1, floor(n * reach)), rising = (p) => { for (let k = 0; k < 480; k++) for (const q of k ? [p + k, p - k] : [p]) if (q > from && q < to && x[q - 1] < 0 && x[q] >= 0) return q; return p; }, starts = [...new Set(Array.from({ length: 48 }, (_, i) => rising(from + round(span * i / 47))))], found = [];
	for (const s of starts) {
		const p = round(s / D), lo = max(p + floor(least / D), floor((to - span) / D)), hi = min(m - 1, floor(to / D)), ls = level(s); if (ls < whole - 30) continue; const top = []; let a1 = -2, a2 = -2, v1 = 0;
		// the tops of how alike it is are looked at more closely
		for (let q = lo; q <= hi; q++) { const v = match(y, ys, p, q, W); if (a1 > a2 && a1 >= v) top.push([a1, v1]); a2 = a1; a1 = v; v1 = q; } if (a1 > a2) top.push([a1, v1]);
		top.sort((g, h) => h[0] - g[0]); for (const [, q] of top.slice(0, 4)) {
			let best = -2, at = q * D; for (let e = max(from + 1, q * D - D); e <= min(to, q * D + D); e++) { const v = match(x, full, s, e, min(1200, W * D)); if (v > best) { best = v; at = e; } } if (at - s < least) continue;
			const jump = level(at) - ls; found.push({ from: s, to: at, match: max(0, best), jump, score: best - abs(jump) * .05 - max(0, whole - ls - 6) * .02 + .05 * (at - s) / n });
		}
	}
	found.sort((g, h) => h.score - g.score || g.from - h.from || g.to - h.to); const out = [], apart = max(480, n * .02); for (const f of found) { if (out.every((o) => abs(o.from - f.from) + abs(o.to - f.to) > apart)) out.push({ from: f.from, to: f.to, match: round(f.match * 1000) / 1000, jump: round(f.jump * 10) / 10 }); if (out.length === count) break; } return out;
}
/** A first value for how long a loop's crossing is: short where both ends are alike, long where they aren't; never more than a third of it. */
export const fadeFor = (loop) => loopFade(loop.from, loop.to, min(round((loop.to - loop.from) / 3), loop.match > .95 ? 480 : loop.match > .7 ? 2400 : 9600));
/** How much a repeated sound jumps at its seam, against how much it moves elsewhere near it: 1 is as everywhere. */
export function seamOf(a) { let worst = 0; for (const x of a.channels) { const n = x.length, w = min(480, n >> 1); let s = 0, k = 0; const d = (i) => x[(i + 2 * n) % n] - 2 * x[(i - 1 + 2 * n) % n] + x[(i - 2 + 2 * n) % n]; for (let i = -w; i < w; i++) if (i < 0 || i > 1) { s = max(s, abs(d(i))); k++; } worst = max(worst, k && s > 1e-9 ? max(abs(d(0)), abs(d(1))) / s : 0); } return worst; }

// --- slices ------------------------------------------------------------------------------------------------------------------------------------------
/** Where to cut so that every hit begins a part: the hits at least as strong as `least`, `apart` samples from a stronger one, each `before` samples early and on the nearest quiet place before it. */
export function slicesAt(a, hits, { least = .2, apart = 2400, before = 96, from = 0, to = a.frames } = {}) {
	const kept = []; for (const h of hits.filter((h) => h[1] >= least && h[0] >= from && h[0] < to).sort((p, q) => q[1] - p[1] || p[0] - q[0])) if (kept.every((k) => abs(k - h[0]) >= apart)) kept.push(h[0]);
	return [...new Set(kept.map((h) => { const p = max(from, h - before); return p <= from + 1 ? from : clamp(zeroNear(a, p, before >> 1), from, to); }))].sort((p, q) => p - q).filter((p) => p > from);
}
/** The same number of parts, all as long. */
export const evenly = (from, to, parts) => Array.from({ length: parts - 1 }, (_, i) => round(from + (to - from) * (i + 1) / parts));
/** The parts between the places, as sounds of their own, each with quiet edges. Whole parts of a sound: what lies between two cuts. */
export const partsAt = (a, places, { from = 0, to = a.frames, join = 96 } = {}) => { const all = [from, ...places.filter((p) => p > from && p < to), to]; return all.slice(1).map((e, i) => ({ from: all[i], to: e, ...joined([piece(a, all[i], e - all[i])], join, a.channels.length) })); };
