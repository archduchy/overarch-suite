// What the menu, the Layer panel and the timeline's rows do in a 2D project: import pictures, order them, show and lock them, and the two windows with settings.
import { app } from "./app.js";
import { addSweepColumn } from "./sweep.js";
import { arranged, flatDoc, isFlat, MOST, movedTo, newStage, withFlag, withPicture, withStage } from "../../shared/flat.mjs";
import { coloursUsed, isPixel, PIXEL, STARTER } from "../../shared/pixel.mjs";
import { Refused } from "../../shared/glb.mjs";
import { assetsOf, settled, takeIn, why } from "./flat-pictures.js";
import { assetsIn, isInk } from "../../shared/curves2d.mjs";
import { coloursOf } from "./flat-colors.js";
import { newDrawing } from "./flat-cels.js";
import { importSeries } from "./flat-series.js";

const TITLE = "Import Pictures";
const make = (tag, cls = "", text = "") => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const select = (layer) => app.store.setSelection({ keys: [], layer, props: [] });
const names = (list, most = 6) => list.length > most ? `${list.slice(0, most).join(", ")} and ${list.length - most} more` : list.join(", ");

/** Puts picked pictures into the project shown, the first one on top, as one undo step. Gives the new layers' ids. */
export async function addPictures(got, tab = app.tabs.active()) {
	const good = [], bad = [];
	for (const g of got) {
		try { if (g.refused) throw new Refused(g.refused); const e = await takeIn(g.id, g.bytes); good.push({ name: g.name, asset: g.id, w: e.w, h: e.h, fresh: g.fresh }); } catch (x) {
			if (g.id && g.fresh) await window.drawings.drop(g.id);
			bad.push([g.name, x instanceof Refused ? x.message : "This picture can't be read."]);
		}
	}
	const open = app.tabs.list().includes(tab) && isFlat(tab.store.doc), room = open ? MOST.layers - tab.store.doc.layers.length : 0, come = good.slice(0, Math.max(0, room)), ids = [];
	let next = tab.store.doc;
	if (open) {
		if (come.length < good.length) bad.push([names(good.slice(come.length).map((g) => g.name)), `A 2D project holds ${MOST.layers} layers at most.`]);
		for (const g of [...come].reverse()) { const r = withPicture(next, g, app.nextNumber); next = r.doc; ids.unshift(r.id); }
		const back = ids.length ? app.parseScene(app.serializeScene(next)) : { ok: true };
		if (!back.ok) { bad.push([names(come.map((g) => g.name)), back.error]); ids.length = 0; }
	}
	if (ids.length) tab.store.apply(() => next, ids.length === 1 ? "import picture" : "import pictures");
	const used = new Set(ids.length ? come.map((g) => g.asset) : []);
	for (const g of good) if (!used.has(g.asset) && g.fresh) await window.drawings.drop(g.asset);
	settled(good.map((g) => g.asset));
	if (ids.length && app.tabs.active() === tab) {
		select(ids[0]);
		const small = come.filter((g) => g.w > next.stage.width || g.h > next.stage.height).length;
		app.timeline.notice(`Imported ${names(come.map((g) => g.name), 3)}${small ? ` (made smaller to fit the stage)` : ""}`, 6000);
	}
	if (ids.length) await offerColours(tab, come.map((g) => g.asset));
	if (bad.length) await app.showMessage(TITLE, bad.slice(0, 8).map(([n, x]) => `${n}\n${x}`).join("\n\n") + (bad.length > 8 ? `\n\nand ${bad.length - 8} more` : ""));
	return ids;
}
/** In pixel mode a picture shows in the project's colours: asks once whether its own come in too. */
async function offerColours(tab, assets) {
	const { store } = tab; if (!isPixel(store.doc)) return;
	const { colors } = store.doc.stage, { colors: theirs, all } = coloursOf(assets), more = theirs.filter((c) => !colors.includes(c)); if (all && !more.length) return;
	if (!all || colors.length + more.length > PIXEL.colors) { await app.showMessage(TITLE, `There are more colours in ${assets.length === 1 ? "this picture" : "these pictures"} than a project holds (${PIXEL.colors}), so the nearest of the project's colours are shown.`); return; }
	const v = await app.showMessage(TITLE, `${more.length === 1 ? "One colour" : `${more.length} colours`} in ${assets.length === 1 ? "this picture is" : "these pictures are"} not in the project. Add ${more.length === 1 ? "it" : "them"}, or show the nearest of the project's colours?`, ["Add Colours", "Keep the Project's"]);
	if (v === "Add Colours") store.apply((d) => isPixel(d) ? withStage(d, { colors: [...d.stage.colors, ...more.filter((c) => !d.stage.colors.includes(c))].slice(0, PIXEL.colors) }) : d, "add colours");
}
/** The colours a smooth project starts pixel mode with: those of its strokes and pictures, or as many as stand for them. */
function coloursFor(doc) {
	const used = coloursUsed(doc); if (!used) return STARTER; const left = PIXEL.colors - used.length, theirs = left > 0 ? coloursOf(assetsOf(doc), left) : { colors: [], all: true };
	const got = theirs.all ? theirs.colors : coloursOf(assetsOf(doc), Math.min(left, 64)).colors, both = [...new Set([...used, ...got])]; return both.length ? both : STARTER;
}
let busy = false;
export async function importPictures() {
	const tab = app.tabs.active();
	if (busy || !isFlat(tab.store.doc)) return;
	busy = true;
	try { const got = await window.drawings.pick(); if (got) await addPictures(got, tab); } catch (e) { await app.showMessage(TITLE, e.message); } finally { busy = false; }
}
/** After a project was written: its pictures go into the assets folder beside it. A sentence when that failed. */
export async function savedFlat(doc, path) {
	try {
		const lost = await window.drawings.keep(path, [...new Set(assetsOf(doc))]);
		if (lost.length) app.timeline.notice(`Saved. ${names(doc.layers.filter((l) => assetsIn(l).some((id) => lost.includes(id))).map((l) => l.name))}: a picture file is missing, the keys are kept`, 9000);
		return null;
	} catch (e) { return `The project was saved, but not its pictures:\n${e.message}\n\nYour work is still here. Make room or pick another folder, then save again.`; }
}

