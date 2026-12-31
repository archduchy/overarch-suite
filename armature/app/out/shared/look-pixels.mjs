// Look effects in pixel mode: a layer is a grid of colour numbers there (pixel.mjs), so nothing gets a soft edge or a colour that isn't one of the project's.
// An outline and a shadow are whole pixels in the nearest of its colours, there or not there; the effects on colours change each number into the nearest one.
import { grown, hexOf } from "./pixel.mjs";
import { rgbOf } from "./look.mjs";

/** work: cells that all layers of a picture may cost together, so that a file made to be slow can't stop the window; reach: how far a grid grows. */
export const LOOK_PIXELS = { work: 3e8, reach: 1536 };
const rad = Math.PI / 180, hex = (c) => hexOf(c.map((v) => Math.round(v * 255)).reduce((n, v) => n << 8 | v, 0));
const withRoom = (g, by, win) => { const n = grown(g, [g.x - by[0], g.y - by[1], g.x + g.w + by[2], g.y + g.h + by[3]], win); return n === g ? { ...g, d: g.d.slice() } : n; };

/** What lies within `far` pixels of the shape, as 1; the shape itself too. Each column says for every pixel how near the shape is above or below, and that is how wide it reaches along the row. */
export function widened({ w, h, d }, far) {
	const near = new Int32Array(w * h).fill(1 << 20), out = new Uint8Array(w * h), most = (far + .3) ** 2, R = Math.floor(far + .3), wide = new Int32Array(R + 1), steps = new Int32Array(w + 1);
	for (let k = 0; k <= R; k++) wide[k] = Math.floor(Math.sqrt(most - k * k));
	for (let x = 0; x < w; x++) { let n = 1 << 20; for (let i = x; i < w * h; i += w) near[i] = n = d[i] ? 0 : n + 1; n = 1 << 20; for (let i = w * (h - 1) + x; i >= 0; i -= w) { n = d[i] ? 0 : n + 1; if (n < near[i]) near[i] = n; } }
	for (let y = 0; y < h; y++) {
		const row = y * w; let some = false; for (let x = 0; x < w; x++) { const n = near[row + x]; if (n > R) continue; some = true; steps[Math.max(0, x - wide[n])]++; steps[Math.min(w, x + wide[n] + 1)]--; }
		if (some) { let n = 0; for (let x = 0; x < w; x++) { n += steps[x]; if (n > 0) out[row + x] = 1; } steps.fill(0); }
	}
	return out;
}
const ways = {
	outline(g, v, { snap, scale, win }) {
		const far = Math.round(v.width * scale); if (far < 1 || v.opacity < 50) return g;
		const n = withRoom(g, [far, far, far, far], win), on = widened(n, far), c = snap.hex(v.color.toLowerCase()); for (let i = 0; i < on.length; i++) if (on[i] && n.d[i] === 0) n.d[i] = c; return n;
	},
	dropShadow(g, v, { snap, scale, win }) {
		if (v.opacity < 50) return v.only ? { ...g, d: new Uint8Array(g.d.length) } : g;
		const dx = Math.round(Math.sin(v.direction * rad) * v.distance * scale), dy = Math.round(-Math.cos(v.direction * rad) * v.distance * scale), c = snap.hex(v.color.toLowerCase());
		const n = withRoom(g, [Math.max(0, -dx), Math.max(0, -dy), Math.max(0, dx), Math.max(0, dy)], win); if (v.only) n.d.fill(0);
		for (let y = 0; y < g.h; y++) { const to = y + g.y + dy - n.y; if (to < 0 || to >= n.h) continue; for (let x = 0; x < g.w; x++) { const at = x + g.x + dx - n.x; if (g.d[y * g.w + x] && at >= 0 && at < n.w && n.d[to * n.w + at] === 0) n.d[to * n.w + at] = c; } }
		return n;
	}
};
/** The grid with these effects (from look.mjs' `looksAt`): a new one, `cut` when it was more than `work` and the rest is left out. scale: cells for one pixel of the layer. colors: the project's. */
export function lookGrid(g, list, { snap, colors, scale = 1, work = LOOK_PIXELS.work }) {
	const R = LOOK_PIXELS.reach, win = [g.x - R, g.y - R, g.x + g.w + R, g.y + g.h + R]; let done = 0, out = g;
	for (const { kind, look, v } of list) {
		if (!look.pixel) continue; done += out.w * out.h; if (done > work) return { ...out, cut: true };
		if (look.pixel === "shape") { out = ways[kind](out, v, { snap, scale, win }); continue; }
		const way = look.colour(v), to = Uint8Array.from([0, ...colors.map((c) => snap.hex(hex(way(rgbOf(c)))))]), d = new Uint8Array(out.d.length); for (let i = 0; i < d.length; i++) d[i] = to[out.d[i]]; out = { ...out, d };
	}
	return out;
}
