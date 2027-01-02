// The sounds under the keyframes: a strip at the lower end of the timeline with the tracks and their clips, at the timeline's own zoom, and the place where sounds are dropped while the Sound view isn't in front. A drop
// anywhere on the timeline lands at that time; over the strip it lands on the track under the mouse. The strip is there when the file has sounds (View > Sounds on Timeline), and while a sound is dragged over the timeline.
// The clips on it are moved, shortened and faded with the hand of the Sound view (sound-hand.js), and have its menus (sound-keys.js) and the card Edit Sound (sound-card.js). The keyboard stays with the keyframes, but for Delete.
import { app } from "./app.js";
import { dock } from "./dock.js";
import { isSeen } from "./sound-held.js";
import { COLOURS, FLOOR, boxOf, clamp, hitFrom, layoutOf, paintStrip, paintStripOver, rowAt, sOf, whenText, wordsOf, xOf } from "./sound-draw.js";
import { el } from "./sound-fx-panel.js";
import { onEffects } from "./effects.js";
import { createCard } from "./sound-card.js";
import { onlySound } from "./sound-clock.js";
import { createHand } from "./sound-hand.js";
import { clipLines } from "./sound-more.js";
import { createActions, createKeys } from "./sound-keys.js";
import { RATE, heard, toSample } from "../../shared/sound.mjs";

const ROW = 40, EDGE = 8, UNDER = 6, LEAST = 150; // LEAST: a timeline lower than this shows the strip only while something is dragged
const low = new WeakMap();
/** The tracks that hold clips, all of one height. */
function lowered(sound) { let s = low.get(sound); if (!s) { s = { ...sound, tracks: sound.tracks.filter((t) => t.kind === "sound").map((t) => ({ ...t, height: ROW })) }; low.set(sound, s); } return s; }

