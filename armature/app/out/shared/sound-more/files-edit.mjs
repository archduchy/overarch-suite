// Edits for sounds that are made in the app (docs/180-files.md): a made sound comes into a document, or takes the place of the one it was made from. Pure, built with the kit of sound-edit.mjs.
import { FIELDS, LIMITS, endOf, heard, hitOf, out, parse, rateOf, record, soundOf, spanOf } from "../sound.mjs";
import { kit, addFile, addTrack, addClip, removeClips, removeTrack, setClip, cut } from "../sound-edit.mjs";
import { isSource } from "./sources.mjs";

const { edit, no, good, put, each, mapOf, changed, desk, names, rowsOf } = kit, EDGE = 1, idsOf = (list) => list.map((c) => c.id);
const sentence = (t) => { const x = t.replace(/^\./, ""); return `${x[0].toUpperCase()}${x.slice(1)}.`; }, fits = (frames, from, r) => Math.min(LIMITS.samples, Math.floor((frames - from) / r + 1e-6));
const moved = (lines, by) => { if (by === 0) return lines; const o = {}; for (const key in lines) { const l = lines[key].map(([at, ...rest]) => [at + by, ...rest]).filter(([at]) => Math.abs(at) <= LIMITS.samples); if (l.length) o[key] = l; } return o; };
/** Fades that no longer fit are both made shorter. */
const eased = (c) => { const n = c.fadeIn + c.fadeOut; if (n <= c.length) return c; const fadeIn = Math.floor(c.fadeIn * c.length / n); return { ...c, fadeIn, fadeOut: c.length - fadeIn }; };

/**
 * A clip of the old sound becomes one of the new: its hit stays at its place on the timeline. An end that lay at the end of the old sound lies at the end of the new one, also when that is longer; one that was pulled in stays, as far as
 * there is sound. Its lines stay with the hit.
 */
function onto(c, was, now) {
	const r = rateOf(c), old = { files: [was] }, next = { files: [now] }, at = hitOf(old, c), to = c.from + spanOf(c), first = c.from < EDGE ? 0 : c.from, last = to > was.frames - Math.max(EDGE, r) ? now.frames : to;
	let from = first, end = Math.min(last, now.frames); if (end - from < r) { from = Math.max(0, now.frames - spanOf(c)); end = now.frames; } // nothing is left of its stretch: the end of the new sound
	const length = fits(end, from, r); if (length < 1) no("The new sound is too short for a clip that uses it.");
	let n = { ...c, file: now.id, from, length, hit: c.hit !== null && c.hit > now.frames ? null : c.hit, side: now.channels === 1 ? "both" : c.side }; const late = hitOf(next, n) - n.at; n.lines = moved(c.lines, Math.round(late - (at - c.at)));
	n.at = Math.min(LIMITS.samples, Math.round(at - late));
	if (n.at < 0) { const cut = Math.min(-n.at, n.length - 1); n = { ...n, at: 0, length: n.length - cut, from: n.reverse ? n.from : n.from + cut * r, lines: moved(n.lines, -cut) }; } // what would lie before the start of the animation is cut off
	return eased(n);
}

/**
 * The record of a sound gets another sound and recipe: { sha, name, ext, frames, channels, hits, made, source }. Its clips keep their hit where it is. A clip on a locked track stays as it is; when it can't, nothing is changed. When the
 * document has that very sound already under another record, the clips go to that one and the old record leaves. When another sound was made of the old one, the old one stays in the document as a record of its own. Gives `file`, and as `clips` all that use it.
 */
