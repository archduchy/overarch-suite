// Recorded takes on the disk (docs/180-files.md), so that a crash or a power cut loses none: each recording is a file of its own beside the safety copies, written while it runs, and what an earlier run left is offered with the copy of
// its document (recovery.cjs). Older versions of Armature don't look into this folder, so they leave it alone.
//   <settings>/recovery/takes/<run>-<tab>-<number>.take
// A file is a row of records, only ever added at its end and flushed each time. A record: "ATKR", the length of its JSON, the length of its sound (both 32 bit), the first 20 bytes of the SHA-256 of all that and the JSON; the JSON; the sound,
// 32 bit floats, one channel after the other (`sum` in the JSON is its SHA-256). What a crash cut off ends the row. One that the disk broke is
// passed over: the sound is silent there, what follows counts, and it stays in the file. By `do`:
//   head   { format, name, kind, path, text, as, time, delay, samples, measured, loop, keep, start, round, trim, number }   the document, and all that is needed to find the takes in the sound (`takesOf`). text: a document of the kind `as` for when there is neither a copy nor a file
//   sound  { frame, n, marks }                   what came since the last one, and where the animation was meanwhile
//   end    { takes: [{ name, at, from, length }], first }   the recording ended by itself, first: the frame it began with; without it a crash did that, and the takes are worked out from the marks
//   doc    { name, kind, path, text, as }            the document was saved, maybe under another name
//   state  { k, sha, saved, gone }               of take k: the sound it was put in as, whether the document was saved with it, whether it was thrown away
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const base = require("../shared/base.mjs"), S = require("../shared/sound.mjs"), { takesOf, pieceOf, soundIn } = require("../shared/sound-more/recording.mjs"), { writeWav } = require("../shared/sound-wav.mjs"), { findHits } = require("../shared/sound-hits.mjs"), { addMade } = require("../shared/sound-more/files-edit.mjs"), { setClip } = require("../shared/sound-edit.mjs");

const MAGIC = "ATKR", FORMAT = 1, HEAD = 32, TEXT = 67108864, NAME = /^(run-\d{8}-\d{6}-[0-9a-f]{8})-(\d{1,5})-(\d{1,9})\.take$/, KINDS = ["animation", "scene", "draw"], MOST = S.RATE * 3600;
const hash = (...l) => { const h = crypto.createHash("sha256"); for (const b of l) h.update(b); return h.digest(); }, nap = (ms) => new Promise((r) => setTimeout(r, ms)), whole = (v) => Number.isSafeInteger(v), short = (x, n) => typeof x === "string" ? x.slice(0, n) : "";
const bytesOf = (c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength);

/** A record as it lies in the file. */
function pack(json, channels = []) {
	const sound = channels.map(bytesOf), text = Buffer.from(JSON.stringify(channels.length ? { ...json, channels: channels.length, sum: hash(...sound).toString("hex") } : json)), h = Buffer.alloc(HEAD); if (text.length > TEXT) throw new Error("the document is too large to be kept with its recording");
	h.write(MAGIC, 0, "latin1"); h.writeUInt32LE(text.length, 4); h.writeUInt32LE(sound.reduce((n, b) => n + b.length, 0), 8); hash(h.subarray(0, 12), text).copy(h, 12, 0, 20); return Buffer.concat([h, text, ...sound]);
}
/** The record at this place, without its sound: { j, sound, next }; null when there is no whole one. */
async function record(h, at, size) {
	const b = Buffer.alloc(HEAD), bytes = async (to, from) => (await h.read(to, 0, to.length, from)).bytesRead === to.length; if (at + HEAD > size || !await bytes(b, at) || b.toString("latin1", 0, 4) !== MAGIC) return null; const long = b.readUInt32LE(4), sound = b.readUInt32LE(8), next = at + HEAD + long + sound;
	if (long > TEXT || next > size) return null; const text = Buffer.alloc(long); return await bytes(text, at + HEAD) && hash(b.subarray(0, 12), text).subarray(0, 20).equals(b.subarray(12)) ? { j: JSON.parse(text.toString("utf8")), sound, from: at + HEAD + long, next } : null;
}
/** Where the next whole record begins, for when the disk broke one; null when none follows: then it was only cut off while it was written. */
async function following(h, from, size) {
	const b = Buffer.alloc(1048576); for (let at = from; at + HEAD <= size;) { const { bytesRead } = await h.read(b, 0, b.length, at), got = b.subarray(0, bytesRead); for (let i = got.indexOf(MAGIC, 0, "latin1"); i >= 0; i = got.indexOf(MAGIC, i + 1, "latin1")) if (await record(h, at + i, size)) return at + i; if (bytesRead < b.length) break; at += bytesRead - 3; } return null;
}
/**
 * All records that are whole, without reading their sound: { head, parts, marks, end, first, states, broken, size }. size: where the next one goes, behind everything that is whole. broken: some in the middle are not. { why } when there is no beginning: "empty",
 * nothing was recorded yet; "later", a later Armature wrote it; "damaged".
 */
