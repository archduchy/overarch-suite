// Shake: random movement on top of a part's keyframes, for both sides. The keys stay as they are; what is seen is the value plus the shake.
// `doc.shakes` (there only when something is shaken) is { "<row>": { on, seed, loop, position: [[amplitude, frequency] for X, Y, Z], rotation: the same } }.
// The amplitude and frequency of the whole shake are two ordinary properties of the row, so they can have keys: `<row>.shakeAmplitude` in percent (shown and typed as a plain number, 1 for 100: see PER) and
// `<row>.shakeFrequency` in shakes a second. `skips` (only after frames were put in or taken out before a shake) keeps its movement: see settle(). How it works and why: docs/shake.md. Numbers only, no Math.random: the same file always moves the same.
let app = null;
export const LIMITS = { amplitude: [0, 10000], frequency: [0, 60], times: [0, 10], seed: [0, 999999], position: 100, pixels: 10000, rotation: 360, keys: 200000, skips: 10000, skipped: 1e6 };
export const FIRST = { amplitude: 100, frequency: 6 };
const AMP = "shakeAmplitude", FREQ = "shakeFrequency", GROUPS = ["position", "rotation"], XYZ = ["x", "y", "z"], NONE = Object.freeze([null, null, null]);
export const ampOf = (row) => `${row}.${AMP}`, freqOf = (row) => `${row}.${FREQ}`;
export const isShakeId = (id) => id.endsWith(`.${AMP}`) || id.endsWith(`.${FREQ}`);
/** A file keeps the amplitude in percent; everywhere it is seen or typed it is a plain number, 1 for 100 percent. This is the one place that says so: how many of the file's units one shown unit is. */
const PER = 100;
export const perOf = (id) => id.endsWith(`.${AMP}`) ? PER : 1;
/** A shown number as the file has it, without the last digits that a multiplication brings (0.07 is 7, not 7.000000000000001), and back. */
export const toFile = (id, v) => perOf(id) === 1 ? v : Number((v * PER).toPrecision(12)) + 0;
export const toShown = (id, v) => perOf(id) === 1 ? v : v / PER;
const shownTracks = new WeakMap(), eased = (k, f) => ({ ...k, inEase: { ...k.inEase, speed: k.inEase.speed * f }, outEase: { ...k.outEase, speed: k.outEase.speed * f } });
/** A track in shown units, for the graph; the same track gives the same one again. */
export function shownTrack(id, track) {
	if (!track || perOf(id) === 1) return track;
	let t = shownTracks.get(track); if (!t) shownTracks.set(track, t = track.map((k) => ({ ...eased(k, 1 / PER), v: k.v / PER }))); return t;
}
/** The track `next` that was made from shownTrack(id, start) by changing eases only, as the file has it: the values, and keys that weren't touched, stay exactly as they were. */
export const fileTrack = (id, start, next) => { if (perOf(id) === 1) return next; const was = shownTrack(id, start); return next.map((k, i) => JSON.stringify(k) === JSON.stringify(was[i]) ? start[i] : { ...eased(k, PER), v: start[i].v }); };
/** How the two are shown and dragged, and what they may be, in shown units; `file`: see PER. */
export const fieldOf = (id) => id.endsWith(`.${AMP}`) ? { step: .01, decimals: 2, suffix: "", unit: "", file: PER, min: LIMITS.amplitude[0] / PER, max: LIMITS.amplitude[1] / PER } : { step: .05, decimals: 2, suffix: "", unit: "a second", min: LIMITS.frequency[0], max: LIMITS.frequency[1] };
const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v)), own = (o, k) => o !== undefined && Object.hasOwn(o, k);
const isScene = (doc) => doc.kind === "scene", isFlat = (doc) => doc.stage !== undefined;

