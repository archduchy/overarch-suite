// Duplicate Layer: every selected layer once more, right above, with its keys (shared/twin.mjs works out what the copy is).
import { app } from "./app.js";
import { withTwin } from "../../shared/twin.mjs";
import { hungAlike } from "../../shared/group.mjs";
import { layerOfRow } from "./numbers.js";

export function duplicateLayer() {
	const { store } = app, { doc } = store, row = store.selection.layer, say = (text) => app.timeline.notice(`Duplicate Layer: ${text}`);
	if (!app.isScene(doc) || row === null) return;
	// the bones of a layer that is copied anyway don't matter
	const rows = [...app.chosenRows(doc, store.selection)], bone = rows.map((r) => [r, layerOfRow(doc, r)]).find(([r, l]) => l && l.id !== r && !rows.includes(l.id)); if (bone) return say(`select ${bone[1].name} itself, not one of its bones`);
	copies(rows, "Duplicate Layer", "duplicate");
}
/** Copies these layers, each right above the first one, and chooses the copies. A copy hangs from the copy of what the first one hangs from, when that is copied too. */
export function copies(rows, what, verb) {
	const { store } = app, { doc } = store, say = (text) => app.timeline.notice(`${what}: ${text}`), all = doc.layers.filter((x) => rows.includes(x.id)), few = all.filter((l) => l.kind !== "camera"), made = { doc, ids: [] }, to = new Map();
	for (const l of few.length ? few : all) {
		const one = withTwin(made.doc, l.id, app.layerKinds.get(l.kind), app.nextNumber); if (typeof one === "string") return say(one);
		made.doc = one.doc; made.ids.push(one.id); to.set(l.id, one.id);
	}
	if (!made.ids.length) return; made.doc = hungAlike(made.doc, to);
	// the copy goes through the same checks as a file, so nothing gets in that couldn't be opened again
	const back = app.parseScene(app.serializeScene(made.doc)); if (!back.ok) return say(back.error);
	const { ids } = made; store.apply(() => made.doc, `${verb} ${ids.length > 1 ? "layers" : "layer"}`);
	app.severalParts.chooseRows(store, ids, ids[0]); if (few.length && few.length < all.length) say("the camera is left out, a scene has one only");
}
