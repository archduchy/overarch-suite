// How many times faster than real time 30 tracks play: with the usual effects, with every effect there is in FX, and with sources, lines and sends on every track. Playing live needs more than once real time
// with room to spare; asked here: 3 times for the mixes, and for 30 of any one effect more than once. Plain node, no sound, no window. Alone: `node tools/tests/sound-all-speed.cjs`.
const path = require("node:path"), { pathToFileURL } = require("node:url");
/** `each`: 30 tracks with one effect, every kind by itself; without it the mixes. Both in one go take longer than the suite gives a test. */
async function run(check, root, note = () => {}, each = false) {
	const at = (f) => import(pathToFileURL(path.join(root, "shared", f)).href), S = await at("sound.mjs"), E = await at("sound-engine.mjs"), { FX, MODS, newFx, newMod } = await at("sound-fx.mjs"), RATE = 48000, TRACKS = 30;
	let seed = 3; const noise = () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (seed >>> 0) / 2 ** 31 - 1; };
	const sound = Float32Array.from({ length: 12000 }, (_, i) => .3 * noise() * Math.exp(-i / 4000)), audio = () => ({ channels: [sound], frames: sound.length }), files = [{ id: "f1", sha: "a".repeat(64), name: "Hit", ext: "wav", frames: sound.length, hits: [[0, 1]] }], kinds = Object.keys(FX), mods = Object.keys(MODS);
	/** 30 tracks with a sound every quarter second into 4 buses. `rig(i)`: what track i carries. */
	const doc = (rig, seconds, { bus = () => [], master = [] } = {}) => {
		const tracks = Array.from({ length: TRACKS }, (_, i) => ({ id: `t${i + 1}`, name: "t", out: `b${i % 4 + 1}`, volume: -12, pan: i % 5 * 20 - 40, ...rig(i) })), buses = Array.from({ length: 5 }, (_, i) => ({ id: `b${i + 1}`, name: "b", kind: "bus", fx: i < 4 ? bus(i) : [] }));
		const clips = []; for (let i = 0; i < TRACKS; i++) for (let k = 0; k < seconds * 4; k++) clips.push({ id: `c${clips.length + 1}`, track: `t${i + 1}`, file: "f1", at: k * 12000 + i * 97, length: 12000 });
		const s = S.parse(JSON.parse(JSON.stringify({ files, tracks: [...tracks, ...buses], clips, master: { fx: master } })), { fail: (t) => { throw new Error(t); } }); return { ...S.soundOf({}), ...s };
	};
	// The whole is measured in the time this thread itself had the processor. Windows counts that in steps of 16 ms, too coarse for one piece: each piece is made three times and its shortest time is what it costs by itself.
	const times = (s, seconds) => {
		const own = [], clocks = [], spent = () => { const u = process.threadCpuUsage(); return (u.user + u.system) / 1000; }; let least = Infinity;
		for (let round = 0; round < 3; round++) { const m = E.createMixer({ sound: s, fps: 30, audio }); m.seek(0); const t = spent(), c = performance.now(); for (let i = 0, k = 0; i < seconds * RATE; i += 2048, k++) { const a = performance.now(); m.render(2048); own[k] = Math.min(own[k] ?? Infinity, performance.now() - a); } least = Math.min(least, spent() - t); clocks.push(performance.now() - c); }
		return { times: seconds * 1000 / least, clock: seconds * 1000 / Math.min(...clocks), worst: Math.max(...own) };
	};
	const say = (what, r, least) => { const t = `${r.times.toFixed(1)} × real time (${r.clock.toFixed(1)} × by the clock), worst 2048 samples (43 ms of sound) ${r.worst.toFixed(1)} ms`; note(`${what}: ${t}`); check(`${what}: at least ${least} × real time (${t})`, r.times >= least && r.worst < 2048 / RATE * 1000, r); };
	times(doc(() => ({}), 2), 2); // so that what is measured is compiled code
	if (each) { for (const kind of kinds) say(`30 tracks with ${FX[kind].name} (${kind}) each`, times(doc(() => ({ fx: [newFx("x1", kind)] }), 3), 3), 1); return; }
	const usual = (i) => ({ fx: [newFx("x1", "eq"), newFx("x2", "comp"), ...i % 3 === 0 ? [newFx("x3", "delay")] : [], ...i % 5 === 0 ? [newFx("x4", "dist")] : []] }), rooms = { bus: (i) => i === 0 ? [newFx("x1", "reverb")] : [], master: [newFx("x1", "comp")] };
	say("30 plain tracks", times(doc(() => ({}), 8), 8), 3);
	say("30 tracks with EQ and compressor, delay on 10, distortion on 6, a reverb bus", times(doc(usual, 8, rooms), 8), 3);
	say("30 tracks with three effects each, the eight kinds 1.5.1 had in turn", times(doc((i) => ({ fx: [0, 1, 2].map((j) => newFx(`x${j + 1}`, kinds[(i * 3 + j) % 8])) }), 8, rooms), 8), 3);
	say(`30 tracks with three effects each, all ${kinds.length} kinds in turn`, times(doc((i) => ({ fx: [0, 1, 2].map((j) => newFx(`x${j + 1}`, kinds[(i * 3 + j) % kinds.length])) }), 8, rooms), 8), 3);
	say("… with two sources, three lines and a send on every track as well", times(doc((i) => ({ ...usual(i), mods: [{ ...newMod("m1", mods[i % mods.length]), ...MODS[mods[i % mods.length]].listens && { from: null }, to: [["x1.g2", .3]] }, { ...newMod("m2", mods[(i + 1) % mods.length]), to: [["pan", .2]] }], lines: { volume: [[0, -3], [8 * RATE, 3]], "x2.threshold": [[0, -30], [8 * RATE, -10]], "x1.f2": [[0, 200], [8 * RATE, 4000]] }, sends: [{ to: "b5", volume: -12 }] }), 8, rooms), 8), 3);
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out"), (x) => h.note(x)); };
module.exports.each = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out"), (x) => h.note(x), true); };
/** Plain node: what failed gives an exit code of 1. */
module.exports.alone = (each) => { let bad = 0, all = 0; run((n, ok, got) => { all++; if (!ok) { bad++; process.exitCode = 1; } console.log(ok ? "ok  " : "BAD ", n, ok ? "" : JSON.stringify(got)); }, path.join(__dirname, "../../app/out"), () => {}, each).then(() => console.log(`${all - bad}/${all} pass`)).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); }); };
if (require.main === module) module.exports.alone(false);
