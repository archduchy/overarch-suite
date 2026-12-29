// How a drawing looks: strokes and fills onto a canvas, and the finished picture of each frame kept, so that scrubbing and drawing on cost one picture each,
// however many strokes there are. What a drawing is made of: shared/curves2d.mjs.
import { app } from "./app.js";
import { geometry } from "../../shared/curves2d.mjs";
import { look, onPictures } from "./flat-pictures.js";
import { times } from "../../shared/flat.mjs";

/** A pen at rest still leaves a thin line. */
const thick = (size, press) => size * (.12 + .88 * press / 100);

/** A line of changing width: a band between every two points, where it turns a wedge on the outer side or a disc; one shape, all of it going round the same way, so nothing shows twice and nothing is cut out. */
function pressed(xy, press, size) {
	const path = new Path2D(), n = press.length, disc = (x, y, r) => { path.moveTo(x + r, y); path.arc(x, y, r, 0, 7); path.closePath(); };
	let px = xy[0], py = xy[1], pr = thick(size, press[0]) / 2, dx = 0, dy = 0; disc(px, py, pr);
	const to = (x, y, r) => {
		const l = Math.hypot(x - px, y - py); if (l < 1e-3) { pr = Math.max(pr, r); return; }
		const ux = (x - px) / l, uy = (y - py) / l;
		if (dx || dy) {
			if (pr * (1 - Math.sqrt(Math.max(0, (1 + ux * dx + uy * dy) / 2))) > .04) disc(px, py, pr);
			else { const s = dx * uy > dy * ux ? pr : -pr, a = [px + dy * s, py - dx * s], b = [px + uy * s, py - ux * s]; path.moveTo(px, py); for (const p of s > 0 ? [a, b] : [b, a]) path.lineTo(...p); path.closePath(); }
		}
		// each band reaches a little into the next, or a hair of paper shows between them
		const e = Math.min(.6, l, .3 * Math.min(pr, r)), bx = px - e * ux, by = py - e * uy, fx = x + e * ux, fy = y + e * uy;
		path.moveTo(bx + uy * pr, by - ux * pr); path.lineTo(fx + uy * r, fy - ux * r); path.lineTo(fx - uy * r, fy + ux * r); path.lineTo(bx - uy * pr, by + ux * pr); path.closePath();
		px = x; py = y; pr = r; dx = ux; dy = uy;
	};
	let ax = px, ay = py, ar = pr;
	for (let i = 1; i < n; i++) {
		const x = xy[2 * i], y = xy[2 * i + 1], r = thick(size, press[i]) / 2; if (i === n - 1) { to(x, y, r); break; }
		// the same curve as an even line: through the middles, with the point as what pulls it
		const mx = (x + xy[2 * i + 2]) / 2, my = (y + xy[2 * i + 3]) / 2, mr = (r + thick(size, press[i + 1]) / 2) / 2, steps = Math.min(12, Math.max(1, Math.ceil(Math.hypot(mx - ax, my - ay) / 3)));
		for (let k = 1; k <= steps; k++) { const f = k / steps, a = (1 - f) ** 2, b = 2 * f * (1 - f), c = f * f; to(a * ax + b * x + c * mx, a * ay + b * y + c * my, a * ar + b * r + c * mr); }
		ax = mx; ay = my; ar = mr;
	}
	disc(px, py, pr); return path;
}
export function outline(item) {
	const path = new Path2D(); for (const p of geometry(item).loops) { path.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) path.lineTo(p[i], p[i + 1]); path.closePath(); }
	return path;
}
/** One stroke or fill, in the drawing's own pixels. A fill goes behind what is there; an eraser takes away. */
function put(ctx, item) {
	if (item.tool === "picture") { const e = look(item.asset); ctx.globalCompositeOperation = "source-over"; if (e.state === "ready") ctx.drawImage(e.bitmap, item.x, item.y, item.w, item.h); return; }
	const g = geometry(item); ctx.globalCompositeOperation = item.tool === "eraser" ? "destination-out" : item.tool === "fill" && !item.over ? "destination-over" : "source-over";
	ctx.fillStyle = ctx.strokeStyle = item.color ?? "#000000";
	if (item.tool === "fill") { ctx.fill(outline(item), "evenodd"); return; }
	const { xy, press } = g, n = xy.length;
	if (press) { ctx.fill(pressed(xy, press, item.size)); return; }
	ctx.beginPath();
	if (n === 2) { ctx.arc(xy[0], xy[1], item.size / 2, 0, 7); ctx.fill(); return; }
	ctx.lineWidth = item.size; ctx.lineCap = ctx.lineJoin = "round"; ctx.moveTo(xy[0], xy[1]);
	for (let i = 2; i < n - 2; i += 2) ctx.quadraticCurveTo(xy[i], xy[i + 1], (xy[i] + xy[i + 2]) / 2, (xy[i + 1] + xy[i + 3]) / 2);
	ctx.lineTo(xy[n - 2], xy[n - 1]); ctx.stroke();
}
export function putAll(ctx, art, from = 0) { for (let i = from; i < art.length; i++) put(ctx, art[i]); ctx.globalCompositeOperation = "source-over"; }

