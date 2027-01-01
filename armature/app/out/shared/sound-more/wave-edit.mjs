// The wave editor's edits of a document (docs/180-wave.md): slicing a clip at places of its sound, and a clip that loops. Pure, built with the kit of sound-edit.mjs; what a sound itself becomes is worked out in wave.mjs.
import { LIMITS, endOf, rateOf, whenAt } from "../sound.mjs";
import { kit, cut } from "../sound-edit.mjs";
import { evenly } from "./wave-find.mjs";

const { edit, no, whole, desk, chosen, names, both } = kit, WAVE = "A pattern has no waveform of its own. Break it into clips first.";
const own = (k, id, alone) => { const c = chosen(k, id, alone).lead; return c.file === null ? no(WAVE) : c; };
/** Cuts a clip at places of its sound (samples in the sound, not on the timeline). What is heard stays as it is. */
export const sliceClip = edit((doc, id, places, { alone } = {}) => {
	const k = desk(doc), c = own(k, id, alone); if (!Array.isArray(places) || !places.length || places.length > LIMITS.hits) no(`Give 1 to ${LIMITS.hits} places to cut at.`);
	const at = [...new Set(places.map((p) => c.at + Math.round(whenAt(c, whole(p, 0, LIMITS.frames, "A place")))))].filter((p) => p > c.at && p < endOf(c)); if (!at.length) no("None of these places lies inside the clip."); return cut(doc, c.id, at, { alone });
});
/** Cuts a clip into parts that are all as long. */
export const sliceEven = edit((doc, id, parts, { alone } = {}) => { const k = desk(doc), c = own(k, id, alone), n = whole(parts, 2, 1000, "The number of parts"); if (c.length < n) no("The clip is too short for that many parts."); return cut(doc, c.id, evenly(c.at, endOf(c), n), { alone }); });
/**
 * The clip goes on by repeating from..to of its sound (places in the sound) until `until` on the timeline, or `times` more times. Each repeat begins `fade` samples early and crosses over with the one before; all of them are one group.
 * `alike`: both ends sound nearly the same, so they cross in a straight line (else at an even loudness).
 */
export const loopClip = edit((doc, id, { from, to, fade = 480, until, times, alike = false } = {}) => {
	const k = desk(doc), c = own(k, id, true), f = k.file(c.file), r = rateOf(c); if (c.reverse) no("A clip that plays backwards can't be looped here. Reverse the sound itself in the wave editor."); if ((until === undefined) === (times === undefined)) no("Say either until when it goes on, or how many times."); if (c.lines && Object.keys(c.lines).length) no("The clip has lines of its own. Loop it first, then draw them.");
	const s = whole(from ?? c.from, 0, f.frames, "The start"), e = whole(to ?? c.from + c.length * r, 0, f.frames, "The end"), period = Math.round((e - s) / r); if (e - s < 480 || period < 480) no("A loop needs at least 10 ms."); if (e <= c.from || s < 0) no("The loop lies before what the clip plays.");
	const F = Math.min(whole(fade, 0, LIMITS.samples, "The crossing") * r, s, (e - s) / 2), over = Math.floor(F / r), first = Math.round(whenAt(c, e)), curve = alike ? "line" : "power"; if (first <= over) no("The loop ends before the clip begins.");
	const stop = until === undefined ? c.at + first + period * whole(times, 1, LIMITS.clips, "The number of times") : whole(until, 0, LIMITS.samples, "The time"); if (stop <= c.at + first) no("The clip is that long without looping."); if (stop > LIMITS.samples) no("That would go past the longest a document can be, two hours.");
	const many = Math.ceil((stop - c.at - first) / period); if (k.s.clips.length + many > LIMITS.clips) no(`A document holds ${LIMITS.clips} clips at most.`); const next = k.clip, group = c.group ?? names(k.s.clips, "g", "group")(), made = [];
	for (let i = 0; i < many; i++) {
		const at = c.at + first + i * period - over, start = s - over * r, length = Math.min(period + over, stop - at, Math.floor((f.frames - start) / r)), last = i === many - 1; if (length < 1) break;
		made.push({ ...c, id: next(), group, hit: null, at, from: start, length, fadeIn: Math.min(over, length), fadeInCurve: curve, fadeOut: last ? Math.min(c.fadeOut, Math.max(0, length - over)) : over, fadeOutCurve: last ? c.fadeOutCurve : curve });
	}
	const head = { ...c, group, length: first, fadeIn: Math.min(c.fadeIn, first - over), fadeOut: Math.min(over, first), fadeOutCurve: curve }; return k.done({ clips: [...k.s.clips.map((x) => x === c ? head : x), ...made] }, [c.id, ...made.map((x) => x.id)], over < fade && over < 48 ? both("There is nothing before the loop's start to cross over with, so its repeats are joined hard.") : undefined);
});
