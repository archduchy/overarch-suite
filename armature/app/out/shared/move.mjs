// The movement effects of 1.2.0: which there are, which numbers each has and what they may be, and how each is worked out. The form is that of the contract (docs/120-contract.md, 1 and 2.6);
// the sums are in move-math.mjs, what they stand on in move-kit.mjs, one effect on top of another in move-stack.mjs. How and why: docs/120-move.md.
//
// A param: name, label, type:
//   "number"  keys: true = an ordinary row, `<row>.<id><Name>` (fx1Amount); keys: false = a field of the entry
//   "axes"    three pairs [size, times] for X, Y and Z; min and max are the size's, maxPixels in a 2D project, times: the limits of the second
//   "switch"  true or false;  "choice"  one of choices: [[value, label]];  "whole"  a whole number
// The limits also hold for values that come out of a graph. Every strength is a plain multiplier: 1 normal, 0 nothing.
import { FIRST, LIMITS, firstOf, partOf, rowFor } from "./shake.mjs";
import { momentsAfter, seenAfter } from "./move-stack.mjs";

const number = (name, label, first, min, max, o = {}) => ({ name, label, type: "number", keys: true, first, min, max, unit: "", step: .01, decimals: 2, ...o });
const flag = (name, label, first, tip) => ({ name, label, type: "switch", keys: false, first, tip });
const amount = (max = 100) => number("amount", "Amount", 1, 0, max), speed = (first, min, max, step = .05) => number("speed", "Speed", first, min, max, { step, unit: "a second" });
const which = () => [flag("position", "Position", true, "Work on the part's place"), flag("rotation", "Rotation", true, "Work on the part's turn")];
const loop = () => flag("loop", "Loop", false, "The end of the work area runs on into its start"); // a new one loops when the animation does: first()
const axes = (below) => [["position", "Position", LIMITS.position, LIMITS.pixels, "place"], ["rotation", "Rotation", LIMITS.rotation, LIMITS.rotation, "°"]].map(([name, label, max, maxPixels, unit]) => ({ name, label, type: "axes", keys: false, first: [[0, 1], [0, 1], [0, 1]], min: below ? -max : 0, max, maxPixels, times: LIMITS.times, unit, step: .01, decimals: 2 }));

/** What a new Sway has on each axis: enough to be seen at once. */
function swayOf(doc, row) {
	const can = partOf(doc, row), one = (g, i, v) => can[g].map((id, n) => [n === i && id !== null ? v : 0, 1]), up = (v) => ({ position: one("position", 1, v), rotation: one("rotation", 0, 0) }), turn = (i, v) => ({ position: one("position", 0, 0), rotation: one("rotation", i, v) });
	if (doc.kind !== "scene") return row === "Root" ? up(.04) : row === "Neck" ? turn(0, 3) : turn(0, 8);
	if (doc.stage !== undefined) return up(doc.stage.pixel ? 1 : Number((doc.stage.width * .006).toPrecision(2)));
	const l = doc.layers.find((x) => x.id === row); if (!l) return turn(0, 5); if (l.kind === "camera") return turn(0, 1); return can.position[1] !== null ? up(.1) : turn(0, 5);
}

/**
 * tip: what it does, for the list. menu: the heading it stands under. air: it also works on the torso's jump (Body.Air). rests: it shows other moments than the playhead's, or needs a whole stretch
 * of time, so it rests while its part is dragged. extra: fields an entry may have besides the params.
 */
