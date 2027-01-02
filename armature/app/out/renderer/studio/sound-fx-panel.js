// The effects of a clip, a track, a bus or the whole, what moves their settings by itself (lines and modulators), and what the other panels of the Sound view share: buttons,
// numbers that drag like the app's own, one step to undo for one movement, and the sums behind all that (tried in plain node by tools/tests/sound-panels-math.cjs and sound-routing-math.cjs).
import { app } from "./app.js";
import { lineAt, soundOf } from "../../shared/sound.mjs";
import { FX, FX_MOST, MODS, MODS_MOST, TARGETS_MOST, fromUnit, paramOf, toUnit } from "../../shared/sound-fx.mjs";
import { LIST as DYNAMICS } from "../../shared/sound-more/dynamics-list.mjs";
import { LIST as MOTION } from "../../shared/sound-more/motion-list.mjs";
import { LIST as SPACE } from "../../shared/sound-more/space-list.mjs";
import { responseOf } from "../../shared/sound-dsp.mjs";
import { filterCurve } from "../../shared/sound-more/motion.mjs";

// --- sums -----------------------------------------------------------------------------------------------------------------------------------------
const within = (v, a, b) => Math.min(b, Math.max(a, v));
/** Where a value stands on a slider, 0 to 1, and back. `log`: equal ways of the knob are equal ratios (the least is above 0 then). */
export const toPos = (v, min, max, log = false) => within(log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min), 0, 1);
export const fromPos = (p, min, max, log = false) => { const u = within(p, 0, 1); return u === 0 ? min : u === 1 ? max : log ? min * (max / min) ** u : min + (max - min) * u; };
/** How fine a parameter is set: decimals and the step of one pixel of dragging. Always fine enough for its smallest and its first value: a rate of 0.05 Hz is not 0. */
export function fineOf([, , min, max, first, unit]) {
	const at = coarse(min, max, unit); let { decimals } = at; while (decimals < 3 && [min, first].some((v) => rounded(v, decimals) !== v)) decimals++; return { ...at, decimals };
}
function coarse(min, max, unit) {
	if (unit === "Hz") return max - min <= 100 ? { decimals: 2, step: .02 } : { decimals: 0, step: 5 }; if (unit === "s" || unit === "half tones" && max - min <= 5 || unit === "" || unit === ": 1") return { decimals: 2, step: .02 }; if (unit === "ms" && max <= 250) return { decimals: 1, step: .5 };
	if (unit === "dB") return { decimals: 1, step: .2 }; return { decimals: 0, step: max - min > 500 ? 4 : .5 };
}
export const rounded = (v, decimals) => Number(v.toFixed(decimals));
/** One value of many records: that of the first, and whether they differ. */
export function mixed(list, get) { if (!list.length) return { value: 0, mixed: false }; const value = get(list[0]); return { value, mixed: list.some((r) => get(r) !== value) }; }

