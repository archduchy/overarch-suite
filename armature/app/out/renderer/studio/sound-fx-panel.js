// The effects of a clip, a track, a bus or the whole, and what the other panels of the Sound view share: buttons, numbers that drag like the app's own, one step to
// undo for one movement, and the sums behind sliders and the EQ's curve (tried in plain node by tools/tests/sound-panels-math.cjs).
import { app } from "./app.js";
import { soundOf } from "../../shared/sound.mjs";
import { FX, FX_MOST } from "../../shared/sound-fx.mjs";
import { responseOf } from "../../shared/sound-dsp.mjs";

// --- sums -----------------------------------------------------------------------------------------------------------------------------------------
const within = (v, a, b) => Math.min(b, Math.max(a, v));
/** Where a value stands on a slider, 0 to 1, and back. `log`: equal ways of the knob are equal ratios (the least is above 0 then). */
export const toPos = (v, min, max, log = false) => within(log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min), 0, 1);
export const fromPos = (p, min, max, log = false) => { const u = within(p, 0, 1); return u === 0 ? min : u === 1 ? max : log ? min * (max / min) ** u : min + (max - min) * u; };
/** How fine a parameter is set: decimals and the step of one pixel of dragging. */
export function fineOf([, , min, max, , unit]) {
	if (unit === "Hz") return { decimals: 0, step: 5 }; if (unit === "s" || unit === "" || unit === ": 1") return { decimals: 2, step: .02 }; if (unit === "ms" && max <= 250) return { decimals: 1, step: .5 };
	if (unit === "dB") return { decimals: 1, step: .2 }; return { decimals: 0, step: max - min > 500 ? 4 : .5 };
}
export const rounded = (v, decimals) => Number(v.toFixed(decimals));
/** One value of many records: that of the first, and whether they differ. */
export function mixed(list, get) { if (!list.length) return { value: 0, mixed: false }; const value = get(list[0]); return { value, mixed: list.some((r) => get(r) !== value) }; }

