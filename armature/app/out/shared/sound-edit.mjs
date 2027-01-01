// Every edit of the Sound tab, for the window and for Claude (docs/130-edits.md has them one by one). Pure: a document in, { doc, ids, note, … } out, the very same document when nothing changed.
// Places and lengths are whole samples (sound.mjs). A cut leaves what is heard as it was, to the bit; a clip on a locked track is never changed; what can't be done is said in one sentence.
import { BAKED, RATE, SILENT, LIMITS, SHAPES, FIELDS, FX, newFx, soundOf, withSound, parse, out as written, make, record, checked, frameSample, frameOf, rateOf, spanOf, endOf, placeAt, whenAt, voicesOf, varied, longOf, fadeAt, lineAt, dbOf } from "./sound.mjs";
import { FX_MOST, MODS, MODS_MOST, paramOf, paramLineAt, bendOf, oddMods } from "./sound-fx.mjs";
import { withSources } from "./sound-more/sources.mjs";

// --- refusing, and the shape of an answer ---
class No extends Error {}
const no = (text) => { throw new No(text); };
/** Whether a list of names has this one; anything but text is none. */
const known = (names, x) => typeof x === "string" && Object.hasOwn(names, x);
/** An edit that says no gives the document back as it was, with the sentence. Any other error is a fault and goes on. */
const edit = (fn) => (doc, ...rest) => { for (let i = fn.length - 1; i < rest.length; i++) rest[i] ??= undefined; /* null for what may be left out is as left out */ try { return fn(doc, ...rest); } catch (e) { if (e instanceof No) return { doc, ids: undefined, note: e.message }; throw e; } };
const sentence = (t) => { const x = t.replace(/^\./, ""); return `${x[0].toUpperCase()}${x.slice(1)}.`; };
/** One value of a record, checked by its field. */
const good = (fields, key, v) => checked(fields, key, v, "", (t) => no(sentence(t)));
const whole = (v, a, b, what) => { if (typeof v !== "number" || Number.isNaN(v)) no(`${what} must be a number.`); return Math.min(b, Math.max(a, Math.round(v))) + 0; };
const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v)) + 0, isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v), listOf = (v) => Array.isArray(v) ? v : v instanceof Set ? [...v] : v === undefined || v === null ? [] : [v];
function same(a, b) {
	if (a === b) return true; if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
	if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => same(x, b[i])); const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((x) => Object.hasOwn(b, x) && same(a[x], b[x]));
}
/** The record with these fields, itself when they are what it has. */
const put = (r, fields) => { for (const k in fields) if (!same(r[k], fields[k])) return { ...r, ...fields }; return r; };
const each = (list, fn) => { let other = false; const l = list.map((x, i) => { const y = fn(x, i); if (y !== x) other = true; return y; }); return other ? l : list; };
const LOCKED = "Clips on locked tracks stayed as they are.", both = (...notes) => { const l = [...new Set(notes.filter(Boolean))]; return l.length ? l.join(" ") : undefined; };
/** Free ids, one after the other: past the highest number there is. */
function names(list, letter, field = "id") {
	let n = 0; const odd = new Set(); for (const r of list) { const v = r[field]; if (typeof v !== "string" || v[0] !== letter) continue; const m = /^[a-z]+(\d{1,9})$/.exec(v); if (m) n = Math.max(n, Number(m[1])); else odd.add(v); }
	return () => { let id; do id = `${letter}${++n}`; while (odd.has(id)); return id; };
}
const freeName = (list, first) => { const had = new Set(list.map((r) => r.name)), base = first.replace(/ \d{1,6}$/, "").slice(0, 190); let n = 2; while (had.has(`${base} ${n}`)) n++; return `${base} ${n}`; };
const tooMany = () => no(`A document holds ${LIMITS.clips} clips at most.`), late = () => no("That would go past the longest a document can be, two hours.");

/** What an edit works with: the sound of the document and quick ways to its records. */
function desk(doc) {
	const s = soundOf(doc), files = new Map(s.files.map((f) => [f.id, f])), patterns = new Map(s.patterns.map((p) => [p.id, p])), locked = new Set(s.tracks.filter((t) => t.lock).map((t) => t.id));
	const k = {
		doc, s, fps: doc.comp.fps, files, patterns, locked, clip: names(s.clips, "c"),
		file: (id) => files.get(id) ?? no("That sound is not there any more."), pattern: (id) => patterns.get(id) ?? no("That pattern is not there any more."), track: (id) => s.tracks.find((t) => t.id === id) ?? no("That track is not there any more."),
		/** A track clips may go on. */
		lane: (id) => { const t = k.track(id); if (t.kind !== "sound") no(`The track ${t.name || t.id} is a bus: clips lie on sound tracks.`); if (t.lock) no(`The track ${t.name || t.id} is locked.`); return t; },
		done(what, ids, note, more) {
			if ((what.clips?.length ?? 0) > Math.max(LIMITS.clips, s.clips.length)) tooMany(); for (const [x, name] of [["tracks", "tracks"], ["patterns", "patterns"], ["files", "sounds"]]) if ((what[x]?.length ?? 0) > LIMITS[x]) no(`A document holds ${LIMITS[x]} ${name} at most.`);
			if ((what.tracks ?? s.tracks) !== s.tracks || (what.clips ?? s.clips) !== s.clips) noCircle(what.tracks ?? s.tracks, what.clips ?? s.clips);
			return { doc: withSound(doc, Object.keys(what).every((x) => what[x] === s[x]) ? s : { ...s, ...what }), ids, note, ...more };
		}
	};
	return k;
}
/** No sound may go round: by the way out of a track, a send, or something that listens (the clips of a track count as the track). Asked after every edit that changed tracks or clips, for a clip that listens may be moved to what it listens to. */
function noCircle(tracks, clips) {
	const to = new Map(tracks.map((t) => [t.id, new Set()])), feed = (from, into) => { to.get(from)?.add(into); }, ears = (r, into) => { for (const l of [r.fx, r.mods]) for (const x of l) if (x.from) feed(x.from, into); };
	for (const t of tracks) { if (t.out !== null) feed(t.id, t.out); for (const x of t.sends) feed(t.id, x.to); ears(t, t.id); }
	for (const c of clips) if (c.fx.length || c.mods.length) ears(c, c.track);
	const left = new Map(tracks.map((t) => [t.id, 0])); for (const l of to.values()) for (const x of l) left.set(x, left.get(x) + 1);
	const free = tracks.filter((t) => left.get(t.id) === 0).map((t) => t.id); let n = 0;
	while (free.length) { n++; for (const x of to.get(free.pop())) { const m = left.get(x) - 1; left.set(x, m); if (m === 0) free.push(x); } }
	if (n < tracks.length) no("The sound would go round in a circle that way.");
}
/** For the edits of sound-more/: the same ways to work as in here. */
export const kit = { rowsOf: (l) => rowsOf(l), valuesOf, oddModsIn, aims, freeIn, copies, madeTrack: (...a) => madeTrack(...a), withRecords, edit, no, good, whole, clamp, listOf, put, each, both, names, freeName, desk, mapOf: (l) => mapOf(l), changed: (a, b) => changed(a, b), chosen: (...a) => chosen(...a), onTarget: (...a) => onTarget(...a), recordOf: (...a) => recordOf(...a) };
/** The clips an edit is about: the given ones first (the first one leads), then those of their groups and links; without those on locked tracks. */
function chosen(k, ids, alone, { locked = false } = {}) {
	const given = new Set(listOf(ids)), by = new Map(); for (const c of k.s.clips) if (given.has(c.id)) by.set(c.id, c); const first = [...given].map((id) => by.get(id)).filter(Boolean); if (!first.length) no(given.size ? "That clip is not there any more." : "Choose a clip first.");
	const all = new Set(first);
	if (alone !== true && first.some((c) => c.group !== null || c.link !== null)) {
		const groups = new Map(), links = new Map(), into = (m, id, c) => { if (id !== null) { const l = m.get(id); if (l) l.push(c); else m.set(id, [c]); } }; for (const c of k.s.clips) { into(groups, c.group, c); into(links, c.link, c); }
		for (const c of all) { for (const x of groups.get(c.group) ?? []) all.add(x); for (const x of links.get(c.link) ?? []) all.add(x); groups.delete(c.group); links.delete(c.link); }
	}
	const list = locked ? [...all] : [...all].filter((c) => !k.locked.has(c.track)), lead = first.find((c) => locked || !k.locked.has(c.track)) ?? no(first.length > 1 ? "Those clips are on locked tracks, so they stay as they are." : "That clip is on a locked track, so it stays as it is.");
	if (list[0] !== lead) { list.splice(list.indexOf(lead), 1); list.unshift(lead); } return { list, lead, note: list.length < all.size ? LOCKED : undefined };
}
const idsOf = (list) => list.map((c) => c.id), mapOf = (list) => new Map(list.map((c) => [c.id, c]));
/** The list with other records: a map from an id to a record, to several (in its place), or to null (gone). */
function changed(clips, to) {
	if (to.size === 0) return clips; let other = false; const l = []; for (const c of clips) { const n = to.get(c.id); if (n === undefined || n === c || n !== null && !Array.isArray(n) && put(c, n) === c) { l.push(c); continue; } other = true; if (Array.isArray(n)) for (const x of n) l.push(x); else if (n !== null) l.push(n); } return other ? l : clips;
}

// --- where the hit is, quickly for thousands of clips: the same as hitIn and hitOf in sound.mjs ---
const strongest = new WeakMap();
function hitPlace(file, from, to, set) {
	if (set !== null && set >= from && set <= to) return set; const hits = file.hits; if (hits.length === 0) return from; let had = strongest.get(file); if (!had || had.size > 20000) strongest.set(file, had = new Map());
	const key = `${from} ${to}`; let p = had.get(key); if (p !== undefined) return p;
	let a = 0, b = hits.length; while (a < b) { const m = a + b >> 1; if (hits[m][0] >= from - 1) b = m; else a = m + 1; } let best = null; for (; a < hits.length && hits[a][0] <= to; a++) if (best === null || hits[a][1] > best[1]) best = hits[a];
	p = best ? Math.max(from, best[0]) : from; had.set(key, p); return p;
}
/** How long after its start the hit of a clip is heard (samples, not always whole). */
function hitIn(k, c) { if (c.file === null) return 0; const to = c.from + covers(c), p = hitPlace(k.files.get(c.file), c.from, to, c.hit), { when } = pace(c); return c.reverse ? when(to - p) : p === c.from ? 0 : when(p - c.from); }

// --- one clip: its stretch, its ends, its pieces ---
/** Whether a pitch line or a modulator changes its speed on the way, as on a tape, also with keepPitch. Then how much of the sound goes by in a time comes from sound.mjs (spanOf, placeAt, whenAt); else it is one rate all along. */
const bent = (c) => c.file !== null && (c.mods.length > 0 || c.lines.pitch?.length > 0) && bendOf(c) !== null;
/** How many frames of its sound a clip covers. */
const covers = (c) => bent(c) ? spanOf(c) : c.length * rateOf(c);
/** How much of its sound has gone by `n` samples after its start, when that much has, and how much is still to come after `n`; also before its start and behind its end. In which direction it is played makes no difference. */
function pace(c) {
	const r = rateOf(c); if (!bent(c)) return { gone: (n) => n * r, when: (q) => q / r, rest: (n) => (c.length - n) * r };
	const x = { ...c, reverse: false, from: 0 }, gone = (n) => placeAt(x, n); return { gone, when: (q) => whenAt(x, q), rest: (n) => gone(c.length) - gone(n) };
}
/** The lines and modulators of a clip with its effects and modulators named by their place in the lists, for a copy may have them under other names. */
function named(c) { const by = new Map([...c.fx.map((f, i) => [f.id, `x${i}`]), ...c.mods.map((m, i) => [m.id, `m${i}`])]), key = (k) => { const [id, p] = k.split("."); return p === undefined ? k : `${by.get(id)}.${p}`; }, bare = ({ id, ...x }) => x; return { fx: c.fx.map(bare), mods: c.mods.map((m) => ({ ...bare(m), to: m.to.map(([k, v]) => [key(k), v]) })), lines: Object.fromEntries(Object.entries(c.lines).filter(([, l]) => l.length).map(([k, l]) => [key(k), l])) }; }
const ALIKE = ["file", "pattern", "speed", "pitch", "keepPitch", "reverse", "side", "volume", "pan", "vary"];
/** Whether b is the piece behind a of a clip that was cut, and nothing was changed since. `gone`, `off`: how much of the sound has gone by since the first piece began, and where a begins there. The engine plays such pieces as the one they were (`goesOn` and `untouched` there): both must say the same. */
function unchanged(a, b, gone, off) {
	if (endOf(a) !== b.at || a.fadeOut || b.fadeIn || a.vary?.pitch || a.mods.length !== b.mods.length || a.fx.length !== b.fx.length || ALIKE.some((x) => !same(a[x], b[x]))) return false; const n = off + a.length;
	if (Math.abs(a.file === null ? a.from + a.length - b.from : a.reverse ? b.from + gone(n + b.length) - gone(n) - a.from : a.from + gone(n) - gone(off) - b.from) >= .01) return false; const x = named(a), y = named(b); return same(x.mods, y.mods) && same(x.fx, y.fx) && same(shifted(x.lines, -a.length), y.lines);
}
/** Of clips with modulators, those that are one clip cut up: a map from each to its row, { list, first, gone }, and where it begins there. A modulator counts from the start of the first piece. What is mute isn't played, so it is a row only with what is mute, too. */
function rowsOf(clips) {
	const out = new Map(); for (const mute of [false, true]) for (const lane of byTrack(clips.filter((c) => c.mods.length > 0 && c.mute === mute)).values()) {
		const ends = new Map(); for (const c of lane.slice().sort((a, b) => a.at - b.at)) {
			const before = ends.get(c.at)?.find(({ row, off }) => unchanged(row.list.at(-1), c, row.gone, off)), row = before?.row ?? { list: [], gone: pace(c).gone }, here = { row, off: before ? before.off + row.list.at(-1).length : 0 }; row.list.push(c); out.set(c, here);
			if (before) ends.get(c.at).splice(ends.get(c.at).indexOf(before), 1); const e = endOf(c), l = ends.get(e); if (l) l.push(here); else ends.set(e, [here]);
		}
	}
	return out;
}
/** As `pace`, for a clip as it lies in the document: a piece of a clip that was cut goes on with its modulators where the piece before it stopped. */
function paced(k, c) {
	k.rows ??= rowsOf(k.s.clips); const { row, off } = k.rows.get(c) ?? { off: 0 }; if (off === 0) return pace(c); const { gone, when } = pace(row.list[0]), z = gone(off);
	return { gone: (n) => gone(off + n) - z, when: (q) => when(q + z) - off, rest: (n) => gone(off + c.length) - gone(off + n) };
}
/** How many samples of a sound there are from a place on, at this rate: never past its end. */
const fits = (frames, from, r) => Math.min(LIMITS.samples, Math.floor((frames - from) / r + 1e-6));
/** How long this clip can be from its `from` on. */
const longest = (c, frames) => bent(c) ? Math.min(LIMITS.samples, Math.floor(pace(c).when(frames - c.from) + 1e-6)) : fits(frames, c.from, rateOf(c));
/** How far its start can go to the left and its end to the right, by what the sound still has there. A pattern goes on for ever. */
function room(k, c) { if (c.file === null) return [LIMITS.samples, LIMITS.samples]; const r = rateOf(c);
	if (bent(c)) { const { gone, when } = paced(k, c), { frames } = k.files.get(c.file), top = c.from + gone(c.length), before = c.reverse ? frames - top : c.from, behind = c.reverse ? top : frames - c.from; return [Math.max(0, Math.floor(1e-6 - when(-Math.max(0, before)))), Math.max(0, Math.floor(when(behind) + 1e-6) - c.length)]; }
	const a = Math.floor(c.from / r + 1e-6), b = Math.max(0, fits(k.files.get(c.file).frames, c.from + c.length * r, r)); return c.reverse ? [b, a] : [a, b]; }
