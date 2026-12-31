// 1.2.0, the anchor point of 2D layers: another one leaves the picture where it is at every moment, also with keys on the turn, the size, the Position and the Anchor Point itself
// (up to 1.1.0 it slipped away at other moments). In plain node: node tools/tests/anchor-2d.cjs [app/out]. docs/120-anchor.md.
const path = require("node:path"), { open } = require("./lib-bundles.cjs");
async function run(ok, root) {
	const L = await open(root), F = L.own.flat;
	const key = (t, v, how = "linear", influence = 33.33, speed = 0) => ({ t, v, inInterp: how === "hold" ? "linear" : how, outInterp: how, inEase: { speed, influence }, outEase: { speed, influence }, continuous: true });
	const pic = { id: "p1", kind: "picture", name: "P", parent: null, asset: "a".repeat(64), w: 200, h: 100, visible: true, locked: false }, base = L.W.newScene("T", 1);
	const D = (tracks, statics = {}) => ({ ...base, comp: { ...base.comp, fps: 24, length: 2, workArea: [0, 2] }, stage: F.newStage(640, 360), layers: [pic], tracks, statics: Object.fromEntries(Object.entries({ "p1.position.x": 300, "p1.position.y": 180, "p1.rotation": 0, "p1.scale.x": 1, "p1.scale.y": 1, "p1.opacity": 100, "p1.anchor.x": 0, "p1.anchor.y": 0, ...statics }).filter(([k]) => !tracks[k])) });
	const apart = (a, b) => { let frames = 0, all = 0; for (let i = 0; i <= 48 * 6; i++) { const t = i / 24 / 6, p = F.matrixOf(F.poseOf(a, "p1", t)), q = F.matrixOf(F.poseOf(b, "p1", t)); for (const c of [[-100, -50], [100, 50], [100, -50]]) { const x = F.put(p, c), y = F.put(q, c), far = Math.hypot(x[0] - y[0], x[1] - y[1]); all = Math.max(all, far); if (i % 6 === 0) frames = Math.max(frames, far); } } return { frames, all }; }, count = (d) => new Set(["x", "y"].flatMap((c) => d.tracks[`p1.position.${c}`]?.map((k) => k.t) ?? [])).size;
	for (const [name, B] of [["window", L.W], ["main", L.M]]) {
		L.side(B); const say = (what, yes, more) => ok(`${name}: ${what}`, yes, more), set = B.setValue;
		const cases = {
			"nothing has keys": [D({}, { "p1.rotation": 30, "p1.scale.x": 2 }), 0, 1e-6],
			"Position has keys": [D({ "p1.position.x": [key(0, 100, "bezier", 60), key(1.5, 500, "bezier", 20)] }), 2, 1e-6],
			"the size has keys": [D({ "p1.scale.x": [key(0, 1, "bezier", 60), key(1, 3, "bezier", 60)], "p1.scale.y": [key(0, 1, "bezier", 60), key(1, 3, "bezier", 60)] }), 2, 1e-5],
			"an eased turn": [D({ "p1.rotation": [key(0, 0, "bezier", 60), key(1.5, 180, "bezier", 60)] }), 24, .03],
			"turn, size and Position at once": [D({ "p1.rotation": [key(0, 0, "bezier", 60), key(1.5, 180, "bezier", 60)], "p1.scale.x": [key(.5, 1), key(2, .2)], "p1.position.y": [key(0, 0), key(1, 90, "bezier"), key(2, 20)] }), 34, .05],
			"the Anchor Point has keys itself": [D({ "p1.anchor.x": [key(0, 0), key(1, 40)], "p1.rotation": [key(0, 0), key(2, 90)] }), 34, .05]
		};
		for (const [what, [d, most, by]] of Object.entries(cases)) { const r = F.anchorMoved(d, "p1", .5, [100, -50], set), far = apart(d, r.doc); say(`${what}: off by ${far.all.toPrecision(2)} px at most, ${count(r.doc)} keys`, far.all < by && count(r.doc) <= most && B.parseScene(B.serializeScene(r.doc)).ok, [far, count(r.doc), r.added]); }
		const d = cases["an eased turn"][0], r = F.anchorMoved(d, "p1", 0, [100, -50], set), home = F.anchorMoved(r.doc, "p1", 0, [0, 0], set); say("and back: Position has no keys left", count(home.doc) === 0 && apart(d, home.doc).all < .06, [count(home.doc), apart(d, home.doc)]);
		const k = F.anchorMoved(cases["turn, size and Position at once"][0], "p1", .5, [100, -50], set, { keep: true }); say("Keep Position Keys: none is added", k.added === 0 && count(k.doc) === 3);
	}
}
module.exports = async (h) => { await run((n, yes, got) => h.check(n, !!yes, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) { let good = 0, bad = 0; run((n, yes, got = "") => { if (yes) good++; else bad++; console.log(yes ? "ok  " : "BAD ", n, yes ? "" : JSON.stringify(got)?.slice(0, 600)); }, path.resolve(process.argv[2] ?? path.join(__dirname, "../../app/out"))).then(() => { console.log(`${good} ok, ${bad} failed`); process.exitCode = bad ? 1 : 0; }).catch((e) => { console.error(e); process.exitCode = 1; }); }
