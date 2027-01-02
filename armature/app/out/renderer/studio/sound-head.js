// The three sliders in the head of a track: Volume, Pitch and Speed (docs/180-edits.md, "The sliders in a track's head"). Volume is the track's own. Pitch and Speed belong to clips: they act on the chosen clips of the track,
// or on all of them when none of its clips is chosen. Equal clips get one value; of clips that differ each is moved by the same amount, so what lies between them stays. The sums are tried in plain node by tools/tests/sound-head-math.cjs.
import { app } from "./app.js";
import { LIMITS, SILENT } from "../../shared/sound.mjs";
import { dbShare, shareDb } from "./sound-draw.js";
import { el, fromPos, gesture, moveMenu, rangeOf, rounded, stillMenu, toPos } from "./sound-fx-panel.js";

// --- sums -----------------------------------------------------------------------------------------------------------------------------------------
const within = (v, a, b) => Math.min(b, Math.max(a, v)), short = (v, d = 2) => String(rounded(v, d) + 0);
/**
 * min, max: the ends of the slider; least, most: what can be typed. share, value: a value as a place on the slider, 0 to 1, and back. fine: what a drag rounds to, without and with Shift; key: one press of an arrow.
 * near: px around the resting value that catch the slider. drag: what one px on the number itself is.
 */
