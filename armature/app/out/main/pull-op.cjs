"use strict";
// Claude's op "pull": the end of an R6 arm or leg, or of a chain of a model's bones, to a place in the world, as the owner does it by dragging the dots
// (renderer/studio/pull.js). It writes ordinary rotation keys; the file knows nothing of it. shared/pull.mjs works out the turns.
const pull = require("../shared/pull.mjs"), kinds = require("../shared/kinds.mjs"), base = require("../shared/base.mjs");
const LIMBS = { RightShoulder: "Right Arm", LeftShoulder: "Left Arm", RightHip: "Right Leg", LeftHip: "Left Leg" }, { by, back, sub, len } = pull.math;

const point = (x, name, finite, refuse) => Array.isArray(x) && x.length === 3 ? x.map((v, i) => { const n = finite(v, `${name}[${i}]`); return Math.abs(n) <= 1e6 ? n : refuse(`${name} must lie within 1000000 studs`); }) : refuse(`${name} must be a place in the world: [x, y, z]`);
/** Checks the shape of the op. */
function check(raw, scene, { refuse, only, finite }) {
	const o = only(raw, "pull", ["op", "layer", "t", "to", "bones", "bend"]), op = { op: "pull", layer: o.layer, t: finite(o.t, "t"), to: point(o.to, "to", finite, refuse) };
	if (!scene) {
		if (typeof o.layer !== "string" || !Object.hasOwn(LIMBS, o.layer)) refuse(`layer must be one of ${Object.keys(LIMBS).join(", ")}`);
		for (const f of ["bones", "bend"]) if (o[f] !== undefined) refuse(`${f} is for the bones of a model in a scene: an R6 arm or leg is one piece`);
		return op;
	}
	if (typeof o.layer !== "string" || !/^m\d+_b\d+$/.test(o.layer)) refuse("layer must be a model's bone, such as \"m1_b3\"");
	if (o.bones !== undefined) { if (!Number.isInteger(o.bones) || o.bones < 1) refuse("bones must be a whole number from 1 up: how many bones bend, the one named and those above it"); op.bones = o.bones; }
	if (o.bend !== undefined) op.bend = point(o.bend, "bend", finite, refuse);
	return op;
}
const at = (cf, p) => [0, 1, 2].map((i) => cf.p[i] + cf.r[3 * i] * p[0] + cf.r[3 * i + 1] * p[1] + cf.r[3 * i + 2] * p[2]);
const channels = (row, scene) => (scene ? ["x", "y", "z"] : ["pitch", "yaw", "roll"]).map((c) => `${row}.rotation.${c}`);

