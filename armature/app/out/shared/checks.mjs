// Looks at a movement with numbers instead of eyes (Claude's tool check_movement, main/check-tool.cjs): feet that slide, what goes under the ground or through something else, joints turned too far, a jump in a loop or between two
// frames, a body that would fall over, a part that stands still. Pure: gets where everything is at each frame. The ground is y = 0, forwards is -z; lengths in studs, turns in degrees, times in seconds.
// Everything here is a hint for somebody who then looks at the frames: a kick may leave the balance, a hit pause may stand still.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a) => Math.hypot(...a), DEG = 180 / Math.PI, round = (v, d = 2) => Number(v.toFixed(d)) + 0;
const col = (r, i) => [r[i], r[i + 3], r[i + 6]], turnBetween = (a, b) => { let t = 0; for (let i = 0; i < 9; i++) t += a[i] * b[i]; return Math.acos(Math.min(1, Math.max(-1, (t - 1) / 2))) * DEG; };
/** The way from one turn to another: its axis, as long as its degrees. */
const wayOf = (a, b) => { const m = (i, j) => b[i * 3] * a[j * 3] + b[i * 3 + 1] * a[j * 3 + 1] + b[i * 3 + 2] * a[j * 3 + 2], v = [m(2, 1) - m(1, 2), m(0, 2) - m(2, 0), m(1, 0) - m(0, 1)], l = Math.hypot(...v), w = turnBetween(a, b); return l < 1e-9 ? [0, 0, 0] : v.map((x) => x / l * w); };
/** A place seen from another one. */
const within = (base, x) => { const d = sub(x.p, base.p), c = [0, 1, 2].map((i) => col(base.r, i)), m = [0, 1, 2].map((i) => col(x.r, i)); return { p: c.map((k) => dot(k, d)), r: c.flatMap((k) => m.map((n) => dot(k, n))) }; };

/** The boxes of an R6 body, as large as they look. */
export const BODY = { Torso: [2, 2, 1], Head: [1.2, 1.1, 1.2], "Right Arm": [1, 2, 1], "Left Arm": [1, 2, 1], "Right Leg": [1, 2, 1], "Left Leg": [1, 2, 1] };
const FEET = ["Right Leg", "Left Leg"], NAMES = Object.keys(BODY), HEAVY = { Torso: 4, Head: 1.5, "Right Arm": 2, "Left Arm": 2, "Right Leg": 2, "Left Leg": 2 };
/** Which boxes may not go through each other, and how deep is still ordinary: a leg swung forwards always goes half a stud into the torso. */
const PAIRS = [["Right Arm", "Torso", .3], ["Left Arm", "Torso", .3], ["Right Arm", "Head", .3], ["Left Arm", "Head", .3], ["Right Arm", "Left Arm", .3], ["Right Leg", "Left Leg", .3], ["Right Arm", "Right Leg", .3], ["Right Arm", "Left Leg", .3], ["Left Arm", "Right Leg", .3], ["Left Arm", "Left Leg", .3], ["Right Leg", "Torso", .75], ["Left Leg", "Torso", .75]];
/** How far a person's joints go, in degrees; the caller may give others. */
export const LIMITS = { armBack: 70, armIn: 60, legForward: 125, legBack: 55, legOut: 75, legIn: 35, headTurn: 85, headTilt: 60 };
export const CHECKS = ["slide", "ground", "through", "joints", "loop", "jumps", "balance", "still"];
/** Up to how high over the ground a foot counts as standing. */
export const NEAR = .08;
const MOST = 40;

