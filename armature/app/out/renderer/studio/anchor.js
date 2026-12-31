// The anchor point in the window (1.2.0, docs/120-anchor.md): the mode in which the handle moves it (Y), its mark in the 3D view, the section "Anchor Point" and the commands. What moving
// it does to a file is in shared/anchor.mjs (scenes) and shared/flat.mjs (2D), where it sticks to in shared/anchor-spots.mjs; dragging it on the 2D stage is in flat-stage.js.
import { app, THREE } from "./app.js";
import { anchorOf, canAnchor as canHave, moved, told, turnOf } from "../../shared/anchor.mjs";
import { boxOf, spotOf, spots } from "../../shared/anchor-spots.mjs";
import { moves } from "../../shared/base.mjs";
import { anchorMoved, poseOf, startOf } from "../../shared/flat.mjs";
import { celAt, isInk } from "../../shared/curves2d.mjs";
import { boxOfArt } from "./flat-ink.js";
import { chosenThings } from "./group.js";
import { reveal } from "./fold.js";
import { kept } from "./effects-rest.js";

const S = app.severalParts, { store } = app, AXES = ["x", "y", "z"], SLOW = 24, STICK = 10, MARKS = 60, say = (text) => app.timeline.notice(text, 7000);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

// --- the choice for turned or sized things: new keyframes for Position, or none ---
const KEY = "r6anim.keepPositionKeys", heard = new Set(); let keep = false;
try { keep = localStorage.getItem(KEY) === "yes"; } catch { /* the usual way */ }
export const keepKeys = () => keep;
export function setKeepKeys(on) { keep = on; try { if (on) localStorage.setItem(KEY, "yes"); else localStorage.removeItem(KEY); } catch { /* only for now, then */ } for (const f of heard) f(); }

// --- whose anchor ---
const layerNow = (doc, id) => doc.layers?.find((l) => l.id === id), able = (doc, l) => l !== undefined && (app.isFlat(doc) ? !l.locked : canHave(l));
/** The chosen layers whose anchor can be moved, the main one first. */
function chosen(doc = store.doc) {
	if (!app.isScene(doc)) return []; const { layer } = store.selection, rows = chosenThings(doc);
	return [...new Set([...rows.includes(layer) || !rows.length ? [layer] : [], ...rows])].map((id) => layerNow(doc, id)).filter((l) => able(doc, l));
}
export const canAnchor = () => chosen().length > 0;
export const anchorMode = () => S.handleMode() === "anchor";

// --- moving it ---
/**
 * One movement, from the document as it was at its start: to(list) gives the document with these anchors, list: [id, where] pairs. The thing stays where it is at every moment; when
 * working that out takes too long for a drag it stays so at the playhead only (never with `whole`), until done() gives the finished one (null when to() has given it already).
 */
