"use strict";
// Claude's tools describe_rig (what a body is made of, in numbers) and add_model (a 3D file comes in without the window). docs/140-contract.md, 1 and 2.
const DIRECTIONS = "x is the character's right, y is up, and it looks towards -z. Studs, degrees.", nice = (v) => v.map((x) => { const n = Number(x.toFixed(3)); return n === 0 ? 0 : n; }), PART = { Neck: "Head", Root: "Torso", RightShoulder: "Right Arm", LeftShoulder: "Left Arm", RightHip: "Right Leg", LeftHip: "Left Leg" };
/** The R6 body. What a channel does is measured on the app's own rig, so it can't be told wrongly. at: { poseAt, poseToWorld, layerDefs, blank, WEAPONS }. */
async function r6(at) {
	const { BODY, LIMITS, depth } = await import("../shared/checks.mjs"), { JOINTS } = await import("../shared/roblox.mjs"), doc = at.blank(), pose = (s) => at.poseToWorld(at.poseAt({ ...doc, statics: s, tracks: {} }, 0)), still = pose({});
	const tip = (c, part) => c.p.map((p, i) => p + c.r[3 * i + 1] * BODY[part][1] / 2 * (part === "Head" ? 1 : -1)), front = (c, part) => c.p.map((p, i) => p - c.r[3 * i + 2] * BODY[part][2] / 2), channels = {};
	for (const l of at.layerDefs(doc)) { const part = PART[l.id] ?? (l.id === "Body" ? "Torso" : null); if (!part) continue; for (const p of l.props) for (const c of p.channels.length ? p.channels : [""]) {
		const id = `${l.id}.${p.id}${c ? `.${c}` : ""}`, turn = p.id === "rotation", what = !turn ? (x) => x.p : c === "yaw" ? (x) => front(x, part) : (x) => tip(x, part), now = pose({ [id]: turn ? 30 : 1 })[part]; if (what(still[part]).every((v, i) => Math.abs(v - what(now)[i]) < 1e-6)) continue;
		channels[id] = { unit: turn ? "degrees" : "studs", [turn ? "at30" : "at1"]: { [!turn ? "middle" : c === "yaw" ? "front" : part === "Head" ? "top" : "end"]: nice(what(now)), at0: nice(what(still[part])) } };
	} }
	// How far an arm has to slide out so that it isn't in the torso, tried on the rig: a hundredth of a stud at a time
	const out = (row, turn) => { for (let s = 0; ; s += .01) { const w = pose({ [`RightShoulder.rotation.${row}`]: turn, "RightShoulder.slide.out": s }); if (s > 3 || depth(w["Right Arm"], BODY["Right Arm"], w.Torso, BODY.Torso) < .005) return Number(s.toFixed(2)); } }, slides = (row) => Object.fromEntries([30, 60, 90, 120, 150, 180].map((v) => [v, out(row, v)]));
	return {
		rig: "R6", directions: DIRECTIONS, ground: 0, parts: Object.fromEntries(Object.entries(BODY).map(([n, size]) => [n, { size: n === "Head" ? [2, 1, 1] : size, middle: nice(still[n].p) }])),
		joints: Object.fromEntries(JOINTS.map((j) => [j.layer, { turns: j.part, on: j.from, at: nice(still[j.from].p.map((p, i) => p + still[j.from].r.slice(3 * i, 3 * i + 3).reduce((s, v, k) => s + v * j.c0.p[k], 0))) }])),
		arms: {
			about: "An arm turns around a point on its inner side, against the torso, half a stud under its top (joints, at), not around its middle. So raised sideways (roll) or turned on itself (yaw) its upper end goes into the torso. Lifted forwards or backwards (pitch), also straight up, it never does.",
			clear: "Give the arm <Joint>.slide.out keys at the times of its turn keys, with this many studs for the degrees of the turn (the same for both arms). Together with other turns, or when the torso leans against the arm: try, then ask check_movement for \"through\".",
			slideOut: { roll: slides("roll"), yaw: slides("yaw") }
		},
		keys: "A new key is linear on both sides: even speed, sharp corners. {interp:\"bezier\"} as in and out of the op key is an Easy Ease (speed 0, influence 33.33), and the op keyEase with kind auto makes a row run smoothly through its keys. A key that is there keeps its eases when it gets another value. The keys of the op pin are always linear; those of pull as any key.",
		channels, usual: { about: "How far a person's joints go; check_movement looks at these. Nothing stops you from going further.", ...LIMITS },
		notes: ["An arm or leg is one stiff piece: no elbow, knee, hand or foot. The ops pull and pin turn it towards a place.", "Turns are applied yaw, then pitch, then roll. The head and limbs follow the torso; Root turns the whole body around the torso's middle, unless a part is unlinked (op link)."],
		weapons: at.WEAPONS.map((w) => ({ id: w.id, name: w.label, hand: w.defaultHand, held: nice(w.hold[w.defaultHand].p) }))
	};
}
function describeTool({ tool, ok, stop, deps, pathSchema, read, precomps, z, at }) {
	const { string } = z;
	tool("describe_rig", "What a body is made of, so that you needn't look at pictures for it. Without path: the R6 character (sizes and rest places of its parts, its joints, how to keep a raised arm out of the torso, which easing a new key has, what every channel does, measured: where the end of the part goes at 30 degrees or 1 stud, how far a person's joints go, the weapons). With the path of a scene: each of its layers' place at 0 s, and the bones of its models {row,name,parent,at,position} with the rows edit_animation takes.", { path: pathSchema.optional() }, async (a) => {
		if (!a.path) return ok(await r6(at)); const root = deps.root(), f = read(root, a.path); if (f.kind !== "scene") return ok({ ...await r6(at), ...f.doc.weapon !== null ? { holds: f.doc.weapon } : {} }); if (f.doc.stage) stop("a 2D project has no body; read_animation shows its layers");
		const pre = await precomps(deps, root, f.doc), notes = [...pre.warnings, ...at.load(f.doc)], frame = at.sceneAt(f.doc, pre.anims, 0, at.HOLDS), bones = at.bones(f.doc, frame);
		return ok({ directions: DIRECTIONS.replace("the character's right", "a character's right"), layers: f.doc.layers.map((l) => ({ id: l.id, kind: l.kind, name: l.name, ...l.parent ? { parent: l.parent } : {}, ...frame.nulls[l.id] ? { position: nice(frame.nulls[l.id].p) } : {}, ...frame.precomps[l.id]?.parts ? { parts: Object.fromEntries(Object.entries(frame.precomps[l.id].parts).map(([n, c]) => [n, nice(c.p)])) } : {}, ...l.kind === "model" ? { asset: l.asset, bones: l.bones.map((b, i) => ({ row: `${l.id}_b${i}`, name: b.name, parent: b.parent === null || b.parent < 0 ? null : `${l.id}_b${b.parent}`, ...bones[`${l.id}_b${i}`] ? { position: nice(bones[`${l.id}_b${i}`].p) } : {} })) } : {} })), ...notes.length ? { warnings: notes } : {} }, "ask read_animation for one layer at a time");
	});
	tool("add_model", "Brings in a 3D model from this PC without the window: .glb, .gltf or .obj, and .fbx or .blend through the Blender that is installed (that can take minutes). Read only, any folder. Gives asset, the fingerprint for {op:\"addLayer\",kind:\"model\",asset} of edit_animation (the file itself is copied beside the scene when that op is written, so use it before the app is closed), its size, its bones {bone,name,parent} and what didn't come along. That is also the way for bodies that aren't R6: R15 characters, creatures, doors, towers with turning parts.", { file: string().min(1).max(1000).describe("Full path, e.g. C:\\Models\\robot.glb") }, async (a) => {
		let r; try { r = await at.addModel(at.realFile(a.file)); } catch (e) { return stop(`refused: ${e.message.replace(/\.$/, "")}`); } if (!r) stop("it was stopped"); return ok(r, "this model has very many bones; add it to a scene and ask describe_rig there");
	});
}
module.exports = { describeTool, r6 };
