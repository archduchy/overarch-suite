// A Roblox animation (what shared/roblox-read.mjs `checked` gives) as an animation of Armature, with the keys its maker set. Pure but for `rest`.
// Every key of a part becomes a key on that part's layer at the same time. The way between two keys is kept as what it was: held, straight, or a curve; where Armature's curve would leave Roblox's way by more than a little, keys are
// added. An animation with a key at nearly every frame (baked, recorded, or written by Armature) keeps its motion instead, with as few keys as that takes.
import { JOINTS } from "./roblox.mjs";
import { player } from "./roblox-read.mjs";
const RATES = [60, 24, 25, 48, 50, 100, 120], ON = 6e-4, INFLUENCE = 33.33, BOUND = { deg: .5, studs: .01 }, AXES = ["pitch", "yaw", "roll"], SLIDES = ["forward", "up", "out"];
/** Linear keys closer together than this on average (seconds), or any closer than the second, count as baked. */
const BAKED = { straight: .1, any: .0417, least: 9 };
/** The most keys an animation may get here: a key is about 350 letters in a file, and Armature opens and saves files of at most 50 MB. */
export const MOST = 140000;
const onFrame = (t, fps) => Math.abs(t * fps - Math.round(t * fps)) < ON * fps;
/** The frame rate most keys lie on: 60 if it does, as new animations have it. */
export const rateOf = (a) => RATES.find((fps) => a.times.every((t) => onFrame(t, fps))) ?? 60;

/** One part's own key times, when it jumps (with the moments just before and after), and whether it is baked. */
function keysOf(track) {
	const keys = [], jumps = []; let straight = true;
	if (Array.isArray(track)) track.forEach((k, i) => {
		const next = track[i + 1]; if (k.style !== 0) straight = false; if (next && next.t - k.t < 1e-3) { jumps.push({ t: next.t, before: k.t, after: next.t }); return; } keys.push(k.t);
		if (next && k.style === 1) { const t = k.way === 1 ? next.t : k.way === 0 ? k.t : (k.t + next.t) / 2; jumps.push({ t, before: t - 1e-6, after: t + 1e-6 }); }
	}); else {
		const lists = [...track.p ?? [], ...track.e ?? [], ...track.q ? [track.q] : []]; for (const l of lists) l.forEach((k, i) => { const next = l[i + 1]; if (k.mode !== 1) straight = false; keys.push(k.t); if (next && k.mode === 0) jumps.push({ t: next.t, before: next.t - 1e-6, after: next.t }); });
	}
	const own = [...new Set(keys)].sort((a, b) => a - b), gap = own.length > 1 ? (own.at(-1) - own[0]) / (own.length - 1) : Infinity; return { keys: own, jumps, baked: own.length >= BAKED.least && gap < (straight ? BAKED.straight : BAKED.any) };
}
const CHANNELS = (layer) => layer === "Root" ? [...AXES.map((x, i) => ({ id: `Root.rotation.${x}`, of: (p) => p.joints.Root.angles[i], turn: true })), ...["Lift", "Forward", "Side"].map((x) => ({ id: `Body.${x}`, of: (p) => p.body[x] }))] : [...AXES.map((x, i) => ({ id: `${layer}.rotation.${x}`, of: (p) => p.joints[layer].angles[i], turn: true })), ...SLIDES.map((x, i) => ({ id: `${layer}.slide.${x}`, of: (p) => p.joints[layer].slide[i] }))];
const hermite = (v, w, a, b, d, k) => { const s = k * k, c = s * k; return (2 * c - 3 * s + 1) * v + (c - 2 * s + k) * d * a + (3 * s - 2 * c) * w + (c - s) * d * b; };

/**
 * a: the animation. o: { fps (or none: its own), base: an animation of Armature's with the right name, maker and weapon, whose tracks and statics of the six joints are replaced, kit: { poseFromWorld, restPose, poseAt, poseToWorld } }.
 * rest(): awaited now and then. Gives { doc, report: { frames, keys, kept, added, baked, worstDeg, worstStuds, worstAt, worstStudsAt, warnings } }: kept: how many of its key times stand where they were; baked: the parts whose keys Armature set anew.
 */
