// The 2D stage in the window: it lies over the 3D view while a 2D project is shown. Click a picture to pick it, drag it, its corners, its sides or the knob above
// it; Alt-drag, or a drag in the Anchor Point mode (Y), moves the point it turns about. The wheel zooms; the middle or right button, or the left one with the hand, pushes the stage around. All it draws goes through flat-paint.js.
// With the brush, the eraser or the fill in hand the left button draws on the drawing that is picked (or the front one, or a new one).
import { app } from "./app.js";
import { back, isFlat, matrixOf, poseOf, put, times, withDrawing } from "../../shared/flat.mjs";
import { bare, quiet } from "../../shared/base.mjs";
import { celAt, FULL, INK, isInk, stroke, withArt, withItems } from "../../shared/curves2d.mjs";
import { look, onPictures } from "./flat-pictures.js";
import { paint, placesOf } from "./flat-paint.js";
import { boxOfArt, touches } from "./flat-ink.js";
import { filled, filledPixels } from "./flat-fill.js";
import { onTool, picked, tool } from "./flat-tools.js";
import { barRoom } from "./flat-colors.js";
import { gridFor, touchesPixels } from "./flat-pixels.js";
import { isPixel, PIXEL, snapper, tipAt } from "../../shared/pixel.mjs";
import { boxOfGroup, flatGroup, holdOfGroup, pullGroup } from "./flat-group.js";
import { chooseMore, drawBox } from "./box-select.js";
import { takes } from "../../shared/group.mjs";
import { onTurnRound } from "./group.js";
import { anchorMode, finish as finishAnchor, movement } from "./anchor.js";
import { kept, restBegin, restEnd, shown } from "./effects-rest.js";

const host = document.getElementById("viewport"), div = document.createElement("div"), canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
div.className = "flat-stage"; canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", "2D stage"); div.append(canvas);
const bar = host.querySelector(".vp-toolbar"), zoomed = document.createElement("select");
zoomed.className = "view-select flat-zoom"; zoomed.title = "Size of the stage in the window (the wheel changes it too)"; zoomed.dataset["flat"] = "zoom"; bar.prepend(zoomed);
bar.before(div);
const ring = document.createElement("div"); ring.className = "flat-ring"; ring.hidden = true; div.append(ring);

const C = window.Look.colours({}, { ground: "--v3-bg", a: "--v3-check-a", b: "--v3-check-b", edge: "--v3-flat-edge", sel: "--v3-flat-sel", handle: "--v3-flat-handle", lost: "--v3-flat-lost", ink: "--v3-flat-lost-ink", before: "--v3-flat-before", after: "--v3-flat-after" });
const SMOOTH = [25, 50, 100, 200, 400], PIXELS = [100, 200, 400, 800, 1600], LEAST = .01, MOST = 64, KNOB = 24, MARGIN = 28, TOP = 44;
/** Pixel mode is shown at whole sizes only, or its pixels would come out uneven. */
const evenly = (doc, z) => isPixel(doc) && z > 1 ? Math.round(z) : z;
const views = new WeakMap(); // per tab: zoom (screen pixels for one of the stage; wish: before it was made whole) and the stage's point in the middle; no entry = the whole stage
let W = 0, H = 0, K = 1, waiting = 0, pushed = null, places = new Map();
let live = null, dragged = null, pushing = 0; // a stroke being drawn { id, items }; the layer being dragged; the view is on the move (a timer)
const tab = () => app.tabs.active(), clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Where the whole stage begins: below the bar with the tools. That stands in one row where all of it fits, with the size and the colour that some tools have, and else in two (look/app.css). */
let begin = { key: "", at: TOP };
function topOf(doc) {
	const key = `${W} ${K} ${isPixel(doc)}`, high = key !== begin.key && zoomed.offsetHeight; if (!high) return begin.at;
	const wide = (sel) => parseFloat(getComputedStyle(bar.querySelector(`.flat-tools ${sel}`)).width), parts = [zoomed.offsetWidth, bar.querySelector(".flat-tools .seg").offsetWidth, wide(".txt"), ...isPixel(doc) ? [] : [wide(".colour")]];
	const two = parts.reduce((a, b) => a + b + 4, -4) > host.clientWidth - 22; bar.classList.toggle("two", two); begin = { key, at: TOP + (two ? high + 4 : 0) }; return begin.at;
}
document.fonts.addEventListener("loadingdone", () => { begin.key = ""; draw(); });
/** The stage's place on the canvas, in screen pixels: whole pixels at its corner, so that a picture at 100 % is as sharp as its file. */
function baseOf() {
	const { store } = tab(), { width, height } = store.doc.stage, v = views.get(store), above = topOf(store.doc), high = H / K - above - barRoom(), below = clamp(high / 6, 8, MARGIN); // in a low view the edge below gives way before the page does
	const room = [Math.max(16, W - 2 * MARGIN * K), Math.max(16, (high - below) * K)], fit = clamp(Math.min(room[0] / width, room[1] / height), LEAST, MOST), z = evenly(store.doc, v?.zoom ?? (isPixel(store.doc) && fit > 1 ? Math.floor(fit) : fit));
	const at = v ? [W / 2 - v.x * z, H / 2 - v.y * z] : [(W - width * z) / 2, above * K + (room[1] - height * z) / 2];
	return [z, 0, 0, z, Math.round(at[0]), Math.round(at[1])];
}
/** The view is moving: until it rests, drawings are shown from one kept picture instead of being drawn anew for every step. */
const onTheMove = () => { clearTimeout(pushing); pushing = setTimeout(() => { pushing = 0; draw(); }, 140); };
function setZoom(z, about = [W / 2, H / 2]) {
	const { store } = tab(), b = baseOf(), wish = clamp(z, LEAST, MOST), next = evenly(store.doc, wish), p = put(back(b), about);
	views.set(store, { zoom: next, wish, x: p[0] + (W / 2 - about[0]) / next, y: p[1] + (H / 2 - about[1]) / next }); listZoom(); draw();
}
function listZoom() {
	const { store } = tab(); if (!isFlat(store.doc)) return;
	const STEPS = isPixel(store.doc) ? PIXELS : SMOOTH, v = views.get(store), now = v ? Math.round(evenly(store.doc, v.zoom) * 1000) / 10 : null, list = [["fit", "Fit"], ...STEPS.map((n) => [String(n), `${n} %`])];
	if (now !== null && !STEPS.includes(now)) list.push([String(now), `${now >= 10 ? Math.round(now) : now} %`]);
	if (zoomed.options.length !== list.length || list.some(([x], i) => zoomed.options[i].value !== x)) zoomed.replaceChildren(...list.map(([x, text]) => { const o = document.createElement("option"); o.value = x; o.textContent = text; return o; }));
	zoomed.value = now === null ? "fit" : String(now);
}
/** The whole stage in the window. */
export function stageFit() { if (!isFlat(tab().store.doc)) return; views.delete(tab().store); listZoom(); draw(); }
zoomed.addEventListener("change", () => { if (zoomed.value === "fit") stageFit(); else setZoom(Number(zoomed.value) / 100); zoomed.blur(); });

