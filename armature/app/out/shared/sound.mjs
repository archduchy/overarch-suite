// Sound of a document (docs/130-contract.md): the field `doc.sound`, how it is read, checked and written, and all sums about when what is heard. For both sides, pure: no audio in here.
// Places and lengths on the timeline are whole samples at 48,000 a second, whatever the file or the device runs at; places inside a sound are frames of it at the same rate. Loudness is in dB
// (-60 is silent), pan from -100 to 100, pitch in half tones. In memory every record has all its fields; the file leaves out what is as usual.
import { FX, FX_MOST, MODS, MODS_MOST, TARGETS_MOST, paramOf, bendOf, oddMods } from "./sound-fx.mjs";
export { FX, newFx, MODS, newMod, paramOf, lineAt, paramLineAt, bendOf, movesOf } from "./sound-fx.mjs";

export const RATE = 48000, SILENT = -60;
/** `source.place` of a sound that was baked here for Roblox; its `source.title` is the fingerprint of what it was baked from. */
export const BAKED = "Baked for Roblox";
export const LIMITS = { volume: [SILENT, 24], pan: [-100, 100], pitch: [-48, 48], speed: [.05, 20], files: 5000, tracks: 500, clips: 50000, patterns: 1000, rows: 64, steps: 512, points: 20000, hits: 4000, samples: 3600 * RATE * 2, frames: 3600 * RATE * 4 };
export const CURVES = ["power", "line", "smooth", "fast", "slow"], SHAPES = ["line", "smooth", "hold"], SIDES = ["both", "left", "right"], EXTENSIONS = ["wav", "mp3", "ogg", "flac", "m4a", "aac", "opus"];

// --- records: a field is [kind, first, …] ---
const num = (first, [a, b]) => ["num", first, a, b], int = (first, a, b) => ["int", first, a, b], bool = (first) => ["bool", first], text = (first, most = 200) => ["text", first, most], one = (first, list) => ["one", first, list], id = (first) => ["id", first], needed = Symbol("needed");
const MOVE = { volume: num(0, LIMITS.volume), pan: num(0, LIMITS.pan), pitch: num(0, LIMITS.pitch) };
const TRACK = { id: id(needed), name: text(needed), kind: one("sound", ["sound", "bus"]), volume: MOVE.volume, pan: MOVE.pan, mute: bool(false), solo: bool(false), lock: bool(false), out: id(null), height: int(56, 24, 400), tint: int(0, 0, 7), fx: ["fx", []], lines: ["lines", {}], mods: ["mods", []], sends: ["sends", []] };
const CLIP = {
	id: id(needed), track: id(needed), file: id(null), pattern: id(null), at: int(needed, 0, LIMITS.samples), length: int(needed, 1, LIMITS.samples), from: num(0, [0, LIMITS.frames]),
	speed: num(1, LIMITS.speed), pitch: MOVE.pitch, keepPitch: bool(false), reverse: bool(false), volume: MOVE.volume, pan: MOVE.pan, side: one("both", SIDES),
	fadeIn: int(0, 0, LIMITS.samples), fadeOut: int(0, 0, LIMITS.samples), fadeInCurve: one("power", CURVES), fadeOutCurve: one("power", CURVES),
	hit: ["num?", null, 0, LIMITS.frames], vary: ["vary", null], mute: bool(false), group: id(null), link: id(null), name: text(""), fx: ["fx", []], lines: ["lines", {}, "pitch"], mods: ["mods", []]
};
const FILE = { id: id(needed), sha: ["sha", needed], name: text(needed), ext: one(needed, EXTENSIONS), frames: int(needed, 1, LIMITS.frames), channels: int(1, 1, 2), hits: ["hits", []], path: ["path", null], source: ["source", null], roblox: ["int?", null, 1, Number.MAX_SAFE_INTEGER], made: ["made", null] };
const PATTERN = { id: id(needed), name: text(needed), steps: int(16, 1, LIMITS.steps), unit: one("frames", ["frames", "bpm"]), every: num(3, [.25, 999]), swing: num(0, [0, 100]), rows: ["rows", []] };
const ROW = { id: id(needed), name: text(""), file: id(needed), ...MOVE, speed: num(1, LIMITS.speed), keepPitch: bool(false), from: num(0, [0, LIMITS.frames]), length: ["num?", null, 1, LIMITS.frames], hit: ["num?", null, 0, LIMITS.frames], choke: bool(false), mute: bool(false), solo: bool(false), vary: ["vary", null], steps: ["steps", []] };
const MASTER = { volume: MOVE.volume, limiter: bool(true), ceiling: num(-1, [-24, 0]), fx: ["fx", []], lines: ["lines", {}], mods: ["mods", []], roblox: ["int?", null, 1, Number.MAX_SAFE_INTEGER], robloxOf: text("", 64) }; // the id of the whole mix as one sound on Roblox, and which mix that was
const SOURCE = { place: text(""), title: text("", 500), author: text("", 500), license: text("", 500), credit: text("", 2000), url: text("", 2000) }, VARY = { pitch: num(0, [0, 24]), volume: num(0, [0, 24]), seed: int(0, 0, 999999) };
/** The least and most a field of these may be, for the window and for Claude's ops. */
export const FIELDS = { track: TRACK, clip: CLIP, file: FILE, pattern: PATTERN, row: ROW, master: MASTER, vary: VARY };

