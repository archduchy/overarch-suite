"use strict";
// Claude's ops "shake" and "removeShake": random movement on top of a part's keyframes (shared/shake.mjs), as the Shake panel makes it. Every number is checked.
const shake = require("../shared/shake.mjs");
const { LIMITS, ampOf, freqOf } = shake, FIELDS = ["op", "layer", "on", "seed", "loop", "amp", "amplitude", "frequency", "position", "rotation"], within = (v, [a, b]) => v >= a && v <= b, AMP = ampOf("x");

/** Checks the shape of the op. Whether the part is there and can move that way is seen when it runs. */
function check(raw, { refuse, only, finite }) {
	const name = raw.op, o = only(raw, name, name === "shake" ? FIELDS : ["op", "layer"]), op = { op: name };
	if (typeof o.layer !== "string" || !o.layer || o.layer.length > 200) refuse("layer must be the part to shake, such as \"RightShoulder\", \"Root\", \"m1\", \"m1_b3\" or \"cam\"");
	op.layer = o.layer;
	for (const k of ["on", "loop"]) if (o[k] !== undefined) { if (typeof o[k] !== "boolean") refuse(`${k} must be true or false`); op[k] = o[k]; }
	if (o.seed !== undefined) { if (!Number.isSafeInteger(o.seed) || !within(o.seed, LIMITS.seed)) refuse(`seed must be a whole number from 0 to ${LIMITS.seed[1]}`); op.seed = o.seed; }
	if (o.amp !== undefined) {
		if (o.amplitude !== undefined) refuse("give amp or amplitude, not both: amplitude is the older name, in percent (amplitude 100 is amp 1)");
		const [a, b] = LIMITS.amplitude.map((v) => shake.toShown(AMP, v)), v = finite(o.amp, "amp"); if (!within(v, [a, b])) refuse(`amp must be from ${a} to ${b}`); op.amplitude = shake.toFile(AMP, v);
	}
	for (const k of ["amplitude", "frequency"]) if (o[k] !== undefined) { op[k] = finite(o[k], k); if (!within(op[k], LIMITS[k])) refuse(`${k} must be from ${LIMITS[k][0]} to ${LIMITS[k][1]}`); }
	for (const g of ["position", "rotation"]) if (o[g] !== undefined) {
		if (!Array.isArray(o[g]) || o[g].length !== 3) refuse(`${g} must be a list for X, Y and Z: each an amplitude, [amplitude, frequency], or null to leave it`);
		op[g] = o[g].map((p, i) => {
			if (p === null) return null; const at = `${g}[${i}]`, l = Array.isArray(p) ? p : [p]; if (l.length < 1 || l.length > 2) refuse(`${at} must be an amplitude, [amplitude, frequency] or null`);
			l.forEach((v, n) => { finite(v, at); const most = n ? LIMITS.times[1] : g === "rotation" ? LIMITS.rotation : LIMITS.pixels; if (!within(v, [0, most])) refuse(`${at}: the ${n ? "frequency" : "amplitude"} must be from 0 to ${most}`); }); return l;
		});
	}
	return op;
}
/** A value for one of the two properties of a shaken part: only where there is a shake, and within the limits. */
function value(doc, op, refuse) {
	if (!shake.has(doc, op.prop)) refuse(`${op.prop.slice(0, op.prop.lastIndexOf(".")).slice(0, 100)} has no shake: add one with the op shake first`);
	const percent = op.prop === ampOf(op.prop.slice(0, op.prop.lastIndexOf("."))), most = percent ? LIMITS.amplitude : LIMITS.frequency; // as in the file: these ops have always taken percent
	if (op.v !== undefined && !within(op.v, most)) refuse(`${op.prop} must be from ${most[0]} to ${most[1]}${percent ? ", in percent (100 is the normal strength)" : ""}`);
}
function apply(doc, op, refuse) {
	const row = shake.rowFor(doc, op.layer), flat = doc.stage !== undefined;
	if (op.op === "removeShake") { if (!shake.has(doc, ampOf(row))) refuse(`${op.layer} has no shake`); return shake.remove(doc, [row]); }
	if (!shake.shakable(doc, [row]).length) refuse(`there is no part ${JSON.stringify(op.layer)} that can be shaken`);
	const can = shake.partOf(doc, row); let d = shake.add(doc, [row]);
	d = shake.edit(d, [row], (was) => {
		const now = { ...was }; for (const k of ["on", "seed", "loop"]) if (op[k] !== undefined) now[k] = op[k];
		for (const g of ["position", "rotation"]) if (op[g]) now[g] = was[g].map((p, i) => {
			const v = op[g][i]; if (v === null) return p;
			if (v[0] !== 0 && can[g][i] === null) refuse(`${op.layer} can't ${g === "rotation" ? "turn" : "move"} along ${"XYZ"[i]}`);
			if (v[0] > shake.mostOf(flat, g)) refuse(`${g}[${i}]: the amplitude must be from 0 to ${shake.mostOf(flat, g)}`);
			return [v[0] + 0, (v[1] ?? p[1]) + 0];
		});
		return now;
	});
	for (const [k, id] of [["amplitude", ampOf(row)], ["frequency", freqOf(row)]]) if (op[k] !== undefined) { const { [id]: _, ...tracks } = d.tracks; d = { ...d, tracks, statics: { ...d.statics, [id]: op[k] } }; }
	return d;
}
/** What the op can change, as text, to tell whether it did. */
const text = (doc, op) => { const row = shake.rowFor(doc, op.layer); return JSON.stringify([shake.has(doc, ampOf(row)) ? doc.shakes[row] : null, ...[ampOf(row), freqOf(row)].flatMap((id) => [doc.tracks[id] ?? null, doc.statics[id] ?? null])]); };
/** For read_animation's summary: nothing when nothing is shaken. The strength under both names, each with its unit; one with keys is in the tracks. */
const summary = (doc) => doc.shakes === undefined ? {} : {
	shakes: Object.fromEntries(Object.entries(shake.out(doc.shakes)).map(([row, s]) => { const id = ampOf(row), v = doc.statics[id]; return [row, doc.tracks[id]?.length ? { ...s, amp: "has keyframes" } : { ...s, amp: shake.toShown(id, v ?? shake.FIRST.amplitude), amplitude: v ?? shake.FIRST.amplitude }]; })),
	shakeUnits: "amp is the strength as a plain number (1 is normal); amplitude, and the values of the props <layer>.shakeAmplitude, are the same strength in percent (100 is normal)"
};
module.exports = { check, value, apply, text, summary };
