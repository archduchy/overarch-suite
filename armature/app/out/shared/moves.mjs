// The animations inside a .glb, and turning one into keys. For both sides: the main process looks which loose objects move (withMovers), the
// window reads the movement and makes the keys (readMoves, keysOf). A file's numbers are untrusted here as well: all is checked before it is
// used. A damaged animation is refused by itself; the caller brings the model in without it. Nothing here touches the disk or the network.
import { LIMITS, KINDS, SIZES, Refused, broken, cleanName, joinGlb, list, mul, no, numbers, pickFrom, splitGlb, viewOf, whole } from "./glb.mjs";

export const MOST = { moves: 1000, channels: 200000, numbers: 30e6, seconds: 3600, samples: 12e6, keys: 150000 };
const PATHS = { translation: ["VEC3", 3], rotation: ["VEC4", 4], scale: ["VEC3", 3] };

/** Where an object stands by itself: t, q (x, y, z, w) and s. An object placed by a matrix can't be animated in glTF: null. */
function standing(n) {
	if (n.matrix !== undefined) return null;
	const q = numbers(n.rotation, 4, [0, 0, 0, 1], "an object's turn"), k = Math.hypot(...q) || 1;
	return { t: numbers(n.translation, 3, [0, 0, 0], "an object's place"), q: q.map((v) => v / k), s: numbers(n.scale, 3, [1, 1, 1], "an object's size") };
}

/** Every animation in the file: { name, length (seconds), nodes: Map(object -> { translation, rotation, scale }) }, each a list of times and values. */
export function readMoves({ json, bin }) {
	const all = list(json.animations, "its animations"), nodes = list(json.nodes, "its list of objects"), accessors = list(json.accessors, "its data list"), views = list(json.bufferViews, "its data list");
	if (all.length > MOST.moves) no(`This model has more than ${MOST.moves} animations, which is too many.`);
	const data = viewOf(bin), done = new Map(), inOrder = new Set(); let total = 0, channels = 0, used = 0;
	const values = (i, type, kinds, what) => {
		const a = pickFrom(accessors, i, what);
		if (a.type !== type || !kinds.includes(a.componentType)) broken(`the form of ${what} is not allowed`);
		if (done.has(i)) return done.get(i);
		if (a.sparse !== undefined || a.bufferView === undefined) broken(`there is no data for ${what}`);
		const v = pickFrom(views, a.bufferView, "data"), n = SIZES[type], [w, get, max] = KINDS[a.componentType], count = a.count, from = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), step = v.byteStride ?? n * w;
		if (v.buffer !== 0 || v.extensions?.EXT_meshopt_compression || v.extensions?.KHR_meshopt_compression) broken(`the data of ${what} can't be read`);
		if (!whole(count) || count < 1 || !whole(from) || !whole(a.byteOffset ?? 0) || !whole(v.byteOffset ?? 0) || !whole(v.byteLength) || !whole(step) || step < n * w) broken(`the length of ${what} is wrong`);
		if ((a.byteOffset ?? 0) + (count - 1) * step + n * w > v.byteLength || (v.byteOffset ?? 0) + v.byteLength > bin.length) broken(`the place of ${what} is outside its data`);
		total += count * n; if (total > MOST.numbers) no("The animations in this model hold more data than Armature takes.");
		const out = new Float32Array(count * n);
		for (let k = 0, o = 0; k < count; k++) for (let c = 0; c < n; c++) { const x = data[get](from + k * step + c * w, true); out[o++] = a.normalized === true && max ? Math.max(-1, x / max) : x; }
		for (const x of out) if (!(Math.abs(x) < 1e9)) broken(`there is something that is not a number in ${what}`);
		done.set(i, out); return out;
	};
	return all.map((a, i) => {
		const samplers = list(a.samplers, "its animations"), moved = new Map(); let first = Infinity, last = 0, shapes = false;
		for (const c of list(a.channels, "its animations")) {
			if (++channels > MOST.channels) no("The animations in this model have far too many parts.");
			const target = c.target ?? {}, path = target.path, node = target.node;
			if (path === "weights") { shapes = true; continue; }
			if (node === undefined || !Object.hasOwn(PATHS, path)) continue;
			pickFrom(nodes, node, "an object");
			const s = pickFrom(samplers, c.sampler, "an animation's data"), [type, n] = PATHS[path], how = s.interpolation ?? "LINEAR";
			if (!["LINEAR", "STEP", "CUBICSPLINE"].includes(how)) broken("an animation moves in an unknown way");
			const times = values(s.input, "SCALAR", [5126], "an animation's times"), v = values(s.output, type, path === "rotation" ? [5120, 5121, 5122, 5123, 5126] : [5126], "an animation's values");
			if (v.length !== times.length * n * (how === "CUBICSPLINE" ? 3 : 1)) broken("an animation's times and values don't match");
			used += v.length; if (used > MOST.numbers) no("The animations in this model hold more data than Armature takes."); // many channels may share one list
			if (!inOrder.has(times)) for (let k = 0; k < times.length; k++) if (times[k] < 0 || k > 0 && times[k] < times[k - 1]) broken("an animation's times are out of order");
			inOrder.add(times); first = Math.min(first, times[0]); last = Math.max(last, times[times.length - 1]);
			if (!moved.has(node)) moved.set(node, {});
			moved.get(node)[path] = { times, v, n, how };
		}
		return { name: cleanName(a.name, `Animation ${i + 1}`), start: first === Infinity ? 0 : first, length: first === Infinity ? 0 : last - first, nodes: moved, shapes };
	});
}

