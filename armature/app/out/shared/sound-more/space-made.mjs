// Spaces made in code, no recordings: the impulse responses behind the effect "Convolution" (space.mjs), the fast Fourier transform both need, and a reverse reverb for whole sounds (docs/180-space.md).
// Everything comes from a seed: the same settings are the same space, sample for sample.
import { RATE } from "../sound-dsp.mjs";
import { LIST } from "./space-list.mjs";
const { PI, abs, floor, ceil, min, max, round, sqrt, exp, log, sin, cos, tan, acos } = Math;
/** A number inside its bounds; `or` for what is no number. */
export const within = (v, a, b, or) => typeof v !== "number" || v !== v ? or : v < a ? a : v > b ? b : v;

// --- Fourier -----------------------------------------------------------------------------------------------------------------------------------------
/** A transform of `n` complex numbers (a power of four) in place, in `steps` steps of about the same work, so a large one can be spread over several blocks: `load` first, then `step(0)` to `step(steps - 1)`. */
export class Fourier {
	constructor(n) {
		this.n = n; const bits = round(Math.log2(n)); if (2 ** bits !== n || bits & 1) throw new Error("a transform needs a power of four"); this.steps = bits; this.turn = new Uint32Array(n); for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i >> b & 1) r |= 1 << bits - 1 - b; this.turn[i] = r; }
		this.w = Array.from({ length: bits / 2 }, (_, s) => { const h = 4 ** s, w = new Float64Array(6 * h); for (let j = 0; j < h; j++) for (let k = 0; k < 3; k++) { const a = -2 * PI * j * [2, 1, 3][k] / (4 * h); w[6 * j + 2 * k] = cos(a); w[6 * j + 2 * k + 1] = sin(a); } return w; });
	}
	load(fromRe, fromIm, re, im) { const { turn, n } = this; for (let i = 0; i < n; i++) { const k = turn[i]; re[i] = fromRe[k]; im[i] = fromIm[k]; } }
	step(k2, re, im) {
		const { n } = this, s = k2 >> 1, second = k2 & 1, h = 4 ** s, w = this.w[s], one = 4 * h === n, from = one ? 0 : second * n / 2, to = one || second ? n : n / 2, j0 = one && second ? h / 2 : 0, j1 = one && !second ? h / 2 : h; // each pass in two halves
		if (h === 1) { for (let i = from; i < to; i += 4) { const ar = re[i], ai = im[i], br = re[i + 1], bi = im[i + 1], cr = re[i + 2], ci = im[i + 2], dr = re[i + 3], di = im[i + 3], pr = ar + br, pi = ai + bi, qr = ar - br, qi = ai - bi, sr = cr + dr, si = ci + di, tr = ci - di, ti = dr - cr; re[i] = pr + sr; im[i] = pi + si; re[i + 2] = pr - sr; im[i + 2] = pi - si; re[i + 1] = qr + tr; im[i + 1] = qi + ti; re[i + 3] = qr - tr; im[i + 3] = qi - ti; } return; }
		this.part(re, im, w, h, from, to, j0, j1);
	}
	/** All steps at once: the same sums in the same order, each pass whole. */
	all(re, im) {
		const { n } = this; for (let i = 0; i + 3 < n; i += 4) { const ar = re[i], ai = im[i], br = re[i + 1], bi = im[i + 1], cr = re[i + 2], ci = im[i + 2], dr = re[i + 3], di = im[i + 3], pr = ar + br, pi = ai + bi, qr = ar - br, qi = ai - bi, sr = cr + dr, si = ci + di, tr = ci - di, ti = dr - cr; re[i] = pr + sr; im[i] = pi + si; re[i + 2] = pr - sr; im[i + 2] = pi - si; re[i + 1] = qr + tr; im[i + 1] = qi + ti; re[i + 3] = qr - tr; im[i + 3] = qi - ti; }
		for (let s = 1, h = 4; s < this.w.length; s++, h *= 4) this.part(re, im, this.w[s], h, 0, n, 0, h);
	}
	/** The groups from `from` to `to`, in each the places from j0 to j1. */
	part(re, im, w, h, from, to, j0, j1) {
		for (let i = from; i < to; i += 4 * h) for (let k = i + j0, end = i + j1, b = k + h, c = b + h, d = c + h, t = 6 * j0; k < end; k++, b++, c++, d++, t += 6) {
			const xr = re[b], xi = im[b], yr = re[c], yi = im[c], zr = re[d], zi = im[d], ar = re[k], ai = im[k], w0 = w[t], w1 = w[t + 1], w2 = w[t + 2], w3 = w[t + 3], w4 = w[t + 4], w5 = w[t + 5];
			const br = xr * w0 - xi * w1, bi = xr * w1 + xi * w0, cr = yr * w2 - yi * w3, ci = yr * w3 + yi * w2, dr = zr * w4 - zi * w5, di = zr * w5 + zi * w4;
			const pr = ar + br, pi = ai + bi, qr = ar - br, qi = ai - bi, sr = cr + dr, si = ci + di, tr = ci - di, ti = dr - cr; re[k] = pr + sr; im[k] = pi + si; re[c] = pr - sr; im[c] = pi - si; re[b] = qr + tr; im[b] = qi + ti; re[d] = qr - tr; im[d] = qi - ti;
		}
	}
}

