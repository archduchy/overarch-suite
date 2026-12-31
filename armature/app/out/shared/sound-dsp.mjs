// The sums behind the Sound tab (docs/130-contract.md, B): reading a sound at any speed, stretching without a change of pitch, filters, effects, limiter. Pure, for both sides and for the worker.
// Everything runs in blocks of BLOCK samples and keeps its state in doubles, so the same input gives the same output bit for bit. Effects change their settings while they run without a click.
import { FX } from "./sound-fx.mjs";

export const RATE = 48000, BLOCK = 128;
const { PI, abs, floor, ceil, min, max, round, sqrt, exp, log, sin, cos, tan } = Math, gain = (db) => db <= -60 ? 0 : 10 ** (db / 20), DB = 20 / Math.LN10, wave = (u) => (1 - cos(PI * u)) / 2;

// --- windowed sinc -----------------------------------------------------------------------------------------------------------------------------------
const bessel = (x) => { let s = 1, t = 1; for (let k = 1; k < 60; k++) { t *= (x / 2 / k) ** 2; s += t; if (t < s * 1e-17) break; } return s; };
/** One side of a sinc with a Kaiser window: `half` crossings on each side, `stop` = where nothing is let through any more (cycles a sample), quieter than `deep` dB. As a fine table, FINE values a crossing. */
const FINE = 1024;
function shape(half, stop, deep) {
	const beta = .1102 * (deep - 8.7), cut = stop - (deep - 8) / (2.285 * 2 * PI * (2 * half - 1)) / 2, out = new Float64Array(half * FINE + 2), all = bessel(beta);
	for (let i = 0; i < half * FINE; i++) { const x = i / FINE, a = 2 * PI * cut * x; out[i] = 2 * cut * (i ? sin(a) / a : 1) * bessel(beta * sqrt(1 - (x / half) ** 2)) / all; } return out;
}
const PHASES = 256;
/** The kernel for reading `rate` frames a sample: PHASES + 1 rows of `size` weights, and the step from each row to the next. Faster than 1 it is wider, so what would fold back is gone before. */
function kernelOf(side, half, rate) {
	const r = max(1, rate), h = 2 * ceil(half * r / 2), size = 2 * h, table = new Float32Array((PHASES + 1) * size), step = new Float32Array(PHASES * size), row = new Float64Array(size), end = half * FINE;
	for (let k = 0; k <= PHASES; k++) {
		let sum = 0; for (let i = 0; i < size; i++) { const x = abs(i - h + 1 - k / PHASES) / r * FINE; let v = 0; if (x < end) { const a = floor(x); v = side[a] + (side[a + 1] - side[a]) * (x - a); } row[i] = v; sum += v; }
		for (let i = 0; i < size; i++) table[k * size + i] = row[i] / sum;
	}
	for (let i = 0; i < step.length; i++) step[i] = table[i + size] - table[i]; return { h, size, table, step };
}
const play = shape(32, .5, 90), kernels = new Map();
/** The kernel for playing; the last 64 speeds are kept. */
function kernelFor(rate) {
	const r = max(1, rate); let k = kernels.get(r); if (k) { if (r !== 1) { kernels.delete(r); kernels.set(r, k); } return k; }
	k = kernelOf(play, 32, r); kernels.set(r, k); if (kernels.size > 64) for (const old of kernels.keys()) if (old !== 1) { kernels.delete(old); break; } return k;
}
/** n samples from the place p on, `rate` frames each (backwards when below zero), out of X (and Y) into L (and R). Outside the sound it is silent. */
function sinc({ h, size, table: T, step: S }, X, Y, frames, p, rate, n, L, R, at) {
	for (let m = 0; m < n; m++) {
		const q = p + m * rate, w = floor(q), f = (q - w) * PHASES, k = floor(f), u = f - k, i0 = w - h + 1, t = k * size; let l0 = 0, l1 = 0, l2 = 0, l3 = 0, r0 = 0, r1 = 0, r2 = 0, r3 = 0;
		if (i0 < 0 || i0 + size > frames) { for (let a = max(0, -i0), b = min(size, frames - i0); a < b; a++) { const c = T[t + a] + u * S[t + a]; l0 += c * X[i0 + a]; if (Y) r0 += c * Y[i0 + a]; } L[at + m] = l0; if (Y) R[at + m] = r0; continue; }
		if (Y) {
			for (let a = 0; a < size; a += 4) { const j = i0 + a, s = t + a, c = T[s] + u * S[s], d = T[s + 1] + u * S[s + 1], e = T[s + 2] + u * S[s + 2], g = T[s + 3] + u * S[s + 3]; l0 += c * X[j]; r0 += c * Y[j]; l1 += d * X[j + 1]; r1 += d * Y[j + 1]; l2 += e * X[j + 2]; r2 += e * Y[j + 2]; l3 += g * X[j + 3]; r3 += g * Y[j + 3]; }
			R[at + m] = r0 + r1 + r2 + r3;
		} else for (let a = 0; a < size; a += 4) { const j = i0 + a, s = t + a; l0 += (T[s] + u * S[s]) * X[j]; l1 += (T[s + 1] + u * S[s + 1]) * X[j + 1]; l2 += (T[s + 2] + u * S[s + 2]) * X[j + 2]; l3 += (T[s + 3] + u * S[s + 3]) * X[j + 3]; }
		L[at + m] = l0 + l1 + l2 + l3;
	}
}
const halves = new WeakMap();
/** The same sound with half, a quarter, … of its frames: frame k of level n lies on frame k * 2 ** n. For reading more than twice as fast. */
function halved(audio, level) {
	if (level === 0) return audio; let all = halves.get(audio); if (!all) halves.set(audio, all = [audio]);
	while (all.length <= level) { const a = all.at(-1), n = ceil(a.frames / 2), out = a.channels.map(() => new Float32Array(n)); sinc(kernelFor(2), a.channels[0], a.channels[1] ?? null, a.frames, 0, 2, n, out[0], out[1], 0); all.push({ channels: out, frames: n }); }
	return all[level];
}
/** Reads n samples of a sound from the place p (a frame, not always whole) on into L and, with two channels, R: `rate` frames a sample, backwards below zero. Whole places at the sound's own speed are copied as they are. */
export function read(audio, p, rate, n, L, R, at = 0) {
	const { frames, channels: [X, Y = null] } = audio;
	if ((rate === 1 || rate === -1) && Number.isInteger(p)) { for (let m = 0, i = p; m < n; m++, i += rate) { const good = i >= 0 && i < frames; L[at + m] = good ? X[i] : 0; if (Y) R[at + m] = good ? Y[i] : 0; } return; }
	const level = abs(rate) >= 2 ? min(12, floor(Math.log2(abs(rate)))) : 0, by = 2 ** level, a = halved(audio, level); sinc(kernelFor(abs(rate) / by), a.channels[0], a.channels[1] ?? null, a.frames, p / by, rate / by, n, L, R, at);
}
/** A whole sound at another rate, with a longer kernel: `rate` frames of it for one of the new ones. */
export function resample(channels, rate, frames) {
	const k = kernelOf(shape(64, rate > 1 ? .5 : .505, 100), 64, rate), out = channels.map(() => new Float32Array(frames)); sinc(k, channels[0], channels[1] ?? null, channels[0].length, 0, rate, frames, out[0], out[1], 0); return out;
}
/** What is played at another speed than it is mixed at (as on a tape): give it what comes in, take what goes out. `ahead`: how many samples of the input it needs beyond the place it reads. */
export class Tape {
	constructor(rate) { this.rate = rate; this.kernel = kernelFor(rate); this.ahead = this.kernel.h; this.place = 0; this.from = -this.kernel.h; this.held = this.kernel.h; this.L = new Float32Array(1 << 15); this.R = new Float32Array(1 << 15); }
	/** How many more samples of the input are needed for n of the output. */
	needs(n) { return max(0, floor((this.place + n - 1) * this.rate) + this.ahead + 1 - (this.from + this.held)); }
	add(l, r) {
		if (this.held + l.length > this.L.length) { const keep = floor(this.place * this.rate) - this.ahead, go = max(0, keep - this.from); this.L.copyWithin(0, go, this.held); this.R.copyWithin(0, go, this.held); this.from += go; this.held -= go; if (this.held + l.length > this.L.length) { const n = 2 * (this.held + l.length), a = new Float32Array(n), b = new Float32Array(n); a.set(this.L.subarray(0, this.held)); b.set(this.R.subarray(0, this.held)); this.L = a; this.R = b; } }
		this.L.set(l, this.held); this.R.set(r, this.held); this.held += l.length;
	}
	take(n, L, R) { sinc(this.kernel, this.L, this.R, this.held, this.place * this.rate - this.from, this.rate, n, L, R, 0); this.place += n; }
}