export const replaceMade = (doc, file, given) => {
	const r = swap(doc, file, given), old = soundOf(doc).files.find((f) => f.id === file); if (!r.file || !old || r.doc === doc || soundOf(r.doc).files.some((f) => f.sha === old.sha) || !isSource(soundOf(r.doc).files, old)) return r;
	const { id, ...rest } = old, kept = addFile(r.doc, rest); return kept.file ? { ...r, doc: kept.doc } : { doc, note: kept.note };
};
const swap = edit((doc, file, given) => {
	const k = desk(doc), was = k.file(file), twin = k.s.files.find((f) => f !== was && f.sha === given.sha) ?? null;
	const fresh = record(FIELDS.file, { ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== null && v !== undefined)), id: was.id }, "", (t) => no(sentence(t))), now = twin ?? put(was, fresh);
	const clips = changed(k.s.clips, mapOf(now.sha === was.sha ? [] : k.s.clips.filter((c) => c.file === was.id).map((c) => {
		if (!k.locked.has(c.track)) return onto(c, was, now); if (c.from + spanOf(c) > now.frames + EDGE || c.hit > now.frames) no("The new sound is shorter, and a clip that uses it is on a locked track."); return put(c, { file: now.id });
	})));
	const patterns = each(k.s.patterns, (p) => { const rows = each(p.rows, (r) => r.file !== was.id ? r : put(r, { file: now.id, from: r.from >= now.frames ? 0 : r.from, hit: r.hit !== null && r.hit > now.frames ? null : r.hit })); return rows === p.rows ? p : { ...p, rows }; });
	const files = twin ? k.s.files.filter((f) => f !== was) : each(k.s.files, (f) => f === was ? now : f);
	return k.done({ files, clips, patterns }, undefined, undefined, { file: now.id, clips: clips.filter((c) => c.file === now.id).map((c) => c.id) });
});

/** A made sound comes in: only into the document's sounds (`place: false`), or as a clip at a sample (`at`, its start, or its hit with `hit`), on a track, or with `fresh` on a new one. Gives `file`, and as `clips` the clip. */
export const addMade = (doc, given, { at = 0, track = null, fresh = false, hit = false, place = true, mode = "layer" } = {}) => {
	const f = addFile(doc, given); if (!f.file) return { ...f, doc, clips: [] }; if (!place) return { ...f, clips: [] };
	const t = fresh ? addTrack(f.doc, {}) : null; if (t && !t.track) return { doc, note: t.note, clips: [] };
	const c = addClip(t?.doc ?? f.doc, { file: f.file, track: t?.track ?? track, at, atHit: hit, mode }); if (!c.ids) return { doc, note: c.note, clips: [] }; return { doc: c.doc, ids: c.ids, note: c.note, file: f.file, clips: c.ids, track: c.track };
};

// --- bounced sounds: what was bounced stays muted and can come back, or goes ---
const LONG = 60000, tracksOf = (k, fn) => k.done({ tracks: each(k.s.tracks, fn) }).doc, BOUNCE = (data) => ({ by: "bounce", version: 1, data }), plainIds = (l) => Array.isArray(l) && l.every((x) => typeof x === "string") ? new Set(l) : new Set();
/** The steps of a bounce one after the other; the first that says no ends it, and nothing is changed. */
const steps = edit((doc, fn) => { let d = doc; const go = (r) => { if (r.note && r.doc === d && !r.file && !r.ids) no(r.note); d = r.doc; return r; }; return fn(go, () => d); });
const inside = (data) => { if (JSON.stringify(data).length > LONG) no("These are too many clips to keep muted at once. Bounce them in parts, or replace them."); return BOUNCE(data); };