const shifted = (lines, by) => { if (by === 0) return lines; const o = {}; for (const key in lines) { const l = lines[key].map((p) => [p[0] + by, p[1], p[2]]).filter((p) => Math.abs(p[0]) <= LIMITS.samples); if (l.length) o[key] = l; } return o; };
/** Fades that no longer fit are both made shorter. */
const eased = (c) => { const n = c.fadeIn + c.fadeOut; if (n <= c.length) return c; const fadeIn = Math.floor(c.fadeIn * c.length / n); return { ...c, fadeIn, fadeOut: Math.min(c.fadeOut, c.length - fadeIn) }; };
/** A place in a pattern: before its start and far behind it, it is the same as in an earlier or later round. */
function turned(k, c, from) { const long = longOf(k.patterns.get(c.pattern), k.fps); return from < 0 ? Math.max(0, from + Math.ceil(-from / long) * long) : from > LIMITS.frames / 2 ? Math.max(0, from - Math.floor(from / long) * long) : from; }
/** The same clip from `a` to `b` samples after its start (also before it and past its end, within its room): the sound stays where it is on the timeline. */
function part(k, c, a, b) {
	if (a === 0 && b === c.length) return c; const from = c.file === null ? turned(k, c, c.from + a) : Math.max(0, c.reverse ? c.from + paced(k, c).rest(b) : c.from + paced(k, c).gone(a));
	return eased({ ...c, at: c.at + a, from, length: b - a, lines: shifted(c.lines, -a) });
}
/** Pitch and speed within what they may be: what the pitch can't take on goes into the speed. */
function tuned(speed, pitch, keepPitch) { const p = clamp(pitch, LIMITS.pitch); return { speed: keepPitch || p === pitch ? speed : clamp(speed * 2 ** ((pitch - p) / 12), LIMITS.speed), pitch: p }; }
/**
 * A clip whose pitch line or pitch was changed: the lines stay where they are on the timeline, and so does the hit, `h` samples after its start at the place `p` of the sound; its start and its end come to where the stretch from `lo` to `hi`
 * begins and ends now. null when nothing would be left.
 */
function laid(k, c, h, p, lo, hi) {
	const { frames } = k.files.get(c.file), before = c.reverse ? hi - p : p - lo, behind = c.reverse ? p - lo : hi - p; let at = 0, x, a, b, from;
	for (let i = 0; i < 30; i++) { // a modulator counts from the start of the clip: with another start it pulls at the pitch elsewhere, until the start stays where it is. Without one the first time is right.
		x = { ...c, at: c.at + at, lines: shifted(c.lines, -at) }; const { gone, when } = pace(x), z = gone(h - at), least = Math.ceil(when(z - (c.reverse ? frames - p : p)) - 1e-6), most = Math.floor(when(z + (c.reverse ? p : frames - p)) + 1e-6);
		a = Math.max(Math.round(when(z - before)), least, -x.at); b = Math.min(Math.round(when(z + behind)), most, a + LIMITS.samples); if (!(b - a >= 1) || x.at + a > LIMITS.samples) return null; from = Math.max(0, c.reverse ? p - (gone(b) - z) : p - (z - gone(a))); if (a === 0 || !c.mods.length) break; at += a;
	}
	return eased({ ...x, at: x.at + a, from, length: b - a, lines: shifted(x.lines, -a) });
}
/** Where in its sound the hit of a clip is. */
const placeOfHit = (k, c) => hitPlace(k.files.get(c.file), c.from, c.from + covers(c), c.hit);
/** The clip with these lines. Another pitch line changes how fast it runs: the same stretch of its sound is heard and its hit stays at its time, so its start and end may move. */
function relined(k, c, lines) {
	if (c.file === null || same(c.lines.pitch, lines.pitch)) return put(c, { lines });
	return laid(k, { ...c, lines }, hitIn(k, c), placeOfHit(k, c), c.from, c.from + covers(c)) ?? no("At that pitch nothing would be left of the sound.");
}
/** What vary does to a clip written into its own pitch, volume, place and length, as its voice is played: only so can it be cut without a change. */
function steady(k, c) {
	if (c.vary === null || c.file === null) return c; const by = varied(c.vary); if (by.pitch === 0 && by.volume === 0) return c; const file = k.files.get(c.file), n = { ...c, vary: null, volume: clamp(c.volume + by.volume, LIMITS.volume), ...tuned(c.speed, c.pitch + by.pitch, c.keepPitch) }, r = rateOf(n);
	if (r === rateOf(c)) return n;
	if (bent(c)) { // its line stays on the timeline while the sound runs faster or slower round the hit
		let x = laid(k, n, hitIn(k, c), placeOfHit(k, c), c.from, c.from + covers(c)); if (x === null) return { ...c, vary: null };
		if (c.fadeIn > 0 && x.at < c.at && endOf(x) > c.at) x = part(k, x, c.at - x.at, x.length); if (c.fadeOut > 0 && endOf(x) > endOf(c) && x.at < endOf(c)) x = part(k, x, 0, endOf(c) - x.at);
		return eased({ ...x, fadeIn: c.fadeIn && Math.max(0, c.at + c.fadeIn - x.at), fadeOut: c.fadeOut && Math.max(0, endOf(x) - endOf(c) + c.fadeOut) });
	}
	const [v] = voicesOf({ files: [file], patterns: [] }, c, k.fps), start = v.hit - (v.hit - v.start) * v.rate / r, end = start + (v.to - v.from) / r; // the same as the voice, unless a limit was in the way
	const at = Math.max(0, Math.ceil(start - 1e-6), c.fadeIn > 0 ? c.at : 0); if (at > LIMITS.samples) return { ...c, vary: null }; const over = Math.max(0, at - start) * r, want = Math.max(1, Math.ceil((c.fadeOut > 0 ? Math.min(end, endOf(c)) : end) - at - 1e-6));
	const top = v.to - over, length = Math.max(1, Math.min(want, c.reverse ? Math.floor(top / r + 1e-6) : fits(file.frames, v.from + over, r))), from = Math.max(0, c.reverse ? top - length * r : v.from + over);
	return eased({ ...n, at, from, length, fadeIn: c.fadeIn && Math.max(0, c.at + c.fadeIn - at), fadeOut: c.fadeOut && Math.max(0, at + length - endOf(c) + c.fadeOut), lines: shifted(c.lines, c.at - at) });
}
/** The points of a line that count between a and b, counted from a: those inside and one to each side, so every value between is the same to the bit. At an outer end all are kept. For lines too long to be kept whole in every piece. */
function between(points, a, b, first, last) {
	let i = 0, j = points.length; if (!first) { let x = 0, y = points.length; while (x < y) { const m = x + y >> 1; if (points[m][0] <= a) x = m + 1; else y = m; } i = Math.max(0, x - 1); }
	if (!last) { let x = i, y = points.length; while (x < y) { const m = x + y >> 1; if (points[m][0] >= b) y = m; else x = m + 1; } j = Math.min(points.length, x + 1); } return a === 0 && i === 0 && j === points.length ? points : points.slice(i, j).map((p) => [p[0] - a, p[1], p[2]]);
}
/** A fade written into the volume line as points, for a cut in the middle of it. Close enough that no ear tells it from the fade. */
function drawn(c, end) {
	const n = end ? c.fadeOut : c.fadeIn, curve = end ? c.fadeOutCurve : c.fadeInCurve, old = c.lines.volume ?? [], a = end ? c.length - n : 0, b = a + n, at = new Set([a, b]), v = (t) => lineAt(old, t) ?? 0;
	if (n <= 256) for (let i = 1; i < n; i++) at.add(a + i); else {
		for (let i = 1; i < 128; i++) at.add(a + Math.round(n * i / 128)); // evenly, and near silence at even steps of loudness, for there a fade is steepest
		for (let db = SILENT, u = 0; db < 0; db += .75) { const g = 10 ** (db / 20); let y = 1; for (let i = 0; i < 40; i++) { const m = (u + y) / 2; if (fadeAt(curve, m) < g) u = m; else y = m; } at.add(end ? Math.round(b - n * u) : Math.round(n * u)); }
	}
	old.forEach((p, i) => { if (p[0] > a && p[0] < b) at.add(p[0]); if (i && old[i - 1][2] === "hold" && p[0] - 1 > a && p[0] <= b) at.add(p[0] - 1); }); // a jump stays a jump
	const points = new Map(old.filter((p) => end ? p[0] < a : p[0] > b).map((p) => [p[0], p])); for (const t of at) { const g = fadeAt(curve, (end ? b - t : t - a) / n); points.set(t, [t, g === 0 ? SILENT : clamp(v(t) + dbOf(g), LIMITS.volume), "line"]); }
	const i = old.findLastIndex((p) => end ? p[0] < a : p[0] <= b), p = old[i], q = old[i + 1]; // the piece of the old line that the fade's inner end lies in goes on as it was
	if (p && q) { const bent = p[2] === "smooth" && p[0] !== b; if (!end) points.get(b)[2] = bent ? "line" : p[2]; if (bent) { const [x, y] = end ? [p[0], a] : [b, q[0]]; if (end) points.set(x, [x, p[1], "line"]); for (let j = 1; j < 128; j++) { const t = Math.round(x + (y - x) * j / 128) + 0; if (t > x && t < y) points.set(t, [t, v(t), "line"]); } } }
	return { ...c, [end ? "fadeOut" : "fadeIn"]: 0, lines: { ...c.lines, volume: [...points.values()].sort((x, y) => x[0] - y[0]) } };
}
/** How many points the lines of a clip with modulators may come to in all its pieces. */
const POINTS = 1e6;
/** The clips, ready to be cut at places of the timeline (`places(c)`: those in this clip). Where one piece of a clip with modulators is changed by the cut, for it lies in a fade or its vary is written out, all the others are in the same way: else its modulators would begin anew there. */
function ready(k, clips, places) {
	const to = new Map(), rows = rowsOf(clips); k.rows = rows; for (const row of new Set([...rows.values()].map((x) => x.row))) {
		const { list } = row; if (list.length < 2) continue; const first = list[0], last = list.at(-1), end = endOf(last), cuts = list.flatMap((c) => places(c).filter((p) => p > c.at && p < endOf(c))); if (!cuts.length) continue;
		const one = { ...first, length: end - first.at, fadeOut: last.fadeOut, fadeOutCurve: last.fadeOutCurve }; let x = steady(k, one); if (cuts.some((p) => p - x.at < x.fadeIn)) x = drawn(x, false); if (cuts.some((p) => end - p < x.fadeOut)) x = drawn(x, true); if (x === one) continue;
		for (const c of list) to.set(c.id, { ...c, volume: x.volume, vary: x.vary, fadeIn: c === first ? x.fadeIn : 0, fadeOut: c === last ? x.fadeOut : 0, lines: x.lines.volume ? { ...c.lines, ...shifted({ volume: x.lines.volume }, first.at - c.at) } : c.lines });
	}
	if (to.size) { clips = changed(clips, to); k.rows = rowsOf(clips); } return clips;
}
/** Pieces of a clip that has no vary any more: ranges [[from, to], …] in samples after its start. Each goes on with the same place of the sound; fades stay at the outer ends. The first piece keeps the id. */
function pieces(k, c, ranges) {
	let x = c; const cuts = ranges.flat().filter((n) => n > 0 && n < c.length); if (cuts.some((n) => n < c.fadeIn)) x = drawn(x, false); if (cuts.some((n) => n > c.length - c.fadeOut)) x = drawn(x, true); const { gone, rest } = paced(k, c), many = Math.max(0, ...Object.values(c.lines).map((l) => l.length)) * ranges.length; if (c.mods.length && many > POINTS) no("The lines of this clip have too many points for so many pieces: cut it in fewer places.");
	return ranges.map(([a, b], i) => {
		const first = a === 0, last = b === x.length, lines = {}; for (const key in x.lines) { const l = x.lines[key]; if (!c.mods.length && l.length * ranges.length > LIMITS.points) lines[key] = between(l, a, b, first, last); else Object.assign(lines, shifted({ [key]: l }, -a)); } // whole: a piece pulled longer later has its line there too; and only with the same lines do pieces go on with their modulators
		return { ...x, id: i ? k.clip() : x.id, at: x.at + a, length: b - a, from: x.file === null ? turned(k, x, x.from + a) : x.reverse ? x.from + rest(b) : x.from + gone(a), fadeIn: first ? x.fadeIn : 0, fadeOut: last ? x.fadeOut : 0, lines };
	});
}

