// Spectral repair (docs/180-repair.md): a sound is repaired by a list of steps, kept as a recipe, and the same recipe makes the same sound from the same original. Pure, for both sides and for the
// worker. A step gives back only the stretch it changed, and only the change is added to the sound: what lies outside its area keeps every bit in time, and in frequency stays 120 dB below.
import { Frames, Sum, WINDOWS } from "./repair-fft.mjs";
import { Mask, SIZES, boundsOf, checkArea, reachOf, sizeFor } from "./repair-area.mjs";
import { clipLevel, clipped, findClicks, findHum, humPart, mendClicks, mendTops } from "./repair-time.mjs";
import { Stretch } from "../sound-dsp.mjs";
import { findHits } from "../sound-hits.mjs";
export { findHum } from "./repair-time.mjs";
export { boundsOf, boxOf, checkArea, reachOf, sizeFor, upOf, downOf } from "./repair-area.mjs";

const { PI, abs, min, max, ceil, floor, cos, sin, sqrt, log, log10, exp, round, atan2, hypot } = Math, RATE = 48000, GONE = -96, gain = (db) => db <= GONE ? 0 : 10 ** (db / 20), clamp = (v, a, b) => min(b, max(a, v));
/** `by` and `version` of the recipe in a sound's record. `longest`: of a sound; `heal`: of an area that is filled. */
export const BY = "spectrum", VERSION = 1, LIMITS = { steps: 64, longest: 600 * RATE, heal: 10 * RATE, letters: 60000 }, PROFILE = 1025;
const SIZE = ["size", "Detail", 0, SIZES.length, 0, "", ["By itself", ...["Shortest", "Very short", "Short", "Middle", "Long", "Very long", "Longest"]], "Short: exact in time, for clicks and hits. Long: exact in pitch, for tones. By itself: what suits the area"];
/** The steps: name, tip, `area`: "need" | "may" | "time" (only its time counts), and settings as [key, label, least, most, first, unit, how, tip]; `how`: "log", or the words of a choice. */
export const STEPS = {
	gain: { name: "Volume", tip: "Makes the area quieter or louder, or erases it", area: "may", params: [["volume", "Volume", GONE, 24, GONE, "dB", "", "-96 dB erases it"], SIZE] },
	heal: { name: "Heal", tip: "Makes the area like the sound round it", area: "need", params: [["how", "How", 0, 1, 0, "", ["Calm", "Fill"], "Calm: takes down only what stands out. Fill: puts in new sound made like what is round it"], ["from", "Like", 0, 2, 0, "", ["Before and after", "Above and below", "All round"], "Where it looks for what the area should be like"], ["near", "Look at", 10, 1000, 100, "ms", "log", "How much before and after the area it looks at"], ["amount", "Amount", 0, 100, 100, "%", "", "How far it goes"], SIZE] },
	pitch: { name: "Move Pitch", tip: "Moves the area up or down in pitch, its time stays", area: "need", params: [["pitch", "Pitch", -24, 24, 12, "st", "", "How far, in half tones"], ["keep", "Original", 0, 1, 0, "", ["Moves", "Stays too"], "Whether what was there goes away or stays beside the moved part"], ["volume", "Volume", -48, 24, 0, "dB", "", "Of the moved part"], SIZE] },
	parts: { name: "Tonal and Noisy", tip: "Tones and noise of the sound or the area, each with its own volume", area: "may", params: [["tonal", "Tonal", GONE, 12, 0, "dB", "", "Steady tones: hums, rings, voices, notes. -96 dB takes them away"], ["noisy", "Noisy", GONE, 12, -24, "dB", "", "All else: air, hiss, hits. -96 dB takes it away"], ["focus", "Focus", 0, 100, 50, "%", "", "High: only clear tones count as tonal"], SIZE] },
	noise: { name: "Noise", tip: "Takes away steady noise it has learnt from a place with nothing else", area: "may", params: [["amount", "Amount", 0, 48, 15, "dB", "", "How much quieter the noise gets. Less sounds more natural"], ["sense", "Threshold", -6, 12, 2, "dB", "", "Higher takes more for noise, and soon some of the sound"], ["smooth", "Smoothing", 0, 100, 40, "%", "", "Against twittering. Too much dulls fine details"]] },
	hum: { name: "Hum", tip: "Takes away the hum of the mains and its multiples", area: "time", params: [["base", "Frequency", 20, 500, 50, "Hz", "log", "50 Hz in Europe, 60 Hz in America"], ["count", "Multiples", 1, 40, 12, "", "whole", "How many lines, each at a multiple of the first"], ["width", "Width", .5, 20, 3, "Hz", "log", "Narrow spares the sound, wide follows a hum that wavers"], ["amount", "Amount", 0, 96, 96, "dB", "", "How much quieter the hum gets"]] },
	clicks: { name: "Clicks", tip: "Finds clicks and crackle and mends them", area: "time", params: [["sense", "Sensitivity", 0, 100, 50, "%", "", "Higher finds smaller clicks. Too high touches sharp hits"], ["longest", "Longest", .1, 10, 2, "ms", "log", "Anything longer is taken for part of the sound"]] },
	clip: { name: "Clipping", tip: "Rebuilds tops that were cut off flat", area: "time", params: [["find", "Level", 0, 1, 0, "", ["Found", "Set"], "Found: looks for the level where the sound is cut off"], ["level", "Cut off at", -48, 0, -1, "dB", "", "With Set: everything flat at or above this level is rebuilt"]] },
	reverb: { name: "Reverb", tip: "Takes some of the room away. Long steady tones get quieter too", area: "may", params: [["amount", "Amount", 0, 100, 40, "%", "", "How much of the room goes"], ["time", "Length", .1, 5, .8, "s", "log", "How long the room rings"]] }
};
export const KINDS = Object.keys(STEPS);

