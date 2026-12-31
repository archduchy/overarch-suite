// The 2D project (.r6draw), for both sides. In memory it is a scene document with a `stage`, so the timeline, undo, the Layer panel and parenting work
// as they do in a scene; in a file its kind is "draw". `layerKinds.flat` is what the bundles ask about the file, `picture` is its layer kind.
// `drawing` is the other one: what its frames hold is in curves2d.mjs.
// The file's schema is only as high as what is in it needs: 1 = picture layers, 2 = drawing layers too, 3 = pixel mode (pixel.mjs) or a
// series of pictures as frames (0.6.2), 4 = something in it is shaken (shake.mjs), 5 = something of 1.2.0 (base.mjs). A newer one is refused with a plain sentence.
import { PICTURE } from "./pictures.mjs";
import { assetsIn, celsOut, countPictures, INK, isInk, onFrame, parseCels, weight } from "./curves2d.mjs";
import { coloursUsed, isPixel, PIXEL, STARTER } from "./pixel.mjs";
import { fresh, offsetAt, quiet, top } from "./base.mjs";
import { FLAT_SCHEMA } from "./shake.mjs";
import { nudged, placed, refit, shifted } from "./anchor-fit.mjs";

export const MOST = { layers: 300, name: 200, side: 8192 };
const isId = (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x), isColor = (x) => typeof x === "string" && /^#[0-9a-f]{6}$/.test(x);
const whole = (x, least, most) => Number.isSafeInteger(x) && x >= least && x <= most;
export const isFlat = (doc) => doc.stage !== undefined;
/** colors: the chosen ones, for pixel mode; without them the stage is a smooth one. */
export const newStage = (width = 1920, height = 1080, background = null, colors = null) => ({ width, height, background, pixel: colors !== null, ...colors ? { colors } : {} });
/** An empty 2D project; `scene` is the bundle's new scene, `comp` { fps, length }. */
export const flatDoc = (scene, stage) => ({ ...scene, stage });

const NEWER = "it was made by a newer Armature. Open it there, or update this one";
export const flat = {
	/** Before anything else is read. */
	version(j, fail) {
		if (Number.isSafeInteger(j.schema) && j.schema > top(true)) fail(NEWER);
		if (![1, 2, 3, FLAT_SCHEMA].includes(j.schema) && !fresh(j.schema, true)) fail(`unsupported schema ${JSON.stringify(j.schema) ?? "(none)"} (this app reads 2D projects of schemas 1 to ${top(true)})`);
	},
	stage(x, fail) {
		if (typeof x !== "object" || x === null || Array.isArray(x)) fail("stage is missing or not an object");
		for (const k of Object.keys(x)) if (!["width", "height", "background", "pixel", "colors"].includes(k)) fail(`unknown field stage.${k}`);
		if (typeof x.pixel !== "boolean") fail("stage.pixel must be true or false");
		const side = x.pixel ? PIXEL.side : MOST.side, c = x.colors;
		for (const k of ["width", "height"]) if (!whole(x[k], 1, side)) fail(`stage.${k} must be a whole number from 1 to ${side}${x.pixel ? " in pixel mode" : ""}`);
		if (x.background !== null && !isColor(x.background)) fail("stage.background must be null or a colour like \"#8fb4ff\"");
		if (!x.pixel) { if (c !== undefined) fail("stage.colors is for pixel mode only"); } else if (!Array.isArray(c) || c.length < 1 || c.length > PIXEL.colors || !c.every(isColor) || new Set(c).size !== c.length) fail(`stage.colors must be 1 to ${PIXEL.colors} different colours like "#8fb4ff"`);
		return newStage(x.width, x.height, x.background, x.pixel ? [...c] : null);
	},
	stageOut: (s) => ({ width: s.width, height: s.height, background: s.background, pixel: s.pixel, ...s.pixel ? { colors: s.colors } : {} }),
	schema: (doc) => doc.shakes !== undefined ? FLAT_SCHEMA : isPixel(doc) || doc.layers.some((l) => isInk(l) && assetsIn(l).length) ? 3 : doc.layers.some(isInk) ? 2 : 1,
	/** Before the layers are read: how many there are. */
	most(list, fail) { if (Array.isArray(list) && list.length > MOST.layers) fail(`a 2D project holds ${MOST.layers} layers at most`); return list; },
	/** Pictures and drawings belong in a 2D project, and nothing else does. */
	fits(layers, isStage, fail) {
		for (const [i, l] of layers.entries()) {
			const ours = l.kind === "picture" || isInk(l);
			if (isStage && !ours) fail(`layers[${i}] is a ${l.kind}, and a 2D project holds pictures and drawings only`);
			if (!isStage && ours) fail(`layers[${i}] is a ${l.kind}, which belongs in a 2D project`);
		}
		if (isStage && weight(layers) > INK.weight) fail("it holds more strokes than one project can");
		if (isStage && countPictures(layers) > INK.pictures) fail(`the frames of a 2D project hold ${INK.pictures} pictures at most`);
	},
	/** The values a file leaves out are the ones a new picture has, not 0. */
	filled(layers, tracks, statics) { const out = { ...statics }; for (const l of layers) for (const [id, v] of Object.entries(flatKind(l).defaults(l))) if (!(id in out) && !tracks[id]?.length) out[id] = v; return out; }
};