// --- several clips: copies, and how they lie among the others ---
const mixed = (a, b) => { let h = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca6b); h = Math.imul(h ^ h >>> 15, 0xc2b2ae35); return ((h ^ h >>> 13) >>> 0) % 1000000; };
const seedFor = (id, was = 0) => { const n = mixed(was, Number(/\d+$/.exec(id)?.[0] ?? 0) % 1e9); return n === was ? (n + 1) % 1000000 : n; };
/** Copies with ids of their own, groups and links of their own, and other numbers for vary. */
function copies(k, list) {
	k.group ??= names(k.s.clips, "g", "group"); k.link ??= names(k.s.clips, "l", "link"); const count = new Map(), to = new Map(); for (const c of list) for (const x of [`group ${c.group}`, `link ${c.link}`]) count.set(x, (count.get(x) ?? 0) + 1);
	const other = (kind, id) => { const x = `${kind} ${id}`; if (id === null || count.get(x) < 2) return null; if (!to.has(x)) to.set(x, k[kind]()); return to.get(x); };
	return list.map((c) => { const id = k.clip(); return { ...c, id, group: other("group", c.group), link: other("link", c.link), vary: c.vary && { ...c.vary, seed: seedFor(id, c.vary.seed) } }; });
}
const merged = (list) => { const l = list.map((x) => [...x]).sort((a, b) => a[0] - b[0]), o = []; for (const x of l) { const z = o.at(-1); if (z && x[0] <= z[1]) z[1] = Math.max(z[1], x[1]); else o.push(x); } return o; };
/** What of [a, b) isn't covered by the ranges (merged, in order). */
function outside(a, b, ranges) {
	const o = []; let x = 0, y = ranges.length; while (x < y) { const m = x + y >> 1; if (ranges[m][1] <= a) x = m + 1; else y = m; }
	for (; x < ranges.length && ranges[x][0] < b; x++) { if (ranges[x][0] > a) o.push([a, ranges[x][0]]); a = Math.max(a, ranges[x][1]); if (a >= b) return o; } if (a < b) o.push([a, b]); return o;
}
const clear = (c, ranges) => { const l = outside(c.at, endOf(c), ranges); return l.length === 1 && l[0][0] === c.at && l[0][1] === endOf(c); };
const byTrack = (clips) => { const m = new Map(); for (const c of clips) { const l = m.get(c.track); if (l) l.push(c); else m.set(c.track, [c]); } return m; };
const inOrder = (l) => l.slice().sort((a, b) => a.at - b.at || endOf(a) - endOf(b)), MODES = ["layer", "overwrite", "insert", "crossfade"];
/** How the new or moved clips lie among the others. `clips` holds them already. */
function landed(k, clips, moved, mode = "layer", everywhere = false) {
	if (!MODES.includes(mode)) no(`The mode must be ${MODES.join(", ")}.`); if (mode === "layer" || !moved.length) return clips; const mine = new Set(idsOf(moved)), lanes = byTrack(moved), to = new Map();
	if (mode === "overwrite") {
		const over = new Map([...lanes].map(([t, l]) => [t, merged(l.map((c) => [c.at, endOf(c)]))])); clips = ready(k, clips, (c) => mine.has(c.id) || k.locked.has(c.track) ? [] : (over.get(c.track) ?? []).flat());
		for (const c of clips) {
			const ranges = over.get(c.track); if (!ranges || mine.has(c.id) || k.locked.has(c.track) || clear(c, ranges)) continue; const left = outside(c.at, endOf(c), ranges), x = steady(k, c);
			const ends = left.map(([a, b]) => [a === c.at ? 0 : Math.max(0, a - x.at), b === endOf(c) ? x.length : Math.min(x.length, b - x.at)]).filter(([a, b]) => b > a && x.at + a <= LIMITS.samples); to.set(c.id, ends.length ? pieces(k, x, ends) : null);
		}
	} else if (mode === "insert") {
		let from = Infinity, end = 0; for (const c of moved) { from = Math.min(from, c.at); end = Math.max(end, endOf(c)); } const by = end - from, on = (c) => { if (c.at + by > LIMITS.samples) late(); return { ...c, at: c.at + by }; }; clips = ready(k, clips, (c) => mine.has(c.id) || k.locked.has(c.track) || !(everywhere || lanes.has(c.track)) ? [] : [from]);
		for (const c of clips) {
			if (mine.has(c.id) || k.locked.has(c.track) || !(everywhere || lanes.has(c.track)) || endOf(c) <= from) continue; if (c.at >= from) { to.set(c.id, on(c)); continue; }
			const x = steady(k, c), n = from - x.at; if (n <= 0) to.set(c.id, on(x)); else if (n < x.length) { const [a, b] = pieces(k, x, [[0, n], [n, x.length]]); to.set(c.id, [a, on(b)]); }
		}
	} else {
		const all = byTrack(clips); for (const t of lanes.keys()) { const l = inOrder(all.get(t)); l.forEach((x, i) => { for (let j = i + 1; j < l.length && l[j].at < endOf(x); j++) {
			const y = l[j]; if (y.at <= x.at || endOf(y) <= endOf(x) || !mine.has(x.id) && !mine.has(y.id)) continue; const n = endOf(x) - y.at, a = to.get(x.id) ?? x, b = to.get(y.id) ?? y, curve = goesOn(a, b) ? "line" : "power"; to.set(x.id, faded(a, "out", n, curve)); to.set(y.id, faded(b, "in", n, curve)); break;
		} }); }
	}
	return changed(clips, to);
}
/** Whether b goes on with the very sound a plays there: then the two add up, and a straight fade keeps them as loud as one. */
const goesOn = (a, b) => a.file !== null && a.file === b.file && a.reverse === b.reverse && a.side === b.side && rateOf(a) === rateOf(b) && a.pitch === b.pitch && same(shifted({ pitch: a.lines.pitch ?? [] }, a.at - b.at).pitch ?? [], b.lines.pitch ?? []) && Math.abs(placeAt(a, b.at - a.at) - placeAt(b, 0)) < .01;
const faded = (c, side, n, curve) => { n = Math.min(n, c.length); return side === "in" ? put(c, { fadeIn: n, fadeInCurve: curve, fadeOut: Math.min(c.fadeOut, c.length - n) }) : put(c, { fadeOut: n, fadeOutCurve: curve, fadeIn: Math.min(c.fadeIn, c.length - n) }); };
/** The clips this far along; what would lie before 0 loses its start, but never all of it. */
function along(k, list, by) { let least = -Infinity, most = Infinity; for (const c of list) { least = Math.max(least, 1 - endOf(c)); most = Math.min(most, LIMITS.samples - c.at); } by = Math.min(most, Math.max(least, by)) + 0; return by === 0 ? list : list.map((c) => { const at = c.at + by; return at >= 0 ? { ...c, at } : { ...part(k, c, -at, c.length), at: 0 }; }); }
/** One clip with its hit on this place of the timeline, whole samples nearest to it. */
const onHit = (k, c, at) => along(k, [c], Math.round(at - hitIn(k, c)) - c.at)[0];

// --- sounds ---
const FILE_KEYS = Object.keys(FIELDS.file).filter((x) => x !== "id");
function fileRecord(given) {
	if (!isObj(given)) no("That is no sound."); const sha = given.sha ?? (/^[0-9a-f]{64}$/.test(given.id) ? given.id : undefined), o = {}; for (const x of FILE_KEYS) if (given[x] !== undefined && given[x] !== null) o[x] = given[x]; if (Array.isArray(o.hits)) o.hits = o.hits.slice(0, LIMITS.hits);
	return record(FIELDS.file, { ...o, id: "f1", sha, name: typeof o.name === "string" ? o.name.slice(0, 200) : o.name, ext: typeof o.ext === "string" ? o.ext.toLowerCase().replace(/^\./, "") : o.ext }, "", (t) => no(sentence(t)));
}
export const addFile = edit((doc, given) => {
	const k = desk(doc), f = fileRecord(given), had = k.s.files.find((x) => x.sha === f.sha); if (had) return k.done(had.roblox === null && f.roblox !== null ? { files: each(k.s.files, (x) => x === had ? { ...had, roblox: f.roblox } : x) } : {}, undefined, undefined, { file: had.id });
	const id = names(k.s.files, "f")(); return k.done({ files: [...k.s.files, { ...f, id }] }, undefined, undefined, { file: id });
});
export const setFile = edit((doc, file, fields) => {
	const k = desk(doc), f = k.file(file), o = {}; for (const x of Object.keys(fields ?? {})) { if (!["name", "hits", "source", "roblox"].includes(x)) no(`There is no ${x.slice(0, 60)} of a sound to change.`); o[x] = good(FIELDS.file, x, fields[x]); } return k.done({ files: each(k.s.files, (x) => x === f ? put(f, o) : x) });
});
/** Where a linked sound lies now; null when it is kept beside the document. Gives the bare document. */
export const relink = (doc, file, path) => edit(() => { const k = desk(doc), f = k.file(file), p = path === null ? null : good(FIELDS.file, "path", path); return k.done({ files: each(k.s.files, (x) => x === f ? put(f, { path: p }) : x) }); })(doc).doc;
export const replaceFile = edit((doc, file, given) => {
	const k = desk(doc), was = k.file(file), now = { ...fileRecord(given), id: was.id }; if (k.s.files.some((x) => x !== was && x.sha === now.sha)) no("That sound is in the project already: put it into the clip instead.");
	const clips = each(k.s.clips, (c) => {
		if (c.file !== was.id) return c; const long = covers(c), hit = c.hit !== null && c.hit > now.frames ? null : c.hit; let { from, length } = c; if (from + long > now.frames + 1e-3) { from = Math.max(0, Math.min(from, now.frames - long)); length = Math.min(length, longest({ ...c, from }, now.frames)); }
		if (length < 1) no("The new sound is too short for the clips that use it."); const n = eased(put(c, { from, length, hit })); if (n !== c && k.locked.has(c.track)) no("The new sound is shorter, and a clip that uses it is on a locked track."); return n;
	});
	const patterns = each(k.s.patterns, (p) => { const rows = each(p.rows, (r) => r.file !== was.id ? r : put(r, { from: r.from >= now.frames ? 0 : r.from, hit: r.hit !== null && r.hit > now.frames ? null : r.hit })); return rows === p.rows ? p : { ...p, rows }; });
	return k.done({ files: each(k.s.files, (x) => x === was ? put(was, now) : x), clips, patterns });
});
/** A sound baked for Roblox stays: no clip has it, but the export plays it, and its Roblox id is only there. */
export const removeUnusedFiles = edit((doc) => { const k = desk(doc); let used = new Set([...k.s.clips.map((c) => c.file), ...k.s.files.filter((f) => f.source?.place === BAKED).map((f) => f.id)]); for (const p of k.s.patterns) for (const r of p.rows) used.add(r.file); used = withSources(k.s.files, used); const files = k.s.files.filter((f) => !used.has(f.id)).map((f) => f.id); return files.length ? k.done({ files: k.s.files.filter((f) => used.has(f.id)) }, undefined, undefined, { files }) : { doc, ids: undefined, note: "Every sound is in use.", files }; });

// --- tracks and the master ---
const TRACK_SET = ["name", "volume", "pan", "mute", "solo", "lock", "out", "height", "tint"], ADDS = ["volume", "pan", "pitch", "speed", "height"];
/** Fields checked one by one; with `add`, numbers are added to what is there and stop at the limits, with `add: "times"` what is there is multiplied by them. */
function fieldsOf(fields, given, may, was, add) {
	if (!isObj(given)) no("There is nothing to set."); const o = {}; for (const x of Object.keys(given)) { if (given[x] === undefined) continue; if (!may.includes(x)) no(`There is no ${x.slice(0, 60)} to set here.`); o[x] = add && ADDS.includes(x) && typeof given[x] === "number" && !Number.isNaN(given[x]) ? clamp(add === "times" ? Number((was[x] * given[x]).toFixed(6)) : was[x] + given[x], fields[x].slice(2)) : good(fields, x, given[x]); }
	if (o.height !== undefined) o.height = Math.round(o.height); return o;
}
const blank = (v) => typeof v === "string" && /^\s*$/.test(v);
const madeTrack = (k, tracks, kind, name) => { const title = kind === "bus" ? "Bus" : "Sound"; let i = 1; while (tracks.some((t) => t.name === `${title} ${i}`)) i++; k.lanes ??= names(k.s.tracks, "t"); k.buses ??= names(k.s.tracks, "b"); return make("track", { id: kind === "bus" ? k.buses() : k.lanes(), kind, name: name ?? `${title} ${i}` }); };
function ways(tracks) { const by = mapOf(tracks); for (const t of tracks) { if (t.out !== null && by.get(t.out)?.kind !== "bus") no("A track can only go to a bus."); let n = 0; for (let x = t; x.out !== null && by.has(x.out); x = by.get(x.out)) if (++n > tracks.length) no("That would send the bus round in a circle."); } return tracks; }
export const addTrack = edit((doc, given) => {
	const k = desk(doc), { kind = "sound", place, name, ...rest } = given ?? {}; good(FIELDS.track, "kind", kind); const t = madeTrack(k, k.s.tracks, kind, name === undefined || name === null || blank(name) ? null : good(FIELDS.track, "name", name)), n = { ...t, ...fieldsOf(FIELDS.track, rest, TRACK_SET, t) }, tracks = [...k.s.tracks];
	tracks.splice(place === undefined || place === null ? tracks.length : whole(place, 0, tracks.length, "The place"), 0, n); return k.done({ tracks: ways(tracks) }, undefined, undefined, { track: n.id });
});
export const removeTrack = edit((doc, track) => {
	const k = desk(doc), t = k.track(track), gone = k.s.clips.filter((c) => c.track === t.id); if (t.lock) no(`The track ${t.name || t.id} is locked.`); let n = 0;
	const deaf = (r) => { const o = {}; for (const key of ["fx", "mods"]) o[key] = each(r[key], (x) => { if (x.from !== t.id) return x; n++; return { ...x, from: null }; }); return o.fx === r.fx && o.mods === r.mods ? r : { ...r, ...o }; };
	const tracks = k.s.tracks.filter((x) => x !== t).map((x) => deaf(put(x, { out: x.out === t.id ? t.out : x.out, sends: x.sends.some((y) => y.to === t.id) ? x.sends.filter((y) => y.to !== t.id) : x.sends })));
	const clips = each(gone.length ? without(k, gone) : k.s.clips, (c) => { const x = deaf(c); if (x !== c && k.locked.has(c.track)) no("A clip on a locked track listens to this track."); return x; });
	return k.done({ tracks, clips, master: deaf(k.s.master) }, undefined, n ? `${n === 1 ? "One that listened to it goes by its" : `${n} that listened to it go by their`} own sound now.` : undefined);
});
export const moveTrack = edit((doc, track, place) => { const k = desk(doc), t = k.track(track), n = whole(place, 0, k.s.tracks.length - 1, "The place"); if (k.s.tracks[n] === t) return k.done({}); const tracks = k.s.tracks.filter((x) => x !== t); tracks.splice(n, 0, t); return k.done({ tracks }); });
export const setTrack = edit((doc, tracks, fields, { add = false, only = false } = {}) => {
	const k = desk(doc), ids = new Set(listOf(tracks).map((id) => k.track(id).id)); if (!ids.size) no("Choose a track first."); if (blank(fields?.name)) no("A track needs a name.");
	return k.done({ tracks: ways(each(k.s.tracks, (t) => ids.has(t.id) ? put(t, fieldsOf(FIELDS.track, fields, TRACK_SET, t, add)) : only && isObj(fields) ? put(t, { ...fields.solo === true && { solo: false }, ...fields.mute === true && { mute: false } }) : t)) });
});
export const setMaster = edit((doc, fields) => { const k = desk(doc); return k.done({ master: put(k.s.master, fieldsOf(FIELDS.master, fields, ["volume", "limiter", "ceiling", "roblox", "robloxOf"], k.s.master)) }); });

