// The one object everything new of 1.2.0 goes through, for both sides (`layerKinds.base` in the bundles): what a value looks like after keys, shake and movement effects, which
// rows and which fields of a file belong to a feature, and what happens to them when a document is edited. A feature is a part object given by use() (shared/parts.mjs).
// With none given, everything is as 1.1.0 had it. The whole contract: docs/120-contract.md. A document is never changed in place; the same one comes back when nothing changes.
import { said } from "./one-side.mjs";
import * as shake from "./shake.mjs";

let app = null, parts = [], more = [];
const kinds = new Map(), ops = new Map();
const own = (o, k) => o !== undefined && o !== null && Object.hasOwn(o, k), isScene = (doc) => doc.kind === "scene", isFlat = (doc) => doc.stage !== undefined;
const ORDER = ["links", "effects", "anchor", "auto", "sound", "camera"], place = (p) => { const i = ORDER.indexOf(p.name); return i < 0 ? ORDER.length : i; };

// --- who takes part ---
/** A feature. The rows of `links` stand before the shake's, all others after it. */
export function use(part) {
	if (parts.some((p) => p.name === part.name)) throw new Error(`the part ${part.name} is there already`);
	parts = [...parts, part].sort((a, b) => place(a) - place(b)); more = parts.filter((p) => !p.late).map((p) => p.field).filter((f) => f && f !== "links" && f !== "effects"); return part;
}
/** Takes a part out again: for tests only. */
export function drop(name) { parts = parts.filter((p) => p.name !== name); more = parts.filter((p) => !p.late).map((p) => p.field).filter((f) => f && f !== "links" && f !== "effects"); }
export const part = (name) => parts.find((p) => p.name === name);
/** One kind of effect: { value(f, x, id, t), times?(x, from, to), rests? }. */
export const kind = (name, k) => { kinds.set(name, k); };
/** One of Claude's ops: { check, apply, text }, as main/shake-op.cjs has them. */
export const op = (name, module) => { ops.set(name, module); };
export const opOf = (name) => ops.get(name);
/** What a feature says about one moment in sample_pose, beside the pose. */
export const sampled = (doc, t) => Object.assign({}, ...[...new Set(ops.values())].map((m) => m.sampled?.(doc, t) ?? {}));
/** What those say about a document in read_animation. */
export const summary = (doc) => Object.assign({}, ...[...new Set(ops.values())].map((m) => m.summary?.(doc) ?? {}));
/** Nothing on top of the keys and no row but the ordinary ones: every short way asks this. */
export const quiet = (doc) => doc.shakes === undefined && doc.effects === undefined && doc.links === undefined && (more.length === 0 || more.every((f) => doc[f] === undefined));

