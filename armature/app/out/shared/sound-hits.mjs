// Where a sound hits, and its outline for drawing (docs/130-contract.md, B). For both sides, pure.
import { LIMITS } from "./sound.mjs";

const STEP = 16, ms = (x) => Math.round(x * 48000 / 1000 / STEP), BEFORE = ms(28), AFTER = ms(10), APART = ms(35);
/** The highest of the values in a window that slides along: out[i] = the most of v[i + a .. i + b]. */
function most(v, a, b) {
	const n = v.length, out = new Float32Array(n), q = new Int32Array(n + 1); let head = 0, tail = 0, next = Math.max(0, a);
	for (let i = 0; i < n; i++) { for (const e = Math.min(n - 1, i + b); next <= e; next++) { while (tail > head && v[q[tail - 1]] <= v[next]) tail--; q[tail++] = next; } while (tail > head && q[head] < i + a) head++; out[i] = tail > head ? v[q[head]] : 0; }
	return out;
}
/**
 * The hits of a sound: [[frame, strength 0 to 1], …] in order, the strongest is 1. Each is where the rise begins, not its top.
 * Fast ones: the 10 ms from there are clearly louder than the loudest of the 28 ms before (the loudest, so neither a low tone nor noise looks like a row of hits).
 * Slow ones, as a whoosh: where the sound rises most, when it rises further that way than at any fast hit near it.
 */
export function findHits(audio) {
	const { channels, frames } = audio, n = Math.ceil(frames / STEP); if (n < 2) return frames ? [[0, 1]] : [];
	const top = new Float32Array(n), power = new Float64Array(n + 1);
	for (let k = 0; k < n; k++) { let m = 0, s = 0; for (const x of channels) for (let i = k * STEP, e = Math.min(frames, i + STEP); i < e; i++) { const v = Math.abs(x[i]); if (v > m) m = v; s += v * v; } top[k] = m; power[k + 1] = power[k] + s / channels.length / STEP; }
	let loudest = 0; for (const v of top) if (v > loudest) loudest = v; if (loudest < 1e-5) return [];
	const rms = (a, b) => { a = Math.max(0, a); b = Math.min(n, b); return b > a ? Math.sqrt(Math.max(0, power[b] - power[a]) / (b - a)) : 0; };
	const before = most(top, -BEFORE, -1), after = most(top, 0, AFTER - 1), gate = Math.max(loudest * .004, 2e-5), found = [];
	const rise = new Float32Array(n); for (let k = 0; k < n; k++) { const a = after[k], b = before[k]; if (a > gate * 3 && a > 1.7 * Math.max(b, gate)) rise[k] = (a - b) * Math.min(4, Math.log2(a / Math.max(b, gate))); }
	const best = most(rise, -APART, APART);
	for (let k = 0; k < n; k++) {
		if (rise[k] === 0 || rise[k] < best[k]) continue; let e = k; while (e + 1 < n && rise[e + 1] === rise[k]) e++; // a flat top: anywhere in it, the exact place comes from the samples
		found.push(start(k, e)); k = e;
	}
	/** The first sample of the rise that is seen from the places k to e. */
	function start(k, e) {
		const from = Math.max(0, k - 1); let peak = k; for (let i = k, z = Math.min(n - 1, e + AFTER); i <= z; i++) if (top[i] > top[peak]) peak = i;
		let floor = 0; for (let i = Math.max(0, from - BEFORE); i < from; i++) if (top[i] > floor) floor = top[i];
		// from the top back to where it is no louder than what was there before, then to the sample; a slow rise is followed down to a fiftieth
		const P = top[peak], line = Math.max(floor * 1.25, P * .02, 1e-5); let i = peak, low = 0; for (let j = peak; j >= from - ms(6) && j >= 0; j--) { if (top[j] > line) { i = j; low = 0; } else if (++low > ms(4)) break; }
		let f = i * STEP; for (const z = Math.min(frames, (i + 1) * STEP); f < z; f++) if (channels.some((x) => Math.abs(x[f]) > line)) break;
		const a = Math.floor(f / STEP); return [Math.min(f, frames - 1), Math.max(0, rms(a, a + ms(25)) - rms(a - ms(20), a)) + .2 * Math.max(0, P - floor)];
	}
	// slow rises: the outline over 40 ms, and how much louder it gets within 80
	const W = ms(20), S = ms(40), slow = new Float32Array(n), wide = new Float32Array(n); for (let k = 0; k < n; k++) wide[k] = rms(k - W, k + W);
	let w = 0; for (let k = 0; k < n; k++) { slow[k] = Math.max(0, wide[Math.min(n - 1, k + S)] - (k - S < 0 ? 0 : wide[k - S])); if (slow[k] > slow[w]) w = k; }
	let deep = wide[w]; for (let k = w; k > Math.max(0, w - ms(600)); k--) if (wide[k] < deep) deep = wide[k]; let high = 0; for (let k = w; k < Math.min(n, w + ms(600)); k++) if (wide[k] > high) high = wide[k];
	const near = found.filter((h) => Math.abs(h[0] / STEP - w) < ms(120)).reduce((a, h) => Math.max(a, h[1]), 0), fast = found.reduce((a, h) => Math.max(a, h[1]), 0), whole = high - deep;
	if (whole > 0 && near < whole * .55 && fast < whole) found.push([Math.min(frames - 1, w * STEP), whole]);
	if (!found.length) { let k = 0; while (k < n - 1 && top[k] < loudest * .02) k++; found.push([k * STEP, 1]); }
	found.sort((a, b) => a[0] - b[0]); const out = []; for (const h of found) { const l = out.at(-1); if (l && h[0] - l[0] < APART * STEP * .7) { if (h[1] > l[1]) out[out.length - 1] = h; } else out.push(h); }
	const all = out.reduce((a, h) => Math.max(a, h[1]), 0) || 1, kept = out.map(([f, s]) => [f, Math.round(s / all * 1000) / 1000]).filter((h) => h[1] >= .02);
	if (kept.length <= LIMITS.hits) return kept; const line = kept.map((h) => h[1]).sort((a, b) => b - a)[LIMITS.hits - 1]; let left = LIMITS.hits; return kept.filter((h) => h[1] >= line && left-- > 0);
}

