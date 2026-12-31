// The Sound view's keys, the app's own commands while it is used, and its right-click menus: every one is one of the actions below.
import { CURVES, SHAPES, endOf, frameSample } from "../../shared/sound.mjs";
import { nearest } from "./sound-draw.js";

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

const CURVE = { power: "Even (for Crossfades)", line: "Straight", smooth: "Smooth", fast: "Fast First", slow: "Slow First" }, TINTS = ["Blue", "Teal", "Green", "Yellow", "Orange", "Red", "Pink", "Violet"];
let held = null; // what Ctrl+C keeps; good for another tab too

/** `see` as in sound-hand.js, with `rename(track)`, `reveal(sample)`, `fit()`. */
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
		reverse: () => all("reverse sound", (d, ids, o) => edits.reverse(d, ids, { ...o, keepHit: true })), vary: () => all("vary sounds", (d, ids, o) => edits.vary(d, ids, { pitch: 1, volume: 1.5 }, o)), same: () => all("vary sounds", (d, ids, o) => edits.vary(d, ids, null, o)),
		sides: () => all("left and right on two tracks", (d, ids, o) => edits.separateSides(d, ids, o)), hitTo: (at) => all("put the hit there", (d, ids, o) => edits.placeHit(d, ids, at, o)), freeHit: () => all("find the hit", (d, ids) => ({ doc: ids.reduce((x, id) => edits.setHitAt(x, id, null).doc, d) })),
		copiesOn: (times) => all("a copy on every key", (d, ids, o) => edits.placeAtTimes(d, ids, times, { ...o, mode: mode() })),
		unique: () => all("make unique", (d, ids, o) => edits.makeUnique(d, ids, o)), break: (rows) => all("break into clips", (d, ids, o) => edits.breakPattern(d, ids, { ...o, rows })), toPattern: () => all("make a pattern", (d, ids, o) => edits.patternFromClips(d, ids, o)),
		place() { return see.brush() !== null && see.chosen() !== null ? (void see.placeAt(here()), true) : false; },
		addTrack: (place, kind = "sound") => { const r = hub.edit((d) => edits.addTrack(d, { kind, ...place === undefined ? {} : { place } }), kind === "bus" ? "add bus" : "add track"); if (r.track) { S.focus = r.track; see.draw(); } return true; },
		/** A track with all it has, and its clips on it. */
		copyTrack(t) {
			const place = hub.sound().tracks.findIndex((x) => x.id === t.id) + 1, { id, ...fields } = t;
			hub.edit((d) => { const made = edits.addTrack(d, { ...fields, name: `${t.name} copy`, place }), ids = clips().filter((c) => c.track === id).map((c) => c.id); return ids.length ? { ...edits.copyClips(made.doc, ids, 0, 1, { alone: true }) } : { doc: made.doc, note: made.note }; }, "duplicate track");
		}
	};
	/** Q and W: what lies before (or after) the playhead goes, and what comes later closes up, as in Premiere. */
	function trim(side) { const at = here(), ids = clipsUnder(clips(), hub.selection, S.focus, at); if (!ids.length) return false; hub.edit((d) => edits.rippleTrim(d, ids, side, at, lone(ids)), "trim to the playhead"); return true; }

	// ---- menus. A line that opens another list ends in "…" and stays at the same place.
	const open = (at, items, label) => window.Suite.menu(at, items, { label }), more = (at, text, items, label = text) => ({ text: `${text}…`, run: () => setTimeout(() => open(at, items, label)) });
	const menus = {
		clip(at, place, sample) {
			const c = at.clip, s = hub.sound(), ids = chosen(), list = clips().filter((x) => hub.selection.has(x.id)), f = s.files.find((x) => x.id === c.file) ?? null, keys = see.keys(), key = nearest(keys.stops, edits.hitAt(doc(), c)), pattern = list.some((x) => x.pattern !== null), grouped = list.some((x) => x.group), linked = list.some((x) => x.link), lost = f && ["missing", "wrong"].includes(hub.audioFor(f).state), now = here();
			return open(place, [
				...lost ? [{ text: "Find the Sound File…", run: () => void hub.find(f) }, "-"] : [],
				{ text: "Cut Here", run: () => act.cutHere(ids, sample) }, { text: "Cut at Playhead", count: "Ctrl+K", run: act.cut }, ...f ? [{ text: "Cut Before Every Hit", run: act.cutHits }] : [], "-",
				{ text: "Cut", count: "Ctrl+X", run: act.cutOut }, { text: "Copy", count: "Ctrl+C", run: act.copy }, { text: "Duplicate to the Right", count: "Ctrl+B", run: act.duplicate }, { text: "Delete", count: "Del", run: act.remove }, { text: "Delete and Close Up", count: "Shift+Del", run: act.ripple }, "-",
				more(place, "Put the Hit", [{ text: "On the Playhead", run: () => act.hitTo(now) }, { text: "On the Nearest Key or Marker", disabled: key === null, run: () => act.hitTo(key) }, { text: "A Copy on Every Chosen Key", disabled: !keys.chosen.length, run: () => act.copiesOn(keys.chosen) }, { text: "A Copy on Every Marker", disabled: !keys.marks.length, run: () => act.copiesOn(keys.marks) }, "-", { text: "Find the Hit by Itself Again", disabled: c.hit === null, run: act.freeHit }]),
				more(place, "Fades", [{ text: "Fade the Ends, Crossfade Neighbours", count: "Shift+D", run: act.fades }, { text: "No Fades", run: act.noFades }, "-", ...fadeItems("fadeInCurve", "Fade In", c), ...fadeItems("fadeOutCurve", "Fade Out", c)]),
				{ text: c.mute ? "Unmute" : "Mute", count: "M", run: act.mute }, { text: "Reverse", run: act.reverse }, c.vary === null ? { text: "Vary a Little", title: "Each one gets a slightly different pitch and volume", run: act.vary } : { text: "Vary No More", run: act.same }, ...c.side === "both" && f?.channels === 2 ? [{ text: "Left and Right on Two Tracks", run: act.sides }] : [], "-",
				...pattern ? [{ text: "Edit Pattern", run: () => hub.panel("pattern") }, { text: "Make Unique", title: "A pattern of its own for this clip", run: act.unique }, { text: "Break into Clips", run: () => act.break(false) }, { text: "Break into a Track for Each Row", run: () => act.break(true) }, "-"] : ids.length > 1 ? [{ text: "Make a Pattern of These", run: act.toPattern }, "-"] : [],
				...ids.length > 1 && !grouped ? [{ text: "Group", count: "Ctrl+G", run: act.group }] : [], ...grouped ? [{ text: "Ungroup", count: "Ctrl+Shift+G", run: act.ungroup }] : [], ...ids.length > 1 || linked ? [{ text: linked ? "Unlink" : "Link", count: "Ctrl+L", run: act.link }] : [],
				{ text: S.line === "pan" ? "Show the Volume Lines" : "Show the Pan Lines", run: () => { S.line = S.line === "pan" ? "volume" : "pan"; see.draw(); } }, ...typeof hub.exportClips === "function" ? [{ text: "Export This Sound…", run: () => hub.exportClips(ids) }] : [], { text: "Clip Settings", run: () => hub.panel("clip") }
			], "Clip");
		},
		fade: (at, place) => open(place, [{ head: at.zone === "fadeIn" ? "Fade In" : "Fade Out" }, ...fadeItems(at.zone === "fadeIn" ? "fadeInCurve" : "fadeOutCurve", null, at.clip), "-", { text: "No Fade", run: () => all("remove fade", (d, ids, o) => edits.setFades(d, ids, { [at.zone]: 0 }, o)) }], "Fade"),
		lane: (at, place, sample) => open(place, [
			{ text: "Paste Here", count: "Ctrl+V", disabled: held === null, run: () => act.paste(sample, at.row?.track.kind === "sound" ? at.row.track.id : null) }, { text: "Import Sounds Here…", run: () => void hub.pick({ at: sample, track: at.row?.track.kind === "sound" ? at.row.track.id : null, hit: true }) }, "-",
			...at.row ? [{ text: "Close This Gap", run: () => hub.edit((d) => edits.closeGap(d, at.row.track.id, sample), "close gap") }, { text: "Choose All on This Track", run: () => hub.select(clips().filter((c) => c.track === at.row.track.id).map((c) => c.id)) }] : [], { text: "Add Track", run: () => act.addTrack(at.row ? hub.sound().tracks.indexOf(at.row.track) + 1 : undefined) }, { text: "Add Bus", run: () => act.addTrack(undefined, "bus") }
		], "Track"),
		ruler: (place) => open(place, [{ text: "Show Everything", count: "\\", run: () => see.fit() }, { text: "Guide Lines from Keys and Markers", on: S.guides, run: () => see.setGuides(!S.guides) }], "Ruler"),
		track(t, place) {
			const s = hub.sound(), i = s.tracks.findIndex((x) => x.id === t.id), mine = s.clips.filter((c) => c.track === t.id), set = (fields, label, o) => hub.edit((d) => edits.setTrack(d, t.id, fields, o), label), lane = S.lanes.get(t.id) ?? null, line = (key) => { if (key === null) S.lanes.delete(t.id); else S.lanes.set(t.id, key); see.draw(); };
			return open(place, [
				{ text: "Rename", run: () => see.rename(t.id) }, more(place, "Colour", TINTS.map((text, n) => ({ text, on: t.tint % 8 === n, run: () => set({ tint: n }, "track colour") }))), "-",
				{ text: "Add Track Above", run: () => act.addTrack(i) }, { text: "Add Track Below", run: () => act.addTrack(i + 1) }, { text: "Add Bus", run: () => act.addTrack(undefined, "bus") }, { text: "Duplicate Track", run: () => act.copyTrack(t) }, "-",
				{ text: "Volume Line", on: lane === "volume", run: () => line(lane === "volume" ? null : "volume") }, { text: "Pan Line", on: lane === "pan", run: () => line(lane === "pan" ? null : "pan") }, { text: "Clear Its Lines", disabled: !t.lines.volume && !t.lines.pan, run: () => hub.edit((d) => ({ doc: ["volume", "pan"].reduce((x, k) => edits.setLine(x, { track: t.id }, k, null).doc, d) }), "clear lines") }, "-",
				more(place, "Goes To", [{ text: "Master", on: !t.out, run: () => set({ out: null }, "where it goes") }, ...s.tracks.filter((x) => x.kind === "bus" && x.id !== t.id).map((b) => ({ text: b.name, on: t.out === b.id, run: () => set({ out: b.id }, "where it goes") }))]),
				{ text: "Only This One", title: "Solo it and no other", run: () => set({ solo: true }, "solo", { only: true }) }, { text: t.lock ? "Unlock" : "Lock", run: () => set({ lock: !t.lock }, t.lock ? "unlock track" : "lock track") }, { text: "Choose All Its Clips", disabled: !mine.length, run: () => hub.select(mine.map((c) => c.id)) }, ...typeof hub.exportTrack === "function" ? [{ text: "Export This Track…", run: () => hub.exportTrack(t.id) }] : [], { text: "Effects in the Mixer", run: () => hub.panel("mixer") }, "-",
				{ text: mine.length ? `Delete Track and ${mine.length} ${mine.length === 1 ? "Clip" : "Clips"}` : "Delete Track", danger: true, run: () => hub.edit((d) => edits.removeTrack(d, t.id), "delete track") }
			], "Track");
		}
	};
	const fadeItems = (side, head, c) => [...head ? [{ head }] : [], ...CURVES.map((v) => ({ text: CURVE[v], on: c[side] === v, run: () => act.curve(side, v) }))];
	/** The right click: on a point of a line it takes the point away, elsewhere it opens the menu that fits. */
	const menu = (at, place, sample) => {
		if (at.zone === "point" || at.zone === "lane-point") { hub.edit((d) => edits.removePoint(d, at.clip ? { clip: at.clip.id } : { track: at.row.track.id }, at.key, at.point), "remove point"); see.draw(); return; }
		if (at.zone === "fadeIn" || at.zone === "fadeOut") menus.fade(at, place); else if (at.clip) menus.clip(at, place, sample); else if (at.row || at.zone === "free") menus.lane(at, place, sample); else menus.ruler(place);
	};
	/** A double click on a point: straight, soft, or held until the next one. */
	const nextShape = (at) => { const target = at.clip ? { clip: at.clip.id } : { track: at.row.track.id }, o = at.clip ?? at.row.track, was = o.lines[at.key][at.point][2], shape = SHAPES[(SHAPES.indexOf(was) + 1) % SHAPES.length]; hub.edit((d) => edits.movePoint(d, target, at.key, at.point, { shape }), "shape of the line"); hub.notice({ line: "Straight to the next point.", smooth: "Soft to the next point.", hold: "Held until the next point." }[shape]); };
	return { act, menu, menus, nextShape, run: (a) => act[a.do](a.by) === true, command: (id) => COMMANDS[id] !== undefined && act[COMMANDS[id][0]](...COMMANDS[id].slice(1)) === true };
}
