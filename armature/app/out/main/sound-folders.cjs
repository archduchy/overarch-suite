// Folders of sounds in the library of the Sound tab (docs/150-sounds-dragged.md). Only their places are remembered, in sound.json; what is in them is looked up again at each start. Nothing on the disk is ever
// changed, and no link or junction is followed. The page gets names and numbers, and asks for a sound by its number.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { execFile } = require("node:child_process");
const { wait, rootOf, allowed: said } = require("./dropped.cjs");

const MB = 1048576, MOST = { folders: 50, depth: 8, sounds: 5000, together: 8192 * MB, looked: 100000, file: 500 * MB, head: 131072, named: 6 };
const ENDS = new Set([".wav", ".mp3", ".ogg", ".flac", ".m4a", ".aac", ".opus"]), SYSTEM = new Set(["$recycle.bin", "system volume information"]);
const WAIT = 4000, ATTRIBUTES = 20000; // ms for a drive to answer, and for Windows to list what is hidden
const count = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
const named = (list, most) => list.length > most ? `${list.slice(0, most).join(", ")} and ${list.length - most} more` : list.join(", ");

/** The places that `dir` lists with these marks in these folders, `all`: and in all below them; null when Windows didn't tell in time. `job.kill` ends the asking. */
function marked(mark, dirs, all, job) {
	// the places go in as variables, which cmd puts in once and doesn't read again, whatever signs are in the names
	const env = { ...process.env }; dirs.forEach((d, i) => { env[`ARMATURE_FOLDER${i}`] = d; });
	return new Promise((done) => {
		const child = execFile(process.env.ComSpec || "cmd.exe", ["/d", "/u", "/c", `dir /a:${mark} ${all ? "/s " : ""}/b ${dirs.map((_, i) => `"%ARMATURE_FOLDER${i}%"`).join(" ")}`], { env, windowsVerbatimArguments: true, windowsHide: true, encoding: "buffer", timeout: ATTRIBUTES, maxBuffer: 64 * MB }, (e, out) => {
			job.kills.delete(child); done(e && e.code !== 1 ? null : out.toString("utf16le").split("\r\n").filter(Boolean)); // 1: nothing with that mark
		});
		job.kills.add(child);
	});
}
/**
 * The folders under `root` that `dir` may go through by itself (`whole`), and those it is asked about one by one (`single`): it follows links, into other drives or round in a circle, so a folder with a link somewhere below it is never
 * left to it, nor one that wasn't looked through to its end.
 */
async function withoutLinks(root, most) {
	const whole = [], single = []; let looked = 0;
	const clean = async (dir, depth) => {
		let entries; try { entries = await wait(rootOf(root), fs.promises.readdir(dir, { withFileTypes: true }), WAIT); } catch (e) { if (e.code === "SLOW") throw e; return null; } // `scan` says it; and `dir` would look for one that is gone everywhere beside it
		looked += entries.length; const below = entries.filter((e) => e.isDirectory()), ok = []; let all = !entries.some((e) => e.isSymbolicLink());
		if (below.length && (depth >= most.depth || looked > most.looked)) all = false; else for (const e of below) { const sub = path.join(dir, e.name); const is = await clean(sub, depth + 1); if (is) ok.push(sub); else all = false; }
		if (!all) { single.push(dir); whole.push(...ok); } return all;
	};
	if (await clean(root, 0)) whole.push(root); return { whole, single };
}
/** The places under `root` that are hidden or belong to Windows (Node can't read these marks; `dir` can), in lower case; null when Windows didn't tell in time. */
async function hiddenIn(root, job, most) {
	let parts; try { parts = await withoutLinks(root, most); } catch (e) { if (e.code === "SLOW") return null; throw e; }
	const asks = [], LINE = 7000, MANY = 6; // a line of cmd holds 8191 signs
	for (let i = 0; i < parts.whole.length;) { const some = []; let n = 0; do { n += parts.whole[i].length + 3; some.push(parts.whole[i++]); } while (i < parts.whole.length && n + parts.whole[i].length < LINE); for (const mark of ["h", "s"]) asks.push(() => marked(mark, some, true, job)); }
	for (const dir of parts.single) for (const mark of ["h", "s"]) asks.push(async () => (await marked(mark, [dir], false, job))?.map((name) => path.join(dir, name)) ?? null);
	const found = new Set(); let untold = false; const worker = async () => { for (let ask; !job.cancelled && !untold && (ask = asks.shift());) { const list = await ask(); if (list) for (const p of list) found.add(p.toLowerCase()); else untold = true; } };
	await Promise.all(Array.from({ length: MANY }, worker)); return untold ? null : found;
}

