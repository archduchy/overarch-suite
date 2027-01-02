// Filter, chorus, flanger, phaser, tremolo, vibrato, ring, shifters, vocoder, doppler and the resonator: how they sound (docs/180-contract.md). What they can be set to: motion-list.mjs; limits and sources of the numbers: docs/180-motion.md.
// Whatever swings in an effect goes by the samples counted since reset(), so the same input gives the same output. `at(n, sumOf)` tells the sample it begins at, and how far what swings has got by then (docs/180-contract.md). Before the first sample after reset() that is exact; while it sounds (a loop goes round) it gets there without a click.
import { RATE, BLOCK, paceOf } from "../sound-dsp.mjs";
import { LIST } from "./motion-list.mjs";

const { PI, abs, floor, ceil, min, max, round, sqrt, exp, log, log2, sin, cos, tan, tanh, hypot, imul } = Math, TWO = 2 * PI, FLOOR = log(1e-5), block = () => new Float64Array(BLOCK);

// --- settings ----------------------------------------------------------------------------------------------------------------------------------------
/** What an effect may be set to, by name. A value that is no number becomes the first one, one outside its limits goes to the limit, a choice is a whole number. */
const ALLOWED = Object.fromEntries(Object.entries(LIST).map(([kind, { params }]) => [kind, new Map(params.map((p) => [p[0], p]))]));
const value = (kind, p, id) => { const [, , a, b, first, , how] = ALLOWED[kind].get(id), v = p[id]; if (typeof v !== "number" || v !== v) return first; const x = min(b, max(a, v)); return Array.isArray(how) ? round(x) : x; };
const LONG = 960;
/** A number that glides to where it is set: over `long` samples when it is set by hand, over one block when a line or a modulator moves it (paceOf), so it is where the line is at the end of each block. */
class Glide {
	constructor(long = LONG) { this.long = long; this.v = 0; this.to = 0; this.by = 0; this.left = 0; }
	set(v, jump) { if (jump) { this.v = this.to = v; this.left = 0; return; } if (v === this.to) return; const n = paceOf() < LONG ? paceOf() : this.long; this.to = v; this.by = (v - this.v) / n; this.left = n; }
	next() { if (this.left > 0) { if (--this.left === 0) this.v = this.to; else this.v += this.by; } return this.v; }
	end() { this.v = this.to; this.left = 0; }
}
/** What all effects here share: their settings by name, their glides, and whether nothing has been heard since reset(). */
class Fx {
	constructor(kind) { this.kind = kind; this.all = []; this.first = true; }
	glide(long) { const g = new Glide(long); this.all.push(g); return g; }
	get(p, id) { return value(this.kind, p, id); }
	end() { for (const g of this.all) g.end(); this.first = true; }
}

/** The sine of u turns, and 2 to the power of x (from 0 to 30): series as exact as a number holds them (1e-13). What swings needs them for every sample of every voice, where those of Math were most of the cost. */
function sine(u) { const f = u - floor(u), t = f < .25 ? f : f < .75 ? .5 - f : f - 1, q = t * t; return t * (((((((((-0.012031585942120619 * q + 0.10422916220813977) * q + -0.7181223017785001) * q + 3.81995258484828) * q + -15.094642576822984) * q + 42.05869394489764) * q + -76.70585975306136) * q + 81.60524927607504) * q + -41.341702240399755) * q + 6.283185307179586); }
const DOUBLES = Float64Array.from({ length: 32 }, (_, i) => 2 ** i);
function power(x) { const i = x | 0, r = x - i - .5; return DOUBLES[i] * ((((((((((((3.631479244252045e-11 * r + 6.286940516128352e-10) * r + 9.9771516954805e-09) * r + 1.439398727326663e-07) * r + 1.8689520651984559e-06) * r + 2.1570623008967995e-05) * r + 0.00021783881590746446) * r + 0.0018856498765369369) * r + 0.013602088628663626) * r + 0.0784946632412207) * r + 0.3397315841830749) * r + 0.9802581434685472) * r + 1.4142135623730951); }
/** What has died away goes to nothing: numbers below 1e-20 would shrink on for seconds, and the smallest ones are many times slower to count with. */
const calm = (x) => abs(x) < 1e-20 ? 0 : x, calmAll = (s) => { for (let i = 0; i < s.length; i++) if (abs(s[i]) < 1e-20) s[i] = 0; };
/** An effect that is switched on in the middle of a sound would hear it begin with a jump, and its copies would click. So a smooth wave that is already under way at the first sample comes up within 1.3 ms; a hit on the first sample goes in whole. */
class Ease {
	constructor() { this.n = 0; }
	begin(L, R) { if (this.n === 0) this.n = this.under(L) || this.under(R) ? 1 : 65; }
	under(x) { const top = max(abs(x[0]), abs(x[1])); return top > .002 && abs(x[0] - 2 * x[1] + x[2]) < .25 * top; }
	next() { return this.n > 64 ? 1 : (1 - cos(PI * this.n++ / 65)) / 2; }
	reset() { this.n = 0; }
}

// --- what swings -------------------------------------------------------------------------------------------------------------------------------------
const chance = (i) => { let h = imul(i ^ 0x5bd1e995, 0x9e3779b1); h = imul(h ^ h >>> 15, 0x85ebca6b); h = imul(h ^ h >>> 13, 0xc2b2ae35); return ((h ^ h >>> 16) >>> 0) / 2147483648 - 1; };
/** A wave from -1 to 1 at the place u, counted in turns; in the order of the list. "Random" goes smoothly to another value each turn. */
function wave(shape, u) {
	const k = floor(u), f = u - k;
	switch (shape) { case 0: return sin(TWO * f); case 1: return f < .25 ? 4 * f : f < .75 ? 2 - 4 * f : 4 * f - 4; case 2: return 2 * f - 1; case 3: return 1 - 2 * f; case 4: return f < .5 ? 1 : -1; default: { const a = chance(k), b = chance(k + 1); return a + (b - a) * (1 - cos(PI * f)) / 2; } }
}
/** Counts turns. While the speed stays the same the place is a product and not a sum, so it never drifts. */
class Turns {
	constructor() { this.base = 0; this.n = 0; this.by = 0; }
	next(by) { if (by !== this.by) { this.base += this.n * this.by; this.n = 0; this.by = by; } return this.base + this.n++ * by; }
	get now() { return this.base + this.n * this.by; }
	at(u) { this.base = u; this.n = 0; }
}
const SWAY = 2048;
/** Turns that get to another place by going a little faster or slower for 43 ms, the shorter way round: for what sounds or sweeps all the time. */
class Sway extends Turns {
	constructor() { super(); this.off = 0; this.left = 0; }
	next(by) { const u = super.next(by); return this.left > 0 ? u + this.off * (1 - cos(PI * this.left-- / SWAY)) / 2 : u; }
	at(u, first) { if (first) this.left = 0; else { const d = this.now + (this.left > 0 ? this.off * (1 - cos(PI * this.left / SWAY)) / 2 : 0) - u; this.off = d - round(d); this.left = SWAY; } super.at(u); }
}
const ACROSS = 4 * BLOCK;
/**
 * For what is read at a place that swings or flies past: the old motion goes on beside the new one and is faded out within 11 ms. `old` and `new`: how far each of the two is from the true place.
 * A jump while it fades moves both, so what is heard goes on, and the way to the true place begins when this fade is over: a loop may be as short as it likes.
 */
class Across {
	constructor() { this.old = 0; this.new = 0; this.left = 0; }
	at(off) { this.old += off; this.new += off; }
	/** Whether another motion begins with this sample. Always at the beginning of a block. */
	get due() { return this.left === 0 && this.new !== 0; }
	/** How much of the old one is heard. */
	next() { if (this.left === 0) { if (this.new === 0) return 0; this.old = this.new; this.new = 0; this.left = ACROSS; } return (1 - cos(PI * this.left-- / ACROSS)) / 2; }
	reset() { this.old = this.new = this.left = 0; }
}
/** Takes the corner out of a jump of a saw or a square, so that its harmonics above hearing don't fold back (polyBLEP). f: place in the turn, by: turns a sample. */
const corner = (f, by) => { if (f < by) { const t = f / by; return t + t - t * t - 1; } if (f > 1 - by) { const t = (f - 1) / by; return t * t + t + t + 1; } return 0; };
/** Nothing has turned yet: for reset(). */
const NONE = () => 0;
const half = (f) => f < .5 ? f + .5 : f - .5, sawAt = (f, by) => 2 * f - 1 - corner(f, by), squareAt = (f, by) => (f < .5 ? 1 : -1) + corner(f, by) - corner(half(f), by);

