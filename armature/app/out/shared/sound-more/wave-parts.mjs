// The sums of the wave editor (docs/180-wave.md): pure functions on a sound { channels: [Float32Array, one or two], frames }. Nothing given is ever changed; each gives a new sound.
// Every edit that puts two stretches side by side goes through `joined`, so no edit leaves a click. Places and lengths are whole samples at 48,000 a second.
import { RATE, SILENT, fadeAt, gainOf } from "../sound.mjs";
import { read, resample, Stretch } from "../sound-dsp.mjs";
import { findHits } from "../sound-hits.mjs";

const { abs, cos, max, min, PI, round, sqrt } = Math, ease = (u) => u <= 0 ? 0 : u >= 1 ? 1 : (1 - cos(PI * u)) / 2;
export const sound = (channels) => ({ channels, frames: channels[0].length }), copy = (a) => sound(a.channels.map((x) => x.slice()));
/** Which channels an edit is about; a sound with one channel has no sides. */
const sidesOf = (a, side) => a.channels.length < 2 || side === "both" || side === undefined ? a.channels.map((_, i) => i) : [side === "left" ? 0 : 1];

// --- joins -------------------------------------------------------------------------------------------------------------------------------------------
/** How alike two stretches are, from 0 (nothing in common) to 1: l[c][i] against r[c][i]. */
function alike(l, r, n) { let a = 0, b = 0, c = 0; l.forEach((x, k) => { const y = r[k]; for (let i = 0; i < n; i++) { a += x[i] * x[i]; b += y[i] * y[i]; c += x[i] * y[i]; } }); return a > 0 && b > 0 ? min(1, max(0, c / sqrt(a * b))) : 0; }
/** From l to r over n samples, as loud in the middle as at both ends, however alike the two are. */
export function crossed(l, r, n) {
	const p = alike(l, r, n); return l.map((x, k) => { const y = r[k], o = new Float32Array(n); for (let i = 0; i < n; i++) { const w = ease((i + .5) / n), v = 1 - w, z = 1 / sqrt(v * v + w * w + 2 * p * v * w); o[i] = (v * x[i] + w * y[i]) * z; } return o; });
}
/** A stretch of a sound: n samples from `from` on, or backwards. It can be read past both its ends, where the sound it is cut from goes on. */
export const piece = (a, from, n, back = false) => ({ a, from, n, back });
const hush = (width, n) => ({ a: { channels: Array.from({ length: width }, () => new Float32Array(0)), frames: 0 }, from: 0, n, back: false });
/** Samples k .. k + n of a piece into o; outside of its sound it is silent. */
function take({ a, from, n: long, back }, c, k, n, o, at) {
	const x = a.channels[min(c, a.channels.length - 1)], f = a.frames; if (back) { for (let i = 0; i < n; i++) { const j = from + long - 1 - k - i; o[at + i] = j >= 0 && j < f ? x[j] : 0; } return; }
	const s = from + k, lo = max(0, s), hi = min(f, s + n); if (hi > lo) o.set(x.subarray(lo, hi), at + lo - s);
}
const LOUD = 1e-3, sampleOf = (p, c, k) => { const o = new Float32Array(1); take(p, c, k, 1, o, 0); return o[0]; }, steps = (width, p, k) => { for (let c = 0; c < width; c++) if (abs(sampleOf(p, c, k)) > LOUD) return true; return false; };
/**
 * Pieces one after the other, as long as they are together. At each place where two meet they cross over `join` samples, half before and half after it, with what each would have gone on with; so nothing gets shorter.
 * A piece that begins (or ends) in the middle of a wave at the very edge of the result, or whose sound has nothing before it, comes in over half of that.
 */
