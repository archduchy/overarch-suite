// What the pages Loudness and Spectrum share: which track is looked at, what is wanted from what plays while one of them is in sight, the two other ways to listen, and measuring whole things beside the window.
import { app } from "../app.js";
import { soundOf } from "../../../shared/sound.mjs";
import { helpFor, neededFor } from "../../../shared/sound-more/loudness-run.mjs";
import { matchLoudness } from "../../../shared/sound-more/loudness-edit.mjs";
import { numberOf } from "../../../shared/sound-more/loudness.mjs";
import { createMeasurer } from "../sound-play.js";
import { soundsReady } from "../sound-export.js";
import { button, el, fill, press, select } from "../sound-fx-panel.js";

/** What is kept for each open file, made by `first` when it is first asked for. A reading belongs to the file it was measured from: it shows only there, and is there when that one comes back. */
export function perFile(first) { const files = new WeakMap(); return (tab = app.tabs.active()) => { let f = files.get(tab); if (!f) files.set(tab, f = first()); return f; }; }
const desks = new WeakMap();
/** The one for this Sound view. */
export function deskOf(hub) { let d = desks.get(hub); if (!d) desks.set(hub, d = createDesk(hub)); return d; }
function createDesk(hub) {
	const wants = new Map(), fns = new Set(), measurerOf = perFile(createMeasurer), looked = perFile(() => ({ track: null })); let said = false; // a measurer for each file: Stop gives up only what was begun there
	const tell = () => { for (const fn of fns) fn(); }, there = () => { const { track } = looked(); return track !== null && hub.sound().tracks.some((t) => t.id === track) ? track : null; };
	/** Nothing is asked of the player while no page is in sight, so it costs nothing then. */
	const ask = () => { const l = hub.active() ? [...wants.values()] : []; hub.player.watch(l.length ? { track: there(), loud: l.some((w) => w.loud), spec: l.find((w) => w.spec)?.spec ?? null } : null); };
	hub.on("shown", ask); let was = null; const turned = () => { const now = there(); if (now !== was) { was = now; if (wants.size) ask(); tell(); } }; hub.on("doc", turned); hub.on("tab", turned);
	const limited = (doc, sound) => ({ ...doc, sound });
	const desk = {
		stop(tab) { measurerOf(tab).stop(); }, get track() { return there(); }, setTrack(id) { looked().track = id || null; was = there(); ask(); tell(); },
		/** `w` null: this page is out of sight. */
		look(page, w) { if (w) wants.set(page, w); else if (!wants.delete(page)) return; ask(); }, on(fn) { fns.add(fn); return () => fns.delete(fn); },
		get listening() { return hub.player.listening; },
		listen(o) { hub.player.listen(o); const { small, mono } = hub.player.listening; if ((small || mono) && !said) { said = true; hub.notice("Only what you hear changes. What is exported stays as it is.", 6000); } tell(); },
		/** Measures the mix or the chosen track, whole or only the work area. `tab`, here and below: the file it was begun in, for another one can be in front before it is done. */
		async mix(part, progress, tab) { const doc = hub.doc(), of = there(), measurer = measurerOf(tab), { audio, lost } = await soundsReady(doc), { fps, length, workArea } = doc.comp, rate = hub.RATE, [a, b] = part === "work" ? workArea : [0, length]; progress?.(0); const sound = soundOf(doc), hear = async (master, told) => (await measurer.measure([{ what: "mix", sound: { ...sound, master }, fps, from: a * rate, to: b * rate, track: of }], { files: filesFor(sound, audio), progress: told }))[0], r = await hear(sound.master, progress), help = r?.loud && !of ? await helpFor(sound.master, r.loud, async (m) => (await hear(m, () => progress?.(1))).loud) : null; return { ...r, help, doc, track: of, part, lost }; },
		/** Each of these clips by itself: a Map of id to { loud, spec }; clips with nothing in them are there, too. */
		async clips(doc, ids, progress, tab) {
			const s = soundOf(doc), by = new Map(s.clips.map((c) => [c.id, c])), list = ids.filter((id) => by.has(id)), part = { ...s, clips: neededFor(s, list.map((id) => by.get(id))) }; // one sound for all of them: it is copied to the worker once, which takes each clip out of it
			const { audio, lost } = await soundsReady(limited(doc, part)); progress?.(0); const r = await measurerOf(tab).measure(list.map((id) => ({ what: "clip", sound: part, fps: doc.comp.fps, id })), { files: filesFor(part, audio), progress }); return { levels: new Map(list.map((id, i) => [id, r[i]])), lost };
		},
		/** Sound files as they are. */
		async files(doc, list, progress, tab) { const s = soundOf(doc), { audio, lost } = await soundsReady(limited(doc, { ...s, files: list, patterns: [], clips: list.map((f) => ({ file: f.id, pattern: null, length: 1 })) })), have = list.filter((f) => audio(f.id)); progress?.(0); const r = have.length ? await measurerOf(tab).measure(have.map((f) => ({ what: "file", id: f.sha })), { files: filesFor({ files: have }, audio), progress }) : []; return { found: have.map((f, i) => ({ file: f, ...r[i] })), lost }; },
		/**
		 * Makes clips as loud as each other, as one step to undo. `way`: "loudest", "whole" or "peak"; `to` and `ceiling` as in loudness-edit.mjs. A clip whose own effects answer to loudness (a compressor) is measured again with its new volume, up to three times.
		 */
		async match(ids, { way, to, ceiling = null }, progress, tab) {
			const doc = hub.doc(), s = soundOf(doc), first = await desk.clips(doc, ids, progress, tab), read = (levels, w) => Object.fromEntries([...levels].map(([id, x]) => [id, x ? numberOf(x.loud, w) : null])); const opts = (levels) => ({ levels: read(levels, way), to, ...ceiling !== null && { peaks: read(levels, "peak"), ceiling } });
			let r = matchLoudness(doc, ids, opts(first.levels)); const odd = s.clips.filter((c) => ids.includes(c.id) && c.fx.some((f) => f.on)).map((c) => c.id);
			for (let i = 0; i < 3 && odd.length && r.doc !== doc; i++) { const again = await desk.clips(r.doc, odd, undefined, tab), o = { levels: read(again.levels, way), to: r.to, ...ceiling !== null && { peaks: read(again.levels, "peak"), ceiling } }, n = matchLoudness(r.doc, odd, o); if (!n.moved || Object.values(n.moved).every((v) => Math.abs(v) < .1)) break; r = { ...r, doc: n.doc }; }
			if (app.tabs.active() !== tab) { const t = "No clip was changed, because another file was opened meanwhile."; hub.notice(t); throw new Error(t); } if (hub.doc() !== doc) throw new Error("Something was changed while it was measured. Try it again."); hub.edit(() => ({ doc: r.doc, ids: r.ids, note: r.note }), way === "peak" ? "normalise peak" : "match loudness"); return { ...r, lost: first.lost, changed: r.doc !== doc };
		}
	};
	return desk;
}
const filesFor = (sound, audio) => sound.files.filter((f) => audio(f.id)).map((f) => ({ id: f.id, sha: f.sha, audio: audio(f.id) }));

