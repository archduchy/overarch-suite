"use strict";
// Claude's op "keyEase" (1.2.0): what kind of key one is, or all keys of a row: linear, bezier, continuous, auto or hold, as the Keyframe Interpolation window sets it (shared/auto-bezier.mjs).
const { KINDS, setKind } = require("../shared/auto-bezier.mjs"), { rule } = require("../shared/base.mjs");
const FIELDS = ["op", "prop", "t", "kind"], NAMES = KINDS.map(([k]) => k), EPS = 1e-6, own = (o, k) => Object.hasOwn(o, k);

function check(raw, { refuse, only, finite }) {
	const o = only(raw, "keyEase", FIELDS); if (typeof o.prop !== "string" || !o.prop || o.prop.length > 200) refuse("prop must be the row whose keys are changed, such as \"RightShoulder.rotation.pitch\"");
	if (!NAMES.includes(o.kind)) refuse(`kind must be one of ${NAMES.join(", ")}`);
	return { op: "keyEase", prop: o.prop, kind: o.kind, ...o.t === undefined ? {} : { t: finite(o.t, "t") } };
}
function apply(doc, op, refuse) {
	const track = own(doc.tracks, op.prop) ? doc.tracks[op.prop] : [], name = op.prop.slice(0, 100); if (!track.length) refuse(op.prop === "Weapon.hand" ? "the weapon's hand changes at once: its keys have no ease" : `${name} has no keys`);
	if (rule(op.prop)?.hold) refuse(`${name} changes at once: its keys have no ease`);
	// a key can lie between two frames, and a time given in frames of the comp may be a little off
	const near = .5 / doc.comp.fps, i = op.t === undefined ? -1 : track.reduce((m, k, n) => Math.abs(k.t - op.t) < Math.abs(track[m].t - op.t) ? n : m, 0); if (op.t !== undefined && Math.abs(track[i].t - op.t) > near + EPS) refuse(`${name} has no key at t ${op.t}`);
	return { ...doc, tracks: { ...doc.tracks, [op.prop]: setKind(track, i < 0 ? track.map((_, n) => n) : [i], op.kind) } };
}
const text = (doc, op) => JSON.stringify(own(doc.tracks, op.prop) ? doc.tracks[op.prop] : null);
/** For the description of the tools. */
const HELP = " Keys go smoothly by themselves with {op:\"keyEase\",prop,t?,kind:\"auto\"} (without t every key of the row; kind is linear, bezier, continuous, auto or hold): an Auto Bezier key, auto:true when read, follows the keys before and after it, also when they are changed later; giving it in, out or continuous makes it an ordinary one.";
module.exports = { check, apply, text, HELP };
