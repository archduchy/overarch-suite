// Imported models in the 3D view: loading them by fingerprint, drawing them, and where their bones are.
import { THREE, app } from "./app.js";
import { readModel, Refused } from "../../shared/glb.mjs";
import { boneRow, boneOf, placeOf, hangsAt, boneWorld, setRest, dropRest, fits } from "../../shared/kinds.mjs";
import { ghostMaterial, ghostSet } from "./ghosts.js";
import { showBones } from "./bones.js";

const { cfMatrix, nullLocal } = app;

// --- the models in memory, by fingerprint -----------------------------------------------------------------------------------------------

/** fingerprint -> { state: "loading" | "ok" | "missing", model, shapes, pictures, textures, done } */
const kept = new Map();
export const modelOf = (id) => { const e = kept.get(id); return e?.state === "ok" ? e : null; };

const WRAP = { 33071: 1001, 33648: 1002, 10497: 1000 };

function geometryOf(s) {
	const g = new THREE.BufferGeometry(), put = (name, data, n) => { if (data) g.setAttribute(name, new THREE.BufferAttribute(data, n)); };
	put("position", s.position, 3); put("normal", s.normal, 3); put("uv", s.uv, 2); put("uv1", s.uv1, 2); put("color", s.color, s.colorSize); put("skinIndex", s.joints, 4); put("skinWeight", s.weights, 4);
	if (s.index) g.setIndex(new THREE.BufferAttribute(s.count < 65536 ? Uint16Array.from(s.index) : s.index, 1));
	return g;
}

