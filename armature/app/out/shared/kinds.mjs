// The kinds of layer that live beside the bundles, for both sides: the window (renderer/studio) and the main process load this one file.
// A kind says: `fields` (what a layer of it may hold in a file), `parse` / `out` (reading and writing it), `defs(l)` (its timeline rows: its
// own first, then its parts), `owns(l, row)`, `defaults(l)` (values that are not 0 included), `records(l, row)` (whether Auto Key records
// that row), `can(l, row, prop)` (whether that row has this property), `parts(l)` / `hasPart(l, part)` / `partWorld(...)` / `partKnown(l)` (what
// of it another layer can hang from). The window adds what draws and poses it: `draw`, `clear`, `count`, `ready`, `gizmo`, `world`, `warning`,
// `pickAt`, `picked`, `overlay`, `ghosts` (studio/models.js, studio/objects.js). A picture (flat.mjs) also has `field`, `local`, `kept` and `place`.
import { LIMITS } from "./glb.mjs";
import { register as registerFlat } from "./flat.mjs";
import { register as registerShake } from "./shake.mjs";
import { lying, register as registerBase, use } from "./base.mjs";
import { PARTS } from "./parts.mjs";

const XYZ = ["x", "y", "z"];
const prop = (id, label) => ({ id, label, channels: XYZ });
/** The bundle's own helpers (cfMul, nullLocal, valueAt), given by register: each side has its own copy of them. */
let app = null;
const can = (k) => (l, row, p) => k.defs(l).find((d) => d.id === row)?.props.some((x) => x.id === p) === true;
/** A value the file does not have counts as `or` (valueAt says 0). */
export const valueOr = (doc, id, t, or) => id in doc.statics || doc.tracks[id]?.length ? app.valueAt(doc, id, t) : or;
/** A size of 0 would leave nothing to turn or click, so it is a hair more. */
export const sizeAt = (doc, l, t) => XYZ.map((c) => { const v = valueOr(doc, `${l.id}.scale.${c}`, t, 1); return Math.abs(v) < 1e-4 ? 1e-4 : v; });
/** Where a layer is, its size included. */
export function placeOf(doc, l, frame) { const at = frame.nulls[l.id], s = sizeAt(doc, l, frame.t); return { p: at.p, r: at.r.map((v, i) => v * s[i % 3]) }; }
/** A place without the sizes in it: the turn made of its first two directions (a mirrored one comes out right-handed). */
export function unsized(cf) {
	const r = cf.r, len = (a) => Math.hypot(...a), unit = (a) => { const n = len(a); return n > 1e-12 ? a.map((v) => v / n) : null; }, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const x = unit([r[0], r[3], r[6]]), y0 = [r[1], r[4], r[7]], y = x && unit(y0.map((v, i) => v - dot(x, y0) * x[i]));
	if (!x || !y) return { p: cf.p, r: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
	const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
	return { p: cf.p, r: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]] };
}

// --- where bones are: the rest places of a model, by its fingerprint. The page puts them here when a model is loaded, main when it reads one. ---
const rests = new Map();
/** 16 numbers column by column -> the app's { p, r } (r row by row; it may hold a size). */
export const cfOf = (m) => ({ p: [m[12], m[13], m[14]], r: [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]] });
export const setRest = (asset, model) => { rests.set(asset, { bones: model.bones, rest: model.rest.map(cfOf), fit: model.min && model.max ? fitScale(model) : 1, box: model.min && model.max ? [[...model.min], [...model.max]] : null }); };
export const dropRest = (asset) => { rests.delete(asset); };
/** The corners of the box round a model as it came, in its own measure; null while it is not known. */
export const boxOfModel = (l) => rests.get(l.asset)?.box ?? null;
export const hasRest = (asset) => rests.has(asset);
/** Whether a layer still is the model it names (a file changed by hand may not be). */
export const fits = (l, bones) => l.bones.length === bones.length && l.bones.every((b, i) => b.node === bones[i].node && (b.parent ?? -1) === bones[i].parent);
/** { bones, rest } of a layer's model, or null while it is not known (or no longer fits). */
export const restFor = (l) => { const r = rests.get(l.asset); return r && fits(l, r.bones) ? r : null; };
/** Where bone i hangs: its parent's place with its own rest place in it. Null while the model is not known. */
export function hangsAt(doc, l, frame, i) {
	const r = restFor(l);
	if (!r || !frame.nulls[l.id]) return null;
	const chain = []; for (let k = i; k >= 0; k = r.bones[k].parent) chain.push(k);
	let at = placeOf(doc, l, frame);
	for (let k = chain.length - 1; k >= 0; k--) { at = app.cfMul(at, r.rest[chain[k]]); if (k > 0) at = app.cfMul(at, app.nullLocal(doc, boneRow(l, chain[k]), frame.t)); }
	return at;
}
export function boneWorld(doc, l, frame, i) { const h = hangsAt(doc, l, frame, i); return h && app.cfMul(h, app.nullLocal(doc, boneRow(l, i), frame.t)); }
/** Every bone of a model at once: where each is, sizes included, or null. */
export function allBones(doc, l, frame) {
	const r = restFor(l);
	if (!r || !frame.nulls[l.id]) return null;
	const top = placeOf(doc, l, frame), out = [];
	r.bones.forEach((b, i) => out.push(app.cfMul(app.cfMul(b.parent < 0 ? top : out[b.parent], r.rest[i]), app.nullLocal(doc, boneRow(l, i), frame.t))));
	return out;
}

