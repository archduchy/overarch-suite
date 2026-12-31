// Which of X, Y, Z a number belongs to, and what a field of an axis says about itself (docs/120-axis.md).
// Only the window uses it: ids, files and Claude's ops know nothing of it.
/** The last part of an id, to its axis. A limb's slide is kept as Forward, Up, Out; the torso's place as Lift, Forward, Side and Air. */
const LETTER = { x: "x", y: "y", z: "z", pitch: "x", yaw: "y", roll: "z", out: "x", up: "y", forward: "z", Side: "x", Lift: "y", Forward: "z", Air: "y" };
const last = (id) => id.slice(id.lastIndexOf(".") + 1);
/** "x", "y" or "z"; undefined for a number that is no axis (size of the zoom, opacity, a 2D turn). */
export const axisOf = (id) => id.includes(".") && Object.hasOwn(LETTER, last(id)) ? LETTER[last(id)] : undefined;
/** Air is a second Y, and stands after Z. */
const rank = (id) => last(id) === "Air" ? 3 : "xyz".indexOf(axisOf(id) ?? "");
/** The ids as they are shown: X, Y, Z. Only what is seen: give the order of the ids to nothing that is saved. */
export const axisSort = (ids) => ids.every((id) => axisOf(id)) ? [...ids].sort((a, b) => rank(a) - rank(b)) : ids;
/** "X", or "X (Pitch)" where the app has a word of its own for that number. */
export const axisWords = (id) => {
	const letter = axisOf(id)?.toUpperCase(), word = last(id);
	return !letter ? word.charAt(0).toUpperCase() + word.slice(1) : word.toUpperCase() === letter ? letter : `${letter} (${word.charAt(0).toUpperCase()}${word.slice(1)})`;
};
/** The name a field is read out with: "Right Arm Position X". */
export const axisName = (part, prop, id) => `${part} ${prop} ${axisOf(id).toUpperCase()}${last(id) === "Air" ? ", Air" : ""}`;
/** The letter in a number field (drawn by look/app.css) and its name for a screen reader. */
export function axisDress(el, axis, name) {
	el.dataset.axis = axis.toUpperCase();
	el.setAttribute("role", "spinbutton");
	el.setAttribute("aria-label", name);
}
/** What a screen reader says the field holds. */
export function axisSay(el, value) {
	el.setAttribute("aria-valuenow", String(Number(value.toFixed(6))));
	el.setAttribute("aria-valuetext", el.textContent);
}
