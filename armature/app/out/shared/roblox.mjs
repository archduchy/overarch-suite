// An R6 animation as a file Roblox Studio reads (.rbxmx with a KeyframeSequence). Pure: takes where the body parts are at a time, gives keyframes and the text.
// Roblox moves a joint by its Motor6D: Part1 = Part0 * C0 * Transform * C1^-1, and a Pose's CFrame is that Transform. Between two poses it goes straight there
// (place: a line, turn: the short way), so curves become as many keys as it takes to stay within LIMITS of them.
import { apart as isApart, moves } from "./base.mjs";
export const LIMITS = { place: .002, turn: .1, jump: .0001, keys: 20000, samples: 400000 };
/** Roblox's Enum.AnimationPriority, without Core, which is for Roblox's own. */
export const PRIORITIES = [["Idle", 0], ["Movement", 1], ["Action", 2], ["Action2", 3], ["Action3", 4], ["Action4", 5]];
/** Roblox's own Animation Editor cuts off what is longer, when it loads an animation (seconds). */
export const EDITOR_LENGTH = 30;
const A = [-1, 0, 0, 0, 0, 1, 0, 1, 0], R = [0, 0, 1, 0, 1, 0, -1, 0, 0], L = [0, 0, -1, 0, 1, 0, 1, 0, 0];
/** The joints of every R6 character as Roblox makes it, and the layer that moves each one here. */
export const JOINTS = [
	{ layer: "Root", from: "HumanoidRootPart", part: "Torso", c0: { p: [0, 0, 0], r: A }, c1: { p: [0, 0, 0], r: A } },
	{ layer: "Neck", from: "Torso", part: "Head", c0: { p: [0, 1, 0], r: A }, c1: { p: [0, -.5, 0], r: A } },
	{ layer: "RightShoulder", from: "Torso", part: "Right Arm", c0: { p: [1, .5, 0], r: R }, c1: { p: [-.5, .5, 0], r: R } },
	{ layer: "LeftShoulder", from: "Torso", part: "Left Arm", c0: { p: [-1, .5, 0], r: L }, c1: { p: [.5, .5, 0], r: L } },
	{ layer: "RightHip", from: "Torso", part: "Right Leg", c0: { p: [1, -1, 0], r: R }, c1: { p: [.5, 1, 0], r: R } },
	{ layer: "LeftHip", from: "Torso", part: "Left Leg", c0: { p: [-1, -1, 0], r: L }, c1: { p: [-.5, 1, 0], r: L } }
];
const turn = (m, v) => [0, 3, 6].map((i) => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2]);
export const mul = (a, b) => { const q = turn(a.r, b.p), r = new Array(9); for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) r[i + j] = a.r[i] * b.r[j] + a.r[i + 1] * b.r[j + 3] + a.r[i + 2] * b.r[j + 6]; return { p: [a.p[0] + q[0], a.p[1] + q[1], a.p[2] + q[2]], r }; };
export const inv = (a) => { const r = [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => a.r[i]); return { p: turn(r, a.p).map((v) => -v), r }; };
export const quat = ([a, b, c, d, e, f, g, h, i]) => {
	const t = a + e + i, s = (x) => Math.sqrt(Math.max(0, x)) * 2; let q;
	if (t >= a && t >= e && t >= i) { const k = s(1 + t); q = [k / 4, (h - f) / k, (c - g) / k, (d - b) / k]; } else if (a >= e && a >= i) { const k = s(1 + a - e - i); q = [(h - f) / k, k / 4, (b + d) / k, (c + g) / k]; } else if (e >= i) { const k = s(1 + e - a - i); q = [(c - g) / k, (b + d) / k, k / 4, (f + h) / k]; } else { const k = s(1 + i - a - e); q = [(d - b) / k, (c + g) / k, (f + h) / k, k / 4]; }
	const n = Math.hypot(...q); return q.map((v) => v / n);
};
export const matrix = ([w, x, y, z]) => [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
/** A turn as an axis times half its angle, and back. The other way round is the same turn: "away" gives that one. */
const vec = (q, away) => { const f = q[0] < 0 ? -1 : 1, s = Math.hypot(q[1], q[2], q[3]); if (s < 1e-12) return [0, 0, 0]; const h = Math.atan2(s, q[0] * f) - (away ? Math.PI : 0); return [f * q[1] / s * h, f * q[2] / s * h, f * q[3] / s * h]; };
const back = ([x, y, z]) => { const h = Math.hypot(x, y, z), s = h < 1e-12 ? 1 : Math.sin(h) / h; return [Math.cos(h), x * s, y * s, z * s]; };
/**
 * Between two turns Roblox goes one of two ways (tried in Studio, docs/roblox.md): straight from quaternion to quaternion when it takes the keyframes for evenly spaced (roblox-read.mjs, `evenly`), else straight from axis times angle to axis times angle. As every turn
 * can be written the other way round too, there are three such lines, and it takes the shortest one (224 pairs made at random, none off). Neither is an even turn. The keys we write have to be close enough for both, so it doesn't matter
 * which one it takes. Gives a function of 0 to 1 for each: [quaternion, axis times angle].
 */
export const ways = (a, b) => {
	const x = vec(a), y = vec(b), lines = [[x, y], [x, vec(b, true)], [vec(a, true), y]].map(([u, v]) => ({ u, d: v.map((c, i) => c - u[i]) })), far = ({ d }) => d[0] * d[0] + d[1] * d[1] + d[2] * d[2]; let l = lines[0]; for (const o of lines) if (far(o) < far(l) - 1e-12) l = o; const { u, d } = l;
	return [(k) => between(a, b, k), (k) => back([u[0] + d[0] * k, u[1] + d[1] * k, u[2] + d[2] * k])];
};
const between = (a, b, k) => { const s = dot(a, b) < 0 ? -1 : 1, q = a.map((v, i) => v + (b[i] * s - v) * k), n = Math.hypot(...q); return n > 1e-9 ? q.map((v) => v / n) : a; };
/** Degrees between two turns; by the difference, which stays exact when they are close. */
const apart = (a, b) => { const s = dot(a, b) < 0 ? -1 : 1, d = Math.hypot(a[0] - s * b[0], a[1] - s * b[1], a[2] - s * b[2], a[3] - s * b[3]); return 4 * Math.asin(Math.min(1, d / 2)) * 180 / Math.PI; };
const place = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const T = 1e-6;
/** The last key before a jump comes this much earlier (seconds): as little as the times of a file, which get coarser in long ones, can tell apart. */
const gap = (t) => Math.max(LIMITS.jump, t * 4e-7);

/** The Transforms of the six joints, from where the parts are. */
export const transforms = (parts) => JOINTS.map((j) => mul(mul(inv(j.c0), mul(inv(parts[j.from]), parts[j.part])), j.c1));
/** Where the parts are, from the Transforms: what Roblox does with them. */
export const assemble = (list, root) => { const at = { HumanoidRootPart: root }; JOINTS.forEach((j, i) => { at[j.part] = mul(mul(mul(at[j.from], j.c0), list[i]), inv(j.c1)); }); return at; };

/** Which joints an animation (.r6anim) poses or moves at all (a shake, an effect, an unlinked part), when their keys are, and when a held value ends in a jump. span: { from, to }, seconds. */
export function pick(doc, span = { from: 0, to: doc.comp.length }) {
	const moved = [], keys = {}, jumps = {};
	for (const { layer } of JOINTS) {
		const mine = (id) => id.startsWith(`${layer}.`) || layer === "Root" && id.startsWith("Body."), by = moves(doc, layer, span), tracks = Object.entries(doc.tracks).filter(([id, t]) => mine(id) && t.length && !isApart(id)).map(([, t]) => t);
		if (!tracks.length && !by && !Object.entries(doc.statics).some(([id, v]) => mine(id) && v !== 0 && !isApart(id))) continue;
		moved.push(layer); keys[layer] = [...tracks.flatMap((t) => t.map((k) => k.t)), ...by?.keys ?? []];
		jumps[layer] = tracks.flatMap((t) => t.filter((k, n) => n && t[n - 1].outInterp === "hold" && t[n - 1].v !== k.v).map((k) => k.t)).concat(by?.jumps ?? []);
	}
	return { moved, keys, jumps };
}

/** A marker with a length has only its beginning in Roblox: with this its end is an event too, "<Name>End", at the latest where the animation ends (`to`). */
export const withEnds = (marks, to) => marks.flatMap((m) => m.length > 0 ? [m, { t: Math.min(to, m.t + m.length), name: `${m.name}End`, note: "" }] : [m]);
/** Sounds hit between the keys, at any sample. Two moments so close that the file's times (single precision) could not tell them apart become one: the key's or the first sound's. Without sounds nothing changes. */
function settled(marks, keys) {
	if (!marks.some((m) => m.sound)) return marks; const at = [...keys, ...marks.filter((m) => !m.sound).map((m) => m.t)].sort((a, b) => a - b); let last = -1;
	const nearest = (t) => { let a = 0, b = at.length - 1; while (a < b) { const m = a + b >> 1; if (at[m] < t) a = m + 1; else b = m; } return a > 0 && t - at[a - 1] < at[a] - t ? at[a - 1] : at[a]; }, close = (a, b) => Math.abs(a - b) <= Math.max(T, b * 2.4e-7), out = new Map();
	for (const m of marks.filter((x) => x.sound).sort((a, b) => a.t - b.t)) { const k = nearest(m.t), t = close(k, m.t) ? k : close(last, m.t) ? last : m.t; out.set(m, last = t); }
	return marks.map((m) => out.has(m) ? { ...m, t: out.get(m) } : m);
}
/**
 * partsAt(t): where the parts are. o: from, to (seconds), fps, moved: the layers to write, keys and jumps (as pick() gives them), marks: [{ t, name, note, sound }] (sound: it is a sound that hits then).
 * rest(done): awaited now and then with how much is done (0 to 1), so the window goes on living; may throw to stop it.
 * Gives { times, poses: { layer: [{ p, r }] }, marks, worst: { place, turn }, added, length }, or null when it would take more than LIMITS.keys keyframes.
 */
export async function bake(partsAt, o, rest = async () => {}) {
	const used = JOINTS.map((j, i) => i).filter((i) => o.moved.includes(JOINTS[i].layer)), span = o.to - o.from, inside = (t) => t >= o.from - T && t <= o.to + T;
	// moments that belong together (the same time but for rounding) become the latest of them: from there on a jump has happened
	const marks = settled(o.marks.filter((m) => inside(m.t)), [o.from, o.to, ...used.flatMap((i) => (o.keys[JOINTS[i].layer] ?? []).filter(inside))]), wanted = [o.from, o.to, ...marks.map((m) => m.t), ...used.flatMap((i) => (o.keys[JOINTS[i].layer] ?? []).filter(inside))].sort((a, b) => a - b), own = [];
	for (const t of wanted) if (own.length && t - own.at(-1) < T) own[own.length - 1] = t; else own.push(t);
	if (own.length > LIMITS.keys) return null;
	if (span > 0) { own[0] = Math.max(own[0], o.from); own[own.length - 1] = Math.min(own.at(-1), o.to); }
	const near = (t) => { let a = 0, b = own.length - 1; while (a < b) { const m = a + b >> 1; if (own[m] < t - T) a = m + 1; else b = m; } return own[a]; };
	const leaps = used.map((i) => (o.jumps[JOINTS[i].layer] ?? []).filter((t) => t > o.from + T && t <= o.to + T).map(near)), before = [...new Set(leaps.flat())].map((t) => t - gap(t)).filter((t) => t > o.from);
	// the moments looked at: all of those, and whole frames with some between them
	const frames = span * o.fps, sub = frames <= 0 ? 1 : Math.min(Math.max(4, Math.ceil(240 / o.fps)), LIMITS.samples / frames), step = sub >= 1 ? 1 / (o.fps * Math.floor(sub)) : Math.ceil(1 / sub) / o.fps, every = sub >= 1 ? Math.floor(sub) : 1, grid = [];
	for (let n = Math.ceil((o.from - T) / step); n * step < o.to - T; n++) grid.push([n % every ? n * step : n / every * (step * every), n % every === 0]);
	const all = [...own.map((t) => [t, false, true]), ...before.map((t) => [t, false, true]), ...grid].sort((a, b) => a[0] - b[0]), ts = [], whole = [];
	for (const [t, w, fixed] of all) { const n = ts.length - 1; if (n >= 0 && t - ts[n] < T) { if (fixed) ts[n] = t; whole[n] ||= w; } else { ts.push(t); whole.push(w); } }
	const index = (t) => { let a = 0, b = ts.length - 1; while (a < b) { const m = a + b >> 1; if (ts[m] < t - T) a = m + 1; else b = m; } return a; };
	const P = used.map(() => new Float64Array(ts.length * 7)), at = (u, n) => { const f = P[u], k = n * 7; return { p: [f[k], f[k + 1], f[k + 2]], q: [f[k + 3], f[k + 4], f[k + 5], f[k + 6]] }; };
	for (let n = 0; n < ts.length; n++) { const m = transforms(partsAt(ts[n])); used.forEach((i, u) => { P[u].set(m[i].p, n * 7); P[u].set(quat(m[i].r), n * 7 + 3); }); if (n % 64 === 63) await rest(.5 * n / ts.length); }

	const jumps = leaps.map((l) => new Set(l.map(index))), brief = new Set(); let looked = 0;
	const chosen = new Set(own.map(index)), mine = chosen.size, spots = own.map(index);
	for (let u = 0; u < used.length; u++) for (let s = 1; s < spots.length; s++) {
		const a = spots[s - 1]; let b = spots[s];
		if (jumps[u].has(b)) { const e = Math.max(a, index(ts[b] - gap(ts[b]))); for (let n = e; n < b; n++) brief.add(n); chosen.add(e); b = e; } // a jump: one more key just before it
		// halves until straight lines are close enough, at whole frames where there are any
		for (const todo = [[a, b]]; todo.length;) {
			const [x, y] = todo.pop(); if (y - x < 2) continue; if ((looked += y - x) > 4000) { looked = 0; await rest(.5 + .1 * (u + s / spots.length) / used.length); }
			const from = at(u, x), to = at(u, y), d = to.p.map((v, k) => v - from.p[k]), turns = ways(from.q, to.q); let worst = 1, where = -1;
			for (let n = x + 1; n < y; n++) { const k = (ts[n] - ts[x]) / (ts[y] - ts[x]), v = at(u, n), w = Math.max(place([from.p[0] + d[0] * k, from.p[1] + d[1] * k, from.p[2] + d[2] * k], v.p) / LIMITS.place, ...turns.map((f) => apart(f(k), v.q) / LIMITS.turn)); if (w > worst) { worst = w; where = n; } }
			if (where < 0) continue;
			for (let k = 0; k <= every; k++) { if (where - k > x && whole[where - k]) { where -= k; break; } if (where + k < y && whole[where + k]) { where += k; break; } }
			chosen.add(where); todo.push([x, where], [where, y]); if (chosen.size > LIMITS.keys) return null;
		}
	}
	const list = [...chosen].sort((a, b) => a - b), poses = {}; if (list.length > LIMITS.keys) return null;
	used.forEach((i, u) => { poses[JOINTS[i].layer] = list.map((n) => { const { p, q } = at(u, n); return { p, r: matrix(q) }; }); });

	// what is left over, in the world and part by part: looked at between all the moments above, put together the way Roblox does it (not in the last moment before a jump)
	const worst = { place: 0, turn: 0 }, still = { p: [0, 0, 0], r: matrix([1, 0, 0, 0]) }; let seen = -1, turns = [];
	for (let n = 1, l = 0; n < ts.length; n++) {
		if (n % 32 === 31) await rest(.6 + .4 * n / ts.length); while (list[l + 1] < n) l++; if (brief.has(n - 1)) continue;
		const x = list[l], y = list[l + 1]; if (x !== seen) { seen = x; turns = used.map((i, u) => ways(at(u, x).q, at(u, y).q)); } for (const f of [.25, .5, .75]) {
			const t = ts[n - 1] + (ts[n] - ts[n - 1]) * f, k = (t - ts[x]) / (ts[y] - ts[x]), real = partsAt(t); for (const way of [0, 1]) { const now = JOINTS.map(() => still);
			used.forEach((i, u) => { const a = at(u, x), b = at(u, y); now[i] = { p: a.p.map((v, j) => v + (b.p[j] - v) * k), r: matrix(turns[u][way](k)) }; });
			const got = assemble(now, real.HumanoidRootPart); for (const { part } of JOINTS) { worst.place = Math.max(worst.place, place(got[part].p, real[part].p)); worst.turn = Math.max(worst.turn, apart(quat(got[part].r), quat(real[part].r))); } }
		}
	}
	return { times: list.map((n) => ts[n] - o.from), poses, worst, length: span, added: list.length - mine, marks: marks.map((m) => ({ ...m, t: ts[index(near(m.t))] - o.from })) };
}

const num = (v) => { const n = Math.fround(v); return Math.abs(n) < 1e-9 ? "0" : String(Number(n.toPrecision(9))); };
/** XML has no way to write most control letters, and half of a pair is no letter. */
const text = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/[&<>"\r]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\r": "&#13;" })[c]);
const NAMES = ["R00", "R01", "R02", "R10", "R11", "R12", "R20", "R21", "R22"], REST = { p: [0, 0, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
/** The .rbxmx as pieces of text, in order. Every pose is Linear, a held one is two keys: a jump by an easing style shows the next pose too soon or in the middle, depending on its direction. b: what bake() gave; o: name, loop, priority (its number). A joint that isn't written has weight 0, or no pose at all. */
export function* write(b, o) { let head = "<roblox version=\"4\">\n"; for (const piece of sequence(b, o)) { yield head + piece; head = ""; } yield "</roblox>\n"; }
/** The KeyframeSequence by itself, with its markers, in pieces as well: one <Item> to put into a larger file. o.first: the number of its first referent ("RBX0"); it takes one for each Item, `itemsIn(b)` of them. */
export function* sequence(b, o) {
	let id = o.first ?? 0; const open = (cls, props) => `<Item class="${cls}" referent="RBX${id++}"><Properties>${props}</Properties>`, str = (n, v) => `<string name="${n}">${text(v)}</string>`;
	const pose = (name, p, inner = "") => { const { p: [x, y, z], r } = p ?? REST; return `${open("Pose", `${str("Name", name)}<CoordinateFrame name="CFrame"><X>${num(x)}</X><Y>${num(y)}</Y><Z>${num(z)}</Z>${NAMES.map((n, i) => `<${n}>${num(r[i])}</${n}>`).join("")}</CoordinateFrame><token name="EasingDirection">0</token><token name="EasingStyle">0</token><float name="Weight">${p ? 1 : 0}</float>`)}${inner}</Item>`; };
	yield `${open("KeyframeSequence", `${str("Name", o.name)}<bool name="Loop">${o.loop ? "true" : "false"}</bool><token name="Priority">${o.priority}</token>`)}\n`;
	for (let n = 0; n < b.times.length; n++) {
		const t = b.times[n], events = b.marks.filter((m) => m.t === t).map((m) => `${open("KeyframeMarker", `${str("Name", m.name)}${str("Value", m.note ?? "")}`)}</Item>`).join("");
		yield `${open("Keyframe", `${str("Name", "Keyframe")}<float name="Time">${num(t)}</float>`)}${events}${pose("HumanoidRootPart", null, pose("Torso", b.poses.Root?.[n], JOINTS.slice(1).filter((j) => b.poses[j.layer]).map((j) => pose(j.part, b.poses[j.layer][n])).join("")))}</Item>\n`;
	}
	yield "</Item>";
}
/** How many Items `sequence` writes. */
export const itemsIn = (b) => 1 + b.marks.length + b.times.length * (3 + JOINTS.slice(1).filter((j) => b.poses[j.layer]).length);
