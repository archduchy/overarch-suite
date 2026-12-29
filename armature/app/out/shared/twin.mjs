// A second copy of a layer, right above the first, for scenes and 2D projects. Everything that names the layer gets the copy's own id: its rows, the rows of a
// model's bones, their keys and values. The copy hangs from what the first one hangs from; what hangs from the first stays there. A model, a picture and an
// animation in a scene are files the layer only names, so both name the same one. A shake is copied too: same strength, same seed, but the numbers go by the
// row, so the two don't move in step.
import { duplicated } from "./shake.mjs";

const PREFIX = { null: "n", precomp: "p", picture: "p", drawing: "d", model: "m", object: "o" };
const NAME = 200;

/** "Arm" -> "Arm 2", "Box 3" -> "Box 4": the next number that no layer has yet. */
export function nextName(name, taken) {
	const m = /^(.*\S) (\d{1,6})$/s.exec(name), base = m ? m[1] : name;
	for (let n = m ? Number(m[2]) + 1 : 2; ; n++) { const made = `${base.slice(0, NAME - String(n).length - 1)} ${n}`; if (!taken.has(made)) return made; }
}

/** { doc, id } with the copy, or a sentence that says why not. `own`: what the layer's kind says of itself, if it lives beside the bundles. */
export function withTwin(doc, id, own, nextNumber) {
	const at = doc.layers.findIndex((l) => l.id === id), l = doc.layers[at]; if (!l) return "this layer is gone";
	if (l.kind === "camera") return "a scene has one camera only";
	const p = PREFIX[l.kind]; if (!p) return "this kind of layer can't be copied";
	const made = `${p}${nextNumber(doc, p)}`;
	const rows = new Map((own ? own.defs(l).map((d) => d.id) : [l.id]).map((r) => [r, made + r.slice(l.id.length)]));
	/** The same record with the copy's entries added; `copy` makes a value of its own. */
	const both = (from, copy) => { const out = { ...from }; for (const [k, v] of Object.entries(from)) { const dot = k.indexOf("."), row = rows.get(k.slice(0, dot)); if (row !== undefined) out[row + k.slice(dot)] = copy(v); } return out; };
	const twin = { ...structuredClone(l), id: made, name: nextName(l.name, new Set(doc.layers.map((x) => x.name))) };
	return { doc: duplicated({ ...doc, layers: [...doc.layers.slice(0, at), twin, ...doc.layers.slice(at)], tracks: both(doc.tracks, (v) => structuredClone(v)), statics: both(doc.statics, (v) => v) }, Object.fromEntries(rows)), id: made };
}