export function movement(doc, t, { whole = false } = {}) {
	const flat = app.isFlat(doc); let slow = false, last = null, sum = null;
	const all = (list, quick) => {
		const how = { keep, quick, t }; let d = doc; sum = { added: 0, off: 0, kept: false };
		for (const [id, to] of list) { const r = flat ? anchorMoved(d, id, t, to, app.setValue, how) : moved(d, id, to, how); d = r.doc; sum = { added: sum.added + r.added, off: Math.max(sum.off, r.off), kept: sum.kept || r.kept === true, many: sum.many || r.many === true }; }
		return d;
	};
	return {
		to(list) { last = list; if (slow) return all(list, true); const from = performance.now(), d = all(list, false); slow = !whole && performance.now() - from > SLOW; return d; },
		done() { return slow && last ? all(last, false) : null; },
		/** What the owner should know of it: "" when nothing. */
		words() {
			if (!last || !sum) return ""; const shaken = last.some(([id]) => moves(doc, id, { from: 0, to: doc.comp.length }) !== null), text = told(sum, flat ? "pixels" : "studs", flat ? .05 : 1e-3);
			return [text, shaken ? "Its shake or effects turn it round the new point too." : ""].filter(Boolean).join(" ");
		}
	};
}
/** The end of a movement by hand: the finished document, as part of the same step, and the notice. */
export function finish(m, gesture) {
	if (!gesture.alive()) return; const d = m.done(); if (d) gesture.apply(kept(gesture.start, d)); if (store.doc !== gesture.start) tell(m);
}
let telling = 0;
function tell(m) { clearTimeout(telling); telling = setTimeout(() => { const text = m.words(); if (text) say(text); }, 150); }
/** All chosen ones at once, each to its own place; one step to undo. */
function put(where, label) {
	const doc = store.doc, t = store.time, list = chosen(doc).map((l) => [l.id, where(doc, l, t)]), here = list.filter(([, to]) => to); if (!list.length) return;
	if (!here.length) { say(app.isFlat(doc) ? "This drawing is empty here: it has no middle yet." : "The model isn't there, so its size isn't known."); return; }
	const m = movement(doc, t), next = m.to(here); if (next === doc) return; store.apply((d) => d === doc ? next : d, label); tell(m);
}
/** The place on a 2D layer that one of the words means, or null. */
function flatSpot(doc, l, t, word) {
	if (word === "reset") { const s = startOf(doc, l); return ["x", "y"].map((c) => s[`${l.id}.anchor.${c}`] ?? 0); }
	let b = null; if (isInk(l)) { const i = celAt(l, t); b = i < 0 ? null : boxOfArt(l.cels[i].art); } else b = [-l.w / 2, -l.h / 2, l.w / 2, l.h / 2];
	return b && [(b[0] + b[2]) / 2, word === "bottom" ? b[3] : (b[1] + b[3]) / 2];
}
const to = (word) => (doc, l, t) => app.isFlat(doc) ? flatSpot(doc, l, t, word) : spotOf(l, word);
export const anchorToMiddle = () => put(to("center"), "Center Anchor Point");
export const anchorToBottom = () => put(to("bottom"), "Anchor Point to the Bottom");
export const anchorReset = () => put(to("reset"), "Reset Anchor Point");
/** Y: the handle moves the anchor; pressed once more it turns again. */
export function anchorTool() {
	const { doc } = store; if (!app.isScene(doc)) { say("The parts of a character turn round their joints. In a scene, models, objects and nulls have an Anchor Point."); return; }
	const was = anchorMode(); if (app.isFlat(doc)) app.runCommand("toolSelect", app.commandCtx); // which leaves this mode
	if (was) { S.setHandleMode("rotate"); return; } S.setHandleMode("anchor");
	const l = layerNow(doc, store.selection.layer); if (store.selection.layer !== null && !able(doc, l)) say(app.isFlat(doc) ? `${l?.name ?? "This"} is locked.` : "Only models, objects and nulls have an Anchor Point."); else if (l) reveal("anchor");
}

// --- a typed or dragged number of a 2D layer's Anchor Point: Position goes along at every moment, as long as the anchor itself has no keyframes ---
const begun = new WeakMap(), NAME = /^(.+)\.anchor\.([xy])$/;
export function anchorValue(d, id, t, v, group) {
	const n = app.isFlat(d) ? NAME.exec(id) : null; if (!n) return undefined; const free = (l) => able(d, l) && !["x", "y"].some((c) => d.tracks[`${l.id}.anchor.${c}`]?.length), row = n[1], i = "xy".indexOf(n[2]);
	const l = layerNow(d, row); if (!l || !free(l)) return undefined;
	let b = group && begun.get(group); if (!b || b.last !== d) b = { doc: d, t, move: movement(d, t, { whole: true }) }; const by = v - poseOf(b.doc, row, b.t).a[i];
	b.rows ??= d === store.doc && chosenThings(d).includes(row) ? [...new Set([row, ...chosenThings(d).filter((x) => { const o = layerNow(d, x); return o !== undefined && free(o); })])] : [row];
	const next = b.move.to(b.rows.map((x) => { const a = [...poseOf(b.doc, x, b.t).a]; a[i] = x === row ? v : a[i] + by; return [x, a]; })); b.last = next; if (group) begun.set(group, b); tell(b.move); return next;
}

