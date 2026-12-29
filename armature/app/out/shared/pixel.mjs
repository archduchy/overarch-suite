// Pixel mode of a 2D project (0.6.2), for both sides: every pixel is one of the project's chosen colours or see-through, never anything between. Strokes, fills
// and pictures are the same data as in a smooth project (curves2d.mjs); here they are put onto whole pixels by hand, because a canvas always softens its edges.
// In here a pixel is a number: 0 = see-through, 1 = the first of the project's colours, and so on.
import { geometry } from "./curves2d.mjs";

/** work: how many pixels one frame may set before the rest of it is left out, so that a file made to be slow can't stop the window; side: of a stage; colors: a GIF holds 255 and see-through; reach: how far beyond the stage a drawing is kept, for when its layer moves. */
export const PIXEL = { side: 1024, colors: 255, reach: 1024, clear: 128, work: 4e8 };
export const STARTER = ["#1a1a20", "#ffffff", "#8c8c98", "#d23c3c", "#8a2430", "#f08a3c", "#f7d04a", "#5cb84a", "#2a6e4a", "#4ac8e0", "#3a6ee0", "#28307a", "#8a4ad0", "#f08ac0", "#8a5a34", "#f0c8a0"];
export const isPixel = (doc) => doc.stage?.pixel === true;
const num = (hex) => parseInt(hex.slice(1), 16);
export const hexOf = (n) => `#${n.toString(16).padStart(6, "0")}`;

// --- the chosen colours ---
const line = (v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
/** Oklab: how far two colours look apart is how far they are apart in here. */
function lab(n) {
	const r = line(n >> 16), g = line(n >> 8 & 255), b = line(n & 255);
	const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
	return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s];
}
/** The last few lists of colours, with what was asked of them: 16 MB each when a picture asks for everything. */
const snappers = new Map();
/** { of(0xrrggbb), hex("#rrggbb"), rgba } : the number of the colour that looks nearest (a colour of the list is itself); rgba[number] as a canvas' memory has it. */
export function snapper(colors) {
	let s = snappers.get(colors); if (s) { snappers.delete(colors); snappers.set(colors, s); return s; }
	const known = new Uint8Array(1 << 24), nums = colors.map(num), labs = nums.map(lab); nums.forEach((n, i) => { known[n] = i + 1; });
	const of = (n) => {
		if (known[n]) return known[n];
		const [l, a, b] = lab(n); let best = 0, far = Infinity;
		for (let i = 0; i < labs.length; i++) { const d = (labs[i][0] - l) ** 2 + (labs[i][1] - a) ** 2 + (labs[i][2] - b) ** 2; if (d < far) { far = d; best = i; } }
		return known[n] = best + 1;
	};
	s = { colors, of, hex: (h) => of(num(h)), rgba: Uint32Array.from([0, ...nums], (n, i) => i ? (255 << 24 | (n & 255) << 16 | (n >> 8 & 255) << 8 | n >> 16) >>> 0 : 0) };
	snappers.set(colors, s); if (snappers.size > 4) snappers.delete(snappers.keys().next().value);
	return s;
}
/** The colours of the strokes, fills and the background, in the order they are met: what a smooth project starts pixel mode with. Null when there are more than fit. */
export function coloursUsed(doc) {
	const all = new Set(doc.stage.background ? [doc.stage.background] : []);
	for (const l of doc.layers) for (const c of l.cels ?? []) for (const it of c.art) if (it.color) { all.add(it.color); if (all.size > PIXEL.colors) return null; }
	return [...all];
}