// --- sums of what moves a parameter ----------------------------------------------------------------------------------------------------------------
/** What a clip, a track and the master have besides effects, in the shape of a parameter. A line of these is added to the setting, as in the tracks. */
export const OWN = { volume: ["volume", "Volume", -60, 24, 0, "dB"], pan: ["pan", "Pan", -100, 100, 0, ""], pitch: ["pitch", "Pitch", -48, 48, 0, "st"] };
/** How far a modulator with an amount of 1 moves them (docs/180-contract.md). */
const FULL = { volume: 24, pan: 100, pitch: 24 };
const HAS = { clip: ["volume", "pan", "pitch"], track: ["volume", "pan"], master: ["volume"] };
export const kindAt = (target) => target.master ? "master" : target.track ? "track" : "clip";
/** The clip, track or master a target names; of several clips the first one. Null when it is gone. */
export const recordAt = (sound, target) => !target ? null : target.master ? sound.master : target.track ? sound.tracks.find((t) => t.id === target.track) ?? null : sound.clips.find((c) => c.id === [target.clip].flat()[0]) ?? null;
/** "LFO", and "LFO 2" when there are several of a kind. */
export function nameIn(list, x) { const all = list.filter((y) => y.kind === x.kind), { name } = FX[x.kind] ?? MODS[x.kind]; return all.length > 1 ? `${name} ${all.findIndex((y) => y.id === x.id) + 1}` : name; }
/** The parameter a key names, with its name in words: { param, name, of }; `of` is its effect or modulator, "" for volume, pan and pitch. Null when it isn't there. */
export function keyIn(rec, key) {
	if (OWN[key]) return key in rec ? { param: OWN[key], name: OWN[key][1], of: "" } : null;
	const param = paramOf(rec.fx, rec.mods, key); if (!param) return null; const id = key.split(".")[0], f = rec.fx.find((x) => x.id === id);
	return { param, name: param[1], of: f ? nameIn(rec.fx, f) : nameIn(rec.mods, rec.mods.find((x) => x.id === id)) };
}
export const fullName = (k) => k.of ? `${k.of} · ${k.name}` : k.name;
/** Every parameter of a record that can be moved, in groups: [[{ key, param, name, of }, …], …]. */
export const keysOf = (rec, kind) => [HAS[kind], ...[...rec.fx, ...rec.mods].map((f) => (FX[f.kind] ?? MODS[f.kind]).params.map((p) => `${f.id}.${p[0]}`))].map((keys) => keys.map((key) => ({ key, ...keyIn(rec, key) })));
/** What a parameter is set to, without its line. */
export const settingOf = (rec, key) => { if (OWN[key]) return rec[key]; const [id, p] = key.split("."); return (rec.fx.find((x) => x.id === id) ?? rec.mods.find((x) => x.id === id))[p]; };
/** The modulators that move a parameter: [{ mod, amount }]. */
export const moversOf = (rec, key) => rec.mods.flatMap((mod) => mod.to.filter((t) => t[0] === key).map((t) => ({ mod, amount: t[1] })));
/** The least and the most a modulator gives: 0 to 1, or -1 to 1 when it goes both ways. That of a knob is where it stands, and as far as it is moved itself. */
function sourceOf(rec, mod, deep) {
	if (mod.kind === "lfo" && mod.both === 1 || mod.kind === "random") return [-1, 1]; if (mod.kind !== "knob") return [0, 1];
	if (deep > 4) return [0, 1]; const r = rangeOf(rec, `${mod.id}.value`, deep + 1); return [r.lo / 100, r.hi / 100];
}
/** How far all modulators together move a parameter down and up, as a part of its whole way; for volume, pan and pitch in their own unit. */
export function spreadOf(rec, key, deep = 0) {
	let lo = 0, hi = 0; for (const { mod, amount } of moversOf(rec, key)) { if (!mod.on) continue; const [a, b] = sourceOf(rec, mod, deep).map((x) => x * amount * (FULL[key] ?? 1)); lo += Math.min(a, b); hi += Math.max(a, b); } return [lo, hi];
}
/** The range a parameter moves in, by its line and its modulators: { lo, hi, moved }. */
export function rangeOf(rec, key, deep = 0) {
	const { param } = keyIn(rec, key), line = rec.lines[key]?.map((p) => p[1]), [down, up] = spreadOf(rec, key, deep), set = settingOf(rec, key), least = line ? line.reduce((a, b) => Math.min(a, b)) : null, most = line ? line.reduce((a, b) => Math.max(a, b)) : null, moved = !!line || moversOf(rec, key).some((m) => m.mod.on);
	if (OWN[key]) return { lo: within(set + (least ?? 0) + down, param[2], param[3]), hi: within(set + (most ?? 0) + up, param[2], param[3]), moved };
	return { lo: fromUnit(param, toUnit(param, least ?? set) + down), hi: fromUnit(param, toUnit(param, most ?? set) + up), moved };
}
/** What the line of a parameter says at a place. Between two points it goes in the steps of the slider, as it is heard: a frequency the same way in every octave. A choice is a whole number. */
export function paramAt(param, points, place) {
	const how = param[6]; if (how !== "log") { const v = lineAt(points, place); return Array.isArray(how) ? Math.round(v) : v; }
	let units = unitsOf.get(points); if (!units) unitsOf.set(points, units = points.map((p) => [p[0], toUnit(param, p[1]), p[2]])); return fromUnit(param, lineAt(units, place));
}
const unitsOf = new WeakMap(); // by the points themselves, which are never changed in place and belong to one parameter
/** A value in words: "1200 Hz", or the word of a choice. */
export function valueText(param, v) { const [, , least, , , unit, how] = param; if (Array.isArray(how)) return how[Math.round(v) - least] ?? ""; const n = Number(v.toFixed(fineOf(param).decimals)); return unit === "" ? String(n) : unit === "%" || unit === "°" ? `${n}${unit}` : unit === ": 1" ? `${n} : 1` : `${n} ${unit}`; }
/** Every track and bus the sound of this one comes to: by where it goes, its sends, and effects or modulators that listen to it. */
export function reachOf(sound, id) {
	const to = new Map(), feed = (a, b) => { if (!to.has(a)) to.set(a, new Set()); to.get(a).add(b); }, ears = (r, into) => { for (const x of [...r.fx ?? [], ...r.mods ?? []]) if (x.from) feed(x.from, into); };
	for (const t of sound.tracks) { if (t.out) feed(t.id, t.out); for (const x of t.sends ?? []) feed(t.id, x.to); ears(t, t.id); } for (const c of sound.clips ?? []) ears(c, c.track);
	const seen = new Set(), next = [id]; while (next.length) for (const x of to.get(next.pop()) ?? []) if (!seen.has(x)) { seen.add(x); next.push(x); } return seen;
}
/** What an effect or modulator of a target may listen to: every track and bus whose sound would not come round to it again. */
export function sourcesFor(sound, target) { if (target.master) return sound.tracks; const own = target.track ?? recordAt(sound, target)?.track, shut = reachOf(sound, own); return sound.tracks.filter((t) => t.id !== own && !shut.has(t.id)); }

const GROUPS = [["Tone", { eq: 1, lowcut: 1, highcut: 1 }], ["Dynamics", { comp: 1, ...DYNAMICS }], ["Distortion", { dist: 1 }], ["Modulation and Pitch", MOTION], ["Space", { delay: 1, reverb: 1, width: 1, ...SPACE }]];
/** The effects in groups for the menu: [[name, [kind, …]], …]. One with a `group` of its own goes there; none is left out. */
export function fxGroups() {
	const by = new Map(GROUPS.map(([name]) => [name, []])); for (const [kind, f] of Object.entries(FX)) { const name = f.group ?? GROUPS.find(([, kinds]) => Object.hasOwn(kinds, kind))?.[0] ?? "More"; if (!by.has(name)) by.set(name, []); by.get(name).push(kind); } return [...by].filter(([, l]) => l.length);
}

