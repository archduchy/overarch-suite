// Safety copies of unsaved work (docs/plan-next.md), the part that writes and reads them. The page sends the text of a doc in pieces; here it goes into a new file beside
// the copies before it, never over one, and never near the owner's own files. What a program that crashed or was ended left behind is offered to the page when it starts.
//   <settings>/recovery/run-…/<tab>-<number>.copy   the doc's text, then one line about it with a fingerprint of the text
//   <settings>/recovery/assets/<fingerprint>.bin    models, pictures and sounds that are not beside a file in the animations folder
//   <settings>/recovery/takes/…                  recorded takes that are in no saved file yet (takes.cjs)
//   <settings>/recovery/offered.json                for how many days each left-over has been offered
// Nothing is thrown away because it can't be read at the moment, because a later Armature wrote it, or because of what the PC's clock says. A version that changes what a
// copy looks like must raise `armature` in its last line: that is how older ones know to keep their hands off.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), util = require("node:util");
const { isId, stat } = require("./shelf.cjs"), { createTakes, beside } = require("./takes.cjs"), base = require("../shared/base.mjs");

const LIMIT = { all: 1073741824, days: 30, step: 7, wait: 1500, text: 52428800, asset: 268435456, sound: 524288000, tabs: 10000, keep: 2 };
const RUN = /^run-\d{8}-\d{6}-[0-9a-f]{8}$/, COPY = /^(\d{1,5})-(\d{1,9})\.copy$/, ASSET = /^([0-9a-f]{64})\.bin$/, HALF = /\.half$/;
const KINDS = { animation: ".r6anim", scene: ".r6scene", draw: ".r6draw" };
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex"), rm = (p) => { try { fs.rmSync(p, { force: true, maxRetries: 3, retryDelay: 20 }); } catch (e) { console.warn("recovery:", e.message); } };
const list = (dir) => { try { return fs.readdirSync(dir); } catch (e) { if (e.code !== "ENOENT") console.warn("recovery:", e.message); return []; } };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

/** A new file that is whole or not there: under another name first, flushed, then renamed, unless nobody wants it any more (`still`). */
async function put(file, parts, still = () => true) {
	const half = `${file}.${crypto.randomBytes(4).toString("hex")}.half`, h = await fs.promises.open(half, "wx");
	try {
		try { for (const p of parts) await h.writeFile(p); await h.sync(); } finally { await h.close(); }
		for (let n = 0; ; n++) try { if (!still()) { rm(half); return; } await fs.promises.rename(half, file); return; } catch (e) { if (!["EPERM", "EBUSY", "EACCES"].includes(e.code) || n >= 20) throw e; await nap(50); }
	} catch (e) { rm(half); throw e; }
}
const ids = (x) => { if (!Array.isArray(x) || x.length > 20000 || !x.every(isId)) throw new Error("not a list of fingerprints"); return [...new Set(x)]; };
const short = (x, n) => typeof x === "string" ? x.slice(0, n) : "";

/** What `fn` gives. Another program (a virus scanner, a backup) may hold a file for a moment: then it is asked again until `until`, and after that the error is thrown. */
async function patient(fn, until) { for (; ;) try { return await fn(); } catch (e) { if (e.code === "ENOENT" || performance.now() >= until) throw e; await nap(100); } }
/**
* A copy: { copy: { body, about } }, or { why } when there is none to be had: "damaged"; "now", it can't be read at this moment; "later", a later version of Armature
* wrote it; "gone". Only what is damaged may be thrown away.
*/
async function look(file, until = 0) {
	let b; try {
		const s = await patient(() => fs.promises.stat(file), until); if (!s.isFile()) return { why: "damaged" }; if (s.size > LIMIT.text + 4194304) return { why: "later" }; // this one never writes so much
		b = await patient(() => fs.promises.readFile(file), until);
	} catch (e) { return { why: e.code === "ENOENT" ? "gone" : "now" }; }
	try {
		const at = b.lastIndexOf(10), body = b.subarray(0, at), j = JSON.parse(b.subarray(at + 1).toString("utf8")); if (at >= 0 && Number.isInteger(j?.armature) && j.armature > base.era()) return { why: "later" };
		if (at < 0 || !j || !(Number.isInteger(j.armature) && j.armature >= 1) || !Object.hasOwn(KINDS, j.kind) || j.sha256 !== hash(body) || !Number.isFinite(j.time)) return { why: "damaged" };
		return { copy: { body, about: { name: short(j.name, 200) || "Untitled", kind: j.kind, path: typeof j.path === "string" ? j.path : null, time: j.time, models: ids(j.models), pictures: ids(j.pictures), sounds: ids(j.sounds ?? []) } } }; // sounds: since 1.3.0
	} catch { return { why: "damaged" }; }
}
const readCopy = async (file) => (await look(file)).copy ?? null;