/** The line at the top of both pages: what is looked at, and how it is listened to. */
export function createHead(hub, desk) {
	const root = el("div", "sp-head ms-head"), what = select("What is measured: the whole mix, or one track or bus by itself before the master", [], (v) => desk.setTrack(v));
	const way = (key, text, tip) => button("btn sp-small", text, tip, () => desk.listen({ [key]: !desk.listening[key] })), small = way("small", "Small Speaker", "Listen as from a phone: both sides in one, and nearly nothing under 200 Hz. Only what you hear changes, never an export"), mono = way("mono", "Mono", "Listen to both sides added into one, as from a single loudspeaker. Only what you hear changes, never an export");
	const listening = el("span", "sp-acts"); listening.append(small, mono); root.append(what, listening);
	const show = () => { const t = hub.sound().tracks; fill(what, [["", "Whole Mix"], ...t.map((x) => [x.id, `${x.name || x.id}${x.kind === "bus" ? " (Bus)" : ""}`])]); what.value = desk.track ?? ""; const l = desk.listening; press(small, l.small); press(mono, l.mono); };
	return { el: root, show };
}
/** A button that measures: says how far it is, and a second click gives up; each open file by itself. `run(progress, tab)` does it; what fails is said with `hint(text, tab)`. */
export function measureButton(hub, desk, text, tip, run, hint) {
	const runs = perFile(() => ({ busy: false, off: false, part: 0 })), show = () => { const r = runs(), t = r.busy ? "Stop" : text; if (b.textContent !== t) b.textContent = t; b.style.setProperty("--done", String(r.part)); b.classList.toggle("ms-busy", r.busy); };
	const b = button("btn sp-small ms-run", text, tip, async () => {
		const tab = app.tabs.active(), r = runs(tab); if (r.busy) { r.off = true; desk.stop(tab); return; } r.busy = true; r.off = false; r.part = 0; show(); hint("", tab);
		try { await run((part) => { if (r.off) throw new Error("stopped"); r.part = part; show(); }, tab); } catch (e) { if (e.message !== "stopped") { hint(/[.!?]$/.test(e.message) ? e.message : `It could not be measured: ${e.message}.`, tab); } } finally { r.busy = false; show(); }
	}); hub.on("tab", show); return b;
}
/** A canvas that is drawn at most once a picture, and only while it can be seen. `draw(x, w, h)`. */
export function createPlot(cls, label, draw) {
	const c = el("canvas", cls); c.setAttribute("role", "img"); c.setAttribute("aria-label", label); let due = 0;
	const now = () => { due = 0; const w = c.clientWidth, h = c.clientHeight, k = window.devicePixelRatio || 1; if (!w || !h) return; if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); } const x = c.getContext("2d"); x.setTransform(k, 0, 0, k, 0, 0); x.font = `10px ${getComputedStyle(c).fontFamily}`; x.textBaseline = "middle"; draw(x, w, h); };
	const paint = () => { due ||= requestAnimationFrame(now); }; new ResizeObserver(paint).observe(c); window.Look.onTheme(paint, false); return { el: c, paint };
}
export const INK = { grid: "", line: "", low: "", high: "", hold: "", bad: "", curve: "", point: "", bg: "", words: "" };
let coloured = false; export function colour() { if (!coloured) { coloured = true; window.Look.colours(INK, { grid: "--sp-grid", line: "--sp-zero", low: "--sp-meter", high: "--sp-meter-high", hold: "--sp-meter-hold", bad: "--sp-clip", curve: "--sp-curve", point: "--sp-point", bg: "--sp-plot", words: "--ink2" }); } }
