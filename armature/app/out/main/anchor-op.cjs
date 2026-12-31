"use strict";
// Claude's op "anchor": the point a model, an object, a null or a 2D layer turns and scales around, moved without moving the thing (shared/anchor.mjs; in 2D anchorMoved of flat.mjs).
const { MOST, anchorOf, canAnchor, moved, scaled } = require("../shared/anchor.mjs"), { spotOf } = require("../shared/anchor-spots.mjs"), { anchorMoved, isFlat, startOf } = require("../shared/flat.mjs");
const WORDS = ["center", "bottom", "reset"], AXES = ["x", "y"], FIELDS = ["op", "layer", "to", "keep", "t"];

/** Checks the shape of the op. Whether the layer is there and has an anchor is seen when it runs. */
function check(raw, { refuse, only, finite, scene }) {
	const o = only(raw, "anchor", FIELDS); if (!scene) refuse("anchor works in a scene or a 2D project: the parts of a character turn round their joints");
	if (typeof o.layer !== "string" || !o.layer || o.layer.length > 200) refuse("layer must be the id of a model, an object, a null or a 2D layer, such as \"m1\", \"o2\" or \"p1\"");
	const op = { op: "anchor", layer: o.layer };
	if (typeof o.to === "string" ? !WORDS.includes(o.to) : !Array.isArray(o.to) || o.to.length < 2 || o.to.length > 3) refuse("to must be [x, y, z] (2D: [x, y]), \"center\", \"bottom\" or \"reset\"");
	op.to = typeof o.to === "string" ? o.to : o.to.map((v, i) => { finite(v, `to[${i}]`); if (Math.abs(v) > MOST) refuse(`to[${i}] must be from -${MOST} to ${MOST}`); return v + 0; });
	if (o.keep !== undefined) { if (typeof o.keep !== "boolean") refuse("keep must be true or false"); op.keep = o.keep; }
	if (o.t !== undefined) { op.t = finite(o.t, "t"); if (op.t < 0) refuse("t must be 0 or later"); }
	return op;
}
function apply(doc, op, refuse) {
	const l = doc.layers.find((x) => x.id === op.layer), how = { keep: op.keep === true, t: op.t ?? 0 }; if (!l) refuse(`there is no layer ${JSON.stringify(op.layer)}`);
	if (isFlat(doc)) {
		let to = op.to; if (Array.isArray(to) && to.length !== 2) refuse("in a 2D project to has two numbers, [x, y]");
		if (to === "reset") { const s = startOf(doc, l); to = AXES.map((c) => s[`${l.id}.anchor.${c}`] ?? 0); }
		else if (typeof to === "string") { if (l.kind === "drawing") refuse(`${to} works on pictures only: for a drawing give [x, y] in its own pixels, or "reset"`); to = to === "bottom" ? [0, l.h / 2] : [0, 0]; }
		return anchorMoved(doc, l.id, how.t, to, undefined, how).doc;
	}
	if (!canAnchor(l)) refuse(`${l.name} has no anchor point: only models, objects (no lights) and nulls have one`);
	if (Array.isArray(op.to) && op.to.length !== 3) refuse("in a scene to has three numbers, [x, y, z]");
	if (l.kind === "model" && typeof op.to === "string") require("./studio.cjs").forClaude.know(l.asset); // its box is known once it was read
	const to = typeof op.to === "string" ? spotOf(l, op.to) : op.to; if (!to) refuse(`the size of ${l.name} isn't known here: give [x, y, z], or "reset"`);
	return moved(doc, l.id, to, how).doc;
}
/** What the op can change, as text, to tell whether it did. */
const text = (doc, op) => { const own = `${op.layer}.`, mine = (o) => Object.entries(o).filter(([id]) => id.startsWith(own) && /\.(position|anchor)\./.test(id)); return JSON.stringify([doc.layers.find((l) => l.id === op.layer)?.anchor ?? null, mine(doc.statics), mine(doc.tracks)]); };
/** For read_animation: where the anchors are, nothing where all are at the zero point. (2D layers have theirs among their props.) */
function summary(doc) {
	const list = doc.stage || !doc.layers ? [] : doc.layers.filter((l) => l.anchor !== undefined);
	return list.length ? { anchors: Object.fromEntries(list.map((l) => [l.id, anchorOf(l)])), anchorUnits: "each in the thing's own measure from its zero point, before its scale; <layer>.position is where the anchor lies" } : {};
}
/** For sample_pose: where the anchors lie in the world at t, beside `nulls`, which gives the zero points. */
function sample(doc, nulls, t) {
	const out = {}; for (const l of doc.layers) { const cf = nulls[l.id]; if (l.anchor === undefined || !cf) continue; const a = scaled(doc, l, t); out[l.id] = cf.p.map((v, i) => v + cf.r[i * 3] * a[0] + cf.r[i * 3 + 1] * a[1] + cf.r[i * 3 + 2] * a[2]); }
	return Object.keys(out).length ? { anchors: out } : {};
}
module.exports = { check, apply, text, summary, sample };
