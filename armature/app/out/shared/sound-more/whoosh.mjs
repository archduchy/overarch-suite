// A whoosh made for one swing (docs/180-whoosh.md): noise and the tone of air behind an edge, as loud and as bright at every moment as the swing is fast then. Pure, for both sides; the motion comes from path.mjs.
// How it sounds is a recipe of plain numbers; the same recipe and motion give the same samples. Chance comes from the seed and the place alone.
import { RATE } from "../sound.mjs";
import { STUD, speedAt, valueAt } from "./path.mjs";

export const VERSION = 1, LONGEST = 12 * RATE;
/**
 * What moves through the air. centre: where the noise lies at 12 m/s (Hz); oct: how many octaves it sinks when the swing stands still; q: how narrow; low, high: rumble under it and air above it;
 * d: how thick the edge is at the grip and at the tip (m), which makes the tone; ring: metal that rings on; flap: how fast it flutters (Hz). first: the sliders to begin with.
 */
export const KINDS = {
	fist: { text: "Fist", tip: "A hand or an arm: short, soft and dull", centre: 560, oct: 1.7, q: 1, low: .35, high: .1, d: [.008, .006], ring: 0, flap: 26, first: { weight: 45, air: 50, tone: 8, sharp: 45, dynamics: 45, flutter: 15, tail: 70 } },
	kick: { text: "Kick", tip: "A foot or a leg: lower and fuller than a fist", centre: 360, oct: 1.7, q: 1, low: .6, high: .07, d: [.012, .009], ring: 0, flap: 24, first: { weight: 55, air: 50, tone: 8, sharp: 40, dynamics: 42, flutter: 20, tail: 90 } },
	sword: { text: "Sword", tip: "A thin blade: bright, with a tone and a trace of metal", centre: 1500, oct: 1.9, q: 1.5, low: .12, high: .3, d: [.0046, .0016], ring: 1, flap: 30, first: { weight: 45, air: 50, tone: 40, sharp: 55, dynamics: 45, flutter: 12, tail: 130 } },
	heavy: { text: "Heavy Weapon", tip: "A great sword, axe or hammer: low and wide, with rumble", centre: 480, oct: 1.8, q: 1, low: .9, high: .12, d: [.022, .01], ring: .35, flap: 20, first: { weight: 65, air: 55, tone: 30, sharp: 45, dynamics: 40, flutter: 35, tail: 190 } },
	staff: { text: "Staff", tip: "A round stick: a hollow hum with air round it", centre: 700, oct: 1.7, q: 1.3, low: .4, high: .1, d: [.018, .014], ring: 0, flap: 28, first: { weight: 50, air: 45, tone: 65, sharp: 45, dynamics: 42, flutter: 25, tail: 110 } },
	arrow: { text: "Arrow", tip: "Something thin that flies past: a narrow hiss that trembles", centre: 2600, oct: 1.1, q: 2.6, low: .05, high: .5, d: [.005, .005], ring: 0, flap: 62, first: { weight: 35, air: 50, tone: 35, sharp: 60, dynamics: 30, flutter: 45, tail: 80 } },
	cape: { text: "Cape", tip: "Cloth: loose, flapping noise without a tone", centre: 1300, oct: 1, q: .7, low: .35, high: .15, d: [.02, .02], ring: 0, flap: 42, first: { weight: 50, air: 55, tone: 0, sharp: 45, dynamics: 15, flutter: 80, tail: 160 } }
};
/** The sliders: [id, name, least, most, unit, tip]. */
export const CONTROLS = [
	["weight", "Weight", 0, 100, "%", "Heavier is lower and has more rumble"], ["air", "Air", 0, 100, "%", "How much noise of air there is"], ["tone", "Tone", 0, 100, "%", "How much the edge whistles. Its note follows the real speed"],
	["sharp", "Sharpness", 0, 100, "%", "Brighter and narrower, or soft and dull"], ["dynamics", "Dynamics", 0, 100, "%", "How much louder fast is than slow. High: only the fastest moment is heard"], ["flutter", "Flutter", 0, 100, "%", "How much it trembles"],
	["pitch", "Pitch", -24, 24, "st", "Everything higher or lower, in half tones"], ["tail", "Tail", 0, 1000, "ms", "How long the air goes on after it slows down"], ["pan", "Pan", 0, 100, "%", "Goes from side to side as the camera sees it. At 0 it is one channel in the middle"]
];
const LIMITS = Object.fromEntries(CONTROLS.map(([k, , a, b]) => [k, [a, b]])), SHAPE = 24;
/** The settings a kind begins with. */
export const first = (kind) => ({ kind, ...KINDS[kind].first, pitch: 0, pan: 0, even: false, seed: 1 });
/** Which kind fits a point of the picture. */
export const kindFor = (p) => p?.weapon ? { greatsword: "heavy", staff: "staff", wand: "staff", grimoire: "cape" }[p.weapon] ?? "sword" : typeof p?.part === "string" && p.part.includes("Leg") ? "kick" : p?.part === "Torso" ? "cape" : "fist";

