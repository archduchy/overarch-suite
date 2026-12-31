// How the movement goes into and out of a key: Linear, Bezier, Continuous Bezier, Auto Bezier, Hold. What kind a key is, making it another, and keeping the Auto Bezier ones right.
// An Auto Bezier key is an ordinary key with `auto: true`: both sides bezier, their eases worked out and stored, so whatever plays or exports a key needs to know nothing of it.
// Its speed is the slope from the key before to the key after, each side reaching a sixth of the way (measured in After Effects 26.3, docs/120-keys.md). At an end: the slope to the only neighbour.
// For both sides. Tracks are never changed in place.
import { ACROSS, alone, newly, said, setAcross, straightReach } from "./one-side.mjs";
export const SPREAD = 100 / 6;
const EASY = 33.33, NEAR = 1e-6, MIN = 1e-9;
export const KINDS = [["linear", "Linear"], ["bezier", "Bezier"], ["continuous", "Continuous Bezier"], ["auto", "Auto Bezier"], ["hold", "Hold"]];

export const isAuto = (k) => k.auto === true && k.inInterp === "bezier" && k.outInterp === "bezier";
const close = (a, b) => Math.abs(a - b) <= NEAR * Math.max(1, Math.abs(a), Math.abs(b));
const rise = (a, b) => { const dt = b.t - a.t, s = dt > MIN ? (b.v - a.v) / dt : 0; return Number.isFinite(s) ? s : 0; };
/** The key without the mark: for whatever sets an ease by hand. */
export const ordinary = (k) => { if (k.auto === undefined) return k; const { auto, ...rest } = k; return rest; };
/** Whether anything moves on this side of a key. */
const moving = (track, i, side) => side === "in" ? i > 0 && track[i - 1].outInterp !== "hold" && track[i].inInterp !== "hold" : i + 1 < track.length && track[i].outInterp !== "hold";

/** What kind a key is; null when its two sides are not the same kind, which none of the names fits. */
export function kindOf(track, i) {
	const k = track[i]; if (k.outInterp === "hold") return "hold"; if (isAuto(k)) return "auto";
	const live = ["in", "out"].filter((s) => moving(track, i, s)), sides = (live.length ? live : ["in", "out"]).map((s) => s === "in" ? k.inInterp : k.outInterp);
	if (sides.every((s) => s === "linear")) return "linear"; if (!sides.every((s) => s === "bezier")) return null;
	const both = k.inInterp === "bezier" && k.outInterp === "bezier"; if (!k.continuous || !both) return "bezier";
	return close(k.inEase.speed, k.outEase.speed) ? "continuous" : null;
}
/** The kind all these keys share, or null. refs: [{ id, t }]; tracks: the document's. */
export function sharedKind(tracks, refs) {
	let all; for (const { id, t } of refs) { const track = Object.hasOwn(tracks, id) ? tracks[id] : null, i = track ? track.findIndex((k) => Math.abs(k.t - t) <= NEAR) : -1; if (i < 0) continue; const kind = kindOf(track, i); if (kind === null || all !== undefined && all !== kind) return null; all = kind; }
	return all ?? null;
}

/** A side's ease as the movement is now: its own when eased, else the straight line to the neighbour. */
function easeNow(track, i, side) {
	const k = track[i], ease = side === "in" ? k.inEase : k.outEase; if ((side === "in" ? k.inInterp : k.outInterp) === "bezier") return { ...ease };
	const p = track[i - 1], n = track[i + 1], near = side === "in" ? p : n, other = side === "in" ? n : p;
	return { speed: near ? side === "in" ? rise(near, k) : rise(k, near) : other ? side === "in" ? rise(k, other) : rise(other, k) : 0, influence: straightReach(track, i, side) ?? EASY };
}
const autoSpeed = (track, i) => { const a = track[i - 1] ?? track[i], b = track[i + 1] ?? track[i]; return a === b ? 0 : rise(a, b); };
const fits = (track, i) => { const k = track[i], s = autoSpeed(track, i); return k.continuous === true && [k.inEase, k.outEase].every((e) => close(e.speed, s) && close(e.influence, SPREAD)); };
const asAuto = (track, i) => { const speed = autoSpeed(track, i); return { ...track[i], inInterp: "bezier", outInterp: "bezier", inEase: { speed, influence: SPREAD }, outEase: { speed, influence: SPREAD }, continuous: true, auto: true }; };