const same = (a, b) => a === b || typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b);
const plain = (v, at, fail) => { if (v === null || typeof v !== "object" || Array.isArray(v)) fail(`${at} must be an object`); return v; };
const list = (v, most, at, fail) => { if (!Array.isArray(v)) fail(`${at} must be a list`); if (v.length > most) fail(`${at} has more than ${most} entries`); return v; };
const number = (v, a, b, at, fail) => { if (typeof v !== "number" || !(v >= a && v <= b)) fail(`${at} must be a number from ${a} to ${b}`); return v + 0; };
/** A parameter of an effect or a modulator as a line names it: "x3.freq". */
const KEY = /^[A-Za-z][A-Za-z0-9]{0,23}\.[A-Za-z][A-Za-z0-9]{0,15}$/;
const isId = (v) => typeof v === "string" && /^[A-Za-z][A-Za-z0-9]{0,23}$/.test(v);
const words = (v, most, at, fail) => { if (typeof v !== "string" || v.length > most) fail(`${at} must be text of at most ${most} characters`); return v; };
const from = (v, at, fail) => { if (v === undefined || v === null) return null; if (!isId(v)) fail(`${at}.from must be a track or a bus`); return v; };
const numbers = (params, f, at, fail) => Object.fromEntries(params.map(([k, , a, b, first, , how]) => { const x = f[k] === undefined ? first : number(f[k], a, b, `${at}.${k}`, fail); if (Array.isArray(how) && !Number.isInteger(x)) fail(`${at}.${k} must be a whole number`); return [k, x]; }));
/** How a sound was made in the app: { by, version, data }, so it can be opened and made again. `data` is plain and belongs to the maker, who checks it before use: it may come from anyone's file. */
export const MAKERS = ["synth", "whoosh", "grains", "bounce", "wave", "spectrum", "recording", "variation"];
const DATA_MOST = 65536, DEEP = 12;
function madeOf(v, at, fail) {
	plain(v, at, fail); for (const k of Object.keys(v)) if (!["by", "version", "data"].includes(k)) fail(`${at}: unknown field ${JSON.stringify(k).slice(0, 60)}`); if (!MAKERS.includes(v.by)) fail(`${at}.by must be ${MAKERS.join(", ")}`); if (!Number.isInteger(v.version) || v.version < 1 || v.version > 1000) fail(`${at}.version must be a whole number from 1 to 1000`); plain(v.data, `${at}.data`, fail);
	const go = (x, deep) => { if (deep > DEEP) fail(`${at}.data goes too deep`); if (x === null || typeof x === "string" || typeof x === "boolean" || Number.isFinite(x)) return x; if (Array.isArray(x)) return x.map((y) => go(y, deep + 1)); if (typeof x !== "object") fail(`${at}.data holds something that is no plain value`); return Object.fromEntries(Object.entries(x).map(([k, y]) => { if (k === "__proto__") fail(`${at}.data has a field that may not be`); return [k, go(y, deep + 1)]; })); };
	const data = go(v.data, 0); if (JSON.stringify(data).length > DATA_MOST) fail(`${at}.data is longer than ${DATA_MOST} characters`); return { by: v.by, version: v.version, data };
}
/** One value by its field; `at` says where, for the message. */
function value([kind, , a, b], v, at, fail) {
	switch (kind) {
		case "num": return number(v, a, b, at, fail);
		case "num?": return v === null ? null : number(v, a, b, at, fail);
		case "int": if (!Number.isSafeInteger(v) || v < a || v > b) fail(`${at} must be a whole number from ${a} to ${b}`); return v + 0;
		case "int?": if (v !== null && (!Number.isSafeInteger(v) || v < a || v > b)) fail(`${at} must be a whole number from ${a} to ${b}`); return v;
		case "bool": if (typeof v !== "boolean") fail(`${at} must be true or false`); return v;
		case "text": return words(v, a, at, fail);
		case "one": if (!a.includes(v)) fail(`${at} must be ${a.join(", ")}`); return v;
		case "id": if (!isId(v)) fail(`${at} must be a short name of letters and digits`); return v;
		case "sha": if (typeof v !== "string" || !/^[0-9a-f]{64}$/.test(v)) fail(`${at} must be a SHA-256 fingerprint`); return v;
		case "path": words(v, 1000, at, fail); if (!/^[A-Za-z]:[\\/]/.test(v) || /[\0-\x1f]/.test(v)) fail(`${at} must be a full path on a drive of this PC`); return v;
		case "vary": return v === null ? null : record(VARY, v, at, fail);
		case "source": return v === null ? null : record(SOURCE, v, at, fail);
		case "hits": return list(v, LIMITS.hits, at, fail).map((h, i, all) => { const p = `${at}[${i}]`; if (!Array.isArray(h) || h.length !== 2) fail(`${p} must be [place, strength]`); const x = [number(h[0], 0, LIMITS.frames, p, fail), number(h[1], 0, 1, p, fail)]; if (i && x[0] <= all[i - 1][0]) fail(`${at} must be in order`); return x; });
		case "steps": return list(v, LIMITS.steps, at, fail).map((s, i, all) => {
			const p = `${at}[${i}]`; if (!Array.isArray(s) || s.length < 1 || s.length > 5) fail(`${p} must be [step, volume, pan, pitch, shift]`);
			if (!Number.isInteger(s[0]) || s[0] < 0 || s[0] >= LIMITS.steps || i && s[0] <= all[i - 1][0]) fail(`${at} must name each step once, in order`);
			return { i: s[0] + 0, volume: number(s[1] ?? 0, ...LIMITS.volume, p, fail), pan: number(s[2] ?? 0, ...LIMITS.pan, p, fail), pitch: number(s[3] ?? 0, ...LIMITS.pitch, p, fail), shift: number(s[4] ?? 0, -50, 50, p, fail) };
		});
		case "rows": return records(ROW, v, LIMITS.rows, at, fail);
		case "lines": { plain(v, at, fail); const out = {}; for (const k of Object.keys(v)) { const own = k === "volume" || k === "pan" || k === a; if (!own && !KEY.test(k)) fail(`${at}: unknown line ${JSON.stringify(k).slice(0, 60)}`); const l = line(v[k], own ? LIMITS[k] : [-1e6, 1e6], `${at}.${k}`, fail); if (l.length) out[k] = l; } return out; }
		case "fx": return list(v, FX_MOST, at, fail).map((f, i, all) => {
			const p = `${at}[${i}]`; plain(f, p, fail); if (typeof f.kind !== "string" || !Object.hasOwn(FX, f.kind)) fail(`${p}.kind must be an effect this version knows, not ${String(JSON.stringify(f.kind)).slice(0, 60)}`); if (!isId(f.id) || all.findIndex((x) => x?.id === f.id) !== i) fail(`${p}.id must be a short name of its own`);
			const { params } = FX[f.kind], names = ["id", "kind", "on", ...FX[f.kind].listens ? ["from"] : [], ...params.map((x) => x[0])]; for (const k of Object.keys(f)) if (!names.includes(k)) fail(`${p}: unknown field ${JSON.stringify(k).slice(0, 60)}`);
			if (f.on !== undefined && typeof f.on !== "boolean") fail(`${p}.on must be true or false`);
			return { id: f.id, kind: f.kind, on: f.on ?? true, ...FX[f.kind].listens && { from: from(f.from, p, fail) }, ...numbers(params, f, p, fail) };
		});
		case "mods": return list(v, MODS_MOST, at, fail).map((m, i, all) => {
			const p = `${at}[${i}]`; plain(m, p, fail); if (typeof m.kind !== "string" || !Object.hasOwn(MODS, m.kind)) fail(`${p}.kind must be ${Object.keys(MODS).join(", ")}`); if (!isId(m.id) || all.findIndex((x) => x?.id === m.id) !== i) fail(`${p}.id must be a short name of its own`);
			const { params, listens } = MODS[m.kind], names = ["id", "kind", "on", "to", ...listens ? ["from"] : [], ...params.map((x) => x[0])]; for (const k of Object.keys(m)) if (!names.includes(k)) fail(`${p}: unknown field ${JSON.stringify(k).slice(0, 60)}`); if (m.on !== undefined && typeof m.on !== "boolean") fail(`${p}.on must be true or false`);
			const to = list(m.to ?? [], TARGETS_MOST, `${p}.to`, fail).map((t, j, l) => { const q = `${p}.to[${j}]`; if (!Array.isArray(t) || t.length !== 2 || typeof t[0] !== "string" || !(KEY.test(t[0]) || ["volume", "pan", "pitch"].includes(t[0]))) fail(`${q} must be [parameter, amount]`); if (l.findIndex((x) => x?.[0] === t[0]) !== j) fail(`${p}.to names ${t[0]} twice`); return [t[0], number(t[1], -1, 1, q, fail)]; });
			return { id: m.id, kind: m.kind, on: m.on ?? true, ...listens && { from: from(m.from, p, fail) }, ...numbers(params, m, p, fail), to };
		});
		case "sends": return list(v, 16, at, fail).map((x, i, all) => { const p = `${at}[${i}]`; plain(x, p, fail); for (const k of Object.keys(x)) if (!["to", "volume", "before"].includes(k)) fail(`${p}: unknown field ${JSON.stringify(k).slice(0, 60)}`); if (!isId(x.to) || all.findIndex((y) => y?.to === x.to) !== i) fail(`${p}.to must be a bus, each only once`); if (x.before !== undefined && typeof x.before !== "boolean") fail(`${p}.before must be true or false`); return { to: x.to, volume: number(x.volume ?? 0, ...LIMITS.volume, `${p}.volume`, fail), before: x.before ?? false }; });
		case "made": return v === null ? null : madeOf(v, at, fail);
	}
	throw new Error(`no such kind of field: ${kind}`);
}
/** The points of a line: [[place in samples, value, "line" | "smooth" | "hold" up to the next one], …] in order. */
function line(v, [a, b], at, fail) {
	return list(v, LIMITS.points, at, fail).map((p, i, all) => {
		const w = `${at}[${i}]`; if (!Array.isArray(p) || p.length < 2 || p.length > 3) fail(`${w} must be [place, value, shape]`);
		const t = number(p[0], -LIMITS.samples, LIMITS.samples, w, fail); if (!Number.isInteger(t) || i && t <= all[i - 1][0]) fail(`${at} must be in order, each point on a sample of its own`);
		if (p[2] !== undefined && !SHAPES.includes(p[2])) fail(`${w} must be ${SHAPES.join(", ")}`); return [t, number(p[1], a, b, w, fail), p[2] ?? "line"];
	});
}
/** A record with all its fields from what a file or an op says. */
export function record(fields, raw, at, fail) {
	plain(raw, at, fail); for (const k of Object.keys(raw)) if (!Object.hasOwn(fields, k)) fail(`${at}: unknown field ${JSON.stringify(k).slice(0, 60)}`);
	const out = {}; for (const [k, f] of Object.entries(fields)) {
		if (raw[k] === undefined) { if (f[1] === needed) fail(`${at}.${k} is missing`); out[k] = f[1]; } else out[k] = value(f, raw[k], `${at}.${k}`, fail);
	}
	return out;
}
/** One value of a record checked, as an op of Claude's or a field in the window sets it. */
export const checked = (fields, key, v, at, fail) => v === null && fields[key][1] === null ? null : value(fields[key], v, `${at}.${key}`, fail);
function records(fields, raw, most, at, fail) {
	const seen = new Set(); return list(raw, most, at, fail).map((r, i) => { const x = record(fields, r, `${at}[${i}]`, fail); if (seen.has(x.id)) fail(`${at}: there are two with the id ${x.id}`); seen.add(x.id); return x; });
}
const shorter = { steps: (l) => l.map((s) => { const x = [s.i, s.volume, s.pan, s.pitch, s.shift]; while (x.length > 1 && x.at(-1) === 0) x.pop(); return x; }), lines: (l) => Object.fromEntries(Object.entries(l).filter(([, v]) => v.length).map(([k, v]) => [k, v.map((p) => p[2] === "line" ? [p[0], p[1]] : [...p])])), rows: (l) => l.map((r) => written(ROW, r)), vary: (v) => v && written(VARY, v), source: (v) => v && written(SOURCE, v),
	mods: (l) => l.map((m) => { const o = { id: m.id, kind: m.kind }; if (!m.on) o.on = false; if (m.from) o.from = m.from; for (const [k, , , , first] of MODS[m.kind].params) if (m[k] !== first) o[k] = m[k]; if (m.to.length) o.to = m.to.map((t) => [...t]); return o; }),
	sends: (l) => l.map((x) => ({ to: x.to, ...x.volume !== 0 && { volume: x.volume }, ...x.before && { before: true } })),
	fx: (l) => l.map(({ on, ...f }) => { const o = { id: f.id, kind: f.kind }; if (!on) o.on = false; if (f.from) o.from = f.from; for (const [k, , , , first] of FX[f.kind].params) if (f[k] !== first) o[k] = f[k]; return o; }) };
