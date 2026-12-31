// Effects on a part: which there are, what a file says of them, and every change the window or Claude makes to them. What they do to a movement is in move*.mjs, to a picture in
// look*.mjs; this is the feature `effects` of shared/base.mjs (docs/120-contract.md), and the one list of kinds, KINDS, is made of theirs. Notes: docs/120-effects.md.
// `doc.effects` is { "<row>": [ { id, kind, on, name, ...the kind's own fields } ] }, first effect first. The first shake of a row stands in `doc.shakes` as it always did (percent and all), and in the
// list only when its place or its name says something: { kind: "shake" }. Outside this file an effect is always { row, id }, with the id "shake" for that one, and every strength is a plain number.
import { KINDS as MOVES, fits as moves, wrongValue } from "./move.mjs";
import { KINDS as LOOKS } from "./look.mjs";
import * as shake from "./shake.mjs";
import * as base from "./base.mjs";

export const LIMITS = { row: 16, all: 2000, name: 40, kind: 60, unknown: 4096, depth: 4, keys: 200000 };
const TIPS = {
	blur: "Makes the layer soft", glow: "Light around the layer, in its own colours or in one", dropShadow: "A shadow of the layer's shape behind it", outline: "A line around the layer's shape",
	tint: "Colours the whole layer", brightnessContrast: "Lighter or darker, softer or harder", hueSaturation: "Turns the colours round, or makes them stronger or weaker"
};
/** All kinds, in the order of the menu: { label, menu, tip, group: "move" or "look", params, first(ctx), extra, rests }. */
export const KINDS = Object.fromEntries([...Object.entries(MOVES), ...Object.entries(LOOKS).map(([n, k]) => [n, { ...k, menu: "Look", tip: TIPS[n], extra: [], rests: false }])]);
for (const [n, k] of Object.entries(MOVES)) base.kind(n, k);
export const kindOf = (kind) => typeof kind === "string" && Object.hasOwn(KINDS, kind) ? KINDS[kind] : null;

