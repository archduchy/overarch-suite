// What the review of 1.2.0 found, each with the input that showed it. Without a window; also by itself: node tools/tests/review-120.cjs
const path = require("node:path"), J = JSON.stringify;
async function run(ok, out) {
	const at = (f) => import("file:///" + path.join(out, "shared", f).replaceAll("\\", "/")), P = await at("presets.mjs"), A = await at("anchor.mjs"), F = await at("anchor-fit.mjs"), K = await at("move-kit.mjs"), M = await at("move-math.mjs"), T = await at("twin.mjs"), B = await at("base.mjs"), E = await at("effects.mjs");
	const { M: main, W: page } = await require("./lib-bundles.cjs").open(out), sides = [["main", main], ["window", page]];
	const comp = (o) => ({ fps: 60, length: 60, loop: true, workArea: [0, 1], ...o }), meta = { name: "F", author: "owner", ownerEdited: true, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" };
	const text = (effects, more = {}) => J({ schema: 4, meta, comp: comp(), weapon: null, tracks: {}, statics: {}, handTrack: [], markers: [], effects, ...more });
	// a preset whose name starts with a dot
	{
		const names = [".5 Shake", "..a", "...", ". b"].map(P.fileName); ok("no file of a preset starts with a dot", names.every((n) => !n.startsWith(".") && n.endsWith(P.EXT)), names); ok("other names stay", P.fileName("Big Hit") === "Big Hit" + P.EXT && P.fileName("1.5 x") === "1.5 x" + P.EXT);
	}
	// an effect of a later version, nested without an end
	for (const [side, X] of sides) {
		for (const n of [5, 3000, 20000]) { let r; try { r = X.parse(text({ Neck: [{ id: "fx1", kind: "zzz", x: "@@" }] }).replace('"@@"', "[".repeat(n) + "]".repeat(n))); } catch (e) { r = { thrown: e.message }; } ok(`${side}: an unknown effect of ${n} levels is refused with a sentence`, r.ok === false && /levels at most/.test(r.error), r); }
		const r = X.parse(text({ Neck: [{ id: "fx1", kind: "zzz", on: true, name: "Later", x: [1, { y: 2 }] }] })); ok(`${side}: an ordinary unknown effect is kept`, r.ok && E.stackOf(r.doc, "Neck")[0].name === "Later", r.error);
		for (const [what, more] of [["name", { name: { a: 1 } }], ["on", { on: 7 }]]) { const w = X.parse(text({ Neck: [{ id: "fx1", kind: "zzz", ...more }] })); ok(`${side}: its ${what} has to be one`, !w.ok && w.error.includes(`.${what} `), w); }
	}
	// a loop of a stretch shorter than a frame, and one of a frame in a long project
	{
		const lists = Array.from({ length: 150000 }, (_, i) => [i, i + .5]), t = performance.now(), got = K.joinedAll(lists), took = performance.now() - t; ok("150,000 lists are joined in one go", got.length === 300000 && got.every((x, i) => x === i / 2), [got.length, took]); ok(`and quickly (${Math.round(took)} ms)`, took < 1500, took);
		ok("few lists as before", J(K.joined([1, 3], [2, 3], [], [0])) === "[0,1,2,3]" && J(K.joined()) === "[]");
		const line = (d) => ({ at: (x) => Math.min(1, Math.max(0, x / d)), nodes: () => [], jumps: () => [], marks: () => [], moves: () => [], span: [0, d], still: false }), loop = (d, fps = 60) => { const l = line(d); return M.repeat(l, { comp: comp({ fps }), mode: "same", before: false, after: true }) === l; };
		ok("keys closer than a frame aren't repeated, a frame and more are, also at a low frame rate", J([.0011, .01, 1 / 60, .5].map((d) => loop(d))) === "[true,true,false,false]" && !loop(1 / 60, 1), [.0011, .01, 1 / 60, .5].map((d) => loop(d)));
	}
	// an anchor moved in something that turns without an end
	{
		const key = (t, v) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: false });
		const spin = (dur, deg) => ({ comp: comp({ length: dur }), layers: [{ id: "n1", kind: "null", name: "N", parent: null }], tracks: { "n1.rotation.y": [key(0, 0), key(dur, deg)] }, statics: { "n1.position.x": 0, "n1.position.y": 0, "n1.position.z": 0, "n1.rotation.x": 0, "n1.rotation.z": 0 } });
		const t = performance.now(), r = A.moved(spin(600, 1e7), "n1", [1, 0, 0]), took = performance.now() - t; ok("a spin of ten million degrees: no keys, and it is said", r.many === true && r.added === 0 && /turns too often/.test(A.told(r)), [r.added, r.many, A.told(r)]); ok(`without holding the window up (${Math.round(took)} ms)`, took < 15000, took);
		const few = A.moved(spin(10, 3600), "n1", [1, 0, 0]); ok("an ordinary spin gets its keys as before", few.many === undefined && few.added > 50 && few.added <= F.MANY && few.off < 1e-3 && /Position got/.test(A.told(few)), [few.added, few.off]);
	}
	// more effects than a project may have: a copied layer goes through the checks of a file (twin.js), and they refuse it
	for (const [side, X] of sides) {
		const ids = Array.from({ length: 126 }, (_, i) => `o${i + 1}`), sway = (n) => ({ id: `fx${n}`, kind: "zzz", on: true, name: null }), effects = Object.fromEntries(ids.slice(0, 125).map((id) => [id, Array.from({ length: 16 }, (_, i) => sway(i + 1))]));
		const statics = Object.fromEntries(ids.flatMap((id) => ["position", "rotation", "scale"].flatMap((p) => ["x", "y", "z"].map((c) => [`${id}.${p}.${c}`, p === "scale" ? 1 : 0]))));
		const { takeOf, take, ...plain } = meta, scene = J({ schema: 4, kind: "scene", meta: plain, comp: comp(), layers: ids.map((id) => ({ id, kind: "object", name: id, shape: "box", color: "#a9b4c8", parent: null })), tracks: {}, statics, markers: [], effects }), r = X.parseScene(scene);
		ok(`${side}: 2000 effects open`, r.ok, r.error); if (!r.ok) continue; const twin = T.withTwin(r.doc, "o1", undefined, () => 500); ok(`${side}: a copy with 16 more is refused before it is made`, typeof twin !== "string" && (() => { const w = X.parseScene(X.serializeScene(twin.doc)); return !w.ok && /2000 at most/.test(w.error); })(), typeof twin === "string" ? twin : "it opens");
	}
	// Claude's key on a link switch that isn't there
	{
		const r = page.parse(J({ schema: 1, meta, comp: comp(), weapon: null, tracks: {}, statics: {}, handTrack: [], markers: [] })), why = B.wrong("RightHip.linked", 1, r.doc); ok("a key on a link switch that isn't there: told what to do first", /has no link switch yet: the op "link"/.test(why ?? ""), why);
	}
}
module.exports = async (h) => { await run((n, yes, got) => h.check(n, !!yes, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) { let good = 0, bad = 0; run((n, yes, got = "") => { if (yes) good++; else bad++; console.log(yes ? "ok  " : "BAD ", n, yes ? "" : J(got)?.slice(0, 500)); }, path.resolve(__dirname, "../../app/out")).then(() => { console.log(`${good} ok, ${bad} bad`); process.exitCode = bad ? 1 : 0; }); }