// --- the past, read between its samples -----------------------------------------------------------------------------------------------------------------
const power2 = (n) => 2 ** ceil(log2(n));
/** Both sides of what came in, as long as `most` samples. `w`: the number of the sample that is written next; `odd`: of the last one that was not the same on both sides, so behind it one side is read for both. */
class Past {
	constructor(most) { const n = power2(most + 2 * BLOCK + 64); this.l = new Float64Array(n); this.r = new Float64Array(n); this.mask = n - 1; this.w = 0; this.odd = -Infinity; }
	block(L, R) { const { l, r, mask, w } = this; let odd = -1; for (let i = 0; i < BLOCK; i++) { const x = L[i], y = R[i]; l[w + i & mask] = x; r[w + i & mask] = y; if (x !== y) odd = i; } if (odd >= 0) this.odd = w + odd; }
	reset() { this.l.fill(0); this.r.fill(0); this.w = 0; this.odd = -Infinity; }
}
/** Four points, for what goes round in a loop (it never gets louder by being read) and for the many voices of a chorus. Needs two samples after p. */
const SIXTH = 1 / 6;
function cubic(b, mask, p) { const i = floor(p), f = p - i, a = f + 1, c = f - 1, d = f - 2; return -f * c * d * SIXTH * b[i - 1 & mask] + a * c * d / 2 * b[i & mask] - a * f * d / 2 * b[i + 1 & mask] + a * f * c * SIXTH * b[i + 2 & mask]; }
const bessel = (x) => { let s = 1, t = 1; for (let k = 1; k < 60; k++) { t *= (x / 2 / k) ** 2; s += t; if (t < s * 1e-17) break; } return s; };
const PHASES = 256, kernels = [];
/** Weights of a windowed sinc for reading up to 2 ** (k / 4) times as fast: 16 samples to each side at the own speed, more when it is faster, so what would fold back is gone before. */
function kernel(k) {
	if (kernels[k]) return kernels[k]; const rate = 2 ** (k / 4), h = ceil(16 * rate), size = 2 * h, cut = .45 / rate, t = new Float64Array((PHASES + 1) * size), all = bessel(7);
	for (let j = 0; j <= PHASES; j++) { let sum = 0; for (let i = 0; i < size; i++) { const x = i - h + 1 - j / PHASES, a = TWO * cut * x, v = abs(x) >= h ? 0 : (abs(a) < 1e-9 ? 1 : sin(a) / a) * bessel(7 * sqrt(1 - (x / h) ** 2)) / all; t[j * size + i] = v; sum += v; } for (let i = 0; i < size; i++) t[j * size + i] /= sum; }
	return kernels[k] = { h, size, t };
}
const KERNELS = 9, kernelOf = (rate) => rate <= 1.03 ? 0 : min(KERNELS - 1, ceil(4 * log2(rate) - .02)), readAll = () => { for (let k = 0; k < KERNELS; k++) kernel(k); };
/** Both sides at the place p, into o[0] and o[1]; `odd`: see Past. Needs `h` samples after p. */
function sinc(way, l, r, mask, p, o, odd) {
	const { h, size, t } = way, i = floor(p); if (i - h >= odd) { sinc1(way, l, mask, p, o); o[1] = o[0]; return; }
	const f = (p - i) * PHASES, j = floor(f), u = f - j, v = 1 - u, a = j * size, b = a + size, s = i - h + 1 & mask; let x = 0, y = 0, x2 = 0, y2 = 0;
	if (s + size <= mask + 1) for (let k = 0; k < size; k += 2) { const c = v * t[a + k] + u * t[b + k], d = v * t[a + k + 1] + u * t[b + k + 1]; x += c * l[s + k]; y += c * r[s + k]; x2 += d * l[s + k + 1]; y2 += d * r[s + k + 1]; }
	else for (let k = 0; k < size; k++) { const c = v * t[a + k] + u * t[b + k], q = s + k & mask; x += c * l[q]; y += c * r[q]; } o[0] = x + x2; o[1] = y + y2;
}
/** One side only, into o[0]. */
function sinc1({ h, size, t }, l, mask, p, o) {
	const i = floor(p), f = (p - i) * PHASES, j = floor(f), u = f - j, v = 1 - u, a = j * size, b = a + size, s = i - h + 1 & mask; let x = 0, z = 0;
	if (s + size <= mask + 1) for (let k = 0; k < size; k += 2) { x += (v * t[a + k] + u * t[b + k]) * l[s + k]; z += (v * t[a + k + 1] + u * t[b + k + 1]) * l[s + k + 1]; } else for (let k = 0; k < size; k++) x += (v * t[a + k] + u * t[b + k]) * l[s + k & mask]; o[0] = x + z;
}

// --- pairs of allpass chains -------------------------------------------------------------------------------------------------------------------------------
/** The numbers of a halfband filter made of two allpass chains (elliptic; after Valenzuela and Constantinides 1983): n of them, `edge`: how wide the slope is, in shares of the rate. */
function allpasses(n, edge) {
	const k = tan((1 - 2 * edge) * PI / 4) ** 2, root = (1 - k * k) ** .25, e = .5 * (1 - root) / (1 + root), e4 = e ** 4, q = e * (1 + e4 * (2 + e4 * (15 + 150 * e4))), order = 2 * n + 1, out = [];
	for (let c = 1; c <= n; c++) {
		let num = 0, den = .5; for (let i = 0, s = 1; i < 30; i++, s = -s) num += s * q ** (i * (i + 1)) * sin((2 * i + 1) * c * PI / order); for (let i = 1, s = -1; i < 30; i++, s = -s) den += s * q ** (i * i) * cos(2 * i * c * PI / order);
		const w = (num * q ** .25 / den) ** 2, x = sqrt((1 - w * k) * (1 - w / k)) / (1 + w); out.push((1 - x) / (1 + x));
	}
	return out;
}
const TWICE = allpasses(8, .04), ODD = TWICE.filter((_, i) => i % 2), EVEN = TWICE.filter((_, i) => i % 2 === 0);
/** One chain of allpasses; `s` holds what each got and gave last. */
function chain(c, s, x) { for (let i = 0; i < c.length; i++) { const y = c[i] * (x - s[2 * i + 1]) + s[2 * i]; s[2 * i] = x; s[2 * i + 1] = y; x = y; } return x; }
/** The sound bent at twice the rate: tanh, averaged between two samples, so its corners fold back far less. Loudness stays about the same: a wave of half the full height keeps its height. */
class Drive {
	constructor() { this.s = [0, 1, 2, 3].map(() => new Float64Array(8)); this.x = 0; this.f = 0; }
	bend(u) { const a = abs(u), F = a + Math.log1p(exp(-2 * a)) - Math.LN2, d = u - this.x, y = abs(d) > 1e-4 ? (F - this.f) / d : tanh((u + this.x) / 2); this.x = u; this.f = F; return y; }
	run(x, g) { const [a, b, c, d] = this.s, p = this.bend(g * chain(EVEN, a, x)), q = this.bend(g * chain(ODD, b, x)); return .5 * (chain(EVEN, c, q) + chain(ODD, d, p)) * .5 / tanh(.5 * g); }
	calm() { for (const s of this.s) calmAll(s); }
	reset() { for (const s of this.s) s.fill(0); this.x = 0; this.f = 0; }
}

// --- filter ------------------------------------------------------------------------------------------------------------------------------------------
/** How sharp its two halves are (state variable filters in a row). At 24 dB the first is as round as Butterworth's and the second has the resonance, so the peak is as high as at 12 dB. */
const wide = (shape) => shape === 1 || shape === 3, firstQ = (shape, q, steep) => q * (wide(shape) ? .644 : .5412 / q) ** steep, secondQ = (shape, q) => (wide(shape) ? .644 : 1.30656 / .70711) * q;
const loop = (q) => q / (1 + q);
/** Low, band, high, notch in one structure that stays steady however fast its frequency is moved (trapezoid, after Simper); the comb is a loop as long as one wave. Another type is another filter: the slot fades over. */
class Sweep extends Fx {
	constructor(p) {
		super("filter"); this.shape = this.get(p, "shape"); this.f = this.glide(); this.q = this.glide(); this.steep = this.glide(); this.drive = this.glide(); this.mix = this.glide(); this.s = new Float64Array(8); this.dr = [new Drive(), new Drive()]; this.bent = false; this.fresh = true;
		this.past = this.shape === 4 ? new Past(RATE / 20 + 8) : null; this.g = 0; this.k1 = 1; this.k2 = 1;
	}
	set(p, jump) { this.f.set(log2(this.get(p, "freq")), jump); this.q.set(log2(this.get(p, "q")), jump); this.steep.set(this.get(p, "slope"), jump); this.drive.set(this.get(p, "drive"), jump); this.mix.set(this.get(p, "mix") / 100, jump); if (jump) this.fresh = true; }
	run(L, R) {
		const { f, q, steep, s, shape, past: t } = this;
		for (let i = 0; i < BLOCK; i++) {
			const x = L[i], y = R[i], m = this.mix.next(), db = this.drive.next(); let a = x, b = y;
			if (db > 0) { const g = 10 ** (db / 20), w = min(1, db / 3); a += (this.dr[0].run(x, g) - x) * w; b += (this.dr[1].run(y, g) - y) * w; this.bent = true; } else if (this.bent) { this.dr[0].reset(); this.dr[1].reset(); this.bent = false; }
			if (t) {
				const d = RATE / 2 ** f.next(), g = loop(2 ** q.next()), n = sqrt(1 - g * g), at = t.w - d, u = a + g * cubic(t.l, t.mask, at), v = b + g * cubic(t.r, t.mask, at); steep.next();
				t.l[t.w & t.mask] = calm(u); t.r[t.w & t.mask] = calm(v); t.w++; a = u * n; b = v * n;
			} else {
				if (this.fresh || f.left > 0 || q.left > 0 || steep.left > 0) { const Q = 2 ** q.next(); this.g = tan(PI * 2 ** f.next() / RATE); this.k1 = 1 / firstQ(shape, Q, steep.next()); this.k2 = 1 / secondQ(shape, Q); this.fresh = false; }
				const e = steep.v, { g } = this, c = this.one(a, 0, g, this.k1), d = this.one(b, 2, g, this.k1);
				if (e > 0) { a = c + e * (this.one(c, 4, g, this.k2) - c); b = d + e * (this.one(d, 6, g, this.k2) - d); } else { s[4] = s[5] = s[6] = s[7] = 0; a = c; b = d; }
			}
			if (m === 1) { L[i] = a; R[i] = b; } else { L[i] = x + m * (a - x); R[i] = y + m * (b - y); }
		}
		calmAll(s); if (this.bent) { this.dr[0].calm(); this.dr[1].calm(); }
	}
	one(x, at, g, k) { const s = this.s, p = s[at], q = s[at + 1], h = 1 / (1 + g * (g + k)), v = x - q, a = h * (p + g * v), b = q + g * a; s[at] = 2 * a - p; s[at + 1] = 2 * b - q; switch (this.shape) { case 0: return b; case 1: return k * a; case 2: return x - k * a - b; default: return x - k * a; } }
	reset() { this.end(); this.s.fill(0); this.past?.reset(); for (const d of this.dr) d.reset(); this.fresh = true; }
}
/** How much louder (dB) this filter makes a tone: the curve to draw, as responseOf of sound-dsp.mjs. Without drive, at full mix. */
export function filterCurve(p, hz) {
	const q = value("filter", p, "q"), shape = value("filter", p, "shape"), f = value("filter", p, "freq"), dB = (x) => 10 * Math.log10(max(1e-12, x)); if (shape === 4) { const g = loop(q); return dB((1 - g * g) / (1 + g * g - 2 * g * cos(TWO * hz / f))); }
	const w = tan(PI * min(hz, 23900) / RATE) / tan(PI * f / RATE), one = (k) => { const top = shape === 0 ? 1 : shape === 1 ? (k * w) ** 2 : shape === 2 ? w ** 4 : (1 - w * w) ** 2; return top / ((1 - w * w) ** 2 + (k * w) ** 2); }, steep = value("filter", p, "slope"); return dB(one(1 / firstQ(shape, q, steep))) + (steep ? dB(one(1 / secondQ(shape, q))) : 0);
}
const filterTail = (p) => { const q = value("filter", p, "q"), f = value("filter", p, "freq"), shape = value("filter", p, "shape"); return shape === 4 ? RATE / f * (2 + FLOOR / log(loop(q))) : 400 + 14 * RATE * max(1, 2 * (value("filter", p, "slope") ? secondQ(shape, q) : q)) / (TWO * f); };