export const PARTS = {
	volume: { name: "Volume", slim: "Vol", unit: " dB", min: SILENT, max: 24, least: SILENT, most: 24, rest: 0, share: dbShare, value: shareDb, fine: [.1, .1], key: [.5, .1], near: 0, drag: .1, decimals: 1, text: (v) => v.toFixed(1), back: "0 dB" },
	pitch: { name: "Pitch", slim: "Pitch", unit: " st", min: -24, max: 24, least: LIMITS.pitch[0], most: LIMITS.pitch[1], rest: 0, share: (v) => toPos(v, -24, 24), value: (p) => fromPos(p, -24, 24), fine: [.5, .1], key: [1, .1], near: 4, drag: .05, decimals: 2, text: short, back: "0" },
	speed: { name: "Speed", slim: "Speed", unit: "×", min: .25, max: 4, least: LIMITS.speed[0], most: LIMITS.speed[1], rest: 1, share: (v) => toPos(v, .25, 4, true), value: (p) => fromPos(p, .25, 4, true), fine: [.05, .01], key: [.05, .01], near: 4, drag: .005, decimals: 2, text: short, back: "1×" }
};
const step = (v, by) => rounded(Math.round(v / by) * by, 6);
/** Where a clip's pitch moves to by its line and modulators. Kept by the clip itself, which is never changed in place. */
const moves = new WeakMap(), pitchMoves = (c) => { if (!c.lines.pitch && !c.mods.length) return null; let r = moves.get(c); if (!r) moves.set(c, r = rangeOf(c, "pitch")); return r.moved ? r : null; };
const kept = new WeakMap();
/** What the head of a row says, worked out once for each document and choice: for each part { ids, chosen, lo, hi, mid, differ, moved: [lo, hi] or null, why: "none" | "locked" | "pattern" when it can't be moved }. `row` is one of sound-draw.js' layoutOf. */
export function numbersOf(row, selection) {
	const had = kept.get(row); if (had && had.selection === selection) return had.parts; const t = row.track, parts = {}, there = t.lines.volume || t.mods.length ? rangeOf(t, "volume") : null;
	parts.volume = { ids: null, chosen: false, lo: t.volume, hi: t.volume, mid: t.volume, differ: false, moved: there?.moved ? [there.lo, there.hi] : null, why: null };
	if (t.kind !== "bus") {
		const some = selection.size ? row.clips.filter((c) => selection.has(c.id)) : [], chosen = some.length > 0, all = chosen ? some : row.clips;
		for (const key of ["pitch", "speed"]) {
			const list = key === "speed" ? all.filter((c) => c.file !== null) : all; let lo = Infinity, hi = -Infinity, a = Infinity, b = -Infinity; // a pattern has a tempo and no speed
			for (const c of list) { const v = c[key]; if (v < lo) lo = v; if (v > hi) hi = v; const m = key === "pitch" ? pitchMoves(c) : null; if (m) { if (m.lo < a) a = m.lo; if (m.hi > b) b = m.hi; } }
			if (!list.length) lo = hi = PARTS[key].rest;
			parts[key] = { ids: list.map((c) => c.id), chosen, lo, hi, mid: lo === hi ? lo : key === "speed" ? Math.sqrt(lo * hi) : (lo + hi) / 2, differ: lo !== hi, moved: a <= b ? [a, b] : null, why: !list.length ? all.length ? "pattern" : "none" : t.lock ? "locked" : null };
		}
	}
	kept.set(row, { selection, parts }); return parts;
}
/** One of the three as it was at the start (`n`, from numbersOf) brought to `v`. `exact`: typed or put back, so all get that very value; else `by` is what it is rounded to, and clips that differ keep what lies between them, also at the ends of what is allowed. */
export function bring(edits, doc, track, key, n, v, { exact = false, by = PARTS[key].fine[0] } = {}) {
	const p = PARTS[key], one = exact ? v : within(step(v, by), p.least, p.most); let r;
	if (key === "volume") r = edits.setTrack(doc, track, { volume: one });
	else if (exact || !n.differ) r = edits.setSpeed(doc, n.ids, { [key]: one }, { alone: true });
	else if (key === "pitch") r = edits.setSpeed(doc, n.ids, { pitch: within(step(v - n.mid, by), p.least - n.lo, p.most - n.hi) }, { alone: true, add: true });
	else r = edits.setSpeed(doc, n.ids, { speed: within(step(v / n.mid, by), p.least / n.lo, p.most / n.hi) }, { alone: true, add: "times" });
	return { doc: r.doc, note: r.note }; // without the ids: what is chosen stays as it is
}
/** The stretch of a slider that is filled, as places on it: from its resting value to the knob, the volume from its lowest end as in the mixer; while several differ from the lowest to the highest. */
export function filledOf(key, n) {
	const p = PARTS[key], at = (v) => within(p.share(v), 0, 1), to = at(n.mid); if (n.differ) return [at(n.lo), at(n.hi)]; if (key === "volume") return [-1, to]; const from = at(p.rest); return [Math.min(from, to), Math.max(from, to)];
}
/** The words for one of them: what the number says in a wide and in a narrow head, whose it is (`on`: the name of the track), and the tips: of the slider, and of the mark that is there while a line or a modulator moves it. */
export function wordsFor(key, n, on) {
	const p = PARTS[key], slim = n.differ ? "mixed" : key !== "volume" && Math.abs(n.mid) >= 10 ? short(n.mid, 1) : p.text(n.mid), all = n.differ ? "mixed" : p.text(n.mid), count = n.ids?.length ?? 0, said = n.differ ? `mixed, from ${p.text(n.lo)} to ${p.text(n.hi)}${p.unit}` : `${all}${p.unit}`;
	const moves = n.moved ? `A line or modulator moves the ${key}, from ${p.text(n.moved[0])} to ${p.text(n.moved[1])}${p.unit}` : "";
	if (n.why) return { all, slim, said, moves, whose: p.name, tip: { none: `${p.name}: this track has no clips yet`, pattern: "Speed: a pattern has a tempo of its own, in the Pattern panel", locked: `${p.name}: the track is locked, so its clips can't be changed` }[n.why] };
	const of = key === "volume" ? on : n.chosen ? count > 1 ? `the ${count} chosen clips` : "the chosen clip" : `${count > 1 ? "all clips" : "the clip"} on ${on}`, whose = `${p.name} of ${of}`;
	return { all, slim, said, moves, whose, tip: `${whose}${!n.differ && slim !== all ? ` (${all}${p.unit})` : ""}${n.differ ? `. They differ, from ${p.text(n.lo)} to ${p.text(n.hi)}${p.unit}: a drag moves each by the same amount, a typed number goes to all` : ""}. Double click for ${p.back}, hold Shift for fine steps, click the number to type${moves && `. ${moves}`}` }; // also here: in a narrow head the mark is only a dot
}

// --- the sliders ----------------------------------------------------------------------------------------------------------------------------------
/** Ctrl+click on a number puts it back. */
export const quickRest = (number, run) => { for (const t of ["pointerdown", "mousedown", "click"]) number.addEventListener(t, (e) => { if (!e.ctrlKey || e.button !== 0) return; e.preventDefault(); e.stopImmediatePropagation(); if (t === "pointerdown") run(); }, true); };
const KEYS = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5, Home: -Infinity, End: Infinity };