/** The same record as it stands in a file: without what is as usual. */
const written = (fields, r) => { const o = {}; for (const [k, f] of Object.entries(fields)) if (f[1] === needed || !same(r[k], f[1])) o[k] = shorter[f[0]] ? shorter[f[0]](r[k]) : r[k]; return o; };

const NONE = Object.freeze({ files: Object.freeze([]), tracks: Object.freeze([]), clips: Object.freeze([]), patterns: Object.freeze([]), master: Object.freeze(Object.fromEntries(Object.entries(MASTER).map(([k, f]) => [k, f[1]]))) });
/** The sound of a document; an empty one when it has none. Never to be changed in place. */
export const soundOf = (doc) => doc.sound ?? NONE;
const isNone = (s) => s.files.length === 0 && s.tracks.length === 0 && s.clips.length === 0 && s.patterns.length === 0 && same(s.master, NONE.master);
/** The document with this sound; one with nothing at all in it has no field, so its file is as it always was. The same document when nothing changed. */
export function withSound(doc, sound) {
	if (sound === soundOf(doc)) return doc; if (!isNone(sound)) return { ...doc, sound }; if (doc.sound === undefined) return doc; const { sound: _, ...d } = doc; return d;
}
const FIRST_FX = new Set(["eq", "lowcut", "highcut", "comp", "dist", "delay", "reverb", "width"]), design = (r) => r.mods.length > 0 || Object.keys(r.lines).some((k) => k !== "volume" && k !== "pan" && r.lines[k].length) || r.fx.some((f) => f.from || !FIRST_FX.has(f.kind));
/** Whether it holds anything that 1.3.0 doesn't know (sends, modulators, lines of anything but volume and pan, later effects, listening, sounds made in the app): its file then has a higher number. */
export const newer = (s) => s.files.some((f) => f.made !== null) || s.tracks.some((t) => t.sends.length > 0 || design(t)) || s.clips.some(design) || design(s.master) || Object.values(s.master.lines).some((l) => l.length);
/** Reads the field of a file. `fail(text)` throws. `old`: the number of the file says that there is nothing in it that `newer` asks for. */
export function parse(raw, { fail, old = false }) {
	plain(raw, "sound", fail); for (const k of Object.keys(raw)) if (!Object.hasOwn(NONE, k)) fail(`sound: unknown field ${JSON.stringify(k).slice(0, 60)}`);
	const s = { files: records(FILE, raw.files ?? [], LIMITS.files, "sound.files", fail), tracks: records(TRACK, raw.tracks ?? [], LIMITS.tracks, "sound.tracks", fail), clips: records(CLIP, raw.clips ?? [], LIMITS.clips, "sound.clips", fail), patterns: records(PATTERN, raw.patterns ?? [], LIMITS.patterns, "sound.patterns", fail), master: record(MASTER, raw.master ?? {}, "sound.master", fail) };
	const why = wrongIn(s); if (why) fail(why); if (old && newer(s)) fail("sound: there is something in it that a file with this number can't have"); return isNone(s) ? undefined : s;
}
/** What every effect, line, modulator and send names must be there, lines in the range of what they move; and no sound may go round in a circle: by a bus, a send, or an effect that listens. */
function oddIn(s, tracks) {
	const to = new Map(s.tracks.map((t) => [t.id, new Set()])), feed = (a, b) => { to.get(a)?.add(b); };
	const check = (r, what, into) => {
		for (const k of Object.keys(r.lines)) { if (!k.includes(".")) continue; const p = paramOf(r.fx, r.mods, k); if (!p) return `${what} has a line for ${k}, which is not there`; if (r.lines[k].some((x) => x[1] < p[2] || x[1] > p[3])) return `a point of the line ${k} of ${what} is not from ${p[2]} to ${p[3]}`; }
		for (const m of r.mods) { for (const [k] of m.to) if (k.includes(".") ? !paramOf(r.fx, r.mods, k) || k.startsWith(`${m.id}.`) : k === "pitch" && what.startsWith("the clip") === false) return `${what} has a modulator for ${k}, which is not there`; }
		if (r.mods.length) { const odd = oddMods(r.mods); if (odd) return `${what} ${odd}`; }
		for (const x of [...r.fx, ...r.mods]) if (x.from) { if (!tracks.has(x.from)) return `${what} listens to ${x.from}, which is not there`; if (into !== null) feed(x.from, into); } return null;
	};
	for (const t of s.tracks) { const w = check(t, `the track ${t.id}`, t.id); if (w) return w; if (t.out) feed(t.id, t.out); for (const x of t.sends) { if (tracks.get(x.to)?.kind !== "bus") return `the track ${t.id} sends to ${x.to}, which is no bus`; feed(t.id, x.to); } }
	for (const c of s.clips) if (c.fx.length || c.mods.length || Object.keys(c.lines).length) { const w = check(c, `the clip ${c.id}`, c.track); if (w) return w; } const w = check(s.master, "the master", null); if (w) return w;
	const left = new Map(s.tracks.map((t) => [t.id, 0])); for (const l of to.values()) for (const x of l) left.set(x, (left.get(x) ?? 0) + 1); const free = [...left].filter(([, n]) => n === 0).map(([id]) => id); let n = 0;
	while (free.length) { const id = free.pop(); n++; for (const x of to.get(id) ?? []) { const m = left.get(x) - 1; left.set(x, m); if (m === 0) free.push(x); } } return n < left.size ? "the sound of a track goes round in a circle" : null;
}
/** What doesn't fit together, as a sentence; null when all does. Every edit has to keep this true (tools/tests/sound-*.cjs ask it after each). */
export function wrongIn(s) {
	const files = new Map(s.files.map((f) => [f.id, f])), tracks = new Map(s.tracks.map((t) => [t.id, t])), patterns = new Map(s.patterns.map((p) => [p.id, p]));
	for (const t of s.tracks) if (t.out !== null) { if (tracks.get(t.out)?.kind !== "bus") return `the track ${t.id} goes to ${t.out}, which is no bus`; for (let x = t, n = 0; x?.out; x = tracks.get(x.out)) if (++n > s.tracks.length) return `the track ${t.id} goes round in a circle`; }
	const why = oddIn(s, tracks); if (why) return why;
	for (const p of s.patterns) for (const r of p.rows) if (!files.has(r.file)) return `the pattern ${p.id} uses the sound ${r.file}, which is not there`;
	for (const c of s.clips) {
		if (tracks.get(c.track)?.kind !== "sound") return `the clip ${c.id} is on ${c.track}, which is no track for sounds`; if ((c.file === null) === (c.pattern === null)) return `the clip ${c.id} must have either a sound or a pattern`;
		if (c.file !== null && !files.has(c.file)) return `the clip ${c.id} uses the sound ${c.file}, which is not there`; if (c.pattern !== null && !patterns.has(c.pattern)) return `the clip ${c.id} uses the pattern ${c.pattern}, which is not there`;
		if (c.file !== null && (bendOf(c) === null ? c.from + spanOf(c) : c.from) > files.get(c.file).frames + 1) return `the clip ${c.id} is longer than its sound`; if (c.fadeIn + c.fadeOut > c.length) return `the fades of the clip ${c.id} are longer than it is`;
	}
	return null;
}
/** As it goes into the file. */
export function out(s) {
	const o = {}; for (const [k, f] of [["files", FILE], ["tracks", TRACK], ["clips", CLIP], ["patterns", PATTERN]]) if (s[k].length) o[k] = s[k].map((r) => written(f, r));
	const m = written(MASTER, s.master); if (Object.keys(m).length) o.master = m; return o;
}
/** A new record of a kind ("track", "clip", "file", "pattern", "row") with everything as usual but what is given. */
export const make = (kind, given) => ({ ...Object.fromEntries(Object.entries(FIELDS[kind]).filter(([, f]) => f[1] !== needed).map(([k, f]) => [k, f[1]])), ...given });
/** `n` ids that are free in a list of records: a letter and a number. */
export function freeIds(records, letter, n = 1) { let most = 0; for (const r of records) { const m = /^[a-z]+(\d+)$/.exec(r.id); if (m && r.id.startsWith(letter)) most = Math.max(most, Number(m[1])); } return Array.from({ length: n }, (_, i) => `${letter}${most + 1 + i}`); }

