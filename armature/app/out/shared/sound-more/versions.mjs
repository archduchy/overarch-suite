// Versions of a sound: from a stack of clips (a punch of several layers) many that belong together and are never the same (docs/180-versions.md). Pure, for the page, Claude and plain node.
// A set is a recipe of plain values. What a version changes is worked out from the seed, the key of the version and the layer, never kept: the same recipe is the same sound on every computer, and one version
// can be made again while the others stay as they are. A set can come from anyone's file (made.data), so `checkSet` reads it before use.
import { LIMITS, RATE, SILENT, newFx, soundOf, rateOf, spanOf, endOf, hitOf } from "../sound.mjs";
import { FX_MOST } from "../sound-fx.mjs";
import { ringOf } from "../sound-roblox.mjs";

/** How far a layer may be changed: [the most, a sensible first value]. Pitch in half tones up and down, volume in dB up and down, start in ms to both sides, filter in octaves, left out in % of the versions. */
export const AMOUNTS = { pitch: [24, 1], volume: [24, 2], start: [200, 8], tone: [6, 1], leave: [100, 0] };
export const MOST = 64, LAYERS = 32, POOL = 64, LINKS = ["A", "B", "C", "D"];
/** From how much on two versions are told apart: our estimate for short sounds side by side (docs/180-versions.md). */
const STEPS = { pitch: .4, volume: 1.2, start: 6, tone: .5 };
const TRIES = 200, clamp = (v, [a, b]) => Math.min(b, Math.max(a, v)) + 0;

// --- chance from a place ---
/** 0 to just below 1 from a seed and words; the same on every computer. */
export function chance(seed, ...words) {
	let h = 0x811c9dc5 ^ seed; const s = words.join("|"); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
	h = Math.imul(h ^ h >>> 16, 0x85ebca6b); h = Math.imul(h ^ h >>> 13, 0xc2b2ae35); return ((h ^ h >>> 16) >>> 0) / 4294967296;
}

// --- the recipe ---
/** A new set of these clips of a sound: { set } or { why } when there is nothing to make versions of. o: seed, count, linked (all layers change together), pitch, volume, start, tone, leave. */
export function newSet(sound, ids, { seed = 1, count = 6, linked = false, ...amounts } = {}) {
	const want = new Set(ids), clips = sound.clips.filter((c) => want.has(c.id) && !c.mute).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
	if (!clips.length) return { why: "Choose the clips of one sound first, such as all layers of a punch." }; if (clips.length > LAYERS) return { why: `A sound here has ${LAYERS} layers at most. Choose fewer clips.` };
	const first = (k, alone) => amounts[k] ?? (k === "start" && alone ? 0 : AMOUNTS[k][1]); // one layer alone has nothing to come early or late against
	const set = { version: 1, seed, layers: clips.map((c) => ({ clip: c.id, lock: false, link: linked ? "A" : null, ...Object.fromEntries(Object.keys(AMOUNTS).map((k) => [k, clamp(first(k, clips.length === 1), [0, AMOUNTS[k][0]])])), pool: [] })), takes: [] };
	return { set: withCount(set, count) };
}
/** A set out of a file: the same with every value checked, or an error that says what is wrong. */
export function checkSet(raw) {
	const bad = (what) => { throw new Error(`These versions can't be read: ${what}.`); }, isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v), list = (v, most, what) => Array.isArray(v) && v.length <= most ? v : bad(`${what} is no list of up to ${most}`), isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v);
	const whole = (v, a, b, what) => Number.isInteger(v) && v >= a && v <= b ? v : bad(`${what} is no whole number from ${a} to ${b}`); if (!isObj(raw)) bad("there is nothing in it"); if (raw.version !== 1) bad("they were made by a newer Armature");
	const layers = list(raw.layers, LAYERS, "layers").map((l, i, all) => {
		const at = `layer ${i + 1}`; if (!isObj(l) || !isId(l.clip) || all.findIndex((x) => x?.clip === l.clip) !== i) bad(`${at} has no clip of its own`); if (typeof l.lock !== "boolean") bad(`${at} is neither locked nor open`); if (l.link !== null && !LINKS.includes(l.link)) bad(`${at} has an unknown link`);
		const n = (k) => typeof l[k] === "number" && l[k] >= 0 && l[k] <= AMOUNTS[k][0] ? l[k] + 0 : bad(`${k} of ${at} is not from 0 to ${AMOUNTS[k][0]}`), pool = list(l.pool, POOL, `the other sounds of ${at}`); if (!pool.every(isId) || new Set(pool).size < pool.length) bad(`the other sounds of ${at} are not each a sound`);
		return { clip: l.clip, lock: l.lock, link: l.link, ...Object.fromEntries(Object.keys(AMOUNTS).map((k) => [k, n(k)])), pool: [...pool] };
	}); if (!layers.length) bad("they have no layers");
	const takes = list(raw.takes, MOST, "versions").map((t, i) => { if (!isObj(t) || !["open", "keep", "out"].includes(t.state)) bad(`version ${i + 1} is neither open, kept nor thrown away`); return { key: whole(t.key, 0, 1e9, `the key of version ${i + 1}`), state: t.state }; }); if (!takes.length) bad("there is no version in them");
	return { version: 1, seed: whole(raw.seed, 0, 0xffffffff, "the seed"), layers, takes };
}