/**
 * home(): the recovery folder. shelves: { models, pictures } of studio.cjs and { sounds } of sounds.cjs. knows(file): whether the app may write that file again; grant(file): it may.
 * now(): the time, for tests.
 */
function registerRecovery({ handle, home, shelves, knows, grant, now = Date.now }) {
	let run = null, line = Promise.resolve(), told = 0; const assetsDir = () => path.join(home(), "assets");
	/** One thing after the other: a copy being written never meets its own clearing away. */
	const next = (fn) => { const p = line.then(fn); line = p.catch(() => { }); return p; };
	/** Left-overs the page was told of, by number: it names no folder. */
	let left = new Map();
	/** Copies (and folders of them) that couldn't be read when the page started, or that a later version wrote: what they use isn't known, so no model or picture goes meanwhile. */
	let shut = new Set();
	const takes = createTakes({ handle, home, next, left: () => left, knows, grant, stateOf: (l) => stateOf(l), sounds: shelves.sounds, now });
	/** For how many days each left-over ("run/tab") has been offered, and the latest time the clock ever showed then. */
	const offeredFile = () => path.join(home(), "offered.json"); let offered = { high: 0, days: {} };
	const readOffered = () => { const good = (n) => Number.isFinite(n) && n >= 0; try { const j = JSON.parse(fs.readFileSync(offeredFile(), "utf8")); return { high: good(j.high) ? j.high : 0, days: Object.fromEntries(Object.entries(j.days).filter(([, n]) => good(n))) }; } catch { return { high: 0, days: {} }; } };
	/** What is in a folder; null when Windows doesn't say at this moment. */
	const namesIn = async (dir, until) => { try { return await patient(() => fs.promises.readdir(dir), until); } catch (e) { return e.code === "ENOENT" ? [] : null; } };
	const copiesIn = (dir, names = list(dir)) => { const by = new Map(); for (const f of names) { const m = COPY.exec(f); if (m) { if (!by.has(m[1])) by.set(m[1], []); by.get(m[1]).push([Number(m[2]), path.join(dir, f)]); } } for (const l of by.values()) l.sort((a, b) => b[0] - a[0]); return by; };
	const runs = () => list(home()).filter((d) => RUN.test(d)).sort();
	const tidyRun = (dir) => { try { if (dir !== run?.dir) fs.rmdirSync(dir); } catch { /* something is still in it */ } };
	const size = () => { let n = 0; for (const d of [...runs(), "assets"]) for (const f of list(path.join(home(), d))) n += stat(path.join(home(), d, f))?.size ?? 0; return n; };

	/** Whether a model, picture or sound waits here for its copy. */
	const kept = (id) => stat(path.join(assetsDir(), `${id}.bin`))?.isFile() === true;
	/** Everything a left-over needs, and the ones nobody needs any more taken away. */
	async function sweepAssets() {
		const have = list(assetsDir()); if (!have.length) return; if (shut.size) { for (const f of have) if (HALF.test(f)) rm(path.join(assetsDir(), f)); return; }
		const used = new Set(); for (const t of run?.tabs.values() ?? []) for (const u of t.uses) for (const id of u) used.add(id);
		for (const l of left.values()) for (const id of [...l.about?.models ?? [], ...l.about?.pictures ?? [], ...l.about?.sounds ?? []]) used.add(id);
		for (const f of have) if (HALF.test(f) || ASSET.test(f) && !used.has(ASSET.exec(f)[1])) rm(path.join(assetsDir(), f));
	}
	/** The same work as in the file it came from, apart from when it was saved and by whom: the program ended right after saving. "lacks": in the text only, for a model, picture or sound kept here never got beside that file. */
	async function same(copy) {
		const { about, body } = copy; if (!about.path || !knows(about.path, about.kind)) return false;
		let equal; try { const strip = (j) => { delete j.meta.modified; delete j.meta.ownerEdited; return j; }; equal = util.isDeepStrictEqual(strip(JSON.parse(body)), strip(JSON.parse((await fs.promises.readFile(about.path, "utf8")).replace(/^\uFEFF/, "")))); } catch { return false; } if (!equal) return false;
		for (const [shelf, some] of [[shelves.models, about.models], [shelves.pictures, about.pictures], [shelves.sounds, about.sounds]]) for (const id of some) if (kept(id) && !await beside(about.path, shelf, id)) return "lacks"; return true;
	}

	/**
	* The page has started: its copies go into a new folder, and it hears what earlier ones left: { left, went }. In left, each with its number n: { name, kind, path, state, time },
	* with `older` when a newer copy of it is there that can't be had (why, see `look`); or only { why }. went: the names of those that went because all together were too large.
	*/
	handle("recovery:start", async () => next(async () => {
		run = null; left = new Map(); shut = new Set(); fs.mkdirSync(home(), { recursive: true });
		const d = new Date(now()), two = (n) => String(n).padStart(2, "0"), all = [], went = [], until = performance.now() + LIMIT.wait, blind = (dir) => { shut.add(dir); all.push({ key: null, dir, files: [], kept: new Set([dir]), time: 0, about: null, why: "now", days: null, bytes: 0 }); };
		// Days since the last offer count, a week at most each time, and none while the clock is behind what it once was: a clock that is wrong for a while can't make anything old.
		offered = readOffered(); const passed = Math.min(Math.max((now() - offered.high) / 864e5, 0), LIMIT.step);
		const there = await namesIn(home(), until); if (!there) blind(home()); for (const f of there ?? []) if (HALF.test(f)) rm(path.join(home(), f));
		const recorded = await takes.find(until);
		for (const r of (there ?? []).filter((x) => RUN.test(x)).sort()) {
			const dir = path.join(home(), r), names = await namesIn(dir, until); if (!names) { blind(dir); continue; } for (const f of names) if (HALF.test(f)) rm(path.join(dir, f));
			for (const [tab, files] of copiesIn(dir, names)) {
				const key = `${r}/${tab}`, kept = new Set(); let copy = null, why = null;
				for (const [, f] of files) { const got = await look(f, until); if ((copy = got.copy ?? null)) break; if (got.why === "gone") continue; if (got.why !== "damaged") { kept.add(f); shut.add(f); } if (why !== "now" && (why !== "later" || got.why === "now")) why = got.why; }
				const one = { key, dir, files: files.map(([, f]) => f), kept, time: copy?.about.time ?? stat(files[0][1])?.mtimeMs ?? 0, about: copy?.about ?? null, why, days: Object.hasOwn(offered.days, key) ? offered.days[key] : null, bytes: files.reduce((n, [, f]) => n + (stat(f)?.size ?? 0), 0) };
				if (!copy && !why) continue; // all of it went away meanwhile
				const saved = copy ? await same(copy) : false; if (saved === true) { if (!why) { one.files.forEach(rm); continue; } one.about = null; }
				if (saved === "lacks") { one.lacks = true; one.about = { ...copy.about, time: Math.max(copy.about.time, stat(copy.about.path)?.mtimeMs ?? 0) }; } // it goes back into that file, though the file is newer
				if (one.about && recorded.by.has(key)) { one.takes = recorded.by.get(key); recorded.by.delete(key); one.days = null; } // recorded takes never grow too old
				if (one.days !== null && !kept.size && (one.days += passed) >= LIMIT.days) { one.files.forEach(rm); continue; }
				all.push(one);
			}
			tidyRun(dir);
		}
		all.push(...[...recorded.by.values()].map(takes.alone), ...recorded.bad.map(takes.unread));
		// Too large together: only what was offered before may go, the oldest first; never the last one there is.
		all.sort((a, b) => b.time - a.time); const stays = new Set(all.filter((l) => l.days === null || l.kept.size)); let room = LIMIT.all; for (const l of stays) if (!l.kept.size) room -= l.bytes;
		for (const l of all) if (!stays.has(l)) { if ((room -= l.bytes) < 0 && stays.size) { l.files.forEach(rm); tidyRun(l.dir); if (l.about) went.push(l.about.name); } else stays.add(l); }
		for (const l of all) if (stays.has(l)) left.set(++told, l);
		if (!left.size) rm(offeredFile());
		await sweepAssets();
		run = { dir: path.join(home(), `run-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${crypto.randomBytes(4).toString("hex")}`), tabs: new Map(), job: null, count: 0 }; takes.start(path.basename(run.dir));
		return { went, left: [...left].map(([n, l]) => ({ n, time: l.time, ...l.about ? { name: l.about.name, kind: l.about.kind, path: l.about.path, state: stateOf(l), older: l.why, ...l.lacks ? { lacks: true } : {}, ...l.takes ? { takes: takes.count(l), size: takes.bytes(l), alone: l.alone === true } : {} } : { why: l.why } })) };
	}));
	/** The owner sees the left-overs now: from here on their days count. One that can't be had now hasn't been offered. */
	handle("recovery:shown", async () => next(async () => {
		const days = {}; for (const l of left.values()) if (l.key) { if (!l.kept.size) days[l.key] = l.days ?? 0; else if (l.days !== null) days[l.key] = l.days; }
		offered = { high: Math.max(offered.high, now()), days }; try { await put(offeredFile(), [JSON.stringify(offered)]); } catch (e) { console.warn("recovery:", e.message); /* then they only stay longer */ }
	}));
	/** "never": in no file yet. "back": it can go back to its file. "newer", "gone", "strange": why it can't. */
	const stateOf = ({ about }) => { if (!about.path) return "never"; if (!knows(about.path, about.kind)) return "strange"; const s = stat(about.path); return !s?.isFile() ? "gone" : s.mtimeMs > about.time ? "newer" : "back"; };

	const tabOf = (tab) => { if (!run) throw new Error("no copies are kept now"); if (!Number.isSafeInteger(tab) || tab < 1 || tab > LIMIT.tabs) throw new Error("not a tab"); return tab; };
	/** A copy of a tab in pieces: begin, any number of parts, end. A new begin throws away one that never ended. */
	handle("recovery:begin", async (tab) => { tabOf(tab); run.job = { n: ++run.count, tab, parts: [], size: 0, time: now() }; return run.job.n; });
	handle("recovery:part", async (n, text) => {
		const j = run?.job; if (!j || j.n !== n) return false; if (typeof text !== "string") throw new Error("not text");
		const b = Buffer.from(text); if ((j.size += b.length) > LIMIT.text) { run.job = null; throw new Error("this project is too large to keep a copy of"); } j.parts.push(b); return true;
	});
	/** Gives the fingerprints of models, pictures or sounds that could not be kept (an empty list as a rule), or null when the copy was called off meanwhile. */
	handle("recovery:end", async (n, about) => {
		const j = run?.job, mine = run; if (!j || j.n !== n) return null; run.job = null; if (!about || !Object.hasOwn(KINDS, about.kind)) throw new Error("not a kind of file");
		const models = ids(about.models), pictures = ids(about.pictures), sounds = ids(about.sounds ?? []), t = mine.tabs.get(j.tab) ?? { off: 0, uses: [] }; mine.tabs.set(j.tab, t); const off = t.off;
		return next(async () => {
			if (t.off !== off || mine !== run) return null;
			await fs.promises.mkdir(mine.dir, { recursive: true }); const lost = [];
			for (const [shelf, some] of [[shelves.models, models], [shelves.pictures, pictures], [shelves.sounds, sounds]]) for (const id of some) {
				// one that lies beside a file outside the animations folder goes along too: after a new start the app may not know that place any more
				let bytes = shelf.picked(id); const away = bytes ? null : shelf.away(id), to = path.join(assetsDir(), `${id}.bin`), has = stat(to); if (!bytes && !away || has && (!bytes || has.size === bytes.length)) continue;
				if (size() + (bytes?.length ?? stat(away)?.size ?? 0) > LIMIT.all) { lost.push(id); continue; }
				if (!bytes) { try { bytes = await patient(() => fs.promises.readFile(away), performance.now() + 500); } catch { /* gone, or held by another program: the next copy tries again */ } if (!bytes || hash(bytes) !== id) { lost.push(id); continue; } }
				await fs.promises.mkdir(assetsDir(), { recursive: true }); await put(to, [bytes]);
			}
			const h = crypto.createHash("sha256"); for (const p of j.parts) h.update(p);
			// 2: 1.1.0 can't open what is in it, 3: 1.2.0 neither (docs/120-contract.md, 2.1), so it must leave the copy alone
			const number = Number(/^\{"schema":(\d+)/.exec(j.parts[0]?.subarray(0, 40).toString("latin1"))?.[1]), line = { armature: base.era(number, about.kind === "draw"), name: short(about.name, 200), kind: about.kind, path: typeof about.path === "string" ? about.path : null, time: j.time, models, pictures, ...sounds.length ? { sounds } : {}, sha256: h.digest("hex") };
			await put(path.join(mine.dir, `${j.tab}-${j.n}.copy`), [...j.parts, "\n" + JSON.stringify(line)], () => t.off === off && !mine.over);
			t.uses = [new Set([...models, ...pictures, ...sounds]), ...t.uses].slice(0, LIMIT.keep);
			for (const [, f] of (copiesIn(mine.dir).get(String(j.tab)) ?? []).slice(LIMIT.keep)) rm(f);
			if (t.off !== off || mine.over) { clear(mine, j.tab); return null; }
			if (mine === run) await sweepAssets(); return lost; // once the page is gone nobody here knows what its copies use
		});
	});
	function clear(r, tab) { for (const [, f] of copiesIn(r.dir).get(String(tab)) ?? []) rm(f); const t = r.tabs.get(tab); if (t) t.uses = []; }
	/** The tab was saved or closed: its copies go at once, also one that is just being written. */
	handle("recovery:clear", async (tab) => {
		tabOf(tab); if (run.job?.tab === tab) run.job = null; const t = run.tabs.get(tab), r = run; if (!t) return; t.off++; clear(r, tab); await next(async () => { if (r === run) { await sweepAssets(); try { fs.rmdirSync(r.dir); } catch { /* others are in it */ } } });
	});

	/** The left-overs that nobody has restored or thrown away yet, for Open Save…: { items: [{ n, name, kind, path, time }], bad }; bad: how many can't be read now. */
	handle("recovery:left", async () => next(async () => { const l = [...left]; return { items: l.filter(([, x]) => x.about).map(([n, x]) => ({ n, name: x.about.name, kind: x.about.kind, path: x.about.path, time: x.time })).sort((a, b) => b.time - a.time), bad: l.filter(([, x]) => !x.about && x.why !== "damaged").length }; }));
	/** The text of a left-over; `aside`: as a copy that belongs to no file, so the app gets no right to write the file it came from. Its models and pictures wait in memory then, as if they had just been picked. */
	handle("recovery:take", async (n, aside) => next(async () => {
		const l = left.get(n), until = performance.now() + LIMIT.wait, busy = "can't be read right now. Another program may be using it."; if (!l?.about) throw new Error("That copy is no longer there."); if (l.takes) await takes.heal(l, kept); if (l.alone) return takes.take(l, aside === true, until);
		let copy = null; for (const f of l.files) {
			const got = await look(f, l.kept.has(f) ? 0 : until); if ((copy = got.copy ?? null)) { l.kept.delete(f); shut.delete(f); break; }
			if (got.why === "now" && !l.kept.has(f)) throw new Error(`That copy ${busy}`); // never an older one in its place without a word
		}
		if (!copy) throw new Error("That copy can't be read any more."); let lost = 0;
		const { about, body } = copy, state = aside === true ? "aside" : stateOf(l.lacks ? l : copy), folder = about.path && knows(about.path, about.kind) ? path.join(path.dirname(about.path), "assets") : null;
		for (const [shelf, some] of [[shelves.models, about.models], [shelves.pictures, about.pictures], [shelves.sounds, about.sounds]]) for (const id of some) {
			const from = [path.join(assetsDir(), `${id}.bin`), ...folder && state !== "back" ? shelf.names(id).map((f) => path.join(folder, f)) : []];
			let found = false; for (const f of from) {
				const s = stat(f); if (!s?.isFile() || s.size > (shelf === shelves.sounds ? LIMIT.sound : LIMIT.asset)) continue; let b; try { b = await patient(() => fs.promises.readFile(f), until); } catch (e) { if (e.code === "ENOENT") continue; throw new Error(`A model, picture or sound in it ${busy}`); }
				if (hash(b) === id) { shelf.take(b); found = true; break; }
			}
			if (!found && !(state === "back" && shelf.names(id).some((f) => stat(path.join(folder, f))))) try { if (!shelf.find(id, null)) lost++; } catch { /* it is there, but held: the page says so if it stays that way */ }
		}
		if (state === "back") grant(about.path);
		return { text: body.toString("utf8"), path: state === "back" ? about.path : null, kind: about.kind, name: about.name, state, lost, ...l.takes ? { takes: true } : {} };
	}));
	/** A left-over is thrown away, or its work is safe in this run's own copies. A copy of it that nobody could read stays for the next start; `but`: so do its recorded takes. */
	handle("recovery:drop", async (n, but) => next(async () => { const l = left.get(n); if (!l) return; left.delete(n); l.files.filter((f) => !l.kept.has(f)).forEach(rm); if (but !== true) takes.drop(l); tidyRun(l.dir); await sweepAssets(); }));

	return {
		/** The page is gone without having closed: what it kept stays for the next one. */
		gone() { run = null; takes.gone(); },
		/** Recorded takes of the page that is gone, put into their documents without it (takes.cjs). */
		putIn: takes.putIn, forgetTakes: () => takes.forget(),
		/** The window closes and every question about unsaved work was answered. */
		done() { takes.done(); const r = run; run = null; if (r) wipe(r); },
		/**
		* This run's copies, for crash-save.cjs; it stays good when the page is gone. read: the newest whole one of each tab, { tab, about, text }, or { tab, busy } while another program holds it. asset: the bytes of a model, picture or
		* sound that was kept with them. clear: that tab's work is safe in its file. end: nobody wants any of them.
		*/
		kept() {
			const r = run; if (!r) return null; return {
				read: () => next(async () => { const out = [], until = performance.now() + LIMIT.wait; for (const [tab, files] of copiesIn(r.dir)) for (const [, f] of files) { const { copy, why } = await look(f, until); if (copy || why === "now") { out.push({ tab: Number(tab), ...copy ? { about: copy.about, text: copy.body.toString("utf8") } : { busy: true } }); break; } } return out; }),
				asset: (id) => { const f = path.join(assetsDir(), `${id}.bin`); return isId(id) && stat(f) ? fs.readFileSync(f) : null; },
				clear: (tab) => next(async () => { const t = r.tabs.get(tab); if (t) t.off++; clear(r, tab); if (!list(r.dir).length) tidyRun(r.dir); }),
				end: () => { r.over = true; return next(async () => { if (run === r) run = null; wipe(r); }); }
			};
		}
	};
	function wipe(r) { r.over = true; for (const f of list(r.dir)) if (COPY.test(f) || HALF.test(f)) rm(path.join(r.dir, f)); try { fs.rmdirSync(r.dir); } catch { /* not there, or not empty */ } if (!left.size && !shut.size) { const d = assetsDir(); for (const f of list(d)) if (ASSET.test(f) || HALF.test(f)) rm(path.join(d, f)); } }
}
module.exports = { registerRecovery, readCopy, LIMIT };