// --- time ---
export const toSample = (seconds) => Math.round(seconds * RATE), toSeconds = (sample) => sample / RATE;
export const frameSample = (frame, fps) => Math.round(frame * RATE / fps), frameOf = (sample, fps) => Math.floor(sample * fps / RATE + 1e-6);
export const gainOf = (db) => db <= SILENT ? 0 : 10 ** (db / 20), dbOf = (gain) => gain <= 0 ? SILENT : Math.max(SILENT, 20 * Math.log10(gain));
/** How many frames of its sound a clip goes through in one sample of the timeline. Pitch changes the speed as on a tape, unless keepPitch. */
export const rateOf = (c) => c.keepPitch ? c.speed : c.speed * 2 ** (c.pitch / 12);
/**
 * A pitch line (and a modulator of the pitch) bends the speed on the way, as on a tape: `bendOf`. The place in the sound is then the sum of all speeds since the clip's start. With keepPitch the sound is stretched by its speed and pitch first, and
 * the line bends that: it moves pitch and time together, too. What lies past the sound's end is silent, so such a clip may be longer than its sound.
 */
const gone = (c, n) => { const b = bendOf(c); return b === null ? n : b.sum(n); };
/** How many frames of its sound a clip covers. */
export const spanOf = (c) => gone(c, c.length) * rateOf(c), endOf = (c) => c.at + c.length;
/** Which place of its sound is heard `n` samples after the clip's start, and back. */
export const placeAt = (c, n) => c.reverse ? c.from + spanOf(c) - gone(c, n) * rateOf(c) : c.from + gone(c, n) * rateOf(c), whenAt = (c, place) => { const s = (c.reverse ? c.from + spanOf(c) - place : place - c.from) / rateOf(c), b = bendOf(c); return b === null ? s : b.back(s); };
/** A clip cut n samples after its start: [what becomes of it, the new one behind], each only with the fields that change. The lines go along, so together they play what it did; only what counts from a clip's start (an LFO, an Envelope) begins anew once one of the two is changed. */
export function cutAt(c, n) {
	const lines = Object.fromEntries(Object.entries(c.lines).map(([k, l]) => [k, l.map(([t, v, s]) => [t - n, v, s])])), a = { length: n, fadeOut: 0 }, b = { at: c.at + n, length: c.length - n, lines, fadeIn: 0 };
	if (c.file === null) b.from = c.from + n; else if (c.reverse) a.from = placeAt(c, n); else b.from = placeAt(c, n); return [a, b];
}
export const fileOf = (s, c) => s.files.find((f) => f.id === c.file) ?? null, patternOf = (s, c) => s.patterns.find((p) => p.id === c.pattern) ?? null;
/** The place of the hit inside a stretch of a sound: the one that was set, else the strongest found there, else its start. */
export function hitIn(file, from, to, set = null) { if (set !== null && set >= from && set <= to) return set; let best = null; for (const h of file?.hits ?? []) if (h[0] >= from - 1 && h[0] <= to && (best === null || h[1] > best[1])) best = h; return best ? Math.max(from, best[0]) : from; }
/** Where on the timeline (samples) the hit of a clip is heard; that of a pattern is its start. */
export const hitOf = (s, c) => { if (c.file === null) return c.at; const p = hitIn(fileOf(s, c), c.from, c.from + spanOf(c), c.hit); return c.at + (p === c.from && !c.reverse ? 0 : whenAt(c, p)); };

