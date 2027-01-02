// The Sound view's keys, the app's own commands while it is used, and the right-click menus of the sounds, there and on the strip under the keyframes (sound-lane.js): every one is one of the actions below.
import { CURVES, SHAPES, endOf, frameSample, toSample } from "../../shared/sound.mjs";
import { nearest } from "./sound-draw.js";
import { trackLines, laneLines } from "./sound-more/bounce.js";

/** What a key does in the Sound view; null for all it leaves to the app: Space, J, K, undo, saving and whatever isn't here. */
export function keyAction(e) {
	const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, ctrl = e.ctrlKey || e.metaKey, { shiftKey: shift, altKey: alt } = e, plain = !ctrl && !alt && !shift;
	if (k === "ArrowLeft" || k === "ArrowRight") { const d = k === "ArrowLeft" ? -1 : 1; if (ctrl && alt) return shift ? null : { do: "nudgeMs", by: d }; if (alt) return { do: "nudge", by: shift ? 5 * d : d }; return ctrl ? null : { do: "step", by: shift ? 5 * d : d }; }
	if (plain) { const a = { s: "snap", c: "razor", v: "select", y: "slip", p: "draw", q: "trimStart", w: "trimEnd", m: "mute", Enter: "place", ArrowUp: "before", ArrowDown: "after" }[k]; return a && !(e.repeat && k.length === 1) ? { do: a } : null; }
	if (ctrl && !alt) { const a = shift ? { g: "ungroup" }[k] : { k: "cut", g: "group", l: "link", b: "duplicate" }[k]; return a ? { do: a } : null; }
	if (shift && !alt && !ctrl) { const a = { Delete: "ripple", d: "fades" }[k]; return a ? { do: a } : null; } return null;
}
/** The app's own commands (its menu, and keys the owner may have changed) that are about sounds while the view is used. */
export const COMMANDS = { cut: ["cutOut"], copy: ["copy"], paste: ["paste"], duplicate: ["duplicate"], deleteKeys: ["remove"], selectAllKeys: ["all"], deselect: ["none"], nudgeBack: ["nudge", -1], nudgeForward: ["nudge", 1], nudgeBack10: ["nudge", -10], nudgeForward10: ["nudge", 10] };

/** The next place to go to from `at`: a start or an end of a clip, before or after it; null when there is none. */
export function editPoint(clips, at, way) { let best = null; for (const c of clips) for (const p of [c.at, endOf(c)]) if (way > 0 ? p > at && (best === null || p < best) : p < at && (best === null || p > best)) best = p; return best; }
/** Which clips a key means that needs one under the playhead: the chosen ones there, else those on the track used last, else all there. */
export function clipsUnder(clips, chosen, focus, at) { const there = clips.filter((c) => c.at < at && endOf(c) > at), on = there.filter((c) => chosen.has(c.id)); if (on.length) return on.map((c) => c.id); const mine = there.filter((c) => c.track === focus); return (mine.length ? mine : there).map((c) => c.id); }