// --- chorus, flanger, vibrato --------------------------------------------------------------------------------------------------------------------------
const VOICES = 6, PACE = [1, .83, 1.19, .71, 1.31, .93], FAR = [1, 1.21, .83, 1.43, .69, 1.12];
/** Up to six copies, each a little late and wandering at its own pace. */
class Chorus extends Fx {
	constructor() { super("chorus"); this.rate = this.glide(); this.depth = this.glide(4 * LONG); this.delay = this.glide(4 * LONG); this.width = this.glide(); this.dry = this.glide(); this.wet = this.glide(); this.g = PACE.map(() => this.glide()); this.turns = PACE.map(() => new Turns()); this.across = new Across(); this.past = new Past(48 * (50 * 1.43 + 10)); this.ease = new Ease(); }
	set(p, jump) { const n = this.get(p, "voices") + 1, m = this.get(p, "mix") / 100; this.rate.set(this.get(p, "rate") / RATE, jump); this.depth.set(this.get(p, "depth") * 48, jump); this.delay.set(this.get(p, "delay") * 48, jump); this.width.set(this.get(p, "width") / 200, jump); this.dry.set(m === 1 ? 0 : cos(PI / 2 * m), jump); this.wet.set(sin(PI / 2 * m), jump); this.g.forEach((g, i) => g.set(i < n ? 1 / sqrt(n) : 0, jump)); }
	run(L, R) {
		const { past: t, g, turns, ease, across } = this, { l, r, mask } = t; ease.begin(L, R); this.first = false;
		for (let i = 0; i < BLOCK; i++) {
			const w = t.w++, x = L[i], y = R[i], by = this.rate.next(), deep = this.depth.next(), far = this.delay.next(), side = this.width.next(), dry = this.dry.next(), wet = this.wet.next(), e0 = ease.next(), z = across.next(); l[w & mask] = e0 * x; r[w & mask] = e0 * y; let a = 0, b = 0;
			for (let v = 0; v < VOICES; v++) { const k = g[v].next(), at = turns[v].next(by * PACE[v]) + .381966 * v; if (k === 0) continue; const d = far * FAR[v], e = min(deep, d - 3); let u = at + across.new * PACE[v], h = k * (1 - z); a += h * cubic(l, mask, w - d - e * sine(u)); b += h * cubic(r, mask, w - d - e * sine(u + side)); if (z > 0) { u = at + across.old * PACE[v]; h = k * z; a += h * cubic(l, mask, w - d - e * sine(u)); b += h * cubic(r, mask, w - d - e * sine(u + side)); } }
			L[i] = dry * x + wet * a; R[i] = dry * y + wet * b;
		}
	}
	reset() { this.end(); this.past.reset(); this.ease.reset(); this.across.reset(); this.at(0, NONE); }
	at(n, sumOf) { const u = sumOf((p) => this.get(p, "rate")); if (!this.first) this.across.at(this.turns[0].now - u); this.turns.forEach((t, i) => t.at(u * PACE[i])); }
}

const FLANGE_LATE = 256, EARLIEST = -(FLANGE_LATE - 17);
/** The sound and a copy that comes closer and goes away. Everything is 256 samples late, so the copy can also come before the sound: that is what "through zero" needs. The feedback is a loop of its own behind the copy, as long as the two are apart. */
class Flanger extends Fx {
	constructor() { super("flanger"); this.rate = this.glide(); this.depth = this.glide(2 * LONG); this.delay = this.glide(2 * LONG); this.fb = this.glide(); this.zero = this.glide(2 * LONG); this.flip = this.glide(); this.width = this.glide(); this.mix = this.glide(); this.turns = new Turns(); this.across = new Across(); this.past = new Past(FLANGE_LATE + 1000); this.round = new Past(1000); this.o = new Float64Array(2); this.k = kernel(0); }
	set(p, jump) { this.rate.set(this.get(p, "rate") / RATE, jump); this.depth.set(this.get(p, "depth") * 48, jump); this.delay.set(this.get(p, "delay") * 48, jump); this.fb.set(this.get(p, "feedback") / 100, jump); this.zero.set(this.get(p, "zero"), jump); this.flip.set(this.get(p, "flip") ? -1 : 1, jump); this.width.set(this.get(p, "width") / 360, jump); this.mix.set(this.get(p, "mix") / 100, jump); }
	run(L, R) {
		const { past: t, round: q, o, k, across } = this, { l, r, mask } = t; this.first = false; t.block(L, R); // the whole block is there before it is read; every place read lies further back
		for (let i = 0; i < BLOCK; i++) {
			const w = t.w++, at = this.turns.next(this.rate.next()), e = across.next(), deep = this.depth.next(), far = this.delay.next(), z = this.zero.next(), fb = this.fb.next(), m = this.mix.next(), side = this.width.next(), level = this.flip.next() * m * sqrt(1 - fb * fb), here = w - FLANGE_LATE;
			for (let c = 0; c < 2; c++) {
				const b = c ? q.r : q.l; let v = 0;
				for (let j = e > 0 ? 0 : 1; j < 2; j++) { const u = at + (j ? across.new : across.old) + (c ? side : 0), s = sine(u), d = max(z * EARLIEST + (1 - z) * 2.4, far + deep * (z * s + (1 - z) * (1 + s) / 2)); sinc1(k, c ? r : l, mask, here - d, o); v += (j ? 1 - e : e) * (o[0] + fb * cubic(b, q.mask, w - max(2.4, abs(d)))); }
				const x = (c ? r : l)[here & mask]; b[w & q.mask] = calm(v); (c ? R : L)[i] = m === 0 ? x : (1 - m) * x + level * v;
			}
		}
	}
	reset() { this.end(); this.past.reset(); this.round.reset(); this.across.reset(); this.at(0, NONE); }
	at(n, sumOf) { const u = sumOf((p) => this.get(p, "rate")); if (!this.first) this.across.at(this.turns.now - u); this.turns.at(u); }
}

const VIBRATO_LATE = 1920;
/** The place where the sound is read swings round one 40 ms back. */
class Vibrato extends Fx {
	constructor() { super("vibrato"); this.rate = this.glide(); this.deep = this.glide(4 * LONG); this.width = this.glide(); this.mix = this.glide(); this.turns = new Turns(); this.across = new Across(); this.past = new Past(2 * VIBRATO_LATE); this.o = new Float64Array(2); this.k = kernel(0); }
	set(p, jump) { const hz = this.get(p, "rate"); this.rate.set(hz / RATE, jump); this.deep.set(min(VIBRATO_LATE - 20, (2 ** (this.get(p, "depth") / 1200) - 1) * RATE / (TWO * hz)), jump); this.width.set(this.get(p, "width") / 360, jump); this.mix.set(this.get(p, "mix") / 100, jump); }
	run(L, R) {
		const { past: t, o, k, across } = this, { l, r, mask } = t; this.first = false; t.block(L, R);
		for (let i = 0; i < BLOCK; i++) {
			const here = t.w++ - VIBRATO_LATE, at = this.turns.next(this.rate.next()), z = across.next(), a = this.deep.next(), side = this.width.next(), m = this.mix.next(), x = l[here & mask], y = r[here & mask]; if (a === 0 || m === 0) { L[i] = x; R[i] = y; continue; }
			this.read(k, l, r, mask, here, a, at + across.new, side); let b = o[0], c = o[1]; if (z > 0) { this.read(k, l, r, mask, here, a, at + across.old, side); b += z * (o[0] - b); c += z * (o[1] - c); }
			L[i] = (1 - m) * x + m * b; R[i] = (1 - m) * y + m * c;
		}
	}
	read(k, l, r, mask, here, a, u, side) { const { o } = this, p = here - a * sine(u); if (side === 0) { sinc(k, l, r, mask, p, o, this.past.odd); return; } sinc1(k, r, mask, here - a * sine(u + side), o); o[1] = o[0]; sinc1(k, l, mask, p, o); }
	reset() { this.end(); this.past.reset(); this.across.reset(); this.at(0, NONE); }
	at(n, sumOf) { const u = sumOf((p) => this.get(p, "rate")); if (!this.first) this.across.at(this.turns.now - u); this.turns.at(u); }
}

