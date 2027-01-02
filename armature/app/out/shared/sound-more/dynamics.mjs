// Gate, transient shaper, multiband, saturation and the like: how they sound (docs/180-contract.md, docs/180-dynamics.md). What they can be set to: dynamics-list.mjs.
// Everything lives in blocks of BLOCK samples with its state in doubles; nothing is made while a block runs. An effect that only changes loudness is never late; those that bend the wave are late by exactly LATE samples, the clipper by 47 more.
import { RATE, BLOCK, paceOf, Double, Fourfold } from "../sound-dsp.mjs";
const { PI, abs, min, max, sqrt, exp, log, sin, tan } = Math, DB = 20 / Math.LN10, amp = (db) => exp(db / DB), dB = (x) => DB * log(x), within = (v, a, b) => v < a ? a : v > b ? b : v, samples = (ms) => max(1, ms * RATE / 1000), fall = (ms) => exp(-1 / samples(ms)), smooth = (u) => u * u * (3 - 2 * u), array = () => new Float64Array(BLOCK);

// --- parts -------------------------------------------------------------------------------------------------------------------------------------------
/** A number that goes to where it is set in a straight line: over 20 ms, or within one block when a line or a modulator moves it (`paceOf`). */
class Glide {
	constructor() { this.v = this.to = this.by = this.left = 0; }
	set(v, jump) { if (jump) { this.v = this.to = v; this.left = 0; } else if (v !== this.to) { this.to = v; this.left = paceOf(); this.by = (v - this.v) / this.left; } }
	/** For what goes over by the effect's own attack and release: there at once, but along the line when a line moves it, so that its blocks aren't heard as steps. */
	step(v, jump) { this.set(v, jump || paceOf() !== BLOCK); }
	next() { if (this.left > 0) { if (--this.left === 0) this.v = this.to; else this.v += this.by; } return this.v; }
	/** e to the power of it for each sample of a block: worked out once while it stands still. */
	powers(o) { if (this.left > 0) for (let i = 0; i < BLOCK; i++) o[i] = exp(this.next()); else o.fill(exp(this.v)); }
	skip(n) { if (this.left > n) { this.left -= n; this.v += n * this.by; } else { this.v = this.to; this.left = 0; } return this.v; }
	end() { this.v = this.to; this.left = 0; }
}
/** How loud a sound is: the highest tip of the last 10 ms, so that it doesn't tremble with the wave (down to 50 Hz). It rises at once and sinks smoothly. */
const PART = 64, PARTS = 8, SINK = fall(2);
class Peak {
	constructor() { this.b = new Float64Array(PARTS); this.reset(); }
	reset() { this.b.fill(0); this.k = this.n = this.top = this.rest = this.y = 0; }
	next(x) {
		if (x > this.top) this.top = x; const m = this.top > this.rest ? this.top : this.rest, y = this.y = m >= this.y ? m : this.y < 1e-12 ? m : m + (this.y - m) * SINK;
		if (++this.n === PART) { const b = this.b; b[this.k] = this.top; this.k = (this.k + 1) % PARTS; b[this.k] = 0; this.n = this.top = this.rest = 0; for (let i = 0; i < PARTS; i++) if (b[i] > this.rest) this.rest = b[i]; }
		return y;
	}
}
/** One filter of 12 dB an octave for two channels (state variable, trapezoid): what is below its frequency, above it, round it (a tone there passes as it is), or all of it with its phase turned as two and two of them turn it. */
const WAYS = { low: () => [0, 0, 1], high: (k) => [1, -k, -1], band: (k) => [0, k, 0], all: (k) => [1, -2 * k, 0] };
class Filter {
	constructor(way, q = Math.SQRT1_2) { this.way = way; this.s = new Float64Array(4); this.now = this.to = this.by = this.left = this.g = this.dk = 0; this.lean = WAYS[way](1)[1]; this.width(q); }
	/** `soft`: it gets there in the course of the next block. */
	width(q, soft = false) { if (q === this.q) return; this.q = q; if (soft) { this.dk = (1 / q - this.k) / BLOCK; return; } this.k = 1 / q; [this.m0, this.m1, this.m2] = WAYS[this.way](this.k); }
	/** Goes there in octaves, over 8 blocks, or within one for a line or a modulator. */
	aim(hz, jump) { const to = log(min(hz, 23900)); if (jump) { this.now = this.to = to; this.left = 0; this.g = tan(PI * exp(to) / RATE); } else if (to !== this.to) { this.to = to; this.left = max(1, Math.round(paceOf() / BLOCK)); this.by = (to - this.now) / this.left; } }
	reset() { this.s.fill(0); if (this.left) this.aim(exp(this.to), true); }
	run(L, R, l = L, r = R) {
		const { s, m0, m2, dk, lean } = this; let { k, m1 } = this, g = this.g, dg = 0, a = s[0], b = s[1], c = s[2], d = s[3]; if (this.left > 0) { this.now = --this.left ? this.now + this.by : this.to; this.g = tan(PI * exp(this.now) / RATE); dg = (this.g - g) / BLOCK; }
		let a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
		for (let i = 0; i < BLOCK; i++) {
			if (dg !== 0 || dk !== 0) { g += dg; k += dk; m1 += lean * dk; a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2; }
			const x = L[i], v = x - b, p = a1 * a + a2 * v, q = b + a2 * a + a3 * v, y = R[i], w = y - d, e = a1 * c + a2 * w, f = d + a2 * c + a3 * w;
			a = 2 * p - a; b = 2 * q - b; c = 2 * e - c; d = 2 * f - d; l[i] = m0 * x + m1 * p + m2 * q; r[i] = m0 * y + m1 * e + m2 * f;
		}
		s[0] = tiny(a); s[1] = tiny(b); s[2] = tiny(c); s[3] = tiny(d); if (dk !== 0) { this.dk = 0; this.k = 1 / this.q; this.m1 = lean * this.k; }
	}
}
/** What is far below hearing is nothing: numbers near the least there is are slow to work with. */
const tiny = (x) => x < 1e-25 && x > -1e-25 ? 0 : x;