// --- drawing ---
let checks = null;
const pattern = () => {
	if (checks) return checks;
	const n = Math.round(8 * K), c = new OffscreenCanvas(2 * n, 2 * n), x = c.getContext("2d"); x.fillStyle = C.a; x.fillRect(0, 0, 2 * n, 2 * n); x.fillStyle = C.b; x.fillRect(0, 0, n, n); x.fillRect(n, n, n, n);
	return checks = ctx.createPattern(c, "repeat");
};
const layerNow = () => { const { doc, selection } = tab().store; return doc.layers.find((l) => l.id === selection.layer) ?? null; };
const free = (l) => l.visible && !l.locked;
/** The box of what a layer shows now, in its own pixels, or null when that is nothing. */
function sizesOf(l) {
	if (!isInk(l)) return [-l.w / 2, -l.h / 2, l.w / 2, l.h / 2];
	const i = celAt(l, tab().store.time); return i < 0 ? null : boxOfArt(l.cels[i].art);
}
/** A layer's box on the canvas, with the places to take hold of it, or null. */
function boxOf(l, base = baseOf()) {
	const at = l && places.get(l.id), size = at && sizesOf(l); if (!size) return null;
	const m = times(base, at), c = [(size[0] + size[2]) / 2, (size[1] + size[3]) / 2], half = [(size[2] - size[0]) / 2, (size[3] - size[1]) / 2], on = (x, y) => put(m, [c[0] + x * half[0], c[1] + y * half[1]]); if (!m.every(Number.isFinite)) return null;
	const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => on(x, y)), len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), across = len(corners[0], corners[1]), down = len(corners[1], corners[2]);
	const mid = on(0, 0), top = on(0, -1), far = Math.hypot(top[0] - mid[0], top[1] - mid[1]), up = far > .5 ? [(top[0] - mid[0]) / far, (top[1] - mid[1]) / far] : [0, -1];
	const holds = []; for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) holds.push({ x, y, at: on(x, y) });
	if (across > 32 * K) holds.push({ x: 0, y: -1, at: top }, { x: 0, y: 1, at: on(0, 1) }); if (down > 32 * K) holds.push({ x: -1, y: 0, at: on(-1, 0) }, { x: 1, y: 0, at: on(1, 0) });
	const t = tab().store.time, a = poseOf(shown(tab().store.doc), l.id, t).a;
	return { m, on, c, half, corners, holds, top, knob: [top[0] + up[0] * KNOB * K, top[1] + up[1] * KNOB * K], anchor: put(m, a), reach: clamp(Math.min(across, down) / 4, 4 * K, 9 * K) };
}
/** The box round several chosen layers, or null with one. */
const groupBox = (base = baseOf()) => { const g = flatGroup(); return g && boxOfGroup(g.rows.map((id) => boxOf(g.doc.layers.find((l) => l.id === id), base)).filter(Boolean), K, base); };
/** The drawing the tools work on: the picked one, else the front one that can be drawn on. */
function inkLayer(doc, picked = tab().store.selection.layer) { const l = doc.layers.find((l) => l.id === picked); return isInk(l) ? l : doc.layers.find((l) => isInk(l) && free(l)) ?? null; }
const PALE = [.35, .21, .126];
/** The frames before and after the one shown, as the ghosts are set. */
function ghostsOf(doc, t) {
	const o = app.onionSettings(), l = o.on && !app.isPlaying() ? inkLayer(doc) : null; if (!l) return null;
	const i = celAt(l, t), list = [];
	for (const [n, dir, color] of [[o.before, -1, C.before], [o.after, 1, C.after]]) for (let k = n; k > 0; k--) { const c = l.cels[i + dir * k]; if (c?.art.length) list.push({ art: c.art, color, alpha: PALE[k - 1] }); }
	return { id: l.id, list };
}
function drawNow() {
	waiting = 0; const { store } = tab(), doc = shown(store.doc); if (!isFlat(doc) || !W || !H) return;
	const base = baseOf(), [z, , , , x, y] = base, w = doc.stage.width * z, h = doc.stage.height * z;
	places = placesOf(doc, store.time);
	ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = C.ground; ctx.fillRect(0, 0, W, H);
	if (doc.stage.background === null) { ctx.fillStyle = pattern(); ctx.fillRect(x, y, w, h); }
	paint(ctx, doc, store.time, base, { places, background: doc.stage.background, lost: { fill: C.lost, ink: C.ink, font: window.Look.font }, live, ghosts: ghostsOf(doc, store.time), held: dragged, quick: pushing !== 0 });
	ctx.strokeStyle = C.edge; ctx.lineWidth = K; ctx.strokeRect(x - K / 2, y - K / 2, w + K, h + K);
	if (tool().name !== "select") return;
	const l = layerNow(), b = boxOf(l, base);
	for (const id of app.chosenRows(doc, store.selection)) { const c = id !== l?.id && boxOf(doc.layers.find((x) => x.id === id) ?? null, base); if (!c) continue; ctx.strokeStyle = C.sel; ctx.lineWidth = K; ctx.beginPath(); c.corners.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...p)); ctx.closePath(); ctx.stroke(); } // the others that are selected too: only an edge
	const all = groupBox(base);
	if (all) {
		ctx.strokeStyle = C.sel; ctx.lineWidth = K; if (b) { ctx.beginPath(); b.corners.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...p)); ctx.closePath(); ctx.stroke(); }
		ctx.lineWidth = 1.5 * K; ctx.beginPath(); all.corners.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...p)); ctx.closePath(); ctx.moveTo(...all.top); ctx.lineTo(...all.knob); ctx.stroke(); ctx.fillStyle = C.handle;
		for (const p of all.corners) { ctx.beginPath(); ctx.rect(p[0] - 4 * K, p[1] - 4 * K, 8 * K, 8 * K); ctx.fill(); ctx.stroke(); }
		ctx.beginPath(); ctx.arc(...all.knob, 5 * K, 0, 7); ctx.fill(); ctx.stroke();
		for (const id of app.chosenRows(doc, store.selection)) { const c = boxOf(doc.layers.find((x) => x.id === id) ?? null, base); if (c) anchorMark(c.anchor); } return;
	}
	if (!b) return;
	ctx.strokeStyle = C.sel; ctx.lineWidth = 1.5 * K; ctx.setLineDash(free(l) ? [] : [5 * K, 4 * K]); ctx.beginPath(); b.corners.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...p)); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
	if (!free(l)) return;
	ctx.beginPath(); ctx.moveTo(...b.top); ctx.lineTo(...b.knob); ctx.stroke();
	ctx.fillStyle = C.handle;
	for (const s of b.holds) { ctx.beginPath(); ctx.rect(s.at[0] - 4 * K, s.at[1] - 4 * K, 8 * K, 8 * K); ctx.fill(); ctx.stroke(); }
	ctx.beginPath(); ctx.arc(...b.knob, 5 * K, 0, 7); ctx.fill(); ctx.stroke();
	anchorMark(b.anchor);
}
/** The mark of the point a picture turns about; filled while it is what the pointer moves. */
function anchorMark([ax, ay]) {
	const r = 5 * K; ctx.beginPath(); ctx.arc(ax, ay, r * .7, 0, 7); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(ax + dx * r * .7, ay + dy * r * .7); ctx.lineTo(ax + dx * r * 1.6, ay + dy * r * 1.6); }
	ctx.strokeStyle = C.handle; ctx.lineWidth = 3.5 * K; ctx.stroke(); ctx.strokeStyle = C.sel; ctx.lineWidth = 1.5 * K; ctx.stroke();
	if (anchorMode()) { ctx.fillStyle = C.sel; ctx.beginPath(); ctx.arc(ax, ay, r * .7, 0, 7); ctx.fill(); }
}
const draw = () => { if (isFlat(tab().store.doc)) waiting ||= requestAnimationFrame(drawNow); };
const measure = () => {
	const r = host.getBoundingClientRect(), k = window.devicePixelRatio, w = Math.round(host.clientWidth * k), h = Math.round(host.clientHeight * k);
	if (!r.width || w === W && h === H && k === K) return;
	W = canvas.width = w; H = canvas.height = h; K = k; checks = null; canvas.style.width = `${w / k}px`; canvas.style.height = `${h / k}px`; listZoom();
	if (isFlat(tab().store.doc)) { cancelAnimationFrame(waiting); drawNow(); } // at once: a canvas with a new size is empty
};
new ResizeObserver(measure).observe(host); measure(); new ResizeObserver(draw).observe(bar);
window.Look.onTheme(() => { checks = null; draw(); }, false); // its colours are filled in just before
onPictures(draw); onTool(() => { ring.hidden = true; canvas.style.cursor = ""; draw(); }); onTurnRound(draw); app.severalParts.onHandlesChange(() => { canvas.style.cursor = ""; draw(); }); app.onOnionChange(draw); app.onPlayingChange(draw);
for (const e of ["doc", "time", "selection"]) app.store.on(e, draw);
app.tabs.on("switch", () => { pushed?.leave(); ring.hidden = true; listZoom(); measure(); });
app.store.on("doc", () => { if (zoomed.options.length === 0) listZoom(); });
listZoom(); draw();