export const corners = ({ p, r }, [w, h, d]) => { const x = col(r, 0), y = col(r, 1), z = col(r, 2), out = []; for (const i of [-.5, .5]) for (const j of [-.5, .5]) for (const k of [-.5, .5]) out.push([0, 1, 2].map((n) => p[n] + x[n] * i * w + y[n] * j * h + z[n] * k * d)); return out; };
/** How deep two boxes are in each other: the shortest way out. 0 when they aren't. */
export function depth(a, A, b, B) {
	const x = [0, 1, 2].map((i) => col(a.r, i)), y = [0, 1, 2].map((i) => col(b.r, i)), d = sub(b.p, a.p), axes = [...x, ...y]; let least = Infinity;
	for (const u of x) for (const v of y) { const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = len(c); if (l > 1e-6) axes.push(c.map((n) => n / l)); }
	for (const k of axes) { let reach = 0; for (let i = 0; i < 3; i++) reach += Math.abs(dot(k, x[i])) * A[i] / 2 + Math.abs(dot(k, y[i])) * B[i] / 2; const over = reach - Math.abs(dot(k, d)); if (over <= 1e-9) return 0; if (over < least) least = over; }
	return least;
}
/** The points around all others, seen from above. */
function hull(points) {
	const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = (l) => { const h = []; for (const q of l) { while (h.length > 1 && cross(h.at(-2), h.at(-1), q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
	return p.length < 3 ? p : [...half(p), ...half([...p].reverse())];
}
/** How far a point lies outside of them. */
function outside(poly, [x, y]) {
	let inside = poly.length > 2, near = Infinity; for (let i = 0; i < poly.length; i++) {
		const [a, b] = [poly[i], poly[(i + 1) % poly.length]], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, k = l ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
		if (dx * (y - a[1]) - dy * (x - a[0]) < 0) inside = false; near = Math.min(near, Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy));
	}
	return inside ? 0 : near;
}
/** Neighbouring frames for which `at(n)` gives a number, together: [first, last, the frame of the largest, the largest, the sum]. */
function runs(count, at) { const out = []; let now = null; for (let n = 0; n < count; n++) { const v = at(n); if (v === null) { now = null; continue; } if (!now) out.push(now = [n, n, n, v, 0]); now[1] = n; now[4] += v; if (v > now[3]) { now[2] = n; now[3] = v; } } return out; }

/**
 * samples: [{ name: { p, r } }], one for each moment, evenly, `step` seconds apart, the first at `from`. o:
 *   body     true: an R6 body with its names; else any names (the layers and bones of a scene)
 *   names    how to call a name, for those that are only numbers
 *   feet     which names stand on the ground, when there is no body
 *   loop     the end goes on at the start
 *   speed    studs a second the character walks forwards in the game while this plays on the spot
 *   limits, only (some of CHECKS), stillFor (seconds)
 * Gives { findings: [{ check, what, from, to, at, frame, worst, say }], more, numbers }.
 */
export function examine(samples, { step, from = 0, fps, body = false, names = null, feet = null, loop = false, speed = 0, limits = {}, only = CHECKS, stillFor = 1 }) {
	const count = samples.length, time = (n) => round(from + n * step, 3), frame = (n) => Math.round((from + n * step) * fps), found = [], numbers = {}, all = Object.keys(samples[0] ?? {}).filter((n) => !body || BODY[n]), call = (n) => names?.[n] ?? n, wants = (c) => only.includes(c), most = { ...LIMITS, ...limits };
	const add = (check, what, [a, b, n], worst, say) => found.push({ check, what, from: time(a), to: time(b), at: time(n), frame: frame(n), worst: round(worst, 3), say });
	const box = body ? samples.map((s) => Object.fromEntries(NAMES.map((n) => [n, corners(s[n], BODY[n])]))) : null, soles = body ? FEET : (feet ?? []).filter((n) => all.includes(n)), points = (n, name) => body ? box[n][name] : [samples[n][name].p];
	if (wants("slide") && soles.length) {
		const far = speed * step, pace = [];
		for (const foot of soles) {
			const moved = (n) => { if (n + 1 >= count) return null; const a = points(n, foot), b = points(n + 1, foot); let low = 0; a.forEach((c, i) => { if (c[1] < a[low][1]) low = i; }); if (a[low][1] > NEAR || b[low][1] > NEAR) return null; const d = [b[low][0] - a[low][0], b[low][2] - a[low][2] - far], v = Math.hypot(...d); return v < .3 * step ? null : (pace.push([d[1] / step, Math.abs(d[0]) / step]), v); };
			for (const r of runs(count, moved)) if (r[4] > .1) add("slide", call(foot), [r[0], r[1] + 1, r[2]], r[4], `${call(foot)} slides ${round(r[4])} studs over the ground while it stands on it, at most ${round(r[3] / step, 1)} studs a second.`);
		}
		// feet that go straight back evenly: a walk on the spot
		const z = pace.map(([v]) => v).sort((a, b) => a - b), mid = z[z.length >> 1]; if (!speed && z.length > 4 && mid > 1 && z.filter((v) => Math.abs(v - mid) < .35 * mid).length > .6 * z.length) numbers.walk = { speed: round(mid, 1), say: `The feet go backwards evenly: this looks like a walk on the spot for about ${round(mid, 1)} studs a second. Ask again with speed: ${round(mid, 1)}, or with the speed of the game, to see what slides then.` };
	}
	if (wants("ground")) for (const name of body ? NAMES : soles) for (const r of runs(count, (n) => { const y = Math.min(...points(n, name).map((c) => c[1])); return y < -.05 ? -y : null; })) add("ground", call(name), r, r[3], `${call(name)} goes ${round(r[3])} studs under the ground.`);
	if (body && wants("through")) for (const [a, b, free] of PAIRS) for (const r of runs(count, (n) => { const d = depth(samples[n][a], BODY[a], samples[n][b], BODY[b]); return d > free ? d : null; })) add("through", `${a}, ${b}`, r, r[3], `${a} goes ${round(r[3])} studs into ${b}.`);
	if (body && wants("joints")) {
		const past = (name, words, key, of) => { for (const r of runs(count, (n) => { const v = of(within(samples[n].Torso, samples[n][name]).r); return v > most[key] ? v : null; })) add("joints", name, r, r[3], `${name} ${words} by ${Math.round(r[3])}°; a person gets to about ${most[key]}°.`); };
		// down: where the limb points, seen from the torso: x to the side, y up, z backwards
		const down = (r) => [-r[1], -r[4], -r[7]], to = (v, d) => v > 0 && d[1] < .5 ? Math.atan2(v, -d[1]) * DEG : 0;
		for (const [side, k] of [["Right", 1], ["Left", -1]]) {
			past(`${side} Arm`, "is turned backwards", "armBack", (r) => { const d = down(r); return Math.abs(d[0]) < .7 ? to(d[2], d) : 0; }); past(`${side} Arm`, "is turned through the body to the other side", "armIn", (r) => { const d = down(r); return Math.abs(d[2]) < .35 ? to(-k * d[0], d) : 0; });
			past(`${side} Leg`, "is turned forwards", "legForward", (r) => { const d = down(r); return d[2] < 0 && Math.abs(d[0]) < .7 ? Math.atan2(-d[2], -d[1]) * DEG : 0; }); past(`${side} Leg`, "is turned backwards", "legBack", (r) => { const d = down(r); return d[2] > 0 && Math.abs(d[0]) < .7 ? Math.atan2(d[2], -d[1]) * DEG : 0; });
			past(`${side} Leg`, "is turned outwards", "legOut", (r) => { const d = down(r); return k * d[0] > Math.abs(d[2]) ? Math.atan2(k * d[0], -d[1]) * DEG : 0; }); past(`${side} Leg`, "is turned to the other side", "legIn", (r) => { const d = down(r); return -k * d[0] > Math.abs(d[2]) ? Math.atan2(-k * d[0], -d[1]) * DEG : 0; });
		}
		past("Head", "is turned aside", "headTurn", (r) => Math.abs(Math.atan2(r[2], r[8])) * DEG * (Math.abs(r[4]) > .2 ? 1 : 0)); past("Head", "is tilted", "headTilt", (r) => Math.acos(Math.min(1, Math.max(-1, r[4]))) * DEG);
	}
	/** How far one name goes from frame a to frame b; what hangs on something is seen from there. */
	const seen = (n, name) => body && name !== "Torso" ? within(samples[n].Torso, samples[n][name]) : samples[n][name], gone = all.map((name) => { const out = []; for (let n = 1; n < count; n++) { const a = seen(n - 1, name), b = seen(n, name); out.push([len(sub(a.p, b.p)), turnBetween(a.r, b.r)]); } return out; });
	if (loop && wants("loop") && count > 3) all.forEach((name, i) => {
		const a = seen(0, name), b = seen(count - 1, name), d = len(sub(a.p, b.p)), w = turnBetween(a.r, b.r); if (d > .02 || w > 1) { add("loop", call(name), [count - 1, count - 1, count - 1], Math.max(d, w), `The end doesn't meet the start: ${call(name)} jumps ${round(d)} studs and ${round(w, 1)}°.`); return; }
		const g = gone[i], one = g[0], two = g.at(-1), top = g.reduce((m, x) => [Math.max(m[0], x[0]), Math.max(m[1], x[1])], [0, 0]), a1 = seen(1, name), b1 = seen(count - 2, name), back = (u, v) => dot(u, v) < 0, ways = [[sub(a1.p, a.p), sub(b.p, b1.p)], [wayOf(a.r, a1.r), wayOf(b1.r, b.r)]], kink = ways.map(([u, v]) => len(sub(u, v)));
		if (kink[1] / step > 90 && kink[1] > .5 * top[1] || kink[0] / step > 3 && kink[0] > .5 * top[0]) add("loop", call(name), [count - 1, count - 1, count - 1], Math.max(kink[0], kink[1]) / step, `The loop has a kink: ${call(name)} comes in at ${Math.round(two[1] / step)}° and ${round(two[0] / step, 1)} studs a second and goes on at ${Math.round(one[1] / step)}° and ${round(one[0] / step, 1)}${ways.some(([u, v]) => back(u, v)) ? ", the other way" : ""}.`);
	});
	if (wants("jumps")) all.forEach((name, i) => { const g = gone[i]; for (let n = 0; n < g.length; n++) {
		// away and back again within one frame: the way there hides behind the way back
		if (n + 1 < g.length) { const a = seen(n, name), c = seen(n + 2, name), past = [len(sub(a.p, c.p)), turnBetween(a.r, c.r)], near = [g[n - 1], g[n + 2]].filter(Boolean), k = [[1, 25], [0, .75]].find(([k, least]) => g[n][k] > least && g[n + 1][k] > least && past[k] < .25 * g[n][k] && near.every((s) => g[n][k] > 4 * s[k]))?.[0]; if (k !== undefined) { add("jumps", call(name), [n, n + 2, n + 1], g[n][k], `${call(name)} is ${round(g[n][k], 1)}${k ? "°" : " studs"} somewhere else for a single frame.`); n++; continue; } }
		 const sides = [g[n - 1], g[n + 1]].filter(Boolean); for (const [k, least, unit] of [[1, 25, "°"], [0, .75, " studs"]]) if (g[n][k] > least && sides.length && sides.every((s) => g[n][k] > 4 * s[k])) { add("jumps", call(name), [n, n + 1, n + 1], g[n][k], `${call(name)} jumps ${round(g[n][k], 1)}${unit} from one frame to the next, with hardly any movement around it.`); break; } } });
	if (body && wants("balance")) {
		const whole = Object.values(HEAVY).reduce((a, b) => a + b, 0), off = samples.map((s, n) => { const floor = NAMES.flatMap((p) => box[n][p].filter((c) => c[1] < NEAR + .05)).map((c) => [c[0], c[2]]); if (floor.length < 2) return null; const m = [0, 2].map((i) => NAMES.reduce((v, p) => v + s[p].p[i] * HEAVY[p], 0) / whole); return outside(hull(floor), m); });
		numbers.balance = round(Math.max(0, ...off.map((v) => v ?? 0))); for (const r of runs(count, (n) => off[n] !== null && off[n] > .3 ? off[n] : null)) if ((r[1] - r[0]) * step >= .25) add("balance", "the whole body", r, r[3], `The body's weight lies ${round(r[3])} studs outside of what it stands on for ${round((r[1] - r[0]) * step)} s: it would fall over.`);
	}
	if (wants("still")) {
		const busy = gone[0]?.map((_, n) => gone.some((g) => g[n][0] > .004 || g[n][1] > .4)) ?? []; all.forEach((name, i) => { for (const r of runs(count - 1, (n) => gone[i][n][0] < .002 && gone[i][n][1] < .15 ? 1 : null)) { const end = r[1] + 1; if ((end - r[0]) * step >= stillFor && busy.slice(r[0], end).filter(Boolean).length > .5 * (end - r[0])) add("still", call(name), [r[0], end, r[0]], (end - r[0]) * step, `${call(name)} doesn't move for ${round((end - r[0]) * step)} s while the rest does.`); } });
	}
	numbers.fastest = Object.fromEntries(all.map((name, i) => [call(name), [round(Math.max(0, ...gone[i].map((g) => g[0])) / step, 1), Math.round(Math.max(0, ...gone[i].map((g) => g[1])) / step)]]).sort((a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0]).slice(0, 12));
	const order = (f) => CHECKS.indexOf(f.check); found.sort((a, b) => order(a) - order(b) || a.from - b.from); const kept = found.slice(0, MOST); return { findings: kept, more: found.length - kept.length, numbers };
}
