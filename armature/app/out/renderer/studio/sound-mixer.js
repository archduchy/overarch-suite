// The mixer: one strip for every track, bus and the whole, with a fader, a meter and where the sound goes. Meters are drawn only while something sounds.
import { app } from "./app.js";
import { SILENT, dbOf } from "../../shared/sound.mjs";
import { dbShare, shareDb } from "./sound-draw.js";
import { FX } from "../../shared/sound-fx.mjs";
import { button, choice, createFxList, el, fill, iconButton, menuOn, moreOn, moveMenu, nameField, numberBox, openLines, placeBand, press, rangeOf, reachOf, select, gesture, rounded } from "./sound-fx-panel.js";

// --- sums -----------------------------------------------------------------------------------------------------------------------------------------
/** The fader runs over its slider as loudness does over a clip's line: most room around 0 dB. */
export const faderPos = (db) => Math.round(dbShare(db) * 1000), faderDb = (pos) => rounded(shareDb(pos / 1000), 1);
const HOLD = 1200, FALL = 40, DROP = 20, GONE = .001; // ms a peak stays; dB a second the bar and then the peak fall; what is nothing
/** A meter after `dt` ms in which `peak` (1 = full) was heard at time `now`: it rises at once and falls slowly; a clip stays lit until it is put out. */
export function meterStep(m, peak, now, dt) {
	const fall = (v, rate) => { const x = v * 10 ** (-rate * dt / 20000); return x < GONE ? 0 : x; };
	const level = Math.max(peak, fall(m.level, FALL)); let { hold, since } = m;
	if (peak >= hold && peak > 0) { hold = peak; since = now; } else if (now - since > HOLD) hold = Math.max(level, fall(hold, DROP));
	return { level, hold, since, clip: m.clip || peak >= 1 };
}
export const meterShare = (gain) => dbShare(dbOf(gain));
/** Where a track or bus can go, by its output or a send: the whole, or a bus whose sound doesn't come round to it again. */
export const outputsFor = (sound, track) => sound.tracks.filter((b) => b.kind === "bus" && b.id !== track.id && !reachOf(sound, b.id).has(track.id));
/** What a bus is for: "return" when tracks only send to it, or when nothing goes there yet and it has effects; else "bus". Tracks: "sound". */
export function busKind(sound, t) {
	if (t.kind !== "bus") return "sound"; if (sound.tracks.some((x) => x.out === t.id)) return "bus"; return t.fx?.length || sound.tracks.some((x) => x.sends?.some((y) => y.to === t.id)) ? "return" : "bus";
}
/** The strips from left to right: tracks, buses, returns, the whole. */
export const stripOrder = (sound) => ["sound", "bus", "return"].flatMap((kind) => sound.tracks.filter((t) => busKind(sound, t) === kind).map((t) => t.id)).concat("master");
/** The tracks that can make another quieter: every one whose compressor could hear them without going round in a circle. */
export const duckersFor = (sound, id) => { const shut = reachOf(sound, id); return sound.tracks.filter((t) => t.id !== id && !shut.has(t.id)); };
const RETURNS = ["reverb", "delay", "echo", "chorus", "convolve", "shimmer"]; // what a return is mostly for, as far as it is there; the rest is added in its effects

const NEW = "*new"; // no id of a track looks like this
const INK = { low: "", high: "", hold: "", reduce: "", bg: "" };
let coloured = false;
const still = () => ({ level: 0, hold: 0, since: 0, clip: false });