// --- clips: make, copy, remove ---
/** The clips without these; a group or link of which one is left is none any more. */
function without(k, gone) {
	const out = new Set(idsOf(gone)), left = k.s.clips.filter((c) => !out.has(c.id)), was = { group: new Set(gone.map((c) => c.group)), link: new Set(gone.map((c) => c.link)) }, count = { group: new Map(), link: new Map() };
	for (const c of left) for (const x of ["group", "link"]) if (c[x] !== null && was[x].has(c[x])) count[x].set(c[x], (count[x].get(c[x]) ?? 0) + 1);
	return each(left, (c) => { if (k.locked.has(c.track)) return c; const o = {}; for (const x of ["group", "link"]) if (count[x].get(c[x]) === 1) o[x] = null; return put(c, o); });
}
const varyFrom = (id, v) => { if (!isObj(v)) no("Vary needs a pitch and a volume."); const x = good(FIELDS.clip, "vary", v); return v.seed === undefined ? { ...x, seed: seedFor(id, x.seed) } : x; };
const CLIP_GIVEN = Object.keys(FIELDS.clip).filter((x) => !["id", "track", "file", "pattern", "at", "group", "link"].includes(x));
/** A new clip from what was given, not yet on a track; at its place or with its hit there. */
function built(k, { file = null, pattern = null, track: _, at = 0, atHit = false, mode: __, everywhere: ___, ...rest }) {
	if ((file === null) === (pattern === null)) no("A clip needs either a sound or a pattern."); const o = {}; for (const x of Object.keys(rest)) if (rest[x] !== undefined) { if (!CLIP_GIVEN.includes(x)) no(`There is no ${x.slice(0, 60)} to set here.`); if (x !== "length" && x !== "vary") o[x] = good(FIELDS.clip, x, rest[x]); }
	const f = file === null ? null : k.file(file), p = pattern === null ? null : k.pattern(pattern), c = make("clip", { id: k.clip(), track: null, file, pattern, at: 0, length: 1, ...o }); if (rest.vary && f) c.vary = varyFrom(c.id, rest.vary); for (const x of [...c.fx, ...c.mods]) if (x.from) k.track(x.from); const odd = oddPart(c); if (odd) no(odd); const most = f ? longest(c, f.frames) : LIMITS.samples; if (most < 1) no("There is nothing of the sound left to play.");
	c.length = rest.length === undefined || rest.length === null ? f ? most : Math.max(1, Math.min(most, Math.round(longOf(p, k.fps)))) : whole(rest.length, 1, most, "The length"); const to = whole(at, 0, LIMITS.samples, "The place"), x = eased(c); return atHit === true ? onHit(k, x, to) : { ...x, at: to };
}
/** The track for new clips: the given one, or the first that isn't locked and has nothing where they come, or a new one. Gives { id, tracks }. */
function laneFor(k, track, clips) {
	if (track !== null && track !== undefined) return { id: k.lane(track).id, tracks: k.s.tracks }; const busy = new Set(), want = merged(clips.map((c) => [c.at, endOf(c)])); for (const c of k.s.clips) if (!busy.has(c.track) && !clear(c, want)) busy.add(c.track);
	const free = k.s.tracks.find((t) => t.kind === "sound" && !t.lock && !busy.has(t.id)); if (free) return { id: free.id, tracks: k.s.tracks }; const t = madeTrack(k, k.s.tracks, "sound"); return { id: t.id, tracks: [...k.s.tracks, t] };
}
export const addClip = edit((doc, given) => { if (!isObj(given)) no("There is nothing to place."); const k = desk(doc), x = built(k, given), { id, tracks } = laneFor(k, given.track, [x]), c = { ...x, track: id }; return k.done({ tracks, clips: landed(k, [...k.s.clips, c], [c], given.mode, given.everywhere) }, [c.id], undefined, { track: id }); });
export const insertClip = (doc, given) => addClip(doc, isObj(given) ? { ...given, mode: "insert" } : given);
export const replaceSound = edit((doc, ids, file, { alone } = {}) => {
	const k = desk(doc), f = k.file(file), { list, note } = chosen(k, ids, alone); return k.done({ clips: changed(k.s.clips, mapOf(list.map((c) => {
		if (c.file === f.id) return c; const was = hitIn(k, c), n = { ...c, file: f.id, pattern: null, from: 0, hit: null, side: f.channels === 1 ? "both" : c.side, at: 0 }; if (bent(n)) return laid(k, { ...n, at: c.at }, was, placeOfHit(k, { ...n, lines: {}, length: fits(f.frames, 0, rateOf(n)) }), 0, f.frames) ?? no("That sound is too short for the speed of the clip."); n.length = fits(f.frames, 0, rateOf(n)); if (n.length < 1) no("That sound is too short for the speed of the clip."); n.lines = shifted(c.lines, Math.round(hitIn(k, n) - was)); return onHit(k, eased(n), c.at + was);
	}))) }, idsOf(list), note);
});
/** How many tracks lower the clips really go, and to which. */
function rows(k, list, down) {
	const lanes = k.s.tracks.filter((t) => t.kind === "sound"), at = new Map(lanes.map((t, i) => [t.id, i])), used = [...new Set(list.map((c) => c.track))].map((t) => at.get(t)), n = Math.min(lanes.length - 1 - Math.max(...used), Math.max(-Math.min(...used), whole(down ?? 0, -LIMITS.tracks, LIMITS.tracks, "The number of tracks"))) + 0;
	const shut = n === 0 ? undefined : used.map((i) => lanes[i + n]).find((t) => t.lock); return shut ? { to: (t) => t, n: 0, note: `The track ${shut.name || shut.id} is locked, so the clips stay on theirs.` } : { to: (t) => lanes[at.get(t) + n].id, n };
}
const farBy = (list, by) => { let a = Infinity, b = 0; for (const c of list) { a = Math.min(a, c.at); b = Math.max(b, c.at); } return Math.min(LIMITS.samples - b, Math.max(-a, whole(by, -LIMITS.samples, LIMITS.samples, "The distance"))) + 0; };
export const moveClips = edit((doc, ids, by, tracks = 0, { mode, alone, everywhere } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone), n = farBy(list, by), r = rows(k, list, tracks); if (n === 0 && r.n === 0) return k.done({}, idsOf(list), both(note, r.note), { by: 0 });
	const moved = list.map((c) => ({ ...c, at: c.at + n, track: r.to(c.track) })); return k.done({ clips: landed(k, changed(k.s.clips, mapOf(moved)), moved, mode, everywhere) }, idsOf(list), both(note, r.note), { by: n });
});
export const moveTo = edit((doc, ids, at, opts = {}) => { const { lead } = chosen(desk(doc), ids, opts.alone); return moveClips(doc, ids, whole(at, 0, LIMITS.samples, "The place") - lead.at, 0, opts); });
export const nudge = edit((doc, ids, frames, opts = {}) => { const { lead } = chosen(desk(doc), ids, opts.alone), { fps } = doc.comp, f = frameOf(lead.at, fps); return moveClips(doc, ids, frameSample(f + whole(frames, -1e7, 1e7, "The number of pictures"), fps) - frameSample(f, fps), 0, opts); });
export const copyClips = edit((doc, ids, by, tracks = 0, { mode, alone, everywhere } = {}) => { const k = desk(doc), { list, note } = chosen(k, ids, alone), n = farBy(list, by), r = rows(k, list, tracks), made = copies(k, list).map((c) => ({ ...c, at: c.at + n, track: r.to(c.track) })); return k.done({ clips: landed(k, [...k.s.clips, ...made], made, mode, everywhere) }, idsOf(made), both(note, r.note), { by: n }); });
export const duplicateRight = edit((doc, ids, { times = 1, mode, alone, everywhere } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone), n = whole(times, 1, LIMITS.clips, "The number of copies"); let a = Infinity, b = 0, most = 0; for (const c of list) { a = Math.min(a, c.at); b = Math.max(b, endOf(c)); most = Math.max(most, c.at); } const long = b - a; if (k.s.clips.length + n * list.length > LIMITS.clips) tooMany(); if (most + n * long > LIMITS.samples) late();
	const made = []; for (let i = 1; i <= n; i++) for (const c of copies(k, list)) made.push({ ...c, at: c.at + i * long }); return k.done({ clips: landed(k, [...k.s.clips, ...made], made, mode, everywhere) }, idsOf(made), note);
});
const kept = new WeakSet();
/** What Ctrl+C keeps: the clips with the sounds and patterns they need, for `paste`; a sound made in the app brings along those it was made of, or it could not be made again elsewhere. */
export function hold(doc, ids, { alone } = {}) {
	const k = desk(doc); let list; try { ({ list } = chosen(k, ids, alone, { locked: true })); } catch (e) { if (e instanceof No) return null; throw e; }
	const lanes = k.s.tracks.filter((t) => t.kind === "sound").map((t) => t.id), first = Math.min(...new Set(list.map((c) => lanes.indexOf(c.track)))), patterns = [...new Set(list.map((c) => c.pattern).filter(Boolean))].map((p) => k.patterns.get(p)), files = new Set(list.map((c) => c.file).filter(Boolean)); for (const p of patterns) for (const r of p.rows) files.add(r.file);
	const listens = listened(k, list), held = { clips: list.map((c) => ({ clip: c, row: lanes.indexOf(c.track) - first })), files: [...withSources(k.s.files, files)].map((f) => k.files.get(f)), patterns, ...listens.length && { listens } }; kept.add(held); return held;
}
/** What effects and modulators of these records listen to, with its name: the same id may be another track elsewhere. */
function listened(k, records) { const ids = new Set(records.flatMap((r) => [...r.fx, ...r.mods].map((x) => x.from).filter(Boolean))); return [...ids].map((id) => ({ id, name: k.track(id).name })); }
/** Effects or modulators from a copy or a preset listen to the same track again, by its id and name, else by its name alone; to nothing when it isn't here. */
function ears(k, list, listens, lost) {
	return each(list, (x) => {
		if (!x.from) return x; const name = Array.isArray(listens) ? listens.find((y) => y?.id === x.from)?.name : undefined, own = k.s.tracks.find((t) => t.id === x.from); if (own && (name === undefined || own.name === name)) return x;
		const l = name === undefined ? [] : k.s.tracks.filter((t) => t.name === name); if (l.length !== 1) lost.add(x.from); return { ...x, from: l.length === 1 ? l[0].id : null };
	});
}
const LOST = "The track it listened to isn't here, so it goes by its own sound.";
/** What didn't come straight from `hold` is checked as a file is. */
function pastable(held) {
	const bad = () => no("That can't be pasted."); if (!isObj(held) || !Array.isArray(held.clips) || !held.clips.length) no("There is nothing to paste."); if (kept.has(held)) return held; if (held.clips.length > LIMITS.clips || held.clips.some((x) => !isObj(x?.clip) || !Number.isInteger(x.row) || x.row < 0 || x.row >= LIMITS.tracks)) bad();
	try {
		const froms = new Set(held.clips.flatMap((x) => [x.clip.fx, x.clip.mods].flatMap((l) => Array.isArray(l) ? l.map((y) => y?.from) : [])).filter((x) => typeof x === "string")); let lane = "t1"; while (froms.has(lane)) lane += "1"; // what its effects listen to must be there for the check
		const s = parse(written({ files: held.files, patterns: held.patterns, tracks: [lane, ...froms].map((id) => make("track", { id, name: "" })), clips: held.clips.map((x) => ({ ...make("clip", {}), ...x.clip, track: lane })), master: soundOf({}).master }), { fail: bad }); return { clips: s.clips.map((clip, i) => ({ clip, row: held.clips[i].row })), files: s.files, patterns: s.patterns, listens: held.listens }; } catch (e) { return e instanceof No ? no(e.message) : bad(); }
}
export const paste = edit((doc, held, { at = 0, track = null, mode, atHit = false, everywhere } = {}) => {
	held = pastable(held); const k = desk(doc), files = [...k.s.files], patterns = [...k.s.patterns], file = new Map(), pattern = new Map(), nextFile = names(files, "f"), nextPattern = names(patterns, "p");
	for (const f of held.files) { let x = files.find((y) => y.sha === f.sha && y.frames === f.frames); if (!x) files.push(x = { ...f, id: nextFile() }); file.set(f.id, x.id); }
	for (const p of held.patterns) { const n = { ...p, rows: p.rows.map((r) => ({ ...r, file: file.get(r.file) })) }; let x = patterns.find((y) => same(y, n)); if (!x) patterns.push(x = { ...n, id: nextPattern(), name: patterns.some((y) => y.name === n.name) ? freeName(patterns, n.name) : n.name }); pattern.set(p.id, x.id); }
	for (const f of files) k.files.set(f.id, f); for (const p of patterns) k.patterns.set(p.id, p);
	const lost = new Set(), list = copies(k, held.clips.map(({ clip }) => ({ ...clip, fx: ears(k, clip.fx, held.listens, lost), mods: ears(k, clip.mods, held.listens, lost), file: clip.file && file.get(clip.file), pattern: clip.pattern && pattern.get(clip.pattern) }))); let lead = list[0]; for (const c of list) if (c.at < lead.at) lead = c; const to = whole(at, 0, LIMITS.samples, "The place"), by = Math.round(to - lead.at - (atHit === true ? hitIn(k, lead) : 0));
	const tracks = [...k.s.tracks], first = track === null ? null : k.lane(track), lanes = tracks.filter((t) => t.kind === "sound" && !t.lock), base = first ? lanes.indexOf(first) : 0, need = base + 1 + held.clips.reduce((n, x) => Math.max(n, x.row), 0); while (lanes.length < need) { const t = madeTrack(k, tracks, "sound"); tracks.push(t); lanes.push(t); }
	const made = along(k, list.map((c, i) => ({ ...c, track: lanes[base + held.clips[i].row].id })), by), more = (l, name) => l.length > k.s[name].length ? l : k.s[name]; return k.done({ files: more(files, "files"), patterns: more(patterns, "patterns"), tracks: more(tracks, "tracks"), clips: landed(k, [...k.s.clips, ...made], made, mode, everywhere) }, idsOf(made), lost.size ? LOST : undefined);
});
export const removeClips = edit((doc, ids, { alone } = {}) => { const k = desk(doc), { list, note } = chosen(k, ids, alone); return k.done({ clips: without(k, list) }, [], note); });
/** What is left moves up into the places that became empty: `gone` ranges by track, or all over. */
function closed(k, clips, gone, everywhere) {
	const busy = byTrack(clips), free = (ranges, l) => { const cover = merged(l.map((c) => [c.at, endOf(c)])); return ranges.flatMap(([a, b]) => outside(a, b, cover)); }, sums = (l) => { let n = 0; return l.map(([a, b]) => [b, n += b - a]); };
	const one = everywhere ? sums(free(merged([...gone.values()].flat()), clips.filter((c) => !k.locked.has(c.track)))) : null, lists = new Map(everywhere ? [] : [...gone].map(([t, l]) => [t, sums(free(merged(l), busy.get(t) ?? []))]));
	return each(clips, (c) => { if (k.locked.has(c.track)) return c; const l = one ?? lists.get(c.track); if (!l?.length) return c; let x = 0, y = l.length; while (x < y) { const m = x + y >> 1; if (l[m][0] <= c.at) x = m + 1; else y = m; } return x === 0 ? c : { ...c, at: c.at - l[x - 1][1] }; });
}
export const ripple = edit((doc, ids, { alone, everywhere = false } = {}) => { const k = desk(doc), { list, note } = chosen(k, ids, alone), gone = new Map([...byTrack(list)].map(([t, l]) => [t, l.map((c) => [c.at, endOf(c)])])); return k.done({ clips: closed(k, without(k, list), gone, everywhere) }, [], note); });
export const closeGap = edit((doc, track, at, { everywhere = false } = {}) => {
	const k = desk(doc), t = k.lane(track), x = whole(at, 0, LIMITS.samples, "The place"), mine = (c) => everywhere ? !k.locked.has(c.track) : c.track === t.id; let from = 0, to = Infinity; for (const c of k.s.clips) if (mine(c)) { if (c.at <= x) from = Math.max(from, endOf(c)); else to = Math.min(to, c.at); }
	if (from > x) no("There is no gap at that place."); if (to === Infinity) no("Nothing comes behind that place."); return k.done({ clips: each(k.s.clips, (c) => mine(c) && c.at >= to ? { ...c, at: c.at - (to - from) } : c) });
});

