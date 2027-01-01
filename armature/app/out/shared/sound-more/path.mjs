// How a point of the picture moves, for sounds that go by it (docs/180-whoosh.md): where it is a thousand times a second from the real easing, how fast that is, where its swings are and where feet come down.
// Pure, for both sides. What the bundles know about poses comes in as `rig`: { poseAt, poseToWorld, holds(weapon), sceneAt, anims(src), kinds }, `kinds` being their layerKinds.
// Lengths are studs, speeds studs a second, places samples of the timeline. A 2D project counts as SCREEN studs high.
import { RATE } from "../sound.mjs";
import { allBones, sizeAt } from "../kinds.mjs";
import { boxOf } from "../anchor-spots.mjs";
import { geometry } from "../curves2d.mjs";
import { BODY, NEAR } from "../checks.mjs";

/** Samples between two looks, and the longest that is looked at (samples). */
export const STEP = 48, MOST = 180 * RATE;
/** One stud in metres, as Roblox counts it, and how many studs high a 2D picture is taken to be. */
export const STUD = .28, SCREEN = 16;
/** How long the app's weapons are from the middle of the grip to the tip, and to the other end where that is long too: measured on the models the app draws. */
export const LONG = { sword: [4.84, 0], katana: [4.82, 0], greatsword: [6.75, 0], wand: [2.65, 0], staff: [3.38, -3.94], grimoire: [.6, 0] };
const LIMBS = [["Right Arm", "right hand", [0, 1, 0], [0, -1, 0]], ["Left Arm", "left hand", [0, 1, 0], [0, -1, 0]], ["Right Leg", "right foot", [0, 1, 0], [0, -1, 0]], ["Left Leg", "left foot", [0, 1, 0], [0, -1, 0]], ["Head", "head", [0, -.5, 0], [0, .6, 0]], ["Torso", "body", [0, -1, 0], [0, 1, 0]]];
const LEGS = ["Right Leg", "Left Leg"], [WIDTH, LEG, DEEP] = BODY["Right Leg"], SOLE = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => [x * WIDTH / 2, -LEG / 2, z * DEEP / 2]), upper = (s) => s[0].toUpperCase() + s.slice(1);
/** How far below its hip a stiff leg reaches: to an edge of its sole, when it leans a little. */
const REACH = Math.hypot(LEG, DEEP / 2);
/** The camera of an animation, which has none of its own: the one a player has in Roblox at the start, behind and a little above (as "game" in eyes.mjs). */
const DOWN = 15 * Math.PI / 180, GAME = { p: [0, 4.5 + 12.5 * Math.sin(DOWN), 12.5 * Math.cos(DOWN)], fov: 70 };
const WIDE = 16 / 9, rad = Math.PI / 180;

/** The points of a character: { id, text, part, weapon, base, tip }, `base` and `tip` in the part's own measure. */
function body(anim, id, text, layer) {
	const out = LIMBS.map(([part, name, base, tip]) => ({ id: id(part), text: text(name), layer, part, weapon: null, base, tip })), w = anim.weapon, long = w ? LONG[w] : null;
	if (long) { const at = (part, name, y) => out.push({ id: id(part), text: text(name), layer, part: "Weapon", weapon: w, base: [0, 0, 0], tip: [0, y, 0] }); at("Weapon", `tip of the ${w}`, long[0]); if (long[1]) at("Weapon end", `other end of the ${w}`, long[1]); }
	return out;
}
const far = (box, size = [1, 1, 1], from = [0, 0, 0]) => { let best = from, most = -1; for (let i = 0; i < 8; i++) { const c = [0, 1, 2].map((k) => box[i >> k & 1][k]), d = Math.hypot(...c.map((v, k) => (v - from[k]) * size[k])); if (d > most + 1e-9) { most = d; best = c; } } return best; };
/** Everything a sound can go by, in the order of the lists: characters with hands, feet and weapon, layers, bones of models, layers of a 2D project. */
export function pointsOf(doc, rig) {
	if (doc.stage) return doc.layers.map((l) => {
		const was = (p) => doc.statics[`${l.id}.anchor.${p}`] ?? doc.tracks[`${l.id}.anchor.${p}`]?.[0]?.v ?? 0, a = [was("x"), was("y"), 0]; let box = l.kind === "picture" ? [[-l.w / 2, -l.h / 2, 0], [l.w / 2, l.h / 2, 0]] : null;
		if (l.cels) for (const c of l.cels) for (const it of c.art) if (it.tool !== "eraser") { const b = geometry(it).box; box ??= [[b[0], b[1], 0], [b[2], b[3], 0]]; for (const k of [0, 1]) { box[0][k] = Math.min(box[0][k], b[k]); box[1][k] = Math.max(box[1][k], b[k + 2]); } }
		return { id: l.id, text: l.name, layer: l.id, part: null, weapon: null, base: a, tip: box ? far(box, undefined, a) : a };
	});
	if (!doc.layers) return body(doc, (p) => p, upper, null);
	return doc.layers.flatMap((l) => {
		if (l.kind === "precomp") { const anim = rig.anims(l.src); return anim ? body(anim, (p) => `${l.id}/${p}`, (t) => `${l.name}: ${t}`, l.id) : []; }
		if (l.kind === "camera") return []; const box = boxOf(l), own = { id: l.id, text: l.name, layer: l.id, part: null, weapon: null, base: [0, 0, 0], tip: box ? far(box, sizeAt(doc, l, 0)) : [0, 0, 0] };
		return [own, ...l.kind === "model" ? l.bones.map((b, i) => ({ id: `${l.id}/b${i}`, text: `${l.name}: ${b.name}`, layer: l.id, part: i, weapon: null, base: [0, 0, 0], tip: [0, 0, 0] })) : []];
	});
}