// --- picking ---
const dot = new OffscreenCanvas(1, 1), dotted = dot.getContext("2d", { willReadFrequently: true });
/** Whether something of the picture is under p (canvas pixels): see-through parts let the click through. */
function hits(l, p, base) {
	const at = places.get(l.id), inv = at && back(times(base, at)); if (!inv) return false;
	const { doc, time } = tab().store;
	if (isInk(l)) { const i = celAt(l, time), m = times(base, at), r = 2.5 * K / Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])); return i >= 0 && (isPixel(doc) ? touchesPixels(doc.stage, l.cels[i].art, put(inv, p), r) : touches(l.cels[i].art, put(inv, p), r)); }
	const [x, y] = put(inv, p), u = x + l.w / 2, v = y + l.h / 2; if (!(u >= 0 && v >= 0 && u < l.w && v < l.h)) return false;
	const e = look(l.asset); if (e.state !== "ready") return true;
	dotted.clearRect(0, 0, 1, 1); dotted.drawImage(e.bitmap, Math.floor(u * e.w / l.w), Math.floor(v * e.h / l.h), 1, 1, 0, 0, 1, 1);
	return dotted.getImageData(0, 0, 1, 1).data[3] >= (isPixel(doc) ? PIXEL.clear : 9);
}
function topAt(p) {
	const { doc } = tab().store, base = baseOf(), [x, y] = put(back(base), p);
	if (!(x >= 0 && y >= 0 && x < doc.stage.width && y < doc.stage.height)) return null;
	return doc.layers.find((l) => free(l) && hits(l, p, base)) ?? null;
}
const inside = (l, p) => { const inv = back(times(baseOf(), places.get(l.id) ?? [0, 0, 0, 0, 0, 0])); if (!inv) return false; const [x, y] = put(inv, p), b = sizesOf(l); return b !== null && x >= b[0] && y >= b[1] && x <= b[2] && y <= b[3]; };
const near = (a, b, r) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= r;
/** What the pointer would take hold of on the picked picture; `alt`: the point it turns about, with Alt or in the Anchor Point mode. */
function holdAt(p, alt) {
	const all = alt ? null : groupBox(); if (all) { const over = flatGroup().rows.map((id) => tab().store.doc.layers.find((x) => x.id === id)).find((x) => inside(x, p)), h = holdOfGroup(all, p, K, over !== undefined); return h && { ...h, l: over ?? layerNow(), all }; }
	const l = layerNow(); if (!l || !free(l)) return null;
	const b = boxOf(l); if (!b) return null;
	if (alt) return inside(l, p) || near(p, b.anchor, 9 * K) ? { kind: "anchor", l, b } : null;
	if (near(p, b.knob, 9 * K)) return { kind: "turn", l, b };
	const s = b.holds.filter((s) => near(p, s.at, b.reach)).sort((a, c) => Math.hypot(a.at[0] - p[0], a.at[1] - p[1]) - Math.hypot(c.at[0] - p[0], c.at[1] - p[1]))[0];
	if (s) return { kind: "size", l, b, s };
	return inside(l, p) ? { kind: "move", l, b } : null;
}
const round = (v, n = 2) => Number(v.toFixed(n)) + 0, six = (v) => Number(clamp(Math.abs(v), .001, 1000).toPrecision(6)) * (v < 0 ? -1 : 1);

