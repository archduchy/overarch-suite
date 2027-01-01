"use strict";
// Claude's ops "camera" and "removeCamera" (1.6.0, docs/190-camera.md): the camera of an animation (shared/camera.mjs). A scene has its camera among its layers: addLayer, removeLayer, twoNode.
const cam = require("../shared/camera.mjs"), THREE = ["position", "poi", "orientation", "rotation"], FIELDS = ["op", ...THREE, "fov", "twoNode"], ids = (k) => k === "fov" ? [`${cam.ID}.zoom`] : ["x", "y", "z"].map((c) => `${cam.ID}.${k}.${c}`);

function check(raw, { refuse, only, finite, scene }) {
	const name = raw.op, o = only(raw, name, name === "camera" ? FIELDS : ["op"]), op = { op: name };
	if (scene) refuse(`${name} is for an animation: a scene has its camera as a layer (addLayer with kind "camera", removeLayer, twoNode), and a 2D project has none`);
	for (const k of THREE) if (o[k] !== undefined) { if (!Array.isArray(o[k]) || o[k].length !== 3) refuse(`${k} must be [x, y, z]`); op[k] = o[k].map((v) => finite(v, k)); }
	if (o.fov !== undefined) { op.fov = finite(o.fov, "fov"); if (op.fov < cam.FOV[0] || op.fov > cam.FOV[1]) refuse(`fov must be from ${cam.FOV[0]} to ${cam.FOV[1]} degrees`); }
	if (o.twoNode !== undefined) { if (typeof o.twoNode !== "boolean") refuse("twoNode must be true or false"); op.twoNode = o.twoNode; }
	return op;
}
function apply(doc, op, refuse) {
	if (op.op === "removeCamera") return cam.has(doc) ? cam.taken(doc) : refuse("this animation has no camera");
	let d = cam.added(doc); const statics = { ...d.statics };
	for (const k of [...THREE, "fov"]) if (op[k] !== undefined) {
		const keyed = ids(k).find((id) => d.tracks[id]?.length); if (keyed) refuse(`${keyed} has keys: use key on it`);
		ids(k).forEach((id, i) => { statics[id] = (k === "fov" ? op.fov : op[k][i]) + 0; });
	}
	d = { ...d, statics }; return op.twoNode === undefined || op.twoNode === d.camera.twoNode ? d : { ...d, camera: { ...d.camera, twoNode: op.twoNode } };
}
const text = (doc) => JSON.stringify([doc.camera ?? null, cam.IDS.map((id) => [doc.tracks[id] ?? null, doc.statics[id] ?? null])]);
/** For read_animation's summary. */
const summary = (doc) => cam.has(doc) ? { camera: { ...doc.camera, moves: cam.moves(doc), props: "cam.<position|poi|orientation|rotation>.<x|y|z> in studs and degrees, cam.zoom is the field of view in degrees" } } : {};
const HELP = "An animation can have a camera of its own, for its video and pictures (Roblox animations never take it along): {op:\"camera\",position?,poi?,orientation?,rotation?,fov?,twoNode?} makes it, or changes it where it has no keys; position and poi (the point it looks at) are [x,y,z] in studs, orientation and rotation [x,y,z] in degrees, fov 1 to 120, first 40; twoNode true (first) looks at poi, false turns by orientation and rotation alone | {op:\"removeCamera\"} takes it and its keys away. Its movement: the op key with the props cam.<position|poi|orientation|rotation>.<x|y|z> and cam.zoom (the field of view), as in a scene. Look at it with render_frames, view camera.";
module.exports = { check, apply, text, summary, HELP };