const own = (o, k) => o !== undefined && o !== null && Object.hasOwn(o, k), isObj = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
const isScene = (doc) => doc.kind === "scene", isFlat = (doc) => doc.stage !== undefined, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), cap = (n) => n[0].toUpperCase() + n.slice(1);
const TAIL = /^(fx[1-9]\d{0,4})([A-Z][A-Za-z]{0,30})$/, ID = /^fx[1-9]\d{0,4}$/, AS = /^[^.#]{1,50}(#(shake|fx[1-9]\d{0,4}))?$/;
const isBare = (e) => e.kind === "shake" && e.id === undefined, BARE = Object.freeze({ kind: "shake" });
/** "RightShoulder.fx1Amount" -> { row, id: "fx1", name: "Amount" }; null for any other row. */
export function split(id) { const dot = id.indexOf("."), m = dot < 0 ? null : TAIL.exec(id.slice(dot + 1)); return m && { row: id.slice(0, dot), id: m[1], name: m[2] }; }
export const isId = (id) => split(id) !== null;
/** The row of the timeline that holds a param of an effect. */
export const paramId = (row, id, name) => id === "shake" ? name === "amount" ? shake.ampOf(row) : shake.freqOf(row) : `${row}.${id}${cap(name)}`;
const keysOf = (k) => k.params.filter((p) => p.keys), fieldsOf = (k) => k.params.filter((p) => !p.keys);

// --- looking at them ---
const listOf = (doc, row) => own(doc.effects, row) ? doc.effects[row] : [];
/** The whole order of a row, the place of the first shake always named. */
const full = (doc, row) => { const l = base.stack(doc, row); return own(doc.shakes, row) ? l : l.filter((e) => !isBare(e)); };
/** The effects of a row in the order they work: { row, id, kind, k (null: from a newer Armature), on, name, rec (the record its fields stand in), title }. */
export function stackOf(doc, row) {
	const count = {}; return full(doc, row).map((e) => {
		const bare = isBare(e), rec = bare ? doc.shakes[row] : e, k = kindOf(e.kind), n = count[e.kind] = (count[e.kind] ?? 0) + 1;
		return { row, id: bare ? "shake" : e.id, kind: e.kind, k, on: rec.on !== false, name: e.name ?? null, nth: n, rec, title: e.name ?? (k ? k.label + (n > 1 ? ` ${n}` : "") : `From a newer Armature: ${e.kind}`) };
	});
}
export const find = (doc, row, id) => stackOf(doc, row).find((e) => e.id === id) ?? null;
/** What a param with keys says at t, as a plain number. */
export const valueOf = (doc, row, id, name, t) => { const at = paramId(row, id, name); return shake.toShown(at, base.after(doc, at, t, 0)); };
/** What a param is called: the strength and the speed of a shake keep the names they always had. */
export const labelOf = (kind, p) => kind === "shake" && p.keys ? p.name === "amount" ? "Amplitude" : "Frequency" : p.label;
export const rowName = (doc, row) => base.layerDefs(doc).find((d) => d.id === row)?.label ?? row;
export const count = (doc) => new Set([...Object.keys(doc.effects ?? {}), ...Object.keys(doc.shakes ?? {})]).values().reduce((n, r) => n + full(doc, r).length, 0);
/** The rows effects can be on, each once: the body's is the torso's. */
export const rowsFor = (doc, rows) => { const all = new Set(base.layerDefs(doc).map((d) => d.id)); return [...new Set(rows.map((r) => shake.rowFor(doc, r)))].filter((r) => all.has(r)); };
/** Why this kind can't be on this row, so that it can stand after a name in brackets; null when it can. */
export function whyNot(doc, row, kind) {
	const k = kindOf(kind); if (!k) return "it comes from a newer Armature";
	if (k.group === "look") { if (!isFlat(doc)) return `${k.label} works on layers of a 2D project only`; const l = doc.layers.find((x) => x.id === row); return l && (l.kind === "picture" || l.kind === "drawing") ? null : `${k.label} works on pictures and drawings only`; }
	return moves(doc, row) ? null : "effects can't move it";
}

// --- as a feature of base.mjs ---
/** The rows an effect of a newer Armature came with: a mark that is copied with the entry and never written. */
const ROWS = Symbol("rows");
const namesOf = (doc, row, e) => { if (e[ROWS]) return e[ROWS]; const out = new Set(); for (const o of [doc.tracks ?? {}, doc.statics ?? {}]) for (const id of Object.keys(o)) { const s = split(id); if (s && s.row === row && s.id === e.id) out.add(s.name); } return [...out].sort(); };
const made = new WeakMap();
function defs(doc, list) {
	if (doc.effects === undefined) return list;
	return list.map((d) => {
		if (!own(doc.effects, d.id) || !doc.effects[d.id].some((e) => !isBare(e))) return d;
		const mine = doc.effects[d.id], shaken = own(doc.shakes, d.id); let m = made.get(d); if (m && m.mine === mine && m.shaken === shaken) return m.def;
		const props = stackOf(doc, d.id).filter((e) => e.id !== "shake").flatMap((e) => e.k ? keysOf(e.k).map((p) => ({ id: `${e.id}${cap(p.name)}`, label: `${e.title} ${labelOf(e.kind, p)}`, channels: [] })) : namesOf(doc, d.id, e.rec).map((n) => ({ id: `${e.id}${n}`, label: `${e.kind.slice(0, 20)} ${n}`, channels: [] })));
		made.set(d, m = { mine, shaken, def: { ...d, props: [...d.props, ...props] } }); return m.def;
	});
}
const entryAt = (doc, s) => s && listOf(doc, s.row).find((e) => e.id === s.id) || null;
const paramOf = (kind, Name) => keysOf(KINDS[kind]).find((p) => cap(p.name) === Name) ?? null;
function has(doc, id) {
	if (doc.effects === undefined) return false; const s = split(id), e = entryAt(doc, s); if (!e) return false;
	return kindOf(e.kind) ? paramOf(e.kind, s.name) !== null : (e[ROWS]?.includes(s.name) ?? false) || own(doc.tracks, id) || own(doc.statics, id);
}
/** For a name without a document: the widest limits any kind has for it. */
const widest = new Map();
for (const k of Object.values(KINDS)) for (const p of keysOf(k)) { const w = widest.get(cap(p.name)); widest.set(cap(p.name), w ? { ...w, min: Math.min(w.min, p.min), max: Math.max(w.max, p.max) } : p); }
const SUFFIX = { "°": "°", s: " s", px: " px", "%": " %" };
export const fieldOf = (p) => ({ step: p.step, decimals: p.decimals, suffix: SUFFIX[p.unit] ?? "", unit: p.unit === "×" ? "" : p.unit, min: p.min, max: p.max });
/** What a param of a new effect of this kind would be on this row. */
const firstOf = (doc, row, kind, name) => { const k = KINDS[kind], p = k.params.find((q) => q.name === name); return kind === "shake" && name === "speed" ? Math.min(p.first, shake.mostAt(doc.comp.fps)) : p.first; };
function rule(id, doc) {
	const s = split(id), e = doc && entryAt(doc, s), p = e && !kindOf(e.kind) ? null : e ? paramOf(e.kind, s.name) : widest.get(s.name); if (!p) return { label: s.name, field: { step: .01, decimals: 2, suffix: "", unit: "" }, rest: 0 };
	return { label: e ? labelOf(e.kind, p) : p.label, unit: p.unit === "×" ? "" : p.unit, field: fieldOf(p), rest: e ? firstOf(doc, s.row, e.kind, p.name) : p.first };
}

/** One of an entry's own fields: null when it is right, else how the sentence goes on. */
function wrongField(p, v, can, flat) {
	if (p.type === "color") return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? null : "must be a colour like #ff8000";
	return wrongValue(p, v, { can, flat });
}
const depthOf = (x, n = 1) => n > LIMITS.depth + 1 ? n : typeof x === "object" && x !== null ? Object.values(x).reduce((m, v) => Math.max(m, depthOf(v, n + 1)), n) : n - 1;
const wrongName = (n) => n === null || typeof n === "string" && n.trim().length > 0 && n.length <= LIMITS.name ? null : `must be null or 1 to ${LIMITS.name} characters`;
/** The entry of an effect, every field looked at, in the order of its table. `loose`: a field that isn't there takes its first value. */
export function checkEntry(x, { kind, first, can, flat, at, fail, before }) {
	const k = KINDS[kind], fields = fieldsOf(k), known = new Set([...Object.keys(before), ...fields.map((p) => p.name), ...k.extra]);
	for (const n of Object.keys(x)) if (!known.has(n)) fail(`${at} has an unknown field ${n.slice(0, 40)}`);
	const out = { ...before };
	for (const p of fields) { const v = own(x, p.name) ? x[p.name] : first[p.name], bad = wrongField(p, v, can, flat); if (bad) fail(`${at}.${p.name} ${bad}`); out[p.name] = p.type === "axes" ? v.map(([a, b]) => [a + 0, b + 0]) : p.type === "color" ? v.toLowerCase() : typeof v === "number" ? v + 0 : v; }
	if (kind === "shake") {
		if (x.as !== undefined) { if (typeof x.as !== "string" || !AS.test(x.as)) fail(`${at}.as must be the name of a part`); out.as = x.as; }
		if (x.skips !== undefined) out.skips = shake.checkOne({ on: true, seed: out.seed, loop: out.loop, position: out.position, rotation: out.rotation, skips: x.skips }, can, flat, at, fail).skips;
	}
	return out;
}
function parse(raw, { doc, defs: list, flat, fail, tracks, statics }) {
	if (!isObj(raw)) fail("effects must be an object"); const rows = Object.entries(raw); if (!rows.length) fail("effects must hold an effect");
	const by = new Map(list.map((d) => [d.id, d])), all = [...Object.keys(isObj(tracks) ? tracks : {}), ...Object.keys(isObj(statics) ? statics : {})]; let total = 0;
	return Object.fromEntries(rows.map(([row, l]) => {
		const where = `effects.${row.slice(0, 60)}`; if (!by.has(row)) fail(`effects names ${row.slice(0, 60)}, which is not in this file`);
		if (!Array.isArray(l) || !l.length) fail(`${where} must be a list of effects`); if (l.length > LIMITS.row) fail(`${where} holds more than ${LIMITS.row} effects`); if ((total += l.length) > LIMITS.all) fail(`the effects of a project are ${LIMITS.all} at most`);
		const can = shake.partOf(doc, row), ids = new Set();
		return [row, l.map((x, i) => {
			const at = `${where}[${i}]`; if (!isObj(x)) fail(`${at} must be an object`);
			if (typeof x.kind !== "string" || !x.kind || x.kind.length > LIMITS.kind) fail(`${at}.kind must be 1 to ${LIMITS.kind} characters`);
			if (x.name !== undefined && wrongName(x.name)) fail(`${at}.name ${wrongName(x.name)}`); if (x.on !== undefined && typeof x.on !== "boolean") fail(`${at}.on must be true or false`);
			if (x.kind === "shake" && x.id === undefined) {
				for (const n of Object.keys(x)) if (n !== "kind" && n !== "name") fail(`${at} has an unknown field ${n.slice(0, 40)}`);
				if (!own(doc.shakes, row)) fail(`${at} names a shake that ${row} doesn't have`); if (ids.has("shake")) fail(`${where} names its shake twice`); ids.add("shake"); return x.name ? { kind: "shake", name: x.name } : { kind: "shake" };
			}
			if (typeof x.id !== "string" || !ID.test(x.id)) fail(`${at}.id must be fx and a number`); if (ids.has(x.id)) fail(`${where} has two effects with the id ${x.id}`); ids.add(x.id);
			const k = kindOf(x.kind);
			if (!k) { if (depthOf(x) > LIMITS.depth || JSON.stringify(x).length > LIMITS.unknown) fail(`${at}: an effect this app doesn't know may have ${LIMITS.unknown / 1024} KB and ${LIMITS.depth} levels at most`); const e = structuredClone(x), mine = `${row}.${x.id}`; e[ROWS] = [...new Set(all.map(split).filter((s) => s && `${s.row}.${s.id}` === mine).map((s) => s.name))].sort(); return e; }
			const no = whyNot(doc, row, x.kind); if (no) fail(k.group === "look" && !flat ? `${at}: ${x.kind} works on layers of a 2D project only` : `${at}: ${no}`);
			if (typeof x.on !== "boolean") fail(`${at}.on must be true or false`);
			return checkEntry(x, { kind: x.kind, first: k.first({ doc, row, seed: 1 }), can, flat, at, fail, before: { id: x.id, kind: x.kind, on: x.on, name: x.name ?? null } });
		})];
	}));
}
const sortedRows = (o) => Object.keys(o).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
/** Every value that an entry should have and has not. */
function filled(effects, tracks, statics) {
	let out = statics; for (const [row, l] of Object.entries(effects)) for (const e of l) if (!isBare(e) && kindOf(e.kind)) for (const p of keysOf(KINDS[e.kind])) { const id = paramId(row, e.id, p.name); if (!own(out, id) && !tracks[id]?.length) { if (out === statics) out = { ...statics }; out[id] = p.first; } }
	return out;
}
function check(doc, fail) {
	for (const [row, l] of Object.entries(doc.effects ?? {})) for (const e of l) if (!isBare(e) && kindOf(e.kind)) for (const p of keysOf(KINDS[e.kind])) {
		const id = paramId(row, e.id, p.name), bad = (v) => !(v >= p.min && v <= p.max); if (own(doc.statics, id) && bad(doc.statics[id]) || doc.tracks[id]?.some((k) => bad(k.v))) fail(`${id} must be from ${p.min} to ${p.max}`);
	}
}

// --- changing them: each gives a new doc, or the same one when nothing changes ---
/** The list of a row, without what says nothing: a shake that isn't there, or one that is first anyway and has no name; no empty list and no empty field is kept. */
function put(doc, row, list) {
	let l = own(doc.shakes, row) ? list : list.filter((e) => !isBare(e)); if (l.length && isBare(l[0]) && !l[0].name) l = l.slice(1);
	const was = listOf(doc, row); if (l.length === was.length && l.every((e, i) => e === was[i])) return doc;
	const { effects, ...rest } = doc, all = { ...effects }; if (l.length) all[row] = l; else delete all[row]; return Object.keys(all).length ? { ...rest, effects: all } : rest;
}
/** Without these rows' values and keys. */
function without(doc, gone) {
	const less = (o) => { let out = null; for (const id of Object.keys(o)) if (gone(id)) { out ??= { ...o }; delete out[id]; } return out ?? o; }, tracks = less(doc.tracks), statics = less(doc.statics);
	return tracks === doc.tracks && statics === doc.statics ? doc : { ...doc, tracks, statics };
}
/** Changes the record of one effect: fn(record) gives a new one or the same. */
export function edit(doc, row, id, fn) {
	if (id === "shake") return shake.edit(doc, [row], fn);
	const l = listOf(doc, row), i = l.findIndex((e) => e.id === id); if (i < 0) return doc; const n = fn(l[i]); return n === l[i] ? doc : { ...doc, effects: { ...doc.effects, [row]: l.map((e, j) => j === i ? n : e) } };
}
export const setOn = (doc, row, id, on) => edit(doc, row, id, (e) => (e.on !== false) === on ? e : { ...e, on });
/** null or an empty name: what the kind is called. */
export function rename(doc, row, id, name) {
	const to = name?.trim().slice(0, LIMITS.name) || null; if (id !== "shake") return edit(doc, row, id, (e) => (e.name ?? null) === to ? e : { ...e, name: to });
	return own(doc.shakes, row) ? put(doc, row, full(doc, row).map((e) => !isBare(e) || (e.name ?? null) === to ? e : to ? { kind: "shake", name: to } : BARE)) : doc;
}
/** One of the fields without keys. A number out of its limits becomes the nearest one inside; anything else that can't be is left as it was. */
export function setField(doc, row, id, name, v) {
	const e = find(doc, row, id), p = e?.k?.params.find((q) => q.name === name && !q.keys); if (!p || p.type === "axes") return doc;
	if (p.type === "number" || p.type === "whole") { if (!Number.isFinite(v)) return doc; v = clamp(p.type === "whole" ? Math.round(v) : v, p.min, p.max); } if (wrongField(p, v, null, isFlat(doc))) return doc;
	return edit(doc, row, id, (r) => { if (r[name] === v) return r; const n = { ...r, [name]: v }; if (e.kind === "shake" && name === "seed") delete n.as; return n; });
}
/** The most one axis of a param may have. */
export const mostOf = (p, flat) => flat ? p.maxPixels : p.max;
/** One axis of a size. which: 0 the size, 1 how many times as fast. */
export function setAxis(doc, row, id, group, i, which, v) {
	const p = find(doc, row, id)?.k?.params.find((q) => q.name === group && q.type === "axes"); if (!p || shake.partOf(doc, row)?.[group][i] == null || !Number.isFinite(v)) return doc;
	const most = mostOf(p, isFlat(doc)); v = which ? clamp(v, ...p.times) : clamp(v, p.min < 0 ? -most : 0, most);
	return edit(doc, row, id, (r) => r[group][i][which] === v ? r : { ...r, [group]: r[group].map((a, n) => n === i ? which ? [a[0], v] : [v, a[1]] : a) });
}
/** handles: [{ row, id }]. The effects go, and the keys that were theirs. */
export function remove(doc, handles) {
	const rows = new Map(); for (const { row, id } of handles) if (find(doc, row, id)) (rows.get(row) ?? rows.set(row, new Set()).get(row)).add(id);
	for (const [row, ids] of rows) { const left = full(doc, row).filter((e) => !ids.has(isBare(e) ? "shake" : e.id)); if (ids.has("shake")) doc = shake.remove(doc, [row]); doc = put(doc, row, left); }
	return rows.size ? without(doc, (id) => { const s = split(id); return s !== null && rows.get(s.row)?.has(s.id) === true; }) : doc;
}
export const clear = (doc, rows) => remove(doc, rows.flatMap((r) => stackOf(doc, r)));
/** To another place in the order. to: the place it has then, 0 the first. */
export function move(doc, row, id, to) {
	const l = full(doc, row), i = l.findIndex((e) => (isBare(e) ? "shake" : e.id) === id); if (i < 0) return doc;
	const n = [...l], [e] = n.splice(i, 1); n.splice(clamp(to, 0, n.length), 0, e); return put(doc, row, n);
}
const nextId = (l) => { const n = l.reduce((m, e) => Math.max(m, isBare(e) ? 0 : Number(e.id.slice(2))), 0) + 1; if (n <= 99999) return `fx${n}`; for (let i = 1; ; i++) if (!l.some((e) => e.id === `fx${i}`)) return `fx${i}`; };

const copyKey = (k, f, t = k.t) => ({ ...k, t, v: f === 1 ? k.v : Number((k.v * f).toPrecision(12)) + 0, inEase: { ...k.inEase, speed: k.inEase.speed * f }, outEase: { ...k.outEase, speed: k.outEase.speed * f } });
/** An effect on its own, in no file: { kind, on, name, fields, values: { amount: 1 }, keys: { speed: [...] } }, all in plain numbers. One of a newer Armature as it is: { raw }. */
export function itemOf(doc, row, id) {
	const e = find(doc, row, id); if (!e) return null; const values = {}, keys = {}, take = (name, at) => { if (doc.tracks[at]?.length) keys[name] = doc.tracks[at].map((k) => copyKey(k, 1 / shake.perOf(at))); else values[name] = shake.toShown(at, doc.statics[at]); };
	if (!e.k) { for (const n of namesOf(doc, row, e.rec)) take(n, `${row}.${id}${n}`); return { kind: e.kind, raw: e.rec, on: e.on, name: e.name, fields: {}, values, keys, from: { row, id } }; }
	for (const p of keysOf(e.k)) take(p.name, paramId(row, id, p.name));
	return { kind: e.kind, on: e.on, name: e.name, fields: Object.fromEntries([...fieldsOf(e.k).map((p) => p.name), ...e.rec.as ? ["as"] : []].map((n) => [n, structuredClone(e.rec[n])])), values, keys, from: { row, id } };
}
/** Puts one on a row, at a place in the order; the first shake goes where the first shake of a row always was. Gives { doc, id }. */
export function insert(doc, row, item, to = Infinity) {
	const l = full(doc, row), first = item.kind === "shake" && !own(doc.shakes, row) && !item.fields.as, id = first ? "shake" : nextId(l), tracks = { ...doc.tracks }, statics = { ...doc.statics }; let d = { ...doc, tracks, statics }, entry;
	const store = (name, at) => { delete tracks[at]; delete statics[at]; if (item.keys[name]?.length) tracks[at] = item.keys[name].map((k) => copyKey(k, shake.perOf(at))); else statics[at] = shake.toFile(at, item.values[name] ?? KINDS[item.kind]?.params.find((p) => p.name === name)?.first ?? 0); };
	if (item.raw) { entry = { ...item.raw, id }; for (const n of new Set([...Object.keys(item.values), ...Object.keys(item.keys)])) store(n, `${row}.${id}${n}`); }
	else {
		for (const p of keysOf(KINDS[item.kind])) store(p.name, paramId(row, id, p.name));
		if (first) { const { seed, loop, position, rotation } = item.fields; d.shakes = { ...doc.shakes, [row]: { on: item.on, seed, loop, position, rotation } }; entry = item.name ? { kind: "shake", name: item.name } : BARE; }
		else entry = { id, kind: item.kind, on: item.on, name: item.name ?? null, ...item.fields };
	}
	const n = [...l]; n.splice(clamp(to, 0, n.length), 0, entry); return { doc: put(d, row, n), id };
}
/** A new one, as it is when nobody has touched it. */
export function fresh(doc, row, kind, seed = 1) {
	const k = KINDS[kind], all = k.first({ doc, row, seed }); if (!all) return null;
	return { kind, on: true, name: null, fields: Object.fromEntries(fieldsOf(k).map((p) => [p.name, all[p.name]])), values: Object.fromEntries(keysOf(k).map((p) => [p.name, all[p.name]])), keys: {} };
}
const room = (doc, row, total) => full(doc, row).length >= LIMITS.row ? `${LIMITS.row} effects on a part are the most` : total >= LIMITS.all ? `${LIMITS.all} effects in a project are the most` : null;
/** One new effect of this kind on each of these rows, at the end of the order. Gives { doc, made: [{ row, id }], left: [{ row, why }] }. */
export function add(doc, rows, kind, { seed = 1 } = {}) {
	const made = [], left = []; let total = count(doc);
	for (const row of rowsFor(doc, rows)) { const why = whyNot(doc, row, kind) ?? room(doc, row, total); if (why) { left.push({ row, why }); continue; } const r = insert(doc, row, fresh(doc, row, kind, seed)); doc = r.doc; made.push({ row, id: r.id }); total++; }
	return { doc, made, left };
}
/** All its numbers as in a new one, without keys; its name, its seed and whether it is on stay. */
export function reset(doc, row, id) {
	const e = find(doc, row, id); if (!e?.k) return doc; const f = fresh(doc, row, e.kind, e.rec.seed ?? 1), ids = new Set(keysOf(e.k).map((p) => paramId(row, id, p.name)));
	doc = edit(without(doc, (x) => ids.has(x)), row, id, (r) => { const { as, skips, ...rest } = r; return { ...rest, ...f.fields }; });
	return { ...doc, statics: { ...doc.statics, ...Object.fromEntries(keysOf(e.k).map((p) => { const at = paramId(row, id, p.name); return [at, shake.toFile(at, f.values[p.name])]; })) } };
}
/** The same once more, right after it. A shake moves in its own way then. */
export function duplicate(doc, row, id) {
	const i = stackOf(doc, row).findIndex((e) => e.id === id); if (i < 0 || room(doc, row, count(doc))) return { doc, id: null };
	const item = itemOf(doc, row, id); delete item.fields.as; return insert(doc, row, { ...item, name: null }, i + 1);
}

// --- copying them somewhere else ---
export const VERSION = 1;
/** 1 stud on the stage of a 2D project: 6 % of its width. */
export const pixels = (width) => width * .06;
/** Effects of one row to take along: { kind: "effects", version, space, width, fps, from: row, list }. ids: only these. */
export function clipOf(doc, row, ids = null) {
	const list = stackOf(doc, row).filter((e) => !ids || ids.includes(e.id)).map((e) => itemOf(doc, row, e.id)); if (!list.length) return null;
	return { kind: "effects", version: VERSION, space: isFlat(doc) ? "2d" : "3d", width: isFlat(doc) ? doc.stage.width : null, fps: doc.comp.fps, from: row, list };
}
const round = (v, n = 4) => Number(v.toPrecision(n)) + 0, say = (l) => l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`;
/** An effect as this row can have it, or a string that says why not. notes: gets the sentences about what was changed or left out. */
function suited(item, clip, doc, row, notes) {
	const no = whyNot(doc, row, item.kind); if (no) return item.raw ? "it comes from a newer Armature" : no;
	const k = KINDS[item.kind], axes = k.params.filter((p) => p.type === "axes"); if (!axes.length) return item;
	const flat = isFlat(doc), can = shake.partOf(doc, row), from = clip.space === "2d", fields = { ...item.fields }; let some = false, had = false;
	const layer = isScene(doc) ? doc.layers.find((l) => l.id === row) : null, bone = isScene(doc) && !layer, light = layer?.kind === "object" && layer.shape === "light", missing = [];
	for (const p of axes) {
		const place = p.name === "position", per = place && from !== flat ? flat ? pixels(doc.stage.width) : 1 / pixels(clip.width ?? 1920) : 1, most = mostOf(p, flat);
		fields[p.name] = item.fields[p.name].map(([size, times], i) => {
			if (size === 0) return [0, times]; had = true;
			if (can[p.name][i] === null || place && bone) { if (!(place && bone) && !(light && !place)) missing.push([place, i]); return [0, times]; }
			let v = size * per; if (place && i === 1 && from !== flat && p.min < 0) v = -v; if (per !== 1) v = round(v); if (place && flat && doc.stage.pixel) v = Math.sign(v) * Math.max(1, Math.round(Math.abs(v))); some = true; return [clamp(v, p.min < 0 ? -most : 0, most), times];
		});
		if (per !== 1 && fields[p.name].some(([s]) => s !== 0)) notes.add(flat ? `Sizes changed from studs to pixels (1 stud = ${round(pixels(doc.stage.width), 3)} pixels here).` : `Sizes changed from pixels to studs (${round(pixels(clip.width ?? 1920), 3)} pixels = 1 stud).`);
	}
	if (had && !some) return `nothing of ${k.label} can move it`;
	if (bone && item.fields.position.some(([s]) => s !== 0)) notes.add("Only the turning was taken: a bone's place is measured in its model's own size.");
	if (light && item.fields.rotation.some(([s]) => s !== 0)) notes.add("Only the moving was taken: a light has no turn here.");
	for (const place of [false, true]) { const l = missing.filter(([p]) => p === place).map(([, i]) => "XYZ"[i]); if (l.length) notes.add(`The ${place ? "way along" : "turn round"} ${say(l)} was left out${flat ? ": a 2D layer is flat" : `: ${rowName(doc, row)} can't ${place ? "move" : "turn"} that way`}.`); }
	return { ...item, fields };
}
const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ h >>> 16) >>> 0; };
/** Another number for every part and every shake on it, the same each time the same is done. */
export const seedFor = (seed, row, n) => { let h = 0x811c9dc5; for (const c of `${seed}|${row}|${n}`) h = Math.imul(h ^ c.codePointAt(0), 0x01000193); return 1 + mix(h) % shake.LIMITS.seed[1]; };
/**
 * Puts the effects of a clip on every one of these rows, after those that are there. o.at: where the earliest key goes; o.original: the keys stay at their times; o.same: a shake moves exactly as the
 * one it was copied from. Gives { doc, made: [{ row, id }], left: [{ row, why }], notes: [sentences], dropped: keys that lay past the end }.
 */
export function paste(doc, rows, clip, { at = 0, original = false, same = false } = {}) {
	const made = [], left = [], notes = new Set(), { fps, length } = doc.comp, times = clip.list.flatMap((i) => Object.values(i.keys).flatMap((l) => l.map((k) => k.t))), by = original || !times.length ? 0 : at - times.reduce((a, t) => Math.min(a, t), Infinity); let dropped = 0, total = count(doc);
	/** On this project's frames when it has others than the one the keys come from. */
	const when = (t) => { const x = t + by; return clip.fps === fps ? Math.max(0, Number(x.toFixed(9))) : Math.max(0, Math.round(x * fps) / fps); };
	const placed = (keys) => { const out = []; for (const k of keys) { const t = when(k.t); if (t > length + 1e-6) { dropped++; continue; } if (out.length && t - out.at(-1).t < 1e-6) out.pop(); out.push({ ...structuredClone(k), t: Math.min(t, length) }); } return out; };
	for (const row of rowsFor(doc, rows)) for (const item of clip.list) {
		const it = suited(item, clip, doc, row, notes), why = typeof it === "string" ? it : room(doc, row, total); if (why) { if (!left.some((l) => l.row === row && l.why === why)) left.push({ row, why }); continue; }
		const fields = structuredClone(it.fields), values = { ...it.values }, keys = {};
		for (const [n, l] of Object.entries(it.keys)) { const p = placed(l); if (p.length) keys[n] = p; else values[n] = l[0].v; }
		if (it.kind === "shake") {
			const shakes = full(doc, row).filter((e) => e.kind === "shake").length, home = clip.from === row && !shakes && !fields.as;
			if (same && clip.from !== undefined) { if (!home) fields.as ??= `${it.from.row}#${it.from.id}`; } else { delete fields.as; if (!home) fields.seed = seedFor(fields.seed, row, shakes); }
		}
		const r = insert(doc, row, { ...it, fields, values, keys }); doc = r.doc; made.push({ row, id: r.id }); total++;
	}
	if (dropped) notes.add(`${dropped} ${dropped === 1 ? "key" : "keys"} past the comp end ${dropped === 1 ? "was" : "were"} not pasted.`);
	return { doc, made, left, notes: [...notes], dropped };
}
/** What there is to say after effects were put on rows, or "" when all went as asked. word: "Pasted" or "Applied". */
export function tell(doc, word, { made, left, notes = [] }) {
	const out = [...notes], on = new Set(made.map((m) => m.row)), all = new Set([...on, ...left.map((l) => l.row)]), whys = new Map(); for (const l of left) (whys.get(l.why) ?? whys.set(l.why, []).get(l.why)).push(l.row);
	const names = (rows) => { const n = rows.slice(0, 3).map((r) => rowName(doc, r)); return rows.length > 3 ? `${n.join(", ")} and ${rows.length - 3} more` : say(n); };
	if (left.length && !on.size && all.size === 1) out.unshift(`${[...whys.keys()].map((w) => w[0].toUpperCase() + w.slice(1)).join("; ")}. It can't be used on ${names([...all])}.`);
	else if (left.length) out.unshift(`${word} on ${on.size} of ${all.size}. Left out: ${[...whys].map(([w, r]) => `${names(r)} (${w})`).join("; ")}.`);
	return out.join(" ");
}

