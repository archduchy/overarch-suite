// The torso unlinked from the rest of the body: a switch with Hold keys for the whole body ("Root.linked") or for one part ("RightHip.linked"), and the place each part hangs in.
// An unlinked part hangs in the place where the torso was when it was let go; linked again it keeps its shift and brings it back to nothing within `after` frames, or keeps it (0).
// All of it is worked out anew from the switch keys and the torso's own movement, so whatever an edit does to either, nothing jumps at a switch. Only a beginning that has no key
// to come from keeps its place in the file (`at`). One part of shared/base.mjs (docs/120-contract.md), used by both sides. How it works: docs/120-link.md.
import * as base from "./base.mjs";

const SAME = 1e-6, own = (o, k) => o !== undefined && o !== null && Object.hasOwn(o, k), idOf = (row) => `${row}.linked`, rowOf = (id) => id.slice(0, -7);
/** The parts that hang from the torso: what they are called, and the place of their joint on it. */
export const PARTS = { Neck: { name: "Head", part: "Head", joint: [0, 1, 0] }, RightShoulder: { name: "Right Arm", part: "Right Arm", joint: [1, .5, 0] }, LeftShoulder: { name: "Left Arm", part: "Left Arm", joint: [-1, .5, 0] }, RightHip: { name: "Right Leg", part: "Right Leg", joint: [1, -1, 0] }, LeftHip: { name: "Left Leg", part: "Left Leg", joint: [-1, -1, 0] } };
const LIMBS = Object.keys(PARTS);
export const ROWS = ["Root", ...LIMBS];
/** Frames of the way back to the joint: what a new switch has, and the most. */
export const AFTER = 10, MOST = 1000;
const WHERE = { position: 100000 }, ID = /^(?:Root|Neck|(?:Right|Left)(?:Shoulder|Hip))\.linked$/;
export const isId = (id) => ID.test(id);
export const nameOf = (row) => row === "Root" ? "Torso" : PARTS[row].name;

