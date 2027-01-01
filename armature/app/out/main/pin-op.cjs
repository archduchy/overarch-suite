"use strict";
// Claude's op "pin": the end of an R6 arm or leg, or of a chain of a model's bones, stays on a place in the world from one time to another (docs/140-contract.md, 5). It works out every frame as the op "pull" does and writes as few
// ordinary keys as hold the end there; the file knows nothing of it. An R6 limb is one stiff piece, so only the body can bring its end exactly to a place: `by` says who moves.
const two = require("./pull-op.cjs"), pull = require("../shared/pull.mjs"), { sub, len } = pull.math;
const BY = ["limb", "body", "both"], NEAR = .02, MOST = 600, ONE = 60, BODY = ["Body.Side", "Body.Lift", "Body.Forward"], SAME = 1e-6;

/** Checks the shape of the op. */
function check(raw, scene, { refuse, only, finite }) {
	const o = only(raw, "pin", ["op", "layer", "from", "to", "at", "by", "bones"]), from = finite(o.from, "from"), to = finite(o.to, "to"); if (!(from >= 0 && to > from)) refuse("from and to are times in seconds, from before to");
	const by = o.by ?? "limb"; if (!BY.includes(by)) refuse(`by must be one of ${BY.join(", ")}: who moves so that the end stays`); if (scene && by !== "limb") refuse("by is for an R6 arm or leg; the bones of a model bend, the model stays");
	const same = two.check({ op: "pull", layer: o.layer, t: from, to: o.at ?? [0, 0, 0], ...o.bones === undefined ? {} : { bones: o.bones } }, scene, { refuse, only, finite });
	return { op: "pin", layer: same.layer, from, to, by, ...o.at === undefined ? {} : { at: same.to }, ...same.bones ? { bones: same.bones } : {} };
}
/** Where the end is at a time, in the world. */
function endOf(doc, op, t, app) {
	if (!app.isScene(doc)) return two.at(app.poseToWorld(app.poseAt(doc, t))[two.LIMBS[op.layer]], [0, -1, 0]);
	const { got, space } = two.limbAt(doc, op, t, app); return space.out(got.reached ? got.reached(got.bones.map(() => [1, 0, 0, 0])) : got.pts[got.pts.length - 1]);
}
/** `app` as for the pull. Gives the doc with the keys, and says in `notes` how many there are and how near the end stays. */
function apply(doc, op, app, notes) {
	const { fps, length } = doc.comp, scene = app.isScene(doc); if (op.to > length + SAME) app.refuse(`to is ${op.to}, but it ends at ${length} seconds`);
	// on frames, where its keys come to lie
	const from = Math.round(op.from * fps) / fps, end = Math.round(op.to * fps), to = (end / fps > length + SAME ? end - 1 : end) / fps; if (to - from < SAME) app.refuse("from and to are the same frame"); op = { ...op, from, to };
	const inside = []; for (let n = Math.ceil(op.from * fps - 1e-4); n <= op.to * fps + 1e-4; n++) inside.push(n / fps);
	const times = [op.from, ...inside.filter((t) => t > op.from + 1e-4 && t < op.to - 1e-4), op.to]; if (times.length > MOST) app.refuse(`a pin holds at most ${MOST} frames: make two of it`);
	two.spend(notes, 4 * ONE * times.length, app); const at = op.at ?? endOf(doc, op, op.from, app), limb = op.by !== "body", body = op.by !== "limb";
	// every frame as it should be, worked out from the movement as it was
	let near = null, bent = []; const want = times.map((t) => {
		const keys = {}; let now = doc;
		if (limb) { const turned = scene ? two.chain(doc, { ...op, to: at }, t, app, notes, { near }) : two.limb(doc, { ...op, to: at }, t, app, near); near = turned; bent = Object.keys(turned); for (const [row, angles] of Object.entries(turned)) two.channels(row, scene).forEach((id, k) => { keys[id] = angles[k] === 0 ? 0 : angles[k]; }); now = app.keys(doc, Object.entries(keys).map(([id, v]) => [id, t, v])); }
		if (body) { const pose = app.poseAt(now, t), d = sub(at, endOf(now, op, t, app)), r = pose.hangs?.Root?.r, m = r ? [0, 1, 2].map((i) => d[0] * r[i] + d[1] * r[i + 3] + d[2] * r[i + 6]) : d; keys[BODY[0]] = pose.body.Side + m[0]; keys[BODY[1]] = pose.body.Lift + m[1]; keys[BODY[2]] = pose.body.Forward - m[2]; now = app.keys(now, BODY.map((id) => [id, t, keys[id]])); }
		return { t, keys, end: endOf(now, op, t, app) };
	});
	const ids = Object.keys(want[0].keys), between = (t) => t > op.from + SAME && t < op.to - SAME, tracks = { ...doc.tracks }; for (const id of ids) if (tracks[id]?.some((k) => between(k.t))) tracks[id] = tracks[id].filter((k) => !between(k.t));
	/** Straight between the keys of the pin: an ease there would carry the end away. */
	const straight = (d) => { const t = { ...d.tracks }; for (const id of ids) t[id] = t[id].map((k) => { const out = k.t > op.from - SAME && k.t < op.to - SAME, into = k.t > op.from + SAME && k.t < op.to + SAME; return out && k.outInterp !== "linear" || into && k.inInterp !== "linear" ? { ...k, ...out ? { outInterp: "linear" } : {}, ...into ? { inInterp: "linear" } : {} } : k; }); return { ...d, tracks: t }; };
	const set = (d, list) => straight(app.keys(d, list.flatMap((i) => ids.map((id) => [id, want[i].t, want[i].keys[id]])))); let on = [0, times.length - 1], cur = set({ ...doc, tracks }, on), off = 0;
	for (;;) {
		two.spend(notes, ONE * times.length, app); const more = []; off = 0;
		for (let g = 1; g < on.length; g++) { let worst = 0, i = -1; for (let n = on[g - 1] + 1; n < on[g]; n++) { const e = len(sub(endOf(cur, op, times[n], app), want[n].end)); if (e > worst) { worst = e; i = n; } } if (worst > NEAR) more.push(i); else off = Math.max(off, worst); }
		if (!more.length) break; cur = set(cur, more); on = [...on, ...more].sort((a, b) => a - b);
	}
	const say = (v) => Number(v.toFixed(3)) + 0, ends = times.map((t) => sub(endOf(cur, op, t, app), at)), miss = Math.max(...want.map((w) => len(sub(w.end, at)))), n = ends.reduce((m, d, i) => len(d) > len(ends[m]) ? i : m, 0), away = ends[n].map(say),
		// where it is when it is furthest: too high and under the ground want other repairs than beside it
		side = `; furthest at ${say(times[n])} s, there it is ${[away[1] ? `${Math.abs(away[1])} too ${away[1] > 0 ? "high" : "low"}` : "", away[0] ? `${Math.abs(away[0])} too far to ${away[0] > 0 ? "+x" : "-x"}` : "", away[2] ? `${Math.abs(away[2])} too far to ${away[2] > 0 ? "+z" : "-z"}` : ""].filter(Boolean).join(", ")} (from the place to the end: [${away.join(", ")}])`, who = scene ? bent.join(", ") : [limb ? op.layer : "", body ? "the body" : ""].filter(Boolean).join(" and ");
	notes.push(`pin: ${who} got keys at ${on.length} of ${times.length} frames; ${miss > NEAR ? `the end of ${op.layer} stays up to ${say(miss + off)} studs away from there${scene ? ": it can't reach it" : limb && !body ? ": an R6 limb only turns; with by \"both\" the body moves along and the end is exactly there" : ""}${side}` : `the end stays within ${say(Math.max(off, miss))} studs`}`);
	// a row that had no key holds its first and last one before and after the pin as well
	const moved = (t) => scene ? len(sub(endOf(cur, op, t, app), endOf(doc, op, t, app))) > NEAR : Object.entries(app.poseToWorld(app.poseAt(cur, t))).some(([part, now], i, all, was = app.poseToWorld(app.poseAt(doc, t))[part]) => len(sub(now.p, was.p)) > NEAR || now.r.some((v, k) => Math.abs(v - was.r[k]) > NEAR));
	const beside = [[0, op.from > SAME, "before"], [length, op.to < length - SAME, "after"]].filter(([t, is]) => is && moved(t)).map((x) => x[2]); if (beside.length) notes.push(`pin: the pose ${beside.join(" and ")} it changed too, because a key holds until the next one; to keep the old pose there, set keys of it just outside the pin`);
	return cur;
}
module.exports = { check, apply, endOf, MOST };