const put = (c, v, to, at) => { const r = c.r; to[at] = c.p[0] + r[0] * v[0] + r[1] * v[1] + r[2] * v[2]; to[at + 1] = c.p[1] + r[3] * v[0] + r[4] * v[1] + r[5] * v[2]; to[at + 2] = c.p[2] + r[6] * v[0] + r[7] * v[1] + r[8] * v[2]; };
/** What gives the place of each part at a time: t -> (point) -> { p, r } or null, and the camera. */
function looker(doc, rig, points) {
	if (!doc.layers) { const holds = doc.weapon ? rig.holds(doc.weapon) : undefined; return (t) => { const w = rig.poseToWorld(rig.poseAt(doc, t), holds); return { of: (p) => w[p.part] ?? null, eye: null }; }; }
	const bones = [...new Set(points.filter((p) => typeof p.part === "number").map((p) => p.layer))].map((id) => doc.layers.find((l) => l.id === id)), sized = new Map(doc.stage ? [] : doc.layers.filter((l) => boxOf(l)).map((l) => [l.id, l]));
	return (t) => {
		const f = rig.sceneAt(doc, rig.anims, t, rig.holds), b = new Map(bones.map((l) => [l.id, allBones(doc, l, f)])), cam = f.camera;
		const of = (p) => { if (typeof p.part === "number") return b.get(p.layer)?.[p.part] ?? null; if (p.part) return f.precomps[p.layer]?.parts?.[p.part] ?? null; const at = f.nulls[p.layer]; if (!at || !sized.has(p.layer)) return at ?? null; const s = sizeAt(doc, sized.get(p.layer), t); return { p: at.p, r: at.r.map((v, i) => v * s[i % 3]) }; };
		return { of, eye: cam && { p: cam.cf.p, r: cam.cf.r, fov: cam.fov } };
	};
}
/**
 * Looks at the points from one place of the timeline to another. A generator, so a window can stop between two steps: it gives how much is done (0 to 1) and ends with the trace
 * { from, step, n, points: Map(id -> { base, tip, side, near, there }) }. side: -1 and 1 are the edges of the picture; near: studs from the camera.
 */
