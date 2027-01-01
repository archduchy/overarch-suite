// The main process's part of dropping files on the window. The preload script asks Windows where a dropped file lies and hands that here; the page itself never
// sees or names a path, it goes by numbers. What a file is allowed to be is decided here first (a real file of a kind Armature knows), and then it goes through
// the very code of Open… and Import…. Between the look and the reading the file must stay the same one.
const fs = require("node:fs"), path = require("node:path");
const { Refused } = require("../shared/glb.mjs"), { family, numberOf, SERIES } = require("../shared/series.mjs");

const KIND = { ".r6anim": "doc", ".r6scene": "doc", ".r6draw": "doc", ".glb": "model", ".gltf": "model", ".obj": "model", ".fbx": "model", ".blend": "model", ".png": "picture", ".jpg": "picture", ".jpeg": "picture", ".webp": "picture", ".wav": "sound", ".mp3": "sound", ".ogg": "sound", ".flac": "sound", ".m4a": "sound", ".aac": "sound", ".opus": "sound", ".r6fx": "preset", ".rbxm": "roblox", ".rbxmx": "roblox" };
const BESIDE = new Set([".mtl", ".bin"]), DOCS = 40, WAIT = 4000; // files that only belong to a model; documents at a time; ms for a drive to answer
const TAKES = "Armature takes animations (.r6anim), scenes (.r6scene), 2D projects (.r6draw), 3D models (.glb, .gltf, .obj, .fbx, .blend), pictures (.png, .jpg, .webp), sounds (.wav, .mp3, .ogg, .flac, .m4a, .aac, .opus), Roblox model files with animations (.rbxm, .rbxmx) and effect presets (.r6fx).";
const allowed = (e) => e.code === "EACCES" || e.code === "EPERM" ? "Windows does not allow it" : e.message;
/** `work`, or an error with the code SLOW after so many ms: a network drive that doesn't answer holds nothing up. */
function within(work, ms) { let t; return Promise.race([work, new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error("no answer"), { code: "SLOW" })), ms); })]).finally(() => clearTimeout(t)); }
/** \\\\server\\share or C:\\, whatever answers for all files on it. */
const rootOf = (p) => path.parse(path.resolve(p)).root.toLowerCase();
/** Drives that were asked and haven't answered yet: each keeps one of the program's few threads for files busy until Windows gives up, so none is asked twice meanwhile. */
const hung = new Set(), silent = (root) => `${root} doesn't answer.`;
const wait = async (root, work, ms) => { try { return await within(work, ms); } catch (e) { if (e.code === "SLOW") { hung.add(root); const over = () => hung.delete(root); work.then(over, over); } throw e; } };
/** Whether the file that is open now is the one that was looked at. */
const same = (a, b) => a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeNs === b.mtimeNs;
const CHANGED = "It was changed while it was being read. Drop it again.";

