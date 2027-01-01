// The repairs that work on the samples themselves: hum, clicks and clipped tops. Every one gives back only the stretch it changed. Long work is a generator that pauses often, so it can be stopped and a picture drawn meanwhile.
import { windowOf } from "./repair-fft.mjs";

const { PI, abs, min, max, ceil, floor, cos, sin, sqrt, round } = Math, RATE = 48000, D = 240, clamp = (v, a, b) => min(b, max(a, v));

// --- hum: what sits on a frequency and its multiples is followed (how loud, where it stands) and taken away. Nothing else is touched -----------------------------------------------------
/** What a narrow band round `hz` holds, as a slowly turning number every 240 samples: the sound turned back by that frequency, smoothed twice. At the ends only what is there counts, so it is right there too. */
function track(x, hz, width) {
	const n = x.length, L = 8 * D, w = windowOf("sharp", L).v, count = ceil(n / D) + 1, re = new Float64Array(count), im = new Float64Array(count), has = new Float64Array(count), step = 2 * PI * hz / RATE, C = new Float64Array(L), S = new Float64Array(L);
	for (let i = 0; i < L; i++) { C[i] = cos(step * (i - L / 2)) * w[i]; S[i] = sin(step * (i - L / 2)) * w[i]; }
	for (let j = 0; j < count; j++) { const from = j * D - L / 2; let a = 0, b = 0, g = 0; for (let i = max(0, -from), e = min(L, n - from); i < e; i++) { const v = x[from + i]; a += v * C[i]; b -= v * S[i]; g += w[i]; } const p = step * (j * D), c = cos(p), s = sin(p); re[j] = a * c + b * s; im[j] = b * c - a * s; has[j] = g; }
	// the second time over a long window: its length decides how narrow the band is
	const half = max(2, round(4 * RATE / width / D)), v = Float64Array.from({ length: 2 * half + 1 }, (_, i) => { const u = PI * (i + .5) / (half + .5); return .355768 - .487396 * cos(u) + .144232 * cos(2 * u) - .012604 * cos(3 * u); }), A = new Float64Array(count), B = new Float64Array(count);
	for (let j = 0; j < count; j++) { let a = 0, b = 0, g = 0; for (let i = max(-half, -j), e = min(half, count - 1 - j); i <= e; i++) { const q = v[i + half]; a += q * re[j + i]; b += q * im[j + i]; g += q * has[j + i]; } A[j] = 2 * a / g; B[j] = 2 * b / g; } return { A, B, step };
}
/** The removed part for each channel: frequencies, how wide, over [from, to). */
export function* humPart(channels, { base, count, width }, from, to) {
	const out = []; for (const x of channels) {
		const o = new Float64Array(to - from), y = x.subarray(from, to); for (let h = 1; h <= count && base * h < RATE / 2 - 100; h++) {
			const { A, B, step } = track(y, base * h, width), n = o.length, last = A.length - 1, at = (l, j) => l[min(last, max(0, j))]; yield;
			for (let j = 0; j * D < n; j++) { const a0 = at(A, j - 1), a1 = A[j], a2 = at(A, j + 1), a3 = at(A, j + 2), b0 = at(B, j - 1), b1 = B[j], b2 = at(B, j + 1), b3 = at(B, j + 2); for (let i = j * D, e = min(n, i + D), k = 0; i < e; i++, k++) { const u = k / D, c0 = ((-.5 * u + 1) * u - .5) * u, c1 = (1.5 * u - 2.5) * u * u + 1, c2 = ((-1.5 * u + 2) * u + .5) * u, c3 = (.5 * u - .5) * u * u, p = step * i; o[i] += (c0 * a0 + c1 * a1 + c2 * a2 + c3 * a3) * cos(p) - (c0 * b0 + c1 * b1 + c2 * b2 + c3 * b3) * sin(p); } } yield;
		} out.push(o);
	} return out;
}
/** Looks for the hum of the mains: { base, strength } (how many dB its lines stand out on the whole), or null. Exact to about a hundredth of a Hz in a sound of some seconds. */
export function findHum(channels, from = 0, to = channels[0].length) {
	const n = to - from; if (n < RATE / 2) return null; const use = min(n, 20 * RATE), x = new Float64Array(use); for (const c of channels) for (let i = 0; i < use; i++) x[i] += c[from + i];
	const w4 = Float64Array.from({ length: use }, (_, i) => { const u = 2 * PI * (i + .5) / use; return .35875 - .48829 * cos(u) + .14128 * cos(2 * u) - .01168 * cos(3 * u); }), level = (hz) => { const w = 2 * PI * hz / RATE, k = 2 * cos(w); let a = 0, b = 0; for (let i = 0; i < use; i++) { const t = x[i] * w4[i] + k * a - b; b = a; a = t; } return (a * a + b * b - k * a * b) / use; }; let best = null;
	for (const mains of [50, 60]) {
		// a line stands out on both sides, past the width that a sound of this length gives it
		let s = 0, lines = 0; for (const h of [1, 2, 3, 4, 5]) { const apart = 5 * RATE / use + .3 * h, beside = max(...[1, 1.3, 1.7].flatMap((q) => [level(mains * h - apart * q), level(mains * h + apart * q)])), here = max(level(mains * h), level(mains * h - .15 * h), level(mains * h + .15 * h)), up = 10 * Math.log10((here + 1e-20) / (beside + 1e-20)); if (up > 10 && here > 1e-9) { lines++; s += up; } }
		if (lines >= 2 || lines === 1 && s > 25) if (!best || s > best.s) best = { base: mains, s, lines };
	}
	if (!best) return null; const sum = (b) => level(b) + level(2 * b) + level(3 * b) + level(4 * b) + level(5 * b); let b = best.base, step = .1; for (let i = -3; i <= 3; i++) if (sum(best.base + i * .1) > sum(b)) b = best.base + i * .1; while (step > .002) { step /= 2; if (sum(b + step) > sum(b)) b += step; else if (sum(b - step) > sum(b)) b -= step; }
	if (abs(b - best.base) > .35) return null; return { base: round(b * 1000) / 1000, strength: round(best.s / best.lines) };
}

