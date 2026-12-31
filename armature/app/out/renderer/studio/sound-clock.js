// The sums between the sound's clock and the picture's frames: one place, tried in plain node (tools/tests/sound-clock.cjs).
import { RATE, frameSample, soundOf } from "../../shared/sound.mjs";

/** Whether a document has anything to play. */
export const hearing = (doc) => doc.sound !== undefined && soundOf(doc).clips.length > 0;

/** One pass of the work area as the app plays it (core/nav playTime): the end frame is played unless the animation loops. `starts(t)`: the frame a play from time t begins at. */
export function passOf(workArea, fps, loop) {
	const first = Math.round(workArea[0] * fps), frames = Math.max(1, Math.round(workArea[1] * fps) - first + (loop ? 0 : 1));
	return { first, frames, from: first * RATE / fps, length: frames * RATE / fps, starts: (t) => { const f = Math.round(t * fps); return f >= first && f < first + frames ? f : first; } };
}

/** The time of the frame that belongs to a sample: a frame stands from its own sample to the next one's. */
export function timeOf(sample, workArea, fps, loop) {
	const { first, frames } = passOf(workArea, fps, loop); let f = Math.floor(sample * fps / RATE + 1e-6); if (frameSample(f + 1, fps) <= sample) f++;
	return Math.min(first + frames - 1, Math.max(first, f)) / fps;
}

/** Whether nothing but the sound changed between two documents. */
export function onlySound(a, b) {
	for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (k !== "sound" && a[k] !== b[k]) return false;
	return true;
}
