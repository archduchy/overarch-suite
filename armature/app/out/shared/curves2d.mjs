// What a drawing layer of a 2D project holds, for both sides: its frames ("cels") with strokes and fills as data, how they are written in a file, and what can
// be done with the frames on the timeline. How they look is in renderer/studio/flat-ink.js. A drawing's own pixels are the stage's: a layer that was never moved
// has the stage's top left corner at 0, 0.
//   cel    { t, art }                                       shown from t (seconds) until the next one begins; the last one stays to the end
//   stroke { tool: "brush" | "eraser", color?, size, points, press? }
//   fill   { tool: "fill", color, shape, over? }            lies behind what was drawn before it; `over`: on top of it
//   picture { tool: "picture", asset, x, y, w, h }           a picture of a series, its top left corner on a whole pixel (0.6.2; a file with one has schema 3)
// `points` is one string: the first x and y, then how far each next point is from the one before, in hundredths of a pixel. `press` is 0 to 100 for each point
// and only there when a pen gave it. `shape` is outlines written the same way with ";" between them; what an odd number of them surrounds is filled.

import { PICTURE } from "./pictures.mjs";

/** weight: letters all strokes of a project may take in its file, which is under what the app reads back. */
export const INK = { cels: 3000, items: 20000, points: 20000, outline: 200000, size: 500, far: 1e7, weight: 45e6, last: 1e6, place: 50000, pictures: 5000 };
const SAME = 1e-6, isColor = (x) => typeof x === "string" && /^#[0-9a-f]{6}$/.test(x), hundredth = (v) => Math.round(v * 100);

/** Whole numbers with one space between, or null. Read letter by letter: a file from someone else may hold anything here. */
function wholes(s, most) {
	const out = []; let n = 0, neg = false, digits = 0;
	for (let i = 0; i <= s.length; i++) {
		const c = i < s.length ? s.charCodeAt(i) : 32;
		if (c === 32) { if (!digits || out.length >= most) return null; out.push(neg ? -n : n); n = 0; neg = false; digits = 0; }
		else if (c === 45 && !digits && !neg) neg = true;
		else if (c >= 48 && c <= 57 && digits < 8) { n = n * 10 + c - 48; digits++; }
		else return null;
	}
	return out;
}
/** A line's points as [x, y, x, y, …] in pixels, or null when the text isn't one. */
export function pointsOf(text, most = INK.points) {
	const n = wholes(text, most * 2); if (!n || n.length % 2) return null;
	const out = new Float64Array(n.length); let x = 0, y = 0;
	for (let i = 0; i < n.length; i += 2) { x += n[i]; y += n[i + 1]; if (Math.abs(x) > INK.far || Math.abs(y) > INK.far) return null; out[i] = x / 100; out[i + 1] = y / 100; }
	return out;
}
export function textOf(xy) {
	const out = []; let x = 0, y = 0;
	for (let i = 0; i < xy.length; i += 2) { const a = hundredth(xy[i]), b = hundredth(xy[i + 1]); out.push(a - x, b - y); x = a; y = b; }
	return out.join(" ");
}
const loops = (text) => { let left = INK.outline; const out = []; for (const s of text.split(";")) { const p = pointsOf(s, left); if (!p || p.length < 6) return null; left -= p.length / 2; out.push(p); } return out; };

/** What an item is made of, read once: { xy, press } or { loops }, and the box it can touch. */
const read = new WeakMap();
export function geometry(item) {
	let g = read.get(item); if (g) return g;
	if (item.tool === "picture") { g = { box: [item.x, item.y, item.x + item.w, item.y + item.h] }; read.set(item, g); return g; }
	const lines = item.tool === "fill" ? loops(item.shape) : [pointsOf(item.points)], wide = item.tool === "fill" ? 0 : item.size / 2; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
	for (const p of lines) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
	g = { box: [x0 - wide, y0 - wide, x1 + wide, y1 + wide], ...item.tool === "fill" ? { loops: lines } : { xy: lines[0], press: item.press ? wholes(item.press, INK.points) : null } };
	read.set(item, g); return g;
}
/** A stroke from the pointer: xy as [x, y, …], press as 0 to 1 for each point or null. */
export const stroke = ({ tool, color, size, xy, press = null }) => ({ tool, ...tool === "brush" ? { color } : {}, size, points: textOf(xy), ...press ? { press: press.map((p) => Math.round(Math.min(1, Math.max(0, p)) * 100)).join(" ") } : {} });
export const fillItem = (color, outlines, over) => ({ tool: "fill", color, shape: outlines.map(textOf).join(";"), ...over ? { over: true } : {} });

