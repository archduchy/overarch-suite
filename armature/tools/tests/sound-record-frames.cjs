// The recorder of the page "Record" in the real window, with Chromium's own count of frames: numbers that never come twice go in, and each has to come out once and at its place. No microphone, and an output that is nothing (sinkId none).
// Chromium's count stands still now and then, by chance: how often it did here is noted. What is done about it is proven block by block in sound-recording.cjs.
const path = require("node:path"), { pathToFileURL } = require("node:url");
module.exports = async (h) => {
	const counter = pathToFileURL(path.join(__dirname, "lib-count-blocks.js")).href, runs = await h.js(`(async () => {
		const { wholeOf } = await import(new URL("../shared/sound-more/recording.mjs", location.href).href), nap = (ms) => new Promise((r) => setTimeout(r, ms)), LONG = 48000 * 5;
		const one = async (gap) => {
			const c = new AudioContext({ sampleRate: 48000, latencyHint: "interactive", sinkId: { type: "none" } }); await c.audioWorklet.addModule(new URL("./studio/sound-more/recording-worklet.js", location.href)); await c.audioWorklet.addModule(${JSON.stringify(counter)});
			const buffer = c.createBuffer(1, LONG, 48000), x = buffer.getChannelData(0); for (let i = 0; i < LONG; i++) x[i] = (i + 1) / 1048576;
			const src = c.createBufferSource(), node = new AudioWorkletNode(c, "armature-recorder", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" }), count = new AudioWorkletNode(c, "block-counter"), parts = []; src.buffer = buffer; node.port.onmessage = ({ data }) => parts.push(data);
			src.connect(node).connect(c.destination); src.connect(count).connect(c.destination); if (c.state !== "running") await c.resume(); const ended = new Promise((r) => { src.onended = r; }); src.start();
			if (gap) { await nap(1500); src.disconnect(node); await nap(400); src.connect(node); } await ended; await nap(300); const still = await new Promise((r) => { count.port.onmessage = ({ data }) => r(data); count.port.postMessage(0); }); await c.close();
			const got = wholeOf(parts, 1).channels[0], v = (i) => Math.round(got[i] * 1048576); let first = 0; while (first < got.length && v(first) === 0) first++; let last = got.length - 1; while (last > first && v(last) === 0) last--;
			let wrong = 0, silent = 0, holes = 0; for (let i = first; i <= last; i++) { if (v(i) === 0) { silent++; if (v(i - 1) !== 0) holes++; } else if (v(i) - v(first) !== i - first) wrong++; } return { still, begins: v(first), ends: v(last), wrong, silent, holes, parts: parts.length };
		};
		const out = { whole: [], gap: [] }; for (let round = 0; round < 3; round++) { const all = await Promise.all([one(false), one(false), one(false), one(true)]); out.whole.push(...all.slice(0, 3)); out.gap.push(all[3]); } out.long = LONG; return out;
	})()`);
	const { whole, gap, long } = runs; h.note(`the count of frames stood still ${[...whole, ...gap].reduce((n, r) => n + r.still, 0)} times in ${whole.length + gap.length} recordings of 5 s`);
	h.check("every number that went in came out, once, in order, without a hole", whole.length === 9 && whole.every((r) => r.begins === 1 && r.ends === long && r.wrong === 0 && r.silent === 0), whole);
	h.check("nothing came for a while: one silence of that length, and all behind it is at its place", gap.length === 3 && gap.every((r) => r.begins === 1 && r.ends === long && r.wrong === 0 && r.holes === 1 && r.silent > 48000 * .2), gap);
};
