// Edits for repaired sounds (docs/180-repair.md), built with the kit of sound-edit.mjs. The original stays in the document beside the repaired sound, so a repair can always be changed or taken back. Pure.
import { kit } from "../sound-edit.mjs";
import { BY } from "./repair.mjs";

const { edit, no, put, each, mapOf, changed, chosen, desk } = kit, count = (n, t) => `${n} ${t}${n === 1 ? "" : "s"}`;
export const isRepaired = (f) => f?.made?.by === BY;
/** The original of a repaired sound when the document still has it, or null. */
export const originalOf = (sound, f) => { const sha = isRepaired(f) ? f.made.data?.from?.sha : null; return sha ? sound.files.find((x) => x.sha === sha) ?? null : null; };
/** Clips go from one sound to another of the same length that differs only in what is heard: nothing moves. `ids` null: all clips and patterns that use it. */
export const swapSound = edit((doc, was, now, ids = null) => {
	const k = desk(doc), a = k.file(was), b = k.file(now); if (a.id === b.id) return { doc, ids: undefined, clips: [] }; if (a.frames !== b.frames || a.channels !== b.channels) no("The two sounds are not equally long, so they can't take each other's place."); const only = ids && new Set(ids), list = k.s.clips.filter((c) => c.file === a.id && (!only || only.has(c.id)));
	if (only && !list.length) no("That clip is not there any more."); if (only && list.some((c) => k.locked.has(c.track))) no("The clip is on a locked track."); const patterns = only ? k.s.patterns : each(k.s.patterns, (p) => { const rows = each(p.rows, (r) => r.file === a.id ? put(r, { file: b.id }) : r); return rows === p.rows ? p : { ...p, rows }; });
	return k.done({ clips: changed(k.s.clips, mapOf(list.map((c) => ({ ...c, file: b.id })))), patterns }, undefined, undefined, { clips: list.map((c) => c.id) });
});
/** Clips with a repaired sound play its original again. */
export const original = edit((doc, ids, { alone } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone), mine = list.filter((c) => isRepaired(k.file(c.file))), back = mine.map((c) => [c, originalOf(k.s, k.file(c.file))]).filter(([c, f]) => f && f.frames === k.file(c.file).frames && f.channels === k.file(c.file).channels);
	if (!mine.length) no("None of these clips has a repaired sound."); if (!back.length) no("The original of this sound is not in the document any more."); const left = mine.length - back.length;
	return k.done({ clips: changed(k.s.clips, mapOf(back.map(([c, f]) => ({ ...c, file: f.id })))) }, back.map(([c]) => c.id), [note, left ? `${count(left, "clip")} stayed: the original is not in the document any more.` : ""].filter(Boolean).join(" ") || undefined);
});
