// Convolution, shimmer, freeze, echoes, grains and width: how they sound (docs/180-contract.md, docs/180-space.md). What they can be set to: space-list.mjs. The spaces themselves: space-made.mjs.
// None of these is late: the plain sound comes out in the block it went in.
import { RATE, BLOCK, paceOf } from "../sound-dsp.mjs";
import { LIST } from "./space-list.mjs";
import { Fourier, Impulse, blocksOf, framesOf, within } from "./space-made.mjs";
const { PI, abs, floor, ceil, min, max, round, sqrt, exp, log, sin, tan } = Math, GLIDE = 960, FADE = 2048, moved = () => paceOf() === BLOCK, power2 = (n) => 2 ** ceil(Math.log2(n)), block = () => new Float64Array(BLOCK), tiny = (x) => x < 1e-25 && x > -1e-25 ? 0 : x;
/** Plain and effect: both full in the middle, as in the other echoes. */
const plain = (m) => min(1, 2 - m / 50), wetness = (m) => min(1, m / 50);
/** The settings of an effect, each inside its bounds, written into `o`. */
const safe = (kind) => { const list = LIST[kind].params; return (p, o) => { for (const x of list) { const v = within(p[x[0]], x[2], x[3], x[4]); o[x[0]] = Array.isArray(x[6]) ? round(v) : v; } return o; }; };

// --- parts -------------------------------------------------------------------------------------------------------------------------------------------
/** A number that glides to where it is set. */
class Glide {
	constructor(time = GLIDE) { this.time = time; this.v = this.to = this.by = this.left = 0; }
	set(v, jump) { if (jump) { this.v = this.to = v; this.left = 0; } else if (v !== this.to) this.go(v, this.time); }
	go(v, time) { this.to = v; this.by = (v - this.v) / time; this.left = time; }
	next() { if (this.left > 0) { if (--this.left === 0) this.v = this.to; else this.v += this.by; } return this.v; }
	end() { this.v = this.to; this.left = 0; }
}
const ONES = block().fill(1), IN = 240;
/** An effect that is switched on in the middle of a sound would hear it begin with a jump and repeat that click. The engine says when that is (`begin`): then what goes in comes up within 5 ms. */
class Entry {
	constructor() { this.v = block(); this.n = IN; }
	begin() { this.n = 0; }
	next() { if (this.n >= IN) return ONES; for (let i = 0; i < BLOCK; i++) { const u = min(1, this.n++ / IN); this.v[i] = u * u * (3 - 2 * u); } return this.v; }
	reset() { this.n = IN; }
}
/** A number from 0 to 1 by chance, the same each time for the same three whole numbers: what happens at a place of the timeline goes by this, not by what came before. */
const chance = (a, b, c) => { let t = Math.imul(a, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b) ^ Math.imul(c + 1, 0xc2b2ae35); t = Math.imul(t ^ t >>> 15, 0x2c1b3c6d); t = Math.imul(t ^ t >>> 12, 0x297a2d39); return ((t ^ t >>> 15) >>> 0) / 2 ** 32; };
/**
 * Work that is done once in a block comes out a little different when the blocks lie elsewhere, and they do when playing starts in the middle. Here `work(l, r)` always gets the 128 samples between two multiples of 128 of the timeline,
 * wherever the engine's blocks begin. So what it makes is heard 128 samples (2.7 ms) later; the plain sound isn't.
 */
class Even {
	constructor(work) { this.work = work; this.il = block(); this.ir = block(); this.ol = block(); this.or = block(); this.o = 0; this.fresh = true; }
	/** The next sample is the n-th of the timeline. Returns where the piece begins that it lies in. */
	at(n) { if (this.fresh) this.o = (n % BLOCK + BLOCK) % BLOCK; return n - this.o; }
	run(L, R, v, l, r) { const { il, ir, ol, or } = this; let { o } = this; this.fresh = false; for (let i = 0; i < BLOCK; i++) { l[i] = ol[o]; r[i] = or[o]; il[o] = v[i] * L[i]; ir[o] = v[i] * R[i]; if (++o === BLOCK) { o = 0; ol.set(il); or.set(ir); this.work(ol, or); } } this.o = o; }
	reset() { for (const x of [this.il, this.ir, this.ol, this.or]) x.fill(0); this.o = 0; this.fresh = true; }
}
/** Low or high pass for two channels, 12 dB an octave, steady while its frequency glides (state variable, trapezoid). */
class Pass {
	constructor(high) { this.high = high; this.f = this.to = 1000; this.by = 1; this.left = 0; this.s = new Float64Array(4); this.sums(); }
	set(f, jump) { if (jump) { this.f = this.to = f; this.left = 0; this.sums(); } else if (f !== this.to) { this.to = f; this.left = GLIDE / 16; this.by = (f / this.f) ** (16 / GLIDE); } }
	sums() { const g = tan(PI * min(this.f, 22000) / RATE); this.a1 = 1 / (1 + g * (g + Math.SQRT2)); this.a2 = g * this.a1; this.a3 = g * this.a2; }
	run(l, r) {
		const s = this.s; let p = s[0], q = s[1], t = s[2], u = s[3]; const { high } = this;
		for (let i = 0; i < BLOCK;) {
			let e = BLOCK; if (this.left > 0) { if (--this.left === 0) this.f = this.to; else this.f *= this.by; this.sums(); e = i + 16; } const { a1, a2, a3 } = this;
			if (high) for (; i < e; i++) { const x = l[i], v = x - q, a = a1 * p + a2 * v, b = q + a2 * p + a3 * v; p = 2 * a - p; q = 2 * b - q; l[i] = x - Math.SQRT2 * a - b; const y = r[i], w = y - u, c = a1 * t + a2 * w, d = u + a2 * t + a3 * w; t = 2 * c - t; u = 2 * d - u; r[i] = y - Math.SQRT2 * c - d; }
			else for (; i < e; i++) { const v = l[i] - q, a = a1 * p + a2 * v, b = q + a2 * p + a3 * v; p = 2 * a - p; q = 2 * b - q; l[i] = b; const w = r[i] - u, c = a1 * t + a2 * w, d = u + a2 * t + a3 * w; t = 2 * c - t; u = 2 * d - u; r[i] = d; }
		}
		s[0] = tiny(p); s[1] = tiny(q); s[2] = tiny(t); s[3] = tiny(u);
	}
	reset() { this.s.fill(0); if (this.left) { this.left = 0; this.f = this.to; this.sums(); } }
}
/** Counts along the timeline, block by block. `on(every)`: whether a multiple of that many samples lies in this block. */
class Count {
	constructor() { this.n = 0; }
	on(every) { return (-this.n % every + every) % every < BLOCK; }
	reset() { this.n = 0; }
}
/** A place in the past that goes over to another place without a click. In each block: `begin`, `read` as many lines as there are, `done`. */
class Place {
	constructor() { this.d = this.next = this.old = 0; this.fade = 0; this.waits = false; }
	set(d, jump) { this.next = d; this.waits = moved(); if (jump) this.end(); }
	/** What a line or a modulator moves goes over only from one multiple of FADE of the timeline to the next (`on`), or it would go by when it last did. */
	begin(on) { if (this.fade === 0 && this.next !== this.d && (on || !this.waits)) { this.old = this.d; this.d = this.next; this.fade = FADE; } }
	/** What the line `b` held that long ago, for the block at w. */
	read(b, w, o) { const n = b.length - 1, { fade } = this; let a = w - this.d & n; if (a + BLOCK <= n + 1) for (let i = 0; i < BLOCK; i++) o[i] = b[a + i]; else for (let i = 0; i < BLOCK; i++) o[i] = b[a + i & n]; if (fade > 0) { a = w - this.old; for (let i = 0; i < BLOCK; i++) { const u = (fade - i) / FADE, v = u * u * (3 - 2 * u); o[i] += (b[a + i & n] - o[i]) * v; } } }
	done() { if (this.fade > 0) this.fade -= BLOCK; }
	end() { this.d = this.next; this.fade = 0; }
}
const put = (b, w, x) => { const n = b.length - 1, a = w & n; if (a + BLOCK <= n + 1) for (let i = 0; i < BLOCK; i++) b[a + i] = x[i]; else for (let i = 0; i < BLOCK; i++) b[a + i & n] = x[i]; };
/** A pause for two channels, 0 to 250 ms. */
class Before {
	constructor() { this.b = [new Float64Array(16384), new Float64Array(16384)]; this.at = new Place(); this.w = 0; }
	set(ms, jump) { this.at.set(round(ms * 48), jump); }
	run(l, r, on) { const { at, b, w } = this; put(b[0], w, l); put(b[1], w, r); at.begin(on); if (at.d !== 0 || at.fade > 0) { at.read(b[0], w, l); at.read(b[1], w, r); at.done(); } this.w = w + BLOCK & 16383; }
	reset() { this.b[0].fill(0); this.b[1].fill(0); this.at.end(); }
}
/** The last step of every effect here: how wide, and how much of it beside the plain sound. */
class Out {
	constructor() { this.dry = new Glide(); this.wet = new Glide(); this.wide = new Glide(); }
	set(mix, width, jump) { this.dry.set(plain(mix), jump); this.wet.set(wetness(mix), jump); this.wide.set(width / 100, jump); }
	run(L, R, l, r) { const { dry, wet, wide } = this; for (let i = 0; i < BLOCK; i++) { const d = dry.next(), w = wet.next(), m = (l[i] + r[i]) / 2, s = (l[i] - r[i]) / 2 * wide.next(); L[i] = d * L[i] + w * (m + s); R[i] = d * R[i] + w * (m - s); } }
	reset() { this.dry.end(); this.wet.end(); this.wide.end(); }
}

// --- convolution -------------------------------------------------------------------------------------------------------------------------------------
/**
 * The start of the response (1024 samples) is worked out in pieces of one block, so nothing is late; from there to 4096 in pieces of 512, each worked out in the 4 blocks before it is heard: that is a quarter of the sums.
 * The rest is in pieces of 2048: what came in is transformed once every 16 blocks, and that work, with the sums for every piece, is cut into small units which are spread over the 16 blocks until it is needed. Both channels go through one transform, left as the real and right as the imaginary part.
 * In long spaces what comes after 16384 is in pieces of 8192 (class Far), spread over 64 blocks: again a quarter of the sums. Another space that is made while one sounds begins without them and goes over to them at the next multiple of 8192: both ways give the same sound.
 */
