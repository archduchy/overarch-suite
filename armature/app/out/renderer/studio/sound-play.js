// Plays the sound of a document in the window (docs/130-contract.md, B): mixed beside it (sound-worker.js), put out by a worklet (sound-worklet.js). Here: starting, stopping, changes, and what is heard right now.
// The sound's own clock leads; the picture follows it (sound-clock.js). Nothing here needs the page to be quick: when it is busy the sound goes on.
import { RATE, soundOf, gainOf } from "../../shared/sound.mjs";
import * as sounds from "./sound-audio.js";
import { changes } from "./sound-worker.js";
import { PHONE } from "../../shared/sound-more/spectrum.mjs";

// ---- the clock: pure, tried in plain node
/**
 * Which frame of the output is heard at a moment (milliseconds of performance.now()), from pairs the browser gives now and then, which jitter and can go in steps. Even, never backwards, and never ahead of what the browser has
 * really taken (`limit`), so when it stands still (the computer slept, the device is gone) this does, too.
 */
export class SoundClock {
	constructor(rate = RATE) { this.per = rate / 1000; this.reset(); }
	reset() { this.off = null; this.odd = null; this.noise = 0; this.last = -Infinity; this.pairs = 0; this.frame = null; }
	/** "Frame `frame` is heard at `ms`". A pair that says nothing new is left out. */
	pair(ms, frame) {
		if (!Number.isFinite(ms) || !Number.isFinite(frame) || frame === this.frame) return; this.frame = frame; const off = frame - ms * this.per; if (this.off === null || Math.abs(off - this.off) > 50 * this.per) { this.off = off; this.pairs = 1; this.odd = null; return; }
		// the output lost time (or found some): two pairs in a row that agree with each other and are off by far more than they usually jitter. Followed at once, not evened out
		const by = off - this.off, far = Math.max(2 * this.per, 4 * this.noise); if (this.pairs > 1 && Math.abs(by) > far) { if (this.odd !== null && Math.abs(off - this.odd) < far) { this.off = (off + this.odd) / 2; this.odd = null; } else this.odd = off; return; } this.odd = null; this.noise += (Math.abs(by) - this.noise) * .05;
		this.pairs++; this.off += by * Math.max(.04, 1 / this.pairs);
	}
	at(ms, limit = Infinity) { if (this.off === null) return null; const v = Math.min(limit, ms * this.per + this.off); return this.last = v > this.last ? v : this.last; }
}
/** Which sample of the mix a frame of the output is, by what the worklet told: { m, frame, held }: sample m was frame `frame`, and `held` more were there. */
export class Heard {
	constructor() { this.list = []; }
	add(a) { const l = this.list; l.push(a); if (l.length > 400) l.splice(0, 200); }
	/** null before the first one is out. */
	at(frame) { const l = this.list; if (!l.length || frame < l[0].frame) return null; let i = l.length - 1; while (l[i].frame > frame) i--; const a = l[i], most = i + 1 < l.length ? l[i + 1].m : a.m + a.held; return Math.max(a.m, Math.min(most, a.m + frame - a.frame)); }
}
/** The place on the timeline of a sample of the mix; segs: [{ run, at, pass }], one for each time the loop goes round. */
export function placeOf(segs, run) { let i = segs.length - 1; while (i > 0 && segs[i].run > run) i--; const s = segs[i]; return s ? { sample: s.at + (run - s.run), pass: s.pass } : null; }

// ---- the player
/** Unused for so long the output sleeps; after as long again as `GONE` it and the mixer are closed (ms). */
const IDLE = 20000, GONE = 300000, WATCH = 500;
/** What is held down in the window: pointer buttons and keys. Quiet: nothing is, and for 0.3 s nothing was. Pure, tried in plain node. */
export class Hands {
	constructor() { this.down = new Map(); this.last = -Infinity; }
	/** An event of the window's, at `t` ms. */
	take(e, t) {
		const id = e.type.startsWith("key") ? `key ${e.code}` : `pointer ${e.pointerId}`; if (e.type !== "blur" || this.down.size) this.last = t;
		if (e.type === "blur") this.down.clear(); else if (e.type === "keydown" || e.type === "pointerdown") this.down.set(id, t); else this.down.delete(id);
	}
	/** Windows keeps some keys' coming up for itself (Alt+Tab, Print Screen): a key counts as up when no key told anything for 10 s; one that is held repeats itself. */
	quiet(t) { if (t - this.last > 10000) for (const id of this.down.keys()) if (id.startsWith("key")) this.down.delete(id); return this.down.size === 0 && t - this.last >= 300; }
}
const hands = new Hands(); if (typeof addEventListener === "function") for (const type of ["pointerdown", "pointerup", "pointercancel", "keydown", "keyup", "blur"]) addEventListener(type, (e) => hands.take(e, performance.now()), { capture: true, passive: true });
/**
 * Starts the browser's sound service, a program of its own, beside the window; done when it is up. Opening an output starts it, too, but then the window stands still until it is there (0.6 to 6.9 s were measured). Opens no device.
 */
