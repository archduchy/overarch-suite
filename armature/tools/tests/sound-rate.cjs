// Sound beside what 1.2.0 and the movable panels brought: another frame rate with every key on its frame, Claude's op for it, and files with effects, a shake, links and an anchor, with and without sounds.
// Without a window: `node tools/tests/sound-rate.cjs`.
const J = JSON.stringify, path = require("node:path"), { pathToFileURL } = require("node:url"), KEPT = ["length", "speed", "pitch", "keepPitch", "fadeIn", "fadeOut", "from", "volume", "pan", "hit", "lines"];
async function run(check, root) {
	const L = await require("./lib-effects.cjs")(root), { M, W, base, retime: T, K, side } = L, S = await import(pathToFileURL(path.join(root, "shared/sound.mjs")).href), { RATE, frameSample, hitOf, soundOf } = S, P = "RightShoulder.rotation.pitch", ok = (r) => { if (!(r.doc ?? r.ok)) throw new Error(J(r).slice(0, 400)); return r; };
	const go = (doc, ...ops) => { side(M); return ok(M.applyOps(doc, ops)); }, same = (a, b) => J(a) === J(b), clip = (d, id) => soundOf(d).clips.find((c) => c.id === id), sha = "a".repeat(64);
	const file = (id, frames, hits) => ({ id, sha: sha.replace(/a/g, id[1]), name: id, ext: "wav", frames, channels: 1, hits });
	/** Sounds whose hit lies on a frame of `fps`; `off`: samples beside it. */
	const sound = (fps, off = 0) => { const on = (f, lead) => frameSample(f, fps) + off - lead; return {
		files: [file("f1", 48000, [[4800, 1], [24000, .5]]), file("f2", 96000, [])], tracks: [{ id: "t1", name: "Hits", lines: { volume: [[frameSample(6, fps), -3], [frameSample(24, fps), -9, "smooth"]] } }],
		clips: [{ id: "c1", track: "t1", file: "f1", at: on(12, 4800), length: 30000, fadeIn: 1200, fadeOut: 4800, lines: { volume: [[0, 0], [20000, -6]] } }, { id: "c2", track: "t1", file: "f2", at: on(20, 0), length: 24000, from: 1000, speed: 1.5, pitch: 3 }, { id: "c3", track: "t1", file: "f1", at: on(30, 2400), length: 12000, speed: 2, keepPitch: true }] }; };
	const withAll = (fps, off) => {
		const plain = L.open({ schema: 5, ...L.body, comp: { ...L.comp, fps }, tracks: { [P]: [K(0, 0), K(10 / fps, 60), K(30 / fps, 0)] }, sound: sound(fps, off) }, M);
		return go(plain, { op: "shake", layer: "RightShoulder", amp: 2 }, { op: "addEffect", layer: "Body", effect: "delay", time: .2 }, { op: "link", layer: "Root", on: false, t: 0 }).doc;
	};
	const d30 = withAll(30); check("the document has a shake, an effect, a link and sounds", !!d30.shakes && !!d30.effects && !!d30.links && soundOf(d30).clips.length === 3, Object.keys(d30));

	// --- every key keeps its frame number ---
	for (const [was, now] of [[30, 60], [30, 24], [24, 30], [24, 23.976], [23.976, 60], [60, 12], [29.97, 25]]) {
		const d = withAll(was), before = J(d), e = T.framesKept(d, now).doc, back = T.framesKept(e, was).doc, s = soundOf(e);
		check(`${was} to ${now}: every hit is on the frame it was on, to the sample`, [["c1", 12], ["c2", 20], ["c3", 30]].every(([id, f]) => hitOf(s, clip(e, id)) === frameSample(f, now)), s.clips.map((c) => [c.id, hitOf(s, c)]));
		check(`${was} to ${now}: length, trim, speed, pitch, fades and the clip's own line stay, beside a shake and an effect too`, soundOf(d).clips.every((c) => KEPT.every((k) => same(c[k], clip(e, c.id)[k]))));
		check(`${was} to ${now}: a track's line goes along with the keys`, same(s.tracks[0].lines.volume.map((p) => p[0]), [frameSample(6, now), frameSample(24, now)]), s.tracks[0].lines.volume);
		check(`${was} to ${now} and back: the same sounds, and nothing was changed in place`, same(soundOf(back), soundOf(d)) && J(d) === before); check(`${was} to ${now}: what is there may stand in a file`, S.wrongIn(s) === null, S.wrongIn(s));
	}
	{
		let most = 0; for (const [was, now] of [[24, 60], [30, 24], [60, 25], [24, 30], [12, 24], [25, 60], [29.97, 24]]) for (let off = 1; off < 1500; off += 7) { const d = withAll30(was, off), b = T.framesKept(T.framesKept(d, now).doc, was).doc; for (const c of soundOf(d).clips) most = Math.max(most, Math.abs(c.at - clip(b, c.id).at)); }
		// one sample there is `ratio` samples back here: whole samples can't tell those apart, so half of the ratio is the least that is possible
		const wide = [[12, 60], [12, 120], [24, 120]].map(([was, now]) => { let n = 0; for (let off = 1; off < 1500; off++) { const d = withAll30(was, off), b = T.framesKept(T.framesKept(d, now).doc, was).doc; for (const c of soundOf(d).clips) n = Math.max(n, Math.abs(c.at - clip(b, c.id).at)); } return [was, now, n]; });
		function withAll30(fps, off) { return { ...L.open({ schema: 5, ...L.body, comp: { ...L.comp, fps }, sound: sound(fps, off) }, W) }; }
		check("hits between two frames, there and back: at most 1 sample off", most <= 1, most); check("over three times as many frames: no more than half of the ratio off", wide.every(([was, now, n]) => n <= Math.ceil(now / was / 2)), wide); console.log(`     between frames, there and back: at most ${most} sample(s) off; ${wide.map(([a, b, n]) => `${a} to ${b}: ${n}`).join(", ")}`);
	}
	{
		const raw = { ...sound(30), patterns: [{ id: "p1", name: "Steps", unit: "frames", every: 3, steps: 8, rows: [{ id: "r1", file: "f1", steps: [[0], [4]] }] }, { id: "p2", name: "Beat", unit: "bpm", every: 120, steps: 8, rows: [{ id: "r1", file: "f1", steps: [[0], [4]] }] }] };
		raw.clips.push({ id: "c4", track: "t1", pattern: "p1", at: frameSample(3, 30), length: frameSample(24, 30) }, { id: "c5", track: "t1", pattern: "p2", at: frameSample(3, 30), length: 96000 });
		const d = L.open({ schema: 5, ...L.body, sound: raw }, W), hits = (x, id) => S.voicesOf(soundOf(x), clip(x, id), x.comp.fps).map((v) => Math.round(v.hit)), e = T.framesKept(d, 60).doc, near = (a, b) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= 1);
		check("a pattern counted in frames: each step stays on its frame, and as many are heard", near(hits(e, "c4"), [3, 15].map((f) => frameSample(f, 60))) && hits(d, "c4").length === 2, [hits(d, "c4"), hits(e, "c4")]);
		check("a pattern counted by the beat keeps its tempo and its length", clip(e, "c5").length === 96000 && near(hits(e, "c5").map((h) => h - hits(e, "c5")[0]), hits(d, "c5").map((h) => h - hits(d, "c5")[0])), hits(e, "c5"));
		check("both back again: the same", same(soundOf(T.framesKept(e, 30).doc), soundOf(d)));
		for (const [name, B] of [["window", W], ["main", M]]) { side(B); const r = base.rated(d, 60), x = { ...r, comp: { ...r.comp, fps: 60 } }; check(`${name}: keys keep their time instead: every sound is heard when it was, a pattern in frames too`, ["c1", "c2", "c3", "c4", "c5"].every((id) => near(hits(x, id), hits(d, id))), [hits(x, "c4"), hits(d, "c4")]); }
		const by = go(d, { op: "comp", fps: 60 }).doc; check("Claude's comp op without keep does the same", by.comp.fps === 60 && near(hits(by, "c4"), hits(d, "c4")) && clip(by, "c1").at === clip(d, "c1").at, [hits(by, "c4"), soundOf(by).patterns[0].every]);
	}
	{
		const raw = sound(30); raw.clips = [{ id: "c1", track: "t1", file: "f1", at: 0, length: 30000 }, raw.clips[1]]; const d = L.open({ schema: 5, ...L.body, sound: raw }, W);
		check("a clip that would begin before 0 begins at 0, untrimmed", S.tooEarly(d, 60) === 1 && S.tooEarly(d, 30) === 0 && S.tooEarly(d, 24) === 0 && clip(T.framesKept(d, 60).doc, "c1").at === 0 && clip(T.framesKept(d, 60).doc, "c1").from === 0, S.tooEarly(d, 60));
		const r = go(d, { op: "comp", fps: 60, keep: "frames" }); check("Claude is told so, and the op moves the sounds as the window does", /1 sound begins at 0/.test((r.notes ?? []).join()) && same(soundOf(r.doc), soundOf(T.framesKept(d, 60).doc)), r.notes);
		check("nothing to say when none does", !/begins at 0/.test((go(d, { op: "comp", fps: 24, keep: "frames" }).notes ?? []).join()));
	}
	// --- files of 1.2.0 ---
	const boxes = (d) => go2(d, { op: "addEffect", layer: "o1", effect: "delay" }).doc, go2 = (doc, ...ops) => { side(M); return ok(M.applySceneOps(doc, ops, () => null)); };
	const docs = [["animation", (({ sound: _, ...d }) => d)(d30), 4]]; let sceneDoc; try { sceneDoc = boxes(L.open(L.scene(), M)); } catch (e) { check("a scene with an effect can be made", false, e.message); } if (sceneDoc) docs.push(["scene", sceneDoc, 4]);
	{ const f = L.flat(2), id = f.layers[0].id; docs.push(["2D project", go2(f, { op: "addEffect", layer: id, effect: "glow" }).doc, 5]); }
	for (const [what, d, n] of docs) for (const [name, B] of [["window", W], ["main", M]]) {
		const text = L.write(d, B); check(`${name}: ${what} with effects, no sounds: number ${n}, and byte for byte the same when opened and saved`, JSON.parse(text).schema === n && L.write(L.open(text, B), B) === text && !text.includes('"sound"'), JSON.parse(text).schema);
		const s = S.withSound(L.open(text, B), soundOf(d30)), t = L.write(s, B), j = JSON.parse(t), again = L.open(t, B), rest = JSON.parse(text); check(`${name}: ${what} with sounds: number ${n + 1}, effects, shake and links all kept`, j.schema === n + 1 && Object.keys(rest).every((k) => k === "schema" || same(j[k], rest[k])) && L.write(again, B) === t && soundOf(again).clips.length === 3, Object.keys(j));
		check(`${name}: ${what}: its sounds taken out again, it is the file it was`, L.write(S.withSound(again, soundOf({})), B) === text);
	}
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) run((n, ok, got) => { if (!ok) process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 500) ?? ""); }, process.argv[2] ?? path.join(__dirname, "../../app/out")).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); });
