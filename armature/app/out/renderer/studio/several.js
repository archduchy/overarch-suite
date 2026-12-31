// What one does with several chosen things besides dragging them (1.2.0, docs/120-several.md): Select All, the arrow keys, typed numbers, delete, copy and paste of
// whole layers, "5 selected" above the fields, and Turn round in the view's bar. Who is meant and how it is written: group.js.
import { app } from "./app.js";
import * as G from "../../shared/group.mjs";
import { isFlat, poseOf } from "../../shared/flat.mjs";
import { valueOr } from "../../shared/kinds.mjs";
import { free } from "./box-select.js";
import { above, chosenThings, hiddenNow, layerOf, onTurnRound, placesOfThings, setTurnRound, turnRound, writer } from "./group.js";
import { placesOf } from "./flat-paint.js";
import { copies } from "./twin.js";

const S = app.severalParts, { store } = app, say = (text) => app.timeline.notice(text), XYZ = ["x", "y", "z"];
const open = (doc, id) => { const l = app.isScene(doc) ? layerOf(doc, id) : null; return !l || l.locked !== true && !(isFlat(doc) && l.visible === false); };

/** Ctrl+Shift+A: every layer, or every part of a character; no camera, nothing hidden or locked. The main one stays the main one. */
export function selectAllLayers() {
	const rows = free(hiddenNow), was = store.selection.layer; if (!rows.length) return say("There is nothing to select: every layer is hidden, locked or a camera");
	S.chooseRows(store, rows, rows.includes(was) ? was : rows[0]);
}

// --- delete, copy, paste ---
/** The whole layers that are chosen as such (not by their keys or single properties), or null. */
export function wholeLayers() {
	const { doc, selection } = store; if (!app.isScene(doc) || selection.layer === null || selection.keys.length) return null;
	if (selection.props.length && !S.chosenWhole(selection)) return null; const rows = chosenThings(); return rows.length && rows.every((id) => doc.layers.some((l) => l.id === id)) ? rows : null;
}
/** Delete with several whole layers chosen: all of them, in one step. True when it did (or said why not). */
export function deleteChosen() {
	const { doc, selection } = store; if (!app.isScene(doc) || !S.chosenWhole(selection)) return false; const rows = wholeLayers();
	if (!rows) { say("A model's bones can't be deleted: select whole layers only"); return true; }
	store.apply((d) => rows.reduce((x, id) => S.removeLayer(x, id), d), "delete layers"); store.setSelection({ keys: [], layer: null, props: [] }); return true;
}
/** What Ctrl+C took when no key was selected: { store, ids }. Copied keys take its place, and the other way round. */
let taken = null;
export const layersTaken = () => taken !== null && taken.store === store.current() && taken.ids.some((id) => store.doc.layers?.some((l) => l.id === id));
export const forgetLayers = () => { taken = null; };
export function copyLayers() { const ids = wholeLayers(); if (!ids) return false; taken = { store: store.current(), ids }; say(`Copied ${ids.length === 1 ? store.doc.layers.find((l) => l.id === ids[0]).name : `${ids.length} layers`}`); return true; }
export function pasteLayers() { if (!layersTaken()) return false; copies(taken.ids.filter((id) => store.doc.layers.some((l) => l.id === id)), "Paste", "paste"); return true; }

