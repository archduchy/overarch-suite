// A stretch between two keys that is eased on one side only: how far the handle of its straight side reaches (docs/120-keys.md). As in After Effects 26.3 that is a sixth of the way for an ease
// that is set now. The number stands with the ease across from it, as `across` in percent; an ease without it is an older one, and there the straight side reaches a third.
// So the straight side stays the straight line whatever happens to times and values, and a copied, reversed or mirrored ease takes the number along.
// For both sides, imports nothing. Tracks are never changed in place.
export const ACROSS = 100 / 6;
const THIRD = 1 / 3, SAME = 1e-6, BOTH = ["in", "out"];

/** How far the straight side across from this ease reaches, as a share of the stretch. */
export const reach = (ease) => ease.across === undefined ? THIRD : Math.min(1, Math.max(.001, ease.across / 100));
/** Which side of the stretch from key a to key b is eased alone: "out" (a's), "in" (b's), or null. */
export function alone(a, b) {
	if (!a || !b || a.outInterp === "hold") return null;
	return a.outInterp === "bezier" ? b.inInterp === "bezier" ? null : "out" : b.inInterp === "bezier" ? "in" : null;
}
const easeOf = (track, n, side) => side === "out" ? track[n].outEase : track[n + 1].inEase;
/** What the ease on this side of key i says about the straight side across from it; undefined where that is not so, or not said. */
export const said = (track, i, side) => (side === "out" ? alone(track[i], track[i + 1]) : alone(track[i - 1], track[i])) === side ? track[i][`${side}Ease`].across : undefined;
/** How far this side of key i reaches while it is straight and the other end of its stretch is eased, in percent; undefined where that is not so, or not said. */
export const straightReach = (track, i, side) => { const n = side === "out" ? i : i - 1, s = alone(track[n], track[n + 1]); return s !== null && s !== side ? easeOf(track, n, s).across : undefined; };
/** The track with this number for the stretch after key n, if it is eased on one side only (undefined: none). */
export function setAcross(track, n, across) {
	const side = alone(track[n], track[n + 1]); if (side === null || easeOf(track, n, side).across === across) return track;
	const i = side === "out" ? n : n + 1, field = `${side}Ease`, { across: old, ...ease } = track[i][field];
	return track.map((k, j) => j === i ? { ...k, [field]: across === undefined ? ease : { ...ease, across } } : k);
}
/**
 * After an ease was set on keys `idx`: the stretches it was set on get the number of a new ease. `was`: the same keys before; `sides`: those that were set. The other side counts only when it
 * was changed too, as that of a continuous key is, and a straight side that is made straight again changes nothing.
 */
export function newly(was, now, idx, sides = BOTH) {
	let out = now;
	for (const i of idx) for (const side of BOTH) {
		const a = was[i], b = now[i], way = b[`${side}Interp`], e = a[`${side}Ease`], f = b[`${side}Ease`];
		if (way !== a[`${side}Interp`] || way === "bezier" && (sides.includes(side) || e.speed !== f.speed || e.influence !== f.influence)) out = setAcross(out, side === "out" ? i : i - 1, ACROSS);
	}
	return out;
}
function find(track, t) { let lo = 0, hi = track.length; while (lo < hi) { const m = lo + hi >> 1; if (track[m].t < t - SAME) lo = m + 1; else hi = m; } return lo < track.length && track[lo].t <= t + SAME ? lo : -1; }
/**
 * After keys were added, taken away or moved: a stretch that is eased on one side only since then is new, and gets the number of a new ease. One that was so before keeps what it had.
 * `back(t)`: where a key now at t was before; `own(t)`: whether that key was brought along (pasted): between two of those the curve is theirs.
 */
export function joined(was, now, back = (t) => t, own = () => false) {
	if (was === now) return now; let out = now;
	for (let n = 0; n + 1 < now.length; n++) {
		const side = alone(now[n], now[n + 1]); if (side === null) continue;
		const e = side === "out" ? now[n] : now[n + 1], mine = own(e.t); if (mine && own((side === "out" ? now[n + 1] : now[n]).t)) continue;
		const { across } = e[`${side}Ease`], j = find(was, back(e.t)); if (j < 0 && !mine) continue;
		if (j >= 0 && (side === "out" ? alone(was[j], was[j + 1]) : alone(was[j - 1], was[j])) === side) { if (across === undefined && !mine) out = setAcross(out, n, said(was, j, side)); }
		else if (across === undefined) out = setAcross(out, n, ACROSS);
	}
	return out;
}
/** The same for all rows of a document; back(row, t) and own(row, t). */
export function joinedDoc(before, after, back = (_id, t) => t, own = () => false) {
	if (before.tracks === after.tracks) return after; let tracks = null;
	for (const [id, track] of Object.entries(after.tracks)) {
		const was = Object.hasOwn(before.tracks, id) ? before.tracks[id] : [], now = joined(was, track, (t) => back(id, t), (t) => own(id, t)); if (now !== track) (tracks ??= { ...after.tracks })[id] = now;
	}
	return tracks ? { ...after, tracks } : after;
}