// --- 2: what is seen of a number ---
const spots = new Map();
/** Which of its row's six numbers this is: { row, group, axis }, or null for what no effect moves. "Body.Air" goes up like "Body.Lift". */
export function spotOf(id) {
	let s = spots.get(id); if (s !== undefined) return s;
	const n = id === "Body.Air" ? { row: "Root", n: 1 } : shake.spot(id); s = n && Object.freeze({ row: n.row, group: n.n < 3 ? "position" : "rotation", axis: n.n % 3 });
	if (spots.size > 50000) spots.clear(); spots.set(id, s); return s;
}
const BARE = Object.freeze({ kind: "shake" }), isBare = (e) => e.kind === "shake" && e.id === undefined;
/** The effects of a row in the order they work, its shake among them: first, unless its place is named. */
export function stack(doc, row) {
	const list = own(doc.effects, row) ? doc.effects[row] : [];
	return own(doc.shakes, row) && !list.some(isBare) ? [BARE, ...list] : list;
}
const working = new WeakMap();
/** The same, ready to work: for each step its kind and what it is told, null for one that does nothing here. Kept as long as the document. */
function stepsOf(doc, row) {
	let all = working.get(doc); if (!all) working.set(doc, all = { rows: new Map(), ids: new Map() });
	let r = all.rows.get(row); if (r) return r;
	const { fps, length, workArea: [from, to] } = doc.comp;
	const steps = stack(doc, row).map((entry) => {
		if (isBare(entry)) return { entry, bare: true };
		const k = kinds.get(entry.kind); if (!k?.value || entry.on === false) return null;
		return { entry, k, x: { doc, row, entry, fps, length, from, to, memo: {}, at: (name, t) => app.valueAt(doc, `${row}.${entry.id}${name[0].toUpperCase()}${name.slice(1)}`, t), spot(id) { const s = spotOf(id); return s && s.row === row ? s : null; } } };
	});
	all.rows.set(row, r = { steps, can: new Set(row === "Root" && !isScene(doc) ? [...shake.partOf(doc, row).all, "Body.Air"] : shake.partOf(doc, row)?.all ?? []) }); return r;
}
/** One number after 0, 1, 2 … steps, each as a function of the time. `key` of each: all it depends on besides the time, to compare one by one. */
function chainOf(doc, row, id) {
	const { steps, can } = stepsOf(doc, row), { ids } = working.get(doc); let l = ids.get(id); if (l) return l;
	const first = (t) => app.valueAt(doc, id, t); first.key = [doc.tracks[id], doc.statics[id]]; l = [first];
	for (const s of steps) {
		const f = l[l.length - 1]; if (!s || !can.has(id)) { l.push(f); continue; }
		const mine = `${row}.${s.bare ? "shake" : s.entry.id}`, rows = (o) => Object.keys(o).filter((k) => k.startsWith(mine) && (s.bare || /[A-Z]/.test(k[mine.length] ?? ""))).map((k) => o[k]);
		const g = s.bare ? (t) => f(t) + shake.offsetAt(doc, id, t) : (t) => s.k.value(f, s.x, id, t);
		g.key = [...f.key, s.bare ? doc.shakes[row] : s.entry, ...rows(doc.tracks), ...rows(doc.statics), doc.comp.fps, doc.comp.length, ...doc.comp.workArea]; l.push(g);
	}
	ids.set(id, l); return l;
}
/** What is seen of a number after the first n effects of its row (0: what the keys say). */
export function after(doc, id, t, n = Infinity) {
	if (n <= 0) return app.valueAt(doc, id, t);
	const s = doc.effects === undefined ? null : spotOf(id); if (s === null || !own(doc.effects, s.row)) return shake.shownAt(doc, id, t);
	const l = chainOf(doc, s.row, id); return l[Math.min(n, l.length - 1)](t);
}
export const shownAt = (doc, id, t) => after(doc, id, t);
/** A reader for one row, for many times: (id, t) => value. */
export const sampler = (doc, row, n = Infinity) => n <= 0 ? (id, t) => app.valueAt(doc, id, t) : own(doc.effects, row) ? (id, t) => { if (spotOf(id)?.row !== row) return app.valueAt(doc, id, t); const l = chainOf(doc, row, id); return l[Math.min(n, l.length - 1)](t); } : (id, t) => shake.shownAt(doc, id, t);
/** What the keys must say so that `v` is seen. A value that stays the same stays the very same number. */
export function under(doc, id, t, v) {
	const s = doc.effects === undefined ? null : spotOf(id); if (s === null || !own(doc.effects, s.row)) return shake.under(doc, id, t, v);
	const was = app.valueAt(doc, id, t), by = after(doc, id, t) - was; if (by === 0) return v;
	return Math.abs(v - by - was) < 1e-9 ? was : Number((v - by).toPrecision(12)) + 0;
}
export const setShown = (doc, id, t, v) => app.setValue(doc, id, t, under(doc, id, t, v));
/** What is on top of the keys: 0 when nothing is. */
export const offsetAt = (doc, id, t) => doc.effects === undefined ? shake.offsetAt(doc, id, t) : after(doc, id, t) - app.valueAt(doc, id, t);
/** The same project without anything on top of its keys, to look at what is under it. Never to be kept. */
export function bare(doc) { if (doc.shakes === undefined && doc.effects === undefined) return doc; const { shakes, effects, ...d } = doc; return d; }
const calm = new WeakMap();
/** For a drag: the document with the effects of these rows that move time switched off. The same one when there are none. Never to be kept. */
export function rested(doc, rows) {
	if (doc.effects === undefined) return doc;
	const mine = [...new Set(rows.map((r) => shake.rowFor(doc, r)))].filter((r) => own(doc.effects, r) && doc.effects[r].some((e) => e.on !== false && kinds.get(e.kind)?.rests)).sort(); if (!mine.length) return doc;
	let all = calm.get(doc); if (!all) calm.set(doc, all = new Map()); const name = mine.join(" "); let d = all.get(name);
	if (!d) all.set(name, d = { ...doc, effects: { ...doc.effects, ...Object.fromEntries(mine.map((r) => [r, doc.effects[r].map((e) => e.on !== false && kinds.get(e.kind)?.rests ? { ...e, on: false } : e)])) } });
	return d;
}

