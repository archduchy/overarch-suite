// What the spectrogram's worker does, without the worker, so that it can be tried in plain node: it holds the sound as it came and as the steps make it, draws tiles, and works the steps off in small pieces, a tile that is
// wanted always before the next piece. When a step changes, only it and those after it are done again: each keeps what it overwrote.
import { alone, learnNoise, repair, step, troubles } from "./repair.mjs";
import { boundsOf } from "./repair-area.mjs";
import { tile } from "./repair-view.mjs";

/** Samples (all channels) that are kept for going back; past that a step is done again from the sound as it came. */
const KEPT = 120e6, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** `say(message, [buffers to hand over])`. */
export class Desk {
	constructor(say) { Object.assign(this, { say, was: null, now: null, done: [], want: [], wanted: [], run: null, gen: 0, kept: 0, volume: 0, after: [] }); }
	/** One message from the window. Never long: all that takes time waits for work(). */
	take(d) {
		switch (d.do) {
			case "open": this.was = d.channels; this.now = d.channels.map((c) => Float32Array.from(c)); Object.assign(this, { done: [], want: [], wanted: [], run: null, kept: 0, volume: 0, after: [], gen: d.gen }); this.say({ do: "open", gen: this.gen, frames: this.was[0].length }); break;
			case "steps": this.steps(d.steps, d.gen); this.volume = d.volume; break;
			case "tiles": this.wanted = d.tiles; break; // all that is wanted now; what was asked for before and isn't in sight any more falls away
			case "listen": case "learn": case "look": case "take": this.after.push(d); break; // about the sound as all the steps make it, so after them
			default: throw new Error(`the repair was asked for something it doesn't know (${d.do})`);
		}
	}
	/** The steps as they shall be. Those at the front that stay the same stay done. */
	steps(list, gen) {
		this.gen = gen; this.want = list; let k = 0; while (k < this.done.length && k < list.length && same(this.done[k].step, list[k])) k++; this.run = null; if (k < this.done.length) this.back(k); this.done.forEach((p, i) => this.say({ do: p.why ? "wrong" : "stepped", gen, i, ...p.why ? { why: p.why } : { note: p.note } })); this.ended();
	}
	back(k) {
		let lo = Infinity, hi = 0; const gone = this.done.splice(k); for (const p of gone) if (p.to > p.from) { lo = Math.min(lo, p.from); hi = Math.max(hi, p.to); }
		if (gone.every((p) => p.was || p.to <= p.from)) for (const p of gone.reverse()) { p.was?.forEach((x, c) => this.now[c].set(x, p.from)); this.kept -= p.size; }
		else { this.now = this.was.map((c) => Float32Array.from(c)); for (const p of this.done) p.was = null; this.done = []; this.kept = 0; lo = 0; hi = this.was[0].length; } if (hi > lo) this.changed(lo, hi);
	}
	/** Says so when all steps are done, also when there was nothing to do. */
	ended() { if (this.done.length === this.want.length) this.say({ do: "ready", gen: this.gen }); }
	changed(from, to) { this.say({ do: "changed", gen: this.gen, from, to }); }
	source(of) { const { was, now } = this; return of === "before" ? (c, a, b, o) => o.set(was[c].subarray(a, b)) : of === "now" ? (c, a, b, o) => o.set(now[c].subarray(a, b)) : (c, a, b, o) => { const x = was[c], y = now[c]; for (let i = a; i < b; i++) o[i - a] = x[i] - y[i]; }; }
	get busy() { return this.wanted.length > 0 || this.run !== null || this.done.length < this.want.length || this.after.length > 0; }
	/** Goes on for about `ms`. true when there is more to do. */
	work(ms = 12, clock = () => performance.now()) {
		const end = clock() + ms; while (this.busy) { this.piece(); if (clock() >= end) break; } return this.busy;
	}
	piece() {
		if (this.wanted.length) { const w = this.wanted.shift(), t = tile(this.source(w.of), { channels: this.now.length, frames: this.now[0].length, ...w }); this.say({ do: "tile", gen: this.gen, of: w.of, ...t }, [t.out.buffer, t.lo.buffer, t.hi.buffer]); return; }
		const i = this.done.length; if (i < this.want.length) {
			const s = this.want[i]; if (!this.run) { this.run = s.on ? step(this.now, s) : [][Symbol.iterator](); this.say({ do: "step", gen: this.gen, i, of: this.want.length }); }
			let r; try { r = this.run.next(); } catch (e) { this.run = null; this.done.push({ step: s, from: 0, to: 0, was: null, size: 0, why: e.message }); this.say({ do: "wrong", gen: this.gen, i, why: e.message }); this.ended(); return; } if (!r.done) return; this.run = null; const p = r.value ?? null, at = { step: s, from: p?.from ?? 0, to: p?.to ?? 0, was: null, size: 0, note: p?.note ?? "" };
			if (p && p.to > p.from) { const size = (p.to - p.from) * this.now.length; if (this.kept + size <= KEPT) { at.was = this.now.map((c) => c.slice(p.from, p.to)); at.size = size; this.kept += size; } p.channels.forEach((x, c) => this.now[c].set(x, p.from)); } this.done.push(at); this.say({ do: "stepped", gen: this.gen, i, note: at.note }); if (at.to > at.from) this.changed(at.from, at.to); this.ended(); return;
		}
		const d = this.after.shift(); if (d) this.answer(d);
	}
	answer(d) {
		const back = (o, list = []) => this.say({ do: "answer", id: d.id, ...o }, list), n = this.now[0].length;
		try {
			if (d.do === "learn") return back({ profile: learnNoise(this.now, d.from, d.to) }); if (d.do === "look") return back({ found: troubles(this.was) });
			let channels, from = 0; if (d.do === "take") channels = repair(this.now, { steps: [], volume: this.volume });
			else if (d.area) { const g = alone(d.of === "before" ? this.was : this.now, d.area); let r; do r = g.next(); while (!r.done); if (!r.value) throw new Error("There is nothing in the area."); ({ from, channels } = r.value); const b = boundsOf(d.area).t, a = Math.max(0, Math.floor(b[0]) - from), e = Math.min(channels[0].length, Math.ceil(b[1]) - from); channels = channels.map((c) => c.slice(a, e)); from += a; }
			else { from = Math.max(0, Math.floor(d.from ?? 0)); const to = Math.min(n, Math.ceil(d.to ?? n)), read = this.source(d.of); channels = this.now.map((_, c) => { const o = new Float32Array(Math.max(0, to - from)); read(c, from, Math.max(from, to), o); return o; }); }
			if (!channels[0].length) throw new Error("There is nothing to hear there."); if (d.do === "listen" && d.of !== "before" && this.volume) channels = repair(channels, { steps: [], volume: this.volume }); let top = 0; for (const c of channels) for (const v of c) { const x = Math.abs(v); if (x > top) top = x; } back({ channels, from, top: 20 * Math.log10(Math.max(1e-7, top)) }, channels.map((c) => c.buffer));
		} catch (e) { back({ wrong: e.message }); }
	}
}
