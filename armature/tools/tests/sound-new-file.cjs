// The number a document with sound design is saved with (docs/180-contract.md): a higher one only when something is in it that 1.3.0 to 1.5.1 don't know, so everything else still opens there and is the same file, byte for byte, as the released 1.5.1 writes. And the safety copies of both. In the code of both bundles, without a window.
// Alone: `node tools/tests/sound-new-file.cjs`.
const J = JSON.stringify, fs = require("node:fs"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto"), { execFileSync } = require("node:child_process"), { pathToFileURL } = require("node:url");
const BASE = "0b84202";
/** The files of the version before, in a folder of their own. */
function before(root, dir) {
	const top = path.join(root, "../.."), tar = path.join(dir, "old.tar"); execFileSync("git", ["-C", top, "archive", "--format=tar", "-o", tar, BASE, "app/package.json", "app/out/shared", "app/out/main", "app/out/renderer/studio", "app/out/renderer/assets/index-BarETlm1.js"], { windowsHide: true });
	execFileSync(path.join(process.env.SystemRoot, "System32/tar.exe"), ["-xf", tar, "-C", dir], { windowsHide: true }); return path.join(dir, "app/out");
}
/** Numbers by chance, always the same for a seed. */
const chance = (seed) => { let s = seed; const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; r.int = (a, b) => a + Math.floor(r() * (b - a + 1)); r.of = (l) => l[r.int(0, l.length - 1)]; r.num = (a, b) => a + (b - a) * r(); return r; };
const FIRST = ["eq", "lowcut", "highcut", "comp", "dist", "delay", "reverb", "width"];
/** Sound with everything there was before, by chance. */
function some(r) {
	const fx = (most) => Array.from({ length: r.int(0, most) }, (_, i) => { const kind = r.of(FIRST); return { id: `x${i + 1}`, kind, ...r() < .3 && { on: false }, ...{ delay: { time: r.num(5, 300) }, dist: { drive: r.num(0, 40) }, reverb: { mix: r.num(0, 100) }, comp: { threshold: r.num(-50, 0) } }[kind] }; });
	const lines = (b) => Object.fromEntries([["volume", -30, 6], ["pan", -90, 90]].filter(() => r() < .4).map(([k, x, y]) => [k, Array.from({ length: r.int(1, 4) }, (_, i) => [i * b, r.num(x, y), r.of(["line", "smooth", "hold"])])]));
	return { files: [{ id: "f1", sha: "a".repeat(64), name: "Punch", ext: "wav", frames: 96000, channels: 2, hits: [[4800, 1]], source: { place: "Foley", license: "CC0" } }, { id: "f2", sha: "b".repeat(64), name: "Whoosh", ext: "ogg", frames: 96000, path: "D:\\Sounds\\whoosh.ogg" }],
		tracks: [{ id: "b1", name: "Hits", kind: "bus", fx: fx(2), lines: lines(9000) }, { id: "t1", name: "Punches", out: "b1", volume: r.num(-9, 3), fx: fx(3), lines: lines(9000) }, { id: "t2", name: "Air", solo: r() < .5, mute: r() < .2 }],
		clips: Array.from({ length: r.int(1, 6) }, (_, i) => ({ id: `c${i + 1}`, track: r.of(["t1", "t2"]), file: r.of(["f1", "f2"]), at: r.int(0, 90000), length: 9000, speed: r.num(.5, 2), pitch: r.num(-5, 5), reverse: r() < .3, keepPitch: r() < .3, fadeIn: r.int(0, 900), ...r() < .4 && { vary: { pitch: 1, seed: r.int(1, 99) } }, fx: fx(1), lines: lines(2000) })),
		patterns: [{ id: "p1", name: "Steps", steps: 8, every: 6, rows: [{ id: "r1", file: "f1", steps: [[0], [4, -3, 10]] }] }], master: { ceiling: -.5, volume: r.num(-6, 2), fx: fx(1) } };
}
async function run(check, root) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "armature-new-file-")), open = require("./lib-bundles.cjs").open; try {
		const S = await import(pathToFileURL(path.join(root, "shared/sound.mjs")).href), X = await import(pathToFileURL(path.join(root, "shared/sound-fx.mjs")).href), old = before(root, dir), now = await open(root), was = await open(old);
		const meta = { name: "Dummy", author: "owner", note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }, own = { ...meta, ownerEdited: true, takeOf: null, take: null }, comp = { fps: 30, length: 4, loop: false, workArea: [0, 4] }, scene = { ...meta, ownerEdited: true };
		const kinds = [["animation", 5, 6, { meta: own, comp, weapon: null, tracks: {}, statics: {}, handTrack: [], markers: [{ t: 1, name: "Hit", note: "", length: 0 }] }], ["scene", 5, 6, { kind: "scene", meta: scene, comp, layers: [], tracks: {}, statics: {}, markers: [] }], ["2D project", 6, 7, { kind: "draw", meta: scene, comp, stage: { width: 64, height: 64, background: null, pixel: false }, layers: [], tracks: {}, statics: {}, markers: [] }]];
		const plain = some(chance(7)), t1 = plain.tracks[1], c1 = plain.clips[0], on = (k, o) => ({ ...plain, [k]: plain[k].map((x, i) => i === (k === "tracks" ? 1 : 0) ? { ...x, fx: [], lines: {}, ...o } : x) }), lfo = { ...X.newMod("m1", "lfo"), to: [["pan", .5]] }, cut = { id: "x1", kind: "highcut" };
		/** Each new thing alone. */
		const fresh = {
			"a send": on("tracks", { sends: [{ to: "b1" }] }), "a modulator on a clip": on("clips", { mods: [lfo] }), "a modulator on a track": on("tracks", { mods: [lfo] }), "a modulator on the master": { ...plain, master: { mods: [lfo] } }, "a line of an effect on a clip": on("clips", { fx: [cut], lines: { "x1.freq": [[0, 900]] } }), "a line of an effect on a track": on("tracks", { fx: [cut], lines: { "x1.freq": [[0, 900]] } }),
			"a line of an effect on the master": { ...plain, master: { fx: [cut], lines: { "x1.freq": [[0, 900]] } } }, "a line of the master's volume": { ...plain, master: { lines: { volume: [[0, -3]] } } }, "a pitch line": on("clips", { lines: { pitch: [[0, 2]] } }), "a compressor that listens": on("tracks", { fx: [{ id: "x1", kind: "comp", from: "t2" }] }), "a made sound": { ...plain, files: plain.files.map((f, i) => i ? f : { ...f, made: { by: "synth", version: 1, data: { a: 1 } } }) },
			...Object.fromEntries(S.MAKERS.map((by) => [`a sound made by ${by}`, { ...plain, files: plain.files.map((f, i) => i ? f : { ...f, made: { by, version: 1, data: {} } }) }])), ...Object.fromEntries(Object.keys(X.MODS).map((k) => [`the modulator ${k}, which moves nothing and is off`, on("clips", { mods: [{ id: "m1", kind: k, on: false }] })])),
			...Object.fromEntries(Object.keys(X.FX).filter((k) => !FIRST.includes(k)).map((k) => [`the effect ${k}`, on("tracks", { fx: [{ id: "x1", kind: k }] })]))
		};
		for (const [name, side] of [["window", "W"], ["main", "M"]]) {
			const io = (L) => { const B = L[side]; L.side(B); return { read: (t) => JSON.parse(t).kind ? B.parseScene(t) : B.parse(t), write: (d) => d.kind ? B.serializeScene(d) : B.serialize(d) }; }, A = io(now), O = io(was);
			for (const [what, low, high, body] of kinds) {
				const ok = (n, good, got) => check(`${name}: ${what}: ${n}`, good, got), why = [], ways = [["nothing at all", { schema: what === "animation" ? 2 : 1, ...body }], ...Array.from({ length: 60 }, (_, i) => ["sound", { schema: low, ...body, sound: some(chance(i + 1)) }])];
				for (const [n, j] of ways) { const t = J(j), a = A.read(t), b = O.read(t); if (!a.ok || !b.ok) { why.push(a.error ?? b.error); continue; } const x = A.write(a.doc), y = O.write(b.doc); if (x !== y) why.push(n); else if (!O.read(x).ok) why.push("not opened there"); else if (JSON.parse(x).schema !== (n === "sound" ? low : JSON.parse(y).schema)) why.push(JSON.parse(x).schema); }
				ok(`61 documents without anything new: the same file as before, byte for byte, with its old number`, !why.length, why.slice(0, 3));
				const bad = [], loose = [], there = []; for (const [n, sound] of Object.entries(fresh)) { const r = A.read(J({ schema: high, ...body, sound })); if (!r.ok) { bad.push([n, r.error]); continue; } const t = A.write(r.doc), j = JSON.parse(t), again = A.read(t); if (j.schema !== high || !again.ok || A.write(again.doc) !== t || J(again.doc) !== J(r.doc)) bad.push([n, j.schema, again.error]); const e = A.read(J({ ...j, schema: low })); if (e.ok || !/can't have/.test(e.error)) loose.push([n, e.error ?? "read"]); const o = O.read(t); if (o.ok || !/schema|number|newer/i.test(o.error)) there.push([n, o.error ?? "read"]); }
				ok(`each of ${Object.keys(fresh).length} new things alone gives number ${high}, and comes back as it was`, !bad.length, bad.slice(0, 3)); ok("none of them may stand in a file with the old number", !loose.length, loose.slice(0, 3)); ok("the version before refuses such a file for its number", !there.length, there.slice(0, 3));
				{ const r = A.read(J({ schema: high, ...body, sound: fresh["a send"] })), gone = { ...r.doc, sound: { ...r.doc.sound, tracks: r.doc.sound.tracks.map((t) => ({ ...t, sends: [] })) } }; ok("the new thing taken out again: the old number", JSON.parse(A.write(gone)).schema === low && O.read(A.write(gone)).ok, JSON.parse(A.write(gone)).schema); }
				const e = A.read(J({ schema: high + 1, ...body, sound: plain })); ok(`number ${high + 1} is refused`, !e.ok, e); ok("a higher number without anything new in it opens, and is saved with the old one", JSON.parse(A.write(A.read(J({ schema: high, ...body, sound: plain })).doc)).schema === low);
			}
		}
		// safety copies: written by main as it does, a program that ended by force, a new start
		now.side(now.W); const shelves = Object.fromEntries(["models", "pictures", "sounds"].map((k) => [k, { picked: () => null, away: () => null, names: () => [], take() { } }]));
		const app = (from, home) => { const calls = {}, r = require(path.join(from, "main/recovery.cjs")).registerRecovery({ handle: (n, f) => { calls[n.slice(9)] = f; }, home: () => home, shelves, knows: () => true, grant() { } }); return { ...calls, r }; }, copies = (home) => fs.readdirSync(home, { recursive: true }).filter((f) => f.endsWith(".copy")).map((f) => path.join(home, f));
		const crashed = async (from, home, text, kind) => { const a = app(from, home); await a.start(); const n = await a.begin(1); await a.part(n, text); await a.end(n, { name: "Mine", kind, path: null, models: [], pictures: [], sounds: [] }); a.r.gone(); return copies(home)[0]; };
		const line = (f) => { const t = fs.readFileSync(f, "utf8"), i = t.lastIndexOf("\n"); return [t.slice(0, i), JSON.parse(t.slice(i + 1))]; }, W = now.W, read = (t) => JSON.parse(t).kind ? W.parseScene(t) : W.parse(t), write = (d) => d.kind ? W.serializeScene(d) : W.serialize(d);
		for (const [what, low, high, body] of kinds) {
			const kind = body.kind ?? "animation", ok = (n, good, got) => check(`safety copy: ${what}: ${n}`, good, got);
			for (const [n, number, era, sound] of [["with new sound", high, 4, fresh["a send"]], ["with sound as before", low, 3, plain]]) {
				const home = path.join(dir, `home-${kind}-${era}`), doc = read(J({ schema: number, ...body, sound })).doc, text = now.copy(doc), f = await crashed(root, home, text, kind); ok(`${n}: it says ${era}`, line(f)[1].armature === era, line(f)[1].armature);
				const a = app(root, home), { left } = await a.start(); await a.shown(); ok(`${n}: found and offered`, left.length === 1 && left[0].name === "Mine" && left[0].kind === kind && !left[0].why, left); const got = left[0]?.name ? await a.take(left[0].n) : null, back = got && read(got.text); ok(`${n}: opens as it was`, back?.ok && write(back.doc) === write(doc) && J(back.doc) === J(doc), back?.error); a.r.done(); ok(`${n}: still there until it is thrown away`, fs.existsSync(f));
				const b = app(old, home), l = (await b.start()).left; await b.shown(); if (l[0]) await b.drop(l[0].n); b.r.done(); ok(`${n}: in the version before it is ${era === 4 ? "one of a later version, and stays there even when thrown away" : "offered too"}`, era === 4 ? l.length === 1 && l[0].why === "later" && fs.existsSync(f) : l.length === 1 && l[0].name === "Mine", [l, fs.existsSync(f)]);
			}
			{ // a number above the newest: one of a later version, whatever else its line says; kept, not offered, not called damaged
				const home = path.join(dir, `home-${kind}-later`), f = await crashed(root, home, now.copy(read(J({ schema: high, ...body, sound: fresh["a send"] })).doc), kind), [t, about] = line(f); fs.writeFileSync(f, `${t}\n${J({ armature: 5, other: about.name })}`); const a = app(root, home), { left } = await a.start(); await a.shown(); ok("a number above the newest: later, not offered, not damaged", left.length === 1 && left[0].why === "later" && !left[0].name, left); await a.drop(left[0].n); const v = await a.left(); a.r.done(); ok("it stays, and counts as one that can't be read now", fs.existsSync(f) && v.items.length === 0, v);
				const odd = []; for (const n of [0, -1, 1.5, "4", null]) { fs.writeFileSync(f, `${t}\n${J({ ...about, armature: n })}`); const b = app(root, home), l = (await b.start()).left; b.r.gone(); if (l[0]?.why !== "damaged") odd.push([n, l]); } ok("what is no number of a version is damaged", !odd.length, odd);
			}
		}
	} finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) run((n, ok, got) => { if (!ok) process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 500) ?? ""); }, path.join(__dirname, "../../app/out")).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); });