// --- clips: place and length ---
const isStart = (side) => side === "start" ? true : side === "end" ? false : no("The side must be start or end.");
/** How far the edge of all of them can go together. `held`: the start stays in its place on the timeline. */
function reach(k, list, start, by, held) { for (const c of list) { const [a, b] = room(k, c); by = start ? Math.min(c.length - 1, Math.max(by, -a, held ? -Infinity : -c.at, c.length - LIMITS.samples), held ? Infinity : LIMITS.samples - c.at) : Math.max(1 - c.length, Math.min(by, b, LIMITS.samples - c.length)); } return by + 0; }
export const trim = edit((doc, ids, side, to, { mode, alone } = {}) => {
	const k = desk(doc), start = isStart(side), { list, lead, note } = chosen(k, ids, alone); if (mode === "insert") no("A longer clip can't make room: use a ripple trim."); const edge = start ? lead.at : endOf(lead), by = reach(k, list, start, whole(to, 0, LIMITS.samples * 2, "The place") - edge); if (by === 0) return k.done({}, idsOf(list), note, { to: edge });
	const made = list.map((c) => start ? part(k, c, by, c.length) : part(k, c, 0, c.length + by)); return k.done({ clips: landed(k, changed(k.s.clips, mapOf(made)), made, mode) }, idsOf(list), note, { to: edge + by });
});
export const rippleTrim = edit((doc, ids, side, to, { alone, everywhere = false } = {}) => {
	const k = desk(doc), start = isStart(side), { list, lead, note } = chosen(k, ids, alone), by = reach(k, list, start, whole(to, 0, LIMITS.samples * 2, "The place") - (start ? lead.at : endOf(lead)), true), n = start ? -by : by; if (by === 0) return k.done({}, idsOf(list), note);
	const now = mapOf(list.map((c) => start ? { ...part(k, c, by, c.length), at: c.at } : part(k, c, 0, c.length + by))), behind = new Map(); for (const c of list) behind.set(c.track, Math.min(behind.get(c.track) ?? Infinity, endOf(c)));
	for (const c of k.s.clips) if (!now.has(c.id) && !k.locked.has(c.track) && c.at >= (everywhere ? endOf(lead) : behind.get(c.track) ?? Infinity)) { if (c.at + n > LIMITS.samples) late(); now.set(c.id, { ...c, at: c.at + n }); } return k.done({ clips: changed(k.s.clips, now) }, idsOf(list), note);
});
export const roll = edit((doc, before, after, to) => {
	const k = desk(doc), l = chosen(k, before), r = chosen(k, after), a = l.lead, b = r.lead; if (a === b || a.track !== b.track) no("A cut lies between two clips on one track."); if (b.at <= a.at || b.at > endOf(a) || endOf(b) <= endOf(a)) no("Those two clips don't meet.");
	const left = l.list.filter((c) => endOf(c) === endOf(a) && c !== b), right = r.list.filter((c) => c.at === b.at && c !== a && !left.includes(c)), by = reach(k, right, true, reach(k, left, false, whole(to, 0, LIMITS.samples, "The place") - b.at));
	return k.done({ clips: by === 0 ? k.s.clips : changed(k.s.clips, mapOf([...left.map((c) => part(k, c, 0, c.length + by)), ...right.map((c) => part(k, c, by, c.length))])) }, [a.id, b.id], both(l.note, r.note), { to: b.at + by });
});
/** How far the sound in a clip with a pitch line can go to the right and to the left, in samples at the clip's own speed: what the clip covers stays the same. */
function slack(k, c) { const r = rateOf(c), a = Math.floor(c.from / r + 1e-6), b = Math.max(0, Math.floor((k.files.get(c.file).frames - c.from - covers(c)) / r + 1e-6)); return c.reverse ? [b, a] : [a, b]; }
export const slip = edit((doc, ids, by, { alone } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone); let n = whole(by, -LIMITS.samples, LIMITS.samples, "The distance"); for (const c of list) { const [a, b] = bent(c) ? slack(k, c) : room(k, c); n = Math.min(a, Math.max(-b, n)) + 0; }
	return k.done({ clips: n === 0 ? k.s.clips : changed(k.s.clips, mapOf(list.map((c) => ({ ...c, from: c.file === null ? turned(k, c, c.from - n) : Math.max(0, c.from - (c.reverse ? -n : n) * rateOf(c)) })))) }, idsOf(list), note, { by: n });
});

// --- cuts ---
/** Clips cut at places of the timeline: a map from an id to its places. Gives the new list and the pieces to the right of a cut. */
function split(k, at) {
	const to = new Map(), right = [], links = new Map(); k.link ??= names(k.s.clips, "l", "link"); const clips = ready(k, k.s.clips, (c) => at.get(c.id) ?? []);
	for (const c of clips) {
		const want = at.get(c.id); if (!want || !want.some((p) => p > c.at && p < endOf(c))) continue; const x = steady(k, c), ends = [...new Set(want.filter((p) => p <= LIMITS.samples).map((p) => p - x.at))].filter((n) => n > 0 && n < x.length).sort((a, b) => a - b); if (!ends.length) continue;
		const l = pieces(k, x, [0, ...ends].map((n, i) => [n, ends[i] ?? x.length])); l.forEach((p, i) => { if (i === 0) return; right.push(p); if (p.link !== null) { const key = `${p.link} ${p.at}`, had = links.get(key); if (had) had.push(p); else links.set(key, [p]); } }); to.set(c.id, l);
	}
	for (const l of links.values()) { const id = l.length > 1 ? k.link() : null; for (const p of l) p.link = id; } // the right halves of a pair are a pair of their own
	return { clips: changed(clips, to), right };
}
const all = (k) => { const l = k.s.clips.filter((c) => !k.locked.has(c.track)); return l.length ? { list: l, note: undefined } : no("There is no clip that can be cut."); };
export const cut = edit((doc, ids, at, { alone } = {}) => { const k = desk(doc), { list, note } = ids === "all" ? all(k) : chosen(k, ids, alone), places = listOf(at).map((x) => whole(x, 0, LIMITS.samples * 2, "The place")), { clips, right } = split(k, new Map(list.map((c) => [c.id, places]))); return right.length ? k.done({ clips }, idsOf(right), note) : { doc, ids: undefined, note: both("There is nothing to cut at that place.", note) }; });
const spot = (l, n) => { let a = 0, b = l.length; while (a < b) { const m = a + b >> 1; if (l[m] < n) a = m + 1; else b = m; } return a; }, nearOne = (l, n, by) => { const i = spot(l, n); return i < l.length && l[i] - n < by || i > 0 && n - l[i - 1] < by; };
export const cutAtHits = edit((doc, ids, { least = .2, apart = 2400, before = 96, alone } = {}) => {
	const k = desk(doc), { note } = chosen(k, ids, alone), want = new Map(), by = mapOf(k.s.clips); if (typeof least !== "number" || Number.isNaN(least)) no("The least strength must be a number."); const near = whole(apart, 0, LIMITS.samples, "The least distance"), lead = whole(before, 0, 4800, "The place before a hit"); let cuts = 0;
	for (const id of new Set(listOf(ids))) {
		const own = by.get(id); if (!own || own.file === null || k.locked.has(own.track)) continue; const c = steady(k, own), { gone, when } = paced(k, c), to = c.from + gone(c.length), keep = [];
		for (const h of k.file(c.file).hits.filter((h) => h[1] >= least && h[0] >= c.from && h[0] <= to).sort((a, b) => b[1] - a[1] || a[0] - b[0])) { const n = when(c.reverse ? to - h[0] : h[0] - c.from); if (!nearOne(keep, n, near)) keep.splice(spot(keep, n), 0, n); }
		const places = keep.map((n) => c.at + (c.reverse ? Math.ceil(n) + lead : Math.floor(n) - lead)); cuts += places.length; for (const x of chosen(k, id, alone).list) want.set(x.id, [...want.get(x.id) ?? [], ...places]); // backwards a hit ends what is heard: the cut comes behind it
	}
	const { clips, right } = split(k, want); if (!right.length) return { doc, ids: undefined, note: cuts ? "Its only hit is at the very start, so there is nothing to cut." : "No hit that strong was found in it." }; const mine = new Set([...want.keys(), ...idsOf(right)]); return k.done({ clips }, idsOf(clips.filter((c) => mine.has(c.id))), note);
});

// --- hits on places ---
export const placeHit = edit((doc, ids, at, { mode, alone, everywhere } = {}) => {
	const k = desk(doc), { list, lead, note } = chosen(k, ids, alone), by = Math.round(whole(at, 0, LIMITS.samples, "The place") - lead.at - hitIn(k, lead)), made = along(k, list, by); return k.done({ clips: made === list ? k.s.clips : landed(k, changed(k.s.clips, mapOf(made)), made, mode, everywhere) }, idsOf(list), note);
});
/** Numbers from 0 to 1 that are the same for the same seed. */
function chance(seed) { let a = whole(seed, 0, 4294967295, "The seed") | 0; return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
/** Times as a list, or { keys, from, to }: when these rows of the picture have keys. */
function timesOf(doc, times) {
	if (isObj(times)) for (const x of [times.from, times.to]) if (x !== undefined && x !== null && (typeof x !== "number" || Number.isNaN(x))) no("From and to must be numbers.");
	const l = isObj(times) && times.keys !== undefined ? keyTimes(doc, times.keys === true ? null : times.keys).map((x) => x.at).filter((x) => x >= (times.from ?? 0) - .5 && x <= (times.to ?? Infinity) + .5) : listOf(times).map((x) => whole(x, 0, LIMITS.samples, "A place"));
	if (!l.length) no(isObj(times) ? "Those rows have no keys there." : "There is no place to put it on."); return [...new Set(l.filter((x) => x >= 0 && x <= LIMITS.samples))].sort((a, b) => a - b);
}
export const placeAtTimes = edit((doc, what, times, { mode, alone, order = "turn", seed = 1, vary: by, everywhere } = {}) => {
	const k = desk(doc), l = timesOf(doc, times); if (!["turn", "random"].includes(order)) no("The order must be turn or random."); let tracks = k.s.tracks, sources, here = [], note;
	if (isObj(what)) { const c = built(k, { ...what, at: 0, atHit: false }), lane = laneFor(k, what.track, l.map((t) => onHit(k, c, t))); tracks = lane.tracks; sources = [[{ ...c, track: lane.id }]]; }
	else { const got = listOf(what).map((id) => chosen(k, id, alone)); if (!got.length) no("Choose a clip first."); sources = got.map((x) => x.list); here = got.map((x) => x.lead.at + hitIn(k, x.lead)); note = got.find((x) => x.note)?.note; }
	const next = chance(seed), made = []; let last = -1; l.forEach((t, i) => {
		if (here.some((h) => Math.abs(h - t) <= .5)) return; let n = i % sources.length; if (order === "random" && sources.length > 1) { n = Math.floor(next() * (sources.length - (last < 0 ? 0 : 1))); if (last >= 0 && n >= last) n++; last = n; } // never the same one twice in a row
		const list = copies(k, sources[n]); if (k.s.clips.length + made.length + list.length > LIMITS.clips) tooMany(); for (const c of along(k, list, Math.round(t - list[0].at - hitIn(k, list[0])))) made.push(by && c.file !== null ? { ...c, vary: varyFrom(c.id, by) } : c);
	});
	return made.length ? k.done({ tracks, clips: landed(k, [...k.s.clips, ...made], made, mode, everywhere) }, idsOf(made), note) : { doc, ids: undefined, note: "Its hit is there already." };
});

// --- clips: how they sound ---
/** The lines of a clip with another time for each point; of two that fall together the first stays. */
function retimed(lines, fn) { const o = {}; for (const key in lines) { const l = []; for (const p of lines[key]) { const t = Math.round(fn(p[0])) + 0; if (Math.abs(t) <= LIMITS.samples && (!l.length || t > l.at(-1)[0])) l.push([t, p[1], p[2]]); } if (l.length) o[key] = l; } return o; }
/** As `sped`, for a clip whose speed changes on the way. */
function spedBent(k, c, n) {
	const f = k.files.get(c.file), was = rateOf(c), r = rateOf(n), hi = c.from + covers(c), end = c.reverse ? c.from < was : f.frames - hi < was, x = { ...n, lines: retimed(c.lines, (t) => t * was / r) };
	const { gone, when } = pace(x), most = Math.min(LIMITS.samples, Math.floor(when(c.reverse ? hi : f.frames - c.from) + 1e-6)), length = end ? most : Math.min(most, Math.round(when(hi - c.from))); if (!(length >= 1)) return null;
	return onHit(k, eased({ ...x, length, from: c.reverse ? Math.max(0, hi - gone(length)) : c.from }), c.at + hitIn(k, c));
}
/** Another speed and pitch: the same stretch of the sound, its hit at the same time; its lines go along with the sound. null when nothing would be left. */
function sped(k, c, { speed = c.speed, pitch = c.pitch, keepPitch = c.keepPitch }) {
	if (c.file === null) return put(c, { pitch }); const n = put(c, { speed, pitch, keepPitch }), was = rateOf(c), r = rateOf(n); if (r === was) return n; if (bent(c)) return spedBent(k, c, n); const f = k.files.get(c.file), top = c.from + c.length * was, old = hitIn(k, c); let from = c.from, length;
	if (c.reverse) { const most = Math.min(LIMITS.samples, Math.floor(top / r + 1e-6)); length = c.from < was ? most : Math.min(most, Math.round(c.length * was / r)); from = Math.max(0, top - length * r); } // what reached the end of its sound still does, so nothing is lost on the way there and back
	else { const most = fits(f.frames, from, r); length = f.frames - top < was ? most : Math.min(most, Math.round(c.length * was / r)); } if (length < 1) return null;
	const x = { ...n, from, length }, now = hitIn(k, x), lines = {}; for (const key in c.lines) { const l = []; for (const p of c.lines[key]) { const t = Math.round((p[0] - old) * was / r + now) + 0; if (Math.abs(t) <= LIMITS.samples && (!l.length || t > l.at(-1)[0])) l.push([t, p[1], p[2]]); } if (l.length) lines[key] = l; }
	return onHit(k, eased({ ...x, lines }), c.at + old);
}
const turnedRound = (k, c, on, keepHit) => { if (c.file === null || c.reverse === on) return c; const n = { ...c, reverse: on }; return keepHit ? onHit(k, n, c.at + hitIn(k, c)) : n; };
/** Fades stop at each other: the one that is set gives way. */
function fadesOf(c, o) { const n = { ...o }; if (o.fadeIn !== undefined) n.fadeIn = whole(o.fadeIn, 0, c.length - (o.fadeOut === undefined ? c.fadeOut : 0), "The fade"); if (o.fadeOut !== undefined) n.fadeOut = whole(o.fadeOut, 0, c.length - (n.fadeIn ?? c.fadeIn), "The fade"); return put(c, n); }
const PLAIN = ["volume", "pan", "mute", "name", "side", "hit"], SPEED = ["speed", "pitch", "keepPitch"], LONG = ["fadeIn", "fadeOut"], CURVED = ["fadeInCurve", "fadeOutCurve"], FADES = [...LONG, ...CURVED], SHORT = "A sound was too short for that speed and stayed as it was.";
export const setClip = edit((doc, ids, fields, { add = false, alone } = {}) => {
	if (!isObj(fields)) no("There is nothing to set."); const k = desk(doc), { list, note } = chosen(k, ids, alone), given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), has = (l) => l.some((x) => given[x] !== undefined), pick = (l) => Object.fromEntries(l.filter((x) => given[x] !== undefined).map((x) => [x, given[x]])); let short;
	for (const x of Object.keys(given)) if (![...PLAIN, ...SPEED, ...FADES, "reverse", "vary"].includes(x)) no(`There is no ${x.slice(0, 60)} to set here.`); for (const x of LONG) if (given[x] !== undefined) whole(given[x], 0, 1, "The fade"); for (const x of [...CURVED, "reverse"]) if (given[x] !== undefined) good(FIELDS.clip, x, given[x]);
	const made = list.map((c) => {
		let n = put(c, fieldsOf(FIELDS.clip, pick(PLAIN), PLAIN, c, add)); if (given.vary !== undefined && c.file !== null) n = put(n, { vary: given.vary === null ? null : varyFrom(c.id, given.vary) }); if (has(SPEED)) { const x = sped(k, n, fieldsOf(FIELDS.clip, pick(SPEED), SPEED, n, add)); if (x === null) short = SHORT; else n = x; } if (given.reverse !== undefined) n = turnedRound(k, n, given.reverse, false);
		return has(FADES) ? fadesOf(n, { ...pick(CURVED), ...Object.fromEntries(LONG.filter((x) => given[x] !== undefined).map((x) => [x, add ? n[x] + given[x] : given[x]])) }) : n;
	});
	return k.done({ clips: changed(k.s.clips, mapOf(made)) }, idsOf(list), both(note, short));
});
export const setSpeed = edit((doc, ids, fields, opts = {}) => {
	if (!isObj(fields) || Object.keys(fields).some((x) => !SPEED.includes(x))) no("Only speed, pitch and keepPitch can be set here."); const r = setClip(doc, ids, fields, opts), mine = new Set(r.ids); return fields.speed !== undefined && soundOf(doc).clips.some((c) => c.file === null && mine.has(c.id)) ? { ...r, note: both(r.note, "A pattern has no speed of its own: change its tempo.") } : r;
});
export const reverse = edit((doc, ids, { on, keepHit = false, alone } = {}) => { const k = desk(doc), { list, note } = chosen(k, ids, alone); if (list.every((c) => c.file === null)) no("A pattern can't be played backwards."); return k.done({ clips: changed(k.s.clips, mapOf(list.map((c) => turnedRound(k, c, typeof on === "boolean" ? on : !c.reverse, keepHit)))) }, idsOf(list), note); });
export const setHitAt = edit((doc, id, at) => { const k = desk(doc), { lead: c } = chosen(k, id, true); if (c.file === null) no("A pattern has its hits in its steps."); const n = at === null ? null : Math.min(LIMITS.frames, c.from + covers(c), Math.max(c.from, placeAt(c, whole(at, 0, LIMITS.samples * 2, "The place") - c.at))); return k.done({ clips: changed(k.s.clips, new Map([[c.id, put(c, { hit: n })]])) }); });
export const setFades = edit((doc, ids, fields, opts = {}) => { if (!isObj(fields) || Object.keys(fields).some((x) => !FADES.includes(x))) no("Only fades can be set here."); return setClip(doc, ids, fields, opts); });
/** a and b faded into each other, or a sentence: they overlap, or touch and have more sound behind the cut. */
function crossed(k, a, b, length) {
	if (a.at > b.at) [a, b] = [b, a]; if (a === b || a.track !== b.track) return "A crossfade needs two clips on one track."; if (b.at > endOf(a)) return "Those two clips don't meet."; if (b.at === a.at || endOf(b) <= endOf(a)) return "One of the two lies inside the other.";
	const has = endOf(a) - b.at, more = (length ?? (has || 2400)) - has, ma = Math.min(room(k, a)[1], endOf(b) - endOf(a) - 1, LIMITS.samples - a.length), mb = Math.min(room(k, b)[0], b.at - a.at - 1, LIMITS.samples - b.length); let ea = Math.min(ma, Math.ceil(more / 2)); const eb = Math.min(mb, more - ea); ea = Math.min(ma, more - eb); const n = has + ea + eb;
	if (n < 1) return "There is no more of these sounds behind the cut to fade with: move one over the other first."; const x = part(k, a, 0, a.length + ea), y = part(k, b, -eb, b.length), curve = goesOn(x, y) ? "line" : "power"; return [faded(x, "out", n, curve), faded(y, "in", n, curve)];
}
export const crossfade = edit((doc, a, b, { length } = {}) => { const k = desk(doc), x = chosen(k, a, true).lead, y = chosen(k, b, true).lead, r = crossed(k, x, y, length === undefined ? undefined : whole(length, 1, LIMITS.samples, "The length")); if (typeof r === "string") no(r); return k.done({ clips: changed(k.s.clips, mapOf(r)) }, [x.id, y.id]); });
export const fadeEdges = edit((doc, ids, { length, alone } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone), n = length === undefined ? undefined : whole(length, 1, LIMITS.samples, "The length"), lanes = byTrack(k.s.clips), now = new Map(), mine = new Set(idsOf(list)), at = (c) => now.get(c.id) ?? c;
	for (const t of new Set(list.map((c) => c.track))) {
		const l = inOrder(lanes.get(t)), out = new Set(), into = new Set(); // whose end and whose start has a crossfade
		l.forEach((c, i) => { let next = null; for (let j = i + 1; j < l.length && l[j].at <= endOf(c); j++) if (l[j].at > c.at && endOf(l[j]) > endOf(c)) { next = l[j]; break; } if (!next || !mine.has(c.id) && !mine.has(next.id) || into.has(next.id)) return; const r = crossed(k, at(c), at(next), next.at < endOf(c) ? undefined : n); if (typeof r === "string") return; for (const x of r) now.set(x.id, x); out.add(c.id); into.add(next.id); });
		for (const c of l) if (mine.has(c.id)) { const x = at(c), len = Math.min(n ?? 480, x.length >> 1); now.set(c.id, fadesOf(x, { ...!into.has(c.id) && { fadeIn: Math.max(x.fadeIn, len) }, ...!out.has(c.id) && { fadeOut: Math.max(x.fadeOut, len) } })); }
	}
	return k.done({ clips: changed(k.s.clips, now) }, idsOf(list), note);
});
export const vary = edit((doc, ids, by, { alone } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone); if (list.every((c) => c.file === null)) no("In a pattern each row varies by itself: set it there.");
	return k.done({ clips: changed(k.s.clips, mapOf(list.map((c) => { if (c.file === null) return c; if (by === null) return put(c, { vary: null }); const v = varyFrom(c.id, by); return put(c, { vary: c.vary && by.seed === undefined ? { ...v, seed: seedFor(c.id, c.vary.seed) } : v }); }))) }, idsOf(list), note);
});
export const separateSides = edit((doc, ids, { alone } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone), two = list.filter((c) => c.file !== null && c.side === "both" && k.files.get(c.file).channels === 2); if (!two.length) no("Only a stereo sound has two sides."); k.link ??= names(k.s.clips, "l", "link"); const tracks = [...k.s.tracks], to = new Map(), made = [];
	for (const [id, l] of byTrack(two)) {
		const i = tracks.findIndex((x) => x.id === id), t = tracks[i], name = `${t.name.slice(0, 190)} (right)`, next = tracks[i + 1], ranges = merged(l.map((c) => [c.at, endOf(c)])), again = next && !next.lock && next.name === name && ["kind", "volume", "pan", "out", "mute", "solo", "fx", "lines", "mods", "sends"].every((x) => same(next[x], t[x])) && k.s.clips.every((c) => c.track !== next.id || clear(c, ranges));
		const lane = again ? next : { ...t, id: madeTrack(k, tracks, "sound").id, name }; if (!again) tracks.splice(i + 1, 0, lane);
		// each side alone, panned so that both together are what the stereo clip was; a single channel is 3 dB louder at the very side (panOf)
		for (const c of l) { const link = c.link ?? k.link(), volume = c.volume <= SILENT ? SILENT : clamp(c.volume - 10 * Math.log10(2), LIMITS.volume), p = c.pan; to.set(c.id, { ...c, side: "left", pan: p > 0 ? 2 * p - 100 : -100, volume, link }); made.push({ ...c, id: k.clip(), track: lane.id, side: "right", pan: p < 0 ? 100 + 2 * p : 100, volume, link }); }
	}
	return k.done({ tracks: tracks.length > k.s.tracks.length ? tracks : k.s.tracks, clips: [...changed(k.s.clips, to), ...made] }, [...to.keys(), ...idsOf(made)], note);
});
const tie = (field, letter, few) => edit((doc, ids) => { const k = desk(doc), { list, note } = chosen(k, ids, false); if (list.length < 2) no(few); if (list[0][field] !== null && list.every((c) => c[field] === list[0][field])) return k.done({}, idsOf(list), note); const id = names(k.s.clips, letter, field)(); return k.done({ clips: changed(k.s.clips, mapOf(list.map((c) => ({ ...c, [field]: id })))) }, idsOf(list), note); });
const untie = (field) => edit((doc, ids) => { const k = desk(doc), { list, note } = chosen(k, ids, false), gone = new Set(list.map((c) => c[field])); return k.done({ clips: each(k.s.clips, (c) => c[field] !== null && gone.has(c[field]) && !k.locked.has(c.track) ? { ...c, [field]: null } : c) }, idsOf(list), note); });
export const group = tie("group", "g", "A group needs two clips or more."), link = tie("link", "l", "A link needs two clips or more."), ungroup = untie("group"), unlink = untie("link");

