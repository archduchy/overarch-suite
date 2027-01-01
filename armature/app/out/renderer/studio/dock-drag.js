// Dragging panels by their tab, their heading or the small grip above them, and the lines between them. Escape puts everything back, as in every other drag of the app.
import * as L from "../../shared/layout.mjs";
import { waiting } from "./turns.js";
const FAR = 5, el = (cls) => { const n = document.createElement("div"); n.className = cls; return n; };

/** One drag with the mouse: `begun` once it went far enough, `moved` at most once per picture, `ended(true)` when it was let go. */
function follow(e, source, { begun, moved, ended, click, cursor }) {
	const x0 = e.clientX, y0 = e.clientY; let on = false, frame = 0, last = { x: x0, y: y0 };
	/** Once per picture: in its own turn, or already when the 3D view asks (turns.js). */
	const due = () => { if (!frame) return; cancelAnimationFrame(frame); frame = 0; if (on) moved(last.x, last.y, last.x - x0, last.y - y0); }; waiting.add(due);
	const move = (v) => {
		if (v.pointerId !== e.pointerId) return; last = { x: v.clientX, y: v.clientY };
		if (!on) { if (Math.hypot(last.x - x0, last.y - y0) < FAR) return; if (begun() === false) { over(false, true); return; } on = true; source.setPointerCapture(e.pointerId); document.documentElement.classList.add("dock-dragging", cursor); }
		v.preventDefault(); frame ||= requestAnimationFrame(due);
	};
	const over = (good, quiet = false) => {
		for (const [t, f] of list) window.removeEventListener(t, f, true); cancelAnimationFrame(frame); frame = 0; waiting.delete(due); if (quiet) return; if (!on) { if (good) click?.(); return; }
		on = false; document.documentElement.classList.remove("dock-dragging", cursor); if (source.hasPointerCapture?.(e.pointerId)) source.releasePointerCapture(e.pointerId);
		// the click that follows letting go is not one: a heading would fold
		const stop = (c) => { c.stopPropagation(); c.preventDefault(); }; window.addEventListener("click", stop, { capture: true, once: true }); setTimeout(() => window.removeEventListener("click", stop, true), 0);
		if (good) moved(last.x, last.y, last.x - x0, last.y - y0); ended(good);
	};
	const list = [["pointermove", move], ["pointerup", (v) => { if (v.pointerId === e.pointerId) { last = { x: v.clientX, y: v.clientY }; over(true); } }], ["pointercancel", () => over(false)], ["blur", (v) => { if (v.target === window) over(false); }],
		["keydown", (k) => { if (!on) return; k.stopImmediatePropagation(); k.preventDefault(); if (k.key === "Escape") over(false); }]];
	for (const [t, f] of list) window.addEventListener(t, f, true);
}

/** Panels taken by something: they follow the mouse, and what lights up is where they would go. */
export function grab(dock, e, ids, { source, click } = {}) {
	let drop, sign, to = null;
	follow(e, source ?? e.target, {
		click, cursor: "dock-grab",
		begun: () => { if (!ids.length || dock.maximized()) return false; drop = el("dock-drop"); drop.hidden = true; sign = el("dock-sign"); sign.textContent = ids.map(dock.nameOf).join(", "); dock.root.append(drop); document.body.append(sign); },
		moved(cx, cy) {
			const b = dock.root.getBoundingClientRect(), layout = dock.now(); sign.style.transform = `translate(${Math.min(cx + 14, innerWidth - sign.offsetWidth - 4)}px,${Math.min(cy + 16, innerHeight - sign.offsetHeight - 4)}px)`;
			to = L.target(layout, dock.box(), dock.known(), ids, cx - b.left, cy - b.top, {
				tabAt: (g, x) => { const s = dock.stripOf(g), tabs = s ? [...s.children].filter((t) => g.tabs.includes(t.dataset.tab)).map((t) => t.getBoundingClientRect()) : [], i = tabs.findIndex((r) => x + b.left < r.left + r.width / 2), at = i < 0 ? tabs.length : i, r = tabs[at] ?? tabs.at(-1); return { at, x: r ? (i < 0 ? r.right : r.left) - b.left : undefined }; },
				before: (_x, y) => { const all = dock.sections().filter((s) => s.el.parentElement?.id === "side" && s.el.offsetHeight && !ids.includes(s.id)), i = all.sort((p, q) => p.el.offsetTop - q.el.offsetTop).findIndex((s) => { const r = s.el.getBoundingClientRect(); return y + b.top < r.top + r.height / 2; }), s = all[i]; return s ? { id: s.id, y: s.el.getBoundingClientRect().top - b.top } : { id: null, ...all.length ? { y: all.at(-1).el.getBoundingClientRect().bottom - b.top } : {} }; }
			});
			sign.classList.toggle("no", !to); drop.hidden = !to; if (!to) return; const r = to.mark ?? to.rect; drop.classList.toggle("line", !!to.mark); Object.assign(drop.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
		},
		ended(good) { drop.remove(); sign.remove(); if (good && to) dock.moveTo(ids, to.to); }
	});
}

/** The line between two panels: the neighbours follow while it moves. */
export function grabLine(dock, e, n, line) {
	let from, parts, layout;
	follow(e, n, {
		cursor: line.dir === "row" ? "dock-ew" : "dock-ns",
		begun: () => { if (dock.maximized()) return false; from = dock.now(); parts = L.lineParts(from, dock.box(), dock.known(), line); n.classList.add("on"); },
		moved(_x, _y, dx, dy) { layout = L.withPixels(from, line.path, parts.at, L.pushed(parts.px, parts.mins, parts.k, line.dir === "row" ? dx : dy)); dock.live(layout); },
		ended(good) { n.classList.remove("on"); dock.live(null); if (good && layout) dock.apply(layout); }
	});
}
