// The effects of the Sound tab as a list: what each is called and what it can be set to. For both sides; numbers only. How they sound: sound-dsp.mjs.
// A parameter: [id, name, least, most, first, unit, "log" when its slider goes in steps of loudness or pitch, or a list of words for a choice (the number is the place in it)].
// `listens: true`: it can go by the sound of another track or bus (the field `from`). More effects: one list for each area in sound-more/.
// Below: what moves a parameter by itself (lines and modulators) as plain sums of the place, for the engine, for the sums of sound.mjs and for what is drawn.
import { LIST as DYNAMICS } from "./sound-more/dynamics-list.mjs";
import { LIST as MOTION } from "./sound-more/motion-list.mjs";
import { LIST as SPACE } from "./sound-more/space-list.mjs";
const eq = (n, name, f) => [[`f${n}`, `${name} Frequency`, 20, 20000, f, "Hz", "log"], [`g${n}`, `${name} Gain`, -24, 24, 0, "dB"], [`q${n}`, `${name} Width`, .1, 12, n === 1 || n === 4 ? .7 : 1, "", "log"]];
export const FX = {
	eq: { name: "EQ", icon: "sliders", params: [...eq(1, "Low", 120), ...eq(2, "Low Mid", 500), ...eq(3, "High Mid", 2500), ...eq(4, "High", 8000)] },
	lowcut: { name: "Low Cut", icon: "sliders", params: [["freq", "Frequency", 20, 20000, 120, "Hz", "log"], ["slope", "Slope", 0, 2, 1, "", ["12 dB", "24 dB", "48 dB"]], ["q", "Resonance", .3, 12, .7, "", "log"]] },
	highcut: { name: "High Cut", icon: "sliders", params: [["freq", "Frequency", 20, 20000, 6000, "Hz", "log"], ["slope", "Slope", 0, 2, 1, "", ["12 dB", "24 dB", "48 dB"]], ["q", "Resonance", .3, 12, .7, "", "log"]] },
	comp: { name: "Compressor", icon: "sliders", listens: true, params: [["threshold", "Threshold", -60, 0, -18, "dB"], ["ratio", "Ratio", 1, 20, 4, ": 1", "log"], ["attack", "Attack", .1, 200, 10, "ms", "log"], ["release", "Release", 5, 2000, 120, "ms", "log"], ["knee", "Knee", 0, 24, 6, "dB"], ["gain", "Make-up Gain", -12, 36, 0, "dB"], ["mix", "Mix", 0, 100, 100, "%"]] },
	dist: { name: "Distortion", icon: "sliders", params: [["shape", "Shape", 0, 3, 0, "", ["Soft", "Hard", "Fold", "Bit Crush"]], ["drive", "Drive", 0, 48, 12, "dB"], ["tone", "Tone", 200, 20000, 12000, "Hz", "log"], ["gain", "Output", -36, 12, -6, "dB"], ["mix", "Mix", 0, 100, 100, "%"]] },
	delay: { name: "Delay", icon: "sliders", params: [["time", "Time", 1, 2000, 250, "ms", "log"], ["feedback", "Feedback", 0, 95, 35, "%"], ["cut", "High Cut", 200, 20000, 6000, "Hz", "log"], ["side", "Side to Side", 0, 1, 0, "", ["Off", "On"]], ["mix", "Mix", 0, 100, 25, "%"]] },
	reverb: { name: "Reverb", icon: "sliders", params: [["size", "Size", 0, 100, 45, "%"], ["decay", "Decay", .1, 12, 1.4, "s", "log"], ["before", "Pre-Delay", 0, 250, 12, "ms"], ["damp", "High Cut", 500, 20000, 7000, "Hz", "log"], ["low", "Low Cut", 20, 2000, 150, "Hz", "log"], ["width", "Width", 0, 100, 100, "%"], ["mix", "Mix", 0, 100, 20, "%"]] },
	width: { name: "Stereo Width", icon: "sliders", params: [["width", "Width", 0, 200, 100, "%"], ["swap", "Swap Sides", 0, 1, 0, "", ["Off", "On"]]] },
	...DYNAMICS, ...MOTION, ...SPACE
};
export const FX_MOST = 12;
/** A new effect of this kind with its first settings. */
export const newFx = (id, kind) => ({ id, kind, on: true, ...FX[kind].listens && { from: null }, ...Object.fromEntries(FX[kind].params.map(([p, , , , first]) => [p, first])) });