/** Everything a read model needs to be drawn: its pictures decoded, its geometry ready. Refused when a picture can't be decoded. */
async function prepare(model) {
	const pictures = [];
	try {
		for (const im of model.images) pictures.push(await createImageBitmap(new Blob([im.bytes], { type: im.mime }), { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
	} catch { for (const p of pictures) p.close(); throw new Refused("A picture in this model is damaged, so it can't be shown."); }
	for (const im of model.images) im.bytes = null;
	return { state: "ok", model, shapes: model.shapes.map(geometryOf), pictures, textures: new Map(), done: null };
}
function textureOf(e, t, color) {
	const key = JSON.stringify([t, color]);
	let x = e.textures.get(key);
	if (x) return x;
	x = new THREE.Texture(e.pictures[t.image]);
	x.flipY = false; x.wrapS = WRAP[t.wrapS] ?? 1000; x.wrapT = WRAP[t.wrapT] ?? 1000; x.channel = t.uv; x.anisotropy = 4;
	if (t.near) x.magFilter = 1003;
	if (color) x.colorSpace = "srgb";
	if (t.move) { x.offset.fromArray(t.move.offset); x.repeat.fromArray(t.move.scale); x.rotation = t.move.turn; }
	x.needsUpdate = true;
	e.textures.set(key, x);
	return x;
}

/** Take a model just picked into memory. Throws Refused when it can't be used; nothing is kept then. */
export async function takeIn(id, bytes) {
	const now = kept.get(id);
	if (now?.state === "ok") return now;
	const e = await prepare(readModel(bytes));
	kept.set(id, e); setRest(id, e.model);
	return e;
}

/** Models that were said to be damaged: they are looked for again with every tab, but said once. */
const told = new Set();
/** Start loading a model a scene uses; the view is drawn again when it is there. */
function load(id) {
	let e = kept.get(id);
	if (e) return e;
	e = { state: "loading" };
	kept.set(id, e);
	e.done = (async () => {
		let made;
		try { const bytes = await window.assets.read(app.tabs.active().path, id); made = bytes ? await prepare(readModel(bytes)) : { state: "missing" }; } catch (x) { console.warn(`model ${id.slice(0, 8)}: ${x.message}`); made = { state: "missing", why: x.message }; if (!told.has(id)) { told.add(id); app.timeline.notice(`A model can't be shown: ${x.message}`, 12000); } }
		if (kept.get(id) !== e) return;
		kept.set(id, made);
		if (made.state === "ok") setRest(id, made.model);
		app.precompChanged();
	})();
	return e;
}

/** Free what no open tab shows any more, and look again for what was missing. */
app.tabs.on("list", () => {
	const used = new Set(app.tabs.list().flatMap((t) => app.isScene(t.store.doc) ? t.store.doc.layers.filter((l) => l.kind === "model").map((l) => l.asset) : []));
	for (const view of views.values()) for (const v of view.values()) used.add(v.asset);
	for (const [id, e] of kept) {
		if (e.state === "loading" || used.has(id) && e.state === "ok") continue;
		kept.delete(id); dropRest(id);
		if (e.state === "ok") { e.shapes.forEach((g) => g.dispose()); for (const t of e.textures.values()) t.dispose(); e.pictures.forEach((p) => p.close()); }
	}
});

/** The model of a layer when it is loaded and still fits the layer. Where its bones are: shared/kinds.mjs, for main as well. */
const ready = (l) => { const e = modelOf(l.asset); return e && fits(l, e.model.bones) ? e : null; };

// --- drawing ------------------------------------------------------------------------------------------------------------------------------

/** root of a 3D view -> layer id -> what is drawn for it. The app has two such views: the one shown, and the one Claude's pictures come from. */
const views = new Map();
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function materialOf(e, m, shape) {
	const o = m.unlit ? new THREE.MeshBasicMaterial() : new THREE.MeshStandardMaterial();
	o.color.setRGB(m.color[0], m.color[1], m.color[2]);
	o.opacity = m.alpha === "BLEND" ? clamp(m.color[3], 0, 1) : 1;
	if (m.alpha === "BLEND") { o.transparent = true; o.depthWrite = false; }
	if (m.alpha === "MASK") o.alphaTest = clamp(m.cutoff, .001, 1);
	o.side = m.twoSided ? 2 : 0;
	o.vertexColors = shape.color !== null;
	if (m.map) o.map = textureOf(e, m.map, true);
	if (m.unlit) return o;
	// the app's light has no surroundings to mirror, so full metal would be black: the same limits as the app's own weapons
	o.metalness = clamp(m.metal, 0, .25); o.roughness = clamp(m.rough, .45, .95);
	o.emissive.setRGB(m.glow[0], m.glow[1], m.glow[2]);
	if (m.glowMap) o.emissiveMap = textureOf(e, m.glowMap, true);
	if (m.normalMap && shape.normal) { o.normalMap = textureOf(e, m.normalMap, false); o.normalScale.set(m.normalScale, -m.normalScale); }
	o.flatShading = shape.normal === null;
	return o;
}

/** A click asks where the points are now; drawing doesn't (see `set` below), so the size is measured here, once a pose. */
function raycastNow(ray, hits) {
	if (this.userData["moved"]) { this.userData["moved"] = false; this.boundingSphere = null; }
	THREE.SkinnedMesh.prototype.raycast.call(this, ray, hits);
}

/** `flat`: one material for all of it (a ghost). */
function drawnModel(l, e, flat = null) {
	const { model } = e, group = new THREE.Group(), own = [], skinned = [];
	const bones = model.bones.map((b) => { const o = new THREE.Bone(); o.name = b.name; o.matrixAutoUpdate = false; return o; });
	bones.forEach((o, i) => (model.bones[i].parent < 0 ? group : bones[model.bones[i].parent]).add(o));
	const skeletons = model.skins.map((s) => s && new THREE.Skeleton(s.bones.map((b) => bones[b]), s.bind.map((m) => new THREE.Matrix4().fromArray(m))));
	const materials = new Map();
	for (const p of model.parts) {
		const shape = model.shapes[p.shape], key = `${p.material} ${shape.color !== null} ${shape.normal === null}`;
		if (!flat && !materials.has(key)) materials.set(key, materialOf(e, model.materials[p.material], shape));
		const material = flat ?? materials.get(key), mesh = p.skin === null ? new THREE.Mesh(e.shapes[p.shape], material) : new THREE.SkinnedMesh(e.shapes[p.shape], material);
		mesh.name = p.name; mesh.matrixAutoUpdate = false; mesh.userData["layer"] = l.id; mesh.userData["part"] = p;
		mesh.castShadow = !material.transparent; mesh.receiveShadow = !flat;
		if (p.skin === null) { mesh.matrix.fromArray(p.place); (p.bone < 0 ? group : bones[p.bone]).add(mesh); }
		else { mesh.bind(skeletons[p.skin], new THREE.Matrix4()); mesh.frustumCulled = false; if (flat || !material.transparent) { mesh.raycast = raycastNow; e.shapes[p.shape].boundingSphere ?? e.shapes[p.shape].computeBoundingSphere(); } skinned.push(mesh); group.add(mesh); }
	}
	own.push(...materials.values(), ...skeletons.filter(Boolean));
	const local = new THREE.Matrix4(), rest = model.rest.map((m) => new THREE.Matrix4().fromArray(m));
	return { group, own, bones, set(doc, layer, frame) {
		bones.forEach((o, i) => { cfMatrix(nullLocal(doc, boneRow(layer, i), frame.t), local); o.matrix.multiplyMatrices(rest[i], local); });
		// The pose changed. Measuring every point again is slow, and drawing only wants it to sort: the size at rest does for that, a click measures by itself
		// (raycastNow). Only see-through pieces are measured each time, because their order shows.
		for (const m of skinned) { m.boundingBox = null; if (m.raycast === raycastNow) { m.boundingSphere = m.geometry.boundingSphere; m.userData["moved"] = true; } else m.boundingSphere = null; }
	} };
}

/** The bone that moves the point that was hit: the one with the most weight there, or the one a part without a skeleton hangs on. */
function boneAtHit(e, hit) {
	const p = hit.object.userData["part"];
	if (!p) return -1;
	if (p.skin === null) return p.bone;
	const s = e.model.shapes[p.shape], bones = e.model.skins[p.skin].bones, sum = new Map();
	if (!hit.face || !s.joints || !s.weights) return -1;
	const near = hit.barycoord ? [hit.barycoord.x, hit.barycoord.y, hit.barycoord.z] : [1, 1, 1];
	[hit.face.a, hit.face.b, hit.face.c].forEach((v, k) => { for (let j = 0; j < 4; j++) { const b = bones[s.joints[v * 4 + j]]; sum.set(b, (sum.get(b) ?? 0) + s.weights[v * 4 + j] * near[k]); } });
	let best = -1, most = 0;
	for (const [b, w] of sum) if (b !== undefined && w > most) { best = b; most = w; }
	return best;
}

/** A model whose file is gone: a grey box with its name. */
function missingBox(l) {
	const c = document.createElement("canvas"); c.width = c.height = 256;
	const g = c.getContext("2d");
	g.fillStyle = "#777"; g.fillRect(0, 0, 256, 256); g.strokeStyle = "#444"; g.lineWidth = 6; g.strokeRect(3, 3, 250, 250);
	g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.font = "600 34px \"Segoe UI\", system-ui, sans-serif"; g.fillText(l.name, 128, 108, 236);
	g.font = "24px \"Segoe UI\", system-ui, sans-serif"; g.fillText("model missing", 128, 156, 236);
	const map = new THREE.CanvasTexture(c); map.colorSpace = "srgb";
	const shape = new THREE.BoxGeometry(3, 3, 3), material = new THREE.MeshBasicMaterial({ map }), group = new THREE.Group(), box = new THREE.Mesh(shape, material);
	box.position.y = 1.5; box.userData["layer"] = l.id; group.add(box);
	return { group, own: [shape, material, map], set() {} };
}

function remove(root, view, id) {
	const v = view.get(id);
	if (!v) return;
	view.delete(id); root.remove(v.group);
	for (const x of v.own) x.dispose();
}

export const drawing = {
	draw(root, doc, frame) {
		const mine = doc.layers.filter((l) => l.kind === "model");
		let view = views.get(root);
		if (!view) { if (!mine.length) return; views.set(root, view = new Map()); }
		for (const id of [...view.keys()]) if (!mine.some((l) => l.id === id)) remove(root, view, id);
		for (const l of mine) {
			const state = load(l.asset).state, e = ready(l), look = e ? "model" : state === "loading" ? "loading" : `missing ${l.name}`;
			let v = view.get(l.id);
			if (v && (v.asset !== l.asset || v.look !== look || v.from !== e)) { remove(root, view, l.id); v = null; }
			if (look === "loading") continue;
			if (!v) {
				v = { ...(e ? drawnModel(l, e) : missingBox(l)), asset: l.asset, look, from: e };
				v.group.userData["layer"] = l.id; v.group.matrixAutoUpdate = false;
				view.set(l.id, v); root.add(v.group);
			}
			cfMatrix(e ? placeOf(doc, l, frame) : frame.nulls[l.id], v.group.matrix);
			v.set(doc, l, frame);
		}
	},
	clear(root) { const view = views.get(root); if (view) for (const id of [...view.keys()]) remove(root, view, id); views.delete(root); },
	count: (root) => views.get(root)?.size ?? 0,
	/** Before a picture is taken of a scene: its models are loaded (or known to be missing). */
	async ready(doc) { for (const l of doc.layers) if (l.kind === "model") await load(l.asset).done; },
	/** What the rings turn: a bone's own turn and place in the place it hangs from. */
	gizmo(doc, l, frame, row) {
		const e = ready(l), i = boneOf(l, row);
		if (!e || i < 0 || !frame.nulls[l.id]) return null;
		const at = nullLocal(doc, row, frame.t);
		return { parent: hangsAt(doc, l, frame, i), p: at.p, q: app.quatFromMatrix(at.r) };
	},
	world(doc, l, frame, row) { const e = ready(l), i = boneOf(l, row); return e && i >= 0 && frame.nulls[l.id] ? boneWorld(doc, l, frame, i) : null; },
	/** While the model or a bone of it is selected: the bone whose joint is within 7 pixels of the pointer, the nearest one. */
	pickNear(root, l, project, x, y) {
		const v = views.get(root)?.get(l.id), at = new THREE.Vector3();
		let best = null, least = 7;
		v?.bones?.forEach((b, i) => { const s = project(at.setFromMatrixPosition(b.matrixWorld)), d = s ? Math.hypot(s[0] - x, s[1] - y) : Infinity; if (d < least) { best = boneRow(l, i); least = d; } });
		return best;
	},
	pickPart(l, hit) { const e = ready(l), i = e ? boneAtHit(e, hit) : -1; return i < 0 ? null : boneRow(l, i); },
	/** The bone lines over the selected model; `l` is null when no model is selected. */
	overlay(group, root, l, row, rows) { const v = l && views.get(root)?.get(l.id); showBones(group, v?.bones?.length ? v : null, l ? [row, ...rows ?? []].map((r) => boneOf(l, r)).filter((i) => i >= 0) : []); },
	ghosts: ghostSet((l, style) => { const e = ready(l); if (!e) return null; const flat = ghostMaterial(style), v = drawnModel(l, e, flat); v.own.push(flat); return v; }, (l) => ready(l)),
	warning(l) { const { state: s, why } = kept.get(l.asset) ?? {}; return s === "missing" ? why ? `${l.name}: its model can't be shown (its keys are kept). ${why}` : `${l.name}: its model file is missing (its keys are kept)` : s === "ok" && !ready(l) ? `${l.name}: its bones do not fit its model file` : null; }
};