// --- what a sound would have gone on like: each sample from the ones before it ------------------------------------------------------------------------------------------------------------
/** The weights a[0] = 1, a[1] … of a stretch, so that the sum of a[j] * x[i - j] is as small as can be (Burg). null when it is silent. */
export function weights(x, from, to, order) {
	const n = to - from; if (n < order * 2) return null; const f = new Float64Array(n), b = new Float64Array(n), a = new Float64Array(order + 1), t = new Float64Array(order + 1); let e = 0; for (let i = 0; i < n; i++) { f[i] = b[i] = x[from + i]; e += f[i] * f[i]; } if (e < 1e-16 * n) return null; a[0] = 1;
	for (let m = 1; m <= order; m++) { let p = 0, q = 0; for (let i = m; i < n; i++) { p += f[i] * b[i - 1]; q += f[i] * f[i] + b[i - 1] * b[i - 1]; } if (q < 1e-24 * n) break; const k = -2 * p / q; for (let i = 0; i <= m; i++) t[i] = a[i] + k * a[m - i]; for (let i = 0; i <= m; i++) a[i] = t[i]; for (let i = n - 1; i >= m; i--) { const u = f[i], v = b[i - 1]; f[i] = u + k * v; b[i] = v + k * u; } } return a;
}
/** Fills in the samples `gone` (places in x, rising) so that the whole fits its own weights best. x is changed there and nowhere else. */
export function fillIn(x, gone, a) {
	const p = a.length - 1, n = gone.length, r = new Float64Array(p + 1); for (let l = 0; l <= p; l++) { let s = 0; for (let j = 0; j + l <= p; j++) s += a[j] * a[j + l]; r[l] = s; } r[0] *= 1 + 1e-10; const is = new Set(gone), band = Array.from({ length: n }, () => new Float64Array(p + 1)), v = new Float64Array(n);
	for (let i = 0; i < n; i++) { const g = gone[i]; let s = 0; for (let l = 1; l <= p; l++) { if (!is.has(g - l)) s -= r[l] * (x[g - l] ?? 0); if (!is.has(g + l)) s -= r[l] * (x[g + l] ?? 0); } v[i] = s; for (let j = i; j >= 0 && i - j <= p; j--) { const l = g - gone[j]; if (l > p) break; band[i][i - j] = r[l]; } }
	// Cholesky of a matrix that has only a band round its middle
	for (let i = 0; i < n; i++) for (let j = max(0, i - p); j <= i; j++) { let s = band[i][i - j]; for (let k = max(0, i - p, j - p); k < j; k++) s -= band[i][i - k] * band[j][j - k]; if (i === j) { if (!(s > 0)) return false; band[i][0] = sqrt(s); } else band[i][i - j] = s / band[j][0]; }
	for (let i = 0; i < n; i++) { let s = v[i]; for (let k = max(0, i - p); k < i; k++) s -= band[i][i - k] * v[k]; v[i] = s / band[i][0]; } for (let i = n - 1; i >= 0; i--) { let s = v[i]; for (let k = min(n - 1, i + p); k > i; k--) s -= band[k][k - i] * v[k]; v[i] = s / band[i][0]; }
	for (let i = 0; i < n; i++) if (!Number.isFinite(v[i])) return false; for (let i = 0; i < n; i++) x[gone[i]] = v[i]; return true;
}
const middle = (l) => { const s = Float64Array.from(l).sort(); return s[s.length >> 1] ?? 0; };

