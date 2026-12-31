// Simple objects in the 3D view: boxes, balls, planes and lights. The Layer panel's Colour, and making a new one.
import { THREE, app } from "./app.js";
import { placeOf, valueOr, withObject, withColor } from "../../shared/kinds.mjs";
import { ghostMaterial, ghostSet } from "./ghosts.js";

const flat = new THREE.PlaneGeometry(1, 1); flat.rotateX(-Math.PI / 2);
/** One shape for all of a kind: they are never thrown away. */
const SHAPES = { box: new THREE.BoxGeometry(1, 1, 1), ball: new THREE.SphereGeometry(.5, 48, 24), plane: flat, light: new THREE.SphereGeometry(.22, 24, 12) };
/** Brightness 1 lights something 5 studs away about as strongly as the view's own sun does. */
const STRENGTH = 40;

/** The bundle has no lamp class, only its parts; the renderer goes by `type` and `isPointLight`. It throws no shadow. */
class Lamp extends THREE.Light {
	constructor() { super(0xffffff, 1); this.isPointLight = true; this.type = "PointLight"; this.distance = 0; this.decay = 2; }
}

/** The rays round a light, so that it shows on any ground; their colour follows the theme, also while they are tinted as selected. */
const rays = new Set();
const dye = (m) => { const c = new THREE.Color(window.Look.css("--v3-null")), old = m.userData["highlightOld"]; if (old) old.color = c.getHex(); else m.color.copy(c); };
window.Look.onTheme(() => { for (const m of rays) dye(m); });
function raysOf() {
	const p = [];
	for (const [x, y, z] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [.58, .58, .58], [.58, .58, -.58], [.58, -.58, .58], [-.58, .58, .58]]) for (const s of [1, -1]) p.push(x * s * .34, y * s * .34, z * s * .34, x * s * .58, y * s * .58, z * s * .58);
	const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(p), 3));
	const m = new THREE.LineBasicMaterial(); rays.add(m); dye(m);
	return new THREE.LineSegments(g, m);
}
/** A rim round the lamp in the colour of its rays: a pale light would be lost on the light ground. */
function rimOf() {
	const m = new THREE.MeshBasicMaterial({ side: 1 }), rim = new THREE.Mesh(SHAPES.light, m);
	rays.add(m); dye(m); rim.scale.setScalar(1.16); rim.castShadow = rim.receiveShadow = false;
	return rim;
}

const color = (doc, l, m) => { if (m.userData["is"] !== l.color) { m.color.set(l.color); m.userData["is"] = l.color; } };
function drawn(l) {
	const group = new THREE.Group(), light = l.shape === "light";
	const material = light ? new THREE.MeshBasicMaterial() : new THREE.MeshStandardMaterial({ roughness: .75, metalness: 0 });
	if (l.shape === "plane") material.side = 2;
	const mesh = new THREE.Mesh(SHAPES[l.shape], material);
	mesh.castShadow = !light; mesh.receiveShadow = !light; mesh.userData["layer"] = l.id; group.add(mesh);
	const own = [material];
	if (!light) return { group, own, set: (doc, layer) => color(doc, layer, material) };
	const lamp = new Lamp(), lines = raysOf(), rim = rimOf();
	lines.userData["layer"] = rim.userData["layer"] = l.id; group.add(lamp, lines, rim); own.push(lines.geometry, lines.material, rim.material, lamp, { dispose: () => { rays.delete(lines.material); rays.delete(rim.material); } });
	return { group, own, set(doc, layer, frame) {
		color(doc, layer, material); lamp.color.copy(material.color);
		lamp.intensity = STRENGTH * Math.min(1e4, Math.max(0, valueOr(doc, `${layer.id}.brightness`, frame.t, 1)));
	} };
}

const views = new Map();
function remove(root, view, id) { const v = view.get(id); view.delete(id); root.remove(v.group); for (const x of v.own) x.dispose?.(); }

export const objectDrawing = {
	draw(root, doc, frame) {
		const mine = doc.layers.filter((l) => l.kind === "object");
		let view = views.get(root);
		if (!view) { if (!mine.length) return; views.set(root, view = new Map()); }
		const there = new Map(mine.map((l) => [l.id, l.shape]));
		for (const [id, v] of [...view]) if (there.get(id) !== v.shape) remove(root, view, id);
		for (const l of mine) {
			let v = view.get(l.id);
			if (!v) { v = { ...drawn(l), shape: l.shape }; v.group.userData["layer"] = l.id; v.group.matrixAutoUpdate = false; view.set(l.id, v); root.add(v.group); }
			app.cfMatrix(placeOf(doc, l, frame), v.group.matrix);
			v.set(doc, l, frame);
		}
	},
	clear(root) { const view = views.get(root); if (view) for (const id of [...view.keys()]) remove(root, view, id); views.delete(root); },
	count: (root) => views.get(root)?.size ?? 0,
	ghosts: ghostSet((l, style) => {
		const group = new THREE.Group(), material = ghostMaterial(style);
		if (l.shape === "plane") material.side = 2;
		group.add(new THREE.Mesh(SHAPES[l.shape], material));
		return { group, own: [material], set() {} };
	}, (l) => l.shape)
};

/** A new object on top of the scene shown, selected. */
export function newObject(shape) {
	const { store } = app;
	if (!app.isScene(store.doc) || app.isFlat(store.doc)) return;
	const made = withObject(store.doc, { shape }, app.nextNumber), back = app.parseScene(app.serializeScene(made.doc));
	if (!back.ok) { app.timeline.notice(`This object can't be added: ${back.error}`); return; }
	store.apply(() => made.doc, `new ${shape}`);
	store.setSelection({ keys: [], layer: made.id, props: [] });
}

/** The Layer panel's row for an object: its Colour. Gives what brings it up to date. */
export function panelRows(body, store, layer) {
	if (layer.kind !== "object") return null;
	const row = document.createElement("div"), label = document.createElement("label"), pick = document.createElement("input");
	row.className = "row"; label.className = "lbl"; label.textContent = "Colour"; pick.type = "color"; pick.className = "colour"; pick.dataset["scene"] = "colour"; pick.title = "Colour"; pick.value = layer.color;
	let group;
	// one undo step from opening the colours to closing them
	const put = () => { const v = pick.value.toLowerCase(); group ??= {}; store.apply((d) => app.isScene(d) ? withColor(d, layer.id, v) : d, "set colour", group); };
	// closing the colours on the colour there was sends no "change": opening them again starts a step of its own all the same
	pick.addEventListener("click", () => { group = undefined; });
	pick.addEventListener("input", put);
	pick.addEventListener("change", () => { put(); group = undefined; pick.blur(); });
	row.append(label, pick); body.appendChild(row);
	return (l) => { if (l.color && pick.value !== l.color) pick.value = l.color; };
}
