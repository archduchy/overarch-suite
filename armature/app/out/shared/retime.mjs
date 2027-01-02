// Keys in time: empty frames put in or taken out, keys reversed, a loop closed, keys mirrored to the other side half a cycle later, and the ease of one key given to
// others. Pure functions over a document, for the window (renderer/studio/retime.js) and Claude's ops (main/retime-op.cjs). Each gives { doc, … }, or { refuse }: one
// plain sentence, and nothing changed. A document is never changed in place. `o.name(id)` names a row for the owner, `o.angle(id)` tells a channel in degrees.
// A shake's strength and speed are rows with keys like any other; what else it needs (docs/shake.md, "When time changes") comes from shake.mjs. Without a shake nothing there runs.
import { apart, looped, otherSide, rule, settle } from "./base.mjs";
import { isShakeId } from "./shake.mjs";
import { ordinary } from "./auto-bezier.mjs";
import { ACROSS, alone, joined, newly, reach, said, setAcross } from "./one-side.mjs";
const SAME = 1e-6, HAND = "Weapon.hand", INFLUENCE = 33.33;
const same = (a, b) => Math.abs(a - b) <= SAME, isScene = (doc) => doc.kind === "scene", many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** The place of the key at t in a row (-1: none), looked for by halving, as a row can have thousands of keys; and whether a time is among these. */
function keyOn(track, t) { let lo = 0, hi = track.length; while (lo < hi) { const m = lo + hi >> 1; if (track[m].t < t - SAME) lo = m + 1; else hi = m; } return lo < track.length && track[lo].t <= t + SAME ? lo : -1; }
const among = (times) => { const s = times.map((t) => ({ t })).sort(byTime); return (t) => keyOn(s, t) >= 0; };
const refuse = (text) => ({ refuse: text }), copy = (k) => ({ ...k, inEase: { ...k.inEase }, outEase: { ...k.outEase } }), byTime = (a, b) => a.t - b.t;
/**
 * The same row of the other arm or leg, or null: nothing else has another side here. Its numbers are the same there. A shake's strength and speed go along like any row;
 * the shake they belong to comes with them (otherSide() in shake.mjs), so there are never such keys without one. The only rule for this: the window and Claude's ops both use it.
 */
export function otherLimb(id) { if (apart(id) && !isShakeId(id)) { const r = /^(Right|Left)((?:Shoulder|Hip)\..+)$/.exec(id); return r && `${r[1] === "Right" ? "Left" : "Right"}${r[2]}`; } const m = /^(Right|Left)((?:Shoulder|Hip)\.(?:(?:rotation|slide)\..+|shake(?:Amplitude|Frequency)))$/.exec(id); return m && `${m[1] === "Right" ? "Left" : "Right"}${m[2]}`; }
export const frameOf = (doc, t) => Number((t * doc.comp.fps).toFixed(2));

// --- times ---
/**
 * A time that lies on a frame (or on a frame of another usual rate, as keys do after the rate was changed) as exactly that frame's number of seconds: so a time that is
 * moved and moved back is the same number again. 3600 holds the frames of 24, 25, 30, 48, 50, 60, 100, 120 and 240 a second.
 */
function tidy(t, fps) { for (const r of [fps, 3600]) { const on = Math.round(t * r) / r; if (Math.abs(on - t) < 1e-9) return on + 0; } return t; }
const moved = (t, frames, fps) => tidy(t + frames / fps, fps);
/** A calculated speed without the dust of calculating: 120.00000000000001 is 120. Only for numbers that are that short, or the way there would add dust of its own. */
function neat(x) { const p = Number(x.toPrecision(11)); return (Math.abs(p - x) <= 1e-14 * Math.abs(x) ? p : x) + 0; }

// --- the curve between two keys, as `segmentBezier` and `evaluate` in the bundles have it ---
const share = (percent) => Math.min(1, Math.max(.001, percent / 100)), percent = (x) => Math.min(100, Math.max(.1, x * 100)), mix = (a, b, s) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
function bezier(a, b) {
	const dt = b.t - a.t, slope = (b.v - a.v) / dt, o = a.outInterp === "bezier", i = b.inInterp === "bezier", side = (on, ease, other, across) => on ? [ease.speed, share(ease.influence)] : [slope, other ? reach(across) : 1 / 3], [so, io] = side(o, a.outEase, i, b.inEase), [si, ii] = side(i, b.inEase, o, a.outEase);
	return [[a.t, a.v], [a.t + io * dt, a.v + so * io * dt], [b.t - ii * dt, b.v - si * ii * dt], [b.t, b.v]];
}
const point = (p, s) => { const a = mix(p[0], p[1], s), b = mix(p[1], p[2], s), c = mix(p[2], p[3], s), d = mix(a, b, s), e = mix(b, c, s); return { a, c, d, e, f: mix(d, e, s) }; };
function solve(p, t) { let lo = 0, hi = 1; for (let i = 0; i < 60; i++) { const s = (lo + hi) / 2; if (point(p, s).f[0] < t) lo = s; else hi = s; } return (lo + hi) / 2; }
const straight = (a, b) => a.outInterp !== "bezier" && b.inInterp !== "bezier";
/**
 * The key that a curve has at t, between keys a and b, when it is cut there: the curve stays the same. Gives also the sides of a and b that face it,
 * and `mid`, the time of the curve's middle, when a handle would have to be longer than its stretch (influences of over 100 together): that no key can hold. */
