// Edits for sounds of grains (docs/180-grains.md), pure, built with the kit of sound-edit.mjs. Adding a made sound and changing one is hub.made; here is only what that doesn't do.
import { kit } from "../sound-edit.mjs";
const { edit, no, put, each, desk } = kit;

/** One clip plays another sound of the document from its start on, whole, at its own pace: its place, track, loudness, side and effects stay. Its other clips and the old sound stay as they were. */
export const putInPlace = edit((doc, id, file) => {
	const k = desk(doc), f = k.file(file), c = k.s.clips.find((x) => x.id === id); if (!c) no("That clip is not there any more."); if (c.file === null) no("A clip of a pattern can't be replaced by a sound."); if (k.locked.has(c.track)) no("That clip is on a locked track.");
	const all = c.fadeIn + c.fadeOut, n = Math.min(1, f.frames / Math.max(1, all)), now = put(c, { file: f.id, from: 0, length: f.frames, speed: 1, pitch: 0, keepPitch: false, reverse: false, hit: null, vary: null, name: "", side: f.channels === 1 ? "both" : c.side, fadeIn: Math.floor(c.fadeIn * n), fadeOut: Math.floor(c.fadeOut * n) });
	return k.done({ clips: each(k.s.clips, (x) => x === c ? now : x) }, [id]);
});
/** Where a sound made of these files comes from: what has to be credited of any of them. null when nothing is known. */
export function creditOf(files) {
	const l = files.map((f) => f.source).filter(Boolean); if (l.length < 2) return l[0] ?? null; const all = (key, most) => [...new Set(l.map((s) => s[key]).filter(Boolean))].join("; ").slice(0, most);
	return { place: all("place", 200), title: all("title", 500), author: all("author", 500), license: all("license", 500), credit: all("credit", 2000), url: all("url", 2000) };
}