const PIECE = 2048, TURNS = PIECE / BLOCK, MID = 512, BEATS = MID / BLOCK, HEADS = 2 * MID / BLOCK, MIDS = 2 * PIECE / MID - 2, WIDTH = 4 * (PIECE + 1);
const BIG = 8192, ROUND = BIG / BLOCK, FOUR = BIG / PIECE, NEAR = 2 * FOUR - 2, ENOUGH = NEAR + 20, WIDER = 4 * (BIG + 1), farsOf = (tails) => tails < ENOUGH ? 0 : ceil((tails - NEAR) / FOUR); // below ENOUGH the two large transforms cost more than they save
let SMALL = null, MIDDLE = null, LARGE = null, HUGE = null; const re2 = new Float64Array(2 * MID), im2 = new Float64Array(2 * MID);
/** The two spectra inside one transform: for each frequency left (re, im), right (re, im). */
function split(re, im, n, out, by, from = 0, to = n / 2 + 1) { for (let k = from, o = 4 * from; k < to; k++, o += 4) { const q = n - k & n - 1, a = re[k], b = im[k], c = re[q], d = im[q]; out[o] = (a + c) * by; out[o + 1] = (b - d) * by; out[o + 2] = (b + d) * by; out[o + 3] = (c - a) * by; } }
/** And back into one, in the order the transform begins with; `y` holds those from `from` on. To go backwards, the caller hands it the two parts the other way round. */
function join(y, n, turn, re, im, from = 0, to = n / 2 + 1) { for (let k = from, o = 0; k < to; k++, o += 4) { const a = y[o], b = y[o + 1], c = y[o + 2], d = y[o + 3], p = turn[k], q = turn[n - k & n - 1]; re[q] = a + d; im[q] = c - b; re[p] = a - d; im[p] = b + c; } }
function times(y, x, h, from = 0, to = y.length) { for (let i = from, o = 0; i < to; i += 4, o += 4) { const a = x[i], b = x[i + 1], c = h[i], d = h[i + 1], e = x[i + 2], f = x[i + 3], g = h[i + 2], k = h[i + 3]; y[o] += a * c - b * d; y[o + 1] += a * d + b * c; y[o + 2] += e * g - f * k; y[o + 3] += e * k + f * g; } }
/** The same with two pieces at once, added in the same order: `y` is fetched and put away half as often. */
function twice(y, x, h, x2, h2, from, to) {
	for (let i = from, o = 0; i < to; i += 4, o += 4) {
		const a = x[i], b = x[i + 1], c = h[i], d = h[i + 1], e = x[i + 2], f = x[i + 3], g = h[i + 2], k = h[i + 3], a2 = x2[i], b2 = x2[i + 1], c2 = h2[i], d2 = h2[i + 1], e2 = x2[i + 2], f2 = x2[i + 3], g2 = h2[i + 2], k2 = h2[i + 3];
		y[o] = y[o] + (a * c - b * d) + (a2 * c2 - b2 * d2); y[o + 1] = y[o + 1] + (a * d + b * c) + (a2 * d2 + b2 * c2); y[o + 2] = y[o + 2] + (e * g - f * k) + (e2 * g2 - f2 * k2); y[o + 3] = y[o + 3] + (e * k + f * g) + (e2 * k2 + f2 * g2);
	}
}
const STRIP = 1024, GROUP = 2, strip = () => new Float64Array(4 * (STRIP + 1)), unitsOf = (n, size) => (ceil(n / GROUP) + 1) * size / 2 / STRIP;
/** Unit u of the sums for a transform of F: a strip of the spectrum with up to 2 of the n pieces in `list` (from `at` on), and when all are in it goes into re and im. Strip by strip, for then all of it stays near in memory. Gives what it costs. */
function sums(u, n, list, at, past, top, of, y, F, re, im, { sum, join: joined }) {
	const groups = ceil(n / GROUP), g = u % (groups + 1), m = past.length, from = (u - g) / (groups + 1) * STRIP, to = from + STRIP === F.n / 2 ? from + STRIP + 1 : from + STRIP, end = min(n, (g + 1) * GROUP); if (g === groups) { join(y, F.n, F.turn, re, im, from, to); return joined; } if (g === 0) y.fill(0);
	let i = g * GROUP; for (; i + 1 < end; i += 2) { const p = list[at + i], q = list[at + i + 1]; twice(y, past[(top - p + m) % m], of[p], past[(top - q + m) % m], of[q], 4 * from, 4 * to); } if (i < end) { const p = list[at + i]; times(y, past[(top - p + m) % m], of[p], 4 * from, 4 * to); } return (end - g * GROUP) * sum;
}
/** An impulse response ready to be used: its pieces as spectra. */
class Space { constructor() { this.head = Array.from({ length: HEADS }, () => new Float32Array(4 * (BLOCK + 1))); this.mid = Array.from({ length: MIDS }, () => new Float32Array(4 * (MID + 1))); this.tail = []; this.far = []; this.nm = this.nt = this.nf = this.made = 0; this.gain = 0; this.keep = 0; } grow(n) { while (this.tail.length < n) this.tail.push(new Float32Array(WIDTH)); while (this.far.length < farsOf(n)) this.far.push(new Float32Array(WIDER)); return this; } }
/** So often, in samples of the timeline, another space may begin to be made while a line or a modulator moves it: a power of two times PIECE in which it is made and has gone over. So which space is heard goes by the place, not by when the last was ready. */
const turnOf = (v) => PIECE * power2(blocksOf(v[0], v[1], v[2]) / TURNS + 4);
const tailsOf = (v) => max(0, ceil(framesOf(v[0], v[1], v[2]) / PIECE) - 2);
/** Makes one, a little of it with every `step`. */
class Maker {
	constructor() { const A = (n) => new Float64Array(n); this.imp = new Impulse(); this.l = A(PIECE); this.r = A(PIECE); this.x = A(2 * PIECE); this.y = A(2 * PIECE); this.re = A(2 * PIECE); this.im = A(2 * PIECE); this.sl = [0, 1, 2, 3].map((i) => this.l.subarray(512 * i)); this.sr = [0, 1, 2, 3].map((i) => this.r.subarray(512 * i)); this.big = null; this.job = -1; }
	begin(to, v) { this.to = to; this.imp.start(v[0], v[1], v[2], v[3]); this.pieces = ceil(this.imp.frames / PIECE); this.k = 0; this.have = 0; to.grow(max(0, this.pieces - 2)); to.nm = min(2, this.pieces) * PIECE / MID - 2; to.nt = max(0, this.pieces - 2); to.nf = farsOf(to.nt); to.made = 0; this.job = -1; if (to.nf > 0) { HUGE ??= new Fourier(2 * BIG); this.big ??= Array.from({ length: 4 }, () => new Float64Array(2 * BIG)); } to.keep = this.imp.keep; }
	/** True when it is ready; only its pieces of 8192 may still need some `more`. */
	step() {
		const { imp, l, r, x, y, re, im, to, k } = this; if (this.job >= 0) this.more(); imp.fill(this.sl[this.have / 512], this.sr[this.have / 512], imp.work); this.have += imp.work; if (this.have < PIECE) return false; this.have = 0; x.fill(0); y.fill(0);
		if (k < 2) {
			if (k === 0) for (let j = 0; j < HEADS; j++) { for (let i = 0; i < BLOCK; i++) { x[i] = l[j * BLOCK + i]; y[i] = r[j * BLOCK + i]; } SMALL.load(x, y, re, im); SMALL.all(re, im); split(re, im, 2 * BLOCK, to.head[j], .5 / (2 * BLOCK)); }
			for (let j = k === 0 ? 2 : 0; j < PIECE / MID; j++) { for (let i = 0; i < MID; i++) { x[i] = l[j * MID + i]; y[i] = r[j * MID + i]; } MIDDLE.load(x, y, re, im); MIDDLE.all(re, im); split(re, im, 2 * MID, to.mid[k * PIECE / MID + j - 2], .5 / (2 * MID)); }
		}
		else { x.set(l); y.set(r); LARGE.load(x, y, re, im); LARGE.all(re, im); split(re, im, 2 * PIECE, to.tail[k - 2], .5 / (2 * PIECE)); if (to.nf > 0 && k - 2 >= NEAR) this.collect(k - 2 - NEAR); }
		if (++this.k < this.pieces) return false; to.gain = imp.gain; return true;
	}
	/** Four pieces of 2048 are one of 8192. */
	collect(n) {
		const { l, r, big } = this, [x, y, re, im] = big, at = n % FOUR; x.set(l, at * PIECE); y.set(r, at * PIECE); if (at < FOUR - 1 && this.k < this.pieces - 1) return; x.fill(0, (at + 1) * PIECE); y.fill(0, (at + 1) * PIECE);
		while (this.job >= 0) this.more(); HUGE.load(x, y, re, im); this.job = 0;
	}
	/** A quarter of the transform of such a piece. */
	more() { const [, , re, im] = this.big, { to } = this; for (let i = 0; i < 7; i++) { if (this.job < HUGE.steps) { HUGE.step(this.job++, re, im); continue; } split(re, im, 2 * BIG, to.far[to.made++], .5 / (2 * BIG)); this.job = -1; return; } }
}
const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3], copy = (a, b) => { for (let i = 0; i < 4; i++) a[i] = b[i]; }, kept = new Map();
let maker = null;
/** The space for these settings at once; the last few are kept, for all who use them. */
function spaceFor(v) { const key = v.join(); let s = kept.get(key); if (s) { kept.delete(key); kept.set(key, s); return s; } maker ??= new Maker(); s = new Space(); s.grow(tailsOf(v)); maker.begin(s, v); while (!maker.step()); while (maker.job >= 0) maker.more(); kept.set(key, s); if (kept.size > 6) kept.delete(kept.keys().next().value); return s; }

/**
 * Three pieces of what came in, for a transform F of two of them while the third is filled. Each piece lies in 16 rows, sample i in row i % 16: a 16th of the transform begins with one row of each, so it finds all of them together.
 * In one long line they would be 16 samples apart, each in another corner of the memory: with many tracks fetching them cost more than the sums.
 */
