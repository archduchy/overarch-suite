// Animation > In-Between… (Shift+E): a small slider that sets the pose at the playhead between the key before (0 %) and the key after (100 %), and a
// little past both. It lies at the foot of the right column (app.css), so the pose, the time and the playhead stay in sight. Everything done while it is open is one undo step; Escape puts all of it back.
import { app } from "./app.js";
import { mixed, sides } from "../../shared/typed.mjs";

const LEAST = -30, MOST = 130, HAND = "Weapon.hand";
let open = null;

/** What can be mixed: { id, a, b } for each channel with keys whose row has a key on both sides of t. */
function between(doc, rows, t) {
	const wanted = new Set(rows.length ? rows.flatMap((row) => app.partIds(doc, row)) : app.bodyIds(doc, app.propIds(doc))), split = app.editPrefs().splitRows, out = [];
	const at = (id, x) => doc.tracks[id].find((k) => Math.abs(k.t - x) < 1e-6)?.v ?? app.valueAt(doc, id, x);
	for (const g of split ? app.keyGroups(doc).flat().map((id) => [id]) : app.keyGroups(doc)) {
		const ids = g.filter((id) => wanted.has(id) && doc.tracks[id]?.length && (id !== HAND || app.isScene(doc)) && !app.layerKinds.base.rule(id, doc)?.hold), ends = sides(ids.flatMap((id) => app.keyTimes(doc, id)), t);
		if (ends) for (const id of ids) out.push({ id, a: at(id, ends[0]), b: at(id, ends[1]) });
	}
	return out;
}
/** Where the pose of now lies between the two, by the channel that moves most: where the slider begins. */
function standsAt(doc, list, t) {
	const most = list.reduce((m, x) => Math.abs(x.b - x.a) > Math.abs(m.b - m.a) ? x : m), d = most.b - most.a;
	return Math.abs(d) < 1e-9 ? 50 : Math.min(MOST, Math.max(LEAST, Math.round((app.valueAt(doc, most.id, t) - most.a) / d * 100)));
}
const el = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };

export function inBetween() {
	if (open) return open.close();
	app.stopPlaying();
	const { store } = app, t = store.time, rows = store.selection.layer === null ? [] : [...app.chosenRows(store.doc, store.selection)], list = between(store.doc, rows, t);
	if (!list.length) return app.timeline.notice("In-Between: put the playhead between two keys first. The pose there is mixed from the key before and the key after.");
	const gesture = app.snapshotGesture(store, "in-between"), begin = standsAt(gesture.start, list, t);
	const box = el("div", "between"), head = el("div", "between-head"), what = el("span", "between-what", !rows.length ? "In-Between: whole pose" : rows.length > 1 ? `In-Between: ${rows.length} parts` : `In-Between: ${app.layerDefs(gesture.start).find((d) => d.id === rows[0])?.label ?? "part"}`), said = el("span", "between-said");
	const slide = el("input", "between-slide"), ends = el("div", "between-ends"), before = el("button", "btn", "Key before"), after = el("button", "btn", "Key after");
	box.setAttribute("role", "group"); box.setAttribute("aria-label", what.textContent);
	Object.assign(slide, { type: "range", min: LEAST, max: MOST, step: 1, title: "0 % is the key before, 100 % the key after. Escape puts the pose back" }); slide.setAttribute("aria-label", "In-between, percent");
	before.dataset.between = "before"; after.dataset.between = "after"; ends.append(before, after); head.append(what, said); box.append(head, slide, ends);
	let applying = false;
	const show = (p) => { slide.value = p; said.textContent = `${slide.value} %`; slide.setAttribute("aria-valuetext", said.textContent); window.Look.range(slide); };
	const put = (p) => {
		if (!gesture.alive()) return close();
		const { start } = gesture, next = app.recorded(start, list.reduce((d, x) => app.setValue(d, x.id, t, mixed(x.a, x.b, p / 100)), start), t);
		applying = true; try { gesture.apply(next); } finally { applying = false; }
		// Auto Key is off and there is no key here: nothing was done (the notice says so), so the slider doesn't pretend
		show(next.tracks === start.tracks ? begin : p);
	};
	const off = [store.on("time", () => close()), store.on("selection", () => close()), store.on("doc", () => { if (!applying) close(); })];
	const outside = (e) => { if (!box.contains(e.target)) close(); };
	const key = (e) => {
		if (document.querySelector(".modal,.key-menu:not(.leaving)")) return;
		if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (gesture.alive()) { applying = true; try { gesture.apply(gesture.start); } finally { applying = false; } } close(); }
		else if (e.key === "Enter" && !e.target.closest?.(".between button")) { e.preventDefault(); e.stopPropagation(); close(); }
	};
	function close() {
		if (open?.box !== box) return; open = null; for (const f of off) f(); box.remove();
		window.removeEventListener("pointerdown", outside, true); window.removeEventListener("keydown", key, true);
	}
	open = { box, close };
	slide.addEventListener("input", () => put(Number(slide.value))); before.addEventListener("click", () => { put(0); slide.focus(); }); after.addEventListener("click", () => { put(100); slide.focus(); });
	document.getElementById("app").appendChild(box); show(begin);
	window.addEventListener("pointerdown", outside, true); window.addEventListener("keydown", key, true); slide.focus();
}