function cut(a, b, t, s) {
	const make = (v, inSide, outSide) => ({ t, v, inInterp: inSide[0], outInterp: outSide[0], inEase: inSide[1], outEase: outSide[1], continuous: true }), flat = () => ({ speed: 0, influence: INFLUENCE });
	if (a.outInterp === "hold") return { key: { ...make(a.v, ["linear", flat()], ["hold", flat()]), continuous: false }, out: null, in: null };
	if (straight(a, b)) return { key: make(a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t), ["linear", flat()], ["linear", flat()]), out: null, in: null };
	const p = bezier(a, b), q = point(p, s ?? solve(p, t)), side = (from, to, whole) => { const dx = Math.max(to[0] - from[0], .001 * whole); return { speed: (to[1] - from[1]) / dx, influence: percent(dx / whole) }; };
	const over = s === undefined && (t - q.a[0] < -1e-9 || q.c[0] - t < -1e-9); return { mid: over ? point(p, .5).f[0] : null, key: make(q.f[1], ["bezier", side(q.d, q.f, t - a.t)], ["bezier", side(q.f, q.e, b.t - t)]), out: side(p[0], q.a, t - a.t), in: side(q.c, p[3], b.t - t) };
}
/**
 * a, b and the keys between them that a cut at t needs, in order: the curve stays the same. A curve no key can hold there is cut in its middle first, which always
 * works: on the whole frame beside it (`near`) if that is exact too, else right in the middle.
 */
function parted(a, b, t, near, deep = 0) {
	const c = cut(a, b, t), whole = (h) => [h.out ? { ...a, outInterp: "bezier", outEase: h.out } : a, h.key, h.in ? { ...b, inInterp: "bezier", inEase: h.in } : b];
	if (typeof c.mid !== "number" || deep > 6) return whole(c);
	if (same(c.mid, t)) return whole(cut(a, b, t, .5));
	const w = near(c.mid), on = w > a.t + SAME && w < b.t - SAME ? cut(a, b, w) : null, [first, key, last] = whole(on && on.mid === null ? on : cut(a, b, c.mid, .5));
	return t < key.t ? [...parted(first, key, t, near, deep + 1), last] : [first, ...parted(key, last, t, near, deep + 1)];
}
/** The value and the speed of a row at t, and the keys round it. */
function at(track, t) {
	const i = track.findLastIndex((k) => k.t <= t + SAME), a = track[i], b = track[i + 1];
	if (!a) return { v: track[0].v, speed: 0, kind: "before", key: null }; if (same(a.t, t)) return { v: a.v, key: a };
	if (!b || a.outInterp === "hold") return { v: a.v, speed: 0, kind: b ? "hold" : "after", key: null };
	const c = cut(a, b, t).key; return { v: c.v, speed: c.outEase.speed, kind: straight(a, b) ? "linear" : "bezier", key: null };
}
export const valueAt = (track, t) => at(track, t).v;
const handAt = (track, t) => (track.findLast((k) => k.t <= t + SAME) ?? track[0]).hand;

