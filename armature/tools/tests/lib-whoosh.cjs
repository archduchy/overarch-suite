// What the tests of whooshes share (sound-whoosh*.cjs): the app's own poses in plain node, the owner's real animations where this copy has them, and projects made here.
const path = require("node:path"), fs = require("node:fs"), { pathToFileURL } = require("node:url"), J = JSON.stringify;
async function open(root) {
	const load = (n) => import(pathToFileURL(path.join(root, "shared", n)).href), L = await require("./lib-bundles.cjs").open(root), { W } = L; L.side(W);
	const HOLDS = weapons(path.join(root, "main/index.js")), anims = new Map(), rig = { poseAt: W.poseAt, poseToWorld: W.poseToWorld, holds: HOLDS, sceneAt: W.sceneAt, anims: (src) => anims.get(src) ?? null };
	const key = (t, v, how = "linear") => ({ t, v, inInterp: how, outInterp: how, inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: how === "bezier" }), row = (...l) => l.map((k) => key(...k));
	const anim = (length, tracks, more = {}) => { const d = W.newDoc("Test"); return { ...d, comp: { ...d.comp, length, workArea: [0, length] }, tracks: { ...d.tracks, ...tracks }, ...more }; };
	const told = new Set(), real = (which) => { const found = owners(root).find((d) => d.comp?.length === which.length && Object.values(d.tracks ?? {}).reduce((n, l) => n + l.length, 0) === which.keys); if (!found) { if (!told.has(which)) console.log(`NOT RUN: the checks with ${which.label}, which this copy does not have`); told.add(which); return null; } const r = W.parse(J(found)); if (!r.ok) throw new Error(`${which.label}: ${r.error}`); return r.doc; };
	const scene = (raw) => { const r = W.parseScene(typeof raw === "string" ? raw : J(raw)); if (!r.ok) throw new Error(r.error); return r.doc; }, META = { name: "S", author: "owner", ownerEdited: false, note: "", created: "2026-12-27T05:00:00.000Z", modified: "2026-12-27T05:00:00.000Z" };
	return { ...L, load, rig, anims, key, row, anim, real, scene, META, P: await load("sound-more/path.mjs"), R: 48000 };
}
/** The weapons' places in the hand, from the main process. */
function weapons(file) {
	const core = ["core/curves.ts", "core/layer-defs.ts", "core/props.ts", "core/parse-util.ts", "core/doc.ts", "core/rig.ts", "core/weapons.ts"], { loadWeapons } = require("./lib-bundles.cjs").piece(file, core, ["loadWeapons"], { require: require("node:module").createRequire(file) });
	const text = fs.readFileSync(file, "utf8"), i = text.indexOf("var weapons_default = "), list = loadWeapons(new Function(`return ${text.slice(i + 22, text.indexOf("\n};", i) + 2)}`)()); return (w) => list.find((d) => d.id === w)?.hold;
}
/** Two of the owner's own animations, known by their length and how many keys they have: their names are nobody's business. */
const REAL = { run: { label: "the owner's run", length: 5, keys: 125 }, jump: { label: "the owner's jump", length: 10, keys: 108 } };
/** What lies in test-runs/fixtures of this copy, or of a folder around it: a worktree lies inside the main folder. */
function owners(root) {
	for (const start of [root, __dirname]) for (let at = path.resolve(start); ; at = path.dirname(at)) {
		const dir = path.join(at, "test-runs/fixtures"); if (fs.existsSync(dir)) return fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".r6anim")).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
		if (path.dirname(at) === at) break;
	}
	return [];
}
module.exports = { open, REAL };
