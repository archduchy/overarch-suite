// The edits for where the sound goes and what moves by itself: modulators, sends, listening to another track, and the three ways to set that up in one go (a return, ducking, a group). Pure, as in sound-edit.mjs: each gives { doc, … , note }, and the document
// as it was with one sentence when it can't be done. `target` is { clip: id or several }, { track: id } or { master: true }.
import { kit } from "../sound-edit.mjs";
import { FX, FX_MOST, MODS, MODS_MOST, TARGETS_MOST, newMod, newFx } from "../sound-fx.mjs";
import { LIMITS, FIELDS } from "../sound.mjs";
const { edit, no, good, whole, clamp, listOf, put, each, freeName, desk, mapOf, onTarget, recordOf, valuesOf, oddModsIn, aims, freeIn, copies, madeTrack, withRecords } = kit;
const has = (names, x) => typeof x === "string" && Object.hasOwn(names, x), isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v), number = (v, a, b, what) => typeof v === "number" && v >= a && v <= b ? v + 0 : no(`${what} must be a number from ${a} to ${b}.`);
const fine = (r) => { const odd = oddModsIn(r); if (odd) no(odd); return r; }, tracksOf = (k, ids) => { const l = [...new Set(listOf(ids))].map((id) => k.track(id)); return l.length ? l : no("Choose a track first."); };

// --- modulators ---
/** What a modulator moves, with this one in it at `amount`, or without it (null). */
function aimed(r, m, key, amount) {
	if (typeof key !== "string") no("Say what the modulator should move."); if (amount === null || amount === undefined) { if (amount === undefined) no("The amount must be a number from -1 to 1."); return { ...m, to: m.to.filter((t) => t[0] !== key) }; } number(amount, -1, 1, "The amount"); if (!aims(r, m, key)) no(key.startsWith(`${m.id}.`) ? "A modulator can't move itself." : key === "pan" ? "The master has no pan." : key === "pitch" ? "Only a clip has a pitch." : `There is no ${key.slice(0, 60)} here that a modulator could move.`);
	const i = m.to.findIndex((t) => t[0] === key); if (i < 0 && m.to.length >= TARGETS_MOST) no(`A modulator moves ${TARGETS_MOST} things at most.`); return { ...m, to: i < 0 ? [...m.to, [key, amount + 0]] : m.to.map((t, j) => j === i ? [key, amount + 0] : t) };
}
/** A modulator: "lfo", "env", "follow", "random" or "knob". Takes its values, `from` when it listens, and `to`: [[what it moves, amount -1 to 1], …]. Also gives { mod }: its id. */
export const addMod = edit((doc, target, kind, { place, to, ...values } = {}) => {
	if (!has(MODS, kind)) no(`The modulator must be ${Object.keys(MODS).join(", ")}.`); if (to !== undefined && !(Array.isArray(to) && to.every(Array.isArray))) no("What it moves must be a list of names and amounts."); const k = desk(doc), v = valuesOf(k, MODS[kind], values); let mod;
	const r = onTarget(k, target, (r) => {
		if (r.mods.length >= MODS_MOST) no(`At most ${MODS_MOST} modulators fit here.`); const id = freeIn(r, "m")(), l = [...r.mods]; mod ??= id; let m = { ...newMod(id, kind), ...v }; for (const [key, amount] of to ?? []) m = aimed(r, m, key, amount ?? no("The amount must be a number from -1 to 1."));
		l.splice(place === undefined || place === null ? l.length : whole(place, 0, l.length, "The place"), 0, m); fine({ ...r, mods: l }); return { mods: l };
	});
	return { ...r, mod };
});
/** Changes the modulators with these ids; of several clips those without them stay as they are. */
const withMods = (doc, target, ids, fn) => withRecords(doc, "mods", target, ids, fn);
export const setMod = edit((doc, target, mod, values) => withMods(doc, target, mod, (l, [m], r, k) => { if (!isObj(values)) no("There is nothing to set."); return l.map((x) => x === m ? { ...m, ...valuesOf(k, MODS[m.kind], values) } : x); }));
export const moveMod = edit((doc, target, mod, place) => withMods(doc, target, mod, (l, [m]) => { const n = l.filter((x) => x !== m); n.splice(whole(place, 0, n.length, "The place"), 0, m); return n; }));
/** Its lines go with it, and what other modulators did to it. */
export const removeMod = edit((doc, target, mods) => withMods(doc, target, mods, (l, gone) => l.filter((x) => !gone.includes(x))));
/** What a modulator moves, and how far: `key` is a parameter such as "x1.freq" or "m2.rate", "volume", "pan", or the "pitch" of a clip; an amount of 1 is all of its slider, for those three 24 dB, 100 and 24 half tones; null takes it off. */
export const setTarget = edit((doc, target, mod, key, amount) => withMods(doc, target, mod, (l, [m], r) => fine({ ...r, mods: l.map((x) => x === m ? aimed(r, m, key, amount) : x) }).mods));