/** A recipe from a file, each value looked at: a clean one, or `fail(sentence)`. */
export function read(raw, fail) {
	const bad = (t) => fail(`This whoosh can't be made again: ${t}.`); if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return bad("its recipe is missing");
	const num = (k, a, b, whole) => typeof raw[k] === "number" && raw[k] >= a && raw[k] <= b && (!whole || Number.isInteger(raw[k])) ? raw[k] + 0 : bad(`${k} must be a ${whole ? "whole " : ""}number from ${a} to ${b}`), most = 7200 * RATE;
	if (typeof raw.point !== "string" || !raw.point || raw.point.length > 120) return bad("it does not say what moves"); if (typeof raw.kind !== "string" || !Object.hasOwn(KINDS, raw.kind)) return bad("its kind is unknown"); if (typeof raw.even !== "boolean") return bad("even must be true or false");
	const odd = Object.keys(raw).find((k) => !["point", "kind", "even", "seed", "start", "peak", "end", "speed", "top", "shape", ...Object.keys(LIMITS)].includes(k)); if (odd) return bad(`it has an unknown value ${odd.slice(0, 40)}`);
	const out = { point: raw.point, kind: raw.kind, even: raw.even, seed: num("seed", 0, 999999, true), start: num("start", 0, most, true), peak: num("peak", 0, most, true), end: num("end", 0, most, true), speed: num("speed", 0, 1e5), top: num("top", 0, 1e5) }; for (const k in LIMITS) out[k] = num(k, ...LIMITS[k]);
	if (!(out.start <= out.peak && out.peak <= out.end && out.start < out.end)) return bad("its places are not in order"); if (!Array.isArray(raw.shape) || raw.shape.length !== SHAPE || !raw.shape.every((v) => typeof v === "number" && v >= 0 && v <= 1e5)) return bad("the swing it was made for is missing");
	out.shape = raw.shape.map((v) => v + 0); return out;
}
const shapeOf = (m, { start, end }) => Array.from({ length: SHAPE }, (_, i) => Number(valueAt(m, m.speed, start + (end - start) * i / (SHAPE - 1)).toFixed(2)));
/** The recipe for one swing of a point. `top`: the fastest swing it is measured by when a slower one is to be quieter. */
export const recipe = (point, settings, m, swing, top = swing.speed) => ({ point, ...settings, start: swing.start, peak: swing.peak, end: swing.end, speed: Number(swing.speed.toFixed(3)), top: Number(Math.max(top, swing.speed).toFixed(3)), shape: shapeOf(m, swing) });
/**
 * The swing a recipe was made for, as it is now: { swing, same, moved (samples) }, or null when nothing like it is left. First the one at its place, then the nearest that goes just like it, however far it was moved, then one close by that
 * was changed. `taken`: peaks of swings that belong to other whooshes, which are left alone.
 */