// --- what a version changes ---
const two = (u) => 2 * u - 1, fixed = (v, n) => Number(v.toFixed(n)) + 0;
/** What one version does to each layer: [{ clip, off, pitch, volume, start (samples), tone (octaves, below 0 darker, above 0 thinner), file (another sound, or null) }]. Linked layers are moved the same way, each by its own amount. */
export function changesOf(set, key) {
	const roll = (l, i, what) => chance(set.seed, key, l.link ?? `#${i}`, what), out = set.layers.map((l, i) => l.lock ? { clip: l.clip, off: false, pitch: 0, volume: 0, start: 0, tone: 0, file: null } : {
		clip: l.clip, off: roll(l, i, "leave") < l.leave / 100, pitch: fixed(two(roll(l, i, "pitch")) * l.pitch, 3), volume: fixed(two(roll(l, i, "volume")) * l.volume, 2), start: Math.round(two(roll(l, i, "start")) * l.start * RATE / 1000) + 0,
		tone: fixed(two(roll(l, i, "tone")) * l.tone, 3), file: l.pool.length ? [null, ...l.pool][Math.floor(roll(l, i, "sound") * (l.pool.length + 1))] : null
	});
	if (out.every((x) => x.off)) { let best = 0; set.layers.forEach((l, i) => { const over = (k) => roll(set.layers[k], k, "leave") - set.layers[k].leave / 100; if (over(i) > over(best)) best = i; }); out[best].off = false; } // something is always heard
	return out;
}
/** How far two versions are apart, in steps an ear tells apart; below 1 they are alike. */
export function apart(a, b) {
	let most = 0; for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i]; if (x.off !== y.off) return 9; if (x.off) continue; if (x.file !== y.file) return 9; most = Math.max(most, Math.abs(x.pitch - y.pitch) / STEPS.pitch, Math.abs(x.volume - y.volume) / STEPS.volume, Math.abs(x.start - y.start) / (STEPS.start * RATE / 1000), Math.abs(x.tone - y.tone) / STEPS.tone); } return most;
}
/** The next free key whose version is unlike all of these; the one farthest from them when none of many tries is. */
function pick(set, others, next) {
	let best = next, far = -1; for (let k = next; k < next + TRIES; k++) { const c = changesOf(set, k); let near = Infinity; for (const o of others) { near = Math.min(near, apart(c, o)); if (near <= far) break; } if (near > far) { far = near; best = k; } if (near >= 1) break; } return best;
}
const nextKey = (set) => set.takes.reduce((n, t) => Math.max(n, t.key), 0) + 1;
/** The set with these versions made anew, each unlike all others; the rest stays. */
function renew(set, which) {
	const takes = [...set.takes], known = new Map(takes.map((t, i) => [i, changesOf(set, t.key)])); let next = nextKey(set);
	for (const i of which) { known.delete(i); const key = pick(set, [...known.values()], next); takes[i] = { key, state: "open" }; known.set(i, changesOf(set, key)); next = Math.max(next, key + 1); } return { ...set, takes };
}
/** The versions that sound like an earlier one: their places. Those thrown away don't count. */
export function alike(set) { const out = [], had = []; set.takes.forEach((t, i) => { if (t.state === "out") return; const c = changesOf(set, t.key); if (had.some((o) => apart(c, o) < 1)) out.push(i); had.push(c); }); return out; }
/** After the amounts, links or locks were changed: versions that are now alike are made anew, kept ones last of all. */
function settled(set) { const open = alike(set).filter((i) => set.takes[i].state === "open"); return open.length ? renew(set, open) : set; }

