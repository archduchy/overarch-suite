// Edits that go by the picture's own motion (docs/180-whoosh.md): a line that follows a limb, and a sound put on footsteps, landings and swings. Pure; the motion comes from path.mjs, the ways to work from sound-edit.mjs.
import { LIMITS, RATE, endOf, hitOf, newFx, rateOf, soundOf, spanOf } from "../sound.mjs";
import { FX_MOST, fromUnit, toUnit } from "../sound-fx.mjs";
import { addClip, addFile, addTrack, hitAt, kit, placeAtTimes } from "../sound-edit.mjs";
import { valueAt } from "./path.mjs";

const { edit, no, desk, onTarget, names, put, mapOf, changed } = kit, FREQ = ["freq", "Frequency", 20, 20000, 0, "Hz", "log"];
/** What a line can do: the values it goes between at first, how far it may be off when points are left out (a share of an octave for the filter). `filter` is the frequency of a High Cut. */
export const LINES = {
	volume: { text: "Volume", unit: "dB", range: LIMITS.volume, low: -24, high: 0, near: .4 }, pan: { text: "Pan", unit: "", range: LIMITS.pan, low: -70, high: 70, near: 1.5 },
	pitch: { text: "Pitch", unit: "st", range: LIMITS.pitch, low: -5, high: 5, near: .08 }, filter: { text: "Filter", unit: "Hz", range: [20, 20000], low: 400, high: 12000, near: .04 }
};
/** What of the motion it follows. */
export const FOLLOWS = { speed: "Speed", height: "Height", side: "Side" };

/** The fewest points whose straight lines stay within `near` of all of them. */
function fewer(l, near) {
	const keep = new Uint8Array(l.length), todo = [[0, l.length - 1]]; keep[0] = keep[l.length - 1] = 1;
	while (todo.length) { const [a, b] = todo.pop(), [x, v] = l[a], k = (l[b][1] - v) / (l[b][0] - x || 1); let most = near, at = -1; for (let i = a + 1; i < b; i++) { const d = Math.abs(l[i][1] - v - k * (l[i][0] - x)); if (d > most) { most = d; at = i; } } if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); } } return l.filter((_, i) => keep[i]);
}
/** The motion as 0 to 1 at a place: speed by the fastest in the stretch, height from the lowest to the highest in it, side across the picture. */
function share(m, by, from, to) {
	const l = by === "speed" ? m.speed : by === "height" ? m.height : m.side; if (by === "side") return (s) => Math.min(1, Math.max(0, (valueAt(m, l, s) + 1) / 2));
	let a = Infinity, b = -Infinity; for (let s = from; s <= to; s += m.step) { const v = valueAt(m, l, s); a = Math.min(a, v); b = Math.max(b, v); } if (by === "speed") a = 0; return (s) => b - a > 1e-6 ? Math.min(1, Math.max(0, (valueAt(m, l, s) - a) / (b - a))) : 0;
}
/**
 * A line of one clip or of a track that goes as a point moves. key: "volume", "pan", "pitch" (clips) or "filter" (a High Cut, added when there is none); by: speed, height or side; from `low` at the least to `high` at the most;
 * `curve` above 1: only what is fast counts. `m`: the motion; a track is given the stretch the motion covers, or `from` to `to` (samples).
 */
