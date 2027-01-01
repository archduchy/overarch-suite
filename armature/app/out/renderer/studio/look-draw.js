// Carries out the look effects of a 2D layer (what they are: shared/look.mjs) for flat-paint.js: the layer is drawn onto a board of its own, the steps of
// its effects go from board to board, and the last one is put onto the stage with the layer's opacity. Window and exports come through here alike.
// A layer that stands still is worked out for exactly its place, as sharp as can be; one that moves in its own pixels, so that one kept board serves every moment.
// Every board is an ordinary canvas: with `willReadFrequently` the processor draws it, and edges come out differently (measured, docs/120-look.md).
import { onPictures } from "./flat-pictures.js";
import { times } from "../../shared/flat.mjs";
import { forgetHue, hueOnCard } from "./look-hue.js";

/** one: pixels of one board, side: of its longer side, all: of every kept board, idle: pictures one is kept without being used, work: what all layers of a picture may cost together, spread: the widest blur in one go, step: how a board's size grows. */
const MOST = { one: 1.6e7, side: 8192, all: 5e7, spare: 2.4e7, idle: 300, work: 3e9, least: 2.5e5, spread: 4, step: 128 };

// --- boards ---
let spare = []; // the one given back longest ago first
let wrong = false; // the graphics card lost what was on them
const areaOf = (c) => c.canvas.width * c.canvas.height, isLost = (c) => c.isContextLost?.() === true;
function take(w, h) {
	const W = Math.ceil(w / MOST.step) * MOST.step, H = Math.ceil(h / MOST.step) * MOST.step; let at = -1;
	for (let i = 0; i < spare.length; i++) { const { width, height } = spare[i].canvas; if (width >= W && height >= H && width * height <= 2 * W * H && (at < 0 || width * height < areaOf(spare[at]))) at = i; }
	let c = null; if (at >= 0) [c] = spare.splice(at, 1);
	if (!c || isLost(c)) { const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H; canvas.addEventListener("contextlost", () => { wrong = true; }); return canvas.getContext("2d"); }
	plainly(c); c.clearRect(0, 0, c.canvas.width, c.canvas.height); return c;
}
const free = (c) => { c.canvas.width = c.canvas.height = 0; };
function give(c) { spare.push(c); let all = 0; for (const s of spare) all += areaOf(s); while (spare.length && all > MOST.spare) { const s = spare.shift(); all -= areaOf(s); free(s); } }
function plainly(c) { c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.filter = "none"; c.globalCompositeOperation = "source-over"; c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high"; }

// --- other colours: the canvas takes 20 numbers only from a filter in the page ---
let shelf = null; const filters = new Map();
function filterOf(matrix) {
	const values = matrix.map((v) => Number(v.toFixed(5))).join(" "); let f = filters.get(values);
	if (f) { filters.delete(values); filters.set(values, f); return f.use; }
	const NS = "http://www.w3.org/2000/svg", make = (tag, o) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(o)) n.setAttribute(k, v); return n; };
	if (!shelf) { shelf = make("svg", { width: 0, height: 0, "aria-hidden": "true" }); shelf.style.cssText = "position:absolute;width:0;height:0"; document.body.append(shelf); }
	const id = `look-${filterOf.n = (filterOf.n ?? 0) + 1}`, node = make("filter", { id, "color-interpolation-filters": "sRGB", filterUnits: "userSpaceOnUse", x: -MOST.side, y: -MOST.side, width: 4 * MOST.side, height: 4 * MOST.side });
	node.append(make("feColorMatrix", { type: "matrix", values })); shelf.append(node);
	filters.set(values, f = { node, use: `url(#${id})` }); if (filters.size > 200) { const [old, o] = filters.entries().next().value; filters.delete(old); o.node.remove(); }
	return f.use;
}

