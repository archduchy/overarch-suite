// The Sound view (docs/130-contract.md, part D): track heads, ruler, clips and the strip for the panels. It takes the size of its host, wherever that lies, and draws nothing while it can't be seen.
// Sums and painting: sound-draw.js. The mouse: sound-hand.js. Keys and menus: sound-keys.js.
import { app } from "./app.js";
import { isSeen } from "./sound-held.js";
import { COLOURS, FLOOR, FREE, HEADS, boxOf, clamp, edge, fitPx, follow, layoutOf, maxScroll, paint, paintOver, rowTop, sOf, shiftRows, showKeyRow, stripOf, widths, wordsOf, xOf, zoomed } from "./sound-draw.js";
import { autoSpeed, createHand } from "./sound-hand.js";
import { COMMANDS, createActions, createKeys, keyAction } from "./sound-keys.js";
import { fetchFar, importMenu } from "./sound-library.js";
import { MORE_PANELS, clipLines } from "./sound-more.js";
import { createSliders, quickRest } from "./sound-head.js";
import { onlySound } from "./sound-clock.js";
import { button, el, gesture, iconButton, makeSwitch, numberBox, press, showSwitch } from "./sound-fx-panel.js";
import { RATE, heard, hitIn, longOf, soundOf, toSample } from "../../shared/sound.mjs";
import { typeTime } from "./numbers.js";
import { open as askLength, show as showLength } from "./comp-quick.js";

/** How much of the bar is shown, from everything to only the list: the name of each step and what gives way at it, besides what went before (look/sound.css). First space, twice, then words: the names of the tools, whose icons stay, and the word Studio. Then Export…, which is in the File menu too, and the switches, by how much they are needed and never by whether they are on, as the row would tell only half; Keyframes and Sound Keys are the last of them, as what is hidden must be seen to be hidden. After them To Roblox Studio…, the tools, and last the buttons of the panels. Library always stays. */
const ROOMS = [["all", ""], ["snug", "air"], ["close", "space"], ["icons", "toolnames"], ["short", "studio"], ["full", "export"], ["many", "guides"], ["most", "waves"], ["some", "scrub"], ["few", "snap"], ["less", "soundkeys"], ["none", "keyrow"], ["least", "roblox"], ["tiny", "tools"], ["bare", "panels"], ["last", "tool"]].map(([name], i, l) => [name, l.slice(0, i + 1).map((x) => x[1]).join(" ").trim()]);
/** What keys still do under an editor that lies over the tracks: move the playhead, snap. The rest would change clips nobody can see. */
const UNDER = new Set(["step", "before", "after", "snap"]);
const EXPORTS = "Saves the sound of this project as a file: one WAV, one for each track or clip, or a list. Opens the same window as Export… in the File menu";
const OVERLAP = [["layer", "Layer"], ["overwrite", "Overwrite"], ["crossfade", "Crossfade"]];