// --- what moves a parameter by itself ---
/** A parameter between its least and its most as 0 to 1, in the steps its slider has, and back. Every sum of a modulator is done there, so a frequency moves in octaves. */
export const toUnit = ([, , a, b, , , how], v) => Math.min(1, Math.max(0, how === "log" ? Math.log(v / a) / Math.log(b / a) : (v - a) / (b - a)));
export const fromUnit = ([, , a, b, , , how], u) => { const x = Math.min(1, Math.max(0, u)), v = how === "log" ? a * (b / a) ** x : a + (b - a) * x; return Array.isArray(how) ? Math.round(v) : v; };
/** Sources that move parameters, in the shape of FX. `listens`: as there. */
export const MODS = {
	lfo: { name: "LFO", params: [["shape", "Shape", 0, 4, 0, "", ["Sine", "Triangle", "Saw Up", "Saw Down", "Square"]], ["rate", "Rate", .01, 100, 2, "Hz", "log"], ["phase", "Phase", 0, 360, 0, "°"], ["fade", "Fade In", 0, 10000, 0, "ms"], ["both", "Direction", 0, 1, 1, "", ["Up", "Up and Down"]]] },
	env: { name: "Envelope", params: [["delay", "Delay", 0, 10000, 0, "ms"], ["attack", "Attack", 0, 10000, 10, "ms"], ["hold", "Hold", 0, 10000, 0, "ms"], ["decay", "Decay", 1, 20000, 300, "ms", "log"], ["sustain", "Sustain", 0, 100, 0, "%"], ["curve", "Curve", -100, 100, 50, "%"]] },
	follow: { name: "Follow Loudness", listens: true, params: [["attack", "Attack", .1, 500, 5, "ms", "log"], ["release", "Release", 1, 3000, 120, "ms", "log"], ["least", "Quiet", -80, 0, -48, "dB"], ["most", "Loud", -60, 12, -6, "dB"]] },
	random: { name: "Random", params: [["rate", "Rate", .01, 100, 4, "Hz", "log"], ["smooth", "Smooth", 0, 100, 50, "%"], ["seed", "Seed", 0, 999999, 0, ""]] },
	knob: { name: "Knob", params: [["value", "Value", 0, 100, 0, "%"]] }
};
export const MODS_MOST = 12, TARGETS_MOST = 24;
export const newMod = (id, kind) => ({ id, kind, on: true, ...MODS[kind].listens && { from: null }, ...Object.fromEntries(MODS[kind].params.map(([p, , , , first]) => [p, first])), to: [] });
/** The parameter a line or a modulator names: "x3.freq" of these effects, "m1.value" of these modulators. Null when there is none. */
export function paramOf(fx, mods, key) { const [id, p] = key.split("."), f = fx.find((x) => x.id === id), m = f ? null : mods?.find((x) => x.id === id); return (f ? FX[f.kind] : m ? MODS[m.kind] : null)?.params.find((x) => x[0] === p) ?? null; }

// --- lines ---
/** The stretch of a line a place lies in, by its first point. */
function partOf(points, t) { let a = 0, b = points.length - 1; while (b - a > 1) { const m = a + b >> 1; if (points[m][0] <= t) a = m; else b = m; } return a; }
/** The value of a line at a place; null without points. */
export function lineAt(points, t) {
	if (!points?.length) return null; const b = points.length - 1; if (t <= points[0][0]) return points[0][1]; if (t >= points[b][0]) return points[b][1];
	const a = partOf(points, t), [x, v, shape] = points[a], [y, w] = points[a + 1]; if (shape === "hold") return v; const u = (t - x) / (y - x); return v + (w - v) * (shape === "smooth" ? u * u * (3 - 2 * u) : u);
}
/** The same for the line of a parameter: between two points it goes in the steps of the parameter's slider, so a straight line from 200 to 3200 Hz goes the same way in every octave. A choice is a whole number. What is drawn goes by this, too. */
export function paramLineAt([, , , , , , how], points, t) {
	if (how !== "log") { const v = lineAt(points, t); return v !== null && Array.isArray(how) ? Math.round(v) : v; }
	if (!points?.length) return null; const b = points.length - 1; if (t <= points[0][0]) return points[0][1]; if (t >= points[b][0]) return points[b][1];
	const a = partOf(points, t), [x, v, shape] = points[a], [y, w] = points[a + 1]; if (shape === "hold" || v === w) return v; const u = (t - x) / (y - x); return v * (w / v) ** (shape === "smooth" ? u * u * (3 - 2 * u) : u);
}

