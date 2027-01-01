// The wave editor's recipe (docs/180-wave.md): a sound and a list of steps, { source, steps }. Nothing is ever destroyed: the sound that is heard is worked out from its source, so each step can be changed, switched off or
// taken out again, and what comes after it moves along. It is kept in `made.data` of the sound (made.by "wave") and may come from anyone's file: `checkRecipe` looks at every value before anything is done with it.
import { CURVES, LIMITS, RATE } from "../sound.mjs";
import * as W from "./wave-parts.mjs";

export const VERSION = 1, MOST = { frames: 600 * RATE, steps: 300, points: 400, drawn: 4000, join: 4800, text: 65000, work: 2 ** 32 }, JOIN = 144, SIDES = ["both", "left", "right"];
/** What can't be done, in words for the owner. */
export class Wrong extends Error { }
const no = (t) => { throw new Wrong(t); }, plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v)), show = (v) => String(JSON.stringify(v)).slice(0, 60);

// --- what a step takes: kind(value, name, sound) gives it back clean --------------------------------------------------------------------------------------
const whole = (a, b, rest) => ({ rest, check: (v, at) => Number.isSafeInteger(v) && v >= a && v <= b ? v + 0 : no(`${at} must be a whole number from ${a} to ${b}`) }), num = (a, b, rest) => ({ rest, range: [a, b], check: (v, at) => typeof v === "number" && v >= a && v <= b ? v + 0 : no(`${at} must be a number from ${a} to ${b}`) });
const one = (list, rest) => ({ rest, list, check: (v, at) => list.includes(v) ? v : no(`${at} must be ${list.join(", ")}`) }), yes = (rest) => ({ rest, check: (v, at) => typeof v === "boolean" ? v : no(`${at} must be true or false`) });
const place = { place: true, check: (v, at, now) => Number.isSafeInteger(v) && v >= 0 && v <= now.frames ? v + 0 : no(`${at} must be a place in the sound, from 0 to ${now.frames}`) }, join = whole(0, MOST.join, JOIN), side = one(SIDES, "both"), db = (rest, a = -60, b = 24) => num(a, b, rest);
const points = (most, check) => ({ check: (v, at) => !Array.isArray(v) || !v.length || v.length > most ? no(`${at} must be a list of 1 to ${most} points`) : v.map((p, i) => { if (!Array.isArray(p) || p.length !== 2 || !p.every((x) => typeof x === "number" && Number.isFinite(x))) no(`${at}[${i}] must be two numbers`); check(p, i ? v[i - 1][0] : null, `${at}[${i}]`); return [p[0] + 0, p[1] + 0]; }) });
const line = points(MOST.points, ([u, v], was, at) => { if (u < 0 || u > 1 || was !== null && u < was) no(`${at}: its place must be from 0 to 1, in order`); if (v < -60 || v > 24) no(`${at}: its loudness must be from -60 to 24`); });
const pencil = points(MOST.drawn, ([i, v], was, at) => { if (!Number.isSafeInteger(i) || i < 0 || i > MOST.frames || was !== null && i <= was) no(`${at}: its place must be a whole number, in order`); if (v < -1 || v > 1) no(`${at}: its value must be from -1 to 1`); });
const part = { check: (v, at, now, x) => partOf(v, at, x) }, SPAN = { from: place, to: place }, EDGES = { join, side }, sign = (v) => `${v > 0 ? "+" : ""}${Number(v.toFixed(2))}`, partLong = (p) => p.to - p.from;
/**
 * Every step: its name, what it takes, `moves(step, frames)`: which stretches of the sound get another length, [[from, to, new length], …] in order (none: all stay where they are), `fresh`: what it puts there is new, `run(sound, step, part)`, and `say`: what the list shows.
 * A stretch with the same start and end is a step that does nothing, as happens when what it was about was cut out before it.
 */