// --- lines and effects: of one clip, one track or the master ---
const WHICH = "Say whether it is a clip, a track or the master.";
/** Changes the records a target names. `fn` gives the fields that are new. */
function onTarget(k, target, fn, lines = false) {
	if (!isObj(target)) no(WHICH); if (target.master === true) return k.done({ master: put(k.s.master, fn(k.s.master, FIELDS.master)) });
	if (target.track !== undefined) { const t = k.track(target.track); if (lines && t.lock) no(`The track ${t.name || t.id} is locked.`); return k.done({ tracks: each(k.s.tracks, (x) => x === t ? put(t, fn(t, FIELDS.track)) : x) }); }
	if (target.clip === undefined) no(WHICH); if (lines && listOf(target.clip).length !== 1) no("A line belongs to one clip."); const { list, note } = chosen(k, target.clip, true); return k.done({ clips: changed(k.s.clips, mapOf(list.map((c) => { const o = fn(c, FIELDS.clip); return lines && o.lines ? relined(k, c, o.lines) : o.mods ? hung(k, c, put(c, o)) : put(c, o); }))) }, undefined, note);
}
/** The least and the most, and the name, of what a record has itself besides its effects: volume, pan (not the master), pitch (only a clip). null when it has no such thing. */
function ownLimits(r, key) { return key === "volume" ? [...LIMITS.volume, "Volume"] : key === "pan" && "pan" in r ? [...LIMITS.pan, "Pan"] : key === "pitch" && "file" in r ? [...LIMITS.pitch, "Pitch"] : null; }
/** What a line of this record moves: { a, b, name, first: its value without a line, some: a choice from a list, at: its value by a line }. */
function movedBy(r, key) {
	const own = ownLimits(r, key); if (own) return { a: own[0], b: own[1], name: own[2], first: 0, some: false, at: lineAt }; if (!key.includes(".")) no(key === "pan" ? "The master has no pan." : "Only a clip has a pitch.");
	const p = paramOf(r.fx, r.mods, key) ?? no(`There is no ${key} here that a line could move.`), id = key.split(".")[0], of = r.fx.find((x) => x.id === id) ?? r.mods.find((x) => x.id === id); return { a: p[2], b: p[3], name: p[1], first: of[p[0]], some: Array.isArray(p[6]), at: (l, t) => paramLineAt(p, l, t) };
}
/** What of a record's lines and modulators doesn't fit its effects, as a sentence, or null. */
function oddPart(r) {
	for (const key in r.lines) { if (!key.includes(".")) continue; const p = paramOf(r.fx, r.mods, key); if (!p) return `There is no ${key} here that a line could move.`; if (r.lines[key].some((x) => x[1] < p[2] || x[1] > p[3])) return `${p[1]} must be a number from ${p[2]} to ${p[3]}.`; }
	for (const m of r.mods) for (const [key] of m.to) if (!aims(r, m, key)) return `There is no ${key} here that a modulator could move.`; return oddModsIn(r);
}
/** Why its modulators can't work together, as a sentence, or null. */
function oddModsIn(r) { const odd = oddMods(r.mods); return odd && `That way it ${odd}.`; }
/** Whether a modulator of this record can move that. */
function aims(r, m, key) { return key.includes(".") ? !key.startsWith(`${m.id}.`) && paramOf(r.fx, r.mods, key) !== null : ownLimits(r, key) !== null; }
/** These new fields of a record, and with them its lines and modulators without what names an effect or a modulator that isn't there any more. */
function tidy(r, fields) {
	const n = { ...r, ...fields }, lines = Object.fromEntries(Object.entries(n.lines).filter(([key]) => !key.includes(".") || paramOf(n.fx, n.mods, key)));
	return { ...fields, lines, mods: each(n.mods, (m) => m.to.every(([key]) => aims(n, m, key)) ? m : { ...m, to: m.to.filter(([key]) => aims(n, m, key)) }) };
}
const keyOf = (key) => typeof key === "string" && (["volume", "pan", "pitch"].includes(key) || /^[A-Za-z][A-Za-z0-9]{0,23}\.[A-Za-z][A-Za-z0-9]{0,15}$/.test(key)) ? key : no("A line is for volume, pan, the pitch of a clip, or a parameter such as x1.freq."), placeIn = (v) => whole(v, -LIMITS.samples, LIMITS.samples, "The place");
/** The lines of a record with this one in it, checked; without it when it has no points. */
const withLine = (r, key, points) => {
	const { [key]: _, ...rest } = r.lines; if (!points.length) return { lines: rest }; const { a, b, name, some } = movedBy(r, key), l = some ? points.map((p) => [p[0], Math.round(p[1]), p[2]]) : points;
	if (l.some((p) => typeof p[1] !== "number" || !(p[1] >= a && p[1] <= b))) no(`${name} must be a number from ${a} to ${b}.`); return { lines: { ...rest, ...good(FIELDS.clip, "lines", { [key]: l }) } };
};
export const setLine = edit((doc, target, key, points) => {
	keyOf(key); const by = new Map(); for (const p of points === null || points === undefined ? [] : Array.isArray(points) ? points : no("A line is a list of points.")) { if (!Array.isArray(p)) no("A point is [place, value, shape]."); const t = placeIn(p[0]); by.set(t, [t, p[1], p[2] ?? "line"]); } const l = [...by.values()].sort((a, b) => a[0] - b[0]); return onTarget(desk(doc), target, (r) => { movedBy(r, key); return withLine(r, key, l); }, true);
});
export const addPoint = edit((doc, target, key, place, value, shape) => {
	keyOf(key); const t = placeIn(place); let index; const r = onTarget(desk(doc), target, (r) => { const l = [...r.lines[key] ?? []], i = l.findLastIndex((p) => p[0] <= t), to = movedBy(r, key), p = [t, value ?? to.at(l, t) ?? to.first, shape ?? l[i]?.[2] ?? (to.some ? "hold" : "line")]; if (l[i]?.[0] === t) l[index = i] = p; else l.splice(index = i + 1, 0, p); return withLine(r, key, l); }, true); return { ...r, index };
});
const pointAt = (l, i) => (Number.isInteger(i) ? l?.[i] : undefined) ?? no("That point is not there any more.");
export const movePoint = edit((doc, target, key, index, { at, value, shape } = {}) => {
	keyOf(key); if (shape !== undefined && !SHAPES.includes(shape)) no(`The shape must be ${SHAPES.join(", ")}.`); if (value !== undefined && (typeof value !== "number" || Number.isNaN(value))) no("The value must be a number.");
	const r = onTarget(desk(doc), target, (r) => { const l = r.lines[key], p = pointAt(l, index), { a, b } = movedBy(r, key), t = at === undefined ? p[0] : Math.min((l[index + 1]?.[0] ?? LIMITS.samples + 1) - 1, Math.max((l[index - 1]?.[0] ?? -LIMITS.samples - 1) + 1, placeIn(at))); return withLine(r, key, l.map((x) => x === p ? [t, value === undefined ? p[1] : clamp(value, [a, b]), shape ?? p[2]] : x)); }, true); return { ...r, index };
});
export const removePoint = edit((doc, target, key, index) => { keyOf(key); return onTarget(desk(doc), target, (r) => { const l = r.lines[key], gone = new Set(listOf(index)); for (const i of gone) pointAt(l, i); return gone.size ? withLine(r, key, l.filter((_, i) => !gone.has(i))) : {}; }, true); });