// --- 8. empty frames put in, or taken out ---
/** The keys of a row after the change of times; the curve over the changed stretch keeps its shape: speeds are stored in units a second, so they follow its length. */
function restretched(track, time, shape, fps) {
	const long = (a, b) => { const f = (b.t - a.t) * fps, on = Math.round(f); return Math.abs(f - on) < 1e-6 ? on : f; };
	const out = track.map((k) => { const t = time(k.t); return t === k.t ? k : { ...k, t }; });
	if (shape) for (let i = 0; i + 1 < out.length; i++) {
		const r = long(track[i], track[i + 1]) / long(out[i], out[i + 1]); if (Math.abs(r - 1) < 1e-9 || track[i].outInterp === "hold") continue;
		const faster = (e) => ({ ...e, speed: neat(e.speed * r) });
		if (out[i].outInterp === "bezier" && out[i].outEase.speed) out[i] = { ...out[i], outEase: faster(out[i].outEase) };
		if (out[i + 1].inInterp === "bezier" && out[i + 1].inEase.speed) out[i + 1] = { ...out[i + 1], inEase: faster(out[i + 1].inEase) };
	}
	return out.every((k, i) => k === track[i]) ? track : out;
}
const withTimes = (doc, time, comp, layers, markers, shape) => ({
	...doc, comp: { ...doc.comp, ...comp }, markers, tracks: Object.fromEntries(Object.entries(doc.tracks).map(([id, tr]) => [id, restretched(tr, time, shape, doc.comp.fps)])),
	...isScene(doc) ? { layers } : { handTrack: doc.handTrack.map((k) => { const t = time(k.t); return t === k.t ? k : { ...k, t }; }) }
});
/**
 * `n` empty frames after t: whatever lies on t stays, whatever is later moves along, and so do the end of the work area and of the document. An animation inside a scene
 * can't be held in its middle, so it may not be running at t: `o.lasts(layer)` is how long it is (null: not known). `o.shape`: curves keep their shape, not their speeds.
 */
export function insertFrames(doc, t, n, o = {}) {
	const { fps, length, workArea: [from, to] } = doc.comp; if (!Number.isInteger(n) || n < 1) return refuse("The number of frames must be a whole number, 1 or more.");
	if (length + n / fps > 3600 + SAME) return refuse("Nothing was put in: it would be longer than an hour, and that is the most.");
	const time = (x) => x > t + SAME ? moved(x, n, fps) : x, layers = [];
	for (const l of doc.layers ?? []) {
		if (l.kind === "precomp") {
			const long = o.lasts ? o.lasts(l) : 0; if (l.start < t - SAME && long === null) return refuse(`Nothing was put in: the animation of “${l.name}” can't be read, so it isn't known whether it still runs at the playhead.`);
			if (l.start < t - SAME && l.start + long > t + SAME) return refuse(`Nothing was put in: “${l.name}” is still running at the playhead, and an animation in a scene can't stop in its middle. Go to where it has ended, or put the frames into that animation itself.`);
			layers.push(l.start < t - SAME ? l : { ...l, start: moved(l.start, n, fps) });
		} else layers.push(l.cels ? { ...l, cels: l.cels.map((c) => { const x = time(c.t); return x === c.t ? c : { ...c, t: x }; }) } : l);
	}
	const markers = doc.markers.map((m) => m.t > t + SAME ? { ...m, t: time(m.t) } : m.t + m.length > t + SAME ? { ...m, length: moved(m.length, n, fps) } : m);
	const next = withTimes(doc, time, { length: moved(length, n, fps), workArea: [time(from), same(to, length) ? moved(to, n, fps) : time(to)] }, layers, markers, o.shape);
	return { doc: settle(doc, next, { at: t, from: t, by: n / fps, time }) };
}
/** The `n` frames after t taken out again: the exact way back. Nothing is ever lost by it: with a key, a marker, a drawing or a running animation in them it is refused. */
export function removeFrames(doc, t, n, o = {}) {
	const { fps, length, workArea: [from, to] } = doc.comp, end = t + n / fps, f = (x) => frameOf(doc, x), inGap = (x) => x > t + SAME && x <= end + SAME, name = o.name ?? ((id) => id);
	if (!Number.isInteger(n) || n < 1) return refuse("The number of frames must be a whole number, 1 or more.");
	if (end > length + SAME) return refuse(t > length - 1 / fps + SAME ? "Nothing was taken out: there is no frame after the playhead." : `Nothing was taken out: there ${Math.round((length - t) * fps) === 1 ? "is only 1 frame" : `are only ${Math.round((length - t) * fps)} frames`} after the playhead.`);
	if (length - n / fps < 1 / fps - SAME) return refuse("Nothing was taken out: at least one frame has to be left.");
	const found = [], look = (what, x) => { if (inGap(x)) found.push([x, what]); };
	for (const [id, tr] of Object.entries(doc.tracks)) for (const k of tr) look(`${name(id)} has a key`, k.t);
	for (const k of doc.handTrack ?? []) look(`${name(HAND)} has a key`, k.t);
	for (const m of doc.markers) look(m.name ? `the marker “${m.name}” is` : "a marker is", m.t);
	for (const l of doc.layers ?? []) for (const c of l.cels ?? []) look(`“${l.name}” has a drawing`, c.t);
	if (found.length) { const [x, what] = found.reduce((a, b) => b[0] < a[0] - SAME ? b : a); return refuse(`Nothing was taken out: ${what} on frame ${f(x)}${found.length > 1 ? ` (${found.length} things in all are in the way)` : ""}. Move or delete it first.`); }
	const time = (x) => x > end - SAME ? moved(x, -n, fps) : x, layers = [];
	for (const l of doc.layers ?? []) {
		if (l.kind !== "precomp") { layers.push(l.cels ? { ...l, cels: l.cels.map((c) => c.t > t + SAME ? { ...c, t: time(c.t) } : c) } : l); continue; }
		const long = o.lasts ? o.lasts(l) : 0; if (l.start < end - SAME && long === null) return refuse(`Nothing was taken out: the animation of “${l.name}” can't be read, so it isn't known whether it still runs there.`);
		if (inGap(l.start) && l.start < end - SAME || l.start < end - SAME && l.start + long > t + SAME) return refuse(`Nothing was taken out: “${l.name}” is running there, and an animation in a scene can't be cut in its middle. Take the frames out of that animation itself.`);
		layers.push(l.start > end - SAME ? { ...l, start: moved(l.start, -n, fps) } : l);
	}
	const key = (x) => x > t + SAME ? time(x) : x, edge = (x) => x > t + SAME && x < end - SAME ? t : key(x), markers = doc.markers.map((m) => {
		if (m.t > t + SAME) return { ...m, t: key(m.t) }; const stop = m.t + m.length;
		return stop <= t + SAME ? m : { ...m, length: stop > end - SAME ? Math.max(0, moved(m.length, -n, fps)) : tidy(t - m.t, fps) };
	});
	let a = edge(from), b = edge(to); if (b - a < 1 / fps - SAME) { a = Math.max(0, tidy(b - 1 / fps, fps)); b = tidy(a + 1 / fps, fps); }
	return { doc: settle(doc, withTimes(doc, key, { length: moved(length, -n, fps), workArea: [a, b] }, layers, markers, o.shape), { at: t, from: end, by: -n / fps, time: edge }) };
}