async function scan(h) {
	const { size } = await h.stat(), out = { head: null, parts: [], marks: [], end: null, first: null, states: [], broken: false, size: 0 };
	for (let at = 0; at + HEAD <= size;) {
		const r = await record(h, at, size); if (!r) { const on = await following(h, at + 1, size); if (!out.head) { const b = Buffer.alloc(4); await h.read(b, 0, 4, at); return { why: on === null && b.toString("latin1") === MAGIC && !await full(h, at, size) ? "empty" : "damaged" }; } if (on === null) break; out.broken = true; at = on; continue; }
		const { j } = r; if (!out.head) { if (j.do !== "head") break; if (j.format > FORMAT) return { why: "later" }; out.head = j; }
		else if (j.do === "sound") { out.parts.push({ frame: j.frame, n: j.n, channels: j.channels, sum: j.sum, at: r.from, bytes: r.sound }); out.marks.push(...j.marks); } else if (j.do === "end") { out.end = j.takes; out.first = j.first ?? null; } else if (j.do === "state") out.states.push(j); else if (j.do === "doc") Object.assign(out.head, { name: j.name, kind: j.kind, path: j.path, text: j.text, as: j.as });
		out.size = at = r.next;
	}
	return out.head ? out : { why: size < HEAD ? "empty" : "damaged" };
}
/** Whether the record that begins here has the length it says; if not, it was being written when the program ended. */
async function full(h, at, size) { const b = Buffer.alloc(HEAD); await h.read(b, 0, HEAD, at); const long = b.readUInt32LE(4); return long <= TEXT && at + HEAD + long + b.readUInt32LE(8) <= size; }
/** The takes of a recording: [{ k, name, at, from, length, sha, saved }], those thrown away left out. from: in all of its sound. */
function takesIn({ head, parts, marks, end, first: began, states }) {
	if (!parts.length) return []; const first = began ?? parts[0].frame, last = parts.at(-1), frames = last.frame + last.n - first;
	const list = end ?? takesOf(marks, { delay: head.samples, first, frames, loop: head.loop, keep: head.keep, start: head.start }).filter((t) => head.round || t.pass === marks[0].pass).map((t, i) => ({ name: `Take ${head.number + i}`, at: t.at, from: t.from, length: t.length }));
	return list.map((t, k) => states.filter((s) => s.k === k).reduce((a, s) => ({ ...a, sha: s.sha ?? null, saved: s.saved === true, gone: s.gone === true }), { ...t, k, sha: null, saved: false, gone: false })).filter((t) => !t.gone);
}
/**
 * Fills the takes with their sound, a second or so at a time, so that no more than the takes themselves is in memory: a generator that asks for [buffer, place] and wants the number of bytes that were read. Silence where nothing came or the disk broke a piece; that is
 * said (`broken`), and a take that lost its end is shorter.
 */
