// Helpers for the tests of the movement effects (shared/move*.mjs), in plain node: the app's own evaluate, taken out of the main bundle as it stands, and documents to try things on.
const fs = require("node:fs"), path = require("node:path"), { pathToFileURL } = require("node:url");
module.exports = async (app = path.join(__dirname, "../../app")) => {
	const at = (f) => path.join(app, "out", f), bundle = fs.readFileSync(at("main/index.js"), "utf8"), a = bundle.indexOf("// src/core/curves.ts"), b = bundle.indexOf("// src/core/layer-defs.ts");
	if (a < 0 || b < a) throw new Error("the curves are not where they were in the main bundle");
	const evaluate = new Function("require", `${bundle.slice(a, b)};return evaluate`)(require("node:module").createRequire(at("main/index.js"))), load = (f) => import(pathToFileURL(at(`shared/${f}`)).href), S = await load("shake.mjs");
	const valueAt = (d, id, t) => d.tracks[id]?.length ? evaluate(d.tracks[id], t) : d.statics[id] ?? 0, rows = ["Root", "Body", "Neck", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip", "Weapon"].map((id) => ({ id, label: id, props: [] }));
	const three = (id) => ({ id, label: id, channels: ["x", "y", "z"] }), sceneRows = new WeakMap(), layerDefs = (d) => { if (d.kind !== "scene") return rows; let l = sceneRows.get(d.layers); if (!l) sceneRows.set(d.layers, l = d.layers.map((x) => ({ id: x.id, label: x.id, props: [three("position"), three("rotation"), three("scale")] }))); return l; };
	S.register(new Map(), { valueAt, layerDefs, setValue: (d, id, t, v) => ({ ...d, statics: { ...d.statics, [id]: v } }) });
	const M = await load("move.mjs"), stack = await load("move-stack.mjs"), kit = await load("move-kit.mjs");
	/** A key: linear, "ease" (Easy Ease), "hold" (held after it). */
	const key = (t, v, how = "linear") => ({ t, v, inInterp: how === "ease" ? "bezier" : "linear", outInterp: how === "ease" ? "bezier" : how === "hold" ? "hold" : "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true });
	const track = (how, ...l) => l.map(([t, v, own]) => key(t, v, own ?? how));
	const doc = (tracks = {}, comp = {}, more = {}) => ({ kind: "animation", comp: { fps: 60, length: 4, loop: false, workArea: [0, comp.length ?? 4], ...comp }, tracks, statics: {}, ...more });
	/** The document with one more effect on a row. o: its params, a list of keys for one that gets keys, `on` and so on. */
	const add = (d, row, kind, o = {}) => {
		const first = M.KINDS[kind].first({ doc: d, row, seed: 7 }), list = d.effects?.[row] ?? [], id = `fx${list.length + 1}`, entry = { id, kind, on: true, name: null }, statics = { ...d.statics }, tracks = { ...d.tracks };
		for (const p of M.KINDS[kind].params) { const v = o[p.name] ?? first[p.name]; if (!p.keys) entry[p.name] = v; else if (Array.isArray(v)) tracks[stack.rowOf(row, id, p)] = v; else statics[stack.rowOf(row, id, p)] = v; }
		for (const k of ["on", "as"]) if (o[k] !== undefined) entry[k] = o[k];
		return { ...d, tracks, statics, effects: { ...d.effects, [row]: [...list, entry] } };
	};
	return { S, M, stack, kit, evaluate, valueAt, key, track, doc, add, seen: stack.seenAt, load };
};
