// The sums behind recording (docs/180-files.md), tried in plain node: how late the microphone is, which part of what was recorded belongs to which pass of the animation, and where the silence around a take ends.
import { RATE } from "../sound.mjs";

/** The delay test: five short sweeps, 0.5 s apart. One is heard at most 0.45 s later. */
export const PROBES = 5, EVERY = RATE / 2, LATEST = .45 * RATE, LEAST = 2400;
/** 12 ms from 800 to 6,000 Hz with soft ends: every loudspeaker and microphone has that much in common, and no other noise looks like it. */
export function probe() { const n = Math.round(.012 * RATE), k = Math.log(6000 / 800) / n; return Float32Array.from({ length: n }, (_, i) => .5 * Math.sin(2 * Math.PI * 800 / RATE * (Math.exp(k * i) - 1) / k) * Math.sin(Math.PI * (i + .5) / n) ** 2); }
/** All five, to be put out in one piece. */
export function probes() { const one = probe(), out = new Float32Array(EVERY * (PROBES - 1) + one.length); for (let i = 0; i < PROBES; i++) out.set(one, i * EVERY); return out; }
/**
 * How many samples later than it was put out the microphone has it. `rec`: what was recorded, `start`: where in it the first one was put out. Each is looked for by itself, the first way the sound came counts (not an echo that is louder), and
 * the middle one is taken. Gives { delay } or { why } when fewer than three agree to 2 ms.
 */
export function delayIn(rec, start) {
	const one = probe(), n = one.length, got = []; let size = 0; for (const v of one) size += v * v;
	for (let p = 0; p < PROBES; p++) {
		const from = start + p * EVERY, fit = new Float64Array(LATEST); let most = 0, sum = 0;
		for (let lag = 0; lag < LATEST; lag++) { let a = 0, e = 0; const at = from + lag; if (at < 0 || at + n > rec.length) continue; for (let i = 0; i < n; i++) { const v = rec[at + i]; a += v * one[i]; e += v * v; } const f = e > 1e-12 ? Math.abs(a) / Math.sqrt(e * size) * Math.min(1, Math.sqrt(e / n) / 1e-4) * Math.sqrt(e) : 0; fit[lag] = f; sum += f; if (f > most) most = f; }
		if (!(most > 12 * sum / LATEST)) continue; let lag = 0; while (fit[lag] < .5 * most) lag++; for (let i = lag, z = Math.min(LATEST, lag + 48); i < z; i++) if (fit[i] > fit[lag]) lag = i; got.push(lag);
	}
	got.sort((a, b) => a - b); const mid = got[got.length >> 1], near = got.filter((v) => Math.abs(v - mid) <= 96); if (near.length < 3) return { why: got.length ? "The test sounds came back at different times. Try again where it is quieter." : "The test sounds were not heard. Hold the microphone to the loudspeaker and turn it up a little." };
	return { delay: near[near.length >> 1], heard: near.length };
}

/** The parts a recorder gave, { frame, n, channels }, in one piece: { first: its first frame, channels }. Where nothing came there is silence. null without parts. */
export function wholeOf(parts, count) {
	if (!parts.length) return null; const first = parts[0].frame, last = parts.at(-1), channels = Array.from({ length: count }, () => new Float32Array(last.frame + last.n - first)); for (const p of parts) channels.forEach((c, i) => c.set(p.channels[i] ?? p.channels[0], p.frame - first)); return { first, channels };
}

const middle = (l) => { const a = [...l].sort((x, y) => x - y); return a[a.length >> 1]; };
/**
 * Which part of a recording is which take. `marks`: taken now and then while it played, { frame: of the recording's clock that is heard at that moment, sample: of the animation that is heard at the same moment, pass: how often it went round,
 * stepped: the sample is only known to a picture (an animation without sound) }. `delay`: how late the microphone is. `first`: the recording's first frame. `loop`: { from, length } or null. `keep`: [in, out] when only a part is wanted. `start`: where
 * playing began, as the first mark comes a moment later.
 * One take for each pass, at least 0.05 s long: [{ at: sample in the animation, from: sample in the recording, length, pass }].
 */
export function takesOf(marks, { delay, first, frames, loop = null, keep = null, start = null }) {
	const passes = new Map(); for (const m of marks) { if (!passes.has(m.pass)) passes.set(m.pass, []); passes.get(m.pass).push(m); } const list = [...passes].sort((a, b) => a[0] - b[0]), out = [];
	for (const [i, [pass, l]] of list.entries()) {
		// a picture can only be shown late, never early: of stepped marks the one that was least late is right
		const off = Math.round(l.some((m) => m.stepped) ? l.reduce((v, m) => Math.min(v, m.frame - m.sample), Infinity) : middle(l.map((m) => m.frame - m.sample))) + delay - first;
		let a = i > 0 && loop ? loop.from : start !== null && start <= l[0].sample && l[0].sample - start < RATE ? start : l[0].sample, z = i + 1 < list.length && loop ? loop.from + loop.length : l.at(-1).sample; if (keep) { a = Math.max(a, keep[0]); z = Math.min(z, keep[1]); } a = Math.round(Math.max(a, -off)); z = Math.round(Math.min(z, frames - off)); if (z - a >= LEAST) out.push({ at: a, from: a + off, length: z - a, pass });
	}
	return out;
}
/** A piece of a recording as a sound of its own, its ends soft (3 ms), so that nothing clicks. */
export function pieceOf(channels, from, length) { const soft = Math.min(144, length >> 1); return channels.map((c) => { const out = c.slice(from, from + length); for (let i = 0; i < soft; i++) { const g = (i + .5) / soft; out[i] *= g; out[length - 1 - i] *= g; } return out; }); }
/**
 * Where a take begins and ends without the silence around it: [from, to]. The room's own noise is measured (the quiet tenth of all 5 ms pieces); what is 12 dB above it, and no more than 50 dB below the loudest, counts. 10 ms before and 150 ms
 * after it stay. All of it when nothing stands out.
 */
export function soundIn(channels) {
	const n = channels[0].length, STEP = 240, parts = Math.ceil(n / STEP), loud = new Float64Array(parts); for (const c of channels) for (let i = 0; i < n; i++) { const v = Math.abs(c[i]), b = Math.floor(i / STEP); if (v > loud[b]) loud[b] = v; }
	const order = [...loud].sort((a, b) => a - b), floor = order[Math.floor(parts / 10)], top = order[parts - 1], gate = Math.max(floor * 4, top * 10 ** (-50 / 20), 1e-4); let a = 0, z = parts - 1; while (a < parts && loud[a] < gate) a++; if (a === parts) return [0, n]; while (loud[z] < gate) z--;
	return [Math.max(0, a * STEP - 480), Math.min(n, (z + 1) * STEP + 7200)];
}

/** Seconds an output's clock may show before it counts as running. */
const BEGUN = .1;
/**
 * Waits for the first sound of a microphone. Gives a function `look(now, clock, came)`: the time in ms, the output's own clock in seconds, how many samples came. It says null (go on waiting) or what it came to:
 * "here": something came, whatever the clocks say. "still": the output's clock has not begun within `patience` ms; "stopped": it ran, and then stood still for as long. "silent": it ran for `patience` ms and nothing came.
 */
export function waitFor(patience) {
	let first = null, last = 0, moved = 0;
	return (now, clock, came) => {
		if (came > 0) return "here"; if (first === null) { first = last = clock; moved = now; } if (clock > last) { last = clock; moved = now; }
		if ((last - first) * 1000 >= patience) return "silent"; return now - moved < patience ? null : last < BEGUN ? "still" : "stopped";
	};
}