// --- the place of a picture ---
const rad = Math.PI / 180, tidy = (v) => Number(v.toPrecision(9)) + 0;
/** [a, b, c, d, e, f] as a canvas takes it, from the app's { p, r }, and back. */
export const flatOf = (cf) => [cf.r[0], cf.r[3], cf.r[1], cf.r[4], cf.p[0], cf.p[1]];
export const cfOfFlat = ([a, b, c, d, e, f]) => ({ p: [e, f, 0], r: [a, c, 0, b, d, 0, 0, 0, 1] });
export const times = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const put = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
/** The other way round, or null when the picture is squeezed to nothing. */
export function back(m) { const k = m[0] * m[3] - m[1] * m[2]; return Math.abs(k) > 1e-12 && m.every(Number.isFinite) ? [m[3] / k, -m[1] / k, -m[2] / k, m[0] / k, (m[2] * m[5] - m[3] * m[4]) / k, (m[1] * m[4] - m[0] * m[5]) / k] : null; }
let app = null;
const START = { "position.x": 0, "position.y": 0, rotation: 0, "scale.x": 1, "scale.y": 1, opacity: 100, "anchor.x": 0, "anchor.y": 0 };
/** As it is seen, with its shake and its movement effects. */
export const valueOf = (doc, id, prop, t) => { const p = `${id}.${prop}`, v = p in doc.statics || doc.tracks[p]?.length ? app.valueAt(doc, p, t) : START[prop]; return quiet(doc) ? v : v + offsetAt(doc, p, t); };
/** Everything about where a picture is at t, in the one it hangs from. */
export const poseOf = (doc, id, t) => ({ p: [valueOf(doc, id, "position.x", t), valueOf(doc, id, "position.y", t)], turn: valueOf(doc, id, "rotation", t), s: [valueOf(doc, id, "scale.x", t), valueOf(doc, id, "scale.y", t)], a: [valueOf(doc, id, "anchor.x", t), valueOf(doc, id, "anchor.y", t)] });
/** Turned and sized round its Anchor Point, which lies at Position. The middle of the picture is 0, 0. */
export function matrixOf({ p, turn, s, a }) {
	const c = Math.cos(turn * rad), n = Math.sin(turn * rad), m = [c * s[0], n * s[0], -n * s[1], c * s[1]];
	return [...m, p[0] - m[0] * a[0] - m[2] * a[1], p[1] - m[1] * a[0] - m[3] * a[1]];
}
export const opacityOf = (doc, id, t) => Math.min(1, Math.max(0, valueOf(doc, id, "opacity", t) / 100));