// --- the steps ---
let reader = null;
function pixels(from, to, w, h, way) {
	if (!reader || reader.isContextLost?.()) reader = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
	if (reader.canvas.width < w || reader.canvas.height < h) { reader.canvas.width = Math.max(w, reader.canvas.width); reader.canvas.height = Math.max(h, reader.canvas.height); }
	reader.globalCompositeOperation = "copy"; reader.drawImage(from.canvas, 0, 0, w, h, 0, 0, w, h);
	const image = reader.getImageData(0, 0, w, h); way(image.data); to.putImageData(image, 0, 0);
}
/** One board w × h through all effects. turn: [a, b, c, d], how a step in the layer's own pixels goes on the board; s: how large one of them is there. */
function through(src, list, w, h, turn, s) {
	for (const { look, v } of list) {
		const boards = new Map([["in", src]]), on = (name) => { let b = boards.get(name); if (!b) boards.set(name, b = take(w, h)); return b; }, steps = look.draw(v, s), last = new Map(); steps.forEach((x, i) => { last.set(x.from, i); last.set(x.to, i); });
		const over = (i) => { for (const [name, at] of last) if (at === i && name !== "out") { give(boards.get(name)); boards.delete(name); } };
		for (const [i, step] of steps.entries()) {
			const to = on(step.to), from = on(step.from); if (step.pixels) { if (!step.hue || !hueOnCard(from, to, w, h, step.hue)) pixels(from, to, w, h, step.pixels); over(i); continue; }
			plainly(to); to.globalCompositeOperation = step.under ? "destination-over" : step.cut ? "destination-out" : step.keep ? "destination-in" : "source-over";
			const spread = (step.blur ?? 0) * s, matrix = step.matrix ? filterOf(step.matrix) : "", places = (step.at ?? [[0, 0]]).map(([x, y]) => [turn[0] * x + turn[2] * y, turn[1] * x + turn[3] * y]);
			if (spread > MOST.spread) {
				// a wide one is worked out smaller: nothing of it is sharp, the canvas's own way for wide ones is off by up to 4 of 255 (this is within 1, but for the very widest) and ends at a certain width
				const q = 2 ** Math.ceil(Math.log2(spread / MOST.spread)), sw = w / q, sh = h / q, small = take(sw, sh), soft = take(sw, sh);
				small.drawImage(from.canvas, 0, 0, w, h, 0, 0, sw, sh); soft.filter = `blur(${spread / q}px)`; soft.drawImage(small.canvas, 0, 0);
				if (matrix) to.filter = matrix; for (const [x, y] of places) to.drawImage(soft.canvas, 0, 0, sw, sh, x, y, w, h);
				give(small); give(soft);
			} else {
				const filter = `${spread > .01 ? `blur(${spread}px)` : ""} ${matrix}`.trim(); if (filter) to.filter = filter;
				for (const [x, y] of places) to.drawImage(from.canvas, 0, 0, w, h, x, y, w, h);
			}
			to.filter = "none"; over(i);
		}
		src = boards.get("out");
	}
	return src;
}

// --- the kept boards ---
const kept = new Map(); // what it shows → { board, w, h, of, at: when it was used }, the one used longest ago first
let now = 0;
const letGo = (key) => { const e = kept.get(key); kept.delete(key); give(e.board); };
export const forgetLooks = () => { for (const key of [...kept.keys()]) letGo(key); for (const s of spare) free(s); spare = []; if (reader) { free(reader); reader = null; } forgetHue(); wrong = false; };
/** After an export. */
export const calmLooks = forgetLooks;
onPictures(() => { for (const [key, e] of [...kept]) if (Array.isArray(e.of) && e.of.some((it) => it.tool === "picture")) letGo(key); });
/** Room for one more. What was used for this picture or the one before is not thrown away for it: with more layers than fit, some are kept instead of none. */
function room(area) {
	let all = area; for (const e of kept.values()) all += areaOf(e.board);
	for (const [key, e] of [...kept]) { if (all <= MOST.all && e.at > now - MOST.idle) break; if (e.at < now - 1) { all -= areaOf(e.board); letGo(key); } }
	return all <= MOST.all;
}
const names = new WeakMap(); let named = 0;
/** A number for a frame of a drawing or a decoded picture: the same thing, the same number. */
const nameOf = (o) => { let n = names.get(o); if (!n) names.set(o, n = ++named); return n; };

/** Before the layers of a picture: how many effects share the work. */
let share = MOST.one;
export function beginLooks(lists) {
	now++; if (wrong) forgetLooks();
	let work = 0; for (const list of lists) for (const { look } of list) work += look.work; share = Math.max(MOST.least, Math.min(MOST.one, MOST.work / Math.max(1, work)));
}
/**
 * Draws one layer with its effects onto ctx. list: from `looksAt`; m: its own pixels → ctx; alpha: its opacity; clip: where on ctx it can be seen; origin: a whole pixel
 * of ctx that lies still on the stage; loose: it moves; box: of what it shows, in its own pixels; of: that thing itself, or null when it changes just now and isn't
 * to be kept; content(ctx, m, clip, loose) draws it.
 */