// --- which numbers of a part are shaken ---
const PITCH = ["pitch", "yaw", "roll"], six = (row, position, rotation) => ({ position, rotation, all: [...position, ...rotation] });
const LIMB = (row) => six(row, [`${row}.slide.out`, `${row}.slide.up`, `${row}.slide.forward`], PITCH.map((c) => `${row}.rotation.${c}`));
/** An R6 character: the torso is "Root", which moves the whole body with it. */
const R6 = {
	Root: six("Root", ["Body.Side", "Body.Lift", "Body.Forward"], PITCH.map((c) => `Root.rotation.${c}`)),
	...Object.fromEntries(["Neck", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip"].map((r) => [r, LIMB(r)])),
	Weapon: six("Weapon", XYZ.map((c) => `Weapon.offset.${c}`), PITCH.map((c) => `Weapon.rotation.${c}`))
};
const byDef = new WeakMap();
/** What of a row can move, from its properties: X, Y and Z of the place and of the turn, null where it has none. */
function channelsOf(def, scene) {
	if (!scene) return own(R6, def.id) ? R6[def.id] : null;
	let c = byDef.get(def); if (c) return c;
	const has = (p) => def.props.find((x) => x.id === p), three = (p) => { const x = has(p); return x ? XYZ.map((c) => x.channels.includes(c) ? `${def.id}.${p}.${c}` : null) : [...NONE]; };
	const turn = has("rotation"), rotation = has("facing") ? [null, `${def.id}.facing`, null] : turn && !turn.channels.length ? [null, null, `${def.id}.rotation`] : three("rotation");
	byDef.set(def, c = six(def.id, three("position"), rotation)); return c;
}
/** { position: [id or null, 3 times], rotation: the same, all }, or null for a row that is no part of its own ("Body" is the torso's). */
export function partOf(doc, row) { const d = app.layerDefs(doc).find((x) => x.id === row); return d ? channelsOf(d, isScene(doc)) : null; }
/** The row a shake of this one belongs to. */
export const rowFor = (doc, row) => !isScene(doc) && row === "Body" ? "Root" : row;
const where = new Map(), R6_IDS = new Map(Object.entries(R6).flatMap(([row, c]) => c.all.map((id, n) => [id, { row, n }])));
/** Which row and which of its six numbers this is; null for everything that is never shaken (sizes, zoom, the point the camera looks at …). */
export function spot(id) {
	let s = where.get(id); if (s !== undefined) return s;
	s = R6_IDS.get(id) ?? null;
	if (!s) {
		const dot = id.indexOf("."), row = id.slice(0, dot), p = id.slice(dot + 1), m = /^(position|rotation)\.([xyz])$/.exec(p);
		s = m ? { row, n: (m[1] === "position" ? 0 : 3) + XYZ.indexOf(m[2]) } : p === "rotation" ? { row, n: 5 } : p === "facing" ? { row, n: 4 } : null;
	}
	if (where.size > 50000) where.clear();
	where.set(id, s); return s;
}

// --- the movement ---
const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ h >>> 16) >>> 0; };
const text = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h; };
const at = (base, k, salt) => mix(base + Math.imul(k, 0x9e3779b1) + salt | 0) / 4294967296;
/** Goes slowly up and down between -1 and 1, once in `every` half shakes. */
const drift = (base, x, every, round) => { const c = x / every, k = Math.floor(c), u = c - k, v = (i) => 2 * at(base, round ? (i % round + round) % round : i, 0x6c8e95) - 1, a = v(k); return a + (v(k + 1) - a) * u * u * (3 - 2 * u); };
/**
 * The movement itself, -1 to 1: from side to side, twice a shake, to a random height each time and at slightly random moments, and softly in between
 * (it stands still for a moment at each end). So it never jumps and never wanders off. It also runs a little ahead and behind over some shakes: without
 * that, two axes of the same frequency would go on moving together for ever. x: half shakes; round: after how many it begins again (0: never).
 */
export function wave(base, x, round = 0) {
	const cells = round ? Math.max(1, Math.floor(round / 8)) : 0; x += 1.2 * drift(base, x, round ? round / cells : 8, cells);
	const k = Math.floor(x), n = (i) => round ? (i % round + round) % round : i, place = (i) => i + (at(base, n(i), 0x51ed27) - .5) * .4, high = (i) => (n(i) & 1 ? -1 : 1) * (.2 + .8 * at(base, n(i), 0x2f6b1d));
	let i = k; const here = place(k); if (x < here) i = k - 1; else if (x >= place(k + 1)) i = k + 1;
	const a = i === k ? here : place(i), u = Math.min(1, Math.max(0, (x - a) / (place(i + 1) - a))), h = high(i);
	return h + (high(i + 1) - h) * u * u * (3 - 2 * u);
}

