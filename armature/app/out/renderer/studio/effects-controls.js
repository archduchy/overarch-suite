// Effect Controls: the section "Effects" of the right column. A card for each effect of the chosen parts, in the order they work; with several parts chosen a card stands for the same effect on each
// of them (the same kind, the first, the second and so on). The first Shake's fields keep the names the Shake panel gave them (data-shake). What it does is in effects.js and shared/effects.mjs.
import { app } from "./app.js";
import { restOf } from "./numbers.js";
import { unfold } from "./fold.js";
import { rowsWord, sweepOver, tellLost } from "./sweep.js";
import { apply, door, duplicate, hold, heldNow, many, newSeed, onHeld, removeThese, rowsNow, savePreset, copy, showWith, turn, commandName } from "./effects.js";
import * as fx from "../../shared/effects.mjs";
import * as base from "../../shared/base.mjs";
import * as shake from "../../shared/shake.mjs";

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const AXES = ["X", "Y", "Z"], shown = (v) => Number(v.toFixed(2)), LATER = "Set a keyframe here, so that it can change over time", GONE = "Delete its keyframes and keep the value it has now";
/** The names the fields of a shake have for the tests and for whoever looks for them. */
const SHAKE = { amount: "amplitude", speed: "frequency" };
const SHAKE_TIPS = { amount: "How strong the whole shake is. 1 is what the single axes say, 0.5 is half of it, 100 is the most", speed: "How many shakes there are in a second", seed: "Another number is another movement. The same number always moves the same", loop: "The end of the work area runs into its beginning without a jump" };

/** The cards for these rows: [{ key, kind, k, title, list: [stackOf's entries, one for each row that has it] }]. */
export function groupsOf(doc, rows) {
	const all = new Map(); for (const r of rows) for (const e of fx.stackOf(doc, r)) { const key = `${e.kind}:${e.nth}`, g = all.get(key); if (g) g.list.push(e); else all.set(key, { key, kind: e.kind, k: e.k, title: e.title, nth: e.nth, list: [e] }); } return [...all.values()];
}

