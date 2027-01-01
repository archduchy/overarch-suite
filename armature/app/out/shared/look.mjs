// Look effects for the layers of a 2D project: what each one is called, its values with their limits, and how it is calculated. For both sides, without a canvas:
// an effect says which drawing steps make it, and renderer/studio/look-draw.js carries them out, the same way for the window and for the exports.
// Sizes are pixels of the layer, before its own turn and size, as in After Effects: a shadow turns with its layer, and an outline grows with it.
// Pixel mode has its own way: look-pixels.mjs. Notes and measurements: docs/120-look.md.
//
// KINDS is the only list of names, first values and limits (docs/120-contract.md, 2.6). Beside its `params` a kind has
// reach(v): how far it draws beyond what it is given. still(v): with these values it changes nothing. work: how much it costs, 1 for one drawing.
// draw(v, scale): the steps, a list of { from, to, ... }: draws the board `from` onto the board `to` ("in" is what the effect is given, "out" what it gives, any
// other name is a board in between), at: [[x, y], ...] once at each place, blur: how far it is spread, matrix: other colours (20 numbers, see `matrixOn`), under:
// behind what is there, cut: takes away what is there, keep: leaves only what is there, pixels: a function that changes each pixel's colour.
// colour(v): the same for one colour, r, g, b from 0 to 1. pixel: what it does in pixel mode ("shape" or "colour"), or null, and then `pixelWhy` says why not.

const rad = Math.PI / 180;
export const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const clamp1 = (v) => Math.min(1, Math.max(0, v));
/** Red, green, blue and alpha of a colour through a matrix: 4 rows of 5, the last of each row is added. */
export function matrixOn(m, [r, g, b, a = 1]) { return [0, 5, 10, 15].map((i) => clamp1(m[i] * r + m[i + 1] * g + m[i + 2] * b + m[i + 3] * a + m[i + 4])); }
const throughMatrix = (m) => (c) => matrixOn(m, c).slice(0, 3);
/** One colour in the layer's shape. gain and less: its alpha times gain, minus less. */
const plain = (hex, gain = 1, less = 0) => { const [r, g, b] = rgbOf(hex); return [0, 0, 0, 0, r, 0, 0, 0, 0, g, 0, 0, 0, 0, b, 0, 0, 0, gain, -less]; };
/** The colours stay (made brighter, a light one would turn yellow), the alpha times gain. */
const louder = (gain) => [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, gain, 0];

const px = (name, label, first, max, more = {}) => ({ name, label, type: "number", unit: "px", first, min: 0, max, step: .5, decimals: 1, keys: true, ...more });
const times = (name, label, first, max, more = {}) => ({ name, label, type: "number", unit: "×", first, min: 0, max, step: .01, decimals: 2, keys: true, ...more });
const percent = (name, label, first) => ({ name, label, type: "number", unit: "%", first, min: 0, max: 100, step: 1, decimals: 0, keys: true });
const degrees = (name, label, first) => ({ name, label, type: "number", unit: "°", first, min: -36000, max: 36000, step: 1, decimals: 1, keys: true });
const color = (name, label, first) => ({ name, label, type: "color", first, keys: false });
const flip = (name, label, first) => ({ name, label, type: "switch", first, keys: false });

/** A spread of this many pixels to the eye is a bell curve half as wide; three times that is where it ends. */
const SPREAD = .5, END = 1.5;