const OUTSIDE = "Put the playhead inside the sound first", SPEEDS = [[.5, "Half as Fast"], [.75, "A Little Slower"], [1, "As Recorded"], [1.25, "A Little Faster"], [1.5, "One and a Half Times"], [2, "Twice as Fast"]];
const CURVE = { power: "Even (for Crossfades)", line: "Straight", smooth: "Smooth", fast: "Fast First", slow: "Slow First" }, SHAPE = { line: ["Straight", "Straight to the next point."], smooth: ["Soft", "Soft to the next point."], hold: ["Hold", "Held until the next point."] }, TINTS = ["Blue", "Teal", "Green", "Yellow", "Orange", "Red", "Pink", "Violet"];
/** A small field at `place` to type a number in: Enter or a click beside it takes it, Escape leaves all as it was. `bad()`: what was typed is no number. */
function typeAt(place, label, text, run, bad) {
	const i = document.createElement("input"); let done = false; i.className = "txt sv-type"; i.type = "text"; i.value = text; i.spellcheck = false; i.setAttribute("aria-label", label); document.body.append(i); i.style.left = `${Math.max(4, Math.min(place.x, innerWidth - i.offsetWidth - 4))}px`; i.style.top = `${Math.max(4, Math.min(place.y, innerHeight - i.offsetHeight - 4))}px`; i.focus(); i.select();
	const end = (good) => { if (done) return; done = true; const typed = i.value.trim().replace(",", "."), v = Number(typed); i.remove(); if (!good || typed === text || typed === "") return; if (Number.isFinite(v)) run(v); else bad(); };
	i.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); end(e.key === "Enter"); } }); i.addEventListener("blur", () => end(true));
}
/** One edit for each clip by itself, as one: `fn(doc, id)` gives what an edit of sound-edit.mjs does. What one of them had to say is said. */
export function eachOf(doc, ids, fn) { let d = doc, note; for (const id of ids) { const r = fn(d, id); d = r.doc; note ??= r.note; } return { doc: d, note }; }
/** The keys of the animation and the markers as samples, in order: { all, chosen: those of the chosen rows, marks, stops: keys and markers }. Worked out once for each document and choice; `same(was, now)`: only the sound of it changed; `row()`: whether the animation's keyframes are shown, else `all` is empty. */
export function createKeys(hub, app, same, row = () => true) {
	let kept = { doc: null, pick: null, on: true, all: [], chosen: [], marks: [], stops: [] }; const sorted = (list) => [...new Set(list)].sort((a, b) => a - b);
	return () => {
		const doc = hub.doc(), pick = app.store.selection, on = row(); if (kept.doc !== null && kept.on === on && kept.pick === pick && (kept.doc === doc || same(kept.doc, doc))) { kept.doc = doc; return kept; }
		const all = on ? sorted(hub.edits.keyTimes(doc, null).map((k) => k.at)) : [], rows = app.chosenRows(doc, pick), marks = sorted((doc.markers ?? []).map((m) => toSample(m.t)));
		return kept = { doc, pick, on, all, chosen: rows.length ? sorted(hub.edits.keyTimes(doc, rows).map((k) => k.at)) : [], marks, stops: sorted([...all, ...marks]) };
	};
}
let held = null; // what Ctrl+C keeps; good for another tab too

