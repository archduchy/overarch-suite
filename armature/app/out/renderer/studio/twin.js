// Duplicate Layer: every selected layer once more, right above, with its keys (shared/twin.mjs works out what the copy is).
import { app } from "./app.js";
import { withTwin } from "../../shared/twin.mjs";
import { layerOfRow } from "./numbers.js";

export function duplicateLayer() {
	const { store } = app, { doc } = store, row = store.selection.layer, say = (text) => app.timeline.notice(`Duplicate Layer: ${text}`);
	if (!app.isScene(doc) || row === null) return;
	// the bones of a layer that is copied anyway don't matter
	const rows = [...app.chosenRows(doc, store.selection)], bone = rows.map((r) => [r, layerOfRow(doc, r)]).find(([r, l]) => l && l.id !== r && !rows.includes(l.id)); if (bone) return say(`select ${bone[1].name} itself, not one of its bones`);
	const made = { doc, ids: [] };
	for (const l of doc.layers.filter((x) => rows.includes(x.id))) {
		const one = withTwin(made.doc, l.id, app.layerKinds.get(l.kind), app.nextNumber); if (typeof one === "string") return say(one);
		made.doc = one.doc; made.ids.push(one.id);
	}
	if (!made.ids.length) return;
	// the copy goes through the same checks as a file, so nothing gets in that couldn't be opened again
	const back = app.parseScene(app.serializeScene(made.doc)); if (!back.ok) return say(back.error);
	const { ids } = made; store.apply(() => made.doc, ids.length > 1 ? "duplicate layers" : "duplicate layer");
	store.setSelection({ keys: [], layer: ids[0], props: ids.length > 1 ? ids.flatMap((id) => app.partIds(made.doc, id)) : [] });
}