class Rows {
	constructor(F) { this.F = F; this.row = F.n / 32; this.x = [0, 1].map(() => new Float32Array(3 * F.n / 2)); this.at = 0; }
	/** The next piece begins; what is loaded from now on are the two before it. */
	next() { this.at = (this.at + 1) % 3; }
	/** A block that begins at sample i of its piece. */
	put(i, l, r) { const { row } = this, [x, y] = this.x, from = this.at * 16 * row + i / 16; for (let k = 0; k < BLOCK; k++) { const at = from + (k & 15) * row + (k >> 4); x[at] = l[k]; y[at] = r[k]; } }
	/** The 16th u of the transform's beginning. */
	load(u, re, im) { const { row, F: { turn } } = this, [x, y] = this.x, i = 2 * row * u, from = (turn[i] & 15) * row, a = (this.at + 1) % 3 * 16 * row + from, b = (this.at + 2) % 3 * 16 * row + from - row; for (let k = i, to = i + 2 * row; k < to; k++) { const c = turn[k] >> 4, at = c < row ? a + c : b + c; re[k] = x[at]; im[k] = y[at]; } }
	clear() { for (const x of this.x) x.fill(0); this.at = 0; }
}
/** What the parts of the work cost, in microseconds as measured: so each block gets about the same. For the pieces of 2048 (`BEAT`: the middle in each of its 4 blocks, which is done beside them) and for those of 8192; `split`: one of SPLITS parts, `sum`: one piece in one strip. */
const SPLITS = 4, COST = { step: 1.4, split: 1, sum: 2.7, join: 4.5 }, WIDE = { step: 6.5, split: 4.5, sum: 3.3, join: 8 }, BEAT = [6.1, 3.9, 3.7, 5.1], BEFORE = Array.from({ length: TURNS + 1 }, (_, k) => BEAT.reduce((n, c, i) => n + c * floor((k + BEATS - 1 - i) / BEATS), 0)), dearOf = (F, c) => F.steps * c.step + SPLITS * c.split, backOf = (F, n, c) => F.steps * c.step + F.n / 2 / STRIP * (n * c.sum + c.join);
/** One of the parts in which a transform that is done goes into its two spectra. */
const splitPart = (u, re, im, n, out) => split(re, im, n, out, .5, u * n / 2 / SPLITS, u === SPLITS - 1 ? n / 2 + 1 : (u + 1) * n / 2 / SPLITS);
/** The far end of a long space, in pieces of 8192: what came in up to one multiple of 8192 of the timeline is worked out in the 64 blocks after it and heard in the 64 after those. `heard` and `soon`: the space whose far end is in these and in the next 64 blocks, or null. */
class Far {
	constructor() { HUGE ??= new Fourier(2 * BIG); const B = () => new Float64Array(2 * BIG); this.rows = new Rows(HUGE); this.w = [[B(), B()], [B(), B()]]; this.y = strip(); this.past = []; this.loud = []; this.list = new Uint16Array(256); this.n = 0; this.clear(); }
	clear() { this.rows.clear(); this.loud.fill(0); this.now = this.wait = this.units = this.did = this.first = this.sums = this.cost = this.spent = 0; this.some = this.was = this.any = this.sounds = false; this.heard = this.soon = null; this.sure = Infinity; }
	/** Room for n more of the past, in the order it came. What is older than the last `had` pieces of 2048 was forgotten there, so it must not be heard here either: a space longer than that (`sure`) waits until all of the past is new. */
	grow(n, had, fresh) {
		const old = this.past.length, more = max(0, n - old), m = old + more, at = (i) => (this.n + 1 + i) % old; if (more > 0) { this.past = Array.from({ length: m }, (_, i) => i < more ? new Float32Array(WIDER) : this.past[at(i - more)]); this.loud = Array.from({ length: m }, (_, i) => i < more ? 0 : this.loud[at(i - more)]); this.n = m - 1; }
		if (!fresh) { this.sure = min(this.sure, had); this.wait = m + 2; }
	}
	/** Only this space is heard from now on. */
	only(s) { if (this.heard !== s) this.heard = null; if (this.soon !== s) { this.soon = null; if (this.did >= this.first) this.did = this.units; else this.units = this.first; } }
	/** At each multiple of 8192: what has to be worked out in the next 64 blocks, for the space s. */
	begin(s) {
		const { list, loud } = this, m = this.past.length, heard = this.some || this.was; this.was = this.some; this.some = false; this.heard = this.soon; this.sounds = this.any; this.now ^= 1; this.soon = null; this.any = false; this.rows.next(); this.n = (this.n + 1) % m; loud[this.n] = heard ? 1 : 0;
		this.did = this.sums = 0; this.spent = 0; this.first = heard ? HUGE.steps + SPLITS : 0; this.cost = heard ? dearOf(HUGE, WIDE) : 0; this.units = this.first; if (this.wait > 0 && --this.wait === 0) this.sure = Infinity;
		if (s.nf > 0 && s.made === s.nf && s.nt <= this.sure) { this.soon = s; for (let p = 0; p < s.nf; p++) if (loud[(this.n - p + m) % m]) list[this.sums++] = p; if (this.sums > 0) { this.any = true; this.units += unitsOf(this.sums, HUGE.n) + HUGE.steps; this.cost += backOf(HUGE, this.sums, WIDE); } }
	}
	/** The next unit of it; gives what it costs. */
	unit() {
		const [re, im] = this.w[this.now], N = 2 * BIG; let u = this.did++;
		if (u < this.first) {
			if (u < 16) this.rows.load(u, re, im); if (u < HUGE.steps) { HUGE.step(u, re, im); return WIDE.step; } splitPart(u - HUGE.steps, re, im, N, this.past[this.n]); return WIDE.split;
		}
		u -= this.first; const all = unitsOf(this.sums, N); if (u < all) return sums(u, this.sums, this.list, 0, this.past, this.n, this.soon.far, this.y, HUGE, re, im, WIDE); HUGE.step(u - all, im, re); return WIDE.step;
	}
	/** What comes in with block g of 64 is kept. */
	take(l, r, g, heard) {
		if (heard) this.some = true; this.rows.put(g * BLOCK, l, r);
	}
	/** A 64th of the work. Its units are large: gives how much more than that is done now, so that the pieces of 2048 can do less in this block. */
	work(g) { const until = this.cost * (g + 1) / ROUND - 1e-9; while (this.did < this.units && (this.spent < until || g === ROUND - 1)) this.spent += this.unit(); return this.spent - until; }
	/** The far end of the space s in block g, at this loudness. */
	add(s, l, r, g, by, step) { if (this.heard !== s || !this.sounds) return; const [a, b] = this.w[this.now ^ 1], at = BIG + g * BLOCK; for (let i = 0; i < BLOCK; i++) { const v = by + step * i; l[i] += v * a[at + i]; r[i] += v * b[at + i]; } }
}