// --- impulse responses -------------------------------------------------------------------------------------------------------------------------------
export const SPACES = LIST.conv.params[0][6];
/**
 * t: seconds until the low, middle and high part are 60 dB down; f: where these parts meet; noise: how much of the energy is in the even tail (1 = as much as in the single echoes); swell: seconds until the tail is full;
 * keep: how much of left stays left (0 = one loudspeaker in the middle); work: how many samples are made in one block while it plays (the dearer, the fewer); level: dB.
 */
const KINDS = [
	{ t: [.46, .4, .24], f: [300, 4000], noise: 1.3, swell: .006, keep: .5, work: 2048, level: -3 },
	{ t: [2.5, 2.1, 1], f: [350, 4500], noise: 5, swell: .045, keep: .5, work: 2048, level: -3 },
	{ t: [4, 3.2, 1], f: [300, 2400], noise: 2.2, swell: .12, keep: .4, work: 2048, level: -3 },
	{ t: [1.5, 1.2, .5], f: [500, 4000], noise: .05, swell: .01, keep: .25, work: 1024, level: -6 },
	{ t: [2, 1.8, 1], f: [420, 6000], noise: 6, swell: .002, keep: .6, work: 1024, level: -4 },
	{ t: [2.2, 2, 1.2], f: [400, 4000], noise: .02, swell: .01, keep: .3, work: 512, level: -4 },
	{ t: [1.2, 1.1, .6], f: [300, 3000], noise: .12, swell: .06, keep: .5, work: 2048, level: -3 },
	{ t: [.1, .08, .04], f: [500, 3000], noise: .06, swell: .001, keep: .6, work: 2048, level: -2 },
	{ t: [.02, .02, .02], f: [500, 3000], noise: 0, swell: .001, keep: 0, work: 2048, level: -2 },
	{ t: [.05, .045, .03], f: [500, 3000], noise: .03, swell: .001, keep: 0, work: 2048, level: -2 }
];
const big = (size) => 2 ** ((size - 50) / 45), BOX = [[4.3, 3.2, 2.6], [31, 21, 13]], T_MOST = 10;
/** In how many seconds the middle of a space is 60 dB down. Larger ones sound longer. */
export const decayOf = (space, size, decay) => min(T_MOST, KINDS[space].t[1] * sqrt(big(size)) * decay / 100);
/** How many samples long its impulse response is: until 80 dB down. */
export const framesOf = (space, size, decay) => { const { t } = KINDS[space], own = space === 6 ? .75 * big(size) * RATE : 0; return max(1024, ceil(min(T_MOST * RATE * 1.34, decayOf(space, size, decay) * (.5 + .5 * t[0] / t[1]) * 1.34 * RATE + own))); };
/** In how many blocks that is made while another one plays. */
export const blocksOf = (space, size, decay) => ceil(framesOf(space, size, decay) / 2048) * 2048 / KINDS[space].work;
const TAPS = 420, MODES = 96, CUTS = 8;
/** Loudness is measured as of pink noise, which most sounds are nearer to than to white. */
class Pink { constructor() { this.a = this.b = this.c = 0; } next(x) { this.a = .99765 * this.a + .099046 * x; this.b = .963 * this.b + .2965164 * x; this.c = .57 * this.c + 1.0526913 * x; return this.a + this.b + this.c + .1848 * x; } }
const PINK = (() => { const p = new Pink(); let s = 0; for (let i = 0; i < 20000; i++) s += p.next(i ? 0 : 1) ** 2; return s; })();

