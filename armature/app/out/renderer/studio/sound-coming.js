// Sounds on their way into the document: what a drag carries, what it will become, and putting it down. The Sound view (sound-view.js) and the strip under the keyframes (sound-lane.js) both ask here, and the preview is
// made by the very edit that the drop makes (`placeAll`), so what is shown and what comes are the same.
import { RATE, soundOf } from "../../shared/sound.mjs";
import * as edits from "../../shared/sound-edit.mjs";
import { takeSounds } from "./dropped.js";
import { DRAG, fetchFar } from "./sound-library.js";

const PENDING = "0".repeat(64), LOADING = Object.freeze({ state: "loading", why: "" }), many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Said of what is no sound by its kind: until it is let go, a folder looks like any file the browser doesn't know. */
const maybeFolder = (n) => `If ${n === 1 ? "this is a folder, its" : "these are folders, their"} sounds go into the library`;

/**
 * Sounds go into a document one after another, the hit of the first on `at` (its start with `hit: false`). `parts`: { record } of a sound that comes new, or { file } of one that is there. `track`: null for the first with room, or `fresh`: a new one.
 * Gives { doc, ids: the clips, files, track, note }.
 */
export function placeAll(doc, parts, { track = null, at, hit = true, fresh = false, mode = "layer", place = true }) {
	const run = (to, anew) => placed(doc, parts, { track: to, at, hit, fresh: anew, mode, place }), first = run(track, fresh); if (!place || track || fresh || first.ids.length < 2) return first;
	// several without a track of their own choice: all on one that is empty where they come, so none covers what is there
	const mine = new Set(first.ids), all = soundOf(first.doc).clips.filter((c) => mine.has(c.id)), from = Math.min(...all.map((c) => c.at)), to = Math.max(...all.map((c) => c.at + c.length)), s = soundOf(doc), clear = (t) => !s.clips.some((c) => c.track === t && c.at < to && c.at + c.length > from);
	if (clear(first.track)) return first; const other = s.tracks.find((t) => t.kind === "sound" && !t.lock && clear(t.id)); return run(other?.id ?? null, !other);
}
function placed(doc, parts, { track, at, hit, fresh, mode, place }) {
	let d = doc, t = track, x = at; const ids = [], files = [], notes = [], said = (r) => { if (r.note) notes.push(r.note); return r; };
	for (const p of parts) { if (p.record) { const r = said(edits.addFile(d, p.record)); d = r.doc; files.push(r.file); } else files.push(p.file); }
	if (place && fresh && files.length) { const r = said(edits.addTrack(d, {})); d = r.doc; t = r.track; }
	if (place) for (const file of files) {
		const r = said(edits.addClip(d, { file, track: t, at: x, atHit: hit && ids.length === 0, mode })); d = r.doc; const c = r.ids && soundOf(d).clips.find((k) => k.id === r.ids[0]); if (!c) continue;
		ids.push(...r.ids); t = c.track; x = c.at + c.length;
	}
	return { doc: d, ids, files, track: t, note: notes[0] };
}

export function createComing(hub) {
	const fileOf = (id) => hub.sound().files.find((f) => f.id === id) ?? null, overlap = () => hub.prefs.overlap === "overwrite" ? "overwrite" : "layer";
	/**
	 * What a drag carries: { from: "file", id } of this document, { from: "foley" or "folder", … } of the library, or { from: "files", count, sounds } from Explorer: until files are let go, Windows and the browser tell only how many there are and of what kind,
	 * not their names, and nothing of them can be read. Null when it is nothing for a timeline.
	 */
	const look = (data) => {
		if (!data) return null; if (data.types.includes(DRAG)) { const d = hub.dragging; return d && (d.from !== "file" || fileOf(d.id)) ? d : { from: "files", count: 1, sounds: 1 }; }
		if (!data.types.includes("Files")) return null; const items = [...data.items ?? []].filter((i) => i.kind === "file"); return { from: "files", count: items.length, sounds: items.filter((i) => i.type.startsWith("audio/")).length };
	};
	let had = null;
	/** What it will become when it is let go there: { sound, clips, track, fresh, audioFor }: the real clips in the real document; or, when nobody can know its length yet, { open: true, at, track, text }. `to`: { track, fresh, at, ctrl }. */
	const trial = (what, to) => {
		if (what.from === "files") return { open: true, at: to.at, track: to.track, fresh: to.fresh, text: what.sounds === 0 ? maybeFolder(what.count) : `${many(what.count, what.sounds === what.count ? "sound" : "file")}${what.count > 1 ? ", one after another" : ""}  ·  length shows after the drop` };
		const doc = hub.doc(), key = [what.from, what.id, what.audio ? 1 : 0, to.track, to.fresh, to.at, to.ctrl, hub.prefs.overlap].join("|"); if (had?.doc === doc && had.key === key) return had.out;
		const a = what.audio, sha = what.sha ?? PENDING, parts = what.from === "file" ? [{ file: what.id }] : [{ record: { sha, name: what.name, ext: "wav", frames: a?.frames ?? Math.max(1, Math.round((what.seconds > 0 ? what.seconds : 1) * RATE)), channels: a?.channels.length ?? 1, hits: a?.hits ?? [] } }];
		const r = placeAll(doc, parts, { ...to, mode: what.from === "file" ? to.ctrl ? "insert" : hub.prefs.overlap : overlap() }), sound = soundOf(r.doc), mine = new Set(r.ids);
		const out = { sound, clips: sound.clips.filter((c) => mine.has(c.id)), track: r.track, fresh: !hub.sound().tracks.some((t) => t.id === r.track), audioFor: (f) => f.sha === PENDING ? LOADING : f.sha === what.sha && a ? a : hub.audioFor(f) };
		had = { doc, key, out }; return out;
	};
	/** Puts down what a drop brings. Everything of the event is asked for at once: after it, it is gone. */
	const put = async (data, to) => {
		const o = { track: to.track, fresh: to.fresh, at: to.at, hit: true };
		try {
			if (!data.types.includes(DRAG)) return void await hub.importFiles(await takeSounds(data), o); const what = JSON.parse(data.getData(DRAG));
			if (what.from === "foley" || what.from === "folder") await hub.importFiles(await fetchFar(what), o);
			else if (what.from === "file" && fileOf(what.id)) hub.edit((d) => placeAll(d, [{ file: what.id }], { ...o, mode: to.ctrl ? "insert" : hub.prefs.overlap }), "place sound");
		} catch (e) { hub.notice(`The sound could not be put in: ${e.message}`); }
	};
	/** After the drop, while files are read that nobody could look into before. */
	const reading = (what, to) => what.from !== "files" ? null : { ...trial(what, to), text: `Reading ${what.count === 1 ? "the sound" : many(what.count, "sound")}…` };
	/** Why nothing can be put on a track; null when it can. */
	const shut = (track) => !track ? null : track.lock ? "This track is locked" : track.kind !== "sound" ? "A bus holds no clips" : null;
	/** What to say of a drag that may be a folder; null for sounds and for what the library drags. */
	const folderHint = (data) => { const what = look(data); return what?.from === "files" && what.count > 0 && what.sounds === 0 && [...data.items].some((i) => i.kind === "file" && i.type === "") ? maybeFolder(what.count) : null; };
	return { look, trial, put, reading, shut, folderHint };
}
