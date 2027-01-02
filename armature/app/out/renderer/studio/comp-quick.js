// The composition's length and frame rate, by the clock in the timeline: shown there, changed there with a click, and the end dragged in the ruler. The same fields
// stand in Composition Settings (Ctrl+K). What happens to the keys is worked out in shared/retime.mjs (framesKept) and in the bundle (setComp, pastEnd).
import { app } from "./app.js";
import { dialog } from "./flat-edit.js";
import { framesKept } from "../../shared/retime.mjs";
import { soundOf, tooEarly } from "../../shared/sound.mjs";
const RATES = [12, 24, 25, 30, 60], LONGEST = 3600, FASTEST = 1000, el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const short = (n) => String(Number(n.toFixed(2))), exact = (n) => String(Number(n.toFixed(6))), lastOf = (length, fps) => Math.round(app.snapLength(length, fps) * fps);

/** What the bar says under the time: the length and the rate. And beside the frames the seconds at the playhead, unless the time is shown as timecode, which has them, or the file is so long that both don't fit. */
export function show(button, doc, time) {
	const { length, fps } = doc.comp, says = `${short(length)} s · ${short(fps)} fps`, secs = button.previousElementSibling, fits = lastOf(length, fps) < 1e5 && length < 1000 && !secs.previousElementSibling.textContent.includes(":"), now = fits ? `${time.toFixed(2)} s` : "";
	if (secs.textContent !== now) secs.textContent = now; if (button.textContent === says) return;
	button.textContent = says; button.title = `Length ${exact(length)} s (frames 0 to ${lastOf(length, fps)}), ${exact(fps)} frames a second. Click to change them.`;
}

/** What the ruler says under the pointer: the frame and the seconds, and by an end of the work area what that is. */
export function rulerTip(doc, time, end) {
	const { length, fps } = doc.comp, t = Math.min(length, Math.max(0, time));
	return `Frame ${Math.round(t * fps)}, ${short(t)} s${end ? "\nAn end of the work area, the part that plays and is exported. Drag it to change it" : ""}`;
}

/**
 * The fields in a window: common frame rates to pick, the last frame beside the seconds, and what the keys do when the frame rate is another one. `length` and `fps` are inputs that are there already.
 * What was typed last counts: seconds or frames. When neither was typed, the length stays in seconds, or in frames when the keys keep their frame.
 */
export function fields({ doc, length, fps, changed }) {
	const was = doc.comp, frames = el("input", "txt comp-last"), rates = el("span", "seg comp-rates"), keep = el("select", "view-select"), heard = el("div", "hint comp-sounds"); let typed = null; heard.hidden = true;
	frames.type = "text"; frames.spellcheck = false; frames.dataset.comp = "last"; frames.setAttribute("aria-label", "Last frame"); frames.title = "The length as a frame number: the composition runs from frame 0 to this one"; frames.value = String(lastOf(was.length, was.fps));
	keep.dataset.comp = "keep"; keep.setAttribute("aria-label", "When the frame rate changes"); for (const [v, text] of [["time", "Keys Keep Their Time"], ["frames", "Keys Keep Their Frame Number"]]) { const o = el("option", "", text); o.value = v; keep.append(o); }
	// the field has the keys after a pick, so Enter means OK there as everywhere
	for (const n of RATES) { const b = el("button", "", String(n)); b.type = "button"; b.dataset.rate = String(n); b.title = `${n} frames a second`; b.addEventListener("click", () => { fps.value = String(n); fps.dispatchEvent(new Event("input", { bubbles: true })); fps.focus(); }); rates.append(b); }
	const rate = () => { const f = Number(fps.value.trim()); return Number.isFinite(f) && f > 0 && f <= FASTEST ? f : null; }, other = () => rate() !== null && rate() !== was.fps;
	/** What sounds do then: one sentence, only when there are any. */
	const hears = (f) => {
		heard.hidden = !(keep.value === "frames" && other() && soundOf(doc).clips.length); if (heard.hidden) return; const early = tooEarly(doc, f);
		heard.textContent = `Sounds keep their own length and speed, and each stays with its hit on its frame${early ? `; ${early === 1 ? "one would begin before the start, so it begins there and hits later" : `${early} would begin before the start, so they begin there and hit later`}` : ""}.`;
	};
	const follow = () => {
		const f = rate(); for (const b of rates.children) b.classList.toggle("on", Number(b.dataset.rate) === f); keep.disabled = !other(); hears(f); if (f === null) return;
		const n = typed === "frames" ? Number(frames.value.trim()) : typed === null && keep.value === "frames" && other() ? lastOf(was.length, was.fps) : null;
		if (n !== null) { const ok = Number.isInteger(n) && n >= 1 && n / f <= LONGEST; frames.classList.toggle("bad", !ok); if (typed === null) frames.value = String(n); length.value = ok ? exact(n / f) : ""; return; }
		if (typed === null) length.value = String(was.length); const l = Number(length.value.trim()); frames.classList.remove("bad"); frames.value = Number.isFinite(l) && l > 0 && l <= LONGEST ? String(lastOf(l, f)) : "";
	};
	const on = (n, what) => n.addEventListener("input", () => { if (what) typed = what; follow(); changed?.(); }); on(length, "seconds"); on(frames, "frames"); on(fps); keep.addEventListener("change", () => { follow(); changed?.(); }); follow();
	return { frames, rates, keep, heard, kept: (now, to) => keep.value === "frames" && to !== now.comp.fps ? framesKept(now, to).doc : now };
}
/** Composition Settings gets them as well. */
export function more({ doc, length, fps, changed }) {
	const f = fields({ doc, length, fps, changed }), row = (label, after, ...inside) => { const r = el("div", "row"); r.append(el("label", "lbl", label), ...inside); after.after(r); return r; };
	row("Last Frame", length.closest(".row"), f.frames); const at = fps.closest(".row"); at.classList.add("comp-rate"); fps.after(f.rates); row("New Rate", at, f.keep).after(f.heard); return f;
}

