// The sums behind the sliders in a track's head (studio/sound-head.js), without a window. Alone: `node tools/tests/sound-head-math.cjs`.
const J = JSON.stringify, fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { pathToFileURL } = require("node:url");

/** sound-head.js and the panels' parts as they are; only the app's own window parts, which plain node can't load, are a stand-in. */
async function load(root) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "armature-head-")), url = (f) => pathToFileURL(f).href, studio = path.join(root, "renderer/studio"), mine = ["sound-fx-panel", "sound-head"];
	fs.writeFileSync(path.join(tmp, "app.mjs"), "export const app = {};\n");
	try {
		for (const n of mine) fs.writeFileSync(path.join(tmp, `${n}.mjs`), fs.readFileSync(path.join(studio, `${n}.js`), "utf8").replace(/from "([^"]+)"/g, (_, from) => `from "${from === "./app.js" ? "./app.mjs" : mine.includes(from.slice(2, -3)) ? `${from.slice(0, -3)}.mjs` : url(path.join(studio, from))}"`));
		return { F: await import(url(path.join(tmp, "sound-fx-panel.mjs"))), H: await import(url(path.join(tmp, "sound-head.mjs"))), E: await import(url(path.join(root, "shared/sound-edit.mjs"))), S: await import(url(path.join(root, "shared/sound.mjs"))), D: await import(url(path.join(studio, "sound-draw.js"))) };
	} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function run(check, root) {
	const { F, H, E, S, D } = await load(root), is = (what, got, want) => check(what, J(got) === J(want), got), near = (a, b, by = 1e-6) => Math.abs(a - b) <= by;
	const clip = (id, o = {}) => S.make("clip", { id, track: "t1", file: "f1", at: 48000 * Number(id.slice(1)), length: 24000, ...o });
	const doc = (clips, track = {}) => ({ comp: { fps: 30, length: 20, workArea: [0, 20] }, sound: { ...S.soundOf({}), files: [S.make("file", { id: "f1", sha: "0".repeat(64), name: "A", ext: "wav", frames: 48000, channels: 1, hits: [[6000, 1]] })], patterns: [S.make("pattern", { id: "p1", name: "P" })], tracks: [S.make("track", { id: "t1", name: "One", ...track }), S.make("track", { id: "t2", name: "Two" }), S.make("track", { id: "b1", name: "Bus", kind: "bus" })], clips } });
	const row = (d, id = "t1") => D.layoutOf(d.sound).byTrack.get(id), none = new Set(), of = (d, sel = none, id) => H.numbersOf(row(d, id), sel), vals = (d, key) => d.sound.clips.map((c) => c[key]);

	// which clips, and what the numbers say
	const same = doc([clip("c1", { pitch: 3, speed: 2 }), clip("c2", { pitch: 3, speed: 2 }), clip("c3", { track: "t2", pitch: 9 })]), n = of(same);
	is("none chosen: all clips of this track and of no other", [n.pitch.ids, n.pitch.chosen, n.pitch.lo, n.pitch.hi, n.pitch.differ, n.speed.mid], [["c1", "c2"], false, 3, 3, false, 2]);
	is("a chosen clip of another track changes nothing here", [of(same, new Set(["c3"])).pitch.ids, of(same, new Set(["c3"]), "t2").pitch.chosen], [["c1", "c2"], true]);
	const mixed = doc([clip("c1", { pitch: -2, speed: 1 }), clip("c2", { pitch: 4, speed: 4 }), clip("c3", { pitch: 1, speed: 2 })]), m = of(mixed);
	is("different clips: from, to and the middle; of speeds the middle in octaves", [m.pitch.lo, m.pitch.hi, m.pitch.mid, m.pitch.differ, m.speed.lo, m.speed.hi, m.speed.mid], [-2, 4, 1, true, 1, 4, 2]);
	is("two chosen", of(mixed, new Set(["c1", "c3"])).pitch.ids, ["c1", "c3"]);
	is("the words", [H.wordsFor("pitch", m.pitch).all, H.wordsFor("pitch", m.pitch).slim, H.wordsFor("speed", n.speed).all, H.wordsFor("volume", n.volume).all, H.wordsFor("pitch", m.pitch).said, H.wordsFor("speed", n.speed).said], ["mixed", "mixed", "2", "0.0", "mixed, from -2 to 4 st", "2×"]); const way = (key, x) => H.filledOf(key, x).map((v) => Math.round(v * 1000) / 1000);
	is("the filled stretch: from the middle to the knob, of different ones from the lowest to the highest, the volume from its end", [way("pitch", of(doc([clip("c1")])).pitch), way("pitch", n.pitch), way("pitch", of(doc([clip("c1", { pitch: -30 })])).pitch), way("speed", n.speed), way("pitch", m.pitch), way("speed", m.speed), way("volume", n.volume)[0]], [[.5, .5], [.5, .563], [0, .5], [.5, .75], [.458, .583], [.5, 1], -1]); const long = H.wordsFor("pitch", of(doc([clip("c1", { pitch: -12.35 })])).pitch); is("a long number is short in a narrow head, and whole in the tip", [long.all, long.slim, /\(-12\.35 st\)/.test(long.tip)], ["-12.35", "-12.3", true]);
	const tip = (key, x) => H.wordsFor(key, x).tip.split(/\. |$/)[0];
	is("the tip says whose it is", [tip("speed", of(same).speed), tip("speed", of(same, new Set(["c1", "c2"])).speed), tip("speed", of(same, new Set(["c1"])).speed), tip("pitch", of(doc([clip("c1")])).pitch), tip("volume", n.volume)], ["Speed of all clips on this track", "Speed of the 2 chosen clips", "Speed of the chosen clip", "Pitch of the clip on this track", "Volume of this track"]);
	is("no clips: shown, and why", [of(same, none, "t2").pitch.why, of(doc([])).pitch.why, of(doc([])).pitch.mid, of(doc([])).speed.mid, of(doc([])).volume.why], [null, "none", 0, 1, null]); check("and the tip says so", /no clips yet/.test(H.wordsFor("pitch", of(doc([])).pitch).tip));
	const locked = of(doc([clip("c1", { pitch: 5 })], { lock: true })); is("locked: its numbers are there, and only the volume moves", [locked.pitch.why, locked.speed.why, locked.pitch.mid, locked.volume.why], ["locked", "locked", 5, null]);
	const pat = doc([clip("c1", { file: null, pattern: "p1" })]); is("a pattern has a pitch and no speed", [of(pat).pitch.why, of(pat).speed.why], [null, "pattern"]); is("beside a sound it is left out of Speed", of(doc([clip("c1", { file: null, pattern: "p1" }), clip("c2")])).speed.ids, ["c2"]);
	is("a bus has only its volume", Object.keys(of(same, none, "b1")), ["volume"]);
	check("worked out once for a document and a choice", of(same) === of(same) && of(same, new Set()) !== n);
	const line = E.setLine(same, { clip: "c1" }, "pitch", [[0, 0, "line"], [12000, 5, "line"]]).doc, moved = of(line).pitch.moved; check("a line that moves the pitch: from where to where", moved && moved[0] === 3 && moved[1] >= 8, moved); is("without one: nothing", n.pitch.moved, null);

	// what a movement does
	const set = (d, key, v, o, sel) => H.bring(E, d, "t1", key, of(d, sel)[key], v, o).doc;
	is("equal clips all get the value", [vals(set(same, "pitch", 7.2), "pitch"), vals(set(same, "pitch", 7.2, { by: .1 }), "pitch"), vals(set(same, "speed", .52), "speed")], [[7, 7, 9], [7.2, 7.2, 9], [.5, .5, 1]]);
	is("different pitches keep what lies between them", vals(set(mixed, "pitch", 6), "pitch"), [3, 9, 6]); const sp = vals(set(mixed, "speed", 1), "speed"); check("different speeds keep their proportions", near(sp[1] / sp[0], 4) && near(sp[2] / sp[0], 2) && near(sp[0], .5), sp);
	is("also where one of them is at the end", vals(set(mixed, "pitch", 60), "pitch"), [42, 48, 45]); const far = vals(set(mixed, "speed", 19), "speed"); check("and of speeds", near(far[1], 20, 1e-4) && near(far[1] / far[0], 4, 1e-4), far);
	is("typed or put back: all get that very value", [vals(set(mixed, "pitch", 0, { exact: true }), "pitch"), vals(set(mixed, "speed", 1, { exact: true }), "speed"), vals(set(mixed, "pitch", -48, { exact: true }), "pitch")], [[0, 0, 0], [1, 1, 1], [-48, -48, -48]]);
	is("only the chosen ones", vals(set(mixed, "pitch", 10, {}, new Set(["c2"])), "pitch"), [-2, 10, 1]);
	is("the volume is the track's", [set(same, "volume", -6.04).sound.tracks.map((t) => t.volume), vals(set(same, "volume", -6), "volume")], [[-6, 0, 0], [0, 0, 0]]);
	const own = E.setSpeed(same, ["c1", "c2"], { speed: 1.5 }, { alone: true }).doc; is("a clip lies as the clip's own panel would lay it", set(same, "speed", 1.5).sound.clips, own.sound.clips);
	const keep = doc([clip("c1", { keepPitch: true }), clip("c2")]); is("Keep Pitch of each clip stays", vals(set(keep, "speed", 2), "keepPitch"), [true, false]); const fits = doc([clip("c1", { speed: 2, length: 12000 }), clip("c2", { speed: 2, length: 9000 })]); is("there and back again is the same, for clips that lie inside their sound", set(set(fits, "speed", 4), "speed", 2).sound.clips, fits.sound.clips);

	// the sliders' places
	const P = H.PARTS; is("the ends and the middle", [P.pitch.value(0), P.pitch.value(1), P.pitch.share(0), P.speed.value(0), P.speed.value(1), P.speed.share(1)].map((v) => F.rounded(v, 6)), [-24, 24, .5, .25, 4, .5]); check("there and back", [.1, .33, .9].every((u) => ["volume", "pitch", "speed"].every((k) => near(P[k].share(P[k].value(u)), u, 1e-4)))); is("the volume lies as in the mixer", [P.volume.share(0), P.volume.value(1)], [D.dbShare(0), 24]);
	is("typing reaches all that is allowed", [P.pitch.least, P.pitch.most, P.speed.least, P.speed.most], [-48, 48, .05, 20]);

	// one movement, one step
	let now = mixed; const steps = [], hub = { doc: () => now, edit(fn, label, group) { const r = fn(now), d = r.doc ?? r; if (d === now) return; if (steps.at(-1)?.group !== group) steps.push({ was: now, label, group }); now = d; } }, was = m.pitch, g = F.gesture(hub, "pitch");
	for (const v of [2, 5, 9, 40, 3]) g.apply((d) => H.bring(E, d, "t1", "pitch", was, v)); is("a long drag: one step, and no rounding adds up", [steps.length, vals(now, "pitch")], [1, [0, 6, 3]]); g.cancel(); is("Escape: what was there", now === mixed, true);

	// many clips
	const many = doc(Array.from({ length: 50000 }, (_, i) => clip(`c${i + 1}`, { at: i * 100, pitch: i % 7 }))); row(many); const t0 = performance.now(); of(many); const took = performance.now() - t0; check("50,000 clips on one track are added up within one picture", took < 16, took);
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) { let bad = 0, all = 0; run((n, ok, got) => { all++; if (!ok) { bad++; process.exitCode = 1; } console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 500) ?? ""); }, path.join(__dirname, "../../app/out")).then(() => console.log(`${all - bad}/${all}`)).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); }); }
