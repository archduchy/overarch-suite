// hub.made (docs/180-contract.md): a sound that was made in the app becomes a sound of the document: a WAV file under its fingerprint with the recipe in its record, in one step to undo. From there on it is like an imported one: the
// main program keeps its bytes until the document is saved and puts them beside it, and the copies of unsaved work take them along.
import { wavOf } from "../../../shared/sound-more/made-wav.mjs";
import { addMade, replaceMade } from "../../../shared/sound-more/files-edit.mjs";

export { wavOf };

/** `own()`: the main program's part (window.sounds); `tab()`: the file in front; `addBytes`: takes a sound into memory. */
export function createMade(hub, { own, tab, addBytes }) {
	let line = Promise.resolve();
	const make = async ({ name, channels, by, version, data, source = null }, where, mine) => {
		const fine = () => { if (tab() === mine) return true; hub.notice("The sound was not put in, because another file was opened meanwhile."); return false; };
		try {
			if (!fine()) return null; const bytes = wavOf(channels), f = await own().made(name, bytes), audio = await addBytes(f.id, bytes, f.ext); if (!fine()) { hub.letGo(f.id); return null; }
			const record = { sha: f.id, name: f.name, ext: f.ext, frames: audio.frames, channels: audio.channels.length, hits: audio.hits, source, made: { by, version, data } };
			const done = hub.edit((doc) => where.edit ? where.edit(doc, record) : where.replace ? replaceMade(doc, where.replace, record) : addMade(doc, record, { ...where, at: where.at ?? hub.sample(), mode: hub.prefs.overlap === "overwrite" ? "overwrite" : "layer" }), where.label ?? (where.replace ? "change made sound" : "add made sound"), where.group);
			if (!done.file) { hub.letGo(f.id); return null; } hub.emit("audio", f.id); return { file: done.file, clips: done.clips };
		} catch (e) { await hub.message("This sound was not made", e.message); return null; }
	};
	/** `where.edit(doc, record)`: an edit of the maker's own that puts the sound in (bouncing), instead of a place. One after the other, so two quick changes of the same sound end with the later one.
	 * It goes into the file that is in front at the call, or into `where.tab`, the one a page began its work for; when another is in front by the time it is ready, nowhere. */
	return (what, where = {}) => { const mine = where.tab ?? tab(), p = line.then(() => make(what, where, mine)); line = p; return p; };
}