// --- the frame rate changed, with every key on the frame it was on ---
/**
 * Another frame rate, and everything keeps its frame number: all plays faster or slower, and every frame looks exactly as before. Only the animations inside a scene keep their own speed: they are files of their own, played by the second. So speeds follow, and a shake makes as many shakes
 * over the same frames (settle(), `scale`). Without this, a document keeps its times: only `comp.fps` changes (setComp).
 */
export function framesKept(doc, fps) {
	const { fps: old, length, workArea } = doc.comp; if (fps === old) return { doc };
	const time = (t) => { const f = t * old, on = Math.round(f); return (Math.abs(f - on) < 1e-6 ? on : f) / fps + 0; };
	const layers = (doc.layers ?? []).map((l) => l.cels ? { ...l, cels: l.cels.map((c) => ({ ...c, t: time(c.t) })) } : l.kind === "precomp" ? { ...l, start: time(l.start) } : l), markers = doc.markers.map((m) => ({ ...m, t: time(m.t), length: time(m.length) }));
	return { doc: settle(doc, withTimes(doc, time, { fps, length: time(length), workArea: workArea.map(time) }, layers, markers, true), { at: 0, from: 0, time, scale: old / fps }) };
}

// --- 9. the selected keys backwards ---
/** The keys at these places, a list for each row in order of time: [[id, [key, …]], …]; the hand's have `hand` in place of a value. */
function picked(doc, refs) {
	const rows = new Map(); for (const r of refs) (rows.get(r.id) ?? rows.set(r.id, []).get(r.id)).push(r.t);
	return [...rows].map(([id, ts]) => [id, ((id === HAND && !isScene(doc) ? doc.handTrack : doc.tracks[id]) ?? []).filter(function (k) { return this(k.t); }, among(ts))]).filter(([, keys]) => keys.length);
}
const turned = (e) => ({ ...e, speed: 0 - e.speed + 0 });
/**
 * A row's keys backwards: every key goes to `time(t)` with its value, its two sides swap and speeds change their sign. A hold belongs to the stretch after a key, not to the key:
 * it stays between the same two keys (and after the last one). What `inInterp` says beside a hold has no effect, so the other side's way is kept there: twice is the start again.
 */
function backwards(keys, time) {
	const out = keys.map((k) => ({ ...copy(k), t: time(k.t) }));
	keys.forEach((a, i) => {
		const j = (i + 1) % keys.length, b = keys[j], held = a.outInterp === "hold";
		out[i].inInterp = held ? b.inInterp : a.outInterp; out[i].inEase = turned(a.outEase);
		out[j].outInterp = held ? "hold" : b.inInterp === "hold" ? "linear" : b.inInterp; out[j].outEase = turned(b.inEase);
	});
	return out;
}
/**
 * The hand's keys backwards. A hand holds from its key to the next one, so what is turned round are those stretches: the changes go to the mirrored time and the first key stays
 * where it begins; a key at the very end begins no stretch and stays as well. A row that only holds (what "v") goes the same way. Where a change would come to lie before the first key or past the end, the times stay.
 */
