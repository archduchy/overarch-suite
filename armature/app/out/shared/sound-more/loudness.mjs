// How loud a sound is (ITU-R BS.1770, EBU Tech 3341 and 3342): the last 400 ms, the last 3 s, the whole with its quiet parts left out, the range, and the true peak between the samples. Pure; 48,000 samples a second.
// Levels are numbers in LUFS or dB; null where there is nothing to measure (silence, or too short for that kind of number).
const RATE = 48000, FINE = 480, BINS = 10, MOMENT = 4, SHORT = 30, FLOOR = -70, LOG = 10 / Math.LN10;
/** K-weighting: a shelf that stands for the head, then a high-pass. */
export const SHELF = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, .73248077421585], PASS = [1, -2, 1, -1.99004745483398, .99007225036621];
// the four times finer grid of the standard: 12 samples for each of the places between two samples; the other two are these backwards
const TAPS = 12, P0 = [.001708984375, .010986328125, -.0196533203125, .033203125, -.0594482421875, .1373291015625, .97216796875, -.102294921875, .047607421875, -.026611328125, .014892578125, -.00830078125], P1 = [-.0291748046875, .029296875, -.0517578125, .089111328125, -.16650390625, .465087890625, .77978515625, -.2003173828125, .1015625, -.0582275390625, .0330810546875, -.0189208984375];
/** The most those twelve can make of a level: a piece that is quieter than the peak so far by more than this can't raise it. */
const MOST = Math.max(...[P0, P1].map((p) => p.reduce((n, v) => n + Math.abs(v), 0))), PIECE = 64;

export const levelOf = (energy) => energy > 0 ? -.691 + LOG * Math.log(energy) : null, energyOf = (level) => 10 ** ((level + .691) / 10), dB = (peak) => peak > 0 ? 2 * LOG * Math.log(peak) : null;

/** One side of the sound: its weighting filter, its peaks, and where it was cut off. */
class Side {
	constructor() { this.z = new Float64Array(4); this.last = new Float64Array(TAPS - 1 + PIECE); this.reset(); }
	reset() { this.z.fill(0); this.last.fill(0); this.peak = this.high = 0; this.flat = 0; this.was = 0; this.edge = 0; this.over = false; this.cut = 0; }
	/** The energy of samples a to b after weighting. */
	energy(x, a, b) {
		const [b0, b1, b2, a1, a2] = SHELF, [, , , c1, c2] = PASS, z = this.z; let [p, q, r, s] = z, sum = 0;
		for (let i = a; i < b; i++) { const v = x[i], y = b0 * v + p; p = b1 * v - a1 * y + q; q = b2 * v - a2 * y; const w = y + r; r = -2 * y - c1 * w + s; s = y - c2 * w; sum += w * w; }
		z[0] = Math.abs(p) < 1e-30 ? 0 : p; z[1] = Math.abs(q) < 1e-30 ? 0 : q; z[2] = Math.abs(r) < 1e-30 ? 0 : r; z[3] = Math.abs(s) < 1e-30 ? 0 : s; return sum;
	}
	/** Peaks of samples a to b: the samples themselves, and the line through them. Cut off: louder than full, or four samples or more that stand still near the top after a jump (a deep tone's round top moves on slowly, so it doesn't count). */
	peaks(x, a, b) {
		const { last } = this, keep = TAPS - 1; while (a < b) {
			const n = Math.min(PIECE, b - a); let most = 0; for (let i = 0; i < keep; i++) { const v = Math.abs(last[i]); if (v > most) most = v; }
			for (let i = 0; i < n; i++) {
				const v = x[a + i], u = v < 0 ? -v : v; last[keep + i] = v; if (u > most) most = u; if (u > this.peak) this.peak = u;
				if (u > 1.00001) { if (!this.over) { this.over = true; this.cut++; } } else if (this.over) this.over = false;
				if (u >= .98 && Math.abs(v - this.was) < 1e-6) { if (++this.flat === 3 && this.edge > 1e-4 && !this.over) this.cut++; } else { this.edge = Math.abs(v - this.was); this.flat = 0; } this.was = v;
			}
			if (most * MOST > this.high) for (let i = 0; i < n; i++) { let p = 0, q = 0, r = 0, s = 0; for (let k = 0; k < TAPS; k++) { const v = last[i + keep - k]; p += P0[k] * v; q += P1[k] * v; r += P1[keep - k] * v; s += P0[keep - k] * v; } const m = Math.max(Math.abs(p), Math.abs(q), Math.abs(r), Math.abs(s)); if (m > this.high) this.high = m; }
			last.copyWithin(0, n, n + keep); a += n;
		}
	}
}

