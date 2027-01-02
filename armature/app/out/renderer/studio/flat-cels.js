// The frames of a drawing: their strip in the timeline (drag one to move it, its right edge to hold it longer), and what the keys and the Layer panel do with them.
import { app } from "./app.js";
import { celAt, endOf, heldCel, isInk, movedCel, withCel, withoutCel } from "../../shared/curves2d.mjs";
import { isFlat, withDrawing } from "../../shared/flat.mjs";

const layerIn = (doc, id) => doc.layers?.find((l) => l.id === id && isInk(l)) ?? null;
/** The strips, drawn by the timeline with its own sizes and colours: { rowTop, timeX, C }. */
export function drawCels(ctx, g, s, { rowTop, timeX, C }) {
	if (!isFlat(s.doc)) return;
	s.rows.forEach((r, i) => {
		const l = r.kind === "layer" ? layerIn(s.doc, r.layer) : null, y = rowTop(g, i); if (!l || y + 22 < 40 || y > g.height) return;
		const fill = s.selLayer === l.id ? C.barSel : C.bar; ctx.lineWidth = 1; let last = -Infinity;
		l.cels.forEach((c, k) => {
			const a = Math.round(timeX(g, c.t)), b = Math.round(timeX(g, endOf(s.doc, l, k))); if (b < 0 || a > g.width || b <= last) return; // out of sight, or no wider than what is drawn already
			last = b; const w = Math.max(1, b - a - (b - a > 8 ? 2 : 1));
			if (c.art.length) { ctx.fillStyle = fill; ctx.fillRect(a, y + 3, w, 15); }
			if (w > 2) { ctx.strokeStyle = C.barEdge; ctx.strokeRect(a + .5, y + 3.5, w - 1, 14); }
		});
	});
}
/** The frame under the pointer: { layer, i, edge } (edge: its right end), or null. */
export function celUnder(rows, g, x, y, { rowTop, timeX }) {
	if (y > g.height) return null;
	const { doc } = app.store; if (!isFlat(doc)) return null;
	for (const [n, r] of rows.entries()) {
		const top = rowTop(g, n); if (r.kind !== "layer" || top < 29 || y < top || y >= top + 22) continue;
		const l = layerIn(doc, r.layer); if (!l) return null;
		for (let i = l.cels.length - 1; i >= 0; i--) {
			const a = timeX(g, l.cels[i].t), b = timeX(g, endOf(doc, l, i)), hold = Math.min(5, (b - a) / 3); if (x < a - (i ? hold : 0)) continue;
			if (i && x < a + Math.min(2, hold)) return { layer: l.id, i: i - 1, edge: true };
			return x <= b ? { layer: l.id, i, edge: l.cels[i + 1] !== undefined && x > b - hold } : null;
		}
		return null;
	}
	return null;
}
/** A press on a frame: a click goes there. `timeAt` gives the time under the pointer; follow and snapshotGesture are the timeline's own. */
export function pressCel({ layer, i, edge }, e, { timeAt, follow, snapshotGesture }) {
	const { store } = app.tabs.active(), t0 = timeAt(e), gesture = snapshotGesture(store, edge ? "hold frame" : "move frame"), l = layerIn(gesture.start, layer), { art } = l.cels[i]; let on = false, off = false;
	store.setSelection({ keys: [], layer, props: [] });
	follow(e, (m) => {
		if (!gesture.alive()) return; on = true; const t = timeAt(m);
		gesture.apply(edge ? heldCel(gesture.start, layer, i, t - t0) : movedCel(gesture.start, layer, i, t - t0, t));
	}, () => {
		if (off || !isFlat(store.doc)) return;
		const now = layerIn(store.doc, layer), k = on && !edge ? now?.cels.findIndex((c) => c.art === art) ?? -1 : i;
		if (now?.cels[k] && (!on || !edge)) store.setTime(Math.min(store.doc.comp.length, now.cels[k].t));
	}, undefined, () => { off = true; gesture.back(); });
}

