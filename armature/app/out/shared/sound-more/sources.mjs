// Which sounds a made sound was made of (docs/180-files.md). Who takes sounds out of a document keeps these, or the made sound can't be made again.
const SHA = /^[0-9a-f]{64}$/, list = (v) => Array.isArray(v) ? v : [];
/** Where each maker writes them in its recipe. A maker that isn't named here writes `data.sources`: [{ sha, … }] or [sha]. */
const ASK = {
	/** The sound it began with, and those that pasted parts come from; a part has steps of its own, with parts of their own. */
	wave: (d) => { const out = [d.source], open = [d]; while (open.length) for (const s of list(open.pop().steps)) if (s?.part) { out.push(s.part); open.push(s.part); } return out; },
	spectrum: (d) => [d.from]
};
/** Their fingerprints, each once. The recipe comes from anyone's file: what is no fingerprint is left out. */
export function sourcesOf(made) {
	const d = made?.data; if (d === null || typeof d !== "object") return []; const ask = Object.hasOwn(ASK, made.by) ? ASK[made.by] : (x) => list(x.sources);
	return [...new Set(ask(d).map((s) => typeof s === "string" ? s : s?.sha).filter((s) => typeof s === "string" && SHA.test(s)))];
}
/** `used`: ids of sounds that stay. With them stay their sources, and the sources of those. */
export function withSources(files, used) {
	const by = new Map(files.map((f) => [f.sha, f])), at = new Map(files.map((f) => [f.id, f])), all = new Set(used), open = [...all]; while (open.length) for (const sha of sourcesOf(at.get(open.pop())?.made)) { const f = by.get(sha); if (f && !all.has(f.id)) { all.add(f.id); open.push(f.id); } } return all;
}
/** Whether another sound of the document was made of this one. */
export const isSource = (files, file) => files.some((f) => f !== file && f.sha !== file.sha && sourcesOf(f.made).includes(file.sha));