// --- in the 3D view ---
export function createAnchor(view) {
	const { store, stand, gizmoFrame, camera } = view, layer = el("div", "anchor-marks"), pool = [], v = new THREE.Vector3(); layer.setAttribute("aria-hidden", "true"); view.el.append(layer);
	const screen = (p) => { v.copy(p).project(camera); const r = view.canvas.getBoundingClientRect(); return v.z > 1 || v.z < -1 ? null : [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height, v.z]; };
	const m4 = (r, p) => new THREE.Matrix4().set(r[0], r[1], r[2], p[0], r[3], r[4], r[5], p[1], r[6], r[7], r[8], p[2], 0, 0, 0, 1);
	/** From the own measure of a thing to the world, as it is seen now, or null. */
	function inWorld(doc, l) {
		const frame = view.frame(), g = frame && S.sceneGizmoLocal(doc, frame, l.id); if (!g) return null; const size = AXES.map((c) => { const id = `${l.id}.scale.${c}`, s = l.kind === "null" ? 1 : S.shownAt(doc, id, store.time) || 1e-4; return Math.abs(s) < 1e-4 ? 1e-4 : s; }), q = g.q, a = anchorOf(l);
		const turn = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(q[1], q[2], q[3], q[0])).setPosition(...g.p);
		return m4(g.parent.r, g.parent.p).multiply(turn).multiply(new THREE.Matrix4().makeScale(...size)).multiply(new THREE.Matrix4().makeTranslation(-a[0], -a[1], -a[2]));
	}
	/** The places it sticks to as seen from the camera: those of the sides and corners that are turned away don't count, or a point of the front would jump to one behind it. */
	function inSight(l, inv) {
		const box = boxOf(l), e = camera.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv).toArray();
		return spots(l).filter((s) => !box || ["Center", "Bottom", "Zero Point"].includes(s.name) || s.at.some((v, i) => v === box[0][i] && e[i] <= v || v === box[1][i] && e[i] >= v));
	}
	/** What the handle is about in this mode: undefined = not in it, null = the chosen one has no anchor. */
	function wanted() {
		const { doc } = store; if (!anchorMode() || !app.isScene(doc) || app.isFlat(doc)) return undefined; const id = store.selection.layer, l = layerNow(doc, id);
		return canHave(l) && !view.hidden(id) && view.frame()?.nulls[id] ? { mode: "translate", layer: id, anchor: true } : null;
	}
	/** One drag of the handle. next(axis) gives the document with the anchor where the handle is, or where it sticks. */
	function begin(press, doc, t) {
		const l = layerNow(doc, store.selection.layer), m = inWorld(doc, l), inv = m.clone().invert(), was = anchorOf(l), box = boxOf(l), list = inSight(l, inv), go = movement(doc, t), own = S.handleSpace() === "local"; let at = press;
		const follow = (e) => { at = e; }, names = ["pointermove"]; for (const n of names) window.addEventListener(n, follow, true);
		const seen = (a) => screen(new THREE.Vector3(...a).applyMatrix4(m)), far = (p, q) => p && q ? Math.hypot(p[0] - q[0], p[1] - q[1]) : Infinity, fine = (n) => Number(n.toPrecision(6)) + 0;
		/** Where it sticks: with the middle of the handle to a place of the thing under the pointer, or to its surface; with an arrow or a square to its sides and its middle. */
		const stuck = (a, axis) => {
			if (at.ctrlKey) return null; const hand = [at.clientX, at.clientY];
			if (axis === "XYZ") {
				const near = list.map((s) => ({ s, p: seen(s.at) })).filter((x) => far(x.p, hand) <= STICK).sort((x, y) => Math.round((far(x.p, hand) - far(y.p, hand)) / 3) || x.p[2] - y.p[2])[0]; if (near) return near.s.at;
				const hit = view.surface(at.clientX, at.clientY, l.id); return hit ? hit.clone().applyMatrix4(inv).toArray().map(fine) : null;
			}
			if (!own || !box) return null; const here = seen(a);
			return a.map((n, i) => { if (!axis.includes("XYZ"[i])) return n; const to = [box[0][i], (box[0][i] + box[1][i]) / 2, box[1][i], 0].map((x) => ({ x, d: far(here, seen(a.map((y, j) => j === i ? x : y))) })).sort((p, q) => p.d - q.d)[0]; return to.d <= STICK * .8 ? to.x : n; });
		};
		return {
			what: `the anchor point of ${l.name}`,
			next(axis) {
				const a = stand.position.clone().applyMatrix4(gizmoFrame.matrix).applyMatrix4(inv).toArray(), free = a.map((n, i) => Math.abs(n - was[i]) < 1e-6 ? was[i] : fine(n)), to = stuck(free, axis ?? "XYZ") ?? free;
				view.sync(); return go.to([[l.id, to]]);
			},
			end(gesture) { for (const n of names) window.removeEventListener(n, follow, true); if (gesture) finish(go, gesture); }
		};
	}
	let was = [], world = [];
	/** The marks: a plain one at the anchor of everything that is chosen. */
	function place() {
		const { doc } = store, frame = view.frame(), on = view.shown() && app.isScene(doc) && !app.isFlat(doc), now = [doc, store.selection, frame, on, view.veils()];
		if (now.some((x, i) => x !== was[i])) { was = now; world = !on || !frame ? [] : chosen(doc).filter((l) => !view.hidden(l.id)).slice(0, MARKS).map((l) => { const g = S.sceneGizmoLocal(doc, frame, l.id); return g && new THREE.Vector3(...g.p).applyMatrix4(m4(g.parent.r, g.parent.p)); }).filter(Boolean); }
		while (pool.length < world.length) { const d = el("span", "anchor-mark"); pool.push(d); layer.append(d); }
		const r = view.canvas, w = r.clientWidth, h = r.clientHeight;
		pool.forEach((d, i) => {
			let to = ""; if (world[i]) { v.copy(world[i]).project(camera); if (v.z <= 1 && v.z >= -1) to = `translate(${((v.x + 1) / 2 * w).toFixed(1)}px,${((1 - v.y) / 2 * h).toFixed(1)}px)`; }
			if (d.dataset.at !== to) { d.dataset.at = to; d.hidden = to === ""; d.style.transform = to; }
		});
		layer.classList.toggle("on", anchorMode());
	}
	return { wanted, begin, place, spots: () => { const l = layerNow(store.doc, store.selection.layer); return inSight(l, inWorld(store.doc, l).invert()).map((s) => s.name); }, marks: () => pool.filter((d) => !d.hidden).map((d) => { const r = d.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }), seen: (a, id = store.selection.layer) => { const l = layerNow(store.doc, id), m = inWorld(store.doc, l); return screen(new THREE.Vector3(...a).applyMatrix4(m)); } };
}

