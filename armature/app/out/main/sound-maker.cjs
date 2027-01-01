"use strict";
// Who works for Claude's sound tools (main/make-tools.cjs): one worker thread that makes and measures sounds (sound-maker-worker.cjs). It starts with the first job, ends when nothing came for a while and with the program, and has limits for
// how much it takes in, how long it works and how many calls wait. When it is ended in the middle, nothing was written: what it makes only becomes part of a document after it is done.
const path = require("node:path"), { Worker } = require("node:worker_threads"), RATE = 48000;
/** together: samples of all channels of what one job takes in (12 minutes in stereo); page: of one sound that only the window can read; seconds: one job; waiting: calls at once; idle: ms until it ends; heap: MB. */
const LIMITS = { together: 2 * RATE * 720, page: 2 * RATE * 300, bytes: 400 * 1048576, seconds: 120, waiting: 8, idle: 60000, heap: 1024 };

/** `sounds`: what registerSounds gave; `ask(message)`: the page's answer, for what only the window can read; `file`: the worker (another one in a test). */
function createSoundMaker({ sounds, ask, limits = {}, file = path.join(__dirname, "sound-maker-worker.cjs") }) {
	const L = { ...LIMITS, ...limits }, minutes = (n) => `${Math.round(n / 2 / RATE / 60 * 10) / 10} minutes in stereo`; let worker = null, job = null, count = 0, rest = null, closed = false, line = Promise.resolve(), waiting = 0;
	const end = (why) => { clearTimeout(rest); const w = worker, j = job; worker = null; job = null; if (j) { clearTimeout(j.timer); j.no(new Error(why)); } return w?.terminate(); };
	function start() {
		const w = new Worker(file, { resourceLimits: { maxOldGenerationSizeMb: L.heap } }); w.unref();
		w.on("message", (m) => { if (w !== worker || m.job !== job?.n) return; const j = job; job = null; clearTimeout(j.timer); rest = setTimeout(() => void end(), L.idle); rest.unref(); if (m.wrong !== undefined) j.no(new Error(m.wrong)); else j.yes(m); });
		w.on("error", (e) => { if (w === worker) void end(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "there was not enough memory for it; ask for less at once" : `the sounds could not be worked on: ${e.message}`); }); w.on("exit", () => { if (w === worker) void end("the part of the program that makes sounds ended; try again"); });
		return w;
	}
	/** One job. Rejects with a sentence. Only one at a time: `turn` sees to that. */
	const run = (what, q, sources = []) => new Promise((yes, no) => {
		if (closed) throw new Error("the app is closing"); if (job) throw new Error("another sound is being made"); clearTimeout(rest); worker ??= start(); job = { n: ++count, yes, no }; const { n } = job;
		job.timer = setTimeout(() => { if (job?.n === n) void end(`it took longer than ${L.seconds} seconds and was ended; nothing was changed. Ask for fewer or shorter sounds at once`); }, 1000 * L.seconds);
		try { worker.postMessage({ job: n, what, most: L.together, sources, ...q }); } catch (e) { clearTimeout(job.timer); job = null; throw e; }
	});
	return {
		limits: L, run,
		/** One call after the other, each from reading its document to writing it: several at once all go through, and none finds the document changed by another. */
		turn(fn) { if (waiting >= L.waiting) return Promise.reject(new Error(`${L.waiting} calls for sounds are waiting already; wait for their answers`)); waiting++; const p = line.then(() => { if (closed) throw new Error("the app is closing"); return fn(); }); line = p.then(() => { waiting--; }, () => { waiting--; }); return p; },
		/** The sounds of a document (records, or what a recipe says about one) for a job, each once. Refused before anything is read when they are too long together. */
		async gather(doc, files) {
			const each = [...new Map(files.map((f) => [f.sha, f])).values()], all = each.reduce((n, f) => n + f.frames * f.channels, 0), out = []; let bytes = 0; if (all > L.together) throw new Error(`these sounds are ${minutes(all)} long together, and ${minutes(L.together)} is the most at once; ask for fewer`);
			for (const f of each) {
				const b = await sounds.read(doc, { id: f.sha, ext: f.ext, path: f.path ?? null }); if (!b) throw new Error(`the sound file of ${f.name} is missing`); bytes += b.length; if (bytes > L.bytes) throw new Error(`these sound files are larger than ${L.bytes / 1048576} MB together; ask for fewer`);
				if (f.ext === "wav") out.push({ sha: f.sha, name: f.name, bytes: b }); else { let got; try { got = await ask({ what: "samples", sha: f.sha, ext: f.ext, bytes: b, most: L.page }); } catch (e) { throw new Error(`${f.name} (${f.ext}) can't be read: ${e.message}`); } out.push({ sha: f.sha, name: f.name, channels: got.channels }); }
			} return out;
		},
		/** A made sound waits for its document to be written; `drop` when that didn't happen. */
		keep: (name, wav) => sounds.made(name, wav), drop: (id) => sounds.shelf.drop(id),
		busy: () => waiting > 0, get running() { return worker !== null; },
		/** The program ends. */
		stop() { closed = true; return end("the app is closing"); }
	};
}
module.exports = { createSoundMaker, LIMITS };