const STILL = 0, MAKING = 1, READY = 2, BOTH = 3, OVER = 4;
/** Two channels through a space (left through left, right through right), in place, nothing late. Another space is made while the old one sounds, then goes over within 43 ms. */
export class Convolver {
	constructor() {
		SMALL ??= new Fourier(2 * BLOCK); MIDDLE ??= new Fourier(2 * MID); LARGE ??= new Fourier(2 * PIECE); const B = () => new Float64Array(2 * PIECE), S = () => new Float64Array(2 * BLOCK); this.rows = new Rows(LARGE); this.h = [S(), S()]; this.re = B(); this.im = B();
		this.past = Array.from({ length: HEADS }, () => new Float32Array(4 * (BLOCK + 1))); this.loud = new Uint8Array(HEADS); this.hw = 0; this.sr = S(); this.si = S(); this.sy = new Float64Array(4 * (BLOCK + 1));
		// the middle: what came in by pieces of 512, and for up to two spaces what they make of it, heard now (`outs`) and in the next 4 blocks (`soon`); `of`: which space it is from
		const M = () => ({ of: null, y: new Float64Array(4 * (MID + 1)), l: new Float64Array(2 * MID), r: new Float64Array(2 * MID) }); this.m = [0, 1].map(() => new Float64Array(2 * MID)); this.near = Array.from({ length: MIDS }, () => new Float32Array(4 * (MID + 1))); this.nearLoud = new Uint8Array(MIDS); this.nw = 0; this.outs = [M(), M()]; this.soon = [M(), M()];
		this.end = null; this.far = []; this.farLoud = []; this.fw = 0; this.y = strip(); this.ready = [[B(), B()], [B(), B()]]; this.next = [[B(), B()], [B(), B()]]; this.full = [false, false]; this.fill = [false, false];
		this.list = new Uint16Array(1024); this.count = [0, 0]; this.which = [null, null]; this.now = this.then = this.own = this.maker = null; this.count = new Count(); this.waits = false; this.v = [-1, 0, 0, 0]; this.to = [-1, 0, 0, 0]; this.made = [-1, 0, 0, 0]; this.clear();
	}
	clear() { this.end?.clear(); this.units = this.did = this.cost = this.spent = this.g = this.sets = this.first = this.slot = 0; this.some = this.someOld = this.was = this.tone = this.toneOld = false; this.nearLoud.fill(0); for (const o of [...this.outs, ...this.soon]) o.of = null; this.state = STILL; this.then = null; this.count.reset(); this.fresh = true; }
	/** The large pieces lie between multiples of PIECE of the timeline, the largest between those of BIG. `g`: which of the 64 blocks of BIG comes next. */
	at(n) { this.count.n = n; if (this.fresh) this.g = floor((n % BIG + BIG) % BIG / BLOCK); }
	/** space, size, decay, variation. */
	set(a, b, c, d, jump) {
		const t = this.to; this.waits = moved(); if (!jump && t[0] === a && t[1] === b && t[2] === c && t[3] === d) return; t[0] = a; t[1] = b; t[2] = c; t[3] = d; const n = tailsOf(t); if (n > this.far.length) { const had = this.end === null ? 0 : this.far.length; this.grow(n); if (farsOf(n) > 0) { this.end ??= new Far(); this.end.grow(farsOf(n), had, this.fresh); } }
		if (jump) { this.now = spaceFor(t); copy(this.v, t); this.state = STILL; return; } if (this.state === STILL && same(t, this.v)) return; this.maker ??= new Maker(); this.own ??= [new Space(), new Space()]; for (const s of this.own) s.grow(n);
	}
	/** Room for more of the past, in the order it came. */
	grow(n) { const old = this.far.length, more = n - old, at = (i) => (this.fw + 1 + i) % old; this.far = Array.from({ length: n }, (_, i) => i < more ? new Float32Array(WIDTH) : this.far[at(i - more)]); this.farLoud = Array.from({ length: n }, (_, i) => i < more ? 0 : this.farLoud[at(i - more)]); this.fw = n - 1; }
	get keep() { return (this.state === OVER ? this.then : this.now).keep; }
	/** What has to be worked out in the next 16 blocks. */
	plan() {
		const { end, g } = this, { ready, next, full, fill, list, which, count } = this; for (let c = 0; c < 2; c++) { const t = ready[c]; ready[c] = next[c]; next[c] = t; full[c] = fill[c]; fill[c] = false; }
		if (this.state === READY) this.state = BOTH; else if (this.state === BOTH) this.state = OVER; else if (this.state === OVER) { this.state = STILL; this.now = this.then; this.then = null; this.end?.only(this.now); copy(this.v, this.made); const t = ready[0]; ready[0] = ready[1]; ready[1] = t; full[0] = full[1]; full[1] = false; }
		// what the far end works out for the time these pieces are heard in is not worked out here too
		if (end !== null && g === 0) end.begin(this.then !== null && this.state >= BOTH ? this.then : this.now); const long = end === null ? null : g === ROUND - TURNS ? end.soon : end.heard;
		const heard = this.some || this.someOld, { far, farLoud } = this, m = far.length; this.someOld = this.some; this.some = false; this.first = this.did = this.sets = this.cost = this.spent = 0;
		if (m) { this.fw = (this.fw + 1) % m; farLoud[this.fw] = heard ? 1 : 0; if (heard) { this.first = LARGE.steps + SPLITS; this.cost = dearOf(LARGE, COST); } }
		this.units = this.first; let at = 0; for (let c = 0; c < 2; c++) { const s = c ? this.state === BOTH || this.state === OVER ? this.then : null : this.state === OVER ? null : this.now; let n = 0; if (s) for (let p = 0, most = min(m, s === long ? NEAR : s.nt); p < most; p++) if (farLoud[(this.fw - p + m) % m]) { list[at++] = p; n++; } if (n) { which[this.sets] = s; count[this.sets] = n; if (this.sets++ === 0) this.slot = c; this.units += unitsOf(n, 2 * PIECE) + LARGE.steps; this.cost += backOf(LARGE, n, COST); fill[c] = true; } }
		this.rows.next();
	}
	/** One unit of that work; gives what it costs. */
	unit(u) {
		if (u < this.first) {
			const { re, im } = this; if (u < 16) this.rows.load(u, re, im); if (u < LARGE.steps) { LARGE.step(u, re, im); return COST.step; } splitPart(u - LARGE.steps, re, im, 2 * PIECE, this.far[this.fw]); return COST.split;
		}
		u -= this.first; let c = 0, at = 0, all = unitsOf(this.count[0], 2 * PIECE); if (u >= all + LARGE.steps) { u -= all + LARGE.steps; at = this.count[0]; c = 1; all = unitsOf(this.count[1], 2 * PIECE); }
		const to = this.next[this.slot + c]; if (u < all) return sums(u, this.count[c], this.list, at, this.far, this.fw, this.which[c].tail, this.y, LARGE, to[0], to[1], COST); LARGE.step(u - all, to[1], to[0]); return COST.step;
	}
	/** The middle, a part of its work in each of 4 blocks: what came in is transformed, then the sums in two halves, then back. */
	middle(k) {
		const beat = k % BEATS, { near, nearLoud } = this;
		if (beat === 0) {
			const t = this.outs; this.outs = this.soon; this.soon = t; const q = k / BEATS, last = q === PIECE / MID - 1, { state } = this, [a, b] = this.soon, heard = this.tone || this.toneOld; this.toneOld = this.tone; this.tone = false;
			// which spaces are heard in the next 4 blocks: as now, but where the next piece of 2048 begins, they go over from one to the other or have done so
			a.of = state === OVER && last ? this.then : this.now; b.of = state === OVER && !last || state === BOTH && last ? this.then : null;
			this.nw = (this.nw + 1) % MIDS; nearLoud[this.nw] = heard ? 1 : 0; if (heard) { MIDDLE.load(this.m[0], this.m[1], re2, im2); MIDDLE.all(re2, im2); split(re2, im2, 2 * MID, near[this.nw], .5); } for (const x of this.m) x.copyWithin(0, MID); return;
		}
		for (const o of this.soon) {
			const s = o.of; if (s === null) continue; if (beat === BEATS - 1) { if (o.any) { join(o.y, 2 * MID, MIDDLE.turn, o.l, o.r); MIDDLE.all(o.r, o.l); } else o.of = null; continue; }
			if (beat === 1) { o.y.fill(0); o.any = false; } for (let p = beat === 1 ? 0 : MIDS / 2; p < min(s.nm, beat === 1 ? MIDS / 2 : MIDS); p++) { const i = (this.nw - p + MIDS) % MIDS; if (nearLoud[i]) { times(o.y, near[i], s.mid[p]); o.any = true; } }
		}
	}
	/** The start of the response and its middle, for this block. */
	start(s, k, l, r, by, step) {
		const { sy, sr, si } = this; if (this.end !== null) this.end.add(s, l, r, this.g, s.gain * by, s.gain * step); for (const o of this.outs) if (o.of === s) { const { l: a, r: b } = o, at = MID + k % BEATS * BLOCK; for (let i = 0; i < BLOCK; i++) { const g = s.gain * (by + step * i); l[i] += g * a[at + i]; r[i] += g * b[at + i]; } }
		sy.fill(0); let any = false; for (let p = 0; p < HEADS; p++) { const k = this.hw - p & HEADS - 1; if (this.loud[k]) { times(sy, this.past[k], s.head[p]); any = true; } } if (!any) return; join(sy, 2 * BLOCK, SMALL.turn, sr, si); SMALL.all(si, sr);
		for (let i = 0; i < BLOCK; i++) { const g = s.gain * (by + step * i); l[i] += g * sr[BLOCK + i]; r[i] += g * si[BLOCK + i]; }
	}
	run(l, r) {
		const { h, g, end } = this, k = g % TURNS; this.fresh = false; if (k === 0) this.plan(); this.middle(k); let heard = false; for (let i = 0; i < BLOCK; i++) if (l[i] !== 0 || r[i] !== 0) { heard = true; break; }
		const at = PIECE + k * BLOCK, half = MID + k % BEATS * BLOCK; this.rows.put(k * BLOCK, l, r); for (let c = 0; c < 2; c++) { const s = c ? r : l, M = this.m[c], H = h[c]; for (let i = 0; i < BLOCK; i++) { H[i] = H[BLOCK + i]; H[BLOCK + i] = M[half + i] = s[i]; } }
		this.hw = this.hw + 1 & HEADS - 1; const loud = heard || this.was; this.was = heard; this.loud[this.hw] = loud ? 1 : 0; if (heard) this.some = this.tone = true; if (loud) { SMALL.load(h[0], h[1], this.sr, this.si); SMALL.all(this.sr, this.si); split(this.sr, this.si, 2 * BLOCK, this.past[this.hw], .5); }
		if (end !== null) end.take(l, r, g, heard); for (let i = 0; i < BLOCK; i++) l[i] = r[i] = 0; const over = this.state === OVER, u = k / TURNS, step = 1 / PIECE;
		if (over) { this.start(this.now, k, l, r, 1 - u, -step); this.start(this.then, k, l, r, u, step); } else this.start(this.now, k, l, r, 1, 0);
		for (let c = 0; c < 2; c++) if (this.full[c] && (c === 0 || over)) { const [a, b] = this.ready[c], loud = (c ? this.then : this.now).gain, p = over ? c ? u : 1 - u : 1, q = over ? c ? step : -step : 0; for (let i = 0; i < BLOCK; i++) { const v = loud * (p + q * i); l[i] += v * a[at + i]; r[i] += v * b[at + i]; } }
		const until = (k + 1) / TURNS * (this.cost + BEFORE[TURNS]) - BEFORE[k + 1] - (end === null ? 0 : end.work(g)); while (this.did < this.units && (this.spent < until || k === TURNS - 1)) this.spent += this.unit(this.did++); this.g = (g + 1) % ROUND;
		if (this.state === STILL && !same(this.to, this.v) && (!this.waits || this.count.on(turnOf(this.to)))) { this.then = this.own[0] === this.now ? this.own[1] : this.own[0]; copy(this.made, this.to); this.maker.begin(this.then, this.made); this.state = MAKING; } else if (this.state === MAKING && this.maker.step()) this.state = READY; else if (this.maker !== null && this.maker.job >= 0) this.maker.more(); this.count.n += BLOCK;
	}
	reset() { this.rows.clear(); for (const a of [...this.m, ...this.h]) a.fill(0); this.loud.fill(0); this.farLoud.fill(0); this.full.fill(false); this.fill.fill(false); this.clear(); if (!same(this.to, this.v)) { this.now = spaceFor(this.to); copy(this.v, this.to); } }
}
class Conv {
	constructor() { this.q = {}; this.read = safe("conv"); this.entry = new Entry(); this.count = new Count(); this.c = new Convolver(); this.before = new Before(); this.low = new Pass(true); this.dark = new Glide(); this.bright = new Glide(); this.keep = new Glide(FADE); this.out = new Out(); this.l = block(); this.r = block(); this.a = this.b = 0; }
	set(p, jump) { const q = this.read(p, this.q); this.c.set(q.space, q.size, q.decay, round(q.other), jump); this.before.set(q.before, jump); this.low.set(q.low, jump); this.dark.set(10 ** (-q.tone * .09 / 20), jump); this.bright.set(10 ** (q.tone * .09 / 20), jump); this.out.set(q.mix, q.width, jump); if (jump) this.keep.set(this.c.keep, true); }
	begin() { this.entry.begin(); }
	at(n) { this.count.n = n; this.c.at(n); }
	run(L, R) {
		const { l, r, dark, bright, keep } = this, v = this.entry.next(), on = this.count.on(FADE); this.count.n += BLOCK; keep.set(this.c.keep, false); let { a, b } = this;
		for (let i = 0; i < BLOCK; i++) { const c = (1 - keep.next()) / 2; l[i] = v[i] * (L[i] + (R[i] - L[i]) * c); r[i] = v[i] * (R[i] + (L[i] - R[i]) * c); } this.low.run(l, r);
		for (let i = 0; i < BLOCK; i++) { const d = dark.next(), e = bright.next(); a += .111 * (l[i] - a); b += .111 * (r[i] - b); l[i] = d * a + e * (l[i] - a); r[i] = d * b + e * (r[i] - b); } this.a = tiny(a); this.b = tiny(b);
		this.before.run(l, r, on); this.c.run(l, r); this.out.run(L, R, l, r);
	}
	reset() { this.c.reset(); for (const x of [this.entry, this.count, this.before, this.low, this.out]) x.reset(); this.dark.end(); this.bright.end(); this.keep.set(this.c.keep, true); this.a = this.b = 0; }
}