// --- a drawing on whole pixels: { x, y, w, h, d } ---
export const windowOf = (stage) => [-PIXEL.reach, -PIXEL.reach, stage.width + PIXEL.reach, stage.height + PIXEL.reach];
/** The grid with room for box too, as far as the window goes; the same one when it has that. */
export function grown(g, box, win) {
	const a = [Math.max(win[0], Math.floor(box[0]) - 1), Math.max(win[1], Math.floor(box[1]) - 1), Math.min(win[2], Math.ceil(box[2]) + 1), Math.min(win[3], Math.ceil(box[3]) + 1)];
	if (!(a[2] > a[0] && a[3] > a[1]) || a[0] >= g.x && a[1] >= g.y && a[2] <= g.x + g.w && a[3] <= g.y + g.h) return g;
	const x = Math.min(g.x, a[0]), y = Math.min(g.y, a[1]), w = Math.max(g.x + g.w, a[2]) - x, h = Math.max(g.y + g.h, a[3]) - y, d = new Uint8Array(w * h);
	for (let r = 0; r < g.h; r++) d.set(g.d.subarray(r * g.w, (r + 1) * g.w), (r + g.y - y) * w + g.x - x);
	return { x, y, w, h, d, work: g.work, cut: g.cut };
}
export const blank = (stage) => ({ x: 0, y: 0, w: stage.width, h: stage.height, d: new Uint8Array(stage.width * stage.height) });

const tips = new Map();
/** The tip of a brush n pixels wide: where each of its rows begins and ends. */
export function tip(n) {
	let t = tips.get(n); if (t) return t;
	const r = (n / 2 - .2) ** 2; t = new Int16Array(2 * n);
	for (let j = 0; j < n; j++) { let a = 0; while (a < n / 2 - 1 && (a + .5 - n / 2) ** 2 + (j + .5 - n / 2) ** 2 > r) a++; t[2 * j] = a; t[2 * j + 1] = n - a; }
	tips.set(n, t); return t;
}
/** The left or top pixel of a tip n wide with its middle at v. */
export const tipAt = (v, n) => Math.round(v - n / 2);
export const wide = (size) => Math.max(1, Math.round(size));
const pressed = (size, p) => wide(size * (.12 + .88 * p / 100));