const two = (a, b, t) => app.valueAt({ tracks: { x: [a, b] }, statics: {} }, "x", t), G = Math.sqrt(.6) / 2;
/** Shakes gone by between two moments near each other. */
const sum = (a, b, x, y, most) => { const d = y - x, f = (k) => clamp(two(a, b, x + d * k), [0, most]); return d * (5 * f(.5 - G) + 8 * f(.5) + 5 * f(.5 + G)) / 18; };
const tables = new WeakMap();
/** The frequency summed up over time, piece by piece, so that any moment is found at once. Kept as long as the keys are the same. */
function tableOf(track, most) {
	let all = tables.get(track); if (!all) tables.set(track, all = new Map());
	let l = all.get(most); if (l) return l;
	l = []; let gone = 0;
	for (let i = 0; i + 1 < track.length; i++) {
		const a = track[i], b = track[i + 1], d = b.t - a.t; if (!(d > 0)) continue;
		const plain = a.outInterp === "hold" || a.outInterp === "linear" && b.inInterp === "linear" && Math.min(a.v, b.v) >= 0 && Math.max(a.v, b.v) <= most, n = plain ? 1 : Math.min(64, Math.max(8, Math.ceil(d * 30)));
		for (let k = 0; k < n; k++) { const x = a.t + d * k / n, y = k + 1 < n ? a.t + d * (k + 1) / n : b.t; l.push({ a, b, x, y, gone }); gone += sum(a, b, x, y, most); }
	}
	l.all = gone; if (all.size > 12) all.clear(); all.set(most, l); return l;
}
/** How many shakes there were from 0 to t. most: a frequency above it counts as that. */
export function gone(track, still, most, t) {
	if (!track?.length) return clamp(still, [0, most]) * t;
	const first = track[0], last = track[track.length - 1], lead = clamp(first.v, [0, most]);
	if (t <= first.t) return lead * t;
	const l = tableOf(track, most), before = lead * first.t;
	if (t >= last.t) return before + l.all + clamp(last.v, [0, most]) * (t - last.t);
	let a = 0, b = l.length - 1; while (a < b) { const m = a + b + 1 >> 1; if (l[m].x <= t) a = m; else b = m - 1; }
	const p = l[a]; return before + p.gone + sum(p.a, p.b, p.x, Math.min(t, p.y), most);
}
/** More shakes a second than this can't be seen at `fps` pictures a second: it would only flicker. */
export const mostAt = (fps) => fps / 3;

const skips = new WeakMap(), quiet = (doc, row, t) => clamp(app.valueAt(doc, ampOf(row), t), LIMITS.amplitude) <= 1e-6;
/** The skips of a shake that count: those where its strength is 0. Anywhere else one would be seen as a jump, so after a change of the strength's keys it is left out. */
function skipsOf(doc, row, rec) {
	const amp = doc.tracks[ampOf(row)], freq = doc.tracks[freqOf(row)], still = doc.statics[freqOf(row)] ?? 0; let s = skips.get(rec);
	if (!s || s.amp !== amp || s.freq !== freq || s.still !== still || s.row !== row) skips.set(rec, s = { amp, freq, still, row, sums: new Map(), list: rec.skips && amp?.length ? rec.skips.filter(([t]) => quiet(doc, row, t)) : [] });
	return s;
}
/** How many shakes the skips up to t leave out. An axis that is slowed down to `most` leaves out as much less. */
function skipped(doc, row, rec, most, t) {
	const s = skipsOf(doc, row, rec), l = s.list; if (!l.length || (t += 1e-6) < l[0][0]) return 0;
	let sums = s.sums.get(most);
	if (!sums) { let n = 0; if (s.sums.size > 12) s.sums.clear(); s.sums.set(most, sums = l.map(([at, by]) => { const f = app.valueAt(doc, freqOf(row), at); return n += f > most ? by * most / f : by; })); }
	let a = 0, b = l.length - 1; while (a < b) { const m = a + b + 1 >> 1; if (l[m][0] <= t) a = m; else b = m - 1; } return sums[a];
}