export async function docOf(a, o, rest = async () => {}) {
	const { kit } = o, fps = o.fps ?? rateOf(a), at = player(a), snap = (t) => onFrame(t, fps) ? Math.round(t * fps) / fps : t, length = Math.max(1, Math.ceil(a.length * fps - ON * fps)) / fps, parts = JOINTS.filter((j) => a.parts[j.part]).map((j) => ({ ...j, ...keysOf(a.parts[j.part]) }));
	// the moments looked at: twice a frame, all keys, and both sides of every jump. t: where it stands here, from: when that is in the animation
	const moments = [], fine = fps * 2, step = 1 / fine; for (let n = 0; n <= Math.round(length * fine); n++) moments.push({ t: n / fine, from: Math.min(a.length, n / fine), whole: n % 2 === 0 });
	for (const p of parts) { for (const t of p.keys) moments.push({ t: Math.min(length, snap(t)), from: t, key: true }); for (const j of p.jumps) moments.push({ t: snap(j.t), from: Math.max(0, j.before), side: -1, key: true }, { t: snap(j.t), from: Math.min(a.length, j.after), side: 1, key: true }); }
	moments.sort((x, y) => x.t - y.t || (x.side ?? 0) - (y.side ?? 0)); const list = [];
	for (const m of moments) { const last = list.at(-1); if (last && m.t - last.t < 1e-6) { if (m.side && !last.side) { const w = last.whole || m.whole; list[list.length - 1] = { ...m, whole: w }; continue; } if (m.side === 1 && last.side === -1) { list.push({ ...m, t: last.t, whole: last.whole }); continue; } last.whole ||= m.whole; if (m.key && !last.key && !last.side) { last.from = m.from; last.key = true; } continue; } list.push(m); }
	let poses = []; { let near = kit.restPose(); for (const m of list) { near = kit.poseFromWorld(at(m.from), { near }); poses.push(near); if (poses.length % 500 === 0) await rest(); } }
	const first = (t) => { let x = 0, y = list.length - 1; while (x < y) { const m = x + y >> 1; if (list[m].t < t - 1e-7) x = m + 1; else y = m; } return x; }, last = (i) => list[i + 1] && list[i + 1].t - list[i].t < 1e-7 ? i + 1 : i;

	/** Whether a channel jumps from y to z, both at the same time here: by more than it would have moved in the time that is between them in the animation. */
	const leapt = (v, y, z, tol) => { if (z === y) return false; const gone = list[z].from - list[y].from, was = list[y].from - (list[y - 1]?.from ?? NaN), moving = was > 1e-9 ? (v[y] - v[y - 1]) / was * gone : 0; return Math.abs(v[z] - v[y] - moving) > tol / 4; };
	/** One channel's keys between its maker's: `marks` are indexes into the list (the first of two at a jump). */
	const trackOf = async (v, marks, tol, leaps) => {
		let since = performance.now(); const keys = [], put = (i, t = list[i].t) => { const k = { t, v: v[i] + 0, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: INFLUENCE }, outEase: { speed: 0, influence: INFLUENCE }, continuous: true }; if (++count > MOST) throw new Error(`it would take more than ${MOST.toLocaleString("en-US")} keys, and a file of Armature's can't hold that many`); keys.push(k); return k; };
		const slope = (i) => (v[i + 1] - v[i - 1]) / (list[i + 1].t - list[i - 1].t), still = (x, y) => { for (let i = x + 1; i <= y; i++) if (Math.abs(v[i] - v[x]) > tol / 20) return false; return true; };
		/** The best curve from x to y; a slope that is given stays. */
		const curve = (x, y, sx, sy) => {
			const d = list[y].t - list[x].t; let aa = 0, ab = 0, bb = 0, ra = 0, rb = 0; for (let i = x + 1; i < y; i++) { const k = (list[i].t - list[x].t) / d, e = v[i] - hermite(v[x], v[y], sx ?? 0, sy ?? 0, d, k), p = sx === null ? (k * k * k - 2 * k * k + k) * d : 0, q = sy === null ? (k * k * k - k * k) * d : 0; aa += p * p; ab += p * q; bb += q * q; ra += p * e; rb += q * e; }
			if (sx === null && sy === null) { const det = aa * bb - ab * ab; if (det > 1e-12 * aa * bb && det > 0) { sx = (ra * bb - rb * ab) / det; sy = (rb * aa - ra * ab) / det; } } else if (sx === null && aa > 0) sx = ra / aa; else if (sy === null && bb > 0) sy = rb / bb; return [sx ?? (v[y] - v[x]) / d, sy ?? (v[y] - v[x]) / d];
		};
		const way = (x, y, from, sx, sy) => {
			const d = list[y].t - list[x].t, off = (f) => { let w = 0, where = -1; for (let i = x + 1; i < y; i++) { const e = Math.abs(v[i] - f((list[i].t - list[x].t) / d)); if (e > w) { w = e; where = i; } } return [w, where]; };
			if (sx === null && sy === null && off((k) => v[x] + (v[y] - v[x]) * k)[0] <= tol / 4) return { straight: true }; const [s, e] = curve(x, y, sx, sy), [w, where] = off((k) => hermite(v[x], v[y], s, e, d, k)); if (w <= tol || where < 0) { from.outInterp = "bezier"; from.outEase.speed = s; return { speed: e }; }
			let cut = where; for (let n = 0; n <= 2; n++) { if (where - n > x && list[where - n].whole) { cut = where - n; break; } if (where + n < y && list[where + n].whole) { cut = where + n; break; } } return { cut };
		};
		/** From x to y, x's key is there already; gives how the last way arrives. Where one curve isn't enough it is cut, and the left piece comes first. A loop, not a function that calls itself: there can be thousands of cuts. */
		const go = async (x, y, from, sx, sy) => {
			const todo = [{ y, sy }]; for (;;) {
				if (performance.now() - since > 30) { await rest(); since = performance.now(); } const to = todo.at(-1), r = way(x, to.y, from, sx, to.sy); if (r.cut !== undefined) { todo.push({ y: r.cut, sy: slope(r.cut) }); continue; }
				todo.pop(); if (!todo.length) return r; from = put(to.y); if (r.speed !== undefined) { from.inInterp = "bezier"; from.inEase.speed = r.speed; } x = to.y; sx = to.sy;
			}
		};
		let key = put(last(marks[0])); if (leapt(v, marks[0], last(marks[0]), tol)) leaps.add(list[marks[0]].t);
		for (let n = 1; n < marks.length; n++) {
			const x = last(marks[n - 1]), y = marks[n], z = last(y), leap = leapt(v, y, z, tol); if (leap) leaps.add(list[z].t); let arrives = {};
			if (still(x, y)) { if (leap) key.outInterp = "hold"; } else if (!leap) arrives = await go(x, y, key, null, null); else {
				// it moves until it jumps: one more key, a frame before
				let e = y; while (e > x + 1 && list[y].t - list[e].t < 1 / fps - 1e-6) e--; if (e > x && e < y && !still(x, e)) { const r = await go(x, e, key, null, null); key = put(e); if (r.speed !== undefined) { key.inInterp = "bezier"; key.inEase.speed = r.speed; } } key.outInterp = "hold";
			}
			const next = put(z); if (arrives.speed !== undefined) { next.inInterp = "bezier"; next.inEase.speed = arrives.speed; } key = next;
		}
		keys.sort((p, q) => p.t - q.t); for (const k of keys) { const i = k.inEase.speed, u = k.outEase.speed, flat = tol * 2; if (Math.abs(i) < flat) k.inEase.speed = 0; if (Math.abs(u) < flat) k.outEase.speed = 0; k.continuous = k.inInterp === "bezier" && k.outInterp === "bezier" && Math.abs(k.inEase.speed - k.outEase.speed) <= Math.max(flat, .02 * Math.abs(i)); if (k.continuous) k.inEase.speed = k.outEase.speed = (k.inEase.speed + k.outEase.speed) / 2; }
		return keys;
	};
	const marksOf = (p) => [...new Set([...p.baked ? [p.keys[0], p.keys.at(-1)] : p.keys, ...p.jumps.map((j) => j.t)].map((t) => first(Math.min(length, snap(t)))))].sort((x, y) => x - y);
	let leaps = null, count = 0; const shares = Object.fromEntries(JOINTS.map((j) => [j.part, 1])), build = async () => {
		const tracks = {}, statics = {}; count = 0; leaps = new Map(parts.map((p) => [p.part, new Set()])); for (const id of Object.keys(o.base.statics)) if (!JOINTS.some((j) => CHANNELS(j.layer).some((c) => c.id === id))) statics[id] = o.base.statics[id];
		for (const p of parts) { const marks = marksOf(p); for (const c of CHANNELS(p.layer)) { const tol = (p.baked ? c.turn ? .25 : .005 : c.turn ? .12 : .003) * shares[p.part], v = poses.map(c.of), flat = v.every((x) => Math.abs(x - v[0]) <= tol / (p.baked ? 1 : 8)); if (flat || marks.length < 2) { const s = v[marks.length ? last(marks[0]) : 0] + 0; if (s !== 0) statics[c.id] = s; } else { tracks[c.id] = await trackOf(v, marks, tol, leaps.get(p.part)); await rest(); } } }
		return { ...o.base, comp: { ...o.base.comp, fps, length, workArea: [0, length] }, tracks, statics };
	};
	/** The same animation with only the keys that count from one time to another (times only go up): looking through all keys at each of thousands of moments takes minutes. */
	const around = (doc) => { const from = {}; return (a, b) => { const tracks = {}; for (const [id, l] of Object.entries(doc.tracks)) { let x = from[id] ?? 0; while (x + 1 < l.length && l[x + 1].t < a) x++; from[id] = x; let y = x; while (y < l.length && l[y].t <= b) y++; tracks[id] = l.slice(x, y + 1); } return { ...doc, tracks }; }; };
	/** How far the parts are from where Roblox has them, at every moment and halfway to the next, but not where a part (or the torso it hangs on) jumps within a frame: that frame it stands still. Where it is too far halfway, that moment joins the others. */
	const missed = (i) => { const x = list[i], y = list[i + 1]; return y && y.t - x.t > 1e-3 && y.side !== -1 ? { t: (x.t + y.t) / 2, from: (x.from + y.from) / 2 } : null; }, measure = async (doc) => {
		const w = { worstDeg: 0, worstStuds: 0, worstAt: { time: 0, part: "Torso" }, worstStudsAt: { time: 0, part: "Torso" } }, over = new Set(), finer = new Map(); const piece = around(doc); let some = doc; const near = new Map(JOINTS.map(({ part }) => { const all = [...leaps.get("Torso") ?? [], ...leaps.get(part) ?? []].sort((x, y) => x - y); let n = 0; return [part, (m) => { while (n < all.length && all[n] < m.t - 1e-7) n++; return n < all.length && (all[n] - m.t > 1e-7 || m.side === -1) && all[n] - m.t < 1 / fps + 1e-6; }]; }));
		for (let i = 0; i < list.length; i++) {
			if (i % 100 === 0) { await rest(); some = piece(list[i].t, list[Math.min(list.length - 1, i + 100)].t); } const m = list[i]; for (const look of [m, missed(i)]) { if (!look) continue; const real = at(look.from), got = kit.poseToWorld(kit.poseAt(some, look.t));
			for (const { part } of JOINTS) { if (near.get(part)(look)) continue; const x = real[part], y = got[part], s = Math.hypot(x.p[0] - y.p[0], x.p[1] - y.p[1], x.p[2] - y.p[2]), d = angle(x.r, y.r); if (d > w.worstDeg) { w.worstDeg = d; w.worstAt = { time: m.t, part }; } if (s > w.worstStuds) { w.worstStuds = s; w.worstStudsAt = { time: m.t, part }; } if (d > BOUND.deg || s > BOUND.studs) { if (look === m) over.add(part); else finer.set(i, { look, real }); } } }
		}
		return [w, over, finer];
	};
	let doc, w; for (let n = 0; n < 10; n++) {
		let over, finer; doc = await build(); [w, over, finer] = await measure(doc); if (!over.size && !finer.size) break; if (over.size) { over.add("Torso"); for (const part of over) shares[part] /= 2; } // every part hangs on the torso
		if (finer.size) { const l = list.splice(0), p = poses; poses = []; for (const [i, m] of l.entries()) { list.push(m); poses.push(p[i]); const f = finer.get(i); if (f) { list.push(f.look); poses.push(kit.poseFromWorld(f.real, { near: p[i] })); } if (i % 500 === 499) await rest(); } await rest(); }
	}
	const keys = Object.values(doc.tracks).reduce((n, t) => n + t.length, 0), warnings = [], kept = parts.filter((p) => !p.baked).reduce((n, p) => n + new Set(p.keys.map(snap)).size, 0);
	const times = (p) => new Set(CHANNELS(p.layer).flatMap((c) => (doc.tracks[c.id] ?? []).map((k) => k.t))), added = parts.filter((p) => !p.baked).reduce((n, p) => { const own = new Set(marksOf(p).map((i) => list[i].t)); return n + [...times(p)].filter((t) => !own.has(t)).length; }, 0);
	if (w.worstDeg > BOUND.deg || w.worstStuds > BOUND.studs) warnings.push(`up to ${Number(w.worstDeg.toFixed(2))}° (${w.worstAt.part}) and ${Number(w.worstStuds.toFixed(3))} studs (${w.worstStudsAt.part}) away from what Roblox plays`);
	return { doc, report: { frames: Math.round(length * fps) + 1, keys, kept, added, baked: parts.filter((p) => p.baked).map((p) => p.part), ...w, warnings } };
}
const angle = (a, b) => { const r = (i, j) => a[i] * b[j] + a[3 + i] * b[3 + j] + a[6 + i] * b[6 + j]; return Math.atan2(Math.hypot(r(2, 1) - r(1, 2), r(0, 2) - r(2, 0), r(1, 0) - r(0, 1)), r(0, 0) + r(1, 1) + r(2, 2) - 1) * 180 / Math.PI; };