// --- the section ---
export function createAnchorPanel(host) {
	const panel = el("section", "panel"); panel.dataset.panel = "anchor"; panel.append(el("h2", undefined, "Anchor Point"));
	const line = (label, tip, ...parts) => { const row = el("div", "row"), l = el("label", "lbl", label), box = el("div", "fields"); l.title = box.title = tip; box.append(...parts); row.append(l, box); panel.append(row); return row; };
	const first = () => chosen()[0];
	const fields = AXES.map((axis, i) => {
		let held = null; const change = (h, v) => { const by = v - h.was[i]; return h.move.to(h.list.map(([id, a], n) => [id, a.map((x, j) => j !== i ? x : n === 0 ? v : x + by)])); };
		const begin = (s) => { const l = chosen(s.doc); return { move: movement(s.doc, s.time), was: anchorOf(l[0]), list: l.map((x) => [x.id, anchorOf(x)]) }; };
		return app.numberField({
			value: 0, step: .01, decimals: 2, axis, name: `Anchor Point ${"XYZ"[i]}`, rest: () => 0,
			onScrubStart: () => { const s = app.pinStore(store); held = first() ? { gst: app.snapshotGesture(s, "set Anchor Point"), ...begin(s) } : null; },
			onScrubEnd: () => { if (held) finish(held.move, held.gst); held = null; },
			onScrubCancel: () => { if (held?.gst.alive()) held.gst.apply(held.gst.start); held = null; },
			onChange: (v) => { if (held?.gst.alive()) held.gst.apply(change(held, v)); },
			onEditStart: () => { const s = app.pinStore(store), doc = s.doc, h = first() ? begin(s) : null; return (v) => { if (!h) return; s.apply((d) => d === doc ? change(h, v) : d, "set Anchor Point"); tell(h.move); }; }
		});
	});
	const place = line("Place", "The point it turns and scales around, in its own measure from its zero point. The object stays where it is", ...fields.map((f) => f.el));
	const button = (action, text, tip, run) => { const b = el("button", "btn", text); b.type = "button"; b.dataset.anchor = action; b.title = tip; b.addEventListener("click", () => { b.blur(); run(); }); return b; };
	const row = el("div", "row anchor-to"); row.append(button("center", "Center", "The anchor point to the middle. Nothing moves", anchorToMiddle), button("bottom", "Bottom", "The anchor point to the middle of the bottom. Nothing moves", anchorToBottom), button("reset", "Reset", "Reset Anchor Point: back to where it was at first. Nothing moves", anchorReset)); panel.append(row);
	const sw = el("button", "switch"); sw.type = "button"; sw.dataset.anchor = "keep"; sw.setAttribute("role", "switch"); sw.setAttribute("aria-label", "Keep Position Keys"); sw.addEventListener("click", () => { setKeepKeys(!keep); sw.blur(); });
	line("Keep Position Keys", "Off: a thing that turns or changes its size gets the Position keyframes it needs to stay exactly where it is.\nOn: Position gets no new keyframes, and the thing stays where it is at those it has", sw).classList.add("anchor-keep");
	host.querySelector('[data-panel="effects"]').before(panel);
	let seen = [];
	function refresh() {
		const { doc, selection } = store; if (seen[0] === doc && seen[1] === selection && seen[2] === keep) return; seen = [doc, selection, keep];
		const list = chosen(doc), l = list[0], show = l ? "" : "none"; if (panel.style.display !== show) panel.style.display = show; if (!l) return;
		const flat = app.isFlat(doc); place.hidden = flat; if (!flat) { const a = anchorOf(l); fields.forEach((f, i) => { f.set(a[i]); f.el.dataset.anchor = AXES[i]; f.el.setAttribute("aria-label", `${l.name} Anchor Point ${"XYZ"[i]}`); }); }
		sw.setAttribute("aria-checked", String(keep));
	}
	for (const e of ["doc", "selection"]) store.on(e, refresh); app.tabs.on("switch", refresh); heard.add(refresh); refresh(); return panel;
}
