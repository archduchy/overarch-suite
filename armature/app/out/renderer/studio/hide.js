// Hiding a part or a layer while working (H, Alt+H). Only the 3D view knows of it: it is kept in memory for each tab, never in the file, and exports and Claude's
// pictures have views of their own that show everything. The signs: a crossed eye in the row, and a button in the view that brings everything back.
import { app } from "./app.js";
import { addSweepColumn } from "./sweep.js";

/** a tab's own store -> { ids: what is hidden, doc: the doc they were last checked against } */
const kept = new WeakMap();
let version = 0, view = null;
const PARTS = ["Neck", "Root", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip", "Weapon"];

/** The row that is hidden for this one: the Torso for the Body, a whole model for one of its bones. */
function whole(doc, id) {
	if (!app.isScene(doc)) return id === "Body" ? "Root" : id;
	if (doc.layers.some((l) => l.id === id)) return id;
	return doc.layers.find((l) => app.layerKinds.get(l.kind)?.owns(l, id))?.id ?? id;
}
/** What is hidden in the tab shown. A layer that is gone is forgotten, so a new one with its number isn't hidden from the start. */
function now() {
	const store = app.store.current(), doc = store.doc; let k = kept.get(store);
	if (!k) kept.set(store, k = { ids: new Set(), doc });
	if (k.doc !== doc) { k.doc = doc; if (k.ids.size) { const there = app.isScene(doc) ? doc.layers.map((l) => l.id) : doc.camera ? [...PARTS, "cam"] : PARTS; for (const id of [...k.ids]) if (!there.includes(id)) { k.ids.delete(id); version++; } } }
	return k.ids;
}
const working = () => !app.isFlat(app.store.doc);
const has = (id) => working() && now().has(whole(app.store.doc, id));
const nameOf = (id) => app.layerDefs(app.store.doc).find((l) => l.id === id)?.label ?? id;

function set(list, hide) {
	const ids = now(), other = list.filter((id) => ids.has(id) !== hide); if (!other.length) return;
	for (const id of other) if (hide) ids.add(id); else ids.delete(id);
	changed();
}
function changed() { version++; view.redraw(); place(); }

/** What is selected that can be hidden: { row, id: what hides for it }. */
function chosen() { const { doc, selection } = app.store, defs = app.layerDefs(doc); return [...app.chosenRows(doc, selection)].map((row) => ({ row, id: whole(doc, row) })).filter(({ id }) => defs.some((l) => l.id === id)); }
/** H: hides all that is selected, or shows it again when all of it is hidden. The menu of a name says which (`hide`). */
export function hidePart(hide = !partHidden()) {
	const doc = app.store.doc, list = working() ? chosen() : []; if (!list.length) return;
	const bone = list.find((x) => x.id !== x.row), id = bone?.id; set([...new Set(list.map((x) => x.id))], hide);
	if (hide && bone && app.isScene(doc)) app.timeline.notice(`${nameOf(id)} is hidden as a whole: a bone can't be hidden on its own.`);
}
/** Alt+H */
export function showAllParts() { if (!anyHidden()) return; now().clear(); changed(); }
export const anyHidden = () => working() && now().size > 0;
/** Whether all that is selected is hidden; for the menu of a name (`layer`), whether that part is. */
export const partHidden = (layer) => { if (layer) return has(layer); const list = working() ? chosen() : []; return list.length > 0 && list.every(({ id }) => now().has(id)); };

/** The crossed eye in the row of a hidden part; other rows have none. */
export function mark(row, layer) {
	if (!working()) return;
	const doc = app.store.doc, off = has(layer); row.classList.toggle("unseen", off); row.querySelector("[data-hidden]")?.remove();
	if (!off || app.isScene(doc) && whole(doc, layer) !== layer) return;
	const b = document.createElement("button"); b.className = "tl-switch ico off"; b.dataset.hidden = layer; b.dataset.eye = layer; b.title = "Hidden while you work (exports show it). Click to show it again"; b.setAttribute("aria-label", `Show ${nameOf(whole(doc, layer))}`);
	b.addEventListener("click", (e) => { e.stopPropagation(); set([whole(doc, layer)], false); });
	row.querySelector("[data-name]").after(b);
}

// sweeping over crossed eyes shows them all again; rows that aren't hidden have none
addSweepColumn({ name: "hidden", selector: "[data-hidden]", id: (b) => b.dataset.hidden, on: () => true, only: false, look: (b, on) => b.classList.toggle("off", on), view: (ids) => set([...new Set(ids.map((id) => whole(app.store.doc, id)))], false) });

const chip = document.createElement("button"), eye = document.createElement("span"), say = document.createElement("span"); let said = "", marked = "";
chip.id = "hidden-parts"; chip.className = "btn"; chip.hidden = true; chip.title = "Hidden only while you work: the file and every export have it all"; eye.className = "ico"; chip.append(eye, say);
chip.addEventListener("pointerdown", (e) => e.stopPropagation());
chip.addEventListener("click", () => { chip.blur(); showAllParts(); });
/** The signs, brought up to date: the button in the view, and the eyes (rows that stay as they are when another tab comes to the front, too). */
function place() {
	const all = working() ? [...now()].join() : ""; if (all !== marked) { marked = all; for (const row of document.querySelectorAll(".tl-row.layer")) mark(row, row.querySelector("[data-name]").dataset.name); }
	const ids = anyHidden() && !view.clean() ? [...now()] : [], key = app.currentKeymap().map.showAllParts?.[0];
	const text = ids.length ? `${ids.length === 1 ? nameOf(ids[0]) : `${ids.length} ${app.isScene(app.store.doc) ? "layers" : "parts"}`} hidden · Show${ids.length > 1 ? " All" : ""}${key ? ` (${app.layoutChord(key)})` : ""}` : "";
	if (text === said) return; said = text; chip.hidden = !text; if (text) say.textContent = text;
}
export function createHiding(v) {
	view = v; v.el.append(chip); app.onKeymapChange(place); app.store.on("doc", place);
	// the camera's frame makes room for the button
	new ResizeObserver(() => app.viewport.refit()).observe(chip);
	return { has, any: anyHidden, version: () => version, place, ids: () => [...now()] };
}
