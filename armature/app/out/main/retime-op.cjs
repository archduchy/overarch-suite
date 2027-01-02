"use strict";
// Claude's ops for keys in time, the same calculations as the owner's commands (renderer/studio/retime.js): insertFrames, removeFrames, reverseKeys, closeLoop, mirrorLater.
// shared/retime.mjs works them out and refuses in words. Keys are named by rows (`props`), all of a row's keys or those between `from` and `to`.
const retime = require("../shared/retime.mjs"), links = require("../shared/links.mjs");
const FIELDS = { insertFrames: ["op", "t", "n"], removeFrames: ["op", "t", "n"], reverseKeys: ["op", "props", "from", "to"], closeLoop: ["op"], mirrorLater: ["op", "props", "from", "to", "by", "replace"] };
const OWN = new Set(Object.keys(FIELDS)), HAND = "Weapon.hand";
/** As `isAngle` in the window's bundle has it: these channels are in degrees. */
const isAngle = (id) => /\.(rotation|orientation)(\.|$)/.test(id) || /\.facing$/.test(id);

function check(raw, scene, { refuse, only, finite, prop }) {
	const o = only(raw, raw.op, FIELDS[raw.op]), op = { op: raw.op }, whole = (x, name, least) => Number.isInteger(x) && x >= least ? x : refuse(`${name} must be a whole number of frames, ${least} or more`);
	if ("n" in o || "t" in o || FIELDS[raw.op].includes("n")) { op.t = finite(o.t, "t"); op.n = o.n === undefined ? 1 : whole(o.n, "n", 1); if (op.t < 0) refuse("t must not be negative"); }
	if (FIELDS[raw.op].includes("props")) {
		if (!Array.isArray(o.props) || !o.props.length || o.props.length > 2000) refuse("props must be a list of prop ids: the rows whose keys are meant"); op.props = [...new Set(o.props.map((p) => !scene && p === HAND ? p : prop(p, scene)))];
		op.from = o.from === undefined ? -Infinity : finite(o.from, "from"); op.to = o.to === undefined ? Infinity : finite(o.to, "to"); if (op.from > op.to) refuse("from must not be later than to");
	}
	if (o.by !== undefined) op.by = whole(o.by, "by", 0);
	if (o.replace !== undefined) { if (typeof o.replace !== "boolean") refuse("replace must be true or false"); op.replace = o.replace; }
	return op;
}
/** The doc after the op, the same one when nothing changed. `app`: refuse, and `lasts(layer)`, how long a precomp is. */
function apply(doc, op, app, notes) {
	const { fps, length } = doc.comp, helpers = { angle: isAngle, lasts: app.lasts, shape: true }, done = (r) => r.refuse ? app.refuse(r.refuse.replaceAll("the playhead", "t")) : r.doc;
	if (op.n) { const t = Math.round(op.t * fps) / fps; if (t > length + 1e-6) app.refuse(`t ${op.t} is past the end (${length} s)`); return done((op.op === "insertFrames" ? retime.insertFrames : retime.removeFrames)(doc, t, op.n, helpers)); }
	if (op.op === "closeLoop") { const r = retime.closeLoop(doc, helpers), next = done(r); if (r.shakes) notes.push(`closeLoop: ${retime.many(r.shakes, "shake")} made to loop, which changes the movement a little`); const gap = links.loopGap(next); if (gap.length) notes.push(`closeLoop: ${links.gapText(gap)}`); if (r.on) notes.push("closeLoop: Loop is on now, as in the Composition Settings"); return next; }
	const refs = op.props.flatMap((id) => (id === HAND ? doc.handTrack : doc.tracks[id] ?? []).filter((k) => k.t >= op.from - 1e-6 && k.t <= op.to + 1e-6).map((k) => ({ id, t: k.t }))); if (!refs.length) app.refuse("there are no keys in those rows at those times");
	if (op.op === "reverseKeys") return done(retime.reverseKeys(doc, refs, helpers));
	const { half, frames, odd } = retime.cycleOf(doc), r = retime.mirrorLater(doc, refs, { by: op.by ?? half, replace: op.replace ?? true, angle: isAngle }), next = done(r);
	if (odd && op.by === undefined) notes.push(`mirrorLater: the work area has ${frames} frames, so half of it was rounded to ${half}`);
	if (r.middle) notes.push(`mirrorLater: ${retime.many(r.middle, "key")} left out: only arms and legs have another side`);
	if (r.outside) notes.push(`mirrorLater: ${retime.many(r.outside, "key")} outside the work area left out`);
	if (r.open) notes.push(`mirrorLater: ${retime.many(r.open, "row")} not ending as begun, so the way back lies in the middle now; closeLoop first avoids that`);
	if (r.shakes) notes.push(`mirrorLater: ${retime.many(r.shakes, "shake")} went along to the other side`);
	if (r.loops) notes.push(`mirrorLater: ${retime.many(r.loops, "shake")} there made to loop, as the strength runs over the end of the work area`);
	return next;
}
module.exports = { OWN, check, apply };