// --- parts of a panel ------------------------------------------------------------------------------------------------------------------------------
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
/** A button; after a click of the mouse the keys belong to the app again. */
export function button(cls, text, tip, run) {
	const b = el("button", cls, text); b.type = "button"; b.title = tip; b.addEventListener("click", (e) => { if (e.detail) b.blur(); run(e, b); }); return b;
}
export const iconButton = (icon, tip, run, cls = "") => { const b = button(`btn sp-icon ${cls}`, undefined, tip, run); b.append(window.Suite.icon(icon)); b.setAttribute("aria-label", tip); return b; };
export function setIcon(b, icon, tip) { if (b.dataset.icon !== icon) { b.dataset.icon = icon; b.replaceChildren(window.Suite.icon(icon)); } b.title = tip; b.setAttribute("aria-label", tip); }
export const press = (b, on) => { b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); };
/** A choice of a few: a pill. `set(v)` shows which; null shows none (several differ). */
export function choice(label, list, run) {
	const g = el("div", "seg sp-seg"); g.setAttribute("role", "group"); g.setAttribute("aria-label", label);
	const buttons = list.map(([v, text, tip]) => { const b = button("", text, tip ?? `${label}: ${text}`, () => { window.Look.choose(g, b); run(v); }); b.dataset.v = String(v); g.append(b); return [v, b]; });
	return { el: g, set(v) { for (const [w, b] of buttons) press(b, w === v); } };
}
export function select(label, list, run) {
	const s = el("select", "sp-select"); s.title = label; s.setAttribute("aria-label", label); fill(s, list); s.addEventListener("change", () => { run(s.value); s.blur(); }); return s;
}
/** The entries of a list, written again only when they changed. */
export function fill(s, list) {
	const all = JSON.stringify(list); if (s.dataset.all === all) return; s.dataset.all = all;
	s.replaceChildren(...list.map(([v, text]) => { const o = el("option", undefined, text); o.value = v; return o; }));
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
/** A slider with its number beside it. `log` as in FX. */
export function slider(hub, o) {
	const box = el("div", "sp-slider"), r = el("input"), n = numberBox(hub, o); let held = null, value = o.min;
	r.type = "range"; r.min = "0"; r.max = "1000"; r.step = "1"; r.title = o.tip ?? o.label; r.setAttribute("aria-label", o.label);
	r.addEventListener("input", () => { held ??= gesture(hub, o.label); const v = rounded(fromPos(r.value / 1000, o.min, o.max, o.log), o.decimals ?? 1); held.apply((d) => o.edit(d, v)); });
	r.addEventListener("change", () => { held = null; });
	r.addEventListener("dblclick", () => { if (o.rest !== undefined) gesture(hub, o.label).apply((d) => o.edit(d, o.rest)); });
	r.addEventListener("pointerup", () => r.blur());
	box.append(r, n.el);
	return { el: box, set(v) { value = v; if (!held) { r.value = String(Math.round(toPos(value, o.min, o.max, o.log) * 1000)); window.Look.range(r); } n.set(v); } };
}

// --- the curve of the EQ ---------------------------------------------------------------------------------------------------------------------------
const F = [20, 20000], G = 24, INK = { grid: "", line: "", curve: "", point: "", bg: "" };
let coloured = false;
function eqCurve(hub, change) {
	if (!coloured) { coloured = true; window.Look.colours(INK, { grid: "--sp-grid", line: "--sp-zero", curve: "--sp-curve", point: "--sp-point", bg: "--sp-plot" }); }
	const c = el("canvas", "sp-eq"); c.title = "Drag a point to set its frequency and gain; turn the wheel on it for its width"; c.setAttribute("aria-label", "EQ curve. The sliders below set the same numbers");
	let fx = null, held = null, at = 0;
	const xOf = (f, w) => 8 + toPos(f, ...F, true) * (w - 16), yOf = (g, h) => h / 2 - g / G * (h / 2 - 7);
	const draw = () => {
		const w = c.clientWidth, h = c.clientHeight, k = window.devicePixelRatio || 1; if (!fx || !w || !h) return;
		c.width = Math.round(w * k); c.height = Math.round(h * k); const x = c.getContext("2d"); x.scale(k, k); x.fillStyle = INK.bg; x.fillRect(0, 0, w, h);
		x.lineWidth = 1; x.strokeStyle = INK.grid; x.beginPath(); for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const px = Math.round(xOf(f, w)) + .5; x.moveTo(px, 0); x.lineTo(px, h); } x.stroke();
		x.strokeStyle = INK.line; x.beginPath(); x.moveTo(0, Math.round(h / 2) + .5); x.lineTo(w, Math.round(h / 2) + .5); x.stroke();
		x.strokeStyle = INK.curve; x.lineWidth = 2; x.beginPath();
		for (let px = 0; px <= w; px += 2) { const y = yOf(within(responseOf({ ...fx, kind: "eq" }, fromPos((px - 8) / (w - 16), ...F, true)), -G - 4, G + 4), h); if (px) x.lineTo(px, y); else x.moveTo(px, y); } x.stroke();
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
	new ResizeObserver(draw).observe(c); window.Look.onTheme(() => requestAnimationFrame(draw), false);
	return { el: c, set(next) { fx = next; draw(); } };
}

// --- the list of effects ---------------------------------------------------------------------------------------------------------------------------
const DRAG = "application/x-armature-fx";
/** The effects of a target; of several chosen clips the first one's are shown, and a change goes to all that have the same. */
export const fxOf = (sound, target) => !target ? [] : target.master ? sound.master.fx : target.track ? sound.tracks.find((t) => t.id === target.track)?.fx ?? [] : sound.clips.find((c) => c.id === target.clip[0])?.fx ?? [];
const one = (target) => target.clip ? { clip: target.clip[0] } : target;

/** `target()`: { clip: [ids] } | { track: id } | { master: true } | null. */
export function createFxList(hub, target, { title = "Effects" } = {}) {
	const root = el("div", "sp-fx"), head = el("div", "sp-head"), name = el("h3", undefined, title), list = el("div", "sp-fx-list"), none = el("p", "sp-hint", "No effects yet.");
	const open = new Set(), edits = () => hub.edits;
	const add = button("btn sp-small", "Add Effect", "Add an effect at the end of the list", (e, b) => {
		window.Suite.menu(b, Object.entries(FX).map(([kind, f]) => ({ text: f.name, value: kind }))).then((kind) => {
			const t = target(); if (!kind || !t) return; const r = hub.edit((d) => edits().addFx(d, t, kind), `add ${FX[kind].name}`); if (r.fx) { open.add(r.fx); refresh(); }
		});
	});
	const copy = iconButton("more", "Copy these effects to another track", (e, b) => {
		const t = target(), s = hub.sound(); if (!t) return;
		const to = [...s.tracks.filter((x) => x.id !== t.track).map((x) => ({ text: x.name, value: x.id })), ...t.master ? [] : [{ text: "Master", value: "" }]];
		if (!to.length) return hub.notice("There is no other track to copy them to.");
		window.Suite.menu(b, [{ head: "Copy effects to" }, ...to]).then((v) => { if (v !== undefined) hub.edit((d) => edits().copyFx(d, one(t), v ? { track: v } : { master: true }), "copy effects"); });
	});
	head.append(name, add, copy); root.append(head, list, none);

	const change = (id, values, g) => { const t = target(); if (t) g.apply((d) => edits().setFx(d, t, id, values)); };
	const place = (id, to) => { const t = target(); if (t) hub.edit((d) => edits().moveFx(d, t, id, to), "move effect"); };
	function item(f, i) {
		const def = FX[f.kind], box = el("div", "sp-fx-item"), top = el("div", "sp-fx-top"), body = el("div", "sp-fx-body"), sets = [];
		box.dataset.fx = f.kind; box.dataset.id = f.id;
		const sw = button("switch", undefined, "Effect on or off", () => change(f.id, { on: sw.getAttribute("aria-checked") !== "true" }, gesture(hub, "effect on or off"))); sw.setAttribute("role", "switch"); sw.setAttribute("aria-label", `${def.name} on`);
		const fold = button("sp-fold", def.name, "Open or close. Drag to change the order (Alt+Up and Alt+Down with the keys)", () => { if (open.has(f.id)) open.delete(f.id); else open.add(f.id); refresh(); });
		fold.prepend(window.Suite.icon("right")); fold.setAttribute("aria-expanded", String(open.has(f.id)));
		fold.addEventListener("keydown", (e) => { if (!e.altKey || e.key !== "ArrowUp" && e.key !== "ArrowDown") return; e.preventDefault(); e.stopPropagation(); place(f.id, Math.max(0, i + (e.key === "ArrowUp" ? -1 : 1))); list.querySelector(`[data-id="${f.id}"] .sp-fold`)?.focus(); });
		top.draggable = true;
		top.addEventListener("dragstart", (e) => { e.dataTransfer.setData(DRAG, f.id); e.dataTransfer.effectAllowed = "move"; });
		box.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); box.classList.add("sp-over"); } });
		box.addEventListener("dragleave", () => box.classList.remove("sp-over"));
		box.addEventListener("drop", (e) => { const id = e.dataTransfer.getData(DRAG); box.classList.remove("sp-over"); if (!id) return; e.preventDefault(); e.stopPropagation(); if (id !== f.id) place(id, i); });
		top.append(sw, fold, iconButton("x", `Remove ${def.name}`, () => { const t = target(); if (t) hub.edit((d) => edits().removeFx(d, t, f.id), `remove ${def.name}`); }));
		box.append(top, body);
		if (open.has(f.id)) {
			if (f.kind === "eq") { const curve = eqCurve(hub, (g, values) => change(f.id, values, g)); body.append(curve.el); sets.push((x) => curve.set(x)); }
			for (const p of def.params) {
				const [key, label, min, max, first, unit, how] = p, row = el("label", "sp-param"), edit = (d, v) => edits().setFx(d, target(), f.id, { [key]: v }); row.append(el("span", "sp-label", label));
				if (Array.isArray(how)) {
					const words = how.map((w, n) => [min + n, w]), put = (v) => gesture(hub, label).apply((d) => edit(d, Number(v)));
					const c = how.length <= 3 ? choice(label, words, put) : null, s = c ? null : select(label, words, put);
					row.append(c ? c.el : s); sets.push((x) => { if (c) c.set(x[key]); else s.value = String(x[key]); });
				} else {
					const s = slider(hub, { label: `${def.name} ${label}`, tip: `${label}. Double-click the slider to reset`, edit, min, max, log: how === "log", suffix: unit ? (unit === "%" || unit === ": 1" ? unit.replace(": 1", " : 1") : ` ${unit}`) : "", rest: first, ...fineOf(p) });
					s.el.dataset.param = key; row.append(s.el); sets.push((x) => s.set(x[key]));
				}
				body.append(row);
			}
		}
		return { box, update(x) { sw.setAttribute("aria-checked", String(x.on)); box.classList.toggle("sp-off", !x.on); for (const set of sets) set(x); } };
	}

	let shape = "", parts = [];
	function refresh() {
		const t = target(), all = fxOf(hub.sound(), t), now = JSON.stringify([t, all.map((f) => [f.id, f.kind, open.has(f.id)])]);
		root.hidden = !t; if (!t) { shape = ""; return; }
		if (now !== shape) { shape = now; parts = all.map(item); list.replaceChildren(...parts.map((p) => p.box)); }
		all.forEach((f, i) => parts[i].update(f));
		none.hidden = all.length > 0; copy.disabled = all.length === 0; add.disabled = all.length >= FX_MOST;
	}
	return { el: root, refresh };
}
