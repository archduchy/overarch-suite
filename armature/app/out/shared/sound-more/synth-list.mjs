// A made sound as numbers (docs/180-synth.md): what a layer of the synthesiser can be set to, in the shape of sound-fx.mjs, and the reading of a recipe. One table for the window, the check, Claude and the dice.
// A parameter: [id, name, least, most, first, unit, "log" | "whole" | a list of words, what it does]. Times are ms, pitch in half tones, loudness in dB.
import { FX, newFx, checked, FIELDS } from "../sound.mjs";

/** What a recipe may ask for. `seconds`: of the layers together; `all`: with what echoes after them; `fx`: each costs time, and a recipe comes from anyone's file. */
export const LIMITS = { layers: 8, fx: 6, seconds: 12, all: 20, seed: 999999999, name: 60, locks: 400 };
export const VERSION = 1;

const WAVES = ["Sine", "Triangle", "Square", "Saw", "Random", "Steps"], MOVES = ["Nothing", "Volume", "Pitch", "Filter", "Pan"];
const lfo = (n, rate) => [
	[`to${n}`, `LFO ${n} Moves`, 0, 4, 0, "", MOVES, "What this LFO moves up and down"],
	[`wave${n}`, `LFO ${n} Shape`, 0, 5, 0, "", WAVES, "The way it moves. Random glides, Steps jumps"],
	[`rate${n}`, `LFO ${n} Rate`, .05, 200, rate, "Hz", "log", "How often it goes up and down in a second"],
	[`deep${n}`, `LFO ${n} Depth`, 0, 100, 50, "%", , "How far it moves. 100% is silence for volume, an octave for pitch, three for the filter"],
	[`rush${n}`, `LFO ${n} Speed-Up`, -5, 5, 0, "oct", , "How much faster it gets until the end: 1 is twice as fast, -1 half"]
];
/** What every layer has, in the groups the window shows. */
export const GROUPS = [
	["Loudness", [
		["volume", "Volume", -60, 12, 0, "dB", , "How loud this layer is beside the others"],
		["pan", "Pan", -100, 100, 0, "", , "Left or right"],
		["time", "Start", 0, 6000, 0, "ms", , "When the layer begins"],
		["attack", "Attack", .1, 10000, .4, "ms", "log", "How long it takes to get loud. Short is hard, long swells"],
		["hold", "Hold", .1, 12000, .1, "ms", "log", "How long it stays loud"],
		["decay", "Decay", 1, 12000, 200, "ms", "log", "How long it takes to be silent again"],
		["rise", "Attack Curve", -100, 100, 0, "%", , "Below 0 it waits, then rushes up; above 0 it is loud early"],
		["curve", "Decay Curve", -100, 100, 60, "%", , "Above 0 it drops fast and rings out; below 0 it stays, then stops"],
		["repeat", "Repeats", 1, 16, 1, "", "whole", "How often the layer is struck: bounces, double steps, bursts"],
		["gap", "Repeat Gap", 4, 2000, 120, "ms", "log", "Time from one strike to the next"],
		["next", "Next Gap", 30, 170, 100, "%", , "Each gap against the one before: below 100% they get shorter, like a coin that settles"],
		["less", "Repeat Volume", -24, 0, -3, "dB", , "How much quieter each strike is than the one before"]
	]],
	["Pitch", [
		["bend", "Pitch Bend", -72, 72, 0, "st", , "How far above (or below) its pitch it begins"],
		["bendTime", "Bend Time", 1, 10000, 60, "ms", "log", "How long the bend takes to arrive"],
		["slide", "Pitch Slide", -60, 60, 0, "st", , "How far the pitch climbs or falls over the whole layer"],
		["jump", "Pitch Jump", -36, 36, 0, "st", , "A sudden step to another pitch, as in old games"],
		["jumpAt", "Jump At", 5, 4000, 70, "ms", "log", "When that step comes"]
	]],
	["Filter and Drive", [
		["filter", "Filter", 0, 4, 0, "", ["Off", "Low Pass", "High Pass", "Band Pass", "Notch"], "What is let through: the low, the high, or a band between"],
		["cut", "Filter Frequency", 20, 20000, 4000, "Hz", "log", "Where the filter works"],
		["res", "Resonance", .3, 40, .7, "", "log", "How sharp the filter is. High values whistle"],
		["sweep", "Filter Sweep", -96, 96, 0, "st", , "How far above (or below) its frequency the filter begins"],
		["sweepTime", "Sweep Time", 1, 12000, 150, "ms", "log", "How long the filter takes to arrive"],
		["low", "Low Cut", 10, 8000, 10, "Hz", "log", "Takes away everything below. 10 Hz is off"],
		["drive", "Drive", 0, 36, 0, "dB", , "Overdrive: thicker and rougher"],
		["shape", "Drive Shape", 0, 2, 0, "", ["Soft", "Hard", "Fold"], "Soft is warm, Hard is harsh, Fold is metallic"]
	]],
	["Movement", [...lfo(1, 6), ...lfo(2, 1)]]
];
const COMMON = GROUPS.flatMap(([, l]) => l);

