"use strict";
// Claude's ops for effects: addEffect, setEffect, moveEffect, removeEffect, copyEffects, applyPreset and effectsToKeys (shared/effects.mjs). Registered in ops-120.cjs, a module for each name.
// What can't be done is refused as a whole, with the sentence the window would show; presets can be used, never written. Every strength is a plain number.
const E = require("../shared/effects.mjs"), P = require("../shared/presets.mjs");
const KINDS = Object.keys(E.KINDS), text = (v, what, refuse, most = 200) => typeof v === "string" && v && v.length <= most ? v : refuse(`${what} must be text of 1 to ${most} characters`), J = (v) => JSON.stringify(String(v).slice(0, 60));
const PARAMS = [...new Set(Object.values(E.KINDS).flatMap((k) => k.params.map((p) => p.name)))];
const FIELDS = { addEffect: ["layer", "layers", "effect", "at", "on", "name", ...PARAMS], setEffect: ["layer", "id", "on", "name", ...PARAMS], moveEffect: ["layer", "id", "to"], removeEffect: ["layer", "id", "all"], copyEffects: ["from", "ids", "to", "sameMovement", "shift"], applyPreset: ["preset", "layer", "layers", "t"], effectsToKeys: ["layer", "layers"] };

function check(raw, { refuse, only, finite }) {
	const name = raw.op, o = only(raw, name, ["op", ...FIELDS[name]]), op = { ...o };
	const list = (v, what) => { if (!Array.isArray(v) || !v.length || v.length > 1000) refuse(`${what} must be a list of layers, such as ["RightShoulder","o1"]`); return v.map((x) => text(x, what, refuse)); };
	const whole = (v, what) => { if (!Number.isInteger(v) || v < 0 || v > 1000) refuse(`${what} must be a whole number, 0 for the first place`); return v; };
	if (FIELDS[name].includes("layers")) { if ((o.layer === undefined) === (o.layers === undefined)) refuse("give layer, or layers with a list"); op.layers = o.layers === undefined ? [text(o.layer, "layer", refuse)] : list(o.layers, "layers"); delete op.layer; }
	else if (name !== "copyEffects") text(o.layer, "layer", refuse);
	if (name === "addEffect") { if (!E.kindOf(o.effect)) refuse(`effect must be one of ${KINDS.join(", ")}`); if (o.at !== undefined) whole(o.at, "at"); }
	if (name === "setEffect" || name === "moveEffect" || name === "removeEffect" && o.all === undefined) text(o.id, "id", refuse, 20);
	if (name === "removeEffect" && o.all !== undefined && (o.all !== true || o.id !== undefined)) refuse("give an id, or all: true");
	if (name === "moveEffect") whole(o.to, "to");
	if (name === "copyEffects") { text(o.from, "from", refuse); if (o.ids !== undefined) op.ids = list(o.ids, "ids"); op.to = list(o.to, "to"); if (o.sameMovement !== undefined && typeof o.sameMovement !== "boolean") refuse("sameMovement must be true or false"); if (o.shift !== undefined) finite(o.shift, "shift"); }
	if (name === "applyPreset") { text(o.preset, "preset", refuse, 100); if (o.t !== undefined && finite(o.t, "t") < 0) refuse("t must be 0 or more"); }
	if (o.on !== undefined && typeof o.on !== "boolean") refuse("on must be true or false");
	if (o.name !== undefined && o.name !== null && (typeof o.name !== "string" || !o.name.trim() || o.name.length > E.LIMITS.name)) refuse(`name must be null or 1 to ${E.LIMITS.name} characters`);
	for (const n of PARAMS) if (FIELDS[name].includes(n) && o[n] !== undefined) {
		const v = o[n], one = (x, at) => typeof x === "number" ? finite(x, at) : x; if (typeof v === "number") finite(v, n); else if (Array.isArray(v)) {
			if (v.length !== 3) refuse(`${n} must be a list for X, Y and Z: each a size, [size, how many times as fast], or null to leave it`); op[n] = v.map((x, i) => { const at = `${n}[${i}]`; if (x === null) return null; const l = Array.isArray(x) ? x : [x]; if (l.length < 1 || l.length > 2 || l.some((y) => typeof y !== "number")) refuse(`${at} must be a size, [size, how many times as fast] or null`); return l.map((y) => one(y, at)); });
		} else if (typeof v !== "boolean" && typeof v !== "string") refuse(`${n} must be a number, true or false, a name or a list`);
	}
	return op;
}
const rowOf = (doc, layer, refuse) => E.rowsFor(doc, [layer])[0] ?? refuse(`there is no part ${J(layer)}`);
const entry = (doc, row, id, refuse) => E.find(doc, row, id) ?? refuse(`${row} has no effect ${J(id)}; it has ${E.stackOf(doc, row).map((e) => `${e.id} (${e.kind})`).join(", ") || "none"}`);
/** The parameters an op gives, one after the other, each looked at by the rules of its kind. */
function params(doc, row, id, op, refuse) {
	const e = E.find(doc, row, id), k = e.k; if (!k) return refuse(`${e.kind} comes from a newer Armature: its numbers can't be set here`);
	const given = PARAMS.filter((n) => op[n] !== undefined && FIELDS[op.op].includes(n));
	for (const n of given) {
		const p = k.params.find((x) => x.name === n); if (!p) refuse(`${e.kind} has no ${n}; it has ${k.params.map((x) => x.name).join(", ")}`); const v = op[n];
		if (p.type === "axes") {
			if (!Array.isArray(v)) refuse(`${n} must be a list for X, Y and Z`); const can = require("../shared/shake.mjs").partOf(doc, row), most = E.mostOf(p, doc.stage !== undefined);
			v.forEach((x, i) => {
				if (x === null) return; const [size, times] = x; if (size !== 0 && can[n][i] === null) refuse(`${row} can't ${n === "rotation" ? "turn" : "move"} along ${"XYZ"[i]}`);
				if (size < (p.min < 0 ? -most : 0) || size > most) refuse(`${n}[${i}]: the size must be from ${p.min < 0 ? -most : 0} to ${most}`); if (times !== undefined && (times < p.times[0] || times > p.times[1])) refuse(`${n}[${i}]: how many times as fast must be from ${p.times[0]} to ${p.times[1]}`);
				if (can[n][i] === null) return; doc = E.setAxis(doc, row, id, n, i, 0, size + 0); if (times !== undefined) doc = E.setAxis(doc, row, id, n, i, 1, times + 0);
			});
		} else if (p.type === "number" || p.type === "whole") {
			if (typeof v !== "number" || v < p.min || v > p.max || p.type === "whole" && !Number.isInteger(v)) refuse(`${n} must be ${p.type === "whole" ? "a whole number" : "a number"} from ${p.min} to ${p.max}`);
			if (!p.keys) doc = E.setField(doc, row, id, n, v); else { const at = E.paramId(row, id, n), { [at]: _, ...tracks } = doc.tracks; doc = { ...doc, tracks, statics: { ...doc.statics, [at]: require("../shared/shake.mjs").toFile(at, v) } }; }
		} else if (p.type === "switch") { if (typeof v !== "boolean") refuse(`${n} must be true or false`); doc = E.setField(doc, row, id, n, v); }
		else if (p.type === "choice") { if (!p.choices.some(([c]) => c === v)) refuse(`${n} must be ${p.choices.map(([c, l]) => `"${c}" (${l})`).join(", ")}`); doc = E.setField(doc, row, id, n, v); }
		else { if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v)) refuse(`${n} must be a colour like "#ff8000"`); doc = E.setField(doc, row, id, n, v.toLowerCase()); }
	}
	if (op.on !== undefined) doc = E.setOn(doc, row, id, op.on); if (op.name !== undefined) doc = E.rename(doc, row, id, op.name); return doc;
}
function apply(doc, op, refuse) {
	const rows = op.layers ? [...new Set(op.layers.map((l) => rowOf(doc, l, refuse)))] : [], all = (r, word) => { if (r.left.length) refuse(E.tell(doc, word, { ...r, made: [], notes: [] }) + " Nothing was changed."); return r.doc; };
	switch (op.op) {
		case "addEffect": {
			const r = E.add(doc, rows, op.effect, { seed: op.effect === "shake" && op.seed !== undefined ? op.seed : 1 + (rows.length + E.count(doc)) * 7919 % 999983 }); let d = all(r, "Added"); for (const { row, id } of r.made) { d = params(d, row, id, op, refuse); if (op.at !== undefined) d = E.move(d, row, id, op.at); } return d;
		}
		case "setEffect": { const row = rowOf(doc, op.layer, refuse); entry(doc, row, op.id, refuse); return params(doc, row, op.id, op, refuse); }
		case "moveEffect": { const row = rowOf(doc, op.layer, refuse); entry(doc, row, op.id, refuse); return E.move(doc, row, op.id, op.to); }
		case "removeEffect": { const row = rowOf(doc, op.layer, refuse); if (op.all) { if (!E.stackOf(doc, row).length) refuse(`${op.layer} has no effects`); return E.clear(doc, [row]); } entry(doc, row, op.id, refuse); return E.remove(doc, [{ row, id: op.id }]); }
		case "copyEffects": {
			const from = rowOf(doc, op.from, refuse), to = [...new Set(op.to.map((l) => rowOf(doc, l, refuse)))]; for (const id of op.ids ?? []) entry(doc, from, id, refuse); const clip = E.clipOf(doc, from, op.ids ?? null) ?? refuse(`${op.from} has no effects`);
			const by = op.shift ?? 0, times = clip.list.flatMap((i) => Object.values(i.keys).flatMap((l) => l.map((k) => k.t))), first = times.length ? times.reduce((a, t) => Math.min(a, t), Infinity) : 0; if (first + by < 0) refuse("shift would put a key before the start"); return all(E.paste(doc, to, clip, by ? { at: first + by, same: op.sameMovement } : { original: true, same: op.sameMovement }), "Copied");
		}
		case "applyPreset": { const F = require("./presets.cjs"), p = F.named(op.preset) ?? refuse(`there is no preset ${J(op.preset)}; there are ${F.namesOf().slice(0, 60).map(J).join(", ")}`); return all(E.paste(doc, rows, P.clipFrom(p), { at: op.t ?? 0 }), "Applied"); }
		case "effectsToKeys": { if (!rows.some((r) => E.canTurn(doc, r))) refuse("there is no movement effect that is on, so there is nothing to turn into keyframes (effects that change the look have none)"); const d = E.toKeys(doc, rows); return typeof d === "string" ? refuse(d) : d; }
	}
}
/** What the op can change, as text, to tell whether it did. */
function touched(doc, op) {
	const rows = new Set(E.rowsFor(doc, op.layers ?? (op.op === "copyEffects" ? op.to : [op.layer]))), of = (id) => { const r = id.split(".")[0]; return rows.has(r === "Body" && doc.kind !== "scene" ? "Root" : r); };
	return JSON.stringify([[...rows].map((r) => [doc.effects?.[r] ?? null, doc.shakes?.[r] ?? null]), Object.entries(doc.tracks).filter(([id]) => of(id)), Object.entries(doc.statics).filter(([id]) => of(id))]);
}
/** For read_animation's summary: every stack in its order, with the id each effect goes by. Nothing when there is none but plain shakes, which are listed as before. */
const summary = (doc) => doc.effects === undefined ? {} : { effects: Object.fromEntries([...new Set([...Object.keys(doc.effects), ...Object.keys(doc.shakes ?? {})])].map((row) => [row, E.stackOf(doc, row).map((e) => {
	if (!e.k) return { id: e.id, kind: e.kind.slice(0, 60), on: e.on, note: "from a newer Armature, kept as it is, does nothing here" }; const i = E.itemOf(doc, row, e.id);
	return { id: e.id, kind: e.kind, on: e.on, ...e.name ? { name: e.name } : {}, ...i.fields, ...Object.fromEntries(e.k.params.filter((p) => p.keys).map((p) => [p.name, i.keys[p.name] ? `${i.keys[p.name].length} keyframes on ${E.paramId(row, e.id, p.name)}` : i.values[p.name]])) };
})])) };
const module_ = { check, apply, text: touched, summary };
module.exports = { NAMES: Object.keys(FIELDS), op: module_ };
