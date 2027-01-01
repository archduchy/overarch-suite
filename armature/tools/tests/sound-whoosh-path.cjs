// How things move, for sounds (shared/sound-more/path.mjs): speeds against sums done another way, swings of the owner's real animations, jumps, scenes with a camera, drawings, footsteps. Alone: `node tools/tests/sound-whoosh-path.cjs`.
const path = require("node:path"), J = JSON.stringify, { REAL } = require("./lib-whoosh.cjs");
async function run(check, root) {
	const X = await require("./lib-whoosh.cjs").open(root), { P, W, rig, row, anim, R } = X, near = (a, b, d) => Math.abs(a - b) <= d, sec = (n) => n / R;
	/** Speed of a point looked at ten times as often, without path.mjs. */
	const brute = (doc, part, at) => { const holds = doc.weapon ? rig.holds(doc.weapon) : undefined, tip = part === "Weapon" ? [0, P.LONG[doc.weapon][0], 0] : [0, -1, 0], pos = (t) => { const c = W.poseToWorld(W.poseAt(doc, t), holds)[part]; return [0, 1, 2].map((k) => c.p[k] + c.r[3 * k] * tip[0] + c.r[3 * k + 1] * tip[1] + c.r[3 * k + 2] * tip[2]); }, e = 1e-4; return Math.hypot(...pos(at + e).map((v, k) => v - pos(at - e)[k])) / (2 * e); };
	const all = (doc, o) => { const p = P.pointsOf(doc, rig); return { p, t: P.trace(doc, rig, p, o) }; };

	for (const [which, want] of [[REAL.run, 2], [REAL.jump, 1]]) {
		const doc = X.real(which); if (!doc) continue; const label = which.label, t0 = performance.now(), { p, t } = all(doc), ms = performance.now() - t0; console.log(`     ${label}: ${doc.comp.length} s looked at in ${ms.toFixed(0)} ms`);
		check(`${label}: six points, the trace is as long as the animation`, p.length === 6 && near(sec(t.from + (t.n - 1) * t.step), doc.comp.length, .002), [p.length, t.n]);
		let off = 0, late = 0, sharp = 0; for (const part of ["Right Arm", "Left Arm", "Right Leg", "Left Leg"]) {
			const m = P.motionOf(t, part), top = Math.max(...m.speed); for (let i = 7; i < m.n - 1; i += 61) { const s = sec(i * 48), edge = Object.values(doc.tracks).some((l) => l.some((k) => Math.abs(k.t - s) < .003)); if (!edge) off = Math.max(off, Math.abs(m.speed[i] - brute(doc, part, s)) / top); }
			for (const w of P.swings(m)) { let best = 0, at = 0; for (let s = Math.max(.001, sec(w.start)); s < sec(w.end); s += .0002) { const v = brute(doc, part, s); if (v > best) { best = v; at = s; } } if (!near(w.speed, best, .03 * best)) off = 9; const flat = brute(doc, part, Math.max(.001, at - .01)) > .995 * best; if (!flat) { sharp++; late = Math.max(late, Math.abs(at - sec(w.peak))); } }
		}
		check(`${label}: speeds are right to half a percent of the fastest`, off < .005, off); check(`${label}: the fastest moment of every clear swing within a millisecond`, sharp >= 2 && late < .001, [sharp, late]);
		const s = P.swings(P.motionOf(t, "Right Arm")); check(`${label}: ${want} swing(s) of the right hand, in order, start before peak before end`, s.length === want && s.every((w, i) => w.start < w.peak && w.peak < w.end && (!i || w.start >= s[i - 1].end - 48)), s);
		const fast = P.through(P.surveying(doc, rig)).reduce((a, b) => b.speed > a.speed ? b : a), exact = p.map((q) => [q.id, Math.max(...P.motionOf(t, q.id).speed)]).sort((a, b) => b[1] - a[1]); check(`${label}: the quick look finds the same fastest point`, fast.id === exact[0][0] || exact.find((e) => e[0] === fast.id)[1] > .97 * exact[0][1], [fast.id, exact[0]]);
		check(`${label}: twice the same`, J([...P.motionOf(all(doc).t, "Right Arm").speed]) === J([...P.motionOf(t, "Right Arm").speed]));
	}

	// a swing made here: an arm turned with an ease, whose fastest moment is the middle
	const turn = (how, a = .5, b = .9, v = 120) => anim(2, { "RightShoulder.rotation.pitch": row([0, 0, how], [a, 0, how], [b, v, how], [2, v, how]) });
	{
		const doc = turn("bezier"), { t } = all(doc), m = P.motionOf(t, "Right Arm"), [w, ...more] = P.swings(m); check("an eased turn: one swing with its peak in the middle, to a millisecond", !more.length && near(sec(w.peak), .7, .001), w); check("an eased turn: starts and ends with the keys", sec(w.start) >= .5 && sec(w.start) < .57 && sec(w.end) > .83 && sec(w.end) <= .901, w);
		const steady = P.swings(P.motionOf(all(turn("linear")).t, "Right Arm"))[0]; check("a turn at one speed: the middle of it", near(sec(steady.peak), .7, .002) && near(sec(steady.start), .5, .005) && near(sec(steady.end), .9, .005), steady);
		const half = P.motionOf(t, "Right Arm", .5), i = Math.round(.7 * 1000); check("a place between joint and hand is slower than the hand", half.speed[i] > 0 && half.speed[i] < m.speed[i] && near(P.speedAt(m, i, .5), half.speed[i], 1e-9), [half.speed[i], m.speed[i]]);
		check("speeding up, then slowing down", m.accel[620] > 0 && m.accel[780] < 0 && Math.abs(m.accel[700]) < .05 * m.accel[620], [m.accel[620], m.accel[700], m.accel[780]]); check("no swing in an animation that stands still", P.swings(P.motionOf(all(anim(1, {})).t, "Right Arm")).length === 0);
	}
	{ const doc = anim(2, { "RightShoulder.rotation.pitch": row([0, 0, "hold"], [.5, 90, "hold"], [1, 0, "hold"]) }), m = P.motionOf(all(doc).t, "Right Arm"); check("keys that hold jump: that is no swing", P.swings(m).length === 0 && Math.max(...m.speed) < 4, Math.max(...m.speed)); }

	// weapons
	for (const [w, ends] of [["sword", 1], ["greatsword", 1], ["staff", 2]]) { const doc = { ...turn("bezier"), weapon: w }, { p, t } = all(doc), tip = P.motionOf(t, "Weapon"), hand = P.motionOf(t, "Right Arm"), i = 700; check(`${w}: ${ends} end(s), the tip moves as the app draws it, a blade's faster than the hand`, p.filter((q) => q.part === "Weapon").length === ends && (w === "staff" || tip.speed[i] > hand.speed[i]) && near(tip.speed[i], brute(doc, "Weapon", .7), .01 * tip.speed[i]), [tip.speed[i], hand.speed[i]]); }

	// scenes: characters on their own clock, objects, the camera's sides
	{
		X.anims.set("A/A.r6anim", turn("bezier")); const base = { schema: 1, kind: "scene", meta: X.META, comp: { fps: 30, length: 3, loop: false, workArea: [0, 3] }, tracks: {}, statics: {}, markers: [] }, layer = (id, o) => ({ id, kind: "precomp", name: id, src: "A/A.r6anim", start: 0, look: "player", parent: null, ...o });
		const doc = X.scene({ ...base, layers: [{ id: "cam", kind: "camera", name: "Camera", parent: null, twoNode: false }, layer("p1", { start: .5 }), layer("p2", {}), layer("gone", { src: "No/No.r6anim" }), { id: "n", kind: "null", name: "Null", parent: null }], statics: { "cam.position.y": 3, "cam.position.z": 20, "p2.position.x": -6 }, tracks: { "n.position.x": [X.key(0, -10), X.key(1, 10)] } }), { p, t } = all(doc);
		check("a scene: both characters and the null, not the missing one and not the camera", p.length === 13 && !p.some((q) => q.layer === "gone" || q.layer === "cam"), p.map((q) => q.id)); const a = P.swings(P.motionOf(t, "p1/Right Arm"))[0], b = P.swings(P.motionOf(t, "p2/Right Arm"))[0]; check("a character that starts later swings later", near(sec(a.peak), 1.2, .001) && near(sec(b.peak), .7, .001), [a, b]);
		const n = P.motionOf(t, "n"); check("a null that crosses the picture: 20 studs a second, from left to right as the camera sees it", near(n.speed[500], 20, .01) && n.side[10] < -.3 && near(n.side[500], 0, .02) && n.side[990] > .3, [n.speed[500], n.side[10], n.side[500], n.side[990]]); check("nearest when it is in front of the camera", n.near[500] < n.near[10] && n.near[500] < n.near[990], [n.near[10], n.near[500]]);
		check("the other character stands on the left", P.motionOf(t, "p2/Torso").side[700] < P.motionOf(t, "p1/Torso").side[700] - .1);
		const old = X.scene(require("./same-files.json")["a scene with a camera, a null, precomps, parents and keys"]); X.anims.set("Old Anim/Old Anim.r6anim", turn("bezier")); const o = all(old); check("an old scene with parents, its camera and keys: everything has numbers", o.p.length > 6 && o.p.every((q) => { const m = P.motionOf(o.t, q.id); return m && [...m.speed, ...m.side, ...m.near].every(Number.isFinite); }), o.p.map((q) => q.id));
	}
	// a 2D project: 1,080 pixels high are 16 studs
	{
		const empty = X.scene({ schema: 5, kind: "draw", meta: X.META, comp: { fps: 30, length: 1, loop: false, workArea: [0, 1] }, stage: { width: 1920, height: 1080, background: null, pixel: false }, layers: [], tracks: {}, statics: {}, markers: [] }), one = X.own.flat.withDrawing(empty, W.nextNumber), flat = one.doc ?? one, d1 = flat.layers[0].id;
		const doc = { ...flat, tracks: { ...flat.tracks, [`${d1}.position.x`]: [X.key(0, 0), X.key(1, 1920)] } }, { p, t } = all(doc), m = P.motionOf(t, d1); check("a layer of a 2D project across the picture", p.length === 1 && near(m.speed[500], 1920 / 1080 * 16, .01), m.speed[500]); check("it goes from the left edge to the right edge", near(m.side[0], -1, .05) || m.side[0] < m.side[999], [m.side[0], m.side[999]]);
	}
	// feet: a hop up and down, steps of a made walk, and the real run
	{
		const steps = (doc) => { const f = P.feetOf(doc, rig); return P.contacts(P.trace(doc, rig, f), f); }, hop = anim(2, { "Body.Lift": row([0, 0], [.4, 0], [.7, 2], [1, 0], [2, 0]) }), h = steps(hop); check("a hop: one landing of both feet when they are down again", h.length === 1 && h[0].kind === "landing" && h[0].foot === "both" && near(sec(h[0].at), 1, .006) && near(h[0].speed, 6.67, .1), h);
		const lift = (...t) => row([0, 0], ...t.flatMap((a) => [[a, 0], [a + .15, -50], [a + .3, 0]]), [2, 0]), walk = steps(anim(2, { "RightHip.rotation.pitch": lift(.1, 1.1), "LeftHip.rotation.pitch": lift(.6) })); check("lifting one foot after the other: a step each time one comes down, between its edge touching the floor and the foot standing flat", walk.length === 3 && walk.every((s) => s.kind === "step") && J(walk.map((s) => s.foot)) === J(["Right Leg", "Left Leg", "Right Leg"]) && [.4, .9, 1.4].every((t, i) => sec(walk[i].at) > t - .09 && sec(walk[i].at) <= t), walk);
		const run = X.real(REAL.run); if (run) { const r = steps(run); check("the real run: both feet come down, in the run only", r.length >= 2 && r.length <= 4 && r.every((s) => sec(s.at) < .85) && r.some((s) => s.foot !== "Right Leg"), r); } const stay = X.real(REAL.jump); if (stay) check("the real one that only leaves the ground: no step", steps(stay).length === 0, steps(stay));
	}
	check("what counts as the same motion: not the sounds, not the markers, but a key", P.sameMotion({ a: 1, sound: 1 }, { a: 1, sound: 2 }) && !P.sameMotion({ tracks: {} }, { tracks: {} }));
	{ const doc = anim(200, {}), t = P.trace(doc, rig, P.pointsOf(doc, rig).slice(0, 1)); check("a very long one is looked at up to its limit", (t.n - 1) * t.step <= P.MOST && (t.n - 1) * t.step > P.MOST - 96, t.n); }
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) { let good = 0, all = 0; run((n, ok, got) => { all++; if (ok) good++; else process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 700) ?? ""); }, process.argv[2] ?? path.join(__dirname, "../../app/out")).then(() => console.log(`${good} of ${all}`)).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); }); }