/** Makes an impulse response piece by piece, the same however long the pieces are: `start`, then `fill` until `frames` are made, then `gain` is how loud it has to be played. Nothing is allocated after it was made. */
export class Impulse {
	constructor() { this.tap = new Float64Array(TAPS * 4); this.mode = new Float64Array(MODES * 8); this.cut = new Float64Array(CUTS * 10); this.pink = [new Pink(), new Pink()]; this.env = new Float64Array(3); this.fall = new Float64Array(3); this.rise = new Float64Array(3); this.up = new Float64Array(3); this.low = new Float64Array(8); this.wire = new Float64Array(4); }
	rand() { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s; return (s >>> 0) / 2 ** 32; }
	/** One echo: at t seconds, this loud on each side, smeared over `soft` samples (the softer, the darker). */
	echo(t, l, r, soft) { const at = t * RATE; if (this.taps >= TAPS || at + soft + 2 >= this.frames) return; const k = 4 * this.taps++, a = this.tap; a[k] = at; a[k + 1] = l; a[k + 2] = r; a[k + 3] = soft; this.power += (l * l + r * r) / 2 * (soft < 1 ? 1 : .75 / soft); }
	/** One tone that dies away: amplitude on each side, and where in its swing each side begins. */
	tone(f, t, l, r, turn) { if (this.modes >= MODES || f > 20000) return; const k = 8 * this.modes++, a = this.mode, e = exp(-6.9078 / (t * RATE)), w = 2 * PI * f / RATE; a[k] = e * cos(w); a[k + 1] = e * sin(w); a[k + 2] = 0; a[k + 3] = 1; a[k + 4] = l; a[k + 5] = r * cos(turn); a[k + 6] = r * sin(turn); a[k + 7] = ceil(12.7 / -log(e)); }
	/** A filter all of it goes through: "pass", "cut" or a bell of `db`. */
	filter(kind, f, q, db = 0) { const k = 10 * this.cuts++, a = this.cut, A = 10 ** (db / 40), g = tan(PI * f / RATE), d = kind === "bell" ? 1 / (q * A) : 1 / q; a[k] = 1 / (1 + g * (g + d)); a[k + 1] = g * a[k]; a[k + 2] = g * a[k + 1]; a[k + 3] = kind === "pass" ? 0 : 1; a[k + 4] = kind === "pass" ? 0 : kind === "cut" ? -d : d * (A * A - 1); a[k + 5] = kind === "pass" ? 1 : kind === "cut" ? -1 : 0; for (let i = 6; i < 10; i++) a[k + i] = 0; }
	start(space, size, decay, variation) {
		const o = KINDS[space], k = big(size), T = decayOf(space, size, decay), by = T / o.t[1]; this.space = space; this.keep = o.keep; this.work = o.work; this.level = 10 ** (o.level / 20); this.T = T; this.frames = framesOf(space, size, decay); this.at = 0; this.taps = this.modes = this.cuts = 0; this.power = 0; this.energy = 0; this.low.fill(0); for (const p of this.pink) p.a = p.b = p.c = 0;
		this.seed = Math.imul(variation * 64 + space + 1, 0x9e3779b1) | 1; for (let i = 0; i < 8; i++) this.rand(); this.wires = 0;
		if (space < 3 || space === 6) this.filter("cut", 45, .7); // echoes of one sign would add up to a push of the loudspeaker
		if (space < 2) this.box(BOX[space], k, space ? .84 : .78, space ? .13 : .045, max(0, 3 / T - 3 / decayOf(space, size, 100)));
		else if (space === 2) for (let i = 0, t = .018; i < 46; i++) { t += (.004 + .03 * this.rand() ** 2) * (i < 12 ? 1.6 : 1); const g = .9 * 10 ** (-3 * t * k / T) / (1 + t * 5) * (.35 + .65 * this.rand()), p = this.rand(); this.echo(t * k, g * sqrt(1 - p), g * sqrt(p), 1.5 + 30 * t); }
		else if (space === 3) { const f = 343 / (2 * 1.9 * k); for (let n = 1; n <= 72; n++) { const hz = f * n * (1 + 2e-5 * n * n); if (hz > 9000) break; const a = 1 / (1 + hz / 2600); this.tone(hz, T * 1.25 / (1 + hz / 1700), a * cos(n * .31), (n & 1 ? -1 : 1) * a * cos(n * .47), .15 * n); } for (const [x, a] of [[1, .5], [2.756, .7], [5.404, .6], [8.933, .4]]) this.tone(412 / k * x * (1 + .03 * this.rand()), T * .7, a, a * .8, 2 * PI * this.rand()); this.power = 20; }
		else if (space === 4) { for (let m = 1; m < 9; m++) for (let n = 1; n < 9; n++) { const hz = 21 * (m * m + n * n * .53 + .07 * this.rand()) / k; if (hz < 70 || hz > 1500) continue; const a = .16 * (.4 + .6 * this.rand()); this.tone(hz, T * 1.1 / (1 + hz / 4000), a, a * (this.rand() < .5 ? -1 : 1), PI * this.rand()); } this.echo(0, 1, .8, .5); this.echo(.0021 * k, -.5, .8, 1); this.echo(.0037 * k, .7, -.6, 1.5); this.power = 2500; }
		else if (space === 5) { this.wires = 2; this.wire[0] = .0413 * k ** .5; this.wire[1] = .0367 * k ** .5; this.wire[2] = 4300; this.wire[3] = 4900; this.power = .02 * RATE; this.filter("cut", 90, .7); }
		else if (space === 6) for (const [t, g, pan] of [[.085, .8, .25], [.148, 1, .8], [.236, .62, .35], [.345, .5, .7], [.51, .36, .45]]) { const at = t * k * (.94 + .12 * this.rand()), far = 10 ** (-3 * at / T); for (let i = 0; i < 16; i++) { const d = i ? .016 * k ** .5 * this.rand() ** 1.5 : 0, a = g * far * (i ? .55 * (.3 + .7 * this.rand()) * exp(-d * 90) : 1), p = min(1, max(0, pan + .5 * (this.rand() - .5))); this.echo(at + d, a * sqrt(1 - p), a * sqrt(p), 1.5 + 16 * t + (i ? 2 : 0)); } }
		else if (space === 7) { this.echo(0, 1, 1, .5); for (const [t, g] of [[.00042, .62], [.00071, -.5], [.00113, .48], [.0016, .36], [.0023, -.3], [.0031, .22]]) { const j = .94 + .12 * this.rand(); this.echo(t * k, g, g * j, 1.5); this.echo(t * k * 1.13 * j, g * .5, -g * .4, 2); } for (const [f, a] of [[310, .02], [720, .035], [1180, .03], [2050, .025]]) this.tone(f / k ** .6, T * 900 / (900 + f), a, a * .9, .4 * this.rand()); this.filter("bell", 560 / k ** .6, 1.6, 6); this.filter("pass", 3600, .9); this.filter("cut", 110, .7); }
		else if (space === 8) { this.echo(0, 1, 1, .5); this.echo(.00033 * k, .35, .35, 1); this.echo(.0009 * k, -.2, -.2, 1); const s = k ** -.4; this.filter("cut", 420 * s, .54); this.filter("cut", 420 * s, 1.3); this.filter("bell", 980 * s, 2, 4); this.filter("bell", 2350 * s, 3.5, 8); this.filter("bell", 1500 * s, 3, -4); this.filter("pass", 3500, .54); this.filter("pass", 3500, 1.3); }
		else { this.echo(0, 1, 1, .5); for (const [t, g] of [[.0006, .3], [.0013, -.28], [.0022, .2], [.0038, .14]]) this.echo(t * k, g, g, 2); const s = k ** -.5; for (const [f, a] of [[240, .008], [510, .01], [860, .01]]) this.tone(f * s, T, a, a, 0); this.filter("cut", 190 * s, 1.1); this.filter("bell", 420 * s, 2, 4); this.filter("bell", 1900, 1.2, 5); this.filter("pass", 5200, .8); this.filter("pass", 7500, .6); }
		this.sum = 0; for (let i = 0; i < 3; i++) { this.fall[i] = exp(-6.9078 / (o.t[i] * by * RATE)); this.up[i] = exp(-1 / (o.swell * k * RATE * [1.3, 1, .7][i])); this.rise[i] = 1; } const a = sqrt(o.noise * max(1e-9, this.power) * 13.8 / (T * RATE) * 3); this.env.fill(a);
		this.a1 = 1 - exp(-2 * PI * o.f[0] / RATE); this.a2 = 1 - exp(-2 * PI * 1.5 * o.f[1] / RATE); this.sink = 2 ** (-2 / (T * RATE)); /* the air takes more of the top the longer it rings: this border sinks by two octaves until it is 60 dB down */ this.noisy = o.noise > 0; this.hiss = Math.imul(variation * 64 + space + 7, 0x85ebca6b) | 1; for (let i = 0; i < 8; i++) { let s = this.hiss; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.hiss = s; } this.fade = floor(this.frames * .88);
	}
	/** The echoes of a box with walls that give back `wall` of what hits them, up to `until` seconds and `sooner` times 20 dB quieter for each second: a mirror image of the sound behind each wall, and of each image again. */
	box([X, Y, Z], k, wall, until, sooner) {
		const j = () => .1 * (this.rand() - .5), sx = X * (.31 + j()), sy = Y * (.64 + j()), sz = Z * (.47 + j()), ex = X * (.57 + j()), ey = Y * (.36 + j()), ez = Z * (.44 + j()), near = Math.hypot(sx - ex, sy - ey, sz - ez), image = (n, L, s) => n & 1 ? (n + 1) * L - s : n * L + s;
		for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) for (let c = -2; c <= 2; c++) { const o = abs(a) + abs(b) + abs(c); if (o === 0 || o > 5) continue; const x = image(a, X, sx) - ex, y = image(b, Y, sy) - ey, z = image(c, Z, sz) - ez, l = Math.hypot(x + .1, y, z), r = Math.hypot(x - .1, y, z), t = (min(l, r) - near) / 343; if (t > until) continue; const g = wall ** o * near / l * 10 ** (-sooner * t * k), p = x / l, late = (l - r) / 343; this.echo(t * k + max(0, late), g * sqrt(.5 - .4 * p), 0, .7 + 1.1 * o); this.echo(t * k + max(0, -late), 0, g * sqrt(.5 + .4 * p), .7 + 1.1 * o); }
	}
	/** The next n samples. */
	fill(l, r, n) {
		const { at, tap, mode, cut, low, env, fall, rise, up, frames } = this; for (let i = 0; i < n; i++) l[i] = r[i] = 0;
		for (let k = 0; k < 4 * this.taps; k += 4) {
			const c = tap[k] - at, L = tap[k + 1], R = tap[k + 2], w = tap[k + 3]; if (w < 1) { const a = floor(c), u = c - a; if (a >= 0 && a < n) { l[a] += L * (1 - u); r[a] += R * (1 - u); } if (a + 1 >= 0 && a + 1 < n) { l[a + 1] += L * u; r[a + 1] += R * u; } continue; }
			for (let i = max(0, ceil(c)), e = min(n - 1, floor(c + 2 * w)); i <= e; i++) { const v = (1 - cos(PI * (i - c) / w)) / (2 * w); l[i] += L * v; r[i] += R * v; }
		}
		for (let k = 0; k < 8 * this.modes; k += 8) { const c = mode[k], s = mode[k + 1], a = mode[k + 4], b = mode[k + 5], d = mode[k + 6]; const end = min(n, mode[k + 7] - at); if (end <= 0) continue; let x = mode[k + 2], y = mode[k + 3]; for (let i = 0; i < end; i++) { const u = x * c - y * s; y = x * s + y * c; x = u; l[i] += a * x; r[i] += b * x + d * y; } mode[k + 2] = x; mode[k + 3] = y; }
		if (this.wires) for (let c = 0; c < 2; c++) this.spring(c ? r : l, n, this.wire[c], this.wire[2 + c]);
		if (this.noisy) {
			let s = this.hiss, a = low[0], b = low[1], c = low[2], d = low[3], b1 = low[4], b2 = low[5], d1 = low[6], d2 = low[7], e0 = env[0], e1 = env[1], e2 = env[2], r0 = rise[0], r1 = rise[1], r2 = rise[2]; let { a2 } = this; const { a1, sink } = this, f0 = fall[0], f1 = fall[1], f2 = fall[2], u0 = up[0], u1 = up[1], u2 = up[2];
			for (let i = 0; i < n; i++) {
				s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const x = s / 2 ** 31; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const y = s / 2 ** 31; a += a1 * (x - a); a2 *= sink; b1 += a2 * (x - b1); b2 += a2 * (b1 - b2); b += a2 * (b2 - b); c += a1 * (y - c); d1 += a2 * (y - d1); d2 += a2 * (d1 - d2); d += a2 * (d2 - d); e0 *= f0; e1 *= f1; e2 *= f2; r0 *= u0; r1 *= u1; r2 *= u2;
				const p = e0 * (1 - r0), q = e1 * (1 - r1), z = e2 * (1 - r2); l[i] += p * a + q * (b - a) + z * (x - b); r[i] += p * c + q * (d - c) + z * (y - d);
			}
			this.hiss = s; this.a2 = a2; low[0] = a; low[1] = b; low[2] = c; low[3] = d; low[4] = b1; low[5] = b2; low[6] = d1; low[7] = d2; env[0] = e0; env[1] = e1; env[2] = e2; rise[0] = r0; rise[1] = r1; rise[2] = r2;
		}
		for (let k = 0; k < 10 * this.cuts; k += 10) { const a1 = cut[k], a2 = cut[k + 1], a3 = cut[k + 2], m0 = cut[k + 3], m1 = cut[k + 4], m2 = cut[k + 5]; for (let c = 0; c < 2; c++) { const x = c ? r : l, g = k + 6 + 2 * c; let p = cut[g], q = cut[g + 1]; for (let i = 0; i < n; i++) { const v = x[i], w = v - q, a = a1 * p + a2 * w, b = q + a2 * p + a3 * w; p = 2 * a - p; q = 2 * b - q; x[i] = m0 * v + m1 * a + m2 * b; } cut[g] = p; cut[g + 1] = q; } }
		const long = frames - this.fade, [P, Q] = this.pink; let sum = this.energy; for (let i = 0; i < n; i++) { const t = at + i; if (t >= frames) l[i] = r[i] = 0; else if (t > this.fade) { const g = (1 + cos(PI * (t - this.fade) / long)) / 2; l[i] *= g; r[i] *= g; } const x = P.next(l[i]), y = Q.next(r[i]); sum += x * x + y * y; } this.energy = sum; this.at += n;
	}
	/** A coil spring: what goes in comes back every `T` seconds, each time more of a falling chirp, for low tones run ahead of high ones. Above `top` nothing gets through. */
	spring(x, n, T, top) {
		const STEP = 16, t0 = this.at / RATE, t1 = (this.at + n) / RATE, W = 2 * PI * top;
		for (let k = max(1, ceil(t0 / (1.75 * T) - 1)); k * T < t1; k++) {
			const D = k * T, end = 1.7 * D, loud = 10 ** (-3 * D / this.T) * (k & 1 ? 1 : -1) / k ** .25; if (t0 > end || loud * loud < 1e-9) continue; const turn = (t) => t <= D ? 0 : W * (sqrt(t * t - D * D) - D * acos(D / t)), how = (t) => { if (t <= D || t >= end) return 0; const u = D / t, f = sqrt(1 - u * u), v = (end - t) / (end - D); return loud * min(.35, sqrt(u * u / (t * max(.02, f))) * .09) * min(1, (t - D) / .0006) * min(1, 4 * v) * f ** .5; };
			for (let i = max(0, floor(D * RATE / STEP) * STEP - this.at); i < n; i += STEP) { const ta = (this.at + i) / RATE, tb = ta + STEP / RATE; if (ta > end) break; const pa = turn(ta), step = (turn(tb) - pa) / STEP, c = cos(step), s = sin(step), a0 = how(ta), da = (how(tb) - a0) / STEP; let p = cos(pa), q = sin(pa), a = a0; for (let m = 0; m < STEP; m++) { x[i + m] += a * p; const u = p * c - q * s; q = p * s + q * c; p = u; a += da; } }
		}
	}
	/** How much louder it has to be played, known when all of it is made. */
	get gain() { return this.energy > 0 ? this.level / sqrt(this.energy / 2 / PINK) : 0; }
}
/** A whole impulse response as it is heard: { channels: [left, right], keep }. */
export function impulse(space, size = 50, decay = 100, variation = 1) { const m = new Impulse(); m.start(space, size, decay, variation); const n = ceil(m.frames / 2048) * 2048, L = new Float64Array(n), R = new Float64Array(n); for (let i = 0; i < n; i += 2048) m.fill(L.subarray(i, i + 2048), R.subarray(i, i + 2048), 2048); const g = m.gain; for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; } return { channels: [L.subarray(0, m.frames), R.subarray(0, m.frames)], keep: m.keep }; }