export const lineFromMotion = edit((doc, target, m, { key = "volume", by = "speed", low, high, curve = 1, from, to } = {}) => {
	if (!m) no("What it should follow is not in the picture any more."); if (!Object.hasOwn(LINES, key)) no(`A line that follows a motion is for ${Object.keys(LINES).join(", ")}.`); if (!Object.hasOwn(FOLLOWS, by)) no("It can follow speed, height or side.");
	const L = LINES[key], [a, b] = L.range, lo = low ?? L.low, hi = high ?? L.high; for (const v of [lo, hi]) if (typeof v !== "number" || !(v >= a && v <= b)) no(`${L.text} must be from ${a} to ${b}.`); if (typeof curve !== "number" || !(curve >= .1 && curve <= 10)) no("The curve must be from 0.1 to 10.");
	const k = desk(doc), c = target?.clip === undefined ? null : k.s.clips.find((x) => x.id === [target.clip].flat()[0]) ?? no("That clip is not there any more."); if (key === "pitch" && !c) no("Only clips have a line for pitch."); const first = m.from, last = m.from + (m.n - 1) * m.step;
	const start = c ? c.at : Math.max(0, Math.round(Math.max(first, from ?? first))), end = c ? endOf(c) : Math.round(Math.min(last, to ?? last)); if (!(end > start)) no("There is no motion in that stretch."); const u = share(m, by, start, end), log = key === "filter", A = log ? Math.log2(lo) : lo, B = log ? Math.log2(hi) : hi, off = c ? c.at : 0, l = [];
	const step = Math.max(m.step, Math.ceil((end - start) / 200000)); for (let s = start; ; s = Math.min(end, s + step)) { l.push([Math.round(s - off), A + (B - A) * u(s) ** curve]); if (s >= end) break; } let near = L.near, points = fewer(l, near); while (points.length > LIMITS.points / 4) points = fewer(l, near *= 1.5);
	const round = (v) => Math.min(b, Math.max(a, Number((log ? 2 ** v : v).toFixed(log ? 1 : 2)))) + 0; points = points.map(([t, v]) => [t, round(v), "line"]); let fx; const r = onTarget(k, target, (r) => {
		if (!log) return { lines: { ...r.lines, [key]: points } }; const have = r.fx.find((f) => f.kind === "highcut"); fx = have?.id ?? names(r.fx, "x")(); if (!have && r.fx.length >= FX_MOST) no(`At most ${FX_MOST} effects go after each other.`);
		return { ...have ? {} : { fx: [...r.fx, { ...newFx(fx, "highcut"), freq: fromUnit(FREQ, toUnit(FREQ, hi)) }] }, lines: { ...r.lines, [`${fx}.freq`]: points } };
	}, true); return { ...r, points: points.length, ...fx && { fx } };
});

/**
 * The hit of a sound on each of these moments: footsteps, landings (`contacts`) or swings. `what`: clip ids (copies of them) or { file, track, … } as placeAtTimes takes it. moments: [{ at, speed }].
 * byStrength: how much softer the slower ones are, 0 to 1. Others as in placeAtTimes (vary: { pitch, volume }).
 */
export const placeOnMoments = edit((doc, what, moments, { byStrength = .7, ...o } = {}) => {
	if (!Array.isArray(moments) || !moments.length) no("There is no such moment in this animation."); if (typeof byStrength !== "number" || !(byStrength >= 0 && byStrength <= 1)) no("By strength must be from 0 to 1."); const r = placeAtTimes(doc, what, moments.map((x) => x.at), o); if (r.doc === doc || byStrength === 0) return r;
	const top = Math.max(...moments.map((x) => x.speed)), k = desk(r.doc), mine = new Set(r.ids), list = soundOf(r.doc).clips.filter((c) => mine.has(c.id)).map((c) => {
		const at = hitAt(r.doc, c), m = moments.reduce((a, b) => Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a), less = top > 0 ? Math.max(-18, 20 * Math.log10(Math.max(1e-3, m.speed / top)) * byStrength) : 0; return put(c, { volume: Math.max(LIMITS.volume[0], Number((c.volume + less).toFixed(2))) });
	}); return { ...k.done({ clips: changed(k.s.clips, mapOf(list)) }, r.ids, r.note), track: r.track };
});
/** Where new whooshes go: the track of the ones that are there, when it isn't locked. */
const homeOf = (s) => { const made = new Set(s.files.filter((f) => f.made?.by === "whoosh").map((f) => f.id)), open = new Set(s.tracks.filter((t) => !t.lock).map((t) => t.id)); return s.clips.find((c) => made.has(c.file) && open.has(c.track))?.track ?? null; };
/** A clip of the old whoosh gets the new one: its hit stays where it is on the timeline, ends that were pulled in stay as far from the hit, ends at the edge of the sound stay at the edge. */
function onto(s, c, was, now) {
	const r = rateOf(c), by = now.hits[0][0] - was.hits[0][0], to = c.from + spanOf(c), from = c.from < 1 ? 0 : Math.min(now.frames - r, Math.max(0, c.from + by)), end = to > was.frames - Math.max(1, r) ? now.frames : Math.min(now.frames, Math.max(from + r, to + by)), at = hitOf(s, c);
	const length = Math.floor((end - from) / r + 1e-6); if (length < 1) no("The new whoosh is too short for a clip that uses it."); let n = { ...c, file: now.id, from, length, hit: null }; const late = Math.round(hitOf({ files: [now] }, n) - n.at), shift = late - Math.round(at - c.at);
	n.at = at - late; n.lines = {}; for (const [k, l] of Object.entries(c.lines)) { const m = l.map(([t, ...rest]) => [t + shift, ...rest]).filter(([t]) => Math.abs(t) <= LIMITS.samples); if (m.length) n.lines[k] = m; } n.at = Math.round(n.at);
	if (n.at < 0) { const cut = Math.min(-n.at, n.length - 1); n = { ...n, at: 0, length: n.length - cut, from: n.reverse ? n.from : n.from + cut * r }; for (const k of Object.keys(n.lines)) n.lines[k] = n.lines[k].map(([t, ...rest]) => [t - cut, ...rest]); }
	const fades = n.fadeIn + n.fadeOut; if (fades > n.length) { n.fadeIn = Math.floor(n.fadeIn * n.length / fades); n.fadeOut = n.length - n.fadeIn; } return n;
}
/**
 * A rendered whoosh comes into the document: `record` as hub.made gives it, `hit` the sample in it that belongs on the fastest moment. Known, not searched for: a soft whoosh has no edge that could be found.
 * With `replace` (a file's id) it takes the place of that one, its clips keep the place of their hit; else a clip with its hit at `at`, on the track of the other whooshes, or on a new one. Gives file and clips.
 */
