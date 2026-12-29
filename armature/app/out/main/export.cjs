// The main process's part of File > Export…: where the result goes, and writing it. The page never names a path: it asks for a kind of file and a name, the
// owner picks the place in Windows' own dialog, and the page gets a number to write under. Everything goes to a half file (a half folder for a picture
// series) beside the place; it gets its real name only when all of it is written, so a stopped or failed export leaves nothing and an old file stays whole.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");

const KINDS = {
	mp4: { ext: ".mp4", title: "Export Video", filter: "MP4 video", home: "videos" },
	webm: { ext: ".webm", title: "Export Video", filter: "WebM video", home: "videos" },
	sheet: { ext: ".png", title: "Export Sprite Sheet", filter: "PNG picture", home: "pictures" },
	roblox: { ext: ".rbxmx", title: "Export for Roblox Studio", filter: "Roblox model", home: "documents" },
	series: { ext: "", title: "Export PNG Series: pick where its folder goes", home: "pictures" },
	easel: { ext: "", title: "Export for Easel: pick where its folder goes (Easel shows what is in its output folder)", home: "pictures" }
};
/** The name inside the .json is the folder's, also when that one was taken. */
function rename(file, name) { try { const o = JSON.parse(fs.readFileSync(file, "utf8")); o.name = name; fs.writeFileSync(file, JSON.stringify(o, null, 1)); } catch (e) { console.warn("the name in the .json stays:", e.message); } }
/** The files in a folder for Easel, after its name. */
const EASEL = { sheet: "_sheet.png", json: "_sheet.json", gif: "_1x.gif" }, isFolder = (kind) => kind === "series" || kind === "easel";
const HALF = /\.[0-9a-f]{8}\.half$/, PICTURE = / \d{4,}\.png$|_sheet\.png$|_sheet\.json$|_1x\.gif$/;
const there = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
/** "Walk.mp4", or "Walk 2.mp4" and so on when that is taken. */
function free(p, ext) {
	if (!there(p)) return p;
	const stem = p.slice(0, p.length - ext.length);
	for (let n = 2; ; n++) if (!there(`${stem} ${n}${ext}`)) return `${stem} ${n}${ext}`;
}
/** Takes away a half file, or a half folder: only the pictures this app put in, and the folder when it is empty then. */
function clear(half) {
	if (!HALF.test(half)) return;
	try {
		if (!fs.lstatSync(half).isDirectory()) { fs.rmSync(half, { force: true, maxRetries: 5, retryDelay: 50 }); return; }
		for (const n of fs.readdirSync(half)) if (PICTURE.test(n)) fs.rmSync(path.join(half, n), { force: true, maxRetries: 5, retryDelay: 50 });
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

/** `showSave`, `showOpen`: Windows' dialogs, a path or null. `ask`: a question in the window. `named`: a name Windows takes. `notes`: the file that keeps the last folder. */
function registerExport({ handle, showSave, showOpen, ask, named, folder, notes, reveal }) {
	let job = null, count = 0, last = null, stops = 0;
	const read = () => { try { const j = JSON.parse(fs.readFileSync(notes(), "utf8")); return j && typeof j === "object" ? j : {}; } catch { return {}; } };
	const note = (o) => { try { fs.writeFileSync(notes(), JSON.stringify({ ...read(), ...o })); } catch (e) { console.warn("export.json:", e.message); } };
	// the PC went off in the middle of an export: its half file goes when the app starts again
	const left = read().half; if (typeof left === "string" && path.isAbsolute(left)) { clear(left); note({ half: null }); }

	const mine = (id) => { if (!job || job.id !== id) throw new Error("This export was stopped."); return job; };
	/** Ends the job without a result. Also from inside a "quit", so it does not wait for anything. */
	function stop() {
		stops++; const j = job; if (!j) return;
		job = null; j.gone = true;
		const away = () => { clear(j.half); if (!there(j.half)) note({ half: null }); };
		away(); j.handle?.close().then(away, away);
	}
	/** One step of the job after the other; an error ends it and comes out as a plain sentence. */
	const step = (id, run) => {
		const j = mine(id), next = j.line.then(async () => { if (j.gone) throw new Error("This export was stopped."); try { return await run(j); } catch (e) { if (!j.gone) stop(); throw e.code ? plain(e, j.to) : e; } });
		j.line = next.catch(() => {}); return next;
	};
	const bytes = (b) => { if (!(b instanceof Uint8Array)) throw new Error("not bytes"); return b; };
	const put = async (h, b, at) => { for (let i = 0; i < b.length;) { const { bytesWritten } = await h.write(b, i, b.length - i, at + i); if (!bytesWritten) throw Object.assign(new Error("nothing was written"), { code: "ENOSPC" }); i += bytesWritten; } };

	/** Asks where it goes and starts the half file. Gives { id, name }, or null when the owner thought better of it. */
	handle("export:begin", async (kind, wanted) => {
		if (!Object.hasOwn(KINDS, kind)) throw new Error("not a kind of export");
		if (job) throw new Error("Another export is still running.");
		const k = KINDS[kind], name = named(typeof wanted === "string" ? wanted : ""), old = read().folder, start = typeof old === "string" && there(old) ? old : folder(k.home), before = stops;
		let to;
		if (isFolder(kind)) {
			const into = await showOpen({ title: k.title, buttonLabel: "Export Here", defaultPath: start, properties: ["openDirectory", "createDirectory"] });
			if (!into) return null;
			to = kind === "easel" ? free(path.join(into, name), "") : path.join(into, name); // Easel goes by the folder's name, so its files get the same one
		} else {
			to = await showSave({ title: k.title, defaultPath: path.join(start, name + k.ext), filters: [{ name: k.filter, extensions: [k.ext.slice(1)] }] });
			if (!to) return null;
			// Windows asks before it gives a file that is there; for the name with the ending put on here it has not
			if (path.extname(to).toLowerCase() !== k.ext) {
				to += k.ext;
				if (there(to) && await ask({ title: "Replace this file?", text: `${path.basename(to)} is already there.`, buttons: ["Replace", "Cancel"], cancel: 1, focus: 1 }) !== 0) return null;
			}
		}
		if (stops !== before) return null; // the page started again while Windows' dialog was open: nobody waits for this one
		if (job) throw new Error("Another export is still running.");
		const half = `${to}.${crypto.randomBytes(4).toString("hex")}.half`, j = { id: ++count, kind, to, half, ext: k.ext, handle: null, size: 0, pictures: 0, line: Promise.resolve(), gone: false, replace: !isFolder(kind) && there(to) };
		job = j; note({ half });
		try { if (isFolder(kind)) await fs.promises.mkdir(half); else j.handle = await fs.promises.open(half, "wx"); } catch (e) { stop(); throw plain(e, to); }
		if (j.gone) { await j.handle?.close(); clear(half); throw new Error("This export was stopped."); }
		note({ folder: path.dirname(to) });
		return { id: j.id, name: path.basename(to) };
	});
	/** Bytes at the end, or over what is at `at` already. */
	handle("export:write", async (id, b, at) => step(id, async (j) => {
		if (!j.handle) throw new Error("not a file"); bytes(b);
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
	/** Start over in the same file: the way it was encoded did not work here. */
	handle("export:again", async (id) => step(id, async (j) => { await j.handle?.truncate(0); j.size = 0; }));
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
		job = null; last = to; note({ half: null });
		return { name: path.basename(to), other: to !== j.to, folder: path.dirname(to) };
	}));
	handle("export:stop", async (id) => { if (job?.id === id) stop(); });
	/** Shows the last result in Windows' own Explorer. */
	handle("export:show", async () => { if (last && there(last)) reveal(last); });

	return {
		busy: () => job !== null, stop,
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
