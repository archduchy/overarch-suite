// The Sound view's middle (docs/130-contract.md): what is open, what is chosen, the sounds in memory, the player, and the one way to change a document. The
// view and its panels get this hub and nothing else. Nothing in here is made before a document has sound or the view is opened.
import { app } from "./app.js";
import { dock } from "./dock.js";
import { RATE, soundOf, frameSample } from "../../shared/sound.mjs";
import * as basic from "../../shared/sound-edit.mjs";
import * as routing from "../../shared/sound-more/routing-edit.mjs";
import * as sounds from "./sound-audio.js";
import { createPlayer, wake } from "./sound-play.js";
import { createSoundView } from "./sound-view.js";
import { createMixer } from "./sound-mixer.js";
import { createPattern } from "./sound-pattern.js";
import { createLibrary } from "./sound-library.js";
import { createClipPanel } from "./sound-clip.js";
import { createMore } from "./sound-more.js";
import { createMade } from "./sound-more/made.js";
import { startTakes } from "./sound-more/takes.js";
import { createComing, placeAll } from "./sound-coming.js";
import { exportTrack, exportClips, exportSound } from "./export.js";
import { createHeld } from "./sound-held.js";
import { openToRoblox } from "./sound-to-roblox.js";
import { mayBeLate, lateText } from "../../shared/sound-late.mjs";
import { hearing, onlySound, passOf, timeOf } from "./sound-clock.js";
const edits = { ...basic, ...routing };

const { store, tabs } = app, own = () => window.sounds;
const PREFS = { snap: true, scrub: true, overlap: "layer", keep: true, panel: "library", strip: 260, delay: 0, guides: true, heads: 380, waves: true, lane: true, keyRow: true, soundKeys: true, recording: {} };
/** `onClick`, `tip`, `word`: what a click on the line does, and the word that says so. */
const says = (text, ms, onClick, tip, word) => app.timeline.notice(text, ms, onClick, tip, word);
const told = new Set();
/** A fault that would come again and again is said once for each file or cause. */
const sayOnce = (key, text) => { if (told.has(key)) return; told.add(key); says(text, 9000); };