/** Where an object or a model is in what it hangs from: its own zero point, which its anchor moves away from its Position. */
const local = (doc, l, t) => lying(doc, l, t, app.nullLocal(doc, l.id, t));

const isId = (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);

/** An imported model: `asset` names its .glb in the assets folder (by its fingerprint), `bones` what can be posed. A bone's row is `<layer>_b<number>`. */
const rows = new WeakMap(), sets = new WeakMap();
export const boneRow = (l, i) => `${l.id}_b${i}`;
export const boneOf = (l, row) => { const m = row.startsWith(`${l.id}_b`) ? /^\d+$/.exec(row.slice(l.id.length + 2)) : null; return m && Number(m[0]) < l.bones.length && boneRow(l, Number(m[0])) === row ? Number(m[0]) : -1; };
const model = {
	fields: ["id", "kind", "name", "parent", "asset", "bones"],
	parse(base, o, at, fail) {
		if (base.id.length > 40) fail(`${at}.id is too long`);
		if (!isId(o.asset)) fail(`${at}.asset must be the fingerprint of a model file`);
		if (!Array.isArray(o.bones) || o.bones.length > LIMITS.bones) fail(`${at}.bones must be a list of at most ${LIMITS.bones} bones`);
		const bones = o.bones.map((b, i) => {
			const where = `${at}.bones[${i}]`;
			if (typeof b !== "object" || b === null || Array.isArray(b)) fail(`${where} must be an object`);
			for (const k of Object.keys(b)) if (!["name", "node", "parent"].includes(k)) fail(`${where} has an unknown field ${k}`);
			if (typeof b.name !== "string" || b.name.length > LIMITS.name) fail(`${where}.name must be text of at most ${LIMITS.name} letters`);
			if (!Number.isSafeInteger(b.node) || b.node < 0) fail(`${where}.node must be a whole number`);
			if (b.parent !== null && !(Number.isSafeInteger(b.parent) && b.parent >= 0 && b.parent < i)) fail(`${where}.parent must be null or the number of a bone before it`);
			return { name: b.name, node: b.node, parent: b.parent };
		});
		return { ...base, asset: o.asset, bones };
	},
	out: (l, parent) => ({ id: l.id, kind: l.kind, name: l.name, parent, asset: l.asset, bones: l.bones.map((b) => ({ name: b.name, node: b.node, parent: b.parent })) }),
	defs(l) {
		let d = rows.get(l);
		if (!d) rows.set(l, d = [{ id: l.id, label: l.name, props: [prop("position", "Position"), prop("rotation", "Rotation"), prop("scale", "Scale")] },
			...l.bones.map((b, i) => ({ id: boneRow(l, i), label: b.name, under: l.id, props: [prop("rotation", "Rotation"), prop("position", "Position")] }))]);
		return d;
	},
	owns(l, row) { let s = sets.get(l); if (!s) sets.set(l, s = new Set([l.id, ...l.bones.map((_, i) => boneRow(l, i))])); return s.has(row); },
	defaults: (l) => Object.fromEntries([...XYZ.map((c) => [`${l.id}.position.${c}`, 0]), ...XYZ.map((c) => [`${l.id}.rotation.${c}`, 0]), ...XYZ.map((c) => [`${l.id}.scale.${c}`, 1])]),
	records: (l, row) => row !== l.id,
	local,
	can: (l, row, p) => can(model)(l, row, p),
	/** A bone as a parent: "b3". What hangs from it goes along with its place and turn, not with the model's Scale. */
	parts: (l) => l.bones.map((b, i) => ({ part: `b${i}`, label: b.name })),
	partLabel: (l, part) => l.bones[Number(part.slice(1))]?.name,
	hasPart(l, part) { const m = /^b(\d{1,3})$/.exec(part); return m !== null && `b${Number(m[1])}` === part && Number(m[1]) < l.bones.length; },
	partKnown: (l) => restFor(l) !== null,
	partWorld(doc, l, frame, part) { const at = model.hasPart(l, part) ? boneWorld(doc, l, frame, Number(part.slice(1))) : null; return at && unsized(at); }
};