export function nowOf(r, m, list, taken = new Set()) {
	const close = Math.max(.05, .02 * r.speed), alike = (s) => Math.abs((s.end - s.start) / (r.end - r.start) - 1) < .03 && shapeOf(m, s).every((v, i) => Math.abs(v - r.shape[i]) <= close), far = (s) => Math.abs(s.peak - r.peak), nearest = (l) => l.reduce((a, s) => a && far(a) <= far(s) ? a : s, null);
	const is = (swing, same) => swing && { swing, moved: swing.peak - r.peak, same }, here = list.find((s) => far(s) < 48 && alike(s)); if (here) return is(here, true); const free = list.filter((s) => !taken.has(s.peak));
	return is(nearest(free.filter(alike)) ?? nearest(free.filter((s) => s.start < r.end && s.end > r.start || far(s) < RATE / 2)), false);
}
/** The same for all whooshes of one point, so that no two are given one swing: those that still fit keep theirs. In the order of `recipes`. */
export function allNow(recipes, m, list) {
	const taken = new Set(), out = recipes.map((r) => { const n = nowOf(r, m, list); if (!n?.same) return null; taken.add(n.swing.peak); return n; });
	return out.map((n, i) => { if (n) return n; const o = nowOf(recipes[i], m, list, taken); if (o) taken.add(o.swing.peak); return o; });
}

// --- sound -------------------------------------------------------------------------------------------------------------------------------------------
const GRID = 16, { PI, abs, max, min, exp, sqrt, tan, log2, round, floor } = Math, db = (v) => 10 ** (v / 20);
const mix = (h) => { h = Math.imul(h ^ h >>> 16, 0x7feb352d); h = Math.imul(h ^ h >>> 15, 0x846ca68b); return (h ^ h >>> 16) >>> 0; };
const noise = (seed, i) => mix(mix(seed) + Math.imul(i, 0x9e3779b1) | 0) / 2147483648 - 1;
/** Noise of even loudness in every octave (Paul Kellet's filter), from white. */
export class Pink { constructor() { this.b = new Float64Array(7); } run(w) { const b = this.b; b[0] = .99886 * b[0] + w * .0555179; b[1] = .99332 * b[1] + w * .0750759; b[2] = .969 * b[2] + w * .153852; b[3] = .8665 * b[3] + w * .3104856; b[4] = .55 * b[4] + w * .5329522; b[5] = -.7616 * b[5] - w * .016898; const o = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * .5362; b[6] = w * .115926; return o * .11; } }
/** A band of noise whose place and width glide; 1 at its middle. `level`: what makes noise of every place and width come out at the same loudness. */
export class Band {
	constructor(pink = false) { Object.assign(this, { pink, x: 0, y: 0, a1: 0, a2: 0, a3: 0, k: 1, level: 0, da1: 0, da2: 0, da3: 0, dk: 0, dl: 0, fresh: true }); }
	to(f, q) {
		const hz = min(.45 * RATE, max(20, f)), g = tan(PI * hz / RATE), k = 1 / q, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2, level = this.pink ? PINK * sqrt(q) : sqrt(3 * q * RATE / (PI * hz));
		if (this.fresh) { Object.assign(this, { a1, a2, a3, k, level, da1: 0, da2: 0, da3: 0, dk: 0, dl: 0, fresh: false }); return; } this.da1 = (a1 - this.a1) / GRID; this.da2 = (a2 - this.a2) / GRID; this.da3 = (a3 - this.a3) / GRID; this.dk = (k - this.k) / GRID; this.dl = (level - this.level) / GRID;
	}
	run(v) { this.a1 += this.da1; this.a2 += this.da2; this.a3 += this.da3; this.k += this.dk; this.level += this.dl; const c = v - this.y, a = this.a1 * this.x + this.a2 * c, b = this.y + this.a2 * this.x + this.a3 * c; this.x = 2 * a - this.x; this.y = 2 * b - this.y; return a * this.k * this.level; }
}
/** Brings pink noise through a band to the loudness white noise has there (measured in tools/tests/sound-whoosh.cjs). */
const PINK = 14.2;
const RINGS = [2710, 4390, 6870], SOURCES = [0, .45, .7, .8, .86, .91, .96, 1];