function handBackwards(keys, time, length, what = "hand") {
	const [first] = keys, end = keys.length > 1 && same(time(keys.at(-1).t), first.t), list = end ? keys.slice(0, -1) : keys, rest = list.slice(1).map((k) => time(k.t)), fits = rest.every((t) => t > first.t + SAME && t <= length + SAME);
	const times = fits ? [first.t, ...rest.reverse()] : list.map((k) => k.t), hands = list.map((k) => k[what]).reverse(); return [...list.map((k, i) => ({ ...k, t: times[i], [what]: hands[i] })), ...end ? [{ ...keys.at(-1) }] : []];
}
/** The selected keys run backwards within the time they cover together. Other keys stay; one of them where a selected key would land: refused. */
export function reverseKeys(doc, refs, o = {}) {
	const { fps } = doc.comp, rows = picked(doc, refs), when = (list) => list.flatMap(([, keys]) => keys.map((k) => k.t)), all = when(rows), body = when(rows.filter(([id, keys]) => keys[0].hand === undefined && !rule(id)?.hold)), span = body.length ? body : all, t0 = Math.min(...span), t1 = Math.max(...span), name = o.name ?? ((id) => id);
	if (all.every((t) => same(t, all[0]))) return refuse("Reverse Keys needs selected keys at two different times at least.");
	const time = (t) => same(t, t0) ? t1 : same(t, t1) ? t0 : tidy(t0 + t1 - t, fps), tracks = { ...doc.tracks }, keys = []; let { handTrack } = doc;
	for (const [id, mine] of rows) {
		const hand = mine[0].hand !== undefined, track = hand ? handTrack : tracks[id], fresh = hand || rule(id)?.hold ? handBackwards(mine, time, doc.comp.length, hand ? "hand" : "v") : backwards(mine, time), own = new Set(mine), rest = track.filter((k) => !own.has(k)), lands = among(fresh.map((k) => k.t));
		const hit = rest.find((k) => lands(k.t)); if (hit) return refuse(`Not reversed: ${name(id)} has a key on frame ${frameOf(doc, hit.t)} that isn't selected, and a reversed key would land on it. Select it too.`);
		const next = [...rest, ...fresh].sort(byTime); if (hand) handTrack = next; else tracks[id] = next; for (const k of [...fresh].sort(byTime)) keys.push({ id, t: k.t });
	}
	return { doc: settle(doc, isScene(doc) ? { ...doc, tracks } : { ...doc, tracks, handTrack }, { at: t1, from: t1, time: (t) => t > t0 && t < t1 ? time(t) : t }), keys };
}

// --- 10. the loop closed ---
/** So that a speed carries the curve no further than the value it has to reach (against the way it comes from: a tenth of that). */
const tamed = (ease, dt, dv) => { const far = Math.abs(ease.speed) * dt, most = Math.abs(dv) * (dv * ease.speed > 0 ? 1 : .1); return far * share(ease.influence) <= most ? ease : { ...ease, influence: Math.max(.1, Math.min(ease.influence, most / far * 100)) }; };
/** With no key from the start of the work area to its end, a key at the end would bend the curve before it too: then the start gets one as well, and nothing before it changes. */
function opened(track, from, to, fps) {
	const i = track.findLastIndex((k) => k.t < to - SAME), a = track[i], b = track[i + 1]; if (!a || a.t >= from - SAME) return track;
	const plain = { outInterp: "linear", outEase: { speed: 0, influence: INFLUENCE } };
	if (!b) return [...track.slice(0, i), a.outInterp === "hold" ? a : { ...a, outInterp: "linear" }, { ...cut({ ...a, outInterp: "hold" }, a, from).key, ...plain }];
	const all = parted(a, b, from, (m) => tidy(Math.round(m * fps) / fps, fps)), n = all.findIndex((k) => same(k.t, from));
	return [...track.slice(0, i), ...all.slice(0, n), { ...all[n], ...plain }, ...track.slice(i + 1)];
}
/**
 * Every row that has keys gets one at the end of the work area with the value it has at its start, arriving at the speed it leaves the start with. An angle goes to the
 * nearest such turn: after a full spin that is 360, not back to 0. A shake that is seen there loops from now on. Loop of the Composition Settings is turned on with it, as else the closed
 * loop would play once in Roblox. Gives { doc, rows, replaced, spun, shakes, already, on }: how many rows, keys that were there already, angles with whole turns, shakes that had to be
 * changed, whether the keys were closed before, and whether Loop was off until now.
 */