// --- how far something has run whose speed changes on the way: a tape by its pitch line, an LFO by its rate ---
const { exp, expm1, log, abs, floor, min, max, sin, PI } = Math, RATE = 48000;
/** Places and weights for adding up a smooth piece (Gauss and Legendre, 16 places): exact to about 1e-12 here. */
const GAUSS = (() => { const n = 16, out = []; for (let i = 0; i < n; i++) { let x = Math.cos(PI * (i + .75) / (n + .5)), d = 1; for (let k = 0; k < 50; k++) { let a = 1, b = 0; for (let j = 0; j < n; j++) { const c = b; b = a; a = ((2 * j + 1) * x * b - j * c) / (j + 1); } d = n * (x * a - b) / (x * x - 1); const s = a / d; x -= s; if (abs(s) < 1e-15) break; } out.push([(x + 1) / 2, 1 / ((1 - x * x) * d * d)]); } return out; })();
/** Where s is reached by something that only ever goes up: `sum(n)` how far it is at n, `rate(n)` how fast. */
function reached(s, sum, rate) {
	let n = s / rate(0), low = -Infinity, high = Infinity; for (let i = 0; i < 200; i++) {
		const off = sum(n) - s; if (off === 0) return n; if (off > 0) high = min(high, n); else low = max(low, n); let next = n - off / rate(n);
		if (!(next > low && next < high)) next = low > -Infinity && high < Infinity ? (low + high) / 2 : low > -Infinity ? low + 2 * max(1, abs(low)) : high - 2 * max(1, abs(high)); if (abs(next - n) <= 1e-9 + 4e-15 * abs(n)) return next; n = next;
	} return n;
}
/** By a line alone: `points` with the logarithm of the speed. Worked out exactly, so a cut, or the same line moved along, changes nothing. */
class Run {
	constructor(points) { this.p = points; this.s = new Float64Array(points.length); for (let i = 1; i < points.length; i++) this.s[i] = this.s[i - 1] + this.part(i - 1, points[i][0]); this.zero = 0; this.zero = this.sum(0); }
	part(a, t) {
		const [x, v, shape] = this.p[a], [y, w] = this.p[a + 1], n = t - x, long = y - x, d = w - v, e = exp(v); if (shape === "hold" || d === 0) return n * e;
		if (shape !== "smooth") { const z = d * n / long; return abs(z) < 1e-12 ? n * e : n * e * expm1(z) / z; } let s = 0; for (const [u, g] of GAUSS) { const q = u * n / long; s += g * exp(d * q * q * (3 - 2 * q)); } return n * e * s;
	}
	/** From 0 to n. */
	sum(n) { const { p, s } = this, z = p.length - 1; if (n <= p[0][0]) return (n - p[0][0]) * exp(p[0][1]) - this.zero; if (n >= p[z][0]) return s[z] + (n - p[z][0]) * exp(p[z][1]) - this.zero; const a = partOf(p, n); return s[a] + this.part(a, n) - this.zero; }
	rate(n) { return exp(lineAt(this.p, n)); }
	back(s) { return reached(s, (n) => this.sum(n), (n) => this.rate(n)); }
}
const STEP = 64;
/** By anything that is known for every place (`rateAt`): added up in steps of STEP samples from 0 on, as far as it is asked for. */
class Steps {
	constructor(rateAt) { this.rateAt = rateAt; this.s = new Float64Array(256); this.r = new Float64Array(256); this.r[0] = rateAt(0); this.n = 1; }
	until(k) {
		if (k >= this.s.length) { const grow = (a) => { const b = new Float64Array(2 ** Math.ceil(Math.log2(k + 2))); b.set(a); return b; }; this.s = grow(this.s); this.r = grow(this.r); }
		for (let i = this.n; i <= k; i++) { this.r[i] = this.rateAt(i * STEP); this.s[i] = this.s[i - 1] + STEP / 6 * (this.r[i - 1] + 4 * this.rateAt((i - .5) * STEP) + this.r[i]); } this.n = max(this.n, k + 1);
	}
	/** Between two steps a curve that fits how fast it is at both. */
	sum(n) { if (n <= 0) return n * this.r[0]; const k = floor(n / STEP), u = n / STEP - k; this.until(k + 1); const { s, r } = this, a = s[k], b = s[k + 1], w = u * u * (3 - 2 * u); return a + (b - a) * w + STEP * u * (1 - u) * ((1 - u) * r[k] - u * r[k + 1]); }
	rate(n) { if (n <= 0) return this.r[0]; const k = floor(n / STEP), u = n / STEP - k; this.until(k + 1); return this.r[k] + (this.r[k + 1] - this.r[k]) * u; }
	back(s) { return reached(s, (n) => this.sum(n), (n) => this.rate(n)); }
}

