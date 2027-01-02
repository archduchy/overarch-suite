// What is in the library's folders of sounds (docs/150-sounds-dragged.md), in three steps, so that the names are there at once: `walk` reads names alone; `marks` asks Windows which places are hidden and which files are only online;
// `check` finds out in the background, for files that lie on this PC, whether each is a sound and whether it is there twice. `sift` makes the list of all that is known so far. Nothing is written, no link or junction is followed, and a file
// that is only online is never opened here: opening it would download it.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { Worker } = require("node:worker_threads");
const { wait, rootOf, allowed: said } = require("./dropped.cjs");

const MB = 1048576, MOST = { folders: 50, depth: 8, sounds: 5000, together: 8192 * MB, looked: 100000, file: 500 * MB, head: 131072, named: 6 };
const ENDS = new Set([".wav", ".mp3", ".ogg", ".flac", ".m4a", ".aac", ".opus"]), SYSTEM = new Set(["$recycle.bin", "system volume information"]);
const WAIT = 4000, ATTRIBUTES = 20000, LATE = 25000, HASH = 60000, IDLE = 3000; // ms for a drive to answer, for Windows to list what is hidden, for the thread that asks it to answer at all, for a whole file to be read, until that thread ends
const SMALL = 1024, PIECE = 16384; // a file this small may lie in the drive's own table and take no room of its own; the pieces two files of one size are compared by first
const count = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
const named = (list, most) => list.length > most ? `${list.slice(0, most).join(", ")} and ${list.length - most} more` : list.join(", ");
const order = new Intl.Collator("en", { numeric: true }).compare;
/** Lets the rest of the program have its turn when this one took 8 ms. */
const breather = () => { let t = performance.now(); return async () => { if (performance.now() - t > 8) { await new Promise((r) => setImmediate(r)); t = performance.now(); } }; };

// ---- names
/**
 * Every folder under `root` with the names in it: { root, dirs: [{ dir, sub, depth, files, folders, links, hid, other, ended }], gone, slow, full, unread, items }. No file is opened or asked about. Links are counted and not followed. `slow`: the drives
 * that don't answer, for all roots together.
 */
async function walk(root, job, most, slow, begun = () => { }) {
	const drive = rootOf(root), got = { root, dirs: [], gone: false, slow: null, full: false, unread: [], items: 0 }; if (slow.has(drive)) { got.gone = true; got.slow = drive; return got; } begun(got);
	const line = [{ dir: root, sub: "", depth: 0 }], breathe = breather();
	for (let at; (at = line.shift()) && !got.full && !job.cancelled;) {
		let entries;
		try { entries = await wait(drive, fs.promises.readdir(at.dir, { withFileTypes: true }), WAIT); } catch (e) {
			if (e.code === "SLOW") { slow.add(drive); got.slow = drive; break; } if (at.depth === 0 && e.code === "ENOENT") got.gone = true; else got.unread.push(`${path.basename(at.dir) || at.dir} (${said(e)})`); continue;
		}
		entries.sort((a, b) => order(a.name, b.name)); const d = { ...at, files: [], folders: [], links: 0, hid: 0, other: 0, ended: true }; got.dirs.push(d);
		for (const e of entries) {
			if (++job.looked > most.looked) { got.full = true; d.ended = false; break; } got.items++;
			if (e.isSymbolicLink()) d.links++; else if (e.name.startsWith(".") || SYSTEM.has(e.name.toLowerCase())) { d.hid++; if (e.isDirectory()) d.ended = false; /* what is below it isn't known */ }
			else if (e.isDirectory()) { d.folders.push(e.name); if (at.depth < most.depth) line.push({ dir: path.join(at.dir, e.name), sub: path.join(at.sub, e.name), depth: at.depth + 1 }); }
			else if (!e.isFile() || !ENDS.has(path.extname(e.name).toLowerCase())) d.other++; else { d.files.push(e.name); job.found++; }
		}
		await breathe();
	}
	return got;
}

