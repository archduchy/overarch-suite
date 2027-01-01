// A sound made of grains (docs/180-grains.md): pieces of up to three sounds, cut out along a path, each at its own pitch, put together into a new one. Pure, for both sides and for the worker; the recipe is in grains-recipe.mjs.
// Chance comes only from the seed and the number of the piece, so the same recipe gives the same samples. The time a recipe takes is bounded by WORK, whatever it asks for.
import { RATE, gainOf, panOf } from "../sound.mjs";
import { read } from "../sound-dsp.mjs";
import { Refused } from "../sound-wav.mjs";
import { MOST, SCALES } from "./grains-recipe.mjs";

const { PI, abs, ceil, cos, floor, log2, max, min, round, sin, sqrt } = Math, MS = RATE / 1000;
/** How many samples of pieces are made for one sound at most; a recipe that asks for more gets fewer pieces. And how many pieces. */
export const WORK = 4e7, PIECES = 80000;
/** Pieces are about 1 loud here; what is 30 dB below that (too high to be heard, or nothing but the rest of a fade) is not lifted to full loudness. */
const LIFT = 10 ** (-30 / 20);

// --- chance ---
const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ h >>> 16) >>> 0; };
/** 0 to 1 for the nth piece of a layer; `salt` says what for. */
const chance = (seed, layer, n, salt) => mix(mix(mix(seed + 1) + Math.imul(n + 4096, 0x9e3779b1) | 0) + Math.imul(salt + 16 * layer + 1, 0x6c8e9cf5) | 0) / 4294967296;
const SALT = { time: 1, place: 2, pitch: 3, size: 4, pan: 5, back: 6, morph: 7 };

// --- reading a piece at any pitch ---
const PHASES = 128, STEPS = 6, kernels = [];
const bessel = (x) => { let s = 1, t = 1; for (let k = 1; k < 50; k++) { t *= (x / 2 / k) ** 2; s += t; if (t < s * 1e-15) break; } return s; };
/** Windowed sinc (70 dB) for reading up to 2 ** (k / STEPS) frames a sample: PHASES + 1 rows of weights. A few fixed ones, because every piece has a pitch of its own. */
function kernelOf(k) {
	if (kernels[k]) return kernels[k]; const r = 2 ** (k / STEPS), half = 16 * r, h = ceil(half), size = 2 * h, cut = .45 / r, beta = 6.76, all = bessel(beta), T = new Float32Array((PHASES + 1) * size);
	for (let p = 0; p <= PHASES; p++) { let sum = 0; for (let i = 0; i < size; i++) { const x = i - h + 1 - p / PHASES, a = 2 * PI * cut * x, v = abs(x) >= half ? 0 : (x ? sin(a) / a : 1) * bessel(beta * sqrt(1 - (x / half) ** 2)) / all; T[p * size + i] = v; sum += v; } for (let i = 0; i < size; i++) T[p * size + i] /= sum; }
	return kernels[k] = { h, size, T };
}
/** n samples of the channels from the place p on, `rate` frames each, into L (and R). Outside the sound it is silent. */
function pieceOf(part, p, rate, n, L, R) {
	const fast = abs(rate);
	if (fast === 1) { const [X, Y] = part.channels, F = part.frames; for (let m = 0, i = round(p); m < n; m++, i += rate) { const good = i >= 0 && i < F; L[m] = good ? X[i] : 0; if (Y) R[m] = good ? Y[i] : 0; } return; }
	const level = fast >= 2 ? floor(log2(fast)) : 0, by = 2 ** level, a = halfOf(part, level), step = rate / by, [X, Y] = a.channels, F = a.frames, { h, size, T } = kernelOf(fast <= 1 ? 0 : min(STEPS, ceil(log2(fast / by) * STEPS - 1e-9))), q0 = p / by;
	for (let m = 0; m < n; m++) {
		const q = q0 + m * step, w = floor(q), f = (q - w) * PHASES, k = floor(f), u = f - k, i0 = w - h + 1, t = k * size, s = t + size; let l = 0, r = 0; const from = i0 < 0 ? -i0 : 0, to = i0 + size > F ? F - i0 : size;
		if (Y) for (let i = from; i < to; i++) { const c = T[t + i] + u * (T[s + i] - T[t + i]); l += c * X[i0 + i]; r += c * Y[i0 + i]; } else for (let i = from; i < to; i++) l += (T[t + i] + u * (T[s + i] - T[t + i])) * X[i0 + i];
		L[m] = l; if (Y) R[m] = r;
	}
}
/** The same sound with half, a quarter, … of its frames, for reading more than twice as fast. */
function halfOf(part, level) {
	while (part.halves.length < level) { const a = part.halves.at(-1) ?? part, n = ceil(a.frames / 2), out = a.channels.map(() => new Float32Array(n)); read(a, 0, 2, n, out[0], out[1]); part.halves.push({ channels: out, frames: n }); }
	return level ? part.halves[level - 1] : part;
}