// four times as many samples while a wave is bent
const bessel = (x) => { let s = 1, t = 1; for (let k = 1; k < 60; k++) { t *= (x / 2 / k) ** 2; s += t; } return s; };
/**
 * The curves a wave is bent by, [the curve, what it adds up to from 0 on]. Between two samples the bent wave is averaged instead of picked, so its corners fold back far less (antiderivative antialiasing).
 * soft: x / sqrt(1 + x²). warm: the same pushed to one side, which makes even overtones. hard: a cubic that is flat from 1.5 on. knee: straight, then a bend from 1 - k to 1 + k, then flat.
 */
const SIDE = .5, TILT = SIDE / sqrt(1 + SIDE * SIDE), STEEP = (1 + SIDE * SIDE) ** 1.5;
const SOFT = 0, WARM = 1, HARD = 2, KNEE = 3;
/** One channel on its way through a curve. The average is half a (small) sample late and a little dull; four weights after it put both right, so that quiet sounds come out as they went in, LATE samples later. */
const DULL = .139, NEAR = .5 + DULL;
class Bend {
	constructor() { this.a = new Double(); this.b = new Fourfold(); this.two = new Float64Array(2 * BLOCK); this.four = new Float64Array(4 * BLOCK); this.x = this.y1 = this.y2 = this.y3 = 0; this.fresh = true; }
	/** x is bent in place; k: for each sample of x, what the curve is given besides. Every curve has its own loop: this is the dearest place of all effects, and a curve that is called for each small sample costs twice as much. */
	run(x, curve, k) {
		const { a, b, two, four } = this; a.up(x, two); b.up(two, four); if (curve === SOFT) this.soft(four); else if (curve === WARM) this.warm(four); else if (curve === HARD) this.hard(four); else this.knee(four, k); b.down(four, two); a.down(two, x);
	}
	soft(four) {
		let x0 = this.x, { y1, y2, y3 } = this, F0 = sqrt(1 + x0 * x0);
		for (let m = 0; m < 4 * BLOCK; m++) { const x1 = four[m], F1 = sqrt(1 + x1 * x1), d = x1 - x0; let y; if (d > 1e-5 || d < -1e-5) y = (F1 - F0) / d; else { const x = (x0 + x1) / 2; y = x / sqrt(1 + x * x); } four[m] = NEAR * (y1 + y2) - DULL * (y + y3); y3 = y2; y2 = y1; y1 = y; x0 = x1; F0 = F1; }
		this.x = x0; this.y1 = y1; this.y2 = y2; this.y3 = y3;
	}
	warm(four) {
		let x0 = this.x, { y1, y2, y3 } = this; const u0 = STEEP * x0 + SIDE; let F0 = sqrt(1 + u0 * u0) / STEEP - TILT * x0;
		for (let m = 0; m < 4 * BLOCK; m++) {
			const x1 = four[m], u1 = STEEP * x1 + SIDE, F1 = sqrt(1 + u1 * u1) / STEEP - TILT * x1, d = x1 - x0; let y; if (d > 1e-5 || d < -1e-5) y = (F1 - F0) / d; else { const u = STEEP * ((x0 + x1) / 2) + SIDE; y = u / sqrt(1 + u * u) - TILT; }
			four[m] = NEAR * (y1 + y2) - DULL * (y + y3); y3 = y2; y2 = y1; y1 = y; x0 = x1; F0 = F1;
		}
		this.x = x0; this.y1 = y1; this.y2 = y2; this.y3 = y3;
	}
	hard(four) {
		let x0 = this.x, { y1, y2, y3 } = this, v = abs(x0), F0 = v > 1.5 ? v - .5625 : x0 * x0 / 2 - x0 * x0 * x0 * x0 / 27;
		for (let m = 0; m < 4 * BLOCK; m++) {
			const x1 = four[m]; v = abs(x1); const F1 = v > 1.5 ? v - .5625 : x1 * x1 / 2 - x1 * x1 * x1 * x1 / 27, d = x1 - x0; let y; if (d > 1e-5 || d < -1e-5) y = (F1 - F0) / d; else { const x = (x0 + x1) / 2; y = x > 1.5 ? 1 : x < -1.5 ? -1 : x - x * x * x * 4 / 27; }
			four[m] = NEAR * (y1 + y2) - DULL * (y + y3); y3 = y2; y2 = y1; y1 = y; x0 = x1; F0 = F1;
		}
		this.x = x0; this.y1 = y1; this.y2 = y2; this.y3 = y3;
	}
	/** k: how round its bend is, for each sample. */
	knee(four, k) {
		let x0 = this.x, { y1, y2, y3 } = this, F0 = 0;
		for (let i = 0, m = 0, was = -1; i < BLOCK; i++) {
			const w = k[i], high = 1 + w; if (w !== was) { const a = abs(x0), o = a - 1 + w; F0 = o <= 0 ? a * a / 2 : a >= high ? a - .5 - w * w / 6 : a * a / 2 - o * o * o / (12 * w); was = w; }
			for (let j = 0; j < 4; j++, m++) {
				const x1 = four[m], a = abs(x1), o = a - 1 + w, F1 = o <= 0 ? a * a / 2 : a >= high ? a - .5 - w * w / 6 : a * a / 2 - o * o * o / (12 * w), d = x1 - x0; let y; if (d > 1e-5 || d < -1e-5) y = (F1 - F0) / d; else { const x = (x0 + x1) / 2, h = abs(x), q = h - 1 + w; y = q <= 0 ? h : h >= high ? 1 : h - q * q / (4 * w); if (x < 0) y = -y; }
				four[m] = NEAR * (y1 + y2) - DULL * (y + y3); y3 = y2; y2 = y1; y1 = y; x0 = x1; F0 = F1;
			}
		}
		this.x = x0; this.y1 = y1; this.y2 = y2; this.y3 = y3;
	}
	from(o) { this.a.from(o.a); this.b.from(o.b); this.x = o.x; this.y1 = o.y1; this.y2 = o.y2; this.y3 = o.y3; }
	reset() { this.a.reset(); this.b.reset(); this.x = this.y1 = this.y2 = this.y3 = 0; }
}
/** 31 for the first filters, there and back, 5.5 for the second, half of one for the curve. */
export const LATE = 37;
/** What bends a wave: keeps the plain sound as late as the bent one (`late`). A kind of it has wet(l, r, L, R): l, r is what came in and becomes the effect; L, R is the plain sound, late. `adds`: the effect is added to the plain sound, not put in its place. */
const WARM_UP = 2;
class Late {
	constructor(adds, late = LATE) { this.adds = adds; this.late = late; this.mix = new Glide(); this.gain = new Glide(); this.gain.set(1, true); this.keep = [0, 1].map(() => new Float64Array(late + BLOCK)); this.w = [array(), array()]; this.bend = [new Bend(), new Bend()]; this.off = this.one = true; this.cold = 0; }
	/** Both sides through the curve. As long as they are the same, one is worked out for both: bending is most of what these effects cost. */
	both(l, r, curve, k) { this.bend[0].run(l, curve, k); if (this.one) r.set(l); else this.bend[1].run(r, curve, k); }
	run(L, R) {
		const { mix, gain, late, w: [l, r], keep: [p, q] } = this, idle = mix.left === 0 && mix.v === 0; if (!idle) { l.set(L); r.set(R); }
		p.copyWithin(0, BLOCK); q.copyWithin(0, BLOCK); for (let i = 0; i < BLOCK; i++) { p[late + i] = L[i]; q[late + i] = R[i]; }
		if (idle) { if (!this.off) { this.clear(); this.off = this.one = true; } this.cold = WARM_UP; gain.end(); for (let i = 0; i < BLOCK; i++) { L[i] = p[i]; R[i] = q[i]; } return; }
		if (this.one) { let i = 0; while (i < BLOCK && L[i] === R[i]) i++; if (i < BLOCK) { this.one = false; this.bend[1].from(this.bend[0]); } }
		this.off = false; this.wet(l, r, p, q); if (this.cold > 0) { this.cold--; gain.end(); for (let i = 0; i < BLOCK; i++) { L[i] = p[i]; R[i] = q[i]; } return; } // its filters begin from nothing in the middle of a sound: that is over before any of it is heard
		for (let i = 0; i < BLOCK; i++) { const m = mix.next(), g = m * gain.next(), d = this.adds ? 1 : 1 - m; L[i] = d * p[i] + g * l[i]; R[i] = d * q[i] + g * r[i]; }
	}
	reset() { for (const k of this.keep) k.fill(0); this.cold = 0; this.one = true; this.clear(); this.mix.end(); this.gain.end(); }
}