export const STEPS = {
	delete: { name: "Delete", args: { ...SPAN, join }, moves: (s) => [[s.from, s.to, 0]], run: (a, s) => W.removed(a, s.from, s.to, s.join) },
	crop: { name: "Crop", args: { ...SPAN, join }, moves: (s, n) => [[0, s.from, 0], [s.to, n, 0]], run: (a, s) => W.cropped(a, s.from, s.to, s.join) },
	silence: { name: "Silence", args: { ...SPAN, ...EDGES }, run: (a, s) => W.silenced(a, s.from, s.to, s.join, s.side) },
	space: { name: "Insert Silence", fresh: true, args: { at: place, length: whole(1, MOST.frames), join }, moves: (s) => [[s.at, s.at, s.length]], run: (a, s) => W.spaced(a, s.at, s.length, s.join) },
	paste: { name: "Paste", fresh: true, args: { ...SPAN, part, times: whole(1, 1000, 1), join }, moves: (s) => [[s.from, s.to, partLong(s.part) * s.times]], run: (a, s, p) => W.pasted(a, s.from, s.to, p, s.join, s.times), say: (s) => s.times > 1 ? `Paste ${s.times} times` : "Paste" },
	mix: { name: "Paste Mixed", fresh: true, args: { at: place, part, db: db(0), under: db(0), ...EDGES }, moves: (s, n) => s.at + partLong(s.part) > n ? [[n, n, s.at + partLong(s.part) - n]] : [], run: (a, s, p) => W.mixed(a, s.at, p, s), say: (s) => `Paste Mixed ${sign(s.db)} dB` },
	fade: { name: "Fade", args: { ...SPAN, way: one(["in", "out"]), curve: one(CURVES, "smooth"), ...EDGES }, run: (a, s) => W.faded(a, s.from, s.to, s.way, s.curve, s.join, s.side), say: (s) => s.way === "in" ? "Fade In" : "Fade Out" },
	gain: { name: "Gain", args: { ...SPAN, db: db(0, -60, 48), ...EDGES }, run: (a, s) => W.gained(a, s.from, s.to, s.db, s.join, s.side), say: (s) => `Gain ${sign(s.db)} dB` },
	envelope: { name: "Envelope", args: { ...SPAN, points: line, curve: one(["line", "smooth"], "line"), ...EDGES }, run: (a, s) => W.shapedBy(a, s.from, s.to, s.points, s.curve, s.join, s.side), say: (s) => `Envelope, ${s.points.length} ${s.points.length === 1 ? "point" : "points"}` },
	peak: { name: "Normalise", args: { ...SPAN, db: db(-1, -60, 0), apart: yes(false), ...EDGES }, run: (a, s) => W.peaked(a, s.from, s.to, s.db, s.join, s.side, s.apart), say: (s) => `Normalise to ${sign(s.db)} dB` },
	dc: { name: "Remove DC Offset", args: { ...SPAN, ...EDGES }, run: (a, s) => W.centred(a, s.from, s.to, s.join, s.side) },
	reverse: { name: "Reverse", args: { ...SPAN, ...EDGES }, run: (a, s) => W.reversed(a, s.from, s.to, s.join, s.side) },
	invert: { name: "Invert Phase", args: { ...SPAN, ...EDGES }, run: (a, s) => W.flipped(a, s.from, s.to, s.join, s.side) },
	sides: { name: "Channels", args: { to: one(["swap", "mono", "left", "right", "stereo"]) }, wide: (s, c) => s.to === "stereo" ? 2 : s.to === "swap" ? c : 1, run: (a, s) => W.sided(a, s.to), say: (s) => ({ swap: "Swap Left and Right", mono: "Make Mono", left: "Keep Left", right: "Keep Right", stereo: "Make Stereo" })[s.to] },
	stretch: { name: "Stretch and Pitch", args: { ...SPAN, speed: num(...LIMITS.speed, 1), pitch: num(...LIMITS.pitch, 0), keep: yes(true), join }, moves: (s) => [[s.from, s.to, W.stretchedFrames(s.to - s.from, rateOf(s))]], run: (a, s) => W.stretched(a, s.from, s.to, s, s.join), say: (s) => s.keep ? `${[s.speed !== 1 && `Stretch to ${Math.round(100 / s.speed)}%`, (s.pitch !== 0 || s.speed === 1) && `Pitch ${sign(s.pitch)}`].filter(Boolean).join(", ")}` : `Tape Speed ${Number((100 * rateOf(s)).toFixed(1))}%` },
	rate: { name: "Lower the Sample Rate", args: { rate: whole(1000, RATE, 22050) }, run: (a, s) => W.lowered(a, s.rate), say: (s) => `Sample Rate ${s.rate}` },
	declick: { name: "Remove Clicks", args: { ...SPAN, strength: num(1, 10, 5), side }, run: (a, s) => W.declicked(a, s.from, s.to, s.strength, s.side) },
	mend: { name: "Mend", args: { ...SPAN, side }, run: (a, s) => W.mended(a, s.from, s.to, s.side) },
	smooth: { name: "Smooth", args: { ...SPAN, width: whole(2, 4800, 24), ...EDGES }, run: (a, s) => W.smoothed(a, s.from, s.to, s.width, s.join, s.side) },
	draw: { name: "Draw", args: { from: place, points: pencil, side }, run: (a, s) => W.drawn(a, s.from, s.points, s.side) },
	loop: { name: "Make Loop", args: { ...SPAN, fade: whole(0, MOST.frames, 2400) }, moves: (s, n) => { const long = s.to - s.from, F = long - W.loopFrames(s.from, s.to, s.fade); return F > 0 ? [[0, s.from + F, 0], [s.to, n, 0]] : [[0, s.from, 0], [s.to, n, 0]]; }, run: (a, s) => W.looped(a, s.from, s.to, s.fade) }
};
/** How many samples of the sound a stretched one goes on by, each sample. */
export const rateOf = (s) => s.keep ? s.speed : s.speed * 2 ** (s.pitch / 12);
export const sayStep = (s) => { const d = STEPS[s.op]; return d.say ? d.say(s) : d.name; };