const blur = {
	label: "Blur", params: [px("radius", "Radius", 10, 500)],
	still: (v) => !(v.radius > 0), reach: (v) => END * v.radius, work: 2, pixel: null, pixelWhy: "Blur makes soft edges, which pixel mode doesn't have.",
	draw: (v) => [{ from: "in", to: "out", blur: SPREAD * v.radius }]
};
/** Light round the layer: a tight one and a wide one together fall off as light does; one alone looks like a coloured shadow. */
const glow = {
	label: "Glow", params: [times("amount", "Amount", 1, 10), px("radius", "Radius", 30, 500), flip("own", "Own Colours", true), color("color", "Colour", "#ffd060")],
	still: (v) => !(v.amount > 0), reach: (v) => END * v.radius, work: 5, pixel: null, pixelWhy: "Glow makes soft edges, which pixel mode doesn't have.",
	draw(v) {
		const paint = (gain) => v.own ? louder(gain) : plain(v.color, gain);
		return [{ from: "in", to: "out" }, { from: "in", to: "out", under: true, blur: SPREAD * v.radius * .3, matrix: paint(v.amount) }, { from: "in", to: "out", under: true, blur: SPREAD * v.radius, matrix: paint(1.4 * v.amount) }];
	}
};
/** 0° is up, 90° to the right, as in After Effects. */
const shadowAt = (v) => [Math.sin(v.direction * rad) * v.distance, -Math.cos(v.direction * rad) * v.distance];
const shadow = {
	label: "Drop Shadow",
	params: [percent("opacity", "Opacity", 50), degrees("direction", "Direction", 135), px("distance", "Distance", 12, 2000), px("softness", "Softness", 10, 500), color("color", "Colour", "#000000"), flip("only", "Shadow Only", false)],
	still: (v) => !v.only && !(v.opacity > 0), reach: (v) => v.distance + END * v.softness, work: 3, pixel: "shape",
	draw(v) { const cast = { from: "in", to: "out", at: [shadowAt(v)], blur: SPREAD * v.softness, matrix: plain(v.color, v.opacity / 100) }; return v.only ? [cast] : [{ from: "in", to: "out" }, { ...cast, under: true }]; }
};
const ring = (r, n, turn) => Array.from({ length: n }, (_, i) => { const a = 2 * Math.PI * (i + turn) / n; return [r * Math.cos(a), r * Math.sin(a)]; });
/** So many places round a circle that the edge between two of them falls back by a fifth of a board pixel at most. */
const places = (far, scale) => Math.min(80, Math.max(12, Math.ceil(7 * Math.sqrt(far * scale))));
const outline = {
	label: "Outline", params: [px("width", "Width", 6, 200), percent("opacity", "Opacity", 100), color("color", "Colour", "#ffffff")],
	still: (v) => !(v.width > 0 && v.opacity > 0), reach: (v) => v.width + 1, work: 16, pixel: "shape",
	/** The shape stamped round a circle, small circles first: each twice as wide as what is filled already, or gaps would be left beside thin lines. After each the edge is made sharp again, else it would creep outwards by its softness (to within a third of a pixel; tools/probes/look-wide.cjs). scale: board pixels for one of the layer. */
	draw(v, scale = 1) {
		const list = [], parts = []; let left = v.width, far = 0, name = "in", n = 0;
		while (left > .7 / scale && parts.length < 7) { const r = left * 2 / 3; parts.push(r); left -= r; } parts.push(left); parts.reverse();
		// what is faint doesn't count: the edge of the shape is where half of it is there
		list.push({ from: "in", to: "s", matrix: plain("#000000", 4, 1.2) }); name = "s";
		for (const [i, r] of parts.entries()) { const to = `r${n++}`; far += r; list.push({ from: name, to, at: [[0, 0], ...ring(r, places(far, scale), i % 2 / 2)] }, { from: to, to: `${to}s`, matrix: plain("#000000", 3, 2) }); name = `${to}s`; }
		// the last bit of blur makes the edge smooth, the matrix with it leaves an upright one crisp. Under a layer that is partly see-through the outline must not show: only a hair of it lies under the edge
		const hair = 1.5 / scale; list.push({ from: name, to: "e", blur: .5 / scale, matrix: plain("#000000", 1.1, .05) }, { from: "in", to: "m", matrix: plain("#000000", 6, .6) }, { from: "m", to: "c" }, ...ring(hair, 8, 0).map((p) => ({ from: "m", to: "c", at: [p], keep: true })), { from: "c", to: "e", cut: true });
		return [...list, { from: "in", to: "out" }, { from: "e", to: "out", under: true, matrix: plain(v.color, v.opacity / 100) }];
	}
};
const LIGHT = [.2126, .7152, .0722];
function tintMatrix(v) {
	const a = v.amount, t = rgbOf(v.color), rows = [0, 1, 2].map((i) => { const row = [0, 0, 0, 0, 0]; row[i] = 1 - a; if (v.shading) for (let k = 0; k < 3; k++) row[k] += a * t[i] * LIGHT[k]; else row[4] = a * t[i]; return row; });
	return [...rows.flat(), 0, 0, 0, 1, 0];
}
const tint = {
	label: "Tint", params: [times("amount", "Amount", 1, 1), color("color", "Colour", "#ff9a3c"), flip("shading", "Keep Light and Dark", true)],
	still: (v) => !(v.amount > 0), reach: () => 0, work: 1, pixel: "colour",
	draw: (v) => [{ from: "in", to: "out", matrix: tintMatrix(v) }], colour: (v) => throughMatrix(tintMatrix(v))
};
const toneMatrix = (v) => { const k = v.brightness * v.contrast, o = .5 * (1 - v.contrast); return [k, 0, 0, 0, o, 0, k, 0, 0, o, 0, 0, k, 0, o, 0, 0, 0, 1, 0]; };
const tone = {
	label: "Brightness & Contrast", params: [times("brightness", "Brightness", 1, 100), times("contrast", "Contrast", 1, 100)],
	still: (v) => v.brightness === 1 && v.contrast === 1, reach: () => 0, work: 1, pixel: "colour",
	draw: (v) => [{ from: "in", to: "out", matrix: toneMatrix(v) }], colour: (v) => throughMatrix(toneMatrix(v))
};
/** What the sums of Hue & Saturation start from, here and on the graphics card (renderer/studio/look-hue.js): the turn in sixths of the circle, and the saturation. */
export const hueSums = (v) => ({ turn: ((v.hue % 360 + 360) % 360) / 60, times: v.saturation });
/** Hue turned and saturation multiplied as After Effects does it (HSL): red turned by 120° is a full green. */
export function hued(v) {
	const { turn, times } = hueSums(v);
	return ([r, g, b]) => {
		const hi = Math.max(r, g, b), lo = Math.min(r, g, b), l = (hi + lo) / 2, d = hi - lo; if (d <= 0) return [r, g, b];
		const room = 1 - Math.abs(2 * l - 1), c = Math.min(room, d * times), h = ((hi === r ? (g - b) / d : hi === g ? (b - r) / d + 2 : (r - g) / d + 4) + turn + 12) % 6, x = c * (1 - Math.abs(h % 2 - 1)), m = l - c / 2, s = h | 0;
		return s === 0 ? [c + m, x + m, m] : s === 1 ? [x + m, c + m, m] : s === 2 ? [m, c + m, x + m] : s === 3 ? [m, x + m, c + m] : s === 4 ? [x + m, m, c + m] : [c + m, m, x + m];
	};
}
/** Every pixel of [r, g, b, a, ...] through a colour's way; neighbours are often alike, so the last one is remembered. */
export function eachPixel(data, way) {
	const all = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2); let last = -1, was = 0;
	for (let i = 0; i < all.length; i++) {
		const n = all[i], a = n >>> 24; if (a === 0) continue; const k = n & 0xffffff;
		if (k !== last) { const [r, g, b] = way([(k & 255) / 255, (k >> 8 & 255) / 255, (k >> 16) / 255]); was = Math.round(r * 255) | Math.round(g * 255) << 8 | Math.round(b * 255) << 16; last = k; }
		all[i] = (was | a << 24) >>> 0;
	}
}
const hue = {
	label: "Hue & Saturation", params: [degrees("hue", "Hue", 0), times("saturation", "Saturation", 1, 100)],
	still: (v) => v.hue % 360 === 0 && v.saturation === 1, reach: () => 0, work: 6, pixel: "colour",
	draw: (v) => [{ from: "in", to: "out", hue: hueSums(v), pixels: (data) => eachPixel(data, hued(v)) }], colour: hued
};