// --- sixteen lines that feed each other: shimmer, freeze --------------------------------------------------------------------------------------------
const prime = (n) => { for (let k = max(3, floor(n) | 1); ; k += 2) { let good = true; for (let d = 3; d * d <= k; d += 2) if (k % d === 0) { good = false; break; } if (good) return k; } };
const LINES = 16, LONG = Array.from({ length: LINES }, (_, i) => 43 * 3.6 ** ((i + .37 * sin(i * 7.3)) / (LINES - 1))), EARLY = [[4.71, 7.93, 12.6, 20.9], [5.03, 8.41, 13.4, 19.7]], ways = (i, k) => { let b = i & k, s = 1; while (b) { if (b & 1) s = -s; b >>= 1; } return s; }, OUT_L = LONG.map((_, i) => ways(i, 5)), OUT_R = LONG.map((_, i) => ways(i, 10)), SIZES = Array.from({ length: 51 }, (_, s) => LONG.map((t) => prime(t * 48 * (.25 + .033 * s))));
const NONE = new Float64Array(LINES);
/** What comes back from the lines is mixed so that its energy stays the same (Hadamard), and each line gives back a little less than it got: so the whole can only die away. */
class Net {
	constructor() { const A = () => new Float64Array(LINES); this.b = LONG.map(() => new Float32Array(16384)); this.at = LONG.map(() => new Place()); this.o = LONG.map(block); this.w = 0; this.g = A(); this.p = A(); this.gTo = A(); this.pTo = A(); this.s = A(); this.h = A(); this.low = 0; this.lowTo = 0; }
	/** Size 0 to 100; seconds until 60 dB down (Infinity: never), with what comes `more` late in each line; how fast the high tones go (1 = like the low ones, .5 = twice as fast); low cut in the loop in Hz (0 = none). Returns how loud it has to be played. */
	set(size, decay, high, low, jump, more = NONE) {
		const d = SIZES[round(size / 2)]; let sum = 0; for (let i = 0; i < LINES; i++) { this.at[i].set(d[i], jump); const t = -3 * (d[i] + more[i]) / (RATE * decay), g = 10 ** t, h = 10 ** (t * (1 / high - 1)); this.gTo[i] = g; this.pTo[i] = (1 - h) / (1 + h); sum += g * g; } this.lowTo = low > 0 ? 1 - exp(-2 * PI * low / RATE) : 0;
		if (jump) { this.g.set(this.gTo); this.p.set(this.pTo); this.low = this.lowTo; } return sqrt(max(1e-4, 1 - sum / LINES)) * .75;
	}
	read(on) {
		const { o, w, g, p, s, h } = this, q0 = this.low, dq = (this.lowTo - q0) / BLOCK; let still = dq === 0;
		for (let k = 0; k < LINES; k++) { const at = this.at[k]; at.begin(on); if (at.fade > 0 || g[k] !== this.gTo[k] || p[k] !== this.pTo[k]) still = false; }
		if (still) { for (let k = 0; k < LINES; k += 2) this.pair(k, q0); return; } // nothing glides: two lines at a time, for each waits on its own last sample, and right out of the past
		for (let k = 0; k < LINES; k++) { const at = this.at[k]; at.read(this.b[k], w, o[k]); at.done(); }
		for (let k = 0; k < LINES; k++) {
			const b = o[k]; let G = g[k], P = p[k], x = s[k], y = h[k], q = q0; const dg = (this.gTo[k] - G) / BLOCK, dp = (this.pTo[k] - P) / BLOCK; if (G === 1 && P === 0 && q === 0 && dg === 0 && dp === 0 && dq === 0) { s[k] = b[BLOCK - 1]; h[k] = 0; continue; }
			for (let i = 0; i < BLOCK; i++) { G += dg; P += dp; q += dq; x = G * (1 - P) * b[i] + P * x; y += q * (x - y); b[i] = q > 0 ? x - y : x; } g[k] = this.gTo[k]; p[k] = this.pTo[k]; s[k] = tiny(x); h[k] = tiny(y);
		}
		this.low = this.lowTo;
	}
	pair(k, q) {
		const { o, g, p, s, h, w } = this, a = o[k], b = o[k + 1], A = this.b[k], B = this.b[k + 1], c = w - this.at[k].d, e = w - this.at[k + 1].d, P = p[k], Q = p[k + 1], G = g[k] * (1 - P), H = g[k + 1] * (1 - Q); let x = s[k], y = h[k], z = s[k + 1], v = h[k + 1];
		if (q > 0) for (let i = 0; i < BLOCK; i++) { x = G * A[c + i & 16383] + P * x; z = H * B[e + i & 16383] + Q * z; y += q * (x - y); v += q * (z - v); a[i] = x - y; b[i] = z - v; }
		else if (G === 1 && P === 0 && H === 1 && Q === 0) { for (let i = 0; i < BLOCK; i++) { a[i] = A[c + i & 16383]; b[i] = B[e + i & 16383]; } x = a[BLOCK - 1]; z = b[BLOCK - 1]; y = v = 0; }
		else for (let i = 0; i < BLOCK; i++) { a[i] = x = G * A[c + i & 16383] + P * x; b[i] = z = H * B[e + i & 16383] + Q * z; }
		s[k] = tiny(x); h[k] = tiny(y); s[k + 1] = tiny(z); h[k + 1] = tiny(v);
	}
	/** Both sides of what the lines hold. */
	take(l, r) { const { o } = this; l.fill(0); r.fill(0); for (let k = 0; k < LINES; k += 4) { const A = o[k], B = o[k + 1], C = o[k + 2], D = o[k + 3], x0 = OUT_L[k], x1 = OUT_L[k + 1], x2 = OUT_L[k + 2], x3 = OUT_L[k + 3], y0 = OUT_R[k], y1 = OUT_R[k + 1], y2 = OUT_R[k + 2], y3 = OUT_R[k + 3]; for (let i = 0; i < BLOCK; i++) { const a = A[i], b = B[i], c = C[i], d = D[i]; l[i] = l[i] + x0 * a + x1 * b + x2 * c + x3 * d; r[i] = r[i] + y0 * a + y1 * b + y2 * c + y3 * d; } } }
	write(l, r) {
		const { o, w, b } = this; for (let k = 0; k < LINES; k += 4) { const A = o[k], B = o[k + 1], C = o[k + 2], D = o[k + 3]; for (let i = 0; i < BLOCK; i++) { const x = A[i], y = B[i], z = C[i], v = D[i], p = x + y, q = x - y, e = z + v, f = z - v; A[i] = p + e; B[i] = q + f; C[i] = p - e; D[i] = q - f; } }
		// the other half of the mix goes straight into the lines: w is always a whole number of blocks, and so is their length
		for (let k = 0; k < 4; k++) { const A = o[k], B = o[k + 4], C = o[k + 8], D = o[k + 12], E = b[k], F = b[k + 4], G = b[k + 8], H = b[k + 12], X = k & 1 ? r : l, s = k & 2 ? -.35 : .35; for (let i = 0; i < BLOCK; i++) { const x = A[i], y = B[i], z = C[i], v = D[i], p = x + y, q = x - y, e = z + v, f = z - v, g = s * X[i], j = w + i; E[j] = (p + e) * .25 + g; F[j] = (q + f) * .25 + g; G[j] = (p - e) * .25 + g; H[j] = (q - f) * .25 + g; } } this.w = w + BLOCK & 16383;
	}
	reset() { for (const b of this.b) b.fill(0); for (const a of this.at) a.end(); this.s.fill(0); this.h.fill(0); this.g.set(this.gTo); this.p.set(this.pTo); this.low = this.lowTo; }
}
/** Four allpasses for each side that spread a hit before it goes into the lines. */
class Spread {
	constructor() { this.b = EARLY.map((all) => all.map(() => new Float64Array(2048))); this.d = EARLY.map((all) => all.map((t) => prime(t * 48 * .8))); this.w = 0; this.t = block(); }
	run(l, r) { const { t, w } = this; for (let c = 0; c < 2; c++) { const x = c ? r : l; for (let a = 0; a < 4; a++) { const b = this.b[c][a], d = this.d[c][a]; const from = w - d & 2047; if (from + BLOCK <= 2048) for (let i = 0; i < BLOCK; i++) { const v = x[i], y = b[from + i] - .62 * v; t[i] = tiny(v + .62 * y); x[i] = y; } else for (let i = 0; i < BLOCK; i++) { const v = x[i], y = b[from + i & 2047] - .62 * v; t[i] = tiny(v + .62 * y); x[i] = y; } put(b, w, t); } } this.w = w + BLOCK & 2047; }
	reset() { for (const b of this.b.flat()) b.fill(0); }
}
const GIVEN = 1.7, HELD = exp(-BLOCK / (RATE * .15));
/** The value of a line at a place between samples (four points, Hermite). */
const between = (b, n, p) => { const i = floor(p), u = p - i, a = b[i - 1 & n], x = b[i & n], y = b[i + 1 & n], z = b[i + 2 & n], c = (y - a) / 2, e = a - 2.5 * x + 2 * y - z / 2, f = (z - a) / 2 + 1.5 * (x - y); return ((f * u + e) * u + c) * u + x; };
/**
 * Shifts pitch: two places run through the last moments at another speed, each for `P` samples, and while one jumps back the other is heard. Where they are goes by the place on the timeline alone, whatever the pitch was before.
 * What they hold is not alike, so together they are quieter than what went in, and a reverb would ring much shorter than it is set to.
 * So the loss is measured and given back, never more than was lost: what comes out has the energy of what went in, and the loop can still only die away.
 */