// --- the recipe, value by value -----------------------------------------------------------------------------------------------------------------------------------------------------------
const num = (v, a, b, at, fail) => { if (typeof v !== "number" || !(v >= a && v <= b)) fail(`${at} must be a number from ${a} to ${b}`); return v + 0; };
const plain = (v, at, keys, fail) => { if (v === null || typeof v !== "object" || Array.isArray(v)) fail(`${at} must be an object`); for (const k of Object.keys(v)) if (!keys.includes(k)) fail(`${at}: unknown field ${JSON.stringify(k).slice(0, 60)}`); return v; };
export function checkStep(v, at, fail) {
	if (v === null || typeof v !== "object" || typeof v.kind !== "string" || !Object.hasOwn(STEPS, v.kind)) fail(`${at}.kind must be ${KINDS.join(", ")}`); const d = STEPS[v.kind]; plain(v, at, ["kind", "on", "area", ...v.kind === "noise" ? ["profile"] : [], ...d.params.map((p) => p[0])], fail);
	if (v.on !== undefined && typeof v.on !== "boolean") fail(`${at}.on must be true or false`); const o = { kind: v.kind, on: v.on ?? true, area: checkArea(v.area, `${at}.area`, fail) }; if (d.area === "need" && !o.area) fail(`${at}: ${d.name} needs an area`);
	for (const [k, , a, b, first, , how] of d.params) { o[k] = v[k] === undefined ? first : num(v[k], a, b, `${at}.${k}`, fail); if ((Array.isArray(how) || how === "whole") && !Number.isInteger(o[k])) fail(`${at}.${k} must be a whole number`); }
	if (v.kind === "heal") { const b = boundsOf(o.area); if (b.t[1] - b.t[0] > LIMITS.heal) fail(`${at}: an area to heal can be ${LIMITS.heal / RATE} seconds long at most`); }
	if (v.kind === "noise") { if (!Array.isArray(v.profile) || v.profile.length !== PROFILE) fail(`${at}.profile must be a list of ${PROFILE} levels, as learnNoise gives it`); o.profile = v.profile.map((x, i) => num(x, -240, 60, `${at}.profile[${i}]`, fail)); }
	return o;
}
/** What is kept in the record of a repaired sound (made.data): { from: the original { sha, ext }, volume (dB, over all), steps }. From anyone's file, so each value is looked at. */
export function checkRecipe(v, fail = (t) => { throw new Error(t); }) {
	plain(v, "repair", ["from", "volume", "steps"], fail); let from = null; if (v.from !== undefined && v.from !== null) { plain(v.from, "repair.from", ["sha", "ext"], fail); if (typeof v.from.sha !== "string" || !/^[0-9a-f]{64}$/.test(v.from.sha)) fail("repair.from.sha must be a SHA-256 fingerprint"); if (!["wav", "mp3", "ogg", "flac", "m4a", "aac", "opus"].includes(v.from.ext)) fail("repair.from.ext must be the kind of a sound file"); from = { sha: v.from.sha, ext: v.from.ext }; }
	if (!Array.isArray(v.steps) || v.steps.length > LIMITS.steps) fail(`repair.steps must be a list of at most ${LIMITS.steps}`); const r = { from, volume: v.volume === undefined ? 0 : num(v.volume, -48, 24, "repair.volume", fail), steps: v.steps.map((s, i) => checkStep(s, `repair.steps[${i}]`, fail)) };
	if (JSON.stringify(r).length > LIMITS.letters) fail("This repair has too many steps and drawn lines for one sound. Apply it and go on with the repaired sound"); return r;
}
/** A new step as it is best begun with. */
export const newStep = (kind, more = {}) => ({ kind, on: true, area: null, ...Object.fromEntries(STEPS[kind].params.map((p) => [p[0], p[4]])), ...more });

