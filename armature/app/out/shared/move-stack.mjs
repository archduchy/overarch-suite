// The movement effects of a part, one on top of the other: the first works on the keys, each later one on what the one before it shows.
// What comes out hangs only on the document and the moment, never on what was asked before. Documents are never changed in place, so what is worked out is kept with the document;
// after a change only the numbers whose keys or effects changed are worked out anew, from the changed effect on.
import { ampOf, freqOf, partOf } from "./shake.mjs";
import { clamp, keyed, own, reader } from "./move-kit.mjs";
import { KINDS } from "./move.mjs";
import * as M from "./move-math.mjs";

export const AIR = "Body.Air";
/** Passed over here: they work on the picture, not on the movement. */
const LOOKS = new Set(["blur", "glow", "dropShadow", "outline", "tint", "brightnessContrast", "hueSaturation"]);
const XYZ = ["x", "y", "z"], kindOf = (e) => own(KINDS, e.kind) ? KINDS[e.kind] : null, places = new WeakMap();
/** The numbers of a row that effects work on, each with its place among them: 0 to 2 the place, 3 to 5 the turn, 6 the torso's jump. */
export function numbersOf(doc, row) {
	const c = partOf(doc, row); if (!c) return new Map(); let m = places.get(c); if (m) return m;
	m = new Map(c.all.map((id, n) => [id, n]).filter(([id]) => id !== null)); if (doc.kind !== "scene" && row === "Root") m.set(AIR, 6); places.set(c, m); return m;
}
/** The first shake of a row stands in `shakes`; in the list it has only its place. */
const isFirst = (e) => e.kind === "shake" && e.id === undefined, FIRST_SHAKE = Object.freeze({ kind: "shake" });
/** The effects of a row, in order. A shake that has no place in the list comes first. */
export function stackOf(doc, row) {
	const l = own(doc.effects, row) ? doc.effects[row] : []; if (!own(doc.shakes, row)) return l.some(isFirst) ? l.filter((e) => !isFirst(e)) : l; return l.some(isFirst) ? l : [FIRST_SHAKE, ...l];
}
const recOf = (doc, row, e) => isFirst(e) ? doc.shakes[row] : e;
/** Which effects of a row work on its number n, in order. */
function working(doc, row, n) {
	const group = n < 3 || n === 6 ? "position" : "rotation";
	return stackOf(doc, row).filter((e) => {
		const k = kindOf(e); if (!k || n === 6 && !k.air) return false; const rec = recOf(doc, row, e), g = rec?.[group]; if (!rec?.on) return false;
		return Array.isArray(g) ? g[n % 3][0] !== 0 && g[n % 3][1] !== 0 : g !== false;
	});
}

/** The row of an effect's number that can have keys. The first shake's two are those of shake.mjs. */
export const rowOf = (row, id, p) => `${row}.${id}${p.name[0].toUpperCase()}${p.name.slice(1)}`;
const idOf = (row, e, p) => isFirst(e) ? (p.name === "amount" ? ampOf : freqOf)(row) : rowOf(row, e.id, p);
const within = (v, p) => Number.isFinite(v) ? clamp(v, p.min, p.max) : p.first;
/** One number of an effect over time, within its limits. */
function numberOf(track, still, p, comp) {
	const safe = (v) => within(v, p), value = safe(still);
	if (!track?.length) return { keyed: false, still: value, track: undefined, at: () => value };
	const r = reader(track); return { keyed: true, still: 0, track, at: (t) => safe(r.at(t)), layer: keyed(track, 0, null, comp) };
}
const percent = (track) => track.map((k) => ({ ...k, v: k.v * 100, inEase: { ...k.inEase, speed: k.inEase.speed * 100 }, outEase: { ...k.outEase, speed: k.outEase.speed * 100 } }));
/** A document that holds one shake and nothing else, for shake.mjs. The row's name is part of what the movement is made of: a further shake on a row has its id in it, so that two never go in step. `as` takes another one's: "RightHip#fx2", or "RightHip#shake" for the first of a row; "RightHip" alone is the one with this id there. */
function shakeAlone(doc, row, e) {
	const { fps, length, workArea } = doc.comp, first = isFirst(e), name = first ? row : e.as === undefined ? `${row}#${e.id}` : !e.as.includes("#") ? `${e.as}#${e.id}` : e.as.endsWith("#shake") ? e.as.slice(0, -6) : e.as, tracks = {}, statics = {};
	const [amount, speed] = KINDS.shake.params.map((p) => idOf(row, e, p)), a = doc.tracks[amount], s = doc.tracks[speed];
	if (a?.length) tracks[ampOf(name)] = first ? a : percent(a); else statics[ampOf(name)] = first ? doc.statics[amount] ?? 0 : within(doc.statics[amount], KINDS.shake.params[0]) * 100;
	if (s?.length) tracks[freqOf(name)] = s; else statics[freqOf(name)] = first ? doc.statics[speed] ?? 0 : within(doc.statics[speed], KINDS.shake.params[1]);
	return { name, doc: { kind: "scene", comp: { fps, length, workArea }, tracks, statics, shakes: { [name]: recOf(doc, row, e) } } };
}