class Shift {
	constructor(ms, first) { this.b = new Float32Array(32768); this.P = ms * 48; this.first = first; this.w = 0; this.p = this.q = this.t = this.u = this.came = this.went = 0; this.back = 1; this.top = this.g = 0; }
	/** How far along the first of both places is (0 to 1) at sample n of the timeline. */
	turn(n) { const u = this.first + n / this.P; return u - floor(u); }
	/** What both give together at sample i of this block, when the first is at u and the speed is r. */
	pair(i, u, r) { const { b, P, w } = this, o = u < .5 ? u + .5 : u - .5, e = 1 - abs(2 * u - 1), v = e * e * (3 - 2 * e), D = abs(r - 1) * P, at = w + i - 3; return r > 1 ? v * between(b, 32767, at - D * (1 - u)) + (1 - v) * between(b, 32767, at - D * (1 - o)) : v * between(b, 32767, at - D * u) + (1 - v) * between(b, 32767, at - D * o); }
	/** In place, the speed going from r0 to r1 and the share of what is shifted from m0 to m1, at sample n of the timeline. `old`: where it would be without a jump, of which f0 to f1 is still heard. */
	run(x, r0, r1, m0, m1, n, old, f0, f1) {
		const { b, P, w } = this; let { p, q, t, u } = this; const top = max(1.05, r0, r1), g = top === this.top ? this.g : tan(PI * 21000 / top / RATE), A = 1 / (1 + g * (g + 1.84776)), B = g * A, C = g * B, E = 1 / (1 + g * (g + .76537)), F = g * E, G = g * F; // what would fold back is gone before it is read faster
		this.top = top; this.g = g; const { back } = this, next = this.went > 1e-20 ? max(1, min(GIVEN, sqrt(this.came / this.went))) : 1; let came = this.came * HELD, went = this.went * HELD;
		for (let i = 0; i < BLOCK; i++) { const v = x[i] - q, m = A * p + B * v, c = q + B * p + C * v; p = 2 * m - p; q = 2 * c - q; const z = c - u, d = E * t + F * z, e = u + F * t + G * z; t = 2 * d - t; u = 2 * e - u; b[w + i] = e; }
		let a = this.turn(n), c = f0 > 0 ? this.turn(old) : 0; const step = 1 / P;
		if (r0 === r1 && m0 === m1 && !(f0 > 0)) {
			const D = abs(r0 - 1) * P, up = r0 > 1, far = w - 3, d = next - back; // one place at u, the other half a turn away; each read between its samples with four points
			for (let i = 0; i < BLOCK; i++) {
				const o = a < .5 ? a + .5 : a - .5, e = 1 - abs(2 * a - 1), v = e * e * (3 - 2 * e), at = far + i, p1 = at - D * (up ? 1 - a : a), p2 = at - D * (up ? 1 - o : o), f1 = floor(p1), f2 = floor(p2), u1 = p1 - f1, u2 = p2 - f2, n1 = f1 | 0, n2 = f2 | 0;
				const a1 = b[n1 - 1 & 32767], x1 = b[n1 & 32767], y1 = b[n1 + 1 & 32767], z1 = b[n1 + 2 & 32767], c1 = (y1 - a1) / 2, e1 = a1 - 2.5 * x1 + 2 * y1 - z1 / 2, g1 = (z1 - a1) / 2 + 1.5 * (x1 - y1), a2 = b[n2 - 1 & 32767], x2 = b[n2 & 32767], y2 = b[n2 + 1 & 32767], z2 = b[n2 + 2 & 32767], c2 = (y2 - a2) / 2, e2 = a2 - 2.5 * x2 + 2 * y2 - z2 / 2, g2 = (z2 - a2) / 2 + 1.5 * (x2 - y2);
				const v0 = x[i], y = v * (((g1 * u1 + e1) * u1 + c1) * u1 + x1) + (1 - v) * (((g2 * u2 + e2) * u2 + c2) * u2 + x2), z = v0 + m0 * (y - v0); a += step; if (a >= 1) a -= 1; came += v0 * v0; went += z * z; x[i] = z * (back + d * (i / BLOCK));
			}
		} else for (let i = 0; i < BLOCK; i++) { const k = i / BLOCK, r = r0 + (r1 - r0) * k, m = m0 + (m1 - m0) * k, v0 = x[i]; let y = this.pair(i, a, r); if (f0 > 0) { y += (this.pair(i, c, r) - y) * (f0 + (f1 - f0) * k); c += step; if (c >= 1) c -= 1; } a += step; if (a >= 1) a -= 1; const z = v0 + m * (y - v0); came += v0 * v0; went += z * z; x[i] = z * (back + (next - back) * k); }
		this.came = tiny(came); this.went = tiny(went); this.back = next; this.p = tiny(p); this.q = tiny(q); this.t = tiny(t); this.u = tiny(u); this.w = w + BLOCK & 32767;
	}
	reset() { this.b.fill(0); this.w = 0; this.p = this.q = this.t = this.u = this.came = this.went = 0; this.back = 1; }
}
class Shimmer {
	constructor() { this.q = {}; this.read = safe("shimmer"); this.entry = new Entry(); this.even = new Even((l, r) => this.work(l, r)); this.net = new Net(); this.spread = new Spread(); this.before = new Before(); this.low = new Pass(true); this.cut = new Pass(false); this.out = new Out(); this.level = new Glide(); this.shift = Array.from({ length: 8 }, (_, i) => new Shift(96 + 7.7 * i, i * .381966 % 1)); this.l = block(); this.r = block(); this.a = block(); this.b = block(); this.r0 = this.r1 = 2; this.a0 = this.a1 = 0; this.more = new Float64Array(LINES); this.n = this.old = this.over = 0; }
	set(p, jump) { const q = this.read(p, this.q), r = 2 ** (q.pitch / 12), m = q.amount / 100; for (let k = 0; k < 8; k++) this.more[2 * k + (k >> 1 & 1)] = this.shift[k].P * abs(r - 1) / 2 * m; this.level.set(this.net.set(q.size, q.decay, max(.15, min(1, q.cut / 14000)), 40, jump, this.more), jump); this.before.set(q.before, jump); this.low.set(q.low, jump); this.cut.set(q.cut, jump); this.out.set(q.mix, q.width, jump); this.r1 = r; this.a1 = m; if (jump) { this.r0 = r; this.a0 = m; } }
	begin() { this.entry.begin(); }
	/** While it rings (a loop goes round) the shifters go over to their new places within 11 ms. */
	at(n) { const { fresh } = this.even; n = this.even.at(n); if (!fresh && n !== this.n) { this.old = this.n; this.over = 4; } this.n = n; }
	run(L, R) { const { l, r } = this; this.even.run(L, R, this.entry.next(), l, r); this.out.run(L, R, l, r); }
	work(l, r) {
		const { a, b, net, level, n, old, over } = this, on = n % FADE === 0; this.before.run(l, r, on); this.low.run(l, r); this.cut.run(l, r); this.spread.run(l, r); net.read(on);
		let r1 = this.r0 + (this.r1 - this.r0) * .15, a1 = this.a0 + (this.a1 - this.a0) * .15; if (abs(r1 - this.r1) < 1e-5) r1 = this.r1; if (abs(a1 - this.a1) < 1e-4) a1 = this.a1; for (let k = 0; k < 8; k++) this.shift[k].run(net.o[2 * k + (k >> 1 & 1)], this.r0, r1, this.a0, a1, n, old, over / 4, (over - 1) / 4); this.r0 = r1; this.a0 = a1; this.n += BLOCK; this.old += BLOCK; if (over > 0) this.over--;
		net.take(a, b); for (let i = 0; i < BLOCK; i++) { const g = level.next(); a[i] = g * a[i] + .2 * l[i]; b[i] = g * b[i] + .2 * r[i]; } net.write(l, r); l.set(a); r.set(b);
	}
	reset() { for (const x of [this.entry, this.even, this.net, this.spread, this.before, this.low, this.cut, this.out, ...this.shift]) x.reset(); this.level.end(); this.r0 = this.r1; this.a0 = this.a1; this.n = this.old = this.over = 0; }
}
const LISTENING = 0, CATCHING = 1, HOLDING = 2, LET_GO = 3;
/** Listens all the time with a short reverb. To hold, nothing more is let in and nothing dies away in the lines; after `length` it has faded and listens again. */
class Freeze {
	constructor() { this.q = {}; this.read = safe("freeze"); this.entry = new Entry(); this.even = new Even((l, r) => this.work(l, r)); this.net = new Net(); this.spread = new Spread(); this.cut = new Pass(false); this.out = new Out(); this.gate = new Glide(); this.l = block(); this.r = block(); this.a = block(); this.b = block(); this.clear(); }
	clear() { this.state = LISTENING; this.left = this.total = this.fast = this.slow = this.rest = this.was = 0; this.door = 1; }
	set(p, jump) { const q = this.read(p, this.q), t = max(.25, 1.5 * q.catch / 1000); if (t !== this.t) { this.t = t; if (this.state !== HOLDING) this.listen(jump); } this.cut.set(q.cut, jump); this.out.set(q.mix, q.width, jump); this.over = 10 ** ((14 - q.sense * .11) / 20); }
	listen(jump) { this.level = this.net.set(70, this.t, .8, 30, jump); }
	/** A hit: the loudness rises well above what it was in the last moments. */
	hit(L, R) { let { fast, slow } = this, yes = false; for (let i = 0; i < BLOCK; i++) { const x = max(abs(L[i]), abs(R[i])); fast += (x - fast) * (x > fast ? .04 : .0006); slow += (fast - slow) * .00012; if (fast > .002 && fast > this.over * (slow + .0005)) yes = true; } this.fast = tiny(fast); this.slow = tiny(slow); if (this.rest > 0) { this.rest -= BLOCK; return false; } if (yes) { this.rest = 4800; this.slow = max(slow, fast / this.over); } return yes; }
	begin() { this.entry.begin(); }
	at(n) { this.even.at(n); }
	run(L, R) { const { l, r } = this; this.even.run(L, R, this.entry.next(), l, r); this.out.run(L, R, l, r); }
	work(l, r) {
		const { a, b, net, gate, q } = this, hit = this.hit(l, r), turned = q.hold === 1 && this.was !== 1; this.was = q.hold; if (this.left > 0) this.left -= BLOCK;
		if (q.hold === 0) { if (this.state !== LISTENING) this.go(LISTENING); } else if (q.hold === 1 && turned && this.fast > .002) { if (this.state !== HOLDING) { this.state = CATCHING; this.left = 0; } } else if (hit && this.state !== CATCHING && (q.hold === 2 || this.state === LISTENING)) this.go(CATCHING);
		if (this.state === CATCHING && this.left <= 0) { this.state = HOLDING; this.left = this.total = q.length * RATE; net.set(70, Infinity, 1, 0, false); gate.go(1, round(q.swell * 48)); }
		if (this.state === HOLDING) { const fall = max(480, min(3 * RATE, this.total * .35)); if (this.left <= 0) this.go(q.hold === 1 ? LET_GO : LISTENING); else if (this.left <= fall && gate.to !== 0) gate.go(0, max(BLOCK, round(this.left))); }
		const d0 = this.door, d = d0 + max(-.125, min(.125, (this.state === HOLDING ? 0 : 1) - d0)); this.door = d; for (let i = 0; i < BLOCK; i++) { const g = d0 + (d - d0) * (i + 1) / BLOCK; l[i] *= g; r[i] *= g; }
		this.spread.run(l, r); net.read(true); net.take(a, b); net.write(l, r); this.cut.run(a, b); for (let i = 0; i < BLOCK; i++) { const g = gate.next(), e = 1.15 * this.level * g * g * (3 - 2 * g); l[i] = e * a[i]; r[i] = e * b[i]; }
	}
	go(state) { if (this.state === HOLDING) { this.listen(false); this.gate.go(0, 1440); } this.state = state; if (state === CATCHING) this.left = this.q.catch * 48; }
	reset() { this.clear(); this.listen(true); for (const x of [this.entry, this.even, this.net, this.spread, this.cut, this.out]) x.reset(); this.gate.set(0, true); }
}

