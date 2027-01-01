// What number fields and the time of the timeline can do besides being dragged: sums, a menu on a right click, a typed time; and turning a part or a layer
// back to how it was (Reset). The field itself is `numberField` in the bundle.
import { app } from "./app.js";
import { startOf } from "../../shared/flat.mjs";
import { startsAt } from "../../shared/kinds.mjs";
import { rule } from "../../shared/base.mjs";
import { FIRST, isShakeId, mostAt } from "../../shared/shake.mjs";
import { readTime } from "../../shared/typed.mjs";

const say = (text) => app.timeline.notice(text);

/** What was typed can't be read: the field shakes and is ringed in red for a moment; its old value is back already. */
export function refuse(el) {
	el.classList.remove("refused"); void el.offsetWidth; el.classList.add("refused");
	clearTimeout(refuse.timer); refuse.timer = setTimeout(() => { for (const n of document.querySelectorAll(".refused")) n.classList.remove("refused"); }, 700);
}

// --- the menu of a number: a right click ---------------------------------------------------------------------------------------------------------
/** The number that Copy Value took. The clipboard of Windows is left alone. */
let copied = null;
/** `value`: what the field holds; `rest`: what Reset puts there (undefined: no Reset); `text(v)`: the number as the field shows it; `put(v)` sets it. */
export function numberMenu(el, x, y, { value, rest, text, put }) {
	document.querySelector(".key-menu:not(.leaving)")?.remove();
	const menu = document.createElement("div"); menu.className = "key-menu number-menu";
	const close = () => {
		if (menu.isConnected) window.Look.shutAt(menu, x, y); menu.remove(); if (document.activeElement === el) el.blur();
		window.removeEventListener("pointerdown", outside, true); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", close);
	};
	const outside = (e) => { if (!menu.contains(e.target)) close(); };
	const key = (e) => { close(); if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); } };
	const item = (id, label, shown, run) => {
		const b = document.createElement("button"), k = document.createElement("span"); b.dataset.numberMenu = id; k.className = "key"; k.textContent = shown; b.append(label, k);
		b.disabled = run === null; b.addEventListener("click", () => { close(); run(); }); menu.appendChild(b);
	};
	if (rest !== undefined) item("reset", "Reset", text(rest), () => put(rest));
	item("copy", "Copy Value", "", () => { copied = value; });
	item("paste", "Paste Value", copied === null ? "" : String(Number(copied.toFixed(3))), copied === null ? null : () => put(copied));
	document.body.appendChild(menu);
	menu.style.left = `${Math.max(0, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`; menu.style.top = `${Math.max(0, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
	window.Look.openAt(menu, x, y);
	window.addEventListener("pointerdown", outside, true); window.addEventListener("keydown", key, true); window.addEventListener("blur", close);
}

// --- the time, typed ------------------------------------------------------------------------------------------------------------------------------
/** The time in the timeline's bar becomes a field. `redraw` writes the time there again. */
export function typeTime(el, store, redraw) {
	const open = el.querySelector("input"); if (open) { open.focus(); open.select(); return; }
	app.stopPlaying();
	const input = document.createElement("input"), from = store.time, off = [];
	input.className = "time-edit"; input.type = "text"; input.spellcheck = false; input.setAttribute("aria-label", "Frame or time"); input.defaultValue = el.textContent;
	el.style.width = `${el.offsetWidth}px`; el.textContent = ""; el.appendChild(input); input.focus(); input.select();
	let done = false;
	const finish = (commit) => {
		if (done) return; done = true; for (const f of off) f();
		const text = input.value, typed = commit && text !== input.defaultValue && text.trim() !== ""; input.remove(); el.style.width = ""; redraw(); if (!typed) return;
		const t = readTime(text, { fps: store.doc.comp.fps, now: from }); if (t === null) refuse(el); else store.setTime(t);
	};
	input.addEventListener("keydown", (e) => { if (e.key === "Enter") finish(true); else if (e.key === "Escape") { e.preventDefault(); finish(false); } });
	input.addEventListener("blur", () => finish(true));
	for (const n of ["mousedown", "click", "dblclick"]) input.addEventListener(n, (e) => e.stopPropagation());
	// something else moved the playhead or opened another tab: that counts, not what is half typed here
	off.push(store.on("time", () => finish(false)), store.on("doc", () => finish(false)));
}

// --- back to rest ---------------------------------------------------------------------------------------------------------------------------------
/** The layer a row of a scene belongs to: the layer itself or one of its bones. */
export const layerOfRow = (doc, row) => doc.layers.find((l) => l.id === row || app.layerKinds.get(l.kind)?.owns(l, row));
/** The value a property has when nobody has touched it: 0 for a character's joints and a model's bones, for a layer what it came in with, for a shake what a new one has. */
export function restOf(doc, id) {
	if (isShakeId(id)) return id.endsWith("Amplitude") ? FIRST.amplitude : Math.min(FIRST.frequency, mostAt(doc.comp.fps));
	const own = rule(id, doc); if (own) return own.rest ?? 0;
	if (!app.isScene(doc)) return app.layerKinds.base.part("camera").REST[id] ?? 0;
	const l = layerOfRow(doc, id.split(".")[0]); if (!l) return 0;
	return (doc.stage ? startOf(doc, l)[id] : startsAt(l)?.[id] ?? app.layerDefaults(l)[id]) ?? 0;
}
const KINDS = {
	turn: { of: ["rotation", "orientation", "facing"], word: "turn", label: "reset rotation" },
	place: { of: ["position", "slide", "offset"], word: "position", label: "reset position" },
	size: { of: ["scale"], word: "size", label: "reset scale" }
};
/** Alt+R, Alt+P, Alt+S: the turn, position or size of every chosen part back to rest at the playhead, as typed values would do it, in one step. */
export function backToRest(kind) {
	const { store } = app, { doc, time: t } = store, rows = [...app.chosenRows(doc, store.selection)], { of, word, label } = KINDS[kind];
	if (!rows.length) return say(`Select a part or a layer first, then its ${word} can go back.`);
	const ids = [...new Set(rows.flatMap((row) => app.partIds(doc, row)))].filter((id) => { const [part, prop] = id.split("."); return of.includes(prop) || kind === "place" && part === "Body" && !app.isScene(doc); });
	if (!ids.length) return say(rows.length > 1 ? `The chosen parts have no ${word}.` : `${nameOf(doc, rows[0])} has no ${word}.`);
	if (ids.every((id) => Math.abs(app.valueAt(doc, id, t) - restOf(doc, id)) < 1e-9)) return;
	store.apply((d) => app.recorded(d, ids.reduce((a, id) => app.setValue(a, id, t, restOf(d, id)), d), t), label);
}
const nameOf = (doc, row) => { const l = app.isScene(doc) ? layerOfRow(doc, row) : null; return l && l.id === row ? l.name : app.layerDefs(doc).find((d) => d.id === row)?.label ?? "This"; };