export function closeLoop(doc, o = {}) {
	const { workArea: [from, to] } = doc.comp, tracks = { ...doc.tracks }; let rows = 0, replaced = 0, spun = 0;
	for (const [id, old] of Object.entries(doc.tracks)) {
		if (!old.length) continue; rows++; const track = opened(old, from, to, doc.comp.fps);
		const s = at(track, from), was = track.find((k) => same(k.t, to)), i = track.findLastIndex((k) => k.t < to - SAME), a = track[i], after = track.some((k) => k.t > to + SAME), k0 = s.key;
		const turns = o.angle?.(id) ? (valueAt(old, to) - s.v) / 360 : 0, whole = Math.sign(turns) * Math.ceil(Math.abs(turns) - .5 - 1e-9) + 0, v = whole ? s.v + 360 * whole : s.v; if (whole) spun++; if (was) replaced++;
		let way = "linear", ease = { speed: 0, influence: INFLUENCE };
		if (k0?.outInterp === "bezier") { way = "bezier"; ease = { speed: k0.outEase.speed, influence: k0.inInterp === "bezier" ? k0.inEase.influence : k0.outEase.influence }; }
		else if (k0?.outInterp === "hold") { if (k0.inInterp === "bezier") { way = "bezier"; ease = { ...k0.inEase }; } }
		else if (!k0 && (s.kind === "bezier" || s.kind === "before" && track[0].inInterp === "bezier")) { way = "bezier"; ease.speed = s.speed; }
		if (a && way === "bezier") ease = tamed(ease, to - a.t, v - a.v);
		const out = after ? was ? [was.outInterp, { ...was.outEase }] : [a?.outInterp === "hold" ? "hold" : "linear", { speed: 0, influence: INFLUENCE }] : k0 ? [k0.outInterp, { ...k0.outEase }] : [way, { ...ease }];
		const key = { ...was, t: was?.t ?? to, v, inInterp: way, outInterp: out[0], inEase: ease, outEase: out[1], continuous: !(way === "bezier" && out[0] === "bezier") || ease.speed === out[1].speed };
		const next = track.filter((k) => k !== was).map((k) => k === a && i === track.length - 1 && a.outInterp === "bezier" ? { ...a, outEase: tamed(a.outEase, to - a.t, v - a.v) } : k); next.splice(i + 1, 0, key); tracks[id] = joined(track, next, undefined, (t) => !was && same(t, to));
	}
	let { handTrack } = doc;
	if (!isScene(doc) && handTrack.length) { rows++; const was = handTrack.find((k) => same(k.t, to)); if (was) replaced++; handTrack = [...handTrack.filter((k) => k !== was), { ...was, t: was?.t ?? to, hand: handAt(handTrack, from) }].sort(byTime); }
	const { doc: next, rows: shakes } = looped(isScene(doc) ? { ...doc, tracks } : { ...doc, tracks, handTrack }), is = (d) => JSON.stringify([d.tracks, d.handTrack ?? 0]);
	if (!rows && !shakes) return refuse("There are no keys yet, so there is no loop to close."); 
	const already = !shakes && is(next) === is(doc), on = doc.comp.loop !== true, made = already ? doc : next; return { doc: on ? { ...made, comp: { ...made.comp, loop: true } } : made, rows, replaced, spun, shakes, already, on };
}

// --- 11. the other side, half a cycle later ---
/** The work area in whole frames, and half of it: { frames, half, odd }. */
export const cycleOf = (doc) => { const { fps, workArea: [a, b] } = doc.comp, frames = Math.max(1, Math.round((b - a) * fps)); return { frames, half: Math.round(frames / 2), odd: frames % 2 === 1 }; };
/**
 * The selected keys of an arm or leg for the other side, `o.by` frames later; past the end of the work area they go on at its start. The other side moves exactly as this
 * one does: where its curve runs over the end it is cut, with a key on both ends. `o.replace`: the keys those rows have in the work area go. `o.mirror(id)`: { id, sign } or null.
 * Gives { doc, keys, middle, outside, open, shakes, loops }: the new keys, how many keys have no other side or lie outside the work area, how many rows don't end as they begin,
 * how many shakes went along, and how many shakes had to loop.
 */