// --- echoes ------------------------------------------------------------------------------------------------------------------------------------------
/** Two lines of the past that can become longer without losing it. What was forgotten before would end in a jump where the kept part begins, so that comes up softly. */
class Past {
	constructor() { this.L = this.R = null; this.w = 0; }
	size(d) { const n = max(8192, power2(d + 2 * BLOCK + 8)); if (this.L && this.L.length >= n) return; const a = new Float32Array(n), b = new Float32Array(n); if (this.L) { const o = this.L.length; for (let i = 1; i <= o; i++) { a[this.w - i & n - 1] = this.L[this.w - i & o - 1]; b[this.w - i & n - 1] = this.R[this.w - i & o - 1]; } for (let i = 0; i < GLIDE; i++) { const k = this.w - o + i & n - 1, u = i / GLIDE, v = u * u * (3 - 2 * u); a[k] *= v; b[k] *= v; } } this.L = a; this.R = b; }
	write(l, r) { put(this.L, this.w, l); put(this.R, this.w, r); this.w = this.w + BLOCK & this.L.length - 1; }
	reset() { this.L.fill(0); this.R.fill(0); this.w = 0; }
}
const SWAY = 260, DRIFT = 38400, SETTLE = 9600, soft = (x) => x > 3 ? 1 : x < -3 ? -1 : x * (27 + x * x) / (27 + 9 * x * x);
/** The time runs to where it is set no faster than a tape can change its speed, so the pitch bends and nothing clicks. Saturation never makes anything louder, so the echoes always die away. */
class TapeEcho {
	constructor() { this.q = {}; this.read = safe("tape"); this.entry = new Entry(); this.past = new Past(); this.past.size(2000 * 48 + 1400 + SWAY); this.cut = new Pass(false); this.low = new Pass(true); this.out = new Out(); this.fb = new Glide(); this.drive = new Glide(); this.deep = new Glide(4 * GLIDE); this.apart = new Glide(8 * GLIDE); this.l = block(); this.r = block(); this.d = this.to = 0; this.clear(); }
	clear() { this.n = 0; this.fresh = true; this.gl = this.gr = this.left = 0; }
	set(p, jump) { const q = this.read(p, this.q); this.to = q.time * 48; if (jump) this.d = this.to; this.fb.set(q.feedback / 100, jump); this.drive.set(10 ** (q.drive / 20), jump); this.deep.set(q.wobble / 100, jump); this.apart.set(q.spread * 14, jump); this.cut.set(q.cut, jump); this.low.set(q.low, jump); this.out.set(q.mix, 100, jump); }
	/** How many samples late the tape runs on this side at sample n of the timeline: a slow sway, a quick shiver and a drift that never repeats. Always above 0 and under SWAY. */
	sway(c, n) { const t = n / RATE + c * .09, k = floor(n / DRIFT), u = n / DRIFT - k, a = chance(k, 0, 5), drift = 2 * (a + (chance(k + 1, 0, 5) - a) * u * u * (3 - 2 * u)) - 1; return 62 * (1 + sin(2 * PI * .63 * t)) + 3.4 * (1 + sin(2 * PI * 7.9 * t)) + 1.2 * (1 + sin(2 * PI * 13.7 * t + 1)) + 50 * (1 + drift); }
	/** What is left of the way from where it was before a jump of the timeline. */
	get rest() { const u = this.left / SETTLE; return u * u * (3 - 2 * u); }
	begin() { this.entry.begin(); }
	/** While it runs (a loop goes round) it gets to its new place within a fifth of a second. */
	at(n) { if (!this.fresh && n !== this.n) { const g = this.rest; this.gl = this.sway(0, this.n) + g * this.gl - this.sway(0, n); this.gr = this.sway(1, this.n) + g * this.gr - this.sway(1, n); this.left = SETTLE; } this.n = n; }
	run(L, R) {
		const { l, r, past, deep, apart, fb, drive, gl, gr } = this, n = past.L.length - 1, w = past.w, v = this.entry.next(), g0 = this.rest, ol = this.sway(0, this.n) + g0 * gl, or = this.sway(1, this.n) + g0 * gr; this.fresh = false; this.n += BLOCK; this.left = max(0, this.left - BLOCK); const g1 = this.rest, nl = this.sway(0, this.n) + g1 * gl, nr = this.sway(1, this.n) + g1 * gr; let d = this.d;
		for (let i = 0; i < BLOCK; i++) { const u = (i + 1) / BLOCK, e = this.to - d, k = deep.next(); d = abs(e) < 1e-3 ? this.to : d + max(-.6, min(.6, e * .0004)); const at = w + i - d; l[i] = between(past.L, n, at - k * (ol + (nl - ol) * u)); r[i] = between(past.R, n, at - k * (or + (nr - or) * u) - apart.next()); } this.d = d; this.cut.run(l, r); this.low.run(l, r);
		for (let i = 0; i < BLOCK; i++) { const f = fb.next(), g = drive.next(), k = w + i & n; past.L[k] = soft((v[i] * L[i] + f * l[i]) * g) / g; past.R[k] = soft((v[i] * R[i] + f * r[i]) * g) / g; } past.w = w + BLOCK & n; this.out.run(L, R, l, r);
	}
	reset() { for (const x of [this.entry, this.past, this.cut, this.low, this.out]) x.reset(); for (const g of [this.fb, this.drive, this.deep, this.apart]) g.end(); this.d = this.to; this.clear(); }
}
const TAPS = 8, CHANCE = [.31, -.42, .18, .44, -.27, .09, -.38, .25], SIDE = [-.8, .55, .1, -.45, .95, -.2, .7, -1];
/** When the i-th of n echoes comes (1 = the first), in steps. */
const when = (pattern, i, n) => pattern === 1 ? i + (i & 1 && i < n ? 1 / 3 : 0) : pattern === 2 ? n * (1 - (1 - i / n) ** 1.7) : pattern === 3 ? n * (i / n) ** 1.7 : pattern === 4 && i < n ? i + CHANCE[i - 1] : i;
class MultiTap {
	constructor() { this.q = {}; this.read = safe("multitap"); this.entry = new Entry(); this.count = new Count(); this.past = new Past(); this.cut = new Pass(false); this.low = new Pass(true); this.out = new Out(); this.fb = new Glide(); this.places = Array.from({ length: TAPS + 1 }, () => new Place()); this.loud = Array.from({ length: TAPS }, () => new Glide()); this.pan = Array.from({ length: TAPS }, () => new Glide()); this.l = block(); this.r = block(); this.x = block(); this.y = block(); this.a = block(); this.b = block(); }
	set(p, jump) {
		const q = this.read(p, this.q), n = round(q.taps), step = q.time * 48; this.past.size(n * step); let sum = 0; for (let i = 0; i < n; i++) sum += 10 ** (q.fall * i / 10); const all = 1 / sqrt(max(1, sum * .6));
		for (let i = 0; i < TAPS; i++) { const g = this.loud[i]; if (i < n) this.places[i].set(max(BLOCK, round(when(q.pattern, i + 1, n) * step)), jump || g.v === 0 && g.left === 0); g.set(i < n ? 10 ** (q.fall * i / 20) * all : 0, jump); this.pan[i].set((q.pattern === 4 ? SIDE[i] : i & 1 ? 1 : -1) * q.spread / 100, jump); }
		this.places[TAPS].set(round(n * step), jump); this.fb.set(q.feedback / 100, jump); this.cut.set(q.cut, jump); this.low.set(q.low, jump); this.out.set(q.mix, 100, jump);
	}
	begin() { this.entry.begin(); }
	at(n) { this.count.n = n; }
	pull(at, x, y, on) { const { past } = this; at.begin(on); at.read(past.L, past.w, x); at.read(past.R, past.w, y); at.done(); }
	run(L, R) {
		const { l, r, x, y, a, b } = this, u = this.entry.next(), on = this.count.on(FADE); this.count.n += BLOCK; a.fill(0); b.fill(0);
		for (let k = 0; k < TAPS; k++) { const g = this.loud[k], p = this.pan[k]; if (g.v === 0 && g.left === 0) { p.end(); this.places[k].end(); continue; } this.pull(this.places[k], x, y, on); for (let i = 0; i < BLOCK; i++) { const v = g.next(), c = p.next(), m = (x[i] + y[i]) / 2, e = abs(c); a[i] += v * (x[i] + e * (m * sqrt(1 - c) - x[i])); b[i] += v * (y[i] + e * (m * sqrt(1 + c) - y[i])); } }
		this.pull(this.places[TAPS], x, y, on); for (let i = 0; i < BLOCK; i++) { const f = this.fb.next(); l[i] = u[i] * L[i] + f * x[i]; r[i] = u[i] * R[i] + f * y[i]; } this.cut.run(l, r); this.low.run(l, r); this.past.write(l, r); this.out.run(L, R, a, b);
	}
	reset() { for (const x of [this.entry, this.count, this.past, this.cut, this.low, this.out]) x.reset(); for (const a of this.places) a.end(); for (const g of [...this.loud, ...this.pan, this.fb]) g.end(); }
}

