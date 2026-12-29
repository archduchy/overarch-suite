// The chosen colours of a project in pixel mode: a bar under the stage. Click one to draw with it; add, change or take one away (each is one step to undo).
import { app } from "./app.js";
import { fewer, hexOf, isPixel, PIXEL } from "../../shared/pixel.mjs";
import { withColour, withOtherColour, withoutColour } from "../../shared/flat.mjs";
import { dataOf } from "./flat-pixels.js";
import { onTool, setColor, tool } from "./flat-tools.js";

const make = (tag, cls = "", text = "") => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const bar = make("div", "flat-colors"), list = make("div", "swatches"), pen = make("input"); bar.hidden = true; list.setAttribute("role", "group"); list.setAttribute("aria-label", "The project's colours");
pen.type = "color"; pen.dataset["flat"] = "colour-pick"; pen.tabIndex = -1; pen.setAttribute("aria-label", "Colour");
const button = (action, title, run) => { const b = make("button", "btn"); b.append(make("span", "ico")); b.dataset["action"] = action; b.title = title; b.setAttribute("aria-label", title); b.addEventListener("click", () => { b.blur(); run(); }); return b; };
const say = (text) => app.timeline.notice(text, 5000);
/** Does it as one step; a sentence is shown instead. */
const change = (fn, label) => { const { store } = app, next = isPixel(store.doc) ? fn(store.doc) : store.doc; if (typeof next === "string") { say(next); return false; } store.apply(() => next, label); return true; };
let use = null; // what the colour that is picked next is for
const ask = (color, then) => { use = then; pen.value = color; pen.click(); };
pen.addEventListener("change", () => { const c = pen.value.toLowerCase(); pen.blur(); use?.(c); use = null; });
export const addColour = (c) => { if (change((d) => withColour(d, c), "add colour")) setColor(c); };
export const changeColour = (from, to) => { if (change((d) => withOtherColour(d, from, to), "change colour")) setColor(to); };
export function removeColour(c) { const { colors } = app.store.doc.stage, i = colors.indexOf(c); if (change((d) => withoutColour(d, c), "remove colour")) setColor(colors[i + 1] ?? colors[i - 1]); }
const buttons = [
	button("colour-add", "Add a colour", () => ask(tool().color, addColour)),
	button("colour-change", "Change this colour, also where it is drawn", () => { const from = tool().color; ask(from, (to) => changeColour(from, to)); }),
	button("colour-remove", "Remove this colour; what has it takes the nearest one that is left", () => removeColour(tool().color))];
bar.append(list, ...buttons, pen); document.querySelector("#viewport .vp-toolbar").after(bar);
for (const n of ["pointerdown", "mousedown", "click", "dblclick", "wheel"]) bar.addEventListener(n, (e) => e.stopPropagation(), { passive: true });
let shown = null;
/** Many colours scroll: the picked one is brought into sight. */
const seen = (b) => { const a = list.getBoundingClientRect(), r = b.getBoundingClientRect(); if (r.top < a.top + 5) list.scrollTop += r.top - a.top - 5; else if (r.bottom > a.bottom - 3) list.scrollTop += r.bottom - a.bottom + 5; };
function refresh() {
	const { doc } = app.store, on = isPixel(doc); bar.hidden = !on; if (!on) { shown = null; return; }
	const { colors } = doc.stage;
	if (shown !== colors) {
		shown = colors; list.replaceChildren(...colors.map((c) => { const b = make("button", "swatch"); b.dataset["colour"] = c; b.title = c; b.setAttribute("aria-label", c); b.style.background = c; b.addEventListener("click", () => { b.blur(); setColor(c); }); return b; }));
		buttons[0].disabled = colors.length >= PIXEL.colors; buttons[2].disabled = colors.length < 2;
	}
	const now = tool().color; for (const b of list.children) { const is = b.dataset["colour"] === now; if (b.classList.contains("on") !== is || !b.hasAttribute("aria-pressed")) { b.classList.toggle("on", is); b.setAttribute("aria-pressed", String(is)); if (is) seen(b); } }
}
app.store.on("doc", refresh); app.tabs.on("switch", refresh); onTool(refresh); refresh();
/** How much of the stage's bottom the bar takes, in screen points. */
export const barRoom = () => bar.hidden ? 0 : bar.offsetHeight + 6;

// --- the colours that pictures have ---
const MANY = 20000;
/** The colours of these pictures (those that are there), "#rrggbb", at most `most`: all of them, or as many as stand for the rest. { colors, all: whether it is every one }. */
export function coloursOf(assets, most = PIXEL.colors) {
	const seen = new Map();
	for (const id of new Set(assets)) {
		const p = dataOf(id); if (!p) continue; let last = -1, n = 0; const put = () => { if (n) seen.set(last, (seen.get(last) ?? 0) + n); n = 0; };
		for (let k = 0, end = 4 * p.w * p.h; k < end; k += 4) {
			if (p.data[k + 3] < PIXEL.clear) continue; let c = p.data[k] << 16 | p.data[k + 1] << 8 | p.data[k + 2]; if (seen.size > MANY && !seen.has(c)) c = c & 0xf0f0f0 | 0x080808;
			if (c !== last) { put(); last = c; } n++;
		}
		put();
	}
	const every = seen.size <= most, colors = (every ? [...seen.keys()] : fewer(seen, most)).map(hexOf); return { colors: [...new Set(colors)], all: every };
}