// --- frames that are turned up and down -----------------------------------------------------------------------------------------------------------------------------------------------------
const power = (specs, P) => { P.fill(0); for (const { re, im } of specs) for (let k = 0; k < P.length; k++) P[k] += re[k] * re[k] + im[k] * im[k]; const n = specs.length; if (n > 1) for (let k = 0; k < P.length; k++) P[k] /= n; return P; };
const pick = (area, size) => size || (area ? sizeFor(area) : 2048);
/**
 * Every step that only makes cells quieter or louder. `how(frames, mask)` gives { ahead, warm, see(m, P), gains(m, G, P, M, a, b) }: it sees the power of each frame in order, `warm` frames before the area too,
 * and is asked for the gains of a frame when it has seen `ahead` more. The change is mask * (gain - 1) * frame, added up.
 */
function* turned(channels, area, size, how) {
	const f = new Frames(channels, area ? "sharp" : "plain", size), mask = new Mask(area, f), a = max(f.first, mask.from), b = min(f.last, mask.to); if (b < a) return null; const h = how(f, mask), { ahead = 0, warm = 0 } = h, ring = Array.from({ length: ahead + 1 }, () => ({ s: f.room(), P: new Float64Array(f.bins) })), R = ring.length, sum = new Sum(f, a, b), M = new Float64Array(f.bins), G = new Float64Array(f.bins), d = f.room(), from = max(f.first, a - warm), end = min(f.last, b + ahead); let any = false;
	const slot = (m) => ring[((m - f.first) % R + R) % R]; if (h.before) yield* h.before();
	for (let m = from; m <= b + ahead; m++) {
		if (m <= end) { const e = slot(m); power(f.take(m, e.s), e.P); h.see?.(m, e.P); } const at = m - ahead; if ((m - from) % 12 === 11) yield; if (at < from) continue; const span = at >= a ? mask.row(at, M) : null; if (!span && !h.always) continue; const e = slot(at); h.gains(at, G, e.P, M, span?.[0] ?? 0, span?.[1] ?? 0); if (!span) continue;
		let some = false; for (let c = 0; c < d.length; c++) { const { re, im } = e.s[c], o = d[c]; o.re.fill(0); o.im.fill(0); for (let k = span[0]; k < span[1]; k++) { const g = M[k] * (G[k] - 1); if (g) { o.re[k] = g * re[k]; o.im[k] = g * im[k]; some = true; } } } if (some) { any = true; sum.add(at, d); }
	} return any ? { from: sum.from, to: sum.to, add: sum.out } : null;
}
const flat = (g) => () => ({ gains: (m, G) => G.fill(g) });

/** Tones last, hits and hiss don't: each cell beside the middle one of its neighbours in time and in frequency. */
const parted = (s) => (f) => {
	const half = max(2, round(.09 * RATE / f.hop)), L = 2 * half + 1, { bins } = f, old = new Float64Array(bins * L), line = new Float64Array(bins * L), W = 10, beta = .7 + s.focus / 100 * 2.6, gt = gain(s.tonal), gn = gain(s.noisy); let have = 0, put = 0, newest = 0; const B4 = beta ** 4, F = new Float64Array(bins), run = new Float64Array(2 * W + 1);
	/** A sorted list with one value taken out and one put in. */
	const swap = (l, at, n, out, into) => { let i = at; const e = at + n; if (out !== null) { while (i < e - 1 && l[i] !== out) i++; for (; i < e - 1; i++) l[i] = l[i + 1]; i = e - 1; } else i = e; while (i > at && l[i - 1] > into) { l[i] = l[i - 1]; i--; } l[i] = into; }, drop = (l, at, n, out) => { let i = at; while (i < at + n - 1 && l[i] !== out) i++; for (; i < at + n - 1; i++) l[i] = l[i + 1]; };
	return {
		ahead: half, warm: half, see(m, P) { newest = m; const full = have === L; for (let k = 0; k < bins; k++) { swap(line, k * L, have, full ? old[k * L + put] : null, P[k]); old[k * L + put] = P[k]; } if (!full) have++; put = (put + 1) % L; },
		gains(m, G, P, M, a, b) {
			// past the end nothing new comes: what is oldest goes, so that the middle stays in the middle
			const keep = min(L, newest - m + half + 1); while (have > keep && have > 1) { const gone = (put - have + 2 * L) % L; for (let k = 0; k < bins; k++) drop(line, k * L, have, old[k * L + gone]); have--; }
			run.fill(0); let n = 0; for (let k = max(0, a - W); k < min(bins, a + W); k++) swap(run, 0, n++, null, P[k]);
			for (let k = a; k < b; k++) { if (k + W < bins) { const full = k - W - 1 >= 0 && k - W - 1 >= max(0, a - W); swap(run, 0, n, full ? P[k - W - 1] : null, P[k + W]); if (!full) n++; } else if (k - W - 1 >= max(0, a - W)) { drop(run, 0, n, P[k - W - 1]); n--; } F[k] = run[n >> 1]; }
			for (let k = a; k < b; k++) { const t = line[k * L + (have >> 1)], h = t * t, p = F[k] * F[k] * B4, u = h / (h + p + 1e-60); G[k] = gt * u + gn * (1 - u); }
		}
	};
};