/** From the first key of a part to its last one: the same for all its numbers, so that they go round together. */
export function spanOf(doc, row) { let a = Infinity, b = -Infinity; for (const id of numbersOf(doc, row).keys()) { const t = doc.tracks[id]; if (t?.length) { a = Math.min(a, t[0].t); b = Math.max(b, t[t.length - 1].t); } } return a <= b ? [a, b] : null; }
/** What an effect's layer hangs on besides the one before it; Amount apart, as the tables don't hang on it. */
function rootsOf(doc, row, e) { const heavy = [e, recOf(doc, row, e)], light = []; for (const p of kindOf(e).params) if (p.keys) { const id = idOf(row, e, p); (p.name === "amount" ? light : heavy).push(doc.tracks[id], doc.statics[id]); } return { heavy, light }; }
const same = (a, b) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
/** The next layer: effect e on the layer l. n: which number it is. */
function onTop(l, doc, row, n, e, tables) {
	const { fps, length, workArea } = doc.comp, comp = { fps, length, workArea }, group = n < 3 || n === 6 ? "position" : "rotation";
	if (e.kind === "shake") { const s = shakeAlone(doc, row, e); return M.shake(l, { comp, doc: s.doc, id: `${s.name}.${group}.${XYZ[n % 3]}` }); }
	const p = {}; for (const q of kindOf(e).params) if (q.keys) { const id = rowOf(row, e.id, q); p[q.name] = numberOf(doc.tracks[id], doc.statics[id], q, comp); }
	const o = { comp, p, tables, loop: e.loop === true };
	switch (e.kind) {
		case "sway": return M.sway(l, { ...o, size: e[group][n % 3][0], times: e[group][n % 3][1], phase: e.phase ?? 0 });
		case "overshoot": return M.overshoot(l, { ...o, held: e.held !== false });
		case "bounce": return M.bounce(l, o);
		case "delay": return M.delay(l, o);
		case "steps": return M.steps(l, { rate: clamp(e.rate, 1, Math.max(1, fps)) });
		case "smooth": return M.smooth(l, o);
		case "loop": return M.repeat(l, { comp, mode: e.mode, before: e.before, after: e.after });
	}
	return l;
}
const last = new Map(); let kept = new WeakMap(), lastDoc = null, lastMap = null;
/** All layers of a number: { list: the effects that work on it, layers: the keys, then one for each effect }, or null when none does. */
export function layersOf(doc, row, id) {
	if (doc !== lastDoc) { lastMap = kept.get(doc); if (!lastMap) kept.set(doc, lastMap = new Map()); lastDoc = doc; }
	let c = lastMap.get(id); if (c !== undefined) return c; const n = own(doc.shakes, row) || own(doc.effects, row) ? numbersOf(doc, row).get(id) : undefined, list = n === undefined ? [] : working(doc, row, n);
	if (!list.length) c = null;
	else {
		const { comp } = doc, span = list.some((e) => e.kind === "loop") ? spanOf(doc, row) : null, was = last.get(id), base = [comp.fps, comp.length, comp.workArea[0], comp.workArea[1], doc.tracks[id], doc.statics[id], span?.[0], span?.[1]]; let good = was !== undefined && same(was.base, base);
		c = { list, base, roots: [], tables: [], layers: [good ? was.layers[0] : keyed(doc.tracks[id], doc.statics[id] ?? 0, span, comp)] };
		list.forEach((e, i) => {
			const r = rootsOf(doc, row, e), old = good && i < was.list.length ? was.roots[i] : null, heavy = old !== null && same(old.heavy, r.heavy); good = heavy && same(old.light, r.light);
			c.roots.push(r); c.tables.push(heavy ? was.tables[i] : {}); c.layers.push(good ? was.layers[i + 1] : onTop(c.layers[i], doc, row, n, e, c.tables[i]));
		});
		if (last.size > 20000) last.clear(); last.set(id, c);
	}
	lastMap.set(id, c); return c;
}
/** Lets go of everything that is kept. */
export const forget = () => { last.clear(); kept = new WeakMap(); lastDoc = lastMap = null; };