// --- a source, made ready ---
const HOP = 64, EDGE = 24;
/** Loudness over windows of `long` samples: the most there is (as amplitude), from sums of squares over every HOP. */
function loudest(sums, long) { const n = sums.length - 1, w = max(1, min(n, round(long / HOP))); let most = 0; for (let i = w; i <= n; i++) most = max(most, sums[i] - sums[i - w]); return sqrt(max(0, most) / w / HOP); }
function sumsOf(channels, frames) { const n = ceil(frames / HOP), out = new Float64Array(n + 1); for (let k = 0; k < n; k++) { let s = 0; for (const x of channels) for (let i = k * HOP, e = min(frames, i + HOP); i < e; i++) s += x[i] * x[i]; out[k + 1] = out[k] + s / channels.length; } return out; }
/** The stretch of a sound a recipe uses, as views: { channels, frames }. At most two minutes; `cut` says that it was shortened. */
export function cutPart(source, audio) { const from = min(source.from, audio.frames), end = min(source.to ?? audio.frames, audio.frames), to = min(end, from + MOST.part); if (to - from < 2) throw new Refused(`${source.name} has nothing at the place the recipe names.`); return { channels: audio.channels.slice(0, 2).map((c) => c.subarray(from, to)), frames: to - from, cut: to < end }; }
/** Ready for taking pieces out: without a constant offset (it would thump with every piece), its cut ends rounded off, with sums for its loudness. Kept by the worker, because the sounds stay while the numbers change. */
export function readyPart({ channels, frames, cut = false }) {
	const own = channels.map((x) => { let sum = 0; for (let i = 0; i < frames; i++) sum += x[i]; const mean = sum / frames, o = new Float32Array(frames); for (let i = 0; i < frames; i++) o[i] = x[i] - mean; for (let i = 0, e = min(EDGE, frames >> 1); i < e; i++) { const g = (i + .5) / EDGE; if (abs(x[0]) > 1e-3) o[i] *= g; if (abs(x[frames - 1]) > 1e-3) o[frames - 1 - i] *= g; } return o; });
	const sums = sumsOf(own, frames); return { channels: own, frames, cut, sums, loud: loudest(sums, .4 * RATE), full: loudest(sums, .1 * RATE), halves: [] };
}
/** What the ready-made settings go by: { long: seconds, loud: where it is loudest, start and end of what can be heard }, places from 0 to 1. */
export function aboutPart(part) {
	const n = part.sums.length - 1, w = max(1, min(n, round(.05 * RATE / HOP))), at = (i) => part.sums[min(n, i + w)] - part.sums[i]; let best = 0, top = 0; for (let i = 0; i + w <= n; i++) if (at(i) > top * 1.0001) { top = at(i); best = i; }
	let a = 0, b = n; const quiet = (i) => part.sums[i + 1] - part.sums[i] < top / w * 1e-4; while (a < best && quiet(a)) a++; while (b > best + 1 && quiet(b - 1)) b--; const place = (i) => Number(min(1, i * HOP / part.frames).toFixed(4)); return { long: part.frames / RATE, loud: place(best + w / 2), start: place(a), end: max(place(b), place(best + w / 2)) };
}