// --- only the loudness ------------------------------------------------------------------------------------------------------------------------------
/** Opens as soon as a sample is over the threshold; closes when none was over the lower one for as long as `hold`. Opening goes evenly in amplitude, closing evenly in dB, so both take exactly as long as they are set to. */
class Gate {
	constructor() { this.peak = new Peak(); this.T = new Glide(); this.F = new Glide(); this.S = new Glide(); this.less = 0; this.reset(); }
	reset() { this.peak.reset(); this.open = false; this.quiet = 0; this.T.end(); this.F.end(); this.S.end(); this.a = amp(this.F.v); }
	set(p, jump) { this.T.step(p.threshold, jump); this.F.step(p.range, jump); this.hyst = p.hyst; this.S.step(p.ratio - 1, jump); this.up = 1 / samples(p.attack); this.down = amp(p.range / samples(p.release)); this.hold = samples(p.hold); if (jump) this.a = this.open ? 1 : amp(p.range); }
	run(L, R, sideL = L, sideR = R) {
		const { peak, T, F, S, hyst, up, down, hold } = this; let { a, open, quiet } = this, least = 1, t = T.v, range = F.v, top = amp(t), low = amp(t - hyst), floor = amp(range);
		for (let i = 0; i < BLOCK; i++) {
			if (T.left > 0) { t = T.next(); top = amp(t); low = amp(t - hyst); } if (F.left > 0) { range = F.next(); floor = amp(range); } const steep = S.next();
			const x = max(abs(sideL[i]), abs(sideR[i])), y = peak.next(x); if (x >= top) { open = true; quiet = 0; } else if (open) { if (x >= low) quiet = 0; else if (++quiet > hold) open = false; }
			let want = 1; if (!open) { const over = y > 1e-9 ? (dB(y) - t) * steep : -Infinity; want = over >= 0 || steep === 0 ? 1 : over <= range ? floor : amp(over); }
			if (a < want) a = min(want, a + up); else if (a > want) a = max(want, a * down); if (a < least && y > 1e-5) least = a; if (a !== 1) { L[i] *= a; R[i] *= a; }
		}
		this.a = a; this.open = open; this.quiet = quiet; if (least < 1) this.less = min(this.less, dB(least));
	}
}
/** Goes down by `amount` while the other sound is there; the way down and back is soft at both ends and takes exactly as long as it is set to. */
class Ducker {
	constructor() { this.peak = new Peak(); this.amount = new Glide(); this.T = new Glide(); this.less = 0; this.u = this.quiet = 0; }
	reset() { this.peak.reset(); this.u = this.quiet = 0; this.amount.end(); this.T.end(); }
	set(p, jump) { this.amount.set(p.amount, jump); this.T.step(p.threshold, jump); this.up = 1 / samples(p.attack); this.down = 1 / samples(p.release); this.hold = p.hold * RATE / 1000; }
	run(L, R, sideL, sideR) {
		const { peak, amount, T, up, down, hold } = this; let { u, quiet } = this, most = 0;
		for (let i = 0; i < BLOCK; i++) {
			const x = sideL ? max(abs(sideL[i]), abs(sideR[i])) : 0, y = sideL ? peak.next(x) : 0, t = T.next(), k = y > 1e-9 ? within((dB(y) - t) / 6, 0, 1) : 0, A = amount.next(); if (k > 0 && k >= u && x >= .7 * y) quiet = 0; else quiet++; if (k >= u) u = min(k, u + up); else if (quiet > hold) u = max(k, u - down); // the hold counts from the last wave of the other sound, not from when its loudness has sunk
			if (u > 0) { const d = A * smooth(u), g = amp(-d); if (d > most) most = d; L[i] *= g; R[i] *= g; }
		}
		this.u = u; this.quiet = quiet; if (-most < this.less) this.less = -most;
	}
}
/** Goes by how the loudness changes, not by how high it is: against one that is slow to rise a hit stands out, against one that is slow to sink its tail falls behind. Both differences count up to MOST dB. */
const MOST = 15, FAR = amp(MOST);
class Transient {
	constructor() { this.peak = new Peak(); this.gain = new Glide(); this.a = new Glide(); this.b = new Glide(); this.slow = this.long = 0; }
	reset() { this.peak.reset(); this.slow = this.long = 0; this.gain.end(); this.a.end(); this.b.end(); }
	set(p, jump) { this.gain.set(amp(p.gain), jump); this.a.set(p.attack / MOST, jump); this.b.set(p.sustain / MOST, jump); this.rise = 1 - fall(p.length); this.sink = fall(p.ring); }
	run(L, R) {
		const { peak, rise, sink } = this; let { slow, long } = this;
		for (let i = 0; i < BLOCK; i++) {
			const y = peak.next(max(abs(L[i]), abs(R[i]))), A = this.a.next(), S = this.b.next(); let g = this.gain.next();
			slow = y > slow ? max(slow + (y - slow) * rise, y / FAR) : y; long = y > long ? y : min(y + (long - y) * sink, y * FAR); if (y > 1e-9) { const d = (y > slow ? A * log(y / slow) : 0) + (long > y ? S * log(long / y) : 0); if (d !== 0) g *= exp(d); } if (g !== 1) { L[i] *= g; R[i] *= g; }
		}
		this.slow = slow; this.long = long;
	}
}