// --- 3 and 4: where things are ---
/** By joint, the place that takes over the torso's; null when every part hangs where it always did. */
export function hangs(doc, t) {
	let all = null; for (const p of parts) if (p.hangs && doc[p.field] !== undefined) { const h = p.hangs(doc, t, { torsoAt: (u) => app.torsoAt(doc, u) }); if (h) all = { ...all, ...h }; } return all;
}
/** Where the torso is seen at t, whatever hangs from it. */
export const torsoAt = (doc, t) => app.torsoAt(doc, t);
/** What a joint hangs from in this pose. joint: the entry of the bundle's JOINTS, or its name for one that hangs from the torso. */
export const from = (pose, world, joint) => pose.hangs?.[joint.joint ?? joint] ?? world[joint.part0 ?? "Torso"];
/** How far an object's own zero point lies from its Position: null when its anchor is the zero point. r: with another turn than the one it has. */
export function offset(doc, layer, t, r) { for (const p of parts) if (p.offset) { const o = p.offset(doc, layer, t, r); if (o) return o; } return null; }
/** From a layer's Position and turn to where its zero point is, and back. Both in what it hangs from. */
export function lying(doc, layer, t, cf) { const o = offset(doc, layer, t, cf.r); return o ? { p: cf.p.map((v, i) => v - o[i]), r: cf.r } : cf; }
export function standing(doc, layer, t, cf) { const o = offset(doc, layer, t, cf.r); return o ? { p: cf.p.map((v, i) => v + o[i]), r: cf.r } : cf; }
/** Whether a part of a character moves without keys of its own from `from` to `to`, and the moments an export must not miss: null, or { keys, jumps }. */
export function moves(doc, row, span) {
	let all = null; const add = (m) => { if (m) all = { keys: [...all?.keys ?? [], ...m.keys ?? []], jumps: [...all?.jumps ?? [], ...m.jumps ?? []] }; };
	if (shake.moving(doc, row)) add({});
	if (own(doc.effects, row)) for (const s of stepsOf(doc, row).steps) if (s?.k) add(s.k.times?.(s.x, span.from, span.to) ?? {});
	for (const p of parts) if (p.moves) add(p.moves(doc, row, span));
	return all;
}