const asked = () => document.querySelector("[data-dialog=comp-quick],[data-dialog=comp]") !== null;
/** Other settings for the composition in one step. Nothing past the new end goes without asking; false: left as it was. */
async function put(store, kept, c, label) {
	const now = store.doc, end = app.snapLength(c.length, c.fps), past = app.pastEnd(kept, end), many = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
	if (past.keys.length + past.markers.length) {
		const pick = await app.showMessage(`Delete ${many(past.keys.length, "key")} and ${many(past.markers.length, "marker")}?`, "They lie past the new end of the composition.", ["Delete", "Cancel"]); if (pick !== "Delete" || store.doc !== now) return false;
	}
	const time = c.fps === now.comp.fps || kept === now ? store.time : store.time * now.comp.fps / c.fps; store.apply(() => app.setComp(app.dropPastEnd(kept, end), { name: now.meta.name, loop: now.comp.loop, length: end, fps: c.fps }), label); store.setTime(time); return true;
}
/** A click on what the bar says: the small window beside it. */
export async function open(button, store) {
	if (asked()) return; const { doc } = store, d = dialog("comp-quick", "Length and Frame Rate"), length = d.field("length", String(doc.comp.length), "Length in seconds"), fps = d.field("fps", String(doc.comp.fps), "Frames a second"), says = el("div", "hint"), f = fields({ doc, length, fps });
	d.row("Length", length, el("span", "hint", "s")); d.row("Last Frame", f.frames); d.row("Frame Rate", fps, f.rates).classList.add("comp-rate"); d.row("New Rate", f.keep); d.box.append(f.heard, says);
	const back = d.box.parentElement; back.classList.add("quick"); back.addEventListener("mousedown", (e) => { if (e.target === back) d.box.querySelector('[data-flat="cancel"]').click(); });
	const place = () => { const r = (button.closest(".tl-clock") ?? button).getBoundingClientRect(), h = d.box.offsetHeight, w = d.box.offsetWidth; d.box.style.left = `${Math.max(8, Math.min(r.left - 8, innerWidth - w - 8))}px`; d.box.style.top = `${Math.max(8, r.top - h - 8 >= 8 ? r.top - h - 8 : Math.min(r.bottom + 8, innerHeight - h - 8))}px`; }, answer = d.ask(length, () => {
		const l = Number(length.value.trim()), r = Number(fps.value.trim()), okL = Number.isFinite(l) && l > 0 && l <= LONGEST, okF = Number.isFinite(r) && r > 0 && r <= FASTEST && (!okL || app.snapLength(l, r) <= LONGEST + 1);
		length.classList.toggle("bad", !okL); fps.classList.toggle("bad", !okF); says.textContent = !okL ? `The length is over 0 and at most ${LONGEST} seconds.` : !okF ? `The frame rate is over 0 and at most ${FASTEST}.` : r !== doc.comp.fps ? f.keep.value === "frames" ? doc.layers?.some((x) => x.kind === "precomp") ? "Every frame looks as before, only the animations in the scene keep their own speed." : "Every frame looks as before, and all plays faster or slower." : "All plays as before, at the same moments." : ""; return okL && okF ? { length: l, fps: r } : null;
	}); place(); const grown = new ResizeObserver(place); grown.observe(d.box); addEventListener("resize", place);
	const c = await answer; removeEventListener("resize", place); grown.disconnect(); if (!c || store.doc !== doc || app.snapLength(c.length, c.fps) === doc.comp.length && c.fps === doc.comp.fps) return;
	await put(store, f.kept(doc, c.fps), c, "length and frame rate");
}