export const putWhoosh = edit((doc, record, { hit, at, replace = null }) => {
	const given = { ...record, hits: [[hit, 1]] };
	if (replace === null) {
		const f = addFile(doc, given); if (!f.file) no(f.note); const home = homeOf(soundOf(doc)), t = home === null ? addTrack(f.doc, { name: "Whooshes" }) : null; if (t && !t.track) no(t.note); const late = Math.max(0, hit - at);
		const c = addClip(t?.doc ?? f.doc, { file: f.file, track: t?.track ?? home, from: late, at: at - hit + late }); if (!c.ids) no(c.note); return { doc: c.doc, ids: c.ids, file: f.file, clips: c.ids };
	}
	const k = desk(doc), was = k.file(replace), mineOf = k.s.clips.filter((c) => c.file === was.id).map((c) => c.id);
	// A swing that only moved sounds exactly as before: the same file, but the recipe says where the swing is now.
	if (was.sha === given.sha) { const now = put(was, { made: given.made }); return { ...k.done({ files: now === was ? k.s.files : k.s.files.map((x) => x === was ? now : x) }), file: was.id, clips: mineOf }; }
	const f = addFile(doc, given); if (!f.file) no(f.note); const got = soundOf(f.doc).files.find((x) => x.id === f.file), twin = k.s.files.find((x) => x.id === got.id) ?? null, now = twin ?? { ...got, id: was.id };
	const mine = k.s.clips.filter((c) => c.file === was.id); if (mine.some((c) => k.locked.has(c.track))) no("A whoosh to change is on a locked track. Unlock it first.");
	const old = was.hits.length ? was : { ...was, hits: [[0, 1]] }, clips = mine.map((c) => onto(k.s, c, old, now)), rows = (l) => l.some((r) => r.file === was.id) ? l.map((r) => r.file === was.id ? { ...r, file: now.id, from: r.from < now.frames ? r.from : 0, hit: null } : r) : l;
	return { ...k.done({ files: twin ? k.s.files.filter((x) => x !== was) : k.s.files.map((x) => x === was ? now : x), clips: changed(k.s.clips, mapOf(clips)), patterns: k.s.patterns.map((p) => { const l = rows(p.rows); return l === p.rows ? p : { ...p, rows: l }; }) }), file: now.id, clips: clips.map((c) => c.id) };
});
/** Moments in a stretch of the timeline (samples). */
export const between = (moments, from = 0, to = LIMITS.samples) => moments.filter((x) => x.at >= from && x.at <= to);
export const inSeconds = (sample) => sample / RATE;