// ---- hidden, and only online
/** The places that `dir` lists with this mark in these folders, `all`: and in all below them; null when Windows didn't tell in time. `job.kills` ends the asking. */
function marked(mark, dirs, all, job) {
	// the places go in as variables, which cmd puts in once and doesn't read again, whatever signs are in the names
	const env = { ...process.env }; dirs.forEach((d, i) => { env[`ARMATURE_FOLDER${i}`] = d; });
	return new Promise((done) => {
		const ask = dirThread().ask({ file: process.env.ComSpec || "cmd.exe", line: `dir /a:${mark} ${all ? "/s " : ""}/b ${dirs.map((_, i) => `"%ARMATURE_FOLDER${i}%"`).join(" ")}`, env, ms: ATTRIBUTES, most: 64 * MB }, (out) => {
			job.kills.delete(ask); done(out && Buffer.from(out).toString("utf16le").split("\r\n").filter(Boolean));
		});
		job.kills.add(ask);
	});
}
/** The thread that starts `dir` (sound-folder-dir.cjs), made when it is needed and ended when nothing was asked for a while, or when it doesn't answer. `ask(question, done)` gives { kill } for it; `done(null)`: it was not answered. `done` is called in every case, and once. */
let thread = null; const dirThread = () => thread ??= startThread();
/** Starts it ahead of the first question: on a busy PC that takes 50 to 100 ms, in which the names can be read. */
const ready = () => { dirThread(); };
function startThread() {
	const w = new Worker(path.join(__dirname, "sound-folder-dir.cjs")), open = new Map(); let n = 0, rest = setTimeout(() => end(), IDLE); rest.unref(); w.unref();
	const end = (why) => { if (thread === me) thread = null; clearTimeout(rest); if (why) console.warn(`Windows could not be asked for hidden files: ${why}`); for (const done of open.values()) done(null); open.clear(); void w.terminate(); };
	const me = {
		ask(q, done) {
			const mine = ++n, late = setTimeout(() => end("no answer"), LATE); clearTimeout(rest); w.ref(); open.set(mine, (out) => { clearTimeout(late); done(out); });
			w.postMessage({ n: mine, ...q }); return { kill: () => { w.postMessage({ n: mine, stop: true }); answer(mine, null); } }; // nobody waits for what was stopped
		}
	};
	const answer = (which, out) => { const done = open.get(which); if (!done) return; open.delete(which); if (!open.size) { w.unref(); clearTimeout(rest); rest = setTimeout(end, IDLE); rest.unref(); } done(out); };
	w.on("message", (m) => answer(m.n, m.out));
	w.on("error", (e) => end(e.message)); w.on("exit", () => { if (open.size || thread === me) end(open.size ? "the thread ended" : ""); });
	return me;
}
/**
 * The folders that `dir` may go through by itself (`whole`), and those it is asked about one by one (`single`): it follows links, into other drives or round in a circle, so a folder with a link somewhere below it is never left to it, nor one that
 * wasn't looked through to its end.
 */
function withoutLinks({ dirs }) {
	const at = new Map(dirs.map((d) => [d.sub, d])), clean = new Map(), whole = [], single = [];
	for (const d of [...dirs].reverse()) clean.set(d.sub, d.ended && !d.links && d.folders.every((n) => clean.get(path.join(d.sub, n)))); // those below come after their folder
	for (const d of dirs) if (!clean.get(d.sub)) single.push(d.dir); else if (d.depth === 0 || !clean.get(path.dirname(d.sub) === "." ? "" : path.dirname(d.sub))) whole.push(at.get(d.sub).dir);
	return { whole, single };
}
/** Of the places that were walked through: { hidden: what is hidden or belongs to Windows, away: files that are only online }, in lower case (Node can't read these marks; `dir` can); null when Windows didn't tell in time. */
async function marks(walked, job) {
	const { whole, single } = withoutLinks(walked), got = { hidden: new Set(), away: new Set() }, KINDS = [["h", got.hidden], ["s", got.hidden], ["o", got.away]];
	const asks = [], LINE = 7000, MANY = 6; // a line of cmd holds 8191 signs
	for (let i = 0; i < whole.length;) { const some = []; let n = 0; do { n += whole[i].length + 3; some.push(whole[i++]); } while (i < whole.length && n + whole[i].length < LINE); for (const [mark, to] of KINDS) asks.push([to, () => marked(mark, some, true, job)]); }
	for (const dir of single) for (const [mark, to] of KINDS) asks.push([to, async () => (await marked(mark, [dir], false, job))?.map((name) => path.join(dir, name)) ?? null]);
	let untold = false; const breathe = breather(), worker = async () => { for (let ask; !job.cancelled && !untold && (ask = asks.shift());) { const list = await ask[1](); if (!list) { untold = true; return; } for (const p of list) { ask[0].add(p.toLowerCase()); await breathe(); } } };
	await Promise.all(Array.from({ length: MANY }, worker)); return untold || job.cancelled ? null : got;
}

// ---- the list
/**
 * The list of what is known by now. `parts`: for each folder { walked, marks (null: Windows didn't tell, undefined: not asked yet) }; `facts`: of each file by its place in lower case { size, mtime, kind (null: no sound), print, why (it can't be read) }.
 * Gives { sounds: [{ root, file, key, name, ext, sub, size, away: not to be opened by itself, online: known to be only online, twin: the sound it is a copy of }], said, by: the same for each folder alone, gone, bad: files without a sound }.
 */
