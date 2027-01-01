// The synthesiser (docs/180-synth.md): a recipe becomes sound. render(recipe) -> { channels, frames, silent }. Pure, for both sides and for a worker: the same recipe gives the same samples.
// A layer: source -> filter -> loudness, once for each strike -> evened out -> drive -> LFOs, volume, pan. All layers: below hearing away -> tone, width -> the app's own effects -> cut where it is silent -> its peak.
import { Chain, tailOf, lateOf, BLOCK } from "../sound-dsp.mjs";
import "../sound-kinds.mjs";
import { fxOf, LIMITS, SOURCES } from "./synth-list.mjs";
import { MAKE, RATE, STEP, chance, glide, seedOf } from "./synth-tones.mjs";
const { PI, sin, cos, exp, sqrt, abs, min, max, floor, ceil, round, tan } = Math, gain = (db) => db <= -60 ? 0 : 10 ** (db / 20), ms = (t) => t * RATE / 1000;

/** From 1 down to 0, for x from 0 to 1: with k above 0 fast first, below 0 late. */
const fall = (x, k) => x >= 1 ? 0 : abs(k) < .01 ? 1 - x : (exp(-k * x) - exp(-k)) / (1 - exp(-k));

/** What an LFO gives every STEP samples, 0 to 1. */
function lfoOf(p, k, n, seed) {
	const shape = p[`wave${k}`], rate = p[`rate${k}`], rush = p[`rush${k}`], m = ceil(n / STEP) + 2, out = new Float64Array(m), next = chance(seed), soft = glide(chance(seed + 1), 1); let phase = shape >= 4 ? 0 : shape === 0 || shape === 1 ? .25 : 0, held = next(), whole = 0;
	for (let i = 0; i < m; i++) { const u = phase - floor(phase); while (floor(phase) > whole) { whole++; held = next(); } out[i] = shape === 0 ? .5 + .5 * sin(2 * PI * phase) : shape === 1 ? 1 - abs(2 * (u < .25 ? .25 - u : u < .75 ? u - .25 : 1.25 - u)) : shape === 2 ? u < .5 ? 1 : 0 : shape === 3 ? 1 - u : shape === 4 ? soft(phase) : held; phase += rate * 2 ** (rush * i / m) * STEP / RATE; }
	// a jump in loudness would click: every edge takes about 1.5 ms
	if (shape === 2 || shape === 3 || shape === 5) { let y = out[0]; for (let i = 0; i < m; i++) out[i] = y += (out[i] - y) * .45; } return out;
}
/** A filter over both sides at once, its frequency given every STEP samples (state variable, trapezoid). kind: 1 low, 2 high, 3 band, 4 notch. A band keeps its height, however narrow. */
function filter(L, R, n, kind, hz, res, same) {
	const k = 1 / res, g = (c) => tan(PI * min(.49, max(10, c) / RATE)), [m0, m1, m2] = [[0, 0, 1], [1, -k, -1], [0, k, 0], [1, -k, 0]][kind - 1];
	for (const x of same ? [L] : [L, R]) { let p = 0, q = 0, g0 = g(hz[0]); for (let i = 0, c = 0; i < n; i += STEP, c++) { const g1 = g(hz[c + 1]), by = (g1 - g0) / STEP, e = min(n, i + STEP); let w = g0, a1 = 1 / (1 + w * (w + k)), a2 = w * a1, a3 = w * a2; for (let j = i; j < e; j++) { if (by !== 0) { w += by; a1 = 1 / (1 + w * (w + k)); a2 = w * a1; a3 = w * a2; } const v = x[j], v3 = v - q, v1 = a1 * p + a2 * v3, v2 = q + a2 * p + a3 * v3; p = 2 * v1 - p; q = 2 * v2 - q; x[j] = m0 * v + m1 * v1 + m2 * v2; } g0 = g1; } }
	if (same) R.set(L);
}
/** How loud something is, as far as the ear goes: its highest point, or its loudest 10 ms, whichever says more. So a layer's volume means the same for a click and for a hiss. */
function loudOf(L, R) { let peak = 0, most = 0, sum = 0; const w = 480, n = L.length; for (let i = 0; i < n; i++) { const a = L[i], b = R[i], x = max(abs(a), abs(b)); if (x > peak) peak = x; sum += (a * a + b * b) / 2; if (i % w === w - 1 || i === n - 1) { if (sum > most) most = sum; sum = 0; } } return max(peak, 2.2 * sqrt(most / w)); }
const scaled = (L, R, g) => { for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; } };
/** Runs effects of the app over the whole: what comes out late is moved back. Gives two new sides, `more` samples longer. */
function through(list, L, R, more = 0) {
	const on = list.filter((f) => f.on); if (!on.length) return [L, R]; const chain = new Chain(on), late = lateOf(on), n = L.length + more, a = new Float64Array(n), b = new Float64Array(n), l = new Float64Array(BLOCK), r = new Float64Array(BLOCK);
	for (let i = 0; i < n + late; i += BLOCK) { for (let j = 0; j < BLOCK; j++) { l[j] = L[i + j] ?? 0; r[j] = R[i + j] ?? 0; } chain.run(l, r); for (let j = max(0, late - i); j < BLOCK && i + j - late < n; j++) { a[i + j - late] = l[j]; b[i + j - late] = r[j]; } } return [a, b];
}

