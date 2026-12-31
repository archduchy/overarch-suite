// Old files come out byte for byte as 0.1.3 wrote them. same-files.json holds what 0.1.3 wrote (made once with R6T_RECORD=1 on that version).
const golden = require("path").join(__dirname, "same-files.json");
module.exports = async (h) => {
	const { K, B, attempt } = require("./lib.cjs")(h); const { fs, path } = h, dir = process.env.R6ANIM_DIR, record = process.env.R6T_RECORD === "1", want = record ? {} : JSON.parse(fs.readFileSync(golden, "utf8"));
	const meta = (name) => ({ name, author: "owner", ownerEdited: true, note: "a note with \"quotes\" and é", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }), text = (f) => fs.readFileSync(f, "utf8").replace(/"modified": "[^"]*"/, '"modified": "-"');
	const at = (n, e) => path.join(dir, n, n + e), put = (n, e, d) => { fs.mkdirSync(path.join(dir, n), { recursive: true }); fs.writeFileSync(at(n, e), typeof d === "string" ? d : JSON.stringify(d)); return at(n, e); };
	const same = (name, got) => { if (record) { want[name] = got; h.check("recorded " + name, true, got.length); return; } let i = 0; while (i < got.length && got[i] === want[name]?.[i]) i++; h.check(name, got === want[name], got === want[name] ? got.length + " letters" : { at: i, got: got.slice(i - 40, i + 60), was: want[name]?.slice(i - 40, i + 60) }); };
	const saved = async (f) => { h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${JSON.stringify(f)}||!!document.querySelector(".modal")`, 8000); await h.nap(150); const m = await h.modal(); if (m.length) throw new Error(m.join()); await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:d.meta.note+"!"}}),"k")`); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.nap(150); }, through = async (name, f) => { await saved(f); same(name, text(f)); };
	const comp = { fps: 30, length: 2, loop: true, workArea: [0, 1.5] };
	await attempt("animation", async () => {
		const d = await h.doc(); await through("an animation with keys, a marker and a hold", put("Old Anim", ".r6anim", ({ ...d, schema: 2, meta: { ...d.meta, ...meta("Old Anim") }, comp, tracks: { "RightShoulder.rotation.pitch": [K(0, 0), K(.5, 45.123456, B), K(1, -3.3, { outInterp: "hold" })], "Body.Lift": [K(0, .1)] }, statics: { ...d.statics, "Neck.rotation.yaw": 12.5 }, markers: [{ t: .5, name: "Hit", note: "x", length: 0 }] })));
	});
	await attempt("scene", async () => {
		const layers = [{ id: "cam", kind: "camera", name: "Camera 1", twoNode: true, parent: { layer: "n1" } }, { id: "n1", kind: "null", name: "Null 1", parent: { layer: "p1", part: "Right Arm" } }, { id: "p1", kind: "precomp", name: "Hero", src: "Old Anim/Old Anim.r6anim", start: .25, look: "player", parent: null }, { id: "p2", kind: "precomp", name: "Gone", src: "Nope/Nope.r6anim", start: 0, look: "victim", parent: null }];
		await through("a scene with a camera, a null, precomps, parents and keys", put("Old Scene", ".r6scene", { schema: 1, kind: "scene", meta: meta("Old Scene"), comp, layers, tracks: { "cam.position.x": [K(0, 0), K(1, 4.25, B)], "n1.rotation.y": [K(0, 0), K(1, 370)], "p1.facing": [K(.5, 90)] }, statics: { "cam.zoom": 50, "p1.position.x": 1.5, "n1.position.z": -2 }, markers: [{ t: 1, name: "Cut", note: "", length: .5 }] }));
	});
	await attempt("made by hand", async () => {
		await h.key("Ctrl+Alt+n"); await h.nap(300); await h.type("By Hand"); await h.key("Enter"); await h.until(`__animator.store.doc.meta.name==="By Hand"`, 5000); await h.nap(150); for (const k of ["y", "c", "y"]) { await h.key("Ctrl+Alt+Shift+" + k); await h.nap(80); }
		await h.store(`s.setSelection({keys:[],layer:"n1",props:[]});s.setTime(.5)`); await h.js(`__animator.applyGizmoMove("n1",[1,2,3])`); await h.js(`__animator.applyGizmo("n2",[Math.cos(.3),Math.sin(.3),0,0])`); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.nap(150); same("a scene made with the app's own keys", text(at("By Hand", ".r6scene")).replace(/"created": "[^"]*"/, '"created": "-"'));
	});
	// a recording lies only in the main folder's test-runs; without one the file must come out as it went in, but for the "!" that saved() adds to the note
	const noted = (s) => s.replace(/"note": "((?:[^"\\]|\\.)*)"/, (_, n) => `"note": "${n}!"`);
	await attempt("copies of real ones", async () => { for (const n of fs.readdirSync(dir)) for (const e of [".r6anim", ".r6scene"]) if (!["Old Anim", "Old Scene", "By Hand"].includes(n) && fs.existsSync(at(n, e))) { const f = at(n, e), was = path.join(dir, "..", "..", "same-" + n + e), before = noted(text(f)); await saved(f); const got = text(f); if (record) { fs.writeFileSync(was, got); delete want[n]; h.check("recorded a copy", true); } else h.check("a copy of a real animation comes out the same", (fs.existsSync(was) ? fs.readFileSync(was, "utf8") : before) === got, [got.length + " letters", fs.existsSync(was) ? "recording" : "as it was before"]); } });
	if (record) fs.writeFileSync(golden, JSON.stringify(want, null, 1) + "\n");
};