// --- phaser, tremolo, ring -----------------------------------------------------------------------------------------------------------------------------
const STAGES = [2, 4, 6, 8, 12];
/** A row of allpasses that turn the phase; where the turned sound meets the plain one the other way round there is a hole. The loop round the row is solved, not one sample late, so the holes are where they belong and stay deep with feedback. */
class Phaser extends Fx {
	constructor(p) { super("phaser"); this.n = STAGES[this.get(p, "stages")]; this.f = this.glide(); this.depth = this.glide(); this.rate = this.glide(); this.fb = this.glide(); this.width = this.glide(); this.mix = this.glide(); this.turns = new Sway(); this.s = [new Float64Array(12), new Float64Array(12)]; }
	set(p, jump) { this.f.set(log2(this.get(p, "freq")), jump); this.depth.set(this.get(p, "depth") / 2, jump); this.rate.set(this.get(p, "rate") / RATE, jump); this.fb.set(this.get(p, "feedback") / 100, jump); this.width.set(this.get(p, "width") / 360, jump); this.mix.set(this.get(p, "mix") / 50, jump); }
	run(L, R) {
		const { n } = this; this.first = false;
		for (let i = 0; i < BLOCK; i++) {
			const f = this.f.next(), deep = this.depth.next(), u = this.turns.next(this.rate.next()), fb = this.fb.next(), side = this.width.next(), m = this.mix.next();
			this.both(L, R, i, n, f + deep * sine(u), f + deep * sine(u + side), fb, m);
		}
		calmAll(this.s[0]); calmAll(this.s[1]);
	}
	/** One sample of both sides, stage by stage side by side: each stage waits for the one before it. */
	both(L, R, i, n, fl, fr, fb, m) {
		const [s, t] = this.s, w = min(20000, max(20, power(max(0, min(20, fl))))) / (2 * RATE), v = min(20000, max(20, power(max(0, min(20, fr))))) / (2 * RATE), sw = sine(w), sv = sine(v), G = sw / (sw + sine(w + .25)), H = sv / (sv + sine(v + .25)), a = 2 * G - 1, b = 2 - 2 * G, c = 2 * H - 1, d = 2 - 2 * H; let all = 1, rest = 0, every = 1, more = 0;
		for (let k = 0; k < n; k++) { rest = a * rest + b * s[k]; more = c * more + d * t[k]; all *= a; every *= c; }
		const x = L[i], y = R[i], p = (x + fb * rest) / (1 - fb * all), q = (y + fb * more) / (1 - fb * every); let g = p, h = q;
		for (let k = 0; k < n; k++) { const e = (g - s[k]) * G, low = e + s[k], f = (h - t[k]) * H, deep = f + t[k]; s[k] = low + e; t[k] = deep + f; g = 2 * low - g; h = 2 * deep - h; }
		const k = sqrt(1 - abs(fb)), A = (p + g) / 2 * k, B = (q + h) / 2 * k; if (m <= 1) { L[i] = x + m * (A - x); R[i] = y + m * (B - y); } else { L[i] = A + (m - 1) * (g * k - A); R[i] = B + (m - 1) * (h * k - B); }
	}
	reset() { this.end(); for (const s of this.s) s.fill(0); this.at(0, NONE); }
	at(n, sumOf) { this.turns.at(sumOf((p) => this.get(p, "rate")), this.first); }
}

/** How long it rings: as long as the slowest pole of the loop, where the sweep makes it slowest, or over whole turns of the sweep, whichever is shorter. */
function phaserTail(v) {
	const n = STAGES[v("stages")], fb = abs(v("feedback")) / 100, f = v("freq"), low = min(20000, max(20, f * 2 ** (-v("depth") / 2))), slow = fb > 0 ? tanh(-log(fb) / (2 * n)) : 1, need = RATE * (14 + 2 * n * (1 - fb)) / (TWO * slow); return 300 + min(need / low, need / min(f, 20000) + RATE / v("rate"));
}

/** Loudness that swings, on both sides or from one to the other. Moving between the sides keeps the power. */
class Tremolo extends Fx {
	constructor(p) { super("tremolo"); this.pan = this.get(p, "mode") === 1; this.rate = this.glide(); this.depth = this.glide(); this.width = this.glide(); this.turns = new Turns(); this.across = new Across(); this.shape = 0; this.was = 0; this.fade = 0; this.a = 0; this.b = 0; this.fresh = true; this.slow = 0; }
	set(p, jump) { this.rate.set(this.get(p, "rate") / RATE, jump); this.depth.set(this.get(p, "depth") / 100, jump); this.width.set(this.get(p, "width") / 360, jump); this.slow = exp(-1 / (this.get(p, "smooth") * 48)); const s = this.get(p, "shape"); if (s !== this.shape) { this.was = this.shape; this.shape = s; this.fade = jump ? 0 : LONG; } }
	run(L, R) {
		const { slow, pan, across } = this; this.first = false;
		for (let i = 0; i < BLOCK; i++) {
			const at = this.turns.next(this.rate.next()), z = across.next(), u = at + across.new, d = this.depth.next(), side = this.width.next(); let a = wave(this.shape, u), b = side === 0 || pan ? a : wave(this.shape, u + side);
			if (this.fade > 0) { const k = this.fade-- / LONG; a += k * (wave(this.was, u) - a); b += k * (wave(this.was, side === 0 || pan ? u : u + side) - b); }
			if (z > 0) { const v = at + across.old; a += z * (wave(this.shape, v) - a); b += z * (wave(this.shape, side === 0 || pan ? v : v + side) - b); }
			if (this.fresh) { this.a = a; this.b = b; this.fresh = false; } else { a = this.a = a + slow * (this.a - a); b = this.b = b + slow * (this.b - b); }
			if (d === 0) continue; if (pan) { const t = PI / 4 * (1 + d * a); L[i] *= Math.SQRT2 * cos(t); R[i] *= Math.SQRT2 * sin(t); } else { L[i] *= 1 - d * (1 - a) / 2; R[i] *= 1 - d * (1 - b) / 2; }
		}
	}
	reset() { this.end(); this.fade = 0; this.across.reset(); this.at(0, NONE); }
	at(n, sumOf) { const u = sumOf((p) => this.get(p, "rate")); if (this.first) this.fresh = true; else this.across.at(this.turns.now - u); this.turns.at(u); }
}

const tones = [(f) => sin(TWO * f), (f) => wave(1, f), squareAt, sawAt];
/** The sound times a tone: every frequency becomes two, as far above and below it as the tone is high. */
class Ring extends Fx {
	constructor() { super("ring"); this.f = this.glide(); this.width = this.glide(); this.mix = this.glide(); this.turns = new Sway(); this.shape = 0; this.was = 0; this.fade = 0; }
	set(p, jump) { this.f.set(log2(this.get(p, "freq")), jump); this.width.set(this.get(p, "width") / 360, jump); this.mix.set(this.get(p, "mix") / 100, jump); const s = this.get(p, "shape"); if (s !== this.shape) { this.was = this.shape; this.shape = s; this.fade = jump ? 0 : LONG; } }
	run(L, R) {
		let by = 2 ** this.f.v / RATE; this.first = false;
		for (let i = 0; i < BLOCK; i++) {
			if (this.f.left > 0) by = 2 ** this.f.next() / RATE; const u = this.turns.next(by), side = this.width.next(), m = this.mix.next(), v = u - floor(u), w = v + side >= 1 ? v + side - 1 : v + side; let a = tones[this.shape](v, by), b = side === 0 ? a : tones[this.shape](w, by);
			if (this.fade > 0) { const k = this.fade-- / LONG; a += k * (tones[this.was](v, by) - a); b += k * (tones[this.was](w, by) - b); }
			L[i] *= 1 - m + m * a; R[i] *= 1 - m + m * b;
		}
	}
	reset() { this.end(); this.fade = 0; this.at(0, NONE); }
	at(n, sumOf) { this.turns.at(sumOf((p) => this.get(p, "freq"), true), this.first); }
}

// --- frequency shifter ---------------------------------------------------------------------------------------------------------------------------------
const QUARTER = allpasses(14, .0006), Q1 = QUARTER.filter((_, i) => i % 2 === 0), Q2 = QUARTER.filter((_, i) => i % 2), RING_OUT = ceil(2 * FLOOR / log(max(...QUARTER))), SWITCH = 2048;
/** One chain of allpasses of two samples each: what came and went one and two samples ago. */
function chain2(c, s, x) { for (let i = 0; i < c.length; i++) { const j = 4 * i, y = c[i] * (x + s[j + 3]) - s[j + 1]; s[j + 1] = s[j]; s[j] = x; s[j + 3] = s[j + 2]; s[j + 2] = y; x = y; } return x; }
/** Two copies a quarter of a turn apart at every frequency, turned together by the shift: every frequency moves by the same number of Hz. With feedback each echo is moved once more. As long as both sides are the same (`one`), the left is worked out for both. Another time between the echoes is faded to at every 2048th sample of the timeline. */
class Shift extends Fx {
	constructor() { super("freqshift"); this.by = this.glide(); this.by2 = this.glide(); this.fb = this.glide(); this.mix = this.glide(); this.s = [0, 1].map(() => [new Float64Array(28), new Float64Array(28), new Float64Array(1)]); this.turns = [new Sway(), new Sway()]; this.past = new Past(RATE); this.d = this.next = this.old = 1; this.fade = 0; this.place = 0; this.one = true; }
	hz(p) { return this.get(p, "shift") + this.get(p, "fine"); }
	hz2(p) { return this.hz(p) * (this.get(p, "side") ? -1 : 1); }
	set(p, jump) { this.by.set(this.hz(p) / RATE, jump); this.by2.set(this.hz2(p) / RATE, jump); this.fb.set(this.get(p, "feedback") / 100, jump); this.mix.set(this.get(p, "mix") / 100, jump); this.next = max(1, round(this.get(p, "time") * 48)); if (jump) { this.d = this.next; this.fade = 0; } }
	/** From now on each side for itself. */
	split() { this.one = false; const [a, b] = this.s, [u, v] = this.turns; b.forEach((x, i) => x.set(a[i])); this.past.r.set(this.past.l); v.base = u.base; v.n = u.n; v.by = u.by; v.off = u.off; v.left = u.left; }
	run(L, R) {
		const t = this.past, { mask } = t, { by: p, by2: z } = this; this.first = false; if (this.one) { let i = p.v === z.v && p.to === z.to && p.left === z.left ? 0 : BLOCK + 1; while (i < BLOCK && L[i] === R[i]) i++; if (i !== BLOCK) this.split(); } const sides = this.one ? 1 : 2;
		for (let i = 0; i < BLOCK; i++) {
			if (this.place++ % SWITCH === 0 && this.fade === 0 && this.next !== this.d) { this.old = this.d; this.d = this.next; this.fade = SWITCH; } const by = this.by.next(), by2 = this.by2.next(), fb = this.fb.next(), m = this.mix.next(), w = t.w++, k = this.fade > 0 ? this.fade-- / SWITCH : 0;
			for (let c = 0; c < sides; c++) {
				const b = c ? t.r : t.l, X = c ? R : L, x = X[i], s = this.s[c], last = s[2]; let e = b[w - this.d & mask]; if (k > 0) e += k * (b[w - this.old & mask] - e); const u = x + fb * e, q = chain2(Q2, s[1], last[0]), o = chain2(Q1, s[0], u); last[0] = u;
				let a = this.turns[c].next(c ? by2 : by); a -= floor(a); const y = o * sine(a + .25) - q * sine(a); b[w & mask] = calm(y); X[i] = m === 0 ? x : (1 - m) * x + m * y;
			}
			if (sides === 1) R[i] = L[i];
		}
		for (const s of this.s) for (const a of s) calmAll(a);
	}
	reset() { this.end(); for (const s of this.s) for (const a of s) a.fill(0); this.past.reset(); this.d = this.next; this.fade = 0; this.one = true; this.at(0, NONE); }
	at(n, sumOf) { const u = sumOf((p) => this.hz(p)), v = sumOf((p) => this.hz2(p)); if (this.one && u !== v) this.split(); this.turns[0].at(u, this.first); this.turns[1].at(v, this.first); this.place = n; }
}

