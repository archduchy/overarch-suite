// The Shake panel: random movement on top of the chosen parts' keyframes. What it does is in shared/shake.mjs, how and why in docs/shake.md.
import { app } from "./app.js";
import { restOf } from "./numbers.js";
import { reveal } from "./fold.js";
import { LIMITS, add, ampOf, edit, fieldOf, firstOf, freqOf, has, mostAt, mostOf, partOf, remove, setAxis, shakable, toKeys } from "../../shared/shake.mjs";
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const AXES = ["X", "Y", "Z"], GROUPS = [["position", "Position"], ["rotation", "Rotation"]], shown = (v) => Number(v.toFixed(2));

/** The parts that are chosen: the row and those of the chosen keys and properties, each only once. */
export function chosenRows(store) {
	const { doc, selection: s } = store, rows = [...s.layer === null ? [] : [s.layer], ...s.layers ?? [], ...s.props ?? [], ...(s.keys ?? []).map((k) => k.id)].map((id) => id.split(".")[0]);
	return shakable(doc, rows);
}
const newSeed = () => 1 + Math.floor(Math.random() * LIMITS.seed[1]); // which numbers a new shake has is chance; from then on nothing is
/** A shake on every chosen part that has none; nothing, and no step to undo, when all have one. */
function addHere() { const { store } = app, list = chosenRows(store); if (list.some((r) => !has(store.doc, ampOf(r)))) store.apply((d) => add(d, list, { seed: newSeed() }), "Add Shake"); }
export const canShake = () => chosenRows(app.store).length > 0;
/** Animation > Add Shake: what the panel's button does, and then the panel, with the strength and the speed. */
export function addShake() { if (!canShake()) return; addHere(); reveal("shake"); }
/** Puts the panel above the Note. */
export function createShake(host, notice) {
	const store = app.store, panel = el("section", "panel"), head = el("div", "shake-head"), name = el("span", "shake-name"), body = el("div"); panel.dataset.panel = "shake";
	const button = (action, text, tip, run) => { const b = el("button", "btn", text); b.type = "button"; b.dataset.shake = action; b.title = tip; b.addEventListener("click", () => { b.blur(); run(); }); return b; };
	const knob = (action, label, press) => { const b = el("button", "switch"); b.type = "button"; b.dataset.shake = action; b.setAttribute("role", "switch"); b.setAttribute("aria-label", label); b.addEventListener("click", () => { press(b.getAttribute("aria-checked") !== "true"); b.blur(); }); return b; };
	const rows = () => chosenRows(store), shaken = () => rows().filter((r) => has(store.doc, ampOf(r)));
	const adding = button("add", "Add Shake", "Random movement on top of the keyframes of the chosen part. The keyframes stay as they are", addHere);
	const on = knob("on", "Shake on or off", (v) => { const list = shaken(); store.apply((d) => edit(d, list, (s) => s.on === v ? s : { ...s, on: v }), v ? "Shake on" : "Shake off"); });
	head.append(el("h2", undefined, "Shake"), name, adding, on); panel.append(head, body); host.insertBefore(panel, host.querySelector('[data-panel="note"]'));

	/** A number field that changes all chosen shakes; one movement of the mouse is one step to undo, and it stays with the file it began in. */
	const number = (o, label, change) => {
		let held = null; const put = (d, list, v, t) => change(d, list.filter((r) => has(d, ampOf(r))), v, t);
		return app.numberField({ value: 0, ...o,
			// each number is worked out from how it was at the start, so Escape has only that to put back: every part its own number, no key, no step
			onScrubStart: () => { const s = app.pinStore(store); held = { gst: app.snapshotGesture(s, label), list: shaken(), t: s.time }; }, onScrubEnd: () => { held = null; },
			onScrubCancel: () => { if (held?.gst.alive()) held.gst.apply(held.gst.start); }, onChange: (v) => { if (held?.gst.alive()) held.gst.apply(put(held.gst.start, held.list, v, held.t)); },
			onEditStart: () => { const s = app.pinStore(store), t = s.time, list = shaken(); return (v) => s.apply((d) => put(d, list, v, t), label); } });
	};
	/** Reset puts back what a new shake of the first chosen part has. A new seed is chance, so a seed has nothing to go back to: Random is beside it. */
	const first = (of) => () => { const r = shaken()[0]; return r === undefined ? undefined : of(store.doc, r); };
	const line = (text, tip, ...parts) => { const row = el("div", "row"), label = el("label", "lbl", text), group = el("div", "fields"); label.title = group.title = tip; group.append(...parts); row.append(label, group); body.appendChild(row); return row; };

	// the whole shake
	const whole = [[ampOf, "Amplitude", "How strong the whole shake is. 1 is what the single axes say, 0.5 is half of it, 100 is the most", "amplitude"], [freqOf, "Frequency", "How many shakes there are in a second", "frequency"]].map(([idOf, label, tip, key]) => {
		const f = number({ ...fieldOf(idOf("x")), rest: first((d, r) => restOf(d, idOf(r))) }, `Shake ${label}`, (d, list, v, t) => app.recorded(d, list.reduce((n, r) => app.setValue(n, idOf(r), t, v), d), t)); f.el.dataset.shake = key;
		const watch = el("button", "stopwatch ico"); watch.type = "button"; watch.dataset.shake = `${key}-keys`; watch.setAttribute("aria-label", `Keyframes for ${label}`);
		watch.addEventListener("click", () => {
			watch.blur(); const t = store.time, set = !watch.classList.contains("on");
			store.apply((d) => shaken().map(idOf).reduce((n, id) => app.stopwatchOn(n, id) === set ? n : app.toggleStopwatch(n, id, t), d), `stopwatch Shake ${label}`);
		});
		line(label, tip, f.el, watch);
		return (doc, list, t) => { f.set(app.valueAt(doc, idOf(list[0]), t)); const keyed = list.every((r) => app.stopwatchOn(doc, idOf(r))); watch.classList.toggle("on", keyed); watch.title = keyed ? "Remove its keyframes and keep the value it has now" : "Set a keyframe here, so that it can change over time"; };
	});
	const hint = el("p", "shake-hint"); body.appendChild(hint);
	const seed = number({ step: 1, decimals: 0, min: LIMITS.seed[0], max: LIMITS.seed[1] }, "Shake Seed", (d, list, v) => edit(d, list, (s) => s.seed === Math.round(v) ? s : { ...s, seed: Math.round(v) })); seed.el.dataset.shake = "seed";
	line("Seed", "Another number is another movement. The same number always moves the same", seed.el, button("random", "Random", "Try another movement", () => { const list = shaken(), n = newSeed(); store.apply((d) => edit(d, list, (s) => ({ ...s, seed: n })), "Shake Seed"); }));
	const loop = knob("loop", "Loop", (v) => { const list = shaken(); store.apply((d) => edit(d, list, (s) => s.loop === v ? s : { ...s, loop: v }), "Shake Loop"); });
	line("Loop", "The end of the work area runs into its beginning without a jump", loop);

	// the single axes, folded away at first
	let open = false; const fold = el("button", "shake-fold"), arrow = el("span", "twirl ico"), axes = el("div", "shake-axes");
	fold.type = "button"; fold.dataset.shake = "axes"; fold.append(arrow, "Single Axes"); fold.title = "How far and how fast on each axis"; fold.addEventListener("click", () => { open = !open; fold.blur(); refresh(); });
	body.append(fold, axes);
	const cells = GROUPS.flatMap(([group, title]) => [0, 1].map((which) => {
		const row = el("div", which ? "row speed" : "row"), label = el("label", "lbl", which ? "Speed" : title), box = el("div", "fields");
		label.title = which ? `${title}: how fast each axis shakes, as a multiple of Frequency` : `${title}: how far each axis goes to either side at an Amplitude of 1, X, Y and Z`;
		const fields = AXES.map((axis, i) => {
			const rest = () => { const r = shaken().find((x) => partOf(store.doc, x)[group][i] !== null); return r && firstOf(store.doc, r)[group][i][which]; }, f = number(which ? { rest, step: .01, decimals: 2, suffix: "×", min: LIMITS.times[0], max: LIMITS.times[1] } : { rest, step: group === "rotation" ? .1 : .002, decimals: group === "rotation" ? 1 : 3, suffix: group === "rotation" ? "°" : "", min: 0, max: mostOf(true, group) }, `Shake ${title} ${axis}`,
				(d, list, v) => setAxis(d, list, group, i, which, Math.min(v, which ? LIMITS.times[1] : mostOf(app.isFlat(d), group))));
			f.el.dataset.shake = `${group}-${axis}-${which ? "speed" : "size"}`; box.appendChild(f.el); return f;
		});
		row.append(label, box); axes.appendChild(row);
		return (doc, list) => {
			let some = false;
			fields.forEach((f, i) => {
				const r = list.find((x) => partOf(doc, x)[group][i] !== null); f.el.hidden = r === undefined; if (r === undefined) return; some = true;
				f.set(doc.shakes[r][group][i][which]); f.el.title = `${AXES[i]}: ${app.propLabel(doc, partOf(doc, r)[group][i])}`;
			}); row.hidden = !some;
		};
	}));
	const ends = el("div", "row"); body.appendChild(ends);
	ends.append(button("keys", "Turn into Keyframes", "The same movement as ordinary keyframes, without the shake", () => {
		let no = ""; const list = shaken(); store.apply((d) => { const n = toKeys(d, list); if (typeof n === "string") { no = n; return d; } return n; }, "Turn into Keyframes"); if (no) notice(no);
	}), button("remove", "Remove", "Take the shake off. The keyframes stay", () => { const list = shaken(); store.apply((d) => remove(d, list), "Remove Shake"); }));

	let seen = [], list = [];
	function refresh() {
		// while the time runs the parts stay the same, and without a shake there is nothing to show anew
		const { doc, time, selection } = store, still = doc === seen[0] && selection === seen[1] && open === seen[2]; if (still && (time === seen[3] || doc.shakes === undefined)) return; seen = [doc, selection, open, time];
		if (!still) list = rows();
		const with_ = list.filter((r) => has(doc, ampOf(r))), none = list.length === 0;
		name.textContent = none ? "No part chosen" : list.length > 1 ? `${list.length} parts` : app.layerDefs(doc).find((d) => d.id === list[0])?.label ?? "";
		adding.hidden = !none && with_.length === list.length; adding.disabled = none; on.hidden = body.hidden = with_.length === 0; if (body.hidden) return;
		const recs = with_.map((r) => doc.shakes[r]), first = recs[0]; on.setAttribute("aria-checked", String(recs.every((s) => s.on))); loop.setAttribute("aria-checked", String(recs.every((s) => s.loop)));
		on.title = first.on ? "Switch the shake off" : "Switch the shake on"; loop.title = "The end of the work area runs into its beginning without a jump";
		for (const f of whole) f(doc, with_, time); seed.set(first.seed);
		const cap = mostAt(doc.comp.fps), fast = with_.some((r) => { const f = app.valueAt(doc, freqOf(r), time), s = doc.shakes[r]; return [...s.position, ...s.rotation].some(([a, k]) => a > 0 && f * k > cap + 1e-9); });
		hint.hidden = !fast; if (fast) hint.textContent = `${shown(doc.comp.fps)} frames a second show ${shown(cap)} shakes a second at most.`;
		arrow.classList.toggle("open", open); fold.setAttribute("aria-expanded", String(open)); axes.hidden = !open; if (open) for (const c of cells) c(doc, with_);
		ends.firstChild.disabled = !recs.some((s) => s.on);
	}
	for (const e of ["doc", "time", "selection"]) store.on(e, refresh);
	refresh(); return { rows };
}