const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ h >>> 16) >>> 0; };
/** How far a vary moves pitch and volume of its nth hit: always the same for the same numbers. */
export function varied(vary, n = 0) { if (vary === null) return { pitch: 0, volume: 0 }; const r = (salt) => 2 * mix(mix(vary.seed + 1) + Math.imul(n, 0x9e3779b1) + salt | 0) / 4294967295 - 1; return { pitch: vary.pitch * r(0x6c8e95), volume: vary.volume * r(0x51ed27) }; }

/** How long one step of a pattern is, in samples (not always whole), and the whole pattern. bpm: four steps a beat. */
export const stepOf = (p, fps) => p.unit === "bpm" ? RATE * 60 / p.every / 4 : p.every * RATE / fps, longOf = (p, fps) => p.steps * stepOf(p, fps);
const loudness = (...all) => { let v = 0; for (const x of all) { if (x <= SILENT) return -Infinity; v += x; } return v; };
const MANY = 200000;
/**
 * All that is really played for a clip: one voice for a sound, one for each step of a pattern. A voice: {
 *   key: a name that stays the same, clip, file: its id, start: where on the timeline its first sample is (samples, not always whole), length (samples),
 *   from, to: the stretch of the sound (frames), rate: frames a sample, stretch: null (as on a tape) or { speed, pitch }, reverse, volume (dB), pan (the clip's or the row's and step's together), side,
 *   hit: where on the timeline its hit is heard, stop: where a voice of the same row cuts it off (samples), or null }.
 * With a pitch line also `bend`: { place(t), rate(t) }: the frame it is at and its speed for a place of the timeline; rate and stretch are then what it has without the line.
 * Fades and lines of the clip, its own volume line and its effects lie on the clip, not on the voice.
 * Never more than MANY for one clip (a file from elsewhere can ask for millions): the rounds after that are silent.
 */