// --- stretching without a change of pitch -----------------------------------------------------------------------------------------------------------
const SPLICE = 480, HOP = 1440;
/**
 * A sound `speed` times as fast and `pitch` half tones higher, each by itself. Sample m of it belongs to the frame m * speed. It is put together from pieces of the sound itself (WSOLA): each runs at the pitch's speed,
 * and where the next one has to begin, the place that fits best is looked for. The anchors (the hits) are exact, to a part of a sample: the pieces round them are not moved, and nothing near a hit is heard twice.
 * Every stretch from one anchor to the next is worked out by itself, so the result doesn't depend on where a clip begins or ends.
 */
export class Stretch {
	constructor(audio, speed, pitch, anchors) {
		this.audio = audio; this.speed = speed; this.beta = 2 ** (pitch / 12); this.frames = ceil(audio.frames / speed); const all = [0];
		for (const a of [...new Set(anchors.map(round))].sort((x, y) => x - y)) if (a > 0 && a < audio.frames && (a - all.at(-1)) / speed >= 96 && a - all.at(-1) >= 96) all.push(a);
		for (let i = 0; i < all.length; i++) { const next = all[i + 1] ?? audio.frames; if (next - all[i] > 60 * RATE) all.splice(i + 1, 0, all[i] + 45 * RATE); } // a very long one without a hit: in parts, so none takes long
		this.anchors = all; this.parts = []; this.a = [new Float32Array(BLOCK * 4), new Float32Array(BLOCK * 4)]; this.b = [new Float32Array(BLOCK * 4), new Float32Array(BLOCK * 4)];
	}
	/** The sound's outline for a first look: both channels in one, every eighth frame. */
	get rough() { let r = roughs.get(this.audio); if (!r) { const [X, Y = X] = this.audio.channels, n = floor(this.audio.frames / 8); r = new Float32Array(n); for (let i = 0, j = 0; i < n; i++) { let s = 0; for (let k = 0; k < 8; k++, j++) s += X[j] + .7 * Y[j]; r[i] = s; } roughs.set(this.audio, r); } return r; }
	/** How well what lies from q on goes on from p, and the best q near it. */
	fit(p, q, tol, lo, hi) {
		const r = this.rough, n = r.length, span = SPLICE * this.beta, len = max(16, min(1200, floor(span * 1.6 / 8))), step = max(1, floor(len / 150)), P = round(p / 8), corr = (Q) => { let xy = 0, xx = 1e-12, yy = 1e-12; for (let i = 0; i < len; i += step) { const a = r[P + i] ?? 0, b = r[Q + i] ?? 0; xy += a * b; xx += a * a; yy += b * b; } return xy / sqrt(xx * yy); };
		let best = -2, at = round(max(lo, min(hi, q)) / 8); for (let Q = ceil(max(lo, q - tol, 0) / 8), e = min(n - 1, floor(min(hi, q + tol) / 8)); Q <= e; Q++) { const c = corr(Q) - .02 * abs(Q * 8 - q) / tol; if (c > best) { best = c; at = Q; } }
		const [X, Y = X] = this.audio.channels, F = this.audio.frames, near = round(p), k = max(1, floor(span / 240)), fine = (Q) => { let xy = 0, xx = 1e-12, yy = 1e-12; for (let i = 0; i < span; i += k) { const g = near + i, h = Q + i; if (h >= F || g >= F || g < 0) break; const a = X[g] + .7 * Y[g], b = X[h] + .7 * Y[h]; xy += a * b; xx += a * a; yy += b * b; } return xy / sqrt(xx * yy); };
		let c = -2, to = at * 8; for (let Q = max(0, at * 8 - 9); Q <= at * 8 + 9; Q++) { if (Q < lo || Q > hi) continue; const v = fine(Q); if (v > c) { c = v; to = Q; } } return [to + (p - near), max(0, c)];
	}
	/** The pieces between two anchors: [first sample, the place that sample would have on the piece's line, how alike the two are where they meet]. */
	part(j) {
		if (this.parts[j]) return this.parts[j]; const { speed: s, beta: B } = this, a = this.anchors[j], b = this.anchors[j + 1] ?? this.audio.frames, u0 = a / s, U = (b - a) / s, last = j + 1 >= this.anchors.length, out = [{ m: ceil(u0), c: a - u0 * B, rho: 1, len: 0 }];
		const tail = b - (u0 + U) * B, from = ceil(u0); let c = out[0].c; const put = (m, c2, rho, len) => { out.push({ m, c: c2, rho, len }); c = c2; };
		if (abs(tail - c) > .5) {
			// S: how long it is, or how long what there is lasts at the pitch's speed; the shares of it leave room for one splice more than is needed
			const S = min(U, (b - a) / B), guard = min(480, S * .2), pre = last ? 0 : min(240, S * .15), len = floor(min(SPLICE, S * .2)), hop = min(HOP, max(len, S * .2)), begin = a + guard * min(1, B), end = u0 + U - pre - len, tol = 960 * min(4, max(1, B)); let m = ceil(u0 + guard);
			// on the way: go on as long as that is close enough to where it should be, then to the best place near it
			for (; m + hop + len < end; m += ceil(hop / 2)) {
				const now = c + m * B, want = a + (m - u0 + hop / 2) * s - hop / 2 * B, room = (hop / 2 + len) * B; if (abs(now - want) < tol * .75 && now + room <= b) continue;
				const hi = b - (hop / 2 + 2 * len) * B, lo = min(begin, hi), [q, rho] = this.fit(now, max(lo, min(hi, want)), tol, max(0, lo), hi); if (abs(q - now) < 1) continue; put(m, q - m * B, rho, len); m += len;
			}
			// the last piece runs into the next anchor (or the sound's end); where it takes over is looked for
			let at = max(from + 1, min(m, ceil(end))), rho = 0, best = -2; for (let k = max(m, ceil(end - 2 * HOP)); k <= end; k += 24) { const r = this.alike(c + k * B, tail + k * B, len); if (r > best && tail + k * B >= begin && c + (k + len) * B <= b + 1) { best = r; at = k; rho = r; } }
			put(max(from + 1, at), tail, max(0, rho), max(1, len));
		}
		return this.parts[j] = out;
	}
	alike(p, q, len) { const r = this.rough, n = max(4, floor(len * this.beta / 8)), k = max(1, floor(n / 60)), P = round(p / 8), Q = round(q / 8); let xy = 0, xx = 1e-12, yy = 1e-12; for (let i = 0; i < n; i += k) { const a = r[P + i] ?? 0, b = r[Q + i] ?? 0; xy += a * b; xx += a * a; yy += b * b; } return xy / sqrt(xx * yy); }
	/** n samples from m on. */
	read(m, n, L, R) {
		const { anchors, speed: s, beta: B, audio } = this, two = audio.channels.length > 1; let done = 0;
		while (done < n) {
			const x = m + done; let lo = 0, hi = anchors.length - 1; while (lo < hi) { const k = lo + hi + 1 >> 1; if (ceil(anchors[k] / s) <= x) lo = k; else hi = k - 1; }
			const part = this.part(lo), until = lo + 1 < anchors.length ? ceil(anchors[lo + 1] / s) : Infinity; let g = part.length - 1; while (g > 0 && part[g].m > x) g--;
			const e = part[g], next = part[g + 1]?.m ?? Infinity, joint = e.len && x < e.m + e.len, k = min(n - done, until - x, next - x, joint ? min(e.m + e.len - x, BLOCK * 4) : Infinity);
			if (!joint) read(audio, tidy(e.c + x * B), B, k, L, R, done);
			else {
				const was = part[g - 1]; read(audio, tidy(was.c + x * B), B, k, this.a[0], this.a[1]); read(audio, tidy(e.c + x * B), B, k, this.b[0], this.b[1]);
				for (let i = 0; i < k; i++) { const w = wave((x - e.m + i + .5) / e.len), v = 1 - w, z = 1 / sqrt(v * v + w * w + 2 * e.rho * v * w), g0 = v * z, g1 = w * z; L[done + i] = g0 * this.a[0][i] + g1 * this.b[0][i]; if (two) R[done + i] = g0 * this.a[1][i] + g1 * this.b[1][i]; }
			}
			done += k;
		}
	}
}
const roughs = new WeakMap(), tidy = (p) => abs(p - round(p)) < 1e-6 ? round(p) : p;