// --- by frequency ------------------------------------------------------------------------------------------------------------------------------------
/** Loudness is looked at and the gain worked out every EVERY samples; in between it goes straight. */
const EVERY = 8, LIFT = 24, KNEE_DB = 6;
/** What a band gets: turned down above t, lifted up below u, by LIFT at most, and nothing from 66 to 84 dB below on: hiss stays hiss. */
function pull(x, t, u, down, up) { const o = x - t, d = 2 * o <= -KNEE_DB ? 0 : 2 * o < KNEE_DB ? (o + KNEE_DB / 2) ** 2 / (2 * KNEE_DB) : o; let g = -d * down; if (x < u && x > -84) g += min(LIFT, (u - x) * up) * smooth(min(1, (x + 84) / 18)); return g; }
/** Three bands by Linkwitz-Riley crossovers of 24 dB an octave; the lows go through the second one's phase too, so the three add up to a flat whole. */
class Multiband {
	constructor() {
		this.one = [new Filter("low"), new Filter("low"), new Filter("high"), new Filter("high")]; this.two = [new Filter("all"), new Filter("low"), new Filter("low"), new Filter("high"), new Filter("high")]; this.b = [0, 1, 2].map(() => ({ l: array(), r: array(), peak: new Peak(), d: 0, g: 1, gain: new Glide(), t: new Glide(), u: new Glide(), up: 0, down: 0 })); this.amount = new Glide(); this.down = new Glide(); this.up = new Glide(); this.less = 0;
	}
	set(p, jump) {
		for (const f of this.one) f.aim(p.low, jump); for (const f of this.two) f.aim(p.high, jump); this.amount.set(p.amount / 100, jump); this.down.step(1 - 1 / p.ratio, jump); this.up.step(1 - 1 / p.lift, jump);
		const [a, b, c] = this.b, take = (x, t, u, g, k) => { x.t.step(t, jump); x.u.step(u, jump); x.gain.set(g, jump); x.down = exp(-EVERY / samples(p.attack * k)); x.up = exp(-EVERY / samples(p.release * k)); }; take(a, p.t1, p.u1, p.g1, 2); take(b, p.t2, p.u2, p.g2, 1); take(c, p.t3, p.u3, p.g3, .5); if (jump) for (const x of this.b) x.g = amp(this.amount.v * (x.d + x.gain.v));
	}
	run(L, R) {
		const [a, b, c] = this.b, [l1, l2, h1, h2] = this.one, [all, m1, m2, t1, t2] = this.two; l1.run(L, R, a.l, a.r); l2.run(a.l, a.r); all.run(a.l, a.r); h1.run(L, R, c.l, c.r); h2.run(c.l, c.r); m1.run(c.l, c.r, b.l, b.r); m2.run(b.l, b.r); t1.run(c.l, c.r); t2.run(c.l, c.r); let least = 0;
		for (let i = 0; i < BLOCK; i += EVERY) {
			const A = this.amount.skip(EVERY), down = this.down.skip(EVERY), up = this.up.skip(EVERY); for (let j = i; j < i + EVERY; j++) { L[j] = 0; R[j] = 0; }
			for (let n = 0; n < 3; n++) {
				const x = this.b[n]; let y = 0; for (let j = i; j < i + EVERY; j++) y = x.peak.next(max(abs(x.l[j]), abs(x.r[j])));
				const t = x.t.skip(EVERY), u = x.u.skip(EVERY), want = y > 1e-9 ? pull(dB(y), t, u, down, up) : 0; x.d = want + (x.d - want) * (want < x.d ? x.down : x.up); if (A * x.d < least && y > 1e-5) least = A * x.d;
				const to = amp(A * (x.d + x.gain.skip(EVERY))), by = (to - x.g) / EVERY; let g = x.g; for (let j = i; j < i + EVERY; j++) { g += by; L[j] += g * x.l[j]; R[j] += g * x.r[j]; } x.g = to;
			}
		}
		if (least < this.less) this.less = least;
	}
	reset() { for (const f of this.one) f.reset(); for (const f of this.two) f.reset(); this.amount.end(); this.down.end(); this.up.end(); for (const x of this.b) { x.peak.reset(); x.d = 0; x.t.end(); x.u.end(); x.gain.end(); x.g = amp(this.amount.v * x.gain.v); } }
}
/** One filter both listens and works. Band: what it lets through is added or taken away, so a tone there changes by exactly the gain. All Above: a shelf whose gain moves. At 0 dB every bit stays as it is. */
class Deess {
	constructor(p) { this.above = p.shape === 1; this.f = new Filter(this.above ? "high" : "band"); this.l = array(); this.r = array(); this.s = new Float64Array(4); this.peak = new Peak(); this.hear = new Glide(); this.T = new Glide(); this.R = new Glide(); this.P = new Glide(); this.d = 0; this.a = 1; this.less = 0; this.q = new Glide(); }
	set(p, jump) { this.q.set(log(p.q), jump); this.f.aim(p.freq, jump); this.hear.set(p.hear, jump); this.T.step(p.threshold, jump); this.R.step(p.range, jump); this.P.step(1 - 1 / p.ratio, jump); this.up = exp(-EVERY / samples(p.attack)); this.down = exp(-EVERY / samples(p.release)); }
	run(L, R) {
		const { f, l, r, s, above, hear, peak } = this; if (!above) { const soft = this.q.left === BLOCK; f.width(exp(this.q.skip(BLOCK)), soft); } let g0 = f.g; f.run(L, R, l, r); const dg = (f.g - g0) / BLOCK; let least = 0;
		for (let i = 0; i < BLOCK; i += EVERY) {
			let y = 0; for (let j = i; j < i + EVERY; j++) y = peak.next(max(abs(l[j]), abs(r[j])));
			const t = this.T.skip(EVERY), range = this.R.skip(EVERY), part = this.P.skip(EVERY), over = y > 1e-9 ? max(0, dB(y) - t) * part : 0, want = range < 0 ? max(range, -over) : min(range, over); let d = want + (this.d - want) * (abs(want) > abs(this.d) ? this.up : this.down); if (want === 0 && abs(d) < 1e-5) d = 0; this.d = d; if (d < least) least = d;
			const to = d === 0 ? 1 : amp(above ? d / 2 : d), by = (to - this.a) / EVERY; let a = this.a;
			for (let j = i; j < i + EVERY; j++) {
				a += by; const x = L[j], z = R[j], h = hear.next(); let u, v; g0 += dg;
				if (!above) { u = (a - 1) * l[j]; v = (a - 1) * r[j]; }
				else { const g = g0 * sqrt(a), k = Math.SQRT2, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2, m0 = a * a - 1, m1 = k * (1 - a) * a, m2 = 1 - a * a, e = x - s[1], p = a1 * s[0] + a2 * e, q = s[1] + a2 * s[0] + a3 * e, w = z - s[3], c = a1 * s[2] + a2 * w, o = s[3] + a2 * s[2] + a3 * w; s[0] = 2 * p - s[0]; s[1] = 2 * q - s[1]; s[2] = 2 * c - s[2]; s[3] = 2 * o - s[3]; u = m0 * x + m1 * p + m2 * q; v = m0 * z + m1 * c + m2 * o; }
				L[j] = h === 0 ? x + u : x * (1 - h) + u; R[j] = h === 0 ? z + v : z * (1 - h) + v;
			}
			this.a = to;
		}
		for (let i = 0; i < 4; i++) s[i] = tiny(s[i]); if (least < this.less) this.less = least;
	}
	reset() { this.f.reset(); this.s.fill(0); this.peak.reset(); this.d = 0; this.a = 1; this.hear.end(); this.q.end(); this.T.end(); this.R.end(); this.P.end(); }
}
/**
 * New tones out of the lows, both channels as one. An octave below: the lows, turned over at every second time they pass zero upwards. Overtones 2, 3 and 4: the lows brought to full height, bent by the curves that make just these out of a tone
 * (Chebyshev), and brought back to their own height. Both are as loud as the lows are, so nothing depends on the loudness. Nothing reaches above 1,000 Hz, so nothing folds back.
 *
 * Which of two waves is turned over can't be told from the waves: a tone looks the same one wave later, its octave below doesn't. Counted from the start of the sound it would take all of it to know. So it is settled by rule:
 * - After a rest (no wave of the lows for REST samples) the first wave is always the same way up, so every hit gets the same octave.
 * - A sound that goes on is settled anew at every multiple of GRID on the timeline, by the first wave after it, if it has lasted for AGE by then. Is the octave the other way up than that, it isn't flipped, which would click,
 *   but turned by half a wave in the course of the time up to the next multiple: it is lower by .44 Hz meanwhile. For that it is mixed with itself a quarter of a wave later.
 * So what it does hangs on the last AGE + 2 GRID samples and the place on the timeline, and on nothing before.
 */