/**
 * The value of number id after the effect x.entry, at t. f: the value after the effects before it, as the caller has it. The layers here say the same and know more (where it jumps and rests), so f is asked
 * only when an effect that isn't one of these stands before this one.
 */
export function seenAfter(x, id, f, t) {
	const all = x.memo.layers ??= new Map(); let l = all.get(id);
	if (l === undefined) {
		const c = layersOf(x.doc, x.row, id), i = c ? c.list.indexOf(x.entry) : -1, at = i >= 0 ? i : c && isFirst(x.entry) ? c.list.findIndex(isFirst) : -1;
		if (at < 0) l = null;
		else { const stack = stackOf(x.doc, x.row), before = stack.slice(0, Math.max(0, stack.indexOf(c.list[at]))); l = before.every((e) => e.on === false || kindOf(e) || LOOKS.has(e.kind)) ? c.layers[at + 1] : onTop({ ...c.layers[at], at: f, still: false }, x.doc, x.row, numbersOf(x.doc, x.row).get(id), x.entry, {}); }
		all.set(id, l);
	}
	if (l === null) return f(t); const v = l.at(t); return Number.isFinite(v) ? v : f(t);
}
/** For writing the movement down as keyframes: every moment of the row worth a key after the effect x.entry, and those at which it jumps, those of the keys and the effects before it included, where they are now. */
export function momentsAfter(x, from, to) {
	const keys = new Set(), jumps = new Set(), end = to + 2e-6, sorted = (s) => [...s].sort((a, b) => a - b);
	for (const id of numbersOf(x.doc, x.row).keys()) {
		const c = layersOf(x.doc, x.row, id), i = c ? c.list.findIndex((e) => e === x.entry || isFirst(e) && isFirst(x.entry)) : -1; if (i < 0 || c.layers[i + 1].still) continue;
		for (const t of c.layers[i + 1].marks(from, end)) keys.add(t); for (const t of c.layers[i + 1].jumps(from, end)) jumps.add(t);
	}
	return { keys: sorted(keys), jumps: sorted(jumps) };
}
/** What is seen of a number with all its effects: for tests and pictures; the app asks base.shownAt. */
export function seenAt(doc, id, t) {
	const row = id.startsWith("Body.") && doc.kind !== "scene" ? "Root" : id.slice(0, id.indexOf(".")), c = layersOf(doc, row, id); if (c) return c.layers[c.layers.length - 1].at(t);
	const track = doc.tracks[id]; return track?.length ? reader(track).at(t) : doc.statics[id] ?? 0;
}