// --- rows of the timeline ---
/** The layer definitions with the rows of the features: linked, then the shake's, then the others'. */
export function defs(doc, list) {
	for (const p of parts) if (p.name === "links" && p.defs) list = p.defs(doc, list);
	if (doc.shakes !== undefined) list = shake.defs(doc.shakes, list);
	for (const p of parts) if (p.name !== "links" && p.defs) list = p.defs(doc, list);
	return list;
}
export const has = (doc, id) => shake.has(doc, id) || parts.some((p) => p.has?.(doc, id) === true);
/** The rows a document has, those of the features among them. */
export const layerDefs = (doc) => app.layerDefs(doc);
/** A row that is no part of the pose: it has a key group of its own, and is recorded only once it has keys. By its name only. */
export const apart = (id) => shake.isShakeId(id) || parts.some((p) => p.isId?.(id) === true);
/** How a row apart behaves: { hold, graph, label, unit, field, on }; null for an ordinary row. doc: the document it stands in, for limits that hang on more than the row's name. */
export function rule(id, doc) {
	if (shake.isShakeId(id)) { const field = shake.fieldOf(id); return { hold: false, graph: true, label: id.endsWith("Amplitude") ? "Shake Amplitude" : "Shake Frequency", unit: field.unit, field, on: null }; }
	for (const p of parts) if (p.isId?.(id)) return { hold: false, graph: true, label: "", unit: "", field: undefined, on: null, ...p.rule?.(id, doc) };
	return null;
}
const limits = (id, doc) => { const r = shake.isShakeId(id) ? null : rule(id, doc), f = r?.field, per = f?.file ?? 1; return r && { on: r.on, min: (f?.min ?? -Infinity) * per, max: (f?.max ?? Infinity) * per }; };
/** The value nearest to v that a row of a feature may have (its rule's `on`, or its field's min and max); v itself when it may have that. The shake looks after its own. */
export function fit(id, v, doc) { const l = limits(id, doc); if (l === null) return v; if (l.on) return l.on.includes(v) ? v : l.on.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a); return Math.min(l.max, Math.max(l.min, v)); }
/** Why a row can't have this value, as a sentence for Claude; null when it can. */
export function wrong(id, v, doc) { if (typeof v !== "number") return null; if (doc) for (const p of parts) if (p.isId?.(id)) { const none = p.missing?.(doc, id); if (none) return none; } if (fit(id, v, doc) === v) return null; const l = limits(id, doc); return l.on ? `${id} must be ${l.on.join(" or ")}` : l.min === -Infinity ? `${id} must be ${l.max} at most` : l.max === Infinity ? `${id} must be ${l.min} at least` : `${id} must be from ${l.min} to ${l.max}`; }
/** Window only: another control than a number for this row, { el, set(value) }, or null. */
export function control(id, store) { for (const p of parts) if (p.control && p.isId?.(id)) return p.control(id, store) ?? null; return null; }
/** Window only: sentences for what a file for Roblox can't carry. */
export const lost = (doc, span) => parts.flatMap((p) => p.lost?.(doc, span) ?? []);
/** Window only: the parts that draw behind the diamonds of a row. */
export const painters = () => parts.filter((p) => p.paintRow);

