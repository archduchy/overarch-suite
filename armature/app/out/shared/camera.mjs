// The camera of a plain animation (1.6.0, docs/190-camera.md): the field `doc.camera`, { name, twoNode }, and its rows "cam.…", which are ordinary rows: keys, graph and undo know
// nothing of it; Auto Key waits for its first key, as it does for a scene's. It is the very camera a scene has. So that there is one camera in the app and not two, every sum goes through a scene that holds nothing but this camera: sceneOf() makes it,
// back() takes what was changed in it home. One part of shared/base.mjs (docs/120-contract.md), for both sides.

export const ID = "cam", NAME = "Camera";
const XYZ = ["x", "y", "z"], three = (id, label) => Object.freeze({ id, label, channels: XYZ });
/** The same rows as a scene's camera (sceneLayerDef in the bundles). */
const PROPS = Object.freeze([three("poi", "Point of Interest"), three("position", "Position"), three("orientation", "Orientation"), three("rotation", "Rotation"), Object.freeze({ id: "zoom", label: "Field of View", channels: [] })]);
export const IDS = Object.freeze(PROPS.flatMap((p) => p.channels.length ? p.channels.map((c) => `${ID}.${p.id}.${c}`) : [`${ID}.${p.id}`]));
const KNOWN = new Set(IDS);
/** What a value is while nothing says otherwise: a scene's new camera stands there too. */
const REST = { "cam.poi.y": 3, "cam.position.y": 4, "cam.position.z": -12, "cam.zoom": 40 };
/** The widest and narrowest picture, in degrees from its lower to its upper edge, as the bundles' clampFov has it. */
export const FOV = Object.freeze([1, 120]);
export const isId = (id) => KNOWN.has(id);
/** Whether this row is the camera of an animation. In a scene a row of that name is a layer like any other. */
export const isCamera = (doc, row) => row === ID && doc.kind !== "scene" && doc.camera !== undefined;
export const has = (doc) => doc.kind !== "scene" && doc.camera !== undefined;

const scenes = new WeakMap();
/** The animation's camera as a scene with one layer; null without a camera. Kept as long as the document. */
export function sceneOf(doc) {
	if (!has(doc)) return null;
	let s = scenes.get(doc); if (!s) scenes.set(doc, s = { kind: "scene", meta: doc.meta, comp: doc.comp, layers: [{ id: ID, name: doc.camera.name, parent: null, kind: "camera", twoNode: doc.camera.twoNode }], tracks: doc.tracks, statics: doc.statics, markers: [] });
	return s;
}
/** The animation with what was changed in its scene. The same document when nothing was. */
export function back(doc, scene) {
	const was = sceneOf(doc); if (scene === was) return doc; const [l] = scene.layers, camera = l.twoNode === doc.camera.twoNode && l.name === doc.camera.name ? doc.camera : { name: l.name, twoNode: l.twoNode };
	return camera === doc.camera && scene.tracks === doc.tracks && scene.statics === doc.statics ? doc : { ...doc, camera, tracks: scene.tracks, statics: scene.statics };
}
/** An animation with a camera that stands as `state` has it ({ poi, position, orientation, rotation, zoom }). The same document when it has one. */
export function added(doc, state) {
	if (doc.kind === "scene" || has(doc)) return doc; const statics = { ...doc.statics };
	for (const p of PROPS) if (p.channels.length) p.channels.forEach((c, i) => { statics[`${ID}.${p.id}.${c}`] = state ? state[p.id][i] + 0 : REST[`${ID}.${p.id}.${c}`] ?? 0; }); else statics[`${ID}.${p.id}`] = state ? Math.min(FOV[1], Math.max(FOV[0], state.zoom)) : REST[`${ID}.${p.id}`];
	return { ...doc, camera: { name: NAME, twoNode: true }, statics };
}
const without = (o) => Object.fromEntries(Object.entries(o).filter(([id]) => !KNOWN.has(id)));
/** Without its camera and all its keys. */
export function taken(doc) { if (!has(doc)) return doc; const { camera, ...rest } = doc; return { ...rest, tracks: without(doc.tracks), statics: without(doc.statics) }; }
/** Whether the camera has a key anywhere. */
export const moves = (doc) => has(doc) && IDS.some((id) => doc.tracks[id]?.length > 0);

const made = new WeakMap(), short = (v) => (JSON.stringify(v) ?? "nothing").slice(0, 60);
/** @type {any} the part, see base.mjs */
export const camera = {
	name: "camera", field: "camera",
	/** A file with a camera always gets the number that older versions refuse, so that none of them loses it. */
	newer: () => true,
	defs(doc, list) {
		if (!has(doc)) return list; let d = made.get(doc.camera); if (!d) made.set(doc.camera, d = Object.freeze({ id: ID, label: doc.camera.name, props: PROPS })); return [...list, d];
	},
	has: (doc, id) => KNOWN.has(id) && has(doc),
	parse(raw, { scene, flat, old, fail }) {
		if (scene) fail("camera: only an animation has one; the camera of a scene is one of its layers"); if (flat) fail("camera: only an animation has one, a 2D project has none"); if (old) fail("camera: a file with this number can't have one");
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) fail("camera must be an object"); for (const k of Object.keys(raw)) if (k !== "name" && k !== "twoNode") fail(`unknown field camera.${k.slice(0, 60)}`);
		if (typeof raw.name !== "string" || raw.name.trim() === "" || raw.name.length > 100) fail(`camera.name must be text of 1 to 100 characters, not ${short(raw.name)}`); if (typeof raw.twoNode !== "boolean") fail("camera.twoNode must be true or false");
		return { name: raw.name, twoNode: raw.twoNode };
	},
	filled(field, tracks, statics) {
		const left = Object.keys(REST).filter((id) => !(id in statics) && !tracks[id]?.length); return left.length ? { ...statics, ...Object.fromEntries(left.map((id) => [id, REST[id]])) } : statics;
	},
	out: (c) => ({ name: c.name, twoNode: c.twoNode }),
	/** For the Roblox export: what stays here. */
	lost: (doc) => has(doc) ? ["The camera stays here: a Roblox animation only moves the character. To show the camera's move, export a video or pictures and choose Camera as the view."] : [],
	// for the bundles, which ask for them as base.part("camera")
	ID, IDS, REST, isCamera, sceneOf, back, added, taken, moves
};