export function createEffects(host) {
	const { store } = app, panel = el("section", "panel"), head = el("div", "side-head shake-head"), part = el("span", "shake-name"), body = el("div", "fx-cards"); panel.dataset.panel = "effects"; body.setAttribute("role", "group"); body.setAttribute("aria-label", "Effects of the chosen part, in the order they work");
	const press = (b, run) => { b.type = "button"; b.addEventListener("click", () => { b.blur(); run(); }); return b; };
	const adding = press(el("button", "btn", "Add Shake"), () => { addShake(); }), more = press(el("button", "btn fx-add ico"), () => app.runCommand("effectsList", app.commandCtx));
	adding.dataset.shake = "add"; adding.title = "Random movement on top of the keyframes of the chosen part. The keyframes stay as they are"; more.dataset.fx = "list"; more.title = "Effects List: everything that can be put on a part"; more.setAttribute("aria-label", "Effects List");
	const whole = press(el("button", "switch"), () => { const v = whole.getAttribute("aria-checked") !== "true", all = groups.flatMap((g) => g.list); store.apply((d) => all.reduce((n, e) => fx.setOn(n, e.row, e.id, v), d), `${groups.length === 1 ? groups[0].title : "Effects"} ${v ? "on" : "off"}`); });
	whole.setAttribute("role", "switch"); whole.setAttribute("aria-label", "All effects on or off"); whole.dataset.shake = "on"; whole.dataset.fx = "all"; head.append(el("h2", undefined, "Effects"), part, adding, whole, more); panel.append(head, body); host.insertBefore(panel, host.querySelector('[data-panel="note"]'));
	const room = () => panel.parentElement; // what scrolls: the column it stands in now

	const swept = new WeakMap(); // the switches one can sweep over: what each is in a document, and the document with it switched
	const folds = new Map(), axesShut = new Map(); // which cards and which axes are folded, by the card's key: for this window only
	/** One effect alone is open; with several the column stays short, and a new one or the one pressed opens. */
	const isShut = (key) => folds.get(key) ?? groups.length > 1, open = (key) => folds.set(key, false);
	let rows = [], groups = [], cards = [], built = "", seen = [];
	/** Those of a card that are still there: a field may outlive its card for a moment. */
	const alive = (g, d) => g.list.filter((e) => fx.find(d, e.row, e.id));
	const over = (g, d, fn) => alive(g, d).reduce((n, e) => fn(n, e), d);

	// --- fields ---
	/** One movement of the mouse is one step to undo, worked out from how it was at the start, and it stays with the file it began in. change(doc, value, time). */
	const number = (o, label, change) => {
		let from = null;
		return app.numberField({ value: 0, ...o,
			onScrubStart: () => { const s = app.pinStore(store); from = { gst: app.snapshotGesture(s, label), t: s.time }; }, onScrubEnd: () => { from = null; }, onScrubCancel: () => { if (from?.gst.alive()) from.gst.apply(from.gst.start); },
			onChange: (v) => { if (from?.gst.alive()) from.gst.apply(change(from.gst.start, v, from.t)); }, onEditStart: () => { const s = app.pinStore(store), t = s.time; return (v) => s.apply((d) => change(d, v, t), label); } });
	};
	const knob = (label, run) => { const b = press(el("button", "switch"), () => run(b.getAttribute("aria-checked") !== "true")); b.setAttribute("role", "switch"); b.setAttribute("aria-label", label); return b; };
	const line = (to, text, tip, ...parts) => { const row = el("div", "row"), label = el("label", "lbl", text), group = el("div", "fields"); label.title = group.title = tip ?? ""; group.append(...parts); row.append(label, group); to.append(row); return row; };
	const checked = (b, on) => b.setAttribute("aria-checked", String(on));
	const field = (g, name, v, what) => store.apply((d) => over(g, d, (n, e) => fx.setField(n, e.row, e.id, name, v)), `${g.title} ${what}`);

	/** A param with keys: its field and its stopwatch. Gives what brings them up to date. */
	function keyed(g, p, to, first) {
		const text = fx.labelOf(g.kind, p), label = `${g.k.label} ${text}`, idOf = (e) => fx.paramId(e.row, e.id, p.name), o = fx.fieldOf(p), says = p.unit === "a second" ? "times a second" : "";
		const rest = () => { const e = alive(g, store.doc)[0]; if (!e) return undefined; const id = idOf(e), v = restOf(store.doc, id); return v === undefined ? undefined : shake.toShown(id, v); };
		const f = number({ step: o.step, decimals: o.decimals, suffix: o.suffix, min: o.min, max: o.max, name: label, rest, ...first && p.name === "amount" ? { plain: true } : {} }, label, (d, v, t) => app.recorded(d, over(g, d, (n, e) => app.setValue(n, idOf(e), t, shake.toFile(idOf(e), v))), t));
		const watch = press(el("button", "stopwatch ico"), () => { const t = store.time, set = !watch.classList.contains("on"); const own = app.pinStore(store), was = own.doc; own.apply((d) => clock(d, set, t), `stopwatch ${label}`); if (!set) tellLost(own, was, "stopwatch", 1); });
		const clock = (d, set, t) => over(g, d, (n, e) => app.stopwatchOn(n, idOf(e)) === set ? n : app.toggleStopwatch(n, idOf(e), t)); swept.set(watch, { on: (d) => { const l = alive(g, d); return l.length > 0 && l.every((e) => app.stopwatchOn(d, idOf(e))); }, put: clock });
		watch.setAttribute("aria-label", `Keyframes for ${text}`); f.el.dataset.fx = p.name; watch.dataset.fx = `${p.name}-keys`; if (first && SHAKE[p.name]) { f.el.dataset.shake = SHAKE[p.name]; watch.dataset.shake = `${SHAKE[p.name]}-keys`; }
		line(to, text, (first || g.kind === "shake") && SHAKE_TIPS[p.name] || (p.tip ?? says), f.el, watch); let still = null;
		return (doc, list, t, all) => {
			if (all) { const on = list.every((e) => app.stopwatchOn(doc, idOf(e))); still = !list.some((e) => app.stopwatchOn(doc, idOf(e))); watch.classList.toggle("on", on); watch.title = on ? GONE : LATER; }
			if (all || !still) f.set(fx.valueOf(doc, list[0].row, list[0].id, p.name, t));
		};
	}
	/** A param that is one value of the entry. */
	function plain(g, p, to, first) {
		if (p.type === "switch") { const b = knob(p.label, (v) => field(g, p.name, v, p.label)); b.dataset.fx = p.name; if (first) b.dataset.shake = p.name; line(to, p.label, first && SHAKE_TIPS[p.name] || p.tip, b); return (doc, list) => checked(b, list.every((e) => e.rec[p.name] === true)); }
		if (p.type === "choice") {
			const s = el("select", "view-select"); s.dataset.fx = p.name; s.setAttribute("aria-label", p.label); for (const [v, text] of p.choices) { const o = el("option", undefined, text); o.value = v; s.append(o); }
			s.addEventListener("change", () => { field(g, p.name, s.value, p.label); s.blur(); }); line(to, p.label, p.tip, s); return (doc, list) => { if (s.value !== list[0].rec[p.name]) s.value = list[0].rec[p.name]; };
		}
		if (p.type === "color") {
			const c = el("input", "colour"); c.type = "color"; c.dataset.fx = p.name; c.setAttribute("aria-label", p.label); let step; // one step to undo from opening the colours to closing them
			const put = () => { const v = c.value.toLowerCase(); step ??= {}; store.apply((d) => over(g, d, (n, e) => fx.setField(n, e.row, e.id, p.name, v)), `${g.title} ${p.label}`, step); };
			c.addEventListener("click", () => { step = undefined; }); c.addEventListener("input", put); c.addEventListener("change", () => { put(); step = undefined; c.blur(); });
			const row = line(to, p.label, p.tip, c); return (doc, list) => { const { rec } = list[0]; row.hidden = g.kind === "glow" && rec.own === true; if (c.value !== rec[p.name]) c.value = rec[p.name]; };
		}
		const o = fx.fieldOf(p), f = number({ step: o.step, decimals: o.decimals, suffix: o.suffix, min: o.min, max: o.max, name: `${g.k.label} ${p.label}`, rest: p.name === "seed" ? () => undefined : () => p.first }, `${g.title} ${p.label}`, (d, v) => over(g, d, (n, e) => fx.setField(n, e.row, e.id, p.name, v))); f.el.dataset.fx = p.name; const parts = [f.el];
		if (p.name === "seed") { const b = press(el("button", "btn", "Random"), () => { const n = newSeed(); field(g, "seed", n, "Seed"); }); b.title = "Try another movement"; b.dataset.fx = "random"; parts.push(b); if (first) { f.el.dataset.shake = "seed"; b.dataset.shake = "random"; } }
		line(to, p.label, first && SHAKE_TIPS[p.name] || p.tip, ...parts); return (doc, list) => f.set(list[0].rec[p.name]);
	}
	/** Position and Rotation as two switches in one line. */
	function both(g, list, to) {
		const box = list.map((p) => { const l = el("span", "fx-both"), b = knob(p.label, (v) => field(g, p.name, v, p.label)); b.dataset.fx = p.name; l.title = p.tip; l.append(b, p.label); return [p, b, l]; }); line(to, "Works on", "", ...box.map((x) => x[2]));
		return (doc, now) => { for (const [p, b] of box) checked(b, now.every((e) => e.rec[p.name] === true)); };
	}
	/** How far and how fast on each axis, folded away in a shake. */
	function axes(g, list, to, first) {
		const fold = el("button", "shake-fold"), arrow = el("span", "twirl ico"), box = el("div", "shake-axes"); if (!axesShut.has(g.key)) axesShut.set(g.key, g.kind === "shake");
		fold.type = "button"; fold.append(arrow, "Single Axes"); fold.title = "How far and how fast on each axis"; fold.dataset.fx = "axes"; if (first) fold.dataset.shake = "axes"; fold.addEventListener("click", () => { axesShut.set(g.key, !axesShut.get(g.key)); fold.blur(); seen = []; refresh(); }); to.append(fold, box);
		const cells = list.flatMap((p) => [0, 1].map((which) => {
			const turnit = p.name === "rotation", fields = AXES.map((axis, i) => {
				const can = (d, e) => shake.partOf(d, e.row)?.[p.name][i] != null, rest = () => { const e = alive(g, store.doc).find((x) => can(store.doc, x)); return e && g.k.first({ doc: store.doc, row: e.row, seed: 1 })?.[p.name][i][which]; };
				const f = number({ rest, axis: axis.toLowerCase(), name: `${g.k.label} ${p.label}${which ? " Speed" : ""} ${axis}`, ...which ? { step: .01, decimals: 2, suffix: "×", min: p.times[0], max: p.times[1] } : { step: turnit ? .1 : .002, decimals: turnit ? 1 : 3, suffix: turnit ? "°" : "", min: p.min < 0 ? -fx.mostOf(p, true) : 0, max: fx.mostOf(p, true) } }, `${g.k.label} ${p.label} ${axis}`,
					(d, v) => over(g, d, (n, e) => fx.setAxis(n, e.row, e.id, p.name, i, which, v))); f.el.dataset.fx = `${p.name}-${axis}-${which ? "speed" : "size"}`; if (first) f.el.dataset.shake = f.el.dataset.fx; return { f, can, axis };
			});
			const row = line(box, which ? "Speed" : p.label, which ? `${p.label}: how fast each axis moves, as a multiple of ${fx.labelOf(g.kind, { name: "speed", label: "Speed", keys: true })}` : `${p.label}: how far each axis goes to either side at ${g.kind === "shake" ? "an Amplitude" : "an Amount"} of 1, X, Y and Z`, ...fields.map((x) => x.f.el)); if (which) row.classList.add("speed");
			return (doc, now) => { let some = false; fields.forEach(({ f, can, axis }, i) => { const e = now.find((x) => can(doc, x)); f.el.hidden = e === undefined; if (!e) return; some = true; f.set(e.rec[p.name][i][which]); f.el.title = `${axis}: ${app.propLabel(doc, shake.partOf(doc, e.row)[p.name][i])}`; }); row.hidden = !some; };
		}));
		return (doc, now) => { const open = !axesShut.get(g.key); arrow.classList.toggle("open", open); fold.setAttribute("aria-expanded", String(open)); box.hidden = !open; if (open) for (const c of cells) c(doc, now); };
	}
	/** Something the numbers alone don't say: too fast for the frames, or nothing there to work on. */
	function hintOf(g, doc, list, t) {
		if (g.kind === "shake") { const cap = shake.mostAt(doc.comp.fps); if (list.some((e) => { const f = fx.valueOf(doc, e.row, e.id, "speed", t); return [...e.rec.position, ...e.rec.rotation].some(([a, k]) => a > 0 && f * k > cap + 1e-9); })) return `${shown(doc.comp.fps)} frames a second show ${shown(cap)} shakes a second at most.`; }
		else if (g.k.rests && list.every((e) => { const p = shake.partOf(doc, e.row), l = fx.stackOf(doc, e.row); return !p?.all.some((id) => id && doc.tracks[id]?.length) && !l.slice(0, l.findIndex((x) => x.id === e.id)).some((x) => x.on && x.k?.group === "move"); })) return `Nothing moves here yet: ${g.k.label} works on keyframes and on the effects above it.`;
		else if (g.kind === "steps" && list.some((e) => e.rec.rate >= doc.comp.fps)) return `This project has ${shown(doc.comp.fps)} frames a second: fewer steps than that are seen.`;
		return "";
	}

	// --- cards ---
	const nameOf = (g) => g.list[0].title;
	function card(g) {
		const first = g.kind === "shake" && g.nth === 1, box = el("div", "fx-card"), top = el("div", "fx-head"), arrow = el("button", "twirl ico"), title = el("span", "fx-title"), count = el("span", "fx-count"), gone = el("button", "fx-remove ico"), rowsEl = el("div", "fx-rows"), parts = [];
		box.dataset.effect = g.key; top.tabIndex = 0; top.setAttribute("role", "group"); arrow.tabIndex = -1; press(arrow, () => fold(g)); arrow.setAttribute("aria-label", "Fold or open");
		const lights = (d, v) => over(g, d, (n, e) => fx.setOn(n, e.row, e.id, v)), on = knob("On or off", (v) => store.apply((d) => lights(d, v), `${nameOf(g)} ${v ? "on" : "off"}`)); swept.set(on, { on: (d) => { const l = alive(g, d); return l.length > 0 && l.every((e) => fx.find(d, e.row, e.id).on); }, put: lights }); on.dataset.fx = "on"; press(gone, () => removeThese(alive(g, store.doc))); gone.dataset.fx = "remove"; gone.title = "Take this effect off. The keyframes of the part stay"; gone.setAttribute("aria-label", "Remove"); if (first) gone.dataset.shake = "remove";
		top.append(arrow, on, title, count, el("span", "fx-kind", g.k?.menu ?? ""), gone); box.append(top, rowsEl); top.title = g.k ? `${g.k.tip}. Drag it to change the order, right-click for more` : "";
		if (g.k) {
			const params = g.k.params, two = params.filter((p) => p.type === "switch" && (p.name === "position" || p.name === "rotation")), ax = params.filter((p) => p.type === "axes"), order = [...params.filter((p) => p.keys), null, ...params.filter((p) => !p.keys && p.type !== "axes" && !two.includes(p))], hint = el("p", "shake-hint");
			const same = knob("Same Movement", (v) => { if (!v) store.apply((d) => over(g, d, (n, e) => fx.edit(n, e.row, e.id, (r) => { if (r.as === undefined) return r; const { as, ...rest } = r; return { ...rest, seed: fx.seedFor(rest.seed, e.row, e.nth) }; })), "Shake Movement"); }); same.dataset.fx = "as"; let as = null;
			for (const p of order) if (p) parts.push(p.keys ? keyed(g, p, rowsEl, first) : plain(g, p, rowsEl, first)); else { rowsEl.append(hint); if (g.kind === "shake") as = line(rowsEl, "Same as", "It moves exactly as the shake it was copied from. Switch it off and it goes its own way", same, el("span", "fx-as")); if (two.length) parts.push(both(g, two, rowsEl)); }
			if (ax.length) parts.push(axes(g, ax, rowsEl, first));
			const ends = el("div", "row fx-ends"); if (g.k.group === "move") { const b = press(el("button", "btn", "Turn into Keyframes"), () => turnThis(g)); b.dataset.fx = "keys"; if (first) b.dataset.shake = "keys"; b.title = "The same movement as ordinary keyframes, without the effect"; ends.append(b); parts.push((doc, list) => { b.disabled = !list.some((e) => e.on); }); }
			const back = press(el("button", "btn", "Reset"), () => reset(g)); back.dataset.fx = "reset"; back.title = "All its numbers as in a new one, without keyframes"; ends.append(back); rowsEl.append(ends);
			parts.push((doc, list, t) => { const text = hintOf(g, doc, list, t); hint.hidden = !text; if (hint.textContent !== text) hint.textContent = text; if (as) { const e = list.find((x) => x.rec.as); as.hidden = !e; checked(same, !!e); if (e) as.querySelector(".fx-as").textContent = fx.rowName(doc, e.rec.as.split("#")[0]); } });
		} else rowsEl.append(el("p", "shake-hint", "It is kept as it is, and does nothing here."));
		// chosen, moved, renamed
		top.addEventListener("focus", () => { if (top.matches(":focus-visible") && !isHeld(g)) hold(alive(g, store.doc)); });
		top.addEventListener("pointerdown", (e) => { if (e.button === 0 && !e.target.closest("button,input")) grab(e, g, top, box); });
		top.addEventListener("dblclick", (e) => { if (e.target === title) { e.preventDefault(); rename(g, title); } });
		top.addEventListener("contextmenu", (e) => { if (e.target.closest("input")) return; e.preventDefault(); e.stopPropagation(); if (!isHeld(g)) hold(alive(g, store.doc)); const r = top.getBoundingClientRect(), key = e.button !== 2; app.timeline.onMenu(key ? r.left + 20 : e.clientX, key ? r.bottom : e.clientY, menuOf(g, title)); });
		top.addEventListener("keydown", (e) => {
			if (e.target !== top || e.ctrlKey || e.metaKey) return; const i = groups.indexOf(g), to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : null;
			if (to !== null) { e.preventDefault(); e.stopPropagation(); if (e.shiftKey || !groups[to]) return; if (e.altKey) { place(g, to > i ? to + 1 : to); focus(g.key); } else focus(groups[to].key); }
			else if (!e.altKey && !e.shiftKey && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) fold(g); } else if (e.key === "F2") { e.preventDefault(); e.stopPropagation(); rename(g, title); }
		});
		return { box, update(doc, now, t, all) {
			const list = now.list; if (all) { const off = isShut(g.key); box.classList.toggle("shut", off); arrow.classList.toggle("open", !off); arrow.setAttribute("aria-expanded", String(!off)); const lit = list.every((e) => e.on); checked(on, lit); on.title = lit ? "Switch it off" : "Switch it on"; box.classList.toggle("off", !lit); on.hidden = !g.k; if (!title.querySelector("input")) title.textContent = list[0].title; count.textContent = list.length < rows.length ? `on ${list.length} of ${rows.length}` : ""; top.setAttribute("aria-label", `${list[0].title}, ${lit ? "on" : "off"}, ${groups.findIndex((x) => x.key === g.key) + 1} of ${groups.length}`); }
			if (!isShut(g.key)) for (const f of parts) f(doc, list, t, all);
		} };
	}
	const isHeld = (g) => { const h = heldNow(); return h.length > 0 && g.list.every((e) => h.some((x) => x.row === e.row && x.id === e.id)); };
	const fold = (g) => { const off = !isShut(g.key); if (off) { const at = document.activeElement, c = cards[groups.findIndex((x) => x.key === g.key)]?.box; if (c?.contains(at) && !at.matches(".fx-head")) at.blur(); } folds.set(g.key, off); seen = []; refresh(); };
	const focus = (key) => { const n = body.querySelector(`[data-effect="${key}"] .fx-head`); n?.focus(); n?.scrollIntoView({ block: "nearest" }); const g = groups.find((x) => x.key === key); if (g) hold(alive(g, store.doc)); };
	const reset = (g) => store.apply((d) => over(g, d, (n, e) => fx.reset(n, e.row, e.id)), `Reset ${nameOf(g)}`);
	/** Only this one when nothing that moves stands before it; else it can't be lifted out alone, and what is before goes along. */
	const before = (g) => alive(g, store.doc).some((e) => { const l = fx.stackOf(store.doc, e.row), i = l.findIndex((x) => x.id === e.id); return l.slice(0, i).some((x) => x.on && x.k?.group === "move"); });
	function turnThis(g) { const list = alive(g, store.doc); turn(list.map((e) => e.row), Object.fromEntries(list.map((e) => [e.row, e.id]))); }
	function menuOf(g, title) {
		const list = () => { const h = heldNow(); return h.length ? h : alive(g, store.doc); }, i = groups.indexOf(g), own = g.k !== null;
		return [{ key: "fxReset", label: "Reset", run: () => reset(g), off: !own }, { key: "fxRename", label: "Rename", run: () => rename(g, title), off: !own }, "-", { id: "cut", label: commandName("cut") }, { id: "copy", label: commandName("copy") }, { id: "effectsPaste" }, { id: "duplicate", label: commandName("duplicate") }, { key: "fxSave", label: "Save as Preset…", run: () => void savePreset(), off: !own }, "-",
			{ key: "fxUp", label: "Move Up", run: () => place(g, i - 1), off: i === 0 }, { key: "fxDown", label: "Move Down", run: () => place(g, i + 2), off: i === groups.length - 1 }, "-",
			{ key: "fxKeys", label: before(g) ? "Turn This and Those above It into Keyframes" : "Turn into Keyframes", run: () => turnThis(g), off: !own || g.k.group !== "move" || !g.list.some((e) => e.on) }, "-", { key: "fxRemove", label: "Remove", run: () => removeThese(list()) }];
	}
	function rename(g, title) {
		if (!g.k || title.querySelector("input")) return; const input = el("input", "num-edit"), was = g.list[0].title; input.type = "text"; input.value = was; input.maxLength = fx.LIMITS.name; input.setAttribute("aria-label", "Name of the effect"); title.replaceChildren(input); input.focus(); input.select(); let done = false;
		const end = (keep) => { if (done) return; done = true; const v = input.value.trim(); input.remove(); title.textContent = was; if (keep && v !== was) store.apply((d) => over(g, d, (n, e) => fx.rename(n, e.row, e.id, v === (n1(e)) ? null : v)), "Rename Effect"); seen = []; refresh(); };
		const n1 = (e) => e.k.label + (e.nth > 1 ? ` ${e.nth}` : "");
		input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { end(true); focus(g.key); } else if (e.key === "Escape") { e.preventDefault(); end(false); focus(g.key); } }); input.addEventListener("blur", () => end(true));
	}
	/** Puts a card before the one that is at `to` now. On each part its effects keep to that order. */
	function place(g, to) {
		const i = groups.indexOf(g), next = groups.filter((x) => x !== g); next.splice(to > i ? to - 1 : Math.max(0, to), 0, g); if (next.every((x, n) => x === groups[n])) return;
		store.apply((d) => over(g, d, (n, e) => { const order = next.map((x) => x.list.find((y) => y.row === e.row)).filter(Boolean); return fx.move(n, e.row, e.id, order.findIndex((y) => y.id === e.id)); }), "Move Effect");
	}
	/** A press on a card's heading: a click chooses it, a drag moves it. Escape puts it back. */
	function grab(e, g, top, box) {
		const y0 = e.clientY; let moving = false, to = null; const mark = el("div", "fx-line");
		const move = (m) => {
			if (!moving) { if (Math.abs(m.clientY - y0) < 4) return; moving = true; box.classList.add("moving"); body.append(mark); if (!isHeld(g)) hold(alive(g, store.doc)); }
			const heads = cards.map((c) => c.box.getBoundingClientRect()), r = body.getBoundingClientRect(); to = heads.findIndex((b) => m.clientY < b.top + Math.min(b.height, 60) / 2); if (to < 0) to = heads.length; mark.style.top = `${(to < heads.length ? heads[to].top : heads.at(-1).bottom) - r.top}px`;
			const s = room().getBoundingClientRect(); if (m.clientY < s.top + 24) room().scrollTop -= 8; else if (m.clientY > s.bottom - 24) room().scrollTop += 8;
		};
		const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", stop); window.removeEventListener("keydown", esc, true); box.classList.remove("moving"); mark.remove(); };
		const up = (u) => {
			stop(); if (moving) { if (to !== null) place(g, to); return; } const mine = alive(g, store.doc), h = heldNow();
			if (u.shiftKey && h.length) { const at = groups.findIndex((x) => x.list.some((y) => y.row === h[0].row && y.id === h[0].id)), i = groups.indexOf(g); const some = groups.slice(Math.min(at, i), Math.max(at, i) + 1); hold([...(at > i ? some.reverse() : some)].flatMap((x) => alive(x, store.doc))); }
			else if (u.ctrlKey) hold(isHeld(g) ? h.filter((x) => !mine.some((y) => y.row === x.row && y.id === x.id)) : [...h, ...mine]); else hold(mine); top.focus({ preventScroll: true });
		};
		const esc = (k) => { if (k.key !== "Escape") return; k.preventDefault(); k.stopImmediatePropagation(); stop(); };
		window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", stop); window.addEventListener("keydown", esc, true);
	}

	// --- up to date ---
	function refresh() {
		// while the time runs the parts stay the same, and only what has keyframes changes
		const { doc, time, selection } = store, still = doc === seen[0] && selection === seen[1]; if (still && time === seen[2]) return; seen = [doc, selection, time];
		if (!still) {
			const old = groups; rows = rowsNow(); groups = groupsOf(doc, rows); const says = !rows.length ? app.isFlat(doc) ? "No picture chosen" : "No part chosen" : rows.length > 1 ? `${rows.length} parts` : fx.rowName(doc, rows[0]); if (part.textContent !== says) part.textContent = says;
			const able = shake.shakable(doc, rows); adding.hidden = able.length > 0 && able.every((r) => fx.stackOf(doc, r).length > 0); const every = groups.every((g) => g.list.every((e) => e.on)); whole.hidden = !groups.length; checked(whole, every); whole.title = every ? "Switch all effects here off" : "Switch all effects here on"; adding.disabled = !able.length; adding.title = rows.length && !able.length ? "Nothing of this part can shake" : "Random movement on top of the keyframes of the chosen part. The keyframes stay as they are";
			const now = JSON.stringify([groups.map((g) => [g.key, g.k !== null, g.list.map((e) => `${e.row}#${e.id}`)]), app.isFlat(doc), app.isScene(doc), app.tabs.active().id]);
			if (now === built) groups = groups.map((g, i) => Object.assign(old[i], g)); // a card keeps its group: what it holds is of now
			else { const at = document.activeElement?.closest?.(".fx-card")?.dataset.effect, whole = document.activeElement?.matches?.(".fx-head"); built = now; cards = groups.map(card); body.replaceChildren(...cards.map((c) => c.box)); if (at && whole) body.querySelector(`[data-effect="${at}"] .fx-head`)?.focus({ preventScroll: true }); lit(); }
		}
		if (still && !groups.length) return; cards.forEach((c, i) => c.update(doc, groups[i], time, !still));
	}
	const lit = () => { cards.forEach((c, i) => c.box.classList.toggle("on", isHeld(groups[i]))); };
	for (const e of ["doc", "time", "selection"]) store.on(e, refresh); app.tabs.on("switch", () => { seen = []; refresh(); }); onHeld(lit);
	showWith((made) => { refresh(); const keys = groups.filter((g) => g.list.some((e) => made.some((m) => m.row === e.row && m.id === e.id))).map((g) => g.key); keys.forEach(open); seen = []; refresh(); const c = cards[groups.findIndex((g) => g.key === keys[0])]?.box; if (c) bring(c); });
	/** A card into view, its first fields rather than its end. */
	const bring = (c) => { const a = c.getBoundingClientRect(), b = room().getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) room().scrollTop += a.height > b.height || a.top < b.top ? a.top - b.top - 6 : a.bottom - b.bottom + 6; };
	door("controls", () => { unfold("effects"); refresh(); const c = cards[0]?.box; if (c) focus(groups[0].key); else head.querySelector("h2").focus(); panel.scrollIntoView({ block: "nearest" }); });

	/** Animation > Add Shake and the button: a shake on every chosen part that has none; nothing, and no step to undo, when all have one. */
	function addShake() {
		const list = shake.shakable(store.doc, rowsNow()); if (!list.length) return false; if (list.some((r) => !shake.has(store.doc, shake.ampOf(r)))) store.apply((d) => shake.add(d, list, { seed: newSeed() }), "Add Shake"); return true;
	}
	const column = (name, selector, look, label, said) => ({ name, selector, look, label, said, id: (b) => swept.get(b), on: (d, s) => s.on(d), set: (doc, list, on, t) => list.reduce((d, s) => s.put(d, on, t), doc) });
	const columns = [
		column("effect", ".fx-head [data-fx=on]", checked, (n, on) => `${n === 1 ? "1 effect" : `${n} effects`} ${on ? "on" : "off"}`),
		column("effect stopwatch", ".fx-rows .stopwatch", (b, on) => b.classList.toggle("on", on), (n, on) => `stopwatch ${on ? "on" : "off"} in ${rowsWord(n)}`, (s, before, n, on) => on || tellLost(s, before, "stopwatch", n))
	];
	sweepOver({ store, pin: app.pinStore, list: body, scroller: room, scrollBy: (d) => { room().scrollTop += d; }, held: () => {}, columns: () => columns, line: (b) => b.closest(".fx-head,.row"), lines: (c) => [...body.querySelectorAll(c.selector)].filter((b) => b.getClientRects().length).map((b) => b.closest(".fx-head,.row")) });
	refresh();
	return { rows: rowsNow, groups: () => groups, addShake: () => { if (!addShake()) return; unfold("effects"); open("shake:1"); seen = []; refresh(); const c = cards[groups.findIndex((g) => g.key === "shake:1")]?.box; if (c) bring(c); } };
}
export const canShake = () => shake.shakable(app.store.doc, rowsNow()).length > 0;
