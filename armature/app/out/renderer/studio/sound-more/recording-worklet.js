// Takes what comes from the microphone and sends it on in pieces, each with its place in the output's own count, so nothing depends on how busy the window is. Puts out nothing.
// Chromium's currentFrame now and then stands still for one block and then goes on by two, though every block comes. So the blocks are counted here, and only a count that is ahead of that says that some are missing.
const SIZE = 2048, BLOCK = 128;
class ArmatureRecorder extends AudioWorkletProcessor {
	constructor() { super(); this.parts = null; this.n = 0; this.frame = 0; /* where the next block belongs if none is missing */ this.next = 0; }
	process([input]) {
		const n = input[0]?.length ?? 0, at = Math.max(this.next, currentFrame); this.next = at + (n || BLOCK); if (!n) { this.send(); return true; } if (this.parts && (this.parts.length !== input.length || this.frame + this.n !== at)) this.send();
		if (!this.parts) { this.parts = input.map(() => new Float32Array(SIZE)); this.n = 0; this.frame = at; } input.forEach((c, i) => this.parts[i].set(c, this.n)); this.n += n; if (this.n + n > SIZE) this.send(); return true;
	}
	send() { if (!this.parts) return; const channels = this.parts.map((c) => c.subarray(0, this.n)); this.port.postMessage({ frame: this.frame, n: this.n, channels }, channels.map((c) => c.buffer)); this.parts = null; this.n = 0; }
}
registerProcessor("armature-recorder", ArmatureRecorder);
