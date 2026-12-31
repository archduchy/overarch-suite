// Open where you left off, the main process's part: session.json in the settings folder remembers which files are open, the time each stands at, and the zoom and scroll of the
// timeline. At the next start the page asks for them and gets their text by number. Files the program was started with (a double-click on a file, also while it runs) come
// the same way. While files are being opened the file says so; when the next start still finds that, the last one didn't get through, and it opens nothing by itself.
const fs = require("node:fs"), path = require("node:path");
const { lookAtAll, readSlow, words, allowed, rootOf } = require("./dropped.cjs");

const MOST = 64, DOC = /\.(r6anim|r6scene|r6draw)$/i, READ = 15000;
const num = (x, lo, hi, or) => Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : or;
const stageOf = (s) => s && typeof s === "object" && [s.zoom, s.x, s.y].every(Number.isFinite) && s.zoom > 0 ? { zoom: num(s.zoom, 1e-4, 1e4), wish: num(s.wish, 1e-4, 1e4, s.zoom), x: num(s.x, -1e6, 1e6), y: num(s.y, -1e6, 1e6) } : null;
const viewOf = (v) => v && typeof v === "object" ? { zoom: num(v.zoom, 1, 400, 1), t0: num(v.t0, 0, 1e6, 0), y: num(v.y, 0, 1e7, 0) } : null;
/** What session.json or the page says, with everything that isn't right left out. `ok(path)`: whether that file may be in it. */
function clean(j, ok = () => true) {
	const seen = new Set(), files = [], list = Array.isArray(j?.files) ? j.files : []; let active = -1;
	for (const [i, f] of list.entries()) {
		if (files.length >= MOST || typeof f?.path !== "string" || f.path.length > 4000 || !path.isAbsolute(f.path) || !DOC.test(f.path) || seen.has(f.path.toLowerCase()) || !ok(f.path)) continue;
		seen.add(f.path.toLowerCase()); if (j.active === i) active = files.length; files.push({ path: f.path, time: num(f.time, 0, 1e6, 0), stage: stageOf(f.stage) });
	}
	return { on: j?.on !== false, opening: j?.opening === true, active, files, view: viewOf(j?.view) };
}

/**
 * file(): session.json. knows(path): whether the page has that file open by right. open(path, text, recent): what Open… does with a file's text; recent: it goes on the recent
 * list too. remember(paths): puts them there. most: bytes of a file. tell(): the page hears that a file was asked for.
 */
function registerSession({ handle, file, knows, open, remember, most, tell }) {
	const lines = new Map(); let kept = null, text = "", damaged = false, running = false, items = [], asked = [];
	const read = () => { let j = null; damaged = false; try { text = fs.readFileSync(file(), "utf8"); j = JSON.parse(text); } catch (e) { text = ""; if (e.code !== "ENOENT") { damaged = true; console.warn("session.json:", e.message); } } return kept = clean(j); };
	const write = () => {
		const s = JSON.stringify(kept); if (s === text) return true; const f = file(), t = `${f}.${process.pid}.tmp`;
		try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(t, s); fs.renameSync(t, f); text = s; return true; } catch (e) { console.warn("session.json:", e.message); return false; }
	};
	/** Files to hand out by number: looked at together, each read when the page asks for it. */
	const offer = (paths, recent, last = []) => { const seen = lookAtAll(paths, true); return paths.map((p, i) => ({ i: items.push({ path: p, seen: seen[i], recent, last: last[i] }) - 1, name: path.basename(p) })); };

	/** One read after the other on each drive, so that a slow one never takes every thread. */
	const inLine = (p, fn) => { const root = rootOf(p), mine = (lines.get(root) ?? Promise.resolve()).then(fn); lines.set(root, mine.catch(() => { })); return mine; };

	handle("session:on", async (on) => { if (!kept) read(); if (typeof on === "boolean") { kept.on = on; if (!on) { kept.files = []; kept.active = -1; } write(); } return kept.on; });
	/**
	* The page has started and the rescued copies are dealt with; `skip`: files that came back from one. Gives { files, active, view, held, damaged, unkept }: held = the files that stay closed
	* because the last start didn't get through; damaged: the list can't be read; unkept: it can't be written.
	*/
	handle("session:start", async (skip) => {
		read(); items = []; running = true; const not = new Set((Array.isArray(skip) ? skip : []).filter((p) => typeof p === "string").map((p) => p.toLowerCase()));
		const { files, active, view } = kept, want = kept.on ? files.map((f, n) => ({ ...f, n })).filter((f) => !not.has(f.path.toLowerCase())) : [];
		if (kept.opening && want.length) { kept.opening = false; kept.files = []; kept.active = -1; write(); remember(want.map((f) => f.path)); return { files: [], active: -1, view: null, held: want.map((f) => path.basename(f.path)), damaged, unkept: false }; }
		kept.opening = want.length > 0; const unkept = !write();
		const out = offer(want.map((f) => f.path), false, want).map((x, k) => ({ ...x, time: want[k].time, stage: want[k].stage }));
		return { files: out, active: want.findIndex((f) => f.n === active), view, held: [], damaged, unkept };
	});
	/** The files the program was started with since the page last asked. */
	handle("session:asked", async () => { const l = asked; asked = []; if (l.length && kept) { kept.opening = true; write(); } return offer(l, true); });
	/** One of them: as Open… gives it, or { why }. */
	handle("session:read", async (i) => {
		const x = Number.isSafeInteger(i) ? items[i] : null; if (!x) throw new Error("That file is no longer waiting."); const s = await x.seen; if (s.why) return { why: s.why };
		try { return open(x.path, words(await inLine(x.path, () => readSlow(x.path, s.stat, most, READ))), x.recent); } catch (e) { return { why: e.code === "ENOENT" ? "It is no longer there." : e.constructor?.name === "Refused" ? e.message : `It could not be read: ${allowed(e)}.` }; }
	});
	/** Everything is open and the program still runs. */
	handle("session:opened", async () => { if (kept) { kept.opening = false; write(); } });
	/** What is open now, in tab order. Files the page doesn't have by right are left out. { waiting: number } is one of last time that isn't open yet: it stays as it was, unless it was opened by hand meanwhile. */
	handle("session:keep", async (o) => {
		if (!running || !kept) return;
		const list = Array.isArray(o?.files) ? o.files : [], open = new Set(list.map((f) => typeof f?.path === "string" ? f.path.toLowerCase() : "")), own = new Set();
		const files = list.map((f) => { const l = Number.isSafeInteger(f?.waiting) ? items[f.waiting]?.last : null; if (!l) return f; if (open.has(l.path.toLowerCase())) return null; own.add(l.path); return { path: l.path, time: l.time, stage: l.stage }; });
		const c = clean({ ...o, files }, (p) => own.has(p) || knows(p)); kept.view = c.view ?? kept.view; kept.files = kept.on ? c.files : []; kept.active = kept.on ? c.active : -1; write();
	});

	return {
		/** What the program was started with, or started again with while it runs: the files among it. */
		ask(argv, cwd) {
			for (const a of Array.isArray(argv) ? argv : []) if (typeof a === "string" && !a.startsWith("-") && DOC.test(a) && asked.length < 40) { const p = path.resolve(typeof cwd === "string" ? cwd : ".", a); if (!asked.some((x) => x.toLowerCase() === p.toLowerCase())) asked.push(p); }
			if (asked.length && running) tell();
		},
		/** A page loads: it asks when it is ready. */
		fresh() { running = false; },
		/** The window closes in the ordinary way. */
		done() { if (kept?.opening) { kept.opening = false; write(); } }
	};
}
module.exports = { registerSession, clean };