const boxes = new WeakMap();
/** The box round what can be seen of a frame, or null when it is empty. */
export function boxOfArt(art) {
	let b = boxes.get(art); if (b !== undefined) return b; b = null;
	for (const it of art) if (it.tool !== "eraser") { const [x0, y0, x1, y1] = geometry(it).box; b = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]; }
	boxes.set(art, b); return b;
}

// --- the kept pictures ---
/** all: pixels of every kept picture (4 bytes each); one: of one that is not cut to the window. step: how the size grows with the drawing. every: strokes between two copies for undo. */
const MOST = { all: 5e7, one: 1.6e7, side: 8192, step: 256, every: 64 };
/** { art, key, m, at: [x, y], canvas, ctx, base: { n, canvas } | null }; the one used longest ago comes first */
const kept = new Set();
const sizeOf = (e) => e.canvas.width * e.canvas.height + (e.base ? e.base.canvas.width * e.base.canvas.height : 0);
const drop = (e) => { kept.delete(e); e.canvas.width = e.canvas.height = 0; if (e.base) e.base.canvas.width = e.base.canvas.height = 0; };
export const forget = () => { for (const e of [...kept]) drop(e); };
// a picture in a frame came in: what was drawn without it is drawn anew
const pictured = (art) => art.some((it) => it.tool === "picture");
onPictures(() => { masks = new WeakMap(); for (const e of [...kept]) if (pictured(e.art)) drop(e); });
function room(e) { let all = 0; for (const k of kept) all += sizeOf(k); for (const k of [...kept]) { if (all <= MOST.all) break; if (k !== e) { all -= sizeOf(k); drop(k); } } }
const sheet = (w, h) => { const canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext("2d"); return { canvas, ctx }; };
const starts = (art, n, other) => { if (n > art.length || n > 0 && (art[n - 1] !== other[n - 1] || art[0] !== other[0])) return false; for (let i = 0; i < n; i++) if (art[i] !== other[i]) return false; return true; };
const inUse = (art) => app.tabs.list().some(({ store: { doc } }) => doc.stage && doc.layers.some((l) => l.cels?.some((c) => c.art === art)));

/** The part of `art` that lies in clip ([x0, y0, x1, y1], or null for all of it), as it comes out through m: { canvas, x, y } or null. */
function picture(art, m, clip) {
	const b = boxOfArt(art); if (!b) return null;
	const c = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]), xs = c.map((p) => p[0]), ys = c.map((p) => p[1]), S = MOST.step;
	let [x0, y0, x1, y1] = [Math.floor((Math.min(...xs) - 1) / S) * S, Math.floor((Math.min(...ys) - 1) / S) * S, Math.ceil((Math.max(...xs) + 1) / S) * S, Math.ceil((Math.max(...ys) + 1) / S) * S];
	if (clip) { x0 = Math.max(x0, clip[0]); y0 = Math.max(y0, clip[1]); x1 = Math.min(x1, clip[2]); y1 = Math.min(y1, clip[3]); }
	const w = x1 - x0, h = y1 - y0; if (!(w > 0 && h > 0)) return null;
	const key = `${m.join()}/${clip?.join() ?? ""}`, fits = (e) => e.at[0] === x0 && e.at[1] === y0 && e.canvas.width === w && e.canvas.height === h;
	let e = null, from = null, gone = null;
	for (const k of kept) { if (k.key !== key) continue; if (k.ctx.isContextLost?.()) { gone = k; continue; } if (k.art === art) { e = k; break; } if (k.art.length <= art.length ? starts(art, k.art.length, k.art) : k.base && starts(k.art, k.base.n, art) && k.base.n <= art.length) { if (!from || k.art.length > from.art.length) from = k; } }
	if (gone) { forget(); e = null; }
	if (e) { kept.delete(e); kept.add(e); return { canvas: e.canvas, x: e.at[0], y: e.at[1] }; }
	const draw = (ctx, a, n) => { ctx.setTransform(m[0], m[1], m[2], m[3], m[4] - x0, m[5] - y0); putAll(ctx, a, n); };
	let n = 0, base = null;
	if (from && !gone) {
		const longer = from.art.length <= art.length; n = longer ? from.art.length : from.base.n;
		if (longer && fits(from) && !inUse(from.art)) { e = from; e.art = art; base = e.base; } else {
			e = { ...sheet(w, h), base: null }; const src = longer ? from.canvas : from.base.canvas; e.ctx.drawImage(src, from.at[0] - x0, from.at[1] - y0);
			if (from.base && fits(from) && !inUse(from.art)) { base = from.base; from.base = null; }
			if (!inUse(from.art)) { kept.add(from); drop(from); }
		}
	} else e = { ...sheet(w, h), base: null };
	// a copy of what came before the last strokes: undoing one of thousands starts from there
	const copy = (at) => { const c = base?.canvas ?? new OffscreenCanvas(w, h), x = c.getContext("2d"); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, w, h); x.drawImage(e.canvas, 0, 0); base = { n: at, canvas: c }; };
	if (base && base.n > art.length) base = null;
	const cut = art.length - MOST.every;
	if (art.length > 3 * MOST.every && n <= cut && (!base || art.length - base.n > 2 * MOST.every)) { draw(e.ctx, art.slice(0, cut), n); copy(cut); n = cut; }
	draw(e.ctx, art, n);
	Object.assign(e, { art, key, at: [x0, y0], base }); kept.delete(e); kept.add(e); room(e);
	return { canvas: e.canvas, x: x0, y: y0 };
}

