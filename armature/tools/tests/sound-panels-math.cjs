// The sums behind the Sound view's panels (mixer, pattern, library, clip, effects), without a window. Alone: `node tools/tests/sound-panels-math.cjs`.
const J = JSON.stringify, fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { pathToFileURL } = require("node:url");

/** The panels import the app's own window parts, which plain node can't load: copies are loaded in which those two are stand-ins and everything else is the real file. */
async function load(root) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "armature-panels-")), url = (f) => pathToFileURL(f).href, studio = path.join(root, "renderer/studio");
	fs.writeFileSync(path.join(tmp, "app.mjs"), "export const app = {};\n"); fs.writeFileSync(path.join(tmp, "audio.mjs"), "export const addBytes = () => null;\n");
	const out = {};
	try {
		const names = ["sound-fx-panel", "sound-folders", "sound-library", "sound-clip", "sound-mixer", "sound-pattern"];
		for (const n of names) fs.writeFileSync(path.join(tmp, `${n}.mjs`), fs.readFileSync(path.join(studio, `${n}.js`), "utf8").replace(/from "([^"]+)"/g, (_, from) => `from "${
			from === "./app.js" ? "./app.mjs" : from === "./sound-audio.js" ? "./audio.mjs" : names.includes(from.slice(2, -3)) ? `${from.slice(0, -3)}.mjs` : url(path.join(studio, from))}"`));
		for (const n of names) out[n.slice(6)] = await import(url(path.join(tmp, `${n}.mjs`)));
	} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
	return out;
}