export function voicesOf(s, c, fps) {
	if (c.file !== null) { const f = fileOf(s, c); return f === null ? [] : [voice(`${c.id}`, c.id, f, { ...c, start: c.at, to: c.from + spanOf(c) }, varied(c.vary), c.volume, c.pan, hitOf(s, c), null, bendOf(c), c.at)]; }
	const p = patternOf(s, c), out = []; if (p === null) return out;
	const step = stepOf(p, fps), long = p.steps * step, solo = p.rows.some((r) => r.solo), first = Math.floor(c.from / long), round = p.rows.reduce((n, r) => n + r.steps.length, 0) || 1;
	const last = Math.min(Math.floor((c.from + c.length - 1e-6) / long), first + Math.max(1, Math.floor(MANY / round)) - 1);
	p.rows.forEach((r, n) => {
		const f = s.files.find((x) => x.id === r.file); if (!f || r.mute || solo && !r.solo || r.steps.length === 0) return; const mine = [];
		for (let k = first; k <= last; k++) for (const x of r.steps) {
			if (x.i >= p.steps) continue; const time = k * long + (x.i + (x.i % 2 ? p.swing / 200 : 0) + x.shift / 100) * step - c.from; if (time < -1e-6 || time >= c.length - 1e-6) continue; // a step on a cut belongs to the part behind it, and to that one alone
			const v = r.vary === null ? varied(null) : varied({ ...r.vary, seed: (r.vary.seed + n * 7919) % 1000003 }, k * p.steps + x.i), t = { speed: r.speed, pitch: r.pitch + x.pitch + c.pitch, keepPitch: r.keepPitch, reverse: false, side: "both", from: r.from, to: Math.min(f.frames, r.from + (r.length ?? f.frames)) };
			const hit = c.at + time, at = hitIn(f, t.from, t.to, r.hit); // the hit of the sound comes on the step, not the start of the file
			mine.push(voice(`${c.id}.${r.id}.${k}.${x.i}`, c.id, f, { ...t, start: hit - (at - t.from) / rateOf(t) }, v, loudness(c.volume, r.volume, x.volume), Math.max(-100, Math.min(100, c.pan + r.pan + x.pan)), hit, null, bendOf(c), c.at));
		}
		mine.sort((a, b) => a.hit - b.hit); if (r.choke) mine.forEach((v, i) => { if (mine[i + 1]) v.stop = mine[i + 1].start; }); for (const v of mine) out.push(v);
	});
	return out;
}
/** `by`: what vary adds. The hit stays where it is, whatever the pitch: what comes before it is a little longer or shorter. */
function voice(key, clip, f, t, by, volume, pan, hit, stop, bend, zero) {
	if (bend !== null) return bentVoice(key, clip, f, t, by, volume, pan, hit, stop, bend, zero);
	const was = rateOf(t), pitch = t.pitch + by.pitch, rate = rateOf({ ...t, pitch }), start = rate === was ? t.start : hit - (hit - t.start) * was / rate;
	return { key, clip, file: f.id, start, length: (t.to - t.from) / rate, from: t.from, to: t.to, rate, stretch: t.keepPitch && (t.speed !== 1 || pitch !== 0) ? { speed: t.speed, pitch } : null, reverse: t.reverse, volume: loudness(volume, by.volume), pan, side: t.side, hit, stop };
}
/** The same under a pitch line, which counts from the clip's start (`zero`): the place of the hit is heard at the hit, all others as far before and behind it as the tape has run. */
function bentVoice(key, clip, f, t, by, volume, pan, hit, stop, bend, zero) {
	const pitch = t.pitch + by.pitch, rate = rateOf({ ...t, pitch }), was = rateOf(t), dir = t.reverse ? -1 : 1, first = t.reverse ? t.to : t.from, here = bend.sum(hit - zero), own = clip === key;
	const at = own ? first + dir * here * was : first + (hit - t.start) * was, when = (place) => zero + bend.back(here + dir * (place - at) / rate), start = own && rate === was ? t.start : when(first), end = when(t.reverse ? t.from : t.to);
	return { key, clip, file: f.id, start, length: end - start, from: t.from, to: t.to, rate, stretch: t.keepPitch && (t.speed !== 1 || pitch !== 0) ? { speed: t.speed, pitch } : null, reverse: t.reverse, volume: loudness(volume, by.volume), pan, side: t.side, hit, stop, bend: { place: (x) => at + dir * (bend.sum(x - zero) - here) * rate, rate: (x) => bend.rate(x - zero) * rate } };
}
/** Every hit of a document that can be heard, in order: what an export for Roblox and a test of the timing go by. [{ at: samples, clip, track, file, name, volume, pan, pitch, speed }]. Muted ones are left out. */
export function hitsOf(doc) {
	const s = soundOf(doc), tracks = new Map(s.tracks.map((t) => [t.id, t])), out = [];
	for (const c of s.clips) { const t = tracks.get(c.track); if (c.mute || !heard(s, t)) continue; for (const v of voicesOf(s, c, doc.comp.fps)) if (v.volume > SILENT) { const f = s.files.find((x) => x.id === v.file), pitch = v.stretch ? v.stretch.pitch : 12 * Math.log2(v.rate); out.push({ at: v.hit, start: v.start, length: v.length, clip: c.id, track: c.track, file: v.file, name: c.file !== null && c.name || f.name, volume: v.volume, pan: v.pan, pitch, speed: v.stretch ? v.stretch.speed : v.rate, ...v.bend && { bends: true } }); } }
	return out.sort((a, b) => a.at - b.at || (a.clip < b.clip ? -1 : 1));
}
/** Whether the sound goes more ways than from each track to its bus: sends, or an effect or a modulator that listens to another track. */
export const isWide = (s) => { let w = wide.get(s); if (w === undefined) { const l = (r) => r.fx.some((f) => f.from) || r.mods.some((m) => m.from); wide.set(s, w = s.tracks.some((t) => t.sends.length > 0 || l(t)) || !!s.master && l(s.master) || !!s.clips?.some(l)); } return w; };
const wide = new WeakMap(), routes = new WeakMap();
/**
 * Who is heard, and which ways are open, with sends and listening. `alone`: as if only this track were on solo and nothing muted (a part written by itself).
 * - Mute closes everything a track is heard by: its way out and all its sends, those before the volume, too.
 * - Solo lets through the track, what goes to it, and every way on from it: its bus, its sends and their returns. A bus on solo counts as solo for all that goes to it by its way out. A return on solo plays what is sent to it, and nothing of what the senders play besides.
 * - What an effect or a modulator listens to goes on whether it is heard or not: it is taken behind the effects and before volume, pan, mute and solo. So a muted kick still pushes the bass down. A bus that is only listened to gets all its tracks that aren't muted, whatever is on solo.
 * { heard: Set of ids that reach the master, listened: Set of ids that run only to be listened to, open(x, to): whether the sound of the track x goes to that bus (null: the master) }
 */
