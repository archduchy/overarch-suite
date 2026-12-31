// The torso unlinked (shared/links.mjs): where the parts hang, and that nothing jumps at a switch, forwards, backwards and after every edit. In the code of both bundles, without a window:
// runs alone too, `node tools/tests/link-math.cjs`.
const path = require("node:path"), J = JSON.stringify;
const K = (t, v, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true, ...o }), H = (t, v) => K(t, v, { inInterp: "hold", outInterp: "hold", continuous: false });
const SIX = ["Neck", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip"], F = (n) => n / 30, NAMES = { Neck: "Head", RightShoulder: "Right Arm", LeftShoulder: "Left Arm", RightHip: "Right Leg", LeftHip: "Left Leg" };
const at = (c, p) => [0, 1, 2].map((i) => c.p[i] + c.r[3 * i] * p[0] + c.r[3 * i + 1] * p[1] + c.r[3 * i + 2] * p[2]), dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
/** How far two places are apart, at the ends of the part. */
const far = (a, b) => Math.max(...[[0, 1, 0], [0, -1, 0], [.5, 0, .5]].map((p) => dist(at(a, p), at(b, p))));
const swing = { "RightHip.rotation.pitch": [K(0, 0), K(F(20), 40), K(F(50), -10)], "Neck.rotation.yaw": [K(0, 0), K(F(60), 30)] };
const body = { "Body.Forward": [K(0, 0), K(F(15), 1, { inInterp: "bezier", outInterp: "bezier", outEase: { speed: 1, influence: 40 }, inEase: { speed: 1, influence: 40 } }), K(F(60), 5)], "Body.Lift": [K(0, 0), K(F(30), -1), K(F(60), .5)], "Root.rotation.yaw": [K(0, 0), K(F(60), 170)], "Root.rotation.pitch": [K(0, 10), K(F(40), -35)] };
function make(tracks, links, statics = {}, more = {}) { return J({ schema: 4, meta: { name: "Link", author: "owner", ownerEdited: true, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }, comp: { fps: 30, length: 2, loop: true, workArea: [0, 2] }, weapon: null, tracks: { ...body, ...swing, ...tracks }, statics, handTrack: [], markers: [], links, ...more }); }

async function run(check, root) {
	const { M, W, own, side } = await require("./lib-bundles.cjs").open(root), { links: L, retime: T, base } = own; const S = await import(require("node:url").pathToFileURL(path.join(root, "shared/stretch.mjs")).href);
	const read = (B, text) => { const r = B.parse(text); if (!r.ok) throw new Error(r.error); return r.doc; };
	const world = (B, d, t) => B.poseToWorld(B.poseAt(d, t)), joints = (B, d) => Object.fromEntries(SIX.map((r) => [r, L.stretches(d, r)]));
	/** The furthest any part jumps at a switch key or at the end of a way back, looked at from both sides. e: so close that the movement itself doesn't count. */
	function jump(B, d, rows = SIX) {
		side(B); let worst = 0, n = 0; const e = 2e-6;
		for (const r of rows) for (const s of joints(B, d)[r] ?? []) for (const t of [s.t, s.t + (s.back || 0)]) if (Number.isFinite(t) && t > e) { n++; worst = Math.max(worst, far(world(B, d, t - e)[NAMES[r]], world(B, d, t)[NAMES[r]])); }
		return { worst, n };
	}
	const still = (name, B, d, rows, least = 1) => { const j = jump(B, d, rows); check(name, j.worst < .001 && j.n >= least, `${j.worst} at ${j.n} moments`); };
	const both = (name, f) => { for (const [n, B] of [["window", W], ["main", M]]) { side(B); f(B, `${name} (${n})`); } };
	const legs = { "RightHip.linked": [H(0, 1), H(F(15), 0), H(F(35), 1)] }, all = { "Root.linked": [H(0, 1), H(F(10), 0), H(F(30), 1), H(F(34), 0), H(F(45), 1)] };

	both("one part: unlinked it stands still while the torso walks", (B, name) => {
		const d = read(B, make(legs, { RightHip: { after: 10 } })), plain = read(B, make({}, undefined).replace('"schema":4', '"schema":1'));
		check(`${name}: before the key it hangs as ever`, far(world(B, d, F(9))["Right Leg"], world(B, plain, F(9))["Right Leg"]) === 0 && B.poseAt(d, F(9)).hangs === null || B.poseAt(d, F(9)).hangs === undefined);
		const hip = (t) => { const h = B.poseAt(d, t).hangs?.RightHip; return h && at(h, [1, -1, 0]); }, first = hip(F(15)); check(name, [16, 20, 30, 34.9].every((f) => dist(hip(F(f)), first) < 1e-9), J(hip(F(20))));
		check(`${name}: the other leg goes with the torso`, B.poseAt(d, F(20)).hangs.LeftHip === undefined && far(world(B, d, F(20))["Left Leg"], world(B, plain, F(20))["Left Leg"]) === 0);
		check(`${name}: its own keys go on`, far(world(B, d, F(16))["Right Leg"], world(B, d, F(20))["Right Leg"]) > .1);
		check(`${name}: back on its joint after 10 frames`, B.poseAt(d, F(45)).hangs == null && far(world(B, d, F(50))["Right Leg"], world(B, plain, F(50))["Right Leg"]) === 0 && B.poseAt(d, F(44)).hangs != null);
		check(`${name}: the torso and HumanoidRootPart are as before`, far(world(B, d, F(25)).Torso, world(B, plain, F(25)).Torso) === 0 && J(world(B, d, F(25)).HumanoidRootPart) === J(world(B, plain, F(25)).HumanoidRootPart));
		still(`${name}: no jump`, B, d, ["RightHip"], 3);
	});
	both("the whole body, unlinked again on the way back", (B, name) => { still(name, B, read(B, make(all, { Root: { after: 10 } })), SIX, 20); });
	both("stretched, and the torso's keys stretched", (B, name) => {
		const d = read(B, make(all, { Root: { after: 10 } })), ease = (l, i, side) => l[i][`${side}Ease`], stretch = (ids, k) => base.edited(d, { ...d, tracks: { ...d.tracks, ...Object.fromEntries(ids.map((id) => [id, S.movedTrack(d.tracks[id], (t) => Math.round(t * k * 30) / 30, ease)])) } });
		for (const [what, n] of [["the switch pulled apart", stretch(["Root.linked"], 1.2)], ["squeezed", stretch(["Root.linked"], .5)], ["the torso's keys", stretch(Object.keys(body), .7)], ["all of them", stretch([...Object.keys(body), "Root.linked"], .8)]]) { still(`${name}: ${what}, no jump`, B, n, SIX, 5); check(`${name}: ${what}, it can be read again`, B.parse(B.serialize(n)).ok); }
	});
	both("the limbs written into while unlinked", (B, name) => {
		const d = read(B, make(all, { Root: { after: 10 } })), t = F(20), others = (n) => J(Object.entries(world(B, n, t)).filter(([p]) => p !== "Right Arm")), n = B.setValue(d, "RightShoulder.rotation.roll", t, 40); check(`${name}: one limb's number moves that limb only`, others(n) === others(d) && far(world(B, n, t)["Right Arm"], world(B, d, t)["Right Arm"]) > .05);
		if (B !== W) return; const rec = (a, b, u) => base.recorded(a, W.recordKeys(a, b, u), u), m = rec(d, B.setValue(d, "Body.Lift", t, 2), t), off = Object.entries(world(B, m, t)).filter(([p, c]) => J(c) !== J(world(B, d, t)[p])).map(([p]) => p); check(`${name}: the torso's number moves the torso only`, J(off) === '["Torso"]', J(off)); still(`${name}: no jump after it`, B, m, SIX, 10); check(`${name}: with a key at the moment they came off, for its place and not for its turn`, m.tracks["Body.Lift"].some((k) => Math.abs(k.t - F(10)) < 1e-9) && m.tracks["Body.Forward"].some((k) => Math.abs(k.t - F(10)) < 1e-9) && m.tracks["Root.rotation.yaw"] === d.tracks["Root.rotation.yaw"], J(m.tracks["Body.Lift"].map((k) => k.t)));
		const again = rec(m, B.setValue(m, "Body.Lift", F(25), 1), F(25)); check(`${name}: the next pose needs no other`, again.tracks["Body.Lift"].length === m.tracks["Body.Lift"].length + 1); const bare = read(B, make({ "Root.linked": [H(0, 1), H(F(10), 0)] }, { Root: { after: 10 } }).replace(/"Body\.[^\]]*\],?|"Root\.rotation[^\]]*\],?/g, "")), pose = rec(bare, B.setValue(bare, "Root.rotation.yaw", t, 50), t); check(`${name}: a torso without keys gets one at 0, there and here`, J(pose.tracks["Root.rotation.yaw"].map((k) => [Math.round(k.t * 30), k.v])) === "[[0,0],[10,0],[20,50]]", J(pose.tracks["Root.rotation.yaw"]));
	});
	both("Stay Where It Is", (B, name) => {
		const d = read(B, make(legs, { RightHip: { after: 0 } })); still(`${name}: no jump`, B, d, ["RightHip"], 2);
		const rel = (t) => { const q = world(B, d, t).Torso, h = B.poseAt(d, t).hangs.RightHip; return dist(at(h, [1, -1, 0]), at(q, [1, -1, 0])); }; check(`${name}: the shift stays the same size`, Math.abs(rel(F(36)) - rel(F(59))) < 1e-9 && rel(F(59)) > .1);
	});
	both("a part's own switch wins over the torso's", (B, name) => { const d = read(B, make({ ...all, "RightHip.linked": [H(0, 1)] }, { Root: { after: 10 }, RightHip: { after: 10 } })), h = B.poseAt(d, F(20)).hangs; check(name, h.RightHip === undefined && h.LeftHip && h.Neck && h.RightShoulder && h.LeftShoulder); });
	both("unlinked from the start", (B, name) => {
		const d = read(B, make({}, { Root: { after: 10 } }, { "Root.linked": 0 })); check(`${name}: without a kept place it stands where the torso begins`, far(B.poseAt(d, 1).hangs.Neck, world(B, d, 0).Torso) < 1e-12);
		const e = read(B, make({ "Root.linked": [H(0, 0), H(F(30), 1)] }, { Root: { after: 10, at: { on: "character", position: [0, -.5, 1], turn: [1, 0, 0, 0] } } })); check(`${name}: with one there`, J(B.poseAt(e, 0).hangs.Neck.p) === "[0,2.5,1]"); still(`${name}: no jump`, B, e, SIX, 10);
	});

	// --- edits of the switch ---
	const plain = (B) => read(B, make({}, undefined).replace('"schema":4', '"schema":1'));
	both("unlinking from here on", (B, name) => {
		const was = plain(B), d = base.edited(was, L.hold(was, ["Root"], F(20))); check(`${name}: two Hold keys`, J(d.tracks["Root.linked"].map((k) => [k.t, k.v, k.outInterp])) === J([[0, 1, "hold"], [F(20), 0, "hold"]]) && J(d.links) === J({ Root: { after: 10 } }));
		check(`${name}: up to there all is as before`, [0, 7, 19, 20].every((f) => SIX.every((r) => far(world(B, d, F(f))[NAMES[r]], world(B, was, F(f))[NAMES[r]]) < 1e-9))); still(`${name}: no jump`, B, d, SIX, 5);
		const e = base.edited(d, L.flip(d, ["Root"], F(40), true)); check(`${name}: linked again with a third key`, e.tracks["Root.linked"].length === 3); still(`${name}: linked again, no jump`, B, e, SIX, 15);
		check(`${name}: removing all switches gives the first document back`, J(L.all(e)) === J(was));
	});
	both("without keys", (B, name) => {
		const was = plain(B), d = base.edited(was, L.flip(was, ["RightHip"], F(25), false)); check(`${name}: nothing moves at the playhead`, far(world(B, d, F(25))["Right Leg"], world(B, was, F(25))["Right Leg"]) < 1e-8 && d.statics["RightHip.linked"] === 0 && d.links.RightHip.at.on === "character");
		const e = base.edited(d, L.flip(d, ["RightHip"], F(25), true, true)); check(`${name}: linked again where it was unlinked, the row goes`, J(e) === J(was), J(e.links));
		const f = base.edited(d, L.flip(d, ["RightHip"], F(50), true, true)), off = L.offAt(f, "RightHip", F(50)); check(`${name}: linked elsewhere it keeps its shift`, f.links.RightHip.at.on === "torso" && off.studs > .5 && far(world(B, f, F(50))["Right Leg"], world(B, d, F(50))["Right Leg"]) < 1e-6);
		check(`${name}: Return to Joint takes it away, and the row with it`, J(L.toJoint(f, ["RightHip"])) === J(was));
	});
	both("the raw value or key changed", (B, name) => {
		const was = plain(B), a = L.add(was, "Root"), b = base.edited(a, { ...a, statics: { ...a.statics, "Root.linked": 0 } }); check(`${name}: a beginning that becomes unlinked keeps its place`, b.links.Root.at.on === "character" && far(world(B, b, 0).Head, world(B, was, 0).Head) < 1e-8);
		const c = base.edited(a, { ...a, statics: {}, tracks: { ...a.tracks, "Root.linked": [K(F(20), 0)] } }); check(`${name}: a first key in the middle leaves the time before it alone`, J(c.tracks["Root.linked"].map((k) => [k.t, k.v, k.inInterp])) === J([[0, 1, "hold"], [F(20), 0, "hold"]])); still(`${name}: no jump`, B, c, SIX, 5);
		check(`${name}: putting right twice changes nothing more`, base.edited(a, c) === c && base.edited(c, c) === c && base.edited(b, b) === b && base.edited(a, b) === b);
		const d = base.edited(c, { ...c, tracks: { ...c.tracks, "Root.linked": c.tracks["Root.linked"].slice(1) } }); check(`${name}: with the first key deleted the parts stand where they stood later`, d.tracks["Root.linked"].length === 1 && far(B.poseAt(d, 0).hangs.Neck, B.poseAt(c, F(30)).hangs.Neck) < 1e-8, J(d.links));
	});
	both("the stopwatch off", (B, name) => { const d = read(B, make(legs, { RightHip: { after: 0 } })), off = B.poseAt(d, F(50)).hangs.RightHip, { "RightHip.linked": _, ...tracks } = d.tracks, e = base.edited(d, { ...d, tracks, statics: { ...d.statics, "RightHip.linked": 1 } }); check(name, e.links.RightHip.at.on === "torso" && far(B.poseAt(e, F(50)).hangs.RightHip, off) < 1e-7); });
	both("a switch of its own", (B, name) => { const d = read(B, make(all, { Root: { after: 10 } })), e = L.add(d, "LeftHip"); check(`${name}: nothing moves`, [5, 12, 32, 38, 50].every((f) => far(world(B, d, F(f))["Left Leg"], world(B, e, F(f))["Left Leg"]) === 0) && e.links.LeftHip.after === 10); check(`${name}: Same as Torso takes it away again`, J(L.remove(e, ["LeftHip"])) === J(d)); });

	// --- edits of time, of the torso and of keys ---
	const refs = (d, f) => Object.entries(d.tracks).flatMap(([id, l]) => l.filter((k) => f(id, k)).map((k) => ({ id, t: k.t }))), settled = (was, r) => { if (r.why) throw new Error(r.why); return base.edited(was, r.doc); };
	for (const [what, tracks, links] of [["one leg", legs, { RightHip: { after: 10 } }], ["the whole body", all, { Root: { after: 10 } }], ["a leg that stays shifted", legs, { RightHip: { after: 0 } }], ["unlinked from the start", { "Root.linked": [H(0, 0), H(F(22), 1), H(F(40), 0)] }, { Root: { after: 6, at: { on: "character", position: [.2, -.5, 1], turn: [.8, 0, .6, 0] } } }]]) both(what, (B, name) => {
		const d = read(B, make(tracks, links)), rows = links.Root ? SIX : ["RightHip"], ok = (n, x) => still(`${name}: no jump after ${n}`, B, x, rows);
		ok("nothing", d); const moved = base.edited(d, { ...d, tracks: { ...d.tracks, "Body.Side": [K(0, 0), K(F(33), 4)], "Root.rotation.roll": [K(F(10), 0), K(F(50), 80)] } }); ok("other keys for the torso", moved);
		ok("Reverse Keys", settled(d, T.reverseKeys(d, refs(d, () => true)))); ok("Reverse Keys of a stretch", settled(d, T.reverseKeys(d, refs(d, (id, k) => k.t >= F(9) && k.t <= F(41)))));
		ok("frames put in", settled(d, T.insertFrames(d, F(25), 7))); ok("frames taken out", settled(d, T.removeFrames(d, F(23), 2))); ok("frames put in, curves kept", settled(d, T.insertFrames(d, F(5), 7, { shape: true })));
		ok("Close the Loop", settled(d, T.closeLoop(d)));
		const later = B.setValue(d, "Body.Forward", F(27), 9); ok("a new key of the torso", base.edited(d, later));
		const half = { ...d, tracks: Object.fromEntries(Object.entries(d.tracks).map(([id, l]) => [id, l.map((k) => ({ ...k, t: Math.round(k.t * 30 * .8) / 30 }))])) }; ok("keys pushed together", base.edited(d, half));
		if (B === W) { const r = W.pasteKeys(d, W.copyKeys(d, refs(d, (id, k) => k.t <= F(20))), F(30)); ok("copy and paste", base.edited(d, r.doc)); ok("duplicating", base.edited(d, W.duplicateKeys(d, refs(d, (id, k) => k.t <= F(20))).doc)); const m = W.mirrorClip(W.copyKeys(d, refs(d, (id, k) => k.t <= F(35)))).clip; still(`${name}: no jump after Paste Mirrored`, B, base.edited(d, W.pasteKeys(d, m, F(12)).doc), links.Root ? SIX : ["RightHip", "LeftHip"]); }
	});
	both("Reverse Keys", (B, name) => {
		const d = read(B, make({ "Root.linked": [H(0, 1), H(F(20), 0)] }, { Root: { after: 10 } })), last = { ...d, tracks: Object.fromEntries(Object.entries(d.tracks).map(([id, l]) => [id, id === "Root.linked" || Math.abs(l.at(-1).t - 2) < 1e-6 ? l : [...l, K(2, l.at(-1).v)]])) };
		const r = settled(last, T.reverseKeys(last, refs(last, () => true))); let worst = 0; for (let f = 0; f <= 60; f++) for (const n of ["Head", "Left Arm", "Left Leg"]) worst = Math.max(worst, far(world(B, last, F(f))[n], world(B, r, F(60 - f))[n])); check(`${name}: the parts go the same way back`, worst < .001, worst);
		const again = settled(r, T.reverseKeys(r, refs(r, () => true))); check(`${name}: twice is the start again`, J(again.tracks["Root.linked"].map((k) => [k.t, k.v])) === J(last.tracks["Root.linked"].map((k) => [k.t, k.v])) && again.links.Root.at === undefined, J([again.tracks["Root.linked"], again.links]));
	});
	both("Close the Loop", (B, name) => {
		const d = read(B, make({ "RightHip.linked": [H(0, 1), H(F(15), 0)] }, { RightHip: { after: 10 } })); const e = settled(d, T.closeLoop(d)), open = { ...e, tracks: { ...e.tracks, "RightHip.linked": e.tracks["RightHip.linked"].slice(0, 2) } }; check(`${name}: without that key it would jump, and that is said`, L.loopGap(open).length === 1 && /^Right Leg ends [\d.]+ studs from where it begins, so the loop jumps\.$/.test(L.gapText(L.loopGap(open))), J(L.loopGap(open))); check(`${name}: linked again in time`, J(e.tracks["RightHip.linked"].map((k) => [Math.round(k.t * 30), k.v])) === J([[0, 1], [15, 0], [50, 1]]) && L.loopGap(e).length === 0, J([e.tracks["RightHip.linked"], L.loopGap(e)]));
		check(`${name}: the leg ends where it begins`, far(world(B, e, 2)["Right Leg"], world(B, e, 0)["Right Leg"]) < .001);
		const s = read(B, make({ "RightHip.linked": [H(0, 1), H(F(55), 0)] }, { RightHip: { after: 10 } })), g = settled(s, T.closeLoop(s)); check(`${name}: a short way back where there is no room`, g.links.RightHip.after === 4 && L.loopGap(g).length === 0, J(g.links));
	});
	both("Mirror Later", (B, name) => {
		const d = read(B, make({ "RightHip.linked": [H(0, 1), H(F(15), 0), H(F(35), 1), H(2, 1)], "RightHip.rotation.pitch": [K(0, 0), K(F(20), 40), K(2, 0)] }, { RightHip: { after: 8 } })), r = T.mirrorLater(d, refs(d, (id) => id.startsWith("RightHip.")), { by: 30, mirror: W.mirrorId }), e = settled(d, r), l = e.tracks["LeftHip.linked"];
		check(`${name}: the other leg has the switch half a cycle later`, e.links.LeftHip.after === 8 && L.linkedAt(e, "LeftHip", F(46)) === false && L.linkedAt(e, "LeftHip", F(3)) === false && L.linkedAt(e, "LeftHip", F(6)) && L.linkedAt(e, "LeftHip", F(44)), J(l.map((k) => [k.t * 30, k.v]))); still(`${name}: no jump`, B, e, ["LeftHip", "RightHip"], 5);
		check(`${name}: over the end it stays where it is`, far(B.poseAt(e, 0).hangs.LeftHip, B.poseAt(e, 2).hangs.LeftHip) < 1e-6);
	});

	// --- poses that go to another part ---
	side(W);
	{
		const flip = (c) => ({ p: [-c.p[0], c.p[1], c.p[2]], r: c.r.map((v, i) => [1, 2, 3, 6].includes(i) ? -v : v) }), other = { Head: "Head", "Right Arm": "Left Arm", "Left Arm": "Right Arm", "Right Leg": "Left Leg", "Left Leg": "Right Leg", Torso: "Torso" };
		const d = read(W, make({ ...legs, "RightShoulder.rotation.roll": [K(0, 20)] }, { RightHip: { after: 10 } })), m = base.edited(d, W.mirrorPose(d, F(27))), a = world(W, d, F(27)), b = world(W, m, F(27)); let worst = 0; for (const [x, y] of Object.entries(other)) worst = Math.max(worst, far(flip(a[x]), b[y])); check("Mirror Pose with one leg unlinked: a true mirror image", worst < 1e-5, worst);
		const quiet = plain(W), mq = W.mirrorPose(quiet, F(27)), linked = L.add(quiet, "Root"); check("Mirror Pose without a shift writes the numbers it always wrote", J(W.mirrorPose(linked, F(27)).tracks["LeftHip.rotation.pitch"]) === J(mq.tracks["LeftHip.rotation.pitch"]));
		const pose = W.keyWholePose ? W.setValue(W.setValue(W.setValue({ ...d, tracks: { ...d.tracks, "RightHip.rotation.yaw": [K(0, 0)], "RightHip.rotation.roll": [K(0, 0)] } }, "RightHip.rotation.pitch", F(27), 33), "RightHip.rotation.yaw", F(27), 5), "RightHip.rotation.roll", F(27), -8) : d, clip = W.copyKeys(pose, ["pitch", "yaw", "roll"].map((c) => ({ id: `RightHip.rotation.${c}`, t: F(27) })));
		const p = W.pasteKeys(pose, W.mirrorClip(clip).clip, F(27)).doc, rel = (B, w, part) => { const q = w.Torso, r = [0, 1, 2].map((i) => [0, 1, 2].map((j) => [0, 1, 2].reduce((n, k) => n + q.r[3 * k + i] * w[part].r[3 * k + j], 0))).flat(); return r; };
		const x = flip({ p: [0, 0, 0], r: rel(W, world(W, pose, F(27)), "Right Leg") }).r, y = rel(W, world(W, p, F(27)), "Left Leg"); check("Paste Mirrored from an unlinked leg to a linked one: turned the same way to the torso", Math.max(...x.map((v, i) => Math.abs(v - y[i]))) < 1e-6, J([x, y]));
	}
	return { M, W, own, side };
}
module.exports = async (h) => { await run((name, ok, more) => h.check(name, ok, more), path.join(process.env.R6T_APP ?? path.join(__dirname, "../../app"), "out")); };
if (require.main === module) { let ok = 0, bad = 0; run((name, good, more) => { if (good) { ok++; console.log(`ok   ${name}`); } else { bad++; console.log(`FAIL ${name}  ${more ?? ""}`); } }, path.join(__dirname, "../../app/out")).then(() => { console.log(`${ok} passed, ${bad} failed`); process.exitCode = bad ? 1 : 0; }, (e) => { console.error(e); process.exitCode = 1; }); }