async function run(check, root) {
	const { "fx-panel": F, folders: D, library: L, clip: C, mixer: M, pattern: P } = await load(root), near = (a, b, by = 1e-6) => Math.abs(a - b) <= by, is = (what, got, want) => check(what, J(got) === J(want), got);

	// folders of sounds: each sound in its own, nothing twice, and folders without a sound only when they were added themselves
	const view = { folders: [{ id: 7, name: "Hits", gone: false }, { id: 9, name: "Away", gone: true }], sounds: [{ id: 1, folder: 7, name: "a", sub: "" }, { id: 2, folder: 7, name: "b", sub: "soft\\low 10" }, { id: 3, folder: 7, name: "c", sub: "Soft\\low 9", twin: 1 }, { id: 4, folder: 7, name: "d", sub: "metal", online: true }] }, T = D.treeOf(view), [hits, away] = T.top, soft = hits.dirs[1];
	is("folders: in each other, in Explorer's order", [hits.sounds.map((s) => s.id), hits.dirs.map((d) => d.name), soft.sounds.length, soft.dirs.map((d) => [d.name, d.sounds.map((s) => s.id)])], [[1], ["metal", "soft"], 0, [["low 9", [3]], ["low 10", [2]]]]);
	is("folders: counted with those below, online ones too", [hits, soft, away].map((d) => [d.all, d.online, d.gone]), [[4, 1, false], [2, 0, false], [0, 0, true]]);
	is("a waveform: the loudest of each column, on either side", [...D.loudest([Float32Array.of(0, .5, 0, 0), Float32Array.of(0, 0, -1, .2)], 2)], [128, 255]); is("of fewer samples than columns", [...D.loudest([Float32Array.of(1, 0)], 4)], [255, 255, 0, 0]);

	// the long list draws only what is seen
	is("list: the top", L.listWindow(0, 300, 30, 5951), { first: 0, end: 14 }); is("list: the middle", L.listWindow(3000, 300, 30, 5951), { first: 96, end: 114 }); is("list: the end", L.listWindow(30 * 5951 - 300, 300, 30, 5951), { first: 5937, end: 5951 });
	is("list: empty", L.listWindow(0, 300, 30, 0), { first: 0, end: 0 }); check("list: scrolled past a shortened list", L.listWindow(9000, 300, 30, 3).end === 3 && L.listWindow(9000, 300, 30, 3).first <= 3);
	is("list: a row above comes to the top, one below to the bottom, one in sight stays", [L.scrollFor(300, 300, 30, 2), L.scrollFor(0, 300, 30, 20), L.scrollFor(60, 300, 30, 4)], [60, 330, 60]);
	is("lengths", [L.lengthText(.25), L.lengthText(4.24), L.lengthText(31.6), L.lengthText(125), L.lengthText(null)], ["250 ms", "4.2 s", "32 s", "2:05", ""]);
	check("licences in short", L.shortLicense("Creative Commons 0") === "CC0" && L.shortLicense("") !== undefined && L.shortLicense("x".repeat(80)).length <= 80, [L.shortLicense("Creative Commons 0"), L.shortLicense("")]);
	is("how often each sound is used", [...L.usesOf({ files: [{ id: "f1" }, { id: "f2" }], clips: [{ file: "f1" }, { file: "f1" }, { file: null }], patterns: [{ rows: [{ file: "f2" }, { file: "f1" }] }] })].sort(), [["f1", 3], ["f2", 1]]);
	is("Roblox ids", ["", " 123 ", "rbxassetid://9", "https://create.roblox.com/store/asset/456/Name", "https://evil.example/1", "0", "12a"].map(L.robloxId), [null, 123, 9, 456, false, false, false]);
	// the small picture, from the outline the app really makes (sound-hits.mjs)
	const { peaks } = await import(pathToFileURL(path.join(root, "shared/sound-hits.mjs")).href), made = (frames, ...parts) => ({ peaks: peaks({ frames, channels: parts.map((f) => Float32Array.from({ length: frames }, (_, i) => f(i / frames))) }) });
	const jump = (u) => u < .5 ? .25 : -.75, mono = [...L.waveColumns(made(48000, jump), 24)];
	check("the small picture of a mono sound: the loudest of each column", mono.length === 24 && near(mono[0], .25) && near(mono[11], .25) && near(mono[23], .75), mono);
	const stereo = [...L.waveColumns(made(200000, () => .1, (u) => u < .25 ? -.9 : .3), 8)]; check("of a stereo one: the louder side, over several levels", near(stereo[0], .9) && near(stereo[1], .9) && near(stereo[2], .3) && near(stereo[7], .3), stereo);
	const short = [...L.waveColumns(made(100, () => .5), 24)]; check("a sound shorter than the picture is wide", short.every((v) => near(v, .5)), short); is("no outline, a flat picture", [...L.waveColumns({}, 2)], [0, 0]);

	// sliders
	check("slider: ends and middle", F.toPos(0, 0, 10) === 0 && F.toPos(10, 0, 10) === 1 && F.toPos(99, 0, 10) === 1 && F.fromPos(.5, -10, 10) === 0 && F.fromPos(2, -10, 10) === 10);
	check("slider: a log one gives equal ratios", near(F.fromPos(.5, 20, 20000, true), Math.sqrt(20 * 20000), 1e-6) && near(F.toPos(F.fromPos(.3, 20, 20000, true), 20, 20000, true), .3), F.fromPos(.5, 20, 20000, true));
	{ const { FX, MODS } = await import(pathToFileURL(path.join(root, "shared/sound-fx.mjs")).href), lost = Object.entries({ ...FX, ...MODS }).flatMap(([kind, f]) => f.params.filter((p) => !Array.isArray(p[6])).flatMap((p) => [p[2], p[3], p[4]].filter((v) => F.rounded(v, F.fineOf(p).decimals) !== v).map((v) => `${kind}.${p[0]} ${v} ${p[5]}: ${F.valueText(p, v)}`)));
		check("the smallest, the largest and the first value of every setting can be set and read as they are, slow rates too", lost.length === 0, lost.slice(0, 12)); }
	check("every parameter has a step and decimals", Object.values((await import(pathToFileURL(path.join(root, "shared/sound-fx.mjs")).href)).FX).every((f) => f.params.every((p) => Array.isArray(p[6]) || (F.fineOf(p).step > 0 && F.fineOf(p).decimals >= 0))));
	is("several clips: a number they share, and one they don't", [F.mixed([{ a: 1 }, { a: 1 }], (c) => c.a), F.mixed([{ a: 1 }, { a: 2 }], (c) => c.a)], [{ value: 1, mixed: false }, { value: 1, mixed: true }]);
	is("chosen clips, in the order they were chosen, gone ones left out", C.chosenClips({ clips: [{ id: "c1" }, { id: "c2" }] }, new Set(["c2", "c9", "c1"])).map((c) => c.id), ["c2", "c1"]);

	// the mixer
	check("fader: 0 dB stands high, and back again", M.faderPos(0) === 720 && M.faderDb(720) === 0 && M.faderDb(0) === -60 && M.faderDb(1000) === 24 && [-30, -6, 6].every((v) => near(M.faderDb(M.faderPos(v)), v, .11)), [M.faderPos(0), M.faderPos(-6)]);
	let m = { level: 0, hold: 0, since: 0, clip: false }; m = M.meterStep(m, .5, 1000, 16); check("meter: rises at once", m.level === .5 && m.hold === .5 && !m.clip, m);
	let n = M.meterStep(m, 0, 1100, 100); check("meter: falls slowly, the peak is held", n.level < .5 && n.level > .2 && n.hold === .5, n);
	for (let t = 1200; t < 6000; t += 100) n = M.meterStep(n, 0, t, 100); check("meter: in the end it is still", n.level === 0 && n.hold === 0, n);
	check("meter: a clip stays lit", M.meterStep(M.meterStep(m, 1.2, 2000, 16), .1, 9000, 100).clip === true); check("meter: heights", M.meterShare(0) === 0 && near(M.meterShare(1), .72));
	const sound = { tracks: [{ id: "a", kind: "bus", out: "b" }, { id: "b", kind: "bus", out: null }, { id: "c", kind: "bus", out: "a" }, { id: "t", kind: "sound", out: null }] };
	is("a bus can't go to itself or into a circle", sound.tracks.slice(0, 3).map((t) => M.outputsFor(sound, t).map((b) => b.id)), [["b"], [], ["a", "b"]]); is("a track can go to every bus", M.outputsFor(sound, sound.tracks[3]).map((b) => b.id), ["a", "b", "c"]);

	// the pattern
	check("graph: a height and its value", ["volume", "pan", "pitch", "shift"].every((k) => { const [a, b, zero] = P.GRAPHS[k]; return P.graphValue(P.graphY(a, 64, k), 64, k) === a && P.graphValue(P.graphY(b, 64, k), 64, k) === b && P.graphValue(P.graphY(zero, 64, k), 64, k) === zero && P.graphValue(-50, 64, k) === b && P.graphValue(500, 64, k) === a; }));
	is("a fast drag leaves no step out", P.stepsBetween(2, 0, 5, 3), [[3, 1], [4, 2], [5, 3]]); is("backwards too", P.stepsBetween(3, 4, 1, 0), [[2, 2], [1, 0]]); is("on the same step", P.stepsBetween(2, 0, 2, 7), [[2, 7]]);
	const pattern = { id: "p1", steps: 8, unit: "frames", every: 3, swing: 0, rows: [] }, clips = [{ pattern: "p1", at: 48000, length: 96000, from: 0 }], step = 48000 * 3 / 30;
	is("the step that is heard", [P.stepAt(pattern, clips, 30, 0), P.stepAt(pattern, clips, 30, 48000), P.stepAt(pattern, clips, 30, 48000 + step * 2 + 1), P.stepAt(pattern, clips, 30, 48000 + step * 9 + 1), P.stepAt(pattern, [], 30, 48000)], [-1, 0, 2, 1, -1]);
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) { let bad = 0, all = 0; run((n, ok, got) => { all++; if (!ok) { bad++; process.exitCode = 1; } console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 500) ?? ""); }, path.join(__dirname, "../../app/out")).then(() => console.log(`${all - bad}/${all}`)).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); }); }