// --- checking ----------------------------------------------------------------------------------------------------------------------------------------
const only = (v, at, keys) => { if (!plain(v)) no(`${at} must be an object`); const more = Object.keys(v).find((k) => !keys.includes(k)); if (more !== undefined) no(`${at} has an unknown field ${show(more)}`); return v; };
const SOURCE = ["sha", "name", "ext", "path", "frames", "channels"];
/** Which sound it is made from: its fingerprint, and what helps to find it again. */
function sourceOf(v, at) {
	if (!/^[0-9a-f]{64}$/.test(typeof v.sha === "string" ? v.sha : "")) no(`${at}.sha must be a fingerprint`); const text = (k, most, rest) => v[k] === undefined || v[k] === null ? rest : typeof v[k] === "string" && v[k].length <= most ? v[k] : no(`${at}.${k} must be a text of at most ${most} characters`);
	if (!Number.isSafeInteger(v.frames) || v.frames < 1 || v.frames > MOST.frames) no(`${at}: a sound of 1 sample to ${MOST.frames / RATE / 60} minutes can be edited here`); if (v.channels !== 1 && v.channels !== 2) no(`${at}.channels must be 1 or 2`);
	return { sha: v.sha, name: text("name", 200, "Sound"), ext: text("ext", 8, "wav"), path: text("path", 1000, null), frames: v.frames, channels: v.channels };
}
/** A copied stretch: { after, from, to } of this sound as it was after so many of its steps; or of another sound, with its own source and steps. */
function partOf(v, at, { sizes, deep, work }) {
	if (!plain(v)) no(`${at} must be an object`); let size, out;
	if (v.sha === undefined) { only(v, at, ["after", "from", "to"]); if (!Number.isSafeInteger(v.after) || v.after < 0 || v.after >= sizes.length) no(`${at}.after must be a number of steps before this one`); size = sizes[v.after]; out = { after: v.after }; }
	else { if (deep) no(`${at} is a copy from a sound that holds a copy from a third one: apply that sound first`); only(v, at, [...SOURCE, "steps", "from", "to"]); const r = checked(v, { deep: true, work, at }); size = r.sizes.at(-1); out = { ...r.recipe.source, steps: r.recipe.steps }; }
	out.from = place.check(v.from, `${at}.from`, size); out.to = place.check(v.to, `${at}.to`, size); if (out.to < out.from) no(`${at}.to lies before its from`); return out;
}
/** One step, clean, for a sound that is { frames, channels } there. `x`: what a pasted part may look back at. Throws Wrong. */
export function checkStep(v, now, x = { sizes: [now], deep: false, work: { n: 0 } }, at = "This step") {
	if (!plain(v) || typeof v.op !== "string" || !Object.hasOwn(STEPS, v.op)) no(`${at} has no kind this version knows (${show(v?.op)})`); const { args } = STEPS[v.op], out = { op: v.op }; only(v, at, ["op", "on", ...Object.keys(args)]); if (v.on !== undefined && typeof v.on !== "boolean") no(`${at}.on must be true or false`); if (v.on === false) out.on = false;
	for (const k in args) { const g = v[k] === undefined ? args[k].rest : v[k]; if (g === undefined) no(`${at}.${k} is missing`); out[k] = args[k].check(g, `${at}.${k}`, now, x); } if (args.to?.place && out.to < out.from) no(`${at}.to lies before its from`); return out;
}
/** What a step makes of a length and a number of channels. */
export function sizeAfter(s, now) {
	if (s.on === false || idle(s)) return now; const d = STEPS[s.op], frames = d.moves ? d.moves(s, now.frames).reduce((n, [a, b, m]) => n + m - (b - a), now.frames) : now.frames;
	if (frames < 1) no("Nothing would be left of the sound."); if (frames > MOST.frames) no(`That would be longer than ${MOST.frames / RATE / 60} minutes, the most this editor takes.`); return { frames, channels: d.wide ? d.wide(s, now.channels) : now.channels };
}
const idle = (s) => STEPS[s.op].args.to?.place === true && s.to === s.from && s.op !== "paste" || s.part !== undefined && partLong(s.part) === 0 && s.op === "mix" || s.op === "crop" && s.to === s.from;
function checked(v, { deep = false, work = { n: 0 }, at = "The recipe" } = {}) {
	const source = sourceOf(v, at); if (!Array.isArray(v.steps) || v.steps.length > MOST.steps) no(`A sound has at most ${MOST.steps} steps. Apply it, then go on from there.`); const sizes = [{ frames: source.frames, channels: source.channels }], steps = [];
	v.steps.forEach((s, i) => { const where = `Step ${i + 1}`, now = sizes.at(-1), c = checkStep(s, now, { sizes, deep, work }, where), next = sizeAfter(c, now); work.n += Math.max(now.frames, next.frames); if (work.n > MOST.work) no("These steps are too much work for one sound. Apply it, then go on from there."); steps.push(c); sizes.push(next); });
	return { recipe: { source, steps }, sizes };
}
/** The recipe of a sound as it stands in a file: clean, or Wrong is thrown. null when it says that there is nothing to go back to. */
export function checkRecipe(data) { if (!plain(data)) no("The recipe must be an object"); only(data, "The recipe", ["source", "steps"]); if (data.source === null) return null; only(data.source, "The recipe's source", SOURCE); return checked({ ...data.source, steps: data.steps }, { at: "The recipe's source" }).recipe; }
export const startFrom = (source) => ({ source: sourceOf(source, "The sound"), steps: [] });
/** How long and how wide the sound is before the first step and after each. */
export const sizesOf = (r) => { const out = [{ frames: r.source.frames, channels: r.source.channels }]; for (const s of r.steps) out.push(sizeAfter(s, out.at(-1))); return out; };
/** The fingerprints of all sounds a recipe needs: its source and where pasted parts come from. */
export const soundsOf = (r) => { const out = new Map([[r.source.sha, r.source]]); for (const s of r.steps) if (s.part?.sha) { const { steps, from, to, ...source } = s.part; for (const x of soundsOf({ source, steps }).values()) if (!out.has(x.sha)) out.set(x.sha, x); } return out; };
const full = (r) => { if (JSON.stringify(r).length > MOST.text) no("This sound has as many steps as its recipe can hold. Apply it without its steps, then go on from there."); return r; };
/** With one more step at its end. */
export const added = (r, step) => full(checked({ ...r.source, steps: [...r.steps, step] }).recipe);