const wide = (first) => ["wide", "Stereo Spread", 0, 100, first, "%", , "How much the two sides differ. 0% is mono"];
/** Where a layer's sound comes from. `pitch`: the parameter the pitch bend, slide and jump move. `first`: what suits it better than the first values above. */
export const SOURCES = {
	tone: { name: "Tone", tip: "A steady wave: beeps, thumps, lasers, risers", pitch: "freq", params: [
		["form", "Wave", 0, 3, 0, "", ["Sine", "Triangle", "Square", "Saw"], "Sine is pure, Triangle soft, Square hollow, Saw bright"],
		["freq", "Pitch", 15, 12000, 220, "Hz", "log", "The tone's pitch"],
		["pulse", "Pulse Width", 3, 50, 50, "%", , "Of the square wave: 50% is hollow, small is thin and nasal"],
		["voices", "Unison", 1, 9, 1, "", "whole", "How many copies sound at once, slightly out of tune"],
		["detune", "Detune", 0, 100, 12, "ct", , "How far the copies are out of tune"],
		wide(50),
		["fm", "FM Amount", 0, 24, 0, "", , "A second wave shakes the pitch very fast: bells, metal, growls"],
		["ratio", "FM Ratio", .05, 16, 1.41, "x", "log", "The second wave's pitch against the first. Whole numbers are tonal, others like metal"],
		["fmTime", "FM Decay", 1, 12000, 400, "ms", "log", "How fast the FM fades away"]
	] },
	noise: { name: "Noise", tip: "Hiss and rumble: air, wind, cloth, blasts", pitch: "held", params: [
		["colour", "Colour", 0, 4, 1, "", ["White", "Pink", "Brown", "Blue", "Retro"], "White is bright, Pink natural, Brown deep, Blue thin. Retro is the noise of old games"],
		["held", "Retro Pitch", 40, 24000, 6000, "Hz", "log", "How coarse the Retro noise is"],
		wide(40)
	] },
	ring: { name: "Ringing Body", tip: "Something that is struck and rings: metal, wood, glass, stone, a drum", pitch: "freq", first: { hold: 1200, decay: 1200, curve: 0 }, params: [
		["what", "Material", 0, 6, 0, "", ["Metal", "Blade", "Bell", "Glass", "Wood", "Stone", "Drum"], "Which overtones it has and how they die away"],
		["freq", "Pitch", 20, 8000, 520, "Hz", "log", "The lowest tone of the body. Big things are low"],
		["modes", "Overtones", 1, 48, 24, "", "whole", "How many tones ring at once"],
		["ring", "Ring Time", 8, 12000, 900, "ms", "log", "How long the lowest tone rings"],
		["damp", "High Damping", 0, 200, 50, "%", , "How much sooner the high tones die. Wood and stone high, metal low"],
		["odd", "Irregularity", 0, 100, 20, "%", , "How uneven the overtones are. 0% is clean, high is rough"],
		["beat", "Shimmer", 0, 20, 2, "Hz", , "Each tone is doubled a little beside itself, so it beats"],
		["touch", "Contact Time", .05, 15, .5, "ms", "log", "How long the two things touch: short is hard and bright, long is soft and dull"],
		["place", "Strike Place", 2, 50, 27, "%", , "Where it is struck: near the edge is thin, in the middle round"],
		["rub", "Scrape", 0, 100, 0, "%", , "Scraped instead of struck, for as long as the layer holds"],
		wide(40)
	] },
	click: { name: "Click", tip: "The very first moment of a hit: a tick, a snap, a crack", first: { hold: 60, decay: 20 }, params: [
		["kind", "Kind", 0, 2, 1, "", ["Tick", "Snap", "Crack"], "Tick is one short push, Snap a short burst of noise, Crack several in a row"],
		["long", "Length", .05, 40, 4, "ms", "log", "How long the click is"],
		["count", "Cracks", 1, 24, 5, "", "whole", "How many pieces a Crack has"],
		["over", "Spread Over", 1, 400, 25, "ms", "log", "In what time these pieces come"]
	] },
	sub: { name: "Sub Drop", tip: "Deep bass that falls: weight under hits and explosions", pitch: "freq", first: { bend: 24, bendTime: 90, decay: 350, curve: 45 }, params: [
		["freq", "Pitch", 15, 200, 42, "Hz", "log", "The bass's pitch after its fall"],
		["harm", "Harmonics", 0, 100, 25, "%", , "Overtones, so that small speakers play it too"]
	] },
	grains: { name: "Crackle", tip: "Many tiny sounds: fire, sparks, bubbles, debris, sparkle", pitch: "freq", first: { hold: 600, decay: 400, curve: 20 }, params: [
		["of", "Made Of", 0, 4, 0, "", ["Fire", "Sparks", "Bubbles", "Debris", "Sparkle"], "What the tiny sounds are"],
		["rate", "Density", .5, 2000, 30, "/s", "log", "How many in a second"],
		["freq", "Pitch", 60, 14000, 3000, "Hz", "log", "The middle of their pitches"],
		["range", "Pitch Range", 0, 8, 2.5, "oct", , "How far their pitches lie apart"],
		["long", "Length", .3, 1200, 12, "ms", "log", "How long each one is"],
		["clump", "Clusters", 0, 100, 40, "%", , "0% is even, 100% comes in bursts with silence between"],
		["grow", "Gets Denser", -6, 6, 0, "oct", , "1 is twice as many at the end, -1 half as many"],
		wide(70)
	] },
	pulses: { name: "Pulse Train", tip: "Beats in a fast row: rattles, motors, hum, zaps", pitch: "rate", first: { hold: 400, decay: 200 }, params: [
		["rate", "Rate", .5, 1000, 50, "Hz", "log", "Pulses in a second. Above 30 they become a tone"],
		["long", "Pulse Length", .1, 200, 3, "ms", "log", "How long each pulse is"],
		["rough", "Roughness", 0, 100, 40, "%", , "0% is clean clicks, 100% bursts of noise"],
		["jitter", "Unevenness", 0, 100, 10, "%", , "How irregular the pulses come"]
	] }
};
/** What part a layer plays: the large sliders go by it. */
export const ROLES = [["hit", "First Hit"], ["body", "Body"], ["sub", "Bass"], ["ring", "Ringing"], ["grit", "Detail"], ["air", "Air"], ["tail", "Tail"]];
/** What stands after the layers. */
export const MASTER = [
	["peak", "Peak", -24, -.3, -1, "dB", , "The loudest point of the finished sound"],
	["tilt", "Tone", -100, 100, 0, "%", , "Below 0 darker, above 0 brighter"],
	["wide", "Width", 0, 200, 100, "%", , "0% makes the sound mono: smaller, and best for a place in a 3D world"],
	["loose", "Randomness", 0, 100, 25, "%", , "How much the seed changes pitch, loudness and timing of every layer"],
	["fade", "Fade Out", 1, 4000, 12, "ms", "log", "A last fade, so the end never clicks"],
	["most", "Longest", .05, LIMITS.all, LIMITS.all, "s", "log", "The sound is cut there at the latest"]
];
const FIRST = Object.fromEntries(Object.entries(SOURCES).map(([k, s]) => [k, [...s.params, ...COMMON]]));
/** All parameters of a layer with this source. */
export const paramsOf = (src) => FIRST[src];
const firstOf = (src) => ({ ...Object.fromEntries(FIRST[src].map((p) => [p[0], p[4]])), ...SOURCES[src].first });
export const newLayer = (id, src, role, more = {}) => ({ id, role, src, name: SOURCES[src].name, on: true, seed: 1, ...firstOf(src), ...more });
/** Another source in the same layer: what both have stays. */
export function withSource(layer, src) { if (src === layer.src) return layer; const had = new Set(COMMON.map((p) => p[0])), keep = Object.fromEntries(Object.entries(layer).filter(([k]) => had.has(k))), named = layer.name === SOURCES[layer.src].name; return { ...newLayer(layer.id, src, layer.role), ...keep, ...named ? {} : { name: layer.name }, on: layer.on, seed: layer.seed }; }
export const newMaster = (more = {}) => ({ ...Object.fromEntries(MASTER.map((p) => [p[0], p[4]])), ...more });
/** An effect of the app with these settings, for a recipe. */
export const fxOf = (id, kind, more = {}) => ({ ...newFx(id, kind), ...more });
export { FX };
const ONLY = { jumpAt: (l) => l.jump, bendTime: (l) => l.bend, sweep: (l) => l.filter, cut: (l) => l.filter, res: (l) => l.filter, sweepTime: (l) => l.filter && l.sweep, gap: (l) => l.repeat > 1, next: (l) => l.repeat > 2, less: (l) => l.repeat > 1, ratio: (l) => l.fm, fmTime: (l) => l.fm, detune: (l) => l.voices > 1, pulse: (l) => l.form === 2, shape: (l) => l.drive, held: (l) => l.colour === 4, count: (l) => l.kind === 2, over: (l) => l.kind === 2 };
/** Does a parameter do nothing as the layer stands (the filter's frequency while the filter is off)? Then the window leaves it out and the dice leave it alone. */
export const asleep = (l, k) => { const n = /^(wave|rate|deep|rush)([12])$/.exec(k); return n ? !l[`to${n[2]}`] : k === "wide" && l.src === "tone" ? l.voices === 1 : Object.hasOwn(ONLY, k) && !ONLY[k](l); };