export function joined(list, join, width = max(...list.map((p) => p.a.channels.length))) {
	const all = list.filter((p) => p.n > 0), total = all.reduce((s, p) => s + p.n, 0), out = Array.from({ length: width }, () => new Float32Array(total)), h0 = join >> 1; let at = 0;
	for (const p of all) { for (let c = 0; c < width; c++) take(p, c, 0, p.n, out[c], at); at += p.n; } if (!all.length || h0 < 1) return sound(out); at = 0;
	const grow = (p, k, n, o) => { // what a piece has before its sound began, or after it ended, is nothing: it must not start with a jump
		const first = p.back ? p.from + p.n - p.a.frames : -p.from, last = p.back ? p.from + p.n : p.a.frames - p.from; if (first > k && first < k + n && steps(width, p, first)) for (let i = first; i < min(k + n, first + h0); i++) for (let c = 0; c < width; c++) o[c][i - k] *= ease((i - first + .5) / h0);
		if (last > k && last < k + n && steps(width, p, last - 1)) for (let i = max(k, last - h0); i < last; i++) for (let c = 0; c < width; c++) o[c][i - k] *= ease((last - i - .5) / h0);
	};
	for (let i = 0; i < all.length; i++) {
		const p = all[i], next = all[i + 1], end = at + p.n; if (i === 0 && starts(p)) { const n = min(h0, all.length === 1 ? p.n >> 1 : p.n); for (let k = 0; k < n; k++) for (let c = 0; c < width; c++) out[c][k] *= ease((k + .5) / n); }
		if (!next) { if (ends(p)) { const n = min(h0, all.length === 1 ? p.n >> 1 : p.n); for (let k = 0; k < n; k++) for (let c = 0; c < width; c++) out[c][total - 1 - k] *= ease((k + .5) / n); } break; }
		const onward = !p.back && !next.back && p.a === next.a && next.from === p.from + p.n, h = min(h0, i === 0 ? p.n : p.n >> 1, i + 2 === all.length ? next.n : next.n >> 1);
		if (!onward && h > 0) { const l = Array.from({ length: width }, () => new Float32Array(2 * h)), r = l.map(() => new Float32Array(2 * h)); for (let c = 0; c < width; c++) { take(p, c, p.n - h, 2 * h, l[c], 0); take(next, c, -h, 2 * h, r[c], 0); } grow(p, p.n - h, 2 * h, l); grow(next, -h, 2 * h, r); crossed(l, r, 2 * h).forEach((o, c) => out[c].set(o, end - h)); }
		at = end;
	}
	/** Cut out of the middle of a sound, and not where it is quiet. The sound's own first and last sample stay as they are. */
	function starts(p) { return !(p.back ? false : p.from === 0) && steps(width, p, 0); }
	function ends(p) { return !(p.back ? false : p.from + p.n === p.a.frames) && steps(width, p, p.n - 1); }
	return sound(out);
}

// --- cut, put in, take out ---------------------------------------------------------------------------------------------------------------------------
export const removed = (a, from, to, join) => joined([piece(a, 0, from), piece(a, to, a.frames - to)], join, a.channels.length);
export const cropped = (a, from, to, join) => joined([piece(a, from, to - from)], join, a.channels.length);
export const spaced = (a, at, n, join) => joined([piece(a, 0, at), hush(a.channels.length, n), piece(a, at, a.frames - at)], join, a.channels.length);
/** `part` { a, from, n } in the place of from..to, `times` times one after the other. A part with one channel goes to both sides, and into a sound with one channel a part with two comes as their middle. */
export const pasted = (a, from, to, part, join, times = 1) => { const p = piece(shaped(part.a, a.channels.length), part.from, part.n); return joined([piece(a, 0, from), ...Array.from({ length: times }, () => p), piece(a, to, a.frames - to)], join, a.channels.length); };
const shaped = (a, width) => a.channels.length === width || width === 2 ? a : mono(a);
/** `part` on top of what is there from `at` on; the sound gets longer when it has to. `db`: the part's loudness, `under`: what is there, while the part lasts. */
export function mixed(a, at, part, { db = 0, under = 0, join = 0, side = "both" } = {}) {
	const b = joined([piece(shaped(part.a, a.channels.length), part.from, part.n)], join, a.channels.length), n = max(a.frames, at + b.frames), g = gainOf(db), u = gainOf(under), on = sidesOf(a, side), h = min(join, b.frames >> 1);
	return sound(a.channels.map((x, c) => { const o = new Float32Array(n); o.set(x); if (on.includes(c)) for (let i = 0, y = b.channels[c]; i < b.frames; i++) { const w = h > 0 ? ease((min(i, b.frames - 1 - i) + .5) / h) : 1; o[at + i] = o[at + i] * (1 + (u - 1) * w) + y[i] * g; } return o; }));
}
export const reversed = (a, from, to, join, side) => { const o = joined([piece(a, 0, from), piece(a, from, to - from, true), piece(a, to, a.frames - to)], join, a.channels.length), on = sidesOf(a, side); return on.length === a.channels.length ? o : sound(a.channels.map((x, c) => on.includes(c) ? o.channels[c] : x.slice())); };