// --- filters -----------------------------------------------------------------------------------------------------------------------------------------
/** The numbers of one filter (state variable, trapezoid): steady at every setting, also while it is changed. */
function numbers(o, kind, f, q, db) {
	let g = tan(PI * min(f, 23000) / RATE), k = 1 / q; const A = kind === "bell" || kind === "low" || kind === "high" ? 10 ** (db / 40) : 1; if (kind === "bell") k = 1 / (q * A); if (kind === "low") g /= sqrt(A); if (kind === "high") g *= sqrt(A);
	o.g = g; o.k = k; o.a1 = 1 / (1 + g * (g + k)); o.a2 = g * o.a1; o.a3 = g * o.a2;
	switch (kind) { case "pass": o.m0 = 0; o.m1 = 0; o.m2 = 1; break; case "cut": o.m0 = 1; o.m1 = -k; o.m2 = -1; break; case "bell": o.m0 = 1; o.m1 = k * (A * A - 1); o.m2 = 0; break; case "low": o.m0 = 1; o.m1 = k * (A - 1); o.m2 = A * A - 1; break; case "high": o.m0 = A * A; o.m1 = k * (1 - A) * A; o.m2 = 1 - A * A; }
	return o;
}
const GLIDE = 960;
/** One filter for two channels. kind: "pass" lets the low through, "cut" the high; "bell", "low" and "high" (shelves) are louder or quieter by `db`. A bell or shelf of 0 dB leaves every bit as it is. */
class Filter {
	constructor(kind) { this.kind = kind; this.now = [1000, .7, 0]; this.to = [1000, .7, 0]; this.from = [1000, .7, 0]; this.left = 0; this.s = new Float64Array(4); this.o = numbers({}, kind, 1000, .7, 0); }
	set(f, q, db, jump) {
		if (f === this.to[0] && q === this.to[1] && db === this.to[2]) return; this.to = [f, q, db]; if (jump || this.idle) { if (!jump && this.quiet && db !== 0) { this.from = [f, q, 0]; this.now = [f, q, 0]; this.left = GLIDE; return; } this.now = [f, q, db]; this.left = 0; numbers(this.o, this.kind, f, q, db); return; }
		this.from = [...this.now]; this.left = GLIDE;
	}
	get quiet() { return this.kind !== "pass" && this.kind !== "cut"; }
	/** Changes nothing: a bell or a shelf of 0 dB. */
	get idle() { return this.quiet && this.left === 0 && this.now[2] === 0; }
	reset() { this.s.fill(0); if (this.left) { this.left = 0; this.now = [...this.to]; numbers(this.o, this.kind, ...this.now); } }
	run(L, R) {
		if (this.idle) { if (this.s[0] !== 0 || this.s[1] !== 0 || this.s[2] !== 0 || this.s[3] !== 0) this.s.fill(0); return; }
		const s = this.s, o = this.o; let i = 0;
		if (this.left > 0) { const { from: a, to: b, now } = this; for (; i < BLOCK && this.left > 0; i++) { const u = 1 - --this.left / GLIDE; now[0] = a[0] * (b[0] / a[0]) ** u; now[1] = a[1] * (b[1] / a[1]) ** u; now[2] = a[2] + (b[2] - a[2]) * u; if (this.left === 0) { now[0] = b[0]; now[1] = b[1]; now[2] = b[2]; } numbers(o, this.kind, now[0], now[1], now[2]); this.part(L, R, i, i + 1); } }
		if (i < BLOCK) this.part(L, R, i, BLOCK);
	}
	part(L, R, i, e) {
		const { a1, a2, a3, m0, m1, m2 } = this.o, s = this.s; let p = s[0], q = s[1], r = s[2], t = s[3];
		for (; i < e; i++) { const x = L[i], v = x - q, a = a1 * p + a2 * v, b = q + a2 * p + a3 * v; p = 2 * a - p; q = 2 * b - q; L[i] = m0 * x + m1 * a + m2 * b; const y = R[i], w = y - t, c = a1 * r + a2 * w, d = t + a2 * r + a3 * w; r = 2 * c - r; t = 2 * d - t; R[i] = m0 * y + m1 * c + m2 * d; }
		s[0] = p; s[1] = q; s[2] = r; s[3] = t;
	}
}
/** How much louder (dB) a filter makes a tone. */
function louder(kind, f, q, db, hz) { const o = numbers({}, kind, f, q, db), w = tan(PI * min(hz, 23900) / RATE) / o.g, re = 1 - w * w, im = o.k * w, a = o.m0 * re + o.m2, b = o.m0 * im + o.m1 * w; return 10 * Math.log10(max(1e-12, (a * a + b * b) / (re * re + im * im))); }
/** Butterworth, 12, 24 and 48 dB an octave; the resonance is on the sharpest part. */
const SLOPES = [[.70711], [.5412, 1.30656], [.5098, .60134, .89998, 2.56292]], sharp = (slope, q) => SLOPES[slope].map((v, i, all) => i === all.length - 1 ? min(24, v * q / .7) : v);
const BANDS = ["low", "bell", "bell", "high"], bandQ = (i, q) => i === 0 || i === 3 ? min(q, 4) : q;
/** How much louder (dB) an EQ, a Low Cut or a High Cut makes a tone of this frequency: the curve to draw. 0 for all other effects. */
export function responseOf(fx, hz) {
	if (fx.kind === "eq") return BANDS.reduce((s, b, i) => s + louder(b, fx[`f${i + 1}`], bandQ(i, fx[`q${i + 1}`]), fx[`g${i + 1}`], hz), 0);
	return fx.kind === "lowcut" || fx.kind === "highcut" ? sharp(fx.slope, fx.q).reduce((s, q) => s + louder(fx.kind === "lowcut" ? "cut" : "pass", fx.freq, q, 0, hz), 0) : 0;
}

