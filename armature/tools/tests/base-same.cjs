// 1.2.0: with none of its new things in use, every number and every file is what 1.1.0 made of the same project: poses, scenes, 2D, handles, writing through a shake, changes of
// time, copies of layers, the export to Roblox, safety copies, Claude's ops, and the words with which a wrong file is refused.
// What 1.1.0 gave is in base-same.json, recorded once with R6T_RECORD=1 on its own code (6ef9805): don't record it again to make this pass.
// Two engines give another last digit of a sine: the numbers are kept for plain node and for the program's Electron, to the last digit, and rounded to four places (`rounded`) for any engine
// that is neither. Without a window, with the code of both bundles: runs alone too, `node tools/tests/base-same.cjs`.
const J = JSON.stringify, fs = require("fs"), path = require("path"), crypto = require("crypto"), golden = path.join(__dirname, "base-same.json"), kept = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, n), "utf8"));
const K = (t, v, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true, ...o }), B = { inInterp: "bezier", outInterp: "bezier", inEase: { speed: 12, influence: 60 }, outEase: { speed: -4, influence: 25 } };
/** The projects by name, as text. Those of older versions' own tests, some without their shakes, and three full of keys. */
function samples() {
	const out = {}, bare = (s) => { const j = JSON.parse(s), drop = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => !/\.shake[A-Z]/.test(k))); delete j.shakes; return J({ ...j, schema: j.kind === "draw" ? 1 : j.kind ? 2 : 1, tracks: drop(j.tracks), statics: drop(j.statics), ...j.kind || !j.markers.length ? {} : { schema: 2 } }); };
	for (const [n, t] of Object.entries(kept("same-files.json"))) out[n] = t.replace(/"(modified|created)": "-"/g, '"$1": "2026-01-02T03:04:05.000Z"'); out["a scene with a model"] = kept("old-models.json").text;
	for (const [n, o] of Object.entries(kept("shake-100.json"))) { out[`a shake in the ${n}`] = o.text; out[`the ${n} without its shake`] = bare(o.text); }
	const meta = { name: "Full", author: "owner", ownerEdited: true, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }, comp = { fps: 30, length: 2, loop: true, workArea: [0, 2] }, tracks = {}, joints = ["Root", "Neck", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip"];
	joints.forEach((j, i) => ["pitch", "yaw", "roll"].forEach((c, k) => { tracks[`${j}.rotation.${c}`] = [K(0, i * 7 - k * 5, B), K(.5 + k / 30, 40 - i * 11 + k, i % 2 ? B : { outInterp: "hold" }), K(1.2, -20 + i * 3, B), K(2, i * 7 - k * 5)]; }));
	tracks["Body.Lift"] = [K(0, 0, B), K(1, .8, B), K(2, 0)]; tracks["Body.Air"] = [K(.2, 0), K(.7, 1.5, B), K(1.4, 0)]; tracks["RightHip.slide.up"] = [K(0, 0), K(1, .2)]; tracks["Weapon.rotation.yaw"] = [K(0, 0), K(1, 30, B)];
	const full = { schema: 2, meta, comp, weapon: null, tracks, statics: { "Body.Side": .4, "Neck.slide.up": .05, "Weapon.offset.x": .1 }, handTrack: [{ t: 0, hand: "right" }, { t: 1, hand: "left" }], markers: [{ t: .5, name: "Hit", note: "", length: .25 }] };
	const { ["Weapon.rotation.yaw"]: _, ...body } = tracks;
	out["every part with keys"] = J(full); const like = JSON.parse(kept("shake-100.json").animation.text).shakes.RightShoulder;
	out["every part with keys and shakes"] = J({ ...full, schema: 3, tracks: { ...body, "RightShoulder.shakeAmplitude": [K(0, 0), K(1, 150, B)] }, statics: { ...full.statics, "RightShoulder.shakeFrequency": 6, "Root.shakeAmplitude": 80, "Root.shakeFrequency": 4 }, shakes: { Root: { ...like, seed: 5, loop: true }, RightShoulder: { ...like, seed: 11 } } });
	const layers = [{ id: "cam", kind: "camera", name: "Camera 1", parent: { layer: "n1" }, twoNode: true }, { id: "n1", kind: "null", name: "Null 1", parent: { layer: "o1" } }, { id: "o1", kind: "object", name: "Box", shape: "box", color: "#a9b4c8", parent: null }, { id: "o2", kind: "object", name: "Lamp", shape: "light", color: "#fff1d6", parent: { layer: "o1" } }, { id: "p1", kind: "precomp", name: "Hero", src: "Nope/Nope.r6anim", start: .25, look: "player", parent: null }];
	const { takeOf, take, ...m } = meta; out["a scene with all kinds of parents"] = J({ schema: 2, kind: "scene", meta: m, comp, layers, tracks: { "cam.poi.x": [K(0, 0), K(1, 3, B)], "o1.rotation.y": [K(0, 0, B), K(2, 270, B)], "o1.scale.x": [K(0, 1), K(1, 2.5)], "o2.position.y": [K(0, 4), K(2, 1)], "n1.position.z": [K(0, 1, B), K(1.5, -6)] }, statics: { "cam.zoom": 55, "cam.position.z": 14, "o1.position.x": 2 }, markers: [] });
	return out;
}
/** An ease that is set anew says how far the straight side across from it reaches (one-side.mjs, one-side-math.cjs), which 1.1.0 didn't: the document without that number, all else as it is. */
const bare = (d) => ({ ...d, tracks: Object.fromEntries(Object.entries(d.tracks).map(([id, l]) => [id, l.map((k) => { const e = ({ across, ...x }) => x; return { ...k, inEase: e(k.inEase), outEase: e(k.outEase) }; })])) });
/** { what: text } for one project, by the sums of one bundle. */
async function look({ own, copy }, B, text) {
	const { retime: T, roblox: X, twin, flat: F } = own, out = {}, S_ = J, page = B.newDoc !== undefined, kind = JSON.parse(text).kind, scene = kind !== undefined, r = scene ? B.parseScene(text) : B.parse(text); if (!r.ok) return { refused: r.error }; const { doc } = r, write = (d) => scene ? B.serializeScene(d) : B.serialize(d);
	const times = Array.from({ length: 41 }, (_, i) => i / 40 * doc.comp.length * 1.05), see = (d) => S_(times.map((t) => { if (!scene) { const p = B.poseAt(d, t); return [p, B.poseToWorld(p)]; } const f = B.sceneAt(d, () => null, t, () => null); return kind === "draw" ? [f, d.layers.map((l) => [F.poseOf(d, l.id, t), F.opacityOf(d, l.id, t)])] : f; }));
	out.file = write(doc); out.seen = see(doc); const ids = B.propIds(doc); out.rows = S_([B.layerDefs(doc), ids, ids.map((i) => B.hasProp(doc, i)), B.hasProp(doc, "Nope.x"), ids.map((i) => times.map((t) => [B.valueAt(doc, i, t), B.shownAt(doc, i, t)]))]);
	const all = Object.entries(doc.tracks).flatMap(([id, l]) => l.map((k) => ({ id, t: k.t }))), after = (d) => write(d) + see(d), q = [Math.cos(.3), Math.sin(.3), 0, 0], keep = (n, f) => { let v; try { v = f(); } catch (e) { v = `throws ${e.message}`; } out[n] = typeof v === "string" ? v : S_(v ?? null); }, angle = (id) => /\.rotation(\.|$)/.test(id), o = { angle, shape: true, lasts: () => 1 }, made = (x) => x.refuse ?? S_({ ...x, doc: undefined }) + after(x.doc);
	keep("insert", () => made(T.insertFrames(doc, .5, 7, o))); keep("remove", () => made(T.removeFrames(doc, .4, 5, o))); keep("reverse", () => made(T.reverseKeys(doc, all, o))); keep("loop", () => { const x = T.closeLoop(doc, o); return made(x.refuse ? x : { ...x, doc: bare(x.doc) }); }); keep("other side", () => made(T.mirrorLater(doc, all, { by: 9, replace: true, angle, mirror: B.mirrorId })));
	keep("written as seen", () => after(ids.filter((i) => !/hand$/.test(i)).reduce((d, i, n) => B.setShown(d, i, .7, n % 5), doc)));
	if (scene) for (const l of doc.layers) {
		keep(`twin ${l.id}`, () => { const w = twin.withTwin(doc, l.id, B.layerKinds.get(l.kind), B.nextNumber); return typeof w === "string" ? w : after(w.doc); }); keep(`without ${l.id}`, () => after(B.removeLayer(doc, l.id)));
		if (kind !== "draw") { keep(`unhang ${l.id}`, () => after(B.setParent(doc, l.id, null, .7, () => null, () => null).doc)); if (page) { keep(`turn ${l.id}`, () => after(B.setSceneRotation(doc, l.id, .7, q))); keep(`handles ${l.id}`, () => B.sceneGizmoLocal(doc, B.sceneAt(doc, () => null, .7, () => null), l.id)); } }
	} else for (const half of [false, true]) {
		const d = half ? { ...doc, tracks: Object.fromEntries(Object.entries(doc.tracks).filter(([k]) => /^(Right|Body)/.test(k))) } : doc, p = X.pick(d); keep(`picked ${half}`, () => p);
		if (p.moved.length) { const g = await X.bake((t) => B.poseToWorld(B.poseAt(d, t)), { from: 0, to: d.comp.length, fps: d.comp.fps, moved: p.moved, keys: p.keys, jumps: p.jumps, marks: [] }); keep(`baked ${half}`, () => g); }
	}
	if (!page) return out;
	keep("names", () => [ids.map((i) => B.propLabel(doc, i)), B.keyGroups(doc)]); const clip = B.copyKeys(doc, all); keep("clip", () => clip); if (clip) keep("pasted", () => after(B.pasteKeys(doc, clip, .3).doc)); keep("doubled", () => after(B.duplicateKeys(doc, all)?.doc ?? doc)); keep("copy", () => copy(doc));
	keep("recorded", () => after(B.recordKeys(doc, ids.filter((i) => !/hand$/.test(i)).slice(0, 9).reduce((d, i, n) => B.setShown(d, i, .65, n + 3), doc), .65))); for (const i of ids.slice(0, 40)) keep(`stopwatch ${i}`, () => write(B.toggleStopwatch(doc, i, .4)));
	if (scene) return out;
	keep("whole pose", () => after(B.keyWholePose(doc, .55))); keep("mirrored pose", () => after(B.mirrorPose(doc, .55))); if (clip) keep("pasted mirrored", () => after(B.pasteKeys(doc, B.mirrorClip(clip).clip, .3).doc));
	for (const l of ["Root", "RightShoulder", "LeftHip"]) { keep(`turn ${l}`, () => after(B.setRotation(doc, l, .7, [10, 20, 30]))); keep(`handles ${l}`, () => { const p = B.poseAt(doc, .7); return [B.layerFrame(p, l), B.gizmoLocal(p, l)]; }); }
	return out;
}
/** Files that are wrong in one place. */
const wrong = (all) => {
	const a = JSON.parse(all["every part with keys"]), s = JSON.parse(all["a scene with all kinds of parents"]), f = JSON.parse(all["the flat without its shake"]), key = (o) => ({ ...a.tracks["Body.Lift"][0], ...o });
	return [{ ...a, schema: 4 }, { ...a, schema: 5 }, { ...a, schema: "x" }, { ...a, shakes: {} }, { ...a, links: {} }, { ...a, effects: {} }, { ...a, schema: 3 }, { ...a, schema: 3, shakes: [] }, { ...a, schema: 3, shakes: { Tail: {} } }, { ...a, tracks: { "Body.Lift": [key({ auto: true })] } }, { ...a, tracks: { "Root.linked": [key({})] } }, { ...a, statics: { "Neck.fx1Amount": 1 } },
		{ ...s, schema: 4 }, { ...s, effects: {} }, { ...s, shakes: {} }, { ...s, layers: s.layers.map((l) => l.id === "o1" ? { ...l, anchor: [0, 1, 0] } : l) }, { ...s, schema: 3 }, { ...f, schema: 5 }, { ...f, schema: 6 }, { ...f, effects: {} }, { ...f, schema: 4 }, [], 5].map((x) => J(x));
};
/** What Claude may ask of any animation or scene, with fixed numbers. */
const OPS = { anim: [[{ op: "key", prop: "RightShoulder.rotation.pitch", t: .3, v: 80, in: { interp: "bezier", speed: 0, influence: 40 } }, { op: "key", prop: "Body.Lift", t: .5, v: .5 }], [{ op: "shake", layer: "LeftHip", amp: 2, seed: 9 }], [{ op: "pull", layer: "RightShoulder", t: .4, to: [4, 5, -3] }], [{ op: "insertFrames", t: .5, n: 4 }, { op: "closeLoop" }], [{ op: "mirrorLater", props: ["RightShoulder.rotation.pitch"] }], [{ op: "static", prop: "Neck.rotation.yaw", v: 12 }], [{ op: "nothing" }], [{ op: "key", prop: "Root.nothing", t: 0, v: 1 }]], scene: [[{ op: "addLayer", kind: "object", shape: "box", name: "New" }, { op: "addLayer", kind: "null", name: "Null" }], [{ op: "shake", layer: "o1", position: [1, 0, 0], seed: 3 }], [{ op: "color", layer: "o1", color: "#112233" }], [{ op: "removeLayer", id: "o1" }], [{ op: "removeLayer", layer: "o1" }]] };
async function run(check, root, record) {
	const L = await require("./lib-bundles.cjs").open(root), engine = process.versions.v8, all_ = fs.existsSync(golden) ? kept("base-same.json") : {}, exact = Object.hasOwn(all_, engine), want = record ? {} : all_[exact ? engine : "rounded"], got = {}, rounded = {}, round = (s) => s.replace(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/g, (n) => String(Math.round(Number(n) * 1e4 + .137) + 0)), all = samples(), hash = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 24);
	const same = (name, o) => { if (process.env.R6T_THROWS) for (const [k, v] of Object.entries(o)) if (/^throws |^{"ok":false/.test(v) || v.length < 200 && /wrong files/.test(name)) console.log(name, "|", k, "|", v.slice(0, 160)); rounded[name] = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, hash(round(v))])); got[name] = exact || record ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, `${v.length} ${hash(v)}`])) : rounded[name]; if (record) return check(`recorded: ${name}`, !o.refused, o.refused); const w = want[name] ?? {}, bad = [...new Set([...Object.keys(w), ...Object.keys(got[name])])].filter((k) => w[k] !== got[name][k]); check(`${name}: ${Object.keys(w).length} things as in 1.1.0`, !bad.length && Object.keys(w).length > 0, bad); };
	for (const [side, B] of [["window", L.W], ["main", L.M]]) {
		L.side(B); for (const [name, text] of Object.entries(all)) same(`${side}: ${name}`, await look(L, B, text));
		// what 1.1.0 said to files of 1.2.0: with its features taken out for the moment
		const real = ["links", "effects", "anchor", "auto", "sound", "camera"].map((n) => L.own.base?.part(n)).filter(Boolean); for (const p of real) L.own.base.drop(p.name);
		same(`${side}: wrong files`, Object.fromEntries(wrong(all).map((t, i) => { const k = JSON.parse(t)?.kind, r = k === undefined ? B.parse(t) : B.parseScene(t); return [`wrong ${i}`, r.ok ? "read" : r.error]; }))); for (const p of real) L.own.base.use(p);
	}
	for (const [name, text] of Object.entries(all)) {
		const scene = JSON.parse(text).kind; if (scene === "draw") continue; const d = (scene ? L.M.parseScene(text) : L.M.parse(text)).doc;
		same(`Claude: ${name}`, Object.fromEntries(OPS[scene ? "scene" : "anim"].map((ops, i) => { let v; try { const r = scene ? L.M.applySceneOps(d, ops, new Map(), {}) : L.M.applyOps(d, ops); v = r.ok ? J({ ...r, doc: undefined }) + (scene ? L.M.serializeScene(bare(r.doc)) : L.M.serialize(bare(r.doc))) : J(r); } catch (e) { v = `throws ${e.message}`; } return [`ops ${i}`, v]; })));
	}
	if (record) { const bad = all_.rounded && J(all_.rounded) !== J(rounded) ? Object.keys(rounded).filter((n) => J(rounded[n]) !== J(all_.rounded[n])) : []; check("rounded, this engine says the same as the other", !bad.length, bad); fs.writeFileSync(golden, J({ ...all_, [engine]: got, rounded: all_.rounded ?? rounded }, null, 1) + "\n"); } return got;
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out"), false); };
if (require.main === module) run((n, ok, got) => { if (!ok) process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 700) ?? ""); }, process.env.SAME_OUT ?? path.join(__dirname, "../../app/out"), process.env.R6T_RECORD === "1").catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); });