const rows = new WeakMap(), XY = ["x", "y"], two = (id, label) => ({ id, label, channels: XY }), one = (id, label) => ({ id, label, channels: [] });
export const picture = {
	fields: ["id", "kind", "name", "parent", "asset", "w", "h", "visible", "locked"],
	parse(base, o, at, fail) {
		if (base.id.length > 40) fail(`${at}.id is too long`);
		if (base.name.length > MOST.name) fail(`${at}.name is longer than ${MOST.name} letters`);
		if (!isId(o.asset)) fail(`${at}.asset must be the fingerprint of a picture`);
		if (!whole(o.w, 1, PICTURE.side) || !whole(o.h, 1, PICTURE.side)) fail(`${at}.w and .h must be whole numbers from 1 to ${PICTURE.side}`);
		for (const k of ["visible", "locked"]) if (typeof o[k] !== "boolean") fail(`${at}.${k} must be true or false`);
		return { ...base, asset: o.asset, w: o.w, h: o.h, visible: o.visible, locked: o.locked };
	},
	out: (l, parent) => ({ id: l.id, kind: l.kind, name: l.name, parent, asset: l.asset, w: l.w, h: l.h, visible: l.visible, locked: l.locked }),
	defs(l) {
		let d = rows.get(l);
		if (!d) rows.set(l, d = [{ id: l.id, label: l.name, props: [two("position", "Position"), one("rotation", "Rotation"), two("scale", "Scale"), one("opacity", "Opacity"), two("anchor", "Anchor Point")] }]);
		return d;
	},
	owns: (l, row) => row === l.id,
	defaults: (l) => Object.fromEntries(Object.entries(START).map(([k, v]) => [`${l.id}.${k}`, v])),
	/** Auto Key leaves the Anchor Point alone: it is where the picture turns, not a movement. */
	records: (l, row, id = "") => !id.includes(".anchor."),
	can: (l, row, p) => picture.defs(l)[0].id === row && picture.defs(l)[0].props.some((x) => x.id === p),
	parts: () => [], hasPart: () => false, partKnown: () => true, partWorld: () => null,
	/** How its numbers are shown and dragged. */
	field: (id) => /\.(position|anchor)\./.test(id) ? { step: 1, decimals: 1, suffix: "", unit: "px" } : id.endsWith(".opacity") ? { step: 1, decimals: 0, suffix: "%", unit: "%", min: 0, max: 100 } : /\.scale\./.test(id) ? { step: .01, decimals: 2, suffix: "", unit: "×" } : { step: .5, decimals: 1, suffix: "°", unit: "°" },
	local: (doc, l, t) => cfOfFlat(matrixOf(poseOf(doc, l.id, t))),
	/** What another parent rewrites, so that the picture stays where it is. */
	kept: (l) => ["position.x", "position.y", "rotation", "scale.x", "scale.y"].map((p) => `${l.id}.${p}`),
	/** Whether a layer that was at `a` still lies like that at `b`. */
	stays: (a, b) => { const x = flatOf(a), y = flatOf(b), size = Math.max(...x.slice(0, 4).map(Math.abs), 1e-9); return x.every((v, i) => Math.abs(v - y[i]) <= (i < 4 ? 1e-5 * size : 1e-2)); },
	/** The doc with this layer at `cf` in its new parent. A slant can't be held, and a parent squeezed to nothing leaves it as it was: `stays` tells. */
	place(doc, was, l, t, cf, set) {
		const m = flatOf(cf), old = poseOf(was, l.id, t);
		let sx = Math.hypot(m[0], m[1]), turn = Math.atan2(m[1], m[0]) / rad;
		if (!m.every(Number.isFinite) || !(sx > 1e-9)) return doc;
		let sy = (m[0] * m[3] - m[1] * m[2]) / sx;
		if (old.s[0] < 0) { sx = -sx; sy = -sy; turn += 180; }
		turn += 360 * Math.round((old.turn - turn) / 360);
		const p = put(m, old.a); let d = doc;
		for (const [k, v] of [["position.x", p[0]], ["position.y", p[1]], ["rotation", turn], ["scale.x", sx], ["scale.y", sy]]) d = set(d, `${l.id}.${k}`, t, tidy(v));
		return d;
	}
};
/** Frames drawn by hand. The place, the turn, the size and the opacity work as a picture's do. */
export const drawing = {
	...picture,
	fields: ["id", "kind", "name", "parent", "cels", "visible", "locked"],
	parse(base, o, at, fail) {
		if (base.id.length > 40) fail(`${at}.id is too long`);
		if (base.name.length > MOST.name) fail(`${at}.name is longer than ${MOST.name} letters`);
		for (const k of ["visible", "locked"]) if (typeof o[k] !== "boolean") fail(`${at}.${k} must be true or false`);
		return { ...base, cels: parseCels(o.cels, `${at}.cels`, fail), visible: o.visible, locked: o.locked };
	},
	out: (l, parent) => ({ id: l.id, kind: l.kind, name: l.name, parent, cels: celsOut(l.cels), visible: l.visible, locked: l.locked })
};
const flatKind = (l) => isInk(l) ? drawing : picture;