// --- effects -----------------------------------------------------------------------------------------------------------------------------------------
/** A number that glides to where it is set, over 20 ms. */
class Glide { constructor() { this.v = 0; this.to = 0; this.by = 0; this.left = 0; } set(v, jump) { if (jump) { this.v = this.to = v; this.left = 0; } else if (v !== this.to) { this.to = v; this.by = (v - this.v) / GLIDE; this.left = GLIDE; } } next() { if (this.left > 0) { if (--this.left === 0) this.v = this.to; else this.v += this.by; } return this.v; } end() { this.v = this.to; this.left = 0; } }

class Eq {
	constructor() { this.f = BANDS.map((b) => new Filter(b)); }
	set(p, jump) { this.f.forEach((f, i) => f.set(p[`f${i + 1}`], bandQ(i, p[`q${i + 1}`]), p[`g${i + 1}`], jump)); }
	run(L, R) { for (const f of this.f) f.run(L, R); } reset() { for (const f of this.f) f.reset(); }
}
class Cut {
	constructor(p) { this.f = SLOPES[p.slope].map(() => new Filter(p.kind === "lowcut" ? "cut" : "pass")); }
	set(p, jump) { sharp(p.slope, p.q).forEach((q, i) => this.f[i].set(p.freq, q, 0, jump)); }
	run(L, R) { for (const f of this.f) f.run(L, R); } reset() { for (const f of this.f) f.reset(); }
}
class Comp {
	constructor() { this.env = 0; this.less = 0; this.g = new Glide(); this.mix = new Glide(); this.t = new Glide(); this.r = new Glide(); this.w = new Glide(); }
	set(p, jump) { this.t.set(p.threshold, jump); this.r.set(1 / p.ratio - 1, jump); this.w.set(p.knee, jump); this.g.set(10 ** (p.gain / 20), jump); this.mix.set(p.mix / 100, jump); this.up = exp(-1 / (p.attack * RATE / 1000)); this.down = exp(-1 / (p.release * RATE / 1000)); }
	run(L, R) {
		let env = this.env, low = 0; const { up, down } = this;
		for (let i = 0; i < BLOCK; i++) {
			const T = this.t.next(), S = this.r.next(), W = this.w.next(), G = this.g.next(), M = this.mix.next(), x = max(abs(L[i]), abs(R[i])), over = x < 1e-6 ? -200 : DB * log(x) - T;
			const want = 2 * over <= -W ? 0 : 2 * over < W ? S * (over + W / 2) ** 2 / (2 * W) : S * over; env = want + (env - want) * (want < env ? up : down); if (env > -1e-5) env = 0; if (env < low) low = env;
			const g = 1 - M + M * G * (env === 0 ? 1 : exp(env / DB)); L[i] *= g; R[i] *= g;
		}
		this.env = env; if (low < this.less) this.less = low;
	}
	reset() { this.env = 0; for (const g of [this.t, this.r, this.w, this.g, this.mix]) g.end(); }
}

