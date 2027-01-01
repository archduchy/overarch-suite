// The mix as it is heard from some studs away in Roblox (docs/180-versions.md): only for listening, no export ever asks for it. Pure: a document in, another one for the player out, the first one untouched.
// The four curves with two distances are Roblox's documented sums (enum DistanceAttenuationMode). What stands for air and walls is our own guess at what an ear expects: Roblox has neither unless a game switches its acoustic simulation on.
import { RATE, SILENT, LIMITS, dbOf, gainOf, newFx, make, soundOf } from "../sound.mjs";

/** [Roblox's name, ours, what it does, whether Roblox says its sum]. */
export const MODES = [
	["InverseTapered", "Natural, Then Silent", "Inverse tapered: falls as in real life and is silent at Farthest. What Armature's own sounds in Roblox use", true], ["Inverse", "Natural", "Inverse: half as loud at twice the distance, never quite silent. Farthest does nothing", true],
	["LinearSquared", "Soft", "Linear squared: falls fast at first, then slowly to silence", true], ["Linear", "Even", "Linear: falls by the same amount with every stud", true],
	["Custom", "Untouched Emitter", "What an AudioEmitter does when nobody has set its curve. Roblox only calls it the inverse-square law and doesn't say from which distance on, so this one is a guess: from 4 studs", false]
];
export const WALLS = [["none", "No Wall", 0, 20000], ["thin", "Thin Wall", -7, 1800], ["thick", "Thick Wall", -16, 500]];
/** A stud in metres, as Roblox's own unit page has it. */
export const STUD = .28;
export const FIRST = { mode: "InverseTapered", near: 8, far: 100, air: 0, wall: "none", studs: 30 };
export const RANGE = { near: [0, 1000], far: [1, 10000], air: [0, 24], studs: [0, 10000] };

/** How loud it is at this many studs: 1 as it is, 0 silent. */
export function gainAt(mode, studs, near, far) {
	const d = Math.max(0, studs), a = Math.max(0, near), b = Math.max(a + 1e-6, far), inverse = d <= a ? 1 : a / d, linear = Math.min(1, Math.max(0, (b - d) / (b - a)));
	switch (mode) { case "Linear": return linear; case "LinearSquared": return linear * linear; case "Inverse": return inverse; case "InverseTapered": return Math.min(inverse, linear * linear); case "Custom": return d <= 4 ? 1 : 4 / d; default: throw new Error(`there is no curve ${mode}`); }
}
/** Where a soft high cut (12 dB an octave) has to stand to take this many dB at 10 kHz. */
export const cutFor = (db) => db <= .05 ? 20000 : Math.min(20000, Math.max(200, 10000 / (10 ** (db / 10) - 1) ** .25));
/** What real air takes from 10 kHz on the way of one stud, in dB: ISO 9613-1 at 20 °C, 50 % humidity, sea level. */
export function realAir(hz = 10000, celsius = 20, humidity = 50) {
	const T = celsius + 273.15, t = T / 293.15, h = humidity * 10 ** (-6.8346 * (273.16 / T) ** 1.261 + 4.6151), o = 24 + 4.04e4 * h * (.02 + h) / (.391 + h), n = t ** -.5 * (9 + 280 * h * Math.exp(-4.17 * (t ** (-1 / 3) - 1)));
	return STUD * 8.686 * hz * hz * (1.84e-11 * t ** .5 + t ** -2.5 * (.01275 * Math.exp(-2239.1 / T) / (o + hz * hz / o) + .1068 * Math.exp(-3352 / T) / (n + hz * hz / n)));
}
/** Settings with every number in its range. */
export function tidy(o) { const n = (k) => Number.isFinite(o[k]) ? Math.min(RANGE[k][1], Math.max(RANGE[k][0], o[k])) : FIRST[k], near = n("near"); return { mode: MODES.some((m) => m[0] === o.mode) ? o.mode : FIRST.mode, near, far: Math.max(near + 1, n("far")), air: n("air"), wall: WALLS.some((w) => w[0] === o.wall) ? o.wall : "none", studs: n("studs") }; }
/** At this distance: { gain, db (never below the bottom), cut (Hz; 20000 when nothing is taken) }. air: dB at 10 kHz for 100 studs. */
export function hearAt(o, studs) { const [, , loss, hz] = WALLS.find((w) => w[0] === o.wall), gain = gainAt(o.mode, studs, o.near, o.far) * gainOf(loss); return { gain, db: dbOf(gain), cut: Math.min(hz, cutFor(o.air * studs / 100)) }; }

/** Fewer points with straight lines between them, nowhere farther off than `by`. */
function fewer(points, by) {
	if (points.length < 3) return points; const keep = new Uint8Array(points.length); keep[0] = keep[points.length - 1] = 1; const todo = [[0, points.length - 1]];
	while (todo.length) { const [a, b] = todo.pop(), [x0, y0] = points[a], [x1, y1] = points[b]; let far = by, at = -1; for (let i = a + 1; i < b; i++) { const d = Math.abs(points[i][1] - (y0 + (y1 - y0) * (points[i][0] - x0) / (x1 - x0))); if (d > far) { far = d; at = i; } } if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); } } return points.filter((_, i) => keep[i]);
}
/**
 * The document as it is heard there. `way`: a number of studs, or [[seconds, studs], …] in order, where the camera moves. Everything that went to the master goes through two more buses: one with what the master does, and one that is
 * the distance, one point in the game (so left and right are one). The master itself only keeps its limiter.
 */
export function heardFrom(doc, given, way) {
	const s = soundOf(doc); if (!s.clips.length || s.tracks.length + 2 > LIMITS.tracks) return doc; const o = tidy(given), had = new Set(s.tracks.map((t) => t.id)), free = (x) => { let id = x; for (let n = 2; had.has(id); n++) id = `${x}${n}`; had.add(id); return id; }, whole = free("whole"), there = free("there");
	const moving = Array.isArray(way) && way.length > 1, at = moving ? null : hearAt(o, Array.isArray(way) ? way[0]?.[1] ?? o.studs : way), points = moving ? way.map(([t, d]) => [Math.round(t * RATE), hearAt(o, d)]).filter((p, i, all) => i === 0 || p[0] > all[i - 1][0]) : [], cuts = moving ? fewer(points.map(([x, h]) => [x, Math.log2(h.cut)]), .05) : [];
	const darker = moving ? cuts.some((p) => 2 ** p[1] < 19999) : at.cut < 19999, fx = [{ ...newFx("x1", "width"), width: 0 }, ...darker ? [{ ...newFx("x2", "highcut"), slope: 0, freq: moving ? 2 ** Math.max(...cuts.map((p) => p[1])) : at.cut }] : []], lines = moving ? { volume: fewer(points.map(([x, h]) => [x, h.db]), .2).map(([x, v]) => [x, v, "line"]), ...darker && { "x2.freq": cuts.map(([x, v]) => [x, Math.min(20000, 2 ** v), "line"]) } } : {};
	const tracks = s.tracks.map((t) => t.out === null ? { ...t, out: whole } : t), { volume, fx: own, lines: over, mods } = s.master;
	tracks.push(make("track", { id: whole, name: "Master", kind: "bus", out: there, volume, fx: own, lines: over, mods }), make("track", { id: there, name: "Distance", kind: "bus", volume: moving ? 0 : Math.max(SILENT, at.db), fx, lines }));
	return { ...doc, sound: { ...s, tracks, master: { ...s.master, volume: 0, fx: [], lines: {}, mods: [] } } };
}
