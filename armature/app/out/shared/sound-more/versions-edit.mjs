// Versions as clips on the timeline (docs/180-versions.md): one edit, one step to undo. Pure, built like every edit in sound-edit.mjs.
import { LIMITS, RATE, endOf } from "../sound.mjs";
import { kit } from "../sound-edit.mjs";
import { newSet, withLayer, chosenOf, clipsOf, missing, nameOf } from "./versions.mjs";

const { edit, no, desk, names, both } = kit;
/** The versions of a set one after the other behind everything on their tracks, or from `at` (samples) on; `gap` seconds of silence between them. Each is a group of its own. Ids: the first clip of each. */
export const placeVersions = edit((doc, set, { at, gap = .5, name = "Version {n}" } = {}) => {
	const k = desk(doc), all = chosenOf(set), group = names(k.s.clips, "g", "group"); if (!all.length) no("Every version is thrown away. Keep one first."); const gone = missing(k.s, set), stacks = all.map((i) => clipsOf(k.s, set, i)); if (stacks.every((l) => !l.length)) no(gone ?? "There is nothing left of these clips.");
	const lanes = new Set(stacks.flat().map((c) => c.track)); for (const t of lanes) k.lane(t);
	let next = at === undefined ? Math.max(0, ...k.s.clips.filter((c) => lanes.has(c.track)).map(endOf)) + Math.round(gap * RATE) : Math.max(0, Math.round(at)); const made = [], ids = [];
	stacks.forEach((l, n) => {
		if (!l.length) return; const first = Math.min(...l.map((c) => c.at)), by = next - first, mine = l.length > 1 ? group() : null, called = nameOf(name, n + 1, all.length, "Version").slice(0, 200);
		const own = l.map((c) => ({ ...c, id: k.clip(), at: c.at + by, group: mine, link: null, name: called })); made.push(...own); ids.push(own[0].id); next = Math.max(...own.map(endOf)) + Math.round(gap * RATE);
	});
	if (next > LIMITS.samples) no("That would go past the longest a document can be, two hours."); return k.done({ clips: [...k.s.clips, ...made] }, ids, both(gone), { clips: made.map((c) => c.id) });
});
/** For Claude: the versions of these clips at once. o: count, seed, linked, pitch, volume, start (ms), tone (octaves), leave (%), pool (other sounds), at (samples), gap (s), name. */
export const makeVersions = edit((doc, ids, { at, gap, name, pool = [], ...o } = {}) => {
	const k = desk(doc), { list } = kit.chosen(k, ids, false), given = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)), { set, why } = newSet(k.s, list.map((c) => c.id), given); if (why) no(why);
	const own = new Map(list.map((c) => [c.id, c.file])), full = set.layers.reduce((x, l, i) => own.get(l.clip) ? withLayer(x, i, { pool: [...new Set(pool)].filter((f) => f !== own.get(l.clip)) }) : x, set); return placeVersions(doc, full, { at: at ?? undefined, gap: gap ?? undefined, name: name ?? undefined });
});