export function drawLook(ctx, { list, m, alpha, clip, origin, loose, box, of, content }) {
	const S = MOST.step, size = Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])), even = Math.abs(Math.hypot(m[0], m[1]) - Math.hypot(m[2], m[3])) < 1e-6 * size && Math.abs(m[0] * m[2] + m[1] * m[3]) < 1e-6 * size * size;
	let far = 0; for (const { look, v } of list) far += look.reach(v);
	const fits = (w, h, most = 1) => Math.min(most, Math.sqrt(share / (w * h)), MOST.side / Math.max(w, h));
	let own = null, x0, y0, x1, y1, s, still = false; // own: its own pixels → the board; still: the board lies on ctx as it is
	if (loose || !even) {
		const wish = loose ? 2 ** Math.ceil(Math.log2(Math.max(size, 1 / 64)) - 1e-6) : size, w = box[2] - box[0] + 2 * far, h = box[3] - box[1] + 2 * far; s = wish * fits(w * wish + 2 * S, h * wish + 2 * S);
		// too large to be kept whole and sharp: then only what is seen of it, for this moment
		if (!even || s >= size * .99) { own = [s, 0, 0, s, 0, 0]; const g = far * s + 2; [x0, y0, x1, y1] = [Math.floor((box[0] * s - g) / S) * S, Math.floor((box[1] * s - g) / S) * S, Math.ceil((box[2] * s + g) / S) * S, Math.ceil((box[3] * s + g) / S) * S]; }
	}
	if (!own) {
		still = true;
		const [ox, oy] = origin, c = [[0, 1], [2, 1], [2, 3], [0, 3]].map(([x, y]) => [m[0] * box[x] + m[2] * box[y] + m[4] - ox, m[1] * box[x] + m[3] * box[y] + m[5] - oy]), xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
		const seen = (f) => { const g = far * size * f + 2, low = (a, b) => Math.floor(Math.max(a * f - g, (b * f) - g) / S) * S, high = (a, b) => Math.ceil(Math.min(a * f + g, b * f + g) / S) * S; return [low(Math.min(...xs), clip[0] - ox), low(Math.min(...ys), clip[1] - oy), high(Math.max(...xs), clip[2] - ox), high(Math.max(...ys), clip[3] - oy)]; };
		[x0, y0, x1, y1] = seen(1); if (!(x1 > x0 && y1 > y0)) return; const f = fits(x1 - x0, y1 - y0); if (f < 1) [x0, y0, x1, y1] = seen(f);
		s = size * f; own = [m[0] * f, m[1] * f, m[2] * f, m[3] * f, (m[4] - ox) * f, (m[5] - oy) * f];
	}
	const w = x1 - x0, h = y1 - y0; if (!(w > 0 && h > 0)) return;
	const key = of && `${nameOf(of)}/${own.join()}/${x0},${y0},${w},${h}/${box.join()}/${list.map(({ kind, v }) => kind + JSON.stringify(v)).join()}`; let e = key ? kept.get(key) : null, board;
	if (e && isLost(e.board)) { forgetLooks(); e = null; }
	if (e) { kept.delete(key); kept.set(key, e); e.at = now; board = e.board; } else {
		if (of) room(0); // what is stale comes back as boards first
		const src = take(w, h); content(src, [own[0], own[1], own[2], own[3], own[4] - x0, own[5] - y0], [0, 0, w, h], loose && !still); plainly(src);
		board = through(src, list, w, h, own, s); if (key && room(areaOf(board))) { e = { board, of, at: now }; kept.set(key, e); }
	}
	// from the board onto the stage: a whole pixel to a whole pixel, or the way the layer turns and grows
	const place = still ? [size / s, 0, 0, size / s, origin[0], origin[1]] : times(m, [1 / s, 0, 0, 1 / s, 0, 0]);
	ctx.save(); ctx.setTransform(...place); ctx.globalAlpha = alpha; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.drawImage(board.canvas, 0, 0, w, h, x0, y0, w, h); ctx.restore();
	if (!e) give(board);
}
/** For the tests. */
export { MOST as LOOK_MOST };
export const looksNow = () => ({ count: kept.size, pixels: [...kept.values()].reduce((n, e) => n + areaOf(e.board), 0), spare: spare.length, filters: filters.size });