// --- the shape of a piece ---
/** Rise and fall as shares of a piece, and how steep the fall (or rise) is. The place of the path is heard where it is loudest. */
const SHAPE = { soft: [.5, .5, 1, 1], round: [.25, .25, 1, 1], flat: [.06, .06, 1, 1], sharp: [.04, .96, 1, 3], swell: [.96, .04, 3, 1] }, TABLE = 2048, CURVE = Float64Array.from({ length: TABLE + 2 }, (_, i) => (1 - cos(PI * min(1, i / TABLE))) / 2), LEAST = 1.5 * MS;
function shapeOf(name, n) { const [a, b, up, down] = SHAPE[name], e = min(.5, LEAST / n), rise = min(max(a, e), 1 - e), fall = min(max(b, e), 1 - rise); return { rise, fall, up, down, top: name === "sharp" ? rise : name === "swell" ? 1 - fall : .5 }; }
function weight(s, x) { const r = x < s.rise ? x / s.rise : x > 1 - s.fall ? (1 - x) / s.fall : 1; if (r >= 1) return 1; if (r <= 0) return 0; const f = r * TABLE, i = floor(f), v = CURVE[i] + (f - i) * (CURVE[i + 1] - CURVE[i]), p = x < s.rise ? s.up : s.down; return p === 1 ? v : v * v * v; }

// --- what the numbers are at a time ---
/** The place on the path, both from 0 to 1. Two points at one time are a jump. */
export function pathAt(path, u) { let a = 0, b = path.length - 1; if (u <= path[0][0]) return path[0][1]; if (u >= path[b][0]) return path[b][1]; while (b - a > 1) { const m = a + b >> 1; if (path[m][0] <= u) a = m; else b = m; } const [x, v] = path[a], [y, w] = path[b]; return y > x ? v + (w - v) * (u - x) / (y - x) : w; }
/** Where in the source the path is at the share u of the new sound: run through `speed` times, from its end below 0. */
export function placeOf(r, u) { if (r.freeze) return r.still / 100; const x = u * abs(r.speed), f = x - floor(x); return pathAt(r.path, r.speed < 0 ? 1 - f : f); }
/** How far the rise has come, 0 to 1. A loop goes there and back. */
export function riseAt(r, u) { if (r.loop) return (1 - cos(2 * PI * u)) / 2; const b = r.bend / 100, x = min(1, max(0, u)); return b >= 0 ? x ** (1 + 4 * b) : 1 - (1 - x) ** (1 - 4 * b); }
/** A pitch brought to the nearest note of a scale, in half tones over the sound's own. Between two it is the lower one. */
export function toScale(scale, pitch) { const notes = SCALES[scale][1]; if (notes === null) return pitch; const o = floor(pitch / 12); let best = 0, far = Infinity; for (let k = o - 1; k <= o + 1; k++) for (const n of notes) { const v = 12 * k + n, d = abs(v - pitch); if (d < far - 1e-9) { far = d; best = v; } } return best; }