// --- for whole sounds --------------------------------------------------------------------------------------------------------------------------------
/** Two sounds convolved with two others at once (left with left, right with right): a.length + h.length - 1 samples. */
export function convolve([a, b], [h, k]) {
	const M = h.length > 30000 || a.length > 30000 ? 1 << 18 : 1 << 16, step = M / 2, F = new Fourier(M), A = () => new Float64Array(M), n = a.length + h.length - 1, out = [new Float64Array(n), new Float64Array(n)], re = A(), im = A(), x = A(), y = A(), parts = [];
	const spread = (p, q, at) => { x.fill(0); y.fill(0); for (let i = 0; i < step && at + i < p.length; i++) { x[i] = p[at + i]; y[i] = q[at + i]; } F.load(x, y, re, im); F.all(re, im); };
	for (let j = 0; j < h.length; j += step) { spread(h, k, j); parts.push([j, re.slice(), im.slice()]); }
	for (let i = 0; i < a.length; i += step) {
		spread(a, b, i); for (const [j, hr, hi] of parts) {
			for (let p = 0; p <= M / 2; p++) { const q = M - p & M - 1, lr = (re[p] + re[q]) / 2, li = (im[p] - im[q]) / 2, rr = (im[p] + im[q]) / 2, ri = (re[q] - re[p]) / 2, gr = (hr[p] + hr[q]) / 2, gi = (hi[p] - hi[q]) / 2, kr = (hi[p] + hi[q]) / 2, ki = (hr[q] - hr[p]) / 2, ur = lr * gr - li * gi, ui = lr * gi + li * gr, vr = rr * kr - ri * ki, vi = rr * ki + ri * kr; x[p] = ur - vi; y[p] = ui + vr; x[q] = ur + vi; y[q] = vr - ui; }
			const br = A(), bi = A(); F.load(y, x, bi, br); F.all(bi, br); for (let p = 0, o = i + j; p < M && o < n; p++, o++) { out[0][o] += br[p] / M; out[1][o] += bi[p] / M; }
		}
	}
	return out;
}
/** What a reverse reverb can be set to: [least, most, first]. `space` is a name from SPACES; `keep` adds the sound itself after its lead. */
export const REVERSE = { decay: [.3, 10, 2], size: [0, 100, 50], low: [20, 2000, 120], high: [500, 20000, 9000], level: [-36, 12, 0], rise: [.25, 4, 1], variation: [1, 99, 1] };
const reverseOptions = (o = {}) => ({ ...Object.fromEntries(Object.entries(REVERSE).map(([k, [a, b, first]]) => [k, within(o?.[k], a, b, first)])), space: max(0, SPACES.indexOf(o?.space ?? "Hall")), keep: o?.keep === true });
const RINGS = 9600;
/** How many samples a reverse reverb leads in: the sound's first sample lies there. So the hit at sample h of the sound is at `reverseLead(options) + h` of the result. */
export const reverseLead = (options) => { const o = reverseOptions(options); return ceil(o.decay * 1.2 * RATE); };
/**
 * A reverb that swells up into the sound: the sound backwards through a space, and that backwards again. Pure; for whole sounds at 48,000 a second, one or two channels, given and returned as Float32Array. The result is always stereo.
 * The result is `reverseLead(options)` samples longer than the sound and, without `keep`, silent from the sound's loudest place on (4 ms fade), so the hit itself comes in clean.
 */