/** Measures while the sound goes by. `run(L, R, n)`; `R` null or the same: one channel counts as it is heard, from both sides (`one: false`: only from one). `read()` whenever the numbers are wanted. */
export class Meter {
	constructor({ one = true } = {}) { this.one = one; this.l = new Side(); this.r = new Side(); this.fine = new Float64Array(BINS * MOMENT); this.bins = new Float64Array(6000); this.shorts = new Float64Array(6000); this.reset(); }
	reset() { this.l.reset(); this.r.reset(); this.fine.fill(0); Object.assign(this, { n: 0, sum: 0, k: 0, bin: 0, count: 0, top: 0, topShort: 0, samples: 0, range: null, ranged: 0, two: false }); }
	run(L, R, n = L.length) {
		const two = R && R !== L; if (two) this.two = true; for (let i = 0; i < n;) {
			const z = Math.min(n, i + FINE - this.n), e = this.l.energy(L, i, z); this.sum += two ? e + this.r.energy(R, i, z) : this.one ? 2 * e : e; this.n += z - i; i = z; if (this.n === FINE) this.step();
		}
		this.l.peaks(L, 0, n); if (two) this.r.peaks(R, 0, n); this.samples += n;
	}
	/** 10 ms are full: the loudest 400 ms move on by that much, the rest every 100 ms. */
	step() {
		const e = this.sum / FINE, { fine } = this; this.sum = this.n = 0; fine[this.k % fine.length] = e; this.k++; this.bin += e; let all = 0; for (let i = 0; i < fine.length; i++) all += fine[i]; all /= fine.length; if (all > this.top) this.top = all; if (this.k % BINS) return;
		if (this.count === this.bins.length) for (const k of ["bins", "shorts"]) { const more = new Float64Array(this.count * 2); more.set(this[k]); this[k] = more; }
		this.bins[this.count++] = this.bin / BINS; this.bin = 0; const s = this.mean(SHORT); this.shorts[this.count - 1] = this.count >= SHORT ? s : 0; if (s > this.topShort) this.topShort = s;
	}
	/** The mean of the last `n` tenths; what was before the beginning is silence. */
	mean(n) { let all = 0; for (let i = Math.max(0, this.count - n); i < this.count; i++) all += this.bins[i]; return all / n; }
	/** The whole: 400 ms at a time, without those under -70, then without those more than 10 under the rest. null while there is less than 400 ms. */
	whole() {
		const { bins, count } = this, at = (i) => (bins[i] + bins[i + 1] + bins[i + 2] + bins[i + 3]) / MOMENT, mean = (gate) => { let all = 0, n = 0; for (let i = 0; i + MOMENT <= count; i++) { const e = at(i); if (e > gate) { all += e; n++; } } return n ? all / n : 0; };
		const first = mean(energyOf(FLOOR)); return levelOf(first && mean(Math.max(energyOf(FLOOR), first / 10)));
	}
	/** How far the quiet and the loud parts are apart (EBU Tech 3342), in LU. null under 3 s. */
	spread() {
		const list = this.shorts.slice(Math.min(SHORT - 1, this.count), this.count).filter((e) => e > energyOf(FLOOR)); if (!list.length) return null; const gate = list.reduce((a, b) => a + b, 0) / list.length / 100, l = list.filter((e) => e >= gate).sort(), at = (p) => levelOf(l[Math.round((l.length - 1) * p)]); return at(.95) - at(.1);
	}
	/** All numbers now. `moment` and `short`: the last 400 ms and 3 s; `loudest` and `shortMost`: the loudest those ever were. */
	read() {
		if (this.count - this.ranged >= 10 || this.count < this.ranged) { this.range = this.spread(); this.ranged = this.count; } const { l, r } = this;
		return { seconds: this.samples / RATE, moment: levelOf(this.mean(MOMENT)), short: levelOf(this.mean(SHORT)), loudest: levelOf(this.top), shortMost: levelOf(this.topShort), whole: this.whole(), range: this.range, peak: dB(Math.max(l.peak, r.peak)), truePeak: dB(Math.max(l.high, r.high, l.peak, r.peak)), cut: l.cut + r.cut };
	}
	/** The numbers of a sound that is over: a short one is looked at as a whole, with silence round it. */
	end() {
		const out = this.read(), n = FINE * (BINS * MOMENT + 1); out.range = this.spread(); this.run(new Float64Array(n), this.two ? new Float64Array(n) : null);
		out.loudest = levelOf(this.top); out.truePeak = dB(Math.max(this.l.high, this.r.high, this.l.peak, this.r.peak)); return out;
	}
}

/** All numbers of a sound that is there as a whole: one or two channels. */
export function measure(channels) { const m = new Meter(); m.run(channels[0], channels[1] ?? null); return m.end(); }

/** Which number says how loud it is, in words people who mix use. Shorter than 3 s the whole says little: then it is the loudest 400 ms. */
export const WAYS = { loudest: "Loudest Moment", whole: "Whole", peak: "True Peak" };
export const fairWay = (m) => m.seconds < 3 || m.whole === null ? "loudest" : "whole";
export const numberOf = (m, way) => way === "peak" ? m.truePeak : way === "whole" ? m.whole : m.loudest;
/** How many dB louder it has to be to reach `to`; null when there is nothing to hear in it. */
export const gainTo = (m, way, to) => { const now = numberOf(m, way); return now === null ? null : to - now; };

/** What the whole mix is usually brought to. Roblox itself names no number; these are what games for such devices aim at. */
export const TARGETS = { phone: ["Phone", -16], hand: ["Handheld", -18], room: ["TV and Console", -24] }, CEILING = -1;
