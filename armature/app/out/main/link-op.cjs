"use strict";
// Claude's op "link": the torso linked to or unlinked from the rest of the body or from one part (shared/links.mjs), as the switch in the timeline does it.
const links = require("../shared/links.mjs"), FIELDS = ["op", "layer", "on", "t", "after", "own"], own = (o, k) => o !== undefined && Object.hasOwn(o, k);

function check(raw, { refuse, only, finite, scene }) {
	if (scene) refuse("link is for an animation of a character, not for a scene or a 2D project");
	const o = only(raw, "link", FIELDS), op = { op: "link" }; if (typeof o.layer !== "string" || !links.ROWS.includes(o.layer)) refuse(`layer must be one of ${links.ROWS.join(", ")}: Root is the switch for all parts at once`); op.layer = o.layer;
	for (const k of ["on", "own"]) if (o[k] !== undefined) { if (typeof o[k] !== "boolean") refuse(`${k} must be true or false`); op[k] = o[k]; }
	if (op.own !== undefined && op.layer === "Root") refuse("own is for a part: the torso has the switch that all follow");
	if (o.t !== undefined) { op.t = finite(o.t, "t"); if (op.t < 0) refuse("t must not be negative"); if (op.on === undefined) refuse("t needs on: true (linked from then on) or false (unlinked from then on)"); }
	if (o.after !== undefined) { if (!Number.isInteger(o.after) || o.after < 0 || o.after > links.MOST) refuse(`after must be a whole number of frames from 0 to ${links.MOST}: 0 leaves a part where it is when it is linked again`); op.after = o.after; }
	if (op.on === undefined && op.after === undefined && op.own === undefined) refuse("link needs on, after or own"); if (op.own === false && (op.on !== undefined || op.after !== undefined)) refuse("own: false takes the part's own switch away, so nothing else can be set with it"); return op;
}
function apply(doc, op, refuse) {
	const { fps, length } = doc.comp, row = [op.layer]; if (op.own === false) { if (!own(doc.links, op.layer)) refuse(`${op.layer} has no switch of its own`); return links.remove(doc, row); }
	if (op.own) doc = links.add(doc, op.layer);
	if (op.on !== undefined) { if (op.t === undefined) doc = links.whole(doc, row, 0, op.on); else { const t = Math.round(op.t * fps) / fps; if (t > length + 1e-6) refuse(`t ${op.t} is past the end (${length} s)`); doc = links.hold(doc, row, t, op.on); } }
	if (op.after !== undefined) { if (!own(doc.links, op.layer)) { if (op.on === undefined) refuse(`${op.layer} has no switch: unlink it first`); } else doc = links.setAfter(doc, row, op.after); }
	return doc;
}
const text = (doc, op) => JSON.stringify([doc.links?.[op.layer] ?? null, doc.tracks[`${op.layer}.linked`] ?? null, doc.statics[`${op.layer}.linked`] ?? null]);
const summary = (doc) => {
	if (doc.links === undefined) return {}; const gap = links.loopGap(doc);
	return { links: doc.links, linksNote: "a part whose row <layer>.linked is 0 stays where it is while the torso moves; a part without a row follows Root.linked; after: frames of the way back to the joint once it is 1 again, 0: it keeps its shift", ...gap.length ? { loopJumps: links.gapText(gap) } : {} };
};
/** For sample_pose: the parts that are not on their joints. */
function sampled(doc, t) {
	if (doc.links === undefined) return {}; const out = {}; for (const row of Object.keys(links.PARTS)) { const linked = links.linkedAt(doc, row, t), off = links.offAt(doc, row, t); if (!linked || off.studs > 1e-6 || off.turn > 1e-4) out[row] = { linked, offJoint: { studs: Number(off.studs.toFixed(4)), degrees: Number(off.turn.toFixed(3)) } }; }
	return Object.keys(out).length ? { apart: out } : {};
}
module.exports = { check, apply, text, summary, sampled };