/** Half of a halfband filter's weights: only every second one is not zero, and the middle. */
function halfband(q, deep) { const n = 4 * q - 1, c = 2 * q - 1, beta = .1102 * (deep - 8.7), w = new Float64Array(2 * q); let s = 0; for (let i = 0; i < 2 * q; i++) { const x = 2 * i - c, v = sin(PI * x / 2) / (PI * x) * bessel(beta * sqrt(1 - (x / (c + 1)) ** 2)) / bessel(beta); w[i] = v; s += v; } for (let i = 0; i < 2 * q; i++) w[i] *= .5 / s; return { w, q, n, c }; }
const FIRST = halfband(16, 80), SECOND = halfband(6, 80);
/** Twice as many samples, or half as many again, with nothing folded back. Each delays by half its length. */
class Double {
	constructor(h, n) { this.h = h; this.n = n; this.keep = 2 * h.q; this.x = new Float64Array(this.keep + n); this.k2 = 2 * this.keep; this.y = new Float64Array(this.k2 + 2 * n); }
	up(x, out) { const { h: { w, q }, n, keep, x: b } = this; b.copyWithin(0, n); for (let i = 0; i < n; i++) b[keep + i] = x[i]; const last = 2 * q - 1; for (let i = 0; i < n; i++) { let s = 0; const a = keep + i; for (let j = 0; j < q; j++) s += w[j] * (b[a - j] + b[a - last + j]); out[2 * i] = 2 * s; out[2 * i + 1] = b[a - q + 1]; } }
	down(y, out) { const { h: { w, q, c }, n, k2, y: b } = this; b.copyWithin(0, 2 * n); for (let i = 0; i < 2 * n; i++) b[k2 + i] = y[i]; const last = 2 * (2 * q - 1); for (let i = 0; i < n; i++) { let s = 0; const a = k2 + 2 * i; for (let j = 0; j < q; j++) s += w[j] * (b[a - 2 * j] + b[a - last + 2 * j]); out[i] = s + .5 * b[a - c]; } }
	reset() { this.x.fill(0); this.y.fill(0); }
}
/** How many samples later a distortion comes out: its filters are straight, so a hit keeps its shape. The engine reads that much ahead. */
export const DIST_LATE = FIRST.c + (2 * SECOND.c + 2) / 4;
const bend = [(x) => x > 3 ? 1 : x < -3 ? -1 : x * (27 + x * x) / (27 + 9 * x * x), (x) => x > 1 ? 1 : x < -1 ? -1 : x, (x) => sin(PI / 2 * x)];
/** What each bend adds up to on the way: between two samples the bent wave is averaged instead of picked, so its corners fold back far less. */
const TOP = .5 + 4 / 3 * log(12) - 3, sums = [(x) => { const a = abs(x); return a > 3 ? a + TOP : x * x / 18 + 4 / 3 * log(3 + x * x); }, (x) => { const a = abs(x); return a > 1 ? a - .5 : x * x / 2; }, (x) => -2 / PI * cos(PI / 2 * x)];
/** Four times as many samples while the wave is bent, so what that adds above hearing doesn't fold back. "Bit Crush" rounds to fewer bits: 14 at 0 dB of drive, 2 at 48. */
class Dist {
	constructor(p) { this.shape = p.shape; this.ch = [0, 1].map(() => ({ a: new Double(FIRST, BLOCK), b: new Double(SECOND, 2 * BLOCK), dry: new Float64Array(DIST_LATE + BLOCK), late: new Float64Array(2 + 4 * BLOCK), x: 0 })); this.two = new Float64Array(2 * BLOCK); this.four = new Float64Array(4 * BLOCK); this.wet = [new Float64Array(BLOCK), new Float64Array(BLOCK)]; this.drive = new Glide(); this.gain = new Glide(); this.mix = new Glide(); this.tone = new Filter("pass"); this.d = new Float64Array(BLOCK); this.off = false; }
	set(p, jump) { this.drive.set(p.shape === 3 ? 2 ** (13 - p.drive / 4) : 10 ** (p.drive / 20), jump); this.gain.set(10 ** (p.gain / 20), jump); this.mix.set(p.mix / 100, jump); this.tone.set(p.tone, .7071, 0, jump); }
	run(L, R) {
		const { d, wet, two, four } = this, idle = this.mix.left === 0 && this.mix.v === 0;
		if (!idle) {
			for (let i = 0; i < BLOCK; i++) d[i] = this.drive.next();
			for (let c = 0; c < 2; c++) {
				const h = this.ch[c], x = c ? R : L, w = wet[c];
				if (this.shape === 3) { for (let i = 0; i < BLOCK; i++) { const at = i - DIST_LATE; w[i] = round((at < 0 ? h.dry[BLOCK + i] : x[at]) * d[i]) / d[i]; } continue; }
				const f = bend[this.shape], F = sums[this.shape]; for (let i = 0; i < BLOCK; i++) wet[c][i] = x[i] * d[i]; h.a.up(w, two); h.b.up(two, four); h.late.copyWithin(0, 4 * BLOCK); let x0 = h.x, F0 = F(x0); for (let i = 0; i < 4 * BLOCK; i++) { const x1 = four[i], F1 = F(x1), d1 = x1 - x0; h.late[2 + i] = abs(d1) > 1e-5 ? (F1 - F0) / d1 : f((x0 + x1) / 2); x0 = x1; F0 = F1; } h.x = x0; h.b.down(h.late, two); h.a.down(two, w);
			}
			this.tone.run(wet[0], wet[1]); this.off = false;
		} else if (!this.off) { this.drive.end(); for (const h of this.ch) { h.a.reset(); h.b.reset(); h.late.fill(0); h.x = 0; } this.tone.reset(); this.off = true; }
		// the plain sound as late as the bent one
		const l = this.ch[0].dry, r = this.ch[1].dry; l.copyWithin(0, BLOCK); r.copyWithin(0, BLOCK); for (let i = 0; i < BLOCK; i++) { l[DIST_LATE + i] = L[i]; r[DIST_LATE + i] = R[i]; }
		if (idle) { for (let i = 0; i < BLOCK; i++) { L[i] = l[i]; R[i] = r[i]; } this.gain.end(); return; }
		for (let i = 0; i < BLOCK; i++) { const m = this.mix.next(), g = this.gain.next() * m; L[i] = l[i] * (1 - m) + wet[0][i] * g; R[i] = r[i] * (1 - m) + wet[1][i] * g; }
	}
	reset() { for (const h of this.ch) { h.a.reset(); h.b.reset(); h.dry.fill(0); h.late.fill(0); h.x = 0; } this.tone.reset(); this.drive.end(); this.gain.end(); this.mix.end(); }
}
/** Plain and effect: both full in the middle, so a little of an echo doesn't make the hit itself quieter. */
const plain = (m) => min(1, 2 - m / 50), wetness = (m) => min(1, m / 50), power2 = (n) => 2 ** ceil(Math.log2(n)), TAP = 2048;
class Echo {
	constructor(p) { this.d = this.next = max(1, round(p.time * 48)); this.size(this.d); this.w = 0; this.fade = 0; this.old = 0; this.fb = new Glide(); this.dry = new Glide(); this.wet = new Glide(); this.f = new Filter("pass"); this.y = [new Float64Array(BLOCK), new Float64Array(BLOCK)]; }
	size(d) { const n = power2(d + 2 * BLOCK); if (this.L && this.L.length >= n) return; const L = new Float32Array(n), R = new Float32Array(n); if (this.L) { const o = this.L.length; for (let i = 1; i <= o; i++) { L[this.w - i & n - 1] = this.L[this.w - i & o - 1]; R[this.w - i & n - 1] = this.R[this.w - i & o - 1]; } } this.L = L; this.R = R; }
	set(p, jump) { this.next = max(1, round(p.time * 48)); this.size(this.next); if (jump) { this.d = this.next; this.fade = 0; } this.fb.set(p.feedback / 100, jump); this.dry.set(plain(p.mix), jump); this.wet.set(wetness(p.mix), jump); this.f.set(p.cut, .7071, 0, jump); this.open = p.cut >= 20000; }
	run(L, R) {
		// in parts no longer than the echo is late, so a very short one hears itself; the filter works on what comes out of the line
		if (this.fade === 0 && this.next !== this.d) { this.old = this.d; this.d = this.next; this.fade = TAP; } const [l, r] = this.y, n = this.L.length - 1, small = min(this.d, this.fade > 0 ? this.old : BLOCK) < BLOCK;
		if (small) this.few(L, R, n);
		else {
			for (let i = 0; i < BLOCK; i++) { const a = this.w + i - this.d & n; l[i] = this.L[a]; r[i] = this.R[a]; } if (this.fade > 0) for (let i = 0; i < BLOCK; i++) { const u = max(0, this.fade - i) / TAP, a = this.w + i - this.old & n; l[i] += (this.L[a] - l[i]) * u; r[i] += (this.R[a] - r[i]) * u; }
			if (!this.open) this.f.run(l, r); for (let i = 0; i < BLOCK; i++) this.put(L, R, i, l[i], r[i], n); this.w = this.w + BLOCK & n;
		}
		this.fade = max(0, this.fade - BLOCK);
	}
	few(L, R, n) { const o = this.f; if (!this.open && o.left > 0) { o.left = 0; o.now = [...o.to]; numbers(o.o, o.kind, ...o.now); } const l = new Float64Array(1), r = new Float64Array(1); for (let i = 0; i < BLOCK; i++) { const a = this.w - this.d & n; l[0] = this.L[a]; r[0] = this.R[a]; if (this.fade > i) { const u = (this.fade - i) / TAP, b = this.w - this.old & n; l[0] += (this.L[b] - l[0]) * u; r[0] += (this.R[b] - r[0]) * u; } if (!this.open) o.part(l, r, 0, 1); const at = this.w; this.w -= i; this.put(L, R, i, l[0], r[0], n); this.w = at + 1 & n; } }
	put(L, R, i, l, r, n) { const x = L[i], y = R[i], fb = this.fb.next(), d = this.dry.next(), w = this.wet.next(), at = this.w + i & n; if (this.cross) { this.L[at] = (x + y) / 2 + fb * r; this.R[at] = fb * l; } else { this.L[at] = x + fb * l; this.R[at] = y + fb * r; } L[i] = d * x + w * l; R[i] = d * y + w * r; }
	reset() { this.L.fill(0); this.R.fill(0); this.f.reset(); this.d = this.next; this.fade = 0; for (const g of [this.fb, this.dry, this.wet]) g.end(); }
}
class Echo2 extends Echo { constructor(p) { super(p); this.cross = p.side === 1; } }