// --- places: { p, r }, r row by row, as the bundles have them; turns as [w, x, y, z] ---
const turn = (m, v) => [0, 3, 6].map((i) => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2]), length = (v) => Math.hypot(...v), minus = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, b) => { const q = turn(a.r, b.p), r = new Array(9); for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) r[i + j] = a.r[i] * b.r[j] + a.r[i + 1] * b.r[j + 3] + a.r[i + 2] * b.r[j + 6]; return { p: [a.p[0] + q[0], a.p[1] + q[1], a.p[2] + q[2]], r }; };
const inv = (a) => { const r = [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => a.r[i]); return { p: turn(r, a.p).map((v) => -v), r }; };
const unit = (q) => { const n = Math.hypot(...q); return n > 1e-9 ? q.map((v) => v / n) : [1, 0, 0, 0]; };
const quat = ([a, b, c, d, e, f, g, h, i]) => {
	const t = a + e + i, s = (x) => Math.sqrt(Math.max(0, x)) * 2; let q;
	if (t >= a && t >= e && t >= i) { const k = s(1 + t); q = [k / 4, (h - f) / k, (c - g) / k, (d - b) / k]; } else if (a >= e && a >= i) { const k = s(1 + a - e - i); q = [(h - f) / k, k / 4, (b + d) / k, (c + g) / k]; } else if (e >= i) { const k = s(1 + e - a - i); q = [(c - g) / k, (b + d) / k, k / 4, (f + h) / k]; } else { const k = s(1 + i - a - e); q = [(d - b) / k, (c + g) / k, (f + h) / k, k / 4]; }
	return unit(q[0] < 0 ? q.map((v) => -v) : q);
};
const matrix = ([w, x, y, z]) => [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
/** How far a turn goes, in degrees. */
const angle = (q) => 2 * Math.atan2(length(q.slice(1)), Math.abs(q[0])) * 180 / Math.PI;
const none = (d) => d === null || length(d.p) < 1e-7 && angle(quat(d.r)) < 1e-5;
/** The character stands with the middle of its torso here; it never moves. */
const HOME = { p: [0, 3, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
const neat = (v) => Number(v.toFixed(9)) + 0;
const kept = (on, cf) => ({ on, position: cf.p.map(neat), turn: quat(cf.r).map(neat) }), read = (at) => ({ p: [...at.position], r: matrix(unit(at.turn)) });
/** The same seen in a mirror that stands along the character's middle. */
const flipped = (cf) => ({ p: [-cf.p[0], cf.p[1], cf.p[2]], r: cf.r.map((v, i) => i === 1 || i === 2 || i === 3 || i === 6 ? -v : v) });

// --- the switch ---
/** The row that says whether a part is linked: its own, else the torso's; null when there is none. */
export const leads = (doc, row) => own(doc.links, row) ? row : own(doc.links, "Root") ? "Root" : null;
/** Whether it is linked at the beginning, and the moments at which that changes: { start, turns: [{ t, on }] }. */
function changes(doc, row) {
	const track = doc.tracks[idOf(row)]; if (!track?.length) return { start: (doc.statics[idOf(row)] ?? 1) !== 0, turns: [] };
	const start = track[0].v !== 0, turns = []; let is = start; for (const k of track) if (k.v !== 0 !== is) turns.push({ t: k.t, on: is = !is }); return { start, turns };
}
const NONE = Object.freeze({ start: true, turns: Object.freeze([]) }), states = (doc, row) => { const l = leads(doc, row); return l === null ? NONE : changes(doc, l); };
export function linkedAt(doc, row, t) { const { start, turns } = states(doc, row); let on = start; for (const c of turns) if (c.t <= t + SAME) on = c.on; return on; }

/**
 * The shift on its way back, `s` of 0 to 1 done: the turn evenly, the joint in a straight line. It moves with the torso, so that a body that walks on takes the part along.
 */
function between(d, s, joint) {
	const q = quat(d.r), half = Math.atan2(length(q.slice(1)), q[0]), sin = Math.sin(half), k = sin < 1e-9 ? 0 : Math.sin(half * (1 - s)) / sin, r = matrix(unit([Math.cos(half * (1 - s)), q[1] * k, q[2] * k, q[3] * k]));
	const from = mul(d, { p: joint, r }).p, there = joint.map((v, i) => from[i] + (v - from[i]) * s); return { p: minus(there, turn(r, joint)), r };
}
const soft = (x) => x * x * (3 - 2 * x);
/** The shift of a linked stretch at t; null when there is none (any more). */
function shiftAt(s, t, joint) { if (s.shift === null || s.back === 0) return s.shift; const x = (t - s.t) / s.back; return x >= 1 - SAME ? null : x <= 0 ? s.shift : between(s.shift, soft(x), joint); }

const worked = new WeakMap();
/** A part's stretches in order of time: { t, held } while it is unlinked, { t, shift, back } while it is linked (back: seconds of the way back, 0: it stays). Kept as long as the document. */
export function stretches(doc, row) {
	const l = leads(doc, row); if (l === null) return null;
	let all = worked.get(doc); if (!all) worked.set(doc, all = {}); if (all[row]) return all[row];
	const { start, turns } = changes(doc, l), { after, at } = doc.links[l], torso = (t) => base.torsoAt(doc, t), joint = PARTS[row]?.joint ?? [0, 0, 0], back = after / doc.comp.fps, list = [];
	list.push(start ? { t: -Infinity, shift: at?.on === "torso" ? read(at) : null, back: 0 } : { t: -Infinity, held: at?.on === "character" ? mul(HOME, read(at)) : torso(0) });
	for (const { t, on } of turns) {
		const was = list.at(-1), q = torso(t);
		if (on) { const d = mul(inv(q), was.held); list.push({ t, shift: none(d) ? null : d, back }); }
		else { const d = shiftAt(was, t, joint); list.push({ t, held: d === null ? q : mul(q, d) }); }
	}
	return all[row] = list;
}
const at = (list, t) => { let s = list[0]; for (const x of list) if (x.t <= t + SAME) s = x; return s; };
/** The place that takes over the torso's for this part; null while it hangs where it always did. */
function placeAt(doc, row, t, torso) {
	const list = stretches(doc, row); if (list === null) return null; const s = at(list, t); if (s.held) return s.held;
	const d = shiftAt(s, t, PARTS[row]?.joint ?? [0, 0, 0]); return d === null ? null : mul(torso(t), d);
}
/** The same, with the torso's own place where it has none. */
const hangsAt = (doc, row, t) => placeAt(doc, row, t, (u) => base.torsoAt(doc, u)) ?? base.torsoAt(doc, t);
/** How far a part is from its joint at t: { studs, turn (degrees) }; both 0 on the joint. */
export function offAt(doc, row, t) {
	const s = placeAt(doc, row, t, (u) => base.torsoAt(doc, u)); if (s === null) return { studs: 0, turn: 0 };
	const d = mul(inv(base.torsoAt(doc, t)), s), { joint } = PARTS[row]; return { studs: length(minus(mul(d, { p: joint, r: d.r }).p, joint)), turn: angle(quat(d.r)) };
}
/** From where to where a part is unlinked, and on its way back, for drawing: [{ from, to, back }]. */
export function spans(doc, row) {
	const list = stretches(doc, row) ?? [], out = []; if (!list.length) return out;
	list.forEach((s, i) => { const next = list[i + 1]?.t ?? Infinity; if (s.held) out.push({ from: s.t, to: next, back: false }); else if (s.shift) out.push({ from: s.t, to: s.back ? Math.min(next, s.t + s.back) : next, back: true }); }); return out;
}

// --- changing it: each gives a new document, or the same one ---
const cut = (o, k) => { const { [k]: _, ...rest } = o; return rest; };
const withEntry = (doc, row, entry) => ({ ...doc, links: { ...doc.links, [row]: entry } }), withAt = (doc, row, a) => { const e = doc.links[row]; return JSON.stringify(e.at) === JSON.stringify(a) ? doc : withEntry(doc, row, a === undefined ? { after: e.after } : { after: e.after, at: a }); };
export const keyOf = (t, on) => ({ t, v: on ? 1 : 0, inInterp: "hold", outInterp: "hold", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: false });
const setTrack = (doc, row, track) => ({ ...doc, tracks: { ...doc.tracks, [idOf(row)]: track }, statics: own(doc.statics, idOf(row)) ? cut(doc.statics, idOf(row)) : doc.statics });
const setStill = (doc, row, on) => ({ ...doc, tracks: own(doc.tracks, idOf(row)) ? cut(doc.tracks, idOf(row)) : doc.tracks, statics: { ...doc.statics, [idOf(row)]: on ? 1 : 0 } });
const hasKeys = (doc, row) => (doc.tracks[idOf(row)]?.length ?? 0) > 0;
/** A switch of its own for this row. It starts as what it followed until now, so nothing moves. */
export function add(doc, row, after) {
	if (own(doc.links, row)) return doc; const l = leads(doc, row);
	if (l === null) return setStill(withEntry(doc, row, { after: after ?? AFTER }), row, true);
	const d = withEntry(doc, row, { ...doc.links[l], ...after === undefined ? {} : { after } }), track = doc.tracks[idOf(l)]; return track?.length ? setTrack(d, row, track.map((k) => ({ ...k }))) : setStill(d, row, (doc.statics[idOf(l)] ?? 1) !== 0);
}
/** The switch taken away: a part follows the torso's again, the torso and everything that follows it is linked. */
export function remove(doc, rows) {
	let d = doc; for (const row of rows) if (own(d.links, row)) { const links = cut(d.links, row), n = { ...d, links, tracks: cut(d.tracks, idOf(row)), statics: cut(d.statics, idOf(row)) }; d = Object.keys(links).length ? n : cut(n, "links"); }
	return d;
}
export const all = (doc) => remove(doc, ROWS);
/** The place of a beginning without keys, so that everything stays where it is at t. */
function stillAt(doc, row, on, t) {
	const s = hangsAt(doc, row, t), d = setStill(doc, row, on); if (!on) return withAt(d, row, kept("character", mul(inv(HOME), s)));
	const shift = mul(inv(base.torsoAt(doc, t)), s); return withAt(d, row, none(shift) ? undefined : kept("torso", shift));
}
/** Of these rows, those whose switch is meant: beside the torso only a part with a switch of its own, the others follow it. */
export const meant = (doc, rows) => rows.includes("Root") ? rows.filter((r) => r === "Root" || own(doc.links, r)) : rows;
/** The switch turned at t: a key where the row has keys, else for the whole animation. Everything stays where it is at t. `tidy`: a row that says nothing any more goes. */
export function flip(doc, rows, t, on, tidy = false) {
	for (const row of rows) {
		if (linkedAt(doc, row, t) === on && (own(doc.links, row) || on)) continue; let d = add(doc, row);
		if (hasKeys(d, row)) { const k = keyOf(t, on); d = started(doc, setTrack(d, row, [...d.tracks[idOf(row)].filter((x) => Math.abs(x.t - t) > SAME), k].sort((a, b) => a.t - b.t)), row); }
		else { d = stillAt(d, row, on, t); if (tidy && on && d.links[row].at === undefined && (row === "Root" || !own(d.links, "Root"))) d = remove(d, [row]); }
		doc = d;
	}
	return doc;
}
/** The switch turned at t with a key, whatever the row had: as it was until t, and this way from there on. */
export function hold(doc, rows, t, on = false) {
	for (const row of rows) {
		if (linkedAt(doc, row, t) === on && (on || own(doc.links, row) && hasKeys(doc, row))) continue; const d = add(doc, row);
		if (hasKeys(d, row)) { doc = flip(d, [row], t, on); continue; } const start = linkedAt(d, row, 0);
		doc = edited(doc, setTrack(d, row, t > SAME && start !== on ? [keyOf(0, start), keyOf(t, on)] : [keyOf(0, on)]));
	}
	return doc;
}
/** The switch one way for the whole animation, without keys: everything stays where it is at t. */
export function whole(doc, rows, t, on) { for (const row of rows) { doc = stillAt(add(doc, row), row, on, t); if (on && doc.links[row].at === undefined && (row === "Root" || !own(doc.links, "Root"))) doc = remove(doc, [row]); } return doc; }
/** Frames of the way back, for these rows. */
export function setAfter(doc, rows, n) { const v = Math.min(MOST, Math.max(0, Math.round(n))); for (const row of rows) if (own(doc.links, row) && doc.links[row].after !== v) doc = withEntry(doc, row, { ...doc.links[row], after: v }); return doc; }
/** Return to Joint: a shift that stays goes. With keys the way back does it, without keys at once. */
export function toJoint(doc, rows) {
	for (const row of rows) {
		if (!own(doc.links, row)) continue; if (doc.links[row].at?.on === "torso") doc = withAt(doc, row, undefined);
		if (hasKeys(doc, row)) { if (doc.links[row].after === 0) doc = setAfter(doc, [row], AFTER); } else if (linkedAt(doc, row, 0) && (row === "Root" || !own(doc.links, "Root"))) doc = remove(doc, [row]);
	}
	return doc;
}

// --- after an edit ---
const sameKey = (a, b) => Math.abs(a.t - b.t) <= SAME && a.v === b.v;
/** A first key that turns the switch says nothing about the time before it: that stays as it was, with a key at the beginning. Only for a key that is new: one that became the first because others went has the word. */
function started(before, doc, row) {
	const track = doc.tracks[idOf(row)]; if (!track?.length || track[0].t <= SAME) return doc; const { start } = states(before, row); if (track[0].v !== 0 === start) return doc;
	const l = leads(before, row), was = l === null ? undefined : before.tracks[idOf(l)]; if (was?.some((k) => sameKey(k, track[0]))) return doc; return setTrack(doc, row, [keyOf(0, start), ...track]);
}
/** The place of the beginning, kept when it is unlinked and has no other to come from; dropped when it means nothing any more. */
function begun(before, doc, row) {
	const { start, turns } = changes(doc, row), e = doc.links[row], keys = hasKeys(doc, row), was = leads(before, row), old = states(before, row), last = old.turns.filter((c) => c.on === start).at(-1)?.t ?? 0;
	if (!start) return e.at?.on === "character" ? doc : withAt(doc, row, kept("character", mul(inv(HOME), hangsAt(before, row, keys ? doc.tracks[idOf(row)][0].t : last))));
	if (e.at?.on === "character") { if (keys || turns.length) return withAt(doc, row, undefined); const d = mul(inv(base.torsoAt(doc, 0)), mul(HOME, read(e.at))); return withAt(doc, row, none(d) ? undefined : kept("torso", d)); }
	// the stopwatch went off where a shift was to stay
	if (e.at === undefined && !keys && e.after === 0 && was !== null && hasKeys(before, was)) { const s = at(stretches(before, row), last); if (s.shift) return withAt(doc, row, kept("torso", s.shift)); }
	return doc;
}
export function edited(before, doc) {
	if (doc.links === undefined) return doc;
	const changed = ROWS.filter((r) => own(doc.links, r) && (doc.links[r] !== before.links?.[r] || doc.tracks[idOf(r)] !== before.tracks[idOf(r)] || doc.statics[idOf(r)] !== before.statics[idOf(r)]));
	for (const r of changed) doc = begun(before, started(before, doc, r), r); return doc;
}

// --- the part of base.mjs ---
const rows = new WeakMap(), PROP = Object.freeze({ id: "linked", label: "Linked", channels: Object.freeze([]) });
const RULE = Object.freeze({ hold: true, graph: false, label: "Linked", unit: "", field: Object.freeze({ step: 1, decimals: 0, suffix: "", min: 0, max: 1 }), on: Object.freeze([0, 1]), rest: 1 });
const other = (row) => /^(Right|Left)/.test(row) ? row.startsWith("Right") ? `Left${row.slice(5)}` : `Right${row.slice(4)}` : row, mirrorAt = (a) => a && kept(a.on, flipped(read(a)));
const channels = (row, p) => p.channels.length ? p.channels.map((c) => `${row}.${p.id}.${c}`) : [`${row}.${p.id}`];
const wordy = (list) => list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
/** "the legs", "the head and the right arm". */
export function named(list) {
	const has = (r) => list.includes(r), out = []; if (has("Neck")) out.push("the head");
	for (const [w, r, l] of [["arm", "RightShoulder", "LeftShoulder"], ["leg", "RightHip", "LeftHip"]]) if (has(r) && has(l)) out.push(`the ${w}s`); else if (has(r) || has(l)) out.push(`the ${has(r) ? "right" : "left"} ${w}`);
	return { text: wordy(out), many: out.length > 1 || /s$/.test(out[0] ?? "") };
}
/** Parts that stand elsewhere at the end of the work area than at its beginning, while the torso is back: [{ row, studs, turn }]. The loop jumps there. */
export function loopGap(doc) {
	if (doc.links === undefined) return []; const [a, b] = doc.comp.workArea, out = [];
	for (const row of LIMBS) {
		if (leads(doc, row) === null) continue; const { joint } = PARTS[row], x = hangsAt(doc, row, a), y = placeBefore(doc, row, b), t = [base.torsoAt(doc, a), base.torsoAt(doc, b)], far = (p, q) => ({ studs: length(minus(mul(p, { p: joint, r: p.r }).p, mul(q, { p: joint, r: q.r }).p)), turn: angle(quat(mul(inv(p), q).r)) });
		const gap = far(x, y), body = far(...t); if (gap.studs > .01 + body.studs || gap.turn > .5 + body.turn) out.push({ row, ...gap });
	}
	return out;
}
/** The place a part has as t is reached, before a switch key that stands right there. */
function placeBefore(doc, row, t) { const list = stretches(doc, row), i = list.findIndex((s) => Math.abs(s.t - t) <= SAME); if (i < 1) return hangsAt(doc, row, t); const s = list[i - 1], d = s.held ? null : shiftAt(s, t, PARTS[row].joint), q = base.torsoAt(doc, t); return s.held ?? (d === null ? q : mul(q, d)); }

export const links = {
	name: "links", field: "links", isId,
	defs(doc, list) {
		if (doc.links === undefined) return list; let by = rows.get(list); if (!by) rows.set(list, by = new Map()); const key = Object.keys(doc.links).sort().join(" "); let l = by.get(key);
		if (!l) by.set(key, l = list.map((x) => own(doc.links, x.id) ? { ...x, props: [...x.props, PROP] } : x)); return l;
	},
	has: (doc, id) => isId(id) && own(doc.links, rowOf(id)),
	/** For a value from outside: a sentence when that part has no such switch. */
	missing: (doc, id) => own(doc.links, rowOf(id)) ? null : `${rowOf(id)} has no link switch yet: the op "link" gives it one`,
	rule: () => RULE,
	parse(raw, { scene, fail, tracks, statics }) {
		if (scene) fail("links: only an animation of a character has them");
		if (raw === null || typeof raw !== "object" || Array.isArray(raw)) fail("links must be an object"); const out = {};
		if (!Object.keys(raw).length) fail("links is empty: leave it out"); for (const row of Object.keys(raw)) if (!ROWS.includes(row)) fail(`links names ${row.slice(0, 60)}, which can't be unlinked`);
		for (const id of [...Object.keys(tracks ?? {}), ...Object.keys(statics ?? {})]) if (isId(id) && !own(raw, rowOf(id))) fail(`${id} has no entry in links`);
		for (const [row, e] of Object.entries(raw)) {
			const where = `links.${row}`; if (e === null || typeof e !== "object" || Array.isArray(e)) fail(`${where} must be an object`); for (const k of Object.keys(e)) if (k !== "after" && k !== "at") fail(`${where} has an unknown field ${k.slice(0, 60)}`);
			if (!Number.isInteger(e.after) || e.after < 0 || e.after > MOST) fail(`${where}.after must be a whole number from 0 to ${MOST}`);
			if (!own(tracks, idOf(row)) && !own(statics, idOf(row))) fail(`${where} has no row ${idOf(row)}`); out[row] = { after: e.after + 0 }; if (e.at === undefined) continue;
			const a = e.at; if (a === null || typeof a !== "object" || Array.isArray(a)) fail(`${where}.at must be an object`); for (const k of Object.keys(a)) if (!["on", "position", "turn"].includes(k)) fail(`${where}.at has an unknown field ${k.slice(0, 60)}`);
			if (a.on !== "character" && a.on !== "torso") fail(`${where}.at.on must be character or torso`);
			if (!Array.isArray(a.position) || a.position.length !== 3 || !a.position.every((v) => typeof v === "number" && Math.abs(v) <= WHERE.position)) fail(`${where}.at.position must be three numbers from -${WHERE.position} to ${WHERE.position}`);
			const n = Array.isArray(a.turn) && a.turn.length === 4 && a.turn.every((v) => typeof v === "number") ? Math.hypot(...a.turn) : 0; if (!(Math.abs(n - 1) <= .001)) fail(`${where}.at.turn must be four numbers of length 1`);
			out[row].at = { on: a.on, position: a.position.map((v) => v + 0), turn: a.turn.map((v) => (Math.abs(n - 1) < 1e-8 ? v : neat(v / n)) + 0) };
		}
		return out;
	},
	out: (v) => Object.fromEntries(ROWS.filter((r) => own(v, r)).map((r) => { const { after, at: a } = v[r]; return [r, { after, ...a === undefined ? {} : { at: { on: a.on, position: [...a.position], turn: [...a.turn] } } }]; })),
	check(doc, fail) {
		for (const row of Object.keys(doc.links ?? {})) {
			const id = idOf(row), track = doc.tracks[id] ?? [], bad = (v) => v !== 0 && v !== 1; if (!track.length && !own(doc.statics, id)) fail(`links.${row} has no row ${id}`);
			if (own(doc.statics, id) && bad(doc.statics[id]) || track.some((k) => bad(k.v))) fail(`${id} must be 1 (linked) or 0 (unlinked)`);
			track.forEach((k, i) => { if (k.inInterp !== "hold" || k.outInterp !== "hold") fail(`tracks.${id}[${i}] must be a Hold key`); });
		}
	},
	hangs(doc, t, h) {
		let q = null, out = null; const torso = (u) => u === t ? q ??= h.torsoAt(u) : h.torsoAt(u);
		for (const row of LIMBS) { const s = placeAt(doc, row, t, torso); if (s !== null) (out ??= {})[row] = s; } return out;
	},
	/** For the export: a part that is or was unlinked follows the torso's keys, since it is written as seen from the torso. */
	moves(doc, row, { from, to }) {
		if (!own(PARTS, row) || leads(doc, row) === null) return null; const list = stretches(doc, row), away = spans(doc, row).some((s) => s.from < to - SAME && s.to > from + SAME || s.from <= from && s.to >= to); if (!away) return null;
		const keys = list.slice(1).flatMap((s) => [s.t, ...s.shift && s.back ? [s.t + s.back] : []]), jumps = [];
		for (const [id, track] of Object.entries(doc.tracks)) if (/^(?:Root|Body)\./.test(id) && !base.apart(id)) track.forEach((k, i) => { keys.push(k.t); if (i && track[i - 1].outInterp === "hold" && track[i - 1].v !== k.v) jumps.push(k.t); });
		const by = base.moves(doc, "Root", { from, to }); return { keys: [...keys, ...by?.keys ?? []], jumps: [...jumps, ...by?.jumps ?? []] };
	},
	lost(doc, span = { from: 0, to: doc.comp.length }) {
		const off = LIMBS.filter((r) => leads(doc, r) !== null && links.moves(doc, r, span)); if (!off.length) return []; const { text, many } = named(off), T = text[0].toUpperCase() + text.slice(1), are = many ? "are" : "is", they = many ? "they" : "it", end = off.filter((r) => offAt(doc, r, span.to).studs > .05), out = [];
		out.push(`${T} ${are} unlinked for part of this animation. In Roblox ${they} ${many ? "get" : "gets"} keys of ${many ? "their" : "its"} own, so ${they} ${many ? "stay" : "stays"} where ${they} ${are} here. While the animation fades in or out, or plays together with another, ${they} can slide a little.`);
		out.push(`Walking and idling don't show on ${text} while this animation plays, if its priority is higher than theirs; with a lower one ${they} would leave ${many ? "their" : "its"} place.`);
		if (end.length) out.push(`It ends with ${named(end).text} away from the body. Bring the torso back before the end, or stop the animation with a fade time of 0.`);
		const gap = doc.comp.loop ? loopGap(doc) : []; if (gap.length) out.push(gapText(gap)); return out;
	},
	removed: remove,
	carried(doc, refs) { const mine = ROWS.filter((r) => own(doc.links, r) && refs.some((k) => k.id === idOf(r))); return mine.length ? Object.fromEntries(mine.map((r) => [r, { after: doc.links[r].after }])) : undefined; },
	pasted(doc, data, target) { for (const [row, { after }] of Object.entries(data)) { const to = rowOf(target(idOf(row))); if (ROWS.includes(to)) doc = add(doc, to, leads(doc, to) === null ? after : undefined); } return doc; },
	mirrored: (data) => Object.fromEntries(Object.entries(data).map(([r, v]) => [other(r), v])),
	/** Mirror Later: the other limb gets this one's way back; a beginning that is unlinked now comes from the end of the work area, so the loop closes. */
	otherSide(doc, from, to, { before, keyed }) {
		if (!own(before.links, from) || !own(PARTS, from) || from === to) return doc; const e = before.links[from], entry = { after: e.after, ...e.at ? { at: mirrorAt(e.at) } : {} };
		if (!keyed) return hasKeys(before, from) || own(doc.links, to) ? doc : setStill(withEntry(doc, to, entry), to, (before.statics[idOf(from)] ?? 1) !== 0);
		const d = withEntry(doc, to, entry), a = changes(before, from), b = changes(d, to); if (b.start) return entry.at?.on === "character" || a.start !== b.start ? withAt(d, to, undefined) : d;
		if (!a.start && JSON.stringify(a.turns) === JSON.stringify(b.turns)) return d; const loose = withAt(d, to, undefined); return b.turns.length ? withAt(loose, to, kept("character", mul(inv(HOME), hangsAt(loose, to, d.comp.workArea[1])))) : d;
	},
	/** Close the Loop puts a key with the first value at the end. A part linked again only there would jump: the key goes to where the way back still fits. */
	looped(doc, { workArea: [from, to] }) {
		const { fps } = doc.comp;
		for (const row of Object.keys(doc.links ?? {})) {
			const track = doc.tracks[idOf(row)] ?? [], i = track.findIndex((k) => Math.abs(k.t - to) <= SAME), last = track[i - 1]; if (i < 1 || track[i].v === 0 || last.v !== 0 || last.t < from - SAME) continue;
			const room = Math.round((to - last.t) * fps) - 1, n = Math.min(room, doc.links[row].after || AFTER); if (n < 1) continue; const t = Math.round((to - n / fps) * fps) / fps, next = [...track]; next[i] = { ...track[i], t }; doc = setTrack(doc, row, next); if (doc.links[row].after !== 0 && n < doc.links[row].after) doc = setAfter(doc, [row], n);
		}
		return doc;
	},
	/** Reverse Keys turns the end of an unlinked stretch into its beginning: that keeps the place the part had there. */
	settle(doc, before, how) {
		for (const row of Object.keys(doc.links ?? {})) if (own(before.links, row) && how?.at !== undefined && !changes(doc, row).start && changes(before, row).start) doc = withAt(doc, row, kept("character", mul(inv(HOME), hangsAt(before, row, how.at)))); return doc;
	},
	edited,
	/**
	 * Auto Key: the torso posed at t while parts are unlinked. Where its last key lies before the moment they came off, that moment gets one too, with the old value: else the way to the new pose
	 * would begin before it, the torso would stand elsewhere at that moment and take the parts along.
	 */
	recorded(before, doc, t, app) {
		if (doc.links === undefined || before.links === undefined) return doc; const off = new Set(LIMBS.map((r) => at(stretches(before, r) ?? [{}], t)).filter((s) => s.held && s.t > SAME && s.t < t - SAME).map((s) => s.t)); if (!off.size) return doc;
		const has = (id, u) => doc.tracks[id]?.some((k) => Math.abs(k.t - u) <= SAME); let out = doc;
		for (const l of app.layerDefs(doc)) if (l.id === "Root" || l.id === "Body") for (const ids of l.id === "Body" ? [l.props.flatMap((p) => channels(l.id, p))] : l.props.map((p) => channels(l.id, p))) {
			if (base.apart(ids[0]) || !ids.some((id) => doc.tracks[id] !== before.tracks[id] && has(id, t))) continue;
			// all of its axes get the key as soon as one of them has none from that moment on to t
			const keyed = ids.filter((id) => doc.tracks[id]?.length); for (const u of off) if (keyed.some((id) => !doc.tracks[id].some((k) => k.t > u - SAME && k.t < t - SAME))) for (const id of keyed) if (!has(id, u)) out = app.setValue(out, id, u, app.valueAt(before, id, u));
		}
		return out;
	},
	/**
	 * A pose that goes to another part (Mirror Pose, Paste Mirrored, Paste to Selected): the part stands to the torso as the first one did, also when only one of them hangs from it.
	 * how: { from: { doc, t }, t, pairs: [[from row, to row]], mirror, ids: which numbers were written, null for all }.
	 */
	posed(doc, { from, t, pairs, mirror, ids }, app) {
		if (doc.links === undefined && from.doc.links === undefined) return doc; const q0 = base.torsoAt(from.doc, from.t), q1 = base.torsoAt(doc, t), GROUPS = [["rotation", ["pitch", "yaw", "roll"]], ["slide", ["forward", "up", "out"]]];
		const joint = (d, row, u) => ({ angles: GROUPS[0][1].map((c) => app.valueAt(d, `${row}.rotation.${c}`, u)), slide: GROUPS[1][1].map((c) => app.valueAt(d, `${row}.slide.${c}`, u)) }); let out = doc;
		for (const [a, b] of pairs) {
			if (!own(PARTS, a) || !own(PARTS, b)) continue; const s0 = placeAt(from.doc, a, from.t, (u) => base.torsoAt(from.doc, u)), s1 = placeAt(doc, b, t, (u) => base.torsoAt(doc, u)); if (s0 === null && s1 === null) continue;
			const writes = GROUPS.map(([g, cs]) => [g, cs.map((c) => `${b}.${g}.${c}`)]).filter(([, l]) => ids === null || l.every((id) => ids.has(id))); if (!writes.some(([g]) => g === "rotation")) continue;
			const pose = app.restPose(); pose.joints[a] = joint(from.doc, a, from.t); const rel = mul(mul(inv(q0), s0 ?? q0), mul(inv(app.poseToWorld(app.restPose()).Torso), app.poseToWorld(pose)[PARTS[a].part])), want = mul(q1, mirror ? flipped(rel) : rel);
			const near = app.restPose(); near.joints[b] = joint(doc, b, t); const got = app.poseFromWorld({ ...app.poseToWorld(app.restPose()), Torso: s1 ?? q1, [PARTS[b].part]: want }, { near }).joints[b];
			for (const [g, l] of writes) l.forEach((id, i) => { const v = g === "rotation" ? got.angles[i] : got.slide[i]; if (Math.abs(v - app.valueAt(out, id, t)) > 1e-6) out = app.setValue(out, id, t, neat(v)); });
		}
		return out;
	}
};
/** "Right Leg ends 0.4 studs off its joint, so the loop jumps." */
export function gapText(gap) { const { row, studs, turn: deg } = gap[0], more = gap.length - 1; return `${nameOf(row)}${more ? ` and ${more === 1 ? nameOf(gap[1].row) : `${more} more parts`} end` : " ends"} ${studs > .01 ? `${Number(studs.toFixed(2))} studs` : `${Number(deg.toFixed(1))}°`} from where ${more ? "they begin" : "it begins"}, so the loop jumps.`; }
