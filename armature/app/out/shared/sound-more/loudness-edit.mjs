// Makes clips as loud as each other, or brings their peaks to one height, by their volume. Pure: what was measured comes in, the new document goes out (docs/130-contract.md, E).
import { LIMITS, SILENT } from "../sound.mjs";
import { kit } from "../sound-edit.mjs";

const { edit, no, put, clamp, both, desk, chosen, changed, mapOf } = kit, tidy = (v) => Math.round(v * 100) / 100 + 0, finite = (v) => typeof v === "number" && Number.isFinite(v), several = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
/** What they are brought to: a number, "average" of all of them, or "first", the one that was chosen first. */
export function aimOf(levels, to) { if (finite(to)) return to; const l = levels.filter(finite); if (!l.length) no("There is nothing to hear in these clips."); if (to === "first") { if (!finite(levels[0])) no("There is nothing to hear in the clip that was chosen first."); return levels[0]; } if (to === "average") return l.reduce((a, b) => a + b, 0) / l.length; return no("The clips are brought to a number, to their average, or to the first one."); }
/**
 * `levels`: how loud each clip was measured, by its id, null for one with nothing in it. `to`: see aimOf. `peaks`, by id, with `ceiling` in dB: no clip is raised so far that its peak passes that (one that is over it already isn't raised at all).
 * Gives also `to` and `moved`, how many dB each clip was changed by.
 */
export const matchLoudness = edit((doc, ids, { levels, to = "average", peaks = null, ceiling = -1 } = {}) => {
	if (!levels || typeof levels !== "object") no("The clips have to be measured first."); if (finite(to) && (to < -60 || to > 6)) no("The loudness must be from -60 to 6."); if (!finite(ceiling) || ceiling < -60 || ceiling > 6) no("The highest peak must be from -60 to 6.");
	const k = desk(doc), { list, note } = chosen(k, ids, true), aim = aimOf(list.map((c) => levels[c.id]), to), moved = {}, held = []; let silent = 0, short = 0, most = Infinity;
	const made = list.map((c) => {
		const now = levels[c.id]; if (!finite(now) || c.volume <= SILENT) { silent++; return c; } if (peaks && finite(peaks[c.id])) most = Math.min(most, now + Math.max(0, ceiling - peaks[c.id])); let by = aim - now; if (by > 0 && peaks && finite(peaks[c.id]) && peaks[c.id] + by > ceiling + 1e-6) { by = Math.max(0, ceiling - peaks[c.id]); held.push(c.id); }
		const volume = tidy(clamp(c.volume + by, LIMITS.volume)); if (volume !== tidy(c.volume + by)) short++; moved[c.id] = tidy(volume - c.volume); return Math.abs(volume - c.volume) < .005 ? c : put(c, { volume });
	});
	const says = both(note, silent ? `Nothing is heard in ${several(silent, "clip")}: left as ${silent === 1 ? "it is" : "they are"}.` : "", held.length ? `${several(held.length, "clip")} ${held.length === 1 ? "stays quieter than that, because its peak would pass" : "stay quieter than that, because their peaks would pass"} ${ceiling} dB. ${list.length === 1 ? "The loudest it can be" : "The loudest that all of them can be"} is ${Math.floor(most * 10) / 10}.` : "", short ? `${several(short, "clip")} would need more than ${LIMITS.volume[1]} dB and ${short === 1 ? "has" : "have"} that now.` : "");
	return { ...k.done({ clips: changed(k.s.clips, mapOf(made)) }, list.map((c) => c.id), says), to: tidy(aim), moved, held };
});