/** A channel's value at a time, into `out`. `at` remembers the place in the list: times are asked for in order. */
function valueAt(c, t, at, out) {
	const { times, v, n, how } = c, last = times.length - 1; let i = at.i;
	if (i > last || times[i] > t) i = 0;
	while (i < last && times[i + 1] <= t) i++;
	at.i = i;
	const cubic = how === "CUBICSPLINE", w = cubic ? 3 * n : n, mid = cubic ? n : 0, a = i * w + mid;
	const gap = i < last ? times[i + 1] - times[i] : 0, u = gap > 0 ? Math.min(1, Math.max(0, (t - times[i]) / gap)) : 0;
	if (u === 0 || how === "STEP") { for (let k = 0; k < n; k++) out[k] = v[a + k]; } else if (cubic) {
		const u2 = u * u, u3 = u2 * u, b = a + w;
		for (let k = 0; k < n; k++) out[k] = (2 * u3 - 3 * u2 + 1) * v[a + k] + gap * (u3 - 2 * u2 + u) * v[a + n + k] + (3 * u2 - 2 * u3) * v[b + k] + gap * (u3 - u2) * v[b - n + k];
	} else if (n === 4) {
		const b = a + w; let d = 0; for (let k = 0; k < 4; k++) d += v[a + k] * v[b + k];
		const s = d < 0 ? -1 : 1; d = Math.min(1, Math.abs(d)); const h = Math.acos(d), far = h > 1e-4, x = far ? Math.sin((1 - u) * h) / Math.sin(h) : 1 - u, y = (far ? Math.sin(u * h) / Math.sin(h) : u) * s;
		for (let k = 0; k < 4; k++) out[k] = x * v[a + k] + y * v[b + k];
	} else { const b = a + w; for (let k = 0; k < n; k++) out[k] = v[a + k] + (v[b + k] - v[a + k]) * u; }
	if (n === 4) { const k = Math.hypot(out[0], out[1], out[2], out[3]); if (k > 1e-9) for (let j = 0; j < 4; j++) out[j] /= k; else { out[0] = out[1] = out[2] = 0; out[3] = 1; } }
	return out;
}