const plans = new WeakMap();
/** What the seed, the part and the axis make of it: each axis has numbers of its own, so nothing moves in step and no part changes another. */
function planOf(rec, row) {
	let p = plans.get(rec); if (p?.row === row) return p;
	const h = mix(text(row) ^ Math.imul(rec.seed + 1, 0x9e3779b1)); plans.set(rec, p = { row, axis: Array.from({ length: 6 }, (_, n) => { const base = mix(h + Math.imul(n + 1, 0x27d4eb2f) | 0) | 0; return { base, from: 2 * at(base, 0, 0x7a11) }; }) }); return p;
}
let last = { doc: null, row: "", t: NaN, a: 0 };
const strength = (doc, row, t) => { if (last.doc !== doc || last.row !== row || last.t !== t) last = { doc, row, t, a: clamp(app.valueAt(doc, ampOf(row), t), LIMITS.amplitude) / PER }; return last.a; };
/** How much the shake adds to this number at t: 0 when it isn't shaken. */
export function offsetAt(doc, id, t) {
	if (doc.shakes === undefined) return 0;
	const s = spot(id); if (s === null || !own(doc.shakes, s.row)) return 0;
	const rec = doc.shakes[s.row], [size, times] = s.n < 3 ? rec.position[s.n] : rec.rotation[s.n - 3];
	if (!rec.on || size === 0 || times === 0) return 0;
	const a = strength(doc, s.row, t); if (a === 0) return 0;
	const id2 = freqOf(s.row), track = doc.tracks[id2], still = doc.statics[id2] ?? 0, cap = mostAt(doc.comp.fps), most = cap / times, { base, from } = planOf(rec, s.row).axis[s.n];
	const run = (x, upTo = x) => gone(track, still, most, x) - (rec.skips === undefined ? 0 : skipped(doc, s.row, rec, most, upTo));
	if (!rec.loop) { if (!track?.length && still <= 0) return 0; return size * a * wave(base, from + 2 * times * run(t)); }
	// a loop: a whole number of shakes from the start of the work area to its end, then the same again
	const [x, y] = doc.comp.workArea, d = y - x; if (!(d > 0)) return 0;
	// a skip right on one of its ends still belongs to what comes after that end
	let on = run, start = on(x, x - 2e-6), whole = times * (on(y, y - 2e-6) - start);
	// a work area so small that its skips leave nothing of it goes on without them
	if (!(whole > 1e-9) && rec.skips !== undefined) { on = (z) => gone(track, still, most, z); start = on(x); whole = times * (on(y) - start); } if (!(whole > 1e-9)) return 0;
	const n = Math.max(1, Math.min(Math.round(whole + 1e-6), Math.floor(cap * d + 1e-9))), u = t >= x && t <= y ? t : x + ((t - x) % d + d) % d;
	return size * a * wave(base, from + 2 * n * times * (on(u) - start) / whole, 2 * n);
}
/** Whether this row's shake is on and does anything on some axis. */
export const moving = (doc, row) => own(doc.shakes, row) && doc.shakes[row].on && [...doc.shakes[row].position, ...doc.shakes[row].rotation].some(([a, f]) => a !== 0 && f !== 0);
/** What is seen: the value of the keys with the shake on it. */
export const shownAt = (doc, id, t) => doc.shakes === undefined ? app.valueAt(doc, id, t) : app.valueAt(doc, id, t) + offsetAt(doc, id, t);
/** The other way round: what the keys must say so that `v` is seen. A value that stays the same stays the very same number. */
export function under(doc, id, t, v) {
	const by = offsetAt(doc, id, t); if (by === 0) return v;
	const was = app.valueAt(doc, id, t); return Math.abs(v - by - was) < 1e-9 ? was : Number((v - by).toPrecision(12)) + 0;
}
export const setShown = (doc, id, t, v) => app.setValue(doc, id, t, under(doc, id, t, v));
/** The same project without its shakes, to look at what is under them. Never to be kept. */
export const bare = (doc) => { if (doc.shakes === undefined) return doc; const { shakes, ...d } = doc; return d; };

// --- the two properties, as rows of the timeline ---
const shaken = new WeakMap(), PROPS = [{ id: AMP, label: "Shake Amplitude", channels: [] }, { id: FREQ, label: "Shake Frequency", channels: [] }];
export const defs = (shakes, list) => list.map((d) => { if (!own(shakes, d.id)) return d; let s = shaken.get(d); if (!s) shaken.set(d, s = { ...d, props: [...d.props, ...PROPS] }); return s; });
export const has = (doc, id) => doc.shakes !== undefined && isShakeId(id) && own(doc.shakes, id.slice(0, id.lastIndexOf(".")));
const idsOf = (rows) => rows.flatMap((r) => [ampOf(r), freqOf(r)]);

