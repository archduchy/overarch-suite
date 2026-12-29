// A scene with a model, as 0.3.1 wrote it, comes out byte for byte the same. old-models.json holds what 0.3.1 wrote (made once with R6T_RECORD=1 on that version).
const golden = require("path").join(__dirname, "old-models.json");
module.exports = async (h) => {
	const { attempt, K, B } = require("./lib.cjs")(h), M = require("./lib-models.cjs"), { fs, path } = h, record = process.env.R6T_RECORD === "1", dir = path.join(process.env.R6ANIM_DIR, "Old Model");
	await attempt("a scene with a model", async () => {
		const glb = M.chain({ n: 4, len: 1.2, side: .3 }), asset = require("crypto").createHash("sha256").update(glb).digest("hex"); fs.mkdirSync(path.join(dir, "assets"), { recursive: true }); fs.writeFileSync(path.join(dir, "assets", `${asset}.glb`), glb);
		const { json } = await (async () => { const G = await import(require("url").pathToFileURL(path.join(process.env.R6T_APP, "out", "shared", "glb.mjs")).href); return { json: G.readModel(glb) }; })();
		const bones = json.bones.map((b) => ({ name: b.name, node: b.node, parent: b.parent < 0 ? null : b.parent })), f = path.join(dir, "Old Model.r6scene");
		fs.writeFileSync(f, JSON.stringify({ schema: 2, kind: "scene", meta: { name: "Old Model", author: "owner", ownerEdited: true, note: "é", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }, comp: { fps: 30, length: 2, loop: true, workArea: [0, 1.5] },
			layers: [{ id: "n1", kind: "null", name: "Null 1", parent: { layer: "m1" } }, { id: "m1", kind: "model", name: "Snake", parent: { layer: "n2" }, asset, bones }, { id: "n2", kind: "null", name: "Null 2", parent: null }, { id: "cam", kind: "camera", name: "Camera 1", twoNode: true, parent: null }],
			tracks: { "m1_b1.rotation.z": [K(0, 0), K(.5, 45.123456, B), K(1, -3.3, { outInterp: "hold" })], "m1.position.x": [K(0, 0), K(1, 2)], "m1_b2.position.y": [K(.5, .1)] }, statics: { "m1.scale.x": 2, "m1.scale.y": -1.5, "m1_b3.rotation.x": 12.5, "n1.position.y": 1 }, markers: [{ t: 1, name: "Cut", note: "", length: .5 }] }));
		h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${JSON.stringify(f)}&&__animator.sceneObjects()===3||!!document.querySelector(".modal")`, 8000); await h.nap(200); const m = await h.modal(); if (m.length) throw new Error(m.join());
		const pose = await h.js(`JSON.stringify(["n1","m1","m1_b0","m1_b1","m1_b2","m1_b3"].map(r=>{const c=__animator.partCF(r);return[...c.p,...c.r].map(x=>+x.toFixed(6)+0)}))`);
		await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:d.meta.note+"!"}}),"k")`); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.nap(150);
		const got = fs.readFileSync(f, "utf8").replace(/"modified": "[^"]*"/, '"modified": "-"'); if (record) { fs.writeFileSync(golden, JSON.stringify({ text: got, pose }, null, 1) + "\n"); h.check("recorded", true); return; }
		const want = JSON.parse(fs.readFileSync(golden, "utf8")); h.check("the file is the same, letter by letter", got === want.text, got.length); h.check("every part stands where 0.3.1 put it", pose === want.pose, [pose, want.pose]);
	});
};