function part(hub, track, key) {
	const p = PARTS[key], box = el("div", "sv-part"), top = el("div", "sv-part-top"), name = el("span", "sv-part-name"), rail = el("span", "sv-rail"), slide = el("input"), mark = el("span", "sv-moves"), face = el("span", "sv-face"), wide = el("span", "sv-wide-only"), slim = el("span", "sv-slim-only");
	box.dataset.part = key; name.append(el("span", "sv-wide-only", p.name), el("span", "sv-slim-only", p.slim)); face.append(wide, slim); slide.type = "range"; slide.min = "0"; slide.max = "1000"; slide.step = "1"; mark.append(window.Suite.icon("trend")); let n = null, words = null, named = null;
	/** While it is dragged a label under it says whose it is: it can be that of many clips. */
	const label = el("div", "sv-whose"); label.setAttribute("aria-hidden", "true"); const tell = () => { label.textContent = `${words.whose}: ${words.said}`; }, whose = (on) => { if (!on) { label.remove(); return; } tell(); document.body.append(label); const r = box.getBoundingClientRect(); label.style.left = `${Math.max(4, Math.min(r.left, innerWidth - label.offsetWidth - 4))}px`; label.style.top = `${r.bottom + 6 + label.offsetHeight > innerHeight ? r.top - label.offsetHeight - 4 : r.bottom + 4}px`; };
	/** One movement: one step to undo, counted from what was there when it began. */
	const begin = () => { const g = gesture(hub, key === "volume" ? "track volume" : key), was = n; return { was, v: was.mid, alive: g.alive, back: g.cancel, to(v, o) { this.v = v; g.apply((d) => bring(hub.edits, d, track, key, was, v, o)); } }; };
	const rest = (m = begin()) => m.to(p.rest, { exact: true });
	// the number: dragged like the slider, typed for the whole range
	let held = null; const field = app.numberField({
		value: p.rest, step: p.drag, decimals: p.decimals, suffix: p.unit, min: p.least, max: p.most, rest: () => p.rest,
		onScrubStart: () => { held = begin(); whose(true); }, onScrubEnd: () => { held = null; whose(false); }, onScrubCancel: () => { held?.back(); whose(false); }, onChange: (v) => (held ?? begin()).to(v, { by: 10 ** -p.decimals }), onEditStart: () => { const m = begin(); return (v) => m.to(v, { exact: true }); }
	}), number = field.el;
	quickRest(number, () => rest());
	/** What it says, in our own short words; the field writes its own again after each use. While several differ the box to type in starts empty but for that word, in a narrow head with the name before it, as the box takes the name's place there; any number typed goes to all. */
	const say = () => { const i = number.querySelector("input"); if (!i) { if (number.firstChild !== face) number.replaceChildren(face); } else if (n.differ && i.defaultValue !== "") { i.defaultValue = i.value = ""; i.placeholder = name.getClientRects().length ? words.slim : `${p.slim} ${words.slim}`; } }; new MutationObserver(say).observe(number, { childList: true });
	// the slider
	const at = () => within(p.share(n.mid), 0, 1); let last = null;
	slide.addEventListener("mousedown", (e) => e.preventDefault()); // the browser's own drag knows no fine steps and no way back
	slide.addEventListener("pointerdown", (e) => {
		if (e.button !== 0 || slide.disabled) return; slide.focus({ preventScroll: true }); slide.setPointerCapture(e.pointerId); const thumb = parseFloat(getComputedStyle(slide).getPropertyValue("--thumb")), r = slide.getBoundingClientRect(), way = Math.max(1, r.width - thumb), m = begin(), here = (e.clientX - r.left - thumb / 2) / way; let pos = at(), x = e.clientX;
		const go = (fine) => { const u = within(pos, 0, 1); m.to(!fine && Math.abs(u - p.share(p.rest)) * way < p.near ? p.rest : p.value(u), { by: p.fine[fine ? 1 : 0] }); };
		const move = (o) => { const by = o.clientX - x; if (o.pointerId !== e.pointerId || by === 0) return; x = o.clientX; pos += by / way * (o.shiftKey ? .1 : 1); go(o.shiftKey); };
		const esc = (k) => { if (k.key !== "Escape") return; k.preventDefault(); k.stopImmediatePropagation(); m.back(); end(); };
		const end = () => { for (const [t, fn] of on) window.removeEventListener(t, fn, true); if (slide.hasPointerCapture(e.pointerId)) slide.releasePointerCapture(e.pointerId); slide.blur(); whose(false); }, up = (o) => { if (o.pointerId === e.pointerId) end(); }, on = [["pointermove", move], ["pointerup", up], ["pointercancel", up], ["blur", (o) => { if (o.target === window) end(); }], ["keydown", esc]];
		whose(true); for (const [t, fn] of on) window.addEventListener(t, fn, true); last = last && e.timeStamp - last.time < 600 && last.m.alive() ? { m: last.m, time: e.timeStamp } : { m, time: e.timeStamp };
		if (Math.abs(here - pos) * way > thumb / 2 + 1) { pos = here; go(e.shiftKey); }
	});
	slide.addEventListener("dblclick", () => { if (!slide.disabled) rest(last?.m.alive() ? last.m : undefined); last = null; }); // with what its first press did it is one step to undo
	let pressed = null; const letGo = () => { pressed = null; };
	slide.addEventListener("keydown", (e) => {
		const by = KEYS[e.key]; if (by === undefined || e.ctrlKey || e.altKey || e.metaKey) return; e.preventDefault(); e.stopPropagation(); pressed = pressed?.alive() ? pressed : begin(); const one = p.key[e.shiftKey ? 1 : 0];
		pressed.to(Number.isFinite(by) ? within(pressed.v + by * one, p.least, p.most) : by < 0 ? p.min : p.max, { by: rounded(Math.min(one, p.fine[1]), 6) });
	});
	slide.addEventListener("keyup", letGo); slide.addEventListener("blur", letGo);
	slide.addEventListener("input", () => begin().to(p.value(slide.value / 1000))); // what a screen reader sets
	// the number has a menu of its own; one that can't be changed leaves the click to the head
	box.addEventListener("contextmenu", (e) => {
		if (n.why || e.target.closest(".sv-part-top")) return; e.preventDefault(); e.stopPropagation(); const spot = { x: e.clientX, y: e.clientY };
		if (key === "speed") stillMenu(p.name, "No line or modulator can move the speed", spot, number); else moveMenu(hub, key === "volume" ? { track } : { clip: n.ids }, key, spot, { number });
	});
	top.append(name, number); rail.append(slide); box.append(top, rail, mark);
	return {
		el: box,
		set(next, of) {
			if (next !== n || of !== named) {
				n = next; named = of; words = wordsFor(key, n, of); if (label.isConnected) tell(); field.set(n.differ ? n.mid + 1e-9 : n.mid); // a hair beside the middle: the same number typed counts as another one, so it goes to all of them
				wide.replaceChildren(words.all, el("span", "sv-unit", n.differ ? "" : p.unit)); slim.textContent = words.slim; say(); box.title = words.tip; slide.value = String(Math.round(at() * 1000)); filledOf(key, n).forEach((v, i) => slide.style.setProperty(i ? "--to" : "--from", v.toFixed(4))); slide.setAttribute("aria-valuetext", words.said);
				const off = n.why !== null; box.classList.toggle("off", off); slide.disabled = number.inert = off; box.classList.toggle("moved", n.moved !== null); mark.title = words.moves && `${words.moves}. Right click for what moves it`; box.classList.toggle("mixed", n.differ);
			}
			if (slide.ariaLabel !== `${p.name}, ${of}`) { slide.ariaLabel = `${p.name}, ${of}`; number.ariaLabel = `${p.name} as a number, ${of}`; }
		}
	};
}
/** The row of sliders for the head of a track; a bus has only the first. `set(row, selection)` brings it up to date and does nothing while both are the same. */
export function createSliders(hub, track, bus) {
	const box = el("div", "sv-parts"), parts = Object.fromEntries((bus ? ["volume"] : Object.keys(PARTS)).map((key) => [key, part(hub, track, key)])); box.append(...Object.values(parts).map((x) => x.el)); let was = null;
	return { el: box, set(row, selection) { const now = numbersOf(row, selection); if (now === was) return; was = now; for (const key in parts) parts[key].set(now[key], row.track.name); } };
}