// --- who listens to what ---
/** An effect or a modulator goes by the sound of this track or bus; null: by its own. */
export const setListen = edit((doc, target, id, track) => {
	const k = desk(doc), r = recordOf(k, target), field = r.fx.some((x) => x.id === id) ? "fx" : r.mods.some((x) => x.id === id) ? "mods" : no("That effect or modulator is not there any more."), kinds = field === "fx" ? FX : MODS, from = track === null ? null : k.track(track).id;
	return withRecords(doc, field, target, id, (l, [x]) => kinds[x.kind].listens ? l.map((y) => y === x ? { ...x, from } : y) : no(`${kinds[x.kind].name} can't listen to another track.`));
});

// --- sends ---
const FIRST = -12; // dB: a new send is heard, but below the sound itself
function sent(t, { id: to, kind }, volume, before) {
	if (kind !== "bus") no("A track can only send to a bus."); const i = t.sends.findIndex((x) => x.to === to), was = t.sends[i]; if (volume !== undefined) number(volume, ...LIMITS.volume, "Volume"); if (before !== undefined && typeof before !== "boolean") no("Before must be true or false.");
	const n = { to, volume: volume ?? was?.volume ?? FIRST, before: before ?? was?.before ?? false }, sends = good(FIELDS.track, "sends", was ? t.sends.map((x, j) => j === i ? n : x) : t.sends.length < 16 ? [...t.sends, n] : no("A track sends to 16 buses at most.")); return put(t, { sends });
}
/** These tracks send to a bus, as loud as `volume` (dB); `before`: before their own volume and pan. A send that is there already is changed. */
export const setSend = edit((doc, tracks, { to, volume, before } = {}) => { const k = desk(doc), l = new Set(tracksOf(k, tracks)), bus = k.track(to); return k.done({ tracks: each(k.s.tracks, (t) => l.has(t) ? sent(t, bus, volume ?? undefined, before ?? undefined) : t) }); });
export const removeSend = edit((doc, tracks, bus) => { const k = desk(doc), l = new Set(tracksOf(k, tracks)); if (![...l].some((t) => t.sends.some((x) => x.to === bus))) no("That send is not there any more."); return k.done({ tracks: each(k.s.tracks, (t) => l.has(t) && t.sends.some((x) => x.to === bus) ? { ...t, sends: t.sends.filter((x) => x.to !== bus) } : t) }); });

// --- in one go ---
const titled = (tracks, name, first) => { if (name !== undefined && name !== null) return good(FIELDS.track, "name", typeof name === "string" && !name.trim() ? no("A track needs a name.") : name); return tracks.some((t) => t.name === first) ? freeName(tracks, first) : first; };
/** A bus with one effect, all of it wet, that these tracks send to: one room for many sounds. `values` are those of the effect. Also gives { track, fx }. */
export const addReturn = edit((doc, { kind = "reverb", name, tracks, volume = FIRST, before = false, place, values } = {}) => {
	if (!has(FX, kind)) no(`The effect must be ${Object.keys(FX).join(", ")}.`); const k = desk(doc), from = new Set(listOf(tracks).map((id) => k.track(id))), all = [...k.s.tracks], first = newFx("x1", kind), fx = { ...first, ..."mix" in first && { mix: 100 }, ...valuesOf(k, FX[kind], values) }, bus = { ...madeTrack(k, all, "bus", titled(all, name, `${FX[kind].name} Return`)), fx: [fx] };
	const made = all.map((t) => from.has(t) ? sent(t, bus, volume, before) : t); made.splice(place === undefined || place === null ? made.length : whole(place, 0, made.length, "The place"), 0, bus); return k.done({ tracks: made }, undefined, undefined, { track: bus.id, fx: fx.id });
});
const DUCK = { ratio: 4, attack: 5, release: 250, knee: 6, gain: 0, mix: 100 }, LOUD = -12; // dB: how loud a sound usually is where it is loud
/**
 * A track or bus (or several) gets quieter while `by` is heard: a compressor that listens to it, at the end of its effects. `amount`: about how many dB, for a sound that is as loud as most; the values of a compressor may be given too. One that
 * listens to the same track already is changed instead. Also gives { fx }.
 */