const prime = (n) => { for (let k = max(3, floor(n) | 1); ; k += 2) { let good = true; for (let d = 3; d * d <= k; d += 2) if (k % d === 0) { good = false; break; } if (good) return k; } };
const LINES = 16, LONG = Array.from({ length: LINES }, (_, i) => 43 * 3.6 ** ((i + .37 * sin(i * 7.3)) / (LINES - 1))), EARLY = [[4.71, 7.93, 12.6, 20.9], [5.03, 8.41, 13.4, 19.7]], ways = (i, k) => { let b = i & k, s = 1; while (b) { if (b & 1) s = -s; b >>= 1; } return s; }, OUT_L = Array.from({ length: LINES }, (_, i) => ways(i, 5)), OUT_R = Array.from({ length: LINES }, (_, i) => ways(i, 10));
/** A line of the past that is read at one or, while it changes its length, two places. */
class Line {
	constructor(most, least = BLOCK) { this.b = new Float32Array(power2(most + 2 * BLOCK)); this.least = least; this.d = this.next = this.old = least; this.fade = 0; }
	set(d, jump) { this.next = max(this.least, d); if (jump) { this.d = this.next; this.fade = 0; } }
	read(w, o) { const { b } = this, n = b.length - 1; if (this.fade === 0 && this.next !== this.d) { this.old = this.d; this.d = this.next; this.fade = TAP; } let a = w - this.d; for (let i = 0; i < BLOCK; i++) o[i] = b[a + i & n]; if (this.fade > 0) { a = w - this.old; for (let i = 0; i < BLOCK; i++) { const u = max(0, this.fade - i) / TAP; o[i] += (b[a + i & n] - o[i]) * u; } this.fade = max(0, this.fade - BLOCK); } }
	write(w, x) { const { b } = this, n = b.length - 1; for (let i = 0; i < BLOCK; i++) b[w + i & n] = x[i]; }
	reset() { this.b.fill(0); this.d = this.next; this.fade = 0; }
}
/** Two steps of a Hadamard mix at once. */
function fold4(a, b, c, d) { for (let i = 0; i < BLOCK; i++) { const x = a[i], y = b[i], z = c[i], w = d[i], p = x + y, q = x - y, r = z + w, s = z - w; a[i] = p + r; b[i] = q + s; c[i] = p - r; d[i] = q - s; } }
/** A room: what comes in is spread by four allpasses for each side, then goes round in sixteen lines of prime lengths that all feed each other (Hadamard). High tones die away sooner. */
class Room {
	constructor() {
		const B = () => new Float64Array(BLOCK); this.before = [new Line(12100, 0), new Line(12100, 0)]; this.spread = EARLY.map((all) => all.map((t) => new Line(t * 48 * 1.1))); this.lines = LONG.map((t) => new Line(t * 48 * 1.05)); this.o = LONG.map(B); this.l = B(); this.r = B(); this.t = B(); this.w = 0;
		this.g = new Float64Array(LINES); this.p = new Float64Array(LINES); this.gTo = new Float64Array(LINES); this.pTo = new Float64Array(LINES); this.s = new Float64Array(LINES); this.low = new Filter("cut"); this.high = new Filter("pass"); this.dry = new Glide(); this.wet = new Glide(); this.width = new Glide(); this.level = new Glide();
	}
	set(p, jump) {
		const k = .18 + .82 * p.size / 100, fast = max(.12, min(1, p.damp / 16000)); let sum = 0; for (const l of this.before) l.set(round(p.before * 48), jump);
		this.spread.forEach((all, c) => all.forEach((l, i) => l.set(prime(EARLY[c][i] * 48 * (.45 + .55 * k)), jump)));
		this.lines.forEach((l, i) => { const d = prime(LONG[i] * 48 * k), g = 10 ** (-3 * d / (RATE * p.decay)), h = 10 ** (-3 * d / (RATE * p.decay * fast)) / g; l.set(d, jump); this.gTo[i] = g; this.pTo[i] = (1 - h) / (1 + h); sum += g * g; }); if (jump) { this.g.set(this.gTo); this.p.set(this.pTo); }
		this.level.set(sqrt(max(1e-4, 1 - sum / LINES)) * .75, jump); this.low.set(p.low, .7071, 0, jump); this.high.set(p.damp, .7071, 0, jump); this.dry.set(plain(p.mix), jump); this.wet.set(wetness(p.mix), jump); this.width.set(p.width / 100, jump);
	}
	run(L, R) {
		const { l, r, t, o, w } = this; for (let i = 0; i < BLOCK; i++) { l[i] = L[i]; r[i] = R[i]; } this.low.run(l, r); this.high.run(l, r);
		for (let c = 0; c < 2; c++) {
			const x = c ? r : l; this.before[c].write(w, x); this.before[c].read(w, x);
			for (const a of this.spread[c]) { a.read(w, t); for (let i = 0; i < BLOCK; i++) { const y = t[i] - .62 * x[i]; t[i] = x[i] + .62 * y; x[i] = y; } a.write(w, t); }
		}
		for (let k = 0; k < LINES; k++) {
			const b = o[k]; this.lines[k].read(w, b); let g = this.g[k], p = this.p[k], s = this.s[k]; const dg = (this.gTo[k] - g) / 8, dp = (this.pTo[k] - p) / 8; if (abs(dg) + abs(dp) < 1e-9) { g = this.gTo[k]; p = this.pTo[k]; const q = g * (1 - p); for (let i = 0; i < BLOCK; i++) b[i] = s = q * b[i] + p * s; } else { for (let i = 0; i < BLOCK; i++) { const u = i / BLOCK, P = p + dp * u; b[i] = s = (g + dg * u) * (1 - P) * b[i] + P * s; } g += dg; p += dp; } this.g[k] = g; this.p[k] = p; this.s[k] = s;
		}
		for (let i = 0; i < BLOCK; i++) {
			let a = 0, b = 0; for (let k = 0; k < LINES; k++) { const v = o[k][i]; a += OUT_L[k] * v; b += OUT_R[k] * v; }
			const v = this.level.next(), d = this.dry.next(), m = this.wet.next(), q = this.width.next(), x = v * a + .3 * l[i], y = v * b + .3 * r[i], mid = (x + y) / 2, side = (x - y) / 2 * q; L[i] = d * L[i] + m * (mid + side); R[i] = d * R[i] + m * (mid - side);
		}
		for (let h = 1; h < LINES; h *= 4) for (let k = 0; k < LINES; k++) if (!(k & 3 * h)) fold4(o[k], o[k + h], o[k + 2 * h], o[k + 3 * h]);
		for (let k = 0; k < LINES; k++) { const a = o[k], x = k & 1 ? r : l, s = k & 2 ? -.35 : .35; for (let i = 0; i < BLOCK; i++) a[i] = a[i] * .25 + s * x[i]; this.lines[k].write(w, a); }
		this.w = w + BLOCK & 0x3fffffff;
	}
	reset() { for (const l of [...this.before, ...this.spread.flat(), ...this.lines]) l.reset(); this.s.fill(0); this.g.set(this.gTo); this.p.set(this.pTo); this.low.reset(); this.high.reset(); for (const g of [this.dry, this.wet, this.width, this.level]) g.end(); }
}
class Width {
	constructor() { this.w = new Glide(); this.s = new Glide(); }
	set(p, jump) { this.w.set(p.width / 100, jump); this.s.set(p.swap ? -1 : 1, jump); }
	run(L, R) { if (this.w.left === 0 && this.s.left === 0 && this.w.v === 1) { if (this.s.v === 1) return; if (this.s.v === -1) { for (let i = 0; i < BLOCK; i++) { const x = L[i]; L[i] = R[i]; R[i] = x; } return; } } for (let i = 0; i < BLOCK; i++) { const w = this.w.next() * this.s.next(), m = (L[i] + R[i]) / 2, s = (L[i] - R[i]) / 2 * w; L[i] = m + s; R[i] = m - s; } }
	reset() { this.w.end(); this.s.end(); }
}
/** How many samples after the last of what went in something is still heard, down to 100 dB below. */
const TAILS = { eq: () => 12000, lowcut: () => 24000, highcut: () => 24000, comp: (p) => min(3 * RATE, p.release * 48 * 6), dist: () => 4800, delay: (p) => p.time * 48 * (2 + (p.feedback > 0 ? log(1e-5) / log(p.feedback / 100) : 0)), reverb: (p) => 24000 + p.decay * RATE * 1.7, width: () => 0 };
export const tailOf = (list) => list.reduce((n, f) => n + (f.on ? ceil(TAILS[f.kind](f)) : f.kind === "dist" ? DIST_LATE : 0), 0);
const KINDS = { eq: Eq, lowcut: Cut, highcut: Cut, comp: Comp, dist: Dist, delay: Echo2, reverb: Room, width: Width }, OTHER = { lowcut: "slope", highcut: "slope", dist: "shape", delay: "side" };
if (Object.keys(FX).some((k) => !KINDS[k])) throw new Error("an effect of sound-fx.mjs has no sound");
/** How many samples a row of effects is late; switched off ones too, so switching doesn't move anything. */
export const lateOf = (list) => list.reduce((n, f) => n + (f.kind === "dist" ? DIST_LATE : 0), 0);