// --- parts of a panel ------------------------------------------------------------------------------------------------------------------------------
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
/** A button; after a click of the mouse the keys belong to the app again. */
export function button(cls, text, tip, run) {
	const b = el("button", cls, text); b.type = "button"; b.title = tip; b.addEventListener("click", (e) => { if (e.detail) b.blur(); run(e, b); }); return b;
}
/** A page whose main buttons are always in sight: `rest` scrolls, the rows of `foot` stand below it. Gives both. */
export function withFoot(host, rest, foot, cls = "") { const box = el("div", `sp-rest ${cls}`), low = el("div", "sp-foot"); box.append(...rest); low.append(...foot); host.append(box, low); return [box, low]; }
/** The question before something goes that Ctrl+Z can't bring back. Cancel has the focus, so an Enter held down deletes nothing. `tellDeleted` comes after it. */
export const sureToDelete = async (hub, name, says) => await hub.message(`Delete "${name}"?`, says, ["Delete", "Cancel"], 1) === "Delete";
/** What that question says of the way back. */
export const WAY_BACK = "Ctrl+Z doesn't bring it back, but for 15 seconds the message that follows does.";
/** Says that it is gone. A click on the message brings it back, once: `back` does that, and gives false when it could not and said why. */
export function tellDeleted(hub, what, back) { let used = false; hub.notice(`Deleted ${what}.`, 15000, async () => { if (used) return; used = true; if (await back()) hub.notice(`Brought back ${what}.`); }, "Click to take it back", "Undo"); }
export const iconButton = (icon, tip, run, cls = "") => { const b = button(`btn sp-icon ${cls}`, undefined, tip, run); b.append(window.Suite.icon(icon)); b.setAttribute("aria-label", tip); return b; };
export function setIcon(b, icon, tip) { if (b.dataset.icon !== icon) { b.dataset.icon = icon; b.replaceChildren(window.Suite.icon(icon)); } b.title = tip; b.setAttribute("aria-label", tip); }
export const press = (b, on) => { b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); };
/** Something that is on or off by itself: its name, which never changes, and the kit's switch beside it, small. Both are one control. `tip` says what on does (look/sound.css). */
const tips = new WeakMap();
export function makeSwitch(name, tip, run, cls = "") { const b = button(`btn flip ${cls}`, undefined, "", run), knob = el("span", "switch"); knob.setAttribute("aria-hidden", "true"); b.setAttribute("role", "switch"); b.append(el("span", "flip-name", name), knob); tips.set(b, tip); showSwitch(b, false); b.addEventListener("keydown", (e) => { if (e.key === " " && !e.ctrlKey && !e.shiftKey && !e.altKey) e.stopPropagation(); }); return b; } // Space turns the switch the keyboard is on, and doesn't play too
/** Shows it on or off. `keys`: its shortcut, where it has one. */
export function showSwitch(b, on, keys = "") { b.setAttribute("aria-checked", String(on)); b.title = `${b.textContent} is ${on ? "on" : "off"}${keys ? ` (${keys})` : ""}\n${tips.get(b)}`; }
/** A choice of a few: a pill. `set(v)` shows which; null shows none (several differ). */
export function choice(label, list, run) {
	const g = el("div", "seg sp-seg"); g.setAttribute("role", "group"); g.setAttribute("aria-label", label);
	const buttons = list.map(([v, text, tip]) => { const b = button("", text, tip ?? `${label}: ${text}`, () => { window.Look.choose(g, b); run(v); }); b.dataset.v = String(v); g.append(b); return [v, b]; });
	return { el: g, set(v) { for (const [w, b] of buttons) press(b, w === v); } };
}
export function select(label, list, run) {
	const s = el("select", "sp-select"); s.title = label; s.setAttribute("aria-label", label); fill(s, list); s.addEventListener("change", () => { run(s.value); s.blur(); }); return s;
}
/** The entries of a list, written again only when they changed. What is chosen stays chosen while it is still there. */
export function fill(s, list) {
	const all = JSON.stringify(list); if (s.dataset.all === all) return; s.dataset.all = all; const was = s.value;
	s.replaceChildren(...list.map(([v, text]) => { const o = el("option", undefined, text); o.value = v; return o; })); if (list.some(([v]) => v === was)) s.value = was;
}
/** A line of text that becomes the name of something: Enter or leaving it keeps it, Escape does not. It stays as typed while it is typed in. */
export function nameField(label, run, cls = "") {
	const i = el("input", `txt sp-name ${cls}`); i.type = "text"; i.spellcheck = false; i.maxLength = 200; i.title = label; i.setAttribute("aria-label", label); let was = "";
	i.addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); if (e.key === "Escape") i.value = was; i.blur(); });
	i.addEventListener("change", () => { const v = i.value.trim(); if (v && v !== was) run(v); else i.value = was; });
	return { el: i, set(v) { was = v; if (document.activeElement !== i && i.value !== v) i.value = v; } };
}

/** One movement by hand is one step to undo. `apply(fn)` gets the document as it was at the start, so it is given the whole way each time. */
export function gesture(hub, label) {
	const start = hub.doc(), group = {}; let last = start;
	const alive = () => hub.doc() === last; // something else changed it, or another file is in front: then this movement is over
	return {
		start, alive,
		apply(fn) { if (!alive()) return; hub.edit(() => fn(start), label, group); last = hub.doc(); },
		cancel() { if (!alive()) return; hub.edit(() => start, label, group); last = hub.doc(); }
	};
}
/**
 * A number like the app's own: dragged, typed, reset by the right click. `edit(doc, v)` is an edit of the Sound tab; `set(value, differs)` shows a value,
 * a dash when several chosen ones differ.
 */