// --- the file ---
export const SCHEMA = 4, FLAT_SCHEMA = 5;
/** What 1.3.0 brought (sound): a part marked `late`. It lies beside the keys, never on top of them, so quiet() doesn't ask for it. */
export const LATE_SCHEMA = 5, LATE_FLAT_SCHEMA = 6;
/** What 1.6.0 brought (sound design, an animation's camera): a part with `newer(value)`, which says whether that holds anything 1.3.0 doesn't know. A file without it keeps its old number, so older versions open it. */
export const NEWER_SCHEMA = 6, NEWER_FLAT_SCHEMA = 7;
const newerOf = (flat) => flat ? NEWER_FLAT_SCHEMA : NEWER_SCHEMA, isNewer = (schema, flat) => schema === newerOf(flat) && parts.some((p) => p.newer);
const lateOf = (flat) => flat ? LATE_FLAT_SCHEMA : LATE_SCHEMA, isLate = (schema, flat) => schema === lateOf(flat) && parts.some((p) => p.late) || isNewer(schema, flat);
const newest = (flat) => parts.some((p) => p.newer) ? newerOf(flat) : parts.some((p) => p.late) ? lateOf(flat) : parts.length ? flat ? FLAT_SCHEMA : SCHEMA : flat ? shake.FLAT_SCHEMA : shake.SCHEMA;
/** The highest number this app reads. */
export const top = (flat) => newest(flat);
/** Whether a file with this number may hold what 1.2.0 brought. */
export const fresh = (schema, flat) => parts.length > 0 && (schema === (flat ? FLAT_SCHEMA : SCHEMA) || isLate(schema, flat));
/** Which versions can open a file with this number: 1 all, 2 from 1.2.0, 3 from 1.3.0, 4 from 1.6.0; without a number: the most this app can. For the copies of recovery.cjs. */
export const era = (schema, flat) => schema === undefined ? parts.some((p) => p.newer) ? 4 : parts.some((p) => p.late) ? 3 : parts.length ? 2 : 1 : schema === newerOf(flat) ? 4 : schema === lateOf(flat) ? 3 : schema === (flat ? FLAT_SCHEMA : SCHEMA) ? 2 : 1;
const isAuto = (k) => k.auto === true && k.inInterp === "bezier" && k.outInterp === "bezier";
const marked = new WeakMap(), newKeys = (track) => { let m = marked.get(track); if (m === undefined) marked.set(track, m = track.some((k, i) => isAuto(k) || said(track, i, "in") !== undefined || said(track, i, "out") !== undefined)); return m; };
const still = (a) => a.every((v) => v === 0);
/** Whether the document holds anything 1.1.0 doesn't know. */
export const isNew = (doc) => parts.some((p) => p.field && !p.late && doc[p.field] !== undefined) || isScene(doc) && doc.layers.some((l) => l.anchor !== undefined && !still(l.anchor)) || Object.values(doc.tracks).some(newKeys);
/** The number it is saved with; plain: the one it would have without shakes and without anything new. */
export const schema = (doc, plain) => parts.some((p) => p.newer && doc[p.field] !== undefined && p.newer(doc[p.field])) ? newerOf(isFlat(doc)) : parts.some((p) => p.late && doc[p.field] !== undefined) ? lateOf(isFlat(doc)) : isNew(doc) ? isFlat(doc) ? FLAT_SCHEMA : SCHEMA : doc.shakes !== undefined ? isFlat(doc) ? shake.FLAT_SCHEMA : shake.SCHEMA : plain;
/** The fields at the root that a file with this number may have besides the old ones. */
export const fields = (json, flat) => [...json.schema === (flat ? shake.FLAT_SCHEMA : shake.SCHEMA) || fresh(json.schema, flat) ? ["shakes"] : [], ...fresh(json.schema, flat) ? parts.filter((p) => p.field && (!p.late || isLate(json.schema, flat))).map((p) => p.field) : []];
/** Reads those fields: { shakes, links, effects }, only what is there. root: the file; list: the layer definitions without them; doc: what is known of the document by now. */
export function parse(root, { doc, list, fail }) {
	const flat = isFlat(doc), isFresh = fresh(root.schema, flat), out = {};
	if (isFresh ? root.shakes !== undefined : root.schema === (flat ? shake.FLAT_SCHEMA : shake.SCHEMA)) out.shakes = shake.parse(root.shakes, list, isScene(doc), flat, fail);
	if (isFresh) for (const p of parts) if (p.field && root[p.field] !== undefined) {
		const v = p.parse(root[p.field], { doc: { ...doc, ...out }, defs: list, scene: isScene(doc), flat, fail, tracks: root.tracks, statics: root.statics, old: !isNewer(root.schema, flat) }); if (v !== undefined) out[p.field] = v;
	}
	return out;
}
/** The values a file leaves out. */
export function filled(found, tracks, statics) {
	if (found.shakes !== undefined) statics = shake.filled(found.shakes, tracks, statics);
	for (const p of parts) if (p.field && p.filled && found[p.field] !== undefined) statics = p.filled(found[p.field], tracks, statics); return statics;
}
/** What only the whole document can tell: a row without its entry, a key that must be Hold. Gives the document. */
export function checked(doc, isFresh, fail) { if (isFresh) for (const p of parts) p.check?.(doc, fail); return doc; }
/** Those fields as they go into the file. */
export function out(doc) {
	const o = {}; if (doc.shakes !== undefined) o.shakes = shake.out(doc.shakes);
	for (const p of parts) if (p.field && doc[p.field] !== undefined) o[p.field] = p.out(doc[p.field], doc); return o;
}
/** A model, an object or a null: what it may hold, reading and writing its anchor. */
export const layerFields = (list, isFresh, kind) => isFresh && part("anchor") && (kind === "model" || kind === "object" || kind === "null") ? [...list, "anchor"] : list;
export function layerIn(l, raw, at, fail) {
	if (raw.anchor === undefined) return l;
	if (l.shape === "light") fail(`${at}.anchor: a light has no anchor`);
	if (!Array.isArray(raw.anchor) || raw.anchor.length !== 3 || !raw.anchor.every((v) => typeof v === "number" && Math.abs(v) <= 100000)) fail(`${at}.anchor must be three numbers from -100000 to 100000`);
	return still(raw.anchor) ? l : { ...l, anchor: raw.anchor.map((v) => v + 0) };
}
export const layerOut = (l, o) => l.anchor === undefined || still(l.anchor) ? o : { ...o, anchor: [...l.anchor] };
/** The mark of an Auto Bezier key. One whose sides were changed since is an ordinary key, and written as one. */
export const keyFields = (list, isFresh) => isFresh && part("auto") ? [...list, "auto"] : list;
export function keyIn(k, raw, at, fail) {
	if (raw.auto === undefined) return k;
	if (raw.auto !== true) fail(`${at}.auto must be true`);
	if (k.inInterp !== "bezier" || k.outInterp !== "bezier") fail(`${at} is an Auto Bezier key, so both its sides must be bezier`);
	k.auto = true; return k;
}
export const keyOut = (from, o) => { if (isAuto(from)) o.auto = true; return o; };
/** How far the straight side across from an ease reaches (one-side.mjs). It is written only where the other side is straight. */
export const easeFields = (list, isFresh) => isFresh && part("auto") ? [...list, "across"] : list;
export function easeIn(across, at, fail) { if (typeof across !== "number" || !(across >= .1 && across <= 100)) fail(`${at}.across must be from 0.1 to 100`); return { across }; }
export function easeOut(track, i, side) { const across = said(track, i, side); return across === undefined ? undefined : { across }; }

