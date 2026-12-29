// Claude's edit operations that only a 2D project (.r6draw) has. `check` looks at one before anything runs, `apply` gives the new doc; both refuse with a sentence.
// Everything they make goes through the same functions as the owner's own tools, and the whole file is checked again before it is written.
const { flat, isFlat, movedTo, opacityOf, poseOf, withDrawing, withFlag, withPicture, withStage } = require("../shared/flat.mjs");
const { celAt, countPictures, endOf, fillItem, FULL, heldCel, INK, isInk, movedCel, onFrame, stroke, withArt, withCel, withItems, withoutCel, artOf } = require("../shared/curves2d.mjs");
const { coloursUsed, isPixel, PIXEL, traces } = require("../shared/pixel.mjs");

/** The fields of each. */
const FIELDS = {
	addLayer: ["op", "kind", "name", "asset"], stroke: ["op", "layer", "t", "tool", "color", "size", "points"], shape: ["op", "layer", "t", "color", "points"], clearFrame: ["op", "layer", "t"],
	pixels: ["op", "layer", "t", "at", "rows", "key"],
	frame: ["op", "layer", "t", "copy", "asset"], removeFrame: ["op", "layer", "t"], moveFrame: ["op", "layer", "t", "to"], holdFrame: ["op", "layer", "t", "pictures"],
	order: ["op", "layer", "to"], show: ["op", "layer", "visible", "locked"], stage: ["op", "width", "height", "background", "pixel", "colors"]
};
const OWN = new Set(Object.keys(FIELDS).filter((k) => k !== "addLayer"));
/** What a scene has and a 2D project has not. */
const NOT_HERE = { twoNode: "a camera", start: "a precomp", look: "a precomp", color: "an object" };
const FAR = 50000, isAsset = (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);

function check(raw, { refuse, only, finite, layerId, str, colorOf }) {
	const name = raw.op; if (Object.hasOwn(NOT_HERE, name)) refuse(`${name} is for ${NOT_HERE[name]} in a scene, and a 2D project has none`);
	if (!Object.hasOwn(FIELDS, name)) return null;
	if (name === "addLayer" && raw.kind !== "drawing" && raw.kind !== "picture") refuse("kind must be \"drawing\" or \"picture\" in a 2D project");
	const o = only(raw, name, FIELDS[name]), op = { op: name };
	if (name === "addLayer") {
		op.kind = o.kind; if (o.name !== undefined) op.name = str(o.name, "name", 200);
		if (o.kind === "drawing" && o.asset !== undefined) refuse("asset is for picture layers only");
		if (o.kind === "picture") { if (!isAsset(o.asset)) refuse("a picture needs asset: the fingerprint read_animation shows for a picture in another 2D project (64 letters and digits)"); op.asset = o.asset; }
		return op;
	}
	if (name === "stage") {
		for (const k of ["width", "height", "background"]) if (o[k] !== undefined) op[k] = k === "background" && o[k] !== null ? colorOf(o[k]) : o[k];
		if (o.pixel !== undefined) op.pixel = o.pixel;
		if (o.colors !== undefined) { if (!Array.isArray(o.colors) || o.colors.length < 1 || o.colors.length > PIXEL.colors) refuse(`colors must be a list of 1 to ${PIXEL.colors} colours`); op.colors = [...new Set(o.colors.map(colorOf))]; }
		const { op: _, ...s } = op, pixel = op.pixel ?? op.colors !== undefined; flat.stage({ width: 1, height: 1, background: null, ...pixel === true ? { colors: ["#000000"] } : {}, ...s, pixel }, refuse); return op;
	}
	op.layer = layerId(o.layer);
	if (name === "order") { if (!Number.isSafeInteger(o.to) || o.to < 0) refuse("to must be a whole number: 0 is on top"); op.to = o.to; return op; }
	if (name === "show") { for (const k of ["visible", "locked"]) if (o[k] !== undefined) { if (typeof o[k] !== "boolean") refuse(`${k} must be true or false`); op[k] = o[k]; } return op; }
	op.t = finite(o.t, "t"); if (op.t < 0) refuse("t must be 0 or later");
	if (name === "frame") { if (o.copy !== undefined && typeof o.copy !== "boolean") refuse("copy must be true or false"); op.copy = o.copy === true; if (o.asset !== undefined) { if (!isAsset(o.asset)) refuse("asset must be the fingerprint read_animation shows for a picture (64 letters and digits)"); if (op.copy) refuse("a frame is a copy or a picture, not both"); op.asset = o.asset; } }
	if (name === "moveFrame") { op.to = finite(o.to, "to"); if (op.to < 0) refuse("to must be 0 or later"); }
	if (name === "holdFrame") { if (!Number.isSafeInteger(o.pictures) || o.pictures < 1 || o.pictures > 1e6) refuse("pictures must be a whole number, 1 or more"); op.pictures = o.pictures; }
	if (name === "pixels") {
		const { at = [0, 0], rows, key } = o; if (!Array.isArray(at) || at.length !== 2 || !at.every((v) => Number.isSafeInteger(v) && Math.abs(v) <= FAR)) refuse("at must be [x, y] in whole pixels");
		if (!Array.isArray(rows) || rows.length < 1 || rows.length > PIXEL.side || !rows.every((r) => typeof r === "string" && r.length <= PIXEL.side)) refuse(`rows must be 1 to ${PIXEL.side} texts, one letter for each pixel, ${PIXEL.side} at most`);
		if (typeof key !== "object" || key === null || Array.isArray(key)) refuse("key must say which colour each letter is, like {\"a\":\"#8fb4ff\"}");
		const letters = new Map(); for (const [k, v] of Object.entries(key)) { if (k.length !== 1 || k === "." || k === " ") refuse("key: each name is one letter; \".\" and \" \" are pixels left as they are"); letters.set(k, colorOf(v)); }
		const w = Math.max(1, ...rows.map((r) => r.length)), cells = [];
		for (const [j, r] of rows.entries()) for (let i = 0; i < w; i++) { const c = r[i] ?? "."; if (c !== "." && c !== " " && !letters.has(c)) refuse(`rows[${j}] has ${JSON.stringify(c)}, which key does not name`); cells.push(letters.get(c) ?? null); }
		if (!cells.some(Boolean)) refuse("rows has no pixel with a colour"); op.at = at; op.cells = [w, rows.length, cells]; return op;
	}
	if (name !== "stroke" && name !== "shape") return op;
	const shape = name === "shape", least = shape ? 3 : 1, most = INK.points, list = o.points;
	if (!shape) {
		op.tool = o.tool ?? "brush"; if (op.tool !== "brush" && op.tool !== "eraser") refuse("tool must be \"brush\" or \"eraser\"");
		if (op.tool === "eraser" && o.color !== undefined) refuse("an eraser has no color");
		op.size = Math.round(finite(o.size, "size") * 100) / 100; if (!(op.size >= .1 && op.size <= INK.size)) refuse(`size must be from 0.1 to ${INK.size}`);
	}
	if (shape || op.tool === "brush") op.color = colorOf(o.color);
	if (!Array.isArray(list) || list.length < least || list.length > most) refuse(`points must be a list of ${least} to ${most} points [x, y]`);
	const xy = [], press = [];
	for (const [i, p] of list.entries()) {
		if (!Array.isArray(p) || p.length < 2 || p.length > (shape ? 2 : 3) || !p.every(Number.isFinite)) refuse(`points[${i}] must be [x, y]${shape ? "" : " or [x, y, pressure]"}`);
		if (Math.abs(p[0]) > FAR || Math.abs(p[1]) > FAR) refuse(`points[${i}] is too far away: at most ${FAR} pixels`);
		if (p.length === 3) { if (p[2] < 0 || p[2] > 1) refuse(`points[${i}]: pressure is from 0 to 1`); press.push(p[2]); }
		xy.push(p[0], p[1]);
	}
	if (press.length && press.length !== list.length) refuse("give every point a pressure, or none of them");
	op.xy = xy; op.press = press.length ? press : null; return op;
}