/** `see` as in sound-hand.js, with `rename(track)`, `reveal(sample)`, `fit()`, `clipLines(ids)`: what the sound design areas add to the menu of clips; `also()`: what the menus have besides on the strip under the keyframes, where the keys of the Sound view belong to the keyframes and so aren't named. */
export function createActions(hub, S, see) {
	const { edits } = hub, chosen = () => [...hub.selection], doc = () => hub.doc(), here = () => hub.sample(), clips = () => hub.sound().clips, first = () => clips().find((c) => hub.selection.has(c.id)) ?? null;
	const lone = (ids) => ({ alone: edits.family(doc(), ids).length > ids.length }), mode = () => hub.prefs.overlap;
	/** An edit of what is chosen; false when nothing is, so a key goes on to the app. */
	const all = (label, fn) => { const ids = chosen(); if (!ids.length) return false; const o = lone(ids); hub.edit((d) => fn(d, ids, o), label); return true; };
	const track = () => hub.sound().tracks.find((t) => t.id === S.focus && t.kind === "sound" && !t.lock)?.id ?? null, goTo = (sample) => { hub.store().setTime(sample / hub.RATE); see.reveal(here()); return true; };
	const shift = (by, label) => all(label, (d, ids, o) => edits.moveClips(d, ids, by, 0, { ...o, mode: "layer" }));
	const act = {
		snap() { hub.setPref("snap", !hub.prefs.snap); return true; }, select() { hub.setTool("select"); return true; }, razor() { hub.setTool("razor"); return true; }, slip() { hub.setTool("slip"); return true; }, draw() { hub.setTool("draw"); return true; },
		step: (by) => { const fps = see.fps(); return goTo(frameSample(Math.max(0, Math.round(here() * fps / hub.RATE) + by), fps)); },
		before() { const p = editPoint(clips(), here(), -1); if (p !== null) goTo(p); return clips().length > 0; }, after() { const p = editPoint(clips(), here(), 1); if (p !== null) goTo(p); return clips().length > 0; },
		cut() { if (!clips().length) return false; const at = here(), ids = chosen(), o = lone(ids); hub.edit((d) => ids.length ? edits.cut(d, ids, at, o) : edits.cut(d, "all", at), "cut sound"); return true; },
		cutHere: (ids, at) => hub.edit((d) => edits.cut(d, ids, at), "cut sound"), cutHits: () => all("cut at the hits", (d, ids, o) => edits.cutAtHits(d, ids, o)),
		trimStart: () => trim("start"), trimEnd: () => trim("end"),
		/** The chosen sounds under the playhead begin or end there; nothing else moves. */
		shorten: (side) => { const at = here(), ids = under(); if (!ids.length) return false; hub.edit((d) => eachOf(d, ids, (x, id) => edits.trim(x, id, side, at, { alone: true, mode: mode() })), "shorten sound"); return true; },
		pitch: (by) => all("pitch", (d, ids, o) => edits.setSpeed(d, ids, { pitch: by }, { ...o, add: true })), speed: (v) => all("speed", (d, ids, o) => edits.setSpeed(d, ids, { speed: v }, o)), louder: (by) => all("volume", (d, ids, o) => edits.setClip(d, ids, { volume: by }, { ...o, add: true })),
		edit: (place) => see.edit ? see.edit(place) : hub.card.open({ place }),
		mute() { const c = first(); return c !== null && all(c.mute ? "unmute sound" : "mute sound", (d, ids, o) => edits.setClip(d, ids, { mute: !c.mute }, o)); },
		remove: () => all("delete sounds", (d, ids, o) => edits.removeClips(d, ids, o)), ripple: () => all("delete and close up", (d, ids, o) => edits.ripple(d, ids, o)),
		copy() { const ids = chosen(); held = ids.length ? edits.hold(doc(), ids, lone(ids)) : null; return held !== null; }, cutOut: () => act.copy() && act.remove(),
		paste(at = here(), to = track(), atHit = false) { if (!held) return false; hub.edit((d) => edits.paste(d, held, { at, track: to, mode: mode(), atHit }), "paste sounds"); return true; }, canPaste: () => held !== null,
		duplicate: () => all("duplicate sounds", (d, ids, o) => edits.duplicateRight(d, ids, { ...o, mode: mode() })),
		all() { if (!clips().length) return false; hub.select(clips().map((c) => c.id)); return true; }, none() { if (!hub.selection.size) return false; hub.select([]); return true; },
		nudge: (by) => all("nudge sounds", (d, ids, o) => edits.nudge(d, ids, by, o)), nudgeMs: (by) => shift(by * hub.RATE / 1000, "nudge sounds"),
		group: () => all("group sounds", (d, ids) => edits.group(d, ids)), ungroup: () => all("ungroup sounds", (d, ids) => edits.ungroup(d, ids)),
		link() { const c = first(); return c !== null && all(c.link ? "unlink sounds" : "link sounds", (d, ids) => c.link ? edits.unlink(d, ids) : edits.link(d, ids)); },
		fades: () => all("fades", (d, ids, o) => edits.fadeEdges(d, ids, o)), noFades: () => all("remove fades", (d, ids, o) => edits.setFades(d, ids, { fadeIn: 0, fadeOut: 0 }, o)), curve: (side, curve) => all("fade curve", (d, ids, o) => edits.setFades(d, ids, { [side]: curve }, o)),
		reverse: () => all("reverse sound", (d, ids, o) => edits.reverse(d, ids, o)), reverseHit: () => all("reverse sound", (d, ids, o) => edits.reverse(d, ids, { ...o, keepHit: true })), vary: () => all("vary sounds", (d, ids, o) => edits.vary(d, ids, { pitch: 1, volume: 1.5 }, o)), same: () => all("vary sounds", (d, ids, o) => edits.vary(d, ids, null, o)),
		sides: () => all("left and right on two tracks", (d, ids, o) => edits.separateSides(d, ids, o)), hitTo: (at) => all("put the hit there", (d, ids, o) => edits.placeHit(d, ids, at, o)), freeHit: () => all("find the hit", (d, ids) => ({ doc: ids.reduce((x, id) => edits.setHitAt(x, id, null).doc, d) })),
		copiesOn: (times) => all("a copy on every key", (d, ids, o) => edits.placeAtTimes(d, ids, times, { ...o, mode: mode() })),
		unique: () => all("make unique", (d, ids, o) => edits.makeUnique(d, ids, o)), break: (rows) => all("break into clips", (d, ids, o) => edits.breakPattern(d, ids, { ...o, rows })), toPattern: () => all("make a pattern", (d, ids, o) => edits.patternFromClips(d, ids, o)),
		place() { return see.brush() !== null && see.chosen() !== null ? (void see.placeAt(here()), true) : false; },
		addTrack: (place, kind = "sound") => { const r = hub.edit((d) => edits.addTrack(d, { kind, ...place === undefined ? {} : { place } }), kind === "bus" ? "add bus" : "add track"); if (r.track) { S.focus = r.track; see.draw(); } return true; },
		/** A track with all it has, and its clips on it. */
		copyTrack(t) { const r = hub.edit((d) => edits.duplicateTrack(d, t.id), "duplicate track"); if (r.track) { S.focus = r.track; see.draw(); } return true; }
	};
	const under = () => { const at = here(); return clips().filter((c) => hub.selection.has(c.id) && c.at < at && endOf(c) > at).map((c) => c.id); };
	/** Q and W: what lies before (or after) the playhead goes, and what comes later closes up, as in Premiere. */
	function trim(side) { const at = here(), ids = clipsUnder(clips(), hub.selection, S.focus, at); if (!ids.length) return false; hub.edit((d) => edits.rippleTrim(d, ids, side, at, lone(ids)), "trim to the playhead"); return true; }

	// ---- menus. A line that opens another list ends in "…" and stays at the same place.
	/** Where a list opens so that all of it is seen. The kit puts it above or below the place and lets it scroll where neither has the room; then its lower end goes as far below the place as it needs. */
	const roomFor = (place, items) => {
		if (place instanceof Element) return place;
		const box = document.createElement("div"); box.className = "menu"; box.style.visibility = "hidden"; for (const i of items) { const r = document.createElement(i === "-" ? "hr" : "div"); if (i !== "-") { r.className = i.head ? "head" : "item"; r.textContent = i.head ?? i.text; } box.append(r); }
		document.body.append(box); const high = box.offsetHeight; box.remove();
		return high <= Math.max(innerHeight - 12 - place.y, place.y - 12) ? place : { x: place.x, y: Math.min(innerHeight - 8, high + 12) };
	}, list_ = (place, items, label) => window.Suite.menu(roomFor(place, items), items, { label });
	const own = () => see.also === undefined, key_ = (count) => own() ? { count } : {}, open = (at, items, label) => list_(at, [...items, ...own() ? [] : ["-", ...see.also()]], label), pick = list_, more = (at, text, items, label = text) => ({ text: `${text}…`, run: () => setTimeout(() => pick(at, items, label)) });
	const menus = {
		clip(at, place, sample) {
			const c = at.clip, s = hub.sound(), ids = chosen(), list = clips().filter((x) => hub.selection.has(x.id)), f = s.files.find((x) => x.id === c.file) ?? null, keys = see.keys(), key = nearest(keys.stops, edits.hitAt(doc(), c)), pattern = list.some((x) => x.pattern !== null), grouped = list.some((x) => x.group), linked = list.some((x) => x.link), lost = f && ["missing", "wrong"].includes(hub.audioFor(f).state), now = here(), inside = under().length > 0;
			const extra = see.clipLines(ids), first_ = extra.filter((x) => x.first), tools = extra.filter((x) => !x.first), ahead = (text, run, title) => ({ text, title: inside ? title : OUTSIDE, disabled: !inside, run }); // what opens the sound where it was made stands at the top
			return open(place, [
				...lost ? [{ text: "Find the Sound File…", run: () => void hub.find(f) }, "-"] : [],
				{ text: "Edit Sound…", title: "Pitch, speed, volume, fades and more", run: () => setTimeout(() => act.edit(place)) }, ...first_, "-",
				{ ...ahead("Cut at Playhead", act.cut, "Splits it in two at the playhead"), ...key_("Ctrl+K") },
				more(place, "Fades", [{ text: "Fade the Ends, Crossfade Neighbours", ...key_("Shift+D"), run: act.fades }, { text: "No Fades", run: act.noFades }, "-", ...fadeItems("fadeInCurve", "Fade In", c), ...fadeItems("fadeOutCurve", "Fade Out", c)]),
				{ text: "Cut", ...key_("Ctrl+X"), run: act.cutOut }, { text: "Copy", ...key_("Ctrl+C"), run: act.copy }, { text: "Duplicate to the Right", ...key_("Ctrl+B"), run: act.duplicate }, { text: c.mute ? "Unmute" : "Mute", ...key_("M"), run: act.mute }, "-",
				more(place, "More Cuts", [{ text: "Cut Here", title: "Splits it in two where you clicked", run: () => act.cutHere(ids, sample) }, ...f ? [{ text: "Cut Before Every Hit", run: act.cutHits }] : [], "-", ahead("Shorten Start to Playhead", () => act.shorten("start"), "What is before the playhead goes"), ahead("Shorten End to Playhead", () => act.shorten("end"), "What is after the playhead goes")]),
				more(place, "Pitch and Speed", [
					{ text: "Pitch Up a Half Tone", run: () => act.pitch(1) }, { text: "Pitch Down a Half Tone", run: () => act.pitch(-1) }, { text: "Louder by 1 dB", run: () => act.louder(1) }, { text: "Quieter by 1 dB", run: () => act.louder(-1) }, c.vary === null ? { text: "Vary a Little", title: "Each one gets a slightly different pitch and volume", run: act.vary } : { text: "Vary No More", run: act.same },
					...f ? [{ head: "Speed" }, ...SPEEDS.map(([v, text]) => ({ text, on: c.speed === v, run: () => act.speed(v) }))] : []
				]),
				...f ? [more(place, "Direction and Sides", [{ text: "Reverse", title: "Plays it backwards, where it is", run: act.reverse }, { text: "Reverse, Hit Stays in Time", title: "Plays it backwards and moves it, so that its hit comes at the same moment as before", run: act.reverseHit }, ...c.side === "both" && f.channels === 2 ? ["-", { text: "Left and Right on Two Tracks", run: act.sides }] : []])] : [],
				more(place, "Put the Hit", [{ text: "On the Playhead", run: () => act.hitTo(now) }, { text: "On the Nearest Key or Marker", disabled: key === null, run: () => act.hitTo(key) }, { text: "A Copy on Every Chosen Key", disabled: !keys.chosen.length, run: () => act.copiesOn(keys.chosen) }, { text: "A Copy on Every Marker", disabled: !keys.marks.length, run: () => act.copiesOn(keys.marks) }, "-", { text: "Find the Hit by Itself Again", disabled: c.hit === null, run: act.freeHit }]),
				more(place, "Effects and Tools", [
					...own() ? [{ text: "Clip Settings", title: "All of them, with effects, in the panel beside the tracks", run: () => hub.panel("clip") }, { text: S.line === "pan" ? "Show the Volume Lines" : "Show the Pan Lines", run: () => { S.line = S.line === "pan" ? "volume" : "pan"; if (!hub.prefs.soundKeys) hub.setPref("soundKeys", true); see.draw(); } }] : [], ...tools
				]),
				...pattern ? [more(place, "Pattern", [{ text: "Edit Pattern", run: () => see.pattern(c) }, { text: "Make Unique", title: "A pattern of its own for this clip", run: act.unique }, { text: "Break into Clips", run: () => act.break(false) }, { text: "Break into a Track for Each Row", run: () => act.break(true) }])] : ids.length > 1 ? [{ text: "Make a Pattern of These", run: act.toPattern }] : [],
				...ids.length > 1 && !grouped ? [{ text: "Group", ...key_("Ctrl+G"), run: act.group }] : [], ...grouped ? [{ text: "Ungroup", ...key_("Ctrl+Shift+G"), run: act.ungroup }] : [], ...ids.length > 1 || linked ? [{ text: linked ? "Unlink" : "Link", ...key_("Ctrl+L"), run: act.link }] : [],
				...typeof hub.exportClips === "function" ? [{ text: "Export This Sound…", run: () => hub.exportClips(ids) }] : [], "-", { text: "Delete", count: "Del", run: act.remove }, { text: "Delete and Close Up", ...key_("Shift+Del"), run: act.ripple }
			], "Clip");
		},
		fade: (at, place) => open(place, [{ head: at.zone === "fadeIn" ? "Fade In" : "Fade Out" }, ...fadeItems(at.zone === "fadeIn" ? "fadeInCurve" : "fadeOutCurve", null, at.clip), "-", { text: "No Fade", run: () => all("remove fade", (d, ids, o) => edits.setFades(d, ids, { [at.zone]: 0 }, o)) }], "Fade"),
		lane: (at, place, sample) => open(place, [
			{ text: "Paste Here", ...key_("Ctrl+V"), disabled: held === null, run: () => act.paste(sample, at.row?.track.kind === "sound" ? at.row.track.id : null) }, { text: "Import Sounds Here…", run: () => void hub.pick({ at: sample, track: at.row?.track.kind === "sound" ? at.row.track.id : null, hit: true }) }, "-",
			...at.row ? [{ text: "Close This Gap", run: () => hub.edit((d) => edits.closeGap(d, at.row.track.id, sample), "close gap") }, { text: "Choose All on This Track", run: () => hub.select(clips().filter((c) => c.track === at.row.track.id).map((c) => c.id)) }] : [], { text: "Add Track", run: () => act.addTrack(at.row ? hub.sound().tracks.findIndex((t) => t.id === at.row.track.id) + 1 : undefined) }, { text: "Add Bus", run: () => act.addTrack(undefined, "bus") }, ...laneLines(hub)
		], "Track"),
		ruler: (place) => open(place, [{ text: "Show Everything", count: "\\", run: () => see.fit() }, { text: "Guide Lines", title: "Thin lines through all tracks where the animation has keys and markers", on: S.guides, run: () => see.setGuides(!S.guides) }], "Ruler"),
		track(t, place) {
			const s = hub.sound(), i = s.tracks.findIndex((x) => x.id === t.id), mine = s.clips.filter((c) => c.track === t.id), set = (fields, label, o) => hub.edit((d) => edits.setTrack(d, t.id, fields, o), label), linesOn = hub.prefs.soundKeys, lane = linesOn ? S.lanes.get(t.id) ?? null : null, line = (key) => { if (key === null) S.lanes.delete(t.id); else { S.lanes.set(t.id, key); if (!hub.prefs.soundKeys) hub.setPref("soundKeys", true); } see.draw(); };
			return open(place, [
				{ text: "Rename", run: () => see.rename(t.id) }, { text: "Pan…", count: String(Math.round(t.pan)), title: "-100 is left, 100 is right", run: () => see.pan(t.id) }, more(place, "Colour", TINTS.map((text, n) => ({ text, on: t.tint % 8 === n, run: () => set({ tint: n }, "track colour") }))), "-",
				{ text: "Add Track Above", run: () => act.addTrack(i) }, { text: "Add Track Below", run: () => act.addTrack(i + 1) }, { text: "Add Bus", run: () => act.addTrack(undefined, "bus") }, { text: "Duplicate Track", run: () => act.copyTrack(t) }, "-",
				{ text: "Volume Line", on: lane === "volume", run: () => line(lane === "volume" ? null : "volume") }, { text: "Pan Line", on: lane === "pan", run: () => line(lane === "pan" ? null : "pan") }, { text: "Clear Its Lines", title: linesOn ? "" : "They are hidden: Sound Keys in the bar shows them", disabled: !linesOn || !t.lines.volume && !t.lines.pan, run: () => hub.edit((d) => ({ doc: ["volume", "pan"].reduce((x, k) => edits.setLine(x, { track: t.id }, k, null).doc, d) }), "clear lines") }, "-",
				more(place, "Goes To", [{ text: "Master", on: !t.out, run: () => set({ out: null }, "where it goes") }, ...s.tracks.filter((x) => x.kind === "bus" && x.id !== t.id).map((b) => ({ text: b.name, on: t.out === b.id, run: () => set({ out: b.id }, "where it goes") })), "-", { text: "New Bus…", title: "A new bus that this goes through", run: () => hub.edit((d) => edits.groupTracks(d, [t.id]), "group tracks") }]),
				{ text: "Solo Only This One", title: "Only this track is heard. The same as Ctrl+click on its S", run: () => set({ solo: true }, "solo", { only: true }) }, { text: t.lock ? "Unlock" : "Lock", run: () => set({ lock: !t.lock }, t.lock ? "unlock track" : "lock track") }, { text: "Choose All Its Clips", disabled: !mine.length, run: () => hub.select(mine.map((c) => c.id)) }, ...typeof hub.exportTrack === "function" ? [{ text: "Export This Track…", run: () => hub.exportTrack(t.id) }] : [], { text: "Effects in the Mixer", run: () => hub.trackEffects(t.id) }, "-", ...trackLines(hub, t.id),
				{ text: mine.length ? `Delete Track and ${mine.length} ${mine.length === 1 ? "Clip" : "Clips"}` : "Delete Track", danger: true, run: () => hub.edit((d) => edits.removeTrack(d, t.id), "delete track") }
			], "Track");
		}
	};
	const fadeItems = (side, head, c) => [...head ? [{ head }] : [], ...CURVES.map((v) => ({ text: CURVE[v], on: c[side] === v, run: () => act.curve(side, v) }))];
	/** What a point of a line can be: its shape up to the next one, a typed value, or gone. */
	function pointMenu(at, place) {
		const target = at.clip ? { clip: at.clip.id } : { track: at.row.track.id }, { key, point } = at, o = at.clip ?? at.row.track, [, by, shape] = o.lines[key][point], all_ = o[key] + by, pan = key === "pan", text = pan ? String(Math.round(all_)) : all_.toFixed(1), move = (fields, label) => { hub.edit((d) => edits.movePoint(d, target, key, point, fields), label); see.draw(); };
		pick(place, [{ head: `${pan ? "Pan" : "Volume"} ${text}${pan ? "" : " dB"}` }, ...SHAPES.map((x) => ({ text: SHAPE[x][0], title: SHAPE[x][1], on: x === shape, run: () => move({ shape: x }, "shape of the line") })), "-", { text: "Value…", title: pan ? "Type it: -100 is left, 100 is right" : "Type it, in dB", run: () => setTimeout(() => typeAt(place, pan ? "Pan at this point" : "Volume at this point, in dB", text, (v) => move({ value: v - o[key] }, "move point"), () => hub.notice("That is not a number."))) },
			{ text: "Delete Point", icon: "x", run: () => { hub.edit((d) => edits.removePoint(d, target, key, point), "delete point"); see.draw(); } }], "Point");
	}
	/** The right click opens the menu that fits what lies there. */
	const menu = (at, place, sample) => {
		if (at.zone === "point" || at.zone === "lane-point") { pointMenu(at, place); return; }
		if (at.zone === "fadeIn" || at.zone === "fadeOut") menus.fade(at, place); else if (at.clip) menus.clip(at, place, sample); else if (at.row || at.zone === "free") menus.lane(at, place, sample); else menus.ruler(place);
	};
	/** A double click on a point: straight, soft, or held until the next one. */
	const nextShape = (at) => { const target = at.clip ? { clip: at.clip.id } : { track: at.row.track.id }, o = at.clip ?? at.row.track, was = o.lines[at.key][at.point][2], shape = SHAPES[(SHAPES.indexOf(was) + 1) % SHAPES.length]; hub.edit((d) => edits.movePoint(d, target, at.key, at.point, { shape }), "shape of the line"); hub.notice(SHAPE[shape][1]); };
	return { act, menu, menus, nextShape, run: (a) => act[a.do](a.by) === true, command: (id) => COMMANDS[id] !== undefined && act[COMMANDS[id][0]](...COMMANDS[id].slice(1)) === true,
		/** Whether `command` would do something now. */
		can: (id) => { const what = COMMANDS[id]?.[0]; return what === "paste" ? held !== null : what === "all" ? clips().length > 0 : what !== undefined && hub.selection.size > 0; } };
}