export function createLane(hub, timeline) {
	const { left, right } = timeline.lane, root = el("div", "tl-lane"), base = el("canvas"), over = el("canvas"), names = el("div", "tl-lane-names"), rows = el("div", "tl-lane-rows"), line = el("div", "tl-lane-line"), says = el("span"), tipEl = el("div", "tl-lane-tip");
	root.append(base, over); names.append(rows); line.append(says); right.append(root, line, tipEl); tipEl.hidden = true; left.append(names); root.hidden = names.hidden = line.hidden = true;
	const ctx = base.getContext("2d"), top = over.getContext("2d"), col = {}; window.Look.colours(col, COLOURS);
	let high = 0, y = 0, held = null, wait = 0, last = null, painted = [], turn = 0, audio = 0, quietFor = { sound: null, set: new Set() };
	const lay = () => layoutOf(lowered(hub.sound())), view = () => timeline.lane.view(), scale = () => { const v = view(); return { w: right.clientWidth, h: high, t0: v.t0 * RATE, px: v.pxPerSec / RATE, y: FLOOR + y }; };
	const silent = () => { const s = hub.sound(); if (quietFor.sound !== s) quietFor = { sound: s, set: new Set(s.tracks.filter((t) => !heard(s, t)).map((t) => t.id)) }; return quietFor.set; };

	/** What the hand sees of it: as the Sound view, whose ruler would lie above the strip. */
	const S = { get g() { return { ...scale(), h: high + FLOOR, y }; }, line: "volume", lanes: new Map(), focus: null, guides: false, hover: null, dot: null, box: null, snap: null, cut: null, ghosts: null, guide: null };

	// ---- how high it is. While something is dragged there is always a free row for a new track, so nothing moves under the mouse
	const wanted = () => {
		const room = right.clientHeight, n = lay().rows.length; if (!room) return 0; if (held) return Math.min((n + 1) * ROW + UNDER, Math.max(ROW, Math.floor(room * .5)));
		const h = !hub.prefs.lane || hub.sound().clips.length === 0 || room < LEAST || timeline.graphInside() ? 0 : Math.min(n * ROW + UNDER, Math.floor(room * .4)); return hand.busy() && h > 0 ? Math.max(h, Math.min(high, room)) : h; // it grows for a new track, and while something is held it never gets lower under the mouse
	};
	const most = () => Math.max(0, (lay().rows.length + (held ? 1 : 0)) * ROW + UNDER - high);
	function fit() {
		const h = wanted(); if (h === 0) hand.end(); if (h !== high) { high = h; root.hidden = names.hidden = h === 0; root.style.height = names.style.height = `${h}px`; right.style.setProperty("--tl-lane", `${h}px`); timeline.lane.changed(); }
		if (!held) free.remove(); else if (!free.isConnected) rows.append(free);
		y = clamp(y, 0, most()); queue();
	}
	const queue = () => { turn ||= requestAnimationFrame(paint); };

	// ---- drawing: the clips only when something about them changed, the playhead and what is dragged each time
	function paint() {
		cancelAnimationFrame(turn); turn = 0; if (high === 0 || !right.clientWidth) return; const g = scale(), dpr = window.devicePixelRatio || 1, all = lay(), W = Math.max(1, Math.round(g.w * dpr)), H = Math.max(1, Math.round(high * dpr)), doc = hub.doc();
		for (const c of [base, over]) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.style.width = `${g.w}px`; c.style.height = `${high}px`; painted = []; }
		const shared = { g, col, dpr, font: window.Look.font, fps: doc.comp.fps, line: hub.prefs.soundKeys ? S.line : null, waves: hub.prefs.waves, silent: silent(), hover: S.hover, dot: S.dot, lanes: S.lanes }, now = [all, S.hover, S.dot, hub.selection, shared.silent, g.w, high, g.t0, g.px, y, dpr, window.Look.light(), audio, hub.prefs.waves, hub.prefs.soundKeys, doc.comp.length];
		if (now.length !== painted.length || now.some((v, i) => v !== painted[i])) { painted = now; paintStrip(ctx, { ...shared, lay: all, selection: hub.selection, audioFor: hub.audioFor, length: toSample(doc.comp.length) }); namesNow(all); }
		paintStripOver(top, { ...shared, time: timeline.graphInside() ? null : hub.sample(), box: S.box, snap: S.snap, coming: held?.show ? { ...held.show, sound: held.show.sound && lowered(held.show.sound) } : null });
	}
	/** The free row, there only while something is dragged. */
	const free = el("div", "tl-lane-name off free", "New track"); free.style.height = `${ROW}px`;
	let named = null; function namesNow(all) {
		rows.style.transform = `translateY(${-y}px)`; if (named === all) return; named = all;
		rows.replaceChildren(...all.rows.map(({ track: t }) => { const n = el("div", "tl-lane-name", t.name); n.dataset.tint = t.tint % 8 + 1; n.classList.toggle("off", silent().has(t.id)); n.style.height = `${ROW}px`; return n; }), ...held ? [free] : []);
	}

	// ---- a sound over the timeline
	const snapped = (at, free) => { if (!hub.prefs.snap || free) return at; const doc = hub.doc(), s = hub.edits.snap(doc, at, { points: points(doc), within: Math.max(1, 8 / scale().px) }); return s ? s.point.at : at; };
	let near = { doc: null, at: -1, list: null }; const points = (doc) => { const at = hub.sample(); if (near.doc !== doc || near.at !== at) near = { doc, at, list: hub.edits.snapPoints(doc, { frames: true, clips: true, hits: true, keys: true, markers: true, area: true, playhead: at }) }; return near.list; };
	/** Where something would land that is let go there: { at, track, fresh, ctrl, bad: why it can't }. */
	const landingAt = (e) => {
		const r = right.getBoundingClientRect(), g = scale(), h = e.clientY - (r.bottom - high), row = h >= 0 && high > 0 ? rowAt(lay(), g, h) : null, inside = h >= 0 && high > 0;
		return { at: Math.max(0, Math.round(snapped(sOf(g, e.clientX - r.left), e.altKey))), track: row?.track.id ?? null, fresh: inside && !row, ctrl: e.ctrlKey, inside, h, bad: hub.coming.shut(row?.track) };
	};
	function show(what, to) {
		const t = to.bad ? null : hub.coming.trial(what, to); held = { what, to, show: t && { ...t, whole: !to.inside, ...t.open && !to.inside ? { text: "" } : {} } }; fit();
		if (to.inside && most() > 0) y = clamp(y + (to.h > high - EDGE ? 6 : to.h < EDGE ? -6 : 0), 0, most()); else if (t?.track && t.sound) { const i = lowered(t.sound).tracks.findIndex((k) => k.id === t.track) * ROW; if (i < y || i + ROW > y + high) y = clamp(i < y ? i : i + ROW - high, 0, most()); }
		const x = xOf(scale(), to.at); line.hidden = false; says.textContent = to.bad ?? `${whenText(to.at, hub.doc().comp.fps, hub.timecode())}${t?.open && !to.inside ? `  ·  ${t.text}` : ""}`; line.classList.toggle("left", x + says.offsetWidth + 12 > right.clientWidth); line.style.transform = `translateX(${Math.round(x)}px)`;
	}
	const clear = () => { clearTimeout(wait); if (!held) return; held = null; line.hidden = true; fit(); };
	hub.held.previews.push(() => high > 0 && isSeen(held?.show));
	const mine = (e) => { const w = hub.coming.look(e.dataTransfer); return w && (w.from !== "files" || w.sounds > 0) ? w : null; };
	/** A folder can't be told from other files before it is let go, and it lands on no track: only words beside the mouse. */
	let hinted = null;
	const above = (e) => {
		const what = mine(e), was = hinted; hinted = !what && root.contains(e.target) ? hub.coming.folderHint(e.dataTransfer) : null; if (hinted) tip(hinted, e.clientX - right.getBoundingClientRect().left); else if (was || e.type === "dragenter") tip(null); if (!what) return; clearTimeout(wait); if (!held) { held = { what, to: null, show: null }; fit(); }
		const to = landingAt(e); last = what; show(what, to); e.preventDefault(); if (what.from !== "files" || to.bad) { e.stopPropagation(); e.dataTransfer.dropEffect = to.bad ? "none" : "copy"; }
	};
	/** The track of what was just put in comes into sight. */
	let had = null; const chosenRow = () => lay().rows.findIndex((r) => r.clips.some((c) => hub.selection.has(c.id))) * ROW, into = (i) => { if (i >= 0) y = clamp(clamp(y, i + ROW - high, i), 0, most()); queue(); }, seeRow = () => { if (hub.selection !== had) into(chosenRow()); };
	/** Another size of the window: the track of what is chosen stays in sight if it was. */
	const sized = () => { const i = chosenRow(), was = i >= y && i + ROW <= y + high; fit(); if (was) into(i); };
	/** Where files that were just let go on the timeline land; the way in is the window's own (dropped.js), for they may be of all kinds. */
	const places = new WeakMap();
	const drop = async (e) => {
		const what = mine(e), to = right.contains(e.target) ? landingAt(e) : null; clear(); if (hinted) { hinted = null; tip(null); } if (!to) return; if (what && (what.from !== "files" || to.bad)) { e.preventDefault(); e.stopPropagation(); if (!to.bad) { had = hub.selection; await hub.coming.put(e.dataTransfer, to); seeRow(); } return; }
		places.set(e, { what, to });
	};
	right.addEventListener("dragenter", above); right.addEventListener("dragover", above); right.addEventListener("drop", drop);
	root.addEventListener("dragleave", (e) => { if (hinted && !root.contains(e.relatedTarget)) { hinted = null; tip(null); } });
	right.addEventListener("dragleave", (e) => { if (!right.contains(e.relatedTarget)) { clearTimeout(wait); wait = setTimeout(clear, 60); } }); // going from one part of the timeline to another, the browser tells of leaving first
	/** A sound held on a tab for a moment brings that panel to the front: so it gets from the library beside the tracks to the keyframes, and back. */
	let tab = null, soon = 0; const leave = () => { clearTimeout(soon); tab = null; };
	window.addEventListener("dragover", (e) => { const t = e.target.closest?.("[data-tab]") ?? null; if (t === tab) return; leave(); if (!t || t.getAttribute("aria-selected") === "true" || !mine(e)) return; tab = t; soon = setTimeout(() => dock.show(t.dataset.tab), 400); }, true);
	for (const n of ["dragend", "drop"]) window.addEventListener(n, leave, true);
	window.addEventListener("dragend", clear); hub.on("coming", () => { if (held?.to && held.what === last) show(held.what, held.to); });

	// ---- the strip itself
	root.addEventListener("wheel", (e) => {
		if (!e.shiftKey && !e.altKey && most() > 0) { e.preventDefault(); y = clamp(y + (e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY), 0, most()); queue(); return; }
		e.preventDefault(); e.stopPropagation(); timeline.lane.canvas.dispatchEvent(new WheelEvent("wheel", e));
	}, { passive: false });
	const toSound = () => dock.show("sound"), menu = (e, list) => { e.preventDefault(); window.Suite.menu({ x: e.clientX, y: e.clientY }, list, { label: "Sounds" }); };
	const choices = () => [{ text: "Open Sound Tab", run: toSound }, { text: "Waveforms", on: hub.prefs.waves, run: () => hub.setPref("waves", !hub.prefs.waves) }, { text: "Sound Keys", title: "Keys for volume and pan on the clips, here and in the Sound view. Under the keyframes only volume is drawn", on: hub.prefs.soundKeys, run: () => hub.setPref("soundKeys", !hub.prefs.soundKeys) }, { text: "Sounds on Timeline", on: hub.prefs.lane, run: () => hub.setPref("lane", !hub.prefs.lane) }];
	/** To the side by the timeline's own wheel, so that the keyframes go along and its ends hold. */
	const scroll = (dx, dy) => { const was = [y, view().t0]; y = clamp(y + dy, 0, most()); if (dx) timeline.lane.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: dx, shiftKey: true, cancelable: true })); const went = y !== was[0] || view().t0 !== was[1]; if (went) queue(); return went; };
	const tip = (text, x = 0) => { tipEl.hidden = !text; if (!text) return; tipEl.textContent = text; tipEl.style.transform = `translateX(${Math.round(clamp(x + 14, 4, Math.max(4, right.clientWidth - tipEl.offsetWidth - 4)))}px)`; };
	const openCard = (c, quiet = false) => hub.card.open({ quiet, above: right.getBoundingClientRect().top, x: right.getBoundingClientRect().left + Math.max(0, xOf(scale(), c.at)) }), firstChosen = () => hub.sound().clips.find((c) => hub.selection.has(c.id));
	const see = {
		get lift() { return FLOOR; }, tool: "select", edge: EDGE, ownWheel: true, hint: "Double click to work on the sounds. Right click for more", lay, draw: queue, moved: queue, over: queue, scroll, zoomAt() {}, tip, keys: createKeys(hub, app, onlySound), fps: () => hub.doc().comp.fps, timecode: () => hub.timecode() === true, workArea: () => null,
		points: () => points(hub.doc()), brush: () => null, chosen: () => null, placeAt: async () => {}, reveal() {}, fit() {}, nameOf: (c) => wordsOf(lay(), c, c.file !== null ? hub.audioFor(lay().files.get(c.file)) : null).join("  ·  "), menu: (at, place, sample) => actions.menu(at, place, sample), nextShape: (at) => actions.nextShape(at),
		chose: (c) => openCard(c, true), open: (c) => openCard(c), edit: () => openCard(firstChosen()), pattern: () => { toSound(); hub.panel("pattern"); }, clipLines: (ids) => clipLines(hub, ids), also: choices
	};
	const actions = createActions(hub, S, see), hand = createHand(root, hub, S, see); hub.card = createCard(hub, actions.act);
	root.addEventListener("dblclick", (e) => { const p = hand.spot(e), at = hand.under(p.x, p.y); if (!at.clip) toSound(); else if (!["clip", "line", "point"].includes(at.zone)) openCard(at.clip); });
	names.addEventListener("dblclick", toSound); names.title = "Double click to work on the sounds. Right click for more"; names.addEventListener("contextmenu", (e) => menu(e, choices()));

	// ---- Delete: it is for the chosen sounds while the last press was on the strip, and never takes sounds and keyframes one after the other without a press in between
	let used = false, spent = false, picked = ""; const pick = () => JSON.stringify(app.store.selection);
	window.addEventListener("pointerdown", (e) => { if (!(e.target instanceof Element) || e.target.closest(".menu,.modal,.sound-card")) return; used = root.contains(e.target) || names.contains(e.target); spent = false; picked = used ? pick() : ""; }, true);
	const takes = (id, can) => {
		if (id !== "deleteKeys" || !used || high === 0 || pick() !== picked) return undefined; if (hub.selection.size) { if (!can) { actions.act.remove(); spent = true; } return true; } return spent ? !can : undefined;
	};
	app.registerCommandHooks({ beside: { onEffects: (id, can) => takes(id, can) ?? onEffects(id, can) } });

	hub.on("tab", () => hand.end()); for (const n of ["doc", "tab", "view", "shown"]) hub.on(n, fit); hub.on("selection", queue); hub.on("audio", () => { audio++; queue(); }); window.Look.onTheme(queue, false);
	Object.assign(timeline.lane, { height: () => high, painted: paint, turned: fit, sized }); fit(); // the timeline watches the size of `right`, asks the strip for its height and then draws both
	return {
		height: () => high,
		/** For the window's own drop: where the sounds among the files go, or null. Until `done` is called the strip says that they are being read. */
		landing(e) { had = hub.selection; const p = places.get(e); if (!p) return null; if (p.what && p.what.sounds === p.what.count) { held = { what: p.what, to: p.to, show: { ...hub.coming.reading(p.what, p.to), whole: !p.to.inside } }; fit(); } return { track: p.to.bad ? null : p.to.track, fresh: p.to.fresh, at: p.to.at, hit: true }; },
		done() { clear(); seeRow(); },
		// for tests: what is held, and where things are on the screen
		get held() { return held; }, at: (sample, track) => { const r = right.getBoundingClientRect(), g = scale(), row = track && lay().byTrack.get(track); return { x: r.left + xOf(g, sample), y: row ? r.bottom - high + row.top - y + ROW / 2 : r.top + 60, free: r.bottom - high + lay().total - y + ROW / 2, px: g.px }; }, box(id) { const c = lay().byClip.get(id), r = root.getBoundingClientRect(), b = boxOf({ ...scale(), y: y + FLOOR }, lay().byTrack.get(c.track), c); return { x: r.left + b.x, right: r.left + b.right, top: r.top + b.y, body: r.top + b.top, low: r.top + b.y + b.h }; }, hitOf: (sound, c) => hitFrom(layoutOf(sound), c)
	};
}