/** Whether a channel ever leaves the place the object has by itself. */
function leaves(c, own, slack) {
	const w = c.how === "CUBICSPLINE" ? 3 * c.n : c.n, o = c.how === "CUBICSPLINE" ? c.n : 0;
	for (let i = 0; i < c.times.length; i++) {
		if (c.n === 4) { let d = 0, k = 0; for (let j = 0; j < 4; j++) { const x = c.v[i * w + o + j]; d += x * own[j]; k += x * x; } if (Math.abs(d) < (1 - slack) * Math.sqrt(k)) return true; } else for (let j = 0; j < c.n; j++) if (Math.abs(c.v[i * w + o + j] - own[j]) > slack * Math.max(1, Math.abs(own[j]))) return true;
	}
	return false;
}
const TURNED = 1e-8, SHIFTED = 1e-6, GROWN = 1e-3;
const travels = (m, own) => (m.rotation && leaves(m.rotation, own.q, TURNED)) || (m.translation && leaves(m.translation, own.t, SHIFTED));

/**
* The .glb with a note of which loose objects (no bones) its animations move, so that they get a row each: readModel takes them for bones.
* What such an object is made of moves to an object of its own below it, together with its size, because a row has a turn and a place but no
* size. Comes back as it is when nothing like that moves, or when its animations can't be read.
*/
export function withMovers(bytes) {
	const file = splitGlb(bytes), { json, bin } = file;
	if (!Array.isArray(json.animations) || json.animations.length === 0 || Array.isArray(json.extras?.armatureMovers)) return bytes;
	let moves; try { moves = readMoves(file); } catch (e) { if (e instanceof Refused) return bytes; throw e; }
	const nodes = json.nodes ?? [], skins = Array.isArray(json.skins) ? json.skins : [], joint = new Set(), parent = new Map(), holds = new Set();
	nodes.forEach((n, i) => { for (const c of Array.isArray(n.children) ? n.children : []) parent.set(c, i); });
	const up = (i) => { for (let n = 0; i !== undefined && !holds.has(i) && n <= nodes.length; n++) { holds.add(i); i = parent.get(i); } };
	nodes.forEach((n, i) => { if (n.mesh === undefined) return; if (n.skin === undefined) { up(i); return; } for (const j of Array.isArray(skins[n.skin]?.joints) ? skins[n.skin].joints : []) { joint.add(j); up(j); } });
	const movers = new Set();
	for (const m of moves) for (const [i, c] of m.nodes) if (!joint.has(i) && holds.has(i) && !movers.has(i)) { const own = standing(nodes[i]); if (own && travels(c, own)) movers.add(i); }
	if (movers.size === 0 || movers.size + joint.size > LIMITS.bones) return bytes;
	const out = nodes.slice();
	for (const i of movers) {
		const { mesh, skin, weights, scale, children, ...rest } = nodes[i], below = { name: nodes[i].name, mesh, skin, weights, scale, children };
		out.push(below); out[i] = { ...rest, children: [out.length - 1] };
	}
	return joinGlb({ ...json, nodes: out, extras: { ...(typeof json.extras === "object" && !Array.isArray(json.extras) ? json.extras : {}), armatureMovers: [...movers].sort((a, b) => a - b) } }, [{ bytes: bin, at: 0 }], bin.length);
}

/** Which animations move something that has a row, with what of each can't come along. */
export function usable(json, moves, bones) {
	const rows = new Set(bones.map((b) => b.node)), nodes = json.nodes;
	return moves.map((m, i) => {
		let any = false, sizes = false, others = false;
		for (const [n, c] of m.nodes) { const own = standing(nodes[n]); if (!own) { others = true; continue; } if (!rows.has(n)) continue; any ||= !!travels(c, own); sizes ||= !!c.scale && leaves(c.scale, own.s, GROWN); }
		return { move: m, i, any, sizes, others };
	}).filter((u) => u.any);
}

const conj = (q) => [-q[0], -q[1], -q[2], q[3]];
const times = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const turned = (q, v) => { const [x, y, z, w] = q, a = 2 * (y * v[2] - z * v[1]), b = 2 * (z * v[0] - x * v[2]), c = 2 * (x * v[1] - y * v[0]); return [v[0] + w * a + y * c - z * b, v[1] + w * b + z * a - x * c, v[2] + w * c + x * b - y * a]; };

