// Ctrl+Shift+M: from an arm or leg of the R6 character to the one on the other side, its selected keys to those there at the same times. The pairs are Mirror Pose's.
import { app } from "./app.js";

function other() {
	const { store } = app, doc = store.doc, sel = store.selection; if (app.isScene(doc)) return null;
	const swap = (id) => app.mirrorId(id)?.id ?? id, there = (k) => app.keyTimes(doc, k.id).find((t) => Math.abs(t - k.t) < 1e-6);
	const layer = app.SWAP[sel.layer] ?? sel.layer, moved = sel.keys.map((k) => ({ id: swap(k.id), t: k.t }));
	if (layer === sel.layer && moved.every((k, i) => k.id === sel.keys[i].id)) return null;
	const keys = moved.map((k) => ({ id: k.id, t: there(k) })).filter((k) => k.t !== undefined);
	return { keys, layer, props: keys.length ? [...new Set(keys.map((k) => k.id))] : sel.props.map(swap).filter((id) => app.hasProp(doc, id)) };
}
export const hasOtherSide = () => other() !== null;
export function selectOtherSide() { const to = other(); if (to) app.store.setSelection(to); }