/** What a path leads to: { stat }, or { why } in one sentence (`gone`: nothing is there; `slow`: its drive doesn't answer). A link is refused, unless `links`. */
async function lookAt(p, links = false) {
	if (typeof p !== "string" || p === "") return { why: "It is not a file on this PC. Save it first, then drop it from its folder." };
	if (p.length > 4000 || !path.isAbsolute(p) || /^[\\/]{2}[?.][\\/]/.test(p) || p.includes("\0") || p.slice(2).includes(":")) return { why: "It is not an ordinary file." };
	const root = rootOf(p); if (hung.has(root)) return { why: silent(root), slow: true };
	try {
		const s = await wait(root, (links ? fs.promises.stat : fs.promises.lstat)(p, { bigint: true }), WAIT);
		if (s.isSymbolicLink()) { const to = await wait(root, fs.promises.stat(p), WAIT); return { why: to.isDirectory() ? "It is a link to a folder. Links are not followed: drop the folder itself." : "It is a link to another place. Drop the file itself." }; }
		if (s.isDirectory()) return { why: "It is a folder. Drop the files in it instead." };
		return s.isFile() ? { stat: s } : { why: "It is not an ordinary file." };
	} catch (e) {
		if (e.code === "SLOW") return { why: silent(root), slow: true };
		return { why: e.code === "ENOENT" ? "It is no longer there." : `It could not be read: ${allowed(e)}.`, gone: e.code === "ENOENT" };
	}
}
/**
* Looks at several files so that a drive that doesn't answer holds up nothing else: one after the other on each drive, two drives at a time, and after two that don't
* answer no further one is asked. A promise for each path, in the order given.
*/
function lookAtAll(paths, links = false) {
	const by = new Map(), out = paths.map((p) => { let done; const seen = new Promise((r) => { done = r; }); const root = typeof p === "string" && p ? rootOf(p) : ""; if (!by.has(root)) by.set(root, []); by.get(root).push([p, done]); return seen; });
	const near = rootOf(process.execPath), roots = [...by].sort((a, b) => (b[0] === near) - (a[0] === near)); // this program's own drive first
	const work = async () => { for (let r; (r = roots.shift());) for (const [p, done] of r[1]) done(hung.size >= 2 && r[0] !== near && !hung.has(r[0]) ? { why: `${r[0]} was not asked, because other drives don't answer.`, slow: true } : await lookAt(p, links)); };
	void work(); void work(); return out;
}
/** The bytes of a file that was looked at, at most as many as it had then. */
function readSure(p, was, most) {
	const h = fs.openSync(p, "r");
	try {
		const s = fs.fstatSync(h, { bigint: true }); if (!s.isFile() || !same(s, was)) throw new Refused(CHANGED);
		if (s.size > BigInt(most)) throw new Refused(`It is ${Math.round(Number(s.size) / 1048576)} MB, which is too large.`);
		const b = Buffer.allocUnsafe(Number(s.size)); let n = 0; while (n < b.length) { const got = fs.readSync(h, b, n, b.length - n, n); if (!got) throw new Refused(CHANGED); n += got; }
		return b;
	} finally { fs.closeSync(h); }
}
/** The same without holding up the program, for what may lie on a slow drive. */
async function readSlow(p, was, most, ms) {
	let h = null, late = false; const root = rootOf(p); if (hung.has(root)) throw new Refused(silent(root));
	const work = (async () => {
		h = await fs.promises.open(p, "r"); if (late) return h.close();
		try {
			const s = await h.stat({ bigint: true }); if (!s.isFile() || !same(s, was)) throw new Refused(CHANGED);
			if (s.size > BigInt(most)) throw new Refused(`It is ${Math.round(Number(s.size) / 1048576)} MB, which is too large.`);
			const b = Buffer.allocUnsafe(Number(s.size)); let n = 0; while (n < b.length) { const { bytesRead } = await h.read(b, n, b.length - n, n); if (!bytesRead) throw new Refused(CHANGED); n += bytesRead; }
			return b;
		} finally { await h.close(); }
	})();
	try { return await wait(root, work, ms); } catch (e) { late = true; if (e.code === "SLOW") throw new Refused(silent(root)); throw e; }
}
const words = (b) => { const t = b.toString("utf8"); return t.charCodeAt(0) === 65279 ? t.slice(1) : t; };