export function mirrorLater(doc, refs, o) {
	if (isScene(doc)) return refuse("Only an animation has a left and a right side, not a scene or a 2D project.");
	const { fps, workArea: [from, to] } = doc.comp, { frames: n } = cycleOf(doc), rows = []; let middle = 0, outside = 0, open = 0;
	if (!Number.isInteger(o.by) || o.by < 0 || o.by > n) return refuse(`The shift must be a whole number of frames from 0 to ${n}.`);
	for (const [id, all] of picked(doc, refs)) {
		const other = otherLimb(id); if (other === null) { middle += all.length; continue; }
		const keys = all.filter((k) => k.t >= from - SAME && k.t <= to + SAME); outside += all.length - keys.length; if (keys.length) rows.push({ id, other, keys });
	}
	if (!rows.length) return refuse(outside ? "The selected keys lie outside the work area." : "Select keys of an arm or a leg: the others have no other side.");
	if (rows.some((r) => rows.some((q) => q.id === r.other))) return refuse("Keys of both sides are selected. Select those of one side only.");
	const by = o.by % n, tracks = { ...doc.tracks }, statics = { ...doc.statics }, made = [];
	for (const { id, other, keys } of rows) {
		const place = (k) => { const f = (k.t - from) * fps, on = Math.round(f); return Math.abs(on - f) < 1e-5 ? on : f; }, list = keys.map((k) => ({ ...copy(k), t: place(k) })), first = list[0], last = list.at(-1), closed = list.length > 1 && first.t === 0 && last.t === n;
		// speeds a frame from here on, as the times are frames
		for (const k of list) { k.inEase.speed /= fps; k.outEase.speed /= fps; }
		let lap = 0;
		if (closed) { const d = last.v - first.v; if (o.angle?.(id) && Math.abs(d / 360 - Math.round(d / 360)) < 1e-6) lap = d; else if (Math.abs(d) > 1e-6) open++; first.inInterp = last.inInterp; first.inEase = last.inEase; first.continuous &&= last.continuous; list.pop(); }
		else { if (last.t === n) { last.t = 0; list.pop(); list.unshift(last); } const a = list.at(-1), b = list[0]; if (Math.abs(a.v - b.v) > 1e-6) open++; if (a.outInterp === "bezier" && a.outEase.speed) a.outInterp = "linear"; if (b.inInterp === "bezier" && b.inEase.speed) b.inInterp = "linear"; const eased = alone(a, b); if (eased) (eased === "out" ? a.outEase : b.inEase).across = ACROSS; }
		for (const k of list) k.t += by;
		const seam = list.find((k) => k.t === n) ?? (by === 0 ? list.find((k) => k.t === 0) : null) ?? null, out = []; let ends;
		if (seam) ends = seam.t === n ? [{ ...copy(seam), v: seam.v - lap }, copy(seam)] : [copy(seam), { ...copy(seam), v: seam.v + lap }];
		else {
			// the curve that runs over the end of the work area, cut there
			const around = () => { const i = list.findLastIndex((k) => k.t < n), a = i < 0 ? list.at(-1) : list[i], b = list[(i + 1) % list.length]; return [a, b, i < 0 ? { ...a, t: a.t - n, v: a.v - lap } : a, i === list.length - 1 ? { ...b, t: b.t + n, v: b.v + lap } : b]; };
			// a very steep curve gets keys in its middle too, so that it can be cut
			const [a, b, A, B] = around(), all = parted(A, B, n, Math.round), first = all[0], last = all.at(-1), key = all.find((k) => same(k.t, n));
			if (first !== A) { a.outInterp = "bezier"; a.outEase = first.outEase; } if (last !== B) { b.inInterp = "bezier"; b.inEase = last.inEase; }
			list.push(...all.slice(1, -1).filter((k) => k !== key)); ends = [{ ...copy(key), v: key.v - lap }, copy(key)];
		}
		for (const k of list) if (k !== seam) out.push(k.t > n ? { ...k, t: k.t - n, v: k.v - lap } : k);
		const side = (e) => ({ ...e, speed: neat(e.speed * fps), influence: neat(e.influence) }), done = (k, t) => ({ ...k, t, v: neat(k.v), inEase: side(k.inEase), outEase: side(k.outEase) });
		const fresh = [done(ends[0], from), ...out.map((k) => done(k, tidy(from + k.t / fps, fps))), done(ends[1], to)].sort(byTime);
		const there = among(fresh.map((k) => k.t)), kept = (tracks[other] ?? []).filter((k) => o.replace ? k.t < from - SAME || k.t > to + SAME : !there(k.t));
		tracks[other] = joined(tracks[other] ?? [], [...kept, ...fresh].sort(byTime), undefined, there); delete statics[other]; for (const k of fresh) made.push({ id: other, t: k.t });
	}
	const row = (id) => id.slice(0, id.indexOf(".")), parts = new Map(); for (const { id, other } of rows) parts.set(row(id), [row(id), row(other), parts.get(row(id))?.[2] || isShakeId(id)]);
	const side = otherSide(doc, { ...doc, tracks, statics }, [...parts.values()], rows.flatMap(({ id, keys }) => keys.map((k) => ({ id, t: k.t })))); return { doc: side.doc, keys: made, middle, outside, open, shakes: side.made, loops: side.loops };
}