/** Gives `(p, shift)`, where a shake goes on top of what is dragged (`was` is what is seen, `under` what the keys say), which makes the project as it is with the pointer at p, from the way it was when the drag began. */
function pull({ kind, l, b, s }, p0) {
	const { store } = tab(), doc = shown(store.doc), t = store.time, was = poseOf(doc, l.id, t), under = quiet(doc) ? was : poseOf(bare(doc), l.id, t), base = baseOf(), up = l.parent && places.get(l.parent.layer ?? l.parent);
	const inv = back(times(base, up || [1, 0, 0, 1, 0, 0])); if (!inv) return null;
	const set = (d, id, v) => app.setValue(d, `${l.id}.${id}`, t, v), q0 = put(inv, p0);
	const rec = (d) => app.recorded(doc, d, t);
	if (kind === "move") return (p, shift) => {
		const q = put(inv, p); let dx = q[0] - q0[0], dy = q[1] - q0[1];
		if (shift) { if (Math.abs(p[0] - p0[0]) >= Math.abs(p[1] - p0[1])) dy = 0; else dx = 0; }
		if (!up) { dx = Math.round(dx); dy = Math.round(dy); }
		let d = doc; if (dx) d = set(d, "position.x", round(under.p[0] + dx)); if (dy) d = set(d, "position.y", round(under.p[1] + dy));
		return rec(d);
	};
	const angle = (q) => Math.atan2(q[1] - was.p[1], q[0] - was.p[0]) * 180 / Math.PI;
	if (kind === "turn") {
		let last = angle(q0), all = 0;
		return (p, shift) => {
			const now = angle(put(inv, p)); let by = now - last; by -= 360 * Math.round(by / 360); last = now; all += by;
			return rec(set(doc, "rotation", shift ? Math.round((under.turn + all) / 15) * 15 : round(under.turn + all, 1)));
		};
	}
	if (kind === "anchor") {
		const local = back(matrixOf(was)); if (!local) return null;
		const from = put(local, q0), way = movement(doc, t), to = (p, shift, free) => {
			const q = put(local, put(inv, p)), a = [was.a[0] + q[0] - from[0], was.a[1] + q[1] - from[1]];
			// the middle, the corners and the middles of the sides hold it a little
			if (!free) for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) if (near(put(b.m, a), b.on(x, y), 7 * K)) { a[0] = b.c[0] + x * b.half[0]; a[1] = b.c[1] + y * b.half[1]; }
			return way.to([[l.id, a.map((v) => round(v, 1))]]);
		};
		to.end = (gesture) => finishAnchor(way, gesture); return to;
	}
	// size: the handle follows the pointer, seen from the point the picture turns about
	const c = Math.cos(-was.turn * Math.PI / 180), n = Math.sin(-was.turn * Math.PI / 180), flat = (q) => { const x = q[0] - was.p[0], y = q[1] - was.p[1]; return [c * x - n * y, n * x + c * y]; };
	const L = [b.c[0] + s.x * b.half[0] - was.a[0], b.c[1] + s.y * b.half[1] - was.a[1]], hold = [L[0] * was.s[0], L[1] * was.s[1]], u0 = flat(q0), corner = s.x !== 0 && s.y !== 0, long = hold[0] ** 2 + hold[1] ** 2;
	const can = [s.x !== 0 && Math.abs(L[0]) > .01, s.y !== 0 && Math.abs(L[1]) > .01];
	return (p, shift) => {
		const u = flat(put(inv, p)), at = [hold[0] + u[0] - u0[0], hold[1] + u[1] - u0[1]]; let d = doc;
		if (corner && !shift && long > 1e-6) { const k = (at[0] * hold[0] + at[1] * hold[1]) / long; return rec(set(set(doc, "scale.x", six(was.s[0] * k)), "scale.y", six(was.s[1] * k))); }
		if (can[0]) d = set(d, "scale.x", six(at[0] / L[0])); if (can[1]) d = set(d, "scale.y", six(at[1] / L[1]));
		return rec(d);
	};
}