const SWAP = 512;
/** One effect in its place. Switched off, taken away, put in or changed to another shape, it goes over to the new sound within 10 ms. */
class Slot {
	constructor(p, jump) { this.id = p.id; this.kind = p.kind; this.make(p); this.on = new Glide(); this.on.set(p.on || p.kind === "dist" ? 1 : 0, true); if (!jump) { this.on.v = 0; this.on.set(0, true); this.on.set(p.on || p.kind === "dist" ? 1 : 0); } this.hold = p.kind === "dist" && !jump; this.a = null; this.dying = false; this.old = null; this.fade = 0; this.p = p; }
	make(p) { this.fx = new KINDS[p.kind](p); this.fx.set(this.now(p), true); this.which = p[OTHER[p.kind]]; }
	now(p) { return p.kind === "dist" && !p.on ? { ...p, mix: 0 } : p; }
	set(p) { if (p === this.p) return; this.p = p; if (p[OTHER[p.kind]] !== this.which) { this.old = this.fx; this.make(p); this.fade = SWAP; this.hold = p.kind === "dist"; } else this.fx.set(this.now(p), false); this.on.set(p.on || p.kind === "dist" ? 1 : 0, false); }
	die() { this.dying = true; this.on.set(0, false); }
	get gone() { return this.dying && this.on.left === 0; } get tail() { return this.dying ? SWAP : tailOf([this.p]); }
	run(L, R) {
		const { on } = this; if (on.left === 0 && on.v === 0) { if (this.ran) { this.fx.reset(); this.ran = false; } return; } this.ran = true;
		if (this.hold) { this.hold = false; this.a ??= Array.from({ length: 4 }, () => new Float64Array(BLOCK)); const [l, r] = this.a; l.set(L); r.set(R); this.fx.run(l, r); if (this.fade > 0) this.old.run(L, R); return; } // a distortion comes out later than it goes in: nothing of it is heard before there is something
		if (on.left === 0 && this.fade === 0) { this.fx.run(L, R); return; }
		this.a ??= Array.from({ length: 4 }, () => new Float64Array(BLOCK)); const [l, r, x, y] = this.a; l.set(L); r.set(R); if (this.fade > 0) { x.set(L); y.set(R); this.old.run(x, y); } this.fx.run(L, R);
		if (this.fade > 0) { for (let i = 0; i < BLOCK; i++) { const u = max(0, this.fade - i) / SWAP; L[i] += (x[i] - L[i]) * u; R[i] += (y[i] - R[i]) * u; } this.fade -= BLOCK; if (this.fade <= 0) { this.fade = 0; this.old = null; } }
		if (on.left > 0) for (let i = 0; i < BLOCK; i++) { const u = on.next(); L[i] = l[i] + (L[i] - l[i]) * u; R[i] = r[i] + (R[i] - r[i]) * u; }
	}
	reset() { this.fx.reset(); this.on.end(); this.old = null; this.fade = 0; }
}
/** A row of effects. `set(list)`: from the next block on; an effect keeps its state by its id. */
export class Chain {
	constructor(list) { this.list = list; this.slots = list.map((p) => new Slot(p, true)); }
	set(list) {
		if (list === this.list) return; this.list = list; const old = this.slots, out = []; let i = 0;
		for (const p of list) { const at = old.findIndex((s, k) => k >= i && s.id === p.id && s.kind === p.kind && !s.dying); if (at < 0) { out.push(new Slot(p, false)); continue; } for (; i < at; i++) { old[i].die(); out.push(old[i]); } old[at].set(p); out.push(old[at]); i = at + 1; }
		for (; i < old.length; i++) { old[i].die(); out.push(old[i]); } this.slots = out;
	}
	get empty() { return this.slots.length === 0; }
	/** How long something is heard after the last of what went in, in samples. */
	get tail() { let t = 0; for (const s of this.slots) t += s.tail; return t; }
	run(L, R) { let gone = false; for (const s of this.slots) { s.run(L, R); if (s.gone) gone = true; } if (gone) this.slots = this.slots.filter((s) => !s.gone); }
	reset() { this.slots = this.slots.filter((s) => !s.dying); for (const s of this.slots) s.reset(); }
	/** Tells how many dB each compressor took away since the last time: calls fn(id, dB); returns the most. */
	less(fn) { let most = 0; for (const s of this.slots) if (s.kind === "comp") { const v = s.fx.less; s.fx.less = 0; fn?.(s.id, v); if (v < most) most = v; } return most; }
}

