// Measures something as a whole: the mix or a part of it, one track, one clip, or a sound file. Mixed by the same engine that plays and exports. Goes in steps, so that a worker (sound-worker.js) or the main program can look up in between.
import { createMixer } from "../sound-engine.mjs";
import { RATE, make, patternOf } from "../sound.mjs";
import { listening, planBounce } from "./bounce.mjs";
import { CEILING, Meter } from "./loudness.mjs";
import { Whole } from "./spectrum.mjs";

const STEP = 16384, TAIL = 10 * RATE, HUSH = RATE / 2, QUIET = 10 ** (-90 / 20);
const plain = (master) => ({ ...master, volume: 0, fx: [], lines: {}, mods: [], limiter: false });
/** Which sounds a clip uses. */
export function filesOf(sound, c) { const p = patternOf(sound, c); return new Set(p ? p.rows.map((r) => r.file) : [c.file]); }
/** The clips whose sounds are needed to measure these: all of the document when one of them listens to another track. */
export const neededFor = (sound, clips) => clips.some(listening) ? sound.clips : clips;
/** One clip with its own volume and effects, before its track does anything to it, also when it is muted: a sound of its own that begins at 0. One that listens to another track stays at its place, and what it listens to plays along unheard. */
export function clipAlone(sound, c, fps) { if (listening(c)) return planBounce(sound, fps, { clips: [c.id], through: "clip" }).sound; const used = filesOf(sound, c); return { files: sound.files.filter((f) => used.has(f.id)), patterns: sound.patterns.filter((p) => p.id === c.pattern), tracks: [make("track", { id: "alone", name: "Alone", kind: "sound" })], clips: [{ ...c, at: 0, track: "alone", mute: false }], master: plain(sound.master) }; }
/** The sound for one track or bus by itself: as it arrives at the master. */
export const trackAlone = (sound) => ({ ...sound, master: plain(sound.master) });

/** What there is to do: { what: "mix", sound, fps, from, to, track } (track null: all), { what: "clip", sound, fps, id } or { what: "file", id }. Gives the sound and the part, or null when the clip is gone. */
function planOf(job) {
	if (job.what === "clip") { const c = job.sound.clips.find((x) => x.id === job.id); if (!c) return null; const sound = clipAlone(job.sound, c, job.fps), { at } = sound.clips.find((x) => x.id === c.id); return { sound, only: null, from: at, to: at + Math.ceil(c.length), tail: true }; }
	return { sound: job.track ? trackAlone(job.sound) : job.sound, only: job.track ? { track: job.track } : null, from: Math.round(job.from), to: Math.round(job.to), tail: false };
}
/** Measures one thing step by step: each step gives how much is done, 0 to 1; the last one returns { loud, spec } or null. `audio(fileId)` as for the mixer. What rings on after a clip counts, for 10 s at most. */
export function* steps(job, audio) {
	const meter = new Meter(), whole = new Whole(), add = (L, R) => { meter.run(L, R); whole.run(L, R); }, done = () => ({ loud: meter.end(), spec: whole.end() });
	if (job.what === "file") { const a = audio(job.id); if (!a) return null; const [l, r] = a.channels; for (let i = 0; i < a.frames; i += STEP) { add(l.subarray(i, i + STEP), r ? r.subarray(i, i + STEP) : null); yield Math.min(1, (i + STEP) / a.frames); } return done(); }
	const p = planOf(job); if (!p || p.to <= p.from) return null; const m = createMixer({ sound: p.sound, fps: job.fps, audio, only: p.only, until: p.to }), long = p.to - p.from; m.seek(p.from);
	for (let i = 0; i < long;) { const n = Math.min(STEP, long - i), r = m.render(n); add(r.left, r.right); i += n; yield i / long; }
	let held = [], still = 0; for (let i = 0; p.tail && i < TAIL && still < HUSH; i += STEP) { const r = m.render(STEP); let last = STEP; while (last > 0 && Math.abs(r.left[last - 1]) < QUIET && Math.abs(r.right[last - 1]) < QUIET) last--; const L = r.left.slice(), R = r.right.slice(); if (last) { for (const h of held) add(...h); held = []; add(L.subarray(0, last), R.subarray(0, last)); if (last < STEP) held.push([L.subarray(last), R.subarray(last)]); still = STEP - last; } else { held.push([L, R]); still += STEP; } yield 1; }
	return done();
}
/**
 * What brings a mix whose peak is too high under CEILING: { on, same, ceiling }, `on` whether the limiter is on already, `same` that its ceiling can stay; null when the peak is fine. `hear(master)` measures the same part with that master and gives its loud.
 * The limiter holds samples and not what goes on between them, so how low its ceiling has to be is found by measuring: a number is only given when the peak was right with exactly that one. ceiling null: none helps, or (`late`) it would take longer than `most` ms.
 */
export async function helpFor(master, loud, hear, most = 40000) {
	if (loud.peak === null || !loud.cut && loud.truePeak <= CEILING + .05) return null; const on = master.limiter, lower = (top, peak) => Math.floor(Math.round((top - Math.max(.1, peak - CEILING)) * 1000) / 100) / 10, began = performance.now(); let top = on ? lower(master.ceiling, loud.truePeak) : master.ceiling;
	for (let last = began; top >= -24; ) { const r = await hear({ ...master, limiter: true, ceiling: top }), now = performance.now(); if (r.truePeak <= CEILING && !r.cut) return { on, same: top === master.ceiling, ceiling: top }; if (now - began + (now - last) > most) return { on, same: false, ceiling: null, late: true }; last = now; top = lower(top, r.truePeak); }
	return { on, same: false, ceiling: null };
}
/** The same in one go. */
export function measured(job, audio) { const s = steps(job, audio); for (;;) { const { value, done } = s.next(); if (done) return value; } }
/** The same with a pause now and then, for a program that has other things to do. */
export async function measuredSlowly(job, audio, pause) { const s = steps(job, audio); let t = performance.now(); for (;;) { const { value, done } = s.next(); if (done) return value; if (performance.now() - t > 12) { await pause(); t = performance.now(); } } }
