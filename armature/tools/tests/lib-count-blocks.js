// Counts how often Chromium's count of frames stands still for a block, for sound-record-frames.cjs. It runs beside the recorder, in the same output.
class BlockCounter extends AudioWorkletProcessor {
	constructor() { super(); this.last = null; this.still = 0; this.port.onmessage = () => this.port.postMessage(this.still); }
	process() { if (this.last !== null && currentFrame <= this.last) this.still++; this.last = currentFrame; return true; }
}
registerProcessor("block-counter", BlockCounter);
