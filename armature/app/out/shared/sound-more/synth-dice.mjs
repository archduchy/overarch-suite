// What changes a recipe as a whole (docs/180-synth.md): the large sliders, the dice, Mutate, Variations, locks. Pure: each gives a new recipe; all chance comes from the seed that is handed in.
import { asleep, GROUPS, LIMITS, MASTER, newLayer, paramAt, paramsOf, SOURCES, valueAt, withValues } from "./synth-list.mjs";
import { FX } from "../sound.mjs";
import { KINDS, startOf } from "./synth-kinds.mjs";
import { chance, seedOf } from "./synth-tones.mjs";

// A value is moved where the ear is even: what is counted in Hz and ms in doublings, all else as it stands. A start of 0 ms is never moved (see "length").
const doubles = (p) => p[6] === "log" || p[0] === "time", into = (p, v) => doubles(p) ? Math.log2(v) : v, back = (p, x) => doubles(p) ? 2 ** x : x, tidy = (v) => Number(v.toPrecision(7));
const held = (p, x) => { const v = Math.min(p[3], Math.max(p[2], tidy(back(p, x)))); return p[6] === "whole" ? Math.round(v) : v; };
export const isLocked = (recipe, key) => recipe.locks.includes(key) || recipe.locks.includes(key.split(".")[0]);
export const withLock = (recipe, key, on) => ({ ...recipe, locks: on ? [...new Set([...recipe.locks, key])] : recipe.locks.filter((k) => k !== key) });