const LIST = {
	shake: { label: "Shake", menu: "Movement", tip: "Random movement, like a trembling hand or a camera after a hit", extra: ["as", "skips"], params: [amount(), speed(FIRST.frequency, 0, 60), ...axes(false), { name: "seed", label: "Seed", type: "whole", keys: false, first: 1, min: LIMITS.seed[0], max: LIMITS.seed[1], unit: "", step: 1, decimals: 0 }, loop()] },
	sway: { label: "Sway", menu: "Movement", tip: "Moves evenly to and fro: breathing, floating, hanging things", params: [amount(), speed(.5, 0, 60, .01), ...axes(true), number("phase", "Phase", 0, -3600, 3600, { keys: false, unit: "°", step: 1, decimals: 0 }), loop()] },
	overshoot: { label: "Overshoot", menu: "Movement", air: true, rests: true, tip: "Swings past the end of each movement and settles. Feet that stand still swing too", params: [amount(), speed(2.5, .1, 15), number("damping", "Damping", .3, .02, 1), ...which(), flag("held", "After Hold Keys", true, "Also swing where a held pose jumps to the next one"), loop()] },
	bounce: { label: "Bounce", menu: "Movement", air: true, rests: true, tip: "Bounces off the end of each movement and never goes past it", params: [amount(), speed(3, .2, 30), number("bounciness", "Bounciness", .3, 0, .9), ...which(), loop()] },
	delay: { label: "Delay", menu: "Time", air: true, rests: true, tip: "The same movement a little later, so that one part follows another", params: [number("time", "Time", .1, 0, 10, { unit: "s", frames: true }), ...which(), loop()] },
	steps: { label: "Stepped Time", menu: "Time", air: true, rests: true, tip: "Fewer pictures a second, like stop motion", params: [{ ...number("rate", "Steps per Second", 12, 1, 1000, { keys: false, step: 1, decimals: 0 }), type: "whole" }, ...which()] },
	smooth: { label: "Smooth Out", menu: "Time", air: true, rests: true, tip: "Takes the jitter out of a movement; the first and the last pose stay. To ease in and out, use Easy Ease (F9)", params: [amount(1), number("time", "Time", .3, 0, 4, { unit: "s", frames: true }), ...which(), loop()] },
	loop: { label: "Loop", menu: "Time", air: true, rests: true, tip: "Repeats the part's keyframes after the last one, or before the first one", params: [{ name: "mode", label: "Mode", type: "choice", keys: false, first: "again", choices: [["again", "Repeat"], ["back", "Back and Forth"], ["on", "Going On"]] }, flag("after", "After Last Key", true), flag("before", "Before First Key", false), ...which()] }
};
/** ctx: { doc, row, seed }. The first value of every param, by name; null when the effect doesn't suit the row. */
const firstFor = (kind) => ({ doc, row, seed = 1 }) => {
	if (!fits(doc, row)) return null; const own = kind === "shake" ? { ...firstOf(doc, row), seed: Math.min(LIMITS.seed[1], Math.max(0, Math.round(seed))) } : kind === "sway" ? swayOf(doc, row) : {};
	for (const p of LIST[kind].params) own[p.name] ??= p.name === "loop" ? doc.comp.loop === true : kind === "steps" && p.name === "rate" ? Math.max(1, Math.min(p.first, Math.floor(doc.comp.fps))) : kind === "shake" && p.name === "speed" ? Math.min(p.first, doc.comp.fps / 3) : p.first;
	return Object.fromEntries(LIST[kind].params.map((p) => [p.name, own[p.name]]));
};
/** Whether a movement effect can do anything to this row. */
export const fits = (doc, row) => partOf(doc, rowFor(doc, row))?.all.some((id) => id !== null) ?? false;

export const KINDS = Object.fromEntries(Object.entries(LIST).map(([kind, k]) => [kind, {
	group: "move", air: false, rests: false, extra: [], ...k, first: firstFor(kind),
	value: (f, x, id, t) => seenAfter(x, id, f, t),
	times: (x, from, to) => momentsAfter(x, from, to)
}]));
export const moveOf = (kind) => Object.hasOwn(KINDS, kind) ? KINDS[kind] : null;

/** One of an entry's own fields, or the value of a row: null when it is right, else how the sentence goes on after its name. can: partOf() of the row; flat: a 2D project. */
export function wrongValue(p, v, { can = null, flat = false } = {}) {
	const within = (x, a, b) => typeof x === "number" && x >= a && x <= b;
	if (p.type === "switch") return typeof v === "boolean" ? null : "must be true or false";
	if (p.type === "choice") return p.choices.some(([k]) => k === v) ? null : `must be ${p.choices.map(([k]) => k).join(", ")}`;
	if (p.type === "axes") {
		const max = flat ? p.maxPixels : p.max, min = p.min < 0 ? -max : 0; if (!Array.isArray(v) || v.length !== 3 || v.some((a) => !Array.isArray(a) || a.length !== 2)) return "must be a size and a speed for each of X, Y and Z";
		for (const [i, [size, times]] of v.entries()) { if (!within(size, min, max)) return `must have sizes from ${min} to ${max}`; if (!within(times, ...p.times)) return `must have speeds from ${p.times[0]} to ${p.times[1]}`; if (size !== 0 && can?.[p.name][i] === null) return `can't ${p.name === "rotation" ? "turn" : "move"} along ${"XYZ"[i]} on this part`; }
		return null;
	}
	return !within(v, p.min, p.max) ? `must be from ${p.min} to ${p.max}` : p.type === "whole" && !Number.isSafeInteger(v) ? "must be a whole number" : null;
}
