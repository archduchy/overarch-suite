// When Armature itself breaks: the page stops or hangs, or a fault comes up in the main process. Before anything closes, Windows' own box asks about the unsaved work, and Save takes the newest whole
// safety copy of it (recovery.cjs), because the page can't be asked any more. It goes into the file the way the page's own save puts it there: the same text, the same writing, its models, pictures and sounds beside it.
// Nothing goes away before that is surely on the disk. Whatever ends this in another way (the box closed by its X, a write refused, a fault in here) leaves the copies for the next start.
// What ends the whole program at once (Task Manager, a power cut) can't be asked about: then recovery.cjs alone offers the copies.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { stat } = require("./shelf.cjs");

/** hurry: ms a page that hangs gets for its last copies. fresh: a copy younger than that is as new as copies get (WHEN.most in renderer/studio/recovery.js). lines: files named in a box. log: bytes, entries: of one run. */
const LIMIT = { hurry: 2000, fresh: 10000, lines: 8, log: 262144, entries: 50 };
/** Which question stands when two things break: the worse one. */
const WORSE = { hangs: 1, stopped: 2, fault: 3 };
const SAVE = "Save", DROP = "Don't Save", BACK = "Cancel", OPEN = "Open It Again", CLOSE = "Close Armature", WAIT = "Wait", AGAIN = "Try Again", PLACE = "Choose a Place", RETURN = "Back";
const print = (t) => crypto.createHash("sha256").update(t.replace(/^\uFEFF/, "")).digest("hex"), sameName = (f) => path.resolve(f).toLowerCase();
/** What a file holds; null when it isn't there. */
const textIn = (file) => { try { return fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
const now12 = (ms) => { const d = new Date(ms), h = d.getHours(); return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const long = (ms) => { const s = Math.round(ms / 1000), [n, w] = s < 60 ? [s, "second"] : s < 5400 ? [Math.round(s / 60), "minute"] : s < 172800 ? [Math.round(s / 3600), "hour"] : [Math.round(s / 86400), "day"]; return `${n} ${w}${n === 1 ? "" : "s"}`; };
const WHY = { ENOSPC: "The disk is full.", EACCES: "Windows does not allow it.", EPERM: "Windows does not allow it.", EBUSY: "Another program is using the file.", ENOENT: "Its folder is not there any more.", EROFS: "The disk can only be read." };
const dot = (t) => /[.!?]$/.test(t) ? t : `${t}.`, whyOf = (e) => WHY[e.code] ?? dot(e.message);
/** What takes.cjs says about a recording it can't read. */
const TAKES = { damaged: "It is damaged on the disk.", later: "A later version of Armature recorded it.", now: "It can't be read right now. Another program may be using it." };

/**
 * Which faults of the main process are so serious that it has to close. An exception nobody caught left some piece of work half done, and nobody knows which: yes. One of a connection (a program that talked to
 * Armature hung up) only ends that connection: no. A promise nobody waited for that was refused is one job that failed by itself, and everything else goes on: no.
 */
const LINE = new Set(["ECONNRESET", "ECONNABORTED", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "ENOTCONN", "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN", "EOF"]), TALK = new Set(["read", "write", "writev", "connect", "shutdown"]);
const serious = (kind, e) => kind !== "promise" && !(LINE.has(e?.code) && TALK.has(e?.syscall));
/** A fault for the log, without anything out of a document: a parser's message quotes what it read, so only messages of the engine and of Windows are written whole. */
function told(e) {
	if (!(e instanceof Error)) return `something that is no error (${typeof e})`; const line = (s) => String(s).replace(/\s+/g, " ").slice(0, 300);
	const says = e instanceof SyntaxError ? "" : typeof e.code === "string" && e.syscall || [TypeError, RangeError, ReferenceError].some((T) => e instanceof T) ? line(e.message) : line(String(e.message).replace(/"[^"]*"?|'[^']*'?|`[^`]*`?/g, "…"));
	return [`${line(e.name)}${typeof e.code === "string" ? ` ${line(e.code)}` : ""}${says ? `: ${says}` : ""}`, ...String(e.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 12).map((l) => `    ${line(l.trim())}`)].join("\n");
}

/**
 * dialog: Windows' boxes. window(): the window, or null. files(): what the page has open, { path, dirty, takes, tab, name }. copies(): recovery.cjs. shelves(): { models, pictures, sounds }.
 * textFor(text, file, fresh): a copy's text as a save writes it into that file; fresh: into another one than its own. write(file, body, check): the program's own way of writing; check() throws right before the file is replaced.
 * place(name, text, from, others): the Save box, null when it was cancelled. log(): the file for faults, `version` goes into it. ready(): whether Windows' boxes can be shown yet.
 * again(): opens the page anew. shut(): closes the window the ordinary way, the page asks. close(fault): closes the program. quiet: it runs without a window for Claude, so nobody is asked.
 */
function createCrashSave({ dialog, window, files, copies, shelves, textFor, write, place, log, version, ready, again, shut, close, quiet = false, now = Date.now }) {
	/** The question that stands, one at a time. */
	let job = null, over = false, begun = false, asks = 0, reply = null, written = 0;
	/** By file: a fingerprint of the text the page knows as the one on the disk, and from when the text is that Armature last wrote into it itself (0: it only read it). */
	const seen = new Map(), due = new Set();

	// ---- what each file held when the page took it, so that nothing another program wrote since is ever replaced
	const openAs = (file) => files().filter((f) => f.path !== null && sameName(f.path) === sameName(file));
	/** The page reads a file. One that is open already stays as it is in its tab, so what it was taken from counts on, unless it was told to read it again (`rereads`). */
	function read(file, text) { const k = sameName(file), open = openAs(file); if (open.length && !(due.has(k) && !open.some((f) => f.dirty))) return; due.delete(k); seen.set(k, { print: print(text), wrote: 0 }); }
	/** Armature wrote it for the page; without a text: what is in it now. `since`: when that text came from the page. A copy begun while it was still being written holds newer work than the file. */
	function wrote(file, text, since = now()) { if (text === undefined) granted(file); else seen.set(sameName(file), { print: print(text), wrote: 0 }); const s = seen.get(sameName(file)); if (s) s.wrote = since; }
	/** Work from a safety copy belongs to this file again (recovery.cjs has looked whether the file is older). */
	function granted(file) { let text = null; try { text = textIn(file); } catch (e) { console.warn("crash-save:", e.message); } if (text === null) seen.delete(sameName(file)); else seen.set(sameName(file), { print: print(text), wrote: 0 }); }

	// ---- the log
	function note(what) {
		if (++written > LIMIT.entries) return; const file = log(), d = new Date(now()), two = (n) => String(n).padStart(2, "0"); fs.mkdirSync(path.dirname(file), { recursive: true });
		if ((stat(file)?.size ?? 0) > LIMIT.log) fs.writeFileSync(file, fs.readFileSync(file, "utf8").slice(-LIMIT.log / 2).replace(/^[^\n]*\n/, ""));
		fs.appendFileSync(file, `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${now12(d)}, Armature ${version}, ${what}\n`);
	}
	/** note() for places that have to go on when even the log can't be written: then the console says so. */
	const noted = (what) => { try { note(what); } catch (e) { console.warn("faults.log:", e.message, "/", what); } };

	// ---- asking
	/** One box of Windows'. Gives the button's text, "" when it was closed by its X or Escape (unless `cancel` names a button for that), null when something took it away. */
	async function box(me, { cancel, ...q }) {
		const turn = me.turn = new AbortController(), w = window(), at = cancel === undefined ? q.buttons.length : q.buttons.indexOf(cancel), o = { title: "Armature", defaultId: 0, ...q, cancelId: at, noLink: true, signal: turn.signal };
		const gone = new Promise((r) => turn.signal.addEventListener("abort", () => r(null), { once: true }));
		try { const r = await Promise.race([w && !w.isDestroyed() ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o), gone]); return r === null || turn.signal.aborted ? null : q.buttons[r.response] ?? ""; } finally { if (me.turn === turn) me.turn = null; }
	}
	/** The page gets a moment to bring its copies up to date. True: everything that is unsaved is in them now. */
	const hurry = () => new Promise((r) => {
		const w = window(); if (!w || w.isDestroyed() || w.webContents.isCrashed()) { r(false); return; }
		const n = ++asks, end = (ok) => { clearTimeout(timer); if (reply?.n === n) reply = null; r(ok); }, timer = setTimeout(() => end(false), LIMIT.hurry); reply = { n, end }; w.webContents.send("recovery:now", n);
	});

	/** The unsaved files with the newest whole copy of each. */
	async function look(me) {
		const by = new Map((await me.kept?.read() ?? []).map((c) => [c.tab, c]));
		for (const f of me.files) { f.copy = f.dirty ? by.get(f.tab) ?? null : null; if (f.copy?.about) f.about = f.copy.about; }
		return me.files.filter((f) => f.dirty || f.takes);
	}
	const canSave = (f) => f.copy !== null || f.takes && !!copies()?.putIn;
	/** Only its recorded takes can be saved: the copy of everything else that was changed in it is missing. */
	const bare = (f) => f.dirty && f.copy === null && canSave(f);
	const START = { stopped: "The window stopped working. ", fault: "Armature ran into a fault and has to close. ", hangs: "" };
	function question(kind, list, whole) {
		const can = list.filter(canSave), lost = list.filter((f) => !canSave(f)), one = can.length === 1, lines = [], poor = can.filter(bare), old = (f) => !whole && f.copy?.about && now() - f.copy.about.time > LIMIT.fresh;
		const age = (f) => `from ${now12(f.copy.about.time)}, ${long(now() - f.copy.about.time)} ago`;
		if (!one) { for (const f of can.slice(0, LIMIT.lines)) lines.push(`"${f.name}"${f.takes ? ", with its recorded takes" : ""}${old(f) ? `: the copy is ${age(f)}` : ""}`); if (can.length > LIMIT.lines) lines.push(`and ${can.length - LIMIT.lines} more`); lines.push(""); }
		else if (can[0].takes) lines.push("Its recorded takes are put into it, each on a track of its own.");
		if (one && old(can[0])) lines.push(`Armature's copy of it is ${age(can[0])}. Anything changed after that is not in it.`); else if (can.some(old)) lines.push("Anything changed after a copy was made is not in it."); else if (!whole && poor.length < can.length) lines.push(`${poor.length ? "Of the others, only" : "Only"} the last few seconds may be missing.`);
		for (const f of poor.slice(0, LIMIT.lines)) lines.push(`Of ${unsaved(f)} only the recorded takes can be saved: there is no copy of its other changes.`);
		for (const f of lost.slice(0, LIMIT.lines)) lines.push(`${unsaved(f)} can't be saved: there is no copy of ${f.takes && !f.dirty ? "its recorded takes" : "its last changes"}.`);
		return { type: kind === "hangs" ? "warning" : "error", message: `${START[kind]}Save changes to ${one ? `"${can[0].name}"` : `${can.length} files`} before closing?`, detail: lines.join("\n"), buttons: kind === "stopped" ? [SAVE, DROP, OPEN] : kind === "hangs" ? [SAVE, DROP, BACK] : [SAVE, DROP], ...kind === "hangs" ? { cancel: BACK } : {} };
	}
	const unsaved = (f) => `"${f.name}"`;
	/** Nothing is unsaved, or there is no copy of it: what is to be said then. */
	function plain(kind, lost) {
		const gone = lost.length ? `The last changes to ${lost.slice(0, LIMIT.lines).map(unsaved).join(", ")} can't be saved: the window stopped before there was a copy of them. ` : "";
		if (kind === "stopped") return { type: "error", message: "The window stopped working.", detail: `${gone}${gone ? "" : "Armature keeps copies of unsaved work and offers them when the window opens again; only the last few seconds may be missing. "}The files on disk are as you last saved them.`, buttons: [OPEN, CLOSE], cancel: CLOSE };
		return { type: "error", message: `${START.fault}`.trim(), detail: `${gone.replace("the window stopped before there was", "there is no")}What happened is written in faults.log in Armature's settings folder.`, buttons: [CLOSE], cancel: CLOSE };
	}

	// ---- saving
	/** Beside a file: what its document needs, from the shelves or from what recovery.cjs kept, and surely on the disk. `parts`: [shelf, ids, what they are, a recorded take to be made into its sound file first]. */
	function keep(file, parts, me) {
		for (const [shelf, ids, what, take] of parts) {
			if (!ids.length) continue; let lost;
			try { if (take) shelf.take(take.bytes); lost = shelf.keep(file, ids); const kept = lost.filter((id) => { const b = me.kept?.asset(id); return b && shelf.take(b).id === id; }); if (kept.length) lost = [...lost.filter((id) => !kept.includes(id)), ...shelf.keep(file, kept)]; } catch (e) { throw new Error(`It was saved, but not its ${what}: ${whyOf(e)}`); }
			if (lost.length) throw new Error(`It was saved, but ${lost.length === 1 ? `one of its ${what} is` : `${lost.length} of its ${what} are`} nowhere to be found.`);
		}
	}
	/** Why the copy can't go into its own file: { says } asks for another place, { done: true }: the page's last save came after the copy. null: it can. */
	function against(f, base) {
		const text = textIn(f.path), known = seen.get(sameName(f.path)); if (text === null) return stat(path.dirname(f.path))?.isDirectory() ? null : { says: `The folder of "${f.name}" is not there any more.`, more: "Pick another place for it." };
		if (base !== null) return text === base ? null : { says: `"${f.name}" was changed by something else just now.` };
		if (known?.print !== print(text)) return { says: `"${f.name}" was changed by something else since it was opened.` };
		return known.wrote > f.copy.about.time ? { done: true } : null;
	}
	/** The place the owner picks: null is a way back to the question. */
	async function placeFor(me, f, text, no) {
		for (let first = no?.says; ;) {
			if (first) { const a = await box(me, { type: "warning", message: first, detail: first !== no?.says ? "" : no.more ?? "Your version goes into a file of its own, so neither is lost.", buttons: [PLACE, RETURN], cancel: RETURN }); if (a !== PLACE) return null; }
			let name = f.name; if (f.path !== null) for (let n = 2; fs.existsSync(path.join(path.dirname(f.path), name + path.extname(f.path))); n++) name = `${f.name} ${n}`;
			try { return await place(name, text, f.path, me.open.filter((p) => f.path === null || sameName(p) !== sameName(f.path))); } catch (e) { first = e.message; }
		}
	}
	/** Why recorded takes could not be put in, for the box. They stay, and are offered at the next start. */
	const noTakes = (bad, some) => { const why = bad[0]?.why; return `${some ? bad.length === 1 ? "one of its recordings" : `${bad.length} of its recordings` : "its recorded takes"} could not be put in${why ? `: ${TAKES[why] ?? dot(why)}` : "."}`; };
	/** One file. False: the owner went back. What fails is thrown, and its copy stays. `put`: its text with the recorded takes that could be put in, `bad`: the recordings that could not (both from takes.cjs). */
	async function saveOne(me, f, put, bad) {
		if (f.copy?.busy) throw new Error("Armature's copy of it can't be read right now. Another program may be using it."); if (f.written === undefined && f.takes && !f.copy && !put) { const no = noTakes(bad, false); throw new Error(no[0].toUpperCase() + no.slice(1)); }
		const good = f.written !== undefined ? f.written : put ?? null, text = good?.text ?? f.copy?.text, base = f.copy ? null : f.base; let file = f.path, why = null, done = f.written !== undefined; // the text is in the file already, only what lies beside it failed: never put the takes in twice
		if (!done && file !== null) { const no = against(f, base); if (no?.done && !good) done = true; else if (no) { why = no.says ? no : { says: `"${f.name}" was saved once more just now.` }; file = null; } }
		for (; !done;) {
			const fresh = file === null; if (fresh && (file = await placeFor(me, f, text, why)) === null) return false; const body = textFor(text, file, fresh);
			try { await write(file, body, fresh ? null : () => { const no = against(f, base); if (no) throw Object.assign(new Error(no.says ?? "saved meanwhile"), { against: no }); }); } catch (e) { if (!e.against) throw e; if (e.against.done && !good) break; why = e.against.says ? e.against : { says: `"${f.name}" was saved once more just now.` }; file = null; continue; } // the page's own save was still being written
			if (textIn(file) !== body) throw new Error("What is on the disk now is not what was written."); done = true; f.written = good;
			if (good) try { await good.named(file); } catch (e) { noted(`a recording could not note where it went: ${told(e)}`); }
			if (fresh) { Object.assign(f, { path: file, name: path.basename(file, path.extname(file)) }); me.open.push(file); }
		}
		if (good?.sounds.length) f.sounds = good.sounds; const { models, pictures, sounds } = shelves(), made = new Set(f.sounds.map((s) => s.id)), { about } = f;
		if (about) { keep(file, [[models, about.models ?? [], "models"], [pictures, about.pictures ?? [], "pictures"], [sounds, (about.sounds ?? []).filter((id) => !made.has(id)), "sounds"]], me); await me.kept.clear(f.tab); Object.assign(f, { dirty: false, copy: null, about: null }); }
		keep(file, f.sounds.map((s) => [sounds, [s.id], "sounds", s]), me); // a take is made into its sound file when it is asked for, and can be large: one is written and let go of before the next
		if (good) { good.done(); Object.assign(f, { takes: false, sounds: [] }); if (good.broken) me.silent.push(f.name); }
		if (f.takes || bad.length) { Object.assign(f, { takes: true, written: undefined }); throw new Error(`It was saved, but ${noTakes(bad, good !== null)}`); }
		return true;
	}
	/** All of them: { back } or { failed: [[name, why]] }. */
	async function saveAll(me, list) {
		const failed = []; let puts = [];
		if (list.some((f) => f.takes && f.written === undefined)) try {
			for (const f of list) if (f.takes) { if (f.copy && !f.copy.busy && f.path !== null && against(f, null)?.done) f.copy = null; f.base = f.copy || f.path === null ? null : textIn(f.path); } // a file saved after its copy, or never changed: the takes go into what it holds now
			puts = await copies().putIn((tab) => { const f = list.find((x) => x.tab === tab); return f?.copy?.text ?? f?.base ?? null; });
		} catch (e) { puts = [{ tab: null, why: whyOf(e) }]; }
		for (const f of list) try { const own = f.takes ? puts.filter((p) => p.tab === f.tab || p.tab === null) : []; if (!await saveOne(me, f, own.find((p) => !p.why), own.filter((p) => p.why))) return { back: true }; } catch (e) { failed.push([f.name, whyOf(e)]); noted(`saving after a fault failed: ${told(e)}`); }
		return { failed };
	}

	/** The whole talk. Gives "again", "close", "shut" or "wait". */
	async function talk(me) {
		let closing = false, whole = false, hurried = false;
		for (; ;) {
			const { kind } = me; if (kind === "hangs" && !closing) {
				const a = await box(me, { type: "warning", message: "Armature does not respond.", detail: me.files.length ? "It may still be busy. If you close it, you are asked about your unsaved work first." : "It may still be busy. If you close it now, the copies it kept of unsaved work are offered at the next start; the last few seconds may be missing.", buttons: [WAIT, CLOSE], cancel: WAIT });
				if (me.kind !== kind) continue; if (a !== CLOSE) return "wait"; closing = true;
			}
			if (kind !== "stopped" && !hurried) { hurried = true; whole = !me.gone && await hurry(); if (!me.gone) me.files = unsavedNow(me); } if (me.gone) whole = false;
			const list = await look(me), can = list.filter(canSave); if (me.kind !== kind) continue;
			if (!can.length && kind === "hangs") { if (!list.length) return "close"; const a = await box(me, { type: "warning", message: `The last changes to ${list.length === 1 ? unsaved(list[0]) : `${list.length} files`} can't be saved.`, detail: `There is no copy of them yet, and the window does not answer.${list.length > 1 ? `\n${list.slice(0, LIMIT.lines).map(unsaved).join(", ")}` : ""}`, buttons: [CLOSE, BACK], cancel: BACK }); if (a === null && me.kind !== kind) continue; return a === CLOSE ? "close" : a === null ? "shut" : "wait"; }
			if (!can.length) { const a = await box(me, plain(kind, list)); if (a === null && me.kind !== kind) continue; return a === OPEN ? "again" : "close"; }
			const a = await box(me, question(kind, list, whole)); if (a === null) { if (me.kind !== kind) continue; return "shut"; } // the page answers again, so it asks itself
			if (a === BACK) return "wait"; if (a === OPEN) return "again"; if (a === "") return "close"; if (a === DROP) { await me.kept?.end(); copies()?.forgetTakes?.(); return "close"; }
			me.decided = true;
			for (; ;) {
				me.saving = true; const r = await saveAll(me, me.files.filter((f) => (f.dirty || f.takes) && canSave(f))).finally(() => { me.saving = false; }); if (r.back) { me.decided = false; break; } const silent = me.silent.slice(0, LIMIT.lines).map((n) => `A part of what was recorded for "${n}" was damaged on the disk. It is silent in the saved file.`).join("\n");
				if (!r.failed.length) { if (silent) await box(me, { type: "warning", message: "Everything was saved, but a part of a recording is silent.", detail: silent, buttons: [CLOSE], cancel: CLOSE }); return "close"; }
				const b = await box(me, { type: "error", message: "Not everything was saved.", detail: `${r.failed.slice(0, LIMIT.lines).map(([n, why]) => `"${n}": ${why}`).join("\n")}\n\nArmature keeps its copies of ${r.failed.length === 1 ? "it" : "them"} and offers them at the next start.${silent ? `\n\n${silent}` : ""}`, buttons: me.kind === "stopped" ? [AGAIN, OPEN, CLOSE] : [AGAIN, CLOSE], cancel: CLOSE });
				if (b === OPEN) return "again"; if (b === null) break; if (b !== AGAIN) return "close";
			}
		}
	}
	const unsavedNow = (me) => { const l = files(); me.open = l.map((f) => f.path).filter((p) => p !== null); return l.filter((f) => f.dirty || f.takes).map((f) => ({ ...f, copy: null, about: null, base: null, sounds: [] })); };
	/** Something broke. Never two questions at once: a worse thing takes the place of the one that stands, and while a file is being written that goes on. */
	async function broke(kind) {
		if (over) return;
		if (job) { if (kind === "stopped") { job.gone = true; reply?.end(false); } if (WORSE[kind] <= WORSE[job.kind]) return; job.kind = kind; if (!job.saving) job.turn?.abort(); return; }
		const me = job = { kind, gone: kind === "stopped" || !window() || window().webContents.isCrashed(), turn: null, saving: false, decided: false, files: [], open: [], kept: null, silent: [] }; let answer;
		try { me.files = unsavedNow(me); me.kept = copies()?.kept() ?? null; answer = await talk(me); } catch (e) { noted(`asking about unsaved work failed: ${told(e)}`); answer = me.kind === "hangs" ? "wait" : "close"; } // nothing was thrown away, so the next start offers it
		job = null; if (me.kind === "fault") answer = "close"; if (answer === "wait") return;
		if (answer === "again") again(); else if (answer === "shut") shut(); else { over = me.kind === "fault"; close(over); }
	}

	return {
		read, wrote, granted, rereads: (file) => { due.add(sameName(file)); },
		/** The window is made: a fault without one from now on means that it is closing. */
		begin() { begun = true; },
		/** The page's process is gone. To be called before anything forgets what was open. */
		stopped(d) { noted(`the window stopped: ${String(d?.reason).slice(0, 40)}, exit code ${Number(d?.exitCode)}`); return broke("stopped"); },
		hangs: () => broke("hangs"),
		/** The page answers again. */
		answers() { if (job?.kind === "hangs" && !job.decided) job.turn?.abort(); },
		hurried(n, whole) { if (reply?.n === n) reply.end(whole === true); },
		/** A fault of the main process; kind: "exception", "promise" or "start". */
		fault(kind, e) {
			noted(`${{ exception: "exception", promise: "refused promise", start: "the start failed" }[kind]}: ${told(e)}`); if (!serious(kind, e) || over) return;
			if (quiet || begun && !window()) { over = true; close(true); return; }
			if (!ready()) { over = true; dialog.showErrorBox("Armature", "Armature ran into a fault and can't start. What happened is written in faults.log in its settings folder."); close(true); return; }
			void broke("fault");
		},
		/** Hears the faults nobody else does. A fault in here ends the program: it is never asked about again. */
		watch(from) {
			const on = (kind) => (e) => { try { this.fault(kind, e); } catch (x) { over = true; console.error("crash-save:", x); close(true); } };
			from.on("uncaughtException", on("exception")); from.on("unhandledRejection", on("promise"));
		}
	};
}
module.exports = { createCrashSave, serious, told, LIMIT };