const GRID = 59999, AGE = 12000, REST = 4800, SLIP = GRID - REST, TURN_C = Math.cos(PI / SLIP), TURN_S = sin(PI / SLIP), EASE = 1 - fall(5);
class Sub {
	constructor() { this.lows = [new Filter("low"), new Filter("low")]; this.deep = [new Filter("low"), new Filter("low"), new Filter("high")]; this.over = [new Filter("high"), new Filter("low")]; this.peak = new Peak(); this.m = array(); this.o = array(); this.t = array(); this.sub = new Glide(); this.harm = new Glide(); this.low = new Glide(); this.gain = new Glide(); this.edge = new Glide(); this.cos = array(); this.sin = array(); this.lag = array(); this.anew(); }
	/** As if nothing had been before. `sign`: the octave as heard is that times what the filters hold. */
	anew() { this.turn = this.sign = this.c = 1; this.armed = this.waits = false; this.rest = true; this.p = this.q = this.s = this.last = this.slip = this.goal = this.onset = this.since = this.x1 = this.y1 = 0; this.wave = 800; this.k = this.kTo = -1; this.n = 0; }
	/** Where on the timeline it begins. */
	at(n) { this.n = n; this.peak.n = (n % PART + PART) % PART; }

	set(p, jump) {
		for (const f of this.lows) f.aim(p.freq, jump); this.deep[0].aim(p.freq * .7, jump); this.deep[1].aim(p.freq * .7, jump); this.deep[2].aim(16, jump); this.over[0].aim(p.freq * .9, jump); this.over[1].aim(p.freq * 6, jump);
		this.sub.set(p.sub / 100 * 2, jump); this.harm.set(p.harm / 100 * 1.4, jump); this.low.set(amp(p.low) - 1, jump); this.gain.set(amp(p.gain), jump); this.edge.set(tan(PI * p.freq * 1.5 / RATE), jump);
	}
	run(L, R) {
		const { m, o, t, lows, deep, over, peak, cos, sin: sine, lag } = this; let { turn, armed, p, q, sign, c: co, s: si, rest, waits, slip, goal, last, since, n: now, k: ease, x1, y1 } = this, to = (now % GRID + GRID) % GRID; for (let i = 0; i < BLOCK; i++) m[i] = (L[i] + R[i]) / 2; for (const f of lows) f.run(m, m, m, t);
		for (let i = 0; i < BLOCK; i++) { const x = m[i], e = peak.next(abs(x)); 
			if (to === 0 && !rest && now - this.onset >= AGE) { waits = true; goal = 0; } else if (to === REST) { waits = false; if (goal === -sign) slip = SLIP; goal = 0; } now++; since++; if (++to === GRID) to = 0;
			if (x < -.15 * e) armed = true;
			else if (armed && x >= 0) {
				armed = false; turn = -turn; if (waits) { waits = false; goal = -turn; } if (rest) { rest = false; this.onset = now; } else { this.wave += (since - this.wave) * .4; const w = tan(PI / 2 / max(100, this.wave)); this.kTo = (w - 1) / (w + 1); } since = 0;
			}
			if (!rest && since > REST && (x * last <= 0 || abs(x) < 1e-5)) { rest = true; waits = armed = false; slip = goal = 0; if (co < 0) sign = -sign; co = 1; si = 0; turn = sign; } last = x;
			if (slip > 0) { const v = co * TURN_C - si * TURN_S; si = co * TURN_S + si * TURN_C; co = v; if (--slip === 0) { sign = -sign; co = 1; si = 0; } } cos[i] = sign * co; sine[i] = sign * si; ease += (this.kTo - ease) * EASE; lag[i] = ease;
			const n = e > 1e-9 ? x / e : 0, n2 = n * n; o[i] = e > 1e-9 ? e * (.55 * (2 * n2 - 1) + .45 * n * (4 * n2 - 3) + .25 * (8 * n2 * (n2 - 1) + 1)) : 0; m[i] = x * turn; }
		for (const f of deep) f.run(m, m, m, t); for (let i = 0; i < BLOCK; i++) { const x = m[i], y = lag[i] * (x - y1) + x1; x1 = x; y1 = y; m[i] = sine[i] === 0 ? cos[i] * x : cos[i] * x + sine[i] * y; } for (const f of over) f.run(o, o, o, t);
		for (let i = 0; i < BLOCK; i++) {
			const e = this.edge.next(), k = e / (1 + e), v = (L[i] - p) * k, w = (R[i] - q) * k, a = p + v, b = q + w; p = a + v; q = b + w; const g = this.gain.next(), c = this.low.next(), add = this.sub.next() * m[i] + this.harm.next() * o[i];
			L[i] = g * (L[i] + c * a + add); R[i] = g * (R[i] + c * b + add);
		}
		this.turn = turn; this.armed = armed; this.p = tiny(p); this.q = tiny(q); this.sign = sign; this.c = co; this.s = si; this.rest = rest; this.waits = waits; this.slip = slip; this.goal = goal; this.last = last; this.since = since; this.n = now; this.k = ease; this.x1 = tiny(x1); this.y1 = tiny(y1);
	}
	reset() { for (const f of [...this.lows, ...this.deep, ...this.over]) f.reset(); this.peak.reset(); this.anew(); for (const g of [this.sub, this.harm, this.low, this.gain, this.edge]) g.end(); }
}