const SAYS = { forward: "bring forward", backward: "send backward", front: "bring to front", back: "send to back" };
export function arrange(how) {
	const { store } = app, id = store.selection.layer;
	if (isFlat(store.doc) && id !== null) store.apply((d) => isFlat(d) ? arranged(d, id, how) : d, SAYS[how]);
}

// --- the windows ---
export function dialog(name, title) {
	const back = make("div", "modal"), box = make("div", "dialog"); box.dataset["dialog"] = name; box.append(make("h2", "", title)); back.append(box);
	const row = (label, ...inside) => { const r = make("div", "row"), l = make("label", "lbl", label); r.append(l, ...inside); if (inside[0].matches("input,select")) { inside[0].id = `${name}-${inside[0].dataset["flat"]}`; l.htmlFor = inside[0].id; } box.append(r); return r; };
	const field = (key, value, says) => { const i = make("input", "txt"); i.type = "text"; i.spellcheck = false; i.value = value; i.dataset["flat"] = key; if (says) i.setAttribute("aria-label", says); return i; };
	const pick = (key, list, value) => { const s = make("select", "view-select"); s.dataset["flat"] = key; for (const [v, text] of list) { const o = make("option", "", text); o.value = v; s.append(o); } s.value = value; return s; };
	/** Shows it until OK gives something or it is left. */
	const ask = (first, read) => new Promise((resolve) => {
		const buttons = make("div", "row buttons"), ok = make("button", "btn", "OK"), no = make("button", "btn", "Cancel"); ok.dataset["flat"] = "ok"; no.dataset["flat"] = "cancel"; buttons.append(ok, no); box.append(buttons);
		const done = (v) => { back.remove(); resolve(v); }, look = () => { const v = read(); ok.disabled = v === null; return v; }, start = () => { const v = look(); if (v !== null) done(v); };
		box.addEventListener("input", look); box.addEventListener("change", look); ok.addEventListener("click", start); no.addEventListener("click", () => done(null));
		box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && (e.target === ok || !e.target.matches("select,button"))) { e.preventDefault(); start(); } else if (e.key === "Escape") done(null); });
		look(); document.body.append(back); first.focus(); first.select?.();
	});
	return { box, row, field, pick, ask };
}
const SIZES = [["1920x1080", "1920 × 1080"], ["1280x720", "1280 × 720"], ["1080x1920", "1080 × 1920 (Tall)"], ["1080x1080", "1080 × 1080 (Square)"], ["512x512", "512 × 512"], ["own", "Other Size"]];
const DOTS = [["16x16", "16 × 16"], ["32x32", "32 × 32"], ["48x48", "48 × 48"], ["64x64", "64 × 64"], ["128x128", "128 × 128"], ["256x256", "256 × 256"], ["348x464", "348 × 464 (Easel's Figures)"], ["own", "Other Size"]];
/** The rows for the stage's style, size and background, the same in both windows. `fresh`: a new project, so another style brings its own size (and tells `onStyle`). */
function stageRows(d, stage, fresh = false, onStyle = null) {
	const style = d.pick("style", [["smooth", "Smooth"], ["pixel", "Pixel Art"]], stage.pixel ? "pixel" : "smooth"), sizes = () => style.value === "pixel" ? DOTS : SIZES, among = (v) => sizes().some(([x]) => x === v) ? v : "own";
	const size = d.pick("size", sizes(), among(`${stage.width}x${stage.height}`)), w = d.field("w", String(stage.width), "Width"), h = d.field("h", String(stage.height), "Height");
	const ground = d.pick("back", [["none", "See-Through"], ["own", "Colour"]], stage.background === null ? "none" : "own"), colour = make("input", "colour"); colour.type = "color"; colour.title = "Colour"; colour.dataset["flat"] = "colour"; colour.value = stage.background ?? "#ffffff";
	d.row("Style", style); d.row("Size", size); const own = d.row("Width, Height", w, make("span", "", "×"), h); d.row("Background", ground, colour);
	const says = make("div", "hint"); says.dataset["flat"] = "says";
	size.addEventListener("change", () => { if (size.value !== "own") [w.value, h.value] = size.value.split("x"); });
	style.addEventListener("change", () => {
		const to = fresh ? style.value === "pixel" ? "64x64" : "1920x1080" : among(`${w.value.trim()}x${h.value.trim()}`); size.replaceChildren(...sizes().map(([v, text]) => { const o = make("option", "", text); o.value = v; return o; })); size.value = to;
		if (to !== "own") [w.value, h.value] = to.split("x"); onStyle?.(style.value === "pixel");
	});
	const side = () => style.value === "pixel" ? PIXEL.side : MOST.side, whole = (i) => /^\d{1,5}$/.test(i.value.trim()) && Number(i.value) >= 1 && Number(i.value) <= side() ? Number(i.value) : null;
	return { says, size: fresh ? size : style, read() {
		own.hidden = size.value !== "own"; colour.hidden = ground.value !== "own";
		const width = whole(w), height = whole(h); w.classList.toggle("bad", width === null); h.classList.toggle("bad", height === null);
		says.textContent = width === null || height === null ? `Width and height are whole numbers from 1 to ${side()}${style.value === "pixel" ? " in pixel art" : ""}.` : style.value === "pixel" ? "Every pixel is one of the project's colours or see-through. The colours are under the stage." : "";
		return width === null || height === null ? null : { width, height, background: ground.value === "own" ? colour.value.toLowerCase() : null, pixel: style.value === "pixel" };
	} };
}
/** File > New 2D Project…: { doc, name } or null. */
export function askProject(root) {
	const d = dialog("draw", "New 2D Project"), name = d.field("name", ""), rate = d.pick("rate", [12, 24, 30, 60].map((n) => [String(n), `${n} pictures a second`]), "24");
	d.row("Name", name); const where = make("div", "hint"); where.dataset["flat"] = "where"; const s = stageRows(d, newStage(), true, (pixel) => { rate.value = pixel ? "12" : "24"; }); d.row("Frame Rate", rate); d.box.append(where, s.says);
	return d.ask(name, () => {
		const n = app.checkAnimName(name.value), typed = name.value.trim() !== "", stage = s.read();
		name.classList.toggle("bad", typed && !n.ok);
		where.textContent = n.ok ? `${root}\\${n.name}\\${n.name}.r6draw` : typed ? n.error : `in ${root}`;
		return n.ok && stage ? { name: n.name, doc: flatDoc(app.newScene(n.name, { fps: Number(rate.value) }), withStage({ stage: newStage(), layers: [] }, stage).stage) } : null;
	});
}
export async function stageSettings() {
	const tab = app.tabs.active(), { store } = tab;
	if (!isFlat(store.doc) || document.querySelector("[data-dialog=stage]")) return;
	const d = dialog("stage", "2D Stage Settings"), s = stageRows(d, store.doc.stage); d.box.append(make("div", "hint", "Pictures and drawings keep their place, counted from the top left corner."), s.says);
	const got = await d.ask(s.size, s.read);
	if (got) store.apply((doc) => isFlat(doc) ? withStage(doc, got.pixel && !isPixel(doc) ? { ...got, colors: coloursFor(doc) } : got) : doc, "2D stage settings");
}