export function createSoundView(host, hub) {
	const { edits } = hub, root = el("div", "sound-view"), top = el("div", "sv-top"), corner = el("div", "sv-corner"), bar = el("div", "sv-bar"), body = el("div", "sv-body"), left = el("div", "sv-left"), sub = el("div", "sv-sub"), window_ = el("div", "sv-window"), heads = el("div", "sv-heads"), main = el("div", "sv-main"), canvas = el("canvas", "sv-canvas"), above = el("canvas", "sv-over"), tipEl = el("div", "sv-tip"), empty = el("div", "sv-empty"), strip = el("div", "sv-strip"), gripL = el("div", "sv-grip sv-grip-heads"), gripR = el("div", "sv-grip sv-grip-strip");
	top.append(corner, bar); window_.append(heads); left.append(sub, window_); main.append(canvas, above, empty, tipEl); body.append(left, gripL, main, gripR, strip); root.append(top, body); host.append(root); tipEl.hidden = empty.hidden = true;
	const ctx = canvas.getContext("2d"), over = above.getContext("2d"), col = {}; window.Look.colours(col, COLOURS);
	/** What is seen of the open file; every tab keeps its own part of it (`place`). */
	const S = { g: { w: 0, h: 0, t0: 0, px: 0, y: 0 }, line: "volume", lanes: new Map(), focus: null, guides: hub.prefs.guides !== false, hover: null, dot: null, box: null, snap: null, cut: null, ghosts: null, guide: null };
	const places = new WeakMap(); let shown = false, dpr = 0, fitted = true, size = { w: 0, h: 0 }, headsNow = () => typeof hub.prefs.heads === "number" && hub.prefs.heads !== HEADS ? hub.prefs.heads : null, own = { heads: headsNow(), strip: null }, brushClip = null;
	const lay = () => layoutOf(hub.sound()), fps = () => hub.doc().comp.fps, timecode = () => hub.timecode?.() === true, long = () => toSample(hub.doc().comp.length), extent = () => Math.max(long(), lay().end) * 1.02;
	const keep = (name, v) => { if (name in hub.prefs) hub.setPref(name, v); };

	// ---- what is asked again and again, worked out once for each document
	const keys = createKeys(hub, app, onlySound, () => hub.prefs.keyRow);
	let near = { doc: null, at: -1, row: true, list: [] };
	const points = () => { const doc = hub.doc(), at = hub.sample(), row = hub.prefs.keyRow; if (near.doc !== doc || near.at !== at || near.row !== row) near = { doc, at, row, list: edits.snapPoints(doc, { frames: true, clips: true, hits: true, keys: row, markers: true, area: true, playhead: at }) }; return near.list; };
	let quietFor = { sound: null, set: new Set() };
	const silent = () => { const s = hub.sound(); if (quietFor.sound !== s) quietFor = { sound: s, set: new Set(s.tracks.filter((t) => !heard(s, t)).map((t) => t.id)) }; return quietFor.set; };

	// ---- drawing: at most once for each picture of the screen, and only what changed
	let turn = 0, again = false, moved = false, last = null;
	/** The note of an empty view goes while something is held over it. */
	const emptyNow = () => { empty.hidden = !!S.ghosts || hub.sound().clips.length > 0 || hub.sound().tracks.length > 0; };
	const queue = () => { turn ||= requestAnimationFrame(flush); }, draw = () => { again = true; queue(); }, drawOver = queue;
	/** For a scroll up or down and for what the mouse is over: only the tracks that come into sight, and the rows whose clip changes. */
	const drawMoved = () => { moved = true; queue(); };
	const shared = () => ({ g: S.g, col, dpr, font: window.Look.font });
	function flush() {
		turn = 0; if (!shown || S.g.w <= 0 || S.g.h <= 0) return; if ((window.devicePixelRatio || 1) !== dpr) sized();
		if (again || moved) {
			if (last === null) ctx.reset(); // the first picture, or the one before broke off: what it cut out of the canvas would go on
			const had = again ? null : last; again = moved = false; last = null; // first of all: what is asked for while the heads are drawn comes with the next picture, and after a fault everything is painted
			S.g.y = clamp(S.g.y, 0, maxScroll(lay(), S.g.h)); const c = hub.doc().comp, { g } = S, keysShown = hub.prefs.soundKeys, v = { ...shared(), lay: lay(), fps: fps(), timecode: timecode(), length: long(), workArea: c.workArea.map(toSample), markers: (hub.doc().markers ?? []).map((m) => ({ at: toSample(m.t), name: m.name, length: toSample(m.length ?? 0) })), keys: keys(), selection: hub.selection, silent: silent(), focus: S.focus, lanes: keysShown ? S.lanes : new Map(), line: keysShown ? S.line : null, hover: S.hover, dot: S.dot, guides: S.guides, waves: hub.prefs.waves, audioFor: hub.audioFor };
			const same = [hub.doc(), v.keys, v.selection, v.silent, v.focus, v.line, keysShown, v.guides, v.waves, v.timecode, g.t0, g.px, g.w, g.h, dpr], bands = had && same.every((x, i) => x === had.same[i]) && [g.y, had.y].every((y) => Number.isInteger(y * dpr)) ? shiftRows(ctx, g, dpr, g.y - had.y) : null; // from between two pixels rows are painted with other edges
			if (bands) for (const s of [had, S]) for (const t of [s.hover && lay().byClip.get(s.hover)?.track, s.dot?.clip && lay().byClip.get(s.dot.clip)?.track, s.dot?.track]) { const row = t && lay().byTrack.get(t); if (row && (had.hover !== S.hover || JSON.stringify(had.dot) !== JSON.stringify(S.dot))) bands.push([rowTop(g, row), rowTop(g, row) + row.height]); }
			paint(ctx, v, bands); last = { same, y: g.y, hover: S.hover, dot: S.dot }; if (!bands || had.y !== g.y) drawHeads();
		}
		emptyNow(); freshNow(); paintOver(over, { ...shared(), time: hub.sample(), box: S.box, snap: S.snap, cut: S.cut, ghosts: S.ghosts, guide: S.guide, lay: lay(), fps: fps(), line: hub.prefs.soundKeys ? S.line : null, waves: hub.prefs.waves });
	}
	function sized() {
		dpr = window.devicePixelRatio || 1; const { width: w, height: h } = main.getBoundingClientRect(); S.g.w = w; S.g.h = h;
		for (const c of [canvas, above]) { const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr)); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } } if (fitted && w > 0) { S.g.px = fitPx(w, extent()); S.g.t0 = 0; } again = true;
	}
	/** As much of the bar as there is room for, tried out from all of it on: its words change with what is chosen and hidden, so their width is measured. What says that something is hidden stays to the last, where it is a sign alone. */
	function relayout() {
		const { width: w, height: h } = host.getBoundingClientRect(); size = { w, h }; if (w <= 0 || h <= 0) return;
		const open = Boolean(hub.prefs.panel), at = widths(w, own.heads, open ? own.strip ?? stripOf(w, hub.prefs.panel, hub.prefs.strip) : 0); root.style.setProperty("--sv-heads", `${at.heads}px`); strip.style.width = `${at.strip}px`; strip.hidden = gripR.hidden = !open;
		sized(); fitBar(); draw(); queue();
	}
	/** The bar shows as much as it has room for, measured: a button is either whole on it or in the list at its end. */
	function fitBar() {
		if (!shown || bar.clientWidth === 0) return; const end = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight) + .1;
		for (const [room, without] of ROOMS) { bar.dataset.room = room; bar.dataset.without = without; if ([...bar.children].every((b) => b.getBoundingClientRect().right <= end)) break; }
		const away = SWITCHES.filter(([b]) => gone(b)), there = SWITCHES.filter(([b]) => !gone(b)); if (away.some(([b]) => b === document.activeElement)) moreB.focus(); // the keyboard goes along into the list
		moreB.classList.toggle("sv-lit", (there.length > 0 && !there.some(([, on]) => on()) && away.some(([, on]) => on())) || away.some(([b, on]) => (b === keyRowB || b === soundKeysB) && !on())); moreB.title = away.length ? `More\n${away.map(([b, on]) => `${b.textContent} is ${on() ? "on" : "off"}`).join("\n")}` : "More"; // a dot says what the bar alone would hide: all on it are off but one in the list is on, or the keyframes or the sounds' keys are hidden by a switch in the list
	}
	const watch = new ResizeObserver(() => { if (!shown) return; const r = host.getBoundingClientRect(), m = main.getBoundingClientRect(); if (r.width !== size.w || r.height !== size.h || m.width !== S.g.w || m.height !== S.g.h) { relayout(); cancelAnimationFrame(turn); flush(); } }); for (const n of [host, main, bar]) watch.observe(n); document.fonts.addEventListener("loadingdone", () => fitBar()); // the words get another width
	window.Look.onTheme(draw, false);
	for (const c of [canvas, above]) c.addEventListener("contextrestored", draw); // it comes back empty

	// ---- where the view is
	const scroll = (dx, dy) => { const { t0, y } = S.g; S.g.t0 = edge(S.g, t0 + dx / S.g.px, extent()); S.g.y = clamp(y + dy, 0, maxScroll(lay(), S.g.h)); if (S.g.t0 === t0 && S.g.y === y) return false; if (dx) fitted = false; if (S.g.t0 === t0) drawMoved(); else draw(); return true; };
	const zoomAt = (factor, x) => { S.g = zoomed(S.g, S.g.px * factor, x, extent()); fitted = false; draw(); }, fit = () => { fitted = true; S.g.px = fitPx(S.g.w, extent()); S.g.t0 = 0; draw(); };
	const zoom = (kind) => { if (kind === "fit") return fit(); const x = xOf(S.g, hub.sample()); zoomAt(kind === "in" ? 1.5 : 1 / 1.5, x >= 0 && x <= S.g.w ? x : S.g.w / 2); };
	/** Brings a place into the window when it isn't in it. */
	const reveal = (sample) => { const t0 = follow(S.g, sample, extent()); if (t0 !== S.g.t0) { S.g.t0 = t0; draw(); } };
	const tip = (text, x = 0, y = 0) => { tipEl.hidden = !text; if (!text) return; tipEl.textContent = text; const w = tipEl.offsetWidth, h = tipEl.offsetHeight; tipEl.style.transform = `translate(${Math.round(clamp(x + 14, 4, Math.max(4, S.g.w - w - 4)))}px,${Math.round(y + 20 + h > S.g.h ? Math.max(0, y - h - 8) : y + 20)}px)`; };

	// ---- what is painted, and put on a key
	/** The sound chosen in the library: { from: "file" | "foley" | "folder", id, name }; null when there is none. */
	const picked = () => hub.panels?.library?.chosen?.() ?? null;
	const brush = () => {
		const w = hub.tool === "draw" && hub.drawWith ? hub.sound().patterns.find((x) => x.id === hub.drawWith.pattern) : null; if (w) { const length = Math.max(1, Math.round(longOf(w, fps()))); return { fields: { pattern: w.id, length }, length, hit: 0, name: w.name }; } // "Draw with This" in the pattern panel: one pass of it
		const p = picked(), f = p?.from === "file" ? hub.sound().files.find((x) => x.id === p.id) : null; if (f) return { fields: { file: f.id }, length: f.frames, hit: hitIn(f, 0, f.frames), name: f.name }; if (p?.from === "foley" || p?.from === "folder") return { far: true, name: p.name, length: 60 / S.g.px, hit: 0 }; // how long it is, is known when it is here
		const s = hub.sound(), c = brushClip; if (!c || !(c.file !== null ? s.files : s.patterns).some((x) => x.id === (c.file ?? c.pattern))) return null;
		const { id, track, at, group, link, ...fields } = c; return { fields, length: c.length, hit: edits.hitAt({ ...hub.doc(), sound: { ...s, clips: [c] } }, c) - c.at, name: wordsOf(lay(), c, null)[0] };
	};
	const usable = (id) => { const t = hub.sound().tracks.find((x) => x.id === id); return t && t.kind === "sound" && !t.lock ? id : null; };
	const placeAt = async (at, track = S.focus) => {
		const b = brush(), to = usable(track); if (!b) { hub.notice("Choose a sound in the library first, or a clip to put there once more."); return; }
		if (b.far) { try { await hub.importFiles(await fetchFar(picked()), { track: to, at, hit: true }); } catch (e) { hub.notice(`${b.name} could not be put in: ${e.message}`); } return; }
		hub.edit((d) => edits.addClip(d, { ...b.fields, track: to, at, atHit: true, mode: hub.prefs.overlap }), "place sound");
	};

	/** A click on a clip shows its settings where the library was; with nothing chosen the library is back. */
	let lent = false; hub.on("selection", () => { if (!lent || hub.selection.size) return; lent = false; if (hub.prefs.panel === "clip") hub.panel("library"); });
	const see = {
		lay, draw, keyRow: () => hub.prefs.keyRow, moved: drawMoved, over: drawOver, scroll, zoomAt, tip, keys, fps, timecode, points, brush, placeAt, reveal, fit, chosen: picked, workArea: () => hub.doc().comp.workArea.map(toSample), nameOf: (c) => wordsOf(lay(), c, c.file !== null ? hub.audioFor(lay().files.get(c.file)) : null).join("  ·  "),
		open: (c) => hub.panel(c.pattern !== null ? "pattern" : "clip"), pattern: () => hub.panel("pattern"), chose: () => { if (hub.prefs.panel === "library" && !hub.panels?.library?.stays) { hub.panel("clip"); lent = true; } }, menu: (at, place, sample) => actions.menu(at, place, sample), nextShape: (at) => actions.nextShape(at), rename: (id) => { rename(id); }, pan: (id) => { rows.get(id)?.pan(); }, clipLines: (ids) => clipLines(hub, ids), setGuides(on) { S.guides = on; keep("guides", on); tools(); draw(); }
	};
	const actions = createActions(hub, S, see), hand = createHand(canvas, hub, S, see), { act } = actions;

	// ---- the bar: tools, switches, panels. What has no room goes into the list at its end
	const TOOLS = [["select", "Select", "Select: choose and move clips (V)"], ["razor", "Razor", "Razor: cut where you click, with Shift all tracks (C)"], ["slip", "Slip", "Slip: move the sound inside its clip (Y)"], ["draw", "Draw", "Draw: paint the chosen sound or pattern (P)"]], PANELS = [["library", "Library", "Your sounds"], ["clip", "Clip", "The chosen clip's settings and effects"], ["mixer", "Mixer", "Loudness of the tracks"], ["pattern", "Pattern", "Steps of the chosen pattern"], ...MORE_PANELS];
	const toolSeg = el("div", "seg sv-tools"), toolOf = new Map(), panelSeg = el("div", "seg sv-panels"), panelOf = new Map(); toolSeg.setAttribute("role", "group"); toolSeg.setAttribute("aria-label", "Tool"); panelSeg.setAttribute("role", "group"); panelSeg.setAttribute("aria-label", "Panel");
	for (const [k, text, title] of TOOLS) { const b = button("ico", undefined, title, () => hub.setTool(k)); b.dataset.tool = k; b.append(el("span", "sv-tool-name", text)); b.setAttribute("aria-label", text); toolOf.set(k, b); toolSeg.append(b); }
	for (const [k, text, title] of PANELS) { const b = button("", text, `${title}. Click again to close`, () => hub.panel(hub.prefs.panel === k ? "" : k)); b.dataset.panelButton = k; panelOf.set(k, b); panelSeg.append(b); }
	const set = (name) => () => hub.setPref(name, !hub.prefs[name]), chord = (id) => { const c = app.currentKeymap().map[id]?.[0]; return c ? app.layoutChord(c) : ""; };
	const snapB = makeSwitch("Snap", "On: hits, starts and ends snap to frames, keys, markers and other clips. Hold Alt while dragging for once without", set("snap"), "sv-b sv-snap"), scrubB = makeSwitch("Scrub Sound", "On: you hear the sound while you move the playhead", set("scrub"), "sv-b sv-scrub"), guidesB = makeSwitch("Guide Lines", "On: thin lines run through all tracks where the animation has keys and markers", () => see.setGuides(!S.guides), "sv-b sv-guides"), wavesB = makeSwitch("Waveforms", "On: the clips show their waveforms, here and under the keyframes", set("waves"), "sv-b sv-waves");
	const keyRowB = makeSwitch("Keyframes", "On: the row of the animation's keyframes is in sight under the ruler, with their guide lines. While they are hidden nothing snaps to them, and the tracks get the room", set("keyRow"), "sv-b sv-keyrow"), soundKeysB = makeSwitch("Sound Keys", "On: the keys for volume and pan on the clips are in sight with their lines, here and under the keyframes. While they are hidden they can't be moved; what they do is still heard", set("soundKeys"), "sv-b sv-soundkeys");
	/** The switches in their order: the button, whether it is on, its shortcut. The bar and the list at its end both read this. */
	const SWITCHES = [[snapB, () => hub.prefs.snap, () => "S"], [scrubB, () => hub.prefs.scrub], [guidesB, () => S.guides], [wavesB, () => hub.prefs.waves, () => chord("toggleWaveforms")], [keyRowB, () => hub.prefs.keyRow, () => chord("toggleSoundKeyframes")], [soundKeysB, () => hub.prefs.soundKeys]];
	const robloxB = button("btn sv-b sv-roblox", undefined, "Brings the sounds of this animation into Roblox Studio, as a file or straight into a place that is open there", () => hub.toRoblox()); { const words = el("span"); words.append("To Roblox", el("span", "sv-studio", " Studio"), "…"); robloxB.append(words); } robloxB.setAttribute("aria-label", "To Roblox Studio…");
	const exportB = button("btn sv-b sv-export", "Export…", EXPORTS, () => hub.exportSound()), showExport = () => { const none = !hub.sound().clips.length; exportB.disabled = none; exportB.title = none ? "There is no sound in this project yet, so there is nothing to export" : EXPORTS; };
	const toolB = button("btn sv-b sv-tool-now", "Select", "Choose the tool", () => window.Suite.menu(toolB, TOOLS.map(([k, text, title]) => ({ text, title, on: hub.tool === k, run: () => hub.setTool(k) })), { label: "Tool" }));
	const gone = (b) => b.getClientRects().length === 0;
	const moreB = iconButton("more", "More", () => window.Suite.menu(moreB, [
		gone(toolSeg) && gone(toolB) ? TOOLS.map(([k, text, title]) => ({ text, title, on: hub.tool === k, run: () => hub.setTool(k) })) : [],
		SWITCHES.filter(([b]) => gone(b)).map(([b, on, keys]) => ({ text: b.textContent, title: b.title, on: on(), count: keys?.() || undefined, run: () => b.click() })),
		PANELS.filter(([k]) => gone(panelOf.get(k))).map(([k, text]) => ({ text, on: hub.prefs.panel === k, run: () => hub.panel(hub.prefs.panel === k ? "" : k) })),
		[...gone(exportB) ? [{ text: "Export…", title: exportB.title, disabled: exportB.disabled, run: () => hub.exportSound() }] : [], ...gone(robloxB) ? [{ text: "To Roblox Studio…", title: robloxB.title, run: () => hub.toRoblox() }] : []]
	].filter((g) => g.length).flatMap((g, i) => i ? ["-", ...g] : g), { label: "More" }), "sv-more");
	bar.append(toolSeg, toolB, ...SWITCHES.map(([b]) => b), el("span", "sv-gap"), panelSeg, exportB, robloxB, moreB);
	// over the heads: tracks, import, and how clips lie on each other
	const addB = iconButton("plus", "Add a track", () => act.addTrack(), "sv-add"), importB = button("btn sv-b", "Import…", "Bring sounds in: files at the playhead, or a folder into the library", () => importMenu(importB, hub, () => void hub.pick({ at: hub.sample(), track: usable(S.focus) }))), overlapB = button("btn sv-b sv-overlap", undefined, "What happens where clips overlap", () => window.Suite.menu(overlapB, OVERLAP.map(([k, text]) => ({ text, on: hub.prefs.overlap === k, title: { layer: "Both are heard where clips overlap", overwrite: "The clip put down cuts away what lies under it", crossfade: "Where clips overlap one fades into the other" }[k], run: () => hub.setPref("overlap", k) })), { label: "Where clips overlap" })), overlapIs = el("span", "sv-overlap-is"), overlapSays = el("span", "", "Overlap"); overlapSays.append(overlapIs); overlapB.append(overlapSays);
	sub.append(addB, importB, el("span", "sv-gap"), overlapB);
	// the time and Play stand here too, because the timeline with its own may be out of sight: the same clock with the same classes at the same place, so nothing jumps from one tab to the other
	const playB = iconButton("play", "Play (Space)", () => hub.toggle(), "sv-play"), timeEl = el("span", "tl-time sv-time"), clockEl = el("div", "tl-clock"), lengthB = button("tl-comp", undefined, "", () => void askLength(lengthB, hub.store())); clockEl.append(timeEl, el("span", "tl-secs"), lengthB); corner.append(clockEl, playB); timeEl.title = "Current time. Click: frames or timecode. Double-click: type a frame or a time (+12 and -5 count from here)";
	let playing = null; const clock = () => {
		if (timeEl.querySelector("input")) return; // a time is being typed
		const text = app.timeline.timeText(); if (timeEl.textContent !== text) timeEl.textContent = text; showLength(lengthB, hub.doc(), hub.store().time);
		const on = hub.playing(); if (on !== playing) { playing = on; playB.replaceChildren(window.Suite.icon(on ? "pause" : "play")); playB.title = on ? "Stop (Space)" : "Play (Space)"; playB.setAttribute("aria-label", playB.title); }
	};
	const typeNow = () => typeTime(timeEl, hub.store(), clock); timeEl.addEventListener("click", () => app.commandCtx.timeline.flipTimecode()); timeEl.addEventListener("dblclick", typeNow);
	const tools = () => {
		showExport();
		for (const [k, b] of toolOf) press(b, hub.tool === k); toolB.textContent = TOOLS.find(([k]) => k === hub.tool)?.[1] ?? "Select"; for (const [k, b] of panelOf) press(b, hub.prefs.panel === k); for (const [b, on, keys] of SWITCHES) showSwitch(b, on(), keys?.()); showKeyRow(hub.prefs.keyRow); root.classList.toggle("sv-nokeys", !hub.prefs.keyRow);
		{ const word = OVERLAP.find(([k]) => k === hub.prefs.overlap)?.[1] ?? "Layer"; overlapIs.textContent = `: ${word}`; overlapB.title = `What happens where clips overlap. Now: ${word}`; overlapB.setAttribute("aria-label", `Overlap: ${word}`); }
	};
	const importE = button("btn", "Import Sounds…", "Bring sounds in: files at the playhead, or a folder into the library", () => importMenu(importE, hub, () => void hub.pick({ at: hub.sample() }))), libraryE = button("btn", "Open Library", "Search your own sound library", () => hub.panel("library")), emptyRow = el("div", "sv-empty-row"); emptyRow.append(importE, libraryE); empty.append(el("p", undefined, "No sounds yet. Import some, or drag them here. They go where the playhead stands."), emptyRow);

	// ---- the heads: only those that can be seen are there
	const rows = new Map(); let held = null;
	/** A drag on a head or an edge: `move(dx, dy, e)`, Escape calls `back`. */
	const pull = (e, move, back = () => {}, up = () => {}) => {
		if (e.button !== 0) return; e.preventDefault(); const node = e.currentTarget; let moved = false; node.setPointerCapture(e.pointerId);
		const mv = (n) => { const dx = n.clientX - e.clientX, dy = n.clientY - e.clientY; if (!moved && Math.hypot(dx, dy) < 3) return; moved = true; move(dx, dy, n); }, esc = (k) => { if (k.key !== "Escape") return; k.preventDefault(); k.stopImmediatePropagation(); back(); moved = null; end(); };
		const end = () => { node.removeEventListener("pointermove", mv); node.removeEventListener("lostpointercapture", end); window.removeEventListener("blur", end); window.removeEventListener("keydown", esc, true); if (node.hasPointerCapture(e.pointerId)) node.releasePointerCapture(e.pointerId); up(moved); draw(); };
		node.addEventListener("pointermove", mv); node.addEventListener("lostpointercapture", end); window.addEventListener("blur", end); window.addEventListener("keydown", esc, true);
	};
	const trackOf = (id) => hub.sound().tracks.find((t) => t.id === id);
	function head(id) {
		const box = el("div", "sv-head"), grab = el("div", "sv-tint"), name = el("span", "sv-name"), line1 = el("div", "sv-line"), parts = createSliders(hub, id, trackOf(id).kind === "bus"), low = el("div", "sv-lower"), meter = el("div", "sv-meter"), bars = [el("i"), el("i")]; box.dataset.track = id; meter.append(...bars); meter.setAttribute("aria-hidden", "true");
		const set = (fields, label, o) => hub.edit((d) => edits.setTrack(d, id, fields, o), label), small = (cls, text, title, run) => button(`sv-s ${cls}`, text, title, run);
		const m = small("sv-m", "M", "Mute this track", () => set({ mute: !trackOf(id).mute }, "mute track")), fx = small("sv-fx", "FX", "", () => hub.trackEffects(id)), s = small("sv-solo", "S", "Hear only this track. Ctrl+click: this one and no other", (e) => { const on = !trackOf(id).solo; set({ solo: on }, "solo track", e.ctrlKey && on ? { only: true } : undefined); }), l = small("sv-lock", undefined, "Lock: its clips can't be changed", () => set({ lock: !trackOf(id).lock }, "lock track")); l.append(window.Suite.icon("lock")); l.setAttribute("aria-label", l.title);
		const pan = numberBox(hub, { label: "track pan", tip: "Pan: -100 is left, 100 is right. Ctrl+click for the middle", step: 1, decimals: 0, suffix: "", min: -100, max: 100, rest: 0, edit: (d, v) => edits.setTrack(d, id, { pan: v }) }); quickRest(pan.el, () => set({ pan: 0 }, "track pan")); const place = el("span", "sv-pan"); place.append(el("span", "sv-pan-name", "Pan"), pan.el);
		new MutationObserver(() => { if (!pan.el.querySelector("input")) box.classList.remove("panning"); }).observe(pan.el, { childList: true });
		line1.append(name, place, fx, m, s, l); box.append(grab, line1, parts.el, meter, low); low.title = "Drag to change the height";
		low.addEventListener("pointerdown", (e) => { e.stopPropagation(); const g = gesture(hub, "track height"), h = trackOf(id).height; pull(e, (dx, dy) => g.apply((d) => edits.setTrack(d, id, { height: Math.round(clamp(h + dy, 24, 400)) })), g.cancel); });
		box.addEventListener("pointerdown", (e) => { // the head itself: chosen, and dragged to another place in the list
			S.focus = id; draw(); if (e.target.closest("button,.num,input") || e.button !== 0) return; const g = gesture(hub, "order of tracks"), all = lay(), from = all.rows.findIndex((r) => r.track.id === id), r0 = window_.getBoundingClientRect(); let timer = 0, last = null;
			const go = () => { const y = last.clientY - r0.top + S.g.y, over_ = all.rows.findIndex((r) => y < r.top + r.height / (all.rows.indexOf(r) < from ? 2 : 1)), to = over_ < 0 ? all.rows.length - 1 : over_; g.apply((d) => edits.moveTrack(d, id, to)); };
			const run = () => { timer = requestAnimationFrame(run); if (last && scroll(0, autoSpeed(last.clientY - r0.bottom + 16) - autoSpeed(r0.top + 16 - last.clientY))) go(); };
			held = id; pull(e, (dx, dy, n) => { last = n; if (!timer) { box.classList.add("held"); run(); } go(); }, g.cancel, () => { cancelAnimationFrame(timer); box.classList.remove("held"); held = null; });
		});
		box.addEventListener("contextmenu", (e) => { if (e.target.closest(".num,input")) return; e.preventDefault(); S.focus = id; draw(); actions.menus.track(trackOf(id), { x: e.clientX, y: e.clientY }); });
		// the head holds the pointer from the press on, so the browser gives the double click to the head and not to the name
		box.addEventListener("dblclick", (e) => { const r = name.getBoundingClientRect(); if (!e.target.closest("button,.num,input") && e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom) rename(id); });
		let was = null, peak = [0, 0];
		return {
			box, name, peak,
			set(row, y) {
				const t = row.track; box.style.transform = `translateY(${y}px)`; box.classList.toggle("focus", S.focus === id); parts.set(row, hub.selection); if (was === t) return; was = t; box.style.height = `${t.height}px`; box.classList.toggle("flat", t.height < 38); box.classList.toggle("low", t.height < 54); box.classList.toggle("tall", t.height >= 72); box.classList.toggle("bus", t.kind === "bus"); box.dataset.tint = t.tint % 8 + 1; if (!name.querySelector("input")) name.textContent = t.name;
				{ const n = t.fx.filter((f) => f.on).length; fx.classList.toggle("on", n > 0); fx.title = `Effects of this track, in the Mixer: ${n ? `${n} on` : "none on"}`; fx.setAttribute("aria-label", fx.title); } press(m, t.mute); press(s, t.solo); press(l, t.lock); pan.set(t.pan); name.title = `Double click to rename. Drag to change the order. Pan: right click${t.pan ? ` (now ${Math.round(t.pan)})` : ""}`;
			},
			/** From the track's menu: the number opens to type in, as by a click on it. In a narrow head, where it has no place, it stands where the name is until it is done. */
			pan() {
				if (!place.getClientRects().length) box.classList.add("panning"); const r = pan.el.getBoundingClientRect(), at = { bubbles: true, cancelable: true, button: 0, clientX: r.left + 4, clientY: r.top + 4 };
				for (const type of ["mousedown", "mouseup"]) pan.el.dispatchEvent(new MouseEvent(type, at));
			},
			meter(next) { let live = false; for (const i of [0, 1]) { peak[i] = Math.max(next?.[i] ?? 0, peak[i] < .001 ? 0 : peak[i] * .86); if (peak[i] > 0) live = true; bars[i].style.transform = `scaleY(${peak[i] <= 0 ? 0 : clamp((20 * Math.log10(peak[i]) + 60) / 66, 0, 1).toFixed(3)})`; bars[i].classList.toggle("hot", peak[i] >= 1); } return live; }
		};
	}
	function drawHeads() {
		const all = lay(), seen = new Set(); for (const r of all.rows) { const y = r.top - S.g.y; if (y > S.g.h || y + r.height < 0) if (r.track.id !== held) continue; const id = r.track.id; seen.add(id); let h = rows.get(id); if (!h) { h = head(id); rows.set(id, h); heads.append(h.box); } h.set(r, y); }
		for (const [id, h] of rows) if (!seen.has(id)) { if (h.box.contains(document.activeElement)) document.activeElement.blur(); h.box.remove(); rows.delete(id); }
	}
	/** The name of the new track, there only while something is held over it. */
	const fresh = el("div", "sv-fresh", "New track"); fresh.hidden = true; heads.append(fresh);
	function freshNow() {
		const t = S.ghosts?.[0]?.coming, on = Boolean(t?.fresh && !t.whole); fresh.hidden = !on; if (!on) return;
		fresh.style.height = `${t.sound ? layoutOf(t.sound).byTrack.get(t.track).height : FREE}px`; fresh.style.transform = `translateY(${lay().total - S.g.y}px)`;
	}
	function rename(id) {
		const row = lay().byTrack.get(id); if (!row) return; const y = row.top - S.g.y; if (y < 0 || y + row.height > S.g.h - FLOOR) { S.g.y = clamp(row.top, 0, maxScroll(lay(), S.g.h)); drawHeads(); draw(); }
		const { name } = rows.get(id), i = el("input", "txt sv-rename"); i.type = "text"; i.value = row.track.name; i.maxLength = 200; i.spellcheck = false; i.setAttribute("aria-label", "Name of the track"); name.replaceChildren(i); i.focus(); i.select(); let done = false;
		const end = (good) => { if (done) return; done = true; const v = i.value.trim(); i.remove(); if (good && v && trackOf(id) && v !== trackOf(id).name) hub.edit((d) => edits.setTrack(d, id, { name: v }), "rename track"); name.textContent = trackOf(id)?.name ?? ""; };
		i.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); end(true); } else if (e.key === "Escape") { e.preventDefault(); end(false); } }); i.addEventListener("blur", () => end(true)); i.addEventListener("pointerdown", (e) => e.stopPropagation());
	}
	window_.addEventListener("wheel", (e) => { e.preventDefault(); scroll(0, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY); }, { passive: false });
	window_.addEventListener("contextmenu", (e) => { if (e.target !== window_ && e.target !== heads) return; e.preventDefault(); actions.menus.lane({ zone: "free" }, { x: e.clientX, y: e.clientY }, hub.sample()); });
	window_.addEventListener("dblclick", (e) => { if (e.target === window_ || e.target === heads) act.addTrack(); });
	gripL.title = gripR.title = "Drag to change the width"; gripL.addEventListener("pointerdown", (e) => { const w = left.getBoundingClientRect().width, was = own.heads; pull(e, (dx) => { own.heads = w + dx; relayout(); }, () => { own.heads = was; relayout(); }, (moved) => { if (moved) keep("heads", own.heads); }); }); gripL.addEventListener("dblclick", () => { own.heads = null; keep("heads", HEADS); relayout(); });
	gripR.addEventListener("pointerdown", (e) => { const w = strip.getBoundingClientRect().width; pull(e, (dx) => { own.strip = w - dx; relayout(); }, () => { own.strip = null; relayout(); }, (moved) => { if (moved) hub.setPref("strip", Math.round(strip.getBoundingClientRect().width)); own.strip = null; relayout(); }); });
	let beats = 0, level = null; const beat = () => { beats = 0; let live = false; for (const [id, h] of rows) if (h.meter(level?.tracks?.[id])) live = true; level = null; if (live && shown) beats = requestAnimationFrame(beat); };

	// ---- sounds dragged in: from the library, or files from Explorer. The view shows them as the clips they will be (sound-coming.js), as far as anybody can know
	const target = (e) => { const p = hand.spot(e), at = hand.under(p.x, Math.max(FLOOR, p.y)), row = at.row ?? null; return { p, bad: hub.coming.shut(row?.track), track: row?.track.id ?? null, fresh: !row, at: hand.snapTo(sOf(S.g, p.x), e.altKey), ctrl: e.ctrlKey }; };
	const ghostsOf = (what) => [{ coming: { ...what, y: FLOOR + lay().total - S.g.y + 2 } }]; let coming = null; hub.held.previews.push(() => isSeen(S.ghosts?.[0]?.coming));
	const enter = (e) => {
		const what = hub.coming.look(e.dataTransfer); if (!what) return; e.preventDefault(); e.stopPropagation(); const t = target(e); e.dataTransfer.dropEffect = t.bad ? "none" : "copy"; coming = t.bad ? null : { what, t };
		S.ghosts = coming && ghostsOf(hub.coming.trial(what, t)); tip(t.bad, t.p.x, t.p.y); drawOver();
	};
	hub.on("coming", () => { if (coming && S.ghosts) { S.ghosts = ghostsOf(hub.coming.trial(coming.what, coming.t)); drawOver(); } });
	/** The track of what was just put in comes into sight. */
	const seeRow = () => { const row = lay().rows.find((r) => r.clips.some((c) => hub.selection.has(c.id))); if (row) { S.g.y = clamp(S.g.y, row.top + row.height - (S.g.h - FLOOR), row.top); draw(); } };
	const drop = async (e) => {
		const what = hub.coming.look(e.dataTransfer); if (!what) return; e.preventDefault(); e.stopPropagation(); const t = target(e); coming = null; hand.clear(); if (t.bad) return;
		const wait = hub.coming.reading(what, t), mine = wait && ghostsOf(wait), had = hub.selection; if (mine) { S.ghosts = mine; drawOver(); } await hub.coming.put(e.dataTransfer, t); if (hub.selection !== had) seeRow(); if (mine && S.ghosts === mine) { S.ghosts = null; drawOver(); }
	};
	for (const [t, fn] of [["dragenter", enter], ["dragover", enter], ["drop", drop], ["dragleave", (e) => { if (!main.contains(e.relatedTarget)) { coming = null; hand.clear(); } }]]) main.addEventListener(t, fn);
	window.addEventListener("dragend", () => { if (coming) { coming = null; hand.clear(); } });

	// ---- what the hub tells
	const seen = (name, fn) => hub.on(name, (...a) => { if (shown) fn(...a); });
	seen("doc", () => { showExport(); if (fitted && !hand.busy()) S.g.px = fitPx(S.g.w, extent()); clock(); draw(); }); seen("audio", draw); let stood = null; // where the playhead was: another file has its own (below), and coming to it is no move, so its view stays where it was
	seen("time", () => { const s = hub.sample(), moved = s !== stood; stood = s; clock(); if (moved && !hand.busy()) reveal(s); drawOver(); }); hub.on("tool", () => { if (hub.tool !== "draw") hub.drawWith = null; if (shown) { tools(); fitBar(); hand.clear(); draw(); } });
	hub.on("selection", () => { const id = hub.selection.size === 1 ? [...hub.selection][0] : null, c = id && lay().byClip.get(id); if (c) { brushClip = c; S.focus = c.track; } if (shown) draw(); });
	hub.on("view", () => { own.heads = headsNow(); if ("guides" in hub.prefs) S.guides = hub.prefs.guides !== false; tools(); if (shown) relayout(); });
	hub.on("meters", (m) => { level = m; if (shown) beats ||= requestAnimationFrame(beat); }); app.store.on("selection", () => { if (shown) draw(); }); app.onPlayingChange(() => { if (shown) clock(); });
	let tabNow = app.tabs.active(); hub.on("tab", () => { // every open file keeps its zoom, its place and which lines are shown
		hand.end(); places.set(tabNow, { g: { ...S.g }, fitted, lanes: S.lanes, focus: S.focus }); tabNow = app.tabs.active(); const p = places.get(tabNow); S.lanes = p?.lanes ?? new Map(); S.focus = p?.focus ?? null; fitted = p?.fitted ?? true; if (p) S.g = { ...p.g }; else S.g = { ...S.g, t0: 0, y: 0 };
		S.hover = S.dot = null; brushClip = null; stood = hub.sample(); showExport(); if (shown) relayout();
	});
	const modifier = (e) => { if (shown && ["Alt", "Control", "Shift"].includes(e.key)) hand.again(e); }; window.addEventListener("keydown", modifier); window.addEventListener("keyup", modifier);
	tools();

	return {
		el: root, strip, big: body, relayout, zoom, state: S,
		typeTime() { typeNow(); return true; },
		show(on) { if (on === shown) return; shown = on; if (on) { stood = hub.sample(); tools(); clock(); relayout(); reveal(stood); } else { hand.end(); cancelAnimationFrame(turn); turn = 0; tip(null); } },
		key(e) { if (hand.busy()) { hand.key(e); return e.code !== "Space"; } const a = keyAction(e); if (a === null) return false; return hub.editing && !UNDER.has(a.do) || actions.run(a); },
		/** During a drag the app's commands about sounds do nothing, and don't go on to the keyframes either. */
		command: (id) => hand.busy() ? COMMANDS[id] !== undefined : actions.command(id), can: (id) => !hand.busy() && actions.can(id),
		// for tests: where things are on the screen
		place: (id) => { const c = lay().byClip.get(id), row = c && lay().byTrack.get(c.track), r = canvas.getBoundingClientRect(); if (!row) return null; const b = boxOf(S.g, row, c); return { ...b, x: r.left + b.x, right: r.left + b.right, y: r.top + b.y, top: r.top + b.top }; },
		at: (sample, track) => { const r = canvas.getBoundingClientRect(), row = track && lay().byTrack.get(track); return { x: r.left + xOf(S.g, sample), y: r.top + (row ? rowTop(S.g, row) + row.height / 2 : 16), free: r.top + FLOOR + lay().total - S.g.y + FREE / 2 }; }
	};
}
