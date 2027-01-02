// The recipe of a sound made of grains (docs/180-grains.md): which numbers there are, in which limits, the ready-made settings, and the check of a recipe that may come from anyone's file. Pure, for both sides.
// Grains are short pieces of a sound, a few thousandths of a second each. Many of them, from places a drawn path names, make a new one (grains.mjs does that).
import { RATE, LIMITS } from "../sound.mjs";
import { Refused } from "../sound-wav.mjs";

export const VERSION = 1;
/** A source is used for two minutes at most, a new sound is a minute long at most, and a path has so many points. */
export const MOST = { sources: 3, part: 120 * RATE, points: 256, length: 60 };
/**
 * The numbers: [key, name, least, most, first, unit, how, tip]. `how`: "log" = the slider goes in equal ratios.
 * "Rise" is what is added (pitch) or multiplied (density, size) until the end; a loop goes there and back, so it has no seam.
 */
export const PARAMS = [
	["length", "Length", .05, MOST.length, 2, "s", "log", "How long the new sound is"],
	["speed", "Speed", -8, 8, 1, "×", "", "How fast the path is run through: 1 is once in the whole length, 2 twice, 0 stands still at its start, below 0 backwards"],
	["size", "Grain Size", 5, 1000, 80, "ms", "log", "How long each piece is. Small: buzzing and rough. Large: smooth, and the sound can still be recognised"],
	["density", "Density", 1, 400, 30, "/s", "log", "How many pieces begin every second. Few: single bits. Many: a closed sound"],
	["pitch", "Pitch", -48, 48, 0, "st", "", "How much higher or lower the pieces are, in half tones. The length stays"],
	["place", "Place Scatter", 0, 2000, 10, "ms", "", "How far from the path each piece may be taken"],
	["pitchScatter", "Pitch Scatter", 0, 24, 0, "st", "", "How much higher or lower each piece may be by chance"],
	["sizeScatter", "Size Scatter", 0, 100, 0, "%", "", "How much longer or shorter each piece may be by chance"],
	["pan", "Pan Scatter", 0, 100, 0, "%", "", "How far to the left or right each piece may be by chance"],
	["timing", "Timing Scatter", 0, 100, 50, "%", "", "0 is an even row, which hums at high density. 100 comes by chance, like rain"],
	["spread", "Spread", 0, 100, 0, "%", "", "The pieces go to the left and the right in turn: a wide sound"],
	["reverse", "Reverse", 0, 100, 0, "%", "", "How many of the pieces are played backwards"],
	["even", "Even Out", 0, 100, 0, "%", "", "Lifts pieces from quiet places to the loudness of the loudest. At 100 a short hit gives an even, endless sound"],
	["pitchRise", "Pitch Rise", -48, 48, 0, "st", "", "How many half tones it climbs until the end, or falls below 0"],
	["densityRise", "Density Rise", .05, 20, 1, "×", "log", "How many times as dense it is at the end"],
	["sizeRise", "Size Rise", .05, 20, 1, "×", "log", "How many times as long the pieces are at the end"],
	["levelFrom", "Start Level", -60, 0, 0, "dB", "", "How loud it is at the start. -60 is silent"],
	["levelTo", "End Level", -60, 0, 0, "dB", "", "How loud it is at the end. -60 is silent"],
	["bend", "Curve", -100, 100, 0, "%", "", "Above 0 most of the rise comes late, below 0 early"],
	["fadeIn", "Fade In", 0, 10, 0, "s", "", "How long the sound comes in. A loop has none"],
	["fadeOut", "Fade Out", 0, 10, .02, "s", "", "How long it goes out. A loop has none"],
	["still", "Standing Place", 0, 100, 50, "%", "", "Where in the sound it stands while Freeze is on"],
	["morphFrom", "Morph Start", 0, 100, 0, "%", "", "0 is all of the first sound, 100 all of the second: what it is at the start"],
	["morphTo", "Morph End", 0, 100, 100, "%", "", "0 is all of the first sound, 100 all of the second: what it is at the end"],
	["volume", "Volume", -60, 24, 0, "dB", "", "How loud the new sound is, compared with the first one it is made of. It never gets too loud to be written"]
];
export const SEEDS = 999999;
/** The switches, the choices and the notes of a scale in half tones over the sound's own pitch. */
export const SWITCHES = [["freeze", "Freeze", "On: stands still at one place of the sound instead of following the path"], ["loop", "Loop", "On: the end goes on into the start without a seam"]];
export const WINDOWS = { soft: ["Soft", "Each piece swells up and down: the smoothest"], round: ["Round", "Stays full for its middle half"], flat: ["Flat", "Full nearly all the time: rough, with the most of the sound"], sharp: ["Sharp", "Begins at once and dies away: pieces like small hits"], swell: ["Swell", "Grows and stops: pieces like hits played backwards"] };
export const SCALES = {
	free: ["Free", null], semitones: ["Half Tones", [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]], major: ["Major", [0, 2, 4, 5, 7, 9, 11]], minor: ["Minor", [0, 2, 3, 5, 7, 8, 10]], pentatonic: ["Pentatonic", [0, 2, 4, 7, 9]], minorPentatonic: ["Minor Pentatonic", [0, 3, 5, 7, 10]], wholeTone: ["Whole Tones", [0, 2, 4, 6, 8, 10]], fifths: ["Fifths", [0, 7]], octaves: ["Octaves", [0]]
};
export const MIXES = { layer: ["Layer", "All sounds at once"], morph: ["Morph", "The first sound turns into the second"] };
/** Lines the page can put down instead of drawing: [name, tip, points]. */
export const PATHS = { straight: ["Straight", "From the start of the sound to its end", [[0, 0], [1, 1]]], back: ["Backwards", "From the end to the start", [[0, 1], [1, 0]]], round: ["There and Back", "To the end, and back to the start", [[0, 0], [.5, 1], [1, 0]]] };