// --- the Layer panel ---
const panel = document.querySelector("[data-panel=layer]"), head = make("div", "flat-head");
const button = (row, action, text, title, run) => { const b = make("button", "btn", text); b.dataset["action"] = action; b.title = title; b.addEventListener("click", () => { b.blur(); run(); }); row.append(b); return b; };
const rows = [0, 1, 2].map(() => { const r = make("div", "row"); head.append(r); return r; });
button(rows[0], "import-picture", "Import Pictures…", "Add pictures (PNG, JPG or WebP) on top, in the middle of the stage", () => void importPictures());
button(rows[2], "import-series", "Import Series…", "Numbered pictures (walk_01, walk_02, …) as the frames of a new drawing", () => void importSeries());
button(rows[0], "new-drawing", "New Drawing", "An empty drawing on top, to draw on frame by frame", newDrawing);
const order = [["front", "To Front", "Bring the selected layer in front of all others (Ctrl+Shift+])"], ["forward", "Forward", "Bring the selected layer one step to the front (Ctrl+])"], ["backward", "Backward", "Send the selected layer one step to the back (Ctrl+[)"], ["back", "To Back", "Send the selected layer behind all others (Ctrl+Shift+[)"]].map(([how, text, title]) => [how, button(rows[1], `order-${how}`, text, title, () => arrange(how))]);
button(rows[2], "stage-settings", "Stage Settings…", "The stage's style, size and background", () => void stageSettings());
const ghosts = button(rows[2], "ghosts", "Onion Skin", "Show the frames before (orange) and after (blue) through the one you draw on (how many: View > Onion Skin Settings…)", () => app.setOnionSettings({ on: !app.onionSettings().on }));
const haunted = () => { const { on } = app.onionSettings(); ghosts.classList.toggle("on", on); ghosts.setAttribute("aria-pressed", String(on)); };
app.onOnionChange(haunted); haunted();
panel.querySelector("h2").after(head);
const refresh = () => {
	const { doc } = app.store, flat = isFlat(doc);
	document.body.classList.toggle("flat", flat);
	if (!flat) return;
	const i = doc.layers.findIndex((l) => l.id === app.store.selection.layer), last = doc.layers.length - 1;
	for (const [how, b] of order) b.disabled = i < 0 || (how === "front" || how === "forward" ? i === 0 : i === last);
};
app.store.on("doc", refresh); app.store.on("selection", refresh); refresh();
/** What the picture is, under its numbers. */
export function pictureRows(body, layer) {
	if (layer.kind !== "picture") return null;
	const row = make("div", "row"); row.append(make("label", "lbl", "Picture"), make("span", "flat-size", `${layer.w} × ${layer.h}`)); body.append(row);
	return () => { };
}

