"use strict";
// Claude's tool check_movement: samples an animation or a scene at every frame and lets shared/checks.mjs look at it (docs/140-contract.md, 4). Reads only.
const MOST = 3600;
/** doc, kind: as readAnimOrScene gives them. a: what Claude asked. at: { poseAt, poseToWorld, holdsOf, sceneAt, HOLDS, anims, bones }. */
async function look(doc, kind, a, stop, at) {
	const { examine, CHECKS, LIMITS } = await import("../shared/checks.mjs"), { fps, length, loop } = doc.comp, end = Math.round(length * fps), first = Math.round((a.from ?? 0) * fps), last = Math.round((a.to ?? length) * fps);
	if (doc.stage) stop("check_movement looks at characters and scenes; a 2D project has no ground, joints or balance");
	if (first < 0 || last > end || last - first < 1) stop(`from and to are seconds from 0 to ${length}, at least a frame apart`); if (last - first > MOST) stop(`at most ${MOST} frames at once: give from and to`);
	for (const [k, v] of Object.entries(a.limits ?? {})) { if (!Object.hasOwn(LIMITS, k)) stop(`limits: there is no "${k}"; there are ${Object.keys(LIMITS).join(", ")}`); if (!(Number.isFinite(v) && v >= 0 && v <= 180)) stop(`limits.${k} is an angle from 0 to 180`); }
	const count = last - first + 1, time = (n) => Math.min(length, (first + n) / fps), o = { step: 1 / fps, fps, from: first / fps, loop: !!loop && first === 0 && last === end, limits: a.limits ?? {}, only: a.only ?? CHECKS, stillFor: a.stillFor ?? 1 }, head = { fps, from: first / fps, to: last / fps, frames: count, loop: o.loop };
	if (kind !== "scene") {
		if (a.feet) stop("feet is for scenes: an R6 character has its own"); const holds = at.holdsOf(doc.weapon);
		return { ...head, ...examine(Array.from({ length: count }, (_, n) => at.poseToWorld(at.poseAt(doc, time(n)), holds)), { ...o, body: true, speed: a.speed ?? 0 }) };
	}
	if (a.speed) stop("speed is for an animation that walks on the spot; in a scene the character moves by itself");
	const frames = Array.from({ length: count }, (_, n) => at.sceneAt(doc, at.anims, time(n), at.HOLDS)), models = doc.layers.some((l) => l.kind === "model"), things = frames.map((f) => ({ ...f.nulls, ...models ? at.bones(doc, f) : {} })), names = Object.fromEntries(doc.layers.map((l) => [l.id, `${l.name} (${l.id})`])), known = Object.keys(things[0]);
	for (const f of a.feet ?? []) if (!known.includes(f)) stop(`feet: there is no "${f}"; there are ${known.slice(0, 40).join(", ") || "no layers or bones"}`);
	const bodies = [], skipped = []; for (const l of doc.layers) if (l.kind === "precomp") { if (frames.every((f) => f.precomps[l.id]?.parts)) bodies.push({ layer: l.id, name: l.name, ...examine(frames.map((f) => f.precomps[l.id].parts), { ...o, body: true }) }); else skipped.push(`${l.name} (${l.id}): its animation is missing`); }
	// a box that lies there is no fault: standing still is only looked for when it was asked
	return { ...head, characters: bodies, ...known.length ? { things: examine(things, { ...o, names, feet: a.feet ?? null, only: a.only ?? CHECKS.filter((c) => c !== "still") }) } : {}, ...skipped.length ? { skipped } : {} };
}
function checkTool({ tool, ok, stop, deps, pathSchema, read, precomps, z, at }) {
	const { string, number, array, record, choice } = z;
	tool("check_movement", "Looks at a movement with numbers, at every frame, without a picture: feet that slide while they stand (slide), parts under the ground, y 0 (ground), parts through each other (through), joints turned further than a person's (joints), a loop whose end doesn't meet its start or has a kink (loop), a jump between two frames (jumps), weight outside of what the body stands on (balance), a part that stands still while the rest moves (still). Gives findings {check,what,from,to,at,frame,worst,say}: hints, look at those frames with render_frames before changing anything; a kick may well leave the balance. numbers.fastest: per part the highest speed [studs/s, °/s]. from/to in seconds; only: some of the checks; speed: how fast (studs/s) the character walks in the game while the animation walks on the spot (16 is Roblox's usual); limits: other angles for armBack, armIn, legForward, legBack, legOut, legIn, headTurn, headTilt; stillFor: seconds. In a scene every character is looked at by itself, and layers and bones of models for loop and jumps; feet: the rows (o1, m1_b4) that stand on the ground.", {
		path: pathSchema, from: number().optional(), to: number().optional(), only: array(choice(["slide", "ground", "through", "joints", "loop", "jumps", "balance", "still"])).min(1).optional(), speed: number().min(0).max(200).optional(), limits: record(string(), number()).optional(), stillFor: number().min(.1).max(60).optional(), feet: array(string()).min(1).max(20).optional()
	}, async (a) => {
		const root = deps.root(), f = read(root, a.path); let anims = null, notes = []; if (f.kind === "scene" && !f.doc.stage) { const pre = await precomps(deps, root, f.doc); anims = pre.anims; notes = [...pre.warnings, ...at.load(f.doc), ...pre.unsaved.length ? [`open with unsaved changes in the app (read from disk): ${pre.unsaved.join(", ")}`] : []]; }
		return ok({ ...await look(f.doc, f.kind, a, stop, { ...at, anims }), ...notes.length ? { warnings: notes } : {} }, "ask for a shorter time or fewer checks");
	});
}
module.exports = { checkTool, look, MOST };