// --- pitch shifter -------------------------------------------------------------------------------------------------------------------------------------
const PITCH_LATE = 2048, ROOM = 900, STEP = 16, READY = 128, INTO = 96, FIT = 800, GAP = 480, LOOKS = 32;
/**
 * The sound is read faster or slower than it comes. Before the place it reads gets too far from where it should be (19 ms), it goes on at another one where the wave looks the same, and the two are faded into each other.
 * Hits are looked for in the 43 ms it knows ahead: each is heard on its sample, once, whatever the pitch.
 * All it decides, it decides at every 16th or 32nd sample of the timeline and by what came before that one, so the blocks may begin anywhere.
 */
class Pitch extends Fx {
	constructor() { super("pitch"); readAll(); this.by = this.glide(); this.mix = this.glide(); this.past = new Past(6000); this.rough = new Float64Array(this.past.mask + 1 >> 3); this.hits = new Float64Array(16); this.o = new Float64Array(2); this.q = new Float64Array(2); this.at(0); }
	/** Only where it looks and decides goes by the place, and nothing of that is heard: while it runs it stays as it is. */
	at(n) { if (!this.first) return; this.past.w = (n % LOOKS + LOOKS) % LOOKS; this.p = this.past.w - PITCH_LATE; this.k = kernel(0); this.was = 0; this.wasK = this.k; this.fade = 0; this.span = 1; this.rho = 0; this.head = 0; this.tail = 0; this.lastHit = -1e9; this.loud = 0; this.found = -1e9; }
	set(p, jump) { this.by.set(this.get(p, "pitch") + this.get(p, "fine") / 100, jump); this.mix.set(this.get(p, "mix") / 100, jump); }
	/** Looks at the last 32 samples before w: their rough outline for the first look at what is alike, and whether a hit is among them. */
	look(w) {
		const { l, r, mask } = this.past, from = w - LOOKS; let m = 0;
		for (let i = from; i < w; i += 8) { let s = 0; for (let k = i; k < i + 8; k++) { const x = l[k & mask], y = r[k & mask]; s += x + .7 * y; m = max(m, abs(x), abs(y)); } this.rough[(i & mask) >> 3] = s; }
		if (m > 4 * this.loud && m > 1e-3 && from - this.found > GAP) { let k = from; while (max(abs(l[k & mask]), abs(r[k & mask])) < .2 * m) k++; this.found = k; this.hits[this.tail++ & 15] = k; } this.loud = max(m, this.loud * .9835);
	}
	/** How alike the sound is from p and from q on, in steps of 8 samples. */
	alike(p, q, n) { const r = this.rough, k = r.length - 1, P = round(p / 8), Q = round(q / 8); let xy = 0, xx = 1e-12, yy = 1e-12; for (let i = 0; i < n; i++) { const a = r[P + i & k], b = r[Q + i & k]; xy += a * b; xx += a * a; yy += b * b; } return xy / sqrt(xx * yy); }
	fine(p, d, n) { const { l, r, mask } = this.past, P = floor(p), Q = P + d; let xy = 0, xx = 1e-12, yy = 1e-12; for (let i = 0; i < n; i += 3) { const a = l[P + i & mask] + .7 * r[P + i & mask], b = l[Q + i & mask] + .7 * r[Q + i & mask]; xy += a * b; xx += a * a; yy += b * b; } return xy / sqrt(xx * yy); }
	/** The best place between lo and hi to go on from p; `like`: the one that is wanted when several are as good. */
	best(p, lo, hi, like, end) {
		const n = max(8, floor(min(FIT, end - p - 8, end - hi - 8) / 8)); let top = -2, at = round((lo + hi) / 2 - p); for (let d = ceil((lo - p) / 8); d <= floor((hi - p) / 8); d++) { const v = this.alike(p, p + 8 * d, n) - .1 * abs(p + 8 * d - like) / (hi - lo + 1); if (v > top) { top = v; at = 8 * d; } }
		let c = -2, to = at; for (let d = at - 8; d <= at + 8; d++) { const v = this.fine(p, d, 8 * n); if (v > c) { c = v; to = d; } } const a = this.fine(p, to - 1, 8 * n), b = this.fine(p, to + 1, 8 * n), e = a + b - 2 * c; this.rho = max(0, c); return p + to + (e < -1e-9 ? max(-.5, min(.5, (a - b) / (2 * e))) : 0);
	}
	go(q, span, rate) { this.was = this.p; this.wasK = this.k; this.p = q; this.k = kernel(kernelOf(rate)); this.fade = this.span = span; }
	/** Every 16 samples: has it to go on somewhere else? n: the sample that comes out next. */
	plan(n, rate) {
		const here = n - PITCH_LATE, end = n - n % LOOKS; while (this.head < this.tail && this.hits[this.head & 15] + PITCH_LATE <= n) this.lastHit = this.hits[this.head++ & 15]; const hit = this.head < this.tail ? this.hits[this.head & 15] : Infinity, m = hit - here, span = rate > 1 ? max(INTO, floor(480 / rate)) : 480;
		if (this.fade > 0) return;
		if (rate === 1) { if (this.p !== here && m > INTO) { this.rho = max(0, this.fine(this.p, round(here - this.p), 400)); this.go(here, min(480, floor(m)), 1); } return; }
		if (m <= READY) { const q = hit - m * rate; if (m >= INTO && abs(q - this.p) > .01) { this.rho = max(0, this.fine(this.p, round(q - this.p), 200)); this.go(q, INTO, rate); } return; }
		if (m <= READY + span + STEP) return; // the hit's own change comes before this one would be over
		// safe: read on from here without another change, the hit comes on time; soon: from here there is still time for a change that begins now and the one after it
		const safe = hit === Infinity ? hit : hit - m * rate, soon = hit - (2 * span + 2 * STEP) * rate, near = this.p + (span + 2 * STEP) * (rate - 1) - here;
		if (rate > 1) {
			const last = m <= READY + 2 * span + 3 * STEP; if (near < ROOM && this.p <= soon && !(last && this.p > safe)) return;
			const hi = min(this.p - (span + 2 * STEP) * (rate - 1) - 32, last ? safe : soon), lo = min(hi - 32, max(here - ROOM, this.lastHit + INTO)); this.go(this.best(this.p, lo, hi, lo, end), span, rate);
		} else { if (near > -ROOM) return; const lo = this.p + 32, hi = min(here + min(ROOM, (PITCH_LATE - 2 * BLOCK) * (1 - rate)), safe); if (hi > lo) this.go(this.best(this.p, lo, hi, hi, end), span, rate); }
	}
	run(L, R) {
		const { past: t, o, q } = this, { l, r, mask } = t; this.first = false; t.block(L, R); let rate = 2 ** (this.by.v / 12);
		for (let i = 0; i < BLOCK; i++) {
			if (this.by.left > 0) rate = 2 ** (this.by.next() / 12); const w = t.w + i, here = w - PITCH_LATE, m = this.mix.next(); if (w % LOOKS === 0) this.look(w); if (w % STEP === 0) this.plan(w, rate); const x = l[here & mask], y = r[here & mask];
			if (m > 0) {
				if (this.fade === 0 && this.p === here && rate === 1) { o[0] = x; o[1] = y; } else sinc(this.k, l, r, mask, this.p, o, t.odd);
				if (this.fade > 0) { sinc(this.wasK, l, r, mask, this.was, q, t.odd); const u = (1 - cos(PI * (1 - (this.fade - .5) / this.span))) / 2, v = 1 - u, z = 1 / sqrt(u * u + v * v + 2 * this.rho * u * v); o[0] = z * (u * o[0] + v * q[0]); o[1] = z * (u * o[1] + v * q[1]); }
				L[i] = (1 - m) * x + m * o[0]; R[i] = (1 - m) * y + m * o[1];
			} else { L[i] = x; R[i] = y; }
			if (this.fade > 0) this.fade--; this.p += rate; this.was += rate;
		}
		t.w += BLOCK;
	}
	reset() { this.end(); this.past.reset(); this.rough.fill(0); this.at(0); }
}

