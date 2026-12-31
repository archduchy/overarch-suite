// Keyframe Interpolation (Ctrl+Alt+K): how the movement goes through the selected keys, as one list with the picture each kind has in the timeline.
// What the kinds are and how a key becomes one: shared/auto-bezier.mjs.
import { app } from "./app.js";
import { dialog } from "./flat-edit.js";
import { keysRows, keysSize } from "./key-shapes.js";
import { KINDS, setKind, sharedKind } from "../../shared/auto-bezier.mjs";

const SAYS = {
	"": "The selected keys stay as they are.", linear: "Straight to the next key, at one speed.", bezier: "Eased, with a handle of its own on each side.",
	continuous: "Eased; both handles stay in one line, so nothing jerks.", auto: "Smooth by itself: the curve follows the keys before and after, also when they are moved.", hold: "Stands still until the next key."
};
const LOOK = { continuous: "bezier" }, NS = "http://www.w3.org/2000/svg";
/** The key as the timeline draws it, in the colour of the text. */
function picture(kind) {
	const D = window.devicePixelRatio || 1, { L, n } = keysSize(D), size = 2 * n + L, svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
	svg.setAttribute("viewBox", `0 0 ${size} ${size}`); svg.setAttribute("aria-hidden", "true"); svg.style.width = svg.style.height = `${size / D}px`;
	if (kind) path.setAttribute("d", keysRows(LOOK[kind] ?? kind, LOOK[kind] ?? kind, D).map(([a, b], y) => `M${n - a} ${y}h${a + b + L}v1H${n - a}z`).join(""));
	svg.append(path); return svg;
}
/** `only`: the kinds that can be chosen here. */
export async function keyInterpolation(only = KINDS.map(([k]) => k)) {
	const { store } = app; if (document.querySelector("[data-dialog=interpolation]") || !store.selection.keys.length) return;
	const { keys } = store.selection, now = sharedKind(store.doc.tracks, keys), d = dialog("interpolation", "Keyframe Interpolation"), list = document.createElement("div"), says = document.createElement("div");
	list.className = "keys-kinds"; list.setAttribute("role", "radiogroup"); list.setAttribute("aria-label", "Interpolation"); says.className = "hint"; says.dataset["flat"] = "says";
	const all = [...now === null ? [["", "As They Are"]] : [], ...KINDS.filter(([k]) => only.includes(k))].map(([kind, label]) => {
		const l = document.createElement("label"), i = document.createElement("input"); i.type = "radio"; i.name = "keys-kind"; i.value = kind; i.checked = kind === (now ?? ""); l.append(i, picture(kind), label); list.append(l); return i;
	});
	d.box.append(list, says); const chosen = () => all.find((i) => i.checked) ?? all[0];
	list.addEventListener("dblclick", (e) => { if (e.target.closest("label")) d.box.querySelector("[data-flat=ok]").click(); });
	const got = await d.ask(chosen(), () => { const v = chosen().value; says.textContent = SAYS[v]; return { kind: v }; });
	if (!got || !got.kind || got.kind === now || app.store !== store) return;
	store.apply((doc) => app.keysEased(doc, keys, (track, idx) => setKind(track, idx, got.kind)), "keyframe interpolation");
}
