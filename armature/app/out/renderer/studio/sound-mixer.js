// The mixer: one strip for every track, bus and the whole, with a fader, a meter and where the sound goes. Meters are drawn only while something sounds.
import { app } from "./app.js";
import { SILENT, dbOf } from "../../shared/sound.mjs";
import { dbShare, shareDb } from "./sound-draw.js";
import { button, createFxList, el, fill, iconButton, nameField, numberBox, press, select, gesture, rounded } from "./sound-fx-panel.js";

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
/** Where a track or bus can go: the whole, or a bus that doesn't lead back to it. */
export function outputsFor(sound, track) {
	const by = new Map(sound.tracks.map((t) => [t.id, t]));
	return sound.tracks.filter((b) => { if (b.kind !== "bus") return false; for (let x = b, n = 0; x && n <= sound.tracks.length; x = x.out && by.get(x.out), n++) if (x.id === track.id) return false; return true; });
}

const INK = { low: "", high: "", hold: "", reduce: "", bg: "" };
let coloured = false;
const still = () => ({ level: 0, hold: 0, since: 0, clip: false });

export function createMixer(host, hub) {
	const root = el("div", "sp-root sp-mixer"); root.dataset.panel = "mixer"; root.hidden = true; host.append(root);
	if (!coloured) { coloured = true; window.Look.colours(INK, { low: "--sp-meter", high: "--sp-meter-high", hold: "--sp-meter-hold", reduce: "--sp-reduce", bg: "--sp-plot" }); }
	const edits = () => hub.edits, strips = el("div", "sp-strips"), effects = el("div", "sp-mixfx"), bar = el("div", "sp-head"), says = el("p", "sp-hint", "No tracks yet. Drag a sound onto the timeline to make one.");
	const addBus = button("btn sp-small", "Add Bus", "A strip that several tracks can go through together", () => hub.edit((d) => edits().addTrack(d, { kind: "bus" }), "add bus"));
	const addTrack = button("btn sp-small", "Add Track", "A new track for sounds", () => hub.edit((d) => edits().addTrack(d, {}), "add track"));
	/** What Bluetooth headphones hold back: the picture waits as long. Kept with the view, not in the animation, and not in an export. */
	const late = app.numberField({ value: 0, step: 1, decimals: 0, suffix: " ms", min: -200, max: 1000, rest: () => 0, onChange: (v) => hub.setPref("delay", v === 0 ? 0 : -v) }), lateBox = el("span", "sp-late", "Sound Is Late By");
	late.el.setAttribute("aria-label", "The sound is late by"); lateBox.title = "Bluetooth headphones often sound 100 to 300 ms late. Set how late, and the picture waits, so both meet. It changes nothing in an export"; lateBox.append(late.el);
	const lateNow = () => late.set(hub.prefs.delay === 0 ? 0 : -hub.prefs.delay); hub.on("view", lateNow); lateNow();
	bar.append(addTrack, addBus, lateBox); root.append(bar, says, strips, effects);
	let shown = false, parts = new Map(), shape = "", open = null; // open: whose effects are shown: a track's id, "master", or null

	const target = () => open === null ? null : open === "master" ? { master: true } : hub.sound().tracks.some((t) => t.id === open) ? { track: open } : null;
	const fx = createFxList(hub, target);
	effects.append(fx.el);
	const showFx = (id) => { open = open === id ? null : id; if (open !== null) fx.el.querySelector("h3").textContent = id === "master" ? "Effects of the whole" : `Effects of ${hub.sound().tracks.find((t) => t.id === id)?.name ?? "this track"}`; refresh(); };

	function strip(id) {
		const master = id === "master", box = el("div", `sp-strip ${master ? "master" : ""}`), now = () => master ? hub.sound().master : hub.sound().tracks.find((t) => t.id === id);
		box.dataset.strip = id;
		const set = (doc, values) => master ? edits().setMaster(doc, values) : edits().setTrack(doc, id, values);
		const change = (values, label) => hub.edit((d) => set(d, values), label);
		const name = master ? el("div", "sp-master-name", "Master") : null, field = master ? null : nameField("Name of the track", (v) => change({ name: v }, "rename track"));
		const count = el("span"), fxButton = button("btn sp-small sp-fxb", "FX ", "Show its effects", () => showFx(id)); fxButton.append(count);
		const clip = button("sp-clip", undefined, "Lights up when it was too loud. Click to put it out", () => { meterOf(id).clip = false; paint(id); }); clip.setAttribute("aria-label", "Too loud");
		const meter = el("canvas", "sp-meter"), fader = el("input", "sp-fader"); fader.type = "range"; fader.min = "0"; fader.max = "1000"; fader.step = "1"; fader.title = "Loudness. Double-click for 0 dB"; fader.setAttribute("aria-label", `Loudness of ${master ? "the whole" : "this track"}`);
		let held = null;
		fader.addEventListener("input", () => { held ??= gesture(hub, "loudness"); const v = faderDb(Number(fader.value)); held.apply((d) => set(d, { volume: v })); });
		fader.addEventListener("change", () => { held = null; });
		fader.addEventListener("dblclick", () => change({ volume: 0 }, "loudness"));
		fader.addEventListener("pointerup", () => fader.blur());
		const db = numberBox(hub, { label: "Loudness", tip: "Loudness in dB", edit: (d, v) => set(d, { volume: v }), step: .2, decimals: 1, min: SILENT, max: 24, rest: 0 });
		const level = el("div", "sp-level"); level.append(meter, fader); box.append(name ?? field.el, fxButton, clip, level, db.el);
		let pan, mute, solo, out, limiter, ceiling;
		if (master) {
			limiter = button("btn sp-small", "Limiter", "Holds the loudest peaks under the ceiling", () => change({ limiter: !now().limiter }, "limiter"));
			ceiling = numberBox(hub, { label: "Ceiling", tip: "Nothing gets louder than this (dB)", edit: (d, v) => set(d, { ceiling: v }), step: .1, decimals: 1, suffix: " dB", min: -24, max: 0, rest: -1 });
			box.append(limiter, ceiling.el);
		} else {
			pan = numberBox(hub, { label: "Pan", tip: "Left (-100) to right (100)", edit: (d, v) => set(d, { pan: v }), step: .5, decimals: 0, min: -100, max: 100, rest: 0 });
			mute = button("btn sp-small sp-ms", "M", "Mute", () => change({ mute: !now().mute }, "mute track"));
			solo = button("btn sp-small sp-ms", "S", "Solo: hear only this one. Alt+click: switch the others off", (e) => { const t = now(); hub.edit((d) => edits().setTrack(d, id, { solo: !t.solo }, { only: e.altKey }), "solo track"); });
			const row = el("div", "sp-msrow"); row.append(mute, solo);
			out = select("Goes to", [], (v) => change({ out: v || null }, "where the track goes")); out.classList.add("sp-out");
			box.append(pan.el, row, out);
		}
		return {
			box, meter, clip,
			update(sound) {
				const t = now(); if (!t) return;
				field?.set(t.name); if (!held) { fader.value = String(faderPos(t.volume)); window.Look.range(fader); } db.set(t.volume);
				count.textContent = t.fx.length ? String(t.fx.length) : ""; press(fxButton, open === id);
				if (master) { press(limiter, t.limiter); ceiling.set(t.ceiling); ceiling.el.classList.toggle("sp-off", !t.limiter); return; }
				box.classList.toggle("bus", t.kind === "bus"); pan.set(t.pan); press(mute, t.mute); press(solo, t.solo);
				fill(out, [["", "Master"], ...outputsFor(sound, t).map((b) => [b.id, b.name])]); out.value = t.out ?? "";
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
		const sound = hub.sound(), ids = [...sound.tracks.filter((t) => t.kind === "sound"), ...sound.tracks.filter((t) => t.kind === "bus")].map((t) => t.id).concat("master"), now = ids.join();
		if (now !== shape) {
			shape = now; const next = new Map(ids.map((id) => [id, parts.get(id) ?? strip(id)])); for (const [id] of meters) if (!next.has(id)) meters.delete(id);
			parts = next; strips.replaceChildren(...ids.map((id) => parts.get(id).box));
		}
		if (open !== null && open !== "master" && !ids.includes(open)) open = null;
		says.hidden = sound.tracks.length > 0;
		for (const p of parts.values()) p.update(sound);
		effects.hidden = open === null; fx.refresh(); requestAnimationFrame(paintAll);
	}
	hub.on("doc", refresh);
	hub.on("tab", () => { open = null; shape = ""; parts = new Map(); meters.clear(); heard.clear(); refresh(); });
	window.Look.onTheme(() => requestAnimationFrame(paintAll), false); new ResizeObserver(paintAll).observe(strips);

	root.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest("button")) e.stopPropagation(); else if (key(e)) { e.preventDefault(); e.stopPropagation(); } });
	function key(e) {
		if (!root.contains(e.target)) return false;
		if (e.key === "Escape" && open !== null) { showFx(open); return true; }
		return false;
	}
	return { show(on) { if (on === shown) return; shown = on; root.hidden = !on; if (on) refresh(); else { cancelAnimationFrame(frame); frame = 0; meters.clear(); heard.clear(); } }, refresh, key };
}
