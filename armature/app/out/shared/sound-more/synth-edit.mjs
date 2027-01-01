// What the synthesiser changes in a document beside adding its sound (docs/180-synth.md). Pure; undo and autosave come from hub.edit.
import { addTrack, kit } from "../sound-edit.mjs";
import { endOf, hitOf, soundOf } from "../sound.mjs";
import { addMade } from "./files-edit.mjs";
import { trackOf } from "./synth-kinds.mjs";
const { edit, no, put, each, desk } = kit;

/** A clip plays this file instead, whole and as it is. Its hit stays where the old one was; its volume, effects and place among the tracks stay too. */
export const putInPlace = edit((doc, id, file) => {
	const k = desk(doc), f = k.file(file), c = k.s.clips.find((x) => x.id === id); if (!c) no("That clip is not there any more."); if (c.file === null) no("A clip of a pattern can't be replaced by a sound."); if (k.locked.has(c.track)) no("That clip is on a locked track.");
	const fades = c.fadeIn + c.fadeOut, n = Math.min(1, f.frames / Math.max(1, fades)), now = put(c, { file: f.id, from: 0, length: f.frames, speed: 1, pitch: 0, keepPitch: false, reverse: false, hit: null, vary: null, name: "", side: f.channels === 1 ? "both" : c.side, fadeIn: Math.floor(c.fadeIn * n), fadeOut: Math.floor(c.fadeOut * n) }), at = Math.max(0, Math.round(c.at + hitOf(k.s, c) - hitOf(k.s, now)));
	return k.done({ clips: each(k.s.clips, (x) => x === c ? put(now, { at }) : x) }, [id]);
});
/**
 * A new made sound as a clip at `at`, on the track of its kind: where sounds of that category lie already, else one that has their name, else a track without clips, else a new one. Never among others, as a footstep between the whooshes.
 * A track that is locked, or has a clip at that time, is passed over. When there can be no more tracks it goes where any clip would.
 */
export const addToKind = (doc, given, { at, mode = "layer" }) => {
	const s = soundOf(doc), kind = given.made?.data?.kind, name = trackOf(kind), kinds = new Map(s.files.filter((f) => f.made?.by === "synth").map((f) => [f.id, f.made.data?.kind])), on = (t) => s.clips.filter((c) => c.track === t.id), to = at + given.frames;
	const open = s.tracks.filter((t) => t.kind === "sound" && !t.lock && !on(t).some((c) => c.at < to && endOf(c) > at)), home = name === null ? null : open.find((t) => on(t).some((c) => kinds.get(c.file) === kind)) ?? open.find((t) => t.name.replace(/ \d+$/, "") === name) ?? open.find((t) => !on(t).length && /^Sound \d+$/.test(t.name));
	if (home || name === null) return addMade(doc, given, { at, track: home?.id ?? null, mode }); let title = name, n = 1; while (s.tracks.some((t) => t.name === title)) title = `${name} ${++n}`; const t = addTrack(doc, { name: title });
	if (!t.track) return addMade(doc, given, { at, mode }); const r = addMade(t.doc, given, { at, track: t.track, mode }); return r.file ? r : { ...r, doc };
};
