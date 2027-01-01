// Test sounds and ways to measure for the tests of the spectral repair: seeded, so every run is the same.
const { PI, sin, cos, sqrt, log10, max, min, abs, hypot, round } = Math, RATE = 48000;
module.exports = (from = 1) => {
	let seed = from; const rnd = () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (seed >>> 0) / 2 ** 31 - 1; }, db = (x) => 20 * log10(max(1e-15, x)), rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] ** 2; return sqrt(s / (b - a)); };
	const tone = (n, hz, a = .5, p = 0) => Float32Array.from({ length: n }, (_, i) => a * sin(2 * PI * hz * i / RATE + p)), noise = (n, a = .5) => Float32Array.from({ length: n }, () => a * rnd()), mix = (...l) => l[0].map((_, i) => l.reduce((s, x) => s + x[i], 0)), less = (a, b) => a.map((v, i) => v - b[i]);
	/** How loud a frequency is in x from a to b, in dB. */
	const at = (x, hz, a = 0, b = x.length) => { let c = 0, s = 0, w = 0; for (let i = a; i < b; i++) { const u = 2 * PI * (i - a + .5) / (b - a), g = .35875 - .48829 * cos(u) + .14128 * cos(2 * u) - .01168 * cos(3 * u), q = 2 * PI * hz * i / RATE; c += g * x[i] * cos(q); s += g * x[i] * sin(q); w += g; } return db(2 * hypot(c, s) / w); };
	/** All of x that lies outside the frequencies lo to hi, in dB (rms). */
	const outside = (fourier, x, lo, hi) => { const n = 2 ** Math.ceil(Math.log2(x.length + 2)), f = fourier(n), y = new Float64Array(n), re = new Float64Array(n / 2 + 1), im = new Float64Array(n / 2 + 1); y.set(x); f.forward(y, re, im); let s = 0; for (let k = 0; k <= n / 2; k++) { const hz = k * RATE / n; if (hz < lo || hz > hi) s += 2 * (re[k] ** 2 + im[k] ** 2); } return 10 * log10(max(1e-30, s / n / x.length)); };
	const edges = (a, b) => { let i = 0, j = a.length; while (i < j && a[i] === b[i]) i++; while (j > i && a[j - 1] === b[j - 1]) j--; return i < j ? [i, j] : null; };
	return { RATE, rnd, db, rms, tone, noise, mix, less, at, outside, edges, box: (a, b, lo, hi, soft = .3) => ({ shapes: [{ kind: "box", t: [a, b], f: [lo, hi] }], soft }) };
};