const scratch = [null, null];
function board(i, w, h) {
	const s = scratch[i] && scratch[i].canvas.width >= w && scratch[i].canvas.height >= h && !scratch[i].ctx.isContextLost?.() ? scratch[i] : scratch[i] = sheet(Math.max(w, scratch[i]?.canvas.width ?? 0), Math.max(h, scratch[i]?.canvas.height ?? 0));
	s.ctx.setTransform(1, 0, 0, 1, 0, 0); s.ctx.globalCompositeOperation = "source-over"; s.ctx.clearRect(0, 0, w, h); return s;
}
/** After an export: the canvases for passing work are given back. */
export const calm = () => { for (const s of scratch) if (s) s.canvas.width = s.canvas.height = 0; scratch.fill(null); };

/**
 * Draws a frame through m onto ctx (whose alpha counts). clip: where on ctx it can be seen. loose: the layer moves, so one picture in its own pixels serves every
 * moment; else it is drawn for exactly this place, as sharp as can be. live: strokes that are still being drawn. tint: one colour for all of it (ghosts).
 */
export function ink(ctx, art, m, clip, { loose = false, live = null, tint = null } = {}) {
	let pic, place = [1, 0, 0, 1, 0, 0], own = m;
	if (loose && !live) {
		const b = boxOfArt(art); if (!b) return;
		const size = Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])), w = b[2] - b[0] + 2 * MOST.step, h = b[3] - b[1] + 2 * MOST.step, most = Math.min(Math.sqrt(MOST.one / (w * h)), MOST.side / Math.max(w, h));
		const s = Math.min(most, 2 ** Math.ceil(Math.log2(Math.max(size, 1 / 64)) - 1e-6)); own = [s, 0, 0, s, 0, 0]; place = times(m, [1 / s, 0, 0, 1 / s, 0, 0]); pic = picture(art, own, null);
	} else pic = picture(art, m, clip);
	if (live) {
		const w = clip[2] - clip[0], h = clip[3] - clip[1]; if (!(w > 0 && h > 0)) return;
		const s = board(0, w, h); if (pic) s.ctx.drawImage(pic.canvas, pic.x - clip[0], pic.y - clip[1]);
		s.ctx.setTransform(m[0], m[1], m[2], m[3], m[4] - clip[0], m[5] - clip[1]); putAll(s.ctx, live); pic = { canvas: s.canvas, x: clip[0], y: clip[1], w, h };
	}
	if (!pic) return;
	const w = pic.w ?? pic.canvas.width, h = pic.h ?? pic.canvas.height;
	if (tint) { const s = board(1, w, h); s.ctx.drawImage(pic.canvas, 0, 0, w, h, 0, 0, w, h); s.ctx.globalCompositeOperation = "source-in"; s.ctx.fillStyle = tint; s.ctx.fillRect(0, 0, w, h); s.ctx.globalCompositeOperation = "source-over"; pic = { ...pic, canvas: s.canvas }; }
	ctx.setTransform(...place); ctx.drawImage(pic.canvas, 0, 0, w, h, pic.x, pic.y, w, h);
}
/** Whether something of a frame lies within r of a point: a small picture of it answers, so that the pointer can ask all the time. */
let masks = new WeakMap();
export function touches(art, [x, y], r) {
	const b = boxOfArt(art); if (!b || x < b[0] - r || y < b[1] - r || x > b[2] + r || y > b[3] + r) return false;
	let k = masks.get(art);
	if (!k) {
		const w = Math.max(1, b[2] - b[0]), h = Math.max(1, b[3] - b[1]), s = Math.min(1, 512 / Math.max(w, h)), W = Math.ceil(w * s), H = Math.ceil(h * s), c = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true });
		c.setTransform(s, 0, 0, s, -b[0] * s, -b[1] * s); putAll(c, art); const d = c.getImageData(0, 0, W, H).data, on = new Uint8Array(W * H); for (let i = 0; i < on.length; i++) on[i] = d[4 * i + 3] > 24 ? 1 : 0;
		masks.set(art, k = { s, W, H, on });
	}
	const at = (v, from) => Math.floor((v - from) * k.s), [x0, x1, y0, y1] = [Math.max(0, at(x - r, b[0])), Math.min(k.W - 1, at(x + r, b[0])), Math.max(0, at(y - r, b[1])), Math.min(k.H - 1, at(y + r, b[1]))];
	for (let v = y0; v <= y1; v++) for (let u = x0; u <= x1; u++) if (k.on[v * k.W + u]) return true;
	return false;
}
/** For the tests. */
export const keptNow = () => ({ count: kept.size, pixels: [...kept].reduce((n, e) => n + sizeOf(e), 0) });
