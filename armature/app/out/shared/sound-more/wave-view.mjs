// What the wave editor's page works out without drawing (docs/180-wave.md): places on the canvas, times as text, the ruler, where a selection is after a step. A view is { at: the sample at its left edge, px: pixels a sample, w: its width }.
import { RATE } from "../sound.mjs";
import { STEPS, movedBy } from "./wave.mjs";

const { abs, ceil, exp, floor, log10, max, min, round } = Math, clamp = (v, a, b) => min(b, max(a, v));
export const CLOSEST = 40, PENCIL = 2, UNITS = [["sec", "Seconds"], ["frames", "Frames"], ["samples", "Samples"]];
export const xOf = (v, n) => (n - v.at) * v.px, nOf = (v, x) => v.at + x / v.px;
/** The view with everything in it, or a stretch of it. */
export const fitted = (w, from, to) => { const px = min(CLOSEST, max(1, w) / max(1, to - from)); return { w, px, at: from - (w / px - (to - from)) / 2 * (to - from < w / px ? 1 : 0) }; };
/** Never past the ends, never farther out than all of it. */
export function held(v, frames) { const px = clamp(v.px, min(CLOSEST, v.w / max(1, frames)), CLOSEST), wide = v.w / px; return { w: v.w, px, at: wide >= frames ? 0 : clamp(v.at, 0, frames - wide) }; }
export const zoomed = (v, by, x, frames) => { const n = nOf(v, x), px = clamp(v.px * by, v.w / max(1, frames), CLOSEST); return held({ w: v.w, px, at: n - x / px }, frames); };
export const wheelBy = (d) => exp(-d * .002);
/** A place or a length as text in one of the units, and back; null when it isn't one. */
export const timeText = (n, unit, fps) => unit === "samples" ? String(round(n)) : unit === "frames" ? (n * fps / RATE).toFixed(2) : (n / RATE).toFixed(4);
export function timeFrom(text, unit, fps) { const t = text.trim().replace(",", "."); if (!/^(\d+:)?\d*\.?\d+$|^(\d+:)?\d+\.$/.test(t)) return null; const [a, b] = t.includes(":") ? t.split(":") : [0, t], v = Number(a) * 60 + Number(b); return Number.isFinite(v) ? round(unit === "samples" ? v : unit === "frames" ? v * RATE / fps : v * RATE) : null; }
/** The ruler's lines: [{ x, big, text }]. Large ones are at least `room` pixels apart. */
export function ticks(v, unit, fps, room = 64) {
	const one = unit === "samples" ? 1 : unit === "frames" ? RATE / fps : RATE, want = room / v.px / one, ten = 10 ** floor(log10(want)); let big = [1, 2, 5, 10].map((k) => k * ten).find((k) => k >= want * .999); if (unit === "samples") big = max(1, big); const small = big / 5, out = [], dec = unit === "samples" ? 0 : max(0, -floor(log10(big) + 1e-9));
	for (let k = max(0, ceil(v.at / one / small - 1e-9)); ; k++) { const x = xOf(v, k * small * one); if (x > v.w) return out; const on = k % 5 === 0; out.push({ x, big: on, text: on ? (k * small).toFixed(dec) : null }); if (out.length > 4000) return out; }
}
/** The envelope's height: 1 at the top is +12 dB, 0 dB lies in the middle, 0 is silence. */
const TOP = 10 ** (12 / 40);
export const heightOf = (db) => db <= -60 ? 0 : min(1, 10 ** (db / 40) / TOP), dbAt = (h) => { const db = 40 * log10(max(1e-9, h) * TOP); return db <= -50 ? -60 : min(12, round(db * 10) / 10); };
/** What is selected once a step is done: what it put there, what is left of what it changed. */
export function selectionAfter(s, [a, b], before, after) {
	const fit = (p, q) => [clamp(p, 0, after), clamp(max(p, q), 0, after)]; if (s.op === "crop" || s.op === "loop") return [0, after]; if (s.op === "delete") return fit(s.from, s.from); if (s.op === "space") return fit(s.at, s.at + s.length); if (s.op === "paste") return fit(s.from, s.from + (s.part.to - s.part.from) * s.times); if (s.op === "mix") return fit(s.at, s.at + s.part.to - s.part.from);
	if (!STEPS[s.op].moves) return fit(a, b); return fit(movedBy(s, before, a, 1), movedBy(s, before, b, a === b ? 1 : -1));
}
/** Where the animation's keys lie in the edited sound: the clip's hit stays where it is in time, so they lie round its hit. `place(t)`: a moment of the clip as a place in the sound as it was; `was`, `now`: the hit's place then and now. */
export const keysIn = (times, place, was, now, frames) => times.map(({ at, prop }) => ({ at: round(place(at) + now - was), prop })).filter((k) => k.at >= 0 && k.at <= frames);
/** The nearest of some places to one, at most `within` away, else null. */
export function nearest(places, n, within) { let best = null, far = within; for (const p of places) { const d = abs(p - n); if (d <= far) { far = d; best = p; } } return best; }
/** The pencil's way from one sample to another: every sample between, in a straight line, into a Map. */
export function penned(map, a, va, b, vb) { const s = a <= b ? 1 : -1, n = abs(b - a); for (let i = 0; i <= n; i++) map.set(a + s * i, clamp(round((n ? va + (vb - va) * i / n : vb) * 1e5) / 1e5, -1, 1)); return map; }
/** A pencil line as a step: only the points a straight line needs. */
export function penStep(map, side) { const l = [...map].sort((p, q) => p[0] - q[0]), from = l[0][0], points = []; l.forEach(([i, v], k) => { const p = points.at(-1), n = l[k + 1]; if (p && n && abs(p[1] + (n[1] - p[1]) * (i - from - p[0]) / (n[0] - from - p[0]) - v) < 1e-6) return; points.push([i - from, v]); }); return { op: "draw", from, points, side }; }