export function createSound(host) {
	const listeners = new Map(), prefs = { ...PREFS }; let selection = new Set(), tool = "select", view = null, shown = false, player = null, led = null, panels = null, more = null;
	const on = (event, fn) => { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return () => listeners.get(event).delete(fn); };
	const emit = (event, ...a) => { for (const fn of [...listeners.get(event) ?? []]) fn(...a); };

	// ---- what is chosen: clips that are there; every tab has its own
	const chosen = new WeakMap();
	const select = (ids, { add = false } = {}) => {
		const there = new Set(soundOf(store.doc).clips.map((c) => c.id)), next = new Set([...add ? selection : [], ...ids].filter((id) => there.has(id)));
		if (next.size === selection.size && [...next].every((id) => selection.has(id))) return;
		selection = next; emit("selection");
	};

	// ---- changing a document: only this way, always one undo step (or one for each group)
	const edit = (fn, label, group) => {
		const out = {}; store.apply((doc) => { const r = fn(doc); if (!r) return doc; if (r.doc === undefined) return r; Object.assign(out, r); return r.doc; }, label, group);
		if (out.ids) select(out.ids); if (out.note) says(out.note); return out;
	};

	// ---- the sounds themselves: asked for once for each file and document, kept by their fingerprint
	const asked = new Map(), pathNow = () => tabs.active().path;
	const load = async (file) => {
		const from = pathNow(), key = file.sha; if (asked.get(key) === (from ?? "")) return; asked.set(key, from ?? "");
		try {
			const bytes = await own().read(from, { id: file.sha, ext: file.ext, path: file.path });
			if (bytes) await sounds.addBytes(file.sha, bytes, file.ext); else sounds.missing(file.sha);
		} catch (e) { sounds.missing(file.sha, e.message); sayOnce(`read ${key}`, `${file.name} could not be read: ${e.message}`); }
		emit("audio", file.sha);
	};
	const audioFor = (file) => { const a = sounds.audioFor(file); if (a.state === "missing" || a.state === "loading") void load(file); return a; };
	/** After Find, or when a file came back: look again. */
	const again = (file) => { asked.delete(file.sha); sounds.forget(file.sha); return load(file); };
	sounds.onAudio((sha) => { if (sounds.audioFor({ sha }).state === "loading") asked.delete(sha); if (player?.playing) player.update(store.doc); emit("audio", sha); });
	/** The sounds every open tab has had, those that Undo can bring back among them. A sound that belongs to none of them any more leaves the memory. */
	const had = new Map(); let filesNow = null;
	const letGo = (sha) => { if (![...had.values()].some((s) => s.has(sha)) && !tabs.list().some((t) => t.store.doc.sound?.files.some((f) => f.sha === sha))) sounds.forget(sha); };
	const keepNote = () => { const files = store.doc.sound?.files; if (!files || files === filesNow) return; filesNow = files; const id = tabs.active().id, s = had.get(id) ?? new Set(); had.set(id, s); for (const f of files) s.add(f.sha); };
	const closed = () => { const open = new Set(tabs.list().map((t) => t.id)); for (const [id, s] of [...had]) if (!open.has(id)) { had.delete(id); for (const sha of s) letGo(sha); } };
	const loadAll = () => { if (store.doc.sound) for (const f of soundOf(store.doc).files) audioFor(f); };

	// ---- playing
	const quiet = () => window.__animator.quiet === true;
	const playerNow = () => {
		if (!player) { player = createPlayer({ quiet: quiet(), moving: () => app.isPlaying() }); player.settings.delay = prefs.delay; player.onMeters((m) => emit("meters", m)); }
		return player;
	};
	/** Opens the output ahead of time where sound is likely, so the first one doesn't come late. It closes itself when unused (sound-play.js). */
	const prepare = () => { if (shown || store.doc.sound) playerNow().ready(); };
	const failed = () => { if (player?.state !== "failed") return false; sayOnce(`player ${player.why}`, `No sound: ${player.why}. The animation still plays.`); return true; };
	/** After a failure each sound that is asked for tries the output again: a device can come back. While the playhead is moved not at every step. */
	let tried = -Infinity; const tryAgain = (p, now) => { if (p.state !== "failed") return true; const t = performance.now(); if (!now && t - tried < 3000) return false; tried = t; if (now) told.delete(`player ${p.why}`); p.close(); return true; };
	/** For the app's own Play: null when there is nothing to hear, so it plays by its own clock as it always did. */
	const play = (st, speed) => {
		if (!hearing(st.doc)) return null; loadAll(); const p = playerNow(); tryAgain(p, true);
		let was = st.doc, since = 0, alone = null, from = 0;
		const begin = () => {
			const { workArea, fps, loop } = st.doc.comp, pass = passOf(workArea, fps, loop); from = pass.starts(st.time); since = performance.now(); alone = null;
			p.start({ doc: st.doc, from: frameSample(from, fps), speed: speed(), loop: { from: pass.from, length: pass.length } });
		};
		begin();
		led = {
			/** The time that is heard now. Null until the first sound is out; when none comes, the animation goes on by itself and it is said why. */
			time() {
				const { workArea, fps, loop } = st.doc.comp, now = p.now(); if (alone === null && now) return timeOf(now.sample, workArea, fps, loop);
				if (alone === null && (failed() || performance.now() - since > 2000)) { alone = performance.now(); from = Math.round(st.time * fps); if (p.state !== "failed") sayOnce("slow", "The sound did not start in time. The animation plays without it."); }
				return alone === null ? null : app.playTime(from / fps, (performance.now() - alone) / 1000 * speed(), workArea, fps, loop);
			},
			/** After a change of the document: sound alone goes on and is heard in a moment, anything else stops playing as before. */
			goesOn() { if (!onlySound(was, st.doc)) return false; was = st.doc; loadAll(); p.update(st.doc); return true; },
			again: begin,
			stop() { p.stop(); led = null; }
		};
		return led;
	};
	/** Moving the playhead by hand is heard, unless that is switched off or it plays. */
	let last = { doc: store.doc, time: store.time };
	const moved = () => {
		const same = last.doc === store.doc, from = last.time; last = { doc: store.doc, time: store.time }; emit("time");
		if (same && from !== store.time && prefs.scrub && !app.isPlaying() && hearing(store.doc)) { loadAll(); const p = playerNow(); if (tryAgain(p)) p.scrub(store.doc, frameSample(Math.round(store.time * store.doc.comp.fps), store.doc.comp.fps)); }
	};
	const preview = (audio, o) => { const p = playerNow(); tryAgain(p, true); p.preview(audio, o); };

	// ---- bringing sounds in
	let busy = false;
	/** Sounds that were picked, dropped or taken from Foley: into memory, into the document, and one after another onto a track from `at` (a sample) on, with `fresh` onto a new one. `place: false`: only into the document. */
	const importFiles = async (list, { track = null, at = null, place = true, hit = false, fresh = false } = {}) => {
		const tab = tabs.active(), good = [], bad = [], what = (list ?? []).some((f) => f.refused && f.other) ? "file" : "sound";
		for (const f of list ?? []) {
			if (f.refused) { bad.push(`${f.name}: ${f.refused}`); continue; }
			try { good.push({ f, audio: await sounds.addBytes(f.id, f.bytes, f.ext) }); } catch (e) { bad.push(`${f.name}: ${e.message}`); }
		}
		if (tabs.active() !== tab) { says("The sounds were not put in, because another file was opened meanwhile."); return []; }
		let made = [];
		const done = good.length && edit((doc) => {
			const parts = good.map(({ f, audio }) => ({ record: { sha: f.id, name: f.name, ext: f.ext, frames: audio.frames, channels: audio.channels.length, hits: audio.hits, path: prefs.keep || !f.path ? null : f.path, source: f.source ?? null, roblox: f.roblox ?? null } }));
			const r = placeAll(doc, parts, { track, fresh, hit, place, at: at ?? frameSample(Math.round(store.time * doc.comp.fps), doc.comp.fps), mode: prefs.overlap === "overwrite" ? "overwrite" : "layer" }); made = r.files;
			return { doc: r.doc, ids: place ? r.ids : undefined, note: r.note };
		}, good.length > 1 ? "import sounds" : "import sound");
		// an MP3 or AAC that doesn't say how late its sound begins: said once for each file, never guessed
		const late = good.filter(({ f }) => !told.has(`late ${f.id}`) && mayBeLate(f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes))); for (const { f } of late) told.add(`late ${f.id}`);
		if (late.length) says([done.note, lateText(late.map(({ f }) => f.name))].filter(Boolean).join(" "), 12000);
		if (bad.length) await app.showMessage(bad.length > 1 ? `Some ${what}s were not taken` : `This ${what} was not taken`, bad.join("\n"));
		return made;
	};
	const pick = async (o) => {
		if (busy) return []; busy = true;
		try { const got = await own().pick(); return got ? await importFiles(got, o) : []; } catch (e) { await app.showMessage("Import Sounds", e.message); return []; } finally { busy = false; }
	};
	const find = async (file) => {
		try {
			const got = await own().find(pathNow(), { id: file.sha, ext: file.ext, name: file.name, path: file.path }); if (!got) return false;
			if (got.refused) { await app.showMessage("Find Sound", got.refused); return false; }
			await sounds.addBytes(file.sha, got.bytes, file.ext); if (got.path && file.path) edit((doc) => edits.relink(doc, file.id, got.path), "find sound");
			emit("audio", file.sha); return true;
		} catch (e) { await app.showMessage("Find Sound", e.message); return false; }
	};
	/** After a document was written: its sounds go into the assets folder beside it. A sentence when that failed. */
	const saved = async (doc, path) => {
		const { files } = soundOf(doc), kept = files.filter((f) => f.path === null);
		try {
			const lost = await own().keep(path, kept.map((f) => ({ id: f.sha, ext: f.ext })));
			if (lost.length) says(`Saved. ${kept.filter((f) => lost.includes(f.sha)).map((f) => f.name).join(", ")}: the sound file is missing, its clips are kept`, 9000);
			return null;
		} catch (e) { return `The file was saved, but not its sounds:\n${e.message}\n\nYour work is still here. Make room or pick another folder, then save again.`; }
	};

	const setPref = (name, value) => {
		if (!(name in PREFS) || prefs[name] === value) return; prefs[name] = value; if (name === "delay" && player) player.settings.delay = value;
		own().saveSettings({ ...prefs }).catch((e) => sayOnce("settings", `The Sound view's settings could not be kept: ${e.message}`)); emit("view");
	};
	const ready = own().settings().then((s) => { if (s?.note) sayOnce("settings", s.note); for (const k of Object.keys(PREFS)) if (s && typeof s[k] === typeof PREFS[k]) prefs[k] = s[k]; if (player) player.settings.delay = prefs.delay; emit("view"); }, (e) => sayOnce("settings", `The Sound view's settings could not be read: ${e.message}`));

	const hub = {
		RATE, edits, prefs, ready, on, emit, edit, select, audioFor, again, preview, importFiles, pick, find, setPref,
		store: () => store, doc: () => store.doc, sound: () => soundOf(store.doc), notice: says, message: app.showMessage,
		get selection() { return selection; }, get tool() { return tool; }, get player() { return playerNow(); }, get panels() { return panels; }, get view() { return view; },
		setTool(t) { if (t !== tool) { tool = t; emit("tool"); } },
		/** The sounds of this animation into Roblox Studio: the file, what still has no id there, what Roblox can't copy. */
		toRoblox: () => openToRoblox(hub),
		exportTrack, exportClips, exportSound,
		/** The Mixer at the effects of a track, whatever was open beside the tracks. */
		trackEffects(id) { setPref("panel", "mixer"); panels?.mixer.effects(id); },
		/** Whether the timeline shows its times as timecode; the Sound view does the same. */
		timecode: () => app.commandCtx.timeline.timecode(),
		endPreview: () => player?.endPreview(), playing: () => app.isPlaying(), toggle: () => app.runCommand("play", app.commandCtx),
		sample: () => frameSample(Math.round(store.time * store.doc.comp.fps), store.doc.comp.fps),
		/** Opens a page of the sound design places, wherever it is (sound-more.js). */
		design(id, what) { if (!shown || dock.active() !== "sound") dock.show("sound"); more?.open(id, what); }, get editing() { return more?.editing === true; },
		/** Which strip is open beside the tracks ("" for none). */
		panel(name) { setPref("panel", name ?? ""); }, active: () => shown
	};

	/** The panel came into sight or went out of it (studio/dock.js). Playing goes on either way. */
	const show = (yes) => {
		if (yes && !view) {
			view = createSoundView(host, hub);
			const strip = view.strip; panels = { library: createLibrary(strip, hub), clip: createClipPanel(strip, hub), mixer: createMixer(strip, hub), pattern: createPattern(strip, hub), ...(more = createMore(strip, view.big, hub)).panels };
			const panelNow = () => { for (const [k, p] of Object.entries(panels)) p.show(shown && prefs.panel === k); }; on("view", panelNow); on("shown", panelNow);
		}
		shown = yes; view?.show(yes); emit("shown"); if (yes) { loadAll(); prepare(); } else player?.endPreview(); return true;
	};
	let sounding = false; const soundCame = () => { const now = !!store.doc.sound; if (now && !sounding) prepare(); sounding = now; };
	/** Another file came to the front. The store tells its new document and time before the tabs tell of the switch, so whoever hears first comes here: what was chosen must not be looked for in the other file. */
	let tabNow = tabs.active().id; const turned = () => {
		if (tabs.active().id === tabNow) return;
		dispatchEvent(new Event("scroll")); // an open menu closes at that: its lines are about clips and tracks of the file before, and the same ids are in this one too
		chosen.set(tabs.list().find((t) => t.id === tabNow) ?? {}, selection); tabNow = tabs.active().id; filesNow = null; keepNote(); last = { doc: store.doc, time: store.time };
		player?.endPreview(); selection = new Set(); select([...chosen.get(tabs.active()) ?? []]); if (shown) loadAll(); sounding = !!store.doc.sound; prepare(); emit("tab"); emit("selection");
	};
	hub.coming = createComing(hub); hub.held = createHeld(); hub.letGo = letGo;
	/** Every maker of sounds ends here: made({ name, channels, by, version, data }, { at } | { replace } | { place: false }) (sound-more/made.js). */
	hub.made = createMade(hub, { own, tab: () => tabs.active(), addBytes: sounds.addBytes }); startTakes(hub);
	keepNote(); tabs.on("list", closed); store.on("doc", () => { turned(); keepNote(); select([...selection]); soundCame(); emit("doc"); }); store.on("time", () => { turned(); moved(); }); tabs.on("switch", turned);
	window.addEventListener("focus", prepare); wake(); soundCame();

	return Object.assign(hub, {
		/** What the window's bundle asks (besideSound there). */
		door: {
			show, play, saved,
			/** Its key and its line in the menu: to the Sound view, and from it back to the timeline as it was, bars or graph. */
			turn: () => dock.active() === "sound" && dock.shows("sound") ? dock.show(!dock.isOpen("timeline") ? "view" : app.timeline.graphInside() ? "graph" : "timeline") : dock.show("sound"),
			/** Go to Time… while the timeline's own time is out of sight. */
			typeTime: () => shown && view.typeTime(),
			/** Waveforms on the clips ("waves") and the sounds under the keyframes ("lane"): whether they are shown, and the other way round. */
			shows: (name) => prefs[name], flip: (name) => setPref(name, !prefs[name]),
			import: () => void pick(), toRoblox: () => void hub.toRoblox(), zoom: (kind) => view?.zoom(kind), format: () => emit("view"),
			key: (e) => { if (more?.key(e) === true) return true; const p = panels?.[prefs.panel]; return p?.key?.(e) === true || view.key(e) === true; }, command: (id) => (hub.editing ? more : view).command(id) === true,
			/** Whether that command would do something to the sounds now, and whether the keyframes can't be seen in the view that is in sight, hidden or under an editor: the bundle then leaves them alone (keysUnseen there). */
			can: (id) => (hub.editing ? more : view).can(id), hidesKeys: () => shown && (!prefs.keyRow || hub.editing), editing: () => hub.editing
		}
	});
}
