// The Fill tool: what lies together round a point, as an outline. It is made from a drawing's own picture, but kept as a shape, so it is sharp at any size.
import { fillItem, INK } from "../../shared/curves2d.mjs";
import { flood, trace } from "../../shared/pixel.mjs";
import { outline, putAll } from "./flat-ink.js";

/** pixels: how fine the stage is looked at; clear: less than this counts as see-through; near: how far a colour may be off; ragged: corners an outline may have before it is made simpler. */
const HOW = { pixels: 4e6, clear: 100, near: 60, ragged: 2e6 };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** One pixel more on every side: the fill then reaches under the soft edge of the lines round it. `may`: only onto these pixels. */
function grown(mask, W, H, may = () => true) {
	const out = mask.slice();
	for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (!mask[i] && may(i) && (x > 0 && mask[i - 1] || x < W - 1 && mask[i + 1] || y > 0 && mask[i - W] || y < H - 1 && mask[i + W])) out[i] = 1;
	return out;
}
/** Fewer corners, none of them further off than `off`. */
function simpler(p, off) {
	const n = p.length / 2; if (n < 4) return p;
	const keep = new Uint8Array(n); let far = 0, best = -1; for (let i = 1; i < n; i++) { const d = (p[2 * i] - p[0]) ** 2 + (p[2 * i + 1] - p[1]) ** 2; if (d > best) { best = d; far = i; } }
	keep[0] = keep[far] = 1; const todo = [[0, far], [far, n]];
	while (todo.length) {
		const [a, b] = todo.pop(), ax = p[2 * a], ay = p[2 * a + 1], e = b % n, dx = p[2 * e] - ax, dy = p[2 * e + 1] - ay, l = Math.hypot(dx, dy) || 1; let most = off, at = -1;
		for (let i = a + 1; i < b; i++) { const d = Math.abs((p[2 * i] - ax) * dy - (p[2 * i + 1] - ay) * dx) / l; if (d > most) { most = d; at = i; } }
		if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
	}
	const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(p[2 * i], p[2 * i + 1]); return out;
}
const area = (p) => { let a = 0; for (let i = 0, n = p.length; i < n; i += 2) { const k = (i + 2) % n; a += p[i] * p[k + 1] - p[k] * p[i + 1]; } return a / 2; };

/** `art` with the place round [px, py] in `color`; the same art when it has that colour already, or a sentence. rect: the part of the drawing on the stage. */
export function filled(art, [px, py], color, [x0, y0, x1, y1]) {
	const w = x1 - x0, h = y1 - y0; if (!(w > 0 && h > 0)) return "The drawing is squeezed too thin to fill.";
	const s = Math.min(2, Math.sqrt(HOW.pixels / (w * h)), 8000 / Math.max(w, h)), W = Math.max(1, Math.ceil(w * s)), H = Math.max(1, Math.ceil(h * s)), canvas = new OffscreenCanvas(W, H), ctx = canvas.getContext("2d", { willReadFrequently: true });
	ctx.setTransform(s, 0, 0, s, -x0 * s, -y0 * s); putAll(ctx, art);
	const d = ctx.getImageData(0, 0, W, H).data, cx = Math.floor((px - x0) * s), cy = Math.floor((py - y0) * s); if (cx < 0 || cy < 0 || cx >= W || cy >= H) return "Click inside the stage to fill.";
	const start = cy * W + cx, [r, g, b, a] = d.slice(4 * start, 4 * start + 4), empty = a < HOW.clear, like = (c) => Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b);
	if (!empty && like(rgb(color)) <= 3) return art;
	const pass = empty ? (i) => d[4 * i + 3] < HOW.clear : (i) => d[4 * i + 3] >= HOW.clear && Math.abs(d[4 * i] - r) + Math.abs(d[4 * i + 1] - g) + Math.abs(d[4 * i + 2] - b) <= HOW.near;
	const { mask } = flood(pass, W, H, start); let wide = grown(mask, W, H);
	// and further where the line hides it altogether, so that no light seam is left between the two
	if (empty) for (let k = 0; k < 2; k++) wide = grown(wide, W, H, (i) => d[4 * i + 3] === 255);
	const found = trace(wide, W, H, HOW.ragged);
	if (!found) return "The lines here are too ragged to fill.";
	const loops = found.map((p) => simpler(p, .75)).filter((p) => p.length >= 6 && Math.abs(area(p)) >= 3).map((p) => p.map((v, i) => (i % 2 ? y0 : x0) + v / s));
	if (!loops.length) return "This spot is too small to fill.";
	if (loops.reduce((n, p) => n + p.length / 2, 0) > INK.outline) return "The lines here are too ragged to fill.";
	if (empty) return [...art, fillItem(color, loops, false)];
	// all that shows of a fill lies in the place clicked: what is under the lines doesn't count
	const whole = (it) => {
		ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); ctx.setTransform(s, 0, 0, s, -x0 * s, -y0 * s); ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = "#000"; ctx.fill(outline(it), "evenodd");
		const own = ctx.getImageData(0, 0, W, H).data; let all = 0, left = 0; for (let i = 0; i < W * H; i++) if (own[4 * i + 3] === 255) { all++; if (!wide[i] && pass(i)) left++; } return left <= .03 * all;
	};
	// a filled place: the new colour goes where that fill was, so lines drawn since stay in front of it
	for (let k = art.length - 1; k >= 0; k--) {
		const it = art[k]; if (it.tool !== "fill" || like(rgb(it.color)) > HOW.near) continue;
		ctx.setTransform(1, 0, 0, 1, 0, 0); if (!ctx.isPointInPath(outline(it), px, py, "evenodd")) continue;
		if (whole(it)) return art.map((x, i) => i === k ? { ...it, color } : x);
		const at = it.over ? k + 1 : k; return [...art.slice(0, at), fillItem(color, loops, it.over), ...art.slice(at)];
	}
	return [...art, fillItem(color, loops, true)];
}

/** The same in pixel mode: exactly the pixels of one colour that hang together there, no more and no less. grid: the drawing with room for all of the stage. */
export function filledPixels(art, [px, py], color, grid, to) {
	const x = Math.floor(px) - grid.x, y = Math.floor(py) - grid.y; if (x < 0 || y < 0 || x >= grid.w || y >= grid.h) return "Click inside the stage to fill.";
	const start = y * grid.w + x, from = grid.d[start]; if (from === to) return art;
	const found = trace(flood((i) => grid.d[i] === from, grid.w, grid.h, start).mask, grid.w, grid.h, INK.outline);
	return found ? [...art, fillItem(color, found.map((p) => p.map((v, i) => v + (i % 2 ? grid.y : grid.x))), true)] : "The lines here are too ragged to fill.";
}