export function reverseReverb(channels, options) {
	const o = reverseOptions(options), lead = reverseLead(options), [X, Y = X] = channels, n = X?.length ?? 0, out = [new Float32Array(lead + n), new Float32Array(lead + n)]; if (n === 0) return out;
	const own = decayOf(o.space, o.size, 100), { channels: [h, k], keep } = impulse(o.space, o.size, 100 * o.decay / own, round(o.variation)), m = n + RINGS, a = new Float64Array(m), b = new Float64Array(m), s = (1 + keep) / 2, c = 1 - s; let peak = 0, hit = 0;
	for (let i = 0; i < n; i++) { const x = within(X[i], -1e6, 1e6, 0), y = within(Y[i], -1e6, 1e6, 0), loud = max(abs(x), abs(y)); if (loud > peak) { peak = loud; hit = i; } a[n - 1 - i] = s * x + c * y; b[n - 1 - i] = s * y + c * x; } if (peak === 0) return out;
	// low and high cut: 12 dB an octave, run over the sound turned round and on until they have rung out
	for (const [kind, f] of [["cut", o.low], ["pass", o.high]]) { const g = tan(PI * f / RATE), d = Math.SQRT2, a1 = 1 / (1 + g * (g + d)), a2 = g * a1, a3 = g * a2; for (const x of [a, b]) { let p = 0, q = 0; for (let i = 0; i < m; i++) { const v = x[i], w = v - q, u = a1 * p + a2 * w, z = q + a2 * p + a3 * w; p = 2 * u - p; q = 2 * z - q; x[i] = kind === "cut" ? v - d * u - z : z; } } }
	const wet = convolve([a, b], [h, k]), g = 10 ** (o.level / 20), stop = lead + hit, fade = 192;
	for (let c = 0; c < 2; c++) { const w = wet[c], z = out[c], x = c ? Y : X; for (let i = 0; i < lead + n; i++) { const at = lead + n - 1 - i, u = i / stop, e = i >= stop ? 0 : (u < .08 ? (1 - cos(PI * u / .08)) / 2 : 1) * (stop - i < fade ? (1 - cos(PI * (stop - i) / fade)) / 2 : 1) * u ** (o.rise - 1); z[i] = (at < w.length ? w[at] * g * e : 0) + (o.keep && i >= lead ? within(x[i - lead], -1e6, 1e6, 0) : 0); } }
	return out;
}
