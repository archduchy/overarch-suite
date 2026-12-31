// The last step before the loudspeaker: plays what the mixer sent (sound-worker.js), one block after another, and counts what it played and what was missing. It never waits for anything. Nothing is imported here: a worklet
// has a world of its own. Tried in plain node with a made-up `registerProcessor` (tools/tests/sound-play.cjs).
const OUT = 256, IN = 64, EVERY = 8, FIRST = 1024;

/** One piece for scrubbing, faded at both ends. */
class Grain {
	constructor(L, R) { this.L = L; this.R = R; this.i = 0; this.end = L.length; this.soft = Math.min(240, L.length >> 1); }
	/** Another one takes over: gone within 5 ms. */
	hush() { this.end = Math.min(this.end, this.i + this.soft); }
	add(l, r) { const { L, R, soft } = this; for (let k = 0; k < l.length && this.i < this.end; k++, this.i++) { const g = Math.min(1, (this.i + .5) / soft, (this.end - this.i - .5) / soft); l[k] += g * L[this.i]; r[k] += g * R[this.i]; } return this.i < this.end; }
}

class ArmatureSound extends AudioWorkletProcessor {
	constructor() {
		super(); Object.assign(this, { gen: 0, queue: [], at: 0, m: 0, came: 0, begun: false, on: false, dry: false, missed: 0, gaps: 0, l: 0, r: 0, endL: 0, endR: 0, tail: 0, soft: 0, grain: null, old: null, count: 0, mix: null, early: null, next: null, skipped: 0 });
		this.port.onmessage = (e) => this.take(e.data);
	}
	take(d) {
		switch (d.do) {
			case "port": this.mix = d.port; this.mix.onmessage = (e) => this.take(e.data); break;
			case "play": this.hush(); Object.assign(this, { gen: d.gen, queue: [], at: 0, m: 0, came: 0, missed: 0, skipped: 0, begun: false, on: true, dry: false }); if (this.early?.gen === d.gen) for (const x of this.early.list) this.put(x); this.early = null; break;
			case "stop": this.hush(); Object.assign(this, { on: false, begun: false, queue: [], early: null }); break;
			// the two ways here are not in step: what comes before its "play" waits for it
			case "mix": if (d.gen === this.gen) { if (this.on) this.put(d); } else if (d.gen > this.gen) { if (this.early?.gen !== d.gen) this.early = { gen: d.gen, list: [] }; this.early.list.push(d); } break;
			case "grain": if (this.grain) { this.old = this.grain; this.old.hush(); } this.grain = new Grain(d.L, d.R);
		}
	}
	put(d) { this.queue.push(d); this.came += d.L.length; }
	/** What sounded last dies away instead of stopping dead. */
	hush() { if (this.begun && !this.dry) this.ring(); }
	ring() { this.tail = OUT; this.endL = this.l; this.endR = this.r; }
	/** Sample `m` of what was mixed is the one at `frame` of the output's own count. */
	tell(m, frame) { const d = { do: "heard", gen: this.gen, m, frame, missed: this.missed, gaps: this.gaps, skipped: this.skipped, held: this.came - this.m }; this.port.postMessage(d); this.mix?.postMessage(d); }
	process(_, [out]) {
		const l = out[0], r = out[1] ?? out[0], n = l.length; l.fill(0); r.fill(0);
		// the browser let some blocks go by without asking for them (seen right after the output woke): what is played comes later by that much, which is told at once
		if (this.on && this.begun && this.next !== null && currentFrame !== this.next) { this.skipped += currentFrame - this.next; this.tell(this.m, currentFrame); } this.next = currentFrame + n;
		if (this.on && !this.begun && this.came >= FIRST) { this.begun = true; this.tell(0, currentFrame); }
		let k = 0; if (this.on && this.begun) {
			while (k < n && this.queue.length > 0) { const q = this.queue[0], c = Math.min(n - k, q.L.length - this.at); l.set(q.L.subarray(this.at, this.at + c), k); r.set(q.R.subarray(this.at, this.at + c), k); this.at += c; k += c; if (this.at === q.L.length) { this.queue.shift(); this.at = 0; } }
			if (k > 0) { if (this.dry) { this.dry = false; this.soft = IN; this.tell(this.m, currentFrame); } for (let i = 0; i < k && this.soft > 0; i++, this.soft--) { const g = 1 - this.soft / IN; l[i] *= g; r[i] *= g; } this.l = l[k - 1]; this.r = r[k - 1]; } this.m += k;
			if (k < n) { if (!this.dry) { this.dry = true; this.gaps++; this.ring(); } this.missed += n - k; } if (k < n || ++this.count % EVERY === 0) this.tell(this.m, currentFrame + k);
		}
		if (this.tail > 0) for (let i = this.dry ? k : 0; i < n && this.tail > 0; i++, this.tail--) { const g = (1 - Math.cos(Math.PI * this.tail / OUT)) / 2; l[i] += this.endL * g; r[i] += this.endR * g; }
		if (this.old && !this.old.add(l, r)) this.old = null; if (this.grain && !this.grain.add(l, r)) this.grain = null; return true;
	}
}
registerProcessor("armature-sound", ArmatureSound);