/** Two bounces never share a file: bringing one back would take the other's sound along. */
const asNew = (doc, given) => soundOf(doc).files.some((f) => f.sha === given.sha) ? no("This very sound is in the file already, so it was not bounced again.") : addFile(doc, given);
/** Whether this is heard only because something is on solo: then what it is bounced to must be on solo, too, or it would be silent. */
const bySolo = (s, track) => s.tracks.some((t) => t.solo) && heard(s, s.tracks.find((t) => t.id === track));
/** The clips become one: the bounced sound (`given`, without `made`) as a clip at `from`. `keep`: they stay, muted, and unbounce brings them back, whole again where they were cut for it (`cuts` of stretchOf); else they go, and are written down for unbounce as long as they aren't too many (`gone`; `beside`: of each clip that stays and is in a group or linked with them, its group and link). They are on one track (`track`), or the clip comes onto a new track under theirs. */
export const bounceClips = (doc, ids, given, { from, track = null, keep = false, cuts = [] }) => steps(doc, (go, now) => {
	const s = soundOf(doc), set = new Set(ids), list = s.clips.filter((c) => set.has(c.id)), lock = new Set(s.tracks.filter((t) => t.lock).map((t) => t.id)); if (list.length < set.size) no("Those clips are not there any more."); if (list.some((c) => lock.has(c.track))) no("A clip to bounce is on a locked track.");
	const hit = list.length === 1 && list[0].file !== null ? Math.round(hitOf(s, list[0]) - from) : null, heardOnes = list.filter((c) => !c.mute).map((c) => c.id); let to = track;
	if (to === null) to = go(addTrack(now(), { name: given.name.slice(0, 200), place: Math.max(...list.map((c) => s.tracks.findIndex((t) => t.id === c.track))) + 1, solo: list.some((c) => bySolo(s, c.track)) })).track;
	const more = { ...track === null && { to }, ...cuts.length && { cuts } }, bound = new Set(list.flatMap((c) => [c.group && `group ${c.group}`, c.link && `link ${c.link}`])), beside = s.clips.filter((c) => !set.has(c.id) && (bound.has(`group ${c.group}`) || bound.has(`link ${c.link}`))).map(({ id, group, link }) => ({ id, group, link })), away = { what: "clips", gone: list, ...beside.length && { beside }, ...more };
	const f = go(asNew(now(), { ...given, made: keep ? inside({ what: "clips", clips: heardOnes, ...more }) : JSON.stringify(away).length > LONG ? BOUNCE({ what: "clips" }) : BOUNCE(away) })); if (keep) { if (heardOnes.length) go(setClip(now(), heardOnes, { mute: true }, { alone: true })); } else go(removeClips(now(), [...set], { alone: true }));
	const c = go(addClip(now(), { file: f.file, track: to, at: from, hit: hit !== null && hit >= 0 && hit <= given.frames ? hit : undefined, name: given.name.slice(0, 200) })); return { doc: now(), ids: c.ids, file: f.file, clips: c.ids, track: to };
});
/** The track gets one clip with its effects in it. `keep` (freezing): its clips stay, muted, and its effects stay, switched off. Else both go. Volume, pan, sends and where it goes stay as they are and can still be changed. */
export const bounceTrack = (doc, track, given, { from, keep = true }) => steps(doc, (go, now) => {
	const s = soundOf(doc), t = s.tracks.find((x) => x.id === track) ?? no("That track is not there any more."), ids = s.clips.filter((c) => c.track === track && !c.mute).map((c) => c.id), fx = t.fx.filter((x) => x.on).map((x) => x.id), fader = (k) => k === "volume" || k === "pan"; if (t.lock) no(`The track ${t.name || t.id} is locked.`); if (frozen(s, track)) no("This track is frozen already.");
	const f = go(asNew(now(), { ...given, made: inside(keep ? { what: "track", track, clips: ids, fx } : { what: "track" }) })); if (keep) go(setClip(now(), ids, { mute: true }, { alone: true })); else go(removeClips(now(), ids, { alone: true }));
	const mods = t.mods.filter((m) => m.to.some(([k]) => fader(k))), left = new Set(mods.map((m) => m.id)), lines = Object.fromEntries(Object.entries(t.lines).filter(([k]) => fader(k) || left.has(k.split(".")[0])));
	go({ doc: tracksOf(desk(now()), (x) => x.id !== track ? x : put(x, keep ? { fx: each(x.fx, (e) => e.on ? { ...e, on: false } : e) } : { fx: [], mods: mods.map((m) => put(m, { to: m.to.filter(([k]) => fader(k)) })), lines })), ids: [] });
	const c = go(addClip(now(), { file: f.file, track, at: from, name: given.name.slice(0, 200) })); return { doc: now(), ids: c.ids, file: f.file, clips: c.ids, track };
});
/** What comes to a bus lies as one clip on a new track under it that goes where the bus went; the bus is muted, and everything before it stays as it is. */
export const bounceBus = (doc, bus, given, { from }) => steps(doc, (go, now) => {
	const s = soundOf(doc), i = s.tracks.findIndex((t) => t.id === bus), b = s.tracks[i]; if (b?.kind !== "bus") no("That bus is not there any more."); const t = go(addTrack(now(), { name: given.name.slice(0, 200), place: i + 1, out: b.out, solo: bySolo(s, bus) })).track;
	go({ doc: tracksOf(desk(now()), (x) => x.id === bus ? { ...x, mute: true } : x.id === t && b.sends.length ? { ...x, sends: b.sends.map((y) => ({ ...y, before: false })) } : x), ids: [] });
	const f = go(asNew(now(), { ...given, made: inside({ what: "bus", bus, to: t }) })), c = go(addClip(now(), { file: f.file, track: t, at: from, name: given.name.slice(0, 200) })); return { doc: now(), ids: c.ids, file: f.file, clips: c.ids, track: t };
});
const kept = (f) => f?.made?.by === "bounce" && (Array.isArray(f.made.data.clips) || f.made.data.what === "bus" || goneOf(f).length > 0), goneOf = (f) => Array.isArray(f.made.data.gone) ? f.made.data.gone.filter((c) => c !== null && typeof c === "object" && typeof c.id === "string") : [];
/** Whether the sounds, patterns and tracks of the clips that went for it are still there. */
const whole = (s, f) => goneOf(f).every((c) => s.tracks.some((t) => t.id === c.track) && (c.file ? s.files : s.patterns).some((x) => x.id === (c.file ?? c.pattern)));
/** The clips that went come back as they were, checked as those of a file are; an id, group or link that something else has by now is made new. */
const returned = edit((doc, gone, beside) => {
	const k = desk(doc), all = [...k.s.clips, ...gone], kinds = { id: names(all, "c"), group: names(all, "g", "group"), link: names(all, "l", "link") }, new_ = new Map(), by = mapOf(k.s.clips), near = (Array.isArray(beside) ? beside : []).filter((x) => x !== null && typeof x === "object" && by.has(x.id)), is = (key, v) => k.s.clips.some((c) => c[key] === v);
	// a clip that stayed has lost its group or link when it was the last one of it
	const with_ = (key, v) => near.some((x) => x[key] === v && (by.get(x.id)[key] === v || by.get(x.id)[key] === null && !is(key, v)));
	const other = (key, v) => { if (typeof v !== "string" || key !== "id" && with_(key, v) || !is(key, v)) return v ?? null; const at = `${key} ${v}`; if (!new_.has(at)) new_.set(at, kinds[key]()); return new_.get(at); }, list = gone.map((c) => ({ ...c, id: other("id", c.id), group: other("group", c.group), link: other("link", c.link) }));
	const again = new Map(near.map((x) => [x.id, Object.fromEntries(["group", "link"].filter((key) => by.get(x.id)[key] === null && typeof x[key] === "string" && with_(key, x[key]) && gone.some((c) => c[key] === x[key])).map((key) => [key, x[key]]))])), stayed = each(k.s.clips, (c) => again.has(c.id) ? put(c, again.get(c.id)) : c);
	const bad = () => no("What this sound was made from can't be brought back."); let s; try { s = parse(JSON.parse(JSON.stringify(out({ ...k.s, clips: [...stayed, ...list] }))), { fail: bad }); } catch { bad(); } const ids = list.map((c) => c.id), set = new Set(ids);
	return k.done({ clips: [...stayed, ...s.clips.filter((c) => set.has(c.id))] }, ids, undefined, { as: new Map(gone.map((c, i) => [c.id, ids[i]])) });
});
/** The sound a track is frozen in, or null. */
export const frozen = (s, track) => s.files.find((f) => kept(f) && f.made.data.what === "track" && f.made.data.track === track) ?? null;
/** The bounced sound of this clip, when what it was made from is still there, muted, or can be put back; else null. */
export const bounced = (s, clip) => { const f = s.files.find((x) => x.id === clip?.file); return kept(f) && whole(s, f) ? f : null; };
const plainCuts = (l) => Array.isArray(l) ? l.filter((x) => x !== null && typeof x === "object" && Array.isArray(x.ids) && x.ids.length > 0 && plainIds(x.ids).size === x.ids.length && Array.isArray(x.at) && x.at.length === x.ids.length - 1 && x.at.every(Number.isInteger) && x.was !== null && typeof x.was === "object") : [];
/** Clips that stretchOf cut are one again, each, when cutting them once more gives just the pieces that are there; pieces that were changed by hand stay. `list`: one of its `cuts`, or all of a row, which come back together or not at all. `mine`: the ids of all such pieces. */
const joined = edit((doc, list, mine) => {
	const k = desk(doc), by = mapOf(k.s.clips), gone = new Set(), places = [], firsts = list.map(({ ids, at, was }) => {
		const now = ids.map((id) => by.get(id)), c = { ...now[0] }; if (now.includes(undefined)) no("A piece is gone."); for (const key of Object.keys(was)) { if (key === "id" || key === "at" || !Object.hasOwn(c, key)) no("That is no clip."); c[key] = good(FIELDS.clip, key, was[key]); }
		if (now.slice(1).some((p) => p.link !== null && k.s.clips.some((o) => o.link === p.link && !mine.has(o.id)))) no("A piece is linked to another clip."); for (const id of ids.slice(1)) gone.add(id); places.push(...at.map((n) => c.at + n)); return c;
	}), to = mapOf(firsts), whole = k.done({ clips: k.s.clips.filter((x) => !gone.has(x.id)).map((x) => to.get(x.id) ?? x) }, idsOf(firsts));
	const again = soundOf(cut(whole.doc, idsOf(firsts), places, { alone: true }).doc).clips, bare = (x, i) => JSON.stringify(Object.entries({ ...x, ...i && { id: null, link: null } }).sort(([a], [b]) => a < b ? -1 : 1)); // the pieces lie one behind the other in the list
	return again.length === k.s.clips.length && list.every(({ ids }) => { const a = again.findIndex((x) => x.id === ids[0]); return ids.every((id, i) => again[a + i] !== undefined && bare(again[a + i], i) === bare(by.get(id), i)); }) ? whole : no("A piece was changed.");
});
/** Everything as it was before: the bounced sound goes, what was muted for it is heard again, effects that were switched off for it are on again. What was changed by hand since then stays. */
export const unbounce = (doc, file) => steps(doc, (go, now) => {
	const s = soundOf(doc), f = s.files.find((x) => x.id === file); if (!kept(f) || !whole(s, f)) no("There is nothing to bring back: what this sound was made from is gone."); const { what, clips, fx, track, bus, to } = f.made.data, cuts = plainCuts(f.made.data.cuts), mine = plainIds(clips), on = plainIds(fx), used = s.clips.filter((c) => c.file === file), lock = new Set(s.tracks.filter((t) => t.lock).map((t) => t.id));
	const back = s.clips.filter((c) => mine.has(c.id) && c.mute); const gone = goneOf(f); if ([...used, ...back, ...gone].some((c) => lock.has(c.track)) || what === "track" && lock.has(track)) no("It is on a locked track. Unlock that first.");
	if (used.length) go(removeClips(now(), used.map((c) => c.id), { alone: true })); const as = gone.length ? go(returned(now(), gone, f.made.data.beside)).as : new Map(); if (back.length) go(setClip(now(), back.map((c) => c.id), { mute: false }, { alone: true }));
	const as_ = (id) => as.get(id) ?? id, pieces = new Set(cuts.flatMap((x) => x.ids).map(as_)), one = new Map(), together = new Map(); for (const y of cuts) { const x = { ...y, ids: y.ids.map(as_) }, key = Number.isInteger(x.row) ? x.row : x; together.set(key, [...together.get(key) ?? [], x]); }
	for (const list of together.values()) { const j = joined(now(), list, pieces); if (j.ids) { go(j); for (const x of list) for (const id of x.ids) one.set(id, x.ids[0]); } }
	go({ doc: tracksOf(desk(now()), (t) => what === "track" && t.id === track ? put(t, { fx: each(t.fx, (e) => on.has(e.id) && !e.on ? { ...e, on: true } : e) }) : what === "bus" && t.id === bus ? put(t, { mute: false }) : t), ids: [] });
	if (typeof to === "string" && what !== "track" && soundOf(now()).tracks.some((t) => t.id === to) && !soundOf(now()).clips.some((c) => c.track === to)) go(removeTrack(now(), to));
	// what something else uses or was made of stays, as a plain bounced sound
	const k = desk(now()), stays = k.s.patterns.some((p) => p.rows.some((r) => r.file === file)) || isSource(k.s.files, f); go(k.done({ files: stays ? each(k.s.files, (x) => x.id === file ? put(x, { made: BOUNCE({ what: "clips" }) }) : x) : k.s.files.filter((x) => x.id !== file) }, [])); return { doc: now(), ids: [...new Set([...back.map((c) => c.id), ...as.values()].map((id) => one.get(id) ?? id))] };
});
/** A stretch of time to be bounced: clips that go over its ends are cut there. Gives { doc, clips, cuts }: the heard ones inside; locked tracks are left out. `cuts`: for each clip that was cut its pieces, the places after its start, what its first piece has otherwise than the whole clip had, and the row it belongs to, when all of that was changed. */
export function stretchOf(doc, from, to) {
	const s = soundOf(doc), fine = new Set(s.tracks.filter((t) => t.kind === "sound" && !t.lock && heard(s, t)).map((t) => t.id)), over = s.clips.filter((c) => fine.has(c.track) && !c.mute && c.at < to && endOf(c) > from), d = over.length ? cut(doc, over.map((c) => c.id), [from, to], { alone: true }).doc : doc;
	const now = soundOf(d).clips, old = mapOf(s.clips), all = []; if (d !== doc) for (const c of now) { const was = old.get(c.id); if (was) all.push({ ids: [c.id], at: [], was, first: c }); else { const last = all.at(-1); last.ids.push(c.id); last.at.push(c.at - last.first.at); } } // the pieces lie one behind the other in the list
	// pieces of a clip with modulators that was cut before: when one is cut in its fade, all of them are changed, also those the stretch doesn't reach, and they belong together (`row`)
	const rows = d === doc ? new Map() : rowsOf(s.clips), level = (c) => JSON.stringify([c.volume, c.vary, c.lines.volume]), drawn = (x) => level(x.was) !== level(x.first), some = [...new Set(all.filter((x) => x.was !== x.first && drawn(x)).map((x) => rows.get(x.was)?.row).filter((r) => r?.list.length > 1))], cuts = all.filter((x) => x.was !== x.first).map((x) => ({ ...x, row: some.indexOf(rows.get(x.was)?.row) }));
	return { doc: d, clips: now.filter((c) => fine.has(c.track) && !c.mute && c.at >= from && endOf(c) <= to).map((c) => c.id), cuts: cuts.map(({ ids, at, was, first, row }) => ({ ids, at, ...row >= 0 && { row }, was: Object.fromEntries(Object.entries(was).filter(([key, v]) => JSON.stringify(v) !== JSON.stringify(first[key]))) })) };
}
