// The picture of a sound: how loud each frequency is at each time, in tiles of 256 columns. A column of level z stands for 2^z samples, so a picture of any width needs only the tiles it shows. Pure; worked out by the worker.
import { fourier, windowOf } from "./repair-fft.mjs";

const { min, max, floor, ceil, log2, round } = Math;
export const TILE = 256, LEVELS = [2, 16], LOW = -140, HIGH = 6, SHARP = [1024, 4096, 16384];
/** The level that fits so many samples for each point of the screen: never fewer columns than points. */
export const levelFor = (samples) => min(LEVELS[1], max(LEVELS[0], floor(log2(max(1, samples)))));
export const toByte = (db) => round(min(1, max(0, (db - LOW) / (HIGH - LOW))) * 255), toDb = (b) => LOW + b / 255 * (HIGH - LOW);
/**
 * One tile: `bins` a byte for each bin (from 0 Hz up) and column, column after column, the loudest of its time and of both channels; `lo` and `hi` the outline of the samples. `take(channel, from, to, into)` gives samples, so that
 * the tile of a difference needs no third copy of the sound. A tone at full level is 0 dB.
 */
export function tile(take, { channels, frames, z, i, size }) {
	const hop = 2 ** z, bins = size / 2 + 1, first = i * TILE, from = first * hop, count = min(TILE, ceil((frames - from) / hop)), out = new Uint8Array(max(0, count) * bins), lo = new Float32Array(max(0, count)).fill(Infinity), hi = new Float32Array(max(0, count)).fill(-Infinity); if (count <= 0) return { z, i, size, count: 0, out, lo, hi };
	// a column that stands for much time looks at up to four places in it
	const each = min(4, max(1, round(hop / (size / 4)))), a = max(0, from - size), b = min(frames, from + count * hop + size), P = new Float64Array(bins * count), w = windowOf("sharp", size), x = Array.from({ length: channels }, (_, c) => { const o = new Float32Array(b - a); take(c, a, b, o); return o; });
	for (const y of x) for (let k = 0; k < count; k++) { let l = Infinity, h = -Infinity; for (let s = from + k * hop - a, e = min(b - a, s + hop); s < e; s++) { const v = y[s]; if (v < l) l = v; if (v > h) h = v; } lo[k] = min(lo[k], l); hi[k] = max(hi[k], h); }
	const f = new Spot(x, size), re = new Float64Array(bins), im = new Float64Array(bins), unit = 4 / w.sum ** 2;
	for (let c = 0; c < channels; c++) for (let k = 0; k < count; k++) for (let e = 0; e < each; e++) { const mid = from + k * hop + floor((e + .5) * hop / each) - a; f.at(c, mid, re, im); const o = k * bins; for (let q = 0; q < bins; q++) { const p = re[q] * re[q] + im[q] * im[q]; if (p > P[o + q]) P[o + q] = p; } }
	const s = 255 / (HIGH - LOW); for (let k = 0; k < P.length; k++) { const v = (10 * Math.log10(P[k] * unit + 1e-30) - LOW) * s; out[k] = v <= 0 ? 0 : v >= 255 ? 255 : v + .5; } return { z, i, size, count, out, lo, hi };
}
/** One spectrum round any sample, silence beyond the ends. */
class Spot {
	constructor(x, size) { this.x = x; this.size = size; this.w = windowOf("sharp", size).v; this.b = new Float64Array(size); this.f = fourier(size); }
	at(c, mid, re, im) { const { b, w, size } = this, x = this.x[c], s = mid - size / 2; for (let i = 0; i < size; i++) { const j = s + i; b[i] = j >= 0 && j < x.length ? x[j] * w[i] : 0; } this.f.forward(b, re, im); }
}

// --- where things are on the picture -------------------------------------------------------------------------------------------------------------------------------------------------------
const FLOOR = 20, TOP = 24000, OCT = log2(TOP / FLOOR), clamp = (v, a, b) => min(b, max(a, v));
/** How high a frequency stands on the whole scale, 0 to 1, in octaves ("log", from 20 Hz) or straight; and back. */
export const upAt = (scale, hz) => scale === "log" ? clamp(log2(max(1e-9, hz) / FLOOR) / OCT, 0, 1) : clamp(hz / TOP, 0, 1), hzAt = (scale, u) => u <= 0 ? 0 : u >= 1 ? TOP : scale === "log" ? FLOOR * 2 ** (u * OCT) : u * TOP;
/** Which bins each row of the picture shows (row 0 on top, from `hi` down to `lo`): a, b (up to there) and, where bins are wider than rows, how far between two of them. */
export function rowsOf(size, scale, lo, hi, height) {
	const a = new Int32Array(height), b = new Int32Array(height), between = new Float32Array(height), top = size / 2, at = (y) => { const u = hi - (hi - lo) * y / height; return (scale === "log" ? FLOOR * 2 ** (u * OCT) : u * TOP) * size / 48000; };
	for (let y = 0; y < height; y++) { const up = at(y), down = at(y + 1); if (up - down > 1) { a[y] = clamp(ceil(down), 0, top); b[y] = max(a[y] + 1, min(top + 1, ceil(up))); } else { const m = clamp((up + down) / 2, 0, top); a[y] = min(top - 1, floor(m)); b[y] = 0; between[y] = m - a[y]; } } return { a, b, between };
}
/** A tile into the points of a picture 256 wide. `colours`: 256 as 32-bit numbers; `floorDb`: what is as quiet as that gets the first one. */
export function paint(t, rows, height, colours, floorDb, into) {
	const bins = t.size / 2 + 1, { a, b, between } = rows, low = (floorDb - LOW) / (HIGH - LOW) * 255, k = 255 / (255 - low), lut = new Uint32Array(256); for (let i = 0; i < 256; i++) lut[i] = colours[clamp(round((i - low) * k), 0, 255)];
	for (let x = 0; x < t.count; x++) { const o = x * bins; for (let y = 0; y < height; y++) { let v; if (b[y]) { v = 0; for (let q = o + a[y], e = o + b[y]; q < e; q++) if (t.out[q] > v) v = t.out[q]; } else { const p = t.out[o + a[y]], q = t.out[o + a[y] + 1]; v = p + (q - p) * between[y] + .5 | 0; } into[y * TILE + x] = lut[v]; } }
}
/** The frequencies that get a line and a number. */
export const marksOf = (scale) => scale === "log" ? [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] : [2000, 4000, 6000, 8000, 10000, 12000, 14000, 16000, 18000, 20000, 22000];
/** The step between two times that are written, for so many samples a point. */
export const timeStep = (per, least = 52) => { const s = per * least / 48000; for (let p = 1e-4; ; p *= 10) for (const m of [1, 2, 5]) if (p * m >= s) return p * m; };
export const sayHz = (hz) => hz >= 1000 ? `${Number((hz / 1000).toFixed(hz >= 10000 ? 1 : 2))} kHz` : `${Math.round(hz)} Hz`, saySeconds = (s, step = .01) => `${(s / 48000).toFixed(clamp(ceil(-Math.log10(step) - 1e-9), 0, 4))} s`;
/** A drawn line with no more points than an area may have, and none closer together than `near` points of the screen. */
export function thinned(points, most, near = 2) { const l = []; for (const p of points) { const q = l.at(-1); if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= near) l.push(p); } if (l.length <= most) return l; return Array.from({ length: most }, (_, i) => l[round(i * (l.length - 1) / (most - 1))]); }