/** What kind of sound a file is, by its first piece (after an ID3 tag, by the piece behind the tag); null when it is none. */
async function kindAt(file, kindOf, size) {
	const h = await fs.promises.open(file, "r");
	try {
		const piece = async (from) => { const b = Buffer.alloc(Math.min(size - from, MOST.head)), { bytesRead } = await h.read(b, 0, b.length, from); return b.subarray(0, bytesRead); };
		const head = await piece(0);
		if (head.length >= 10 && head.toString("latin1", 0, 3) === "ID3") {
			const after = 10 + ((head[6] & 127) << 21 | (head[7] & 127) << 14 | (head[8] & 127) << 7 | head[9] & 127) + (head[5] & 16 ? 10 : 0);
			if (after + 16 > head.length) return after < size ? kindOf(await piece(after)) : null;
		}
		return kindOf(head);
	} finally { await h.close(); }
}
const print = (file) => new Promise((done, fail) => { const hash = crypto.createHash("sha256"); fs.createReadStream(file).on("data", (b) => hash.update(b)).on("error", fail).on("end", () => done(hash.digest("hex"))); });

/**
 * All sounds in these folders, subfolders too: { sounds: [{ root (number in `roots`), file, name, sub, size }], said: sentences of what was left out and why, by: the same for each root alone, gone: numbers of roots that are not there }.
 * `job`: { cancelled, kills, looked, found }; null when it was cancelled.
 */
async function scan(roots, kindOf, job = { cancelled: false, kills: new Set(), looked: 0, found: 0 }, most = MOST) {
	const sounds = [], gone = [], bySize = new Map(), slow = new Set(); let total = 0, full = false;
	const each = roots.map(() => ({ empty: [], left: { other: 0, hidden: 0, link: 0, twice: 0, deep: 0, big: 0, more: 0 }, bad: [], unread: [], untold: [], slow: null, full: false }));
	const same = async (a, size) => {
		const all = bySize.get(size); if (!all) { bySize.set(size, [{ file: a }]); return false; }
		const mine = await print(a); for (const x of all) { x.print ??= await print(x.file); if (x.print === mine) return true; }
		all.push({ file: a, print: mine }); return false;
	};
	for (const [n, root] of roots.entries()) {
		const drive = rootOf(root), { empty, left, bad, unread, untold } = each[n]; if (slow.has(drive)) { gone.push(n); each[n].slow = drive; continue; } if (full) { each[n].full = true; continue; }
		const hidden = await hiddenIn(root, job, most); if (job.cancelled) return null; if (!hidden) untold.push(path.basename(root) || root);
		const folders = [{ dir: root, depth: 0 }], name = path.basename(root) || root; let items = 0, meant = 0;
		while (folders.length && !full && !slow.has(drive)) {
			const { dir, depth } = folders.shift(); let entries;
			try { entries = await wait(drive, fs.promises.readdir(dir, { withFileTypes: true }), WAIT); } catch (e) {
				if (e.code === "SLOW") slow.add(drive); else if (depth === 0 && e.code === "ENOENT") gone.push(n); else unread.push(`${path.basename(dir) || dir} (${said(e)})`);
				continue;
			}
			entries.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
			for (const entry of entries) {
				if (job.cancelled) return null;
				if (++job.looked > most.looked) { full = true; break; }
				const file = path.join(dir, entry.name); items++;
				if (entry.isSymbolicLink()) { left.link++; continue; }
				if (entry.name.startsWith(".") || SYSTEM.has(entry.name.toLowerCase()) || hidden?.has(file.toLowerCase())) { left.hidden++; continue; }
				if (entry.isDirectory()) { if (depth + 1 > most.depth) left.deep++; else folders.push({ dir: file, depth: depth + 1 }); continue; }
				if (!entry.isFile() || !ENDS.has(path.extname(entry.name).toLowerCase())) { left.other++; continue; }
				meant++;
				try {
					const size = (await wait(drive, fs.promises.lstat(file), WAIT)).size;
					if (size > most.file) { left.big++; continue; }
					if (sounds.length >= most.sounds || total + size > most.together) { left.more++; continue; }
					if (!await wait(drive, kindAt(file, kindOf, size), WAIT)) { bad.push(entry.name); continue; }
					if (await wait(drive, same(file, size), 60000)) { left.twice++; continue; }
					total += size; job.found = sounds.push({ root: n, file, name: path.basename(entry.name, path.extname(entry.name)).slice(0, 200) || "Sound", sub: path.relative(root, dir), size });
				} catch (e) { if (e.code === "SLOW") { slow.add(drive); break; } unread.push(`${entry.name} (${said(e)})`); }
			}
		}
		each[n].full = full; if (slow.has(drive)) each[n].slow = drive;
		if (!meant && !full && !slow.has(drive) && !gone.includes(n)) empty.push(items ? `"${name}" has no sounds in it.` : `"${name}" is empty.`);
		if (gone.includes(n)) empty.push(`"${name}" is not there at the moment.`);
	}
	return { sounds, said: tell(each, most), by: each.map((x) => tell([x], most)), gone };
}
/** Whether a folder was deleted or moved: the place it was in is there, and it isn't. Of a drive that is not plugged in, doesn't answer or keeps one out, nothing is known. */
async function isDeleted(dir) {
	const up = path.dirname(dir), there = async (p) => { try { return (await wait(rootOf(p), fs.promises.stat(p), WAIT)).isDirectory(); } catch (e) { return e.code === "ENOENT" ? false : null; } };
	return up !== dir && await there(dir) === false && await there(up) === true;
}
/** What was left out of these folders and why, in sentences. */
function tell(each, most) {
	const all = (name) => each.flatMap((x) => x[name]), empty = all("empty"), bad = all("bad"), unread = all("unread"), untold = all("untold"), slow = new Set(each.map((x) => x.slow).filter(Boolean)), full = each.some((x) => x.full);
	const left = {}; for (const x of each) for (const [k, n] of Object.entries(x.left)) left[k] = (left[k] ?? 0) + n;
	const parts = [
		left.other && count(left.other, "file that is not a sound file", "files that are not sound files"), left.twice && count(left.twice, "copy of a sound that is listed already", "copies of sounds that are listed already"),
		left.hidden && count(left.hidden, "hidden or system item"), left.link && count(left.link, "link (links are not followed)", "links (links are not followed)"), left.deep && `${count(left.deep, "folder")} more than ${most.depth} levels deep`,
		left.big && `${count(left.big, "file")} over ${Math.round(most.file / MB)} MB`, left.more && `${count(left.more, "sound")} over the limit of ${count(most.sounds, "sound")} or ${Math.round(most.together / MB / 1024)} GB together`
	].filter(Boolean);
	return [
		...empty, parts.length && `Not in the list: ${parts.join(", ")}.`, bad.length && `Not in the list, because there is no sound in ${bad.length === 1 ? "it" : "them"}: ${named(bad, most.named)}.`, unread.length && `Could not be read: ${named(unread, most.named)}.`,
		full && `It stopped after ${count(most.looked, "item")}: choose a smaller folder.`, slow.size && `${[...slow].join(", ")} doesn't answer, so not all was looked at.`, untold.length && `Windows did not tell in time which items in ${named(untold, 3)} are hidden, so they may be among them.`
	].filter(Boolean);
}