// --- the large sliders ---------------------------------------------------------------------------------------------------------------------------------
export const BIG = { size: ["Size", "Small and high, or big and deep"], weight: ["Weight", "How much bass and body it has"], hard: ["Hardness", "Soft and dull, or hard and sharp at the start"], bright: ["Brightness", "Dark, or bright"], length: ["Length", "Short, or long"], grit: ["Grit", "Clean, or rough and full of detail"], air: ["Air", "How much breath, hiss and room is around it"], random: ["Randomness", "How much each new try differs in pitch, timing and loudness"] };
const any = () => true, role = (...r) => (l) => r.includes(l.role), noisy = (l) => l.src === "noise", tonal = (l) => l.src === "tone";
/** What a slider does between its middle and its right end: [which layers, parameter, how far]. Doublings for Hz and ms, else dB, %, half tones. The left half does the opposite. */
const MOVES = {
	size: [[(l) => ["tone", "ring", "sub"].includes(l.src), "freq", -1], [(l) => l.src === "grains", "freq", -.9], [(l) => l.src === "pulses", "rate", -.8], [noisy, "held", -1], [(l) => l.filter > 0, "cut", -.8], [any, "decay", .55], [any, "hold", .4], [(l) => l.src === "ring", "ring", .7], [(l) => l.src === "ring", "touch", .6], [(l) => ["click", "grains"].includes(l.src), "long", .7], [any, "bendTime", .4], [role("sub", "tail"), "volume", 4], ["reverb", "size", 20]],
	weight: [[role("sub"), "volume", 9], [(l) => l.role === "body" && !noisy(l), "volume", 4], [(l) => l.role === "body" && noisy(l), "volume", 2], [role("air", "grit", "ring"), "volume", -4], [role("hit"), "volume", -2], [role("sub"), "decay", .5], [(l) => l.role === "body" && l.filter === 1, "cut", -.4], [(l) => l.role === "body" && !noisy(l), "drive", 3], ["master", "tilt", -45]],
	hard: [[(l) => l.src === "ring", "touch", -2.4], [(l) => l.src !== "ring" && ["hit", "body", "ring"].includes(l.role), "attack", -2], [role("hit"), "volume", 6], [(l) => l.src === "click", "long", -.8], [(l) => ["hit", "body"].includes(l.role) && l.filter > 0, "cut", .7], [(l) => l.src !== "ring" && ["body", "ring"].includes(l.role), "curve", 20], [(l) => l.role === "body" && !noisy(l), "drive", 5], [(l) => l.role === "body" && !noisy(l), "bendTime", -.5], ["master", "tilt", 22]],
	bright: [[(l) => l.filter > 0 && l.role !== "sub", "cut", 1.2], [(l) => l.src === "ring", "damp", -35], [(l) => l.src === "ring", "touch", -.8], [(l) => tonal(l) && l.role !== "sub", "fm", 1], [(l) => tonal(l) && l.role !== "sub", "drive", 4], [role("air"), "volume", 3], [(l) => l.src === "grains", "freq", .6], ["reverb", "damp", 1], ["master", "tilt", 65]],
	length: [[any, "decay", 1.4], [any, "hold", 1.2], [any, "attack", 1.2], [(l) => l.time > 0, "time", 1], [(l) => l.src === "ring", "ring", 1.4], [any, "sweepTime", 1.2], [(l) => Math.abs(l.bend) > 0, "bendTime", 1], [(l) => l.jump !== 0, "jumpAt", .8], [(l) => l.repeat > 1, "gap", .9], [(l) => tonal(l) && l.fm > 0, "fmTime", 1.2], [(l) => l.src === "click" && l.kind === 2, "over", 1], ["reverb", "decay", .8]],
	grit: [[role("body", "grit"), "drive", 14], [role("hit", "ring"), "drive", 6], [(l) => l.to1 === 1 && l.wave1 >= 4, "rate1", .7], [(l) => l.to1 === 1 && l.wave1 >= 4, "deep1", 20], [role("grit"), "volume", 8], [(l) => tonal(l) && l.role !== "sub", "fm", 3], [(l) => tonal(l) && l.voices > 1, "detune", 20], [(l) => l.src === "ring", "odd", 40], [(l) => l.src === "ring", "beat", 4], [(l) => l.src === "pulses", "rough", 45], [(l) => l.src === "pulses", "jitter", 25], [(l) => l.src === "grains", "rate", .8], [(l) => l.src === "sub", "harm", 40]],
	air: [[role("air"), "volume", 11], [role("tail"), "volume", 5], [(l) => l.role === "air", "decay", .6], [noisy, "wide", 40], [role("body", "sub"), "volume", -2], ["reverb", "mix", 22], ["delay", "mix", 15]],
	random: [["master", "loose", 75], [(l) => l.src === "grains", "clump", 25], [(l) => l.src === "pulses", "jitter", 30], [(l) => l.src === "ring", "odd", 15]]
};
/** Every parameter a slider moves in this recipe, { key: how far }. */
export function movedBy(recipe, slider) {
	const out = {}; for (const [who, p, by] of MOVES[slider]) { if (who === "master") out[`master.${p}`] = by; else if (typeof who === "string") { for (const f of recipe.fx) if (f.kind === who) out[`${f.id}.${p}`] = by; } else for (const l of recipe.layers) if (paramsOf(l.src).some((x) => x[0] === p) && who(l)) out[`${l.id}.${p}`] = by; } return out;
}
/** The recipe with large sliders somewhere else ({ size: 80 }). What a slider pushes past the end of a parameter is kept in `over`, so moving it back gives the same sound again. */
export function withBig(recipe, to) {
	const sum = {}, big = { ...recipe.big }; for (const s of Object.keys(to)) { const v = Math.min(100, Math.max(0, to[s])), by = (v - big[s]) / 50; if (by === 0) continue; big[s] = v; for (const [k, far] of Object.entries(movedBy(recipe, s))) if (!isLocked(recipe, k)) sum[k] = (sum[k] ?? 0) + far * by; }
	const values = {}, over = { ...recipe.over }; for (const k of Object.keys(sum)) { const p = paramAt(recipe, k), x = into(p, valueAt(recipe, k)) + (over[k] ?? 0) + sum[k], v = held(p, x), rest = x - into(p, v); values[k] = v; if (Math.abs(rest) > 1e-5) over[k] = tidy(rest); else delete over[k]; }
	const out = { ...withValues(recipe, values), big, over }; return Object.keys(over).length > LIMITS.locks ? { ...out, over: {} } : out;
}
/** Parameters set by hand ({ key: value }): what the sliders had left over there is forgotten. */
export function withSet(recipe, values) { const over = { ...recipe.over }; for (const k of Object.keys(values)) delete over[k]; return { ...withValues(recipe, values), over }; }