// --- changing a step that others come after ------------------------------------------------------------------------------------------------------------------
/** Where a place of the sound before a step is after it. way 1: it is the start of something, -1: the end; it matters where something was put in or taken out. */
export function movedBy(s, frames, p, way = 1) {
	const d = STEPS[s.op]; if (s.on === false || idle(s) || !d.moves) return p; let by = 0;
	for (const [a, b, m] of d.moves(s, frames)) { if (way > 0 ? p < a : p <= a) break; if (p < b) return a + by + Math.round((p - a) * m / (b - a)); by += m - (b - a); } return p + by;
}
/** And back. What was taken out lies on one place: its end for a start, its start for an end. */
export function movedBack(s, frames, p, way = 1) {
	const d = STEPS[s.op]; if (s.on === false || idle(s) || !d.moves) return p; let by = 0;
	for (const [a, b, m] of d.moves(s, frames)) { const q = a + by; if (way > 0 ? p < q : p <= q) break; if (p < q + m) return b === a ? a : a + Math.round((p - q) * (b - a) / m); by += m - (b - a); } return p - by;
}
/** What a step puts into the sound that wasn't there before: where it lies afterwards, [[place, length], …]. */
const put = (s, frames) => { const d = STEPS[s.op]; if (!d.fresh || s.on === false || idle(s)) return []; let by = 0; return d.moves(s, frames).map(([a, b, m]) => { const at = a + by; by += m - (b - a); return [at, m]; }); };
/** The recipe with step i as `next` ({ on: false } added switches it off), or without it (null). The steps after it stay on the parts of the sound they were made for. */
export function changed(r, i, next) {
	if (!r.steps[i]) no("That step is not there any more."); const old = sizesOf(r), steps = r.steps.slice(0, i), sizes = old.slice(0, i + 1), at = (k) => next === null && k > i ? k - 1 : k, maps = Array.from({ length: i + 1 }, () => (p) => p), fit = (p, n) => Math.min(n, Math.max(0, p));
	const go = (was, now, k) => {
		const n = old[k].frames, m = sizes[sizes.length - (now ? 2 : 1)].frames, before = maps[k], l = put(was, n), g = now ? put(now, m) : [];
		// a place inside what the step put in stays in it; any other goes back to before the step, along with what changed there, and through the step again
		maps.push((p, way) => { const i = l.findIndex(([q, long]) => way > 0 ? p >= q && p < q + long : p > q && p <= q + long); if (i >= 0 && g[i]?.[1]) return g[i][0] + Math.min(p - l[i][0], g[i][1]); const q = before(movedBack(was, n, p, way), way); return now ? movedBy(now, m, q, way) : q; });
	};
	const push = (s) => { const c = checkStep(s, sizes.at(-1), { sizes, deep: false, work: { n: 0 } }, `Step ${steps.length + 1}`); steps.push(c); sizes.push(sizeAfter(c, sizes.at(-1))); return c; };
	go(r.steps[i], next === null ? null : push(next), i);
	for (let k = i + 1; k < r.steps.length; k++) {
		const s = r.steps[k], map = maps[k], n = sizes.at(-1).frames, o = { ...s }, { args } = STEPS[s.op]; if (args.from?.place) o.from = fit(map(s.from, 1), n); if (args.at?.place) o.at = fit(map(s.at, 1), n); if (args.to?.place) o.to = Math.max(o.from, fit(map(s.to, s.to === s.from ? 1 : -1), n));
		if (s.part && s.part.after !== undefined) { const a = at(s.part.after), m = maps[s.part.after], long = sizes[a].frames, from = fit(m(s.part.from, 1), long); o.part = { after: a, from, to: Math.max(from, fit(m(s.part.to, -1), long)) }; }
		go(s, push(o), k);
	}
	return full({ source: r.source, steps });
}