/** What a swing asks for at every GRID-th sample: gains, places of the bands, the tones along the edge, pan. */
function plan(r, m) {
	const K = KINDS[r.kind], p = 1 + r.dynamics * .05, ring = K.ring * r.tone / 50, tail = round(r.tail * RATE / 1000), lead = round(.02 * RATE), from = max(0, r.start - lead), to = min(r.end + max(tail, ring > 0 ? .3 * RATE : 0) + .01 * RATE, from + LONGEST), n = max(GRID, to - from), c = floor(n / GRID) + 2, hit = min(n - 1, r.peak - from);
	const up = 2 ** ((50 - r.weight) / 50) * 2 ** (r.pitch / 12), thick = 2 ** ((r.weight - 50) / 50) / 2 ** (r.pitch / 12), peak = max(1e-6, valueAt(m, m.speed, r.peak)), lines = () => new Float64Array(c), rel = lines(), real = lines();
	// how fast it is, as a share of the fastest; then it falls no faster than the tail lets it, and begins a little softer than a key that starts at full speed
	for (let i = 0; i < c; i++) { const s = from + i * GRID; real[i] = min(1, valueAt(m, m.speed, s) / peak); rel[i] = s > r.end ? 0 : max(0, (real[i] - .04) / .96); } const mid = round(hit / GRID); rel[mid] = max(rel[mid], rel[mid - 1] ?? 0, rel[mid + 1] ?? 0);
	const fall = exp(-GRID / max(1, p * max(tail, .004 * RATE) / 6.9)), rise = exp(-GRID / (p * .015 * RATE / 6.9)); for (let i = 1; i < c; i++) rel[i] = max(rel[i], rel[i - 1] * fall); for (let i = c - 2; i >= 0; i--) rel[i] = max(rel[i], rel[i + 1] * rise);
	const begin = min(lead, hit), edge = (s) => { const a = begin > 0 ? min(1, s / begin) : 1, b = min(1, max(0, (n - s) / (.01 * RATE))); return a * a * (3 - 2 * a) * b * b * (3 - 2 * b); };
	const speed = peak * STUD, place = K.centre * up * min(1.8, max(.55, sqrt(speed / 12))), sharp = (r.sharp - 50) / 50, air = r.air / 50, q = K.q * 2 ** (.7 * sharp);
	const o = { n, hit, from, c, body: lines(), mid: lines(), second: lines(), high: lines(), low: lines(), wake: lines(), all: lines(), fc: lines(), side: lines(), q, lowAt: 95 * up ** .6, tones: [], ring, rings: RINGS.map((f) => f * up) };
	const low = K.low * 4 ** ((r.weight - 50) / 50), second = db(-9 + 9 * sharp), high = K.high * db(12 * sharp);
	for (let i = 0; i < c; i++) {
		const e = edge(i * GRID), g = rel[i]; o.fc[i] = place * 2 ** (-K.oct * (1 - real[i])); o.mid[i] = e * air * g ** p; o.second[i] = second * e * air * g ** (p + 1); o.high[i] = high * e * air * g ** (p + 2); o.low[i] = low * e * air * g ** max(1, p - .5); o.side[i] = min(1, max(-1, valueAt(m, m.side, from + i * GRID) * r.pan / 100));
	}
	// the tone: eight places along the edge, most of them near the tip, each with the note of its own speed (0.2 times the speed by the thickness)
	if (r.tone > 0) for (let k = 0; k < SOURCES.length; k++) {
		const x = SOURCES[k], d = (K.d[0] + (K.d[1] - K.d[0]) * x) * thick, f = lines(), g = lines(), wide = lines(), share = r.tone / 50 * (x < .6 ? .25 : .42); let most = 0;
		for (let i = 0; i < c; i++) {
			const s = min(m.n - 1, max(0, (from + i * GRID - m.from) / m.step)), j = min(m.n - 2, floor(s)), v = (speedAt(m, j, x) + (speedAt(m, j + 1, x) - speedAt(m, j, x)) * (s - j)) * STUD, re = 67700 * d * v; f[i] = .2 * v / d; wide[i] = max(2, .5 * min(40, 100 / (4.624e-5 * re + .9797)));
			const own = real[i] > 1e-6 ? min(1.2, v / (speed * real[i])) : 0; g[i] = f[i] > .45 * RATE || f[i] < 25 ? 0 : share * edge(i * GRID) * (rel[i] * own) ** p; most = max(most, g[i]);
		} if (most > 1e-5) o.tones.push({ f, g, wide, over: k > 4 });
	}
	// turbulence behind the edge: under the tone, and quicker to fall away
	const hum = o.tones.at(-1); for (let i = 0; i < c; i++) { o.wake[i] = hum ? .6 * hum.g[i] * rel[i] : 0; o.all[i] = o.mid[i] ** 2 + o.second[i] ** 2 + o.high[i] ** 2 + o.low[i] ** 2 + o.wake[i] ** 2 + o.tones.reduce((s, t) => s + t.g[i] ** 2, 0); }
	return o;
}
/** One way through: the whole sound with the noise moved by `shift` samples. */
function* pass(P, seed, shift) {
	const { n, c } = P, out = new Float64Array(n), warm = 2048, pink = new Pink(), body = new Band(true), second = new Band(true), low = new Band(), high = new Band(), wake = new Band(true), tones = P.tones.map((t) => ({ t, a: new Band(), b: t.over ? new Band() : null, d: t.over ? new Band() : null })); let soft = 0, g = [0, 0, 0, 0, 0], at = -1, dull = 1;
	for (let s = -warm; s < n; s++) {
		const k = s < 0 ? 0 : floor(s / GRID), u = s < 0 ? 0 : (s - k * GRID) / GRID;
		if ((s & GRID - 1) === 0) {
			const j = s < 0 ? 0 : min(c - 1, k + 1), f = P.fc[j]; body.to(f, P.q); second.to(2.3 * f, P.q * 1.3); low.to(P.lowAt, .7); high.to(max(5200, 5 * f), .6); dull = 1 - exp(-2 * PI * min(.4, 3.2 * f / RATE)); if (tones.length) wake.to(1.5 * tones.at(-1).t.f[j], .7);
			for (const x of tones) { const { f: l, wide } = x.t; x.a.to(l[j], wide[j]); if (x.b) { x.b.to(2 * l[j], wide[j]); x.d.to(3 * l[j], wide[j]); } } at = k;
		}
		const i = s + shift, w = noise(seed, i), w2 = noise(seed + 7919, i), p = pink.run(w), v = (l) => l[at] + (l[at + 1] - l[at]) * u; let x = body.run(p); soft += dull * (x - soft); const y = second.run(p), z = high.run(w2), l = low.run(w2), t = tones.length ? wake.run(p) : 0; x = soft * 1.12;
		if (s < 0) { for (const e of tones) { const r = noise(seed + 104729, i); e.a.run(r); if (e.b) { e.b.run(r); e.d.run(r); } } continue; }
		let o = x * v(P.mid) + y * v(P.second) + z * v(P.high) + l * v(P.low) + t * v(P.wake); if (tones.length) { const r = noise(seed + 104729, i); for (const e of tones) { const h = v(e.t.g); let a = e.a.run(r); if (e.b) a += .1 * e.b.run(r) + .1 * e.d.run(r); o += a * h; } }
		out[s] = o; if ((s & 4095) === 4095) yield;
	}
	return out;
}
/** The loudness a sound has around each sample: what it holds within a few milliseconds, the same to both sides. Two ways of a one-pole filter. */
function around(l, ms) { const a = exp(-1000 / (ms * RATE)), b = 1 - a, n = l.length, out = new Float64Array(n); let y = 0; for (let i = 0; i < n; i++) out[i] = y = a * y + b * l[i]; y = out[n - 1] ?? 0; for (let i = n - 1; i >= 0; i--) out[i] = y = a * y + b * out[i]; return out; }
/** Adds metal that the air sets ringing: three tones that go on for half a second, the loudest of it 24 dB under the swing at the middle of the tone slider, and nothing of it at the fastest moment. */
function ring({ n, hit, ring: much, rings }, x) {
	const metal = new Float64Array(n), end = .05 * RATE, near = .004 * RATE; let most = 0, top = 0; for (const [i, f] of rings.entries()) { if (f > .45 * RATE) continue; const w = 2 * PI * f / RATE, a = exp(-6.9 / (.5 * RATE)), c = 2 * a * Math.cos(w), d = a * a, g = Math.sin(w) * (1 - i * .2); let y1 = 0, y2 = 0; for (let s = 0; s < n; s++) { const y = x[s] * g + c * y1 - d * y2; y2 = y1; y1 = y; metal[s] += y; } }
	for (let s = 0; s < n; s++) { most = max(most, abs(metal[s])); top = max(top, abs(x[s])); } const g = most > 0 ? top * .063 * much / most : 0; for (let s = 0; s < n; s++) { const u = min(1, abs(s - hit) / near); x[s] += metal[s] * g * u * u * min(1, (n - s) / end); }
}
/**
 * Makes the sound: { channels, frames, hit }, `hit` being the place of the fastest moment in it. A generator, so that a window can stop in between. `r`: a recipe, `m`: the motion of its point (the tip), covering the swing.
 * Noise has loud moments of its own. So that they don't fight the swing its own ups and downs are mostly taken out, and it is moved until its loudest moment of all lies on the fastest one.
 */