export function* tracing(doc, rig, points, { from = 0, to = Math.round(doc.comp.length * RATE), step = STEP } = {}) {
	const end = Math.min(to, from + MOST), n = Math.max(2, Math.floor((end - from) / step) + 1), look = looker(doc, rig, points), last = doc.comp.length, flat = doc.stage ? SCREEN / doc.stage.height : 0, all = points.map((p) => ({ p, base: new Float64Array(3 * n), tip: new Float64Array(3 * n), side: new Float64Array(n), near: new Float64Array(n), there: true }));
	const half = Math.atan(Math.tan(GAME.fov / 2 * rad) * WIDE);
	for (let i = 0; i < n; i++) {
		const now = look(Math.min(last, Math.max(0, (from + i * step) / RATE))), { eye } = now, wide = eye ? Math.atan(Math.tan(eye.fov / 2 * rad) * WIDE) : half;
		for (const a of all) {
			const c = now.of(a.p), k = 3 * i; if (!c) { a.there = false; continue; } put(c, a.p.base, a.base, k); put(c, a.p.tip, a.tip, k);
			if (flat) { a.side[i] = (a.tip[k] - doc.stage.width / 2) / (doc.stage.width / 2); a.near[i] = SCREEN; for (const l of [a.base, a.tip]) { l[k] *= flat; l[k + 1] = SCREEN - l[k + 1] * flat; l[k + 2] = 0; } continue; }
			const e = eye ?? GAME, d = [a.tip[k] - e.p[0], a.tip[k + 1] - e.p[1], a.tip[k + 2] - e.p[2]], r = e.r, x = r ? r[0] * d[0] + r[3] * d[1] + r[6] * d[2] : d[0], z = r ? r[2] * d[0] + r[5] * d[1] + r[8] * d[2] : d[2];
			a.side[i] = Math.atan2(x, -z) / wide; a.near[i] = Math.hypot(...d);
		}
		if (i % 32 === 31) yield (i + 1) / n;
	}
	return { from, step, n, points: new Map(all.map(({ p, ...a }) => [p.id, a])) };
}
/** Runs a generator through to its end. */
export const through = (g) => { let r; do r = g.next(); while (!r.done); return r.value; };
export const trace = (doc, rig, points, o) => through(tracing(doc, rig, points, o));

/** A key that holds its value moves a part at once: that is a jump, not a movement. One step far longer than those beside it is taken as those are. */
function steps(l, n, rate) {
	const v = new Float64Array(3 * (n - 1)), d = new Float64Array(n - 1); for (let i = 0; i < n - 1; i++) { let s = 0; for (let k = 0; k < 3; k++) s += (v[3 * i + k] = (l[3 * i + 3 + k] - l[3 * i + k]) * rate) ** 2; d[i] = Math.sqrt(s); }
	for (let i = 0; i < n - 1; i++) { const a = i ? i - 1 : 1, b = i < n - 2 ? i + 1 : n - 3; if (n > 3 && d[i] > .02 * rate && d[i] > 6 * Math.max(d[a], d[b])) for (let k = 0; k < 3; k++) v[3 * i + k] = (v[3 * a + k] + v[3 * b + k]) / 2; } return v;
}
/** Evened out over `sigma` looks without moving anything to one side. */
export function smooth(l, sigma) {
	const r = Math.ceil(3 * sigma), w = Array.from({ length: r + 1 }, (_, i) => Math.exp(-i * i / 2 / sigma / sigma)), all = w.reduce((a, b) => a + 2 * b, -w[0]), n = l.length, out = new Float64Array(n), at = (i) => l[i < 0 ? 0 : i >= n ? n - 1 : i];
	for (let i = 0; i < n; i++) { let s = w[0] * l[i]; for (let k = 1; k <= r; k++) s += w[k] * (at(i - k) + at(i + k)); out[i] = s / all; } return out;
}
/**
 * How one point of a trace moves, at every look: speed (of `along`: 1 the tip, 0 the base, or a place between), accel, height, side, near, and aa, ab, bb, the products of the speeds of base and tip,
 * from which the speed of every place between comes (speedAt). Null when the point is not there.
 */