function apply(doc, op, { refuse, nextNumber, picture: known }, ids, notes) {
	const l = doc.layers.find((x) => x.id === op.layer), made = (r) => { if (typeof r === "string") refuse(r); ids.push(r.id); return r.doc; };
	switch (op.op) {
		case "addLayer": {
			if (op.kind === "drawing") return made(withDrawing(doc, nextNumber, op.name));
			if (doc.layers.length >= 300) refuse("a 2D project holds 300 layers at most");
			const look = known(op.asset); if (!look) refuse("no picture with that asset is in the animations folder; read_animation on a 2D project that uses the picture shows its asset");
			return made(withPicture(doc, { name: op.name ?? "", asset: op.asset, w: look.w, h: look.h }, nextNumber));
		}
		case "stage": {
			const { op: _, ...s } = op, pixel = s.pixel ?? isPixel(doc); if (s.colors && !pixel) refuse("colors are for pixel mode: give pixel true with them");
			if (pixel && !isPixel(doc) && !s.colors && !coloursUsed(doc)) refuse(`the strokes have more than ${PIXEL.colors} colours: give colors too`);
			const next = withStage(doc, s); flat.stage(next.stage, refuse); return next;
		}
	}
	if (!l) refuse(`there is no layer ${op.layer}`);
	if (op.op === "order") { const from = doc.layers.indexOf(l), to = Math.min(op.to, doc.layers.length - 1); return movedTo(doc, l.id, to > from ? to + 1 : to); }
	if (op.op === "show") return ["visible", "locked"].reduce((d, k) => op[k] === undefined ? d : withFlag(d, l.id, k, op[k]), doc);
	if (!isInk(l)) refuse(`${l.id} is a picture, and only a drawing has frames and strokes`);
	const step = 1 / doc.comp.fps, t = onFrame(doc, op.t), i = celAt(l, t); if (t > doc.comp.length + 1e-6) refuse(`t ${op.t} is past the end (${doc.comp.length} s)`);
	if (op.op === "stroke" || op.op === "shape") {
		const item = op.op === "shape" ? fillItem(op.color, [op.xy], true) : stroke(op);
		return withItems(doc, l.id, t, [item]) ?? refuse(FULL);
	}
	if (op.op === "pixels") {
		if (!isPixel(doc)) refuse("pixels are for a project in pixel mode (stage with pixel true)");
		const other = [...new Set(op.cells[2])].filter((c) => c && !doc.stage.colors.includes(c)); if (other.length) refuse(`${other.slice(0, 5).join(", ")} ${other.length === 1 ? "is not one" : "are not some"} of the project's colours; add with stage and colors first`);
		return withItems(doc, l.id, t, artOf(op.cells, ...op.at, traces) ?? refuse("these pixels are too scattered for one op; give a part of them")) ?? refuse(FULL);
	}
	if (op.op === "frame") {
		if (i >= 0 && l.cels[i].t > t - step / 2) refuse(`a frame of ${l.id} begins at ${l.cels[i].t} s already`);
		const look = op.asset === undefined ? null : known(op.asset); if (op.asset !== undefined && !look) refuse("no picture with that asset is in the animations folder; read_animation on a 2D project that uses the picture shows its asset");
		const r = withCel(doc, l.id, t, op.copy); if (typeof r === "string") refuse(r); if (!look) return r.doc;
		if (countPictures(r.doc.layers) >= INK.pictures) refuse(`the frames of a 2D project hold ${INK.pictures} pictures at most`);
		return withItems(r.doc, l.id, r.t, [{ tool: "picture", asset: op.asset, x: Math.round((doc.stage.width - look.w) / 2) + 0, y: Math.round((doc.stage.height - look.h) / 2) + 0, w: look.w, h: look.h }]) ?? refuse(FULL);
	}
	if (i < 0) refuse(`${l.id} shows no frame at ${op.t} s`);
	if (op.op === "clearFrame") return l.cels[i].art.length ? withArt(doc, l.id, i, []) : doc;
	if (op.op === "removeFrame") return withoutCel(doc, l.id, t);
	if (op.op === "moveFrame") { const to = onFrame(doc, op.to); return movedCel(doc, l.id, i, to - l.cels[i].t, to); }
	if (!l.cels[i + 1]) refuse(`the last frame of ${l.id} is held to the end`);
	const d = heldCel(doc, l.id, i, op.pictures * step - (l.cels[i + 1].t - l.cels[i].t)), now = d.layers.find((x) => x.id === l.id).cels, got = Math.round((now[i + 1].t - now[i].t) * doc.comp.fps);
	if (got !== op.pictures) notes.push(`holdFrame: ${l.id}'s frame is held for ${got} pictures, not ${op.pictures}: the frames after it reach the end`);
	return d;
}