// --- the pointer ---
const at = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * K, (e.clientY - r.top) * K]; };
const LABEL = { move: "move", turn: "rotate", size: "scale", anchor: "move the anchor point of" };
const pick = (id) => { const s = tab().store; if (s.selection.layer !== id || s.selection.props.length || s.selection.keys.length) s.setSelection({ keys: [], layer: id, props: [] }); };
const CURSOR = { turn: "grab", move: "move", anchor: "crosshair" };
function cursor(e) {
	const { name } = tool(); if (name !== "select") { canvas.style.cursor = name === "hand" ? "grab" : "crosshair"; ringAt(e); return; }
	const p = at(e), hold = holdAt(p, e.altKey || anchorMode()); let c = hold ? CURSOR[hold.kind] : topAt(p) ? "pointer" : "";
	if (hold?.all) { if (hold.kind === "size") c = hold.corner % 2 ? "nesw-resize" : "nwse-resize"; canvas.style.cursor = c; return; }
	if (hold?.kind === "size") { const mid = hold.b.on(0, 0), a = (Math.atan2(hold.s.at[1] - mid[1], hold.s.at[0] - mid[0]) * 180 / Math.PI + 180 + 22.5) % 180; c = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][Math.floor(a / 45)]; }
	canvas.style.cursor = c;
}
/** The size of the brush round the pointer. */
function ringAt(e) {
	const t = tool(), { doc } = tab().store; if (t.name !== "brush" && t.name !== "eraser" || !isFlat(doc)) { ring.hidden = true; return; }
	const l = inkLayer(doc), m = l && places.get(l.id), r = canvas.getBoundingClientRect(); ring.classList.toggle("square", isPixel(doc));
	if (isPixel(doc)) {
		// round the pixels that it would draw
		const to = times(baseOf(), m ?? [1, 0, 0, 1, 0, 0]), inv = back(to); if (!inv) { ring.hidden = true; return; }
		const [x, y] = put(inv, at(e)).map((v) => tipAt(Math.floor(v) + .5, t.size)), c = [[0, 0], [t.size, 0], [t.size, t.size], [0, t.size]].map(([u, v]) => put(to, [x + u, y + v])), xs = c.map((p) => p[0] / K), ys = c.map((p) => p[1] / K), w = Math.min(...xs), h = Math.min(...ys);
		ring.hidden = false; ring.style.width = `${Math.max(3, Math.max(...xs) - w)}px`; ring.style.height = `${Math.max(3, Math.max(...ys) - h)}px`; ring.style.transform = `translate(${w}px,${h}px)`; return;
	}
	const k = baseOf()[0] / K * (m ? Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) : 1), d = Math.max(3, t.size * k);
	ring.hidden = false; ring.style.width = ring.style.height = `${d}px`; ring.style.transform = `translate(${e.clientX - r.left - d / 2}px,${e.clientY - r.top - d / 2}px)`;
}
div.addEventListener("pointerleave", () => { ring.hidden = true; });