export function motionOf(t, id, along = 1) {
	const p = t.points.get(id); if (!p?.there) return null; const { n } = t, rate = RATE / t.step, a = steps(p.base, n, rate), b = steps(p.tip, n, rate), o = { from: t.from, step: t.step, n, side: p.side, near: p.near };
	for (const k of ["aa", "ab", "bb", "speed", "height", "accel"]) o[k] = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		const l = 3 * Math.max(0, i - 1), r = 3 * Math.min(n - 2, i); for (let k = 0; k < 3; k++) { const x = (a[l + k] + a[r + k]) / 2, y = (b[l + k] + b[r + k]) / 2; o.aa[i] += x * x; o.ab[i] += x * y; o.bb[i] += y * y; }
		o.speed[i] = speedAt(o, i, along); o.height[i] = p.base[3 * i + 1] + (p.tip[3 * i + 1] - p.base[3 * i + 1]) * along;
	}
	for (let i = 0; i < n; i++) { const l = Math.max(0, i - 1), r = Math.min(n - 1, i + 1); o.accel[i] = (o.speed[r] - o.speed[l]) * rate / (r - l); } return o;
}
export const speedAt = (m, i, along) => Math.sqrt(Math.max(0, (1 - along) ** 2 * m.aa[i] + 2 * along * (1 - along) * m.ab[i] + along * along * m.bb[i]));
/** A value of a motion at a sample of the timeline, between two looks in a straight line. */
export function valueAt(m, l, sample) { const u = Math.min(m.n - 1, Math.max(0, (sample - m.from) / m.step)), i = Math.min(m.n - 2, Math.floor(u)); return l[i] + (l[i + 1] - l[i]) * (u - i); }

/** What counts as a swing: at least this fast (studs a second) and this share of the fastest; between two of them it slows down to `apart` of the slower one; it reaches from and to `edge` of its speed. */
export const SWING = { least: 4, share: .2, apart: .6, edge: .12, sigma: 6, longest: 3 };
/** The swings of a motion: [{ start, peak, end, speed }], places in samples of the timeline, the fastest moment to less than a millisecond. */
export function swings(m, o = {}) {
	const { least, share, apart, edge, sigma, longest } = { ...SWING, ...o }, ms = RATE / 1000 / m.step, s = smooth(m.speed, sigma * ms), { n } = m; let top = 0; for (const v of s) if (v > top) top = v; const floor = Math.max(least, share * top), at = [];
	// peaks, each with the lowest place between it and the one before
	let low = 0, high = -1; for (let i = 0; i < n; i++) {
		if (high < 0) { if (s[i] < s[low]) low = i; if (s[i] >= floor && s[low] <= apart * s[i] || i === 0 && s[i] >= floor) { high = i; at.push({ low, high }); } continue; }
		const now = at.at(-1); if (s[i] > s[now.high]) now.high = high = i; else if (s[i] < apart * s[now.high]) { high = -1; low = i; }
	}
	return at.map(({ high: h }, k) => {
		const before = k ? at[k - 1].high : 0, after = at[k + 1]?.high ?? n - 1, line = edge * s[h], calm = (i) => s[i] <= line || m.speed[i] <= line, reach = longest * RATE / m.step; let a = h, b = h;
		for (let i = h, best = h; i >= before && h - i <= reach; i--) { if (s[i] < s[best]) best = i; a = best; if (calm(i)) { a = i; break; } } for (let i = h, best = h; i <= after && i - h <= reach; i++) { if (s[i] < s[best]) best = i; b = best; if (calm(i)) { b = i; break; } }
		// the fastest moment itself, from the speed as it is: the middle of where it is as good as fastest, since a turn at one speed has no single one
		let p = h; for (let i = Math.max(a, h - Math.ceil(4 * sigma * ms)); i <= Math.min(b, h + Math.ceil(4 * sigma * ms)); i++) if (m.speed[i] > m.speed[p]) p = i;
		const round = (share) => { const near = share * m.speed[p]; let l = p, r = p; while (l > a && m.speed[l - 1] >= near) l--; while (r < b && m.speed[r + 1] >= near) r++; return { near, l, r }; }, wide = round(.98), { near, l, r } = wide.r - wide.l > 60 * ms ? wide : round(.998); const edgeOf = (i, j) => m.speed[j] === m.speed[i] ? i : i + (j - i) * Math.min(1, Math.max(0, (m.speed[i] - near) / (m.speed[i] - m.speed[j])));
		const x = (edgeOf(l, Math.max(0, l - 1)) + edgeOf(r, Math.min(n - 1, r + 1))) / 2, place = (i) => Math.round(m.from + i * m.step); return { start: place(a), peak: place(x), end: place(b), speed: m.speed[p] };
	}).filter((w) => w.end > w.start);
}