// --- what bends the wave ----------------------------------------------------------------------------------------------------------------------------
/** Takes away what stands still (below 8 Hz): a curve that is not the same on both sides leaves some. */
const STILL = exp(-2 * PI * 8 / RATE);
class Still { constructor() { this.x = this.y = 0; } run(b) { let { x, y } = this; for (let i = 0; i < BLOCK; i++) { const v = b[i]; y = v - x + STILL * y; x = v; b[i] = y; } this.x = x; this.y = tiny(y); } reset() { this.x = this.y = 0; } }
/** Tape gives in to the highs first: they are turned up before the curve and down by exactly as much after it. */
const HIGHS = .8, AT = 1 - exp(-2 * PI * 2800 / RATE), N0 = 1 + HIGHS - HIGHS * AT, N1 = (1 - AT) * (1 + HIGHS);
class Tilt {
	constructor() { this.a = this.b = this.c = 0; } reset() { this.a = this.b = this.c = 0; }
	before(x) { let a = this.a; for (let i = 0; i < BLOCK; i++) { a += (x[i] - a) * AT; x[i] += HIGHS * (x[i] - a); } this.a = tiny(a); }
	after(x) { let { b, c } = this; for (let i = 0; i < BLOCK; i++) { const v = x[i]; c = (v - (1 - AT) * b + N1 * c) / N0; b = v; x[i] = c; } this.b = b; this.c = tiny(c); }
}
/** How loud something is over the last 20 ms, for two channels. Highs count for more, about as the ear has it. */
const SLOW = 1 - fall(20), EAR = 1 - exp(-2 * PI * 1500 / RATE), QUIET = 1e-6;
const CURVES = [SOFT, WARM, HARD], HALF = .35;
class Saturation extends Late {
	constructor(p) { super(false); this.shape = p.shape; this.curve = CURVES[p.shape]; this.drive = new Glide(); this.level = new Glide(); this.still = [new Still(), new Still()]; this.tilt = [new Tilt(), new Tilt()]; this.tone = new Filter("low"); this.d = array(); this.e = new Float64Array(4); this.was = this.is = 0; }
	set(p, jump) { this.drive.set(p.drive / DB, jump); this.mix.set(p.mix / 100, jump); this.gain.set(amp(p.gain), jump); this.level.set(1 - p.level, jump); this.tone.aim(p.cut >= 20000 ? 23900 : p.cut, jump); }
	wet(l, r, L, R) {
		const { d, e, drive, level, tilt, shape } = this; drive.powers(d); for (let i = 0; i < BLOCK; i++) { const g = d[i]; l[i] *= g; r[i] *= g; }
		if (shape === 0) { tilt[0].before(l); tilt[1].before(r); } this.both(l, r, this.curve); if (shape === 0) { tilt[0].after(l); tilt[1].after(r); } this.tone.run(l, r); if (shape === 1) { this.still[0].run(l); this.still[1].run(r); }
		// as loud as it came in: first by what the drive is likely to do, the rest by what it did
		let { was, is } = this, [e0, e1, e2, e3] = e, g = 0, s = 1, q = QUIET;
		for (let i = 0; i < BLOCK; i++) {
			if (d[i] !== g) { g = d[i]; s = sqrt(1 + (g * HALF) ** 2) / g; q = QUIET * (g * s) ** 2; } const E = level.next(), x = L[i], y = R[i], u = l[i] * s, v = r[i] * s; e0 += (x - e0) * EAR; e1 += (y - e1) * EAR; e2 += (u - e2) * EAR; e3 += (v - e3) * EAR; const a = x + .58 * (x - e0), b = y + .58 * (y - e1), c = u + .58 * (u - e2), h = v + .58 * (v - e3);
			was += (a * a + b * b - was) * SLOW; is += (c * c + h * h - is) * SLOW; if (E === 0) continue; let k = s * sqrt((was + QUIET) / (is + q)); if (E < 1) k = k ** E; l[i] *= k; r[i] *= k;
		}
		this.was = tiny(was); this.is = tiny(is); e[0] = tiny(e0); e[1] = tiny(e1); e[2] = tiny(e2); e[3] = tiny(e3);
	}
	clear() { for (const x of [...this.bend, ...this.still, ...this.tilt, this.tone]) x.reset(); this.e.fill(0); this.was = this.is = 0; this.drive.end(); this.level.end(); }
}
/** The highs by themselves are bent, and what is new below them is taken away again. */
class Exciter extends Late {
	constructor() { super(true); this.before = new Filter("high"); this.after = new Filter("high"); this.drive = new Glide(); this.d = array(); }
	set(p, jump) { this.before.aim(p.freq, jump); this.after.aim(p.freq, jump); this.drive.set(p.drive / DB, jump); this.mix.set(p.mix / 100, jump); }
	wet(l, r) {
		const { d, drive } = this; this.before.run(l, r); if (drive.left > 0) for (let i = 0; i < BLOCK; i++) { const u = drive.next(), g = exp(u); d[i] = exp(-.6 * u); l[i] *= g; r[i] *= g; } else { const g = exp(drive.v); d.fill(exp(-.6 * drive.v)); for (let i = 0; i < BLOCK; i++) { l[i] *= g; r[i] *= g; } }
		this.both(l, r, WARM); this.after.run(l, r); for (let i = 0; i < BLOCK; i++) { l[i] *= d[i]; r[i] *= d[i]; }
	}
	clear() { for (const x of [...this.bend, this.before, this.after]) x.reset(); this.drive.end(); }
}
/**
 * A wave that was cut off swings over the edge again on its way back to fewer samples (a tone of 10 kHz by 2 dB). Cutting once more would fold that back, so it is turned down there instead: the least gain any of the next TIPS samples needs,
 * let go over 50 ms and evened out over as many. Nothing is over 1 after it, TIPS - 1 samples later; where nothing was, every bit stays as it is.
 */