/** `notes`: sound.json (get, put). `takeNamed(file, name)`: one sound as `pick` gives it. `kindOf(bytes)`. */
function registerFolders({ handle, showOpen, notes, takeNamed, kindOf }) {
	let listed = null, job = null, line = Promise.resolve(), last = 0;
	const ids = new Map(), files = new Map(), idOf = (key) => { let id = ids.get(key); if (!id) ids.set(key, id = ++last); return id; };
	const kept = () => notes.get().folders;
	const inTurn = (fn) => { const p = line.then(fn); line = p.catch(() => { }); return p; };
	/** Looks through `roots`; { folders (each with what there is to say about it), sounds, said } for the page, or null when it was cancelled. */
	const look = async (roots) => {
		job = { cancelled: false, kills: new Set(), looked: 0, found: 0 };
		try {
			const got = await scan(roots, kindOf, job); if (!got) return null;
			files.clear();
			const sounds = got.sounds.map((s) => { const id = idOf(s.file.toLowerCase()); files.set(id, s); return { id, folder: idOf(`folder ${roots[s.root].toLowerCase()}`), name: s.name, sub: s.sub }; });
			const folders = roots.map((p, n) => ({ id: idOf(`folder ${p.toLowerCase()}`), name: path.basename(p) || p, path: p, gone: got.gone.includes(n), said: got.by[n] }));
			return { folders, sounds, said: got.said };
		} finally { job = null; }
	};
	/** The library without the folders that were deleted from the disk, which are forgotten; `dropped`: their names, in this one answer. */
	const current = async (view) => {
		const lost = []; for (const f of view.folders) if (await isDeleted(f.path)) lost.push(f); if (!lost.length) return view;
		const ids = new Set(lost.map((f) => f.id)), places = new Set(lost.map((f) => f.path)); await notes.put({ folders: kept().filter((p) => !places.has(p)) });
		for (const s of view.sounds) if (ids.has(s.folder)) files.delete(s.id);
		/* as it is by now: one may have been taken out meanwhile */ listed = { ...listed, folders: listed.folders.filter((f) => !ids.has(f.id)), sounds: listed.sounds.filter((s) => !ids.has(s.folder)), said: [] }; return { ...listed, dropped: lost.map((f) => f.name) };
	};
	/** `only`: a folder without a sound is not added; `without` tells of it. */
	const add = (paths, only = false) => inTurn(async () => {
		const had = kept(), fresh = [];
		for (const p of paths) if (![...had, ...fresh].some((x) => x.toLowerCase() === p.toLowerCase())) fresh.push(p);
		if (had.length + fresh.length > MOST.folders) return { refused: `The library holds at most ${MOST.folders} folders. Remove one first.` };
		const next = await look([...had, ...fresh]); if (!next) return { cancelled: true, names: fresh.map((p) => path.basename(p) || p) };
		const idAt = (p) => idOf(`folder ${p.toLowerCase()}`), bare = only ? fresh.filter((p) => !next.sounds.some((s) => s.folder === idAt(p))) : [], gone = new Set(bare.map(idAt)), without = next.folders.filter((f) => gone.has(f.id)).map(({ name, said }) => ({ name, said })); next.folders = next.folders.filter((f) => !gone.has(f.id));
		await notes.put({ folders: [...had, ...fresh.filter((p) => !bare.includes(p))] }); listed = next;
		return { ...await current(next), added: [...new Set(paths.map(idAt))].filter((id) => !gone.has(id)), without };
	});
	/** Whether each of these dropped places is a folder (a link to one is not: it goes the way of files, which refuses links). */
	const which = (paths) => Promise.all(paths.map(async (p) => {
		if (typeof p !== "string" || !/^([A-Za-z]:[\\/]|\\\\[^?.\\])/.test(p) || p.includes("\0")) return false;
		try { return (await wait(rootOf(p), fs.promises.lstat(p), WAIT)).isDirectory(); } catch (e) { if (["ENOENT", "EACCES", "EPERM", "SLOW"].includes(e.code)) return false; throw e; } // what can't be looked at is a file, whose way in says why
	}));
	const foldersOf = async (paths) => { if (!Array.isArray(paths) || paths.length > 5000) throw new Error("not a list of dropped things"); const is = await which(paths); return { is, folders: paths.filter((_, i) => is[i]).map((p) => path.resolve(p)) }; };
	handle("folders:which", async (paths) => (await foldersOf(paths)).is);
	handle("folders:add", async (paths, only) => { const { folders } = await foldersOf(paths); return folders.length ? add(folders, only === true) : null; });
	handle("folders:pick", async () => { const chosen = await showOpen({ title: "Add Folder of Sounds", properties: ["openDirectory", "multiSelections"] }); return chosen?.length ? add(chosen.map((p) => path.resolve(p))) : null; });
	const unread = () => ({ folders: kept().map((p) => ({ id: idOf(`folder ${p.toLowerCase()}`), name: path.basename(p) || p, path: p, gone: false, said: [] })), sounds: [], said: [] });
	/** What is in the library; `again`: looked through anew. Stopped then, all stays as it was; stopped the first time, the folders are there and their sounds are not. */
	handle("folders:list", (again) => inTurn(async () => {
		if (!listed || again === true) { const next = await look(kept()); if (!next) return listed ? { cancelled: true } : { ...unread(), stopped: true, said: ["Looking through the folders was stopped, so their sounds are not in the list. Rescan looks again."] }; listed = next; }
		return current(listed);
	}));
	/** Out of the library; the files on the disk stay as they are. */
	handle("folders:remove", (id) => inTurn(async () => {
		const rest = kept().filter((p) => idOf(`folder ${p.toLowerCase()}`) !== id); await notes.put({ folders: rest });
		if (listed) {
			for (const s of listed.sounds) if (s.folder === id) files.delete(s.id);
			listed = { folders: listed.folders.filter((f) => f.id !== id), sounds: listed.sounds.filter((s) => s.folder !== id), said: [] };
		}
		return listed ?? unread();
	}));
	handle("folders:progress", async () => job ? { looked: job.looked, found: job.found } : null);
	handle("folders:cancel", async () => { if (!job) return; job.cancelled = true; for (const child of job.kills) child.kill(); });
	handle("folders:take", async (id) => {
		const s = files.get(id); if (!s) return { name: "Sound", refused: "That sound is no longer in the list. Press Rescan." };
		return takeNamed(s.file, s.name);
	});
}
module.exports = { registerFolders, scan, kindAt, MOST };