/** Every foot of a character as points whose tip is a corner of the sole, for `contacts`. `who`: a layer of a scene, or null. */
export const feetOf = (doc, rig, who = null) => pointsOf(doc, rig).filter((p) => LEGS.includes(p.part) && (who === null || p.layer === who)).flatMap((p) => SOLE.map((tip, i) => ({ ...p, id: `${p.id}#${i}`, foot: p.id, tip })));
/**
 * Where feet come down: touching is `near` studs above the floor (the same as for the feet of sample_pose and check_movement), a step needs `lift` studs of way down and `slow` studs a second, a landing both feet in the air for `air` seconds
 * (running has less). A stride is one leg `stride` studs in front of its hip while the other is as far behind: a walk that only turns at the hips, as most R6 walks do, never lifts a foot, and each one is set down where it is furthest forward.
 */
export const STEPS = { near: NEAR, lift: .2, slow: 2, air: .18, together: .08, still: .08, stride: .4 };
/**
 * Footsteps and landings of a trace of `feetOf`: [{ at, foot, kind: "step" | "landing", speed }], speed being how fast it came down, or (`stride`: true) how fast it came forward. The floor is the lowest the feet of a character get around that time, so stairs
 * and a character above the ground work too.
 */
export function contacts(t, feet, o = {}) {
	const { near, lift, slow, air, together, still, stride } = { ...STEPS, ...o }, { n } = t, rate = RATE / t.step, who = new Map(), out = [];
	for (const f of feet) { const p = t.points.get(f.id); if (!p?.there) continue; const w = f.layer ?? "", all = who.get(w) ?? who.set(w, new Map()).get(w), h = all.get(f.foot) ?? all.set(f.foot, new Float64Array(n).fill(Infinity)).get(f.foot); for (let i = 0; i < n; i++) h[i] = Math.min(h[i], p.tip[3 * i + 1]); }
	for (const all of who.values()) {
		const low = new Float64Array(n).fill(Infinity); for (const h of all.values()) for (let i = 0; i < n; i++) low[i] = Math.min(low[i], h[i]); const floor = lowest(low, Math.round(1.5 * rate)), walk = strides(t, feet.filter((f) => all.has(f.foot)), all, floor, { near, stride }); let found = [];
		for (const [foot, h] of all) {
			let high = h[0]; for (let i = 1; i < n; i++) {
				if (h[i] > high) high = h[i]; if (high - h[i] < lift) continue; const rest = () => { const e = Math.min(n - 1, i + Math.round(still * rate)); for (let j = i; j <= e; j++) if (Math.abs(h[j] - h[i]) > .02) return false; return e - i >= still * rate * .9; };
				if (h[i] - floor[i] > near && !rest()) continue; let b = i; while (b < n - 1 && h[b + 1] < h[b] - 1e-6) b++; let a = i; while (a < b && h[a] > h[b] + .02) a++;
				let fast = 0; for (let j = Math.max(1, a - Math.round(.12 * rate)); j <= a; j++) fast = Math.max(fast, (h[j - 1] - h[j]) * rate); if (fast >= slow) found.push({ at: Math.round(t.from + a * t.step), i: a, foot, kind: "step", speed: fast }); high = h[b]; i = b;
			}
		}
		if (walk.length) { // legs as stiff as these come near the floor once more where they pass each other: that is no step. One that is really set down counts where it touches
			const before = (i) => Math.max(0, i - Math.round(.1 * rate)), passing = ({ i, foot }) => [...all.values()].every((h) => Math.abs(h[before(i)] - all.get(foot)[before(i)]) <= near) && walk.hips[before(i)] - floor[before(i)] <= REACH + near + lift;
			found = found.filter((f) => !passing(f)); found.push(...walk.filter((w) => !found.some((f) => Math.abs(f.i - w.i) <= .15 * rate && f.foot === w.foot)));
		}
		found.sort((a, b) => a.i - b.i); const gap = together * rate, up = (i) => { const e = i - Math.round(.03 * rate), s = e - Math.round(air * rate); if (s < 0) return false; for (let j = s; j <= e; j++) if (low[j] - floor[j] < near) return false; return true; };
		for (let k = 0; k < found.length; k++) { const f = found[k], g = found[k + 1]; if (!f.stride && up(f.i)) { f.kind = "landing"; if (g && g.i - f.i <= gap) { f.speed = Math.max(f.speed, g.speed); f.foot = "both"; k++; } } const { i, ...x } = f; out.push(x); }
	}
	return out.sort((a, b) => a.at - b.at);
}
/** The strides of one character: [{ at, i, foot, kind, speed, stride }], and `hips`, how high they are. `hs`: how high each foot is. */
function strides(t, feet, hs, floor, { near, stride }) {
	const { n } = t, rate = RATE / t.step, legs = [...hs.keys()].map((foot) => ({ foot, c: feet.filter((f) => f.foot === foot).map((f) => t.points.get(f.id)) })), out = [], hips = new Float64Array(n); if (legs.length !== 2) return out;
	for (const l of legs) { // how far each foot is in front of its hip; forwards is where the leg itself looks
		const [a, b] = l.c; l.s = new Float64Array(n); for (let i = 0; i < n; i++) { const k = 3 * i, x = b.tip[k] - a.tip[k], z = b.tip[k + 2] - a.tip[k + 2], w = Math.hypot(x, z) || 1, mid = (j) => l.c.reduce((v, c) => v + c.tip[k + j], 0) / 4 - a.base[k + j]; l.s[i] = (mid(0) * z - mid(2) * x) / w; hips[i] += a.base[k + 1] / 2; }
	}
	for (const [j, { foot, s }] of legs.entries()) {
		const other = legs[1 - j].s, same = Math.abs(s[0] - s[n - 1]) < .02 && Math.abs(other[0] - other[n - 1]) < .02; let low = s[0], top = -1;
		const add = (top) => {
			let i = top; while (i > 0 && s[i - 1] >= s[top] - .002) i--; if (s[i] < stride || other[i] > -stride || hips[i] - floor[i] > REACH + near) return; // the hip is higher than a leg reaches: in the air
			let fast = 0; for (let k = i; k > 0 && s[k - 1] <= s[k] + 1e-9; k--) fast = Math.max(fast, (s[k] - s[k - 1]) * rate); if (i >= n - 2) { if (!same) return; i = 0; } // the end of a loop is its beginning; at any other end nothing would be heard
			out.push({ at: Math.round(t.from + i * t.step), i, foot, kind: "step", speed: fast, stride: true });
		};
		for (let i = 1; i < n; i++) { if (top < 0) { if (s[i] < low) low = s[i]; if (s[i] - low >= 2 * stride) top = i; continue; } if (s[i] > s[top]) top = i; else if (s[top] - s[i] > .1) { add(top); low = s[i]; top = -1; } } if (top >= 0) add(top);
	}
	return Object.assign(out, { hips });
}
/** Why there are no steps, in words. */
export function whyNone(t, feet) {
	const way = (f) => { const p = t?.points.get(f.id); let a = Infinity, b = -Infinity; if (p?.there) for (let i = 0; i < t.n; i++) { a = Math.min(a, p.tip[3 * i + 1]); b = Math.max(b, p.tip[3 * i + 1]); } return b - a; };
	return `${!feet.length ? "there are no feet in it" : feet.some((f) => way(f) >= STEPS.lift) ? "a foot goes up or down, but none is set down on the ground and the legs make no stride" : "no foot is lifted and set down, and the legs make no stride"}`;
}
/** The lowest within `reach` looks to each side, for every look. */
function lowest(l, reach) {
	const n = l.length, out = new Float64Array(n), q = new Int32Array(n); let a = 0, b = 0, j = 0; for (let i = 0; i < n; i++) { for (; j < n && j <= i + reach; j++) { while (b > a && l[q[b - 1]] >= l[j]) b--; q[b++] = j; } while (q[a] < i - reach) a++; out[i] = l[q[a]]; } return out;
}

/** How fast everything gets, looked at 120 times a second: [{ ...point, speed }] in the order of the list. For a list that says what moves most; a generator as `tracing`. */
export function* surveying(doc, rig, points = pointsOf(doc, rig)) {
	const t = yield* tracing(doc, rig, points, { step: RATE / 120 }); return points.map((p) => { const m = motionOf(t, p.id); let speed = 0; if (m) for (const v of m.speed) speed = Math.max(speed, v); return { ...p, speed }; });
}
/** What the document's pictures depend on: two documents with the same of these move alike. Sounds and markers don't count. */
const STILL = new Set(["sound", "markers", "meta", "path"]);
export const sameMotion = (a, b) => a === b || [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => STILL.has(k) || a[k] === b[k]);