const FIRST = Object.fromEntries(PARAMS.map(([k, , , , first]) => [k, first])), BY = new Map(PARAMS.map((p) => [p[0], p]));
/** A recipe with everything as usual. `sources`: [{ sha, name, from, to, level, pitch }]: what part of it in frames (`to` null: to its end), dB, half tones. */
export const newRecipe = (sources = []) => ({ sources, mix: "layer", path: PATHS.straight[2].map((p) => [...p]), ...FIRST, freeze: false, loop: false, window: "soft", scale: "free", seed: 1 });
export const newSource = (file, part = null) => ({ sha: file.sha, name: file.name, from: part ? part[0] : 0, to: part ? part[1] : null, level: 0, pitch: 0 });

// --- the check ---
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v), no = (text) => { throw new Refused(`This recipe for grains can't be used: ${text}.`); };
const number = (v, a, b, what) => { if (typeof v !== "number" || !(v >= a && v <= b)) no(`${what} must be a number from ${a} to ${b}`); return v + 0; };
const only = (o, names, what) => { if (!isObj(o)) no(`${what} is missing`); for (const k of Object.keys(o)) if (!names.includes(k)) no(`${what} has a field ${JSON.stringify(k).slice(0, 40)} that is not known`); };
const one = (v, of, what) => typeof v === "string" && Object.hasOwn(of, v) ? v : no(`${what} must be ${Object.keys(of).join(", ")}`);
const SOURCE = ["sha", "name", "from", "to", "level", "pitch"], NAMES = ["sources", "mix", "path", "seed", "window", "scale", ...SWITCHES.map((s) => s[0]), ...PARAMS.map((p) => p[0])];
function source(s, i) {
	const at = `sound ${i + 1}`; only(s, SOURCE, at); if (typeof s.sha !== "string" || !/^[0-9a-f]{64}$/.test(s.sha)) no(`${at} has no fingerprint`); if (s.name !== undefined && (typeof s.name !== "string" || s.name.length > 200)) no(`the name of ${at} must be text of at most 200 characters`);
	const from = number(s.from ?? 0, 0, LIMITS.frames, `the start of ${at}`), to = s.to === undefined || s.to === null ? null : number(s.to, 0, LIMITS.frames, `the end of ${at}`); if (to !== null && to <= from) no(`${at} ends before it begins`);
	return { sha: s.sha, name: s.name ?? "Sound", from: Math.floor(from), to: to === null ? null : Math.ceil(to), level: number(s.level ?? 0, -60, 24, `the level of ${at}`), pitch: number(s.pitch ?? 0, -24, 24, `the pitch of ${at}`) };
}
function path(l) {
	if (!Array.isArray(l) || l.length < 1 || l.length > MOST.points) no(`the path must have 1 to ${MOST.points} points`);
	return l.map((p, i) => { if (!Array.isArray(p) || p.length !== 2) no("a point of the path must be [time, place]"); const q = [number(p[0], 0, 1, "a time of the path"), number(p[1], 0, 1, "a place of the path")]; if (i && q[0] < l[i - 1][0]) no("the points of the path must be in order"); return q; });
}
/** A recipe from a file or from Claude, every value looked at; what is left out is as usual. Throws `Refused` with a sentence. Whatever it lets through is made within a known time (grains.mjs, WORK). */
export function checkRecipe(raw) {
	only(raw, NAMES, "the recipe"); if (!Array.isArray(raw.sources) || raw.sources.length < 1 || raw.sources.length > MOST.sources) no(`it must name 1 to ${MOST.sources} sounds`);
	const r = newRecipe(raw.sources.map(source)); if (raw.path !== undefined) r.path = path(raw.path); if (raw.mix !== undefined) r.mix = one(raw.mix, MIXES, "the mix"); if (r.mix === "morph" && r.sources.length !== 2) no("a morph needs two sounds");
	for (const [k, name, a, b] of PARAMS) if (raw[k] !== undefined) r[k] = number(raw[k], a, b, name);
	for (const [k, name] of SWITCHES) if (raw[k] !== undefined) r[k] = typeof raw[k] === "boolean" ? raw[k] : no(`${name} must be true or false`);
	if (raw.window !== undefined) r.window = one(raw.window, WINDOWS, "the shape of the pieces"); if (raw.scale !== undefined) r.scale = one(raw.scale, SCALES, "the scale"); if (raw.seed !== undefined) { r.seed = number(raw.seed, 0, SEEDS, "the chance number"); if (!Number.isInteger(r.seed)) no("the chance number must be whole"); }
	return r;
}
/** One number brought into its limits, for a slider. */
export const fitted = (key, v) => { const [, , a, b] = BY.get(key); return Math.min(b, Math.max(a, v)) + 0; };
/** The fingerprints of the sounds a made sound was made of: who tidies up unused sounds keeps these, or it can't be made again. [] when it isn't of grains. */
export const sourcesOf = (made) => made?.by === "grains" && Array.isArray(made.data?.sources) ? [...new Set(made.data.sources.map((s) => s?.sha).filter((s) => typeof s === "string"))] : [];