/** When the pieces of a layer are heard: phases of an even row whose steps follow the density. Places in samples, before 0 and after the end too, because a piece reaches over both. */
function times(r, length, thin, layer) {
	const n = max(64, min(4096, ceil(length / 480))), sum = new Float64Array(n + 1), dens = (u) => min(400, max(1, r.density * r.densityRise ** riseAt(r, u))) * thin; for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + dens((i + .5) / n) * length / RATE / n;
	const whole = r.loop ? max(1, round(sum[n])) : sum[n], by = whole / sum[n], over = (d) => r.loop ? 0 : ceil(1.6 * sizeAt(r, 0) * d / RATE) + 1, d0 = dens(0), d1 = dens(1), first = -over(d0), last = r.loop ? whole - 1 : ceil(whole) + ceil(1.6 * sizeAt(r, 1) * d1 / RATE), out = []; let i = 0;
	for (let k = first; k <= last && out.length <= PIECES; k++) {
		const f = k + .5 + (chance(r.seed, layer, k, SALT.time) - .5) * 2 * r.timing / 100; let t;
		if (r.loop) { const g = ((f % whole) + whole) % whole / by; let j = min(n - 1, floor(g / sum[n] * n)); while (j > 0 && sum[j] > g) j--; while (j < n - 1 && sum[j + 1] < g) j++; t = (j + (g - sum[j]) / (sum[j + 1] - sum[j])) / n * length; }
		else if (f < 0) t = f / d0 * RATE; else if (f >= sum[n]) t = length + (f - sum[n]) / d1 * RATE; else { while (i > 0 && sum[i] > f) i--; while (i < n - 1 && sum[i + 1] < f) i++; t = (i + (f - sum[i]) / (sum[i + 1] - sum[i])) / n * length; }
		out.push([k, t]);
	}
	return out;
}
const sizeAt = (r, u) => min(1000, max(5, r.size * r.sizeRise ** riseAt(r, u))) * MS;

/** All pieces: [layer, source, when its loudest point is heard, samples, shape, place in the source there, rate, loudness, pan], and how much work they are. */
function planned(r, parts, length, thin) {
	const layers = r.mix === "morph" ? [[0, 1]] : parts.map((_, i) => [i]), list = []; let work = 0;
	layers.forEach((sources, layer) => {
		for (const [k, t] of times(r, length, thin, layer)) {
			const u = min(1, max(0, t / length)), q = (salt) => chance(r.seed, layer, k, salt), both = (salt) => 2 * q(salt) - 1, rise = riseAt(r, u), s = sources.length > 1 ? q(SALT.morph) < (r.morphFrom + (r.morphTo - r.morphFrom) * (r.loop ? rise : u)) / 100 ? 1 : 0 : sources[0], part = parts[s], own = r.sources[s];
			const n = max(8, round(min(1500 * MS, sizeAt(r, u) * (1 + both(SALT.size) * r.sizeScatter / 200)))), shape = shapeOf(r.window, n), ahead = shape.top * n; if (!r.loop && (t + n - ahead <= 0 || t - ahead >= length)) continue;
			const pitch = toScale(r.scale, r.pitch + r.pitchRise * rise + both(SALT.pitch) * r.pitchScatter) + own.pitch, fast = pitch === 0 ? 1 : 2 ** (max(-72, min(72, pitch)) / 12), back = q(SALT.back) < r.reverse / 100, rate = back ? -fast : fast, F = part.frames;
			// before the start and after the end the path goes on as it was there, so the first hit of a sound is not lost; a place that chance names is kept where the whole piece fits
			let p = placeOf(r, t >= length ? 1 - 1e-9 : u) * F; if (t < 0 || t > length) { const e = 1e-4, a = t < 0 ? 0 : 1 - 2 * e; p += (t - u * length) / length * (placeOf(r, a + e) - placeOf(r, a)) / e * F; }
			const before = fast * (back ? n - ahead : ahead), lo = min(F / 2, before), hi = max(F / 2, F - fast * n + before), by = both(SALT.place) * r.place * MS; if (r.freeze) p = min(hi, max(lo, p));
			if (by !== 0) { const a = min(p, lo), b = max(p, hi); let x = p + by; if (x < a) x = 2 * a - x; if (x > b) x = 2 * b - x; p = min(b, max(a, x)); }
			let g = gainOf(own.level) / part.full; if (r.even > 0) { const i = max(0, min(part.sums.length - 1, floor((p - before) / HOP))), j = max(0, min(part.sums.length - 1, ceil((p - before + fast * n) / HOP))), loud = j > i ? sqrt(max(0, part.sums[j] - part.sums[i]) / (j - i) / HOP) : 0; if (loud > part.full * 1e-5) g *= max(1, min(200, part.full / loud)) ** (r.even / 100); }
			list.push([layer, s, t, n, shape, p, rate, g, max(-100, min(100, (k & 1 ? r.spread : -r.spread) + both(SALT.pan) * r.pan))]); work += n;
			if (list.length > PIECES) return;
		}
	});
	return { list, work, layers: layers.length };
}

