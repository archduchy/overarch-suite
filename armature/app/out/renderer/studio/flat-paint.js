// How a 2D project looks at a moment: one way of drawing for the stage in the window and for the export, so what is seen is what comes out.
import { app } from "./app.js";
import { flatOf, opacityOf, times } from "../../shared/flat.mjs";
import { moves as movedBy } from "../../shared/base.mjs";
import { fetchAll, look } from "./flat-pictures.js";
import { assetsIn, celAt, isInk } from "../../shared/curves2d.mjs";
import { boxOfArt, ink } from "./flat-ink.js";
import { beginLooks, drawLook } from "./look-draw.js";
import { looksAt } from "../../shared/look.mjs";
import { paintPixels } from "./flat-pixels.js";
import { isPixel } from "../../shared/pixel.mjs";

const nothing = () => null;
/** Where every picture is at t: id → [a, b, c, d, e, f] on the stage. */
export function placesOf(doc, t) {
	const { nulls } = app.sceneAt(doc, nothing, t, app.sceneDeps.holds), out = new Map();
	for (const l of doc.layers) if (nulls[l.id]) out.set(l.id, flatOf(nulls[l.id]));
	return out;
}
const MOVES = ["position.x", "position.y", "rotation", "scale.x", "scale.y", "anchor.x", "anchor.y"];
/** Whether keys, a shake, or a hand just now (`held`: the layer that is dragged), move this layer or one it hangs from. */
function moves(doc, l, held) {
	for (let at = l, n = 0; at && n <= doc.layers.length; n++) {
		if (at.id === held || held?.has?.(at.id) || movedBy(doc, at.id, { from: 0, to: doc.comp.length }) !== null || MOVES.some((p) => doc.tracks[`${at.id}.${p}`]?.length > 1)) return true;
		const up = at.parent && (at.parent.layer ?? at.parent); at = up ? doc.layers.find((x) => x.id === up) : null;
	}
	return false;
}
/** Where on the canvas the stage is seen, in whole pixels. */
export function seenAt(ctx, stage, base) {
	const { width, height } = ctx.canvas;
	return [Math.max(0, Math.floor(base[4])), Math.max(0, Math.floor(base[5])), Math.min(width, Math.ceil(base[4] + stage.width * base[0])), Math.min(height, Math.ceil(base[5] + stage.height * base[3]))];
}
/** The look effects of the layers that are seen: id → list, or null when no layer has any. */
function looksOf(doc, t) {
	if (doc.effects === undefined) return null; const out = new Map();
	for (const l of doc.layers) if (l.visible) { const list = looksAt(doc, l.id, t, app.valueAt); if (list.length) out.set(l.id, list); }
	if (!out.size) return null; beginLooks(out.values()); return out;
}
/** A layer with look effects, or false when there is nothing of it to draw them on. */
function withLooks(ctx, l, list, o, i, now) {
	if (!isInk(l)) { const e = look(l.asset), box = [-l.w / 2, -l.h / 2, l.w / 2, l.h / 2]; if (e.state !== "ready") return false; drawLook(ctx, { ...o, list, box, of: e.bitmap, content: (c, m) => { c.setTransform(...m); c.drawImage(e.bitmap, box[0], box[1], l.w, l.h); } }); return true; }
	const art = l.cels[i]?.art ?? [], box = boxOfArt(now ? [...art, ...now] : art); if (!box) return true;
	drawLook(ctx, { ...o, list, box, of: now ? null : art, content: (c, m, clip, loose) => ink(c, art, m, clip, { loose, live: now }) }); return true;
}
/**
 * Draws the stage at t onto ctx. base: the stage's place on the canvas, as [a, b, c, d, e, f].
 * lost: { fill, ink, font } draws a box where a picture is missing, else it is left out.
 * Only the window gives the rest: live { id, items } is a stroke still being drawn, ghosts { id, list: [{ art, color, alpha }] } lie under that layer's drawing,
 * held is the layer dragged just now, and quick is for a view that is being moved.
 */
export function paint(ctx, doc, t, base, { places = placesOf(doc, t), background = null, lost = null, live = null, ghosts = null, held = null, quick = false } = {}) {
	const { width, height } = doc.stage, clip = seenAt(ctx, doc.stage, base), looks = looksOf(doc, t);
	for (const l of doc.layers) if (isInk(l) && assetsIn(l).length) { fetchAll(doc); break; }
	const box = (l, m) => {
		ctx.setTransform(...m); ctx.fillStyle = lost.fill; ctx.fillRect(-l.w / 2, -l.h / 2, l.w, l.h);
		const size = Math.min(l.h / 4, l.w / 10); ctx.fillStyle = lost.ink; ctx.font = `${size}px ${lost.font}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(l.name, 0, 0, l.w * .9);
	};
	ctx.save();
	if (isPixel(doc)) { paintPixels(ctx, doc, t, base, { places, background, lost, live, ghosts, box, looks }); ctx.restore(); return; }
	ctx.setTransform(...base); ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip();
	if (background !== null) { ctx.fillStyle = background; ctx.fillRect(0, 0, width, height); }
	ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
	for (let i = doc.layers.length - 1; i >= 0; i--) {
		const l = doc.layers[i], at = places.get(l.id);
		if (!l.visible || !at) continue;
		const m = times(base, at), alpha = opacityOf(doc, l.id, t);
		if (!m.every(Number.isFinite) || !(alpha > 0) || Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-12) continue;
		const list = looks?.get(l.id), at0 = [Math.round(base[4]), Math.round(base[5])];
		if (isInk(l)) {
			const i = celAt(l, t), loose = quick || moves(doc, l, held), now = live?.id === l.id ? live.items : null;
			if (ghosts?.id === l.id) for (const g of ghosts.list) { ctx.globalAlpha = alpha * g.alpha; ink(ctx, g.art, m, clip, { loose, tint: g.color }); }
			if (list) { withLooks(ctx, l, list, { m, alpha, clip, origin: at0, loose }, i, now); continue; }
			ctx.globalAlpha = alpha; if (i >= 0 || now) ink(ctx, l.cels[i]?.art ?? [], m, clip, { loose, live: now });
			continue;
		}
		if (list && withLooks(ctx, l, list, { m, alpha, clip, origin: at0, loose: quick || moves(doc, l, held) })) continue;
		const e = look(l.asset);
		ctx.setTransform(...m); ctx.globalAlpha = alpha;
		if (e.state === "ready") ctx.drawImage(e.bitmap, -l.w / 2, -l.h / 2, l.w, l.h);
		else if (lost && e.state !== "loading") box(l, m);
	}
	ctx.restore();
}