/** These keys (by their number in the track) as another kind. A side that was a straight line stays one until it is pulled; Bezier and Continuous Bezier keep the eases there are. */
export function setKind(track, idx, kind) {
	const mine = new Set(idx);
	return newly(track, track.map((k, i) => {
		if (!mine.has(i)) return k;
		if (kind === "auto") return asAuto(track, i);
		const next = ordinary(k);
		if (kind === "hold") return { ...next, outInterp: "hold" };
		if (kind === "linear") return { ...next, inInterp: "linear", outInterp: "linear" };
		const inEase = easeNow(track, i, "in"), outEase = easeNow(track, i, "out"), eased = { ...next, inInterp: "bezier", outInterp: "bezier", inEase, outEase };
		if (kind === "bezier") return { ...eased, continuous: false };
		if (!close(inEase.speed, outEase.speed)) {
			const a = moving(track, i, "in"), b = moving(track, i, "out");
			inEase.speed = outEase.speed = a && !b ? inEase.speed : b && !a ? outEase.speed : k.inInterp === "bezier" && k.outInterp === "bezier" ? (inEase.speed + outEase.speed) / 2 : autoSpeed(track, i);
		} else outEase.speed = inEase.speed;
		return { ...eased, continuous: true };
	}), idx, kind === "bezier" || kind === "continuous" ? [] : undefined);
}
export const toLinear = (track, idx) => setKind(track, idx, "linear"), toAuto = (track, idx) => setKind(track, idx, "auto");
/** Hold on; a key that holds goes back to Auto Bezier, as in After Effects. */
export const flipHold = (track, idx) => { const held = idx.filter((i) => track[i].outInterp === "hold"); return setKind(setKind(track, idx.filter((i) => !held.includes(i)), "hold"), held, "auto"); };
/** What Ctrl+click makes of keys: all linear ones become Auto Bezier, anything else becomes Linear. */
export const clicked = (tracks, refs) => sharedKind(tracks, refs) === "linear" ? "auto" : "linear";

/**
 * After an edit: every Auto Bezier key gets the eases its neighbours ask for now. One with a side that isn't bezier any more is an ordinary key. Gives the same track when all is right.
 * Whatever sets an ease by hand (a handle, Easy Ease, Keyframe Velocity, Paste Ease) must take the mark off itself, with ordinary(): afterwards nobody can tell the two apart.
 */
export function settleTrack(track) {
	let out = null;
	for (let i = 0; i < track.length; i++) {
		const k = track[i]; if (k.auto === undefined) continue;
		if (!isAuto(k)) { (out ??= [...track])[i] = ordinary(k); continue; }
		if (!fits(track, i)) (out ??= [...track])[i] = asAuto(track, i);
	}
	let now = out ?? track;
	for (let i = 0; i < now.length; i++) if (isAuto(now[i])) for (const side of ["in", "out"]) if (said(now, i, side) !== ACROSS) { const n = side === "out" ? i : i - 1; if (alone(now[n], now[n + 1]) === side) now = setAcross(now, n, ACROSS); }
	return now;
}
/**
 * `now`: the track with the curves of its segments kept after its values or times changed. Auto Bezier keys go back to what they were in `track` (they follow by themselves), and
 * a side that only became another kind because its segment ends at one stays the kind it was.
 */
export function keptBeside(track, now) {
	if (now === track || !track.some(isAuto)) return now;
	return now.map((k, i) => {
		const was = track[i]; if (isAuto(was)) return was; let next = k;
		if (i > 0 && isAuto(track[i - 1]) && k.inInterp !== was.inInterp) next = { ...next, inInterp: was.inInterp, inEase: was.inEase, continuous: was.continuous };
		if (i + 1 < track.length && isAuto(track[i + 1]) && k.outInterp !== was.outInterp) next = { ...next, outInterp: was.outInterp, outEase: was.outEase, continuous: was.continuous };
		return next;
	});
}
/** The part `auto` (shared/parts.mjs). */
export const autoBezier = {
	name: "auto",
	edited(before, after) {
		if (after.tracks === before.tracks) return after;
		let tracks = null;
		for (const [id, track] of Object.entries(after.tracks)) {
			const was = Object.hasOwn(before.tracks, id) ? before.tracks[id] : undefined; if (track === was) continue;
			const right = settleTrack(track); if (right !== track) (tracks ??= { ...after.tracks })[id] = right;
		}
		return tracks ? { ...after, tracks } : after;
	}
};