// --- noise: what was learnt is taken away by the estimate that is closest in loudness (Ephraim and Malah 1985), which follows slowly where only noise is, so it doesn't twitter ----------
const E1 = (x) => { if (x < 1) { let s = -.5772156649015329 - log(x), t = 1; for (let k = 1; k < 30; k++) { t *= -x / k; s -= t / k; } return s; } let c = 0; for (let k = 60; k > 0; k--) c = k / (1 + k / (x + c)); return exp(-x) / (x + c); };
const LOUD = Float64Array.from({ length: 1201 }, (_, i) => exp(.5 * E1(10 ** ((i - 800) / 100)))), loud = (v) => LOUD[clamp(round(log10(v) * 100) + 800, 0, 1200)];
const silenced = (s) => (f) => {
	const { bins, w } = f, N = Float64Array.from(s.profile, (d) => 10 ** ((d + s.sense) / 10) * w.power), hop = f.hop, keep = .98 ** (hop / 512), was = new Float64Array(bins), floorG = gain(-s.amount), low = 10 ** (-(s.amount + 6) / 10), wide = round(s.smooth / 100 * 5), g = new Float64Array(bins), t = new Float64Array(bins);
	return {
		always: true, warm: 24,
		gains(m, G, P) {
			for (let k = 0; k < bins; k++) { const y = min(1e6, P[k] / (N[k] + 1e-30)), x = max(low, keep * was[k] + (1 - keep) * max(y - 1, 0)); let u = x / (1 + x); u = min(1, u * loud(max(1e-8, u * y))); // once more with what it just learnt: so a hit isn't a frame late
				const x2 = max(low, u * u * y), v = x2 / (1 + x2), q = min(1, v * loud(max(1e-8, v * y))); was[k] = u * u * y; g[k] = log(max(floorG, q, 1e-5)); }
			if (wide) { let c = 0, n = 0; for (let k = 0; k < min(bins, wide); k++) { c += g[k]; n++; } for (let k = 0; k < bins; k++) { if (k + wide < bins) { c += g[k + wide]; n++; } if (k - wide - 1 >= 0) { c -= g[k - wide - 1]; n--; } t[k] = c / n; } for (let k = 0; k < bins; k++) { const z = clamp((g[k] + 1.2) / .8, 0, 1); G[k] = exp(t[k] + (g[k] - t[k]) * z); } } else for (let k = 0; k < bins; k++) G[k] = exp(g[k]); // what is clearly sound keeps what it has
		}
	};
};
/** What the noise is like in [from, to): a list of 1025 levels for a noise step. Throws a sentence when the place is too short or silent. */
export function learnNoise(channels, from = 0, to = channels[0].length) {
	const size = 2048, a = max(0, floor(from)), b = min(channels[0].length, ceil(to)); if (b - a < 4800) throw new Error("Choose at least a tenth of a second in which only the noise is heard."); const f = new Frames(channels.map((c) => c.subarray(a, b)), "plain", size), P = new Float64Array(f.bins), S = new Float64Array(f.bins), r = f.room(); let n = 0;
	for (let m = size / 2 / f.hop; m * f.hop + size / 2 <= f.n; m++) { power(f.take(m, r), P); for (let k = 0; k < S.length; k++) S[k] += P[k]; n++; } let any = false; const l = Array.from(S, (s) => { const d = 10 * log10(s / n / f.w.power + 1e-22); if (d > -200) any = true; return round(d * 10) / 10 + 0; }); if (!any) throw new Error("It is silent there: nothing to learn."); return l;
}

/** The room: what was there 50 ms ago, died down as the room does, is taken to be still there (Lebart 2001). */
const dried = (s) => (f) => {
	const late = max(1, round(.05 * RATE / f.hop)), d = 3 * log(10) / s.time, left = exp(-2 * d * late * f.hop / RATE), hold = exp(-f.hop / RATE / .03), { bins } = f, past = Array.from({ length: late + 1 }, () => new Float64Array(bins)), S = new Float64Array(bins), beta = s.amount / 100 * 1.25, least = gain(-s.amount * .24), g = new Float64Array(bins); let n = 0;
	return { always: true, warm: late + 12, gains(m, G, P) { const old = past[(n + 1) % (late + 1)], now = past[n % (late + 1)]; n++; for (let k = 0; k < bins; k++) { S[k] = hold * S[k] + (1 - hold) * P[k]; g[k] = max(least, 1 - beta * sqrt(left * old[k] / (P[k] + 1e-30))); now[k] = S[k]; } for (let k = 0; k < bins; k++) G[k] = (g[max(0, k - 1)] + 2 * g[k] + g[min(bins - 1, k + 1)]) / 4; } };
};

