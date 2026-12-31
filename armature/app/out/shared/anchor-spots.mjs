// The points of a thing that its anchor can stick to (anchor.mjs). A file of its own, for kinds.mjs loads anchor.mjs before it is ready itself.
import { boxOfModel } from "./kinds.mjs";

/** The box round a thing in its own measure: [[x, y, z], [x, y, z]], or null when there is none (a null, a model that isn't there). */
export function boxOf(l) {
	if (l.kind === "model") return boxOfModel(l);
	return l.kind === "object" && l.shape !== "light" ? l.shape === "plane" ? [[-.5, 0, -.5], [.5, 0, .5]] : [[-.5, -.5, -.5], [.5, .5, .5]] : null;
}
/** The points it can stick to: { name, at }. The centre, the middle of the bottom and of each other side, the corners; each place once. */
export function spots(l) {
	const box = boxOf(l); if (!box) return [{ name: "Zero Point", at: [0, 0, 0] }];
	const [a, b] = box, m = a.map((v, i) => (v + b[i]) / 2), out = [], add = (name, at) => { if (!out.some((s) => s.at.every((v, i) => Math.abs(v - at[i]) < 1e-9))) out.push({ name, at }); };
	add("Center", m); add("Bottom", [m[0], a[1], m[2]]); add("Top", [m[0], b[1], m[2]]); add("Left", [a[0], m[1], m[2]]); add("Right", [b[0], m[1], m[2]]); add("Front", [m[0], m[1], a[2]]); add("Back", [m[0], m[1], b[2]]);
	for (const x of [a, b]) for (const y of [a, b]) for (const z of [a, b]) add("Corner", [x[0], y[1], z[2]]);
	if (l.shape === "ball") return out.filter((s) => s.name !== "Corner"); add("Zero Point", [0, 0, 0]); return out;
}
/** Where one of the words of the menu and of Claude's op leads: "center", "bottom" or "reset". Null: this thing has no such place now (its model isn't there). */
export function spotOf(l, word) {
	if (word === "reset" || l.kind === "null") return [0, 0, 0]; const box = boxOf(l); if (!box) return null;
	const [a, b] = box, m = a.map((v, i) => (v + b[i]) / 2); return word === "bottom" ? [m[0], a[1], m[2]] : m;
}