// --- loudness ----------------------------------------------------------------------------------------------------------------------------------------
/** fn(v, i, channel) for the samples from..to; at an end that lies inside the sound the change comes in over `join` samples, within the stretch. */
export function within(a, from, to, join, side, fn) {
	const on = sidesOf(a, side), h = min(join, to - from >> 1), l = from > 0 ? h : 0, r = to < a.frames ? h : 0;
	return sound(a.channels.map((x, c) => { const o = x.slice(); if (on.includes(c)) for (let i = from; i < to; i++) { const v = x[i], y = fn(v, i, c), w = min(l && i - from < l ? ease((i - from + .5) / l) : 1, r && to - 1 - i < r ? ease((to - 1 - i + .5) / r) : 1); o[i] = w === 1 ? y : v + (y - v) * w; } return o; }));
}
export const silenced = (a, from, to, join, side) => within(a, from, to, join, side, () => 0);
export const gained = (a, from, to, db, join, side) => { const g = gainOf(db); return within(a, from, to, join, side, (v) => v * g); };
export const flipped = (a, from, to, join, side) => within(a, from, to, join, side, (v) => -v);
/** In from nothing, or out to nothing, along a curve. What lies beyond the silent end comes back within `join` samples, not with a jump. */
export function faded(a, from, to, way, curve, join, side) {
	const on = sidesOf(a, side), n = to - from; return sound(a.channels.map((x, c) => {
		const o = x.slice(); if (!on.includes(c)) return o; for (let i = 0; i < n; i++) o[from + i] *= fadeAt(curve, way === "in" ? i / n : (n - 1 - i) / n);
		if (way === "in") for (let i = max(0, from - join); i < from; i++) o[i] *= ease((from - i - .5) / join); else for (let i = to; i < min(a.frames, to + join); i++) o[i] *= ease((i - to + .5) / join); return o;
	}));
}
/** How loud a drawn line is at u (0 to 1): points [[u, dB], …] in order, straight or smooth between them, in decibels; -60 is silence, and next to silence the way is straight in loudness. */
export function lineGain(points, u, curve = "line") {
	if (!points.length) return 1; if (u <= points[0][0]) return gainOf(points[0][1]); const last = points.at(-1); if (u >= last[0]) return gainOf(last[1]); let i = 1; while (points[i][0] < u) i++; const [p, a] = points[i - 1], [q, b] = points[i]; if (q === p) return gainOf(b);
	const t = (u - p) / (q - p), w = curve === "smooth" ? ease(t) : t; return a <= SILENT || b <= SILENT ? gainOf(a) + (gainOf(b) - gainOf(a)) * w : 10 ** ((a + (b - a) * w) / 20);
}
export const shapedBy = (a, from, to, points, curve, join, side) => { const n = max(1, to - from - 1); return within(a, from, to, join, side, (v, i) => v * lineGain(points, (i - from) / n, curve)); };
export const peakOf = (a, from = 0, to = a.frames, side = "both") => { let m = 0; for (const c of sidesOf(a, side)) { const x = a.channels[c]; for (let i = from; i < to; i++) { const v = abs(x[i]); if (v > m) m = v; } } return m; };
/** The loudest sample comes to `db`; both sides by the same, unless `apart`. Silence stays silence. */
export function peaked(a, from, to, db, join, side, apart = false) { const on = sidesOf(a, side), all = peakOf(a, from, to, side), g = a.channels.map((_, c) => { const p = apart ? peakOf(sound([a.channels[c]]), from, to) : all; return on.includes(c) && p > 1e-7 ? gainOf(db) / p : 1; }); return within(a, from, to, join, side, (v, i, c) => v * g[c]); }
export const meanOf = (x, from, to) => { let s = 0; for (let i = from; i < to; i++) s += x[i]; return to > from ? s / (to - from) : 0; };
/** Takes the constant part away: each side its own. */
export const centred = (a, from, to, join, side) => { const m = a.channels.map((x) => meanOf(x, from, to)); return within(a, from, to, join, side, (v, i, c) => v - m[c]); };