const service = () => { const a = globalThis.Audio && new Audio(); return a?.setSinkId ? a.setSinkId("communications").then(() => { }, () => { }) : Promise.resolve(); }; // a silent player pointed at an output is enough, whether or not there is one; asking for the list of devices also starts the camera program, 66 MB that stay
/** Once, after the window's first picture: by the time a sound is played the service is there. */
export function wake() { requestAnimationFrame(() => setTimeout(service)); }
/** Runs fn in a quiet moment: the sound service is up, nothing is held down, `busy()` is false, and the window has time. Gives back how to call it off. */
const soonest = (fn, busy) => {
	let off = false, wait; const go = () => { clearTimeout(wait); if (off) return; if (!hands.quiet(performance.now()) || busy()) { wait = setTimeout(go, 100); wait?.unref?.(); return; } if (typeof requestIdleCallback === "function") requestIdleCallback(() => { if (off) return; if (hands.quiet(performance.now()) && !busy()) fn(); else go(); }, { timeout: 1000 }); else fn(); };
	service().then(go);
	return () => { off = true; clearTimeout(wait); };
};
const needed = (s) => { const used = new Set(s.clips.map((c) => c.file)), by = new Set(s.clips.map((c) => c.pattern)); for (const p of s.patterns) if (by.has(p.id)) for (const r of p.rows) used.add(r.file); return s.files.filter((f) => used.has(f.id)); };
/**
 * Two other ways to listen, put behind everything that is heard in the window and nowhere else, so a file that is written never has them: `small`, as from the loudspeaker of a phone (both sides in one, nearly nothing under 200 Hz, less over 12,000 Hz), and `mono`, both sides in one.
 * `from` and `to` are nodes of the browser's sound graph. Gives set({ small, mono }), which goes over within about 20 ms.
 */
export function createListening(c, from, to) {
	const one = () => new GainNode(c, { channelCount: 1, channelCountMode: "explicit" }), way = (...list) => { const g = new GainNode(c, { gain: 0 }); let x = from; for (const n of [...list, g]) x = x.connect(n); x.connect(to); return g.gain; }, filter = (type, frequency, Q) => new BiquadFilterNode(c, { type, frequency, Q, channelCount: 1, channelCountMode: "explicit" });
	from.disconnect(to); const ways = { plain: way(), mono: way(one()), small: way(one(), filter("highpass", PHONE.low, 20 * Math.log10(.5412)), filter("highpass", PHONE.low, 20 * Math.log10(1.3066)), filter("lowpass", PHONE.high, 20 * Math.log10(Math.SQRT1_2))) }; ways.plain.value = 1;
	return (o) => { const on = o.small ? "small" : o.mono ? "mono" : "plain"; for (const [k, g] of Object.entries(ways)) { g.cancelScheduledValues(c.currentTime); g.setTargetAtTime(k === on ? 1 : 0, c.currentTime, .005); } };
}
/**
 * Measures whole things beside the window, in a worker of its own that is closed when it wasn't needed for a while. measure(jobs, { files, progress }): jobs as in shared/sound-more/loudness-run.mjs; `files`: [{ id, sha, audio }], the sounds they use. Gives { loud, spec } for each, or null.
 * One list after the other; stop() gives up all of them.
 */