const say = (text) => app.timeline.notice(text, 5000);
/** The drawing the frame buttons work on: the picked one, else the only one there is. */
export function frameLayer(store = app.store) {
	if (!isFlat(store.doc)) return null;
	const all = store.doc.layers.filter(isInk); return all.find((l) => l.id === store.selection.layer) ?? (all.length === 1 ? all[0] : null);
}
const chosen = () => { const { store } = app, l = frameLayer(); if (!l && isFlat(store.doc)) say(store.doc.layers.some(isInk) ? "Pick a drawing first" : "There is no drawing yet. Draw with the brush, or press New Drawing"); return l; };
export function newDrawing() {
	const { store } = app; if (!isFlat(store.doc)) return;
	const made = withDrawing(store.doc, app.nextNumber); if (typeof made === "string") return say(made);
	store.apply(() => made.doc, "new drawing"); store.setSelection({ keys: [], layer: made.id, props: [] });
}
export function newFrame(copy) {
	const { store } = app, l = chosen(); if (!l) return;
	const got = withCel(store.doc, l.id, store.time, copy); if (typeof got === "string") return say(got);
	store.apply(() => got.doc, copy ? "duplicate frame" : "new frame"); store.setTime(got.t);
	const past = layerIn(got.doc, l.id).cels.filter((c) => c.t > got.doc.comp.length + 1e-6).length; if (past) say(`${past === 1 ? "One frame lies" : `${past} frames lie`} past the end now. A longer animation shows ${past === 1 ? "it" : "them"} (Composition Settings)`);
}
export function deleteFrame() { const { store } = app, l = chosen(); if (l) { if (celAt(l, store.time) < 0) return say("No frame is shown here"); store.apply((d) => withoutCel(d, l.id, store.time), "delete frame"); } }
export function holdFrame(by) {
	const { store } = app, l = chosen(); if (!l) return; const i = celAt(l, store.time); if (i < 0) return say("No frame is shown here");
	if (!l.cels[i + 1]) return say("The last frame is held to the end");
	const next = heldCel(store.doc, l.id, i, by / store.doc.comp.fps); if (next === store.doc) return say(by > 0 ? "The frames after this one reach the end" : "A frame is held for one picture at least");
	store.apply(() => next, by > 0 ? "hold longer" : "hold shorter");
}

const make = (tag, cls = "", text = "") => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
/** The frames above a drawing's numbers in the Layer panel. Gives what keeps them right. */
export function frameRows(body, layer) {
	if (!isInk(layer)) return null;
	const button = (row, action, text, title, run) => { const b = make("button", "btn", text); b.dataset["action"] = action; b.title = title; b.addEventListener("click", () => { b.blur(); run(); }); row.append(b); return b; };
	const says = make("div", "row"), what = make("span", "flat-size"); what.dataset["flat"] = "frame"; says.append(make("label", "lbl", "Frame"), what);
	const one = make("div", "row flat-frames"), two = make("div", "row flat-frames");
	button(one, "frame-new", "New Frame", "An empty frame at the playhead; the one before it is held until then (F7)", () => newFrame(false));
	button(one, "frame-copy", "Duplicate", "A frame at the playhead with the same drawing (F6)", () => newFrame(true));
	const gone = button(one, "frame-delete", "Delete", "Delete the frame at the playhead (Shift+F7)", deleteFrame);
	const more = button(two, "frame-longer", "Hold Longer", "Show this frame one picture longer; the later ones move along (F5)", () => holdFrame(1)), less = button(two, "frame-shorter", "Hold Shorter", "Show this frame one picture less (Shift+F5)", () => holdFrame(-1));
	body.prepend(says, one, two); // above the numbers: they are used all the time
	return (l) => {
		const { store } = app, i = isInk(l) ? celAt(l, store.time) : -1, next = l.cels?.[i + 1], n = next && i >= 0 ? Math.round((next.t - l.cels[i].t) * store.doc.comp.fps) : 0;
		const text = i < 0 ? l.cels?.length ? "none here" : "none yet" : `${i + 1} of ${l.cels.length}, ${next ? `held for ${n}` : "held to the end"}`; if (what.textContent !== text) what.textContent = text;
		gone.disabled = i < 0; more.disabled = less.disabled = !next || i < 0; if (n <= 1) less.disabled = true;
	};
}
