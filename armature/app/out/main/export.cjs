// The main process's part of File > Export…: where the result goes, and writing it. The page never names a path: it asks for a kind of file and a name, the
// owner picks the place in Windows' own dialog, and the page gets a number to write under. Everything goes to a half file (a half folder for a picture
// series) beside the place; it gets its real name only when all of it is written, so a stopped or failed export leaves nothing and an old file stays whole.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");

const KINDS = {
	mp4: { ext: ".mp4", title: "Export Video", filter: "MP4 video", home: "videos" },
	webm: { ext: ".webm", title: "Export Video", filter: "WebM video", home: "videos" },
	gif: { ext: ".gif", title: "Export GIF", filter: "GIF picture", home: "pictures" },
	sheet: { ext: ".png", title: "Export Sprite Sheet", filter: "PNG picture", home: "pictures" },
	roblox: { ext: ".rbxmx", title: "Export for Roblox Studio", filter: "Roblox model", home: "documents" },
	series: { ext: "", title: "Export PNG Series: pick where its folder goes", home: "pictures" },
	wav: { ext: ".wav", title: "Export Sound", filter: "WAV sound", home: "music" },
	list: { ext: ".csv", title: "Export the List of Sounds", filter: "List for a spreadsheet", home: "documents" },
	credits: { ext: ".txt", title: "Export the Credits of the Sounds", filter: "Text", home: "documents" },
	tracks: { ext: "", title: "Export the Sound of Each Track: pick where its folder goes", home: "music", also: " Tracks" },
	clips: { ext: "", title: "Export Each Clip as a Sound: pick where its folder goes", home: "music", also: " Clips" },
	easel: { ext: "", title: "Export for Easel: pick where its folder goes (Easel shows what is in its output folder)", home: "pictures" }
};
/** The name inside the .json is the folder's, also when that one was taken. */
function rename(file, name) { try { const o = JSON.parse(fs.readFileSync(file, "utf8")); o.name = name; fs.writeFileSync(file, JSON.stringify(o, null, 1)); } catch (e) { console.warn("the name in the .json stays:", e.message); } }
/** The files in a folder for Easel, after its name. */
const EASEL = { sheet: "_sheet.png", json: "_sheet.json", gif: "_1x.gif" }, isFolder = (kind) => KINDS[kind].ext === "", isSounds = (kind) => kind === "tracks" || kind === "clips";
/** A file in a folder of sounds: the page gives its name, so it has to be a plain one. */
const SOUND = /^(?!(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])\s*\.)[^<>:"|?*\\/\x00-\x1f]{0,119}[^<>:"|?*\\/\x00-\x1f. ]\.(?:wav|csv|txt)$/i;
const HALF = /\.[0-9a-f]{8}\.half$/, PICTURE = / \d{4,}\.png$|_sheet\.png$|_sheet\.json$|_1x\.gif$/;
const there = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
/** "Walk.mp4", or "Walk 2.mp4" and so on when that is taken. */
function free(p, ext) {
	if (!there(p)) return p;
	const stem = p.slice(0, p.length - ext.length);
	for (let n = 2; ; n++) if (!there(`${stem} ${n}${ext}`)) return `${stem} ${n}${ext}`;
}
/** Takes away a half file, or a half folder: only the pictures and sounds this app put in (sounds have any name, so theirs are given), and the folder when it is empty then. */
function clear(half, sounds = []) {
	const own = new Set(sounds);
	if (!HALF.test(half)) return;
	try {
		if (!fs.lstatSync(half).isDirectory()) { fs.rmSync(half, { force: true, maxRetries: 5, retryDelay: 50 }); return; }
		for (const n of fs.readdirSync(half)) if (PICTURE.test(n) || own.has(n)) fs.rmSync(path.join(half, n), { force: true, maxRetries: 5, retryDelay: 50 });
		fs.rmdirSync(half);
	} catch (e) { if (e.code !== "ENOENT") console.warn("half export:", e.message); }
}
function plain(e, where) {
	const disk = path.parse(where).root;
	if (e.code === "ENOSPC") return new Error(`The disk ${disk} is full, so the export was stopped. Nothing of it was kept. Make room or pick another disk, then try again.`);
	if (e.code === "EACCES" || e.code === "EPERM" || e.code === "EROFS") return new Error(`Windows does not allow writing in ${path.dirname(where)}. Pick another folder.`);
	if (e.code === "ENOENT" || e.code === "ENODEV" || e.code === "ENXIO") return new Error(`${path.dirname(where)} is no longer there. Pick another folder.`);
	return new Error(`The export could not be written: ${e.message}`);
}