/** As many versions as this: new ones at the end, or fewer from the end, kept ones last. */
export function withCount(set, count) {
	const n = clamp(Math.round(count), [1, MOST]), had = set.takes.length; if (n === had) return set;
	if (n > had) { let next = nextKey(set); return renew({ ...set, takes: [...set.takes, ...Array.from({ length: n - had }, () => ({ key: next++, state: "open" }))] }, Array.from({ length: n - had }, (_, i) => had + i)); }
	const go = new Set(["out", "open", "keep"].flatMap((s) => set.takes.map((t, i) => [t, i]).filter(([t]) => t.state === s).map(([, i]) => i).reverse()).slice(0, had - n)); return { ...set, takes: set.takes.filter((_, i) => !go.has(i)) };
}
/** Other values for one layer (its place), or for all that are not locked (null): pitch, volume, start, tone, leave, lock, link, pool. */
export function withLayer(set, i, fields) { return settled({ ...set, layers: set.layers.map((l, k) => i === null ? l.lock && !("lock" in fields) ? l : { ...l, ...fields } : k === i ? { ...l, ...fields } : l) }); }
/** One version made again; the others stay as they are. */
export const again = (set, i) => renew(set, [i]);
/** All new ones, but for those that are kept. */
export const fresh = (set) => renew(set, set.takes.flatMap((t, i) => t.state === "keep" ? [] : [i]));
/** Kept, thrown away, or open again. */
export const marked = (set, i, state) => ({ ...set, takes: set.takes.map((t, k) => k === i ? { ...t, state } : t) });
/** The places of the versions that will be made: all but those thrown away. */
export const chosenOf = (set) => set.takes.flatMap((t, i) => t.state === "out" ? [] : [i]);
/** What a version does, in few words, for the list. */
export function wordsOf(set, i, names) {
	const sign = (v, n) => `${v > 0 ? "+" : ""}${Number(v.toFixed(n))}`; return changesOf(set, set.takes[i].key).map((c, k) => {
		if (c.off) return `${names[k]}: left out`; const l = []; if (c.file) l.push("other sound"); if (Math.abs(c.pitch) >= .05) l.push(`${sign(c.pitch, 1)} st`); if (Math.abs(c.volume) >= .05) l.push(`${sign(c.volume, 1)} dB`); if (Math.abs(c.start) >= 24) l.push(`${sign(c.start * 1000 / RATE, 0)} ms`); if (Math.abs(c.tone) >= .05) l.push(c.tone < 0 ? "darker" : "thinner"); return `${names[k]}: ${l.join(", ") || "as it is"}`;
	}).join("\n");
}

