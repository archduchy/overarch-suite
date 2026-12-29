// Onion Skin for the kinds beside the bundle: flat see-through copies of the selected model or object at the keys before and after now.
import { THREE, app } from "./app.js";
import { placeOf } from "../../shared/kinds.mjs";

/** The look of the app's own ghosts; the colour and how see-through it is come from the bundle. */
export function ghostMaterial({ color, opacity }) {
	const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
	m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 1;
	return m;
}
/** The `ghosts` of a kind. `make(layer, style)` gives { group, own, set(doc, layer, frame) } or null; `from(layer)` what it was made of: another one means new copies. */
export function ghostSet(make, from) {
	/** the view's ghost group -> "before 1" -> what is drawn there */
	const sets = new WeakMap();
	return (group, doc, l, list, style) => {
		let mine = sets.get(group);
		if (!mine) { if (!doc) return; sets.set(group, mine = new Map()); }
		const wanted = new Map((doc ? list : []).map((f) => [`${f.side} ${f.step}`, f]));
		for (const [slot, g] of mine) if (!wanted.has(slot) || g.layer !== l.id || g.from !== from(l)) { group.remove(g.group); for (const x of g.own) x.dispose(); mine.delete(slot); }
		for (const [slot, f] of wanted) {
			let g = mine.get(slot);
			if (!g) {
				const made = make(l, style(f.side, f.step));
				if (!made) continue;
				g = { ...made, layer: l.id, from: from(l) };
				g.group.matrixAutoUpdate = false; g.group.traverse((o) => { o.raycast = () => {}; o.castShadow = false; });
				mine.set(slot, g); group.add(g.group);
			}
			app.cfMatrix(placeOf(doc, l, f.frame), g.group.matrix);
			g.set(doc, l, f.frame);
			g.group.updateMatrixWorld(true);
		}
	};
}
