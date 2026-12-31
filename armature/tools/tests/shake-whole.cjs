// Whatever is done to a project with shakes, the file must open again: rows of a shake's strength and speed never stand without their shake. Random projects through copying,
// pasting (elsewhere, mirrored, to another part), the other side, frames in and out, reversing, loops, undoing shakes and Claude's ops, in the code of both bundles.
// Without a window: runs alone too, `node tools/tests/shake-whole.cjs [how many projects]`.
const J = JSON.stringify, path = require("node:path"), fs = require("node:fs"), { pathToFileURL } = require("node:url"), { createRequire } = require("node:module");
/** Some parts of a bundle as functions of their own. `parts`: names of source files, from the first up to the one after `..`. */
function piece(file, parts, names, given = {}) {
	const text = fs.readFileSync(file, "utf8"), all = [...text.matchAll(/^\/\/ src\/.*$/gm)].map((m) => [m[0].slice(7), m.index]), cut = (n) => { const i = all.findIndex(([x]) => x === n); if (i < 0) throw new Error("not in the bundle: " + n); return text.slice(all[i][1], all[i + 1]?.[1]); };
	// what the bundle takes from app/out/shared by an import line, under the names it gives it
	for (const [, l, from] of text.matchAll(/^import \{([^}]*)\} from "(\.[^"]*\/shared\/[^"]+)";/gm)) { const m = require(path.resolve(path.dirname(file), from)); for (const n of l.split(",")) { const [a, b = a] = n.trim().split(" as "); given = { [b]: m[a], ...given }; } }
	return new Function(...Object.keys(given), `${parts.map(cut).join("\n")}\nreturn { ${names.join(", ")} };`)(...Object.values(given));
}
async function run(check, root, many = 400) {
	const at = (p) => import(pathToFileURL(path.join(root, "shared", p)).href), S = await at("shake.mjs"), T = await at("retime.mjs"), K = await at("kinds.mjs"), main = path.join(root, "main/index.js");
	const core = ["core/curves.ts", "core/layer-defs.ts", "core/props.ts", "core/parse-util.ts", "core/doc.ts"], both = ["serialize", "parseScene", "serializeScene", "layerKinds", "layerDefs", "propIds", "hasProp", "valueAt", "setValue", "nullLocal"];
	const M = piece(main, [...core, "core/rig.ts", "core/reduce.ts", "core/ops.ts", "core/camera.ts", "core/scene-eval.ts", "core/scene-ops.ts", "core/weapons.ts"], [...both, "parse: parse$2", "applyOps", "applySceneOps", "cfMul"], { require: createRequire(main) });
	const W = piece(path.join(root, "renderer/assets/index-BarETlm1.js"), [...core, "core/rig.ts", "core/nav.ts", "core/camera.ts", "core/scene-eval.ts", "core/pose-keys.ts", "core/clip.ts", "core/mirror.ts"], [...both, "parse", "newDoc", "newScene: newScene$1", "copyKeys", "pasteKeys", "duplicateKeys", "poseLayer", "mirrorClip", "mirrorPose$1", "mirrorId", "keyIds", "toggleStopwatch", "cfMul"]);
	// one set of calculations serves both, as only one side registers at a time in the program
	for (const B of [M, W]) K.register(B.layerKinds, { cfMul: B.cfMul, nullLocal: B.nullLocal, valueAt: B.valueAt, setValue: B.setValue, layerDefs: B.layerDefs });
	// a safety copy, by autosave's own code (studio/recovery.js): in pieces, as it goes to the disk
	const auto = fs.readFileSync(path.join(root, "renderer/studio/recovery.js"), "utf8"), line = (n) => { const i = auto.indexOf(n); if (i < 0) throw new Error("not in recovery.js: " + n); return auto.slice(i, auto.indexOf("\n", i)); };
	const pieces = new Function("app", `const S = JSON.stringify, ITEMS = ${auto.match(/ITEMS = (\d+)/)[1]};\n${line("const text = (doc)")}\n${line("const keyOut = ")}\n${auto.slice(auto.indexOf("export function* pieces"), auto.indexOf("\n}", auto.indexOf("export function* pieces")) + 2).replace("export ", "")}\nreturn pieces;`)({ isFlat: (d) => !!d.stage, isScene: (d) => d.kind === "scene", serialize: W.serialize, serializeScene: W.serializeScene, layerKinds: W.layerKinds });
	const sorted = (x) => J(Object.entries(x ?? {}).sort(([a], [b]) => a < b ? -1 : 1)); // a file lists shakes by name, a project in the order they were made
	let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), pick = (l) => l[int(0, l.length - 1)], some = (l, p = .5) => l.filter(() => rnd() < p);
	const key = (f, v) => ({ t: f / 30, v, inInterp: pick(["linear", "bezier", "hold"]), outInterp: pick(["linear", "bezier", "hold"]), inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: false });
	const keys = (top) => [...new Set(Array.from({ length: int(1, 5) }, () => int(0, 30)))].sort((a, b) => a - b).map((f) => key(f, int(0, top))), isScene = (d) => d.kind === "scene", angle = (id) => /\.rotation\./.test(id);
	const write = (B, d) => isScene(d) ? B.serializeScene(d) : B.serialize(d), read = (B, x, scene) => scene ? B.parseScene(x) : B.parse(x);
	const stray = (d) => [...Object.keys(d.tracks), ...Object.keys(d.statics)].filter((id) => S.isShakeId(id) && !S.has(d, id));
	/** "" when both sides open it again with the same contents, else what is wrong. */
	const wrong = (d) => {
		if (stray(d).length) return "without a shake: " + stray(d).join();
		for (const [n, B] of [["window", W], ["main", M]]) { let r; try { const x = write(B, d); r = read(B, x, isScene(d)); if (r.ok && write(B, r.doc) !== x) return `${n}: not the same after opening`; } catch (e) { r = { ok: false, error: e.message }; } if (!r.ok) return `${n}: ${r.error}`; }
		const r = read(W, [...pieces(d)].join(""), isScene(d)); if (!r.ok || write(W, r.doc) !== write(W, d) || sorted(r.doc.shakes) !== sorted(d.shakes)) return `safety copy: ${r.error ?? "not the same after opening"}`;
		return "";
	};
	const LIMB = ["RightShoulder", "LeftShoulder", "RightHip", "LeftHip"], PARTS = [...LIMB, "Neck", "Root", "Weapon"], LAYERS = ["n1", "n2", "o1"], HAIR = 1e-6;
	/** A project with some keys, some shakes and some keys of those, of which some are ordinary keys only. */
	const made = (scene) => {
		let d = scene ? W.newScene("Room", { fps: 30, length: 1 }) : W.newDoc("Wave"); d = { ...d, comp: { fps: 30, length: 1, loop: rnd() < .5, workArea: pick([[0, 1], [.2, .8]]) } };
		if (scene) { d.layers = LAYERS.slice(0, 2).map((id) => ({ id, kind: "null", name: id, parent: null })); d = K.withObject(d, { shape: "box" }, () => 1).doc; } else if (rnd() < .5) d = { ...d, weapon: "sword" };
		const rows = scene ? LAYERS : PARTS, own = (r) => W.propIds(d).filter((id) => id.startsWith(r + ".") && !/hand$/.test(id));
		d = { ...d, tracks: Object.fromEntries(rows.flatMap((r) => some(own(r), .3)).map((id) => [id, keys(40)])) }; d = { ...d, statics: Object.fromEntries(Object.entries(d.statics).filter(([id]) => !d.tracks[id])) };
		d = S.add(d, some(rows, .4), { seed: int(1, 999), loop: rnd() < .3 });
		for (const r of Object.keys(d.shakes ?? {})) for (const id of [S.ampOf(r), S.freqOf(r)]) if (rnd() < .6) { const { [id]: _, ...statics } = d.statics; d = { ...d, statics, tracks: { ...d.tracks, [id]: keys(id.endsWith("Amplitude") ? 200 : 8) } }; }
		return d;
	};
	let shelf = null; const count = {};
	const refsOf = (d) => { const l = Object.entries(d.tracks), take = rnd() < .5 ? l.filter(([id]) => S.isShakeId(id)) : rnd() < .5 ? (() => { const r = pick(l)?.[0].split(".")[0]; return l.filter(([id]) => id.startsWith(r + ".")); })() : some(l); return take.flatMap(([id, t]) => (rnd() < .7 ? t : some(t)).map((k) => ({ id, t: k.t }))); };
	const row = (d) => isScene(d) ? pick(LAYERS) : pick(PARTS), when = (d) => int(0, Math.round(d.comp.length * 30)) / 30, /* the playhead never leaves the project */ helpers = { angle, shape: true, lasts: () => 1 }, ref = (d) => refsOf(d), kept = (d, r) => r.refuse ? d : r.doc;
	/** What the owner does, by the functions the commands use. */
	const DO = {
		copy: (d) => { shelf = W.copyKeys(d, ref(d)) ?? shelf; return d; }, paste: (d) => shelf ? W.pasteKeys(d, shelf, when(d)).doc : d,
		pasteTo: (d) => { const to = shelf && W.poseLayer(shelf, row(d), d); return to ? W.pasteKeys(d, shelf, when(d), to).doc : d; }, pasteMirrored: (d) => shelf && !isScene(d) ? W.pasteKeys(d, W.mirrorClip(shelf).clip, when(d)).doc : d,
		duplicate: (d) => W.duplicateKeys(d, ref(d))?.doc ?? d, drag: (d) => { const c = W.copyKeys(d, ref(d)); return c ? W.pasteKeys(d, c, Math.max(0, c.t0 + int(-5, 9) / 30)).doc : d; }, mirrorPose: (d) => isScene(d) ? d : W.mirrorPose$1(d, when(d)),
		later: (d) => kept(d, T.mirrorLater(d, ref(d), { by: int(0, 15), replace: rnd() < .5, angle, mirror: W.mirrorId })), insert: (d) => kept(d, T.insertFrames(d, when(d), int(1, 9), helpers)), out: (d) => kept(d, T.removeFrames(d, when(d), int(1, 9), helpers)),
		reverse: (d) => kept(d, T.reverseKeys(d, ref(d), helpers)), loop: (d) => kept(d, T.closeLoop(d, helpers)), off: (d) => S.remove(d, [row(d)]), on: (d) => S.add(d, [row(d)], { seed: int(1, 99) }), keys: (d) => { const n = S.toKeys(d, [row(d)]); return typeof n === "string" ? d : n; },
		key: (d) => W.keyIds(d, some(W.propIds(d), .1), when(d)), watch: (d) => { const id = pick(W.propIds(d).filter((x) => !/hand$/.test(x))); return W.toggleStopwatch(d, id, when(d)); }, other: (d) => { const r = pick(["RightShoulder", "LeftShoulder"]); return isScene(d) ? d : W.setValue(d, `${r}.rotation.yaw`, when(d), 5); }
	};
	/** What Claude may ask for, also what makes no sense. */
	const OPS = [(d) => ({ op: "shake", layer: row(d), amplitude: int(0, 300) }), (d) => ({ op: "removeShake", layer: row(d) }), (d) => ({ op: "key", prop: S.ampOf(row(d)), t: when(d), v: int(0, 200) }), (d) => ({ op: "static", prop: S.freqOf(row(d)), v: int(0, 9) }), (d) => ({ op: "removeKey", prop: S.ampOf(row(d)), t: when(d) }),
		(d) => ({ op: "mirrorLater", props: [...new Set([...some(Object.keys(d.tracks)), S.ampOf(row(d))])], replace: rnd() < .5 }), (d) => ({ op: "reverseKeys", props: some(Object.keys(d.tracks)) }), () => ({ op: "closeLoop" }), (d) => ({ op: "insertFrames", t: when(d), n: int(1, 5) }), (d) => ({ op: "removeFrames", t: when(d), n: int(1, 5) })];
	for (const [name, scene] of [["animations", false], ["scenes", true]]) {
		let bad = null, steps = 0;
		for (let n = 0; n < many && !bad; n++) {
			let d = made(scene); const did = []; shelf = rnd() < .5 ? shelf : null; let e = wrong(d); if (e) { bad = ["made wrong by the test", e]; break; }
			for (let i = 0; i < 6 && !bad; i++) {
				const was = d, ask = rnd() < .3, what = ask ? null : pick(Object.keys(DO)); let op = null;
				if (ask) { op = pick(OPS)(d); const r = scene ? M.applySceneOps(d, [op], new Map(), {}) : M.applyOps(d, [op]); if (r.ok) d = r.doc; } else d = DO[what](d);
				did.push(op ? J(op) : what); if (d !== was) { steps++; count[op ? `${op.op} (Claude)` : what] = (count[op ? `${op.op} (Claude)` : what] ?? 0) + 1; } e = wrong(d); if (e) bad = [`project ${n}: ${did.join(", ")}`, e, "before:", Object.keys(was.shakes ?? {}), "after:", Object.keys(d.shakes ?? {})];
			}
		}
		check(`${many} ${name}, ${steps} changes: every one, and its safety copy, opens again as it was`, !bad && steps > many, bad ?? steps);
	}
	const all = [...Object.keys(DO).filter((k) => k !== "copy"), "shake (Claude)", "removeShake (Claude)", "mirrorLater (Claude)", "reverseKeys (Claude)", "closeLoop (Claude)", "insertFrames (Claude)", "removeFrames (Claude)", "key (Claude)", "static (Claude)"]; check("each of them changed something at least once", all.every((k) => count[k] > 0), all.filter((k) => !count[k]));

	// every key of an arm with a shake, half a cycle later on the other arm
	const P = "RightShoulder.rotation.pitch", A = "RightShoulder.shakeAmplitude", one = (() => { const d = S.add({ ...W.newDoc("Wave"), tracks: { [P]: [key(0, 10), key(30, 50)] } }, ["RightShoulder"], { seed: 7, loop: false }), { [A]: _, ...statics } = d.statics; return { ...d, statics, tracks: { ...d.tracks, [A]: [key(0, 100), key(30, 40)] } }; })(), props = [P, A], refs = props.flatMap((id) => one.tracks[id].map((k) => ({ id, t: k.t })));
	const win = T.mirrorLater(one, refs, { by: 60, replace: true, angle }), claude = M.applyOps(one, [{ op: "mirrorLater", props }]); check("an arm with its shake, later on the other side: it opens, and the shake went along", !win.refuse && win.doc.shakes.LeftShoulder?.seed === 7 && win.doc.tracks["LeftShoulder.shakeAmplitude"]?.length > 1 && wrong(win.doc) === "", win.refuse ?? wrong(win.doc));
	check("and Claude's op makes the very same", claude.ok && J(M.serialize(claude.doc)) === J(M.serialize(win.doc)), claude.error ?? claude.notes);
	const same = [...PARTS, "Body"].flatMap((r) => W.propIds(one).filter((id) => id.startsWith(r + "."))).concat(PARTS.flatMap((r) => [S.ampOf(r), S.freqOf(r)])), off = same.filter((id) => { const m = W.mirrorId(id), to = T.otherLimb?.(id); return (m && m.id !== id ? m.id : null) !== to; }); check("one rule: what has another side here has it in Paste Mirrored and Select the Other Side too", T.otherLimb && same.length > 40 && !off.length, off);
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got === undefined || typeof got === "string" ? got : J(got)?.slice(0, 500)), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) run((n, ok, got) => { if (!ok) process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 700) ?? ""); }, process.env.SHAKE_OUT ?? path.join(__dirname, "../../app/out"), Number(process.argv[2]) || undefined).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); });
