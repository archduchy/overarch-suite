// Time and frequency for spectral repair (docs/180-repair.md): a real Fourier transform, the two windows, and one way through a sound in which only the change is worked out and added. So what
// no changed frame touches keeps every bit. Plain sums in doubles, no clock, no chance: the same input gives the same output.
const { PI, cos, sin, sqrt, ceil, min, max, log2 } = Math;

/** A transform of `n` real samples (a power of two): forward(x, re, im) gives n / 2 + 1 bins, back(re, im, x) the samples again. */
export class Fourier {
	constructor(n) {
		if (!(n >= 16) || !Number.isInteger(log2(n))) throw new Error(`a transform of ${n} samples is not possible`);
		const h = n >> 1, bits = log2(h); this.n = n; this.h = h; this.a = new Float64Array(h); this.b = new Float64Array(h); this.turn = new Uint32Array(h); this.c = new Float64Array(h); this.s = new Float64Array(h); this.C = new Float64Array(h + 1); this.S = new Float64Array(h + 1);
		for (let i = 0; i < h; i++) { let r = 0; for (let k = 0; k < bits; k++) r |= (i >> k & 1) << bits - 1 - k; this.turn[i] = r; }
		// the turns of each step one after another, so they are read in order
		for (let w = 1, at = 0; w < h; at += w, w *= 2) for (let i = 0; i < w; i++) { this.c[at + i] = cos(PI * i / w); this.s[at + i] = -sin(PI * i / w); }
		for (let k = 0; k <= h; k++) { this.C[k] = cos(2 * PI * k / n); this.S[k] = sin(2 * PI * k / n); }
	}
	/** In place, over a and b, which are filled in turned order already. */
	go() {
		const { a, b, c, s, h } = this;
		for (let i = 0; i < h; i += 2) { const x = a[i + 1], y = b[i + 1]; a[i + 1] = a[i] - x; b[i + 1] = b[i] - y; a[i] += x; b[i] += y; }
		for (let w = 2, at = 1; w < h; at += w, w *= 2) for (let k = 0; k < h; k += 2 * w) for (let i = 0, p = k, q = k + w; i < w; i++, p++, q++) { const C = c[at + i], S = s[at + i], x = a[q] * C - b[q] * S, y = a[q] * S + b[q] * C; a[q] = a[p] - x; b[q] = b[p] - y; a[p] += x; b[p] += y; }
	}
	forward(x, re, im) {
		const { a, b, turn, h, C, S } = this; for (let i = 0; i < h; i++) { const j = turn[i]; a[j] = x[2 * i]; b[j] = x[2 * i + 1]; } this.go();
		re[0] = a[0] + b[0]; im[0] = 0; re[h] = a[0] - b[0]; im[h] = 0;
		for (let k = 1, j = h - 1; k < h; k++, j--) { const ar = (a[k] + a[j]) / 2, ai = (b[k] - b[j]) / 2, br = (b[k] + b[j]) / 2, bi = (a[j] - a[k]) / 2; re[k] = ar + br * C[k] + bi * S[k]; im[k] = ai + bi * C[k] - br * S[k]; }
	}
	back(re, im, x) {
		const { a, b, turn, h, C, S } = this, g = 1 / h;
		for (let k = 0, j = h; k < h; k++, j--) { const ar = (re[k] + re[j]) / 2, ai = (im[k] - im[j]) / 2, dr = (re[k] - re[j]) / 2, di = (im[k] + im[j]) / 2, br = dr * C[k] - di * S[k], bi = di * C[k] + dr * S[k], t = turn[k]; a[t] = ar - bi; b[t] = -(ai + br); }
		this.go(); for (let i = 0; i < h; i++) { x[2 * i] = a[i] * g; x[2 * i + 1] = -b[i] * g; }
	}
}
const made = new Map();
/** One transform for each length, kept: nothing in it lasts from one call to the next. */
export const fourier = (n) => { let f = made.get(n); if (!f) made.set(n, f = new Fourier(n)); return f; };