/**
 * The outline for drawing at every zoom: { per: 64, frames, levels }. levels[l][channel] = { lo, hi, loud }, each a Float32Array: lowest, highest and loudness (RMS) of every 64 * 2 ** l frames; the last level has about 64 of them.
 */
export function peaks(audio) {
	const { channels, frames } = audio, count = Math.max(1, Math.ceil(frames / 64)), empty = (n) => ({ lo: new Float32Array(n), hi: new Float32Array(n), loud: new Float32Array(n) });
	const levels = [channels.map((x) => {
		const o = empty(count); for (let k = 0; k < count; k++) { const a = k * 64, e = Math.min(frames, a + 64); if (e <= a) continue; let lo = Infinity, hi = -Infinity, s = 0; for (let i = a; i < e; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; s += v * v; } o.lo[k] = lo; o.hi[k] = hi; o.loud[k] = Math.sqrt(s / (e - a)); } return o;
	})];
	for (let n = count; n > 64;) {
		const m = Math.ceil(n / 2), was = n; levels.push(levels.at(-1).map((p) => { const o = empty(m); for (let k = 0; k < m; k++) { const a = 2 * k, b = a + 1 < was ? a + 1 : a; o.lo[k] = Math.min(p.lo[a], p.lo[b]); o.hi[k] = Math.max(p.hi[a], p.hi[b]); o.loud[k] = Math.sqrt((p.loud[a] ** 2 + p.loud[b] ** 2) / 2); } return o; })); n = m;
	}
	return { per: 64, frames, levels };
}