/** What the seed makes of a layer: a little higher or lower, louder, longer, brighter, sooner. `loose` 0 leaves it as it is. */
function loosened(p, loose) {
	if (loose === 0) return p; const next = chance(seedOf(p.seed, "loose")), by = (most) => (next() + next() - 1) * most * loose, key = SOURCES[p.src].pitch, out = { ...p }, pitch = 2 ** by(.3), cut = 2 ** by(.55), long = 2 ** by(.5), time = 1 + by(.35);
	if (key) out[key] *= pitch; out.cut = min(20000, p.cut * cut); out.decay *= long; out.hold *= long; if (p.src === "ring") out.ring *= long; out.time *= time; out.volume += by(4); out.gap *= 2 ** by(.4); return out;
}
/** When each strike of a layer begins and how long it lasts, in samples. Together at most twice the longest a sound may be. */
export function strikes(p) {
	let shape = { a: max(4, round(ms(p.attack))), h: round(ms(p.hold)), d: max(8, round(ms(p.decay))) }; if (p.src === "click") shape.h = max(shape.h, ceil(ms(p.kind === 2 ? p.over + p.long : p.long))); const out = [], most = LIMITS.seconds * RATE; let at = round(ms(p.time)), gap = ms(p.gap), left = 2 * most;
	for (let k = 0; k < p.repeat; k++) { const n = min(shape.a + shape.h + shape.d, most - at, left); if (n < 16) break; out.push({ at, n, ...shape, loud: gain(k * p.less || 0) }); left -= n; at += max(1, round(gap)); gap *= p.next / 100; } return out;
}
/** One layer: two sides, from the start of the sound on. Null when nothing of it is heard. */
function layer(given, loose) {
	const p = loosened(given, loose), list = strikes(p); if (!list.length || p.volume <= -60) return null; const n = max(...list.map((s) => s.at + s.n)), L = new Float64Array(n), R = new Float64Array(n), moves = [1, 2].filter((k) => p[`to${k}`] && p[`deep${k}`] > 0), lfo = Object.fromEntries(moves.map((k) => [k, lfoOf(p, k, n, seedOf(p.seed, `lfo${k}`))]));
	const sumOf = (to, c, scale) => { let s = 0; for (const k of moves) if (p[`to${k}`] === to) s += (2 * lfo[k][min(c, lfo[k].length - 1)] - 1) * p[`deep${k}`] / 100 * scale; return s; }, steady = !moves.some((k) => p[`to${k}`] === 2) && !p.bend && !p.slide && !p.jump;
	list.forEach((s, k) => {
		const m = ceil(s.n / STEP) + 2, ratio = new Float64Array(m), hz = new Float64Array(m), l = new Float64Array(s.n), r = new Float64Array(s.n), first = floor(s.at / STEP), next = chance(seedOf(p.seed, `${p.src}${k}`)), extra = k ? (chance(seedOf(p.seed, `more${k}`))() - .5) * 2.4 * loose : 0, jump = ms(p.jumpAt);
		for (let c = 0; c < m; c++) { const i = c * STEP; ratio[c] = steady && !extra ? 1 : 2 ** ((p.bend * fall(i / ms(p.bendTime), 5) + p.slide * min(1, i / s.n) + (i >= jump ? p.jump : 0) + sumOf(2, first + c, 12) + extra) / 12); hz[c] = max(16, min(23000, p.cut * 2 ** ((p.sweep * fall(i / ms(p.sweepTime), 2.2) + sumOf(3, first + c, 36)) / 12))); }
		const same = MAKE[p.src](p, s.n, ratio, next, l, r, s.a + s.h); if (p.filter) filter(l, r, s.n, p.filter, hz, p.res, same); if (p.low > 10) filter(l, r, s.n, 2, new Float64Array(m).fill(p.low), .7071, same);
		const up = p.rise / 100 * -6, down = p.curve / 100 * 8, cutOff = s.a + s.h + s.d > s.n ? 240 : 0; for (let i = 0; i < s.n; i++) { let g = s.loud * (i < s.a ? p.rise >= 0 ? 1 - fall(i / s.a, -up) : fall(1 - i / s.a, -up) : i < s.a + s.h ? 1 : fall((i - s.a - s.h) / s.d, down)); if (cutOff && s.n - i < cutOff) g *= (s.n - i) / cutOff; L[s.at + i] += g * l[i]; R[s.at + i] += g * r[i]; }
	});
	let loud = loudOf(L, R); if (!(loud > 1e-9)) return null; scaled(L, R, 1 / loud); let out = [L, R];
	if (p.drive > 0) { out = through([fxOf("x1", "dist", { shape: p.shape, drive: p.drive, tone: 20000, gain: 0 })], L, R); loud = loudOf(...out); scaled(...out, 1 / loud); }
	const [a, b] = out, v = gain(p.volume); for (let i = 0; i < n; i += STEP) {
		const c = i / STEP, one = (x) => { let g = v; for (const k of moves) if (p[`to${k}`] === 1) g *= 1 - p[`deep${k}`] / 100 * (1 - lfo[k][x]); const at = max(-1, min(1, p.pan / 100 + sumOf(4, x, 1))); return at === 0 ? [g, g] : [g * cos((at + 1) * PI / 4) * Math.SQRT2, g * sin((at + 1) * PI / 4) * Math.SQRT2]; }, [l0, r0] = one(c), [l1, r1] = one(c + 1), e = min(n, i + STEP);
		for (let j = i; j < e; j++) { const u = (j - i) / STEP; a[j] *= l0 + (l1 - l0) * u; b[j] *= r0 + (r1 - r0) * u; }
	}
	return out;
}