export function routeOf(s, alone = null) {
	if (alone === null && routes.has(s)) return routes.get(s); const by = new Map(s.tracks.map((t) => [t.id, t])), ways = (t) => [t.out, ...t.sends.map((x) => x.to)], muted = (t) => alone === null && t.mute, some = alone !== null || s.tracks.some((t) => t.solo);
	const memo = (fn) => { const m = new Map(), go = (t) => { let v = m.get(t); if (v === undefined) { m.set(t, false); m.set(t, v = fn(t, go)); } return v; }; return go; };
	const solo = memo((t, go) => (alone === null ? t.solo : t.id === alone) || t.out !== null && go(by.get(t.out))), feeds = memo((t, go) => t.sends.some((x) => { const b = by.get(x.to); return solo(b) || go(b); }) || t.out !== null && go(by.get(t.out))), on = new Set();
	if (some) { const go = (t) => { if (on.has(t.id)) return; on.add(t.id); for (const w of ways(t)) if (w !== null) go(by.get(w)); }; for (const t of s.tracks) if (solo(t)) go(t); }
	const passes = (t, w) => !muted(t) && (!some || on.has(t.id) || w !== null && (solo(by.get(w)) || feeds(by.get(w)))), reaches = memo((t, go) => ways(t).some((w) => passes(t, w) && (w === null || go(by.get(w))))), heardOnes = new Set(s.tracks.filter(reaches).map((t) => t.id)), listened = new Set();
	const into = new Map(s.tracks.map((t) => [t.id, []])), clips = new Map(); for (const t of s.tracks) for (const w of ways(t)) if (w !== null) into.get(w).push(t); for (const c of s.clips) if (!c.mute && (c.fx.length || c.mods.length)) { const l = clips.get(c.track); if (l) l.push(c); else clips.set(c.track, [c]); }
	const hears = (r) => { for (const x of [...r.fx, ...r.mods]) if (x.on && x.from) listen(by.get(x.from)); }, all = (t) => { hears(t); for (const c of clips.get(t.id) ?? []) hears(c); }, listen = (t) => { if (heardOnes.has(t.id) || listened.has(t.id)) return; listened.add(t.id); all(t); for (const x of into.get(t.id)) if (!x.mute) listen(x); };
	hears(s.master); for (const id of heardOnes) all(by.get(id)); const r = { heard: heardOnes, listened, open: (t, w) => w !== null && listened.has(w) ? !t.mute : passes(t, w) && (w === null || heardOnes.has(w)) }; if (alone === null) routes.set(s, r); return r;
}
/** Whether a track is let through: not muted, and one of those on solo when there are any (a bus on solo lets through what goes to it). */
export function heard(s, t) {
	if (isWide(s)) return routeOf(s).heard.has(t.id);
	const by = (x) => s.tracks.find((y) => y.id === x); if (!s.tracks.some((x) => x.solo)) { for (let x = t; x; x = x.out && by(x.out)) if (x.mute) return false; return true; }
	let solo = false; for (let x = t; x; x = x.out && by(x.out)) { if (x.mute) return false; if (x.solo) solo = true; } if (solo || t.kind !== "bus") return solo;
	return s.tracks.some((x) => { if (!x.solo) return false; for (let y = x; y; y = y.out && by(y.out)) if (y === t) return true; return false; });
}

