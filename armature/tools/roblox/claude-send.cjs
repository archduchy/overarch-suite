// Proof in a real Studio, for Claude's tools: an animation made here is sent by Armature's own link into the throwaway place (tools/roblox/studio.ps1 -Start), sent once more, and read back.
// node tools/roblox/claude-send.cjs. It only ever touches the place named armature-proof.
const path = require("node:path"), { pathToFileURL } = require("node:url"), root = path.join(__dirname, "../../app/out");
(async () => {
	const at = (f) => import(pathToFileURL(path.join(root, "shared", f)).href), R = await at("roblox.mjs"), I = await at("roblox-read.mjs"), U = await at("roblox-luau.mjs"), { M, side } = await require("../tests/lib-bundles.cjs").open(root); side(M);
	const link = require(path.join(root, "main/studio-link.cjs")).createStudioLink({ make: async () => ({ why: "no sounds here" }) }), must = (r) => { if (r.why || r.ok === false) throw new Error(r.why ?? r.error); return r; };
	const meta = { name: "Slash <Proof>", author: "claude", ownerEdited: false, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" };
	const plain = must(M.parse(JSON.stringify({ schema: 2, meta, comp: { fps: 60, length: 1.5, loop: true, workArea: [0, 1.5] }, tracks: {}, statics: {}, markers: [], weapon: null, handTrack: [] }))).doc, key = (prop, ...l) => l.map(([t, v]) => ({ op: "key", prop, t, v }));
	const doc = must(M.applyOps(plain, [...key("Root.rotation.yaw", [0, 0], [.7, 140], [1.5, -30]), ...key("RightShoulder.rotation.pitch", [0, -90], [.4, 170], [1.5, 20]), ...key("LeftHip.rotation.roll", [0, 0], [1, -40]), ...key("Body.Lift", [0, 0], [.5, 1.4], [1.5, 0])])).doc;
	const world = (t) => M.poseToWorld(M.poseAt(doc, t)), b = await R.bake(world, { from: 0, to: 1.5, fps: 60, ...R.pick(doc, { from: 0, to: 1.5 }), marks: [{ t: .5, name: "Hit <1>", note: "a \"b\" & c" }] });
	const places = must(await link.list()).places, mine = places.filter((p) => /^armature-proof(\.rbxlx)?$/.test(p.name)); console.log("places", places.length, "mine", mine.length); if (mine.length !== 1) throw new Error("the throwaway place is not open once"); const k = mine[0].key;
	const code = U.sendText(b, { name: meta.name, mark: "proof 1", loop: true, priority: 3 }); console.log("letters", code.length, "keyframes", b.times.length);
	for (let n = 1; n <= 2; n++) { const since = Date.now(); console.log("send", n, JSON.stringify(must(await link.run(k, code, "unsure")).got), Date.now() - since, "ms"); }
	const list = must(await link.run(k, U.readText(null), "")).got; console.log("list", JSON.stringify(list).slice(0, 500));
	const one = list.list.find((x) => x.name === meta.name), a = I.checked(must(await link.run(k, U.readText(one.where), "")).got.animation), play = I.player(a), w = [0, 0];
	for (let n = 0; n <= 360; n++) { const x = play(n / 240), y = world(n / 240); for (const { part } of R.JOINTS) { w[0] = Math.max(w[0], Math.hypot(...x[part].p.map((v, i) => v - y[part].p[i]))); w[1] = Math.max(w[1], ...x[part].r.map((v, i) => Math.abs(v - y[part].r[i]))); } }
	const shaken = (v, i) => typeof v === "number" ? v + Math.sin(i * 12.9898 + v) * 1e-3 : Array.isArray(v) ? v.map((x) => shaken(x, i)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shaken(x, i)])) : v;
	if (process.argv.includes("--big")) for (const count of [2000, 4000, +process.argv.at(-1) || 4600]) { // how much goes in at once: poses that are all different, up to what `MOST` in roblox-luau.mjs takes
		const long = { ...b, marks: [], times: Array.from({ length: count }, (_, i) => i / 300), length: (count - 1) / 300, poses: Object.fromEntries(R.JOINTS.map(({ layer }, n) => { const l = b.poses[layer] ?? Object.values(b.poses)[n % Object.keys(b.poses).length]; return [layer, Array.from({ length: count }, (_, i) => shaken(l[i % l.length], i + n))]; })) }, c = U.sendText(long, { name: "Big", mark: "proof big", loop: false, priority: 2 }), since = Date.now();
		console.log("big", count, "keyframes", c.length, "letters of", U.MOST, JSON.stringify(await link.run(k, c, "unsure")).slice(0, 200), Date.now() - since, "ms");
	}
	console.log("read back", a.name, "loop", a.loop, "priority", a.priority, "length", a.length, "events", JSON.stringify(a.marks), "furthest", w[0].toFixed(5), "studs,", w[1].toFixed(5), "turned"); if (w[0] > .01 || w[1] > .005) throw new Error("not the same movement"); console.log("PASS");
})().catch((e) => { console.error("FAIL", e.message); process.exitCode = 1; });