// --- into ordinary keyframes ---
const line = (t, v, hold) => ({ t, v, inInterp: "linear", outInterp: hold ? "hold" : "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true });
/** Whether toKeys has anything to do on this row: a movement effect that is on, up to the one with this id. */
export const canTurn = (doc, row, upTo = null) => { const l = stackOf(doc, row), n = upTo === null ? l.length : l.findIndex((e) => e.id === upTo) + 1; return l.slice(0, n).some((e) => e.on && e.k?.group === "move"); };
/**
 * The movement effects of these rows as ordinary keyframes, and those effects gone. upTo: only as far as the effect with this id; the later ones go on working, on the new keys. At every frame the picture stays
 * the same to a hair (a thousandth of a stud, a twentieth of a degree or a pixel). What is off, and what changes the look, stays. A sentence when that would be too many keys.
 */
export function toKeys(doc, rows, upTo = null) {
	const { fps, length } = doc.comp, frames = Math.floor(length * fps + 1e-6), tracks = { ...doc.tracks }, statics = { ...doc.statics }, gone = []; let sum = 0;
	for (const row of rowsFor(doc, rows)) {
		if (!canTurn(doc, row, upTo)) continue; const l = stackOf(doc, row), n = upTo === null ? l.length : l.findIndex((e) => e.id === upTo) + 1, now = put(doc, row, full(doc, row).slice(0, n)); gone.push(...l.slice(0, n).filter((e) => e.on && e.k?.group === "move"));
		// an effect that comes after and shows other moments also looks between the frames
		const part = own(doc.shakes, row) && !l.slice(0, n).some((e) => e.id === "shake") ? without(shake.remove(now, [row]), () => false) : now, fine = l.slice(n).some((e) => e.on && e.k?.rests) ? 4 : 1, m = base.moves(part, row, { from: 0, to: length }) ?? { keys: [], jumps: [] }, see = base.sampler(part, row);
		for (const id of [...shake.partOf(doc, row).all, ...row === "Root" && !isScene(doc) ? ["Body.Air"] : []]) {
			if (id === null) continue; const old = doc.tracks[id] ?? [], near = /rotation|facing/.test(id) || isFlat(doc) ? .05 : .001, still = doc.statics[id], seen = (t) => see(id, t);
			const jumps = [...new Set([...old.filter((k, i) => i && old[i - 1].outInterp === "hold").map((k) => k.t), ...m.jumps])].filter((t) => t > 0 && t <= length + 1e-6 && Math.abs(seen(t) - seen(t - 4e-6)) > near / 50), jump = (t) => jumps.some((j) => Math.abs(j - t) < 1e-6);
			const all = [...old.map((k) => k.t), ...m.keys, ...jumps, ...Array.from({ length: frames * fine + 1 }, (_, f) => f / (fps * fine))].filter((t) => t >= 0 && t <= length + 1e-6).sort((a, b) => a - b), ts = [], held = new Set();
			// a jump a hair after a moment that shows something else (a loop shows its last pose once more): that moment holds until the next one
			for (const t of all) { const i = ts.length - 1; if (i >= 0 && t - ts[i] < 1e-5) { if (jump(t)) { if (t - ts[i] > 1.5e-6 && Math.abs(seen(t) - seen(ts[i])) > near / 50) held.add(ts[i]); else ts[i] = t; } } else ts.push(t); }
			if (!old.length && ts.every((t) => Math.abs(seen(t) - still) < 1e-9)) continue; if (old.length && ts.every((t) => Math.abs(seen(t) - base.after(doc, id, t, 0)) < 1e-9)) continue;
			let some = [], keys = []; const close = (hold) => { const vs = some.map(seen), k = shake.fewer(some, vs, near); k.forEach((i, j) => keys.push(line(some[i], Number(vs[i].toPrecision(9)) + 0, hold && j === k.length - 1))); some = []; };
			for (const t of ts) { if (some.length && (jump(t) || held.has(some.at(-1)))) close(true); some.push(t); } close(false);
			if ((sum += keys.length) > LIMITS.keys) return `That would be more than ${LIMITS.keys.toLocaleString("en-US")} keyframes. Turn fewer parts into keyframes at once, or make the effects slower.`;
			tracks[id] = keys; delete statics[id];
		}
	}
	return gone.length ? remove({ ...doc, tracks, statics }, gone) : doc;
}

// --- when the document is edited ---
const flip = (row, e) => (row === "Root" || row === "Neck") && e.kind === "sway" ? { ...e, position: e.position.map(([s, f], i) => [i === 0 ? -s + 0 : s, f]), rotation: e.rotation.map(([s, f], i) => [i ? -s + 0 : s, f]) } : e;
/** The rows of which every key is among these: a part that is copied as a whole. */
function wholeRows(doc, refs) {
	const n = new Map(), all = new Map(), rowOf = (id) => { const r = id.slice(0, id.indexOf(".")); return r === "Body" && !isScene(doc) ? "Root" : r; }; for (const [id, l] of Object.entries(doc.tracks)) all.set(rowOf(id), (all.get(rowOf(id)) ?? 0) + l.length);
	for (const k of refs) if (doc.tracks[k.id]) n.set(rowOf(k.id), (n.get(rowOf(k.id)) ?? 0) + 1); return [...n].filter(([r, c]) => c === all.get(r)).map(([r]) => r);
}
/** Values without keys of a row's effects, by the end of their name. */
const stillOf = (doc, row) => Object.fromEntries(Object.entries(doc.statics).filter(([id]) => split(id)?.row === row).map(([id, v]) => [id.slice(row.length + 1), v]));
/** A whole stack on a row that has none: the ids stay, so that the keys that come along fit. */
function give(doc, row, list, still) {
	if (own(doc.effects, row) || count(doc) + list.length > LIMITS.all) return doc; const fit = list.filter((e) => isBare(e) || !kindOf(e.kind) || whyNot(doc, row, e.kind) === null); if (!fit.length) return doc;
	const can = shake.partOf(doc, row), cut = (e) => kindOf(e.kind) && Array.isArray(e.position) ? { ...e, position: e.position.map((p, i) => can.position[i] === null ? [0, p[1]] : p), rotation: e.rotation.map((p, i) => can.rotation[i] === null ? [0, p[1]] : p) } : e;
	const d = put(doc, row, fit.map(cut)), statics = { ...d.statics }; for (const [tail, v] of Object.entries(still)) { const s = split(`${row}.${tail}`); if (s && fit.some((e) => e.id === s.id) && !d.tracks[`${row}.${tail}`]?.length) statics[`${row}.${tail}`] = v; }
	return { ...d, statics: filled(d.effects ?? {}, d.tracks, statics) };
}
/** Takes away what belongs to no effect, and gives every effect the values it should have. */
/** What an effect counts by the second: speeds and pictures a second, and how long something lasts. */
const PACE = { speed: -1, rate: -1, time: 1 };
/** Another frame rate with every key on its frame (framesKept in retime.mjs): all times are `scale` times as long, and the effects go along, so that every frame looks as before. Only as far as a value may go. */
function paced(doc, { time, scale }) {
	const tracks = { ...doc.tracks }, statics = { ...doc.statics };
	for (const [row, l] of Object.entries(doc.effects ?? {})) for (const e of l) {
		const k = isBare(e) ? null : kindOf(e.kind); if (k?.group !== "move") continue;
		if (e.skips) doc = edit(doc, row, e.id, (x) => ({ ...x, skips: x.skips.map(([t, n]) => [time(t), n]) }));
		for (const p of k.params) {
			if (!own(PACE, p.name)) continue; const by = scale ** PACE[p.name], to = (v) => { const n = clamp(Number((v * by).toPrecision(12)), p.min, p.max); return p.type === "whole" ? Math.round(n) : n; }, eased = (x) => ({ ...x, speed: x.speed * by });
			if (!p.keys) { doc = edit(doc, row, e.id, (x) => ({ ...x, [p.name]: to(x[p.name]) })); continue; }
			const id = paramId(row, e.id, p.name); if (tracks[id]) tracks[id] = tracks[id].map((q) => ({ ...q, v: to(q.v), inEase: eased(q.inEase), outEase: eased(q.outEase) })); if (statics[id] !== undefined) statics[id] = to(statics[id]);
		}
	}
	return doc.effects === undefined ? doc : { ...doc, tracks, statics };
}
function clean(doc) {
	for (const [row, l] of Object.entries(doc.effects ?? {})) { let bare = false; doc = put(doc, row, l.some(isBare) ? l.filter((e) => !isBare(e) || !bare && (bare = true)) : l); }
	doc = without(doc, (id) => split(id) !== null && !has(doc, id)); if (doc.effects === undefined) return doc; const statics = filled(doc.effects, doc.tracks, doc.statics); return statics === doc.statics ? doc : { ...doc, statics };
}
const percent = (l) => l.map((k) => copyKey(k, shake.perOf(shake.ampOf("x"))));
export const effects = {
	name: "effects", field: "effects", isId, defs, has, rule, parse, filled, check,
	/** For a value from outside: a sentence when there is no such effect on that part. */
	missing: (doc, id) => { if (has(doc, id)) return null; const { row, id: fx } = split(id); return `${id.slice(0, 100)}: ${find(doc, row, fx) ? "that effect has no such number" : `${row.slice(0, 60)} has no effect ${fx}`}`; },
	out: (value) => Object.fromEntries(sortedRows(value).map((row) => [row, value[row].map((e) => {
		if (isBare(e)) return e.name ? { kind: "shake", name: e.name } : { kind: "shake" }; const k = kindOf(e.kind); if (!k) return structuredClone({ ...e, [ROWS]: undefined });
		const o = { id: e.id, kind: e.kind, on: e.on, name: e.name ?? null }; for (const n of [...fieldsOf(k).map((p) => p.name), ...k.extra]) if (e[n] !== undefined) o[n] = structuredClone(e[n]); return o;
	})])),
	removed(doc, rows) { for (const r of rows) doc = put(doc, r, []); return without(doc, (id) => rows.includes(split(id)?.row)); },
	duplicated(doc, map) {
		const list = Object.entries(map).filter(([a]) => own(doc.effects, a)); if (!list.length) return doc; const next = { ...doc.effects }, tracks = { ...doc.tracks }, statics = { ...doc.statics };
		for (const [a, b] of list) { next[b] = doc.effects[a].map((e) => ({ ...e })); for (const [from, to] of [[doc.tracks, tracks], [doc.statics, statics]]) for (const id of Object.keys(from)) { const s = split(id); if (s?.row === a) to[`${b}.${s.id}${s.name}`] ??= from[id]; } }
		return { ...doc, effects: next, tracks, statics };
	},
	/** A part that is copied with all its keys takes its effects along; single keys of an effect only fit the same kind of effect. */
	carried(doc, refs) {
		if (doc.effects === undefined) return undefined; const kinds = {}, stacks = {};
		for (const { id } of refs) { const s = split(id), e = entryAt(doc, s); if (e) kinds[`${s.row}.${s.id}`] = e.kind; }
		for (const row of wholeRows(doc, refs)) if (own(doc.effects, row)) stacks[row] = { list: doc.effects[row], still: stillOf(doc, row), flat: isFlat(doc) };
		return Object.keys(kinds).length || Object.keys(stacks).length ? { stacks, kinds } : undefined;
	},
	pasted(doc, data, target) { for (const [from, c] of Object.entries(data.stacks)) { const row = target(`${from}.fx1Amount`).split(".")[0]; if (c.flat === isFlat(doc) && rowsFor(doc, [row]).includes(row)) doc = give(doc, row, c.list, c.still); } return doc; },
	suits(data, from, doc, to) { const a = split(from), b = split(to); return a === null || b === null || data.kinds[`${a.row}.${a.id}`] === entryAt(doc, b)?.kind; },
	mirrored(data, swap) {
		const name = (r) => swap[r] ?? r, on = (o, f) => Object.fromEntries(Object.entries(o).filter(([r]) => r.split(".")[0] !== "Weapon").map(f));
		return { stacks: on(data.stacks, ([r, c]) => [name(r), { ...c, list: c.list.map((e) => flip(r, e)) }]), kinds: on(data.kinds, ([k, v]) => { const [r, id] = k.split("."); return [`${name(r)}.${id}`, v]; }) };
	},
	otherSide(doc, from, to, { before, keys, keyed }) {
		if (own(before.effects, to)) {
			// the other side has effects of its own and keeps them: keys only land on the same kind
			let tracks = null, statics = doc.statics; for (const id of Object.keys(doc.tracks)) { const s = split(id); if (s?.row !== to || doc.tracks[id] === before.tracks[id]) continue; if (entryAt(before, { row: from, id: s.id })?.kind === entryAt(before, s)?.kind) continue; tracks ??= { ...doc.tracks }; if (before.tracks[id]) tracks[id] = before.tracks[id]; else { delete tracks[id]; if (own(before.statics, id)) statics = { ...statics, [id]: before.statics[id] }; } }
			return clean(tracks ? { ...doc, tracks, statics } : doc);
		}
		return clean(own(before.effects, from) && (keyed || wholeRows(before, keys).includes(from)) ? give(doc, to, before.effects[from], stillOf(before, from)) : doc);
	},
	looped(doc) { for (const [row, l] of Object.entries(doc.effects ?? {})) for (const e of l) if (e.on === true && e.loop === false && kindOf(e.kind)) doc = edit(doc, row, e.id, (x) => ({ ...x, loop: true })); return doc; },
	/** A further shake moves along when time is put in before it, as the first one does: worked out by shake.mjs, on a stand-in where it is the first. */
	settle(doc, was, how) {
		if (how.scale) return paced(doc, how);
		for (const [row, l] of Object.entries(doc.effects ?? {})) for (const e of l) if (e.kind === "shake" && e.id) {
			const old = listOf(was, row).find((x) => x.id === e.id); if (old?.kind !== "shake") continue;
			const alone = (d, x) => { const tracks = {}, statics = {}, a = paramId(row, e.id, "amount"), s = paramId(row, e.id, "speed"); if (d.tracks[a]) tracks[shake.ampOf(row)] = d.tracks[a] === was.tracks[a] ? (keep.a ??= percent(d.tracks[a])) : percent(d.tracks[a]); else statics[shake.ampOf(row)] = (d.statics[a] ?? 0) * 100; if (d.tracks[s]) tracks[shake.freqOf(row)] = d.tracks[s]; else statics[shake.freqOf(row)] = d.statics[s] ?? 0; return { kind: "scene", layers: [], comp: d.comp, tracks, statics, shakes: { [row]: x } }; }, keep = {};
			const r = shake.settle(alone(was, { ...old }), alone(doc, e), how).shakes[row]; if (r !== e) doc = edit(doc, row, e.id, () => r);
		}
		return doc;
	},
	edited: (before, after) => before.effects === after.effects && before.shakes === after.shakes && before.tracks === after.tracks && before.statics === after.statics || after.effects === undefined && before.effects === undefined ? after : clean(after),
	/** What to say before a file for Roblox is written. */
	lost(doc) {
		const rows = [...new Set([...Object.keys(doc.effects ?? {}), ...Object.keys(doc.shakes ?? {})])].filter((r) => r !== "Weapon"), all = rows.flatMap((r) => stackOf(doc, r)), on = [...new Set(all.filter((e) => e.on && e.k).map((e) => e.k.label))], newer = [...new Set(all.filter((e) => !e.k).map((e) => e.kind))], out = [];
		if (doc.effects === undefined) return out;
		if (on.length) out.push(`${say(on)} ${on.length === 1 ? "is" : "are"} written as keyframes. In your project ${on.length === 1 ? "it stays an effect" : "they stay effects"}.`);
		if (newer.length) out.push(`${say(newer.map((n) => `“${n}”`))} ${newer.length === 1 ? "comes" : "come"} from a newer Armature and ${newer.length === 1 ? "stays" : "stay"} out.`);
		if (own(doc.effects, "Weapon")) out.push("The effects of the weapon stay out with it."); return out;
	}
};