function* fill({ parts, first, broken }, takes) {
	const began = first ?? parts[0].frame; for (const t of takes) { t.channels = Array.from({ length: parts[0].channels }, () => new Float32Array(t.length)); t.upto = t.got = 0; t.broken = false; }
	for (const p of parts) {
		const some = takes.map((t) => [t, Math.max(p.frame - began, t.from), Math.min(p.frame - began + p.n, t.from + t.length)]).filter(([, a, z]) => z > a); if (!some.length) continue;
		const b = Buffer.alloc(p.bytes), n = yield [b, p.at]; if (n !== b.length || b.length !== p.n * p.channels * 4 || hash(b).toString("hex") !== p.sum) { for (const [t] of some) t.broken = true; continue; }
		for (const [t, a, z] of some) { t.channels.forEach((c, i) => c.set(new Float32Array(b.buffer, b.byteOffset + (Math.min(i, p.channels - 1) * p.n + a - p.frame + began) * 4, z - a), a - t.from)); t.upto = z - t.from; t.got += z - a; }
	}
	if (broken) for (const t of takes) t.broken ||= t.got < t.length; for (const t of takes) if (t.upto < t.length) t.channels = t.channels.map((c) => c.slice(0, t.upto));
}
async function opened(file, fn) { const h = await fs.promises.open(file, "r"); try { return await fn(h); } finally { await h.close(); } }
/** A recording with its sound: { file, head, size, rows, takes: [{ k, name, at, sha, saved, channels, broken }] }; one of which nothing is left isn't there. rows: what `scan` found, for `soundNow`. */
const readTakes = (file) => opened(file, async (h) => {
	const rows = await scan(h); if (rows.why) throw new Error(rows.why === "later" ? "A later version of Armature recorded this." : "This recording is damaged."); const takes = takesIn(rows).filter((t) => t.length > 0 && t.length <= MOST);
	if (takes.length) for (let g = fill(rows, takes), r = g.next(); !r.done;) { const [b, at] = r.value; r = g.next((await h.read(b, 0, b.length, at)).bytesRead); }
	return { file, head: rows.head, size: rows.size, rows, takes: takes.filter((t) => t.channels[0].length > 0).map(({ k, name, at, sha, saved, channels, broken }) => ({ k, name, at, sha, saved, channels, broken })) };
});
/** One take once more, at once: for `bytes` of `putInto`, which is asked for when everything else is let go of. */
function soundNow({ file, rows, head }, k, id) {
	const t = { ...takesIn(rows).find((x) => x.k === k), sha: id }, d = fs.openSync(file, "r"); try { for (let g = fill(rows, [t]), r = g.next(); !r.done;) { const [b, at] = r.value; r = g.next(fs.readSync(d, b, 0, b.length, at)); } } finally { fs.closeSync(d); }
	const p = again(t, head.trim); if (!p) throw new Error("A recorded take can't be read any more."); return p.bytes;
}
/** Whether this very sound, model or picture lies in the assets folder beside a document, whole: its name alone says nothing, a full disk or a power cut may have come between the document and it. */
async function beside(doc, shelf, id) { for (const f of shelf.names(id)) { const h = crypto.createHash("sha256"); try { for await (const b of fs.createReadStream(path.join(path.dirname(doc), "assets", f))) h.update(b); } catch { continue; /* not there, or held: then it doesn't count, the safe side */ } if (h.digest("hex") === id) return true; } return false; }
/** Another program (a virus scanner, a backup) may hold a file for a moment: asked again until `until`, then the error is thrown. */
async function patient(fn, until) { for (; ;) try { return await fn(); } catch (e) { if (e.code === "ENOENT" || performance.now() >= until) throw e; await nap(100); } }

/** What of a take goes into a document: from a to z of it, and that as the sound file it becomes. */
function pieceFor(t, trim) { const [a, z] = trim ? soundIn(t.channels) : [0, t.channels[0].length], channels = pieceOf(t.channels, a, z - a); let top = 0; for (const c of channels) for (const v of c) top = Math.max(top, Math.abs(v)); const bytes = Buffer.from(writeWav(channels, { bits: top > 1 ? 32 : 24 })); return { a, z, channels, bytes, id: hash(bytes).toString("hex") }; }
/** The very sound file it was put in as, made once more; null when that can't be: Trim Silence may have been changed since the recording, nothing else. */
const again = (t, trim) => [trim, !trim].map((x) => pieceFor(t, x)).find((p) => p.id === t.sha) ?? null;