/** The pictures of a frame, by fingerprint. */
const picturesOf = (c) => { const p = c.art.filter((it) => it.tool === "picture").map((it) => it.asset); return p.length ? { pictures: p } : {}; };
/** What read_animation tells about a project without its strokes. */
const summary = (doc) => ({ stage: { width: doc.stage.width, height: doc.stage.height, background: doc.stage.background, ...isPixel(doc) ? { pixel: true, colors: doc.stage.colors } : {} }, layers: doc.layers.map((l) => ({ id: l.id, kind: l.kind, name: l.name, visible: l.visible, locked: l.locked, ...isInk(l) ? { frames: l.cels.map((c, i) => ({ t: c.t, until: endOf(doc, l, i), strokes: c.art.length, ...picturesOf(c) })) } : { asset: l.asset, w: l.w, h: l.h } })) });
/** read_animation's doc, narrowed: strokes only of drawings that `props` name, and only of the frames shown from `from` to `to`; of the others how many there are. */
function narrow(doc, props, from, to) {
	if (props === undefined && from === undefined && to === undefined) return doc;
	const want = (l) => props === undefined || props.some((p) => l.id.startsWith(p) || p.startsWith(`${l.id}.`) || p === l.id);
	return { ...doc, layers: doc.layers.map((l) => isInk(l) ? { ...l, cels: l.cels.map((c, i) => want(l) && (from === undefined || endOf(doc, l, i) > from + 1e-9) && (to === undefined || c.t <= to + 1e-9) ? c : { t: c.t, strokes: c.art.length }) } : l) };
}
/** sample_pose: where every layer is at t, and which frame a drawing shows (1 is the first, 0 none). */
const sample = (doc, t) => Object.fromEntries(doc.layers.map((l) => {
	const p = poseOf(doc, l.id, t), xy = ([x, y]) => ({ x, y });
	return [l.id, { position: xy(p.p), rotation: p.turn, scale: xy(p.s), anchor: xy(p.a), opacity: opacityOf(doc, l.id, t) * 100, parent: l.parent, visible: l.visible, ...isInk(l) ? { frame: celAt(l, t) + 1 } : {} }];
}));
module.exports = { OWN, check, apply, summary, narrow, sample, isFlat };