// --- the end of the composition, dragged in the ruler ---
/** Whether a place in the ruler is the handle of the end: at it or just behind it. The head of the playhead (6 to each side) comes first: when it stands there, the handle begins behind it. */
export const near = (x, end, head) => { const from = Math.abs(head - end) <= 7 ? head + 7 : end - 1; return x >= from && x <= Math.max(end, from) + 7; };
/**
 * The end follows the mouse from frame to frame; the document changes once, when it is let go. At the right edge of the timeline it goes on by itself, the faster the farther out, so a composition can also get
 * longer than what is seen. `g`: { canvas, timeX, xTime, x(event) }.
 */
export function grab(e, store, g) {
	const { doc } = store, { fps, length } = doc.comp, x0 = g.x(e); if (!near(x0, g.timeX(length), g.timeX(store.time))) return false;
	app.stopPlaying(); const host = g.canvas.parentElement, line = el("div", "comp-end"), says = el("span"), off = x0 - g.timeX(length), seen = g.xTime(g.canvas.clientWidth) - g.xTime(0); line.append(says); let end = length, on = false, x = x0, extra = 0, frame = 0, last = 0;
	const draw = () => { const right = g.canvas.offsetLeft + g.canvas.clientWidth - 1, at = Math.min(right, g.canvas.offsetLeft + g.timeX(end)); line.style.left = `${at}px`; line.classList.toggle("flip", at > right - 150); says.textContent = `${short(end)} s · frame ${Math.round(end * fps)}`; };
	const step = (now) => {
		const edge = g.canvas.clientWidth - 6, over = x - edge, dt = Math.min(.1, (now - last) / 1000); last = now; extra = over > 0 ? extra + dt * seen * Math.min(2, .25 + over / 60) : 0;
		end = app.snapLength(Math.min(LONGEST, Math.max(0, g.xTime(Math.min(x, edge) - off) + extra)), fps); draw(); frame = requestAnimationFrame(step);
	};
	const stop = (good) => {
		for (const [t, f] of list) removeEventListener(t, f, true); cancelAnimationFrame(frame); line.remove(); if (!good || store.doc !== doc) return;
		if (!on) store.setTime(length); else if (end !== length) void put(store, doc, { length: end, fps }, "composition length");
	};
	const list = [["pointermove", (m) => { if (!on && Math.abs(g.x(m) - x0) < 3) return; x = g.x(m); if (!on) { on = true; host.append(line); last = performance.now(); frame = requestAnimationFrame(step); } }], ["pointerup", (m) => { if (on) { x = g.x(m); if (x <= g.canvas.clientWidth - 6) end = app.snapLength(Math.max(0, g.xTime(x - off)), fps); } stop(true); }],
		["pointercancel", () => stop(false)], ["blur", (b) => { if (b.target === window) stop(false); }], ["keydown", (k) => { if (!on) return; k.stopImmediatePropagation(); k.preventDefault(); if (k.key === "Escape") stop(false); }]];
	for (const [t, f] of list) addEventListener(t, f, true); return true;
}