async function sift(parts, facts, most = MOST) {
	const sounds = [], bad = [], first = new Map(), breathe = breather(); let total = 0;
	const each = parts.map(() => ({ empty: [], left: { other: 0, hidden: 0, link: 0, deep: 0, big: 0, more: 0 }, bad: [], unread: [], untold: [], slow: null, full: false }));
	for (const [n, { walked, marks: m }] of parts.entries()) {
		const x = each[n], { left } = x, name = path.basename(walked.root) || walked.root, out = new Set(); let meant = 0; x.slow = walked.slow; x.full = walked.full; x.unread.push(...walked.unread); if (m === null) x.untold.push(name);
		for (const d of walked.dirs) {
			if (out.has(d.dir) || out.has(path.dirname(d.dir))) { out.add(d.dir); continue; } // a hidden folder, or below one
			left.link += d.links; left.hidden += d.hid; left.other += d.other;
			for (const f of d.folders) { const p = path.join(d.dir, f); if (m?.hidden.has(p.toLowerCase())) { left.hidden++; out.add(p); } else if (d.depth >= most.depth) left.deep++; }
			for (const f of d.files) {
				const file = path.join(d.dir, f), key = file.toLowerCase(); await breathe(); if (m?.hidden.has(key)) { left.hidden++; continue; } meant++; const k = facts.get(key), size = k?.size ?? 0;
				if (k?.kind === null) { x.bad.push(f); bad.push({ root: n, sub: d.sub, file, key }); continue; } if (k?.why) { x.unread.push(`${f} (${k.why})`); continue; } if (size > most.file) { left.big++; continue; } if (sounds.length >= most.sounds || total + size > most.together) { left.more++; continue; }
				const ext = path.extname(f), s = { root: n, file, key, name: path.basename(f, ext).slice(0, 200) || "Sound", ext, sub: d.sub, size, away: !m || m.away.has(key), online: m?.away.has(key) ?? false, twin: null };
				const same = first.get(key) ?? (k?.print ? first.get(k.print) : undefined); if (same) s.twin = same; else { first.set(key, s); if (k?.print) first.set(k.print, s); } total += size; sounds.push(s);
			}
		}
		if (walked.gone) x.empty.push(`"${name}" is not there at the moment.`); else if (!meant && !walked.full && !walked.slow) x.empty.push(walked.items ? `"${name}" has no sounds in it.` : `"${name}" is empty.`);
	}
	return { sounds, bad, said: tell(each, most), by: each.map((x) => tell([x], most)), gone: parts.flatMap(({ walked }, n) => walked.gone ? [n] : []) };
}
/** What was left out of these folders and why, in sentences. */
function tell(each, most) {
	const all = (name) => each.flatMap((x) => x[name]), empty = all("empty"), bad = all("bad"), unread = all("unread"), untold = all("untold"), slow = new Set(each.map((x) => x.slow).filter(Boolean)), full = each.some((x) => x.full);
	const left = {}; for (const x of each) for (const [k, n] of Object.entries(x.left)) left[k] = (left[k] ?? 0) + n;
	const parts = [
		left.other && count(left.other, "file that is not a sound file", "files that are not sound files"),
		left.hidden && count(left.hidden, "hidden or system item"), left.link && count(left.link, "link (links are not followed)", "links (links are not followed)"), left.deep && `${count(left.deep, "folder")} more than ${most.depth} levels deep`,
		left.big && `${count(left.big, "file")} over ${Math.round(most.file / MB)} MB`, left.more && `${count(left.more, "sound")} over the limit of ${count(most.sounds, "sound")} or ${Math.round(most.together / MB / 1024)} GB together`
	].filter(Boolean);
	return [
		...empty, parts.length && `Not in the list: ${parts.join(", ")}.`, bad.length && `Not in the list, because there is no sound in ${bad.length === 1 ? "it" : "them"}: ${named(bad, most.named)}.`, unread.length && `Could not be read: ${named(unread, most.named)}.`,
		full && `It stopped after ${count(most.looked, "item")}: choose a smaller folder.`, slow.size && `${[...slow].join(", ")} doesn't answer, so not all was looked at.`, untold.length && `Windows did not tell in time which items in ${named(untold, 3)} are hidden, so they may be among them.`
	].filter(Boolean);
}

