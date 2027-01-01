// F: the free view turns to the selected part and goes round it from then on. It never touches the scene's own camera, whose place is in the file.
import { THREE, app } from "./app.js";
import { allBones, boneOf, restFor } from "../../shared/kinds.mjs";
import { endAt, rigOf } from "../../shared/pull.mjs";

/** How much room is left round it, and the least size (studs) it counts as; a null, a camera or a light is a point with this much round it. */
const ROOM = 1.2, LEAST = .15, POINT = 1;
const BODY = ["Neck", "Root", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip", "Weapon"];
const ball = (p, r) => ({ p: [...p], r: Math.max(LEAST, r) });

/** The ball round these objects, hidden ones too, or null. */
function round(objects) {
	const box = new THREE.Box3(); for (const o of objects) box.expandByObject(o);
	if (box.isEmpty()) return null;
	const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), b = ball([c.x, c.y, c.z], s.length() / 2);
	return [...b.p, b.r].every(Number.isFinite) ? b : null;
}
/** What a layer or a bone takes up in the world: { p, r }. */
export function extentOf(layer) {
	const doc = app.store.doc, view = app.viewport, { frame, objects, partCF } = view.parts(), point = (id) => { const cf = partCF(id); return cf && ball(cf.p, POINT); };
	if (app.isAnimCam(doc, layer)) return point(layer);
	if (!app.isScene(doc)) return layer !== null ? round(objects(layer)) : round(BODY.flatMap((id) => id === "Weapon" && !partCF("Weapon") ? [] : objects(id)));
	const f = frame(); if (!f) return null;
	if (layer === null) {
		const of = (ok) => round(doc.layers.filter(ok).flatMap((l) => l.kind === "precomp" && (!f.precomps[l.id]?.parts || f.precomps[l.id].missing) ? [] : objects(l.id)));
		return of((l) => l.kind === "precomp" || l.kind === "model") ?? of((l) => l.kind === "object" && l.shape !== "light") ?? of((l) => l.kind !== "camera");
	}
	const l = doc.layers.find((x) => x.id === layer);
	if (l) return l.kind === "null" || l.kind === "camera" || l.shape === "light" || l.kind === "precomp" && (!f.precomps[l.id]?.parts || f.precomps[l.id].missing) ? point(l.id) : round(objects(l.id)) ?? point(l.id);
	const m = doc.layers.find((x) => x.kind === "model" && boneOf(x, layer) >= 0), rest = m && restFor(m), world = rest && allBones(doc, m, f); if (!world) return null;
	const i = boneOf(m, layer), a = world[i].p, b = endAt(rigOf(rest), i, (k) => world[k]);
	return ball(a.map((v, k) => (v + b[k]) / 2), Math.hypot(...a.map((v, k) => v - b[k])) / 2);
}
export function lookAtPart() {
	const { camera } = app; if (app.isFlat(app.store.doc)) return;
	if (camera.source() === "layer") { app.timeline.notice("You are looking through the camera, so the view stays as it is. Go back to your own view first (Escape)."); return; }
	const it = extentOf(app.store.selection.layer); if (!it) return;
	const c = camera.get(), el = document.getElementById("viewport"), half = Math.atan(Math.tan(c.zoom * Math.PI / 360) * Math.min(1, el.clientWidth / Math.max(1, el.clientHeight))), far = it.r * ROOM / Math.sin(half);
	// from where the view is now, exactly: worked out from its turn, Top and Bottom could tip over by a rounding
	const plain = [...c.orientation, ...[c.rotation].flat()].every((v) => v === 0), way = c.position.map((v, i) => v - c.poi[i]), len = Math.hypot(...way), dir = plain && len > 1e-9 ? way.map((v) => v / len) : app.camAxes(c).z;
	camera.set({ ...c, poi: it.p, position: it.p.map((v, i) => v + dir[i] * far), orientation: [0, 0, 0], rotation: [0, 0, 0] });
}