const slow = (ms) => new Promise((_, no) => setTimeout(() => no(Object.assign(new Error("no answer"), { code: "SLOW" })), ms).unref?.());
/** A folder that is there now, asked in a way that doesn't hold up the program when a network drive doesn't answer. Null, or what is wrong. */
async function noFolder(dir, ms = 4000) {
	try { return (await Promise.race([fs.promises.stat(dir), slow(ms)])).isDirectory() ? null : `${dir} is not a folder.`; } catch (e) { return e.code === "SLOW" ? `The folder ${dir} doesn't answer.` : e.code === "EACCES" || e.code === "EPERM" ? `Windows does not allow opening the folder ${dir}.` : `The folder ${dir} is no longer there.`; }
}

/** What each file was exported as last (`exports.json` in the settings folder), for Export Again, and what the window was left with. The page gives settings and
 * gets them back; where an export went is kept here and never comes from the page. Whatever is read is looked at anew: somebody may have changed the file. */
function exportMemory(file) {
	const MOST = 200, SIZE = 512 * 1024, NAME = /^[^<>:"|?*\\/\x00-\x1f]{1,255}$/, plainSet = (o, most) => { if (!o || typeof o !== "object" || Array.isArray(o)) return null; try { const t = JSON.stringify(o); return t.length <= most ? JSON.parse(t) : null; } catch { return null; } };
	const good = (e) => { const set = plainSet(e?.set, 2000); return set && typeof e.kind === "string" && Object.hasOwn(KINDS, e.kind) && typeof e.dir === "string" && path.isAbsolute(e.dir) && !e.dir.startsWith("\\\\?\\") && !e.dir.startsWith("\\\\.\\") && typeof e.name === "string" && NAME.test(e.name) && path.basename(e.name) === e.name && (isFolder(e.kind) || path.extname(e.name).toLowerCase() === KINDS[e.kind].ext) ? { kind: e.kind, dir: e.dir, name: e.name, set } : null; };
	let window = null, files = null; const loose = new Map(); // files: [key, what], the newest last; loose: tabs without a file, until the page starts again
	const load = () => {
		if (files) return; files = new Map(); let j = null;
		try { if (fs.statSync(file()).size <= SIZE) j = JSON.parse(fs.readFileSync(file(), "utf8")); } catch (e) { if (e.code !== "ENOENT") console.warn("exports.json:", e.message); }
		window = plainSet(j?.window, 8000); for (const e of Array.isArray(j?.files) ? j.files.slice(-MOST) : []) { const ok = good(e); if (ok && typeof e.file === "string" && e.file.length < 1000) files.set(e.file, ok); }
	};
	const keep = () => { const to = file(), half = `${to}.${process.pid}.tmp`; try { fs.writeFileSync(half, JSON.stringify({ window, files: [...files].map(([k, e]) => ({ file: k, ...e })) })); fs.renameSync(half, to); } catch (e) { console.warn("exports.json:", e.message); try { fs.rmSync(half, { force: true }); } catch { /* nothing to take away */ } } };
	const key = (p) => path.resolve(p).toLowerCase();
	return {
		of(s) { load(); return (s.path !== null && files.get(key(s.path))) || loose.get(s.tab) || null; },
		put(s, e) { load(); const ok = good(e); if (!ok) return; if (s.path === null) { loose.set(s.tab, ok); return; } const k = key(s.path); files.delete(k); files.set(k, ok); while (files.size > MOST) files.delete(files.keys().next().value); keep(); },
		settings() { load(); return window; },
		keepSettings(o) { load(); const ok = plainSet(o, 8000); if (ok) { window = ok; keep(); } },
		fresh() { loose.clear(); }
	};
}

/** The page writes an export, and while its window is out of sight it runs at Windows' lowest priority: on a busy PC the export took seven times as long. While one runs the page
 * is kept at the normal priority. Looked at again and again, because it is taken away each time the window goes out of sight. */
function pagePriority({ pid, hidden }, every = 300) {
	let timer = null, found = null; // found: { id, was }, the priority the page had before it was raised
	const end = () => { clearInterval(timer); timer = null; };
	const look = () => {
		const id = pid();
		try { if (!id) throw new Error("its process is gone"); const was = os.getPriority(id); if (was > os.constants.priority.PRIORITY_NORMAL) { os.setPriority(id, os.constants.priority.PRIORITY_NORMAL); found = { id, was }; } return true; } catch (e) { end(); console.warn("the priority of the page while exporting:", e.message); return false; }
	};
	return {
		raise() { end(); found = null; if (look()) { timer = setInterval(look, every); timer.unref(); } },
		/** A page in sight has the normal priority from the browser itself; one that is still out of sight gets back what it had. */
		giveBack() {
			end(); const was = found; found = null; if (!was || pid() !== was.id || !hidden()) return;
			try { os.setPriority(was.id, was.was); } catch (e) { console.warn("the priority of the page after exporting:", e.message); }
		}
	};
}

/** `showSave`, `showOpen`: Windows' dialogs, a path or null. `ask`: a question in the window. `named`: a name Windows takes. `notes`: the file that keeps the last folder.
 * `memory`: the one for Export Again. `granted`: whether the page has this file open. `page`: { pid(), its process (0: gone), hidden(), whether its window is out of sight }; without it no priority is touched. */
function registerExport({ handle, showSave, showOpen, ask, named, folder, notes, memory, granted, reveal, page = null }) {
	const priority = page && pagePriority(page);
	const kept = exportMemory(memory), from = (s) => ({ path: typeof s?.path === "string" && granted(s.path) ? s.path : null, tab: Number.isSafeInteger(s?.tab) ? s.tab : 0 });
	let job = null, count = 0, last = null, stops = 0;
	const read = () => { try { const j = JSON.parse(fs.readFileSync(notes(), "utf8")); return j && typeof j === "object" ? j : {}; } catch { return {}; } };
	const note = (o) => { try { fs.writeFileSync(notes(), JSON.stringify({ ...read(), ...o })); } catch (e) { console.warn("export.json:", e.message); } };
	/** The names of the sounds put into the half folder, a line each, for the start after a crash. */
	const listed = () => `${notes()}.sounds`, wasPut = () => { try { return fs.readFileSync(listed(), "utf8").split("\n").filter((n) => SOUND.test(n)); } catch (e) { if (e.code !== "ENOENT") console.warn("export.json.sounds:", e.message); return []; } };
	const unlist = () => { try { fs.rmSync(listed(), { force: true }); } catch (e) { console.warn("export.json.sounds:", e.message); } };
	// the PC went off in the middle of an export: its half file goes when the app starts again
	const left = read().half; if (typeof left === "string" && path.isAbsolute(left)) { clear(left, wasPut()); note({ half: null }); unlist(); }

	const mine = (id) => { if (!job || job.id !== id) throw new Error("This export was stopped."); return job; };
	/** Ends the job without a result. Also from inside a "quit", so it does not wait for anything. What it gives comes when the half file is closed: whether nothing of it is left. */
	function stop() {
		stops++; const j = job; if (!j) return Promise.resolve(true);
		job = null; j.gone = true; priority?.giveBack();
		const away = () => { clear(j.half, j.sounds); if (!there(j.half)) { note({ half: null }); if (j.sounds.length) unlist(); } };
		away(); return (j.handle ? j.handle.close().then(away, away) : Promise.resolve()).then(() => !there(j.half));
	}
	/** One step of the job after the other; an error ends it and comes out as a plain sentence. */
	const step = (id, run) => {
		const j = mine(id), next = j.line.then(async () => { if (j.gone) throw new Error("This export was stopped."); try { return await run(j); } catch (e) { if (!j.gone) stop(); throw e.code ? plain(e, j.to) : e; } });
		j.line = next.catch(() => {}); return next;
	};
	const bytes = (b) => { if (!(b instanceof Uint8Array)) throw new Error("not bytes"); return b; };
	const put = async (h, b, at) => { for (let i = 0; i < b.length;) { const { bytesWritten } = await h.write(b, i, b.length - i, at + i); if (!bytesWritten) throw Object.assign(new Error("nothing was written"), { code: "ENOSPC" }); i += bytesWritten; } };

	/** Asks where it goes and starts the half file. Gives { id, name }, or null when the owner thought better of it. */
	handle("export:begin", async (kind, wanted, source, set) => {
		if (!Object.hasOwn(KINDS, kind)) throw new Error("not a kind of export");
		if (job) throw new Error("Another export is still running.");
		const k = KINDS[kind], name = named(typeof wanted === "string" ? wanted : ""), old = read().folder, start = typeof old === "string" && there(old) ? old : folder(k.home), before = stops;
		let to;
		if (isFolder(kind)) {
			const into = await showOpen({ title: k.title, buttonLabel: "Export Here", defaultPath: start, properties: ["openDirectory", "createDirectory"] });
			if (!into) return null;
			to = kind === "easel" ? free(path.join(into, name), "") : path.join(into, name + (k.also ?? "")); // Easel goes by the folder's name, so its files get the same one
		} else {
			to = await showSave({ title: k.title, defaultPath: path.join(start, name + k.ext), filters: [{ name: k.filter, extensions: [k.ext.slice(1)] }] });
			if (!to) return null;
			// Windows asks before it gives a file that is there; for the name with the ending put on here it has not
			if (path.extname(to).toLowerCase() !== k.ext) {
				to += k.ext;
				if (there(to) && await ask({ title: "Replace this file?", text: `${path.basename(to)} is already there.`, buttons: ["Replace", "Cancel"], cancel: 1, focus: 1 }) !== 0) return null;
			}
		}
		return launch(kind, to, before, { from: from(source), set });
	});
	/** Makes the half file. `before`: how many exports had been stopped when the asking began. `memo`: whose export it is and its settings, kept when it is done. */
	async function launch(kind, to, before, memo) {
		if (stops !== before) return null; // the page started again while Windows' dialog was open: nobody waits for this one
		if (job) throw new Error("Another export is still running.");
		const half = `${to}.${crypto.randomBytes(4).toString("hex")}.half`, j = { id: ++count, kind, to, half, ext: KINDS[kind].ext, memo, handle: null, size: 0, pictures: 0, part: null, sounds: [], line: Promise.resolve(), gone: false, replace: !isFolder(kind) && there(to) };
		job = j; priority?.raise(); note({ half }); if (isSounds(kind)) unlist();
		try { if (isFolder(kind)) await fs.promises.mkdir(half); else j.handle = await fs.promises.open(half, "wx"); } catch (e) { stop(); throw plain(e, to); }
		if (j.gone) { await j.handle?.close(); clear(half); throw new Error("This export was stopped."); }
		if (memo) note({ folder: path.dirname(to) });
		return { id: j.id, name: path.basename(to) };
	}
	/** What this file was exported as last: { kind, set }, or null. */
	handle("export:last", async (source) => { const e = kept.of(from(source)); return e && { kind: e.kind, set: e.set }; });
	/** The same export once more, without a dialog: into the folder it went to last. A file of that name: the same question Windows' dialog asks. A folder of
	 * that name stays, the new one gets a number, as always. { id, name }; { gone } with a sentence when the folder isn't there; null when the owner thought better of it. */
	handle("export:repeat", async (wanted, source) => {
		if (job) throw new Error("Another export is still running.");
		const who = from(source), e = kept.of(who), before = stops; if (!e) return { gone: "This file has not been exported yet." };
		const gone = await noFolder(e.dir); if (gone) return { gone };
		const name = isFolder(e.kind) ? named(typeof wanted === "string" ? wanted : "") + (KINDS[e.kind].also ?? "") : e.name, to = e.kind === "easel" ? free(path.join(e.dir, name), "") : path.join(e.dir, name);
		if (!isFolder(e.kind) && there(to)) {
			if (fs.lstatSync(to).isDirectory()) return { gone: `In ${e.dir} there is a folder called ${name} now.` };
			if (await ask({ title: "Replace this file?", text: `${name} is already there, in ${e.dir}.`, buttons: ["Replace", "Cancel"], cancel: 1, focus: 1 }) !== 0) return null;
		}
		return launch(e.kind, to, before, { from: who, set: e.set });
	});
	/** What the export window was left with, also after a restart. */
	handle("export:settings", async () => kept.settings());
	handle("export:keep", async (o) => kept.keepSettings(o));
	/** Bytes at the end, or over what is at `at` already. */
	handle("export:write", async (id, b, at) => step(id, async (j) => {
		if (!j.handle || isFolder(j.kind)) throw new Error("not a file"); bytes(b);
		if (at === null || at === undefined) { await put(j.handle, b, j.size); j.size += b.length; } else if (Number.isSafeInteger(at) && at >= 0 && at + b.length <= j.size) await put(j.handle, b, at); else throw new Error("not a place in the file");
	}));
	/** The next picture of a series; they are numbered here. */
	handle("export:picture", async (id, b) => step(id, async (j) => {
		if (j.kind !== "series") throw new Error("not a series");
		await fs.promises.writeFile(path.join(j.half, `${path.basename(j.to)} ${String(j.pictures + 1).padStart(4, "0")}.png`), bytes(b), { flag: "wx" }); j.pictures++;
	}));
	/** One of the files for Easel. */
	handle("export:file", async (id, which, b) => step(id, async (j) => {
		if (j.kind !== "easel" || !Object.hasOwn(EASEL, which)) throw new Error("not a file for Easel");
		await fs.promises.writeFile(path.join(j.half, path.basename(j.to) + EASEL[which]), bytes(b), { flag: "wx" });
	}));
	/** A sound, or a list, in a folder of sounds: one after the other, each in pieces like a file by itself (`at`: null for the end, or a place in it). Another name begins the next one. */
	handle("export:sound", async (id, name, b, at) => step(id, async (j) => {
		if (!isSounds(j.kind)) throw new Error("not a folder of sounds"); if (typeof name !== "string" || !SOUND.test(name) || path.basename(name) !== name) throw new Error("not a name for a sound"); bytes(b);
		if (j.part !== name) { if (j.pictures >= 10000) throw new Error("These are too many sounds for one folder."); await j.handle?.close(); j.handle = null; j.handle = await fs.promises.open(path.join(j.half, name), "wx"); j.part = name; j.size = 0; j.pictures++; j.sounds.push(name); await fs.promises.appendFile(listed(), `${name}\n`); }
		if (at === null || at === undefined) { await put(j.handle, b, j.size); j.size += b.length; } else if (Number.isSafeInteger(at) && at >= 0 && at + b.length <= j.size) await put(j.handle, b, at); else throw new Error("not a place in the file");
	}));
	/** Start over in the same file: the way it was encoded did not work here. */
	handle("export:again", async (id) => step(id, async (j) => { if (isFolder(j.kind)) throw new Error("not a file"); await j.handle?.truncate(0); j.size = 0; }));
	/** All of it is written: it gets its name. Gives that name; another one when the picked one was taken meanwhile or is open in another program. */
	handle("export:end", async (id) => step(id, async (j) => {
		if (j.handle) { await j.handle.sync(); await j.handle.close(); j.handle = null; }
		let to = j.replace || !there(j.to) ? j.to : free(j.to, j.ext);
		for (let n = 0; ; n++) {
			try { fs.renameSync(j.half, to); break; } catch (e) {
				if (!["EPERM", "EACCES", "EBUSY", "EEXIST", "ENOTEMPTY"].includes(e.code) || n >= 24) throw e;
				if (n === 12) to = free(j.to, j.ext); // a player holds the old one: the new one goes beside it
				await nap(150); if (j.gone) throw new Error("This export was stopped.");
			}
		}
		if (j.kind === "easel" && to !== j.to) for (const end of Object.values(EASEL)) { const was = path.join(to, path.basename(j.to) + end); if (there(was)) fs.renameSync(was, path.join(to, path.basename(to) + end)); }
		if (j.kind === "easel" && to !== j.to) rename(path.join(to, path.basename(to) + EASEL.json), path.basename(to));
		job = null; priority?.giveBack(); if (j.memo) last = to; note({ half: null }); if (j.sounds.length) unlist();
		// the name the owner picked, not the one it got because that was in use
		if (j.memo) kept.put(j.memo.from, { kind: j.kind, dir: path.dirname(j.to), name: path.basename(j.to), set: j.memo.set });
		return { name: path.basename(to), other: to !== j.to, folder: path.dirname(to) };
	}));
	handle("export:stop", async (id) => { if (job?.id === id) stop(); });
	/** Shows the last result in Windows' own Explorer. */
	handle("export:show", async () => { if (last && there(last)) reveal(last); });

	return {
		busy: () => job !== null, /** Gives, when it is through, whether nothing half is left. */ stop: (id) => id === undefined || job?.id === id ? stop() : Promise.resolve(true),
		/** One of Claude's: main says where it goes, never over something that is there; the owner's last folder and Export Again stay as they are. The page writes it like any other. */
		async forClaude(kind, dir, wanted) {
			if (!Object.hasOwn(KINDS, kind)) throw new Error("not a kind of export"); if (job) throw new Error("Another export is still running.");
			try { await fs.promises.mkdir(dir, { recursive: true }); } catch (e) { throw plain(e, path.join(dir, "x")); }
			return launch(kind, free(path.join(dir, named(wanted) + (KINDS[kind].also ?? "") + KINDS[kind].ext), KINDS[kind].ext), stops, null);
		},
		/** The page starts anew: its tabs get their numbers from the beginning. */
		fresh: () => kept.fresh(),
		/** Before the window closes: true when it may. */
		async mayClose() {
			if (!job) return true;
			const at = await ask({ title: "Stop the export and close?", text: "An export is still running. If Armature closes now, nothing of it is kept.", buttons: ["Stop and Close", "Cancel"], cancel: 1, focus: 1 });
			if (at === 1) return false;
			stop(); return true;
		}
	};
}
module.exports = { registerExport };