// --- sides -------------------------------------------------------------------------------------------------------------------------------------------
export const mono = (a) => { if (a.channels.length < 2) return a; const [x, y] = a.channels, o = new Float32Array(a.frames); for (let i = 0; i < o.length; i++) o[i] = (x[i] + y[i]) / 2; return sound([o]); };
/** swap, mono (the middle of both), left, right (only that one), stereo (the same on both). */
export function sided(a, way) { const [x, y = x] = a.channels; switch (way) { case "swap": return sound(a.channels.length < 2 ? [x.slice()] : [y.slice(), x.slice()]); case "mono": return copy(mono(a)); case "left": return sound([x.slice()]); case "right": return sound([y.slice()]); default: return sound([x.slice(), y.slice()]); } }

// --- speed, pitch, rate ------------------------------------------------------------------------------------------------------------------------------
export const stretchedFrames = (n, speed) => n === 0 ? 0 : max(1, round(n / speed));
/** from..to `speed` times as fast and `pitch` half tones higher. keep: each by itself, the hits stay sharp; else as a tape, where the speed moves the pitch too. Put in with crossed joins, for which it is read a little past both ends. */
export function stretched(a, from, to, { speed = 1, pitch = 0, keep = true }, join) {
	const rate = keep ? speed : speed * 2 ** (pitch / 12), n = stretchedFrames(to - from, rate), h = join >> 1, width = a.channels.length, out = Array.from({ length: width }, () => new Float32Array(n + 2 * h)), total = n + 2 * h;
	if (!keep || pitch === 0 && speed === 1) read(a, from - h * rate, rate, total, out[0], out[1] ?? out[0]);
	else {
		const before = round(h * speed), lo = max(0, from - before), hi = min(a.frames, to + before), cut = sound(a.channels.map((x) => x.slice(lo, hi))), hits = findHits(cut).filter((x) => x[1] >= .15).map((x) => x[0]);
		const s = new Stretch(cut, speed, pitch, hits), L = new Float32Array(128), R = new Float32Array(128), shift = h - round((from - lo) / speed); // where the stretched part begins in `out`
		for (let m = 0; m < total - shift; m += 128) { const k = min(128, total - shift - m); L.fill(0); R.fill(0); s.read(m, k, L, R); for (let i = 0; i < k; i++) if (m + i + shift >= 0) { out[0][m + i + shift] = L[i]; if (width > 1) out[1][m + i + shift] = R[i]; } }
	}
	const b = sound(out); return joined([piece(a, 0, from), piece(b, h, n), piece(a, to, a.frames - to)], join, width);
}
/** As it would be at a lower rate: nothing above half of it is left. It stays as long and is at 48,000 again. */
export function lowered(a, rate) { if (rate >= RATE) return copy(a); const n = max(1, round(a.frames * rate / RATE)), low = resample(a.channels, a.frames / n, n); return sound(resample(low, n / a.frames, a.frames)); }
/** Channels at one rate become channels at another, exactly as long. For sounds that come from or go to other programs. */
export const atRate = (channels, from, to) => from === to ? channels.map((x) => x.slice()) : resample(channels, from / to, max(1, round(channels[0].length * to / from)));

