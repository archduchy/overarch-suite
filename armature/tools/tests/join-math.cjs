// The parts of 1.2.0 together, without a window: what one of them writes, the others read, move and save. In the code of both bundles; runs alone too, `node tools/tests/join-math.cjs`.
const path = require("node:path"), url = require("node:url"), J = JSON.stringify, F = (n) => n / 30;
const K = (t, v, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true, ...o }), H = (t, v) => K(t, v, { inInterp: "hold", outInterp: "hold", continuous: false });
const META = { name: "Join", author: "owner", ownerEdited: true, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" };
const PARTS = { Neck: "Head", RightShoulder: "Right Arm", LeftShoulder: "Left Arm", RightHip: "Right Leg", LeftHip: "Left Leg" }, SIX = Object.keys(PARTS);
const at = (c, p) => [0, 1, 2].map((i) => c.p[i] + c.r[3 * i] * p[0] + c.r[3 * i + 1] * p[1] + c.r[3 * i + 2] * p[2]), dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const far = (a, b) => Math.max(...[[0, 1, 0], [0, -1, 0], [.5, 0, .5]].map((p) => dist(at(a, p), at(b, p))));

async function run(check, root) {
	const { M, W, own, side } = await require("./lib-bundles.cjs").open(root), shared = async (n) => import(url.pathToFileURL(path.join(root, "shared", `${n}.mjs`)).href);
	const { links: L, retime: T, base } = own, A = await shared("auto-bezier"), S = await shared("stretch"), fx = await shared("effects"); require(path.join(root, "main/ops-120.cjs"))(base);
	const both = (name, f) => { for (const [n, B] of [["window", W], ["main", M]]) { side(B); f(B, `${name} (${n})`); } };
	const read = (B, o) => { const r = (o.kind ? B.parseScene : B.parse)(J(o)); if (!r.ok) throw new Error(r.error); return r.doc; }, settled = (was, d) => base.edited(was, d);
	/** What must hold after every edit: marked keys have the eases their neighbours ask for, only Hold keys in a switch's row, and the file can be read and is written the same again. */
	const sound = (name, B, d) => {
		const loose = Object.entries(d.tracks).filter(([, t]) => A.settleTrack(t) !== t).map(([id]) => id), soft = Object.entries(d.tracks).filter(([id, t]) => id.endsWith(".linked") && t.some((k) => k.inInterp !== "hold" || k.outInterp !== "hold" || k.auto !== undefined)).map(([id]) => id);
		const [write, take] = d.kind ? [B.serializeScene, B.parseScene] : [B.serialize, B.parse], text = write(d), r = take(text), again = r.ok ? write(r.doc) : r.error; check(name, !loose.length && !soft.length && again === text, J({ loose, soft, again: again === text ? "same" : again.slice(0, 300) }));
	};
	const jump = (B, d) => { let worst = 0, n = 0; for (const r of SIX) for (const s of L.stretches(d, r) ?? []) for (const t of [s.t, s.t + (s.back || 0)]) if (Number.isFinite(t) && t > 2e-6) { n++; worst = Math.max(worst, far(B.poseToWorld(B.poseAt(d, t - 2e-6))[PARTS[r]], B.poseToWorld(B.poseAt(d, t))[PARTS[r]])); } return { worst, n }; };
	const still = (name, B, d, least = 1) => { const j = jump(B, d); check(name, j.worst < .001 && j.n >= least, `${j.worst} at ${j.n} moments`); };
	const refs = (d, which) => Object.entries(d.tracks).flatMap(([id, t]) => t.filter((k) => which(id, k)).map((k) => ({ id, t: k.t })));

	// --- link and keys: the torso's way is of Auto Bezier keys while parts are off ---
	const auto = (list) => A.toAuto(list, list.map((_, i) => i)), body = { "Body.Forward": auto([K(0, 0), K(F(12), 2), K(F(40), 1), K(2, 5)]), "Body.Lift": auto([K(0, 0), K(F(30), -1), K(2, .5)]), "Root.rotation.yaw": auto([K(0, 0), K(F(25), 80), K(2, 20)]) };
	const walk = { schema: 4, meta: META, comp: { fps: 30, length: 2, loop: true, workArea: [0, 2] }, weapon: null, tracks: { ...body, "RightHip.rotation.pitch": auto([K(0, -20), K(F(20), 40), K(2, -20)]), "Root.linked": [H(0, 1), H(F(10), 0), H(F(30), 1)] }, statics: {}, handTrack: [], markers: [], links: { Root: { after: 10 } } };
	both("smooth keys and a body that comes off", (B, name) => {
		const d = read(B, walk); sound(`${name}: saved and read`, B, d); still(`${name}: nothing jumps`, B, d, 10);
		const edits = {
			"Reverse Keys": () => T.reverseKeys(d, refs(d, () => true)), "frames put in": () => T.insertFrames(d, F(25), 7), "frames taken out": () => T.removeFrames(d, F(22), 2), "Close the Loop": () => T.closeLoop(d),
			"Mirror Later": () => T.mirrorLater(d, refs(d, (id) => id.startsWith("RightHip.")), { by: 30, mirror: W.mirrorId }).doc ?? T.mirrorLater(d, refs(d, (id) => id.startsWith("RightHip.")), { by: 30, mirror: W.mirrorId }),
			"stretched": () => ({ ...d, tracks: Object.fromEntries(Object.entries(d.tracks).map(([id, t]) => [id, S.movedTrack(t, (u) => Math.round(u * .8 * 30) / 30, (l, i, s) => l[i][`${s}Ease`])])) }), "one key of the torso moved": () => B.setValue(d, "Body.Forward", F(12), 3)
		};
		for (const [what, f] of Object.entries(edits)) { const out = f(), n = settled(d, out.doc ?? out); check(`${name}: ${what} did something`, n !== d && J(n.tracks) !== J(d.tracks)); sound(`${name}: ${what}, saved and read`, B, n); still(`${name}: ${what}, nothing jumps`, B, n, 5); }
	});
	both("the torso posed by Auto Key between its smooth keys", (B, name) => {
		if (B !== W) return; const d = read(B, { ...walk, tracks: { ...walk.tracks, "Body.Forward": auto([K(0, 0), K(2, 5)]) } }), t = F(20), u = F(10), p = settled(d, base.recorded(d, W.recordKeys(d, B.setValue(d, "Body.Forward", t, 1), t), t)), k = p.tracks["Body.Forward"].find((x) => Math.abs(x.t - u) < 1e-9);
		check(`${name}: the moment the parts came off keeps the torso's place`, k && Math.abs(k.v - B.valueAt(d, "Body.Forward", u)) < 1e-9, J(p.tracks["Body.Forward"])); sound(`${name}: saved and read`, B, p); still(`${name}: nothing jumps`, B, p, 5);
		const moved = SIX.filter((r) => far(B.poseToWorld(B.poseAt(d, t))[PARTS[r]], B.poseToWorld(B.poseAt(p, t))[PARTS[r]]) > 1e-3); check(`${name}: the parts stay where they were`, !moved.length, J(moved));
	});
	both("a switch has no ease", (B, name) => {
		const d = read(B, walk); for (const f of ["toAuto", "toLinear", "flipHold"]) sound(`${name}: ${f} forced on it does nothing to it`, B, settled(d, { ...d, tracks: { ...d.tracks, "Root.linked": A[f](d.tracks["Root.linked"], [0, 1, 2]) } }));
		if (B === M) { const no = M.applyOps(d, [{ op: "keyEase", prop: "Root.linked", kind: "auto" }]), yes = M.applyOps(d, [{ op: "keyEase", prop: "RightHip.rotation.pitch", kind: "linear" }, { op: "link", layer: "RightHip", on: true, t: F(20) }]); check(`${name}: Claude is told so`, !no.ok && /no ease/.test(no.error), no.error); check(`${name}: Claude does both in one call`, yes.ok && yes.doc.links.RightHip !== undefined && yes.doc.tracks["RightHip.rotation.pitch"].every((k) => k.inInterp === "linear" && k.auto === undefined), yes.error); if (yes.ok) { sound(`${name}: and it is saved and read`, B, yes.doc); still(`${name}: nothing jumps after it`, B, yes.doc); } }
	});
	both("the switches swept over", (B, name) => {
		if (B !== W) return; const d = read(B, { ...walk, tracks: body, links: undefined }), t = F(20), off = settled(d, L.flip(d, L.meant(d, ["Root", ...SIX]), t, false, true)); check(`${name}: the torso's switch takes all along, none gets one of its own`, J(Object.keys(off.links)) === '["Root"]' && SIX.every((r) => !L.linkedAt(off, r, t)), J(off.links));
		const some = settled(d, L.flip(d, ["RightHip", "LeftHip"], t, false, true)), back = settled(some, L.flip(some, ["RightHip", "LeftHip"], t, true, true)); check(`${name}: two legs off and on again leave nothing behind`, Object.keys(some.links).length === 2 && back.links === undefined, J(back.links));
	});
	// --- anchor and keys: Position of Auto Bezier keys gets another course ---
	const XYZ = ["x", "y", "z"], box = (id, more = {}) => ({ id, kind: "object", name: id, parent: null, shape: "box", color: "#a9b4c8", ...more }), scene = (B, layers, tracks, statics = {}, more = {}) => read(B, { schema: 4, kind: "scene", meta: { name: "S", author: "owner", ownerEdited: true, note: "", created: META.created, modified: META.modified }, comp: walk.comp, layers, tracks, statics, markers: [], ...more });
	const corners = [[-.5, -.5, -.5], [.5, .5, .5], [.5, -.5, .5]], placesAt = (B, d, t) => { const f = B.sceneAt(d, () => null, t, () => null); return d.layers.filter((l) => l.kind === "object").flatMap((l) => corners.map((c) => at(f.nulls[l.id], c.map((v, i) => v * B.shownAt(d, `${l.id}.scale.${XYZ[i]}`, t))))); };
	/** How far any corner of anything is from where it was, `parts` times in a frame. */
	const strays = (B, a, b, parts = 4) => { let most = 0; for (let i = 0; i <= 60 * parts; i++) { const p = placesAt(B, a, i / 30 / parts), q = placesAt(B, b, i / 30 / parts); p.forEach((x, n) => { most = Math.max(most, dist(x, q[n])); }); } return most; };
	both("the anchor of a thing with smooth keys", (B, name) => {
		const d = scene(B, [box("o1")], { "o1.position.x": auto([K(0, 0), K(F(12), 2), K(F(40), 1), K(2, 5)]), "o1.position.y": auto([K(0, 0), K(F(12), -1), K(F(40), 1), K(2, 0)]), "o1.rotation.z": auto([K(0, 0), K(F(20), 90), K(2, 30)]), "o1.scale.y": auto([K(0, 1), K(F(45), 3), K(2, 1)]) });
		const r = own.anchor.moved(d, "o1", [.5, -.5, 0]), n = settled(d, r.doc), far = [strays(B, d, n, 1), strays(B, d, n)]; check(`${name}: it stays where it was, at the frames and as near between them as it says`, far[0] < 1e-3 && far[1] < r.off + 1e-4 && r.off < 2e-3 && n !== d, [far, r.off]); sound(`${name}: saved and read`, B, n);
		const only = scene(B, [box("o1")], { "o1.position.x": d.tracks["o1.position.x"] }), m = settled(only, own.anchor.moved(only, "o1", [.5, 0, 0]).doc); check(`${name}: keys that are only shifted stay smooth keys`, m.tracks["o1.position.x"].every((k) => k.auto === true) && strays(B, only, m) < 1e-9, J(m.tracks)); sound(`${name}: shifted, saved and read`, B, m);
		const kept = settled(d, own.anchor.moved(d, "o1", [.5, -.5, 0], { keep: true }).doc), off = Math.max(...d.tracks["o1.position.x"].map(({ t }) => Math.max(...placesAt(B, d, t).map((p, i) => dist(p, placesAt(B, kept, t)[i]))))); check(`${name}: with its own keys kept it is right at them`, off < 1e-6, off); sound(`${name}: kept, saved and read`, B, kept);
	});

	// --- effects with links, keys and anchors ---
	const add = (d, rows, kind, more = {}) => { const r = fx.add(d, rows, kind, { seed: 5, ...more }); if (!r.made.length) throw new Error(`${kind}: ${J(r)}`); return r.doc; }, frames = Array.from({ length: 61 }, (_, i) => i / 30);
	const bodyFar = (B, a, b, only = Object.values(PARTS)) => Math.max(...frames.flatMap((t) => { const p = B.poseToWorld(B.poseAt(a, t)), q = B.poseToWorld(B.poseAt(b, t)); return only.map((x) => far(p[x], q[x])); }));
	both("a body that comes off, with effects on the torso and on a leg", (B, name) => {
		const d = read(B, walk);
		for (const kind of ["delay", "overshoot", "smooth", "steps", "loop", "sway", "shake", "bounce"]) {
			const e = settled(d, add(add(d, ["Root"], kind), ["RightHip"], "delay")); sound(`${name}: ${kind}, saved and read`, B, e);
			// what the effects themselves do between two moments is no jump of the link
			const jumps = SIX.filter((r) => (L.stretches(e, r) ?? []).some((s) => { if (s.t <= 2e-6) return false; const [a, b] = [s.t - 2e-6, s.t].map((t) => { const w = B.poseToWorld(B.poseAt(e, t)); return { w: w[PARTS[r]], t: w.Torso }; }); return far(a.w, b.w) > .001 + 1.5 * far(a.t, b.t); })); check(`${name}: ${kind}, nothing jumps when a part comes off or is linked again`, !jumps.length, J(jumps));
			const off = [F(12), F(20), F(29)].map((t) => B.poseToWorld(B.poseAt(e, t))["Left Leg"]); check(`${name}: ${kind}, a part that is off stands still while the torso goes on`, far(off[0], off[1]) < 1e-9 && far(off[1], off[2]) < 1e-9, J(off.map((o) => o.p)));
			const k = fx.toKeys(e, ["Root", "RightHip"]), n = settled(e, k); if (typeof k === "string") { check(`${name}: ${kind} into keyframes`, false, k); continue; }
			const o = bodyFar(B, e, n); check(`${name}: ${kind} into keyframes, every part where it was at every frame`, n.effects === undefined && n.shakes === undefined && o < .01, o); sound(`${name}: ${kind} into keyframes, saved and read`, B, n);
		}
	});
	both("effects copied to several parts, one of them off", (B, name) => {
		let d = add(add(read(B, walk), ["RightHip"], "delay"), ["RightHip"], "shake"); d = B.setValue(d, fx.paramId("RightHip", "shake", "speed"), 0, 4); const clip = fx.clipOf(d, "RightHip", null), r = fx.paste(d, ["LeftHip", "LeftShoulder", "Neck"], clip, { at: F(10) }), n = settled(d, r.doc);
		check(`${name}: each got both`, ["LeftHip", "LeftShoulder", "Neck"].every((x) => fx.stackOf(n, x).map((e) => e.kind).sort().join() === "delay,shake"), J(n.effects)); sound(`${name}: saved and read`, B, n); check(`${name}: links and keys of the parts as before`, J(n.links) === J(d.links) && J(n.tracks["RightHip.rotation.pitch"]) === J(d.tracks["RightHip.rotation.pitch"]));
	});
	both("everything at once, through every change of times", (B, name) => {
		let d = read(B, walk); d = add(d, ["Root"], "delay"); d = add(d, ["RightHip", "LeftHip"], "shake"); d = add(d, ["Neck"], "overshoot"); d = settled(d, d); const id = Object.keys(d.statics).find((x) => /^Neck\.fx\d+Amount$/.test(x)); d = settled(d, { ...d, statics: Object.fromEntries(Object.entries(d.statics).filter(([x]) => x !== id)), tracks: { ...d.tracks, [id]: auto([K(0, .5), K(F(20), 2), K(2, 1)]) } }); sound(`${name}: saved and read`, B, d);
		const edits = { "Reverse Keys": () => T.reverseKeys(d, refs(d, () => true)), "frames put in": () => T.insertFrames(d, F(25), 7), "frames taken out": () => T.removeFrames(d, F(22), 2), "Close the Loop": () => T.closeLoop(d), "Mirror Later": () => T.mirrorLater(d, refs(d, (x) => x.startsWith("RightHip.")), { by: 30, mirror: W.mirrorId }) };
		for (const [what, f] of Object.entries(edits)) { const out = f(), n = settled(d, out.doc ?? out); check(`${name}: ${what} did something`, J(n) !== J(d)); sound(`${name}: ${what}, saved and read`, B, n); }
	});
	both("the anchor of a thing with effects", (B, name) => {
		const d = scene(B, [box("o1")], { "o1.position.x": auto([K(0, 0), K(F(30), 2), K(2, 5)]), "o1.rotation.z": [K(0, 0), K(F(20), 90), K(2, 30)] });
		for (const [kind, most] of [["delay", 1e-3], ["steps", 1e-3], ["loop", 1e-3], ["shake", null], ["overshoot", null], ["smooth", null], ["bounce", null]]) {
			const e = settled(d, add(d, ["o1"], kind)), r = own.anchor.moved(e, "o1", [.5, -.5, 0]), n = settled(e, r.doc), o = strays(B, e, n, 1); sound(`${name}: ${kind}, saved and read`, B, n); if (most !== null) check(`${name}: ${kind}, it stays where it was`, o < most, o); else console.log("     ", name, kind, "off by", o);
		}
	});
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) { let ok = 0, bad = 0; run((n, o, got) => { if (o) ok++; else { bad++; console.log("BAD ", n, "|", String(got ?? "").slice(0, 700)); } }, path.join(__dirname, "../../app/out")).catch((e) => { bad++; console.log("BAD ", e.stack.slice(0, 1500)); }).finally(() => { console.log(`${ok} passed, ${bad} failed`); process.exitCode = bad ? 1 : 0; }); }
