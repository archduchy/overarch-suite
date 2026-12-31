// Several things chosen at once (1.2.0): who of them is moved, the point they turn round, and where each one comes to stand. Only numbers, no window and no file:
// studio/group.js asks here and writes. A place is { p: [x, y, z], r: 9 numbers row by row } as everywhere in the app; r may hold a size (a bone's parent).
const ONE = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
/** r · v */
export const turned = (r, v) => [r[0] * v[0] + r[1] * v[1] + r[2] * v[2], r[3] * v[0] + r[4] * v[1] + r[5] * v[2], r[6] * v[0] + r[7] * v[1] + r[8] * v[2]];
export const product = (a, b) => [0, 3, 6].flatMap((i) => [0, 1, 2].map((k) => a[i] * b[k] + a[i + 1] * b[k + 3] + a[i + 2] * b[k + 6]));
export const flipped = (r) => [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]];
/** The inverse of any 3 by 3, or null when it is squeezed flat. */
export function undone(r) {
	const [a, b, c, d, e, f, g, h, i] = r, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
	return Math.abs(D) < 1e-18 ? null : [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / D);
}
/** The turn of [w, x, y, z], of any length. */
export function turnOf(q) {
	const n = Math.hypot(...q) || 1, [w, x, y, z] = q.map((v) => v / n);
	return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}
export const still = (r) => r.every((v, i) => Math.abs(v - ONE[i]) < 1e-12);

/**
 * Those of `ids` that are moved themselves: with a parent and its child both chosen, only the parent is, for the child comes along by itself. `above(id)` is what a
 * thing hangs from (or null), chosen or not: a grandchild of a chosen one comes along too. In the order of `ids`.
 */
export function rootsOf(ids, above) {
	const all = new Set(ids);
	return [...all].filter((id) => { const seen = new Set([id]); for (let up = above(id); up !== null && up !== undefined && !seen.has(up); up = above(up)) { if (all.has(up)) return false; seen.add(up); } return true; });
}
/** Copies that were made together (`to`: a Map of a layer's id -> its copy's) hang from each other as the first ones do. */
export function hungAlike(doc, to) {
	const made = new Set(to.values()); let any = false;
	const layers = doc.layers.map((l) => { const up = l.parent, id = typeof up === "string" ? up : up?.layer; if (!made.has(l.id) || !to.has(id)) return l; any = true; return { ...l, parent: typeof up === "string" ? to.get(id) : { ...up, layer: to.get(id) } }; });
	return any ? { ...doc, layers } : doc;
}
/** The middle of the box round these points. */
export function middleOf(points) {
	const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
	for (const p of points) for (let i = 0; i < 3; i++) { low[i] = Math.min(low[i], p[i]); high[i] = Math.max(high[i], p[i]); }
	return low.map((v, i) => (v + high[i]) / 2);
}
/** The point a thing has of its own to turn and grow about, in the world: where it is. An own anchor point (the part `anchor`) comes in here, and nowhere else. */
export const ownPoint = (id, place) => place.p;
/**
 * What things turn round and grow from. `places`: a Map of id -> its place in the world. mode "own": each about its own point; anything else: all about the middle.
 * { at: where the handle stands, of(id): the point for this one }. The handle stands in the middle either way.
 */
export function turningPoint(places, mode, own = ownPoint) {
	const at = middleOf([...places.values()].map((c) => c.p));
	return { at, of: mode === "own" ? (id) => own(id, places.get(id)) : () => at };
}

/** Where a place comes to stand: shifted by d; turned by r about a point; grown by f from a point (its own size is another matter). */
export const shifted = (cf, d) => ({ p: add(cf.p, d), r: cf.r });
export const turnedAbout = (cf, at, r) => ({ p: add(at, turned(r, add(cf.p, at, -1))), r: product(r, cf.r) });
export const grown = (cf, at, f) => ({ p: add(at, add(cf.p, at, -1), f), r: cf.r });
/** A world place seen from the place it hangs from (`back`: undone(parent.r)). */
export const seenFrom = (parent, back, cf) => ({ p: turned(back, add(cf.p, parent.p, -1)), r: product(back, cf.r) });
/** One factor from a size handle that was pulled: of the axes it has, `scale` now against `was` at the start. */
export function evenFactor(scale, was, axis) {
	const on = [0, 1, 2].filter((i) => (axis ?? "XYZ").includes("XYZ"[i])), list = (on.length ? on : [0, 1, 2]).map((i) => scale[i] / was[i]);
	const f = list.length === 1 ? list[0] : Math.sign(list.reduce((a, b) => a + b, 0)) * Math.abs(list.reduce((a, b) => a * b, 1)) ** (1 / list.length);
	return Number.isFinite(f) ? Math.min(1e4, Math.max(.01, f)) : 1;
}
export const sized = (v, f) => { const s = Number((v * f).toPrecision(6)), a = Math.min(1e4, Math.max(1e-4, Math.abs(s))); return s < 0 || Object.is(s, -0) ? -a : a; };

// --- a box drawn with the mouse ---
/** The outline round these points of the screen, corner by corner. */
export function outline(points) {
	const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (p.length < 3) return p;
	const side = (list) => { const out = []; for (const c of list) { while (out.length > 1 && (out.at(-1)[0] - out.at(-2)[0]) * (c[1] - out.at(-2)[1]) - (out.at(-1)[1] - out.at(-2)[1]) * (c[0] - out.at(-2)[0]) <= 0) out.pop(); out.push(c); } out.pop(); return out; };
	return [...side(p), ...side(p.reverse())];
}
/** Whether a box [x0, y0, x1, y1] takes the thing with these points: it touches it, and doesn't lie wholly inside it (a floor under what is being boxed stays out). */
export function takes(box, points) {
	const h = outline(points); if (!h.length) return false;
	const c = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]];
	const apart = (n) => { const a = h.map((p) => p[0] * n[0] + p[1] * n[1]), b = c.map((p) => p[0] * n[0] + p[1] * n[1]); return Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a); };
	const edges = h.map((p, i) => { const q = h[(i + 1) % h.length]; return [p[1] - q[1], q[0] - p[0]]; }).filter((n) => n[0] || n[1]);
	if ([[1, 0], [0, 1], ...edges].some(apart)) return false;
	const area = h.reduce((s, p, i) => { const q = h[(i + 1) % h.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0), way = Math.sign(area);
	return !(h.length > 2 && c.every((k) => h.every((p, i) => { const q = h[(i + 1) % h.length]; return way * ((q[0] - p[0]) * (k[1] - p[1]) - (q[1] - p[1]) * (k[0] - p[0])) > 0; })));
}
