// File > Open Recent and File > Open Save…, the main process's part (the page's is renderer/studio/saves.js). What there is to open is found here and goes to the page as names,
// places and times; the page asks for one by its number, never by a path. A file is read by the rules of Open…: a real file of a kind Armature knows, looked at anew
// just before. Nothing here writes, moves or deletes a file; the only thing that is forgotten is the list of recent files.
const fs = require("node:fs"), path = require("node:path");
const { lookAt, readSlow, words, allowed } = require("./dropped.cjs");

/** Folders below the save folder that are looked into, and how many files at most are looked at and shown. */
const LIMIT = { deep: 4, folders: 5000, files: 20000, shown: 3000 };
const KIND = { ".r6anim": "animation", ".r6scene": "scene", ".r6draw": "draw" }, TAKE = / take ([1-9][0-9]{0,8})$/i;
const kindOf = (name) => KIND[path.extname(name).toLowerCase()] ?? null, stem = (name) => name.slice(0, name.length - path.extname(name).length);

/**
* Every file of Armature's in the save folder, newest first: { items: [{ file, name, folder, kind, take, time }], more, unread }. more: how many there are besides, or that the
* search ended early. unread: how many folders and files could not be read. Links and junctions are not followed; `assets` holds models and pictures only.
*/
async function find(root) {
	const found = [], dirs = [["", 0]]; let seen = 0, early = false, unread = 0; const lost = (e, top) => { if (e.code === "ENOENT") return; if (top) throw e; unread++; console.warn("saves:", e.message); };
	for (let d; (d = dirs.shift());) {
		if (++seen > LIMIT.folders) { early = true; break; } const [rel, deep] = d; let list; try { list = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true }); } catch (e) { lost(e, rel === ""); continue; }
		for (const f of list) {
			if (f.isDirectory()) { if (deep >= LIMIT.deep) continue; if (f.name.toLowerCase() !== "assets") dirs.push([path.join(rel, f.name), deep + 1]); }
			else if (f.isFile() && kindOf(f.name)) { if (found.length >= LIMIT.files) { early = true; break; } found.push(path.join(rel, f.name)); }
		}
	}
	const items = []; for (let i = 0; i < found.length; i += 32) items.push(...(await Promise.all(found.slice(i, i + 32).map(async (rel) => {
		let s; try { s = await fs.promises.stat(path.join(root, rel)); } catch (e) { lost(e); return null; } const file = path.basename(rel), folder = path.dirname(rel) === "." ? "" : path.dirname(rel), name = stem(file), m = TAKE.exec(name);
		return { file: path.join(root, rel), name, folder, kind: kindOf(file), take: m && kindOf(file) === "animation" && name.slice(0, m.index).toLowerCase() === path.basename(folder).toLowerCase() ? Number(m[1]) : null, time: s.mtimeMs };
	}))).filter(Boolean));
	items.sort((a, b) => b.time - a.time || (a.file < b.file ? -1 : 1));
	return { items: items.slice(0, LIMIT.shown), more: early ? -1 : Math.max(0, items.length - LIMIT.shown), unread };
}
/** Whether the file really lies in the save folder, whatever became of the folders on the way since the search. */
const within = async (root, file) => { const [a, b] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(file)]), r = path.relative(a, b); return r !== "" && !r.startsWith("..") && !path.isAbsolute(r); };

/** recent(): the recent files that are there, newest first, each { path, seen, used }. forget(): empties that list. open(path, text): what Open… does with a file's text. most: bytes of a file. */
function registerSaves({ handle, root, recent, forget, open, most }) {
	let items = [], turn = 0;
	/** [{ path, name, folder, kind, time, why? }]; why: its drive doesn't answer. */
	handle("saves:recent", async () => (await recent()).map(({ path: p, seen, used }) => {
		const name = path.basename(p), dir = path.dirname(p), rel = path.relative(root(), dir), inside = rel === "" || !rel.startsWith("..") && !path.isAbsolute(rel);
		return { path: p, name: stem(name), kind: kindOf(name), folder: inside ? path.join(path.basename(root()), rel) : dir, time: used ?? (seen.stat ? Number(seen.stat.mtimeMs) : null), ...seen.stat ? {} : { why: seen.why } };
	}));
	handle("saves:forget", async () => { forget(); });
	/** What is in the save folder, each with its number: { turn, folder, items: [{ i, name, folder, kind, take, time }], more, unread }. */
	handle("saves:list", async () => { const t = ++turn, got = await find(root()); if (t === turn) items = got.items; return { turn: t, folder: root(), more: got.more, unread: got.unread, items: got.items.map(({ file, ...x }, i) => ({ i, ...x })) }; });
	/** One of them: as Open… gives it, or { why }. */
	handle("saves:read", async (t, i) => {
		const x = t === turn && Number.isSafeInteger(i) ? items[i] : null; if (!x) throw new Error("That list is out of date. Open it again.");
		const s = await lookAt(x.file); if (s.why) return { why: s.why.replace(/ Drop .*$/, "") };
		try { if (!await within(root(), x.file)) return { why: "It is no longer in the save folder." }; return open(x.file, words(await readSlow(x.file, s.stat, most, 20000))); } catch (e) { return { why: e.code === "ENOENT" ? "It is no longer there." : e.constructor?.name === "Refused" ? e.message.replace(/ Drop .*$/, " Try again.") : `It could not be read: ${allowed(e)}.` }; }
	});
}
module.exports = { registerSaves, find, LIMIT };