// --- healing ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** What lies before and after the area in each bin: mean power, one value for all channels (`one`) and one for each. first and last: the frames of each bin that belong to the area. */
function* around(f, mask, near) {
	const { bins, channels } = f, first = new Int32Array(bins).fill(1e9), last = new Int32Array(bins).fill(-1e9), M = new Float64Array(bins), a = max(f.first, mask.from), b = min(f.last, mask.to); for (let m = a; m <= b; m++) { const s = mask.row(m, M); if (s) for (let k = s[0]; k < s[1]; k++) if (M[k] > .02) { if (m < first[k]) first[k] = m; last[k] = m; } if (m % 64 === 0) yield; }
	const guard = WINDOWS.sharp.per / 2, K = max(4, round(near * 48 / f.hop)), B = channels.map(() => new Float64Array(bins)), A = channels.map(() => new Float64Array(bins)), nB = new Int32Array(bins), nA = new Int32Array(bins), r = f.room(); let lo = 1e9, hi = -1e9; for (let k = 0; k < bins; k++) if (last[k] >= first[k]) { lo = min(lo, first[k]); hi = max(hi, last[k]); }
	const fin = floor((f.n - 1) / f.hop); for (let m = max(0, lo - guard - K); m <= min(fin, hi + guard + K); m++) { f.take(m, r); for (let k = 0; k < bins; k++) { if (last[k] < first[k]) continue; const x = m < first[k] - guard && m >= first[k] - guard - K, y = m > last[k] + guard && m <= last[k] + guard + K; if (x) nB[k]++; if (y) nA[k]++; if (x || y) for (let c = 0; c < r.length; c++) (x ? B : A)[c][k] += r[c].re[k] ** 2 + r[c].im[k] ** 2; } if (m % 12 === 0) yield; }
	for (let k = 0; k < bins; k++) for (let c = 0; c < B.length; c++) { B[c][k] /= nB[k] || 1; A[c][k] /= nA[k] || 1; if (!nB[k]) B[c][k] = nA[k] ? A[c][k] : 0; if (!nA[k]) A[c][k] = nB[k] ? B[c][k] : 0; } const one = (l) => l[0].map((_, k) => l.reduce((s, c) => s + c[k], 0) / l.length); return { first, last, B, A, before: one(B), after: one(A), lo, hi };
}
const between = (a, b, u) => exp((1 - u) * log(a + 1e-20) + u * log(b + 1e-20));
/** The power an area should have in one frame, by what is above and below its chosen bins there. */
function upDown(P, M, a, b, T) { for (let k = a; k < b;) { if (!(M[k] > .02)) { T[k] = P[k]; k++; continue; } let e = k; while (e < b && M[e] > .02) e++; const mean = (x, d) => { let s = 0, n = 0; for (let i = 0, j = x; i < 8 && j >= 0 && j < P.length; i++, j += d) { s += P[j]; n++; } return n ? s / n : -1; }; let lo = mean(k - 5, -1), hi = mean(e + 4, 1); if (lo < 0) lo = hi < 0 ? 0 : hi; if (hi < 0) hi = lo; for (let i = k; i < e; i++) T[i] = between(lo, hi, (i - k + 1) / (e - k + 1)); k = e; } }
const calmed = (s) => (f, mask) => { let w = null; const T = new Float64Array(f.bins), strong = s.amount / 100; return {
	*before() { if (s.from !== 1) w = yield* around(f, mask, s.near); },
	gains(m, G, P, M, a, b) { if (s.from) upDown(P, M, a, b, T); for (let k = a; k < b; k++) { let t = T[k]; if (w) { const u = clamp((m - w.first[k] + 1) / (w.last[k] - w.first[k] + 2), 0, 1), v = between(w.before[k], w.after[k], u); t = s.from ? sqrt(t * v) : v; } G[k] = min(1, sqrt((t + 1e-20) / (P[k] + 1e-20))) ** strong; } }
}; };
/** The value of the sharp window's own spectrum `d` bins from its middle, its middle being 1. */
const bell = (d) => { const a = WINDOWS.sharp.shape, sinc = (x) => abs(x) < 1e-9 ? 1 : sin(PI * x) / (PI * x); let s = a[0] * sinc(d); for (let i = 1; i < 4; i++) s += a[i] / 2 * (sinc(d - i) + sinc(d + i)); return s / a[0]; };
/** The tones in a mean spectrum L: bins that stand far above the others near them. */
function tones(L, first, last) { const out = []; for (let k = 3; k < L.length - 3; k++) { if (last[k] < first[k]) continue; let top = true; for (let j = -3; j <= 3 && top; j++) if (L[k + j] > L[k]) top = false; if (!top) continue; const l = []; for (let j = max(0, k - 24); j < min(L.length, k + 25); j++) if (abs(j - k) > 4) l.push(L[j]); l.sort((a, b) => a - b); if (L[k] > 20 * l[l.length >> 1] && L[k] > 1e-12) out.push(k); } return out.sort((a, b) => L[b] - L[a]).slice(0, 60).sort((a, b) => a - b); }
/** New sound for an area: the tones from both sides are drawn through, over noise as loud as on both sides. */
function* filled(channels, s, size) {
	const f = new Frames(channels, "sharp", size), mask = new Mask(s.area, f), a = max(f.first, mask.from), b = min(f.last, mask.to); if (b < a) return null; const w = yield* around(f, mask, s.near); if (w.hi < w.lo) return null; const { bins, hop, n } = f, C = channels.length, guard = WINDOWS.sharp.per / 2, from = a * hop - size / 2, long = (b - a) * hop + size, tone = channels.map(() => new Float64Array(long)), hiss = channels.map(() => new Float64Array(long)), turn = (x) => x - 2 * PI * round(x / (2 * PI));
	// --- tones: how high, how loud and where they stand, in the last frame before and the first one after
	const r0 = f.room(), r1 = f.room(), look = (m, k) => { f.take(m, r0); f.take(m + 1, r1); let sr = 0, si = 0; for (let c = 0; c < C; c++) { sr += r1[c].re[k] * r0[c].re[k] + r1[c].im[k] * r0[c].im[k]; si += r1[c].im[k] * r0[c].re[k] - r1[c].re[k] * r0[c].im[k]; } const wk = 2 * PI * k / size, hz = wk + turn(atan2(si, sr) - wk * hop) / hop, d = (hz - wk) * size / (2 * PI), g = 2 / (f.w.sum * max(.2, bell(d))); return { m, w: hz, amp: r0.map((x) => hypot(x.re[k], x.im[k]) * g), at: r0.map((x) => atan2(x.im[k], x.re[k]) + PI * k) }; };
	const side = (L, before) => { const l = []; for (const k of tones(L, w.first, w.last)) { const m = before ? w.first[k] - guard - 2 : w.last[k] + guard + 1; if (m * hop < 0 || (m + 1) * hop > n - 1) continue; const t = look(m, k); if (t.w > 0 && t.w < PI && abs(t.w * size / (2 * PI) - k) < 3) l.push({ k, ...t }); } return l; }, L = side(w.before, true), R = side(w.after, false), pairs = []; yield;
	const free = new Set(R); for (const p of [...L].sort((x, y) => y.amp[0] - x.amp[0])) { let best = null; for (const q of free) { const far = abs(q.w - p.w); if (far < max(.06 * p.w, 2 * PI * 2 / size) && (!best || far < abs(best.w - p.w))) best = q; } if (best) free.delete(best); pairs.push([p, best]); } for (const q of free) pairs.push([null, q]);
	const openL = w.lo - guard - 2 < 0, openR = (w.hi + guard + 2) * hop > n - 1;
	for (const [p, q] of pairs) for (let c = 0; c < C; c++) {
		const o = tone[c], t0 = p ? p.m * hop - from : 0, t1 = q ? q.m * hop - from : long;
		if (p && q) { // one curve of phase that meets both, as smooth as it can be (McAulay and Quatieri 1986)
			const T = t1 - t0, th = p.at[c], M = round((th + p.w * T - q.at[c] + (q.w - p.w) * T / 2) / (2 * PI)), e = q.at[c] - th - p.w * T + 2 * PI * M, A = 3 / T ** 2 * e - (q.w - p.w) / T, B = -2 / T ** 3 * e + (q.w - p.w) / T ** 2;
			for (let i = 0; i < long; i++) { const t = i - t0; o[i] += t < 0 ? p.amp[c] * cos(th + p.w * t) : t > T ? q.amp[c] * cos(q.at[c] + q.w * (t - T)) : between(p.amp[c], q.amp[c], t / T) * cos(th + t * (p.w + t * (A + t * B))); }
		} else { const x = p ?? q, T = p ? (w.hi + guard) * hop - from - t0 : t1 - ((w.lo - guard) * hop - from), still = p ? openR : openL; for (let i = 0; i < long; i++) { const t = p ? i - t0 : t1 - i, g = still ? 1 : t <= 0 ? 1 : t >= T ? 0 : .5 + .5 * cos(PI * t / T); if (g) o[i] += x.amp[c] * g * cos(x.at[c] + x.w * (i - (p ? t0 : t1))); } }
	}
	yield;
	// --- noise: white, by its place in the sound, then shaped. Two channels are as alike as they are outside
	const calm = (P, l) => { const o = Float64Array.from(P); for (const k of l) { const x = []; for (let j = max(0, k - 14); j < min(bins, k + 15); j++) if (abs(j - k) > 5 && !l.some((z) => z !== k && abs(z - j) < 5)) x.push(P[j]); x.sort((u, v) => u - v); const v = x[x.length >> 1] ?? 0; for (let j = max(0, k - 5); j < min(bins, k + 6); j++) o[j] = min(o[j], v); } return o; }, kL = tones(w.before, w.first, w.last), kR = tones(w.after, w.first, w.last), nB = w.B.map((x) => calm(x, kL)), nA = w.A.map((x) => calm(x, kR));
	let same = 1; if (C > 1) { let xy = 0, xx = 1e-20, yy = 1e-20; for (const [u, v] of [[max(0, from - 4800), max(0, from + size / 2)], [min(n, from + long - size / 2), min(n, from + long + 4800)]]) for (let i = u; i < v; i++) { xy += channels[0][i] * channels[1][i]; xx += channels[0][i] ** 2; yy += channels[1][i] ** 2; } same = clamp(xy / sqrt(xx * yy), -1, 1); if (same > .99999) same = 1; }
	const other = sqrt(1 - same * same); for (let i = 0; i < long; i++) { const u = white(from + i, 1); hiss[0][i] = u; if (C > 1) hiss[1][i] = same * u + other * white(from + i, 2); }
	const sum = new Sum(f, a, b), M = new Float64Array(bins), X = f.room(), d = f.room(), ft = new Frames(tone, "sharp", size), fh = new Frames(hiss, "sharp", size), Y = f.room(), H = f.room(), T = channels.map(() => new Float64Array(bins)), P = new Float64Array(bins), strong = s.amount / 100, off = from / hop;
	for (let m = a; m <= b; m++) {
		const span = mask.row(m, M); if (m % 12 === 0) yield; if (!span) continue; f.take(m, X); ft.take(m - off, Y); fh.take(m - off, H);
		for (let c = 0; c < C; c++) {
			if (s.from) { for (let k = 0; k < bins; k++) P[k] = X[c].re[k] ** 2 + X[c].im[k] ** 2; upDown(P, M, ...span, T[c]); } d[c].re.fill(0); d[c].im.fill(0);
			for (let k = span[0]; k < span[1]; k++) { if (!M[k]) continue; const u = clamp((m - w.first[k] + 1) / (w.last[k] - w.first[k] + 2), 0, 1); let t = s.from === 1 ? T[c][k] : between(nB[c][k], nA[c][k], u); if (s.from === 2) t = sqrt(t * T[c][k]); const g = sqrt(t / f.w.power), z = s.from === 1 ? 0 : 1, e = M[k] * strong; d[c].re[k] = e * (z * Y[c].re[k] + g * H[c].re[k] - X[c].re[k]); d[c].im[k] = e * (z * Y[c].im[k] + g * H[c].im[k] - X[c].im[k]); }
		} sum.add(m, d);
	} return { from: sum.from, to: sum.to, add: sum.out };
}
/** Noise with the power 1 from a place and a number alone. */
function white(at, which) { const u = (q) => { let h = Math.imul(at + q * 7919 + which * 104729 | 0, 0x9e3779b1); h = Math.imul(h ^ h >>> 15, 0x85ebca77); h = Math.imul(h ^ h >>> 13, 0xc2b2ae3d); return ((h ^ h >>> 16) >>> 0) / 4294967296; }; return sqrt(-2 * log(u(1) + 1e-12)) * cos(2 * PI * u(2)); }