/** In the order of the menu. */
export const KINDS = { blur, glow, dropShadow: shadow, outline, tint, brightnessContrast: tone, hueSaturation: hue };
const own = (o, k) => o !== undefined && o !== null && Object.hasOwn(o, k);
for (const k of Object.values(KINDS)) { k.group = "look"; k.first = () => Object.fromEntries(k.params.map((p) => [p.name, p.first])); }
export const kindOf = (kind) => typeof kind === "string" && own(KINDS, kind) ? KINDS[kind] : null;
/** The row in the timeline of a value that can have keys. */
export const rowOf = (row, id, name) => `${row}.${id}${name[0].toUpperCase()}${name.slice(1)}`;
/** A value as the calculation may have it, whatever came out between the keys. */
export function valueIn(p, v) {
	if (p.type === "number") return typeof v === "number" && Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, v)) : p.first;
	return p.type === "color" ? typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : p.first : typeof v === "boolean" ? v : p.first;
}
const NONE = Object.freeze([]);
/** The effects that change something, from [{ kind, v }]: [{ kind, look, v }]. v: only what is given, the rest is as in a new one. */
export function sorted(list) {
	const out = [];
	for (const { kind, v } of list) { const look = kindOf(kind); if (!look) continue; const all = {}; for (const p of look.params) all[p.name] = valueIn(p, own(v, p.name) ? v[p.name] : undefined); if (!look.still(all)) out.push({ kind, look, v: all }); }
	return out;
}
/** What a layer looks like at t, first effect first; an empty list when there is nothing to do. valueAt: what the keys say. */
export function looksAt(doc, row, t, valueAt) {
	const list = own(doc.effects, row) ? doc.effects[row] : null; if (!list?.length) return NONE; let some = null;
	for (const e of list) {
		if (e.on === false || !kindOf(e.kind)) continue; const v = {};
		for (const p of KINDS[e.kind].params) if (p.keys) { const id = rowOf(row, e.id, p.name); if (own(doc.statics, id) || own(doc.tracks, id) && doc.tracks[id].length) v[p.name] = valueAt(doc, id, t); } else if (own(e, p.name)) v[p.name] = e[p.name];
		(some ??= []).push({ kind: e.kind, v });
	}
	return some ? sorted(some) : NONE;
}