export function numberBox(hub, { label, tip = label, edit, step, decimals = 1, suffix = "", min, max, rest }) {
	let held = null;
	const field = app.numberField({
		value: 0, step, decimals, suffix, min, max, rest: () => rest,
		onScrubStart: () => { held = gesture(hub, label); }, onScrubEnd: () => { held = null; }, onScrubCancel: () => held?.cancel(),
		onChange: (v) => (held ?? gesture(hub, label)).apply((d) => edit(d, v)),
		onEditStart: () => { const g = gesture(hub, label); return (v) => g.apply((d) => edit(d, v)); }
	});
	field.el.title = tip; field.el.setAttribute("aria-label", label);
	return {
		el: field.el,
		set(v, differs = false) { field.set(v); field.el.classList.toggle("sp-mixed", differs); if (differs && !field.el.querySelector("input")) field.el.textContent = "–"; }
	};
}
/** Shows a band from one part of a slider to another, 0 to 1. */
export function placeBand(band, at) { band.hidden = !at; if (!at) return; band.style.setProperty("--lo", at[0].toFixed(4)); band.style.setProperty("--hi", at[1].toFixed(4)); }
/** A slider with its number beside it. `log` as in FX. */
export function slider(hub, o) {
	const box = el("div", "sp-slider"), rail = el("span", "sp-rail"), r = el("input"), band = el("i", "sp-band"), n = numberBox(hub, o); let held = null, value = o.min;
	r.type = "range"; r.min = "0"; r.max = "1000"; r.step = "1"; r.title = o.tip ?? o.label; r.setAttribute("aria-label", o.label);
	r.addEventListener("input", () => { held ??= gesture(hub, o.label); const v = rounded(fromPos(r.value / 1000, o.min, o.max, o.log), o.decimals ?? 1); held.apply((d) => o.edit(d, v)); });
	r.addEventListener("change", () => { held = null; });
	r.addEventListener("dblclick", () => { if (o.rest !== undefined) gesture(hub, o.label).apply((d) => o.edit(d, o.rest)); });
	r.addEventListener("pointerup", () => r.blur());
	band.hidden = true; rail.append(r, band); box.append(rail, n.el);
	return { el: box, /** The stretch it moves in by itself, under the slider; null for none. */ range(at) { placeBand(band, at && [toPos(at.lo, o.min, o.max, o.log), toPos(at.hi, o.min, o.max, o.log)]); }, set(v) { value = v; if (!held) { r.value = String(Math.round(toPos(value, o.min, o.max, o.log) * 1000)); window.Look.range(r); } n.set(v); } };
}

// --- the curves of the EQ and the filter --------------------------------------------------------------------------------------------------------------
const F = [20, 20000], G = 24, INK = { grid: "", line: "", curve: "", point: "", bg: "" };
let coloured = false;
const xOf = (f, w) => 8 + toPos(f, ...F, true) * (w - 16), yOf = (g, h, most = G) => h / 2 - g / most * (h / 2 - 7);
/** Draws how loud each frequency comes out, `dB(hz)`, from `most` down to as far below 0. Gives { x, w, h } to draw more on it, or null while it can't be seen. */
function curveOn(c, most, dB) {
	if (!coloured) { coloured = true; window.Look.colours(INK, { grid: "--sp-grid", line: "--sp-zero", curve: "--sp-curve", point: "--sp-point", bg: "--sp-plot" }); }
	const w = c.clientWidth, h = c.clientHeight, k = window.devicePixelRatio || 1; if (!w || !h) return null;
	c.width = Math.round(w * k); c.height = Math.round(h * k); const x = c.getContext("2d"); x.scale(k, k); x.fillStyle = INK.bg; x.fillRect(0, 0, w, h);
	x.lineWidth = 1; x.strokeStyle = INK.grid; x.beginPath(); for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const px = Math.round(xOf(f, w)) + .5; x.moveTo(px, 0); x.lineTo(px, h); } x.stroke();
	x.strokeStyle = INK.line; x.beginPath(); x.moveTo(0, Math.round(h / 2) + .5); x.lineTo(w, Math.round(h / 2) + .5); x.stroke();
	x.strokeStyle = INK.curve; x.lineWidth = 2; x.beginPath();
	for (let px = 0; px <= w; px += 2) { const y = yOf(within(dB(fromPos((px - 8) / (w - 16), ...F, true)), -most - 4, most + 4), h, most); if (px) x.lineTo(px, y); else x.moveTo(px, y); } x.stroke();
	return { x, w, h };
}
const redrawn = (c, draw) => { new ResizeObserver(draw).observe(c); window.Look.onTheme(() => requestAnimationFrame(draw), false); };
/** The filter's curve, only to look at: its sliders set it. */
function filterPlot() {
	const c = el("canvas", "sp-eq"); c.title = "How loud each frequency comes out, from low on the left to high on the right, without drive and mix"; c.setAttribute("aria-label", "Curve of the filter. The sliders below set it"); let fx = null;
	const draw = () => { if (fx) curveOn(c, 36, (hz) => filterCurve(fx, hz)); }; redrawn(c, draw); return { el: c, set(next) { fx = next; draw(); } };
}
function eqCurve(hub, change) {
	const c = el("canvas", "sp-eq"); c.title = "Drag a point to set its frequency and gain; turn the wheel on it for its width"; c.setAttribute("aria-label", "EQ curve. The sliders below set the same numbers");
	let fx = null, held = null, at = 0;
	const draw = () => {
		const on = fx && curveOn(c, G, (hz) => responseOf({ ...fx, kind: "eq" }, hz)); if (!on) return; const { x, w, h } = on;
		for (let n = 1; n <= 4; n++) { x.fillStyle = INK.point; x.beginPath(); x.arc(xOf(fx[`f${n}`], w), yOf(fx[`g${n}`], h), n === at ? 6 : 4.5, 0, 2 * Math.PI); x.fill(); }
	};
	const near = (e) => {
		const r = c.getBoundingClientRect(); let best = 0, far = 14;
		for (let n = 1; n <= 4; n++) { const d = Math.hypot(e.clientX - r.left - xOf(fx[`f${n}`], r.width), e.clientY - r.top - yOf(fx[`g${n}`], r.height)); if (d < far) { far = d; best = n; } }
		return best;
	};
	const move = (e) => {
		if (!held) { const n = near(e); if (n !== at) { at = n; c.classList.toggle("sp-grab", n > 0); draw(); } return; }
		const r = c.getBoundingClientRect(), f = rounded(fromPos((e.clientX - r.left - 8) / (r.width - 16), ...F, true), 0), g = rounded(within((r.height / 2 - (e.clientY - r.top)) / (r.height / 2 - 7) * G, -G, G), 1);
		change(held, { [`f${at}`]: f, [`g${at}`]: g });
	};
	const escape = (e) => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); held?.cancel(); end(); };
	const end = () => { held = null; window.removeEventListener("keydown", escape, true); };
	c.addEventListener("pointerdown", (e) => { if (e.button !== 0 || !fx) return; at = near(e); if (!at) return; e.preventDefault(); held = gesture(hub, "EQ"); c.setPointerCapture(e.pointerId); window.addEventListener("keydown", escape, true); draw(); });
	c.addEventListener("pointermove", move);
	for (const t of ["pointerup", "pointercancel"]) c.addEventListener(t, end);
	c.addEventListener("wheel", (e) => { const n = near(e); if (!n) return; e.preventDefault(); change(gesture(hub, "EQ width"), { [`q${n}`]: rounded(within(fx[`q${n}`] * (e.deltaY < 0 ? 1.15 : 1 / 1.15), .1, 12), 2) }); }, { passive: false });
	redrawn(c, draw);
	return { el: c, set(next) { fx = next; draw(); } };
}

