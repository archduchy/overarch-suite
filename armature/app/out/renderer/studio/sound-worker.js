// Mixes the sound beside the window, about 100 ms ahead of what is heard (docs/130-contract.md, B), and reads sound files. A module worker; when none can be started the window uses the same `Feeder` itself.
import { createMixer } from "../../shared/sound-engine.mjs";
import { Tape } from "../../shared/sound-dsp.mjs";
import { soundOf } from "../../shared/sound.mjs";
import { readWav, toRate, Refused } from "../../shared/sound-wav.mjs";
import { findHits, peaks } from "../../shared/sound-hits.mjs";

/** How much is mixed at once, how far ahead, and the most ahead it goes after gaps. */
export const CHUNK = 512, AHEAD = 4096, MOST = 9216;
const RATE = 48000, LISTS = ["files", "tracks", "patterns", "clips"];

/** What changed between two sounds: only records that are not the same object any more. `was` null: all of it. */
export function changes(was, now) {
	const out = { master: now.master, lists: {} };
	for (const k of LISTS) {
		if (was && was[k] === now[k]) continue; const old = new Map((was?.[k] ?? []).map((r) => [r.id, r]));
		const order = was && was[k].length === now[k].length && now[k].every((r, i) => r.id === was[k][i].id) ? null : now[k].map((r) => r.id); out.lists[k] = { order, records: now[k].filter((r) => old.get(r.id) !== r) };
	}
	return out;
}
/** The sound after those changes; what didn't change stays the same object, by which the mixer knows it. */
export function changed(was, by) {
	const out = { ...(was ?? soundOf({})), master: by.master };
	for (const [k, { order, records }] of Object.entries(by.lists)) { const all = new Map((was?.[k] ?? []).map((r) => [r.id, r])); for (const r of records) all.set(r.id, r); out[k] = (order ?? was[k].map((r) => r.id)).map((id) => all.get(id)); } return out;
}

/** The mixing for the player. `take(message)` from the window; `say(message)` to it; `port`: the way to the worklet. */
export class Feeder {
	constructor(say) { Object.assign(this, { say, port: null, sound: null, fps: 30, audio: new Map(), shas: new Map(), mixer: null, gen: 0, on: false, sent: 0, played: 0, missed: 0, ahead: AHEAD, took: 0, made: 0, slow: 0 }); }
	take(d) {
		if (d.sound) { this.sound = changed(this.sound, d.sound); if (d.sound.lists.files) this.shas = new Map(this.sound.files.map((f) => [f.id, f.sha])); } if (d.fps) this.fps = d.fps;
		switch (d.do) {
			case "port": this.port = d.port; this.port.onmessage = (e) => this.heard(e.data); break;
			case "audio": this.audio.set(d.sha, { channels: d.channels, frames: d.frames }); break;
			case "drop": this.audio.delete(d.sha); break;
			case "start": this.start(d); break;
			case "update": if (this.on) this.mixer.update(this.sound, this.fps); break;
			case "stop": this.on = false; break;
			case "scrub": this.scrub(d); break;
			case "report": this.say({ do: "report", ahead: this.ahead, load: this.made ? this.took / this.made : 0, slowest: this.slow }); break;
			default: throw new Error(`the mixer was asked for something it doesn't know (${d.do})`);
		}
	}
	ready() { if (this.mixer) this.mixer.update(this.sound, this.fps); else this.mixer = createMixer({ sound: this.sound, fps: this.fps, audio: (id) => this.audio.get(this.shas.get(id)) ?? null }); return this.mixer; }
	start({ gen, from, speed, loop }) {
		const m = this.ready(); m.loop(loop?.from ?? 0, loop?.length ?? null); m.seek(from); Object.assign(this, { gen, on: true, speed, sent: 0, played: 0, missed: 0, run: 0, pass: -1, tape: speed === 1 ? null : new Tape(speed) }); this.pump();
	}
	/** Mixes until enough is ahead of what was played. */
	pump() { while (this.on && this.sent - this.played < this.ahead) this.chunk(); }
	chunk() {
		const t = performance.now(), { mixer, tape } = this, n = tape ? tape.needs(CHUNK) : CHUNK, segs = []; let L, R;
		if (n > 0) { const places = mixer.places(this.run, n), r = mixer.render(n); for (const p of places) if (p.pass !== this.pass) { this.pass = p.pass; segs.push(p); } this.run += n; if (tape) tape.add(r.left, r.right); else { L = r.left; R = r.right; } }
		if (tape) { L = new Float32Array(CHUNK); R = new Float32Array(CHUNK); tape.take(CHUNK, L, R); }
		this.port.postMessage({ do: "mix", gen: this.gen, m: this.sent, L, R }, [L.buffer, R.buffer]); this.say({ do: "mixed", gen: this.gen, m: this.sent, segs, meters: mixer.meters() }); this.sent += CHUNK;
		const took = performance.now() - t; this.took += took; this.made += CHUNK / RATE * 1000; this.slow = Math.max(this.slow, took);
	}
	/** The worklet tells how far it is. After a gap more is kept ahead. */
	heard({ gen, m, missed }) { if (gen !== this.gen || !this.on) return; if (missed > this.missed) this.ahead = Math.min(MOST, this.ahead + 1024); this.missed = missed; this.played = Math.max(this.played, m); this.pump(); }
	/** A short piece of the mix from a place on. While it plays there is none. */
	scrub({ at, length }) { if (!this.on) { const m = this.ready(); m.loop(0, null); m.seek(at, { runUp: false }); const { left: L, right: R } = m.render(length); this.port.postMessage({ do: "grain", L, R }, [L.buffer, R.buffer]); } this.say({ do: "scrubbed" }); }
}

/** All that a sound needs before it can be used: its samples at 48,000, its hits, its outline. `bytes` of a WAV, or `channels` and `rate` from a decoder. */
export function finish({ bytes = null, channels, rate }) {
	if (bytes) ({ channels, rate } = readWav(bytes)); if (rate !== RATE) channels = toRate(channels, rate); const audio = { channels, frames: channels[0].length }; return { ...audio, hits: findHits(audio), peaks: peaks(audio) };
}

if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) {
	const feeder = new Feeder((d) => postMessage(d));
	onmessage = ({ data }) => {
		if (data.do === "file") {
			try { const a = finish(data), all = new Set([...a.channels, ...a.peaks.levels.flatMap((l) => l.flatMap((c) => [c.lo, c.hi, c.loud]))].map((x) => x.buffer)); postMessage({ do: "file", job: data.job, audio: a }, [...all]); } catch (e) { postMessage({ do: "file", job: data.job, wrong: e.message, refused: e instanceof Refused }); } return;
		}
		try { feeder.take(data); } catch (e) { postMessage({ do: "wrong", why: e.message, stack: e.stack }); }
	};
	postMessage({ do: "hello" });
}