const LENT = 1 << 20;
export function createMeasurer({ rest = 20000 } = {}) {
	let w = null, lent = new Map(), line = Promise.resolve(), n = 0, now = null, idle = null, round = 0, lost = ""; const breathe = () => new Promise((r) => setTimeout(r));
	const close = () => { clearTimeout(idle); idle = null; w?.terminate(); w = null; lent = new Map(); };
	const open = () => { if (w) return; w = new Worker(new URL("./sound-worker.js", import.meta.url), { type: "module" }); w.onmessage = ({ data: d }) => { if (!now || d.job !== now.job) return; if (d.do === "measuring") now.progress?.(d.part); else if (d.do === "measured") { if (d.wrong) { console.error(d.stack); now.no(new Error(d.wrong)); } else now.yes(d.results); } }; w.onerror = (e) => { e.preventDefault?.(); lost = e.message || "its worker could not be loaded"; now?.no(new Error(lost)); close(); }; };
	async function run(jobs, { files = [], progress }, mine) {
		const given = () => { if (mine !== round) throw new Error("stopped"); }; given(); clearTimeout(idle); open(); const keep = new Set(files.map((f) => f.sha)); for (const sha of lent.keys()) if (!keep.has(sha)) { w.postMessage({ do: "return", sha }); lent.delete(sha); }
		// each sound is copied, a piece at a time, and the window goes on in between
		for (const f of files) if (lent.get(f.sha) !== f.audio.channels[0]) {
			const { channels, frames } = f.audio, to = w; for (let at = 0; at === 0 || at < frames; at += LENT) { const some = channels.map((c) => c.slice(at, at + LENT)); w.postMessage({ do: "lend", sha: f.sha, channels: some, frames, at }, some.map((c) => c.buffer)); await breathe(); given(); if (w !== to) throw new Error(lost); }
			lent.set(f.sha, channels[0]);
		}
		try { return await new Promise((yes, no) => { now = { job: ++n, yes, no, progress }; w.postMessage({ do: "measure", job: n, jobs, shas: Object.fromEntries(files.map((f) => [f.id, f.sha])) }); }); } finally { now = null; if (w) { idle = setTimeout(close, rest); idle.unref?.(); } }
	}
	return { measure(jobs, o = {}) { const mine = round, r = line.then(() => run(jobs, o, mine)); line = r.then(() => { }, () => { }); return r; }, stop() { round++; const x = now; close(); x?.no(new Error("stopped")); }, get busy() { return now !== null; }, get open() { return w !== null; } };
}
/** What may go to the speakers of a sound by itself: { channels, most }. What is no finite number becomes silence; `most`: how loud it may be played at most so that it stays at or below full scale (a damaged float file can hold any number). */
export function forSpeakers(channels) {
	let peak = 0; const safe = channels.map((c) => { let odd = 0, top = 0; for (let i = 0; i < c.length; i++) { const v = c[i]; odd += v - v; if (v > top) top = v; else if (-v > top) top = -v; } if (odd !== 0) { c = c.map((v) => Number.isFinite(v) ? v : 0); top = 0; for (const v of c) top = Math.max(top, Math.abs(v)); } peak = Math.max(peak, top); return c; });
	return { channels: safe, most: peak > 0 ? 1 / peak : Infinity };
}
/** `quiet`: into nothing (tests): everything runs, no device is opened. `moving()`: is the picture playing, also without sound? Then ready() waits. */
export function createPlayer({ quiet = false, moving = () => false } = {}) {
	let ctx = null, node = null, out = null, mix = null, opening = null, state = "off", why = "", playing = null, gen = 0, sent = null, idle = null, watch = null, scrubbing = null, shown = null, volume = 0, tries = 0, asked = [], turn = 0, soon = null, ahead = false, asleep = false, watched = null, heardWays = null;
	const clock = new SoundClock(), there = new Map(), listeners = new Set(), lookers = new Set(), ways = { small: false, mono: false }, count = { missed: 0, gaps: 0, skipped: 0, reopened: 0, starts: 0, first: null };
	const settings = { delay: 0, scrub: true, get volume() { return volume; }, set volume(db) { volume = db; if (out) out.gain.setTargetAtTime(gainOf(db), ctx.currentTime, .01); } };
	/** The other ways to listen are made when one is first wanted: without them the sound goes straight out. */
	const listen = () => { if (!ctx || !heardWays && !ways.small && !ways.mono) return; heardWays ??= createListening(ctx, out, ctx.destination); heardWays(ways); };
	const wrong = (text) => { state = "failed"; why = text.replace(/\.\s*$/, ""); console.error(`The sound can't be played: ${why}`); playing = null; scrubbing = null; clearInterval(watch); watch = null; };

	// ---- the mixer: in a worker, or here when none can be started
	const got = (d) => {
		switch (d.do) {
			case "mixed": if (playing?.gen === d.gen) { playing.segs.push(...d.segs); if (playing.segs.length > 200) playing.segs.splice(0, 100); playing.levels.push({ m: d.m, v: d.meters }); if (d.live) playing.lives.push({ m: d.m, v: d.live }); } break;
			case "scrubbed": { const next = scrubbing?.next; scrubbing = null; if (next) grain(next); break; }
			case "report": for (const f of asked.splice(0)) f(d); break;
			case "wrong": console.error(d.stack ?? d.why); wrong(`the mixer stopped (${d.why})`); shut();
		}
	};
	function mixer() {
		if (mix) return mix; there.clear(); sent = null;
		return mix = new Promise((yes, no) => {
			const inside = async (text) => {
				console.warn(`The sound is mixed in the window itself: ${text}`); why = `The sound is mixed in the window itself, because ${text}`; const { Feeder } = await import("./sound-worker.js"), f = new Feeder(got); yes({ post: (d) => { try { f.take(d); } catch (e) { got({ do: "wrong", why: e.message, stack: e.stack }); } }, end() { f.on = false; f.port?.close(); }, inside: true });
			};
			let w, live = false; try { w = new Worker(new URL("./sound-worker.js", import.meta.url), { type: "module" }); } catch (e) { inside(`no worker could be started (${e.message})`).catch(no); return; }
			const late = setTimeout(() => { if (!live) { live = null; w.terminate(); inside("its worker didn't answer").catch(no); } }, 3000);
			w.onerror = (e) => { e.preventDefault?.(); if (live === null) return; clearTimeout(late); if (live) got({ do: "wrong", why: e.message || "the worker for it failed" }); else { live = null; w.terminate(); inside(`its worker could not be loaded${e.message ? ` (${e.message})` : ""}`).catch(no); } };
			w.onmessage = ({ data }) => { if (live === null) return; if (data.do === "hello") { live = true; clearTimeout(late); yes({ post: (d, t) => w.postMessage(d, t ?? []), end: () => w.terminate(), inside: false }); } else got(data); };
		});
	}

	// ---- the output
	async function open() {
		if (typeof AudioContext === "undefined") throw new Error("this window has no sound output"); let sleeps = false; const mine = turn, given = () => { if (mine !== turn) throw new Error("it was closed while it opened"); };
		// the mixer starts beside it, so nobody waits for one after the other; if the output fails first, that is what is said
		const mixing = mixer(); mixing.catch(() => { });
		const c = new AudioContext({ sampleRate: RATE, latencyHint: "interactive", ...quiet ? { sinkId: { type: "none" } } : {} });
		try {
			if (c.sampleRate !== RATE) throw new Error(`the output runs at ${c.sampleRate} instead of 48,000`); /* nobody waits for it yet: it needn't run */ sleeps = ahead; if (sleeps) c.suspend().catch((e) => console.warn(`The output could not be paused: ${e.message}`)); try { await c.audioWorklet.addModule(new URL("./sound-worklet.js", import.meta.url)); } catch (e) { throw new Error(`its last step could not be loaded (${e.message})`); } given();
			const n = new AudioWorkletNode(c, "armature-sound", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] }), g = c.createGain(); g.gain.value = gainOf(volume); n.connect(g).connect(c.destination);
			const m = await mixing; given(); const way = new MessageChannel(); n.port.postMessage({ do: "port", port: way.port1 }, [way.port1]); m.post({ do: "port", port: way.port2 }, [way.port2]);
			n.port.onmessage = ({ data }) => heard(data); n.onprocessorerror = () => { if (node === n) { wrong("its last step stopped"); shut(); } }; c.onstatechange = () => { if (ctx === c) look(); }; c.onerror = () => { if (ctx === c) reopen("the output reported a fault"); };
			ctx = c; node = n; out = g; asleep = sleeps; clock.reset(); state = "ready"; listen(); return m;
		} catch (e) { await c.close().catch((x) => console.warn(`The output could not be closed: ${x.message}`)); throw e; }
	}
	/** Runs fn(mixer) as soon as everything is there. What fails is said in `state` and `why`. */
	const when = (fn) => {
		clearTimeout(idle); idle = null; soon?.(); soon = null; ahead = false; opening ??= open(); const mine = opening;
		mine.then((m) => { if (opening !== mine) return; if (asleep || ctx.state !== "running") wake(); fn(m); }).catch((e) => { if (opening !== mine) return; wrong(e.message); shut(); });
	};
	const wake = () => { const c = ctx; asleep = false; c?.resume().catch((e) => { if (ctx === c) console.warn(`The output doesn't go on yet: ${e.message}`); }); };
	const busy = () => playing !== null || preview !== null;
	/** Unused from now on: it sleeps after `ms`, and is closed some minutes later. */
	const rest = (ms = IDLE) => {
		clearTimeout(idle); idle = setTimeout(() => {
			if (busy() || !ctx) return; asleep = true; if (ctx.state === "running") ctx.suspend().catch((e) => console.warn(`The output could not be paused: ${e.message}`));
			idle = setTimeout(() => { if (busy()) return; idle = null; shut(); if (state === "ready") state = "off"; }, GONE); idle?.unref?.();
		}, ms); idle?.unref?.();
	};
	function shut() { turn++; soon?.(); soon = null; ahead = asleep = false; const c = ctx; ctx = node = out = heardWays = null; opening = null; preview = null; if (c) { c.onstatechange = c.onerror = null; if (c.state !== "closed") c.close().catch((e) => console.warn(`The output could not be closed: ${e.message}`)); } const m = mix; mix = null; m?.then((x) => x.end(), () => { }); there.clear(); sent = null; }
	/** The device is gone, or stands still: a new output, on from the place that was heard. */
	function reopen(text) {
		console.warn(`The sound is started again: ${text}`); if (++tries > 5) { wrong(`${text}, five times in a row`); shut(); return; } count.reopened++; const p = playing, at = p && api.now(); shut(); scrubbing = null; if (p) { playing = null; begin({ doc: p.doc, from: at ? at.sample : p.from, speed: p.speed, loop: p.loop }); }
	}
	/** Looks after the output while it plays: goes on after the computer slept, and gives it up when it stands still. */
	function look() {
		if (!playing || !ctx) return; const t = performance.now(), frame = ctx.currentTime; if (ctx.state === "closed") return reopen("the output was closed"); if (ctx.state !== "running") { wake(); playing.still = null; return; }
		if (playing.still?.frame === frame) { if (t - playing.still.t > 3000) reopen("the output stood still"); } else { if (playing.still) tries = 0; playing.still = { frame, t }; }
	}

	// ---- what the mixer needs to know
	/** The sounds it hasn't got yet, then what changed in the document. */
	function tellSound(m, doc) {
		const s = soundOf(doc), need = needed(s); for (const f of need) { const a = sounds.audioFor(f), has = there.get(f.sha); if (a.state === "ready" ? has === a : !has) continue; if (a.state === "ready") { m.post({ do: "audio", sha: f.sha, channels: a.channels, frames: a.frames }); there.set(f.sha, a); } else { m.post({ do: "drop", sha: f.sha }); there.delete(f.sha); } }
		// sounds of documents played before are let go when they take much room
		let size = 0; for (const a of there.values()) size += a.frames * a.channels.length * 4; if (size > 5e8) { const keep = new Set(need.map((f) => f.sha)); for (const sha of [...there.keys()]) if (!keep.has(sha)) { m.post({ do: "drop", sha }); there.delete(sha); } }
		const by = changes(sent, s); sent = s; return { sound: by, fps: doc.comp.fps };
	}
	function begin({ doc, from, speed = 1, loop = null }) {
		if (state === "failed") { state = "off"; why = ""; } gen++; count.starts++; shown = null; const p = playing = { gen, doc, from, speed, loop: loop?.length ? loop : null, segs: [], levels: [], lives: [], heard: new Heard(), t: performance.now(), still: null, far: 0 }; watch ??= setInterval(look, WATCH); watch.unref?.(); endPreview();
		when((m) => { if (playing !== p) return; node.port.postMessage({ do: "play", gen: p.gen }); m.post({ do: "start", gen: p.gen, from: p.from, speed: p.speed, loop: p.loop, watch: watched, ...tellSound(m, p.doc) }); });
	}
	function heard(d) {
		if (d.do !== "heard" || playing?.gen !== d.gen) return; if (!playing.heard.list.length) count.first = performance.now() - playing.t; playing.heard.add(d); if (d.gaps > (playing.gaps ?? 0)) { count.gaps += d.gaps - (playing.gaps ?? 0); playing.gaps = d.gaps; } if (d.missed > (playing.missed ?? 0)) { count.missed += d.missed - (playing.missed ?? 0); playing.missed = d.missed; } if (d.skipped !== (playing.skipped ?? 0)) { count.skipped += d.skipped - (playing.skipped ?? 0); playing.skipped = d.skipped; }
		const m = position(0); if (m === null) return; let v = null; while (playing.levels.length && playing.levels[0].m <= m) v = together(v, playing.levels.shift().v); if (v) { shown = v; for (const fn of listeners) fn(v); }
		let l = null; while (playing.lives.length && playing.lives[0].m <= m) l = playing.lives.shift().v; if (l) for (const fn of lookers) fn(l);
	}
	/** The loudest of two readings. */
	const together = (a, b) => { if (!a) return b; const most = (x, y) => !x ? y : !y ? x : [Math.max(x[0], y[0]), Math.max(x[1], y[1]), Math.min(x[2], y[2])], tracks = { ...a.tracks }, fx = { ...a.fx }; for (const k in b.tracks) tracks[k] = most(tracks[k], b.tracks[k]); for (const k in b.fx) fx[k] = Math.min(fx[k] ?? 0, b.fx[k]); return { tracks, master: most(a.master, b.master), fx }; };
	/** Which sample of the mix is heard now; null before the first. */
	function position(delay) {
		if (!playing || !ctx) return null; const t = performance.now(), end = ctx.currentTime * RATE, s = ctx.getOutputTimestamp?.(); let late = (ctx.outputLatency || ctx.baseLatency || 0) * RATE;
		if (s && s.contextTime > 0 && s.performanceTime > 0) clock.pair(s.performanceTime, s.contextTime * RATE); else clock.pair(t, end - late); /* the output takes up to 10 ms at once: that much it may be ahead of the last count */ const f = clock.at(t, end + 512); if (f === null) return null; let m = playing.heard.at(f); if (m === null) return null; /* told late that the output let some go by: it stands for a moment, it doesn't step back */ m = playing.far = Math.max(playing.far, m); return Math.max(0, m + delay * RATE / 1000);
	}

	// ---- scrubbing, and listening to one sound
	/** One piece at a time is asked for; of all that come meanwhile only the newest is played. */
	function grain(d) { if (scrubbing) { scrubbing.next = d; return; } const mine = scrubbing = { next: null }; when((m) => { if (scrubbing !== mine) return; if (playing) { scrubbing = null; return; } const length = Math.max(1920, Math.round(RATE / d.doc.comp.fps)) + 240; m.post({ do: "scrub", at: Math.max(0, Math.round(d.sample)), length, ...tellSound(m, d.doc) }); rest(); }); }
	let preview = null, wanted = 0;
	function endPreview() { wanted++; const p = preview; preview = null; if (!p || !ctx) return; p.g.gain.cancelScheduledValues(ctx.currentTime); p.g.gain.setTargetAtTime(0, ctx.currentTime, .004); p.s.stop(ctx.currentTime + .04); }

	const api = {
		/**
		 * Opens the output and the mixer ahead of time, so that the first sound comes at once: when the window has a moment, without a sound, and asleep until it is needed. Never while a pointer button or a key is down, or while something plays: then it waits for the next quiet moment. Unused for five minutes all is closed again; asked again it
		 * stays longer. Costs nothing when it is open already. What fails here is said when something is to be heard, which tries again.
		 */
		ready() {
			if (opening) { if (ctx && !busy()) rest(asleep ? 0 : IDLE); return; } if (soon || state === "failed") return;
			soon = soonest(() => { soon = null; if (opening) return; ahead = true; const mine = opening = open(); mine.then(() => { if (opening === mine && ahead) { ahead = false; rest(0); } }, (e) => { if (opening !== mine || !ahead) return; console.warn(`The sound could not be made ready: ${e.message}`); shut(); }); }, () => busy() || moving());
		},
		/** Plays from a sample on, at a speed (1/2 is half as high, as on a tape), round `loop` = { from, length } in samples, which needn't be whole. While it plays: begins anew. */
		start(o) { begin(o); },
		/** The document was changed: heard within about 150 ms, without a gap. */
		update(doc) { if (!playing) return; const p = playing; p.doc = doc; when((m) => { if (playing === p && p.doc === doc) m.post({ do: "update", ...tellSound(m, doc) }); }); },
		stop() {
			if (!playing) return; playing = null; clearInterval(watch); watch = null; tries = 0; when((m) => { if (playing) return; node.port.postMessage({ do: "stop" }); m.post({ do: "stop" }); }); rest();
			if (shown) { const v = { tracks: Object.fromEntries(Object.keys(shown.tracks).map((k) => [k, [0, 0, 0]])), master: [0, 0, 0], fx: {} }; shown = null; for (const fn of listeners) fn(v); }
		},
		get playing() { return playing !== null; },
		/** What is heard right now: { sample, pass }, always inside the loop. null until the first sound is out. */
		now() {
			const m = position(settings.delay); if (m === null) return null; const { segs, speed, loop } = playing, p = placeOf(segs, m * speed); if (!p) return null; if (loop && p.pass > 0) p.sample = Math.max(loop.from, Math.min(p.sample, loop.from + loop.length - 1e-3)); else if (loop) p.sample = Math.min(p.sample, loop.from + loop.length - 1e-3); return p;
		},
		scrub(doc, sample) { if (!playing && settings.scrub) grain({ doc, sample }); },
		/** One sound by itself, before the mix and so without its limiter: never above full scale all the same. `volume` in dB, `from` in samples. */
		preview(audio, { volume: db = 0, from = 0 } = {}) {
			if (!audio?.frames) return; endPreview(); const mine = wanted; when(() => {
				if (mine !== wanted) return; const safe = forSpeakers(audio.channels), b = ctx.createBuffer(safe.channels.length, audio.frames, RATE), s = ctx.createBufferSource(), g = ctx.createGain(); safe.channels.forEach((c, i) => b.copyToChannel(c, i)); s.buffer = b; g.gain.value = Math.min(gainOf(db), safe.most); s.connect(g).connect(out); s.start(0, Math.max(0, Math.min(from, audio.frames)) / RATE); const p = preview = { s, g }; s.onended = () => { if (preview === p) { preview = null; rest(); } };
			});
		},
		endPreview, get previewing() { return preview !== null; }, settings,
		/** The last levels that were heard; `onMeters(fn)`: whenever there are new ones. As the mixer's meters(), with `fx`: how many dB each compressor takes away, by "track.effect". */
		meters: () => shown, onMeters(fn) { listeners.add(fn); return () => listeners.delete(fn); },
		/**
		 * What a page in sight wants to know about what plays: { track: an id or null for the master, loud, spec: { octaves, tilt } or null }. null: nothing, which costs nothing. `onLive(fn)` gets { loud, curve, bands, together, mono } about 31 times a second, when it is heard. `again()`: its numbers from zero.
		 */
		watch(w) { watched = w; if (playing) when((m) => m.post({ do: "watch", watch: watched })); }, again() { if (playing && watched) when((m) => m.post({ do: "watch", watch: watched, again: true })); }, onLive(fn) { lookers.add(fn); return () => lookers.delete(fn); }, get watching() { return watched; },
		/** How it is listened to: { small, mono }. Only what is heard changes. */
		get listening() { return { ...ways }; }, listen(o) { Object.assign(ways, o); listen(); },
		get state() { return state; }, get why() { return why; },
		/** Measured numbers, for a test or a fault: samples missed, gaps, samples the output let go by unasked, how busy the mixer is (1 = as long as it plays), milliseconds from start to the first sound, the output's delay in ms. */
		async report() { const m = mix && await mix, r = m ? await new Promise((yes) => { asked.push(yes); m.post({ do: "report" }); setTimeout(() => yes({}), 1000); }) : {}; return { ...count, state, why, inside: m?.inside ?? null, context: ctx?.state ?? null, latency: ctx ? (ctx.outputLatency || ctx.baseLatency) * 1000 : null, ahead: r.ahead ?? null, load: r.load ?? null, slowest: r.slowest ?? null }; },
		/** Closes everything; it can be started again. */
		close() { api.stop(); clearTimeout(idle); shut(); state = "off"; why = ""; }
	};
	return api;
}