/** Effects that do nothing until they are told which track to listen to, and when that is so. */
const NEEDS = { ducker: () => true, vocoder: (x) => x.carrier >= 3 };

// --- moving a parameter by itself ------------------------------------------------------------------------------------------------------------------
/** The same edit for each chosen clip that has this parameter, since each has lines and modulators of its own; for anything else once. */
const eachOf = (d, target, key, fn) => {
	const ids = target.clip ? [target.clip].flat() : null; if (!ids) return fn(d, target); let doc = d, last = null;
	for (const id of ids) { const one = { clip: [id] }, rec = recordAt(soundOf(doc), one); if (!rec || !keyIn(rec, key)) continue; last = fn(doc, one); doc = last.doc; } return last ? { ...last, doc } : { doc: d };
};
/** Where the playhead is in the time of a target: a clip counts from its start and has nothing outside of it. */
export const placeIn = (hub, rec, target) => kindAt(target) === "clip" ? within(hub.sample() - rec.at, 0, rec.length) : hub.sample();
/** A point of the line of a parameter at the playhead. `v`: the value as it is stored, or as it is set now when left out. */
export const pointHere = (hub, d, target, key, v) => eachOf(d, target, key, (doc, t) => { const rec = recordAt(soundOf(doc), t); return hub.edits.addPoint(doc, t, key, placeIn(hub, rec, t), v ?? (OWN[key] || rec.lines[key] ? undefined : settingOf(rec, key))); });
export const openLines = (hub, target, key) => hub.design("lines", { ...target.clip ? { clip: [target.clip].flat()[0] } : target, key });
/** Gives a parameter a line, or opens the one it has. */
export function automate(hub, target, key) {
	const rec = recordAt(hub.sound(), target); if (!rec) return; if (!rec.lines[key]) hub.edit((d) => pointHere(hub, d, target, key), `automate ${keyIn(rec, key).name}`); if (recordAt(hub.sound(), target)?.lines[key]) openLines(hub, target, key);
}
const unline = (hub, target, key) => hub.edit((d) => eachOf(d, target, key, (doc, t) => hub.edits.setLine(doc, t, key, null)), "delete line");
const setAmount = (hub, d, target, mod, key, amount) => eachOf(d, target, key, (doc, t) => recordAt(soundOf(doc), t).mods.some((m) => m.id === mod) ? hub.edits.setTarget(doc, t, mod, key, amount) : { doc });
/** Where a sound and a modulator have got to has to be the same after every start, so how loud something is may not move a pitch or a rate. */
const steady = (key) => key === "pitch" || /^m\d+\.rate$/.test(key);
const FIRST = { lfo: .2, env: .5, follow: .5, random: .2, knob: .5 }; // how far a new modulator moves something: enough to hear it at once
/** A new modulator that moves this parameter; gives its id. */
function addMover(hub, target, key, kind) {
	let mod = null; hub.edit((d) => eachOf(d, target, key, (doc, t) => { const made = hub.edits.addMod(doc, t, kind); if (!made.mod) return made; mod ??= made.mod; return { ...hub.edits.setTarget(made.doc, t, made.mod, key, FIRST[kind]), note: made.note }; }), `add ${MODS[kind].name}`); return mod;
}
/**
 * What the right click on a parameter offers: its line, modulators to add or take away. `at`: a control or { x, y }; `number`: its number field, whose own menu (reset, copy, paste) stays reachable;
 * `added(id)`: a modulator came. For every panel that has a number of a clip, a track or the master.
 */
export function moveMenu(hub, target, key, at, { number = null, added = () => {} } = {}) {
	const rec = recordAt(hub.sound(), target), k = rec && keyIn(rec, key); if (!k) return; const own = key.split(".")[0], by = moversOf(rec, key), free = rec.mods.filter((m) => m.id !== own && !(m.kind === "follow" && steady(key)) && !by.some((b) => b.mod === m) && m.to.length < TARGETS_MOST), line = rec.lines[key];
	window.Suite.menu(at, [
		{ head: fullName(k) }, { text: line ? "Edit Line" : "Automate", title: line ? "Open its line" : "Draw how it changes over time", icon: "trend", run: () => automate(hub, target, key) }, ...line ? [{ text: "Delete Line", run: () => unline(hub, target, key) }] : [], "-",
		...Object.entries(MODS).map(([kind, m]) => ({ text: `Add ${m.name}`, title: TELLS[kind], disabled: rec.mods.length >= MODS_MOST || kind === "follow" && steady(key), run: () => { const id = addMover(hub, target, key, kind); if (id) added(id); } })),
		...free.length ? ["-", { head: "Move it with" }, ...free.map((m) => ({ text: nameIn(rec.mods, m), run: () => hub.edit((d) => setAmount(hub, d, target, m.id, key, FIRST[m.kind]), "connect modulator") }))] : [],
		...by.length ? ["-", { head: "No longer move it with" }, ...by.map(({ mod }) => ({ text: nameIn(rec.mods, mod), run: () => hub.edit((d) => setAmount(hub, d, target, mod.id, key, null), "disconnect modulator") }))] : [],
		...number ? ["-", valueItem(number)] : []
	], { label: `What moves ${k.name}` });
}
/** The number's own menu, from another one. */
const valueItem = (number) => ({ text: "Reset, Copy or Paste Value…", run: () => { const r = number.getBoundingClientRect(), e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: r.left, clientY: r.bottom }); through.add(e); number.dispatchEvent(e); } });
/** The same menu for a setting that can't move by itself, such as the speed; `why` is the tip on what it lacks. */
export const stillMenu = (name, why, at, number) => window.Suite.menu(at, [{ head: name }, { text: "Automate", title: why, icon: "trend", disabled: true }, "-", valueItem(number)], { label: name });
const through = new WeakSet(), TELLS = { lfo: "Moves it round and round: wobble, tremolo, siren", env: "Moves it once from the start of each clip", follow: "Moves it as loud as a sound is", random: "Moves it by chance, the same each time you play", knob: "One knob that moves several settings together" };
/** The right click anywhere on `row` opens that menu, also on its number. */
export const menuOn = (row, open) => row.addEventListener("contextmenu", (e) => { if (through.has(e) || e.target.closest("input[type=text]")) return; e.preventDefault(); e.stopPropagation(); open({ x: e.clientX, y: e.clientY }); }, true);

