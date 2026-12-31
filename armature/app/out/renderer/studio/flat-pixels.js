// How a 2D project in pixel mode looks: every layer put onto whole pixels as numbers of colours (shared/pixel.mjs), and only the finished picture made into
// colours. It is shown and exported larger by whole numbers without softening, so every pixel is one of the chosen colours or see-through.
import { blank, grown, place, PIXEL, snapper, windowOf, withInk } from "../../shared/pixel.mjs";
import { celAt, isInk } from "../../shared/curves2d.mjs";
import { opacityOf, times } from "../../shared/flat.mjs";
import { look, onPictures } from "./flat-pictures.js";
import { app } from "./app.js";
import { LOOK_PIXELS, lookGrid } from "../../shared/look-pixels.mjs";

/** Pixels kept of drawings and of pictures, a byte each; reduced: a picture with more is taken in smaller. */
const MOST = { grids: 6e7, pics: 6e7, reduced: 4e6 };

// --- pictures as numbers of colours ---
const pics = new Map(); // asset → { colors, w, h, d }, the one used longest ago first
let reader = null;
function picOf(asset, colors) {
	const had = pics.get(asset); if (had?.colors === colors) { pics.delete(asset); pics.set(asset, had); return had; }
	const got = dataOf(asset); if (!got) return null;
	const { w, h, data } = got, { of } = snapper(colors), d = new Uint8Array(w * h);
	for (let i = 0, k = 0; i < d.length; i++, k += 4) if (data[k + 3] >= PIXEL.clear) d[i] = of(data[k] << 16 | data[k + 1] << 8 | data[k + 2]);
	const p = { colors, w, h, d }; pics.delete(asset); pics.set(asset, p); let all = 0; for (const x of pics.values()) all += x.d.length;
	for (const [id, x] of [...pics]) { if (all <= MOST.pics) break; if (x !== p) { pics.delete(id); all -= x.d.length; } }
	return p;
}
/** What a picture holds: { w, h, data: r, g, b, a of each pixel }, a very large one smaller; null when it is not there. */
export function dataOf(asset) {
	const e = look(asset); if (e.state !== "ready") return null;
	const s = Math.min(1, Math.sqrt(MOST.reduced / (e.w * e.h))), w = Math.max(1, Math.floor(e.w * s)), h = Math.max(1, Math.floor(e.h * s));
	if (!reader || reader.isContextLost?.()) reader = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
	if (reader.canvas.width < w || reader.canvas.height < h) { reader.canvas.width = Math.max(w, reader.canvas.width); reader.canvas.height = Math.max(h, reader.canvas.height); }
	reader.imageSmoothingEnabled = false; reader.clearRect(0, 0, w, h); reader.drawImage(e.bitmap, 0, 0, w, h);
	return { w, h, data: reader.getImageData(0, 0, w, h).data };
}

// --- drawings as numbers of colours ---
/** What one drawing's frame may cost: less when there are many drawings, since all of them are drawn for one picture. */
const share = () => Math.max(1e7, PIXEL.work / Math.max(1, Math.ceil((app.store?.doc.layers ?? NONE).filter(isInk).length / 4)));
const NONE = [];
/** The picture put together last: { of: all that went into it, d, cut }. While nothing in it changes (a frame that is held) it is only shown again. */
let before = null;
const grids = new Set(); // { art, colors, w, h, g }, the one used longest ago first
onPictures(() => { before = null; for (const e of [...grids]) if (e.waits) grids.delete(e); });
export const forgetPixels = () => { before = null; grids.clear(); pics.clear(); reader = null; };
/** How a drawing's frame looks in this project, in the drawing's own pixels. A stroke more costs one stroke. */
export function gridOf(stage, art) {
	const { width: w, height: h, colors } = stage, work = share(); let from = null;
	for (const e of grids) {
		if (e.colors !== colors || e.w !== w || e.h !== h || (e.g.cut || e.g.work > work) && e.work !== work) continue; if (e.art === art) { grids.delete(e); grids.add(e); return e.g; }
		const n = e.art.length; if (n && n < art.length && (!from || n > from.art.length) && e.art[0] === art[0] && e.art.every((it, i) => it === art[i])) from = e;
	}
	let waits = from?.waits ?? false; const pic = (id) => { const p = picOf(id, colors); if (!p) waits = true; return p; };
	const e = { art, colors, w, h, work, g: withInk(from?.g ?? blank(stage), from ? art.slice(from.art.length) : art, { snap: snapper(colors), win: windowOf(stage), pic, work }) }; e.waits = waits;
	if (e.g.cut && !from?.g.cut) app.timeline.notice("A frame of this project holds more than Armature can draw, so a part of it is left out", 8000);
	grids.add(e); let all = 0; for (const x of grids) all += x.g.d.length;
	for (const x of [...grids]) { if (all <= MOST.grids) break; if (x !== e) { grids.delete(x); all -= x.g.d.length; } }
	return e.g;
}
export const keptPixels = () => ({ count: grids.size, pixels: [...grids].reduce((n, e) => n + e.g.d.length, 0) });
/** The same with room for this box, as far as a drawing goes. */
export const gridFor = (stage, art, box) => grown(gridOf(stage, art), box, windowOf(stage));
/** Whether something of a frame lies within r of a point. */
export function touchesPixels(stage, art, [x, y], r) {
	const g = gridOf(stage, art), x0 = Math.max(0, Math.floor(x - r) - g.x), x1 = Math.min(g.w - 1, Math.floor(x + r) - g.x);
	for (let v = Math.max(0, Math.floor(y - r) - g.y), y1 = Math.min(g.h - 1, Math.floor(y + r) - g.y); v <= y1; v++) for (let u = x0; u <= x1; u++) if (g.d[v * g.w + u]) return true;
	return false;
}

