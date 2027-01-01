// A box drawn with the mouse that chooses what it touches (1.2.0): Shift and a drag in the 3D view; from the empty stage in a 2D project (flat-stage.js asks `drawBox`).
import { app, THREE } from "./app.js";
import { takes } from "../../shared/group.mjs";
import { chosenThings } from "./group.js";

const S = app.severalParts, START = 4;
/**
 * Follows a press with a box: `done([x0, y0, x1, y1])` in points of the page once it is let go. It begins after 4 px, so a click stays a click; Escape ends it and
 * nothing is chosen. `state` tells whether one is being drawn.
 */
export function drawBox(e, host, done) {
	const mark = document.createElement("div"); mark.className = "box-select"; let on = false, last = null;
	const box = (m) => [Math.min(e.clientX, m.clientX), Math.min(e.clientY, m.clientY), Math.max(e.clientX, m.clientX), Math.max(e.clientY, m.clientY)];
	const move = (m) => {
		if (!on && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < START) return; if (!on) { on = true; host.append(mark); }
		last = m; const r = host.getBoundingClientRect(), b = box(m); Object.assign(mark.style, { left: `${b[0] - r.left}px`, top: `${b[1] - r.top}px`, width: `${b[2] - b[0]}px`, height: `${b[3] - b[1]}px` });
	};
	const end = () => { for (const [k, f] of [["pointermove", move], ["pointerup", up], ["pointercancel", end], ["blur", end]]) window.removeEventListener(k, f); window.removeEventListener("keydown", esc, true); mark.remove(); };
	/** The click that follows is this box's, not one on what is under it. */
	const quiet = () => { const no = (c) => { c.stopImmediatePropagation(); c.preventDefault(); }; window.addEventListener("click", no, true); const free = () => setTimeout(() => window.removeEventListener("click", no, true), 0); return free; };
	const up = (u) => { end(); if (!on) return; quiet()(); done(box(u)); };
	const esc = (k) => { if (k.key !== "Escape" || !on) return; k.preventDefault(); k.stopImmediatePropagation(); end(); const free = quiet(); window.addEventListener("pointerup", free, { once: true }); };
	window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", end); window.addEventListener("blur", end); window.addEventListener("keydown", esc, true);
}
/** Chooses these with what was chosen before; the main one stays the main one. */
export function chooseMore(ids) {
	const { store } = app, had = chosenThings(), rows = [...new Set([...had, ...ids])]; if (!ids.length || rows.length === had.length) return;
	S.chooseRows(store, rows, had.includes(store.selection.layer) ? store.selection.layer : ids.at(-1));
}
/** All that Select All and a box may take: no camera, nothing hidden, nothing locked. */
export function free(hidden = () => false) {
	const { doc } = app.store; if (!app.isScene(doc)) return [...new Set(app.layerDefs(doc).map((l) => S.rowOf(doc, l.id)))].filter((id) => !hidden(id) && (id !== "Weapon" || doc.weapon !== null) && !app.isAnimCam(doc, id));
	return doc.layers.filter((l) => l.kind !== "camera" && l.locked !== true && l.visible !== false && !hidden(l.id)).map((l) => l.id);
}

export function createBox(view) {
	const { store, camera, canvas, el } = view, v = new THREE.Vector3(), full = new THREE.Box3();
	const flat = (x, y, z, r) => { v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse); if (v.z > -camera.near) return null; v.applyMatrix4(camera.projectionMatrix); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; };
	/** The corners of everything drawn for a row, on the page. Points behind the eye are left out. */
	function corners(id, r) {
		const out = [], add = (x, y, z) => { const p = flat(x, y, z, r); if (p) out.push(p); };
		for (const top of view.objects(id)) top.traverse((o) => {
			if (!o.geometry || !o.visible) return;
			if (o.isSkinnedMesh) { o.computeBoundingBox(); full.copy(o.boundingBox); } else { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); full.copy(o.geometry.boundingBox); }
			if (full.isEmpty()) return;
			for (let i = 0; i < 8; i++) { v.set(i & 1 ? full.max.x : full.min.x, i & 2 ? full.max.y : full.min.y, i & 4 ? full.max.z : full.min.z).applyMatrix4(o.matrixWorld); add(v.x, v.y, v.z); }
		});
		return out;
	}
	function inside(box) {
		const { doc, selection } = store, r = canvas.getBoundingClientRect(), row = selection.layer, model = app.isScene(doc) && row !== null && !doc.layers.some((l) => l.id === row) ? doc.layers.find((l) => app.layerKinds.get(l.kind)?.owns(l, row)) : null;
		// with a bone as the main one the box is about the bones of that model: their joints count
		if (model) return app.layerKinds.get(model.kind).defs(model).slice(1).map((d) => d.id).filter((id) => { const cf = view.partCF(id), p = cf && flat(...cf.p, r); return p && takes(box, [p]); });
		return free(view.hidden).filter((id) => (app.isScene(doc) || id !== "Weapon" || view.partCF("Weapon")) && takes(box, corners(id, r)));
	}
	return {
		press(e) {
			if (!e.shiftKey || app.isFlat(store.doc) || !view.shown()) return false;
			e.stopImmediatePropagation(); e.preventDefault(); view.stop(); drawBox(e, el, (box) => chooseMore(inside(box))); return true;
		},
		inside
	};
}