// --- the clips of a version ---
const fxName = (list) => { let n = 0; for (const f of list) { const m = /^x(\d{1,9})$/.exec(f.id); if (m) n = Math.max(n, Number(m[1])); } return `x${n + 1}`; };
/** One layer changed: its hit stays where it was on the timeline, but for the start that was asked for. */
function changed(sound, c, x) {
	let n = c; const hit = hitOf(sound, c), old = c.file ? rateOf(c) : 1;
	if (x.file && c.file) { const f = sound.files.find((y) => y.id === x.file); if (f) n = { ...n, file: f.id, from: 0, hit: null }; }
	n = { ...n, pitch: clamp(n.pitch + x.pitch, LIMITS.pitch), volume: n.volume <= SILENT ? n.volume : clamp(n.volume + x.volume, LIMITS.volume) };
	if (n.file) {
		const r = rateOf(n), f = sound.files.find((y) => y.id === n.file); const most = Math.floor((f.frames - n.from) / r + 1e-6); n.length = Math.max(1, n.file === c.file ? Math.min(most, Math.round(spanOf(c) / r)) : most);
		if (n.file === c.file) { const by = old / r; if (by !== 1) { n.fadeIn = Math.round(c.fadeIn * by); n.fadeOut = Math.round(c.fadeOut * by); n.lines = Object.fromEntries(Object.entries(c.lines).map(([k, l]) => [k, scaled(l, by)])); } }
		if (n.fadeIn + n.fadeOut > n.length) { const by = n.length / (n.fadeIn + n.fadeOut); n.fadeIn = Math.floor(n.fadeIn * by); n.fadeOut = Math.min(n.fadeOut, n.length - n.fadeIn); }
		n.at = Math.round(hit - (hitOf(sound, n) - n.at));
	}
	n.at += x.start;
	if (Math.abs(x.tone) >= .02 && n.fx.length < FX_MOST) n.fx = [...n.fx, { ...newFx(fxName(n.fx), x.tone < 0 ? "highcut" : "lowcut"), slope: 0, freq: Math.round(clamp(x.tone < 0 ? 18000 * 2 ** x.tone : 40 * 2 ** (2 * x.tone), [20, 18000])) }];
	return n;
}
/** A line whose clip became longer or shorter: two points never fall on the same place. */
function scaled(points, by) { const out = []; for (const [t, v, shape] of points) { const x = clamp(Math.round(t * by), [-LIMITS.samples, LIMITS.samples]); if (out.length && x <= out.at(-1)[0]) out.pop(); out.push([x, v, shape]); } return out; }
/** The clips of the version at this place, where the stack stands now (a start below 0 is possible), with the ids they come from. Layers that are gone from the document are left out. */
export function clipsOf(sound, set, i) { const by = new Map(sound.clips.map((c) => [c.id, c])); return changesOf(set, set.takes[i].key).flatMap((x) => { const c = by.get(x.clip); return !c || x.off ? [] : [changed(sound, c, x)]; }); }
/** What is missing of a set in this document, in a sentence; null when all is there. */
export function missing(sound, set) {
	const clips = new Set(sound.clips.map((c) => c.id)), files = new Set(sound.files.map((f) => f.id)), gone = set.layers.filter((l) => !clips.has(l.clip)).length, other = set.layers.reduce((n, l) => n + l.pool.filter((f) => !files.has(f)).length, 0);
	return gone === set.layers.length ? "The clips these versions were made from are gone. Choose clips and start again." : gone ? `${gone === 1 ? "One layer is" : `${gone} layers are`} gone from the timeline, so ${gone === 1 ? "it is" : "they are"} missing in every version.` : other ? "Some of the other sounds are no longer in this project. The layer's own sound is used for them." : null;
}
/**
 * A version as a sound of its own, for `mixdown`: { sound, from, to, tail (s), hit (samples after `from`) }, or null when nothing of it is there. Only the stack is in it, at its place, so lines of its tracks are right.
 * `dry`: without the master, for a sound that goes back onto the timeline and passes the master there.
 */
export function takeOf(doc, set, i, { dry = false } = {}) {
	const s = soundOf(doc), made = clipsOf(s, set, i); if (!made.length) return null; const early = Math.max(0, -Math.min(...made.map((c) => c.at))), clips = early ? made.map((c) => ({ ...c, at: c.at + early })) : made, lead = clips[0];
	const sound = { ...s, clips, ...dry && { master: { ...s.master, volume: 0, limiter: false, fx: [], lines: {}, mods: [] } } }, from = Math.min(...clips.map((c) => c.at)), to = Math.max(...clips.map(endOf));
	return { sound, from, to, tail: Math.max(0, ...clips.map((c) => ringOf(sound, c))), hit: Math.max(0, Math.round(hitOf(sound, lead) - from)) };
}

// --- names and the order of playing ---
/** The name of a version: {n} its number, {nn} with as many digits as the last one (two at least), {name} the sound's. Without a number in it, _1, _2 … follow. */
export function nameOf(pattern, n, count, name) {
	const digits = Math.max(2, String(count).length), p = /\{n+\}/.test(pattern) ? pattern : `${pattern}_{n}`; return p.replace(/\{(name|n+)\}/g, (_, k) => k === "name" ? name : k === "n" ? String(n) : String(n).padStart(Math.max(digits, k.length), "0"));
}
/** A shuffle bag over `count` sounds: every one is played once before any comes again, and never the same twice in a row. `whole(a, b)` gives a whole number from a to b. The module for Roblox does exactly this (sound-roblox-set.mjs). */
export function bagOf(count, whole) {
	let bag = [], last = 0; return () => {
		if (!bag.length) { for (let i = 1; i <= count; i++) bag.push(i); for (let i = count; i >= 2; i--) { const j = whole(1, i); [bag[i - 1], bag[j - 1]] = [bag[j - 1], bag[i - 1]]; } if (count > 1 && bag[count - 1] === last) { const j = whole(1, count - 1); [bag[count - 1], bag[j - 1]] = [bag[j - 1], bag[count - 1]]; } }
		last = bag.pop(); return last;
	};
}