// --- chance ------------------------------------------------------------------------------------------------------------------------------------------------
/** How far the dice may move a parameter, in the same measure as the sliders. What isn't here stays: when a layer begins, what it is made of, what its LFOs move. */
const SPAN = { volume: 5, pan: 0, attack: .7, hold: .7, decay: .8, rise: 20, curve: 25, gap: .35, next: 8, less: 1.5, bend: 7, bendTime: .8, slide: 5, jumpAt: .3, cut: .8, res: .6, sweep: 10, sweepTime: .8, drive: 6, rate1: .8, deep1: 20, rush1: .6, rate2: .8, deep2: 15, rush2: .4, freq: .55, pulse: 14, detune: 14, wide: 20, fm: 2, ratio: .5, fmTime: .8, held: .8, modes: 6, ring: .8, damp: 25, odd: 20, beat: 3, touch: .9, place: 14, rub: 0, long: .8, count: 4, over: .7, harm: 20, rate: .8, range: .7, clump: 20, grow: .8, rough: 20, jitter: 15 };
const FX_SPAN = { "reverb.decay": .5, "reverb.size": 12, "reverb.mix": 7, "delay.time": .4, "delay.feedback": 12, "delay.mix": 7 };
/** Some sounds stop being what they are when they are moved too far: a coin's notes, a click's length. Times these. */
const TIGHT = { click: { freq: .8, decay: .5, hold: .4, bendTime: .5, long: .5, ring: .5 }, coin: { freq: .5, decay: .7 }, magic: { freq: .6, slide: .5 }, riser: { attack: .5, slide: .8 }, step: { freq: .7, decay: .7, ring: .6 }, retro: { freq: 1.5, bend: 1.5, slide: 1.3, decay: 1.2 } };
const neutral = (l, k) => asleep(l, k) || (k === "bend" || k === "slide" || k === "fm" || k === "drive") && !l[k] || k === "attack" && l.attack < 1 || k === "hold" && l.hold < 2;
/** Each parameter that may move and how far: [key, span]. */
function spans(recipe) {
	const tight = TIGHT[recipe.kind] ?? {}, out = []; for (const l of recipe.layers) for (const [k] of paramsOf(l.src)) { const s = (SPAN[k] ?? 0) * (tight[k] ?? 1); if (s > 0 && !neutral(l, k)) out.push([`${l.id}.${k}`, k === "ratio" && Number.isInteger(l.ratio) ? 0 : s]); } for (const f of recipe.fx) for (const [k] of FX[f.kind].params) { const s = FX_SPAN[`${f.kind}.${k}`]; if (s) out.push([`${f.id}.${k}`, s]); } out.push(["master.tilt", 15]); return out.filter(([k, s]) => s > 0 && !isLocked(recipe, k));
}
const shaken = (recipe, next, far, often = 1) => { const values = {}; for (const [k, s] of spans(recipe)) { const go = next(), by = next() + next() - 1; if (go < often) { const p = paramAt(recipe, k); values[k] = held(p, into(p, valueAt(recipe, k)) + by * s * far); } } return withSet(recipe, values); };
/** Another seed: the same settings, another throw of everything that is random in the sound. Locked layers keep theirs. */
export function withSeed(recipe, seed) { const s = Math.abs(Math.floor(seed)) % (LIMITS.seed + 1); return { ...recipe, seed: s, layers: recipe.layers.map((l) => recipe.locks.includes(l.id) ? l : { ...l, seed: seedOf(s, l.id) % (LIMITS.seed + 1) }) }; }