// --- in a file ---
const weightOf = (it) => 160 + (it.points ?? it.shape ?? "").length + (it.press?.length ?? 0), weights = new WeakMap();
const artWeight = (art) => { let n = weights.get(art); if (n === undefined) weights.set(art, n = art.reduce((a, it) => a + weightOf(it), 0)); return n; };
/** The letters the strokes of these layers take. */
export const weight = (layers) => layers.reduce((n, l) => n + (l.cels ?? []).reduce((m, c) => m + 40 + artWeight(c.art), 0), 0);
/** How many pictures the frames of these layers show. */
export const countPictures = (layers) => layers.reduce((n, l) => n + (isInk(l) ? assetsIn(l).length : 0), 0);
export const FULL = "This project holds as many strokes as one file can. Go on in a new project.";

const FIELDS = { brush: ["tool", "color", "size", "points", "press"], eraser: ["tool", "size", "points", "press"], fill: ["tool", "color", "shape", "over"], picture: ["tool", "asset", "x", "y", "w", "h"] };
function parseItem(x, at, fail) {
	if (typeof x !== "object" || x === null || Array.isArray(x)) fail(`${at} is not an object`);
	const known = Object.hasOwn(FIELDS, x.tool) ? FIELDS[x.tool] : fail(`${at}.tool must be "brush", "eraser", "fill" or "picture"`);
	for (const k of Object.keys(x)) if (!known.includes(k)) fail(`unknown field ${at}.${k}`);
	if (x.tool === "picture") {
		if (typeof x.asset !== "string" || !/^[0-9a-f]{64}$/.test(x.asset)) fail(`${at}.asset must be the fingerprint of a picture`);
		for (const k of ["w", "h"]) if (!Number.isSafeInteger(x[k]) || x[k] < 1 || x[k] > PICTURE.side) fail(`${at}.${k} must be a whole number from 1 to ${PICTURE.side}`);
		for (const k of ["x", "y"]) if (!Number.isSafeInteger(x[k]) || Math.abs(x[k]) > INK.place) fail(`${at}.${k} must be a whole number, at most ${INK.place} from the corner`);
		return { tool: "picture", asset: x.asset, x: x.x + 0, y: x.y + 0, w: x.w, h: x.h };
	}
	if (x.tool !== "eraser" && !isColor(x.color)) fail(`${at}.color must be a colour like "#8fb4ff"`);
	if (x.tool === "fill") {
		if (typeof x.shape !== "string" || !loops(x.shape)) fail(`${at}.shape is not an outline`);
		if (x.over !== undefined && x.over !== true) fail(`${at}.over must be true or left out`);
		return { tool: "fill", color: x.color, shape: x.shape, ...x.over ? { over: true } : {} };
	}
	if (typeof x.size !== "number" || !(x.size >= .1 && x.size <= INK.size)) fail(`${at}.size must be a number from 0.1 to ${INK.size}`);
	const xy = typeof x.points === "string" ? pointsOf(x.points) : null; if (!xy) fail(`${at}.points is not a line`);
	if (x.press !== undefined) { const p = typeof x.press === "string" ? wholes(x.press, INK.points) : null; if (!p || p.length !== xy.length / 2 || p.some((v) => v < 0 || v > 100)) fail(`${at}.press must be 0 to 100 for each point`); }
	return { tool: x.tool, ...x.tool === "brush" ? { color: x.color } : {}, size: x.size, points: x.points, ...x.press === undefined ? {} : { press: x.press } };
}
export function parseCels(x, at, fail) {
	if (!Array.isArray(x) || x.length > INK.cels) fail(`${at} must be a list of ${INK.cels} frames at most`);
	let last = -1;
	return x.map((c, i) => {
		const here = `${at}[${i}]`; if (typeof c !== "object" || c === null || Array.isArray(c)) fail(`${here} is not an object`);
		for (const k of Object.keys(c)) if (k !== "t" && k !== "art") fail(`unknown field ${here}.${k}`);
		if (typeof c.t !== "number" || !(c.t >= 0 && c.t <= INK.last)) fail(`${here}.t must be a time in seconds, 0 or later`);
		if (c.t <= last + SAME) fail(`${here}.t must be later than the frame before it`);
		last = c.t;
		if (!Array.isArray(c.art) || c.art.length > INK.items) fail(`${here}.art must be a list of ${INK.items} strokes at most`);
		return { t: c.t, art: c.art.map((it, k) => parseItem(it, `${here}.art[${k}]`, fail)) };
	});
}
export const celsOut = (cels) => cels.map((c) => ({ t: c.t, art: c.art }));

