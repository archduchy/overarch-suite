// Presets of effects: the text of a .r6fx file (docs/120-contract.md, 2.5), read or refused with one sentence, and what goes in and out of a project through shared/effects.mjs. A preset may come from
// anyone: nothing in it names a place, a part or a program, everything unknown is refused, and it is data only. The files themselves are main/presets.cjs's. Notes: docs/120-effects.md.
import * as effects from "./effects.mjs";
import * as base from "./base.mjs";
import { MOVE_PRESETS } from "./move-presets.mjs";

export const FORMAT = "armature-effects", EXT = ".r6fx", LIMITS = { bytes: 1048576, effects: 16, keys: 5000, name: 40, files: 1000 };
const NEWER = "This preset was made by a newer Armature.", isObj = (x) => typeof x === "object" && x !== null && !Array.isArray(x), HOW = ["linear", "bezier", "hold"], num = (v) => typeof v === "number" && Number.isFinite(v);
class Bad extends Error { }
const fail = (m) => { throw new Bad(m); };
function only(x, at, fields) { if (!isObj(x)) fail(`${at} must be an object`); for (const k of Object.keys(x)) if (!fields.includes(k)) fail(`${at} has an unknown field ${k.slice(0, 40)}`); return x; }
const ease = (x, at) => { const e = only(x, at, ["speed", "influence", "across"]); if (!num(e.speed)) fail(`${at}.speed must be a number`); if (!num(e.influence) || e.influence < .1 || e.influence > 100) fail(`${at}.influence must be from 0.1 to 100`); return { speed: e.speed, influence: e.influence, ...e.across === undefined ? {} : base.easeIn(e.across, at, fail) }; };
function readKeys(l, p, at) {
	if (!Array.isArray(l) || !l.length) fail(`${at} must be a list of keys`); let last = -1;
	return l.map((x, i) => {
		const w = `${at}[${i}]`, k = only(x, w, ["t", "v", "inInterp", "outInterp", "inEase", "outEase", "continuous", "auto"]); if (!num(k.t) || k.t < 0 || k.t > 3600) fail(`${w}.t must be from 0 to 3600`); if (k.t <= last) fail(`${at}: its times are not in order`); last = k.t;
		if (!num(k.v) || k.v < p.min || k.v > p.max) fail(`${w}.v must be from ${p.min} to ${p.max}`); if (!HOW.includes(k.inInterp) || !HOW.includes(k.outInterp)) fail(`${w} must be linear, bezier or hold`); if (typeof k.continuous !== "boolean") fail(`${w}.continuous must be true or false`);
		if (k.auto !== undefined && (k.auto !== true || k.inInterp !== "bezier" || k.outInterp !== "bezier")) fail(`${w}.auto must be true, on a key with bezier on both sides`);
		return { t: k.t + 0, v: k.v + 0, inInterp: k.inInterp, outInterp: k.outInterp, inEase: ease(k.inEase, `${w}.inEase`), outEase: ease(k.outEase, `${w}.outEase`), continuous: k.continuous, ...k.auto ? { auto: true } : {} };
	});
}
const control = /[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
/** null when it can be the name of a preset, else what is wrong with it. */
export const wrongName = (n) => typeof n !== "string" || !n.trim() ? "Give it a name." : n.length > LIMITS.name ? `A name has ${LIMITS.name} characters at most.` : control.test(n) ? "That name has characters that can't be shown." : null;
/** Reads the text of a preset file: { ok: true, preset } or { ok: false, error }, the error one sentence. */
export function parse(text) {
	try {
		if (typeof text !== "string" || text.length > LIMITS.bytes) fail("It is larger than 1 MB."); let x; try { x = JSON.parse(text); } catch { fail("It is not an Armature preset."); }
		if (!isObj(x) || x.format !== FORMAT) fail("It is not an Armature preset."); if (Number.isInteger(x.version) && x.version > effects.VERSION) fail(NEWER); if (x.version !== effects.VERSION) fail("version must be 1");
		only(x, "the preset", ["format", "version", "name", "tip", "app", "space", "width", "fps", "effects"]); const bad = wrongName(x.name); if (bad) fail(bad); if (x.tip !== undefined && (typeof x.tip !== "string" || x.tip.length > 200)) fail("tip must be 200 characters at most"); if (typeof x.app !== "string" || x.app.length > 40) fail("app must be 40 characters at most");
		if (x.space !== "3d" && x.space !== "2d") fail("space must be 3d or 2d"); const flat = x.space === "2d"; if (flat ? !num(x.width) || x.width < 1 || x.width > 100000 : x.width !== null) fail(flat ? "width must be from 1 to 100000" : "width must be null in 3d"); if (!num(x.fps) || x.fps <= 0 || x.fps > 1000) fail("fps must be above 0 and at most 1000");
		if (!Array.isArray(x.effects) || !x.effects.length) fail("effects must be a list of effects"); if (x.effects.length > LIMITS.effects) fail(`It holds more than ${LIMITS.effects} effects.`); let keys = 0;
		const list = x.effects.map((e, i) => {
			const at = `effects[${i}]`; if (!isObj(e)) fail(`${at} must be an object`); const k = effects.kindOf(e.kind); if (!k) fail(typeof e.kind === "string" && e.kind ? `It uses “${e.kind.slice(0, 40)}”, which this Armature doesn't know.` : `${at}.kind must be the name of an effect`);
			if (typeof e.on !== "boolean") fail(`${at}.on must be true or false`); if (e.name !== undefined && e.name !== null && wrongName(e.name)) fail(`${at}.name must be null or 1 to ${LIMITS.name} characters`); if (e.as !== undefined) fail(`${at} has an unknown field as`); if (e.skips !== undefined) fail(`${at} has an unknown field skips`);
			const { values = {}, keys: kept = {}, ...rest } = e, params = k.params.filter((p) => p.keys), names = params.map((p) => p.name); only(values, `${at}.values`, names); only(kept, `${at}.keys`, names);
			for (const p of k.params) if (!p.keys && !Object.hasOwn(e, p.name)) fail(`${at}.${p.name} is missing`);
			const entry = effects.checkEntry(rest, { kind: e.kind, first: {}, can: null, flat, at, fail, before: { kind: e.kind, on: e.on, name: e.name ?? null } }), v = {}, ks = {};
			for (const p of params) {
				if (Object.hasOwn(kept, p.name)) { if (Object.hasOwn(values, p.name)) fail(`${at} has a value and keys for ${p.name}`); ks[p.name] = readKeys(kept[p.name], p, `${at}.keys.${p.name}`); if ((keys += ks[p.name].length) > LIMITS.keys) fail(`It holds more than ${LIMITS.keys.toLocaleString("en-US")} keyframes.`); }
				else if (!Object.hasOwn(values, p.name)) fail(`${at}.values.${p.name} is missing`); else { if (!num(values[p.name]) || values[p.name] < p.min || values[p.name] > p.max) fail(`${at}.values.${p.name} must be from ${p.min} to ${p.max}`); v[p.name] = values[p.name] + 0; }
			}
			return { ...entry, values: v, keys: ks };
		});
		return { ok: true, preset: { format: FORMAT, version: effects.VERSION, name: x.name.trim(), ...x.tip ? { tip: x.tip } : {}, app: x.app, space: x.space, width: x.width, fps: x.fps, effects: list } };
	} catch (e) { if (e instanceof Bad) return { ok: false, error: /[.!]$/.test(e.message) ? e.message : `It can't be read: ${e.message}.` }; throw e; }
}
export const write = (preset) => JSON.stringify(preset, null, "\t") + "\n";
/**
 * A preset of the effects in a clip (effects.clipOf). keys false: each value as it is at the playhead, t. The earliest key is at 0. Gives { preset, left: how many of a newer Armature stayed out }, or { why }.
 */
export function of(clip, name, { keys = true, doc = null, t = 0, app = "1.2.0" } = {}) {
	const bad = wrongName(name); if (bad) return { why: bad }; const list = clip?.list.filter((i) => !i.raw) ?? [], left = (clip?.list.length ?? 0) - list.length; if (!list.length) return { why: left ? "An effect from a newer Armature can't go into a preset." : "There is no effect to save." };
	const all = list.flatMap((i) => Object.values(i.keys)), from = all.reduce((m, l) => Math.min(m, l[0].t), Infinity); if (keys && all.reduce((n, l) => n + l.length, 0) > LIMITS.keys) return { why: `A preset holds ${LIMITS.keys.toLocaleString("en-US")} keyframes at most. Switch With Keyframes off, or turn fewer of them into keyframes.` };
	const out = list.map((i) => {
		const { as, skips, ...fields } = i.fields, values = { ...i.values }, kept = {};
		for (const [n, l] of Object.entries(i.keys)) if (keys) kept[n] = l.map((k) => ({ ...structuredClone(k), t: Number((k.t - from).toFixed(9)) + 0 })); else { const p = effects.KINDS[i.kind].params.find((q) => q.name === n), v = doc ? effects.valueOf(doc, i.from.row, i.from.id, n, t) : l[0].v; values[n] = Math.min(p.max, Math.max(p.min, Number(v.toPrecision(9)))) + 0; }
		return { kind: i.kind, on: i.on, name: i.name, ...structuredClone(fields), values: Object.fromEntries(effects.KINDS[i.kind].params.filter((p) => Object.hasOwn(values, p.name)).map((p) => [p.name, values[p.name]])), keys: kept };
	});
	return { preset: { format: FORMAT, version: effects.VERSION, name: name.trim(), app, space: clip.space, width: clip.width, fps: clip.fps, effects: out }, left };
}
/** A preset as something to paste: effects.paste(doc, rows, clip, { at }). */
export function clipFrom(preset) {
	const auto = base.keyFields([], true).includes("auto"), key = ({ auto: a, ...k }) => a && auto ? { ...k, auto: true } : k;
	return { kind: "effects", version: preset.version, space: preset.space, width: preset.width, fps: preset.fps, list: preset.effects.map(({ kind, on, name, values, keys, ...fields }) => ({ kind, on, name, fields: structuredClone(fields), values: { ...values }, keys: Object.fromEntries(Object.entries(keys).map(([n, l]) => [n, structuredClone(l).map(key)])) })) };
}
/** What it is made of, in words: "Shake and Blur". */
export const about = (preset) => { const l = preset.effects.map((e) => effects.KINDS[e.kind].label), n = [...new Set(l)].map((x) => { const c = l.filter((y) => y === x).length; return c > 1 ? `${c} × ${x}` : x; }); return n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`; };
/** Whether nothing of it can be used here, and why: for one row, or for the kind of project. */
export function whyNot(doc, row, preset) { let why = null; for (const e of preset.effects) { const no = effects.whyNot(doc, row, e.kind); if (!no) return null; why ??= no; } return why; }

/** The file a name stands for: no character and no name Windows has a use of its own for, and no dot in front, as files that are only half written have. */
export function fileName(name) {
	let n = name.normalize("NFC").replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "-").replace(/[. ]+$/, "").trim().replace(/^\.+/, (d) => "_".repeat(d.length)); if (!n) n = "Preset"; if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\.|$)/i.test(n)) n = `_${n}`; return n + EXT;
}
export const sameName = (a, b) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
/** The name, or "X 2" and so on when it is taken. taken(name): whether it is. */
export function freeName(name, taken) { if (!taken(name)) return name; const m = /^(.*\S) (\d{1,4})$/.exec(name), stem = m ? m[1] : name; for (let n = m ? Number(m[2]) + 1 : 2; ; n++) { const end = ` ${n}`, t = stem.slice(0, LIMITS.name - end.length).trimEnd() + end; if (!taken(t)) return t; } }
/** Those that come with the app: always there, never changed. */
export const BUILT = MOVE_PRESETS.map((p) => { const r = parse(JSON.stringify(p)); if (!r.ok) throw new Error(`${p.name}: ${r.error}`); return r.preset; });