// ---- what a file is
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
/** Three small pieces of a file, as one short print: two files that differ here are two sounds, and need not be read whole. */
async function quick(file, size) {
	const h = await fs.promises.open(file, "r"), hash = crypto.createHash("sha256"), b = Buffer.alloc(PIECE);
	try { for (const at of [0, Math.floor((size - PIECE) / 2), size - PIECE]) { const { bytesRead } = await h.read(b, 0, PIECE, Math.max(0, at)); hash.update(b.subarray(0, bytesRead)); } return hash.digest("hex").slice(0, 24); } finally { await h.close(); }
}
/**
 * What the disk says of a file, without opening it, put into `facts`: what was known of it stays only while its size and time are the same. `here`: its content lies on this PC. Of a file that takes no room on the drive it does not, also when
 * Windows freed that room after it was asked.
 */
async function ask(s, facts) {
	const now = await wait(rootOf(s.file), fs.promises.lstat(s.file), WAIT), had = facts.get(s.key); if (!now.isFile()) throw new Error("It is not an ordinary file any more.");
	const k = had && had.size === now.size && had.mtime === now.mtimeMs ? had : { size: now.size, mtime: now.mtimeMs }; delete k.why; facts.set(s.key, k); return { k, here: !s.away && (now.blocks > 0 || now.size <= SMALL) };
}
/**
 * Finds out what each of these sounds is, one after the other: first the size and time of all, then, of those that lie on this PC, whether it is a sound, then which are the same. What is known already is not read again. `changed()` is called after each
 * thing that changes the list.
 */
async function check(sounds, facts, kindOf, job, changed = () => { }) {
	const slow = new Set(), each = async (list, fn) => {
		for (const s of list) { if (job.cancelled) return; const drive = rootOf(s.file); if (slow.has(drive)) continue; try { await fn(s, drive); } catch (e) { if (e.code === "SLOW") slow.add(drive); else if (e.code === "ENOENT") facts.delete(s.key); /* deleted meanwhile: the next look sees it */ else { const k = facts.get(s.key) ?? {}; k.why = said(e); facts.set(s.key, k); changed(); } } }
	};
	await each(sounds, async (s) => { const had = facts.get(s.key), { k } = await ask(s, facts); if (k !== had && (had || k.size > MOST.file)) changed(); });
	await each(sounds.filter((s) => !s.away && facts.get(s.key)?.kind === undefined), async (s, drive) => { const { k, here } = await ask(s, facts); if (!here || k.kind !== undefined) return; k.kind = await wait(drive, kindAt(s.file, kindOf, k.size), WAIT); if (k.kind === null) changed(); });
	const groups = (of) => { const by = new Map(); for (const s of sounds) { const k = facts.get(s.key), g = !s.away && k?.kind ? of(k) : null; if (g === null) continue; if (by.has(g)) by.get(g).push(s); else by.set(g, [s]); } return [...by.values()].filter((l) => new Set(l.map((s) => s.key)).size > 1).flat(); };
	await each(groups((k) => k.size), async (s, drive) => { const k = facts.get(s.key); if (k.quick || k.size <= PIECE * 3 || !(await ask(s, facts)).here || facts.get(s.key) !== k) return; k.quick = await wait(drive, quick(s.file, k.size), WAIT); });
	await each(groups((k) => k.quick || k.size <= PIECE * 3 ? `${k.size} ${k.quick}` : null), async (s, drive) => { const k = facts.get(s.key); if (k.print || !(await ask(s, facts)).here || facts.get(s.key) !== k) return; k.print = await wait(drive, print(s.file), HASH); changed(); });
}

/** All of it to the end: the sounds in these folders, subfolders too, and what there is to say. `job`: { cancelled, kills, looked, found }; null when it was cancelled. */
async function scan(roots, kindOf, job = { cancelled: false, kills: new Set(), looked: 0, found: 0 }, most = MOST) {
	const slow = new Set(), parts = [], facts = new Map();
	for (const root of roots) { const walked = await walk(root, job, most, slow); parts.push({ walked, marks: walked.dirs.length ? await marks(walked, job) : undefined }); if (job.cancelled) return null; }
	await check((await sift(parts, facts, { ...most, sounds: Infinity, together: Infinity })).sounds, facts, kindOf, job); return job.cancelled ? null : sift(parts, facts, most);
}
/** Whether a folder was deleted or moved: the place it was in is there, and it isn't. Of a drive that is not plugged in, doesn't answer or keeps one out, nothing is known; one in `slow` is not asked again. */
async function isDeleted(dir, slow = new Set()) {
	const up = path.dirname(dir), there = async (p) => { try { return (await wait(rootOf(p), fs.promises.stat(p), WAIT)).isDirectory(); } catch (e) { if (e.code === "SLOW") slow.add(rootOf(p)); return e.code === "ENOENT" ? false : null; } };
	return up !== dir && !slow.has(rootOf(dir)) && await there(dir) === false && await there(up) === true;
}
module.exports = { ready, walk, marks, sift, ask, check, scan, kindAt, isDeleted, MOST, WAIT, HASH };