/** "sharp": four cosines with side lobes 83 dB down that fall by 30 dB an octave, for areas: what lies beside one stays out of it. "plain": the root of a raised cosine, half the work and finer in frequency, for a whole sound.
 *  Each is used twice, going in and coming out. `per`: frames in a window. Over them the squares add up to the same for every sample, exactly: that is why the way back is perfect. */
export const WINDOWS = { sharp: { per: 8, shape: [.338946, .481973, .161054, .018027], wide: 12 }, plain: { per: 4, shape: null, wide: 6 } };
const windows = new Map();
export function windowOf(kind, n) {
	const key = `${kind} ${n}`; let w = windows.get(key); if (w) return w; const { per, shape } = WINDOWS[kind], v = new Float64Array(n); let sum = 0, all = 0;
	for (let i = 0; i < n; i++) { const u = 2 * PI * i / n; v[i] = shape ? shape[0] - shape[1] * cos(u) + shape[2] * cos(2 * u) - shape[3] * cos(3 * u) : sqrt(.5 - .5 * cos(u)); sum += v[i]; all += v[i] * v[i]; }
	windows.set(key, w = { v, sum, power: all, over: all / (n / per), hop: n / per, wide: WINDOWS[kind].wide }); return w;
}

/** The frames of a sound: frame m has its middle on sample m * hop. take(m) fills re and im of every channel. Outside the sound it is silent. */
export class Frames {
	constructor(channels, kind, size) {
		const w = windowOf(kind, size); Object.assign(this, { channels, size, w, hop: w.hop, bins: size / 2 + 1, n: channels[0].length, fft: fourier(size), x: new Float64Array(size) }); this.first = -size / 2 / w.hop + 1; this.last = ceil((this.n + size / 2) / w.hop) - 1;
	}
	room() { return this.channels.map(() => ({ re: new Float64Array(this.bins), im: new Float64Array(this.bins) })); }
	take(m, into) {
		const { channels, size, x, w: { v }, n, fft } = this, from = m * this.hop - size / 2;
		for (let c = 0; c < channels.length; c++) { const y = channels[c]; if (from >= 0 && from + size <= n) for (let i = 0; i < size; i++) x[i] = y[from + i] * v[i]; else for (let i = 0; i < size; i++) { const j = from + i; x[i] = j >= 0 && j < n ? y[j] * v[i] : 0; } fft.forward(x, into[c].re, into[c].im); } return into;
	}
}
/** Adds frames up to sound again: add(m, specs), then take() gives { from, to, channels } with what was added, in doubles. Memory only for the stretch [from, to). */
export class Sum {
	constructor(frames, a, b) {
		const { size, hop, n } = frames; this.f = frames; this.from = max(0, a * hop - size / 2); this.to = max(this.from, min(n, b * hop + size / 2)); this.out = frames.channels.map(() => new Float64Array(this.to - this.from)); this.x = new Float64Array(size);
	}
	add(m, specs) {
		const { f: { size, hop, fft, w: { v, over } }, x, from, to } = this, at = m * hop - size / 2, a = max(0, from - at), b = min(size, to - at);
		for (let c = 0; c < specs.length; c++) { const o = this.out[c]; fft.back(specs[c].re, specs[c].im, x); for (let i = a, j = at + a - from; i < b; i++, j++) o[j] += x[i] * v[i] / over; }
	}
}
/** In and out again with nothing changed, for the proof. */
export function rebuilt(channels, kind, size) { const f = new Frames(channels, kind, size), s = new Sum(f, f.first, f.last), r = f.room(); for (let m = f.first; m <= f.last; m++) s.add(m, f.take(m, r)); return s.out; }
/** The nearest bin of a frequency, as a number that need not be whole. */
export const binOf = (hz, size) => hz * size / 48000;
export const hzOf = (bin, size) => bin * 48000 / size;