// --- formant shifter -------------------------------------------------------------------------------------------------------------------------------------
const SIZE = 2048, BINS = SIZE / 2, HOP = 512, FORMANT_LATE = SIZE;
const HANN = Float64Array.from({ length: SIZE }, (_, i) => (1 - cos(TWO * i / SIZE)) / 2);
/** A Fourier transform of n values in place, four at a time and, where n is no power of four, two at a time in the last pass. Backwards: with re and im changed over. */
class Fourier {
	constructor(n) {
		const bits = log2(n); this.n = n; this.swap = []; for (let i = 0; i < n; i++) { let r = 0; for (let k = 0; k < bits; k++) r |= (i >> k & 1) << bits - 1 - k; if (r > i) this.swap.push(i, r); } this.swap = Uint16Array.from(this.swap);
		this.w = []; for (let h = 4; 4 * h <= n; h *= 4) this.w.push(Float64Array.from({ length: 6 * h }, (_, i) => { const k = i % 6, a = TWO * floor(i / 6) * [2, 1, 3][k >> 1] / (4 * h); return k & 1 ? -sin(a) : cos(a); }));
		this.last = bits & 1 ? Float64Array.from({ length: n }, (_, i) => i & 1 ? -sin(TWO * (i >> 1) / n) : cos(TWO * (i >> 1) / n)) : null;
	}
	run(re, im) {
		const { n, swap } = this; for (let i = 0; i < swap.length; i += 2) { const a = swap[i], b = swap[i + 1], t = re[a], u = im[a]; re[a] = re[b]; re[b] = t; im[a] = im[b]; im[b] = u; }
		for (let i = 0; i + 3 < n; i += 4) { const ar = re[i], ai = im[i], br = re[i + 1], bi = im[i + 1], cr = re[i + 2], ci = im[i + 2], dr = re[i + 3], di = im[i + 3], pr = ar + br, pi = ai + bi, qr = ar - br, qi = ai - bi, sr = cr + dr, si = ci + di, tr = ci - di, ti = dr - cr; re[i] = pr + sr; im[i] = pi + si; re[i + 2] = pr - sr; im[i + 2] = pi - si; re[i + 1] = qr + tr; im[i + 1] = qi + ti; re[i + 3] = qr - tr; im[i + 3] = qi - ti; }
		let h = 4; for (const w of this.w) { this.four(re, im, h, w); h *= 4; } if (this.last !== null) this.two(re, im, this.last);
	}
	four(re, im, h, w) {
		for (let i = 0; i < this.n; i += 4 * h) for (let k = i, t = 0, b = i + h, c = b + h, d = c + h; k < i + h; k++, b++, c++, d++, t += 6) {
			const xr = re[b], xi = im[b], yr = re[c], yi = im[c], zr = re[d], zi = im[d], ar = re[k], ai = im[k], w0 = w[t], w1 = w[t + 1], w2 = w[t + 2], w3 = w[t + 3], w4 = w[t + 4], w5 = w[t + 5];
			const br = xr * w0 - xi * w1, bi = xr * w1 + xi * w0, cr = yr * w2 - yi * w3, ci = yr * w3 + yi * w2, dr = zr * w4 - zi * w5, di = zr * w5 + zi * w4;
			const pr = ar + br, pi = ai + bi, qr = ar - br, qi = ai - bi, sr = cr + dr, si = ci + di, tr = ci - di, ti = dr - cr; re[k] = pr + sr; im[k] = pi + si; re[c] = pr - sr; im[c] = pi - si; re[b] = qr + tr; im[b] = qi + ti; re[d] = qr - tr; im[d] = qi - ti;
		}
	}
	two(re, im, w) { const h = this.n >> 1; for (let a = 0, b = h; a < h; a++, b++) { const c = w[2 * a], s = w[2 * a + 1], p = re[b], q = im[b], x = c * p - s * q, y = c * q + s * p; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y; } }
}
let whole = null, quarter = null;
/** The transform of a row that is the same forwards and backwards (e[0] to e[BINS], then back again), in place: of such a row only a quarter has to be worked out. Done twice it is the row again, SIZE times as large. */
const SLANT = Float64Array.from({ length: BINS / 2 }, (_, i) => sin(PI * i / BINS)), COSLANT = Float64Array.from({ length: BINS / 2 }, (_, i) => cos(PI * i / BINS)), TWIST = Float64Array.from({ length: BINS / 2 + 2 }, (_, i) => i & 1 ? -sin(TWO * (i >> 1) / BINS) : cos(TWO * (i >> 1) / BINS));
function mirrored(e, a, b) {
	const N = BINS, H = N / 2; let sum = (e[0] - e[N]) / 2; // the row folded to N real numbers, those two and two as H complex ones
	a[0] = (e[0] + e[N]) / 2; for (let i = 1; i < H; i++) { const p = e[i], q = e[N - i], m = (p + q) / 2, d = p - q, v = SLANT[i] * d; sum += d * COSLANT[i]; if (i & 1) { b[i >> 1] = m - v; b[N - i >> 1] = m + v; } else { a[i >> 1] = m - v; a[N - i >> 1] = m + v; } } a[H >> 1] = e[H];
	quarter.run(a, b);
	e[0] = 2 * (a[0] + b[0]); e[N] = 2 * (a[0] - b[0]); e[1] = 2 * sum;
	for (let k = 1; k <= H >> 1; k++) {
		const j = H - k, p = a[k], q = b[k], r = a[j], s = b[j], er = (p + r) / 2, ei = (q - s) / 2, or = (q + s) / 2, oi = (r - p) / 2, c = TWIST[2 * k], w = TWIST[2 * k + 1], xr = c * or - w * oi, xi = c * oi + w * or;
		e[2 * k] = 2 * (er + xr); e[2 * k + 1] = ei + xi; e[2 * j] = 2 * (er - xr); if (j !== k) e[2 * j + 1] = xi - ei;
	}
	for (let k = 3, was = e[1]; k < N; k += 2) e[k] = was -= 2 * e[k];
}
/** The outline of the spectrum (what a throat or a body does to a voice) is taken off and put back wider or narrower; the tones under it stay where they are. Its windows end at every 512th sample of the timeline, wherever the blocks begin. */
class Formant extends Fx {
	constructor() { super("formant"); this.shift = this.glide(); this.mix = this.glide(); this.past = new Past(SIZE); this.out = new Past(SIZE); whole ??= new Fourier(SIZE); quarter ??= new Fourier(BINS / 2); this.re = new Float64Array(SIZE); this.im = new Float64Array(SIZE); this.a = new Float64Array(BINS / 2); this.b = new Float64Array(BINS / 2); this.soft = new Float64Array(BINS + 1); this.softs = 0; this.e = new Float64Array(BINS + 2); this.m = new Float64Array(BINS + 1); this.keep = 60; }
	set(p, jump) { this.shift.set(this.get(p, "shift"), jump); this.mix.set(this.get(p, "mix") / 100, jump); this.keep = round(20 * 10 ** (this.get(p, "detail") / 100)); }
	/** The smooth outline over the peaks, as logarithms: smoothed in the cepstrum, then again with every value that stands out of it ("true envelope"). */
	outline() {
		const { a, b, e, m, soft, keep } = this, width = 2 * keep; if (this.softs !== keep) { this.softs = keep; for (let i = 0; i <= BINS; i++) soft[i] = i >= width ? 0 : (1 + cos(PI * i / width)) / 2 / SIZE; } for (let k = 0; k <= BINS; k++) e[k] = m[k];
		for (let time = 0; time < 3; time++) { mirrored(e, a, b); for (let i = 0; i < width; i++) e[i] *= soft[i]; e.fill(0, width, BINS + 1); mirrored(e, a, b); if (time < 2) for (let k = 0; k <= BINS; k++) { const v = m[k]; if (v > e[k]) e[k] = v; } }
		e[BINS + 1] = e[BINS];
	}
	/** One window of the sound that ends before the sample `end`. */
	frame(end) {
		const { re, im, e, m, past: t, out: o } = this, from = end - SIZE, by = this.shift.v; for (let i = 0; i < SIZE; i++) { const k = from + i & t.mask, h = HANN[i]; re[i] = t.l[k] * h; im[i] = t.r[k] * h; }
		if (by !== 0) {
			whole.run(re, im); let top = 0; for (let k = 0; k <= BINS; k++) { const j = SIZE - k & SIZE - 1, p = re[k], q = im[k], u = re[j], v = im[j], x = m[k] = (p * p + q * q + u * u + v * v) / 2; if (x > top) top = x; }
			if (top > 0) { const least = top * 1e-9, s = 2 ** (-by / 12); for (let k = 0; k <= BINS; k++) m[k] = log(m[k] + least) / 2; this.outline(); for (let k = 0; k <= BINS; k++) { const q = min(BINS, k * s), i = q | 0, x = e[i], d = x + (e[i + 1] - x) * (q - i) - e[k], g = exp(d > 3.5 ? 3.5 : d < -3.5 ? -3.5 : d), j = SIZE - k & SIZE - 1; re[k] *= g; im[k] *= g; if (j !== k) { re[j] *= g; im[j] *= g; } } }
			whole.run(im, re);
		}
		const { l, r, mask } = o, share = by !== 0 ? SIZE : 1; for (let i = 0; i < SIZE - HOP; i++) { const k = from + i & mask, w = HANN[i] / 1.5; l[k] += re[i] / share * w; r[k] += im[i] / share * w; } for (let i = SIZE - HOP; i < SIZE; i++) { const k = from + i & mask, w = HANN[i] / 1.5; l[k] = re[i] / share * w; r[k] = im[i] / share * w; }
	}
	run(L, R) {
		const t = this.past, o = this.out; this.first = false; t.block(L, R); for (let i = 0; i < BLOCK; i++) { this.shift.next(); if (++t.w % HOP === 0) this.frame(t.w); }
		for (let i = 0, k = t.w - BLOCK - FORMANT_LATE; i < BLOCK; i++, k++) { const m = this.mix.next(), x = t.l[k & t.mask], y = t.r[k & t.mask]; L[i] = m === 0 ? x : (1 - m) * x + m * o.l[k & o.mask]; R[i] = m === 0 ? y : (1 - m) * y + m * o.r[k & o.mask]; }
	}
	reset() { this.end(); this.past.reset(); this.out.reset(); }
	/** Only where its windows lie goes by the place: while it runs they stay where they are. */
	at(n) { if (this.first) this.past.w = (n % HOP + HOP) % HOP; }
}

