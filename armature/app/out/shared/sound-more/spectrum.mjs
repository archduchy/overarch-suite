// What a sound is made of: how much of it lies where between deep and high, evened out over parts of an octave; how its two sides go together; and how it differs from another sound. Pure; 48,000 samples a second.
import { SHELF, PASS } from "./loudness.mjs";
const RATE = 48000, LOG = 10 / Math.LN10;
export const SIZE = 8192, LOW = 20, HIGH = 20000, POINTS = 240, NOTHING = -180;
/** The places of a curve: evenly spread over the octaves. */
export const hzAt = (i, n = POINTS) => LOW * (HIGH / LOW) ** (i / (n - 1)), placeOf = (hz, n = POINTS) => Math.log(hz / LOW) / Math.log(HIGH / LOW) * (n - 1);
export const SMOOTH = { 0: "Fine", 12: "1/12 Octave", 6: "1/6 Octave", 3: "1/3 Octave", 1: "1 Octave" };
export const BANDS = [["sub", "Sub", 20, 60], ["bass", "Bass", 60, 250], ["lowMids", "Low Mids", 250, 500], ["mids", "Mids", 500, 2000], ["highMids", "High Mids", 2000, 6000], ["highs", "Highs", 6000, 20000]];
const dbOf = (e) => e > 1e-18 ? LOG * Math.log(e) : NOTHING;

/** A Fourier transform in place, for a size that is a power of two. */
export class Fourier {
	constructor(n) {
		this.n = n; this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2); for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = -Math.sin(2 * Math.PI * i / n); }
		this.swap = new Uint32Array(n); const bits = Math.log2(n); for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i >> b & 1) r |= 1 << bits - 1 - b; this.swap[i] = r; }
	}
	run(re, im) {
		const { n, cos, sin, swap } = this; for (let i = 0; i < n; i++) { const j = swap[i]; if (j > i) { const a = re[i], b = im[i]; re[i] = re[j]; im[i] = im[j]; re[j] = a; im[j] = b; } }
		for (let half = 1; half < n; half *= 2) { const step = n / (2 * half); for (let a = 0; a < n; a += 2 * half) for (let k = 0, w = 0; k < half; k++, w += step) { const p = a + k, q = p + half, c = cos[w], s = sin[w], x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c; re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y; } }
	}
}

/** The newest `size` samples, and what they are made of. `power()` gives for each step of RATE / size Hz the energy, so that a tone of full level is 1 (0 dB) at its place. */
export class Spectrum {
	constructor(size = SIZE) {
		Object.assign(this, { size, at: 0, l: new Float32Array(size), r: new Float32Array(size), re: new Float64Array(size), im: new Float64Array(size), out: new Float64Array(size / 2 + 1), four: new Fourier(size), window: new Float64Array(size) });
		let sum = 0; for (let i = 0; i < size; i++) sum += this.window[i] = .5 - .5 * Math.cos(2 * Math.PI * i / size); this.scale = (2 / sum) ** 2;
	}
	reset() { this.l.fill(0); this.r.fill(0); this.at = 0; }
	add(L, R, n = L.length) { const { size, l, r } = this; let { at } = this; for (let i = Math.max(0, n - size); i < n; i++) { l[at] = L[i]; r[at] = R ? R[i] : L[i]; if (++at === size) at = 0; } this.at = at; }
	power() {
		const { size, l, r, re, im, out, window, scale } = this; for (let i = 0, j = this.at; i < size; i++) { re[i] = l[j] * window[i]; im[i] = r[j] * window[i]; if (++j === size) j = 0; } this.four.run(re, im);
		// both sides in one go: left is the even part of the result, right the odd one; the energy of both is the mean of the two mirrored places
		for (let k = 0, end = size / 2; k <= end; k++) { const m = k ? size - k : 0; out[k] = (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) / 4 * scale * (k && k < end ? 1 : .25); } return out;
	}
}