export function createMixer(host, hub) {
	const root = el("div", "sp-root sp-mixer"); root.dataset.panel = "mixer"; root.hidden = true; host.append(root);
	if (!coloured) { coloured = true; window.Look.colours(INK, { low: "--sp-meter", high: "--sp-meter-high", hold: "--sp-meter-hold", reduce: "--sp-reduce", bg: "--sp-plot" }); }
	const edits = () => hub.edits, strips = el("div", "sp-strips"), rack = el("div", "sp-rack"), effects = el("div", "sp-mixfx"), bar = el("div", "sp-head"), says = el("p", "sp-hint", "No tracks yet. Drag a sound onto the timeline to make one.");
	const addBus = button("btn sp-small", "Add Bus", "A strip that several tracks can go through together", () => hub.edit((d) => edits().addTrack(d, { kind: "bus" }), "add bus"));
	const addTrack = button("btn sp-small", "Add Track", "A new track for sounds", () => hub.edit((d) => edits().addTrack(d, {}), "add track"));
	/** What Bluetooth headphones hold back: the picture waits as long. Kept with the view, not in the animation, and not in an export. */
	const late = app.numberField({ value: 0, step: 1, decimals: 0, suffix: " ms", min: -200, max: 1000, rest: () => 0, onChange: (v) => hub.setPref("delay", v === 0 ? 0 : -v) }), lateBox = el("span", "sp-late", "Sound Is Late By");
	late.el.setAttribute("aria-label", "The sound is late by"); lateBox.title = "Bluetooth headphones often sound 100 to 300 ms late. Set how late, and the picture waits, so both meet. It changes nothing in an export"; lateBox.append(late.el);
	const lateNow = () => late.set(hub.prefs.delay === 0 ? 0 : -hub.prefs.delay); hub.on("view", lateNow); lateNow();
	const addReturn = button("btn sp-small", "Add Return", "A bus with an effect that several tracks share: each sends as much to it as it needs", () => {
		const kinds = RETURNS.filter((k) => FX[k]); window.Suite.menu(addReturn.getClientRects().length ? addReturn : add, [{ head: "Return with" }, ...kinds.map((k) => ({ text: FX[k].name, value: k }))], { label: "Add a return" }).then((kind) => {
			if (!kind) return; const from = open !== null && open !== "master" && part === "sends" ? [open] : [], r = hub.edit((d) => edits().addReturn(d, { kind, tracks: from }), "add return"); if (r.track) { strips.querySelector(`[data-strip="${r.track}"]`)?.scrollIntoView({ inline: "nearest", block: "nearest" }); if (!from.length) hub.notice("Now give tracks a send to it, with Sends."); }
		});
	});
	const duckButton = button("btn sp-small", "Duck…", "Make one track quieter while another sounds. The quick way: it sets up a compressor for you. For more control over how it goes down and comes back, add the effect Ducker", () => ducking(duckBox.hidden));
	/** The four in one, where the panel is low and narrow: a second row of buttons would take the room of the faders. */
	const add = button("btn sp-small", "Add", "A track, a bus or a return, and making one track quieter under another", () => window.Suite.menu(add, [{ text: "Track", run: () => addTrack.click() }, { text: "Bus", run: () => addBus.click() }, { text: "Return…", run: () => setTimeout(() => addReturn.click()) }, "-", { text: "Duck…", run: () => duckButton.click() }], { label: "Add" }));
	add.classList.add("sp-all"); add.append(window.Suite.arrow()); add.setAttribute("aria-haspopup", "menu"); bar.append(add, addTrack, addBus, addReturn, duckButton, lateBox);

	// ---- one track under another
	const duckBox = el("div", "sp-duck"), quiet = select("The track that gets quieter", [], () => duckRefresh()), loud = select("The track it makes room for", [], () => {}), deep = { db: 6 };
	const deepBox = app.numberField({ value: deep.db, step: .2, decimals: 0, suffix: " dB", min: 1, max: 30, rest: () => 6, onChange: (v) => { deep.db = v; } }); deepBox.el.setAttribute("aria-label", "By how much"); deepBox.el.title = "How much quieter it gets";
	const duckGo = button("btn sp-small", "Duck", "Adds a compressor to the first that listens to the second", () => {
		const was = hub.doc(), target = quiet.value, by = loud.value; hub.edit((d) => edits().duck(d, { target, by, amount: deep.db }), "duck"); if (hub.doc() === was) return; ducking(false); open = null; show(target, "fx"); // kept from before: the edit fills both lists anew
	});
	duckBox.hidden = true; duckBox.append(quiet, el("span", "sp-label", "gets quieter while"), loud, el("span", "sp-label", "sounds, by"), deepBox.el, duckGo, button("btn sp-small", "Cancel", "Close this", () => ducking(false)));
	const names = (list) => list.map((t) => [t.id, t.name]);
	/** Fills both choices; `first`: the track that gets quieter. */
	function duckRefresh(first) {
		const sound = hub.sound(), can = sound.tracks.filter((t) => duckersFor(sound, t.id).length); fill(quiet, names(can)); if (first && can.some((t) => t.id === first)) quiet.value = first; if (!quiet.value && can.length) quiet.value = can[0].id; fill(loud, names(quiet.value ? duckersFor(sound, quiet.value) : [])); if (!loud.value && loud.options.length) loud.selectedIndex = 0; duckGo.disabled = !quiet.value || !loud.value;
	}
	function ducking(on, first) { if (on && hub.sound().tracks.length < 2) { hub.notice("There have to be two tracks for that."); return; } duckBox.hidden = !on; press(duckButton, on); if (on) duckRefresh(first); }

	const desk = el("div", "sp-desk"); rack.append(strips); desk.append(rack, effects); root.append(bar, duckBox, says, desk); // the strip of the whole stands beside the ones that scroll, always in sight (refresh)
	let shown = false, parts = new Map(), shape = "", placed = "", room = 0, open = null, part = "fx"; // open: whose details are shown: a track's id, "master", or null; part: its effects ("fx") or its "sends"

	const target = () => open === null ? null : open === "master" ? { master: true } : hub.sound().tracks.some((t) => t.id === open) ? { track: open } : null;
	const fx = createFxList(hub, target);
	const sendHead = el("div", "sp-head"), sendTitle = el("h3"), sendRows = el("div", "sp-sends"), noSends = el("p", "sp-hint", "No sends yet. A send gives a bus a copy of this sound, for a shared reverb for instance."), sendBox = el("div", "sp-fx");
	const addSend = button("btn sp-small", "Add Send", "Send a copy to a bus", () => sendMenu(addSend, open)); sendHead.append(sendTitle, addSend); sendBox.append(sendHead, sendRows, noSends);
	for (const head of [fx.el.firstElementChild, sendHead]) head.prepend(iconButton("back", "Back to the mixer (Escape)", () => show(open, part), "sp-back")); effects.append(fx.el, sendBox); let sendShape = "", sendSets = [];
	const show = (id, what) => { if (open === id && part === what) open = null; else { open = id; part = what; } if (open !== null) { const name = hub.sound().tracks.find((t) => t.id === id)?.name ?? "this track"; fx.el.querySelector("h3").textContent = id === "master" ? "Effects of the whole" : `Effects of ${name}`; sendTitle.textContent = `Sends of ${name}`; } refresh(); if (open !== null) parts.get(open)?.box.scrollIntoView({ inline: "nearest", block: "nearest" }); };
	/** In a small panel the effects stand in place of the strips, until they are closed again; else beside or under them. */
	const fitted = () => { root.classList.toggle("sp-low", open !== null && root.clientHeight < 440 && getComputedStyle(desk).flexDirection === "column"); root.classList.toggle("sp-tight", root.clientHeight < 330); root.classList.toggle("sp-flat", root.clientHeight < 245); }; // tight: no words that the fields say themselves, so the faders stay; flat: fader at the left, the rest beside it
	/** Each strip is shown whole or not at all: their box ends with the last whole one, and what is left goes to the effects beside it. */
	function whole() {
		const all = [...strips.children], from = strips.scrollLeft; if (!room || !all.length) return;
		const at = all.map((b) => b.offsetLeft - all[0].offsetLeft), end = all.map((b, i) => at[i] + b.offsetWidth), last = all.length - 1;
		let a = at.reduce((best, x, i) => Math.abs(x - from) < Math.abs(at[best] - from) ? i : best, 0); while (a > 0 && end[last] - at[a - 1] <= room) a--;
		let b = a; while (b < last && end[b + 1] - at[a] <= room) b++; strips.style.maxWidth = `${Math.min(room, end[b] - at[a]) + strips.offsetWidth - strips.clientWidth}px`; if (from !== at[a]) strips.scrollLeft = at[a];
	}
	/** The room there is for them, without the end that `whole` gives them. */
	function measure() { const from = strips.scrollLeft; strips.style.maxWidth = ""; room = strips.clientWidth; strips.scrollLeft = from; whole(); }
	strips.addEventListener("scrollend", whole);
	/** The buses a track doesn't send to yet; a new one is made by the same menu. */
	function sendMenu(at, id) {
		const sound = hub.sound(), t = sound.tracks.find((x) => x.id === id); if (!t) return; const free = outputsFor(sound, t).filter((b) => !t.sends.some((x) => x.to === b.id)), to = (d, bus) => edits().setSend(d, id, { to: bus });
		window.Suite.menu(at, [{ head: "Send to" }, ...free.map((b) => ({ text: b.name, run: () => hub.edit((d) => to(d, b.id), "add send") })), ...free.length ? ["-"] : [], { text: `New Return with ${FX.reverb.name}`, run: () => hub.edit((d) => edits().addReturn(d, { kind: "reverb", tracks: [id] }), "add return") }, { text: "New Bus", run: () => hub.edit((d) => { const made = edits().addTrack(d, { kind: "bus" }); return to(made.doc, made.track); }, "add send") }], { label: "Send to a bus" });
	}
	function refreshSends(sound) {
		const t = part === "sends" ? sound.tracks.find((x) => x.id === open) : null; sendBox.hidden = !t; fx.el.hidden ||= part !== "fx"; if (!t) { sendShape = ""; return; } const now = JSON.stringify([t.id, t.sends.map((x) => x.to)]), by = new Map(sound.tracks.map((x) => [x.id, x]));
		if (now !== sendShape) {
			sendShape = now; sendSets = []; sendRows.replaceChildren(...t.sends.map(({ to }) => {
				const row = el("div", "sp-send"), name = el("span", "sp-title"), level = numberBox(hub, { label: `Level of the send to ${by.get(to).name}`, tip: "How much goes there (dB)", edit: (d, v) => edits().setSend(d, t.id, { to, volume: v }), step: .2, decimals: 1, suffix: " dB", min: SILENT, max: 24, rest: 0 }); row.dataset.to = to;
				const when = choice("Before or after the fader", [["0", "After"], ["1", "Before"]], (v) => hub.edit((d) => edits().setSend(d, t.id, { to, before: v === "1" }), "send before or after the fader")); when.el.title = "After: the fader and pan of this track count for it too. Before: it stays as loud when the fader moves";
				row.append(name, level.el, when.el, iconButton("x", "Remove this send", () => hub.edit((d) => edits().removeSend(d, t.id, to), "remove send"))); sendSets.push((x, tracks) => { const s = x.sends.find((y) => y.to === to); name.textContent = tracks.get(to).name; name.title = name.textContent; level.set(s.volume); when.set(s.before ? "1" : "0"); }); return row;
			}));
		}
		for (const set of sendSets) set(t, by); noSends.hidden = t.sends.length > 0;
	}
	/** Everything else a strip can do. */
	function stripMenu(id, at) {
		const sound = hub.sound(), t = sound.tracks.find((x) => x.id === id), what = id === "master" ? { master: true } : { track: id }, moves = (key) => moveMenu(hub, what, key, at, { added: () => { if (open !== id || part !== "fx") show(id, "fx"); } });
		window.Suite.menu(at, [
			{ head: t?.name ?? "Master" }, { text: "Lines", icon: "trend", title: "Draw how its loudness and effects change over time", run: () => openLines(hub, what) }, { text: "What Moves the Loudness…", run: () => moves("volume") }, ...t ? [{ text: "What Moves the Pan…", run: () => moves("pan") }] : [],
			...t ? ["-", { text: "Add Send…", run: () => sendMenu(at, id) }, { text: "Duck Under Another…", disabled: !duckersFor(sound, id).length, run: () => ducking(true, id) }, { text: "Group Into a Bus", title: "A new bus that this goes through", run: () => hub.edit((d) => edits().groupTracks(d, [id]), "group tracks") }] : []
		], { label: "More of this strip" });
	}

	function strip(id) {
		const master = id === "master", box = el("div", `sp-strip ${master ? "master" : ""}`), now = () => master ? hub.sound().master : hub.sound().tracks.find((t) => t.id === id);
		box.dataset.strip = id;
		const set = (doc, values) => master ? edits().setMaster(doc, values) : edits().setTrack(doc, id, values);
		const change = (values, label) => hub.edit((d) => set(d, values), label);
		const name = master ? el("div", "sp-master-name", "Master") : null, field = master ? null : nameField("Name of the track", (v) => change({ name: v }, "rename track"));
		const count = el("span"), fxButton = button("btn sp-small sp-fxb", "FX ", "Show its effects", () => show(id, "fx")); fxButton.append(count);
		const what = el("div", "sp-what", "Track"), sent = el("span"), both = el("div", "sp-both"), sends = master ? null : button("btn sp-small sp-sendb", "Sends ", "Copies of this sound for buses: how much, before or after the fader", () => show(id, "sends")); sends?.append(sent);
		const more = iconButton("more", "More: lines, what moves it, ducking, groups", () => stripMenu(id, more), "sp-ms"), self = master ? { master: true } : { track: id };
		const clip = button("sp-clip", undefined, "Lights up when it was too loud. Click to put it out", () => { meterOf(id).clip = false; paint(id); }); clip.setAttribute("aria-label", "Too loud");
		const meter = el("canvas", "sp-meter"), fader = el("input", "sp-fader"); fader.type = "range"; fader.min = "0"; fader.max = "1000"; fader.step = "1"; fader.title = "Loudness. Double-click for 0 dB"; fader.setAttribute("aria-label", `Loudness of ${master ? "the whole" : "this track"}`);
		let held = null;
		fader.addEventListener("input", () => { held ??= gesture(hub, "loudness"); const v = faderDb(Number(fader.value)); held.apply((d) => set(d, { volume: v })); });
		fader.addEventListener("change", () => { held = null; });
		fader.addEventListener("dblclick", () => change({ volume: 0 }, "loudness"));
		fader.addEventListener("pointerup", () => fader.blur());
		const db = numberBox(hub, { label: "Loudness", tip: "Loudness. Double-click for 0 dB", edit: (d, v) => set(d, { volume: v }), step: .2, decimals: 1, suffix: " dB", min: SILENT, max: 24, rest: 0 });
		db.el.addEventListener("dblclick", () => { db.el.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })); change({ volume: 0 }, "loudness"); }); // its first click opened the field to type in
		const level = el("div", "sp-level"), rail = el("span", "sp-vrail"), band = el("i", "sp-band"); band.hidden = true; rail.append(fader, band); level.append(meter, rail); if (!master) box.append(what); both.append(fxButton); if (sends) both.append(sends); box.append(name ?? field.el, both, clip, level, db.el);
		moreOn(box, (at) => stripMenu(id, at)); for (const spot of [level, db.el]) menuOn(spot, (at) => moveMenu(hub, self, "volume", at, { number: db.el }));
		let pan, mute, solo, out, limiter, ceiling;
		if (master) {
			limiter = button("btn sp-small", "Limiter", "Holds the loudest peaks under the ceiling", () => change({ limiter: !now().limiter }, "limiter"));
			ceiling = numberBox(hub, { label: "Ceiling", tip: "No sample gets louder than this (dB). Between two samples the peak can lie a little higher", edit: (d, v) => set(d, { ceiling: v }), step: .1, decimals: 1, suffix: " dB", min: -24, max: 0, rest: -1 });
			const row = el("div", "sp-msrow"); row.append(limiter, more); box.append(row, ceiling.el);
		} else {
			pan = numberBox(hub, { label: "Pan", tip: "Left (-100) to right (100)", edit: (d, v) => set(d, { pan: v }), step: .5, decimals: 0, min: -100, max: 100, rest: 0 });
			mute = button("btn sp-small sp-ms", "M", "Mute", () => change({ mute: !now().mute }, "mute track"));
			solo = button("btn sp-small sp-ms", "S", "Hear only this track. Ctrl+click: this one and no other", (e) => { const t = now(); hub.edit((d) => edits().setTrack(d, id, { solo: !t.solo }, { only: e.ctrlKey || e.altKey }), "solo track"); });
			const row = el("div", "sp-msrow"); row.append(mute, solo, more);
			out = select("Goes to", [], (v) => { if (v === NEW) hub.edit((d) => edits().groupTracks(d, [id]), "group tracks"); else change({ out: v || null }, "where the track goes"); refresh(); }); out.classList.add("sp-out"); out.title = "Where its sound goes: the whole, or a bus";
			menuOn(pan.el, (at) => moveMenu(hub, self, "pan", at, { number: pan.el })); box.append(pan.el, row, el("span", "sp-to", "Goes To"), out);
		}
		return {
			box, meter, clip,
			update(sound) {
				const t = now(); if (!t) return;
				if (field) { field.set(t.name); field.el.title = t.name; } if (!held) { fader.value = String(faderPos(t.volume)); window.Look.range(fader); } db.set(t.volume);
				count.textContent = t.fx.length ? String(t.fx.length) : ""; press(fxButton, open === id && part === "fx"); const range = rangeOf(t, "volume"); placeBand(band, range.moved ? [dbShare(range.lo), dbShare(range.hi)] : null); db.el.classList.toggle("sp-moved", range.moved);
				if (master) { press(limiter, t.limiter); ceiling.set(t.ceiling); ceiling.el.classList.toggle("sp-off", !t.limiter); return; }
				const kind = busKind(sound, t); for (const k of ["bus", "return"]) box.classList.toggle(k, kind === k); what.textContent = { sound: "Track", bus: "Bus", return: "Return" }[kind]; what.title = { sound: "A track with sounds", bus: "Other tracks go through it", return: "Other tracks send a part of their sound to it" }[kind];
				sent.textContent = t.sends.length ? String(t.sends.length) : ""; press(sends, open === id && part === "sends"); pan.el.classList.toggle("sp-moved", rangeOf(t, "pan").moved); pan.set(t.pan); press(mute, t.mute); press(solo, t.solo);
				fill(out, [["", "Master"], ...outputsFor(sound, t).map((b) => [b.id, b.name]), [NEW, "New Bus…"]]); out.value = t.out ?? "";
			}
		};
	}

	// ---- meters: one drawing for each frame of the screen, only while there is something to see
	const meters = new Map(), heard = new Map(); let frame = 0, last = 0, heardAt = 0;
	function paint(id) {
		const p = parts.get(id), m = meters.get(id); if (!p || !m) return; p.clip.classList.toggle("on", m.clip);
		const c = p.meter, w = c.clientWidth, h = c.clientHeight, k = window.devicePixelRatio || 1; if (!w || !h) return;
		if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); }
		const x = c.getContext("2d"); x.setTransform(k, 0, 0, k, 0, 0); x.fillStyle = INK.bg; x.fillRect(0, 0, w, h); const zero = dbShare(-6) * h, each = (w - 3) / 2;
		m.sides.forEach((s, i) => {
			const top = meterShare(s.level) * h, x0 = i * (each + 1);
			x.fillStyle = INK.low; x.fillRect(x0, h - Math.min(top, zero), each, Math.min(top, zero)); if (top > zero) { x.fillStyle = INK.high; x.fillRect(x0, h - top, each, top - zero); }
			if (s.hold > 0) { x.fillStyle = INK.hold; x.fillRect(x0, h - Math.max(1, meterShare(s.hold) * h), each, 1); }
		});
		if (m.reduction > .05) { x.fillStyle = INK.reduce; x.fillRect(w - 2, 0, 2, Math.min(h, m.reduction / 24 * h)); } // what a compressor or the limiter takes off, from the top
	}
	const meterOf = (id) => { let m = meters.get(id); if (!m) meters.set(id, m = { sides: [still(), still()], clip: false, reduction: 0 }); return m; };
	function tick(now) {
		frame = 0; const dt = Math.min(100, now - last); last = now; let busy = false;
		const quiet = now - heardAt > 250;
		for (const id of parts.keys()) {
			const m = meterOf(id), got = heard.get(id) ?? [0, 0, 0];
			m.sides = m.sides.map((s, i) => meterStep(s, quiet ? 0 : got[i], now, dt)); m.clip ||= m.sides.some((s) => s.clip); m.sides.forEach((s) => { s.clip = false; });
			m.reduction = quiet ? 0 : Math.abs(got[2] ?? 0); if (m.sides.some((s) => s.level > 0 || s.hold > 0) || m.reduction > .05) busy = true; paint(id);
		}
		heard.clear(); if (busy || !quiet) run();
	}
	const paintAll = () => { for (const id of parts.keys()) paint(id); };
	const run = () => { if (!frame && shown) frame = requestAnimationFrame(tick); };
	hub.on("meters", (got) => {
		if (!shown) return; heardAt = performance.now();
		const put = (id, v) => { if (!v) return; const had = heard.get(id); heard.set(id, had ? [Math.max(had[0], v[0]), Math.max(had[1], v[1]), v[2]] : [...v]); };
		for (const [id, v] of Object.entries(got.tracks ?? {})) put(id, v); put("master", got.master); if (!frame) last = heardAt; run();
	});

	function refresh() {
		if (!shown) return;
		const sound = hub.sound(), ids = stripOrder(sound), now = ids.join();
		if (now !== shape) {
			shape = now; const next = new Map(ids.map((id) => [id, parts.get(id) ?? strip(id)])); for (const [id] of meters) if (!next.has(id)) meters.delete(id);
			parts = next; const boxes = ids.map((id) => parts.get(id).box), last = boxes.pop(); strips.replaceChildren(...boxes); rack.replaceChildren(strips, last); strips.hidden = !boxes.length;
		}
		if (open !== null && open !== "master" && !ids.includes(open)) open = null;
		says.hidden = sound.tracks.length > 0;
		for (const p of parts.values()) p.update(sound);
		effects.hidden = open === null; fitted(); if (placed !== (placed = `${shape} ${open === null}`)) measure(); fx.refresh(); refreshSends(sound); if (!duckBox.hidden) duckRefresh(); requestAnimationFrame(paintAll);
	}
	hub.on("doc", refresh);
	hub.on("tab", () => { open = null; shape = ""; parts = new Map(); meters.clear(); heard.clear(); refresh(); });
	window.Look.onTheme(() => requestAnimationFrame(paintAll), false); new ResizeObserver(paintAll).observe(strips); new ResizeObserver(fitted).observe(root); new ResizeObserver(measure).observe(desk);

	root.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest("button")) e.stopPropagation(); else if (key(e)) { e.preventDefault(); e.stopPropagation(); } });
	function key(e) {
		if (!root.contains(e.target)) return false;
		if (e.key === "Escape" && !duckBox.hidden) { ducking(false); return true; } if (e.key === "Escape" && open !== null) { show(open, part); return true; }
		return false;
	}
	return { show(on) { if (on === shown) return; shown = on; root.hidden = !on; if (on) refresh(); else { cancelAnimationFrame(frame); frame = 0; meters.clear(); heard.clear(); } }, refresh, key,
		/** The effects of one track, or those of the whole ("master"), whatever was open before. */
		effects(id) { if (open !== id || part !== "fx") show(id, "fx"); else parts.get(id)?.box.scrollIntoView({ inline: "nearest", block: "nearest" }); }
	};
}
