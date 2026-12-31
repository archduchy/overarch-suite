// The anchor point (1.2.0, docs/120-anchor.md): the point of a thing that lies at its Position, and that it turns and grows round. A field of the layer, `anchor`, in the thing's
// own measure, before its size; left out where it is the thing's own zero point. For both sides. A thing stands at Position · Turn · Size · (minus the anchor), so another anchor means
// another Position: moved() gives it, at every moment. What the file holds and how it is read: base.mjs. The 2D layers have theirs as a property of their own: withAnchor in flat.mjs.
import { after, shownAt } from "./base.mjs";
import { nudged, placed, refit, shifted } from "./anchor-fit.mjs";

const XYZ = ["x", "y", "z"], ZERO = Object.freeze([0, 0, 0]), rad = Math.PI / 180;
/** How far off, in studs, an arc may be: far less than can be seen, so that it stays so after some moves. */
export const NEAR = 2e-4;
export const MOST = 1e5;
/** Whether a layer has an anchor that can be moved: objects, models and nulls. */
export const canAnchor = (l) => l !== undefined && l !== null && (l.kind === "model" || l.kind === "null" || l.kind === "object" && l.shape !== "light");
export const anchorOf = (l) => l.anchor ?? ZERO;
/** The turn of three angles, as the app has it: X, then Y, then Z. */
export function turnOf([x, y, z]) {
	const a = Math.cos(x * rad), b = Math.sin(x * rad), c = Math.cos(y * rad), d = Math.sin(y * rad), e = Math.cos(z * rad), f = Math.sin(z * rad);
	return [c * e, -c * f, d, a * f + b * d * e, a * e - b * d * f, -b * c, b * f - a * d * e, b * e + a * d * f, a * c];
}
const through = (r, v) => [r[0] * v[0] + r[1] * v[1] + r[2] * v[2], r[3] * v[0] + r[4] * v[1] + r[5] * v[2], r[6] * v[0] + r[7] * v[1] + r[8] * v[2]];
const hair = (v) => Math.abs(v) < 1e-4 ? 1e-4 : v, has = (doc, id) => id in doc.statics || doc.tracks[id]?.length > 0;
/** The size at t as it is seen, or (keys) as the keys have it. A null has none. */
const sizeOf = (doc, l, t, keys) => l.kind === "null" ? [1, 1, 1] : XYZ.map((c) => { const id = `${l.id}.scale.${c}`; return hair(!has(doc, id) ? 1 : keys ? after(doc, id, t, 0) : shownAt(doc, id, t)); });
/** The anchor with the size that is seen at t. */
export const scaled = (doc, l, t) => { const s = sizeOf(doc, l, t); return anchorOf(l).map((v, i) => v * s[i]); };
/** What base.mjs asks: from the zero point to the anchor, turned and sized as it is seen at t. */
export const part = {
	name: "anchor",
	offset(doc, l, t, r) { return l.anchor === undefined ? null : through(r ?? turnOf(XYZ.map((c) => shownAt(doc, `${l.id}.rotation.${c}`, t))), scaled(doc, l, t)); }
};

const tidy = (v) => Math.min(MOST, Math.max(-MOST, Number(v.toPrecision(9)))) + 0;
/** The layer with another anchor: at the zero point the field goes. */
export function withField(doc, id, to) {
	const at = to.map(tidy), l = doc.layers.find((x) => x.id === id), { anchor, ...rest } = l;
	return { ...doc, layers: doc.layers.map((x) => x !== l ? x : at.every((v) => v === 0) ? rest : { ...rest, anchor: at }) };
}
/**
 * The anchor of a layer moved to `to` (its own measure). The thing stays where it is: at every moment, its Position getting the keys that takes; with `keep`, no key
 * is added, and it stays where it is at the keys only (without keys at t). Gives { doc, added, off, kept }: how many moments got a key, how far off it is anywhere at most
 * (studs). `quick`, for the middle of a drag: right at t only. The same doc comes back when nothing changes.
 */
export function moved(doc, id, to, { keep = false, quick = false, t = 0 } = {}) {
	const l = doc.layers.find((x) => x.id === id), was = l && anchorOf(l), same = { doc, added: 0, off: 0 };
	if (!canAnchor(l) || !Array.isArray(to) || !to.every(Number.isFinite)) return same;
	const at = to.map(tidy), d = at.map((v, i) => v - was[i]); if (d.every((v) => v === 0)) return same;
	const ids = XYZ.map((c) => `${id}.position.${c}`), num = (p, or) => ({ track: doc.tracks[p], v: doc.statics[p] ?? or }), sizes = l.kind !== "null";
	const job = {
		place: ids.map((p) => num(p, 0)), from: [...XYZ.map((c) => num(`${id}.rotation.${c}`, 0)), ...sizes ? XYZ.map((c) => num(`${id}.scale.${c}`, 1)) : []], turns: [0, 1, 2], near: NEAR, fps: doc.comp.fps,
		by: (v) => through(turnOf(v), sizes ? d.map((x, i) => x * hair(v[3 + i])) : d)
	};
	const r = quick ? shifted(job, t) : keep ? nudged(job, t) : refit(job) ?? { ...nudged(job, t), many: true }; return { doc: placed(withField(doc, id, at), ids, r.place), added: r.added, off: r.off, kept: r.kept === true, ...r.many ? { many: true } : {} };
}
/** In words, for the owner and for Claude: "" when there is nothing to tell. */
export function told({ added, off, kept, many }, unit = "studs", most = 1e-3) {
	if (many) return "It turns too often to add a keyframe for each turn. It stays where it was at the keyframes of Position (without any: at this moment); at other times it may move.";
	if (kept) return "Position kept its own keyframes: between them it may stray from where it was.";
	const far = off > most ? ` Between two frames it may be up to ${Number(off.toPrecision(2))} ${unit} off, for it turns that fast.` : "";
	return added > 0 ? `Position got ${added} ${added === 1 ? "keyframe" : "keyframes"}, so nothing moves.${far}` : far.trim();
}