// --- working it out ----------------------------------------------------------------------------------------------------------------------------------
/** A step done to a sound; `p`: the part it puts in, { a, from, n }. */
export const applied = (a, s, p) => s.on === false || idle(s) ? a : STEPS[s.op].run(a, s, p);
/** Remembers what came out after each step, the newest first, up to `room` bytes: one more step, or one less, costs only that step. `get(sha)` gives { channels, frames } of a sound. */
export function createStates(get, room = 384 * 2 ** 20) {
	const kept = new Map(), ids = new WeakMap(); let count = 0, held = 0; const idOf = (s) => { let n = ids.get(s); if (!n) ids.set(s, n = ++count); return n; }, bytes = (a) => a.frames * a.channels.length * 4;
	const keep = (key, a) => { if (bytes(a) > room / 2) return; kept.set(key, a); held += bytes(a); for (const [k, x] of kept) { if (held <= room || k === key) break; kept.delete(k); held -= bytes(x); } };
	/** The sound after its first `n` steps. */
	function at(r, n = r.steps.length) {
		const keys = [r.source.sha]; for (let i = 0; i < n; i++) { const s = r.steps[i]; keys.push(s.on === false ? keys[i] : `${keys[i]}/${idOf(s)}`); } let k = n, a; for (; k > 0; k--) { a = kept.get(keys[k]); if (a) { kept.delete(keys[k]); kept.set(keys[k], a); break; } }
		if (!a) { a = get(r.source.sha); if (!a) no(`The sound it is made from, ${r.source.name}, is not there.`); if (a.frames !== r.source.frames || a.channels.length !== r.source.channels) no(`${r.source.name} is not as long as it was when it was edited.`); k = 0; }
		for (; k < n; k++) { const s = r.steps[k]; if (s.on === false) continue; const p = s.part, from = p && (p.sha ? at({ source: p, steps: p.steps }) : at(r, p.after)); a = applied(a, s, p && { a: from, from: p.from, n: p.to - p.from }); keep(keys[k + 1], a); } return a;
	}
	return { at, clear() { kept.clear(); held = 0; }, get size() { return held; } };
}
/** The whole recipe at once: { channels, frames }. */
export const render = (r, get) => createStates(get).at(r);
/** Steps with friendly times: places and lengths given in seconds become samples. `frames`: how long the sound is, for a `to` that is left out. */
export const TIMES = ["from", "to", "at", "length", "join", "fade", "width"];
/** A list of steps as Claude gives them (times in seconds; `from` and `to` left out: all of it) on top of a recipe. */
export function withSteps(r, list) {
	if (!Array.isArray(list)) no("steps must be a list"); for (const given of list) {
		if (!plain(given) || typeof given.op !== "string" || !Object.hasOwn(STEPS, given.op)) no(`There is no step ${show(given?.op)}; there are ${Object.keys(STEPS).join(", ")}`); const { args } = STEPS[given.op], now = sizesOf(r).at(-1), s = { ...given };
		for (const k of TIMES) if (args[k] && s[k] !== undefined && !(given.op === "sides" && k === "to")) { if (typeof s[k] !== "number" || !Number.isFinite(s[k])) no(`${given.op}.${k} must be a time in seconds`); s[k] = Math.round(s[k] * RATE); } if (args.to?.place && s.from === undefined) s.from = 0; if (args.to?.place && s.to === undefined) s.to = given.op === "paste" ? s.from : now.frames;
		if (plain(s.part)) s.part = { ...s.part.sha === undefined && { after: r.steps.length }, ...s.part, ...Object.fromEntries(["from", "to"].filter((k) => typeof s.part[k] === "number").map((k) => [k, Math.round(s.part[k] * RATE)])) }; r = added(r, s);
	} return r;
}