/** The values of an effect or a modulator, checked one by one; `what` is its entry in FX or MODS. `from`: the track or bus it listens to, null for its own sound. */
function valuesOf(k, what, values) {
	const o = {}; for (const [x, v] of Object.entries(values ?? {})) {
		if (v === undefined) continue; if (x === "on") { if (typeof v !== "boolean") no("On must be true or false."); o.on = v; continue; } if (x === "from" && what.listens) { o.from = v === null ? null : k.track(v).id; continue; }
		const p = what.params.find((q) => q[0] === x) ?? no(x === "from" ? `${what.name} can't listen to another track.` : `${what.name} has no ${x}.`), some = Array.isArray(p[6]);
		if (typeof v !== "number" || !(v >= p[2] && v <= p[3]) || some && !Number.isInteger(v)) no(`${p[1]} must be a ${some ? "whole number" : "number"} from ${p[2]} to ${p[3]}.`); o[x] = v + 0;
	} return o;
}
function roomFor(l, n) { if (l.length + n > FX_MOST) no(`At most ${FX_MOST} effects go after each other.`); }
/** Free ids for the effects ("x") or modulators ("m") of a record: a line names either by its id, so no two may share one. */
function freeIn(r, letter) { return names([...r.fx, ...r.mods], letter); }
export const addFx = edit((doc, target, kind, { place, ...values } = {}) => {
	if (!known(FX, kind)) no(`The effect must be ${Object.keys(FX).join(", ")}.`); const k = desk(doc), v = valuesOf(k, FX[kind], values); let fx; const r = onTarget(k, target, (r) => { roomFor(r.fx, 1); const id = freeIn(r, "x")(), l = [...r.fx]; fx ??= id; l.splice(place === undefined || place === null ? l.length : whole(place, 0, l.length, "The place"), 0, { ...newFx(id, kind), ...v }); return { fx: l }; }); return { ...r, fx };
});
/** Changes the list ("fx" or "mods") of a record that has these; of several clips those without them stay as they are, unless none has them. What named one that went, goes too. */
function withRecords(doc, field, target, ids, fn) {
	let found = false; const k = desk(doc), want = new Set(listOf(ids)), r = onTarget(k, target, (r) => { const l = r[field].filter((x) => want.has(x.id)); if (!l.length) return {}; found = true; return tidy(r, { [field]: fn(r[field], l, r, k) }); });
	return found ? r : no(`That ${field === "fx" ? "effect" : "modulator"} is not there any more.`);
}
const withFx = (doc, target, fx, fn) => withRecords(doc, "fx", target, fx, fn);
export const setFx = edit((doc, target, fx, values) => withFx(doc, target, fx, (l, [f], r, k) => l.map((x) => x === f ? { ...f, ...valuesOf(k, FX[f.kind], values) } : x)));
export const moveFx = edit((doc, target, fx, place) => withFx(doc, target, fx, (l, [f]) => { const n = l.filter((x) => x !== f); n.splice(whole(place, 0, n.length, "The place"), 0, f); return n; }));
export const removeFx = edit((doc, target, fx) => withFx(doc, target, fx, (l, gone) => l.filter((x) => !gone.includes(x))));
const recordOf = (k, target) => target?.master === true ? k.s.master : target?.track !== undefined ? k.track(target.track) : k.s.clips.find((c) => c.id === listOf(target?.clip)[0]) ?? no("That clip is not there any more.");
/** All effects of one behind those of another, with their lines and the modulators that move them, under new ids. A line of a clip counts from the clip's start, one of a track from the start of the document. */
export const copyFx = edit((doc, from, to) => {
	const k = desk(doc), source = recordOf(k, from), { fx, mods: all, lines } = source; if (!fx.length) no("There are no effects to copy.");
	const keep = new Set(fx.map((f) => f.id)); let mods = []; for (let n = -1; n !== mods.length;) { n = mods.length; mods = all.filter((m) => m.to.some(([key]) => keep.has(key.split(".")[0]))); for (const m of mods) keep.add(m.id); }
	const zero = (target, r) => target.clip === undefined ? 0 : r.at, start = zero(from, source); return onTarget(k, to, (r) => {
		roomFor(r.fx, fx.length); if (r.mods.length + mods.length > MODS_MOST) no(`At most ${MODS_MOST} modulators fit here.`);
		const x = freeIn(r, "x"), m = freeIn(r, "m"), id = new Map([...fx.map((f) => [f.id, x()]), ...mods.map((y) => [y.id, m()])]), named = (key) => { const [a, b] = key.split("."); return b !== undefined && id.has(a) ? `${id.get(a)}.${b}` : null; }, own = {};
		for (const key in lines) { const n = named(key); if (n) own[n] = lines[key]; }
		return { fx: [...r.fx, ...fx.map((f) => ({ ...f, id: id.get(f.id) }))], mods: [...r.mods, ...mods.map((y) => ({ ...y, id: id.get(y.id), to: y.to.map(([key, n]) => [named(key), n]).filter(([key]) => key) }))], lines: { ...r.lines, ...shifted(own, start - zero(to, r)) } };
	});
});

const PRESET = { clip: ["speed", "pitch", "keepPitch", "reverse", "volume", "pan", "side", "fadeIn", "fadeOut", "fadeInCurve", "fadeOutCurve", "vary", "fx", "lines", "mods"], track: ["volume", "pan", "fx", "mods"], master: ["volume", "limiter", "ceiling", "fx", "mods"] }, kindOf = (target) => target?.master === true ? "master" : target?.track !== undefined ? "track" : "clip";
export function toPreset(doc, what, name = "Preset") { const target = isObj(what) ? what : { clip: what }, of = kindOf(target); try { const k = desk(doc), r = recordOf(k, target), listens = listened(k, [r]); return { version: 1, name: String(name).slice(0, 200), of, fields: Object.fromEntries(PRESET[of].filter((x) => x !== "mods" || r.mods.length).map((x) => [x, r[x]])), ...listens.length && { listens } }; } catch (e) { if (e instanceof No) return null; throw e; } }
const bends = (mods) => mods.some((m) => m.on && m.to.some(([key, v]) => key === "pitch" && v !== 0));
/** A clip's own modulators of the pitch, with what moves those and their lines, beside the new effects, modulators and lines `n` it gets: under free names, and moving nothing else. */
function withBend(c, n) {
	const keep = new Set(c.mods.filter((m) => bends([m])).map((m) => m.id)); for (let more = true; more;) { more = false; for (const m of c.mods) if (!keep.has(m.id) && m.to.some(([key]) => keep.has(key.split(".")[0]))) { keep.add(m.id); more = true; } }
	const free = freeIn(n, "m"), as = new Map([...keep].map((id) => [id, free()])), key_ = (key) => { const [id, p] = key.split("."); return p === undefined ? key : `${as.get(id)}.${p}`; }, own = c.mods.filter((m) => keep.has(m.id)).map((m) => ({ ...m, id: as.get(m.id), to: m.to.filter(([key]) => key === "pitch" || keep.has(key.split(".")[0])).map(([key, v]) => [key_(key), v]) }));
	if (n.mods.length + own.length > MODS_MOST) no(`At most ${MODS_MOST} modulators fit here.`);
	return { ...n, mods: [...n.mods, ...own], lines: { ...n.lines, ...Object.fromEntries(Object.entries(c.lines).filter(([key]) => key.includes(".") && keep.has(key.split(".")[0])).map(([key, l]) => [key_(key), l])) } };
}
/** `still`: on clips, what the preset only has as every clip begins (speed 1 and pitch 0, not reversed, no line or modulator of the pitch) is left as it is there, so place, length and direction change only when the preset was saved with that. Modulators of the pitch never change place, length and trim. */
export const fromPreset = edit((doc, what, preset, { still = false } = {}) => {
	if (!isObj(preset) || preset.version !== 1 || !known(PRESET, preset.of) || !isObj(preset.fields)) no("That is no preset of this version."); const target = isObj(what) ? what : { clip: what }, to = kindOf(target), o = {};
	for (const x of Object.keys(preset.fields)) { if (!PRESET[preset.of].includes(x)) no(`A preset holds no ${x.slice(0, 60)}.`); const v = good(FIELDS[preset.of], x, preset.fields[x]); if (PRESET[to].includes(x)) o[x] = v; }
	const calm = still === true && to === "clip"; if (calm) { if ((o.speed ?? 1) === 1 && (o.pitch ?? 0) === 0) for (const x of ["speed", "pitch", "keepPitch"]) delete o[x]; if (o.reverse === false) delete o.reverse; }
	const k = desk(doc), lost = new Set(); if (o.fx) { o.fx = ears(k, o.fx, preset.listens, lost); o.mods ??= []; } if (o.mods) o.mods = ears(k, o.mods, preset.listens, lost); const gone = lost.size ? LOST : undefined;
	/** The effects, modulators and lines it has then: other effects take the lines of the old ones with them, also where an id is the same. */
	const whole = (r) => {
		if (!o.fx && !o.mods && !o.lines) return {}; const own = Object.fromEntries(Object.entries(r.lines).filter(([key]) => !o.fx || !key.includes("."))), m = tidy(r, { ...o.fx && { fx: o.fx }, mods: o.mods ?? r.mods, lines: calm && o.lines && r.lines.pitch && !o.lines.pitch ? { ...o.lines, pitch: r.lines.pitch } : o.lines ?? own }), n = calm && o.mods && !bends(o.mods) && bends(r.mods) && !o.lines?.pitch?.length ? withBend(r, { fx: r.fx, ...m }) : m, why = oddPart({ ...r, ...n }); if (why) no(why); return n;
	};
	if (to !== "clip") { const r = onTarget(k, target, (r) => ({ ...o, ...whole(r) })); return { ...r, note: both(r.note, gone) }; }
	const { list, note } = chosen(k, target.clip, true); let short; const made = list.map((c) => {
		const { speed, pitch, keepPitch, reverse: back, fadeIn, fadeOut, vary: v, side, lines: _, mods: __, fx: ___, ...rest } = o, { lines, ...more } = whole(c); let n = put(c, { ...rest, ...v !== undefined && { vary: v && c.file !== null ? { ...v, seed: seedFor(c.id, v.seed) } : null }, ...side && c.file !== null && { side: k.files.get(c.file).channels === 2 ? side : "both" } });
		if (back !== undefined) n = turnedRound(k, n, back, true); const x = sped(k, n, { speed, pitch, keepPitch }); if (x === null) short = SHORT; else n = x; if (lines) { const m = put(n, { ...more, lines }); n = calm && bends(m.mods) && same(n.lines.pitch, m.lines.pitch) ? m : hung(k, n, m); } return eased(put(n, { fadeIn: fadeIn ?? n.fadeIn, fadeOut: fadeOut ?? n.fadeOut }));
	});
	return k.done({ clips: changed(k.s.clips, mapOf(made)) }, idsOf(list), both(note, short, gone));
});
/** A clip that got other lines or modulators, which hang on its start, as `n`: with another way of its pitch it covers the same stretch of its sound in another time, its hit where it was. */
function hung(k, c, n) {
	if (n === c || c.file === null || !bent(c) && !bent(n) || same(c.lines.pitch, n.lines.pitch) && Math.abs(covers(c) - covers(n)) < 1e-6) return n;
	const { frames } = k.files.get(c.file), hi = c.from + covers(c), { gone, when } = pace(n), length = Math.min(LIMITS.samples, Math.round(when(hi - c.from)), Math.floor(when(c.reverse ? hi : frames - c.from) + 1e-6)); if (!(length >= 1)) no("At that pitch nothing would be left of the sound.");
	return onHit(k, eased({ ...n, length, from: c.reverse ? Math.max(0, hi - gone(length)) : c.from }), c.at + hitIn(k, c));
}