// --- limiter -----------------------------------------------------------------------------------------------------------------------------------------
const LOOK = 240;
/** How many samples later the limiter's sound comes out, also when it is switched off. */
export const LIMIT_LATE = LOOK - 1;
/**
 * Never lets a sample over the ceiling. It looks 5 ms ahead: the least gain any sample of these needs, evened out over the same 5 ms, so it is down in time and never jumps. Where nothing is too loud, every bit stays as it is.
 */
export class Limiter {
	constructor() { this.l = new Float64Array(LOOK); this.r = new Float64Array(LOOK); this.at = 0; this.e = new Float64Array(LOOK).fill(1); this.sum = LOOK; this.below = 0; this.env = 1; this.q = new Float64Array(LOOK + 1); this.t = new Float64Array(LOOK + 1); this.head = 0; this.tail = 0; this.time = 0; this.top = Infinity; this.wide = 0; this.less = 1; this.back = 1 - exp(-1 / (.08 * RATE)); }
	/** The ceiling in dB, or null for off. */
	set(ceiling, jump) { const v = ceiling === null ? Infinity : 10 ** (ceiling / 20) * (1 - 1e-7); if (v === this.top) return; this.was = jump ? v : max(v, this.top); this.wide = jump ? 0 : 2 * LOOK; this.top = v; }
	run(L, R) {
		const { l, r, e, q, t, top } = this, n = LOOK + 1;
		for (let i = 0; i < BLOCK; i++) {
			const x = L[i], y = R[i], p = max(abs(x), abs(y)), need = p > top ? top / p : 1, at = this.at, time = this.time++;
			if (this.head !== this.tail && t[this.head] <= time - LOOK) this.head = (this.head + 1) % n;
			if (need < 1) { while (this.head !== this.tail && q[(this.tail + n - 1) % n] >= need) this.tail = (this.tail + n - 1) % n; q[this.tail] = need; t[this.tail] = time; this.tail = (this.tail + 1) % n; }
			const least = this.head === this.tail ? 1 : q[this.head]; let env = this.env; env = least < env ? least : env + (least - env) * this.back; if (env > .999999 && least === 1) env = 1; this.env = env;
			const was = e[at]; e[at] = env; this.sum += env - was; if (was < 1) this.below--; if (env < 1) this.below++; if (this.below === 0) this.sum = LOOK;
			l[at] = x; r[at] = y; const o = at + 1 === LOOK ? 0 : at + 1; this.at = o; let a = l[o], b = r[o];
			if (this.below > 0) { const g = min(1, this.sum / LOOK); a *= g; b *= g; if (g < this.less) this.less = g; }
			let c = top; if (this.wide > 0) { this.wide--; c = this.was; } if (a > c) a = c; else if (a < -c) a = -c; if (b > c) b = c; else if (b < -c) b = -c; L[i] = a; R[i] = b;
		}
	}
	reset() { this.l.fill(0); this.r.fill(0); this.e.fill(1); this.sum = LOOK; this.below = 0; this.env = 1; this.head = this.tail = 0; this.less = 1; }
	/** How many dB it took away since the last time. */
	took() { const v = this.less >= 1 ? 0 : DB * log(this.less); this.less = 1; return v; }
}