// --- modulators ---
const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ h >>> 16) >>> 0; };
/** The nth number of a Random, -1 to 1: always the same for the same seed. */
const chance = (seed, n) => 2 * mix(mix(seed + 1) + Math.imul(n, 0x9e3779b1) | 0) / 4294967295 - 1;
/** The five waves of an LFO, -1 to 1, by how far round it is (0 to 1). Sine and triangle begin in the middle on their way up. */
const WAVES = [(u) => sin(2 * PI * u), (u) => u < .25 ? 4 * u : u < .75 ? 2 - 4 * u : 4 * u - 4, (u) => 2 * u - 1, (u) => 1 - 2 * u, (u) => u < .5 ? 1 : -1];
/** A parameter on its way: its setting or its line, and what modulators add. `at(t, heard)`: t is the place its line counts in, `heard(id)` how loud it is for a Follow Loudness just there (0 to 1). */
class Value {
	constructor(p, base, points, add) { this.p = p; this.base = base; this.points = points?.length ? points : null; this.add = add; }
	get still() { return this.points === null && this.add.length === 0; }
	/** The values it can have at its outermost: the points of its line, and as far as modulators take each of them. */
	ends() { const l = this.points ? [...new Set(this.points.map((p) => p[1]))] : [this.base]; if (!this.add.length) return l; let a = 0, b = 0; for (const [m, x] of this.add) { const both = m.kind === "random" || m.kind === "lfo" ? -1 : 0; a += min(x, both * x); b += max(x, both * x); } a = min(a, 0); b = max(b, 0); return l.flatMap((v) => [v, fromUnit(this.p, toUnit(this.p, v) + a), fromUnit(this.p, toUnit(this.p, v) + b)]); }
	/** Until where it surely stays as it is at t; t itself when it may move at once. */
	rest(t) { const { points: p, add } = this; if (add.length) return t; if (p === null || t >= p[p.length - 1][0]) return Infinity; if (t < p[0][0]) return p[0][0]; const a = partOf(p, t); return p[a][2] === "hold" || p[a][1] === p[a + 1][1] ? p[a + 1][0] : t; }
	at(t, heard) { const v = this.points ? paramLineAt(this.p, this.points, t) : this.base; if (this.add.length === 0) return v; return fromUnit(this.p, toUnit(this.p, v) + sumOf(this.add, t, heard)); }
}
/** What a list of [source, amount] adds up to at a place. */
export function sumOf(add, t, heard) { let s = 0; for (const [m, amount] of add) s += amount * m.at(t, heard); return s; }
/** How often an LFO or a Random has gone round at a place. */
function turns(rate) {
	if (rate.still) { const by = rate.base / RATE; return (t) => t * by; } const k = log(RATE), run = rate.add.length ? new Steps((t) => rate.at(t) / RATE) : new Run(rate.points.map((x) => [x[0], log(x[1]) - k, x[2]])); return (t) => run.sum(t);
}
const around = (x) => x - floor(x), bent = (u, k) => abs(k) < 1e-3 ? u : expm1(-k * u) / expm1(-k);
/** Each is given its parameters as Values and `since(t)`: how long ago what it belongs to began. All but "follow" depend on nothing but the place. */
const SOURCES = {
	lfo: (v, since) => { const gone = turns(v.rate); return (t, h) => { const w = WAVES[v.shape.at(t, h)](around(gone(t) + v.phase.at(t, h) / 360)), fade = v.fade.at(t, h) * RATE / 1000, f = fade > 0 ? min(1, max(0, since(t) / fade)) : 1; return f * (v.both.at(t, h) ? w : (w + 1) / 2); }; },
	env: (v, since) => (t, h) => {
		const ms = RATE / 1000, k = v.curve.at(t, h) * .06, stay = v.sustain.at(t, h) / 100, attack = v.attack.at(t, h) * ms; let n = since(t) - v.delay.at(t, h) * ms; if (n < 0) return 0; if (n < attack) return bent(n / attack, k);
		n -= attack + v.hold.at(t, h) * ms; if (n <= 0) return 1; const decay = v.decay.at(t, h) * ms; return n >= decay ? stay : 1 - (1 - stay) * bent(n / decay, k);
	},
	follow: (v, since, id) => (t, heard) => heard ? heard(id) : 0,
	random: (v) => { const gone = turns(v.rate); return (t, h) => { const x = gone(t), i = floor(x), s = v.smooth.at(t, h) / 100, seed = Math.round(v.seed.at(t, h)), a = chance(seed, i), u = s > 0 ? (x - i - 1 + s) / s : 0; return u <= 0 ? a : a + (chance(seed, i + 1) - a) * u * u * (3 - 2 * u); }; },
	knob: (v) => (t, h) => v.value.at(t, h) / 100
};
const OWN = ["volume", "pan", "pitch"];
/**
 * All that moves by itself in a clip, a track or the master: null when nothing does, else { fx: Map(effect -> [[parameter, Value], …]), volume, pan, pitch: lists for sumOf, follows: [[the modulator, its Values], …] }.
 * Places count as the lines of that record do. `since(t)`: for an Envelope and a Fade In, how long ago the clip began; left out: t itself.
 * Random goes both ways (-1 to 1), an LFO as it is set, the others from 0 to 1. What a modulator adds to volume, pan and pitch is its amount times 24 dB, 100 and 24 half tones (MOST).
 */