/** The parameter a key names: "l2.cut" of a layer, "x1.mix" of an effect, "master.wide". Null when there is none. */
export function paramAt(recipe, key) {
	const [id, p] = key.split("."), layer = recipe.layers.find((l) => l.id === id), fx = layer ? null : recipe.fx.find((f) => f.id === id);
	return (layer ? FIRST[layer.src] : fx ? FX[fx.kind].params : id === "master" ? MASTER : []).find((x) => x[0] === p) ?? null;
}
export const valueAt = (recipe, key) => { const [id, p] = key.split("."); return (id === "master" ? recipe.master : recipe.layers.find((l) => l.id === id) ?? recipe.fx.find((f) => f.id === id))[p]; };
/** The recipe with these values ({ key: number }), each within what it may be. */
export function withValues(recipe, values) {
	const by = new Map(); for (const k of Object.keys(values)) { const [id, p] = k.split("."), a = paramAt(recipe, k); if (!a) throw new Error(`a recipe has no ${k}`); const v = Math.min(a[3], Math.max(a[2], values[k])); if (!by.has(id)) by.set(id, {}); by.get(id)[p] = a[6] === "whole" || Array.isArray(a[6]) ? Math.round(v) : v; }
	const put = (r, id) => by.has(id) ? { ...r, ...by.get(id) } : r; return { ...recipe, layers: recipe.layers.map((l) => put(l, l.id)), fx: recipe.fx.map((f) => put(f, f.id)), master: put(recipe.master, "master") };
}