/** `take`: what the dialogs of Import… do with their files (studio.cjs). `open(path, text)`: what Open… does with a file's text. `most`: bytes of an animation, a scene or a 2D project. */
function registerDropped({ handle, take, open, most, preset }) {
	let batch = null, count = 0;
	const item = (n, i, kind) => { const x = batch?.n === n && Number.isSafeInteger(i) ? batch.items[i] : null; if (!x || x.kind !== kind) throw new Error("Those files are no longer waiting. Drop them again."); return x; };
	const pictures = (n) => { if (batch?.n !== n) throw new Error("Those files are no longer waiting. Drop them again."); return batch.items.filter((x) => x.kind === "picture"); };
	const reader = (list) => { const was = new Map(list.map((x) => [x.file, x.stat])); return (f, size) => { const s = was.get(f); if (!s) throw new Refused(CHANGED); return readSure(f, s, size); }; };
	/** What was dropped, by number: { n, items: [{ name, kind } or { name, why }], series }. */
	handle("drop:look", async (paths) => {
		if (!Array.isArray(paths) || !paths.length) return { n: 0, items: [], series: false };
		if (paths.length > SERIES.count) return { n: 0, items: [{ name: `${paths.length} files`, why: `At most ${SERIES.count} files come in at a time.` }], series: false };
		const n = ++count, items = []; batch = null; let docs = 0; const ends = paths.map((p) => typeof p === "string" ? path.extname(p).toLowerCase() : ""), model = ends.some((e) => KIND[e] === "model");
		for (const [i, p] of paths.entries()) {
			const file = typeof p === "string" ? p : "", name = path.basename(file) || "A file", got = await lookAt(p), kind = KIND[ends[i]];
			if (!got.why && model && BESIDE.has(ends[i])) continue; // it comes in with its model
			const why = got.why ?? (ends[i] === ".lnk" || ends[i] === ".url" ? "It is a shortcut. Drop the file or the folder itself." : !kind ? TAKES : kind === "doc" && ++docs > DOCS ? `At most ${DOCS} files open at a time.` : null);
			items.push(why ? { name, why } : { name, kind, file: path.resolve(file), stat: got.stat });
		}
		if (n !== count) throw new Error("Those files are no longer waiting. Drop them again.");
		batch = { n, items }; const pics = items.filter((x) => x.kind === "picture"), one = pics.length > 1 && pics.every((x) => path.dirname(x.file) === path.dirname(pics[0].file)) && numberOf(pics[0].name) !== null;
		return { n, items: items.map(({ name, kind, why }) => ({ name, kind, why })), series: one && family(pics[0].name, pics.map((x) => x.name)).length === pics.length };
	});
	/** An animation, a scene or a 2D project: as Open… gives it, or { why }. */
	handle("drop:doc", async (n, i) => {
		const x = item(n, i, "doc");
		try { return open(x.file, words(await readSlow(x.file, x.stat, most, 20000))); } catch (e) { return { why: e instanceof Refused ? e.message : e.code === "ENOENT" ? "It is no longer there." : `It could not be read: ${allowed(e)}.` }; }
	});
	/** A preset of effects: it goes to the others. { name } or { why }. */
	handle("drop:preset", async (n, i) => { const x = item(n, i, "preset"); return preset(x.file, x.stat); });
	/** A Roblox model file: the list of its animations, as Import from Roblox… gives it, or { why }. */
	handle("drop:roblox", async (n, i) => { const x = item(n, i, "roblox"); return take.roblox(x.file, x.stat); });
	/** A model: as Import 3D Model… gives it. */
	handle("drop:model", async (n, i) => {
		const x = item(n, i, "model"), now = await lookAt(x.file); if (now.why || !same(now.stat, x.stat)) return { name: x.name, refused: now.why ?? CHANGED };
		return take.model(x.file, reader([x]));
	});
	/** All dropped pictures: as Import Pictures… gives them, or as a series. */
	handle("drop:pictures", async (n) => { const l = pictures(n); return take.pictures(l.map((x) => x.file), reader(l)); });
	/** All dropped sounds: as Import Sounds… gives them. */
	handle("drop:sounds", async (n) => { if (batch?.n !== n) throw new Error("Those files are no longer waiting. Drop them again."); const l = batch.items.filter((x) => x.kind === "sound"); return take.sounds(l.map((x) => x.file), new Map(l.map((x) => [x.file, x.stat]))); });
	handle("drop:series", async (n) => { const l = pictures(n); return l.length ? take.series(path.dirname(l[0].file), l.map((x) => x.name), reader(l)) : null; });
}
module.exports = { registerDropped, lookAt, lookAtAll, readSlow, wait, words, allowed, rootOf };