/**
 * Puts the takes of these recordings (a function for each that reads it, called one after the other, so that only one is in memory) into the text of a document, as "Put Them In and Save" in the window does: each on a track of its own, muted when it lies over another one. Gives { text, count, broken, sounds: [{ id, ext, bytes }] };
 * bytes are made when they are asked for, each time: take them one after the other, before the recordings go. The sounds belong into the assets folder beside
 * the file, as <id>.<ext>. A take the document has already is left out when its sound lies beside the file (place "in", see `find`), else only its
 * sound is given.
 */
async function putInto(text, recordings) {
	const j = JSON.parse(text.replace(/^\uFEFF/, "")), fail = (t) => { throw new Error(t); }, sounds = [], put = [], late = (rec, k, id) => sounds.push({ id, ext: "wav", of: rec.file, k, get bytes() { return soundNow(rec, k, id); } }); let broken = false, doc = { comp: j.comp, sound: j.sound === undefined ? undefined : S.parse(j.sound, { fail }) };
	// a function of its own, so that nothing of a take stays in memory while the next recording is read
	const one = (rec, head, t) => {
		if (t.sha && S.soundOf(doc).files.some((f) => f.sha === t.sha)) { const p = t.place === "in" ? null : again(t, head.trim); if (p) late(rec, t.k, p.id); if (p || t.place === "in") return; } broken ||= t.broken;
		const { a, z, channels, id } = pieceFor(t, head.trim), from = t.at + a, to = t.at + z, r = addMade(doc, { sha: id, name: t.name, ext: "wav", frames: z - a, channels: channels.length, hits: findHits({ channels, frames: z - a }), source: null, made: { by: "recording", version: 1, data: { delay: head.delay, measured: head.measured, trimmed: head.trim } } }, { at: from, fresh: true });
		if (!r.file) throw new Error(r.note); doc = put.some(([b, c]) => from < c && to > b) ? setClip(r.doc, r.clips, { mute: true }).doc : r.doc; put.push([from, to]); late(rec, t.k, id);
	}, all = async (read) => { const { takes, ...rec } = await read(); while (takes.length) one(rec, rec.head, takes.shift()); };
	for (const read of recordings) await all(read);
	if (!put.length) return { text, sounds, count: 0, broken }; j.sound = S.out(doc.sound); /* what a sound made in the app always asks for (`newer` in shared/sound.mjs) */ j.schema = Math.max(j.schema, j.stage === undefined ? base.NEWER_SCHEMA : base.NEWER_FLAT_SCHEMA); return { text: /^\{\r?\n/.test(text) ? `${JSON.stringify(j, null, 2)}\n` : JSON.stringify(j), sounds, count: put.length, broken };
}

/** The part of recovery.cjs: it gives its folder (home), its line (next: one thing after the other) and what it offered (left: by number); knows, grant and stateOf are its own; sounds: the shelf of sounds. */
function createTakes({ handle, home, next, left, knows, grant, stateOf, sounds, now }) {
	const dir = () => path.join(home(), "takes"), live = new Map(); let run = null, last = null, count = 0;
	const rm = (file) => { try { fs.rmSync(file, { force: true, maxRetries: 3, retryDelay: 20 }); } catch (e) { console.warn("takes:", e.message); } }, tidy = () => { try { fs.rmdirSync(dir()); } catch (e) { if (!["ENOENT", "ENOTEMPTY", "EPERM", "EEXIST"].includes(e.code)) console.warn("takes:", e.message); } };
	const names = () => { try { return fs.readdirSync(dir()).filter((f) => NAME.test(f)); } catch (e) { if (e.code === "ENOENT") return []; throw e; } };
	/** One more record at the end of a file. After one that failed (a full disk) its rest is cut off first. */
	async function add(r, json, channels) {
		const b = pack(json, channels), h = await fs.promises.open(r.file, r.size ? "r+" : "w"); try { if ((await h.stat()).size !== r.size) await h.truncate(r.size); for (let n = 0; n < b.length;) n += (await h.write(b, n, b.length - n, r.size + n)).bytesWritten; await h.datasync(); } finally { await h.close(); } r.size += b.length;
	}
	const fileFor = (tab) => { if (!run) throw new Error("no copies are kept now"); if (!whole(tab) || tab < 1 || tab > 99999) throw new Error("not a tab"); return path.join(dir(), `${run}-${tab}-${++count}.take`); }, mine = (id) => live.get(id) ?? (() => { throw new Error("that recording is not kept any more"); })();
	const about = (o) => { if (!o || !KINDS.includes(o.kind) || !KINDS.includes(o.as) || typeof o.text !== "string") throw new Error("not a document"); return { name: short(o.name, 200), kind: o.kind, path: typeof o.path === "string" ? o.path : null, text: o.text, as: o.as }; }, span = (x) => x === null || Array.isArray(x) && x.length === 2 && x.every(Number.isFinite);

	/** A recording begins: gives its number. `text`: the document when it is in no file yet and nothing was changed in it, else an empty one of its kind, for when its file is gone. */
	handle("recovery:takes-begin", async (tab, o) => next(async () => {
		const doc = about(o); if (!whole(o.samples) || !span(o.keep) || !whole(o.start) || !whole(o.number)) throw new Error("not a recording"); const r = { file: fileFor(tab), size: 0 }; await fs.promises.mkdir(dir(), { recursive: true });
		await add(r, { do: "head", format: FORMAT, ...doc, time: now(), delay: o.delay, samples: o.samples, measured: o.measured === true, loop: o.loop ? { from: o.loop.from, length: o.loop.length } : null, keep: o.keep, start: o.start, round: o.round === true, trim: o.trim === true, number: o.number }).catch((e) => { rm(r.file); throw e; }); live.set(count, r); return count;
	}));
	/** Sound without a gap that came since the last call, and the marks of that time. */
	handle("recovery:takes-sound", async (id, frame, channels, marks) => {
		const r = mine(id); if (!whole(frame) || !Array.isArray(channels) || channels.length < 1 || channels.length > 2 || !channels.every((c) => c instanceof Float32Array && c.length === channels[0].length) || !Array.isArray(marks)) throw new Error("not a sound"); return next(async () => { await add(r, { do: "sound", frame, n: channels[0].length, marks }, channels); r.first ??= frame; });
	});
	handle("recovery:takes-end", async (id, takes) => { const r = mine(id); if (!Array.isArray(takes) || !takes.every((t) => whole(t?.at) && whole(t.from) && whole(t.length))) throw new Error("not takes"); return next(() => add(r, { do: "end", takes: takes.map((t) => ({ name: short(t.name, 200), at: t.at, from: t.from, length: t.length })), first: r.first })); });
	handle("recovery:takes-doc", async (id, o) => { const r = mine(id), doc = about(o); return next(() => add(r, { do: "doc", ...doc })); });
	handle("recovery:takes-state", async (id, k, o) => { const r = mine(id); if (!whole(k)) throw new Error("not a take"); return next(() => add(r, { do: "state", k, sha: typeof o.sha === "string" ? o.sha : null, saved: o.saved === true, gone: o.gone === true })); });
	/** Nobody needs it any more: thrown away, or its file was closed after the question about it. */
	handle("recovery:takes-drop", async (id) => next(async () => { const r = live.get(id); if (r) { live.delete(id); rm(r.file); tidy(); } }));
	/** One of the recordings of `find` with its sound, and what `find` knows of its takes. */
	async function reading(rec) {
		let r; try { r = await patient(() => readTakes(rec.file), performance.now() + 1500); } catch (e) { throw ["EBUSY", "EPERM", "EACCES"].includes(e.code) ? new Error("A recorded take can't be read right now. Another program may be using it.") : e; }
		const known = new Map(rec.takes.map((t) => [t.k, t])); return { ...r, takes: r.takes.map((t) => { const { sha, saved, place } = known.get(t.k) ?? t; return { ...t, sha, saved, place }; }) };
	}
	/** Recording i of a left-over, one at a time: its takes with their sound, and how many are not to be had any more (lost); null when there is no such one. */
	handle("recovery:takes-read", async (n, i) => next(async () => { const rec = left().get(n)?.takes?.[i]; if (!rec) return null; if (rec.taken) return { takes: [], lost: 0 }; const { head, takes } = await reading(rec); return { delay: head.delay, measured: head.measured, number: head.number, takes, lost: rec.takes.length - takes.length }; }));
	/** It belongs to this tab from now on: gives its number. */
	handle("recovery:takes-adopt", async (n, i, tab) => next(async () => { const rec = left().get(n)?.takes?.[i]; if (!rec || rec.taken) throw new Error("That recording is no longer there."); const r = { file: fileFor(tab), size: rec.size }; await fs.promises.rename(rec.file, r.file); rec.taken = true; live.set(count, r); return count; }));

	/** What lies in the folder, by "run/tab": [{ file, head, size, time, takes }], takes: those that are in no saved file. Files with none go. bad: [{ file, why }] for those that can't be read. */
	async function find(until, only = null) {
		const by = new Map(), bad = []; let there; try { there = await patient(async () => names(), until); } catch { return { by, bad: [{ file: dir(), why: "now" }] }; }
		for (const f of there.sort((a, b) => NAME.exec(a)[3] - NAME.exec(b)[3])) {
			const [, r, tab] = NAME.exec(f), file = path.join(dir(), f); if (only !== null && r !== only) continue; let got; try { got = await patient(() => opened(file, async (h) => { const s = await h.stat(); return { ...await scan(h), bytes: s.size, time: s.mtimeMs }; }), until); } catch (e) { if (e.code !== "ENOENT") bad.push({ file, why: e instanceof SyntaxError || e instanceof TypeError ? "damaged" : "now" }); continue; }
			if (got.why && got.why !== "empty") { bad.push({ file, why: got.why }); continue; } let takes = got.why ? [] : takesIn(got); for (const t of takes) { t.place = await placeOf(got.head, t.sha); t.saved = t.place === "in" || t.saved && t.place === "none"; } if (takes.every((t) => t.saved)) takes = [];
			if (!takes.length) { if (only === null) { rm(file); tidy(); } continue; } const key = `${r}/${tab}`; if (!by.has(key)) by.set(key, []); by.get(key).push({ file, tab: Number(tab), head: got.head, size: got.size, bytes: got.bytes, time: got.time, takes });
		}
		return { by, bad };
	}
	/** Where a take's sound is, asked of the disk: "in", the saved file names it and it lies beside that; "named", the file names it, but it never got there; "none". */
	async function placeOf(head, sha) { if (!sha || !head.path || !knows(head.path, head.kind)) return "none"; let text; try { text = await fs.promises.readFile(head.path, "utf8"); } catch { return "none"; /* gone or held: then it is offered, the safe side */ } return !text.includes(sha) ? "none" : await beside(head.path, sounds, sha) ? "in" : "named"; }
	const open = (list, have) => list.reduce((n, r) => n + r.takes.filter((t) => !t.saved && !have.has(t.sha)).length, 0);

	return {
		find, dir,
		/** A left-over of recovery.cjs for takes whose document has no copy: it was saved and not changed since, or never touched. */
		alone: (takes) => { const { head } = takes.at(-1); return { ...takes.some((r) => r.takes.some((t) => t.place === "named")) ? { lacks: true } : {}, key: null, dir: dir(), files: [], kept: new Set(), time: Math.max(...takes.map((t) => t.time)), about: { name: head.name || "Untitled", kind: head.kind, path: head.path, time: Infinity, models: [], pictures: [], sounds: [] }, why: null, days: null, bytes: 0, takes, alone: true }; },
		unread: ({ file, why }) => ({ key: null, dir: dir(), files: [file], kept: new Set(why === "damaged" ? [] : [file]), time: 0, about: null, why, days: null, bytes: 0 }),
		/** What its recordings take on the disk. */
		bytes: (l) => l.takes.reduce((n, r) => n + r.bytes, 0),
		/** How many of a left-over's takes are not in its document. */
		count: (l) => open(l.takes, new Set(l.about.sounds)),
		/** Sounds of takes that a document names and that are nowhere else (has: whether recovery.cjs keeps it) wait in memory as if just put in, so that they play, and saving puts them beside the file. */
		async heal(l, has) {
			for (const rec of l.takes) {
				if (rec.taken) continue;
				const some = rec.takes.filter((t) => t.sha && t.place !== "in" && (t.place === "named" || l.about.sounds.includes(t.sha)) && !has(t.sha)); if (!some.length) continue; const r = await reading(rec);
				for (const t of some) { const full = r.takes.find((x) => x.k === t.k), p = full ? again(full, r.head.trim) : null; if (p) sounds.take(p.bytes); else t.sha = null; /* then it is offered like one that was never put in */ }
			}
		},
		/** What recovery:take gives for one without a copy: its file as it is, or `bare`, a new document. */
		async take(l, aside, until) {
			const { about, takes } = l, state = stateOf(l), there = state === "back"; let text = null; if (there) try { text = (await patient(() => fs.promises.readFile(about.path, "utf8"), until)).replace(/^\uFEFF/, ""); } catch (e) { if (e.code !== "ENOENT") throw new Error("Its file can't be read right now. Another program may be using it."); }
			if (text !== null && !aside) grant(about.path); return { text, bare: takes.at(-1).head.text, as: takes.at(-1).head.as, path: text !== null && !aside ? about.path : null, kind: about.kind, name: about.name, state: aside ? "aside" : state, lost: 0, alone: true, lacks: l.lacks === true };
		},
		drop(l) { if (!l.takes) return; for (const t of l.takes) rm(t.file); tidy(); }, // those a tab has taken over have another name by now
		start(name) { run = last = name; live.clear(); },
		/** The page is gone: what it recorded stays on the disk. */
		gone() { run = null; live.clear(); },
		/** The window closes and every question was answered. */
		done() { if (run) this.forget(); },
		/** The takes of the last page were declined, also after it is gone. */
		forget() { const r = last; run = last = null; live.clear(); if (r) try { for (const f of names()) if (f.startsWith(`${r}-`)) rm(path.join(dir(), f)); tidy(); } catch (e) { console.warn("takes:", e.message); } },
		/**
		 * For the main program alone, when the page is gone (docs/180-files.md): the takes of the last page that are in no saved file, put into documents. `textOf(tab)`: the text of that tab's document (its copy), or null when it has none: then its file
		 * is read, or the new one it was. Gives for each tab with takes { tab, name, kind, path, count, text, sounds, broken, named(file), done() }, or with { why } instead of text and sounds when that can't be had; path: null when it was never saved or its file is gone. Call named(file) once the text is in that file, done() once text and sounds
		 * are safely written: only then the recordings go.
		 */
		putIn: (textOf = () => null) => next(async () => {
			const { by, bad } = await find(performance.now() + 1500, last ?? ""), out = bad.map(({ file, why }) => ({ tab: Number(NAME.exec(path.basename(file))?.[2]) || null, why }));
			for (const list of by.values()) {
				const { tab, head } = list[0], there = head.path !== null && knows(head.path, head.kind) && fs.existsSync(head.path), one = { tab, name: head.name, kind: head.kind, path: there ? head.path : null, count: 0, done: () => { for (const r of list) rm(r.file); tidy(); } };
				/** Its text is in this file now, perhaps without the sounds: each recording notes that, so that the next start gives the sounds to the clips that are there and doesn't offer the takes as missing. */
				const named = (sounds) => (file) => next(async () => { for (const r of list) { const rec = [...live.values()].find((x) => x.file === r.file) ?? r; if (head.path !== file) await add(rec, { do: "doc", name: path.basename(file, path.extname(file)), kind: one.kind, path: file, text: r.head.text, as: r.head.as }); for (const s of sounds) if (s.of === r.file) await add(rec, { do: "state", k: s.k, sha: s.id, saved: false, gone: false }); } });
				try { const given = await textOf(tab) ?? (there ? await fs.promises.readFile(head.path, "utf8") : null), text = given ?? head.text; if (given === null) one.kind = head.as; const got = await putInto(text, list.map((r) => () => reading(r))); out.push({ ...one, ...got, named: named(got.sounds) }); } catch (e) { out.push({ ...one, why: e.message }); }
			}
			return out;
		})
	};
}
module.exports = { createTakes, readTakes, putInto, pack, beside };
