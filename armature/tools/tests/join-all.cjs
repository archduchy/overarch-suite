// Everything of 1.2.0 in one file, without a window: a character with links, effects and Auto Bezier keys, a scene with anchors, effects and parents, and a 2D project, made by Claude's ops as the tools do it,
// then through every edit, written and read in the code of both bundles, and exported. Runs alone too: node tools/tests/join-all.cjs
const path = require("node:path"), { pathToFileURL } = require("node:url"), J = JSON.stringify, F = (n) => n / 30, R = "RightShoulder", L = "LeftShoulder";
const PARTS = { Root: "Torso", Neck: "Head", RightShoulder: "Right Arm", LeftShoulder: "Left Arm", RightHip: "Right Leg", LeftHip: "Left Leg" }, FRAMES = Array.from({ length: 121 }, (_, i) => i / 60);
async function run(check, root) {
	const T = await require("./lib-effects.cjs")(root), { W, M, E, K, side, base, retime, twin, links, roblox } = T, [A, flats] = await Promise.all(["auto-bezier", "flat"].map((n) => import(pathToFileURL(path.join(root, `shared/${n}.mjs`)).href))), Q = require("./lib-roblox.cjs");
	const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])), far = (a, b) => Math.max(dist(a.p, b.p), ...a.r.map((v, i) => Math.abs(v - b.r[i])));
	const sort = (o) => Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => a < b ? -1 : 1)), alike = (a, b) => J({ ...a, tracks: sort(a.tracks), statics: sort(a.statics) }) === J({ ...b, tracks: sort(b.tracks), statics: sort(b.statics) });
	/** What is seen at t: every part of a character, every thing of a scene, every 2D layer with its opacity. */
	const seen = (B, d, t) => d.stage ? d.layers.map((l) => { const at = flats.poseOf(d, l.id, t); return { p: [...at.p, B.shownAt(d, `${l.id}.opacity`, t)], r: [at.turn, ...at.s, ...at.a].map((v) => v / 100) }; }) : d.kind ? Object.values(B.sceneAt(d, () => null, t, () => null).nulls) : Object.values(PARTS).map((p) => B.poseToWorld(B.poseAt(d, t))[p]);
	const apart = (B, a, b, times = FRAMES) => { side(B); let most = 0; for (const t of times) { const p = seen(B, a, t), q = seen(B, b, t); if (p.length !== q.length) return Infinity; p.forEach((x, i) => { most = Math.max(most, far(x, q[i])); }); } return most; };
	/** What holds for any document: marks and ends are settled, both bundles write the same, and what is read back is the same file and the same movement. */
	const sound = (name, d) => {
		const loose = Object.entries(d.tracks).filter(([, t]) => A.settleTrack(t) !== t).map(([id]) => id), [w, m] = [T.write(d, W), T.write(d, M)], back = T.open(w, M), front = T.open(w, W);
		check(`${name}: saved, opened and saved again the same, in both bundles`, !loose.length && w === m && T.write(back, M) === w && T.write(front, W) === w, J({ loose, same: w === m })); const o = apart(W, d, front); check(`${name}: what is opened moves as before`, o < 1e-9, o); side(M); const x = base.edited(back, { ...back, tracks: { ...back.tracks } }); check(`${name}: settled, nothing is left to do`, alike(x, back));
	};
	const claude = (name, d, ops) => { side(M); const r = d.kind ? M.applySceneOps(d, ops, () => null) : M.applyOps(d, ops); check(`${name}: Claude's ops in one call`, r.ok === true, r.error); if (!r.ok) throw new Error(r.error); return r.doc; };
	/** Each edit on the same document; afterwards the first one is as it was, so Undo gives it back whole. */
	const through = (name, d, edits) => { const was = J(d); for (const [what, f] of Object.entries(edits)) { side(W); const out = f(), made = typeof out === "string" ? out : out.refuse ?? out.doc ?? out, next = made.tracks ? base.edited(d, made) : typeof made === "string" ? made : `no document: ${J(made).slice(0, 200)}`; if (typeof next === "string") { check(`${name}: ${what}`, false, next); continue; } check(`${name}: ${what} changed something, and the document before is untouched`, J(next) !== was && J(d) === was); sound(`${name}, ${what}`, next); } };
	const refs = (d, which = () => true) => Object.entries(d.tracks).flatMap(([id, t]) => t.filter((k) => which(id, k)).map((k) => ({ id, t: k.t }))), key = (prop, t, v) => ({ op: "key", prop, t, v });

	// --- a character ---
	const start = T.open(T.anim({ "Body.Forward": [K(0, 0), K(F(25), 2), K(2, 5)], "Body.Lift": [K(0, 0), K(1, -1), K(2, 0)], "Root.rotation.yaw": [K(0, 0), K(F(40), 70), K(2, 0)], [`${R}.rotation.pitch`]: [K(0, 0), K(.5, 60), K(2, 0)], "RightHip.rotation.pitch": [K(0, -30), K(1, 40), K(2, -30)] }), M);
	const whole = claude("a character", start, [{ op: "keyEase", prop: "Body.Forward", kind: "auto" }, { op: "keyEase", prop: `${R}.rotation.pitch`, kind: "auto" }, { op: "link", layer: "Root", on: false, t: F(12) }, { op: "link", layer: "Root", on: true, t: F(36) }, { op: "link", layer: "Root", after: 8 }, { op: "link", layer: "Neck", own: true },
		{ op: "addEffect", layer: "Root", effect: "delay", time: .2 }, { op: "addEffect", layer: R, effect: "overshoot" }, { op: "addEffect", layer: R, effect: "sway", rotation: [10, 5, 0], name: "Breath" }, { op: "copyEffects", from: R, to: [L, "RightHip", "Neck"], shift: .1 }, { op: "addEffect", layer: "LeftHip", effect: "shake", amount: 2, seed: 5 }, key(`${R}.fx2Amount`, 0, 0), key(`${R}.fx2Amount`, 1, 1.5), { op: "keyEase", prop: `${R}.fx2Amount`, kind: "auto" }]);
	sound("a character", whole); check("a character: all of it is in the file", J(Object.keys(whole.links)) === '["Root","Neck"]' && E.count(whole) === 10 && whole.tracks[`${R}.fx2Amount`].every((k) => k.auto === true) && JSON.parse(T.write(whole)).schema === 4, J([whole.links, E.count(whole)]));
	through("a character", whole, {
		"frames put in": () => retime.insertFrames(whole, F(20), 6), "frames taken out": () => retime.removeFrames(whole, F(31), 3), "Reverse Keys": () => retime.reverseKeys(whole, refs(whole)), "Close the Loop": () => retime.closeLoop(whole),
		"Mirror Later": () => retime.mirrorLater(whole, refs(whole, (id) => id.startsWith("RightHip.")), { by: 30, mirror: W.mirrorId, replace: true }), "effects into keyframes": () => E.toKeys(whole, Object.keys(PARTS)), "an effect moved": () => E.move(whole, R, "fx2", 0), "an effect taken away": () => E.remove(whole, [{ row: "Root", id: "fx1" }]),
		"copied to several": () => E.paste(whole, ["LeftHip", "Neck"], E.clipOf(whole, R), { at: .5 }), "a link's row taken away": () => links.remove(whole, ["Root"]), "keys copied and pasted later": () => W.pasteKeys(whole, W.copyKeys(whole, refs(whole, (id) => id.startsWith(`${R}.`))), 1.2), "Key Whole Pose": () => W.keyWholePose(whole, F(20))
	});
	{
		// the parts that are off stay in the world while the torso, late by its effect, goes on
		side(W); const at = (t) => W.poseToWorld(W.poseAt(E.remove(whole, ["LeftHip"].map((row) => ({ row, id: "shake" }))), t)), a = at(F(14)), b = at(F(34)); check("a character: a leg that is off stands still, the torso goes", far(a["Left Leg"], b["Left Leg"]) < 1e-9 && dist(a.Torso.p, b.Torso.p) > .5, J([a["Left Leg"].p, b["Left Leg"].p]));
	}
	{
		// the file for Roblox against what is seen
		side(W); const span = { from: 0, to: 2 }, p = roblox.pick(whole, span), world = (t) => W.poseToWorld(W.poseAt(whole, t)), b = await roblox.bake(world, { ...span, fps: 30, moved: p.moved, keys: p.keys, jumps: p.jumps, marks: [] }), seq = Q.read([...roblox.write(b, { name: "All", loop: false, priority: 2 })].join("")), jumps = Object.values(p.jumps).flat(); let place = 0, turn = 0, where = 0;
		for (const way of ["quaternion", "angle"]) for (let i = 0; i <= 400; i++) { const t = i / 200; if (jumps.some((j) => t > j - .00011 && t < j + 1e-6)) continue; const at = Q.play(seq, t, way), w = world(t); for (const n of Q.PARTS) { const d = dist(at[n].p, w[n].p); if (d > place) { place = d; where = t; } turn = Math.max(turn, Q.angle(at[n].r, w[n].r)); } }
		check("a character: the file for Roblox is what is seen (0.005 studs, 0.2 degrees)", place < .005 && turn < .2, J({ place, turn, where }));
	}

	// --- a scene ---
	const boxes = T.open(T.scene([T.box("o1"), T.box("o2", { parent: { layer: "o1" } }), T.box("o3"), T.box("o4", { shape: "light", name: "Light 1" }), { id: "n1", kind: "null", name: "Null 1", parent: null }], { "o1.position.x": [K(0, 0), K(.6, 2), K(2, 5)], "o1.rotation.z": [K(0, 0), K(1, 90), K(2, 0)], "o3.position.y": [K(0, 0), K(1, 3), K(2, 0)] }), M);
	const set = claude("a scene", boxes, [{ op: "anchor", layer: "o1", to: [.5, -.5, 0] }, { op: "anchor", layer: "o2", to: "bottom" }, { op: "anchor", layer: "n1", to: [0, 2, 0] }, { op: "keyEase", prop: "o1.position.x", kind: "auto" }, { op: "keyEase", prop: "o3.position.y", kind: "auto" }, { op: "addEffect", layer: "o1", effect: "delay" }, { op: "addEffect", layer: "o3", effect: "bounce" }, { op: "copyEffects", from: "o3", to: ["o2", "n1"] }, { op: "addEffect", layers: ["o2", "o4"], effect: "shake", seed: 3 }, key("n1.fx1Amount", 0, 0), key("n1.fx1Amount", 1, 2)]);
	sound("a scene", set); check("a scene: all of it is in the file", set.layers.filter((l) => l.anchor).length === 3 && E.count(set) === 6 && JSON.parse(T.write(set)).schema === 4, E.count(set));
	const copyOf = (id) => twin.withTwin(set, id, W.layerKinds.get("object"), W.nextNumber);
	through("a scene", set, {
		"frames put in": () => retime.insertFrames(set, .5, 6), "frames taken out": () => retime.removeFrames(set, .4, 5), "Reverse Keys": () => retime.reverseKeys(set, refs(set)), "Close the Loop": () => retime.closeLoop(set), "Duplicate Layer": () => copyOf("o1"), "a parent taken away": () => W.removeLayer(set, "o1"),
		"unparented": () => W.setParent(set, "o2", null, .3, () => null), "an anchor moved under effects": () => T.anchor.moved(set, "o3", [.5, .5, .5]), "effects into keyframes": () => E.toKeys(set, ["o1", "o2", "o3", "o4", "n1"])
	});
	{ const c = copyOf("o1"), d = base.edited(set, c.doc); check("a scene: the copy has the anchor and the effects and lies on the first", J(d.layers.find((l) => l.id === c.id).anchor) === "[0.5,-0.5,0]" && J(E.stackOf(d, c.id).map((e) => e.kind)) === '["delay"]' && FRAMES.every((t) => { const n = W.sceneAt(d, () => null, t, () => null).nulls; return far(n.o1, n[c.id]) < 1e-9; })); }
	{ side(W); const k = base.edited(set, E.toKeys(set, ["o1", "o2", "o3", "o4", "n1"])), o = apart(W, set, k, Array.from({ length: 61 }, (_, i) => i / 30)); check("a scene: into keyframes, everything where it was at every frame", E.count(k) === 0 && o < .01, o); }

	// --- a 2D project ---
	const drawn = T.flat(3), [a, b, c] = drawn.layers.map((l) => l.id), page = claude("a 2D project", drawn, [key(`${a}.position.x`, 0, 100), key(`${a}.position.x`, 1, 900), key(`${a}.position.x`, 2, 300), key(`${a}.rotation`, 0, 0), key(`${a}.rotation`, 2, 90), { op: "parent", layer: b, to: { layer: a } }, { op: "anchor", layer: a, to: [40, 30] }, { op: "keyEase", prop: `${a}.position.x`, kind: "auto" }, { op: "addEffect", layer: a, effect: "smooth" }, { op: "addEffect", layer: a, effect: "glow", radius: 30 }, { op: "addEffect", layers: [b, c], effect: "blur" }, { op: "copyEffects", from: a, to: [c] }, { op: "addEffect", layer: b, effect: "steps" }]);
	sound("a 2D project", page); check("a 2D project: all of it is in the file", E.count(page) === 7 && JSON.parse(T.write(page)).schema === 5, J([E.count(page), JSON.parse(T.write(page)).schema]));
	through("a 2D project", page, {
		"frames put in": () => retime.insertFrames(page, .5, 6), "Reverse Keys": () => retime.reverseKeys(page, refs(page)), "Close the Loop": () => retime.closeLoop(page), "Duplicate Layer": () => twin.withTwin(page, a, undefined, W.nextNumber), "a parent taken away": () => W.removeLayer(page, a), "an anchor moved under effects": () => flats.anchorMoved(page, a, .5, [0, 0], W.setValue), "movement into keyframes, the looks stay": () => E.toKeys(page, [a, b, c])
	});
	check("a 2D project: its looks stay when the movement becomes keyframes", J(["glow", "blur", "blur,glow"]) === J([a, b, c].map((r) => E.stackOf(E.toKeys(page, [a, b, c]), r).map((e) => e.kind).join())), J([a, b, c].map((r) => E.stackOf(E.toKeys(page, [a, b, c]), r).map((e) => e.kind))));
}
module.exports = (h) => run((n, ok, more) => h.check(n, !!ok, more), path.join(process.env.R6T_APP ?? path.join(__dirname, "../../app"), "out"));
if (require.main === module) { let ok = 0, bad = 0; run((n, good, more) => { if (good) ok++; else { bad++; console.log(`BAD  ${n} | ${more ?? ""}`); } }, path.join(__dirname, "../../app/out")).then(() => {}, (e) => { bad++; console.log("BAD ", e.stack); }).then(() => { console.log(`${ok} passed, ${bad} failed`); process.exitCode = bad ? 1 : 0; }); }