// --- when the document is edited: the shake first, then each part ---
/** Layers are deleted: mine(row) says which rows go. */
export function removed(doc, mine) {
	if (doc.shakes !== undefined) doc = shake.remove(doc, Object.keys(doc.shakes).filter(mine));
	for (const p of parts) if (p.removed) { const rows = p.field ? Object.keys(doc[p.field] ?? {}).filter(mine) : []; if (rows.length || !p.field) doc = p.removed(doc, rows); }
	return doc;
}
/** A pose was written to other parts than those it comes from; how: { from: { doc, t }, t, pairs: [[from row, to row]], mirror, ids (null: all) }. */
export function posed(doc, how) { for (const p of parts) if (p.posed) doc = p.posed(doc, how, app); return doc; }
export function duplicated(doc, map) { doc = shake.duplicated(doc, map); for (const p of parts) if (p.duplicated) doc = p.duplicated(doc, map); return doc; }
/** What a clip of keys takes along: { shakes, apart }, only what is there. */
export function carried(doc, refs) {
	const out = {}, apart = {}; if (doc.shakes !== undefined) out.shakes = shake.carried(doc, refs);
	for (const p of parts) { const data = p.carried?.(doc, refs); if (data !== undefined) apart[p.name] = data; }
	return Object.keys(apart).length ? { ...out, apart } : out;
}
/** Whether a copied key may go into this row: a part says no where the row of that name belongs to something else there. */
export const suits = (clip, from, doc, to) => clip.apart === undefined || parts.every((p) => !own(clip.apart, p.name) || p.suits?.(clip.apart[p.name], from, doc, to) !== false);
/** Whether the clip brings the feature this row belongs to. */
export const brings = (clip, id) => clip.shakes !== undefined && shake.isShakeId(id) || clip.apart !== undefined && parts.some((p) => own(clip.apart, p.name) && p.isId?.(id) === true);
export function pasted(doc, clip, target) {
	if (clip.shakes !== undefined) doc = shake.pasted(doc, clip.shakes, target);
	if (clip.apart !== undefined) for (const p of parts) if (p.pasted && own(clip.apart, p.name)) doc = p.pasted(doc, clip.apart[p.name], target);
	return doc;
}
export function mirrored(clip, swap) {
	const out = {}; if (clip.shakes !== undefined) out.shakes = shake.mirrored(clip.shakes, swap);
	if (clip.apart !== undefined) { out.apart = {}; for (const p of parts) if (own(clip.apart, p.name)) out.apart[p.name] = p.mirrored ? p.mirrored(clip.apart[p.name], swap) : clip.apart[p.name]; }
	return out;
}
/** Mirror Later. rows: [[from row, to row, whether keys of its shake went along]]; keys: the mirrored ones. Gives { doc, made, loops } of the shake's. */
export function otherSide(before, next, rows, keys) {
	const r = shake.otherSide(before, next, rows, keys); let { doc } = r;
	for (const p of parts) if (p.otherSide) for (const [a, b] of rows) doc = p.otherSide(doc, a, b, { before, keys, keyed: keys.some((k) => k.id.startsWith(`${a}.`) && p.isId?.(k.id)) });
	return { ...r, doc };
}
/** Close the Loop. Gives { doc, rows }: how many shakes had to be changed. */
export function looped(doc) { const r = shake.looped(doc); let { doc: d } = r; for (const p of parts) if (p.looped) d = p.looped(d, { workArea: d.comp.workArea }); return { ...r, doc: d }; }
/** Times were moved; how: as settle() of the shake takes it. */
export function settle(before, next, how) { next = shake.settle(before, next, how); for (const p of parts) if (p.settle) next = p.settle(next, before, how); return next; }
/** Before the frame rate becomes another one while all keeps its time (setComp): what a feature counts in frames. */
export function rated(doc, fps) { for (const p of parts) if (p.rated) doc = p.rated(doc, fps); return doc; }
const holds = (k) => k.inInterp === "hold" && k.outInterp === "hold";
/** After every edit. A row that only holds has Hold keys, and every row apart values it may have, whatever made them; then each part puts right what is its own. */
/** Window only: after Auto Key wrote its keys for an edit at t, the keys a feature needs besides, so that its earlier moments stay as they were. */
export function recorded(before, doc, t) { for (const p of parts) if (p.recorded) doc = p.recorded(before, doc, t, app); return doc; }
export function edited(before, next) {
	if (next === before || parts.length === 0) return next;
	if (next.tracks !== before.tracks) {
		let tracks = null;
		for (const [id, track] of Object.entries(next.tracks)) if (track !== before.tracks[id] && apart(id)) {
			const { hold } = rule(id, next); if (track.every((k) => (!hold || holds(k)) && fit(id, k.v, next) === k.v)) continue;
			tracks ??= { ...next.tracks }; tracks[id] = track.map((k) => { const v = fit(id, k.v, next); return hold && !holds(k) ? { ...k, v, inInterp: "hold", outInterp: "hold" } : v === k.v ? k : { ...k, v }; });
		}
		if (tracks) next = { ...next, tracks };
	}
	if (next.statics !== before.statics) {
		let statics = null; for (const [id, v] of Object.entries(next.statics)) if (v !== before.statics[id] && apart(id) && fit(id, v, next) !== v) { statics ??= { ...next.statics }; statics[id] = fit(id, v, next); }
		if (statics) next = { ...next, statics };
	}
	for (const p of parts) if (p.edited) next = p.edited(before, next);
	return next;
}

/** The bundles ask for it as `layerKinds.base`. */
export function register(registry, helpers) {
	app = helpers;
	registry.base = { use, part, kind, op, opOf, summary, sampled, quiet, spotOf, stack, after, shownAt, sampler, under, setShown, offsetAt, bare, rested, hangs, torsoAt, posed, recorded, from, offset, lying, standing, moves, defs, has, layerDefs, apart, rule, fit, wrong, control, painters, lost, SCHEMA, FLAT_SCHEMA, top, fresh, isNew, schema, fields, parse, filled, checked, out, layerFields, layerIn, layerOut, keyFields, keyIn, keyOut, easeFields, easeIn, easeOut, removed, duplicated, carried, brings, suits, pasted, mirrored, otherSide, looped, settle, rated, edited };
}