// --- the arrow keys ---
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }; let held = null;
/** The world's axes that lie nearest to right and up on the screen. */
function screenAxes(view) {
	const m = view.camera.matrixWorld.elements, most = (k, not = -1) => [0, 1, 2].filter((i) => i !== not).reduce((a, i) => Math.abs(m[k + i]) > Math.abs(m[k + a]) + 1e-6 ? i : a, not === 0 ? 1 : 0), along = (k, i) => [0, 1, 2].map((n) => n === i ? Math.sign(m[k + i]) || 1 : 0), r = most(0);
	return [along(0, r), along(4, most(4, r))];
}
/** One press: 1 pixel in 2D, 0.1 stud in 3D; with Shift ten times that. A key that is held is one step to undo. False when there is nothing to move. */
export function moveBy(x, y, group) {
	const { doc, time } = store, rows = chosenThings().filter((id) => open(doc, id)); if (!rows.length) return false;
	if (isFlat(doc)) {
		const roots = G.rootsOf(rows, (id) => above(doc, id)).filter((id) => doc.layers.some((l) => l.id === id)), spots = placesOf(doc, time), write = writer(doc, roots, time); if (!roots.length) return false;
		const made = write((small, id) => { const by = offsetIn(doc, spots, id, [x, -y]); return ["x", "y"].reduce((d, c, i) => Math.abs(by[i]) > 1e-9 ? app.setValue(d, `${id}.position.${c}`, time, two(app.valueAt(doc, `${id}.position.${c}`, time) + by[i])) : d, small); });
		store.apply(() => made ?? { ...doc }, label(doc, roots), group); return true;
	}
	const { view, spots } = placesOfThings(rows); if (!view.shown() || !spots.size) return false;
	const roots = G.rootsOf([...spots.keys()], (id) => above(doc, id)), [right, up] = screenAxes(view), d = [0, 1, 2].map((i) => (right[i] * x + up[i] * y) / 10), write = writer(doc, roots, time);
	const made = write((small, id) => { const s = spots.get(id), p = G.add(s.p, G.turned(s.back, d)).map((v) => Number(v.toFixed(9))); return app.isScene(doc) ? S.setSceneTranslation(small, id, time, p) : S.setTranslation(small, id, time, p); });
	store.apply(() => made ?? { ...doc }, label(doc, roots), group); return true;
}
const label = (doc, ids) => `move ${ids.length > 1 ? `${ids.length} ${app.isScene(doc) ? "layers" : "parts"}` : app.layerDefs(doc).find((l) => l.id === ids[0])?.label ?? ids[0]}`;
const two = (v) => Number(v.toFixed(2)) + 0;
/** A way on the stage, seen from what a 2D layer hangs from. */
export function offsetIn(doc, spots, id, d) {
	const up = doc.layers.find((l) => l.id === id)?.parent, m = up && spots.get(up.layer ?? up); if (!m) return d;
	const D = m[0] * m[3] - m[1] * m[2]; return Math.abs(D) < 1e-12 ? [0, 0] : [(m[3] * d[0] - m[2] * d[1]) / D, (m[0] * d[1] - m[1] * d[0]) / D];
}
window.addEventListener("keydown", (e) => {
	const way = ARROWS[e.key]; if (!way || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || store.selection.keys.length || app.isPlaying()) return;
	if (e.target instanceof Element && e.target.closest("input,select,textarea,[contenteditable],[role=slider],[role=menu],[role=listbox],.key-menu,.menu,.modal") || document.querySelector(".modal,.key-menu:not(.leaving)") || document.body.classList.contains("settings")) return;
	if (window.Look.bound({ key: e.key, code: e.code, ctrl: false, shift: e.shiftKey, alt: false, target: e.target instanceof Element ? e.target : null }) || window.Look.rests(e, false)) return;
	if (!e.repeat || held?.key !== e.key || held.store !== store.current()) held = { key: e.key, store: store.current(), group: {} };
	const k = e.shiftKey ? 10 : 1; if (moveBy(way[0] * k, way[1] * k, held.group)) e.preventDefault();
});
window.addEventListener("keyup", (e) => { if (held?.key === e.key) held = null; });

// --- a number typed or dragged in the panel ---
const begun = new WeakMap(); // per scrub: how things were when it began
/**
 * The main one's number `id` becomes v; the others that are chosen go the same way: Position by the same distance in the world, Rotation by the same angle, Scale by
 * the same factor. Gives the finished document, or undefined when only the main one is meant.
 */