const RAD = Math.PI / 180, spin = (k, a) => { const q = [0, 0, 0, Math.cos(a * RAD / 2)]; q[k] = Math.sin(a * RAD / 2); return q; };
/**
* The turn (x, y, z, w) as degrees close to `near`. Where the middle one is near 90 the outer two turn about the same line, and the smallest noise throws
* them about: there the last one stays where it was, as long as the turn is the same.
*/
function calm(q, near, anglesNear) {
	const e = anglesNear([q[3], q[0], q[1], q[2]], near), side = Math.sin(e[1] * RAD);
	if (Math.abs(side) < .9998) return e;
	const x = e[0] + Math.sign(side) * (e[2] - near[2]), o = [x + 360 * Math.round((near[0] - x) / 360), e[1], near[2]], r = times(times(spin(0, o[0]), spin(1, o[1])), spin(2, o[2]));
	return Math.abs(r[0] * q[0] + r[1] * q[1] + r[2] * q[2] + r[3] * q[3]) > 1 - 3e-8 ? o : e; // within .03 degrees
}

/** The curve between two keys at a frame: what the app's bezier with a third of influence on both sides is. */
const between = (a, b, sa, sb, d, u) => { const v = 1 - u; return v * v * v * a + 3 * v * v * u * (a + sa * d / 3) + 3 * v * u * u * (b - sb * d / 3) + u * u * u * b; };
const STEP = 30, INFLUENCE = 33.33, tidy = (x) => x + 0;
/** One row's numbers, frame by frame, as as few keys as stay within `tol` at every frame; a plain number when it does not move. The way the app's own import does it (core/reduce.ts), one stretch after the other. */
export function keysFrom(s, fps, tol) {
	const n = s.length, first = s[0]; let still = true;
	for (let i = 1; i < n && still; i++) still = Math.abs(s[i] - first) <= tol;
	if (still) return tidy(first);
	const hold = new Set(), after = new Set(), diff = (i) => s[i + 1] - s[i];
	for (let i = 0; i < n - 1; i++) if (Math.abs(diff(i)) > STEP * tol && (i === 0 || Math.abs(diff(i - 1)) <= tol) && (i === n - 2 || Math.abs(diff(i + 1)) <= tol)) { hold.add(i); after.add(i + 1); }
	const speed = (i) => hold.has(i) ? i > 0 ? diff(i - 1) * fps : 0 : after.has(i) ? i < n - 1 ? diff(i) * fps : 0 : i === 0 ? diff(0) * fps : i === n - 1 ? diff(n - 2) * fps : (s[i + 1] - s[i - 1]) * fps / 2;
	const at = new Set([0, n - 1, ...hold, ...after]), start = [...at].sort((a, b) => a - b), open = start.slice(1).map((b, i) => [start[i], b]); let work = 60 * n;
	while (open.length) {
		const [a, b] = open.pop(); if (b - a < 2) continue;
		const d = (b - a) / fps, sa = speed(a), sb = speed(b), held = hold.has(a); let worst = tol, where = -1;
		for (let f = a + 1; f < b; f++) { const e = Math.abs((held ? s[a] : between(s[a], s[b], sa, sb, d, (f - a) / (b - a))) - s[f]); if (e > worst) { worst = e; where = f; } }
		// numbers that never settle would be cut at their edge again and again: after a while they are halved instead
		if ((work -= b - a) < 0 && where > 0) where = (a + b) >> 1;
		if (where > 0) { at.add(where); open.push([a, where], [where, b]); }
	}
	return [...at].sort((a, b) => a - b).map((i) => { const ease = () => ({ speed: tidy(speed(i)), influence: INFLUENCE }); return { t: i / fps, v: tidy(s[i]), inInterp: "bezier", outInterp: hold.has(i) ? "hold" : "bezier", inEase: ease(), outEase: ease(), continuous: true }; });
}