// --- 13. only the ease ---
/** One side of a key: how it goes, its influence, its speed, and that speed against the straight line to the key beside it (null: there is none, or it stands still). */
function sideOf(track, i, side) {
	const k = track[i], n = track[side === "in" ? i - 1 : i + 1], way = k[`${side}Interp`], ease = k[`${side}Ease`], slope = !n || (side === "in" ? n : k).outInterp === "hold" ? 0 : (k.v - n.v) / (k.t - n.t), r = Math.abs(slope) > 1e-9 ? ease.speed / slope : null;
	return { way, ease, slope, part: r !== null && Math.abs(r) * share(ease.influence) <= 10 ? r : null };
}
/**
 * The selected keys take the ease of copied ones and keep their times and values. One copied key goes to all; several go in order within a row, from the same row, else
 * from the same channel of another part, else from the first copied row. A speed is taken for what it is beside the straight way to the next key, so that a curve
 * looks the same over another distance. `clip.from`: the document the keys were copied from. Gives { doc, done, left, hands }: keys changed, keys without a partner, keys of the hand.
 */
export function pasteEase(doc, clip, refs) {
	const from = new Map(), rows = picked(doc, refs); for (const c of clip.keys) if (c.id !== HAND) (from.get(c.id) ?? from.set(c.id, []).get(c.id)).push(c);
	if (!from.size) return refuse("The copied keys have no ease: a hand changes at once.");
	for (const list of from.values()) list.sort((a, b) => a.dt - b.dt);
	const tail = (id) => id.slice(id.indexOf(".") + 1), whole = (c) => { const tr = clip.from?.tracks[c.id] ?? [c.key], i = keyOn(tr, clip.t0 + c.dt); return i < 0 ? [[c.key], 0] : [tr, i]; };
	const tracks = { ...doc.tracks }; let done = 0, left = 0, hands = 0;
	/** A stretch goes on as straight beside its ease as it did where the ease was copied; one that is eased on one side only here and wasn't there is new. */
	const across = (was, track, list) => { for (const { i, side, way, tr, j } of list.sort((a, b) => (a.way === "bezier") - (b.way === "bezier"))) { const [n, m] = side === "out" ? [i, j] : [i - 1, j - 1], one = alone(track[n], track[n + 1]); if (one === null) continue; track = alone(tr[m], tr[m + 1]) === one ? setAcross(track, n, one === "out" ? said(tr, m, "out") : said(tr, m + 1, "in")) : newly(was, track, [i], [side]); } return track; };
	for (const [id, keys] of rows) {
		if (keys[0].hand !== undefined) { hands += keys.length; continue; }
		const source = from.get(id) ?? [...from].find(([x]) => tail(x) === tail(id))?.[1] ?? [...from.values()][0], track = doc.tracks[id], sides = []; let next = [...track];
		keys.forEach((k, n) => {
			const c = source.length === 1 ? source[0] : source[n]; if (!c) { left++; return; }
			const [tr, j] = whole(c), i = keyOn(track, k.t), s = { in: sideOf(tr, j, "in"), out: sideOf(tr, j, "out") }, t = { in: sideOf(track, i, "in"), out: sideOf(track, i, "out") };
			const smooth = c.key.continuous && c.key.inInterp === "bezier" && c.key.outInterp === "bezier" && Math.abs(c.key.inEase.speed - c.key.outEase.speed) <= 1e-9 && c.key.inEase.speed !== 0;
			const speed = (a) => { const part = s[a].part ?? (smooth ? s[a === "in" ? "out" : "in"].part : null); return s[a].ease.speed === 0 ? 0 : part === null ? s[a].ease.speed : neat(part * t[a].slope); }; let [vi, vo] = [speed("in"), speed("out")];
			// a key passed through at one speed stays one: the middle of both sides, still where they point apart
			if (smooth) vi = vo = !(i > 0) ? vo : i === track.length - 1 ? vi : vi * vo > 0 ? neat((vi + vo) / 2) : 0;
			next[i] = { ...ordinary(k), inInterp: s.in.way, outInterp: s.out.way, inEase: { speed: vi, influence: s.in.ease.influence }, outEase: { speed: vo, influence: s.out.ease.influence }, continuous: c.key.continuous && (vi === vo || !smooth), ...c.key.auto === true ? { auto: true } : {} }; done++; sides.push({ i, side: "in", way: s.in.way, tr, j }, { i, side: "out", way: s.out.way, tr, j });
		});
		next = across(track, next, sides); if (JSON.stringify(next) !== JSON.stringify(track)) tracks[id] = next;
	}
	return { doc: Object.keys(tracks).some((id) => tracks[id] !== doc.tracks[id]) ? { ...doc, tracks } : doc, done, left, hands };
}
export { many };