// --- ready-made settings ---
const round = (v, n = 4) => Number(v.toFixed(n)), within = (v) => Math.min(1, Math.max(0, v));
/** A path that wanders round one place and comes back to it, `by` to each side. */
const sway = (at, by) => [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => [i / 8, round(within(at + by * Math.sin(i / 4 * Math.PI)))]);
/**
 * Each: [name, tip, what it sets, its path]. Both get what is known of the sound (aboutPart in grains.mjs): { long: seconds, loud, start, end: places 0 to 1 }.
 * What it doesn't name goes back to usual; the sounds and the chance number stay.
 */
export const READY = {
	chargeUp: ["Charge Up", "Energy gathers: denser, higher and louder until the end", () => ({ length: 2, size: 110, sizeRise: .3, density: 14, densityRise: 8, pitch: -5, pitchRise: 17, pitchScatter: 7, scale: "pentatonic", place: 60, timing: 60, spread: 45, pan: 25, even: 90, levelFrom: -26, levelTo: 0, bend: 35, fadeOut: .03, window: "round" }), (s) => [[0, s.loud], [1, round(within(s.loud + (s.end - s.loud) * .5))]]],
	energyBed: ["Energy Bed", "A steady hum of energy that loops without a seam", () => ({ length: 4, loop: true, size: 220, density: 36, place: 140, pitchScatter: 12, scale: "octaves", timing: 80, sizeScatter: 30, spread: 60, pan: 20, even: 100, window: "soft" }), (s) => sway(s.loud + (s.end - s.loud) * .3, .08 * (s.end - s.start))],
	shatter: ["Shatter", "Breaks the sound into flying bits that thin out", (s) => ({ length: 1.6, size: 45, sizeRise: .5, sizeScatter: 60, density: 150, densityRise: .06, place: round(Math.min(2000, s.long * 250), 0), pitch: 3, pitchScatter: 12, pitchRise: 5, timing: 100, pan: 90, reverse: 15, even: 60, levelFrom: 0, levelTo: -24, bend: -30, fadeOut: .15, window: "sharp" }), (s) => [[0, s.loud], [.15, round(within(s.loud + .02))], [1, s.end]]],
	swarm: ["Swarm", "Hundreds of little voices buzzing about", () => ({ length: 3, size: 32, sizeScatter: 40, density: 110, place: 120, pitch: 5, pitchScatter: 5, timing: 75, pan: 100, even: 90, fadeIn: .15, fadeOut: .3, window: "round" }), (s) => sway(s.loud + (s.end - s.loud) * .2, .12 * (s.end - s.start))],
	slowMotion: ["Slow Motion", "Four times as long, at the same pitch", (s) => ({ length: round(Math.min(MOST.length, Math.max(.2, s.long * 4)), 3), size: 120, density: 40, place: 6, timing: 20, spread: 15, fadeOut: .05, window: "soft" }), () => [[0, 0], [1, 1]]],
	ghost: ["Ghost", "Backwards, airy and far away", (s) => ({ length: round(Math.min(MOST.length, Math.max(2.5, s.long * 2)), 3), size: 380, sizeScatter: 30, density: 16, place: 120, pitch: -5, pitchScatter: 12, scale: "fifths", reverse: 100, timing: 60, spread: 70, pan: 20, even: 70, levelFrom: -14, levelTo: -4, fadeIn: .5, fadeOut: .7, window: "swell" }), (s) => [[0, s.end], [1, s.start]]],
	texture: ["Texture from Anything", "Any sound becomes an even background that loops", () => ({ length: 6, loop: true, size: 260, sizeScatter: 50, density: 28, place: 300, timing: 100, spread: 50, pan: 40, reverse: 30, even: 100, window: "soft" }), (s) => [[0, s.start], [.5, s.end], [1, s.start]]],
	riser: ["Riser from Anything", "Climbs two octaves towards a hit", () => ({ length: 4, size: 140, sizeRise: .4, density: 24, densityRise: 4, pitch: -12, pitchRise: 24, pitchScatter: .15, place: 80, timing: 50, spread: 50, even: 100, levelFrom: -32, levelTo: 0, bend: 20, fadeIn: .1, fadeOut: .02, window: "soft" }), (s) => [[0, round(within(s.loud + (s.end - s.loud) * .4))], [1, s.loud]]]
};
/** The recipe with these ready-made settings. */
export function withReady(recipe, id, about) { const [, , sets, line] = READY[id]; return { ...newRecipe(recipe.sources), mix: recipe.mix, morphFrom: recipe.morphFrom, morphTo: recipe.morphTo, seed: recipe.seed, path: line(about), ...sets(about) }; }