// --- drawing with a tool ---
const say = (text) => { app.timeline.notice(text, 5000); return null; };
/** The colour of the picture at p, without the handles, the frames before and after, and what is seen through it; null where nothing is drawn. */
function colourAt(p) {
	const { doc, time } = tab().store, one = document.createElement("canvas"), on = (one.width = W, one.height = H, one.getContext("2d"));
	paint(on, doc, time, baseOf(), { places, background: doc.stage.background });
	const [r, g, bl, seen] = on.getImageData(Math.floor(p[0]), Math.floor(p[1]), 1, 1).data; return seen ? `#${[r, g, bl].map((v) => v.toString(16).padStart(2, "0")).join("")}` : null;
}
/** A stroke or a fill begins at p0: { move, end } or null. A stroke is one step to undo, and so is the drawing made for it when there was none. */
function startInk(e, p0) {
	const { store } = tab(), t = tool(), group = {}, rubs = e.button === 5 || t.name === "eraser", label = t.name === "fill" ? "fill" : rubs ? "erase" : "draw"; let { doc } = store, l = inkLayer(doc);
	if (app.isPlaying()) app.runCommand("play", app.commandCtx);
	if (l && !l.visible) return say(`${l.name} is hidden. Show it to draw on it`);
	if (l && l.locked) return say(`${l.name} is locked. Unlock it to draw on it`);
	if (!l && rubs) return say("There is no drawing to rub out");
	if (!l) {
		if (store.doc.layers.some(isInk)) return say("Every drawing is hidden or locked");
		const made = withDrawing(store.doc, app.nextNumber); if (typeof made === "string") return say(made);
		({ doc } = made); l = doc.layers.find((x) => x.id === made.id); places = placesOf(doc, store.time);
		if (t.name !== "fill") store.apply(() => made.doc, label, group); // a fill may still find nothing to fill: then nothing is made
	}
	if (doc === store.doc || t.name !== "fill") pick(l.id);
	const id = l.id, time = store.time, m = times(baseOf(), places.get(id) ?? [1, 0, 0, 1, 0, 0]), inv = back(m); if (!inv) return say(`${l.name} is too small here to draw on`);
	const first = put(inv, p0);
	if (t.name === "fill") {
		const i = celAt(l, time), { width, height } = doc.stage, own = places.get(id) ?? [1, 0, 0, 1, 0, 0], round = back(own), c = [[0, 0], [width, 0], [width, height], [0, height]].map((p) => put(round, p)), xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
		const art = i < 0 ? [] : l.cels[i].art, rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], { stage } = doc;
		const got = isPixel(doc) ? filledPixels(art, first, t.color, gridFor(stage, art, rect), snapper(stage.colors).hex(t.color)) : filled(art, first, t.color, rect);
		if (typeof got === "string") return say(got); if (got === art) return null;
		const next = got.length > art.length ? withItems(doc, id, time, [got.at(-1)]) : doc; if (!next) return say(FULL);
		store.apply(() => i < 0 ? withItems(doc, id, time, got) : withArt(doc, id, i, got), label, group); pick(id); return null;
	}
	const pen = e.pointerType === "pen", least = .75 / Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), done = []; let xy = [], press = [], over = false;
	if (isPixel(store.doc)) return startPixels({ id, time, inv, label, group, rubs, pen: pen && t.size > 1, t }, e, p0);
	const item = () => stroke({ tool: rubs ? "eraser" : "brush", color: t.color, size: t.size, xy, press: pen ? press : null });
	const far = (v) => clamp(v, -INK.far / 200, INK.far / 200);
	const add = (p, by, last = false) => {
		const q = put(inv, p).map(far), n = xy.length;
		if (n && Math.hypot(q[0] - xy[n - 2], q[1] - xy[n - 1]) < (last ? least / 3 : least)) { if (n === 2) press[0] = Math.max(press[0], by); return; }
		// a very long stroke goes on as a second one from the same point
		if (n >= 6000) { done.push(item()); xy = xy.slice(-2); press = press.slice(-1); }
		xy.push(...q); press.push(by);
	};
	const show = () => { live = { id, items: [...done, item()] }; draw(); };
	add(p0, e.pressure); show();
	return {
		move(m) { if (over) return; const all = m.getCoalescedEvents?.() ?? []; for (const c of all.length ? all : [m]) add(at(c), c.pressure || m.pressure); ringAt(m); show(); },
		end(u) {
			if (over) return; over = true; live = null;
			if (u?.type === "pointerup") add(at(u), press.at(-1), true);
			const items = [...done, item()], here = isFlat(store.doc) && store.doc.layers.some((x) => x.id === id), next = here ? withItems(store.doc, id, time, items) : null;
			if (here && !next) say(FULL); if (next) store.apply(() => next, label, group); draw();
		}
	};
}
/** The pixels of a line one pixel wide without the corners a hand makes, which look doubled; the corner between two straight runs stays, or a box would lose its own. */
function thin(cells) {
	const way = (a, b) => a && b ? `${Math.sign(b[0] - a[0])},${Math.sign(b[1] - a[1])}` : "", beside = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1, out = [];
	cells.forEach((c, i) => {
		const a = out.at(-1), b = cells[i + 1];
		if (a && b && beside(a, c) && beside(c, b) && Math.abs(a[0] - b[0]) === 1 && Math.abs(a[1] - b[1]) === 1 && (way(cells[i - 2], a) !== way(a, c) || way(b, cells[i + 2]) !== way(c, b))) return; out.push(c);
	});
	return out;
}
/** The same in pixel mode: which pixels the pointer went over, each one once. */
function startPixels({ id, time, inv, label, group, rubs, pen, t }, e, p0) {
	const { store } = tab(), done = [], far = Math.floor(INK.far / 200); let cells = [], over = false; // cells: [x, y, press]
	const item = () => {
		const all = t.size === 1 ? thin(cells) : cells, kept = pen ? all : all.filter((c, i) => { const a = all[i - 1], b = all[i + 1]; return !a || !b || c[0] - a[0] !== b[0] - c[0] || c[1] - a[1] !== b[1] - c[1]; });
		return stroke({ tool: rubs ? "eraser" : "brush", color: t.color, size: t.size, xy: kept.flatMap((c) => [c[0] + .5, c[1] + .5]), press: pen ? kept.map((c) => c[2]) : null });
	};
	const add = (p, by) => {
		const [x, y] = put(inv, p).map((v) => clamp(Math.floor(v), -far, far - 1)), b = cells.at(-1);
		if (b && b[0] === x && b[1] === y) { b[2] = Math.max(b[2], by); return; }
		if (cells.length >= 6000) { done.push(item()); cells = cells.slice(-1); }
		cells.push([x, y, by]);
	};
	const show = () => { live = { id, items: [...done, item()] }; draw(); };
	add(p0, e.pressure); show();
	return {
		move(m) { if (over) return; const all = m.getCoalescedEvents?.() ?? []; for (const c of all.length ? all : [m]) add(at(c), c.pressure || m.pressure); ringAt(m); show(); },
		end(u) {
			if (over) return; over = true; live = null; if (u?.type === "pointerup") add(at(u), cells.at(-1)[2]);
			const here = isFlat(store.doc) && store.doc.layers.some((x) => x.id === id), next = here ? withItems(store.doc, id, time, [...done, item()]) : null;
			if (here && !next) say(FULL); if (next) store.apply(() => next, label, group); draw();
		}
	};
}
div.addEventListener("pointerdown", (e) => {
	e.stopPropagation(); if (!isFlat(tab().store.doc) || pushed) return;
	document.activeElement?.blur?.();
	const p0 = at(e), { store } = tab();
	if (waiting) { cancelAnimationFrame(waiting); drawNow(); } // where things are now
	let move, end = () => { }, finish = () => { }; // finish: also when the pointer is taken away
	if (e.button === 1 || e.button === 2 || e.button === 0 && tool().name === "hand") {
		const b = baseOf(), z = b[0]; e.preventDefault();
		move = (m) => { const p = at(m), mid = put(back(b), [W / 2 - p[0] + p0[0], H / 2 - p[1] + p0[1]]); if (!views.has(store) && near(p, p0, 3 * K)) return; views.set(store, { zoom: z, x: mid[0], y: mid[1] }); onTheMove(); listZoom(); draw(); };
		canvas.style.cursor = "grabbing";
	} else if (e.button === 0 && tool().name === "pick") {
		const c = colourAt(p0); if (c) picked(c); else say("There is no colour here"); return;
	} else if (!["select", "pick", "hand"].includes(tool().name) && (e.button === 0 || e.button === 5)) {
		const s = startInk(e, p0); if (!s) return;
		move = s.move; end = finish = s.end;
	} else if (e.button === 0) {
		const about = anchorMode(), hold = holdAt(p0, e.altKey || about), top = hold && hold.kind !== "move" && !(about && hold.kind === "anchor") ? null : topAt(p0); const add = e.ctrlKey || e.shiftKey; let use = hold, on = false, go = null, gesture = null, stopped = false, group = null;
		// a press on the picked picture may be the start of a drag, also where another lies over it; without a drag it picks what is on top
		if (!hold) { if (!add) pick(top?.id ?? null); if (top) use = about ? { kind: "anchor", l: top, b: boxOf(top) } : { kind: "move", l: top }; }
		// from an empty place a drag draws a box that chooses what it touches
		if (!use) { drawBox(e, div, (box) => { const r = canvas.getBoundingClientRect(); chooseMore(store.doc.layers.filter((l) => free(l) && takes(box, (boxOf(l)?.corners ?? []).map((q) => [r.left + q[0] / K, r.top + q[1] / K]))).map((l) => l.id)); }); return; }
		/** Escape: all is as it was before the drag, and the choice stays. */
		const esc = (k) => { if (k.key !== "Escape") return; k.preventDefault(); k.stopImmediatePropagation(); stopped = true; if (gesture.alive()) gesture.back(); group?.end(); pushed?.leave(); };
		finish = () => { window.removeEventListener("keydown", esc, true); group?.end(); if (on && !stopped) go?.end?.(gesture); draw(); };
		move = (m) => {
			if (!use || stopped) return;
			const p = at(m); if (!on && near(p, p0, 3 * K)) return;
			if (!on) { on = true; if (add && !hold) pick(use.l.id); if (restBegin(store.doc, use.all ? flatGroup().roots : [use.l.id])) { drawNow(); use = use.all ? { ...use, all: groupBox() ?? use.all } : { ...use, b: boxOf(use.l) ?? use.b }; } if (use.all) { group = pullGroup(use, use.all, p0, baseOf(), places); go = group.next; } else go = pull(use, p0); if (!go) { stopped = true; if (restEnd()) draw(); return; } dragged = group ? group.ids : use.l.id; gesture = app.snapshotGesture(store, `${LABEL[use.kind]} ${group ? group.what : use.l.name}`); window.addEventListener("keydown", esc, true); }
			if (!gesture.alive()) { stopped = true; return; }
			gesture.apply(kept(gesture.start, go(p, m.shiftKey, m.ctrlKey)));
		};
		// Ctrl or Shift and a click: this layer too, or no longer
		end = () => { if (on) return; if (add) { if (!hold || hold.kind === "move") { const id = top?.id ?? hold?.l.id; if (id) app.toggleRow(store, id); } } else if (hold?.kind === "move" || about && hold?.kind === "anchor") pick(top?.id ?? hold.l.id); };
	} else return;
	const id = e.pointerId;
	try { div.setPointerCapture(id); } catch (x) { if (x.name !== "NotFoundError") throw x; }
	const mv = (m) => { if (m.pointerId === id) move(m); };
	const leave = (u) => { if (u && u.pointerId !== undefined && u.pointerId !== id) return; div.removeEventListener("pointermove", mv); div.removeEventListener("pointerup", done); div.removeEventListener("pointercancel", leave); div.removeEventListener("lostpointercapture", leave); pushed = null; const last = finish; finish = () => { }; last(u); if (dragged !== null) { dragged = null; restEnd(); draw(); } canvas.style.cursor = ""; };
	const done = (u) => { if (u.pointerId !== id) return; const drew = end === finish; leave(u); if (!drew) end(); cursor(u); };
	div.addEventListener("pointermove", mv); div.addEventListener("pointerup", done); div.addEventListener("pointercancel", leave); div.addEventListener("lostpointercapture", leave);
	pushed = { leave };
});
div.addEventListener("pointermove", (e) => { if (!pushed) cursor(e); });
for (const n of ["click", "dblclick", "mousedown", "contextmenu"]) div.addEventListener(n, (e) => { e.stopPropagation(); if (n === "contextmenu") e.preventDefault(); });
div.addEventListener("wheel", (e) => { e.preventDefault(); e.stopPropagation(); if (!pushed && e.deltaY) { onTheMove(); setZoom((views.get(tab().store)?.wish ?? baseOf()[0]) * Math.exp(-clamp(e.deltaY, -400, 400) / 500), at(e)); if (!ring.hidden) ringAt(e); } }, { passive: false });

