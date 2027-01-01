// The camera of a plain animation (docs/190-camera.md), in the code of both bundles and without a window: its file, its sums beside those of a scene's camera, Claude's ops, and the body that stays as it is.
// Alone: `node tools/tests/camera-math.cjs`.
const J = JSON.stringify, path = require("node:path"), { pathToFileURL } = require("node:url");
async function run(check, root) {
	const L = await require("./lib-bundles.cjs").open(root), cam = await import(pathToFileURL(path.join(root, "shared/camera.mjs")).href), { M, W, own: { base, roblox }, side } = L, near = (a, b) => Math.abs(a - b) < 1e-9;
	const meta = { name: "Dummy", author: "owner", ownerEdited: true, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }, { takeOf, take, ...sceneMeta } = meta, comp = { fps: 30, length: 4, loop: false, workArea: [0, 4] };
	const K = (t, v) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33 }, outEase: { speed: 0, influence: 33 }, continuous: false }), arm = { "RightShoulder.rotation.pitch": [K(0, 0), K(1, 90)] };
	const moving = { "cam.position.x": [K(0, 0), K(2, 8)], "cam.zoom": [K(0, 40), K(2, 80)] }, anim = { meta, comp, weapon: null, tracks: arm, statics: {}, handTrack: [], markers: [] };
	for (const [name, B] of [["window", W], ["main", M]]) {
		side(B); const ok = (what, good, got) => check(`${name}: ${what}`, good, got), read = (o) => B.parse(typeof o === "string" ? o : J(o)), write = B.serialize;
		const plain = read({ schema: 1, ...anim }); ok("an animation without a camera opens", plain.ok, plain.error); const t0 = write(plain.doc); ok("and is written with its old number and no word of a camera", JSON.parse(t0).schema === 1 && !/cam/.test(t0) && write(read(t0).doc) === t0, JSON.parse(t0).schema);

		// the file
		const with_ = cam.added(plain.doc), t1 = write(with_), j = JSON.parse(t1), r = read(t1); ok("with a camera: number 6, opens, and comes back word for word", j.schema === 6 && r.ok && write(r.doc) === t1 && J(r.doc.camera) === J({ name: "Camera", twoNode: true }), r.error ?? j.schema);
		ok("the body's keys are the same in both files", J(j.tracks) === J(JSON.parse(t0).tracks)); ok("without it again: the very file from before", write(cam.taken(r.doc)) === t0, write(cam.taken(r.doc)).slice(0, 200));
		ok("taking it away takes its keys", !/cam/.test(write(cam.taken({ ...with_, tracks: { ...arm, ...moving } }))));
		const no = (o, re) => { const x = read({ ...j, ...o }); return !x.ok && re.test(x.error) || [x.ok, x.error]; };
		for (const [what, o, re] of [["number 5 may not hold one", { schema: 5 }, /^camera: a file with this number can't have one/], ["number 2 may not hold one", { schema: 2 }, /unknown field camera/], ["a newer number", { schema: 7 }, /unsupported schema 7/], ["an unknown field in it", { camera: { ...j.camera, lens: 3 } }, /camera\.lens/], ["no name", { camera: { name: " ", twoNode: true } }, /camera\.name/], ["twoNode", { camera: { name: "x", twoNode: 1 } }, /twoNode/], ["a list", { camera: [] }, /camera must be an object/], ["its keys without it", { schema: 1, camera: undefined }, /cam/]])
			ok(`refused: ${what}`, no(o, re) === true, no(o, re));
		const scene = { schema: 1, kind: "scene", meta: sceneMeta, comp, layers: [], tracks: {}, statics: {}, markers: [] }; const e = B.parseScene(J({ ...scene, schema: 6, camera: j.camera })); ok("a scene with the field is refused, with a plain sentence", !e.ok && /^camera: only an animation has one; the camera of a scene is one of its layers/.test(e.error) && !B.parseScene(J({ ...scene, camera: j.camera })).ok && B.parseScene(J(scene)).ok, e.error);
		if (B === W) ok("a safety copy opens as it was", write(read(L.copy(r.doc)).doc) === t1);

		// the sums: the same as a scene's camera with the same keys
		const mine = { ...with_, tracks: { ...arm, ...moving }, statics: Object.fromEntries(Object.entries(with_.statics).filter(([id]) => !moving[id])) }, s = B.parseScene(J({ ...scene, layers: [{ id: "c1", name: "Camera", parent: null, kind: "camera", twoNode: true }], tracks: Object.fromEntries(Object.entries(moving).map(([id, k]) => [id.replace("cam.", "c1."), k])), statics: Object.fromEntries(Object.entries(mine.statics).filter(([id]) => id.startsWith("cam.")).map(([id, v]) => [id.replace("cam.", "c1."), v])) }));
		ok("the scene to compare with opens", s.ok, s.error); const at = (d, t) => { const c = B.sceneAt(d, () => null, t, () => null).camera; return [...c.cf.p, ...c.cf.r, c.fov]; };
		ok("at every time it stands, turns and zooms like a scene's", s.ok && [0, .3, 1, 1.7, 2, 3.9].every((t) => at(cam.sceneOf(mine), t).every((v, i) => near(v, at(s.doc, t)[i])))); const mid = s.ok && at(cam.sceneOf(mine), 1); ok("half way: 4 studs along, 60 degrees wide", mid && near(mid[0], 4) && near(mid[12], 60), mid);
		ok("the body doesn't notice it", [0, .5, 1, 3].every((t) => J(B.poseToWorld(B.poseAt(mine, t))) === J(B.poseToWorld(B.poseAt(plain.doc, t)))));
		ok("its rows are there, once, below the body's", B.layerDefs(mine).at(-1).id === "cam" && B.layerDefs(mine).filter((d) => d.id === "cam").length === 1 && B.layerDefs(plain.doc).every((d) => d.id !== "cam") && cam.IDS.every((id) => B.hasProp(mine, id) && !B.hasProp(plain.doc, id)));
		ok("what stays here is said for Roblox", cam.camera.lost(mine).length === 1 && /stays here/.test(cam.camera.lost(mine)[0]) && !cam.camera.lost(plain.doc).length);
	}

	// Claude's ops
	side(M); require(path.join(root, "main/ops-120.cjs"))(base); const a0 = M.parse(J({ schema: 1, ...anim })).doc, ops = (...o) => M.applyOps(a0, o), said = (...o) => { const r = ops(...o); return r.ok ? "done" : r.error; };
	const made = ops({ op: "camera", position: [5, 6, 7], poi: [0, 3, 0], fov: 55 }, { op: "key", prop: "cam.position.x", t: 0, v: 5 }, { op: "key", prop: "cam.position.x", t: 1, v: 9 }, { op: "key", prop: "cam.zoom", t: 1, v: 30 }); check("ops: made, placed and moved in one call", made.ok && made.doc.statics["cam.position.y"] === 6 && made.doc.statics["cam.orientation.x"] === 0 && made.doc.tracks["cam.position.x"].length === 2 && made.doc.tracks["cam.zoom"][0].v === 30, made.error ?? made.doc.tracks);
	check("ops: the file of it opens", made.ok && M.parse(M.serialize(made.doc)).ok); check("ops: read_animation tells of it", base.summary(made.doc).camera?.moves === true && base.summary(a0).camera === undefined, base.summary(made.doc));
	const gone = M.applyOps(made.doc, [{ op: "removeCamera" }]); check("ops: taken away with its keys", gone.ok && M.serialize(gone.doc) === M.serialize(a0), gone.error);
	for (const [what, o, re] of [["a key without a camera", [{ op: "key", prop: "cam.position.x", t: 0, v: 1 }], /no camera: add one/], ["poses without one", [{ op: "static", prop: "cam.zoom", v: 30 }], /no camera: add one/], ["removeCamera without one", [{ op: "removeCamera" }], /no camera/], ["fov", [{ op: "camera", fov: 300 }], /1 to 120/], ["two numbers", [{ op: "camera", position: [1, 2] }], /\[x, y, z\]/], ["an unknown field", [{ op: "camera", zoom: 3 }], /zoom/], ["a resting value where there are keys", [{ op: "camera" }, { op: "key", prop: "cam.zoom", t: 0, v: 30 }, { op: "camera", fov: 50 }], /has keys/], ["a prop that isn't there", [{ op: "camera" }, { op: "key", prop: "cam.roll", t: 0, v: 1 }], /unknown prop/]]) check(`ops refused: ${what}`, re.test(said(...o)), said(...o));
	const sc = M.applySceneOps(M.parseScene(J({ schema: 1, kind: "scene", meta: sceneMeta, comp, layers: [], tracks: {}, statics: {}, markers: [] })).doc, [{ op: "camera" }]); check("ops refused: in a scene, with what to use there", !sc.ok && /addLayer/.test(sc.error), sc.error);

	// keys in the window: what the timeline does with a body part's
	side(W); const d = { ...cam.added(W.parse(J({ schema: 1, ...anim })).doc), tracks: { ...arm, ...moving } }, refs = [{ id: "cam.position.x", t: 2 }, { id: "cam.zoom", t: 2 }], clip = W.copyKeys(d, refs), pasted = W.pasteKeys(d, clip, 3), doc = pasted.doc ?? pasted;
	check("keys copied and pasted at 3 s, the body's left alone", J(doc.tracks["cam.position.x"].map((k) => [k.t, k.v])) === "[[0,0],[2,8],[3,8]]" && J(doc.tracks["cam.zoom"].map((k) => [k.t, k.v])) === "[[0,40],[2,80],[3,80]]" && J(doc.tracks["RightShoulder.rotation.pitch"]) === J(d.tracks["RightShoulder.rotation.pitch"]), doc.tracks["cam.zoom"]);
	const whole = W.keyWholePose(d, 1.5); check("Key Whole Pose keys the body, not the camera", whole.tracks["LeftHip.rotation.pitch"]?.length === 1 && whole.tracks["cam.position.x"].length === 2 && !whole.tracks["cam.position.y"]); const flip = W.mirrorPose(d, 1), m = flip.doc ?? flip; check("mirroring the pose leaves the camera", !m.tracks || J(m.tracks["cam.position.x"]) === J(d.tracks["cam.position.x"]));
	const keyed = W.keyIds(d, cam.IDS, 1); check("a keyframe on all of it at once, each value as it was", cam.IDS.every((id) => keyed.tracks[id]?.some((k) => near(k.t, 1) && near(k.v, W.valueAt(d, id, 1)))));
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) run((n, ok, got) => { if (!ok) process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 500) ?? ""); }, path.join(__dirname, "../../app/out")).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); });