/** Energies as a curve of `to.length` levels in dB, evened out over 1/`octaves` of an octave (0: as fine as it is). `tilt` dB an octave lift the highs, so that what sounds even looks level; it turns round 1,000 Hz. */
export function curveOf(power, { octaves = 6, tilt = 0, to = new Float32Array(POINTS) } = {}) {
	const n = to.length, per = (power.length - 1) * 2 / RATE, last = power.length - 1, wide = octaves ? 2 ** (1 / (2 * octaves)) : (HIGH / LOW) ** (.5 / (n - 1)); let sums = scratch; if (sums.length < power.length + 1) sums = scratch = new Float64Array(power.length + 1);
	for (let i = 0; i <= last; i++) sums[i + 1] = sums[i] + power[i]; const upTo = (x) => { const i = Math.min(last, Math.floor(x)); return sums[i] + (x - i) * power[i]; };
	for (let i = 0; i < n; i++) {
		const hz = hzAt(i, n), mid = hz * per; let a = mid / wide + .5, b = mid * wide + .5, v; if (b - a < 1) { const k = Math.min(last - 1, Math.floor(mid)), f = mid - k; v = power[k] * (1 - f) + power[k + 1] * f; } else if (octaves) v = (upTo(Math.min(b, last + 1)) - upTo(a)) / (b - a); else { v = 0; for (let k = Math.max(0, Math.floor(a)), z = Math.min(last, Math.floor(b)); k <= z; k++) if (power[k] > v) v = power[k]; }
		to[i] = Math.max(NOTHING, dbOf(v) + tilt * Math.log2(hz / 1000));
	} return to;
}
let scratch = new Float64Array(0);

const between = (power, a, b) => { const per = (power.length - 1) * 2 / RATE; let all = 0; for (let k = Math.max(1, Math.ceil(a * per)), z = Math.min(power.length - 1, Math.ceil(b * per) - 1); k <= z; k++) all += power[k]; return all; };
/** How much of the sound lies in each band, in dB against all of it. null when it is silent. */
export function balanceOf(power) { const all = between(power, LOW, HIGH); return all > 1e-18 ? Object.fromEntries(BANDS.map(([id, , a, b]) => [id, dbOf(between(power, a, b) / all)])) : null; }
/** Which part of its energy, 0 to 1, lies under a frequency. */
export const shareUnder = (power, hz) => { const all = between(power, 0, RATE / 2 + 1); return all > 1e-18 ? between(power, 0, hz) / all : 0; };

const square = ([b0, b1, b2, a1, a2], w) => { const c = Math.cos(w), s = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w), x = b0 + b1 * c + b2 * c2, y = b1 * s + b2 * s2, p = 1 + a1 * c + a2 * c2, q = a1 * s + a2 * s2; return (x * x + y * y) / (p * p + q * q); };
/** What the loudspeaker of a phone lets through at a frequency, as energy: steep under 200 Hz, softly less over 12,000 Hz. The page's Small Speaker does the same to what is heard. */
export const PHONE = { low: 200, high: 12000 };
export const phoneAt = (hz) => { const a = (hz / PHONE.low) ** 8, b = (hz / PHONE.high) ** 4; return a / (1 + a) / (1 + b); };
/** How many dB quieter it seems from a phone than from a good loudspeaker. */
export function phoneLoss(power) { const per = (power.length - 1) * 2 / RATE; let all = 0, left = 0; for (let k = 1; k < power.length; k++) { const hz = k / per, w = 2 * Math.PI * hz / RATE, e = power[k] * square(SHELF, w) * square(PASS, w); all += e; left += e * phoneAt(hz); } return all > 1e-18 ? Math.max(0, -dbOf(left / all)) : 0; }

/** How the two sides go together over the last `ms`: 1 the same, 0 nothing in common, -1 against each other. And how many dB are lost when they are added into one. */
export class Sides {
	constructor(ms = 400) { this.keep = Math.exp(-1000 / (ms * RATE)); this.reset(); }
	reset() { this.ll = this.rr = this.lr = 0; }
	add(L, R, n = L.length) { const { keep } = this; let { ll, rr, lr } = this; for (let i = 0; i < n; i++) { const a = L[i], b = R[i]; ll = ll * keep + a * a; rr = rr * keep + b * b; lr = lr * keep + a * b; } this.ll = ll < 1e-20 ? 0 : ll; this.rr = rr < 1e-20 ? 0 : rr; this.lr = Math.abs(lr) < 1e-20 ? 0 : lr; }
	read() { return togetherOf(this.ll, this.rr, this.lr); }
}
const togetherOf = (ll, rr, lr) => { const m = Math.sqrt(ll * rr), all = ll + rr; return { together: m > 1e-14 ? Math.max(-1, Math.min(1, lr / m)) : 0, mono: all > 1e-14 ? Math.min(0, Math.max(NOTHING, dbOf((all + 2 * lr) / (2 * all)))) : 0 }; };