export const duck = edit((doc, { target, by, amount, ...values } = {}) => {
	const k = desk(doc), list = tracksOf(k, target), from = k.track(by).id, n = { ...valuesOf(k, FX.comp, values) }; if (amount !== undefined && amount !== null) number(amount, 1, 36, "The amount"); if (list.some((t) => t.id === from)) no("A track can't make way for itself."); let fx;
	const ids = new Set(list), tracks = each(k.s.tracks, (t) => {
		if (!ids.has(t)) return t; const was = t.fx.find((x) => x.kind === "comp" && x.from === from), id = was?.id ?? freeIn(t, "x")(), ratio = n.ratio ?? was?.ratio ?? DUCK.ratio, less = (amount ?? 12) / (1 - 1 / Math.max(1.05, ratio)), threshold = was && (amount ?? null) === null ? was.threshold : clamp(Math.round(LOUD - less), FX.comp.params.find((p) => p[0] === "threshold").slice(2, 4));
		fx ??= id; const x = { ...(was ?? { ...newFx(id, "comp"), ...DUCK, from }), threshold, on: true, ...n, from }; if (!was && t.fx.length >= FX_MOST) no(`At most ${FX_MOST} effects go after each other.`); return put(t, { fx: was ? t.fx.map((y) => y === was ? x : y) : [...t.fx, x] });
	});
	return k.done({ tracks }, undefined, undefined, { fx });
});
/** A new bus these tracks go to, above the first of them. It goes where they all went, or to the master when they went different ways; one that gets to the bus through another of them stays as it is. Also gives { track }. */
export const groupTracks = edit((doc, tracks, { name } = {}) => {
	const k = desk(doc), list = tracksOf(k, tracks), chosen = new Set(list.map((t) => t.id)), by = mapOf(k.s.tracks), way = (t) => { const l = []; for (let x = by.get(t.out); x; x = by.get(x.out)) l.push(x.id); return l; }, own = list.filter((t) => !way(t).some((id) => chosen.has(id)));
	const out = way(own[0]).find((id) => own.every((t) => way(t).includes(id))) ?? null, bus = { ...madeTrack(k, k.s.tracks, "bus", titled(k.s.tracks, name, "Group")), out }, l = k.s.tracks.map((t) => own.includes(t) ? { ...t, out: bus.id } : t); l.splice(k.s.tracks.findIndex((t) => chosen.has(t.id)), 0, bus); return k.done({ tracks: l }, undefined, undefined, { track: bus.id });
});
/** The same track again below it, with its effects, lines, modulators and sends; with `clips` (on unless false) also what lies on it. The new one is never locked. Also gives { track }. */
export const duplicateTrack = edit((doc, track, { clips: too = true } = {}) => {
	const k = desk(doc), t = k.track(track), n = { ...t, id: madeTrack(k, k.s.tracks, t.kind).id, name: freeName(k.s.tracks, t.name || t.id), lock: false }, tracks = [...k.s.tracks]; tracks.splice(tracks.indexOf(t) + 1, 0, n);
	const made = too ? copies(k, k.s.clips.filter((c) => c.track === t.id)).map((c) => ({ ...c, track: n.id })) : []; return k.done({ tracks, clips: made.length ? [...k.s.clips, ...made] : k.s.clips }, made.map((c) => c.id), undefined, { track: n.id });
});