/** The whole sound. `only`: the id of the one layer to hear by itself. */
export function render(recipe, { only = null } = {}) {
	const { master: M } = recipe, all = recipe.layers.filter((l) => only ? l.id === only : l.on).map((l) => layer(l, M.loose / 100)).filter(Boolean), nothing = { channels: [new Float32Array(2400)], frames: 2400, silent: true }; if (!all.length) return nothing;
	const n = max(...all.map(([l]) => l.length)), L = new Float64Array(n), R = new Float64Array(n); for (const [l, r] of all) for (let i = 0; i < l.length; i++) { L[i] += l[i]; R[i] += r[i]; }
	filter(L, R, n, 2, new Float64Array(ceil(n / STEP) + 2).fill(16), .7071, false); if (M.wide !== 100) { const w = M.wide / 100; for (let i = 0; i < n; i++) { const m = (L[i] + R[i]) / 2, s = (L[i] - R[i]) / 2 * w; L[i] = m + s; R[i] = m - s; } }
	let loud = loudOf(L, R); if (!(loud > 1e-9)) return nothing; scaled(L, R, .5 / loud); // the effects get the same loudness every time, so a compressor's threshold means something
	const tilt = M.tilt / 100 * 10, list = [...tilt ? [fxOf("x0", "eq", { f1: 350, g1: -tilt, f4: 3200, g4: tilt })] : [], ...recipe.fx.filter((f) => f.on)], room = max(0, LIMITS.all * RATE - n); let [a, b] = through(list, L, R, min(room, max(480, tailOf(list)))); if (list.length) filter(a, b, a.length, 2, new Float64Array(ceil(a.length / STEP) + 2).fill(16), .7071, false);
	let peak = 0; for (let i = 0; i < a.length; i++) peak = max(peak, abs(a[i]), abs(b[i])); if (!(peak > 1e-9)) return nothing; let end = a.length; while (end > 1 && abs(a[end - 1]) < peak * 1e-4 && abs(b[end - 1]) < peak * 1e-4) end--; end = max(480, min(a.length, end + 240, round(M.most * RATE)));
	const fade = min(end / 2, max(48, ms(M.fade))), g = (i) => min(1, i / 6) * (i > end - fade ? (1 - cos(PI * (end - 1 - i) / fade)) / 2 : 1); peak = 0; for (let i = 0; i < end; i++) { const w = g(i); a[i] *= w; b[i] *= w; peak = max(peak, abs(a[i]), abs(b[i])); } if (!(peak > 1e-9)) return nothing;
	let same = true; const to = gain(M.peak) / peak, l = new Float32Array(end), r = new Float32Array(end); for (let i = 0; i < end; i++) { l[i] = a[i] * to; r[i] = b[i] * to; if (abs(a[i] - b[i]) * to > 1e-5) same = false; } return { channels: same ? [l] : [l, r], frames: end, silent: false };
}
/** What is drawn of a sound: the lowest and highest value of each of `n` parts, both sides in one. */
export function outline(channels, n) { const long = channels[0].length, out = new Float32Array(2 * n); for (let k = 0; k < n; k++) { let lo = 0, hi = 0; for (const c of channels) for (let i = floor(k * long / n), e = max(i + 1, floor((k + 1) * long / n)); i < e; i++) { const v = c[i]; if (v < lo) lo = v; if (v > hi) hi = v; } out[2 * k] = lo; out[2 * k + 1] = hi; } return out; }