// --- the frames of a layer. Each gives a new doc, or the same one when nothing changes. ---
export const isInk = (l) => l?.kind === "drawing";
const inArt = new WeakMap(), picturesIn = (art) => { let p = inArt.get(art); if (!p) inArt.set(art, p = art.filter((it) => it.tool === "picture").map((it) => it.asset)); return p; };
/** The pictures a layer shows, by fingerprint. */
export const assetsIn = (l) => l.kind === "picture" ? [l.asset] : isInk(l) ? l.cels.flatMap((c) => picturesIn(c.art)) : [];
const frame = (doc) => 1 / doc.comp.fps;
export const onFrame = (doc, t) => Math.max(0, Math.round(t * doc.comp.fps) / doc.comp.fps);
/** Which frame of the layer shows at t; -1 before the first one. */
export function celAt(l, t) { let i = l.cels.length - 1; while (i >= 0 && l.cels[i].t > t + SAME) i--; return i; }
const layerOf = (doc, id) => doc.layers.find((l) => l.id === id && isInk(l)) ?? null;
const withCels = (doc, id, cels) => ({ ...doc, layers: doc.layers.map((l) => l.id === id ? { ...l, cels } : l) });
/** The same for new times: after the pictures a second were changed two frames may lie within one picture, and none may fall on another. */
const withTimes = (doc, id, cels) => { let last = -Infinity; return withCels(doc, id, cels.map((c) => { const t = c.t > last + SAME ? c.t : last + frame(doc); last = t; return t === c.t ? c : { ...c, t }; })); };
/** Another art for frame i. */
export const withArt = (doc, id, i, art) => withCels(doc, id, layerOf(doc, id).cels.map((c, k) => k === i ? { ...c, art } : c));
/** Strokes on top of what shows at t; before the first frame one begins there. Null when the frame or the project is full. */
export function withItems(doc, id, t, items) {
	const l = layerOf(doc, id), i = l ? celAt(l, t) : -1; if (!l) return doc;
	if (weight(doc.layers) + items.reduce((n, it) => n + weightOf(it), 40) > INK.weight || (l.cels[i]?.art.length ?? 0) + items.length > INK.items) return null;
	return i < 0 ? withCels(doc, id, [{ t: Math.floor(t * doc.comp.fps + SAME) / doc.comp.fps, art: items }, ...l.cels]) : withArt(doc, id, i, [...l.cels[i].art, ...items]);
}
/**
 * A new frame where the playhead is, empty or with what shows there: { doc, t } with where it begins, or a sentence. What was shown there is held until then. At
 * the very start of a frame the new one comes one picture later, and those after it make room.
 */