// --- patterns ---
const PATTERN_SET = ["name", "steps", "unit", "every", "swing"], ROW_SET = ["name", "file", "volume", "pan", "pitch", "speed", "keepPitch", "from", "length", "hit", "choke", "mute", "solo", "vary"], ROWS = `A pattern has ${LIMITS.rows} rows at most.`;
/** Steps as they come (a number, a list, or named fields) in the shape a row keeps them. */
function stepsOf(steps) {
	const by = new Map(); for (const x of Array.isArray(steps) ? steps : no("The steps must be a list.")) { const l = Array.isArray(x) ? x : isObj(x) ? [x.i, x.volume ?? 0, x.pan ?? 0, x.pitch ?? 0, x.shift ?? 0] : [x]; if (!Number.isInteger(l[0]) || l[0] < 0 || l[0] >= LIMITS.steps) no(`A step must be a whole number from 0 to ${LIMITS.steps - 1}.`); by.set(l[0], l); }
	return good(FIELDS.row, "steps", [...by.values()].sort((a, b) => a[0] - b[0]));
}
function patternOfGiven(k, given) {
	const { files, ...rest } = given ?? {}; let i = 1; while (k.s.patterns.some((p) => p.name === `Pattern ${i}`)) i++; const p = make("pattern", { id: names(k.s.patterns, "p")(), name: `Pattern ${i}` }), next = names([], "r"), list = listOf(files); if (list.length > LIMITS.rows) no(ROWS); if (blank(rest.name)) rest.name = undefined;
	return { ...p, ...fieldsOf(FIELDS.pattern, rest, PATTERN_SET, p), rows: list.map((f) => make("row", { id: next(), file: k.file(f).id })) };
}
export const addPattern = edit((doc, given) => { const k = desk(doc), p = patternOfGiven(k, given); return k.done({ patterns: [...k.s.patterns, p] }, undefined, undefined, { pattern: p.id }); });
export const removePattern = edit((doc, pattern) => { const k = desk(doc), p = k.pattern(pattern), gone = k.s.clips.filter((c) => c.pattern === p.id); if (gone.some((c) => k.locked.has(c.track))) no("A clip of this pattern is on a locked track."); return k.done({ patterns: k.s.patterns.filter((x) => x !== p), clips: gone.length ? without(k, gone) : k.s.clips }); });
const onPattern = (k, p, fields, more) => k.done({ patterns: each(k.s.patterns, (x) => x === p ? put(p, fields) : x) }, undefined, undefined, more);
export const setPattern = edit((doc, pattern, fields) => {
	const k = desk(doc), p = k.pattern(pattern); if (blank(fields?.name)) no("A pattern needs a name."); const n = put(p, fieldsOf(FIELDS.pattern, fields, PATTERN_SET, p)), was = longOf(p, k.fps), now = longOf(n, k.fps);
	const clips = was === now ? k.s.clips : each(k.s.clips, (c) => { if (c.pattern !== p.id || c.from !== 0 || k.locked.has(c.track)) return c; const m = Math.round(c.length / was); return m < 1 || Math.abs(c.length - m * was) > 1 ? c : eased(put(c, { length: Math.min(LIMITS.samples, Math.max(1, Math.round(m * now))) })); }); return k.done({ patterns: each(k.s.patterns, (x) => x === p ? n : x), clips });
});
const rowOf = (p, id) => p.rows.find((r) => r.id === id) ?? no("That row is not there any more.");
function rowFields(k, r, given, add) {
	const o = fieldsOf(FIELDS.row, given, ROW_SET, r, add); if (o.file !== undefined) k.file(o.file); const f = k.files.get(o.file ?? r.file); if (o.vary && given.vary.seed === undefined) o.vary = { ...o.vary, seed: seedFor(r.id, r.vary?.seed ?? 0) };
	if (o.file !== undefined && o.file !== r.file) for (const [x, v] of [["from", 0], ["length", null], ["hit", null]]) o[x] ??= v; if ((o.from ?? r.from) >= f.frames) no("The sound of the row is not that long."); return o;
}
export const addRow = edit((doc, pattern, given) => { const k = desk(doc), p = k.pattern(pattern), { steps, ...rest } = isObj(given) ? given : { file: given }; if (rest.file === undefined) no("A row needs a sound."); if (p.rows.length >= LIMITS.rows) no(ROWS); const r = make("row", { id: names(p.rows, "r")(), file: k.file(rest.file).id }); return onPattern(k, p, { rows: [...p.rows, { ...r, ...rowFields(k, r, rest), steps: steps === undefined ? [] : stepsOf(steps) }] }, { row: r.id }); });
/** One row changed; `fn` gives the fields that are new. */
const onRow = (doc, pattern, row, fn, others = (x) => x) => { const k = desk(doc), p = k.pattern(pattern), r = rowOf(p, row), n = put(r, fn(r, p, k)); return onPattern(k, p, { rows: each(p.rows, (x) => x === r ? n : others(x, n)) }); };
export const setRow = edit((doc, pattern, row, fields, { add = false, only = false } = {}) => onRow(doc, pattern, row, (r, p, k) => rowFields(k, r, fields, add), (x) => only && fields.solo === true ? put(x, { solo: false }) : x));
export const removeRow = edit((doc, pattern, row) => { const k = desk(doc), p = k.pattern(pattern), r = rowOf(p, row); return onPattern(k, p, { rows: p.rows.filter((x) => x !== r) }); });
export const moveRow = edit((doc, pattern, row, place) => { const k = desk(doc), p = k.pattern(pattern), r = rowOf(p, row), l = p.rows.filter((x) => x !== r); l.splice(whole(place, 0, l.length, "The place"), 0, r); return onPattern(k, p, { rows: l }); });
export const setSteps = edit((doc, pattern, row, steps) => onRow(doc, pattern, row, () => ({ steps: stepsOf(steps) })));
export const setStep = edit((doc, pattern, row, i, fields) => onRow(doc, pattern, row, (r) => {
	const had = r.steps.find((x) => x.i === i), rest = r.steps.filter((x) => x !== had), { on, ...v } = fields ?? {}; for (const x of Object.keys(v)) if (!["volume", "pan", "pitch", "shift"].includes(x)) no(`A step has no ${x}.`); if (on !== undefined && typeof on !== "boolean") no("On must be true or false."); const want = on ?? (Object.keys(v).length > 0 || !had); return { steps: stepsOf(want ? [...rest, { ...had, i, ...v }] : rest) };
}));
export const fillSteps = edit((doc, pattern, row, every, { offset = 0 } = {}) => onRow(doc, pattern, row, (r, p) => { const n = whole(every, 1, LIMITS.steps, "The distance"), had = new Map(r.steps.map((x) => [x.i, x])), l = []; for (let i = (whole(offset, -LIMITS.steps, LIMITS.steps, "The first step") % n + n) % n; i < p.steps; i += n) l.push(had.get(i) ?? i); return { steps: stepsOf(l) }; }));
export const rotateSteps = edit((doc, pattern, row, by) => onRow(doc, pattern, row, (r, p) => { const n = whole(by, -LIMITS.steps, LIMITS.steps, "The distance"); return { steps: r.steps.map((x) => x.i < p.steps ? { ...x, i: ((x.i + n) % p.steps + p.steps) % p.steps } : x).sort((a, b) => a.i - b.i) }; }));
const SWAY = { volume: 24, pan: 100, pitch: 48, shift: 50 };
export const randomSteps = edit((doc, pattern, row, { seed = 1, chance: often = .5, keep = false, ...by } = {}) => onRow(doc, pattern, row, (r, p) => {
	const next = chance(seed); if (typeof often !== "number" || !(often >= 0 && often <= 1)) no("The chance must be a number from 0 to 1."); for (const x of Object.keys(by)) { if (!Object.hasOwn(SWAY, x)) no(`A step has no ${x}.`); if (by[x] !== undefined && (typeof by[x] !== "number" || !(by[x] >= 0 && by[x] <= SWAY[x]))) no(`${x[0].toUpperCase()}${x.slice(1)} must be a number from 0 to ${SWAY[x]}.`); }
	const had = new Map(r.steps.map((x) => [x.i, x])), l = r.steps.filter((x) => x.i >= p.steps); for (let i = 0; i < p.steps; i++) { const on = next() < often, v = {}; for (const x in SWAY) { const n = 2 * next() - 1; v[x] = by[x] === undefined ? had.get(i)?.[x] ?? 0 : Math.round(n * by[x] * 10) / 10 + 0; } if (keep ? had.has(i) : on) l.push({ i, ...v }); } return { steps: stepsOf(l) };
}));
export const clipFromPattern = (doc, pattern, given = {}) => addClip(doc, { ...given, file: undefined, pattern });
export const makeUnique = edit((doc, ids, { alone } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone), patterns = [...k.s.patterns], next = names(patterns, "p"), to = new Map(), mine = new Set(idsOf(list)); let made; if (list.every((c) => c.pattern === null)) no("Only a clip with a pattern can be made unique.");
	for (const id of new Set(list.map((c) => c.pattern).filter(Boolean))) { if (!k.s.clips.some((c) => c.pattern === id && !mine.has(c.id))) continue; const p = k.patterns.get(id), n = { ...p, id: next(), name: freeName(patterns, p.name) }; patterns.push(n); made ??= n.id; for (const c of list) if (c.pattern === id) to.set(c.id, { ...c, pattern: n.id }); }
	return to.size ? k.done({ patterns, clips: changed(k.s.clips, to) }, idsOf(list), note, { pattern: made }) : { doc, ids: undefined, note: "No other clip uses this pattern." };
});
export const breakPattern = edit((doc, ids, { rows: apart = false, alone } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone), mine = list.filter((c) => c.pattern !== null), to = new Map(), made = [], tracks = [...k.s.tracks]; if (!mine.length) no("Only a clip with a pattern can be broken up."); let left = 0;
	for (const c of mine) {
		const p = k.patterns.get(c.pattern), voices = voicesOf(k.s, c, k.fps), own = [], lanes = new Map([[p.rows[0]?.id, c.track]]); if (k.s.clips.length + voices.length + made.length > LIMITS.clips) tooMany(); if (!voices.length) no("No step of this pattern is played there.");
		let x = c; if (x.fadeIn) x = drawn(x, false); if (x.fadeOut) x = drawn(x, true); // the fades and lines of the clip lie over all its steps
		for (const v of voices) {
			const [, rowId, , i] = v.key.split("."), r = p.rows.find((y) => y.id === rowId), s = r.steps.find((y) => y.i === Number(i)), f = k.files.get(v.file), pitch = v.stretch ? v.stretch.pitch : r.vary === null ? r.pitch + s.pitch + c.pitch : 12 * Math.log2(v.rate / r.speed), t = { ...tuned(r.speed, pitch, r.keepPitch), keepPitch: r.keepPitch }, n = rateOf(t), start = n === v.rate ? v.start : v.hit - (v.hit - v.start) * v.rate / n;
			const at = Math.max(0, Math.ceil(start - 1e-6)), from = v.from + Math.max(0, at - start) * n, length = Math.min(v.stop === null ? Infinity : Math.round(v.stop) - at, Math.ceil(start + (v.to - v.from) / n - at - 1e-6), fits(f.frames, from, n)); if (!(length >= 1) || at > LIMITS.samples) { left++; continue; }
			if (apart && !lanes.has(r.id)) { const l = { ...tracks.find((y) => y.id === c.track), id: madeTrack(k, tracks, "sound").id, name: (r.name || f.name).slice(0, 200) }; tracks.splice(tracks.findIndex((y) => y.id === [...lanes.values()].at(-1)) + 1, 0, l); lanes.set(r.id, l.id); }
			const a = at - c.at, lines = {}; for (const key in x.lines) lines[key] = between(x.lines[key], a, a + length, false, false);
			let y = make("clip", { id: k.clip(), track: apart ? lanes.get(r.id) : c.track, file: v.file, at, length, from, ...t, volume: clamp(v.volume, LIMITS.volume), pan: v.pan, hit: r.hit, name: r.name, mute: c.mute, fx: c.fx, mods: c.mods, lines });
			if (bent(y)) { y = laid(k, y, v.hit - at, hitPlace(f, v.from, v.to, r.hit), v.from, v.to); if (y !== null && v.stop !== null && endOf(y) > v.stop) y = Math.round(v.stop) > y.at ? part(k, y, 0, Math.min(y.length, Math.round(v.stop) - y.at)) : null; if (y === null) { left++; continue; } }
			own.push(y);
		}
		if (!own.length) no("The steps of this pattern are too short to be clips."); for (const o of own) made.push(o); to.set(c.id, own);
	}
	return k.done({ tracks: tracks.length > k.s.tracks.length ? tracks : k.s.tracks, clips: changed(k.s.clips, to) }, idsOf(made), both(note, left ? "Some steps were too short to be clips." : undefined, mine.some((c) => c.mods.some((m) => m.on && m.to.length)) ? "Each of the clips has the modulators for itself now, so they begin anew with every step." : undefined));
});
export const patternFromClips = edit((doc, ids, { name, alone } = {}) => {
	const k = desk(doc), { list, note } = chosen(k, ids, alone), mine = list.filter((c) => c.file !== null && !c.reverse && covers(c) >= 1); if (!mine.length) no("Only clips with a sound, played forwards, can go into a pattern."); const at = new Map(mine.map((c) => [c.id, c.at + hitIn(k, c)])), sorted = [...mine].sort((a, b) => at.get(a.id) - at.get(b.id)), zero = frameSample(frameOf(at.get(sorted[0].id), k.fps), k.fps); if (zero > LIMITS.samples) late();
	const far = (c) => Math.max(0, (at.get(c.id) - zero) * k.fps / RATE), gcd = (a, b) => b ? gcd(b, a % b) : a, last = far(sorted.at(-1)); let every = sorted.reduce((n, c) => gcd(n, Math.round(far(c))), 0) || 1; if (last / every > LIMITS.steps - 1) every = Math.ceil(last / (LIMITS.steps - 1.5)); if (every > 999) no("Those clips lie too far apart for one pattern.");
	const made = [], by = new Map(), lost = new Set(), next = names([], "r"); for (const c of sorted) {
		const long = covers(c), i = Math.round(far(c) / every), step = { i, volume: c.volume, pan: c.pan, pitch: c.pitch, shift: clamp((far(c) / every - i) * 100, [-50, 50]) }, key = JSON.stringify([c.file, c.from, long, c.speed, c.keepPitch, c.hit, c.mute, c.name, c.vary && [c.vary.pitch, c.vary.volume]]); if (c.fadeIn || c.fadeOut) lost.add("fades"); if (c.side !== "both") lost.add("sides"); if (Object.keys(c.lines).length) lost.add("lines"); if (c.fx.length) lost.add("effects"); if (c.mods.length) lost.add("modulators");
		const had = by.get(key) ?? [], r = had.find((x) => !x.steps.some((y) => y.i === i)); if (r) { r.steps.push(step); continue; } if (made.length >= LIMITS.rows) no(`${ROWS.slice(0, -1)}, and these clips need more.`);
		const n = make("row", { id: next(), file: c.file, name: c.name, from: c.from, length: c.from === 0 && k.files.get(c.file).frames - long < 1 ? null : long, speed: c.speed, keepPitch: c.keepPitch, hit: c.hit, mute: c.mute, vary: c.vary, steps: [step] }); made.push(n); by.set(key, [...had, n]);
	}
	const p = { ...patternOfGiven(k, { name: name ?? undefined, steps: made.reduce((n, r) => Math.max(n, r.steps.at(-1).i), 0) + 1, every }), rows: made }; k.patterns.set(p.id, p); const c = make("clip", { id: k.clip(), track: sorted[0].track, pattern: p.id, at: zero, length: Math.max(1, Math.min(LIMITS.samples, Math.round(longOf(p, k.fps)))) });
	return k.done({ patterns: [...k.s.patterns, p], clips: [...without(k, mine), c] }, [c.id], both(note, mine.length < list.length ? "Clips that are played backwards or hold a pattern stayed as they are." : undefined, lost.size ? `The steps of a pattern have no ${[...lost].join(", ")}: these were left out.` : undefined), { pattern: p.id });
});

// --- to look things up ---
export function family(doc, ids, alone = false) { try { return idsOf(chosen(desk(doc), ids, alone, { locked: true }).list); } catch (e) { if (e instanceof No) return []; throw e; } }
const quick = new WeakMap();
/** As hitOf, but quick when it is asked for thousands of clips of one document. */
export function hitAt(doc, clip) { const s = soundOf(doc); let files = quick.get(s.files); if (!files) quick.set(s.files, files = new Map(s.files.map((f) => [f.id, f]))); return clip.at + hitIn({ files }, clip); }
export const clipsIn = (doc, { from = 0, to = Infinity, tracks = null } = {}) => { const t = tracks && new Set(listOf(tracks)); return soundOf(doc).clips.filter((c) => c.at < to && endOf(c) > from && (!t || t.has(c.track))).map((c) => c.id); };
/** When the picture has keys, all of them or those of some rows: [{ at, prop }] in order, each place once. */
export function keyTimes(doc, rows = null) {
	const by = new Map(), want = rows === null ? null : listOf(rows), add = (t, prop) => { const at = Math.round(t * RATE); if (!by.has(at)) by.set(at, prop); }, mine = (prop) => !want || want.some((r) => typeof r === "string" && (prop === r || prop.startsWith(`${r}.`)));
	for (const prop in doc.tracks) if (mine(prop)) for (const x of doc.tracks[prop]) add(x.t, prop); if (doc.handTrack?.length && mine("Weapon.hand")) for (const x of doc.handTrack) add(x.t, "Weapon.hand"); for (const l of doc.layers ?? []) if (Array.isArray(l.cels) && mine(`${l.id}.frames`)) for (const x of l.cels) add(x.t, `${l.id}.frames`);
	return [...by].sort((a, b) => a[0] - b[0]).map(([at, prop]) => ({ at, prop }));
}

// --- snap ---
const RANK = ["hit", "key", "marker", "playhead", "start", "end", "area"];
export function snapPoints(doc, { frames = false, clips = false, hits = false, keys = false, markers = false, playhead = null, area = false, except = [] } = {}) {
	const s = soundOf(doc), out = new Set(listOf(except)), l = [], add = (at, kind, id, name) => l.push({ at: Math.round(at), kind, id, name });
	if (clips || hits) for (const c of s.clips) if (!out.has(c.id)) { if (clips) { add(c.at, "start", c.id, c.name); add(endOf(c), "end", c.id, c.name); } if (hits && c.file !== null) add(hitAt(doc, c), "hit", c.id, c.name); }
	if (keys) for (const x of keyTimes(doc, keys === true ? null : keys)) add(x.at, "key", x.prop, x.prop); if (markers) for (const m of doc.markers ?? []) { add(m.t * RATE, "marker", undefined, m.name); if (m.length > 0) add((m.t + m.length) * RATE, "marker", undefined, m.name); }
	if (typeof playhead === "number") add(playhead, "playhead"); if (area) for (const t of doc.comp.workArea) add(t * RATE, "area"); l.sort((a, b) => a.at - b.at || RANK.indexOf(a.kind) - RANK.indexOf(b.kind)); return { list: l.filter((x, i) => i === 0 || x.at !== l[i - 1].at), fps: frames ? doc.comp.fps : null };
}
export function snapMovers(doc, ids, { alone = false } = {}) {
	const by = mapOf(soundOf(doc).clips), l = family(doc, ids, alone).map((id) => by.get(id)); if (!l.length) return []; const [c] = l, o = [{ at: hitAt(doc, c), what: "hit" }, { at: c.at, what: "start" }, { at: endOf(c), what: "end" }]; let a = Infinity, b = 0; for (const x of l) { a = Math.min(a, x.at); b = Math.max(b, endOf(x)); } if (a !== c.at) o.push({ at: a, what: "start" }); if (b !== endOf(c)) o.push({ at: b, what: "end" }); return o;
}
export function snap(doc, what, { points = { list: [], fps: null }, within = 960, by = 0 } = {}) {
	const movers = typeof what === "number" ? [{ at: what, what: null }] : what, { list, fps } = points; let best = null, far = Infinity;
	const look = (p, m, x) => { const d = Math.abs(p.at - x); if (d <= within && d < far - 1e-6) { far = d; best = { at: p.at, by: Math.round(p.at - m.at) + 0, point: p, what: m.what }; } };
	// a key, a marker or another clip in reach goes before a plain frame: zoomed out, some frame would always be nearer
	for (const m of movers) { const x = m.at + by; let a = 0, b = list.length; while (a < b) { const n = a + b >> 1; if (list[n].at < x) a = n + 1; else b = n; } if (a < list.length) look(list[a], m, x); if (a > 0) look(list[a - 1], m, x); }
	if (best === null && fps !== null) for (const m of movers) { const x = m.at + by; look({ at: frameSample(Math.max(0, Math.round(x * fps / RATE)), fps), kind: "frame" }, m, x); }
	return best ?? { at: (movers[0]?.at ?? 0) + by, by, point: null, what: null };
}