export function movesOf({ fx, mods, lines }, since = (t) => t) {
	const on = mods.filter((m) => m.on), dotted = Object.keys(lines).some((k) => k.includes(".") && lines[k].length); if (!dotted && !on.length) return null;
	const made = new Map(), get = (m) => { if (!made.has(m)) { made.set(m, null); const values = Object.fromEntries(MODS[m.kind].params.map((p) => [p[0], value(m, p)])); made.set(m, { id: m.id, kind: m.kind, from: m.from ?? null, values, at: SOURCES[m.kind](values, since, m.id) }); } return made.get(m); };
	const adds = (key) => on.flatMap((m) => m.to.filter((t) => t[0] === key && t[1] !== 0).map((t) => [get(m), t[1]])).filter((x) => x[0] !== null), value = (r, p) => new Value(p, r[p[0]], lines[`${r.id}.${p[0]}`], adds(`${r.id}.${p[0]}`)), out = { fx: new Map(), follows: [] };
	for (const f of fx) { const l = FX[f.kind].params.map((p) => [p[0], value(f, p)]).filter((x) => !x[1].still); if (l.length) out.fx.set(f.id, l); } for (const k of OWN) { const l = adds(k); out[k] = l.length ? l : null; }
	for (const m of made.values()) if (m?.kind === "follow") out.follows.push(m); return out.fx.size || OWN.some((k) => out[k]) ? out : null;
}
export const MOST = { volume: 24, pan: 100, pitch: 24 };
/** How a clip's pitch moves: null when it stays, else { sum(n): how many samples at its plain speed it has run n samples after its start, rate(n): how many times that speed, back(s): when it has run so many }. As on a tape: higher is faster. */
const bends = new WeakMap(), LN2 = Math.LN2 / 12;
export function bendOf(c) {
	const points = c.lines.pitch; if (!points?.length && !c.mods.length) return null; let b = bends.get(c); if (b !== undefined) return b; const add = c.mods.length ? movesOf(c)?.pitch ?? null : null;
	b = add ? new Steps((n) => exp(LN2 * ((lineAt(points, n) ?? 0) + MOST.pitch * sumOf(add, n)))) : points?.length ? new Run(points.map((p) => [p[0], LN2 * p[1], p[2]])) : null; bends.set(c, b); return b;
}
/** Why modulators can't work together, as the end of a sentence; null when they can. Where a sound or an LFO has got to may depend on nothing but the place, or it would be another one after every start: so a Follow Loudness can't move that, also not by another modulator. */
export function oddMods(mods) {
	const by = new Map(mods.map((m) => [m.id, m])), follows = new Set(mods.filter((m) => m.kind === "follow").map((m) => m.id)), into = (m) => m.to.map(([k]) => by.get(k.split(".")[0])).filter(Boolean), left = new Map(mods.map((m) => [m.id, 0])); for (const m of mods) for (const x of into(m)) left.set(x.id, left.get(x.id) + 1);
	const free = mods.filter((m) => left.get(m.id) === 0); let n = 0; while (free.length) {
		const m = free.pop(); n++; if (follows.has(m.id)) for (const [k] of m.to) { const [id, p] = k.split("."), x = by.get(id); if (k === "pitch") return "can't have its pitch moved by how loud a sound is"; if (x && p === "rate") return "can't have the rate of a modulator moved by how loud a sound is"; if (x) follows.add(id); }
		for (const x of into(m)) { const l = left.get(x.id) - 1; left.set(x.id, l); if (l === 0) free.push(x); }
	} return n < mods.length ? "has modulators that move each other in a circle" : null;
}