// --- changing a 2D project: each gives a new doc, or the same one when nothing changes ---
const layersOf = (doc, layers) => ({ ...doc, layers });
/** The middle, moved by half a pixel at most so that the picture's edge lies between two pixels: otherwise it would be drawn soft. */
const middle = (side, size) => tidy(Math.round((side - size) / 2) + size / 2);
/** The values a picture or a drawing starts with on this stage; Reset puts them back. */
export function startOf(doc, l) {
	const { width, height } = doc.stage, set = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${l.id}.${k}`, v]));
	if (l.kind === "drawing") { const x = Math.round(width / 2), y = Math.round(height / 2); return { ...drawing.defaults(l), ...set({ "position.x": x, "position.y": y, "anchor.x": x, "anchor.y": y }) }; }
	const s = isPixel(doc) ? 1 : Math.min(1, width / l.w, height / l.h), size = s < 1 ? Number(s.toPrecision(4)) : 1;
	return { ...picture.defaults(l), ...set({ "position.x": middle(width, l.w * size), "position.y": middle(height, l.h * size), "scale.x": size, "scale.y": size }) };
}
/** A picture on top, in the middle of the stage, made smaller when it would not fit (in pixel mode it keeps its pixels): { doc, id }. */
export function withPicture(doc, { name, asset, w, h }, nextNumber) {
	const id = `p${nextNumber(doc, "p")}`;
	const l = { id, kind: "picture", name: (name.trim() || "Picture").slice(0, MOST.name), parent: null, asset, w, h, visible: true, locked: false };
	return { doc: { ...doc, layers: [l, ...doc.layers], statics: { ...doc.statics, ...startOf(doc, l) } }, id };
}
/** An empty drawing on top, with one frame from the start on. It turns about the middle of the stage: { doc, id }, or a sentence. */
export function withDrawing(doc, nextNumber, name = "") {
	if (doc.layers.length >= MOST.layers) return `A 2D project holds ${MOST.layers} layers at most.`;
	const n = nextNumber(doc, "d"), id = `d${n}`;
	const l = { id, kind: "drawing", name: (name.trim() || `Drawing ${n}`).slice(0, MOST.name), parent: null, cels: [{ t: 0, art: [] }], visible: true, locked: false };
	return { doc: { ...doc, layers: [l, ...doc.layers], statics: { ...doc.statics, ...startOf(doc, l) } }, id };
}
/** The layer put before the one that is now at `to` (0 = on top, the number of layers = at the bottom). */
export function movedTo(doc, id, to) {
	const from = doc.layers.findIndex((l) => l.id === id);
	if (from < 0) return doc;
	const at = Math.min(doc.layers.length, Math.max(0, to)), left = doc.layers.filter((_, i) => i !== from), place = at > from ? at - 1 : at;
	if (place === from) return doc;
	left.splice(place, 0, doc.layers[from]);
	return layersOf(doc, left);
}
/** how: "forward", "backward", "front" or "back". */
export function arranged(doc, id, how) {
	const i = doc.layers.findIndex((l) => l.id === id);
	return i < 0 ? doc : movedTo(doc, id, { forward: i - 1, backward: i + 2, front: 0, back: doc.layers.length }[how]);
}
export const withFlag = (doc, id, key, on) => doc.layers.some((l) => l.id === id && l[key] !== on) ? layersOf(doc, doc.layers.map((l) => l.id === id ? { ...l, [key]: on } : l)) : doc;
/** Another stage. Pixel mode without colours yet takes those that are used, or the starter's; without pixel mode there are none. */
export function withStage(doc, stage) {
	const { colors, ...s } = { ...doc.stage, ...stage };
	if (s.pixel) { const used = colors ?? coloursUsed(doc), list = used?.length ? used : STARTER; s.colors = s.background && !list.includes(s.background) && list.length < PIXEL.colors ? [...list, s.background] : list; }
	const same = Object.keys({ ...doc.stage, ...s }).every((k) => s[k] === doc.stage[k] || k === "colors" && s.colors?.join() === doc.stage.colors?.join()); return same ? doc : { ...doc, stage: s };
}
/** Changes to the chosen colours: each gives a new doc, or the same one, or a sentence. */
export const withColour = (doc, hex) => doc.stage.colors.includes(hex) ? doc : doc.stage.colors.length >= PIXEL.colors ? `A project holds ${PIXEL.colors} colours at most.` : withStage(doc, { colors: [...doc.stage.colors, hex] });
export const withoutColour = (doc, hex) => !doc.stage.colors.includes(hex) ? doc : doc.stage.colors.length < 2 ? "One colour has to stay." : withStage(doc, { colors: doc.stage.colors.filter((c) => c !== hex) });
/** Another colour in the place of one, and in every stroke and fill that has it. A picture takes whatever is nearest then. */
export function withOtherColour(doc, from, to) {
	if (from === to || !doc.stage.colors.includes(from)) return doc;
	const colors = doc.stage.colors.filter((c) => c !== to).map((c) => c === from ? to : c), swap = (it) => it.color === from ? { ...it, color: to } : it;
	const layers = doc.layers.map((l) => isInk(l) && l.cels.some((c) => c.art.some((it) => it.color === from)) ? { ...l, cels: l.cels.map((c) => c.art.some((it) => it.color === from) ? { ...c, art: c.art.map(swap) } : c) } : l);
	return withStage({ ...doc, layers }, { colors, background: doc.stage.background === from ? to : doc.stage.background });
}
/**
 * A series of pictures as the frames of a new drawing on top: { doc, id }, or a sentence. pictures: [{ asset, w, h, at }], at: which place in the series it has (what
 * is missing between two is held); hold: how many pictures of the animation each one is shown for. Every one is in the middle of the stage, on whole pixels.
 */
export function withSeries(doc, nextNumber, { name, pictures, hold }) {
	const made = withDrawing(doc, nextNumber, name); if (typeof made === "string") return made;
	if (pictures.length > INK.cels) return `A layer holds ${INK.cels} frames at most.`;
	const { width, height } = doc.stage, big = [Math.max(...pictures.map((p) => p.w)), Math.max(...pictures.map((p) => p.h))], s = isPixel(doc) ? 1 : Math.min(1, width / big[0], height / big[1]), size = s < 1 ? Number(s.toPrecision(4)) : 1;
	const cels = pictures.map((p) => ({ t: onFrame(doc, p.at * hold / doc.comp.fps), art: [{ tool: "picture", asset: p.asset, x: Math.round((width - p.w) / 2), y: Math.round((height - p.h) / 2), w: p.w, h: p.h }] }));
	const next = { ...made.doc, layers: made.doc.layers.map((l) => l.id === made.id ? { ...l, cels } : l), statics: { ...made.doc.statics, [`${made.id}.scale.x`]: size, [`${made.id}.scale.y`]: size } };
	if (countPictures(next.layers) > INK.pictures) return `The frames of a project hold ${INK.pictures} pictures at most.`;
	return weight(next.layers) > INK.weight ? "This project holds as many strokes as one file can. Go on in a new project." : { doc: next, id: made.id };
}
/** The animation this many seconds long; the work area stays, except where it reached the old end or would pass the new one. */
export const withLength = (doc, length) => { const [a, b] = doc.comp.workArea, end = b >= doc.comp.length - 1e-6 || b > length ? length : b; return Math.abs(length - doc.comp.length) < 1e-9 ? doc : { ...doc, comp: { ...doc.comp, length, workArea: [a < end ? a : 0, end] } }; };
/** How far off, in pixels, a turned picture may be between keys that were made for it. */
export const NEAR = .02;
/**
 * Another Anchor Point with the picture staying where it is, at every moment (docs/120-anchor.md): its Position goes along, with the keys that takes when the turn, the
 * size or the Anchor Point has keys. keep: no key is added, and it stays at the keys of Position only (without keys at t). quick: right at t only, for the middle of a drag. Gives { doc, added, off, kept }.
 */
export function anchorMoved(doc, id, t, a, set = app.setValue, { keep = false, quick = false } = {}) {
	let d = doc; XY.forEach((c, i) => { d = set(d, `${id}.anchor.${c}`, t, tidy(a[i])); });
	const num = (from, p) => ({ track: from.tracks[`${id}.${p}`], v: from.statics[`${id}.${p}`] ?? START[p] }), ids = XY.map((c) => `${id}.position.${c}`);
	const job = {
		place: XY.map((c) => num(doc, `position.${c}`)), from: [num(doc, "rotation"), ...XY.map((c) => num(doc, `scale.${c}`)), ...XY.map((c) => num(doc, `anchor.${c}`)), ...XY.map((c) => num(d, `anchor.${c}`))], turns: [0], near: NEAR, fps: doc.comp.fps,
		by: ([turn, sx, sy, ax, ay, bx, by]) => { const c = Math.cos(turn * rad), n = Math.sin(turn * rad), x = (bx - ax) * sx, y = (by - ay) * sy; return [c * x - n * y, n * x + c * y]; }
	};
	const r = quick ? shifted(job, t) : keep ? nudged(job, t) : refit(job) ?? { ...nudged(job, t), many: true }; return { doc: placed(d, ids, r.place), added: r.added, off: r.off, kept: r.kept === true, ...r.many ? { many: true } : {} };
}
export const withAnchor = (doc, id, t, a, set) => anchorMoved(doc, id, t, a, set).doc;

export function register(kinds, helpers) { app = helpers; kinds.set("picture", { ...picture }); kinds.set("drawing", { ...drawing }); kinds.flat = flat; }