export function withCel(doc, id, t, copy) {
	const l = layerOf(doc, id), i = celAt(l, t), now = onFrame(doc, t), step = frame(doc), old = l.cels[i];
	const at = old && now <= old.t + SAME ? onFrame(doc, old.t + step) : now;
	if (l.cels.length >= INK.cels) return `A layer holds ${INK.cels} frames at most.`;
	if (at > doc.comp.length + SAME) return "The animation ends here. Make it longer first (Composition Settings).";
	const art = copy && old ? old.art : []; if (weight(doc.layers) + artWeight(art) + 40 > INK.weight) return FULL;
	const by = l.cels[i + 1] && l.cels[i + 1].t <= at + SAME ? step : 0;
	return { doc: withTimes(doc, id, [...l.cels.slice(0, i + 1), { t: at, art }, ...l.cels.slice(i + 1).map((c) => by ? { ...c, t: onFrame(doc, c.t + by) } : c)]), t: at };
}
/** Without the frame at t: the one before it is held instead; after the first one the next begins where that did. */
export function withoutCel(doc, id, t) {
	const l = layerOf(doc, id), i = celAt(l, t); if (i < 0) return doc;
	const cels = l.cels.filter((_, k) => k !== i); if (i === 0 && cels.length) cels[0] = { ...cels[0], t: l.cels[0].t };
	return withCels(doc, id, cels);
}
/** Frame i held `by` seconds longer (or shorter, one picture at least); all after it move along, and none is pushed past the end. */
export function heldCel(doc, id, i, by) {
	const l = layerOf(doc, id), next = l?.cels[i + 1]; if (!next) return doc;
	const step = frame(doc), last = l.cels.at(-1).t, least = l.cels[i].t + step - next.t, most = Math.max(0, doc.comp.length - last), d = onFrame(doc, next.t + Math.min(most, Math.max(least, by))) - next.t;
	return Math.abs(d) <= SAME ? doc : withTimes(doc, id, l.cels.map((c, k) => k > i ? { ...c, t: onFrame(doc, c.t + d) } : c));
}
/** Where frame i ends. */
export const endOf = (doc, l, i) => l.cels[i + 1]?.t ?? Math.max(doc.comp.length, l.cels[i].t + frame(doc));
/**
 * Frame i dragged by `by` seconds with the pointer now at `p`: it slides between its neighbours, which makes the one before it longer or shorter; past the middle
 * of another one it goes to that one's other side, and every frame keeps how long it is held.
 */
export function movedCel(doc, id, i, by, p) {
	const l = layerOf(doc, id), { cels } = l, step = frame(doc), mid = (k) => (cels[k].t + endOf(doc, l, k)) / 2; let to = i;
	while (to < cels.length - 1 && p >= mid(to + 1) - SAME) to++;
	if (to === i) while (to > 0 && p <= mid(to - 1) + SAME) to--;
	if (to === i) {
		const low = i ? cels[i - 1].t + step : 0, high = cels[i + 1] ? cels[i + 1].t - step : Math.max(cels[i].t, doc.comp.length - step), t = onFrame(doc, Math.min(high, Math.max(low, cels[i].t + by)));
		// frames made at a higher rate can lie closer together than one picture: then there is no room to slide
		return Math.abs(t - cels[i].t) <= SAME || low > high + SAME || i && t <= cels[i - 1].t + SAME || cels[i + 1] && t >= cels[i + 1].t - SAME ? doc : withCels(doc, id, cels.map((c, k) => k === i ? { ...c, t } : c));
	}
	const all = cels.map((c, k) => ({ art: c.art, long: endOf(doc, l, k) - c.t })), [one] = all.splice(i, 1); all.splice(to, 0, one);
	let t = cels[0].t; return withTimes(doc, id, all.map((c) => { const out = { t: onFrame(doc, t), art: c.art }; t += c.long; return out; }));
}
/** An art that is these pixels: one filled shape for each colour. cells: [w, h, colour of each pixel or null]; null when that is too ragged to keep. */
export function artOf([w, h, cells], x, y, traces) {
	const colors = [...new Set(cells)].filter(Boolean), of = new Map(colors.map((c, i) => [c, i + 1])), found = traces(Uint16Array.from(cells, (c) => of.get(c) ?? 0), w, h, INK.outline);
	return found && [...found].map(([k, loops]) => fillItem(colors[k - 1], loops.map((p) => p.map((v, i) => v + (i % 2 ? y : x))), true));
}