// --- grains ------------------------------------------------------------------------------------------------------------------------------------------
const GRAINS = 96, RING = 1 << 18, FIELD = 8, SLOT = 480;
/** The 16 digits of a number in two's count the other way round, as a share of 1: of the slots in a row, those under any share lie evenly apart. */
const mirrored = (k) => { k = (k & 0x5555) << 1 | k >> 1 & 0x5555; k = (k & 0x3333) << 2 | k >> 2 & 0x3333; k = (k & 0x0f0f) << 4 | k >> 4 & 0x0f0f; return ((k & 0xff) << 8 | k >> 8 & 0xff) / 65536; };
/** Small pieces of what was just heard, each with a soft start and end. A grain can begin in each slot of 10 ms of the timeline; whether it does, and how it is, goes by the slot's number. What is played faster comes from a copy without the tones that would fold back. */
class Cloud {
	constructor() { const two = () => [new Float32Array(RING), new Float32Array(RING)]; this.q = {}; this.read = safe("cloud"); this.entry = new Entry(); this.past = [two(), two(), two()]; this.cuts = [[9500, 9500], [4800, 4800]].map((all) => all.map((f) => { const c = new Pass(false); c.set(f, true); return c; })); this.g = new Float64Array(GRAINS * FIELD); this.out = new Out(); this.norm = new Glide(); this.l = block(); this.r = block(); this.x = block(); this.y = block(); this.w = 0; this.n = 0; this.fresh = true; }
	set(p, jump) {
		const q = this.read(p, this.q); this.other = round(q.other);
		// grains from nearly the same place add up as one sound, others like noise
		const many = q.density * q.size / 1000, one = exp(-q.scatter / 8), all = max(1, (1 - one) * sqrt(.4 * many) + one * .5 * many); this.norm.set(1 / all, jump); this.out.set(q.mix, 100, jump);
	}
	/** The grain of slot k, if it has one that begins at sample `from` of the timeline or later. Its place is always so far back that it never reads what has not been heard yet. */
	born(k, from) {
		const { g, q, other } = this; if (mirrored((k ^ floor(65536 * chance(other, 0, 1))) & 65535) * 100 >= q.density) return; const at = round(k * SLOT + chance(k, other, 2) * .5 * RATE / q.density); if (at < from) return;
		const half = max(-24, min(24, q.pitch + q.detune * (2 * chance(k, other, 3) - 1))), r = 2 ** (half / 12), far = chance(k, other, 4) * q.scatter * 48, back = chance(k, other, 5) * 100 < q.back, pan = (2 * chance(k, other, 6) - 1) * q.spread / 100, len = max(64, round(q.size * 48)), i = at - this.n; let f = 0; while (f < GRAINS * FIELD && g[f + 1] > 0) f += FIELD; if (f === GRAINS * FIELD) return;
		g[f] = -i; g[f + 1] = len; g[f + 2] = this.w + i - 4 - far - (back ? 0 : max(0, r - 1) * len); g[f + 3] = back ? -r : r; g[f + 4] = sqrt(1 - pan); g[f + 5] = sqrt(1 + pan); g[f + 6] = half > 12.5 ? 2 : half > .5 ? 1 : 0;
	}
	begin() { this.entry.begin(); }
	at(n) { this.n = n; if (this.fresh) for (let k = ceil((n - .5 * RATE / this.q.density) / SLOT); k * SLOT < n; k++) this.born(k, n); }
	run(L, R) {
		const { l, r, x, y, w, g, past } = this, u = this.entry.next(); for (let i = 0; i < BLOCK; i++) { x[i] = u[i] * L[i]; y[i] = u[i] * R[i]; } put(past[0][0], w, x); put(past[0][1], w, y); for (let k = 1; k < 3; k++) { for (const c of this.cuts[k - 1]) c.run(x, y); put(past[k][0], w, x); put(past[k][1], w, y); }
		this.fresh = false; for (let k = ceil(this.n / SLOT); k * SLOT < this.n + BLOCK; k++) this.born(k, this.n); this.n += BLOCK; l.fill(0); r.fill(0);
		for (let k = 0; k < GRAINS * FIELD; k += FIELD) { const len = g[k + 1]; if (len === 0) continue; let age = g[k], p = g[k + 2]; if (age <= -BLOCK) { g[k] += BLOCK; continue; } const step = g[k + 3], a = g[k + 4], b = g[k + 5], [X, Y] = past[g[k + 6]], from = age < 0 ? -age : 0, to = min(BLOCK, len - age); if (age < 0) age = 0; for (let i = from; i < to; i++) { const e = 1 - abs(2 * (age + .5) / len - 1), v = e * e * (3 - 2 * e); l[i] += v * a * between(X, RING - 1, p); r[i] += v * b * between(Y, RING - 1, p); p += step; age++; } g[k] = age; g[k + 2] = p; if (age >= len) g[k + 1] = 0; }
		for (let i = 0; i < BLOCK; i++) { const n = this.norm.next(); l[i] *= n; r[i] *= n; } this.w = w + BLOCK; this.out.run(L, R, l, r);
	}
	reset() { for (const b of this.past.flat()) b.fill(0); for (const c of this.cuts.flat()) c.reset(); this.g.fill(0); this.n = 0; this.fresh = true; this.w = 0; this.entry.reset(); this.out.reset(); this.norm.end(); }
}

// --- width -------------------------------------------------------------------------------------------------------------------------------------------
const STEPS = [1, .618, .371, .223], TURN = .6;
/** What both sides have in common, turned in its phases, is added on the left and taken away on the right: so together they are exactly what went in. */
class Stereo {
	constructor() { this.q = {}; this.read = safe("stereo"); this.entry = new Entry(); this.count = new Count(); this.b = STEPS.map(() => new Float64Array(2048)); this.places = STEPS.map(() => new Place()); this.w = 0; this.low = new Pass(true); this.cut = new Pass(false); this.amount = new Glide(); this.d = block(); this.e = block(); }
	set(p, jump) { const q = this.read(p, this.q); for (let k = 0; k < STEPS.length; k++) this.places[k].set(prime(max(7, q.time * 48 * STEPS[k])), jump); this.low.set(q.low, jump); this.cut.set(q.cut, jump); this.amount.set(q.amount / 100, jump); }
	begin() { this.entry.begin(); }
	at(n) { this.count.n = n; }
	run(L, R) {
		const { d, e, w } = this, u = this.entry.next(), on = this.count.on(FADE); this.count.n += BLOCK; for (let i = 0; i < BLOCK; i++) { d[i] = u[i] * (L[i] + R[i]) / 2; e[i] = 0; }
		for (let k = 0; k < STEPS.length; k++) { const b = this.b[k], a = this.places[k]; a.begin(on); for (let i = 0; i < BLOCK; i++) { let z = b[w + i - a.d & 2047]; if (a.fade > i) z += (b[w + i - a.old & 2047] - z) * (a.fade - i) / FADE; const y = z - TURN * d[i]; b[w + i & 2047] = tiny(d[i] + TURN * y); d[i] = y; } a.done(); } this.w = w + BLOCK & 2047;
		this.low.run(d, e); this.cut.run(d, e); for (let i = 0; i < BLOCK; i++) { const m = (L[i] + R[i]) / 2, s = (L[i] - R[i]) / 2 + this.amount.next() * d[i]; L[i] = m + s; R[i] = m - s; }
	}
	reset() { for (const b of this.b) b.fill(0); for (const a of this.places) a.end(); this.entry.reset(); this.count.reset(); this.low.reset(); this.cut.reset(); this.amount.end(); }
}

/** How often something comes round until it is 100 dB down. */
const rounds = (percent) => percent > 0 ? log(1e-5) / log(percent / 100) : 0;
/** What rings on for so long also remembers for so long: begun in the middle it is run up as far (at most 15 s, docs/180-contract.md). */
const lasting = (n) => ({ tail: n, before: n });
export const SOUNDS = {
	// before: a moved space is made and gone over to twice, then it is the one it would have been; and that has to ring
	conv: { make: Conv, tail: (p) => framesOf(p.space, p.size, p.decay) + p.before * 48 + 12000, before: (p) => 2 * turnOf([p.space, p.size, p.decay]) + framesOf(p.space, p.size, p.decay) + p.before * 48 + 12000, load: 30 },
	shimmer: { make: Shimmer, ...lasting((p) => 48000 + p.before * 48 + p.decay * RATE * 2.2), load: 18 },
	// before: what is held was caught that long ago, by a reverb that rang and a loudness measured before that
	freeze: { make: Freeze, tail: (p) => (p.length + p.catch / 1000) * RATE + 12000, before: (p) => (p.length + p.catch / 1000 + 1.7 * max(.25, 1.5 * p.catch / 1000) + 1.2) * RATE, load: 8 },
	tape: { make: TapeEcho, ...lasting((p) => (p.time * 48 + p.spread * 14 + SWAY) * (2 + rounds(p.feedback)) + 9600) },
	multitap: { make: MultiTap, ...lasting((p) => round(p.taps) * p.time * 48 * (1.1 + rounds(p.feedback)) + 9600) },
	cloud: { make: Cloud, tail: (p) => p.scatter * 48 + p.size * 48 * (1 + 2 ** (min(24, p.pitch + p.detune) / 12)) + 2400 },
	stereo: { make: Stereo, tail: (p) => p.time * 48 * 50 + 12000 }
};