/** The chosen part is lifted out, moved in pitch with its hits in place, and put back. */
function* moved(channels, s, size) {
	const part = yield* turned(channels, s.area, size, flat(0)); if (!part) return null; const n = part.to - part.from, own = part.add.map((x) => Float32Array.from(x, (v) => -v)), audio = { channels: own, frames: n }, L = new Float32Array(n), R = new Float32Array(n), g = gain(s.volume); yield;
	if (s.pitch) { const st = new Stretch(audio, 1, s.pitch, findHits(audio).map((h) => h[0])); for (let i = 0; i < n; i += 4096) { const k = min(4096, n - i), l = new Float32Array(k), r = new Float32Array(k); st.read(i, k, l, r); L.set(l, i); R.set(own.length > 1 ? r : l, i); yield; } } else { L.set(own[0]); R.set(own[1] ?? own[0]); }
	// both ends of the stretch are the ends of the area's own fade: a little ramp there, so that nothing of a moved tail is cut off
	const ramp = min(size / 4, n / 4); for (const x of [L, R]) for (let i = 0; i < ramp; i++) { const w = .5 - .5 * cos(PI * (i + .5) / ramp); if (part.from > 0) x[i] *= w; if (part.to < channels[0].length) x[n - 1 - i] *= w; }
	part.add.forEach((d, c) => { const x = c ? R : L; for (let i = 0; i < n; i++) d[i] = (s.keep ? 0 : d[i]) + g * x[i]; }); return part;
}