/** The right click on a row opens what its "…" opens. Numbers, fields and what has a menu of its own (`menuOn`) keep theirs. */
export const moreOn = (row, open) => row.addEventListener("contextmenu", (e) => { if (e.defaultPrevented || e.target.closest("input,textarea,.num")) return; e.preventDefault(); e.stopPropagation(); open({ x: e.clientX, y: e.clientY }, e); });

// --- the list of effects ---------------------------------------------------------------------------------------------------------------------------
const DRAG = "application/x-armature-fx";
/** The effects of a target; of several chosen clips the first one's are shown, and a change goes to all that have the same. */
export const fxOf = (sound, target) => recordAt(sound, target)?.fx ?? [];
const one = (target) => target.clip ? { clip: target.clip[0] } : target, percent = (v) => Math.round(v * 1000) / 10;

/** `target()`: { clip: [ids] } | { track: id } | { master: true } | null. */
export function createFxList(hub, target, { title = "Effects" } = {}) {
	const root = el("div", "sp-fx"), head = el("div", "sp-head"), name = el("h3", undefined, title), list = el("div", "sp-fx-list"), none = el("p", "sp-hint", "No effects yet."), modHead = el("div", "sp-head"), modList = el("div", "sp-fx-list sp-mods"), noMods = el("p", "sp-hint", "Right-click a setting to let it move by itself.");
	const open = new Set(), edits = () => hub.edits, rec = () => recordAt(hub.sound(), target());
	const add = button("btn sp-small", "Add Effect", "Add an effect at the end of the list", (e, b) => {
		window.Suite.menu(b, fxGroups().flatMap(([group, kinds]) => [{ head: group }, ...kinds.map((kind) => ({ text: FX[kind].name, value: kind, title: FX[kind].tip }))]), { filter: "Find an effect", label: "Add an effect" }).then((kind) => {
			const t = target(); if (!kind || !t) return; const r = hub.edit((d) => edits().addFx(d, t, kind), `add ${FX[kind].name}`); if (r.fx) { open.add(r.fx); refresh(); }
		});
	});
	const lines = iconButton("trend", "Lines: draw how settings change over time", () => { const t = target(); if (t) openLines(hub, t); });
	const copy = iconButton("more", "Copy these effects to another track", (e, b) => {
		const t = target(), s = hub.sound(); if (!t) return;
		const to = [...s.tracks.filter((x) => x.id !== t.track).map((x) => ({ text: x.name, value: x.id })), ...t.master ? [] : [{ text: "Master", value: "" }]];
		if (!to.length) return hub.notice("There is no other track to copy them to.");
		window.Suite.menu(b, [{ head: "Copy effects to" }, ...to]).then((v) => { if (v !== undefined) hub.edit((d) => edits().copyFx(d, one(t), v ? { track: v } : { master: true }), "copy effects"); });
	});
	const addMod = button("btn sp-small", "Add Modulator", "Something that moves settings by itself", (e, b) => {
		window.Suite.menu(b, Object.entries(MODS).map(([kind, m]) => ({ text: m.name, title: TELLS[kind], value: kind })), { label: "Add a modulator" }).then((kind) => { const t = target(); if (!kind || !t) return; const r = hub.edit((d) => edits().addMod(d, t, kind), `add ${MODS[kind].name}`); if (r.mod) { open.add(r.mod); refresh(); } });
	});
	head.append(name, add, lines, copy); modHead.append(el("h3", undefined, "Modulators"), addMod); root.append(head, list, none, modHead, modList, noMods);

	const change = (id, values, g) => { const t = target(); if (t) g.apply((d) => edits().setFx(d, t, id, values)); };
	const place = (id, to) => { const t = target(); if (t) hub.edit((d) => edits().moveFx(d, t, id, to), "move effect"); };
	const turn = (id) => { if (open.has(id)) open.delete(id); else open.add(id); refresh(); };
	const shown = (id) => { open.add(id); refresh(); modList.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: "nearest" }); };
	/** How far a modulator moves a parameter, in percent of its whole way. */
	const amount = (mod, key, label) => numberBox(hub, { label, tip: `${label}: how far it moves it, down or up`, edit: (d, v) => setAmount(hub, d, target(), mod, key, within(v / 100, -1, 1)), step: .5, decimals: 0, suffix: "%", min: -100, max: 100, rest: 0 });

	/** One parameter: its name, its control, a button for what moves it, and under it what does. */
	function row(f, p, isMod) {
		const [key, label, min, max, first, unit, how] = p, full = `${f.id}.${key}`, who = (FX[f.kind] ?? MODS[f.kind]).name, box = el("div", "sp-param"), sets = [], setOne = isMod ? "setMod" : "setFx";
		/** With a line, moving the control puts a point on it at the playhead, as a keyed number of the animation does. */
		const edit = (d, v) => recordAt(soundOf(d), target())?.lines[full] ? pointHere(hub, d, target(), full, v) : edits()[setOne](d, target(), f.id, { [key]: v });
		const now = (x, r) => r.lines[full] ? paramAt(p, r.lines[full], placeIn(hub, r, target())) : x[key]; let number = null; const says = (FX[f.kind] ?? MODS[f.kind]).tips?.[key] ?? label; box.append(el("span", "sp-label", label)); box.firstChild.title = says;
		if (Array.isArray(how)) {
			const words = how.map((w, n) => [min + n, w]), put = (v) => gesture(hub, label).apply((d) => edit(d, Number(v))), c = how.length <= 3 ? choice(label, words, put) : null, s = c ? null : select(label, words, put);
			box.append(c ? c.el : s); sets.push((x, r) => { const v = Math.round(now(x, r)); if (c) c.set(v); else s.value = String(v); });
		} else {
			const s = slider(hub, { label: `${who} ${label}`, tip: `${says}. Double-click the slider to reset, right-click to let it move by itself`, edit, min, max, log: how === "log", suffix: unit ? (unit === "%" || unit === "°" || unit === ": 1" ? unit.replace(": 1", " : 1") : ` ${unit}`) : "", rest: first, ...fineOf(p) });
			s.el.dataset.param = key; box.append(s.el); number = s.el.querySelector(".num"); sets.push((x, r) => { s.set(now(x, r)); const at = rangeOf(r, full); s.range(at.moved ? at : null); });
		}
		const menu = (at) => { const t = target(); if (t) moveMenu(hub, t, full, at, { number, added: shown }); }, more = iconButton("more", `What moves ${label}`, () => menu(more), "sp-moves"); more.dataset.moves = full; box.append(more); menuOn(box, menu);
		const r0 = rec(), by = moversOf(r0, full), under = el("div", "sp-movers");
		if (r0.lines[full]) {
			const b = button("sp-link", "", "Open its line", () => openLines(hub, target(), full)), line = el("div", "sp-mover"); line.append(b, iconButton("x", `Delete the line of ${label}`, () => unline(hub, target(), full), "sp-tiny")); under.append(line); sets.push((x, r) => { const n = r.lines[full]?.length ?? 0; b.textContent = `Line, ${n} ${n === 1 ? "point" : "points"}`; });
		}
		for (const { mod } of by) {
			const n = amount(mod.id, full, `Amount of ${nameIn(r0.mods, mod)} on ${label}`), line = el("div", "sp-mover"); line.dataset.by = mod.id; line.append(button("sp-link", nameIn(r0.mods, mod), "Show its settings", () => shown(mod.id)), n.el, iconButton("x", `${nameIn(r0.mods, mod)} no longer moves ${label}`, () => hub.edit((d) => setAmount(hub, d, target(), mod.id, full, null), "disconnect modulator"), "sp-tiny")); under.append(line);
			sets.push((x, r) => { const m = moversOf(r, full).find((y) => y.mod.id === mod.id); if (m) { n.set(percent(m.amount)); line.classList.toggle("sp-off", !m.mod.on); } });
		}
		if (under.childNodes.length) box.append(under); more.classList.toggle("on", under.childNodes.length > 0);
		return { box, set(x, r) { for (const fn of sets) fn(x, r); } };
	}
	/** Whose sound an effect or a modulator goes by. */
	function listen(f, isMod) {
		const box = el("div", "sp-param sp-listen"), s = select("Listen to another track or bus", [], (v) => hub.edit((d) => edits().setListen(d, target(), f.id, v || null), "listen to")); s.dataset.listen = f.id; box.append(el("span", "sp-label", "Listen to"), s);
		return { box, set(x) { fill(s, [["", isMod ? "This sound" : NEEDS[f.kind]?.(x) ? "No track yet" : "Its own sound"], ...sourcesFor(hub.sound(), target()).map((t) => [t.id, t.kind === "bus" ? `${t.name} (bus)` : t.name])]); s.value = x.from ?? ""; } };
	}
	function item(f, i) {
		const def = FX[f.kind], box = el("div", "sp-fx-item"), top = el("div", "sp-fx-top"), body = el("div", "sp-fx-body"), sets = [], called = nameIn(rec().fx, f);
		box.dataset.fx = f.kind; box.dataset.id = f.id;
		const sw = button("switch", undefined, "Effect on or off", () => change(f.id, { on: sw.getAttribute("aria-checked") !== "true" }, gesture(hub, "effect on or off"))); sw.setAttribute("role", "switch"); sw.setAttribute("aria-label", `${called} on`);
		const fold = button("sp-fold", called, "Open or close. Drag to change the order (Alt+Up and Alt+Down with the keys)", () => turn(f.id));
		const lacks = el("span", "sp-says", "Choose a track to listen to"); fold.prepend(window.Suite.icon("right")); fold.append(lacks); fold.setAttribute("aria-expanded", String(open.has(f.id)));
		fold.addEventListener("keydown", (e) => { if (!e.altKey || e.key !== "ArrowUp" && e.key !== "ArrowDown") return; e.preventDefault(); e.stopPropagation(); place(f.id, Math.max(0, i + (e.key === "ArrowUp" ? -1 : 1))); list.querySelector(`[data-id="${f.id}"] .sp-fold`)?.focus(); });
		top.draggable = true;
		top.addEventListener("dragstart", (e) => { e.dataTransfer.setData(DRAG, f.id); e.dataTransfer.effectAllowed = "move"; });
		box.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); box.classList.add("sp-over"); } });
		box.addEventListener("dragleave", () => box.classList.remove("sp-over"));
		box.addEventListener("drop", (e) => { const id = e.dataTransfer.getData(DRAG); box.classList.remove("sp-over"); if (!id) return; e.preventDefault(); e.stopPropagation(); if (id !== f.id) place(id, i); });
		top.append(sw, fold, iconButton("x", `Remove ${called}`, () => { const t = target(); if (t) hub.edit((d) => edits().removeFx(d, t, f.id), `remove ${def.name}`); }));
		box.append(top, body);
		if (open.has(f.id)) {
			if (f.kind === "eq") { const curve = eqCurve(hub, (g, values) => change(f.id, values, g)); body.append(curve.el); sets.push((x) => curve.set(x)); }
			if (f.kind === "filter") { const curve = filterPlot(); body.append(curve.el); sets.push((x) => curve.set(x)); }
			for (const r of [...def.listens ? [listen(f, false)] : [], ...def.params.map((p) => row(f, p, false))]) { body.append(r.box); sets.push(r.set); }
		}
		return { box, update(x, r) { sw.setAttribute("aria-checked", String(x.on)); box.classList.toggle("sp-off", !x.on); lacks.hidden = !!x.from || !NEEDS[f.kind]?.(x); for (const set of sets) set(x, r); } };
	}
	/** A modulator: its settings, and everything it moves. */
	function modItem(m) {
		const def = MODS[m.kind], r0 = rec(), called = nameIn(r0.mods, m), box = el("div", "sp-fx-item sp-mod"), top = el("div", "sp-fx-top"), body = el("div", "sp-fx-body"), sets = []; box.dataset.mod = m.kind; box.dataset.id = m.id;
		const sw = button("switch", undefined, "Modulator on or off", () => hub.edit((d) => edits().setMod(d, target(), m.id, { on: sw.getAttribute("aria-checked") !== "true" }), "modulator on or off")); sw.setAttribute("role", "switch"); sw.setAttribute("aria-label", `${called} on`);
		const fold = button("sp-fold", called, `${TELLS[m.kind]}. Open or close`, () => turn(m.id)), what = el("span", "sp-says"); fold.prepend(window.Suite.icon("right")); fold.append(what); fold.setAttribute("aria-expanded", String(open.has(m.id)));
		top.append(sw, fold, iconButton("x", `Remove ${called}`, () => hub.edit((d) => edits().removeMod(d, target(), m.id), `remove ${def.name}`))); box.append(top, body);
		if (open.has(m.id)) {
			for (const r of [...def.listens ? [listen(m, true)] : [], ...def.params.map((p) => row(m, p, true))]) { body.append(r.box); sets.push(r.set); }
			const moves = el("div", "sp-movers sp-all");
			for (const [key] of m.to) {
				const k = keyIn(r0, key); if (!k) continue; const n = amount(m.id, key, `Amount on ${fullName(k)}`), line = el("div", "sp-mover"), word = el("span", "sp-title", fullName(k)); word.title = fullName(k); line.dataset.to = key;
				line.append(word, n.el, iconButton("x", `No longer move ${fullName(k)}`, () => hub.edit((d) => setAmount(hub, d, target(), m.id, key, null), "disconnect modulator"), "sp-tiny")); moves.append(line); sets.push((x) => { const t = x.to.find((y) => y[0] === key); if (t) n.set(percent(t[1])); });
			}
			const more = button("btn sp-small", "Move a Setting…", "Choose what it moves too", () => {
				const t = target(), r = rec(), now = r?.mods.find((x) => x.id === m.id); if (!now) return; const free = keysOf(r, kindAt(t)).map((g) => g.filter((k) => !k.key.startsWith(`${m.id}.`) && !(m.kind === "follow" && steady(k.key)) && !now.to.some((x) => x[0] === k.key))).filter((g) => g.length);
				window.Suite.menu(more, free.flatMap((g, i) => [...i ? ["-"] : [], ...g.map((k) => ({ text: fullName(k), value: k.key }))]), { filter: "Find a setting", label: "Move a setting" }).then((key) => { if (key) hub.edit((d) => setAmount(hub, d, t, m.id, key, FIRST[m.kind]), "connect modulator"); });
			}); more.disabled = m.to.length >= TARGETS_MOST; body.append(moves, more);
		}
		return { box, update(x, r) { sw.setAttribute("aria-checked", String(x.on)); box.classList.toggle("sp-off", !x.on); what.textContent = x.to.length === 1 ? fullName(keyIn(r, x.to[0][0]) ?? { name: "" }) : x.to.length ? `${x.to.length} settings` : "moves nothing yet"; for (const set of sets) set(x, r); } };
	}

	let shape = "", parts = [], mods = [];
	function refresh() {
		const t = target(), r = t && recordAt(hub.sound(), t), now = r ? JSON.stringify([t, r.fx.map((f) => [f.id, f.kind, open.has(f.id)]), r.mods.map((m) => [m.id, m.kind, open.has(m.id), m.to.map((x) => x[0])]), Object.keys(r.lines)]) : "";
		root.hidden = !r; if (!r) { shape = ""; return; }
		if (now !== shape) { shape = now; parts = r.fx.map(item); list.replaceChildren(...parts.map((p) => p.box)); mods = r.mods.map(modItem); modList.replaceChildren(...mods.map((p) => p.box)); }
		r.fx.forEach((f, i) => parts[i].update(f, r)); r.mods.forEach((m, i) => mods[i].update(m, r));
		none.hidden = r.fx.length > 0; noMods.hidden = r.mods.length > 0; copy.disabled = r.fx.length === 0; add.disabled = r.fx.length >= FX_MOST; addMod.disabled = r.mods.length >= MODS_MOST;
	}
	// a setting with a line shows what it is at the playhead
	hub.on("time", () => { if (!root.hidden && root.offsetParent && Object.keys(rec()?.lines ?? {}).some((k) => k.includes("."))) refresh(); });
	return { el: root, refresh };
}