// --- look effects ---
const looked = new WeakMap(); // a grid's cells → the same with the effects it was asked for last
/** The grid as the layer's effects make it; the same grid without any. */
function withLooks(g, looks, l, colors, scale) {
	const list = looks?.get(l.id); if (!list) return g; const work = LOOK_PIXELS.work / looks.size, key = `${scale}/${work}/${list.map(({ kind, v }) => kind + JSON.stringify(v)).join()}`, had = looked.get(g.d); if (had?.key === key && had.colors === colors) return had.g;
	const n = lookGrid(g, list, { snap: snapper(colors), colors, scale, work }); looked.set(g.d, { key, colors, g: n }); return n;
}
// --- the finished picture ---
let cell = null, cut = false;
/** Whether a frame was left out in part since this was asked last. */
export const wasCut = () => { const was = cut; cut = false; return was; };
function cellOf(w, h) {
	if (cell && cell.w === w && cell.h === h && !cell.ctx.isContextLost?.()) return cell;
	const canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext("2d"), image = new ImageData(w, h); return cell = { w, h, canvas, ctx, image, rgba: new Uint32Array(image.data.buffer), d: new Uint8Array(w * h) };
}
/** Pixel mode's part of flat-paint.js' `paint`, with the same words. box(layer, matrix) draws what stands for a missing picture. */
export function paintPixels(ctx, doc, t, base, { places, background, lost, live, ghosts, box, looks = null }) {
	const { width: W, height: H, colors } = doc.stage, snap = snapper(colors), c = cellOf(W, H); let some = false;
	ctx.imageSmoothingEnabled = base[0] < 1; ctx.imageSmoothingQuality = "high"; // smaller than it is: only in the window
	const show = (rgba, alpha) => { for (let i = 0; i < c.d.length; i++) c.rgba[i] = rgba[c.d[i]]; c.ctx.putImageData(c.image, 0, 0); c.d.fill(0); ctx.setTransform(...base); ctx.globalAlpha = alpha; ctx.drawImage(c.canvas, 0, 0); ctx.globalAlpha = 1; some = false; };
	const flush = () => { if (some) show(snap.rgba, 1); };
	const still = !live && !ghosts?.list.length, of = still ? [colors, W, H, background, share()] : null;
	if (still) for (const l of doc.layers) { const at = places.get(l.id); of.push(isInk(l) ? l.cels[celAt(l, t)]?.art : l.asset, l.w, l.h, l.visible && opacityOf(doc, l.id, t) >= .5, ...at ?? NONE); if (looks) of.push(JSON.stringify(looks.get(l.id)?.map(({ kind, v }) => [kind, v]) ?? 0)); }
	if (still && before && before.of.length === of.length && of.every((x, i) => x === before.of[i])) { c.d.set(before.d); if (before.cut) cut = true; show(snap.rgba, 1); return; }
	let whole = still, left = false; // whole: every picture is there
	c.d.fill(background === null ? 0 : snap.hex(background)); some = background !== null;
	for (let i = doc.layers.length - 1; i >= 0; i--) {
		const l = doc.layers[i], at = places.get(l.id), alpha = opacityOf(doc, l.id, t);
		if (!l.visible || !at || !at.every(Number.isFinite) || !(alpha >= .5) || Math.abs(at[0] * at[3] - at[1] * at[2]) < 1e-12) continue;
		if (isInk(l)) {
			if (ghosts?.id === l.id && ghosts.list.length) { flush(); for (const g of ghosts.list) { place(c.d, W, H, gridOf(doc.stage, g.art), at); const n = parseInt(g.color.slice(1), 16), v = (255 << 24 | (n & 255) << 16 | (n >> 8 & 255) << 8 | n >> 16) >>> 0; show(new Uint32Array(256).fill(v, 1), g.alpha); } }
			const k = celAt(l, t), now = live?.id === l.id ? live.items : null; if (k < 0 && !now) continue;
			let g = gridOf(doc.stage, l.cels[k]?.art ?? NONE); if (now) g = withInk(g, now, { snap, win: windowOf(doc.stage), pic: () => null, work: share() });
			if (looks) { const n = withLooks(g, looks, l, colors, 1); if (n !== g) g = { ...n, cut: g.cut || n.cut }; }
			if (g.cut) cut = left = true; place(c.d, W, H, g, at); some = true; continue;
		}
		const p = picOf(l.asset, colors);
		if (p) { const g = withLooks({ x: 0, y: 0, ...p }, looks, l, colors, p.w / l.w); if (g.cut) cut = left = true; place(c.d, W, H, g, times(at, [l.w / p.w, 0, 0, l.h / p.h, -l.w / 2, -l.h / 2])); some = true; continue; }
		whole = false; if (lost && look(l.asset).state !== "loading") { flush(); box(l, times(base, at)); }
	}
	if (whole) before = { of, d: c.d.slice(), cut: left };
	flush();
}