/** An arm or leg of an animation: { row: angles }. near: what the angles should be close to, as such an answer; else those that are there. */
function limb(doc, op, t, app, near = null) {
	const pose = app.poseAt(doc, t), world = app.poseToWorld(pose), j = app.JOINTS.find((x) => x.joint === op.layer), part = world[LIMBS[op.layer]], joint = at(part, j.c1.p), end = at(part, [0, -1, 0]), was = pose.joints[op.layer].angles;
	const [turn] = pull.pulling([joint, end], null).once(op.to).turns, P = app.quatFromMatrix(base.from(pose, world, j).r);
	return { [op.layer]: turn[0] === 1 ? was : app.anglesFromQuat(op.layer, by(by(by(back(P), turn), P), app.jointQuat(op.layer, was)), near?.[op.layer] ?? was) };
}
/**
* What the pulls of models' bones in one call may cost together: the window stands still meanwhile, about 1.5 microseconds for each of these. Counted, not timed, so that
* the same call never passes once and fails the next time: the steps of long chains (`effort` in pull.mjs), the bones of the model, the keys that are there already.
* Each call has a list of notes of its own, by which its pulls are added up.
*/
const MOST = 2000000, spent = new WeakMap();
const spend = (notes, much, app) => { const had = spent.get(notes) ?? 0; if (had > MOST) app.refuse("the pulls in this call are too much work at once: send fewer of them in one call (those before this one fit)"); spent.set(notes, had + much); };
/** The bones that bend for the end of a model's bone, as they stand at a time. */
function limbAt(doc, op, t, app) {
	const l = doc.layers.find((x) => x.kind === "model" && op.layer.startsWith(`${x.id}_b`)), i = l ? kinds.boneOf(l, op.layer) : -1; if (i < 0) app.refuse(`there is no bone ${op.layer}`);
	const frame = app.sceneAt(doc, t); if (!kinds.restFor(l) || !frame.nulls[l.id]) app.refuse(`the model file of ${l.name} is missing, so its bones have no place`);
	const space = pull.spaceOf(kinds.placeOf(doc, l, frame)), got = pull.limbOf(l, i, op.bones ?? null, (b) => app.nullLocal(doc, kinds.boneRow(l, b), t), app.quatFromMatrix);
	if (op.bones > got.most) app.refuse(`bones is ${op.bones}, but ${op.layer} has only ${got.most - 1} above it`);
	return { l, space, got };
}
/** The chain above the end of a model's bone: { row: angles } for every bone that bends. pin: from the op "pin", { near } as in `limb`; it says itself what stays away. */
function chain(doc, op, t, app, notes, pin = null) {
	const { l, space, got } = limbAt(doc, op, t, app);
	if (got.bones.length > 1 && !pull.hasLength(got.pts)) app.refuse(`${op.layer} and the bones that bend with it have no length, so there is no end to pull`);
	spend(notes, 0, app); const had = spent.get(notes), begun = pull.effort.done;
	const p = pull.pulling(got.pts, got.way), to = space.in(op.to); let r = p.once(to);
	if (op.bend && got.bones.length > 1) r = pull.facing(got, r, space.in(op.bend));
	r = pull.mender(got, true)(r); spent.set(notes, had + pull.effort.done - begun + 20 * got.g.bones.length + got.bones.reduce((n, b) => n + channels(kinds.boneRow(l, b), true).reduce((m, id) => m + (doc.tracks[id]?.length ?? 0), 0), 0) / 100);
	const end = got.reached ? got.reached(r.turns) : r.end, miss = len(sub(space.out(end), op.to)); if (miss > .01 && !pin) notes.push(`pull: the end of ${op.layer} stays ${Number(miss.toPrecision(3))} studs away from there: it can't reach it`);
	return Object.fromEntries(got.turned(r.turns).map(({ bone, q }) => { const row = kinds.boneRow(l, bone); return [row, app.anglesNear(q, pin?.near?.[row] ?? channels(row, true).map((id) => app.valueAt(doc, id, t)))]; }));
}
/** The doc with keys at op.t for every part that turns. `app` is the bundle's own helpers; `app.keys(doc, [[prop, t, v], …])` sets keys. */
function apply(doc, op, app, notes) {
	const scene = app.isScene(doc), t = app.time(op.layer), turned = scene ? chain(doc, op, t, app, notes) : limb(doc, op, t, app), keys = [];
	for (const [row, angles] of Object.entries(turned)) channels(row, scene).forEach((id, k) => keys.push([id, t, angles[k] === 0 ? 0 : angles[k]]));
	return app.keys(doc, keys);
}
/** Whether a pull changed any key, by looking only at what isn't the same any more. */
function changed(was, is) {
	const a = was.tracks, b = is.tracks, other = (x, y) => x !== y && JSON.stringify(x ?? null) !== JSON.stringify(y ?? null);
	for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[id] !== b[id] && (a[id]?.length !== b[id]?.length || b[id].some((k, i) => other(k, a[id][i])))) return true;
	return Object.keys({ ...was.statics, ...is.statics }).some((id) => other(was.statics[id], is.statics[id]));
}
module.exports = { check, apply, channels, changed, limb, limbAt, chain, spend, at, LIMBS, MOST };
