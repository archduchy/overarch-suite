// The sums between the sound's clock and the picture: the frame of every sample, over passes and frame rates, without a window. Alone: `node tools/tests/sound-clock.cjs`.
const path = require("node:path"), { pathToFileURL } = require("node:url");
async function run(check, root) {
	const at = (f) => import(pathToFileURL(path.join(root, f)).href), C = await at("renderer/studio/sound-clock.js"), { frameSample } = await at("shared/sound.mjs");
	// core/nav playTime, as the app plays without sound
	const playTime = (start, elapsed, wa, fps, loop) => { const fa = Math.round(wa[0] * fps), n = Math.round(wa[1] * fps) - fa + (loop ? 0 : 1), f0 = Math.round(start * fps); return (fa + ((f0 >= fa && f0 < fa + n ? f0 - fa : 0) + Math.floor(elapsed * fps + 1e-9)) % n) / fps; };
	let wrong = 0, worst = 0, tried = 0;
	for (const fps of [12, 24, 25, 29.97, 30, 48, 59.94, 60, 7]) for (const loop of [true, false]) for (const wa of [[0, 4], [1, 2.5], [0, 600]]) {
		const p = C.passOf(wa, fps, loop);
		for (const f of [0, 1, 2, 3, p.frames >> 1, p.frames - 1]) { const s = frameSample(p.first + f, fps); tried++; if (Math.round(C.timeOf(s, wa, fps, loop) * fps) !== p.first + f || f && Math.round(C.timeOf(s - 1, wa, fps, loop) * fps) !== p.first + f - 1) wrong++; }
		for (let i = 0; i < 400; i++) { // the same picture as the clock without sound, any number of passes later
			const e = i * .0371 + 1e-5 + (i % 7) * p.length / 48000, inPass = (e * 48000) % p.length, a = Math.round(C.timeOf(p.from + inPass, wa, fps, loop) * fps), b = Math.round(playTime(wa[0], e, wa, fps, loop) * fps), d = Math.abs(a - b); tried++;
			if (d > 1 && d !== p.frames - 1) wrong++; if (d === 1) worst++;
		}
	}
	check("every sample belongs to the frame the app shows then, at all frame rates and over many passes", wrong === 0 && worst < tried * .002, { wrong, worst, tried });
	const p = C.passOf([1, 2], 30, false); check("a pass that doesn't loop holds the end frame too", p.first === 30 && p.frames === 31 && p.length === 49600 && p.from === 48000, p);
	check("a start outside the work area begins at its start", p.starts(0) === 30 && p.starts(1.5) === 45 && p.starts(2) === 60 && p.starts(3) === 30, p);
	const a = { comp: {}, tracks: {}, sound: { clips: [1] } }; check("a change of sound alone is told from any other", C.onlySound(a, { ...a, sound: { clips: [] } }) && C.onlySound(a, { comp: a.comp, tracks: a.tracks }) && !C.onlySound(a, { ...a, tracks: {} }) && !C.onlySound(a, { ...a, extra: 1 }));
}
module.exports = async (h) => run(h.check, path.join(process.env.R6T_APP, "out"));
if (require.main === module) { let bad = 0; run((n, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok " : "BAD"} ${n}${ok ? "" : ` ${JSON.stringify(got)}`}`); }, path.resolve(__dirname, "../../app/out")).then(() => process.exit(bad ? 1 : 0), (e) => { console.error(e); process.exit(1); }); }