/**
 * Makes the sound in steps, so whoever waits is never held: `while (!run.step()) …`, then `run.result`. `parts`: readyPart for each of the recipe's sources, in order.
 * result: { channels: [Float32Array] or two, frames, grains: Float32Array of [time, place, source] for a picture (0 to 1), pieces, note: what the owner should know, or null }.
 */
export class Grains {
	constructor(recipe, parts) {
		const r = this.r = recipe; this.parts = parts; this.length = max(1, round(r.length * RATE)); this.result = null; this.note = []; for (const [i, p] of parts.entries()) { if (!(p.full > 1e-6)) throw new Refused(`${r.sources[i].name} is silent there, so there is nothing to make a sound of.`); if (p.cut) this.note.push(`Of ${r.sources[i].name} the first two minutes are used.`); }
		let thin = 1, plan = planned(r, parts, this.length, 1); for (let n = 0; n < 8 && (plan.work > WORK || plan.list.length > PIECES); n++) { thin *= min(WORK / plan.work, plan.list.length > PIECES ? .5 : 1) * .98; plan = planned(r, parts, this.length, thin); } if (thin < 1) this.note.push("That is more than can be made in a few seconds, so it has fewer pieces than asked for.");
		Object.assign(this, plan); this.two = r.spread > 0 || r.pan > 0 || parts.some((p) => p.channels.length > 1); const n = this.length, make = () => this.two ? [new Float64Array(n), new Float64Array(n)] : [new Float64Array(n)];
		this.out = make(); this.now = make(); this.power = new Float64Array(ceil(n / HOP) + 1); this.at = 0; this.layer = 0; this.a = new Float32Array(1500 * MS + 8); this.b = new Float32Array(1500 * MS + 8);
	}
	/** Goes on for about so many samples of pieces; true when it is finished. */
	step(work = 1e6) {
		if (this.result) return true; const { list } = this; for (let left = work; left > 0 && this.at < list.length; this.at++) { const g = list[this.at]; if (g[0] !== this.layer) this.close(); this.put(g); left -= g[3]; } if (this.at < list.length) return false;
		this.close(); this.finish(); return true;
	}
	put([, s, t, n, shape, p, rate, gain, pan]) {
		const { a, b, now: [L, R], power, length, r } = this, part = this.parts[s], ahead = shape.top * n, t0 = ceil(t - ahead), late = t0 - (t - ahead); let from = 0, to = n; if (!r.loop) { from = max(0, -t0); to = min(n, length - t0); } if (to <= from) return;
		const q = abs(rate) === 1 ? round(p + (t0 + from - round(t)) * rate) : p + (t0 + from - t) * rate; pieceOf(part, q, rate, to - from, a, b);
		const two = part.channels.length > 1, [ll, lr, rl, rr] = this.two ? panOf(pan, !two) : [1, 0, 0, 1]; let o = t0 + from; if (r.loop) o = ((o % length) + length) % length;
		for (let i = from, j = 0; i < to; i++, j++) {
			const w = weight(shape, (i + late + .001) / n) * gain, x = w * a[j], y = two ? w * b[j] : x; if (!R) L[o] += x; else { L[o] += ll * x + (two ? rl * y : 0); R[o] += rr * y + (two ? lr * x : 0); } if (++o === length && r.loop) o = 0;
		}
		for (let k = ceil((t0 + from) / HOP), e = (t0 + to) / HOP; k < e; k++) { const v = weight(shape, (k * HOP - t0) / n), m = ceil(length / HOP); power[r.loop ? ((k % m) + m) % m : k] += v * v; }
	}
	/** A layer is full: as loud with many pieces on top of each other as with few. Where they stand alone nothing is lifted, or their soft edges would be gone. */
	close() {
		const { now, out, power, length, r } = this, m = ceil(length / HOP), w = max(2, min(m >> 1, round(max(8 * MS, sizeAt(r, .5) / 2) / HOP))); let p = power.subarray(0, m); for (let n = 0; n < 2; n++) p = evened(p, w, r.loop);
		const g = Float64Array.from(p, (e) => (1 + e * e) ** -.25); now.forEach((x, c) => { const o = out[c]; for (let k = 0; k < m; k++) { const a = g[k], by = (g[k + 1 < m ? k + 1 : r.loop ? 0 : k] - a) / HOP; for (let j = 0, i = k * HOP, e = min(HOP, length - i); j < e; j++, i++) o[i] += x[i] * (a + by * j); } x.fill(0); }); power.fill(0); this.layer++;
	}
	finish() {
		const { out, length: n, r, parts } = this, least = [EDGE, 5 * MS], fades = [max(r.fadeIn * RATE, least[0]), max(r.fadeOut * RATE, least[1])].map((f) => min(f, n / 2)), flat = r.levelFrom === 0 && r.levelTo === 0, K = 32, db = (i) => gainOf(r.levelFrom + (r.levelTo - r.levelFrom) * riseAt(r, i / n));
		for (const x of out) {
			for (let i = 0; i < n && !flat; i += K) { const a = db(i), by = (db(min(n, i + K)) - a) / K; for (let j = 0, e = min(K, n - i); j < e; j++) x[i + j] *= a + by * j; } if (r.loop) continue;
			for (let i = 0; i < fades[0]; i++) x[i] *= sin((i + .5) / fades[0] * PI / 2); for (let i = 0; i < fades[1]; i++) x[n - 1 - i] *= sin((i + .5) / fades[1] * PI / 2);
		}
		let peak = 0; for (const x of out) for (let i = 0; i < n; i++) { const v = abs(x[i]); if (v > peak) peak = v; } const loud = max(loudest(sumsOf(out, n), .4 * RATE), LIFT), want = parts[0].loud * gainOf(r.volume) / loud, top = 10 ** (-1 / 20), g = peak > 0 ? min(want, top / peak) : 0;
		if (r.volume > 0 && want * peak > top) this.note.push("It is as loud as it can be without distortion.");
		const shown = this.list.filter((x) => x[2] >= 0 && x[2] < n), by = max(1, ceil(shown.length / 3000)), grains = Float32Array.from(shown.filter((_, i) => i % by === 0).flatMap((x) => [x[2] / n, min(1, max(0, x[5] / parts[x[1]].frames)), x[1]]));
		this.result = { channels: out.map((x) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = x[i] * g; return o; }), frames: n, grains, pieces: shown.length, note: this.note.length ? this.note.join(" ") : null }; this.out = this.now = this.list = null;
	}
}
/** Every value the mean of those within w of it; `round`: the end goes on into the start. */
function evened(v, w, loop) { const n = v.length, out = new Float64Array(n), h = w >> 1; let s = 0, c = 0; const get = (i) => loop ? v[((i % n) + n) % n] : i >= 0 && i < n ? v[i] : v[i < 0 ? 0 : n - 1]; for (let i = -h; i <= h; i++) { s += get(i); c++; } for (let i = 0; i < n; i++) { out[i] = max(0, s / c); s += get(i + h + 1) - get(i - h); } return out; }

/** The whole sound at once, where nobody waits. `audioOf(sha)` gives { channels, frames } or null. */
export function makeGrains(recipe, audioOf) {
	const run = new Grains(recipe, recipe.sources.map((s) => { const a = audioOf(s.sha); if (!a) throw new Refused(`${s.name} is not in this document any more.`); return readyPart(cutPart(s, a)); })); while (!run.step(1e7)); return run.result;
}
/** A name for what was made: "Punch Grains", or that of the ready-made settings. */
export const nameFor = (recipe, ready = null) => `${recipe.sources[0].name.slice(0, 170)} ${ready ?? "Grains"}`;