// --- one step, and all of them -----------------------------------------------------------------------------------------------------------------------------------------------------------------
const within = (s, n) => { if (!s.area) return [0, n]; const { t } = boundsOf(s.area); return [max(0, floor(t[0])), min(n, ceil(t[1]))]; };
/** What a step changes, as new samples: { from, to, channels: [Float32Array, …], note } or null. A generator: it pauses often. */
export function* step(channels, s) {
	const n = channels[0].length, size = pick(s.area, s.size ? SIZES[s.size - 1] : 0); let d = null, note = "";
	if (s.area && within(s, n)[1] <= within(s, n)[0]) return null;
	switch (s.kind) {
		case "gain": if (s.volume === 0) return null; d = yield* turned(channels, s.area, size, flat(gain(s.volume))); break;
		case "parts": if (s.tonal === 0 && s.noisy === 0) return null; d = yield* turned(channels, s.area, size, parted(s)); break;
		case "noise": d = s.amount ? yield* turned(channels, s.area, 2048, silenced(s)) : null; break;
		case "reverb": d = s.amount ? yield* turned(channels, s.area, 2048, dried(s)) : null; break;
		case "heal": if (!s.amount) return null; d = s.how ? yield* filled(channels, s, size) : yield* turned(channels, s.area, size, calmed(s)); break;
		case "pitch": d = yield* moved(channels, s, size); break;
		case "hum": { const [a, b] = within(s, n), g = 1 - gain(-s.amount), part = yield* humPart(channels, s, a, b), ramp = min(960, floor((b - a) / 4)); for (const x of part) for (let i = 0; i < x.length; i++) x[i] *= -g * (a > 0 && i < ramp ? .5 - .5 * cos(PI * (i + .5) / ramp) : 1) * (b < n && b - a - 1 - i < ramp ? .5 - .5 * cos(PI * (b - a - i - .5) / ramp) : 1); d = { from: a, to: b, add: part }; break; }
		case "clicks": case "clip": {
			const [a, b] = within(s, n), out = []; let count = 0, failed = 0, lo = n, hi = 0; for (const c of channels) { const x = Float32Array.from(c); let runs; if (s.kind === "clicks") { runs = yield* findClicks(c, s, a, b); failed += yield* mendClicks(x, runs); } else { const level = s.find ? gain(s.level) : clipLevel(c, a, b); runs = level ? clipped(c, level, a, b) : []; failed += yield* mendTops(x, runs, level); } count += runs.length; if (runs.length) { lo = min(lo, runs[0][0]); hi = max(hi, runs.at(-1)[1]); } out.push(x); }
			const what = s.kind === "clicks" ? "click" : "clipped top"; note = count ? `${count} ${what}${count > 1 ? "s" : ""} mended${failed ? `, ${failed} could not be` : ""}` : `No ${what}s found`; return count ? { from: lo, to: hi, channels: out.map((x) => x.slice(lo, hi)), note } : { from: 0, to: 0, channels: channels.map(() => new Float32Array(0)), note };
		}
	}
	return d && { from: d.from, to: d.to, channels: d.add.map((x, c) => { const y = channels[c], o = new Float32Array(x.length); for (let i = 0; i < x.length; i++) o[i] = y[d.from + i] + x[i]; return o; }), note };
}
/** Only what the area holds, for listening to the choice: { from, channels }, the stretch it lies in, or null when it holds nothing. */
export function* alone(channels, area, size = 0) { const p = yield* turned(channels, area, pick(area, size), flat(0)); return p && { from: p.from, channels: p.add.map((x) => Float32Array.from(x, (v) => -v)) }; }
/** All at once, for Claude and for tests. */
export function finish(g) { for (;;) { const r = g.next(); if (r.done) return r.value; } }
/** The repaired sound: new channels; the given ones stay as they are. `notes` is filled with what the steps have to say. */
export function repair(channels, recipe, notes = []) {
	if (channels[0].length > LIMITS.longest) throw new Error("This sound is too long to be repaired here: ten minutes at most. Cut it first."); const now = channels.map((c) => Float32Array.from(c));
	recipe.steps.forEach((s, i) => { if (!s.on) return; const p = finish(step(now, s)); if (p) { p.channels.forEach((x, c) => now[c].set(x, p.from)); if (p.note) notes.push([i, p.note]); } }); if (recipe.volume) { const g = gain(recipe.volume); for (const c of now) for (let i = 0; i < c.length; i++) c[i] *= g; } return now;
}
/** A first look at a sound for what could be mended: { hum: { base, strength } | null, clicks, clipped (tops), level (dB, where it is cut off, or null), loudest (dB) }. */
export function troubles(channels) {
	let clicks = 0, tops = 0, level = 0, most = 0; for (const c of channels) { clicks += finish(findClicks(c, { sense: 50, longest: 2 }, 0, c.length)).length; const l = clipLevel(c); if (l) { tops += clipped(c, l, 0, c.length).length; level = max(level, l); } for (const v of c) most = max(most, abs(v)); } const db = (x) => round(200 * log10(max(1e-7, x))) / 10; return { hum: findHum(channels), clicks, clipped: tops, level: level ? db(level) : null, loudest: db(most) };
}