/** Whether a channel was written frame by frame (as Blender does): what lies between two of its values is then a curve that was cut into pieces, not a straight line somebody wanted. */
function baked(c) {
	const { times: t } = c, n = t.length; if (c.how !== "LINEAR" || n < 4) return false;
	const gap = (t[n - 1] - t[0]) / (n - 1); if (!(gap > 1e-4 && gap < .1)) return false;
	for (let i = 1; i < n; i++) if (Math.abs(t[i] - t[0] - i * gap) > gap * .05) return false;
	return true;
}
/** Before the first value and after the last one there is none: the curve goes on there as it came. */
const beyond = (a, b, c, d, first, last) => [first ? last ? 2 * b - c : 3 * b - 3 * c + d : a, last ? first ? 2 * c - b : 3 * c - 3 * b + a : d];
/** The value at u between b and c, on a smooth curve through a, b, c and d; a jump stays a jump. */
function through(a, b, c, d, u, first, last) {
	const jump = Math.abs(c - b); if (u <= 1e-3) return b; if (u >= 1 - 1e-3) return c;
	if (jump > 1e-9 && jump > 8 * Math.max(Math.abs(b - a), Math.abs(d - c))) return b;
	[a, d] = beyond(a, b, c, d, first, last);
	return b + .5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
}
/** The same for turns, blended as turns: three angles by themselves would drift from it in between. */
function turnThrough(a, b, c, d, u, out) {
	const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3], angle = (p, q) => Math.acos(Math.min(1, Math.abs(dot(p, q)))), jump = angle(b, c);
	const at = u <= 1e-3 || jump > 1e-4 && jump > 8 * Math.max(angle(a, b), angle(c, d)) && u < 1 - 1e-3 ? b : u >= 1 - 1e-3 ? c : null;
	if (at) { for (let k = 0; k < 4; k++) out[k] = at[k]; return out; }
	const sa = dot(a, b) < 0 ? -1 : 1, sc = dot(b, c) < 0 ? -1 : 1, sd = dot(c, d) < 0 ? -sc : sc;
	for (let k = 0; k < 4; k++) { const q = b[k], r = sc * c[k], [p, s] = beyond(sa * a[k], q, r, sd * d[k], a === b, d === c); out[k] = q + .5 * u * (r - p + u * (2 * p - 5 * q + 4 * r - s + u * (3 * (q - r) + s - p))); }
	const l = Math.hypot(...out) || 1; for (let k = 0; k < 4; k++) out[k] /= l; return out;
}
/** A channel as three rows of numbers, one for each frame of the scene. `each(value)` gives the three; it is called in the order of time. */
function framesOf(c, frames, fps, start, end, each) {
	const rows = [0, 1, 2].map(() => new Float64Array(frames)), raw = c.n === 4 ? [0, 0, 0, 1] : [0, 0, 0], at = { i: 0 };
	if (!baked(c)) { for (let f = 0; f < frames; f++) { const r = each(valueAt(c, Math.min(end, start + f / fps + 1e-6), at, raw)); for (let k = 0; k < 3; k++) rows[k][f] = r[k]; } return rows; }
	const n = c.times.length, place = (f) => { const x = Math.min(n - 1, Math.max(0, (start + f / fps - c.times[0]) / gap)), i = Math.min(n - 2, Math.floor(x + 1e-3)); return [i, Math.max(0, x - i)]; };
	const gap = (c.times[n - 1] - c.times[0]) / (n - 1);
	if (c.n === 4) {
		const q = (i) => { const o = 4 * Math.min(n - 1, Math.max(0, i)), l = Math.hypot(c.v[o], c.v[o + 1], c.v[o + 2], c.v[o + 3]) || 1; return [c.v[o] / l, c.v[o + 1] / l, c.v[o + 2] / l, c.v[o + 3] / l]; };
		for (let f = 0; f < frames; f++) { const [i, u] = place(f), b = q(i), c1 = q(i + 1), r = each(turnThrough(i > 0 ? q(i - 1) : b, b, c1, i < n - 2 ? q(i + 2) : c1, u, raw)); for (let k = 0; k < 3; k++) rows[k][f] = r[k]; }
		return rows;
	}
	const own = [0, 1, 2].map(() => new Float64Array(n));
	for (let i = 0; i < n; i++) { for (let k = 0; k < c.n; k++) raw[k] = c.v[i * c.n + k]; const r = each(raw); for (let k = 0; k < 3; k++) own[k][i] = r[k]; }
	for (let f = 0; f < frames; f++) {
		const [i, u] = place(f);
		for (let k = 0; k < 3; k++) { const v = own[k]; rows[k][f] = through(v[Math.max(0, i - 1)], v[i], v[i + 1], v[Math.min(n - 1, i + 2)], u, i === 0, i === n - 2); }
	}
	return rows;
}