export function severalValue(d, id, t, v, group) {
	const from = group && begun.get(group) || begin(d, id, t); if (!from) return undefined; if (group) begun.set(group, from);
	const { doc, row, prop, c, was, spots, write } = from, k = c === undefined ? "" : `.${c}`, by = v - was; if (by === 0) return doc;
	if (prop === "position") {
		const i = XYZ.indexOf(c), way = from.flat ? [0, 0] : [0, 0, 0]; way[i] = by; const up = spots.get(row), far = from.flat ? out(up, way) : G.turned(up.parent.r, way);
		return write((small, x) => { const q = from.flat ? offsetIn(doc, spots.all, x, far) : G.turned(spots.get(x).back, far); return x === row ? app.setValue(small, id, t, v) : q.reduce((y, n, j) => Math.abs(n) < 1e-9 ? y : app.setValue(y, `${x}.position.${XYZ[j]}`, t, tidy(app.valueAt(doc, `${x}.position.${XYZ[j]}`, t) + n)), small); }) ?? { ...d };
	}
	return write((small, x) => { const own = `${x}.${prop}${k}`, now = valueOr(doc, own, t, prop === "scale" ? 1 : 0); return app.setValue(small, own, t, x === row ? v : prop === "scale" ? was ? G.sized(now, v / was) : now : tidy(now + by)); }) ?? { ...d };
}
const tidy = (v) => Number(v.toFixed(6)) + 0, out = (m, d) => m ? [m[0] * d[0] + m[2] * d[1], m[1] * d[0] + m[3] * d[1]] : d;
function begin(d, id, t) {
	const [row, prop, c] = id.split("."); if (d !== store.doc || t !== store.time || !app.isScene(d) || !["position", "rotation", "scale"].includes(prop)) return null;
	const flat = isFlat(d), rows = chosenThings().filter((x) => x === row || open(d, x)); if (rows.length < 2 || !rows.includes(row)) return null;
	let spots; if (flat) { const all = placesOf(d, t), up = d.layers.find((l) => l.id === row)?.parent; spots = new Map([[row, up ? all.get(up.layer ?? up) : null]]); spots.all = all; } else ({ spots } = placesOfThings(rows)); if (!flat && prop === "position" && !spots.has(row)) return null;
	const over = new Set(); for (let up = above(d, row); up !== null && up !== undefined && !over.has(up); up = above(d, up)) over.add(up);
	// a size isn't handed on in 3D, so there everyone grows himself; the rest goes for those that aren't moved by another one
	const list = (prop === "scale" && !flat ? rows : [...new Set([row, ...G.rootsOf(rows, (x) => above(d, x))])]).filter((x) => x === row || !over.has(x)).filter((x) => app.layerDefs(d).find((l) => l.id === x)?.props.some((p) => p.id === prop && (c === undefined ? !p.channels.length : p.channels.includes(c))) && (flat || prop !== "position" || spots.has(x)));
	return list.length < 2 ? null : { doc: d, flat, row, prop, c, was: app.valueAt(d, id, t), spots, write: writer(d, list, t) };
}

// --- signs: how many are chosen, and what they turn round ---
const count = () => { const n = document.createElement("p"); n.className = "several-count"; n.hidden = true; return n; }, inLayer = count(), inPose = count();
document.querySelector('[data-panel="layer"] .layer-body')?.before(inLayer); document.querySelector('[data-panel="pose"] h2')?.after(inPose);
const bar = document.querySelector(".vp-toolbar"), box = document.createElement("div"), word = document.createElement("span"), seg = document.createElement("div");
box.className = "turn-round"; box.hidden = true; word.textContent = "Turn round"; seg.className = "seg"; box.append(word, seg);
const button = (how, text, title) => { const b = document.createElement("button"); b.dataset.turnRound = how; b.textContent = text; b.title = title; b.addEventListener("click", () => { setTurnRound(how); b.blur(); }); seg.append(b); return b; };
const middle = button("middle", "Middle", "What is selected turns and grows about its middle, as one"), own = button("own", "Each Own", "Each selected thing turns and grows about its own point");
bar?.append(box);
function signs() {
	const { doc } = store, rows = chosenThings(), n = rows.length, scene = app.isScene(doc), text = n > 1 ? `${n} selected` : "";
	for (const [el, on] of [[inLayer, scene], [inPose, !scene]]) { const show = on && n > 1; if (el.hidden === show) el.hidden = !show; if (show && el.textContent !== text) el.textContent = text; }
	// joints always turn about themselves: for them there is nothing to choose
	const whole = n > 1 && scene && rows.filter((id) => doc.layers.some((l) => l.id === id)).length > 1; if (box.hidden === whole) box.hidden = !whole;
	window.Look.choose(seg, turnRound() === "own" ? own : middle);
}
for (const e of ["doc", "selection"]) store.on(e, signs); app.tabs.on("switch", signs); onTurnRound(signs); signs();