// --- the timeline's rows: shown, locked, and dragged into another order ---
for (const [name, key, words] of [["eye", "visible", ["hide", "show"]], ["lock", "locked", ["unlock", "lock"]]]) addSweepColumn({
	name, selector: `[data-${name}]:not([data-hidden])`, id: (b) => b.dataset[name], on: (doc, id) => !!doc.layers.find((l) => l.id === id)?.[key], look: (b, on) => b.classList.toggle("off", !on),
	set: (doc, ids, on) => ids.reduce((d, id) => withFlag(d, id, key, on), doc), label: (n, on) => `${words[+on]} ${n === 1 ? "layer" : `${n} layers`}`
});
export function layerRow(row, layer, store) {
	if (layer.kind !== "picture" && !isInk(layer)) return;
	const flag = (key, on, title) => {
		const b = make("button", "tl-switch ico"); b.dataset[key === "visible" ? "eye" : "lock"] = layer.id; b.classList.toggle("off", !on); b.title = title; b.setAttribute("aria-pressed", String(on));
		b.addEventListener("click", () => { b.blur(); store.apply((d) => isFlat(d) ? withFlag(d, layer.id, key, !on) : d, key === "visible" ? on ? "hide layer" : "show layer" : on ? "unlock layer" : "lock layer"); });
		return b;
	};
	row.classList.toggle("unseen", !layer.visible);
	row.querySelector(".parent-select").before(flag("visible", layer.visible, layer.visible ? "Hide" : "Show"), flag("locked", layer.locked, layer.locked ? "Unlock" : "Lock: it can't be picked or dragged on the stage"));
}
const list = document.querySelector(".tl-rows"), line = make("div", "flat-drop"); line.hidden = true; list.parentNode.append(line);
list.addEventListener("pointerdown", (e) => {
	const { store } = app.tabs.active(), row = e.target.closest?.(".tl-row.layer");
	if (e.button !== 0 || !row || !isFlat(store.doc) || e.target.closest("button,select,input,.twirl")) return;
	const id = row.querySelector("[data-name]").dataset["name"], y0 = e.clientY, x0 = e.clientX; let to = null, on = false;
	const place = (y) => {
		// each layer with the rows of its numbers; the line goes above the one whose first half the pointer is over
		const all = [...list.querySelectorAll(".tl-row.layer")].map((r) => [r.querySelector("[data-name]").dataset["name"], r.getBoundingClientRect().top]), end = list.lastElementChild.getBoundingClientRect().bottom;
		const at = all.findIndex(([, top], i) => y < (top + (all[i + 1]?.[1] ?? end)) / 2), layers = store.doc.layers;
		to = at < 0 ? layers.findIndex((l) => l.id === all.at(-1)[0]) + 1 : layers.findIndex((l) => l.id === all[at][0]);
		const box = list.parentNode.getBoundingClientRect(); line.hidden = false; line.style.top = `${Math.min(box.height - 2, Math.max(0, (at < 0 ? end : all[at][1]) - box.top - 1))}px`;
	};
	const move = (m) => { if (!on && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return; on = true; document.body.classList.add("flat-dragging"); place(m.clientY); };
	const off = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", off); removeEventListener("keydown", key, true); line.hidden = true; document.body.classList.remove("flat-dragging"); };
	const up = () => {
		off(); if (!on || to === null) return;
		store.apply((d) => isFlat(d) ? movedTo(d, id, to) : d, "order layers"); store.setSelection({ keys: [], layer: id, props: [] });
	};
	const key = (k) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); off(); } };
	addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", off); addEventListener("keydown", key, true);
});
export const warning = (l) => why(l);
