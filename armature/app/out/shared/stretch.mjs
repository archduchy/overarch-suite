// Stretching keys in time (Alt+drag on the first or last selected key, as in After Effects): where each key goes, and what that does to the eases.
const SAME = 1e-6;
const same = (a, b) => Math.abs(a - b) <= SAME;

/** Each time once, in order. */
export const distinct = (times) => [...times].sort((a, b) => a - b).filter((t, i, all) => !i || t - all[i - 1] > SAME);

/**
 * New places for `times` (distinct, in order) when `grab`, the first or the last of them, is dragged to `to`: all keep their share of the way from the key at the other end,
 * which stays. On whole frames, always at least one apart, never past the fixed key. `exact`: `to` is a place to land on (a marker) and is not rounded. `max`: the latest time allowed.
 * Returns a list as long as `times`; at the start of the drag exactly `times`.
 */
export function stretched(times, grab, to, { fps, max, exact = false }) {
	const n = times.length, last = same(grab, times[n - 1]), way = last ? 1 : -1, line = last ? times : [...times].reverse(), fixed = line[0], from = line[n - 1];
	// frames along the way of the drag, counted from the fixed key
	const base = way * fixed * fps, limit = way > 0 ? Math.floor(max * fps + SAME) : 0;
	let end = way * to * fps; if (!exact) end = Math.round(end);
	end = Math.min(end, limit); const least = Math.ceil(base - 1e-4) + n - 1; end = Math.max(end, least);
	if (Math.abs(end - way * from * fps) < (exact ? 1e-4 : .5)) return times;
	const share = (end - base) / (way * from * fps - base), out = line.map((t) => Math.round(base + (way * t * fps - base) * share));
	out[n - 1] = end;
	for (let i = 1; i < n - 1; i++) out[i] = Math.max(out[i], Math.ceil((i === 1 ? base : out[i - 1]) - 1e-4) + 1);
	for (let i = n - 2; i > 0; i--) out[i] = Math.min(out[i], Math.floor(out[i + 1] + 1e-4) - 1);
	const at = out.map((f, i) => i ? way * f / fps : fixed);
	return last ? at : at.reverse();
}

/**
 * A track with some of its keys at other times. `to(t)` gives a key's new time, or null for one that stays. A key that stays gives way to one that lands on it.
 * Speeds are per second, so they are changed with the length of their move: every move keeps the shape of its curve.
 */
export function movedTrack(track, to, sideEase) {
	const all = track.map((k, i) => { const t = to(k.t); return { k, i, t: t ?? k.t, moved: t !== null }; });
	const left = all.filter((a) => a.moved || !all.some((b) => b.moved && same(b.t, a.t))).sort((a, b) => a.t - b.t);
	const out = left.map(({ k, i, t }, j) => {
		const was = [k.t - track[i - 1]?.t, track[i + 1]?.t - k.t], now = [t - left[j - 1]?.t, left[j + 1]?.t - t], [a, b] = was.map((w, s) => { const f = w / now[s]; return Number.isFinite(f) && Math.abs(f - 1) > 1e-9 ? f : 1; });
		return { ...k, t, inEase: { ...k.inEase, speed: k.inEase.speed * a + 0 }, outEase: { ...k.outEase, speed: k.outEase.speed * b + 0 }, bent: a !== b };
	});
	return out.map(({ bent, ...k }, j) => bent && k.continuous && Math.abs(sideEase(out, j, "in").speed - sideEase(out, j, "out").speed) > 1e-9 ? { ...k, continuous: false } : k);
}