// --- the file ---
export const SCHEMA = 3, FLAT_SCHEMA = 4;
const isObj = (x) => typeof x === "object" && x !== null && !Array.isArray(x), inside = (v, [a, b]) => typeof v === "number" && v >= a && v <= b;
/** The most one axis may have. */
export const mostOf = (flat, group) => group === "rotation" ? LIMITS.rotation : flat ? LIMITS.pixels : LIMITS.position;
/** One shake, every number checked. can: channelsOf() of its row. */
export function checkOne(x, can, flat, at, fail) {
	if (!isObj(x)) fail(`${at} must be an object`);
	for (const k of Object.keys(x)) if (!["on", "seed", "loop", "skips", ...GROUPS].includes(k)) fail(`unknown field ${at}.${k}`);
	for (const k of ["on", "loop"]) if (typeof x[k] !== "boolean") fail(`${at}.${k} must be true or false`);
	if (!Number.isSafeInteger(x.seed) || !inside(x.seed, LIMITS.seed)) fail(`${at}.seed must be a whole number from 0 to ${LIMITS.seed[1]}`);
	const out = { on: x.on, seed: x.seed + 0, loop: x.loop };
	for (const g of GROUPS) {
		if (!Array.isArray(x[g]) || x[g].length !== 3) fail(`${at}.${g} must be a list of X, Y and Z`);
		out[g] = x[g].map((p, i) => {
			const w = `${at}.${g}[${i}]`, most = mostOf(flat, g);
			if (!Array.isArray(p) || p.length !== 2) fail(`${w} must be an amplitude and a frequency`);
			if (!inside(p[0], [0, most])) fail(`${w}: the amplitude must be a number from 0 to ${most}`);
			if (!inside(p[1], LIMITS.times)) fail(`${w}: the frequency must be a number from 0 to ${LIMITS.times[1]}`);
			if (p[0] !== 0 && can[g][i] === null) fail(`${w}: this part can't ${g === "rotation" ? "turn" : "move"} that way`);
			return [p[0] + 0, p[1] + 0];
		});
	}
	if (x.skips !== undefined) {
		if (!Array.isArray(x.skips) || !x.skips.length || x.skips.length > LIMITS.skips) fail(`${at}.skips must be a list of 1 to ${LIMITS.skips} skips`);
		out.skips = x.skips.map((p, i) => {
			if (!Array.isArray(p) || p.length !== 2 || !inside(p[0], [0, 3600]) || !inside(p[1], [-LIMITS.skipped, LIMITS.skipped]) || i && !(p[0] > x.skips[i - 1][0])) fail(`${at}.skips[${i}] must be a time and a number of shakes, in order of time`);
			return [p[0] + 0, p[1] + 0];
		});
	}
	return out;
}
/** `shakes` of a file. list: the rows the project has. Gives what the document holds. */
export function parse(x, list, scene, flat, fail) {
	if (!isObj(x)) fail("shakes is missing or not an object");
	const by = new Map(list.map((d) => [d.id, d])), rows = Object.entries(x); if (!rows.length) fail("shakes must hold a shake");
	return Object.fromEntries(rows.map(([row, r]) => { const d = by.get(row), can = d && channelsOf(d, scene); if (!can) fail(`shakes names ${JSON.stringify(row.slice(0, 60))}, which can't be shaken`); return [row, checkOne(r, can, flat, `shakes.${row}`, fail)]; }));
}
/** A file that leaves out an amplitude or a frequency means the first one, not 0. */
export function filled(shakes, tracks, statics) {
	const out = { ...statics };
	for (const row of Object.keys(shakes)) for (const [id, v] of [[ampOf(row), FIRST.amplitude], [freqOf(row), FIRST.frequency]]) if (!(id in out) && !tracks[id]?.length) out[id] = v;
	return out;
}
/** As it goes into the file: always in the same order. */
export const out = (shakes) => Object.fromEntries(Object.keys(shakes).sort((a, b) => a < b ? -1 : a > b ? 1 : 0).map((row) => { const s = shakes[row]; return [row, { on: s.on, seed: s.seed, loop: s.loop, position: s.position.map((p) => [...p]), rotation: s.rotation.map((p) => [...p]), ...s.skips ? { skips: s.skips.map((p) => [...p]) } : {} }]; }));

// --- changing it: each gives a new doc, or the same one when nothing changes ---
/** What a new shake has on each axis, by the kind of part: enough to be seen at once, and not more than a tremble. */
export function firstOf(doc, row) {
	const can = partOf(doc, row); if (!can) return null;
	let place = .1, turn = [3, 3, 3];
	if (!isScene(doc)) [place, turn] = row === "Root" ? [.05, [1.5, 1.5, 1.5]] : row === "Weapon" ? [.03, [4, 4, 4]] : [.04, [5, 3, 5]];
	else if (isFlat(doc)) [place, turn] = doc.stage.pixel ? [1, [0, 0, 0]] : [Number((doc.stage.width * .006).toPrecision(2)), [0, 0, 1.5]];
	else { const l = doc.layers.find((x) => x.id === row); if (!l) [place, turn] = [0, [5, 5, 5]]; else if (l.kind === "camera") turn = [1, 1, 1]; else if (l.kind === "precomp") turn = [0, 2, 0]; }
	const list = (g, v) => can[g].map((id, i) => [id === null ? 0 : v[i], 1]);
	return { position: list("position", [place, place, place]), rotation: list("rotation", turn) };
}
/** Which of these rows can be shaken at all. */
export const shakable = (doc, rows) => [...new Set(rows.map((r) => rowFor(doc, r)))].filter((r) => partOf(doc, r)?.all.some((id) => id !== null));
/** A shake on every one of these rows that has none yet. */
export function add(doc, rows, { seed = 1, loop = doc.comp.loop === true } = {}) {
	const fresh = shakable(doc, rows).filter((r) => !own(doc.shakes, r)); if (!fresh.length) return doc;
	const statics = { ...doc.statics }; for (const r of fresh) { statics[ampOf(r)] = FIRST.amplitude; statics[freqOf(r)] = Math.min(FIRST.frequency, mostAt(doc.comp.fps)); }
	return { ...doc, statics, shakes: { ...doc.shakes, ...Object.fromEntries(fresh.map((r) => [r, { on: true, seed: clamp(Math.round(seed), LIMITS.seed), loop, ...firstOf(doc, r) }])) } };
}
/** Changes in the shakes of these rows. change(record, row) gives the new record or the same. */
export function edit(doc, rows, change) {
	let some = false; const next = { ...doc.shakes };
	for (const r of rows) if (own(doc.shakes, r)) { const n = change(doc.shakes[r], r); if (n !== doc.shakes[r]) { next[r] = n; some = true; } }
	return some ? { ...doc, shakes: next } : doc;
}
/** One number of one axis. which: 0 the amplitude, 1 the frequency. */
export const setAxis = (doc, rows, group, i, which, v) => edit(doc, rows, (s, r) => {
	if (partOf(doc, r)?.[group][i] == null || s[group][i][which] === v) return s;
	return { ...s, [group]: s[group].map((p, n) => n === i ? which ? [p[0], v] : [v, p[1]] : p) };
});
/** Without the shakes of these rows, and without the keys that were theirs. */
export function remove(doc, rows) {
	const gone = new Set(rows.filter((r) => own(doc.shakes, r))); if (!gone.size) return doc;
	const { shakes, ...d } = doc, left = Object.fromEntries(Object.entries(shakes).filter(([r]) => !gone.has(r))), ids = new Set(idsOf([...gone])), less = (o) => Object.fromEntries(Object.entries(o).filter(([id]) => !ids.has(id)));
	return { ...d, tracks: less(d.tracks), statics: less(d.statics), ...Object.keys(left).length ? { shakes: left } : {} };
}

