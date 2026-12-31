// Helpers for the tests of effects without a window: the code of both bundles (lib-bundles.cjs), shared/effects.mjs beside them, and documents to put effects on.
const path = require("node:path"), { pathToFileURL } = require("node:url"), J = JSON.stringify;
const META = { name: "Test", author: "owner", ownerEdited: true, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }, { takeOf, take, ...SCENE } = META;
const K = (t, v, how = "linear") => ({ t, v, inInterp: how === "ease" ? "bezier" : how === "hold" ? "hold" : "linear", outInterp: how === "ease" ? "bezier" : how === "hold" ? "hold" : "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true });
module.exports = async (root = path.join(__dirname, "../../app/out")) => {
	const B = await require("./lib-bundles.cjs").open(root), at = (f) => import(pathToFileURL(path.join(root, "shared", f)).href), E = await at("effects.mjs"), { own, W, M, side } = B;
	if (!own.base.opOf("addEffect")) require(path.join(root, "main/ops-120.cjs"))(own.base);
	const comp = { fps: 30, length: 2, loop: false, workArea: [0, 2] }, body = { meta: META, comp, weapon: null, tracks: {}, statics: {}, handTrack: [], markers: [] };
	const read = (b, t) => JSON.parse(t).kind ? b.parseScene(t) : b.parse(t), open = (o, b = W) => { side(b); const t = typeof o === "string" ? o : J(o), r = read(b, t); if (!r.ok) throw new Error(r.error); return r.doc; };
	const anim = (tracks = {}, more = {}) => ({ schema: 4, ...body, ...more, tracks: more.tracks ?? tracks }), write = (d, b = W) => { side(b); return d.kind ? b.serializeScene(d) : b.serialize(d); };
	const box = (id, o = {}) => ({ id, kind: "object", name: id.toUpperCase(), shape: "box", color: "#a9b4c8", parent: null, ...o }), scene = (layers = [box("o1"), box("o2"), box("o3", { shape: "light", name: "Light 1" })], tracks = {}, more = {}) => ({ schema: 4, kind: "scene", meta: SCENE, comp, layers, tracks, statics: {}, ...more, markers: [] });
	/** A 2D project with this many drawings. */
	const flat = (n = 1, stage = {}, more = {}) => { let d = open({ schema: 5, kind: "draw", meta: SCENE, comp, stage: { width: 1920, height: 1080, background: null, pixel: false, ...stage }, layers: [], tracks: {}, statics: {}, markers: [], ...more }); for (let i = 0; i < n; i++) { const r = own.flat.withDrawing(d, W.nextNumber); d = r.doc ?? r; } return d; };
	/** null when it is read, else why not. */
	const no = (o, b = W) => { side(b); const r = read(b, typeof o === "string" ? o : J(o)); return r.ok ? null : r.error; }, again = (d, b = W) => { const t = write(d, b), r = read(b, t); return r.ok ? write(r.doc, b) === t : r.error; };
	return { ...B, ...own, root, E, K, META, SCENE, comp, body, read, open, anim, scene, box, flat, write, no, again, near: (a, b, by = 1e-9) => Math.abs(a - b) <= by, at, S: own.shake };
};
module.exports.alone = (runs) => { let n = 0, good = 0; const check = (name, ok, got) => { n++; if (ok) good++; else process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", name, ok || got === undefined ? "" : (typeof got === "string" ? got : J(got))?.slice(0, 700)); }; module.exports().then(async (T) => { for (const r of runs) await r(check, T); console.log(`${good}/${n}`); }).catch((e) => { console.log("ERROR", e.stack); process.exitCode = 1; }); };
module.exports.inApp = (runs) => async (h) => { const T = await module.exports(path.join(process.env.R6T_APP, "out")); for (const r of runs) await r(h.check, T); };