/** The dice: a new sound of the same style, somewhere around the recipe it starts from and not around the last throw, so it never wanders off. The large sliders stay where they are; what is locked, and layers the user made, stay as they are. */
export function dice(recipe, seed) {
	const first = startOf(recipe.kind, recipe.style), next = chance(seedOf(seed, "dice")), zero = { ...recipe, big: first.big, over: {} }, moved = { ...first, big: recipe.big }, far = withBig({ ...first, locks: [] }, moved.big), keep = (own, from) => Object.fromEntries(Object.entries(from).map(([k, v]) => [k, isLocked(recipe, `${own.id ?? "master"}.${k}`) || k === "on" || k === "id" || k === "name" || k === "from" ? own[k] : v]));
	const layers = recipe.layers.map((l) => { const f = far.layers.find((x) => x.id === l.id && x.src === l.src); return f && !recipe.locks.includes(l.id) ? keep(l, f) : l; }), fx = recipe.fx.map((e) => { const f = far.fx.find((x) => x.id === e.id && x.kind === e.kind); return f && !recipe.locks.includes(e.id) ? keep(e, f) : e; });
	const over = Object.fromEntries(Object.entries(far.over).filter(([k]) => !isLocked(recipe, k) && paramAt(recipe, k))), start = { ...zero, big: recipe.big, layers, fx, master: { ...keep(recipe.master, far.master), peak: recipe.master.peak, fade: recipe.master.fade, most: recipe.master.most }, over };
	return withSeed(shaken(start, next, 1), Math.floor(next() * LIMITS.seed));
}
/** A little different from what it is now: each parameter that may move does so with a chance of one in two, by `amount` % of what the dice may. */
export const mutate = (recipe, amount, seed) => { const next = chance(seedOf(seed, "mutate")); return withSeed(shaken(recipe, next, amount / 100 * 1.4, .5), Math.floor(next() * LIMITS.seed)); };
/** `n` sounds of one family, for steps and hits that come often: another seed and small differences. Named "Footstep 1", "Footstep 2". */
export const variations = (recipe, seed, n = 8) => Array.from({ length: n }, (_, i) => ({ ...mutate(recipe, 16, seedOf(seed, `v${i}`)), name: `${(recipe.name || "Sound").slice(0, LIMITS.name - 3)} ${i + 1}` }));

// --- layers ------------------------------------------------------------------------------------------------------------------------------------------------
const clean = (r) => { const ids = new Set([...r.layers.map((l) => l.id), ...r.fx.map((f) => f.id), "master"]), there = (k) => ids.has(k) || paramAt(r, k) !== null; return { ...r, locks: r.locks.filter(there), over: Object.fromEntries(Object.entries(r.over).filter(([k]) => paramAt(r, k))) }; };
const freeId = (list, letter) => { let n = 1; while (list.some((x) => x.id === `${letter}${n}`)) n++; return `${letter}${n}`; };
/** One more layer with this source, or null when the recipe is full. */
export function addLayer(recipe, src, more = {}) { if (recipe.layers.length >= LIMITS.layers) return null; const id = freeId([...recipe.layers, ...startOf(recipe.kind, recipe.style).layers], "l"), part = { tone: "body", noise: "air", ring: "ring", click: "hit", sub: "sub", grains: "grit", pulses: "grit" }[src]; return { ...recipe, layers: [...recipe.layers, { ...newLayer(id, src, part, { seed: seedOf(recipe.seed, id) % LIMITS.seed }), ...more, id }] }; }
export const copyLayer = (recipe, id) => { const l = recipe.layers.find((x) => x.id === id); return addLayer(recipe, l.src, { ...l, name: `${l.name} 2`.slice(0, LIMITS.name) }); };
export const dropLayer = (recipe, id) => clean({ ...recipe, layers: recipe.layers.filter((l) => l.id !== id) });
/** A layer with other fields (its source, name, part, whether it is on). Locks and remainders that no longer fit go. */
export const setLayer = (recipe, id, change) => clean({ ...recipe, layers: recipe.layers.map((l) => l.id === id ? change(l) : l) });
export function addFx(recipe, fx) { return recipe.fx.length >= LIMITS.fx ? null : { ...recipe, fx: [...recipe.fx, { ...fx, id: freeId([...recipe.fx, ...startOf(recipe.kind, recipe.style).fx], "x") }] }; }
export const setFx = (recipe, id, change) => clean({ ...recipe, fx: recipe.fx.flatMap((f) => { const g = f.id === id ? change(f) : f; return g ? [g] : []; }) });
export { GROUPS, MASTER, SOURCES, KINDS };