const TURN_TOL = .1, PLACE_TOL = 5e-4, AXES = ["x", "y", "z"], breath = () => new Promise((r) => setTimeout(r));
/**
* One animation as keys for the rows of a model: { length, count, rows: [{ bone, prop, axis, keys | value }] }. `anglesNear` is the bundle's
* (a turn as x, y, z degrees, close to the ones before). Refuses one that is too long. `check` is asked now and then and may throw.
*/
export async function keysOf(json, model, move, fps, anglesNear, check = () => {}) {
	const frames = Math.max(1, Math.ceil(move.length * fps - 1e-3)) + 1, rows = new Map(model.bones.map((b, i) => [b.node, i]));
	const mine = [...move.nodes].filter(([n]) => rows.has(n)).map(([n, c]) => ({ c, bone: rows.get(n), own: standing(json.nodes[n]) })).filter((r) => r.own && travels(r.c, r.own)).sort((a, b) => a.bone - b.bone);
	if (move.length > MOST.seconds || frames * mine.length > MOST.samples) no("it is too long");
	const world = []; model.bones.forEach((b, i) => world.push(b.parent < 0 ? model.rest[i] : mul(world[b.parent], model.rest[i])));
	const size = Math.max(...model.max.map((v, i) => v - model.min[i])) || 1, end = move.start + move.length;
	for (let loose = 1; ; loose *= 2) {
		const out = []; let count = 0;
		for (const { c, bone, own } of mine) {
			await breath(); check();
			const m = world[bone], unit = Math.cbrt(Math.abs(m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]))) || 1;
			const back = conj(own.q), sign = own.s.map((v) => v < 0 ? -1 : 1), flip = sign[0] * sign[1] * sign[2], per = own.s.map((v) => Math.abs(v) < 1e-9 ? 1 : v), still = [[0], [0], [0]]; let near = [0, 0, 0];
			const turn = c.rotation ? framesOf(c.rotation, frames, fps, move.start, end, (q) => { const d = times(back, q); return near = calm([flip * sign[0] * d[0], flip * sign[1] * d[1], flip * sign[2] * d[2], d[3]], near, anglesNear); }) : still;
			const place = c.translation ? framesOf(c.translation, frames, fps, move.start, end, (p) => turned(back, [p[0] - own.t[0], p[1] - own.t[1], p[2] - own.t[2]]).map((v, k) => v / per[k])) : still;
			for (const [prop, s, tol] of [["rotation", turn, TURN_TOL], ["position", place, PLACE_TOL * size / unit]]) AXES.forEach((axis, k) => {
				const r = keysFrom(s[k], fps, tol * loose);
				if (typeof r !== "number") { out.push({ bone, prop, axis, keys: r }); count += r.length; } else if (Math.abs(r) > tol / 100) out.push({ bone, prop, axis, value: r });
			});
		}
		if (count <= MOST.keys || loose > 16) { if (count > MOST.keys * 2) no("it is too long"); return { length: (frames - 1) / fps, still: count === 0, count, rows: out }; }
	}
}