// --- vocoder -------------------------------------------------------------------------------------------------------------------------------------------
const COUNTS = [8, 12, 20, 28, 40], LOWEST = 90, HIGHEST = 10000, noteHz = (n) => 440 * 2 ** ((n - 45) / 12); // note 0 is C1, 45 is A4
/** How loud each band of the words is, moment by moment, makes the same band of another sound louder and quieter: that sound speaks. Another number of bands is another vocoder: the slot fades over. */
class Vocoder extends Fx {
	constructor(p) {
		super("vocoder"); const n = this.n = COUNTS[this.get(p, "bands")], step = (HIGHEST / LOWEST) ** (1 / (n - 1)); this.q = .644 / (.9 * (sqrt(step) - 1 / sqrt(step))); this.f = Float64Array.from({ length: n }, (_, i) => LOWEST * step ** i); this.g = this.f.map((f) => tan(PI * f / RATE)); this.h = new Float64Array(n); this.s = new Float64Array(12 * n); this.env = new Float64Array(n); this.level = 14 * sqrt(n / 20);
		this.shift = this.glide(); this.note = this.glide(); this.hiss = this.glide(); this.mix = this.glide(); this.turns = new Float64Array(2); this.went = new Float64Array(2); this.place = 0; this.which = 0; this.old = 0; this.fade = 0; this.high = new Float64Array(2); this.tune = true;
		this.w = block(); this.w2 = block(); this.cl = block(); this.cr = block(); this.cl2 = block(); this.cr2 = block(); this.x = block(); this.y = block();
	}
	set(p, jump) { this.shift.set(this.get(p, "shift"), jump); this.note.set(this.get(p, "note") / 12 + this.get(p, "octave"), jump); this.hiss.set(this.get(p, "hiss") / 100, jump); this.mix.set(this.get(p, "mix") / 100, jump); this.up = exp(-1 / (48 * this.get(p, "attack"))); this.down = exp(-1 / (48 * this.get(p, "release"))); const c = this.get(p, "carrier"); if (c !== this.which) { this.old = this.which; this.which = c; this.fade = jump ? 0 : LONG; } if (jump) this.tune = true; }
	/** The words (w) and the sound that is to speak them (l, r). Without another track to listen to, the saw speaks the track's own words. */
	sources(which, L, R, A, B, w, l, r, from, to) {
		const own = which < 3 || A === undefined || B === undefined, words = !own && which === 4; for (let i = 0; i < BLOCK; i++) w[i] = words ? (A[i] + B[i]) / 2 : (L[i] + R[i]) / 2;
		if (!own) { const X = words ? L : A, Y = words ? R : B; for (let i = 0; i < BLOCK; i++) { l[i] = X[i]; r[i] = Y[i]; } return; }
		if (which === 2) { for (let i = 0; i < BLOCK; i++) { const n = 2 * (this.place + i); l[i] = chance(n) / 2; r[i] = chance(n + 1) / 2; } return; }
		for (let c = 0; c < 2; c++) { let a = this.turns[c]; const o = c ? r : l; for (let i = 0; i < BLOCK; i++) { const by = (from + (to - from) * (i + 1) / BLOCK) * (c ? 1.0023 : .9977); a += by; a -= floor(a); o[i] = .5 * (which === 1 ? squareAt(a, by) : sawAt(a, by)); } this.went[c] = a; }
	}
	run(L, R, A, B) {
		const { n, w, w2, cl, cr, cl2, cr2, x, y, s, env } = this, from = noteHz(12 * this.note.v) / RATE; for (let i = 0; i < BLOCK; i++) this.note.next(); const to = noteHz(12 * this.note.v) / RATE; for (let c = 0; c < 2; c++) this.went[c] = (this.turns[c] + (BLOCK * from + (to - from) * (BLOCK + 1) / 2) * (c ? 1.0023 : .9977)) % 1;
		this.sources(this.which, L, R, A, B, w, cl, cr, from, to);
		if (this.fade > 0) { this.sources(this.old, L, R, A, B, w2, cl2, cr2, from, to); for (let i = 0; i < BLOCK; i++) { const k = max(0, this.fade - i) / LONG; w[i] += k * (w2[i] - w[i]); cl[i] += k * (cl2[i] - cl[i]); cr[i] += k * (cr2[i] - cr[i]); } this.fade = max(0, this.fade - BLOCK); } this.turns.set(this.went);
		if (this.tune || this.shift.left > 0) { for (let i = 0; i < BLOCK; i++) this.shift.next(); const by = 2 ** (this.shift.v / 12); for (let b = 0; b < n; b++) this.h[b] = tan(PI * min(20000, this.f[b] * by) / RATE); this.tune = false; }
		x.fill(0); y.fill(0); const { up, down, level } = this, k = 1 / this.q;
		for (let b = 0; b < n; b++) {
			// the band of the words (two filters in a row), how loud it is, and the same of the carrier's left and right
			const g = this.g[b], a1 = 2 / (1 + g * (g + k)), h = this.h[b], b1 = 2 / (1 + h * (h + k)), A = a1 - 1, B = g * a1, C = g * B, D = b1 - 1, E = h * b1, F = h * E, K = k / 2, j = 12 * b; let e = env[b], p = s[j], q = s[j + 1], r = s[j + 2], t = s[j + 3], c0 = s[j + 4], c1 = s[j + 5], c2 = s[j + 6], c3 = s[j + 7], d0 = s[j + 8], d1 = s[j + 9], d2 = s[j + 10], d3 = s[j + 11];
			for (let i = 0; i < BLOCK; i++) {
				let d = w[i] - q, o = A * p + B * d, v = (o + p) * K; q += B * p + C * d; p = o; d = v - t; o = A * r + B * d; v = abs((o + r) * K); t += B * r + C * d; r = o; e = v + (e - v) * (v > e ? up : down); const u = e * K;
				d = cl[i] - c1; o = D * c0 + E * d; v = (o + c0) * K; c1 += E * c0 + F * d; c0 = o; d = v - c3; o = D * c2 + E * d; x[i] += u * (o + c2); c3 += E * c2 + F * d; c2 = o;
				d = cr[i] - d1; o = D * d0 + E * d; v = (o + d0) * K; d1 += E * d0 + F * d; d0 = o; d = v - d3; o = D * d2 + E * d; y[i] += u * (o + d2); d3 += E * d2 + F * d; d2 = o;
			}
			env[b] = e < 1e-12 ? 0 : e; s[j] = p; s[j + 1] = q; s[j + 2] = r; s[j + 3] = t; s[j + 4] = c0; s[j + 5] = c1; s[j + 6] = c2; s[j + 7] = c3; s[j + 8] = d0; s[j + 9] = d1; s[j + 10] = d2; s[j + 11] = d3;
		}
		calmAll(s);
		// what hisses (s, t, f) has no tone to speak with: a share of it comes through as it is
		let a = this.high[0], b = this.high[1]; for (let i = 0; i < BLOCK; i++) { const m = this.mix.next(), v = w[i]; a += .6 * (v - a); b += .6 * (v - a - b); const his = this.hiss.next() * (v - a - b); if (m === 0) continue; L[i] = (1 - m) * L[i] + m * (level * x[i] + his); R[i] = (1 - m) * R[i] + m * (level * y[i] + his); } this.high[0] = calm(a); this.high[1] = calm(b); this.place += BLOCK;
	}
	reset() { this.end(); this.s.fill(0); this.env.fill(0); this.high.fill(0); this.fade = 0; this.tune = true; this.at(0, NONE); }
	at(n, sumOf) { const u = sumOf((p) => noteHz(this.get(p, "note") + 12 * this.get(p, "octave"))); this.turns[0] = u * .9977 % 1; this.turns[1] = u * 1.0023 % 1; this.place = n; }
}

// --- doppler -----------------------------------------------------------------------------------------------------------------------------------------
const SOUND = 343, DOPPLER_LATE = 72, FARTHEST = 500, RUSH = .6;
/** Something flies past in a straight line, or is as far away as a line says. The sound takes its time (343 m/s), and that is what moves the pitch; loudness, treble and side follow the distance. When it is nearest it is heard exactly then. */
class Doppler extends Fx {
	constructor(p) { super("doppler"); readAll(); this.by = this.get(p, "mode") === 1; this.v = this.glide(); this.near = this.glide(); this.time = this.glide(4 * LONG); this.dist = this.glide(4 * LONG); this.loss = this.glide(); this.air = this.glide(); this.side = this.glide(); this.mix = this.glide(); this.past = new Past(ceil(FARTHEST / SOUND * RATE) + 400); this.q = new Float64Array(2); this.n = 0; this.across = new Across(); [this.new, this.old] = [0, 1].map(() => ({ o: new Float64Array(2), low: new Float64Array(2), d: 0, begin: 0, fresh: true, k: 0, was: 0, rate: 1 })); }
	set(p, jump) { this.v.set(this.get(p, "speed"), jump); this.near.set(this.get(p, "near"), jump); this.time.set(this.get(p, "time") / 1000, jump); this.dist.set(this.get(p, "dist"), jump); this.loss.set(this.get(p, "loss") / 100, jump); this.air.set(this.get(p, "air") / 100, jump); this.side.set((this.get(p, "side") ? -1 : 1) * this.get(p, "width") / 100, jump); this.mix.set(this.get(p, "mix") / 100, jump); }
	run(L, R) {
		const t = this.past, { l, r, mask } = t, { across } = this, { due } = across, two = due || across.left > 0; this.first = false; t.block(L, R);
		// another place: what flew past so far goes on as the old one, and a new one is at once where it should be
		if (due) { const f = this.old; this.old = this.new; this.new = f; f.low.set(this.old.low); f.fresh = true; f.k = this.old.k; f.rate = this.old.rate; }
		const g = this.new, was = this.old; for (let j = two ? 0 : 1; j < 2; j++) { const x = j ? g : was; x.was = x.k; x.k = kernelOf(x.rate); x.begin = x.d; }
		for (let i = 0; i < BLOCK; i++) {
			const here = t.w++ - DOPPLER_LATE, z = across.next(), v = this.v.next(), near = this.near.next(), when = this.time.next(), dist = this.dist.next(), loss = this.loss.next(), air = this.air.next(), side = this.side.next(), m = this.mix.next(), x = l[here & mask], y = r[here & mask], n = this.n++, wet = m > 0;
			this.fly(g, n + across.new, i, here, wet, v, near, when, dist, loss, air, side); if (z > 0) this.fly(was, n + across.old, i, here, wet, v, near, when, dist, loss, air, side); if (!wet) { L[i] = x; R[i] = y; continue; }
			let a = g.o[0], b = g.o[1]; if (z > 0) { a += z * (was.o[0] - a); b += z * (was.o[1] - b); } L[i] = (1 - m) * x + m * a; R[i] = (1 - m) * y + m * b;
		}
		for (let j = two ? 0 : 1; j < 2; j++) { const x = j ? g : was; calmAll(x.low); x.rate = 1 - (x.d - x.begin) / BLOCK; }
	}
	/** What of one flight is heard at the sample n of the timeline, into f.o. `here`: the sample that is heard without any distance. */
	fly(f, n, i, here, wet, v, near, when, dist, loss, air, side) {
		const { l, r, mask, odd } = this.past, { o, low } = f, { q } = this; let far = dist, pan = 0;
		// what is heard now left it e seconds after it was nearest (before: below zero)
		if (!this.by) { const T = n / RATE - when + near / SOUND, c2 = SOUND * SOUND, e = (c2 * T - sqrt(v * v * c2 * T * T + (c2 - v * v) * near * near)) / (c2 - v * v), r0 = sqrt(near * near + v * e * (v * e)); far = min(near + FARTHEST, r0); pan = v * e / r0; }
		const late = (this.by ? far : far - near) / SOUND * RATE; if (f.fresh) { f.d = f.begin = late; f.fresh = false; } else if (abs(late - f.d) < 1e-7) f.d = late; else f.d += max(-RUSH, min(RUSH, this.by ? (late - f.d) * .01 : late - f.d)); if (this.by) far = f.d / RATE * SOUND; if (!wet) return;
		const p = here - f.d; sinc(kernel(f.k), l, r, mask, p, o, odd); if (f.k !== f.was) { sinc(kernel(f.was), l, r, mask, p, q, odd); const u = (BLOCK - i) / BLOCK; o[0] += u * (q[0] - o[0]); o[1] += u * (q[1] - o[1]); }
		const beyond = max(0, far - near), g = (near / (near + beyond)) ** loss, a = exp(-TWO * 600000 / (RATE * max(1e-9, air * beyond))), turn = (1 + side * pan) / 8; low[0] = o[0] + a * (low[0] - o[0]); low[1] = o[1] + a * (low[1] - o[1]); o[0] = g * Math.SQRT2 * sine(.25 - turn) * low[0]; o[1] = g * Math.SQRT2 * sine(turn) * low[1];
	}
	reset() { this.end(); this.past.reset(); this.across.reset(); for (const f of [this.new, this.old]) { f.low.fill(0); f.k = 0; f.rate = 1; f.fresh = true; } this.at(0); }
	/** A distance that is set doesn't go by the place. */
	at(n) { if (!this.first && !this.by) this.across.at(this.n - n); this.n = n; }
}