/** A simple object: a box, ball or plane of 1 stud with a colour, or a light (which has no turn and no size, but a brightness). */
export const SHAPES = ["box", "ball", "plane", "light"];
export const isColor = (x) => typeof x === "string" && /^#[0-9a-f]{6}$/.test(x);
const object = {
	fields: ["id", "kind", "name", "parent", "shape", "color"],
	parse(base, o, at, fail) {
		if (!SHAPES.includes(o.shape)) fail(`${at}.shape must be ${SHAPES.join(", ")}`);
		if (!isColor(o.color)) fail(`${at}.color must be a colour like "#8fb4ff"`);
		return { ...base, shape: o.shape, color: o.color };
	},
	out: (l, parent) => ({ id: l.id, kind: l.kind, name: l.name, parent, shape: l.shape, color: l.color }),
	defs(l) {
		let d = rows.get(l);
		if (!d) rows.set(l, d = [{ id: l.id, label: l.name, props: l.shape === "light" ? [prop("position", "Position"), { id: "brightness", label: "Brightness", channels: [] }] : [prop("position", "Position"), prop("rotation", "Rotation"), prop("scale", "Scale")] }]);
		return d;
	},
	owns: (l, row) => row === l.id,
	defaults: (l) => Object.fromEntries(objectStart(l.id, l.shape)),
	records: () => true,
	local,
	can: (l, row, p) => can(object)(l, row, p),
	parts: () => [], hasPart: () => false, partKnown: () => true, partWorld: () => null
};
/** What a new object starts with: standing on the floor (a plane lying on it), a light above it. */
export function objectStart(id, shape) {
	const three = (p, v) => XYZ.map((c, i) => [`${id}.${p}.${c}`, v[i]]);
	if (shape === "light") return [...three("position", [0, 5, 0]), [`${id}.brightness`, 1]];
	return [...three("position", [0, shape === "plane" ? .01 : .5, 0]), ...three("rotation", [0, 0, 0]), ...three("scale", shape === "plane" ? [4, 1, 4] : [1, 1, 1])];
}
const NAMES = { box: "Box", ball: "Ball", plane: "Plane", light: "Light" };
export const newColor = (shape) => shape === "light" ? "#fff1d6" : "#a9b4c8";
/** The scene with a new object on top: { doc, id }. `nextNumber` is the bundle's. */
export function withObject(doc, { shape, name, color }, nextNumber) {
	const k = nextNumber(doc, "o"), id = `o${k}`, same = doc.layers.filter((l) => l.kind === "object" && l.shape === shape).length;
	const layer = { id, kind: "object", name: name || `${NAMES[shape]} ${same + 1}`, parent: null, shape, color: color ?? newColor(shape) };
	return { doc: { ...doc, layers: [layer, ...doc.layers], statics: { ...doc.statics, ...Object.fromEntries(objectStart(id, shape)) } }, id };
}
/** What Reset puts a layer's own row back to: as it was when it came into the scene (a model faces the way an R6 character faces, in a size that fits). */
export const startsAt = (l) => l.kind !== "model" ? null : { [`${l.id}.rotation.y`]: 180, ...Object.fromEntries(XYZ.map((c) => [`${l.id}.scale.${c}`, rests.get(l.asset)?.fit ?? 1])) };
/** Another colour for an object; the same scene when nothing changes. */
export function withColor(doc, id, color) {
	const l = doc.layers.find((x) => x.id === id);
	return l?.kind === "object" && isColor(color) && l.color !== color ? { ...doc, layers: doc.layers.map((x) => x === l ? { ...l, color } : x) } : doc;
}
/** The scene with a model on top, facing the way an R6 character faces: { doc, id }. */
export function withModelLayer(doc, { name, asset, bones, scale }, nextNumber) {
	const id = `m${nextNumber(doc, "m")}`, statics = { ...doc.statics };
	const layer = { id, kind: "model", name: name.slice(0, LIMITS.name), parent: null, asset, bones: bones.map((b) => ({ name: b.name, node: b.node, parent: b.parent === null || b.parent < 0 ? null : b.parent })) };
	for (const [p, v] of [["position", [0, 0, 0]], ["rotation", [0, 180, 0]], ["scale", [scale, scale, scale]]]) XYZ.forEach((c, i) => { statics[`${id}.${p}.${c}`] = v[i]; });
	return { doc: { ...doc, layers: [layer, ...doc.layers], statics }, id };
}
/** A model far larger or smaller than an R6 character (5 studs) comes in about as tall as one: its Scale. */
export function fitScale(model) { const size = Math.max(...model.max.map((v, i) => v - model.min[i])); return size > 40 || size < .4 && size > 0 ? Number((5 / size).toPrecision(3)) : 1; }

let used = false;
/** Put every kind into a side's registry; `helpers` are that side's cfMul, nullLocal, valueAt, setValue and layerDefs. */
export function register(kinds, helpers) { app = helpers; kinds.set("model", { ...model }); kinds.set("object", { ...object }); registerFlat(kinds, helpers); registerShake(kinds, helpers); registerBase(kinds, helpers); if (!used) { used = true; for (const p of PARTS) use(p); } }