// --- curves ---
/** How loud a fade is, 0 to 1, after the share u of it. */
export function fadeAt(curve, u) { if (u <= 0) return 0; if (u >= 1) return 1; return curve === "line" ? u : curve === "smooth" ? (1 - Math.cos(Math.PI * u)) / 2 : curve === "fast" ? 1 - (1 - u) ** 3 : curve === "slow" ? u ** 3 : Math.sin(u * Math.PI / 2); }
/** What pan does to left and right: [left to left, left to right, right to left, right to right]. In the middle nothing. One channel: as loud on its way over; two: the side it leaves is mixed into the other. */
export function panOf(pan, mono) {
	const p = pan / 100; if (p === 0) return [1, 0, 0, 1]; if (mono) { const a = (p + 1) * Math.PI / 4; return [Math.SQRT2 * Math.cos(a), 0, 0, Math.SQRT2 * Math.sin(a)]; }
	const c = Math.cos(Math.abs(p) * Math.PI / 2), q = Math.sin(Math.abs(p) * Math.PI / 2); return p > 0 ? [c, q, 0, 1] : [1, 0, q, c];
}

// --- as a part of the document (parts.mjs) ---
/** How far a place goes along when every key keeps its frame number at another rate. One that lies on a frame is on it again to the sample, there and back; one between two frames is rounded to a sample. */
const shiftOf = (was, now) => (at) => { const f = Math.round(at * was / RATE), on = frameSample(f, was); return Math.abs(on - at) < 1 ? frameSample(f, now) - on : Math.round(at * was / now) - at; };
/** The points of a line gone along; two that come to lie on one sample are one. What would go past the last place a file may name (two hours, twice as long as the longest composition) stands there. */
const along = (points, go) => points.map((p) => { const n = go(p[0]); return n === 0 ? p : [Math.min(LIMITS.samples, p[0] + n), p[1], p[2]]; }).filter((p, i, all) => i === 0 || p[0] > all[i - 1][0]);
const neat = (n, digits = 9) => Number(n.toFixed(digits));
/** How many clips would begin before 0 when every key keeps its frame number at `fps` (settle): they begin at 0 then, and their hit comes later than its frame. */
export function tooEarly(doc, fps) { const s = soundOf(doc), go = shiftOf(doc.comp.fps, fps); return fps === doc.comp.fps ? 0 : s.clips.filter((c) => c.at + go(hitOf(s, c)) < -.5).length; }
/**
 * Every key keeps its frame number at another rate (framesKept in retime.mjs): a clip goes along by its hit, a line of a track with the document. A clip's length, stretch, speed, pitch, fades and lines stay: a sound is never stretched
 * unasked. Only a pattern counted in frames has its steps on frames, as keys are: its clip shows the same steps of it as before.
 */
function atFrames(doc, s, was, now) {
	const go = shiftOf(was, now), steps = new Set(s.patterns.filter((p) => p.unit === "frames").map((p) => p.id));
	const clips = s.clips.map((c) => {
		const at = Math.min(LIMITS.samples, Math.max(0, Math.round(c.at + go(hitOf(s, c))))); if (!steps.has(c.pattern)) return at === c.at ? c : { ...c, at };
		const length = Math.min(LIMITS.samples, Math.max(1, c.length + go(c.length))), fadeIn = Math.min(c.fadeIn, length); return { ...c, at, length, from: Math.min(LIMITS.frames, neat(c.from * was / now, 6)), lines: Object.fromEntries(Object.entries(c.lines).map(([k, l]) => [k, along(l, go)])), fadeIn, fadeOut: Math.min(c.fadeOut, length - fadeIn) };
	});
	return [go, clips];
}
/** Another frame rate while everything keeps its time (setComp in both bundles): a pattern counted in frames gets as many more or fewer of them, so it is heard as before. Where that is more than such a field may be, it is counted by the beat. */
function rated(doc, fps) {
	const s = doc.sound, was = doc.comp.fps; if (s === undefined || fps === was || !s.patterns.some((p) => p.unit === "frames")) return doc;
	const [a, b] = PATTERN.every.slice(2), ok = (n) => n >= a && n <= b;
	return withSound(doc, { ...s, patterns: s.patterns.map((p) => {
		if (p.unit !== "frames") return p; const every = neat(p.every * fps / was); if (ok(every)) return { ...p, every };
		const bpm = neat(15 * was / p.every); return ok(bpm) ? { ...p, unit: "bpm", every: bpm } : { ...p, every: Math.min(b, Math.max(a, every)) };
	}) });
}
/** Frames were put in or taken out (`by`), or all has another rate with every key on its frame (`scale`): what is heard later goes along with its hit. */
function settle(doc, before, { by = 0, time, scale }) {
	const s = doc.sound; if (s === undefined || !by && scale === undefined) return doc;
	const [go, clips] = scale !== undefined ? atFrames(doc, s, before.comp.fps, doc.comp.fps) : ((go) => [go, s.clips.map((c) => { const n = go(hitOf(s, c)); return n === 0 ? c : { ...c, at: Math.min(LIMITS.samples, Math.max(0, c.at + n)) }; })])((at) => { const t = at / RATE; return Math.round((time(t) - t) * RATE); });
	const gone = (r) => Object.keys(r.lines).length ? { ...r, lines: Object.fromEntries(Object.entries(r.lines).map(([k, l]) => [k, along(l, go)])) } : r; // those of a track and the master count from the document's start
	return withSound(doc, { ...s, clips, tracks: s.tracks.map(gone), master: gone(s.master) });
}
export const part = { name: "sound", field: "sound", late: true, newer, parse, out, settle, rated };