// --- resonator ---------------------------------------------------------------------------------------------------------------------------------------
const CHORDS = [[0], [0, 12], [0, 7, 12], [0, 4, 7, 12], [0, 3, 7, 12], [0, 5, 10, 15]], DEEPEST = ceil(RATE / noteHz(-1.2)) + 8;
/** Strings or pipes that whatever comes in sets ringing. Each is a loop as long as one wave of its note; the treble dies away first. */
class Resonator extends Fx {
	constructor() { super("resonator"); this.note = this.glide(2 * LONG); this.up = [1, 2, 3].map(() => this.glide(2 * LONG)); this.on = [0, 1, 2, 3].map(() => this.glide()); this.decay = this.glide(); this.cut = this.glide(); this.pipe = this.glide(); this.width = this.glide(); this.mix = this.glide(); this.s = [0, 1, 2, 3].map(() => new Past(2 * DEEPEST)); this.low = new Float64Array(8); this.in = new Float64Array(4); this.v = new Float64Array(32); this.tune = true; this.ease = new Ease(); }
	set(p, jump) {
		const c = CHORDS[this.get(p, "chord")]; this.note.set((this.get(p, "note") + this.get(p, "tune") / 100) / 12 + this.get(p, "octave"), jump); this.up.forEach((g, i) => { if (i + 1 < c.length) g.set(c[i + 1] / 12, jump || this.on[i + 1].v === 0); }); this.on.forEach((g, i) => g.set(i < c.length ? 1 / sqrt(c.length) : 0, jump));
		this.decay.set(log2(this.get(p, "decay")), jump); this.cut.set(log2(this.get(p, "cut")), jump); this.pipe.set(this.get(p, "shape") ? -1 : 1, jump); this.width.set(this.get(p, "width") / 100 * 5 / 1200, jump); this.mix.set(this.get(p, "mix") / 100, jump); this.tune = true;
	}
	/**
	 * The numbers of a loop: how long it is without what its filter is late by, how much is left each time round, how loud it is heard, its filter. Of a pipe closed at one end only half a wave goes round, upside down.
	 * The filter never takes more from the note itself than the decay allows: a high note that is set to ring long gets a higher cut.
	 */
	numbers(j, f) {
		const { v } = this, turn = this.pipe.v, hz = 2 ** f, w = TWO * hz / RATE, d = RATE / hz * (turn < 0 ? .5 : 1), left = 10 ** (-3 * d / (RATE * 2 ** this.decay.v)), D = min(.999995, left / .9995), K = 2 * (1 - cos(w)) * D * D / (1 - D * D), a = min(exp(-TWO * 2 ** this.cut.v / RATE), 1 + K / 2 - sqrt(K + K * K / 4));
		const lag = Math.atan2(a * sin(w), 1 - a * cos(w)) / w, long = max(2.1, d - lag), h = 1 - (long - floor(long)), e = h + 1, b = h - 1, c = h - 2, k0 = -h * b * c / 6, k1 = e * b * c / 2, k2 = -e * h * c / 2, k3 = e * h * b / 6, read = hypot(k0 * cos(w) + k1 + k2 * cos(w) + k3 * cos(2 * w), -k0 * sin(w) + k2 * sin(w) + k3 * sin(2 * w)), damp = read * (1 - a) / sqrt(1 + a * a - 2 * a * cos(w)), g = min(.99999, left / damp); v[4 * j] = long; v[4 * j + 1] = g * turn; v[4 * j + 2] = (1 - left * left) ** .4; v[4 * j + 3] = 1 - a;
	}
	run(L, R) {
		const { v, low, s, on, up, in: c, ease } = this, base = log2(noteHz(0)); ease.begin(L, R);
		for (let i = 0; i < BLOCK; i++) {
			const moving = this.tune || this.note.left > 0 || this.decay.left > 0 || this.cut.left > 0 || this.pipe.left > 0 || this.width.left > 0 || up[0].left > 0 || up[1].left > 0 || up[2].left > 0, f = base + this.note.next(), side = this.width.next(); this.decay.next(); this.cut.next(); this.pipe.next(); up[0].next(); up[1].next(); up[2].next();
			if (moving) { for (let k = 0; k < 4; k++) { const u = k ? up[k - 1].v : 0; this.numbers(2 * k, f + u + side); this.numbers(2 * k + 1, f + u - side); } this.tune = false; }
			// nothing below the note goes in: a loop would hold on to a constant offset for as long as the note rings
			const x = L[i], y = R[i], e0 = ease.next(), x0 = e0 * x, y0 = e0 * y, m = this.mix.next(), h = min(.2, TWO * .3 * 2 ** f / RATE); c[0] += h * (x0 - c[0]); c[1] += h * (y0 - c[1]); const p = x0 - c[0], q = y0 - c[1]; c[2] += h * (p - c[2]); c[3] += h * (q - c[3]); let a = 0, b = 0;
			for (let k = 0; k < 4; k++) {
				const e = on[k].next(), t = s[k]; if (e === 0) { if (t.w !== 0) { t.reset(); low[2 * k] = low[2 * k + 1] = 0; } continue; } const w = t.w++, n = 8 * k, { mask } = t;
				low[2 * k] += v[n + 3] * (cubic(t.l, mask, w - v[n]) - low[2 * k]); low[2 * k + 1] += v[n + 7] * (cubic(t.r, mask, w - v[n + 4]) - low[2 * k + 1]); const o = p - c[2] + v[n + 1] * low[2 * k], z = q - c[3] + v[n + 5] * low[2 * k + 1]; t.l[w & mask] = calm(o); t.r[w & mask] = calm(z); a += e * v[n + 2] * o; b += e * v[n + 6] * z;
			}
			L[i] = (1 - m) * x + m * a; R[i] = (1 - m) * y + m * b;
		}
		calmAll(low); calmAll(c);
	}
	reset() { this.end(); for (const t of this.s) t.reset(); this.low.fill(0); this.in.fill(0); this.ease.reset(); this.tune = true; }
}

const of = (kind, fn) => (p) => fn((id) => value(kind, p, id)), shiftTail = of("freqshift", (v) => { const fb = v("feedback") / 100, n = fb > 0 ? FLOOR / log(fb) : 0; return RING_OUT * (1 + min(3, n / 10)) + v("time") * 48 * n; });
export const SOUNDS = {
	filter: { make: Sweep, other: "shape", tail: filterTail },
	chorus: { make: Chorus, tail: of("chorus", (v) => 48 * (v("delay") * 1.43 + v("depth")) + 8) },
	flanger: { make: Flanger, late: FLANGE_LATE, tail: of("flanger", (v) => { const fb = abs(v("feedback")) / 100, d = 48 * (v("delay") + v("depth")) + 3; return FLANGE_LATE + 20 + d * (2 + (fb > 0 ? FLOOR / log(fb) : 0)); }) },
	phaser: { make: Phaser, other: "stages", tail: of("phaser", phaserTail) },
	tremolo: { make: Tremolo, other: "mode", tail: () => 0 },
	vibrato: { make: Vibrato, late: VIBRATO_LATE, tail: () => 2 * VIBRATO_LATE },
	ring: { make: Ring, tail: () => 0 },
	freqshift: { make: Shift, before: (p) => shiftTail(p) + 2 * SWITCH, tail: shiftTail },
	pitch: { make: Pitch, late: PITCH_LATE, before: () => 3 * RATE /* where it went on hangs on all it did since the last hit: further would make every jump slower */, tail: () => PITCH_LATE + 2 * ROOM + 600 },
	formant: { make: Formant, load: 24, late: FORMANT_LATE, tail: () => 2 * SIZE },
	vocoder: { make: Vocoder, other: "bands", tail: of("vocoder", (v) => 48 * v("release") * 12 + 14000) },
	doppler: { make: Doppler, late: DOPPLER_LATE, other: "mode", tail: of("doppler", (v) => DOPPLER_LATE + 300 + (v("mode") ? v("dist") : FARTHEST) / SOUND * RATE) },
	resonator: { make: Resonator, tail: of("resonator", (v) => 4000 + 1.8 * RATE * v("decay")) }
};