/** A whole sound: { power (the mean of its energies), most (the most at each place), together, mono, seconds }. */
export class Whole {
	constructor(size = SIZE) { this.spec = new Spectrum(size); this.sum = new Float64Array(size / 2 + 1); this.most = new Float64Array(size / 2 + 1); this.hop = size / 2; this.n = this.samples = this.ll = this.rr = this.lr = 0; this.two = false; }
	run(L, R, n = L.length) {
		const two = R && R !== L; if (two) this.two = true; for (let i = 0; i < n; i++) { const a = L[i], b = two ? R[i] : a; this.ll += a * a; this.rr += b * b; this.lr += a * b; }
		for (let i = 0; i < n;) { const m = Math.min(n - i, this.hop - this.n); this.spec.add(L.subarray(i, i + m), two ? R.subarray(i, i + m) : null, m); i += m; this.n += m; if (this.n === this.hop) this.take(); } this.samples += n;
	}
	take() { const p = this.spec.power(), { sum, most } = this; for (let k = 0; k < p.length; k++) { sum[k] += p[k]; if (p[k] > most[k]) most[k] = p[k]; } this.n = 0; }
	/** The mean over the time it lasts: with silence round it every sample is looked at twice, so the edges weigh no more than the middle. */
	end() { const { hop, samples } = this; if (samples) this.run(new Float32Array(this.n ? 2 * hop - this.n : hop), null); this.samples = samples; const power = this.sum.map((v) => v / Math.max(1, samples / hop)); return { power, most: this.most, ...togetherOf(this.ll, this.rr, this.lr), two: this.two, seconds: samples / RATE }; }
}
export function spectrumOf(channels, size) { const w = new Whole(size); w.run(channels[0], channels[1] ?? null); return w.end(); }

/** The mean of several sounds, each as loud as the others, so that a loud one doesn't decide alone. */
export function averageOf(list) { const out = new Float64Array(list[0]?.length ?? SIZE / 2 + 1); let n = 0; for (const p of list) { const all = between(p, LOW, HIGH); if (all <= 1e-18) continue; n++; for (let k = 0; k < out.length; k++) out[k] += p[k] / all; } if (n) for (let k = 0; k < out.length; k++) out[k] /= n; return out; }
/** How `a` differs from `b` when both are as loud: a curve in dB (above 0: more of it than in b), held within 24 dB, and the same for each band. null when one is silent. */
export function compare(a, b, { octaves = 3, points = POINTS } = {}) {
	const x = between(a, LOW, HIGH), y = between(b, LOW, HIGH); if (x <= 1e-18 || y <= 1e-18) return null; const near = (d) => Math.max(-24, Math.min(24, d)), p = curveOf(a, { octaves, to: new Float32Array(points) }), q = curveOf(b, { octaves, to: new Float32Array(points) }), by = dbOf(y / x), least = Math.max(...p) + by - 72, lo = Math.max(...q) - 72;
	const A = balanceOf(a), B = balanceOf(b); return { curve: p.map((v, i) => v + by < least && q[i] < lo ? 0 : near(v + by - q[i])), bands: Object.fromEntries(BANDS.map(([id]) => [id, A[id] < -72 && B[id] < -72 ? 0 : near(A[id] - B[id])])) };
}

const NOTES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
/** "440 Hz, A4". */
export function sayHz(hz) { const n = Math.round(69 + 12 * Math.log2(hz / 440)); return `${hz < 1000 ? Math.round(hz) : (hz / 1000).toFixed(hz < 10000 ? 2 : 1)} ${hz < 1000 ? "Hz" : "kHz"}, ${NOTES[(n % 12 + 12) % 12]}${Math.floor(n / 12) - 1}`; }