const HAIR = 1e-6, key = (t, v, hold) => ({ t, v, inInterp: "linear", outInterp: hold ? "hold" : "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true });
/** As few of these points as give the same line within `near`: places in the list. */
export function fewer(ts, vs, near) {
	const keep = new Set([0, ts.length - 1]);
	for (const todo = [[0, ts.length - 1]]; todo.length;) {
		const [a, b] = todo.pop(); let worst = near, w = -1;
		for (let i = a + 1; i < b; i++) { const e = Math.abs(vs[a] + (vs[b] - vs[a]) * (ts[i] - ts[a]) / (ts[b] - ts[a]) - vs[i]); if (e > worst) { worst = e; w = i; } }
		if (w > 0) { keep.add(w); todo.push([a, w], [w, b]); }
	}
	return [...keep].sort((x, y) => x - y);
}
/**
 * The shakes of these rows as ordinary keyframes, and the shakes gone. What is seen stays the same at every frame (to a hair: a thousandth of a stud, a
 * twentieth of a degree or a pixel). A sentence when that would be too many keys. A shake that is switched off is left as it is.
 */
export function toKeys(doc, rows) {
	const on = rows.filter((r) => own(doc.shakes, r) && doc.shakes[r].on), { fps, length } = doc.comp, frames = Math.floor(length * fps + HAIR), tracks = { ...doc.tracks }, statics = { ...doc.statics }; let count = 0;
	if (!on.length) return doc;
	for (const row of on) for (const [n, id] of partOf(doc, row).all.entries()) {
		const rec = doc.shakes[row], [size, times] = n < 3 ? rec.position[n] : rec.rotation[n - 3]; if (id === null || size === 0 || times === 0) continue;
		const old = doc.tracks[id] ?? [], near = n > 2 ? .05 : isFlat(doc) ? .05 : .001, jump = new Set(old.filter((k, i) => i && old[i - 1].outInterp === "hold").map((k) => k.t));
		const all = [...old.map((k) => k.t), ...Array.from({ length: frames + 1 }, (_, f) => f / fps)].sort((a, b) => a - b), ts = []; let part = [], keys = [];
		for (const t of all) { const l = ts.length - 1; if (l >= 0 && t - ts[l] < HAIR) { if (jump.has(t)) ts[l] = t; } else ts.push(t); }
		// a held value ends in a jump: the last frame before it is held until then
		const close = (hold) => { const vs = part.map((t) => shownAt(doc, id, t)), k = fewer(part, vs, near); k.forEach((i, m) => keys.push(key(part[i], Number(vs[i].toPrecision(9)) + 0, hold && m === k.length - 1))); part = []; };
		for (const t of ts) { if (part.length && jump.has(t)) close(true); part.push(t); }
		close(false); if ((count += keys.length) > LIMITS.keys) return `That would be more than ${LIMITS.keys.toLocaleString("en-US")} keyframes. Turn fewer parts into keyframes at once, or make the shake slower.`;
		if (keys.every((k) => k.v === keys[0].v) && !old.length) continue;
		tracks[id] = keys; delete statics[id];
	}
	return remove({ ...doc, tracks, statics }, on);
}

// --- when keys and frames move in time (shared/retime.mjs, Alt+drag) ---
/** Whether nothing of the shake is seen from x to y. */
function quietBetween(doc, row, x, y) {
	const ts = [x, ...doc.tracks[ampOf(row)].map((k) => k.t).filter((t) => t > x && t < y), y];
	return ts.every((t, i) => quiet(doc, row, t) && (!i || [.25, .5, .75].every((u) => quiet(doc, row, ts[i - 1] + (t - ts[i - 1]) * u))));
}
function scaled(doc, time, scale) {
	const tracks = { ...doc.tracks }, statics = { ...doc.statics }, shakes = {}, faster = (v) => Math.min(LIMITS.frequency[1], Number((v / scale).toPrecision(12))), eased = (e) => ({ ...e, speed: e.speed / scale });
	for (const [row, s] of Object.entries(doc.shakes)) {
		const id = freqOf(row); shakes[row] = s.skips ? { ...s, skips: s.skips.map(([t, n]) => [time(t), n]) } : s;
		if (tracks[id]) tracks[id] = tracks[id].map((k) => ({ ...k, v: faster(k.v), inEase: eased(k.inEase), outEase: eased(k.outEase) })); if (statics[id] !== undefined) statics[id] = faster(statics[id]);
	}
	return { ...doc, tracks, statics, shakes };
}
/**
 * After a change of times, a shake that lies later moves exactly as it did, only earlier or later: which movement a shake has at a moment depends on how many shakes there
 * were since the start, so what came in or went out before it is left out again, at the first moment where nothing of it is seen. A shake that runs right there just
 * goes on, longer or shorter. With `scale` all times were made that much longer (another frame rate, frames kept): the shakes go along, so there are as many between two frames as before. o: { at: where in the new doc this begins, from: the same place in the old one, by: how much later all is from there on, time(t, row): the new time of an old skip }.
 */
export function settle(before, after, { at, from, by = 0, time, scale }) {
	if (after.shakes === undefined || before.shakes === undefined) return after;
	if (scale) return scaled(after, time, scale);
	const all = (d, row, rec, t) => gone(d.tracks[freqOf(row)], d.statics[freqOf(row)] ?? 0, Infinity, t) - skipped(d, row, rec, Infinity, t);
	return edit(after, Object.keys(after.shakes), (rec, row) => {
		const amp = after.tracks[ampOf(row)], old = before.shakes[row]; if (!amp?.length || !old) return rec;
		const same = [ampOf, freqOf].every((of) => before.tracks[of(row)] === after.tracks[of(row)]); if (same && !by && !old.skips) return rec;
		const put = (list) => { const { skips: _, ...r } = rec; return list.length ? { ...r, skips: list } : r; }, text = (r) => JSON.stringify(r.skips ?? []);
		const moved = new Map(); for (const [t, n] of skipsOf(before, row, old).list) { const x = time(t, row); if (quiet(after, row, x)) moved.set(x, (moved.get(x) ?? 0) + n); }
		let list = [...moved].sort((a, b) => a[0] - b[0]);
		// the first moment without a shake, when another one comes after it
		const z = quiet(after, row, at) ? at : amp.find((k) => k.t > at && k.v <= 0)?.t;
		if (z !== undefined && amp.some((k) => k.t > z && k.v > 0)) {
			const x = Math.max(z === at ? from : z - by, before.tracks[freqOf(row)]?.find((k) => k.t > from + HAIR)?.t ?? 0), n = all(after, row, put(list), x + by) - all(before, row, old, x), i = list.findLastIndex(([t]) => t <= z);
			// one skip is enough for each rest
			const k = i >= 0 && quietBetween(after, row, list[i][0], z) ? i : i + 1 < list.length && quietBetween(after, row, z, list[i + 1][0]) ? i + 1 : -1; if (k >= 0) list[k] = [list[k][0], list[k][1] + n]; else list.splice(i + 1, 0, [z, n]);
		}
		list = list.map(([t, n]) => [t, Number(n.toFixed(9)) + 0]).filter(([, n]) => n !== 0).slice(-LIMITS.skips); const next = put(list); return text(next) === text(rec) ? rec : next;
	});
}
/** Every shake that is seen at an end of the work area loops from now on; rows: how many had to be changed. One that begins and ends in rest closes by itself. */
export function looped(doc) {
	const [x, y] = doc.comp.workArea, rows = Object.keys(doc.shakes ?? {}).filter((r) => moving(doc, r) && !doc.shakes[r].loop && !(quiet(doc, r, x) && quiet(doc, r, y)) && (doc.tracks[freqOf(r)]?.length || doc.statics[freqOf(r)] > 0));
	return { doc: edit(doc, rows, (s) => ({ ...s, loop: true })), rows: rows.length };
}
/**
 * The shakes after keys were mirrored to the other side. rows: [[from row, to row, whether the keys of its strength or speed went along]], keys: the mirrored ones. A part without a shake
 * gets a copy when those keys or every key of the part went over; one that has a shake keeps it. A strength that was at rest at the ends of the work area and now runs over them needs a loop.
 */
export function otherSide(before, after, rows, keys) {
	let made = 0, loops = 0; if (before.shakes === undefined) return { doc: after, made, loops };
	const whole = carried(before, keys), [x] = after.comp.workArea; let doc = after;
	for (const [from, to, keyed] of rows) {
		if (!own(before.shakes, from) || !keyed && !whole[from]) continue;
		if (!own(doc.shakes, to)) {
			const { skips: _, ...shake } = before.shakes[from], statics = { ...doc.statics }; made++;
			for (const [of, first] of [[ampOf, FIRST.amplitude], [freqOf, FIRST.frequency]]) if (!doc.tracks[of(to)]?.length) statics[of(to)] = before.statics[of(from)] ?? first;
			doc = { ...doc, statics, shakes: { ...doc.shakes, [to]: shake } };
		}
		if (keyed && !doc.shakes[to].loop && quiet(before, from, x) && !quiet(doc, to, x)) { loops++; doc = edit(doc, [to], (s) => ({ ...s, loop: true })); }
	}
	return { doc, made, loops };
}

// --- a part that is copied takes its shake along ---
/** The shakes of the parts of which every key is among these: { row: { shake, statics, flat } }. A single key of many is a pose, and takes nothing along. */
export function carried(doc, keys) {
	const out = {};
	for (const row of Object.keys(doc.shakes ?? {})) {
		const mine = (id) => id.startsWith(`${row}.`) || row === "Root" && !isScene(doc) && id.startsWith("Body."), all = Object.entries(doc.tracks).reduce((n, [id, k]) => mine(id) ? n + k.length : n, 0);
		if (all && keys.filter((k) => mine(k.id) && doc.tracks[k.id]).length === all) out[row] = { shake: doc.shakes[row], flat: isFlat(doc), amplitude: doc.statics[ampOf(row)], frequency: doc.statics[freqOf(row)] };
	}
	return out;
}
/** The doc with those shakes on the parts the keys go to, where a part has none and can move at all. */
export function pasted(doc, shakes, target) {
	for (const [from, c] of Object.entries(shakes)) {
		const row = target(ampOf(from)).slice(0, -AMP.length - 1), can = c.flat === isFlat(doc) && !own(doc.shakes, row) ? partOf(doc, row) : null; if (!can?.all.some((id) => id !== null)) continue;
		const cut = (g) => c.shake[g].map((p, i) => can[g][i] === null ? [0, p[1]] : p);
		doc = { ...doc, statics: { ...doc.statics, [ampOf(row)]: c.amplitude ?? FIRST.amplitude, [freqOf(row)]: c.frequency ?? FIRST.frequency }, shakes: { ...doc.shakes, [row]: { ...c.shake, position: cut("position"), rotation: cut("rotation") } } };
	}
	return doc;
}
export const mirrored = (shakes, swap) => Object.fromEntries(Object.entries(shakes).filter(([r]) => r !== "Weapon").map(([r, c]) => [swap[r] ?? r, c]));

/** For a layer that is duplicated: the new rows ({ old row: new row }, a model's bones too) get the shakes of the old ones, with their strength and its keys.
 * Without this the copied keys of a shake belong to no shake, and the file would be refused. */
export function duplicated(doc, rows) {
	const list = Object.entries(rows).filter(([from]) => own(doc.shakes ?? {}, from)); if (!list.length) return doc;
	const shakes = { ...doc.shakes }, statics = { ...doc.statics }, tracks = { ...doc.tracks };
	for (const [from, to] of list) { shakes[to] = { ...shakes[from] }; for (const of of [ampOf, freqOf]) { if (doc.statics[of(from)] !== undefined) statics[of(to)] = doc.statics[of(from)]; if (doc.tracks[of(from)]) tracks[of(to)] = doc.tracks[of(from)]; } }
	return { ...doc, shakes, statics, tracks };
}

/** The bundles ask for it as `layerKinds.shake`, as they do for `flat`. */
export function register(kinds, helpers) {
	app = helpers;
	kinds.shake = { defs, has, isShakeId, parse, filled, out, SCHEMA, FLAT_SCHEMA, offsetAt, shownAt, under, setShown, bare, remove, fieldOf, carried, pasted, mirrored, duplicated };
}