// --- loops -------------------------------------------------------------------------------------------------------------------------------------------
/** How long the crossing of a loop can be: what lies before its start is used when there is enough of it (then the loop keeps its length), else the loop's own beginning (then it gets that much shorter). */
export const loopFade = (from, to, fade) => min(fade, to - from >> 1);
export const loopFrames = (from, to, fade) => to - from - (from >= loopFade(from, to, fade) ? 0 : loopFade(from, to, fade));
/** from..to so that its end goes over into its start: repeated, nothing jumps. */
export function looped(a, from, to, fade) {
	const F = loopFade(from, to, fade), n = loopFrames(from, to, fade), head = n < to - from ? F : 0, out = a.channels.map((x) => x.slice(from + head, to)); if (F < 1) return sound(out);
	// with what lies before the start the crossing ends on the loop's last sample; with its own beginning it is the last F samples too, and the loop then starts F later
	const l = a.channels.map((x) => x.subarray(to - F, to)), r = a.channels.map((x) => head ? x.subarray(from, from + F) : x.subarray(from - F, from)); crossed(l, r, F).forEach((o, c) => out[c].set(o, n - F)); return sound(out);
}
/** A sound `times` times in a row, hard side by side: to hear or to measure a loop. */
export const repeated = (a, times) => sound(a.channels.map((x) => { const o = new Float32Array(x.length * times); for (let i = 0; i < times; i++) o.set(x, i * x.length); return o; }));