export function* rendering(r, m) {
	const P = plan(r, m), { n, hit } = P, K = KINDS[r.kind], want = new Float64Array(n); for (let s = 0; s < n; s++) { const k = floor(s / GRID), u = s / GRID - k; want[s] = P.all[k] + (P.all[k + 1] - P.all[k]) * u; } const asked = around(want, 4);
	// trembling: none at the fastest moment, and the same whatever the noise does
	const shake = new Float64Array(n).fill(1); if (r.flutter > 0) { const depth = r.flutter / 100 * .85, rate = K.flap / RATE; for (let s = 0; s < n; s++) { const x = (s - hit) * rate, k = floor(x), u = x - k, h = (q) => (noise(r.seed + 15485863, q) + 1) / 2, v = h(k) + (h(k + 1) - h(k)) * u * u * (3 - 2 * u), near = (s - hit) / (.009 * RATE); shake[s] = 1 - depth * v * (1 - exp(-near * near)); } }
	let shift = 0, x, best = null; for (let turn = 0; turn < 48; turn++) {
		x = yield* pass(P, r.seed + 1, shift); const held = new Float64Array(n); for (let s = 0; s < n; s++) held[s] = x[s] * x[s]; const is = around(held, 4); let top = 0, at = hit;
		for (let s = 0; s < n; s++) { const off = is[s] > 1e-12 ? min(2, max(.4, sqrt(is[s] / (asked[s] + 1e-12)))) : 1; x[s] *= shake[s] / off ** .85; }
		if (P.ring > 0) ring(P, x); for (let s = 0; s < n; s++) { const a = abs(x[s]); if (a > top) { top = a; at = s; } } yield;
		const late = at - hit; if (!best || abs(late) < abs(best.late)) best = { x, top, late }; if (abs(late) <= 12 || turn > 15 && abs(best.late) <= 40) break; shift += turn % 12 === 11 ? 50021 : late; // going round in circles: another stretch of the noise
	} ({ x } = best); let { top } = best;
	for (const v of x) top = max(top, abs(v)); const slow = r.even ? 1 : max(.0631, (r.speed / max(r.speed, r.top, 1e-9)) ** 1.5), gain = top > 0 ? db(-3) * slow / top : 0;
	const two = r.pan > 0, L = new Float32Array(n), R = two ? new Float32Array(n) : null; for (let s = 0; s < n; s++) { const v = x[s] * gain; if (!two) { L[s] = v; continue; } const k = floor(s / GRID), a = (P.side[k] + (P.side[k + 1] - P.side[k]) * (s / GRID - k) + 1) * PI / 4; L[s] = v * Math.cos(a); R[s] = v * Math.sin(a); }
	return { channels: two ? [L, R] : [L], frames: n, hit, at: P.from };
}