/** The clicks of a channel between from and to: [[first, after the last], …]. `sense` 0 to 100. What goes on louder after it is a hit, not a click, and stays. */
export function* findClicks(x, { sense, longest }, from, to) {
	const N = 2048, P = 24, long = max(2, round(longest * 48)), out = [], far = 3.5 * 2 ** ((100 - sense) / 22); let last = -1;
	for (let at = from; at < to; at += N) {
		const a0 = max(0, at - 1024), a1 = min(x.length, at + N + 1024), n = a1 - a0, a = weights(x, a0, a1, min(P, floor(n / 4))); yield; if (!a) continue; const p = a.length - 1, e = new Float64Array(n), run = (i, d) => { let s = 0; for (let j = 0; j <= p; j++) s += a[j] * (x[a0 + i - d * j] ?? 0); return abs(s); };
		for (let i = 0; i < n; i++) e[i] = i >= p ? i < n - p ? min(run(i, 1), run(i, -1)) : run(i, 1) : run(i, -1); // foretold from both sides: a click doesn't fit either way
		const usual = middle(e) / .6745, limit = max(1e-5, far * usual);
		for (let i = max(0, at - a0); i < min(n, at + N - a0); i++) {
			if (e[i] <= limit || a0 + i < last) continue; let end = i; for (let j = i; j < n && j <= end + 12; j++) if (e[j] > limit * .5) end = j; const first = i; i = end; if (end - first + 1 > long) continue;
			// in the middle of something loud, or right where it begins, the sound itself doesn't fit: a click has to stand out on both sides too
			let top = 0; for (let j = first; j <= end; j++) top = max(top, e[j]); const side = (p, q) => middle(e.subarray(clamp(p, 0, n), clamp(q, 0, n))) / .6745; if (top < far * max(side(first - 250, first - 3), side(end + 4, end + 251))) continue;
			out.push([max(0, a0 + first - 2), last = min(x.length, a0 + end + 3)]);
		}
	} const one = []; for (const r of out.sort((p, q) => p[0] - q[0])) if (one.length && r[0] <= one.at(-1)[1] + 4) one.at(-1)[1] = max(one.at(-1)[1], r[1]); else one.push(r); return one;
}
/** New samples for the runs of a channel: `least(i)` is the level one must reach, or 0. Only the runs themselves are changed. */
function* mend(x, runs, { order, around, rounds, level = 0 }) {
	let failed = 0; for (let i = 0; i < runs.length;) {
		let j = i, count = 0; while (j < runs.length && (j === i || runs[j][0] - runs[j - 1][1] < order * 2 && count + runs[j][1] - runs[j][0] < 3000)) { count += runs[j][1] - runs[j][0]; j++; } const a0 = max(0, runs[i][0] - around), a1 = min(x.length, runs[j - 1][1] + around), y = Float64Array.from(x.subarray(a0, a1)), gone = [], was = []; for (let k = i; k < j; k++) for (let q = runs[k][0]; q < runs[k][1]; q++) { gone.push(q - a0); was.push(x[q]); }
		// first as if nothing were there; then weights and samples better each other
		let good = true; if (!level) for (let k = i; k < j; k++) { const [p, q] = runs[k], l = y[p - a0 - 1] ?? y[q - a0] ?? 0, r = y[q - a0] ?? l; for (let s = p; s < q; s++) y[s - a0] = l + (r - l) * (s - p + 1) / (q - p + 1); }
		for (let round = 0; round < rounds && good; round++) { const a = weights(y, 0, y.length, min(order, floor(y.length / 4))); if (!a) break; good = fillIn(y, gone, a); if (good && level) for (let k = 0; k < gone.length; k++) { const s = was[k] < 0 ? -1 : 1; y[gone[k]] = s * min(level * 4, max(abs(was[k]), s * y[gone[k]])); } yield; }
		if (good) for (let k = 0; k < gone.length; k++) x[a0 + gone[k]] = y[gone[k]]; else failed++; i = j;
	} return failed;
}
export const mendClicks = (x, runs) => mend(x, runs, { order: 36, around: 1200, rounds: 3 });

/** Where a channel is cut off flat: the level it stops at, or 0 when it isn't clipped. */
export function clipLevel(x, from = 0, to = x.length) {
	let level = 0; for (const s of [1, -1]) { let top = 0; for (let i = from; i < to; i++) top = max(top, s * x[i]); if (top < .02) continue; let runs = 0, now = 0; for (let i = from; i < to; i++) { if (s * x[i] >= top * .9985) now++; else { if (now >= 3) runs++; now = 0; } } if (now >= 3) runs++; if (runs >= 2) level = level ? min(level, top) : top; } return level;
}
/** The flat runs at a level, of at least two samples. */
export function clipped(x, level, from, to) { const out = [], l = level * .9985; for (let i = from; i < to; i++) { if (abs(x[i]) < l) continue; const s = Math.sign(x[i]); let j = i; while (j < to && s * x[j] >= l) j++; if (j - i >= 2) out.push([i, j]); i = j - 1; } return out; }
export const mendTops = (x, runs, level) => mend(x, runs, { order: 32, around: 1024, rounds: 6, level });