const edges = new Map();
/** What a tip n wide covers after a step of dx, dy (each -1, 0 or 1) that it did not cover before: two pieces of each row, [from, to, from, to]. */
function edge(n, dx, dy) {
	const id = n * 9 + 3 * dy + dx; let e = edges.get(id); if (e) return e;
	const t = tip(n); e = new Int16Array(4 * n);
	for (let j = 0; j < n; j++) { const a = t[2 * j], b = t[2 * j + 1], o = j + dy, was = o >= 0 && o < n, p = was ? t[2 * o] - dx : b, q = was ? t[2 * o + 1] - dx : b; e[4 * j] = a; e[4 * j + 1] = Math.min(b, p); e[4 * j + 2] = Math.max(a, q); e[4 * j + 3] = b; }
	edges.set(id, e); return e;
}
let done = 0, most = 0; // pixels set in the frame that is being drawn, and how many it may set
function put(g, x, y, n, v) {
	done += 4 + n + (n * n >> 4);
	if (n === 1) { if (x >= g.x && y >= g.y && x < g.x + g.w && y < g.y + g.h) g.d[(y - g.y) * g.w + x - g.x] = v; return; }
	const t = tip(n);
	for (let j = Math.max(0, g.y - y), end = Math.min(n, g.y + g.h - y); j < end; j++) { const a = Math.max(0, x + t[2 * j] - g.x), b = Math.min(g.w, x + t[2 * j + 1] - g.x), row = (y + j - g.y) * g.w; if (b > a) g.d.fill(v, row + a, row + b); }
}
/** The same when the tip was drawn one step of dx, dy before: only what is new, so a wide brush costs its width and not its area. */
function step(g, x, y, n, dx, dy, v) {
	const e = edge(n, dx, dy); done += 4 + 4 * n;
	for (let j = Math.max(0, g.y - y), end = Math.min(n, g.y + g.h - y); j < end; j++) { const row = (y + j - g.y) * g.w; for (let k = 4 * j; k < 4 * j + 4; k += 2) for (let u = Math.max(0, x + e[k] - g.x), to = Math.min(g.w, x + e[k + 1] - g.x); u < to; u++) g.d[row + u] = v; }
}
/** Which part of the way from a to b (0 to 1) can touch the grid, or null: a line in a file may be thousands of times longer than what is seen of it. */
function near(g, ax, ay, bx, by, n) {
	let t0 = 0, t1 = 1;
	for (const [a, d, low, high] of [[ax, bx - ax, g.x - n, g.x + g.w], [ay, by - ay, g.y - n, g.y + g.h]]) {
		if (d === 0) { if (a < low || a > high) return null; continue; }
		const p = (low - a) / d, q = (high - a) / d; t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
	}
	return t0 <= t1 ? [t0, t1] : null;
}
function stroke(g, item, v) {
	const { xy, press } = geometry(item), size = (i) => press ? pressed(item.size, press[i]) : wide(item.size);
	let n = size(0), x = tipAt(xy[0], n), y = tipAt(xy[1], n); put(g, x, y, n, v);
	for (let i = 1; i < xy.length / 2 && done < most; i++) {
		const m = size(i), u = tipAt(xy[2 * i], m), w = tipAt(xy[2 * i + 1], m), steps = Math.max(Math.abs(u - x), Math.abs(w - y), Math.abs(m - n)), part = near(g, x, y, u, w, Math.max(m, n));
		if (part && steps) for (let k = Math.max(1, Math.floor(part[0] * steps)), end = Math.min(steps, Math.ceil(part[1] * steps)), lx = x, ly = y, ln = k === 1 ? n : 0; k <= end && done < most; k++) {
			const f = k / steps, a = Math.round(x + (u - x) * f), b = Math.round(y + (w - y) * f), c = m === n ? n : Math.round(n + (m - n) * f);
			if (c > 1 && c === ln && Math.abs(a - lx) < 2 && Math.abs(b - ly) < 2) step(g, a, b, c, a - lx, b - ly, v); else put(g, a, b, c, v);
			lx = a; ly = b; ln = c;
		}
		x = u; y = w; n = m;
	}
}
/** What an odd number of outlines surrounds, seen from the middle of each pixel. */
function fill(g, item, v) {
	const { loops, box } = geometry(item), x0 = Math.max(g.x, Math.floor(box[0])), y0 = Math.max(g.y, Math.floor(box[1])), x1 = Math.min(g.x + g.w, Math.ceil(box[2])), y1 = Math.min(g.y + g.h, Math.ceil(box[3])), w = x1 - x0 + 1; if (!(x1 > x0 && y1 > y0)) return;
	done += 2 * w * (y1 - y0);
	const odd = new Uint8Array(w * (y1 - y0));
	for (const p of loops) for (let i = 0; i < p.length; i += 2) {
		const k = (i + 2) % p.length; let ax = p[i], ay = p[i + 1], bx = p[k], by = p[k + 1]; if (ay === by) continue; if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay]; done += 4 + 2 * Math.max(0, Math.min(y1, by) - Math.max(y0, ay)); if (done > most) return;
		for (let y = Math.max(y0, Math.ceil(ay - .5)), end = Math.min(y1, Math.ceil(by - .5)); y < end; y++) { const x = Math.ceil(ax + (bx - ax) * (y + .5 - ay) / (by - ay) - .5); odd[(y - y0) * w + Math.min(x1, Math.max(x0, x)) - x0] ^= 1; }
	}
	for (let y = y0; y < y1; y++) { let on = 0, at = (y - g.y) * g.w + x0 - g.x; const row = (y - y0) * w; for (let x = 0; x < w - 1; x++, at++) { on ^= odd[row + x]; if (on && (item.over || g.d[at] === 0)) g.d[at] = v; } }
}
function picture(g, it, pic) {
	if (!pic) return; done += 2 * Math.max(0, Math.min(g.x + g.w, it.x + it.w) - Math.max(g.x, it.x)) * Math.max(0, Math.min(g.y + g.h, it.y + it.h) - Math.max(g.y, it.y));
	for (let y = Math.max(g.y, it.y), y1 = Math.min(g.y + g.h, it.y + it.h); y < y1; y++) {
		const row = Math.floor((y - it.y + .5) * pic.h / it.h) * pic.w, to = (y - g.y) * g.w - g.x;
		for (let x = Math.max(g.x, it.x), x1 = Math.min(g.x + g.w, it.x + it.w); x < x1; x++) { const v = pic.d[row + Math.floor((x - it.x + .5) * pic.w / it.w)]; if (v) g.d[to + x] = v; }
	}
}
/** g with these items put onto it: always a new grid; `cut` when it was too much and the rest is left out. how: { snap, win, pic(asset) → { w, h, d } or null, work: how many pixels it may set }. */
export function withInk(g, items, { snap, win, pic, work = PIXEL.work }) {
	let room = null; // for all of them at once: a grid that grows is a copy
	for (const it of items) { if (it.tool === "eraser") continue; const { box: b } = geometry(it); if (b[2] + 1 <= win[0] || b[3] + 1 <= win[1] || b[0] - 1 >= win[2] || b[1] - 1 >= win[3]) continue; if (!room) room = [...b]; else { room[0] = Math.min(room[0], b[0]); room[1] = Math.min(room[1], b[1]); room[2] = Math.max(room[2], b[2]); room[3] = Math.max(room[3], b[3]); } }
	let out = room ? grown(g, room, win) : g;
	if (out === g) out = { ...g, d: g.d.slice() };
	done = g.work ?? 0; most = work;
	for (const it of items) { if (done > most) break; if (it.tool === "picture") picture(out, it, pic(it.asset)); else if (it.tool === "fill") fill(out, it, snap.hex(it.color)); else stroke(out, it, it.tool === "eraser" ? 0 : snap.hex(it.color)); }
	out.work = done; out.cut = done > most; return out;
}
/** Puts a grid onto the stage's pixels through m (the grid's own pixels → the stage's): the pixel whose middle lies under the middle of each one. */
export function place(out, W, H, g, m) {
	const e = m[4] + m[0] * g.x + m[2] * g.y, f = m[5] + m[1] * g.x + m[3] * g.y;
	if (Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[3] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9) {
		const dx = Math.round(e), dy = Math.round(f), x0 = Math.max(0, -dx), x1 = Math.min(g.w, W - dx);
		for (let y = Math.max(0, -dy), y1 = Math.min(g.h, H - dy); y < y1; y++) for (let i = y * g.w + x0, end = y * g.w + x1, to = (y + dy) * W + x0 + dx; i < end; i++, to++) if (g.d[i]) out[to] = g.d[i];
		return;
	}
	const k = m[0] * m[3] - m[1] * m[2]; if (!(Math.abs(k) > 1e-12)) return;
	const a = m[3] / k, b = -m[1] / k, c = -m[2] / k, d = m[0] / k, xs = [0, g.w * m[0], g.h * m[2], g.w * m[0] + g.h * m[2]].map((v) => v + e), ys = [0, g.w * m[1], g.h * m[3], g.w * m[1] + g.h * m[3]].map((v) => v + f);
	const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W, Math.ceil(Math.max(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H, Math.ceil(Math.max(...ys)));
	for (let y = y0; y < y1; y++) {
		// a hair to one side: where a middle lies exactly between two pixels, every row decides alike
		let u = a * (x0 + .5 - e) + c * (y + .5 - f) + 1e-6, v = b * (x0 + .5 - e) + d * (y + .5 - f) + 1e-6;
		for (let x = x0; x < x1; x++, u += a, v += b) if (u >= 0 && v >= 0 && u < g.w && v < g.h) { const n = g.d[(v | 0) * g.w + (u | 0)]; if (n) out[y * W + x] = n; }
	}
}

// --- from pixels back to data ---
/** Which pixels hang together with the one at `start` (up, down, left, right). */
export function flood(pass, W, H, start) {
	const mask = new Uint8Array(W * H), todo = [start]; let count = 0;
	while (todo.length) {
		let i = todo.pop(); if (mask[i]) continue;
		const y = i / W | 0, low = y * W, end = low + W; while (i > low && !mask[i - 1] && pass(i - 1)) i--;
		let above = false, below = false;
		for (; i < end && !mask[i] && pass(i); i++) {
			mask[i] = 1; count++;
			if (y > 0) { const up = !mask[i - W] && pass(i - W); if (up && !above) todo.push(i - W); above = up; }
			if (y < H - 1) { const down = !mask[i + W] && pass(i + W); if (down && !below) todo.push(i + W); below = down; }
		}
	}
	return { mask, count };
}
/** The outlines of a mask as lists of corners, holes too. Null when there are more than `most` corners. */
export const trace = (mask, W, H, most) => { const all = traces(mask, W, H, most); return all && (all.get(1) ?? []); };
/** The same for every number but 0 in one go: number → its outlines, each number with `most` corners at the most. */
export function traces(mask, W, H, most) {
	let me = 0; const seen = new Uint8Array(W * H), at = (x, y) => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x] === me, out = new Map(), corners = new Map();
	// going right, down, left, up along the edges with the filled side on the right hand
	const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1], LX = [0, 0, -1, -1], LY = [-1, 0, 0, -1], RX = [0, -1, -1, 0], RY = [0, 0, -1, -1];
	for (let sy = 0; sy < H; sy++) for (let sx = 0; sx < W; sx++) {
		const s = sy * W + sx; if (!mask[s] || seen[s] || sy > 0 && mask[s - W] === mask[s]) continue;
		const loop = []; let x = sx, y = sy, d = 0, n = corners.get(me = mask[s]) ?? 0;
		do {
			if (d === 0) seen[y * W + x] = 1;
			x += DX[d]; y += DY[d];
			const next = at(x + LX[d], y + LY[d]) ? (d + 3) % 4 : at(x + RX[d], y + RY[d]) ? d : (d + 1) % 4;
			if (next !== d) { loop.push(x, y); if (++n > most) return null; } d = next;
		} while (x !== sx || y !== sy || d !== 0);
		corners.set(me, n); if (out.has(me)) out.get(me).push(loop); else out.set(me, [loop]);
	}
	return out;
}
/** At most n colours that stand for all of these (a Map 0xrrggbb → how often): the widest group is cut in the middle again and again, and each gives its commonest colour. */
export function fewer(all, n) {
	const boxes = [[...all]], span = (b) => { let best = [0, 0]; for (const s of [16, 8, 0]) { let low = 255, high = 0; for (const [c] of b) { const v = c >> s & 255; if (v < low) low = v; if (v > high) high = v; } if (high - low > best[0]) best = [high - low, s]; } return best; };
	const wide = boxes.map(span);
	while (boxes.length < n) {
		let k = 0; for (let i = 1; i < boxes.length; i++) if (wide[i][0] > wide[k][0]) k = i; if (wide[k][0] === 0) break;
		const b = boxes[k], s = wide[k][1]; b.sort((x, y) => (x[0] >> s & 255) - (y[0] >> s & 255)); let half = 0, at = 0; for (const [, c] of b) half += c; half /= 2;
		for (let sum = 0; at < b.length - 1 && (sum += b[at][1]) < half;) at++;
		at = Math.max(1, at); const rest = b.splice(at); boxes.push(rest); wide[k] = span(b); wide.push(span(rest));
	}
	return boxes.map((b) => b.reduce((x, y) => y[1] > x[1] ? y : x)[0]);
}
