// 1.2.0: a stretch eased on one side only (app/out/shared/one-side.mjs): an ease that is set now moves as in After Effects 26.3, a key that exists keeps its curve, and everything that reads a curve says the same.
// Without a window: `node tools/tests/one-side-math.cjs`. The window: one-side.cjs.
const J = JSON.stringify, path = require("node:path"), { pathToFileURL } = require("node:url");
const E = (speed = 0, influence = 33.33, across) => ({ speed, influence, ...across === undefined ? {} : { across } }), K = (t, v, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: E(), outEase: E(), continuous: true, ...o });
const P = "RightShoulder.rotation.pitch", Q = "LeftShoulder.rotation.pitch", X = "RightHip.rotation.pitch";
const LINE = [K(0, 0), K(1, 100)], OUT = { outInterp: "bezier", outEase: E(0, 33.33) }, IN = { inInterp: "bezier", inEase: E(0, 33.33) }, OLD = [K(0, 0, OUT), K(1, 100)], OLD_IN = [K(0, 0), K(1, 100, IN)];
const frozen = (x) => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(frozen); } return x; }, near = (a, b, e = 1e-9) => Math.abs(a - b) <= e, plain = (x) => JSON.parse(J(x));
async function run(check, root) {
	const lib = require("./lib-bundles.cjs"), { M, W, own, side, copy } = await lib.open(root), load = (n) => import(pathToFileURL(path.join(root, "shared", `${n}.mjs`)).href), O = await load("one-side"), A = await load("auto-bezier"), { retime: T, anchor, roblox: R } = own, NEW = O.ACROSS;
	const curves = (file, more) => lib.piece(path.join(root, file), ["core/curves.ts"], ["segmentBezier", "evaluate", ...more], { require: require("node:module").createRequire(path.join(root, file)) });
	const mc = curves("main/index.js", []), wc = curves("renderer/assets/index-BarETlm1.js", ["easyEase: easyEase$1", "easyEaseIn: easyEaseIn$1", "easyEaseOut: easyEaseOut$1", "setLinear", "toggleHold: toggleHold$1", "setHandleFromPoint", "setEaseSide", "sideEase"]);
	const made = (tracks, more = {}) => ({ schema: 1, meta: { name: "One", author: "owner", ownerEdited: true, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }, comp: { fps: 30, length: 4, loop: false, workArea: [0, 4] }, weapon: null, tracks, statics: {}, handTrack: [], markers: [], ...more });
	const open = (tracks, more) => { side(W); const r = W.parse(typeof tracks === "string" ? tracks : J(made(tracks, { schema: J(tracks).includes("across") ? 4 : 1, ...more }))); if (!r.ok) throw new Error(r.error); return frozen(r.doc); };
	const at = (tr, t) => wc.evaluate(tr, t), far = (a, b, from, to, move = (t) => t) => { let most = 0; for (let i = 0; i <= 200; i++) { const t = from + (to - from) * i / 200; most = Math.max(most, Math.abs(at(a, t) - at(b, move(t)))); } return most; };
	const said = (tr, i, way) => O.said(tr, i, way), marks = (tr) => tr.flatMap((_, i) => ["in", "out"].filter((s) => said(tr, i, s) !== undefined).map((s) => i + s));

	// --- the numbers of After Effects ---
	const out = frozen(wc.easyEaseOut(frozen(plain(LINE)), [0])), inn = frozen(wc.easyEaseIn(frozen(plain(LINE)), [1]));
	check("eased out only: 36.29 % of the way after half the time", near(at(out, .5), 36.29, .01), at(out, .5)); check("eased in only: 63.71 %", near(at(inn, .5), 63.71, .01), at(inn, .5));
	check("the number stands with the ease, the other key is as it was", out[0].outEase.across === NEW && inn[1].inEase.across === NEW && J(out[1]) === J(LINE[1]) && J(inn[0]) === J(LINE[0]), out);
	const both = wc.easyEase(LINE, [0, 1]); check("eased on both sides: nothing new, 15.625 % after a quarter", !marks(both).length && near(at(both, .25), 15.625, .01), [marks(both), at(both, .25)]);

	// --- old keys: to the last bit ---
	const third = (a, b) => { const dt = b.t - a.t, s = (b.v - a.v) / dt, n = (x) => Math.min(1, Math.max(.001, x / 100)), [os, oi] = a.outInterp === "bezier" ? [a.outEase.speed, n(a.outEase.influence)] : [s, 1 / 3], [is, ii] = b.inInterp === "bezier" ? [b.inEase.speed, n(b.inEase.influence)] : [s, 1 / 3]; return { p0: [a.t, a.v], p1: [a.t + oi * dt, a.v + os * oi * dt], p2: [b.t - ii * dt, b.v - is * ii * dt], p3: [b.t, b.v] }; };
	const olds = [OLD, OLD_IN, LINE, both, [K(.1, 3, { outInterp: "bezier", outEase: E(12.7, 61.3) }), K(1.7, -41)], [K(.1, 3), K(1.7, -41, { inInterp: "bezier", inEase: E(-7, 88) })]];
	check("a key without the number: the same curve as before, bit for bit, in both bundles", olds.every(([a, b]) => [mc, wc].every((c) => J(c.segmentBezier(a, b)) === J(third(a, b)))));
	const text = W.serialize(open({ [P]: OLD, [X]: OLD_IN })); check("an old file: read and written without a change, schema 1", W.serialize(open(text)) === text && JSON.parse(text).schema === 1 && !text.includes("across"));
	side(M); check("the same in the main program", M.serialize(M.parse(text).doc) === text); side(W);

	// --- every way to set an ease (the page's) ---
	const ways = { "Easy Ease": [wc.easyEase(LINE, [0]), "0out"], "Easy Ease In": [inn, "1in"], "Easy Ease Out": [out, "0out"], "Easy Ease on an old key": [wc.easyEaseOut(OLD, [0]), "0out"], "a handle in the value graph": [wc.setHandleFromPoint(LINE, 0, "out", [.4, 0], false), "0out"], "a handle in the speed graph": [wc.setEaseSide(LINE, 1, "in", { speed: 5, influence: 40 }, false), "1in"],
		"Linear beside an eased key": [wc.setLinear(both, [1]), "0out"], "Linear by the window's kinds": [A.toLinear(both, [0]), "1in"], "Auto Bezier": [A.toAuto(LINE, [0]), "0out"] };
	for (const [n, [tr, want]] of Object.entries(ways)) check(`${n}: the straight side reaches a sixth`, J(marks(tr)) === J([want]) && O.reach(tr[+want[0]][`${want.slice(1)}Ease`]) === NEW / 100, [marks(tr), tr]);
	check("Hold taken off beside an eased key", J(marks(O.newly([K(0, 0, { outInterp: "hold" }), K(1, 100, IN)], [K(0, 0), K(1, 100, IN)], [0]))) === '["1in"]');
	check("what isn't set stays old: Linear on a key that is straight, the ease on the other side of a key", !marks(wc.setLinear(OLD, [1])).length && !said(wc.easyEaseOut([...OLD, K(2, 0)], [1]), 0, "out"));
	const pass = [K(0, 0), K(1, 50, { ...IN, ...OUT }), K(2, 100)]; check("a continuous key pulled on one side: its other side follows and counts too", J(marks(wc.setEaseSide(pass, 1, "out", { speed: 30, influence: 33.33 }, false))) === '["1in","1out"]');
	const second = wc.easyEaseIn(out, [1]); check("the other side eased afterwards: as when both are eased at once", !marks(second).length && far(second, both, 0, 1) === 0);
	check("what the straight side says it reaches", near(wc.sideEase(out, 1, "in").influence, NEW) && wc.sideEase(OLD, 1, "in").influence === 33.33);
	for (const kind of ["bezier", "continuous"]) for (const [n, tr, i] of [["new", out, 1], ["old", OLD, 1]]) check(`${kind} on the straight key of a ${n} ease: the movement stays`, far(A.setKind(tr, [i], kind), tr, 0, 1) < (n === "new" ? 1e-9 : .01), far(A.setKind(tr, [i], kind), tr, 0, 1));
	const auto = open({ [P]: LINE }), set = { ...auto, tracks: { [P]: A.toAuto(auto.tracks[P], [1]) } }, settled = A.autoBezier.edited(auto, set); check("an Auto Bezier key is settled at once, and stays so", settled === set || J(settled) === J(set), J(settled.tracks[P])); check("and its file opens as it was", W.serialize(open(W.serialize(set))) === W.serialize(set));

	// --- it follows ---
	const move = (tr, f) => tr.map((k) => ({ ...k, ...f(k) })), wide = move(out, (k) => ({ t: k.t * 3, v: k.v * -.2 })); check("other times and values: still After Effects' curve", near(at(wide, 1.5), -.2 * at(out, .5), 1e-9), at(wide, 1.5));
	const D = (tr, more) => open({ [P]: tr }, { schema: 4, ...more });
	const rev = T.reverseKeys(D(out), [0, 1].map((t) => ({ id: P, t }))); check("reversed: the same way back", !rev.refuse && far(rev.doc.tracks[P], out, 0, 1, (t) => 1 - t) < 1e-9 && J(marks(rev.doc.tracks[P])) === '["1in"]', rev.doc?.tracks[P]);
	const angle = () => true, mirror = (id) => ({ id: id === P ? Q : P, sign: 1 }); for (const [n, tr] of [["new", out], ["old", OLD]]) {
		const m = T.mirrorLater(D(tr, { comp: { fps: 30, length: 2, loop: true, workArea: [0, 2] } }), [0, 1].map((t) => ({ id: P, t })), { by: 0, mirror, angle }); check(`the other side, half a cycle later (${n})`, !m.refuse && far(m.doc.tracks[Q], tr, 0, 1) < 1e-6, m.refuse ?? m.doc.tracks[Q]);
		const cycle = [K(0, 0, tr[0]), K(1, 100), K(2, 0)], c = T.mirrorLater(D(cycle, { comp: { fps: 30, length: 2, loop: true, workArea: [0, 2] } }), [0, 1, 2].map((t) => ({ id: P, t })), { by: 15, mirror, angle }), y = c.doc?.tracks[Q]; check(`a movement cut at the end of the work area (${n})`, !c.refuse && far(y, cycle, .5, 2, (t) => t - .5) < 1e-6 && far(y, cycle, 0, .5, (t) => t + 1.5) < 1e-6, c.refuse ?? y);
		const f = T.insertFrames(D(tr), .5, 30, { shape: true }); check(`frames put in, curve kept (${n})`, far(f.doc.tracks[P], tr, 0, 2, (t) => t / 2) < 1e-7 && J(marks(f.doc.tracks[P])) === J(marks(tr)), f.doc.tracks[P]);
		check(`cut in the middle: the same movement (${n})`, near(T.valueAt(tr, .5), at(tr, .5), 1e-7) && near(T.valueAt(tr, .23), at(tr, .23), 1e-7));
	}
	const loop = T.closeLoop(D([K(0, 0, OUT), K(2, 50)]), { angle }).doc; check("closing a loop twice changes nothing more", T.closeLoop(loop, { angle }).doc === loop); check("the piece that closes it is new", loop.tracks[P].every((_, i, tr) => i === 0 || O.alone(tr[i - 1], tr[i]) !== "in" || said(tr, i, "in") === NEW), loop.tracks[P]);

	// --- keys put in, taken away, brought along ---
	const three = [K(0, 0, { ...IN, ...OUT }), K(1, 50, { ...IN, ...OUT }), K(2, 100)], cutOut = [three[0], three[2]];
	check("a key gone between: a stretch that is eased alone only now is new", J(marks(O.joined(three, cutOut))) === '["0out"]'); check("one that was so before stays old", O.joined(OLD, [OLD[0], K(2, 40)], (t) => t).length === 2 && !marks(O.joined(OLD, [OLD[0], K(2, 40)])).length);
	check("a number that an edit lost comes back", J(marks(O.joined(out, [{ ...out[0], outEase: E() }, K(1, 40)]))) === '["0out"]'); check("keys moved together", !marks(O.joined(OLD, move(OLD, (k) => ({ t: k.t + 1 })), (t) => t - 1)).length); check("pasted keys keep the curve they bring", !marks(O.joined([], OLD, undefined, () => true)).length);
	check("the same track when there is nothing to say", O.joined(LINE, LINE) === LINE && O.joined(OLD, OLD.slice()).every((k, i) => k === OLD[i]));

	// --- Paste Ease Only ---
	const clip = (tr) => ({ t0: 0, keys: tr.map((k) => ({ id: P, dt: k.t, key: k })), from: { tracks: { [P]: tr } } }), paste = (from, onto) => T.pasteEase(open({ [Q]: onto }), clip(from), onto.map((k) => ({ id: Q, t: k.t }))).doc.tracks[Q], onto = [K(0, 10), K(2, -30)], same = (tr, from) => [.1, .3, .5, .8].every((u) => near((at(tr, 2 * u) - 10) / -40, at(from, u) / 100, 1e-6));
	check("a pasted ease has the curve of where it was copied: new", same(paste(out, onto), out) && J(marks(paste(out, onto))) === '["0out"]', paste(out, onto)); check("old", same(paste(OLD, onto), OLD) && !marks(paste(OLD, onto)).length, paste(OLD, onto)); check("old onto new", same(paste(OLD, paste(out, onto)), OLD), paste(OLD, paste(out, onto))); check("new onto old", same(paste(inn, paste(OLD, onto)), inn), paste(inn, paste(OLD, onto)));
	check("an ease that stood beside another one, alone here: new", J(marks(T.pasteEase(open({ [Q]: onto }), { ...clip(both), keys: clip(both).keys.slice(0, 1) }, [{ id: Q, t: 0 }]).doc.tracks[Q])) === '["0out"]');

	// --- files ---
	const doc = open({ [P]: LINE }), eased = { ...doc, tracks: { [P]: out } }, file = W.serialize(eased), j = JSON.parse(file); check("the file: schema 4, the number once, last in the ease", j.schema === 4 && file.split("across").length === 2 && J(Object.keys(j.tracks[P][0].outEase)) === '["speed","influence","across"]', file.slice(0, 200));
	check("saved and opened: the same keys", J(open(file).tracks) === J(eased.tracks) && W.serialize(open(file)) === file); side(M); const m = M.parse(file); check("the main program reads and writes the same", m.ok && M.serialize(m.doc) === file, m.error); side(W); check("a safety copy too", J(JSON.parse(copy(eased)).tracks) === J(j.tracks) && JSON.parse(copy(eased)).schema === 4);
	const eight = Array.from({ length: 900 }, (_, i) => K(i / 30, i % 7, i % 2 ? {} : { outInterp: "bezier", outEase: E(0, 33.33, NEW) })), long = { ...doc, comp: { ...doc.comp, length: 60, workArea: [0, 60] }, tracks: { [P]: eight } }; check("also in the pieces of a long row", J(JSON.parse(copy(long)).tracks) === J(JSON.parse(W.serialize(long)).tracks));
	const idle = { ...doc, tracks: { [P]: second } }; check("both sides eased: the number isn't written, the file stays schema 1", second[0].outEase.across !== undefined && JSON.parse(W.serialize(idle)).schema === 1 && !W.serialize(idle).includes("across"));
	const wrong = (tracks, schema) => { side(W); const a = W.parse(J(made(tracks, { schema }))); side(M); const b = M.parse(J(made(tracks, { schema }))); side(W); return [a.ok, b.ok, a.error, b.error]; }, bad = (v) => ({ [P]: [K(0, 0, { outInterp: "bezier", outEase: { ...E(), across: v } }), K(1, 1)] });
	for (const [n, v, s] of [["in an older kind of file", NEW, 1], ["0", 0, 4], ["over 100", 101, 4], ["a word", "x", 4], ["null", null, 4]]) { const r = wrong(bad(v), s); check(`refused: ${n}`, !r[0] && !r[1] && /across/.test(r[2]) && r[2] === r[3], r); }

	// --- everything that reads a curve ---
	const all = { out, inn, old: OLD, steep: [K(0, 0, { outInterp: "bezier", outEase: E(40, 80, NEW) }), K(1, 100)], other: [K(0, 0), K(1, 100, { inInterp: "bezier", inEase: E(0, 20, 50) })] };
	for (const [n, tr] of Object.entries(all)) { const most = Math.max(...Array.from({ length: 101 }, (_, i) => i / 100).map((t) => Math.max(Math.abs(mc.evaluate(tr, t) - at(tr, t)), Math.abs(T.valueAt(tr, t) - at(tr, t))))); check(`both bundles and the files beside them say the same: ${n}`, most < 1e-6, most);
		// the anchor point moved while the size changes: Position has to follow the same curve
		const S = "o1.scale.x", I = "o1.position.x", base = W.newScene("T", 1), box = { ...base, layers: [{ id: "o1", kind: "object", name: "o1", parent: null, shape: "box", color: "#a9b4c8" }], tracks: { [S]: tr.map((k) => ({ ...k, v: 1 + k.v / 50, inEase: { ...k.inEase, speed: k.inEase.speed / 50 }, outEase: { ...k.outEase, speed: k.outEase.speed / 50 } })) }, statics: { "o1.scale.y": 1, "o1.scale.z": 1 } };
		const to = anchor.moved(box, "o1", [.5, 0, 0]).doc.tracks[I], off = Array.from({ length: 101 }, (_, i) => i / 100).map((t) => Math.abs((at(to, t) - at(to, 0)) / (at(to, 1) - at(to, 0)) - at(tr, t) / 100)); check(`the anchor point moved: ${n}`, to.length === 2 && Math.max(...off) < 1e-6, [Math.max(...off), to]); }
	const LR = require("./lib-roblox.cjs"), limb = open({ [P]: move(out, (k) => ({ v: k.v * .9 })) }, { schema: 4 }), world = (t) => W.poseToWorld(W.poseAt(limb, t)), p = R.pick(limb, { from: 0, to: 1 }), b = await R.bake(world, { from: 0, to: 1, fps: 30, moved: p.moved, keys: p.keys, jumps: p.jumps, marks: [] }), seq = LR.read([...R.write(b, { name: "One", loop: false, priority: 2 })].join(""));
	const half = seq.keys.find((k) => near(k.t ?? k.time, .5, 1e-4)); let turn = null; if (half) { const q = half.poses["Right Arm"].r, w = Math.acos(Math.min(1, Math.max(-1, (q[0] + q[4] + q[8] - 1) / 2))) * 180 / Math.PI; turn = w; } check("the file for Roblox has the new curve: 36.29 % of 90 degrees after half the time", turn !== null && near(turn, .3629 * 90, .02), turn ?? Object.keys(seq.keys[0]));

	// --- Claude's ops ---
	side(M); const start = M.parse(J(made({ [P]: LINE }))).doc, ops = (d, ...l) => { const r = M.applyOps(d, l); return (r.doc ?? r).tracks?.[P] ?? r; };
	const c1 = ops(start, { op: "key", prop: P, t: 0, v: 0, out: { speed: 0, influence: 33.33 } }); check("Claude's key with an ease", near(mc.evaluate(c1, .5), 36.29, .01), c1); const c2 = ops(start, { op: "key", prop: P, t: 1, v: 100, in: { speed: 0, influence: 33.33 } }); check("and coming in", near(mc.evaluate(c2, .5), 63.71, .01), c2);
	const oldDoc = M.parse(J(made({ [P]: OLD }))).doc, c3 = ops(oldDoc, { op: "key", prop: P, t: 1, v: 80 }); check("a new value alone keeps an old curve", c3[0].outEase.across === undefined && near(mc.evaluate(c3, .5), .8 * at(OLD, .5), 1e-9), c3);
	const c4 = ops(oldDoc, { op: "key", prop: P, t: 1, v: 100, in: { interp: "linear" } }); check("linear where it is straight keeps it too", c4[0].outEase.across === undefined, c4); const c5 = ops(M.parse(J(made({ [P]: both }))).doc, { op: "key", prop: P, t: 1, v: 100, in: { interp: "linear" } }); check("linear beside an eased key is a new ease", near(mc.evaluate(c5, .5), 36.29, .01), c5);
	const c6 = ops(M.parse(J(made({ [P]: three }))).doc, { op: "removeKey", prop: P, t: 1 }); check("a key taken away by Claude", c6[0].outEase.across === NEW, c6); side(W);
}
module.exports = async (h) => run(h.check, path.join(process.env.R6T_APP, "out"));
if (require.main === module) { let ok = 0, bad = 0; run((n, o, got) => { if (o) ok++; else { bad++; console.log("BAD ", n, (J(got) ?? "").slice(0, 700)); } }, path.join(__dirname, "../../app/out")).then(() => { console.log(`${ok} passed, ${bad} failed`); process.exitCode = bad ? 1 : 0; }, (e) => { console.error(e); process.exitCode = 1; }); }