// --- reading one that may come from anywhere ---------------------------------------------------------------------------------------------------------
class Wrong extends Error {}
const BIG = ["size", "weight", "hard", "bright", "length", "grit", "air", "random"];
/** The large sliders by name. */
export const SLIDERS = BIG;
const isId = (v) => typeof v === "string" && /^[a-z][a-z0-9]{0,11}$/.test(v) && v !== "master";
/** A recipe looked at value by value: { recipe } with every field, or { wrong: a sentence }. Nothing of what was given is kept as it is. */
export function readRecipe(given) {
	const no = (t) => { throw new Wrong(t); }, obj = (v, at) => v !== null && typeof v === "object" && !Array.isArray(v) ? v : no(`${at} is not as it should be`), list = (v, most, at) => !Array.isArray(v) ? no(`${at} must be a list`) : v.length > most ? no(`${at} can hold ${most} at most`) : v;
	const only = (v, names, at) => { for (const k of Object.keys(v)) if (!names.includes(k)) no(`${at} has an unknown field ${JSON.stringify(k).slice(0, 40)}`); };
	const number = (v, a, b, at) => typeof v === "number" && v >= a && v <= b ? v + 0 : no(`${at} must be a number from ${a} to ${b}`), text = (v, most, at) => typeof v === "string" && v.length <= most ? v : no(`${at} must be text of at most ${most} characters`);
	const numbers = (params, v, first, at) => Object.fromEntries(params.map(([k, , a, b, , , how]) => { const x = v[k] === undefined ? first[k] : number(v[k], a, b, `${at} ${k}`); if ((how === "whole" || Array.isArray(how)) && !Number.isInteger(x)) no(`${at} ${k} must be a whole number`); return [k, x]; }));
	try {
		const r = obj(given, "The recipe"); only(r, ["name", "kind", "style", "seed", "big", "layers", "fx", "master", "locks", "over"], "The recipe"); const ids = new Set(), own = (v, at) => { if (!isId(v) || ids.has(v)) no(`${at} needs a short name of its own`); ids.add(v); return v; };
		const layers = list(r.layers, LIMITS.layers, "The layers").map((v, i) => {
			const at = `Layer ${i + 1}`; obj(v, at); if (typeof v.src !== "string" || !Object.hasOwn(SOURCES, v.src)) no(`${at} has a source this version doesn't know`); only(v, ["id", "role", "src", "name", "on", "seed", ...FIRST[v.src].map((p) => p[0])], at); if (!ROLES.some(([k]) => k === v.role)) no(`${at} has a part this version doesn't know`); if (v.on !== undefined && typeof v.on !== "boolean") no(`${at} on must be true or false`);
			const seed = number(v.seed ?? 1, 0, LIMITS.seed, `${at} seed`); if (!Number.isInteger(seed)) no(`${at} seed must be a whole number`); return { id: own(v.id, at), role: v.role, src: v.src, name: text(v.name ?? SOURCES[v.src].name, LIMITS.name, `${at} name`), on: v.on ?? true, seed, ...numbers(FIRST[v.src], v, firstOf(v.src), at) };
		});
		const fx = list(r.fx ?? [], LIMITS.fx, "The effects").map((v, i) => { const at = `Effect ${i + 1}`; obj(v, at); const [f] = checked(FIELDS.clip, "fx", [v], at, (t) => no(t)); own(v.id, at); return FX[f.kind].listens ? { ...f, from: null } : f; });
		const m = obj(r.master ?? {}, "The master"); only(m, MASTER.map((p) => p[0]), "The master"); const master = numbers(MASTER, m, newMaster(), "Master");
		const b = obj(r.big ?? {}, "The sliders"); only(b, BIG, "The sliders"); const big = Object.fromEntries(BIG.map((k) => [k, number(b[k] ?? 50, 0, 100, `Slider ${k}`)])), seed = number(r.seed ?? 1, 0, LIMITS.seed, "The seed"); if (!Number.isInteger(seed)) no("The seed must be a whole number");
		const word = (v, at) => typeof v === "string" && /^[a-z]{1,16}$/.test(v) ? v : no(`${at} is not as it should be`), recipe = { name: text(r.name ?? "", LIMITS.name, "The name"), kind: word(r.kind ?? "blank", "The category"), style: word(r.style ?? "plain", "The style"), seed, big, layers, fx, master, locks: [], over: {} };
		recipe.locks = [...new Set(list(r.locks ?? [], LIMITS.locks, "The locks").map((k) => typeof k === "string" && k.length < 40 && (ids.has(k) || paramAt(recipe, k)) ? k : no("A lock names nothing that is there")))];
		const over = obj(r.over ?? {}, "What the sliders left over"); if (Object.keys(over).length > LIMITS.locks) no("What the sliders left over is too long"); for (const k of Object.keys(over)) { if (k.length > 40 || !paramAt(recipe, k)) no("What the sliders left over names nothing that is there"); recipe.over[k] = number(over[k], -1e6, 1e6, `What the sliders left over of ${k}`); }
		return { recipe };
	} catch (e) { if (e instanceof Wrong) return { wrong: `${e.message.replace(/\.$/, "")}.` }; throw e; }
}