const TIPS = 48, CLOSE = .7, BACK_MS = 50, BACK = 1 - fall(BACK_MS);
/** What the wave does between two samples, at a quarter, half and three quarters, from four on each side: a tip seldom lies on a sample, and by which part it is missed wanders, which would be heard as a tremble. */
const BETWEEN = [.25, .5, .75].map((u) => { const w = Float64Array.from({ length: 8 }, (_, j) => { const x = j - 3 - u; return sin(PI * x) / (PI * x) * bessel(5 * sqrt(1 - (x / 4.01) ** 2)); }), s = w.reduce((a, b) => a + b, 0); return w.map((v) => v / s); });
class Tips {
	constructor() { this.l = new Float64Array(TIPS); this.r = new Float64Array(TIPS); this.need = new Float64Array(TIPS); this.e = new Float64Array(TIPS); this.reset(); }
	reset() { this.l.fill(0); this.r.fill(0); this.need.fill(1); this.e.fill(1); this.at = this.near = 0; this.least = this.env = 1; this.sum = TIPS; this.below = 0; }
	run(L, R) {
		const { l, r, need, e } = this; let { at, least, sum, below, env } = this, was3 = this.near;
		for (let i = 0; i < BLOCK; i++) {
			l[at] = L[i]; r[at] = R[i]; const a = (at + TIPS - 3) % TIPS, now3 = max(abs(l[a]), abs(r[a])); let x = max(abs(L[i]), abs(R[i]));
			if (was3 > CLOSE || now3 > CLOSE) for (let k = 0; k < 3; k++) { const w = BETWEEN[k]; let p = 0, q = 0; for (let j = 0, m = (at + TIPS - 7) % TIPS; j < 8; j++) { p += w[j] * l[m]; q += w[j] * r[m]; if (++m === TIPS) m = 0; } p = max(abs(p), abs(q)); if (p > x) x = p; }
			was3 = now3; const n = x > 1 ? 1 / x : 1, old = need[at]; need[at] = n; if (n <= least) least = n; else if (old === least && old < 1) { least = 1; for (let j = 0; j < TIPS; j++) if (need[j] < least) least = need[j]; }
			env = least < env ? least : env + (least - env) * BACK; if (env > .999999 && least === 1) env = 1; const was = e[at]; e[at] = env; sum += env - was; if (was < 1) below--; if (env < 1) below++; if (below === 0) sum = TIPS; at = at + 1 === TIPS ? 0 : at + 1; const g = below > 0 ? sum / TIPS : 1; L[i] = l[at] * g; R[i] = r[at] * g;
		}
		this.near = was3; this.at = at; this.least = least; this.env = env; this.sum = sum; this.below = below;
	}
}
/** Bent at four times the samples, then the tips that came back. */
class Clipper extends Late {
	constructor() { super(false, LATE + TIPS - 1); this.tips = new Tips(); this.in = new Glide(); this.top = new Glide(); this.soft = new Glide(); this.k = array(); this.c = array(); this.g = array(); this.less = 0; }
	set(p, jump) { this.in.set(p.drive / DB, jump); this.top.set(p.ceiling / DB, jump); this.soft.set(p.soft / 100, jump); this.mix.set(p.mix / 100, jump); }
	wet(l, r) {
		const { k, c } = this; let most = 1; this.top.powers(c); this.in.powers(this.g); for (let i = 0; i < BLOCK; i++) { k[i] = max(1e-6, this.soft.next()); const g = this.g[i] / c[i]; l[i] *= g; r[i] *= g; const x = max(abs(l[i]), abs(r[i])); if (x > most) most = x; }
		if (most > 1) this.less = min(this.less, -dB(most)); this.both(l, r, KNEE, k); this.tips.run(l, r); for (let i = 0; i < BLOCK; i++) { const t = c[i] * (1 - 1e-7); l[i] = within(l[i] * t, -t, t); r[i] = within(r[i] * t, -t, t); }
	}
	clear() { this.bend[0].reset(); this.bend[1].reset(); this.tips.reset(); this.in.end(); this.top.end(); this.soft.end(); }
}

// `before`: how far back a start in the middle has to run up where it is more than the engine thinks: the tips of the clipper sink for longer than it has a tail, the lows of the multiband take twice the set times (each seven times over: 60 dB)
const none = () => 0;
export const SOUNDS = {
	gate: { make: Gate, tail: none }, transient: { make: Transient, tail: none }, ducker: { make: Ducker, tail: none },
	multiband: { make: Multiband, tail: () => 9600, before: (p) => 14 * samples(p.attack + p.release) }, deess: { make: Deess, tail: (p) => 2400 + 4 * RATE * (p.shape ? 1 : p.q) / p.freq, other: "shape" }, sub: { make: Sub, tail: () => 14400, before: () => AGE + 2 * GRID + 9600 },
	saturation: { make: Saturation, tail: () => 14400, late: LATE, other: "shape" }, exciter: { make: Exciter, tail: () => 2400, late: LATE }, clipper: { make: Clipper, tail: () => 480, late: LATE + TIPS - 1, before: () => 7 * samples(BACK_MS) }
};