/** A tab's zoom and place on the stage, for opening where the owner left off (session.js): null = the whole stage. */
export const viewOf = (store) => views.get(store) ?? null;
export const putView = (store, v) => { views.set(store, { ...v, wish: clamp(v.wish, LEAST, MOST), zoom: evenly(store.doc, clamp(v.wish, LEAST, MOST)) }); if (tab().store === store) { listZoom(); draw(); } };
/** The layer that lies on top at a point of the page, or null. */
export const layerAt = (x, y) => topAt(at({ clientX: x, clientY: y }))?.id ?? null;
/** For the tests: where a point of the stage lies on the page, and what the canvas holds. */
export const stageAt = (x, y) => { const p = put(baseOf(), [x, y]), r = canvas.getBoundingClientRect(); return [r.left + p[0] / K, r.top + p[1] / K]; };
export const holdsAt = () => { const b = boxOf(layerNow()), r = canvas.getBoundingClientRect(), on = (p) => [r.left + p[0] / K, r.top + p[1] / K]; return b && { knob: on(b.knob), anchor: on(b.anchor), holds: b.holds.map((s) => ({ x: s.x, y: s.y, at: on(s.at) })) }; };
export const groupAt = () => { const b = groupBox(), r = canvas.getBoundingClientRect(), on = (p) => [r.left + p[0] / K, r.top + p[1] / K]; return b && { knob: on(b.knob), corners: b.corners.map(on) }; };