// --- by hand, and mending ----------------------------------------------------------------------------------------------------------------------------
/** What the pencil drew: points [[sample from `from`, value], …] in order, straight lines between them. */
export function drawn(a, from, points, side) {
	const on = sidesOf(a, side); return sound(a.channels.map((x, c) => { const o = x.slice(); if (!on.includes(c) || !points.length) return o; const put = (i, v) => { if (from + i >= 0 && from + i < o.length) o[from + i] = v; }; put(...points[0]); for (let k = 1; k < points.length; k++) { const [p, v] = points[k - 1], [q, w] = points[k]; for (let i = p + 1; i <= q; i++) put(i, v + (w - v) * (i - p) / (q - p)); } return o; }));
}
export const MEND = 480; // samples: 10 ms, the most that can be guessed from what lies around it
/** The weights that best tell a sample from the `order` before it (Levinson and Durbin). */
function model(x, from, to, order) {
	const r = new Float64Array(order + 1), n = to - from; for (let k = 0; k <= order; k++) { let s = 0; for (let i = k; i < n; i++) s += x[from + i] * x[from + i - k]; r[k] = s; } if (r[0] <= 1e-12) return null; r[0] *= 1 + 1e-9;
	const a = new Float64Array(order + 1), b = new Float64Array(order + 1); a[0] = 1; let e = r[0]; for (let k = 1; k <= order; k++) { let s = r[k]; for (let i = 1; i < k; i++) s += a[i] * r[k - i]; const q = -s / e; b.set(a); for (let i = 1; i < k; i++) a[i] = b[i] + q * b[k - i]; a[k] = q; e *= 1 - q * q; if (!(e > 0)) return null; } return a;
}
/** The samples from..to are thought up anew from what is around them (least squares with a linear model, twice); straight across when there is too little to go by. Changes x. */
export function mend(x, from, to) {
	const m = to - from, N = x.length; if (m < 1) return; const l = from > 0 ? x[from - 1] : to < N ? x[to] : 0, r = to < N ? x[to] : l; for (let i = 0; i < m; i++) x[from + i] = l + (r - l) * (i + 1) / (m + 1);
	const order = min(50, 3 * m + 2), around = max(480, 8 * order, 2 * m), lo = max(0, from - around), hi = min(N, to + around); if (from - lo < 2 * order || hi - to < 2 * order) return;
	for (let pass = 0; pass < 2; pass++) {
		const a = model(x, lo, hi, order); if (!a) return; const b = new Float64Array(order + 1); for (let k = 0; k <= order; k++) { let s = 0; for (let i = 0; i + k <= order; i++) s += a[i] * a[i + k]; b[k] = s; }
		// the missing ones are those for which the error of the model is least: a system with a band of `order`, solved with Cholesky
		const d = new Float64Array(m), W = order, L = new Float64Array(m * (W + 1)); for (let i = 0; i < m; i++) { let s = 0; for (let k = -order; k <= order; k++) { const j = from + i + k; if (j < from || j >= to) s -= b[abs(k)] * x[j]; } d[i] = s; }
		for (let i = 0; i < m; i++) for (let j = max(0, i - W); j <= i; j++) { let s = b[i - j]; for (let k = max(0, i - W, j - W); k < j; k++) s -= L[i * (W + 1) + i - k] * L[j * (W + 1) + j - k]; if (i === j) { if (!(s > 0)) return; L[i * (W + 1)] = sqrt(s); } else L[i * (W + 1) + i - j] = s / L[j * (W + 1)]; }
		for (let i = 0; i < m; i++) { let s = d[i]; for (let k = max(0, i - W); k < i; k++) s -= L[i * (W + 1) + i - k] * d[k]; d[i] = s / L[i * (W + 1)]; } for (let i = m - 1; i >= 0; i--) { let s = d[i]; for (let k = i + 1; k <= min(m - 1, i + W); k++) s -= L[k * (W + 1) + k - i] * d[k]; d[i] = s / L[i * (W + 1)]; }
		let top = 0; for (let i = lo; i < hi; i++) if (i < from || i >= to) top = max(top, abs(x[i])); for (let i = 0; i < m; i++) if (!(abs(d[i]) <= 2 * top)) return; for (let i = 0; i < m; i++) x[from + i] = d[i];
	}
}
export const mended = (a, from, to, side) => { const o = copy(a); for (const c of sidesOf(a, side)) mend(o.channels[c], from, min(to, from + MEND)); return o; };
const BLOCK = 2400, ORDER = 24, WIDEST = 120;
/** Where clicks are, for each side: [[from, to], …]. A click is a few samples that nothing before or after them explains; `strength` 1 to 10: how small a one counts. The start of a hit is none: after it the sound goes on being new. */
export function clicksIn(x, from, to, strength = 5) {
	const out = [], many = 24 - 2 * strength; for (let s = from; s < to; s += BLOCK) {
		const e = min(to, s + BLOCK), lo = max(0, s - 240), hi = min(x.length, e + 240); if (hi - lo < 4 * ORDER) continue; const a = model(x, lo, hi, ORDER); if (!a) continue;
		const n = hi - lo, r = new Float32Array(n); for (let i = max(0, ORDER - lo); i < n; i++) { let v = 0; for (let k = 0; k <= ORDER; k++) v += a[k] * x[lo + i - k]; r[i] = abs(v); } /* the very first samples have nothing before them to be told from */ const line = max(1e-4, r.slice().sort()[n >> 1] / .6745 * many);
		for (let i = s - lo; i < e - lo; i++) { if (r[i] <= line) continue; let last = i, j = i; while (j < n && j - last <= ORDER) { if (r[j] > line) last = j; j++; } if (last - i < WIDEST && last + 2 < n) { const p = max(0, lo + i - 2), q = min(x.length, lo + last - (last - i >= ORDER ? ORDER - 4 : 0) + 3), was = out.at(-1); if (was && p <= was[1]) was[1] = max(was[1], q); else out.push([p, q]); } i = last + ORDER; }
	}
	return out;
}
export const declicked = (a, from, to, strength, side) => { const o = copy(a); for (const c of sidesOf(a, side)) for (const [p, q] of clicksIn(a.channels[c], from, to, strength)) mend(o.channels[c], p, min(q, p + MEND)); return o; };
/** Takes the roughness off a stretch: a running middle over `width` samples, twice, with its edges eased in. */
export function smoothed(a, from, to, width, join, side) {
	const h = max(1, width >> 1), run = (x) => { const o = new Float32Array(x.length); let s = 0, n = 0; for (let i = -h; i < x.length; i++) { if (i + h < x.length) { s += x[i + h]; n++; } if (i - h - 1 >= 0) { s -= x[i - h - 1]; n--; } if (i >= 0) o[i] = s / n; } return o; }, lo = max(0, from - 4 * h), hi = min(a.frames, to + 4 * h), low = a.channels.map((x) => run(run(x.subarray(lo, hi)))); return within(a, from, to, join, side, (v, i, c) => low[c][i - lo]);
}
