// The windows of the Help menu: First Steps, the mouse and What's New, and the "New" beside the gear after an update.
import { NEWS } from "./news.js";
import { SOUND_HANDS, SOUND_KEYS, SOUND_NOTE } from "./sound-key-list.js";

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
/** A window that is only read. `find`: with a search box that `filter(text)` answers. */
function open(name, title, body, filter) {
	if (document.querySelector(`[data-dialog="${name}"]`)) return;
	const back = el("div", "modal"), box = el("div", `dialog help-dialog${filter ? " hk-dialog" : ""}`), buttons = el("div", "row buttons"), shut = el("button", "btn", "Close"), done = () => back.remove(); let first = shut;
	box.dataset.dialog = name; box.append(el("h2", "", title)); shut.type = "button"; shut.addEventListener("click", done);
	if (filter) { first = el("input", "txt hk-search"); first.type = "text"; first.placeholder = "Search"; first.setAttribute("aria-label", "Search"); first.spellcheck = false; first.dataset.help = "search"; first.addEventListener("input", () => filter(first.value.trim().toLowerCase())); box.append(first); }
	box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") done(); });
	buttons.append(shut); const inside = filter ? body : [el("div", "help-body")]; if (!filter) { inside[0].append(...body); inside[0].tabIndex = 0; } box.append(...inside, buttons); back.append(box); document.body.append(back); first.focus();
}

const STEPS = ["Click a body part in the view.", "Drag one of its rings to turn it.", "Click the ruler of the timeline at another time.", "Drag a ring again. Auto Key keeps every change as a key at the playhead.", "Press Space to play it, and again to stop.", "Export… in the File section makes a video, or brings it into Roblox Studio."];
export function first() {
	const list = el("ol", "help-steps"); list.append(...STEPS.map((s) => el("li", "", s)));
	open("first-steps", "First Steps", [list, el("div", "hint", "This is for an animation of the character. In a 2D project take the brush and draw; in a scene add a box, a light or a camera on the right.")]);
}

const SOUND = [...SOUND_HANDS, ...SOUND_KEYS.map((k) => ({ input: k.keys.join(", "), does: k.does }))].map(({ input, does }) => ({ area: "Sound", input, does }));
/** The keys of the Sound view at the end of Edit > Keyboard Shortcuts…, which the bundle makes: only to read, as they are fixed. `filter(text)` as in its own rows. */
export function soundPart() {
	const head = el("div", "hk-head", "Sound"), note = el("div", "hk-note", SOUND_NOTE), rows = SOUND_KEYS.map((k) => {
		const n = el("div", "hk-row hk-fixed"), keys = k.keys.join(", "); n.dataset.soundKeys = keys; n.append(el("span", "hk-label", k.does), el("span", "hk-keys", keys)); return { n, text: `sound ${k.does} ${keys}`.toLowerCase() };
	});
	return { nodes: [head, note, ...rows.map((r) => r.n)], filter(q) { let any = false; for (const r of rows) any = !(r.n.hidden = !r.text.includes(q)) || any; head.hidden = note.hidden = !any; } };
}
/** Everything the mouse does, by the part of the window it does it in, and the Sound view's own keys. `own`: the bundle's lines, { area, input, does }. */
export function mouse(own) {
	const lines = [...own, ...SOUND];
	const list = el("div", "hk-list"), parts = [...new Set(lines.map((l) => l.area))].map((area) => {
		const head = el("div", "hk-head", area), rows = lines.filter((l) => l.area === area).map((l) => { const n = el("div", "help-row"); n.dataset.help = area; n.append(el("span", "help-input", l.input), el("span", "help-does", l.does)); return { n, text: `${area} ${l.input} ${l.does}`.toLowerCase() }; });
		list.append(head, ...rows.map((r) => r.n)); return { head, rows };
	}), none = el("div", "hk-none", "Nothing found"); none.hidden = true; list.append(none);
	open("mouse", "Mouse", [list], (q) => { let some = false; for (const { head, rows } of parts) { let any = false; for (const r of rows) any = !(r.n.hidden = !r.text.includes(q)) || any; head.hidden = !any; some ||= any; } none.hidden = some; list.scrollTop = 0; });
}

// ---- What's New
const SEEN = "r6anim.newsSeen", newest = () => NEWS.find((v) => v.lines.length)?.version;
const read = () => { try { return localStorage.getItem(SEEN); } catch (x) { console.warn("which news were seen can't be read:", x.message); return null; } };
const seen = () => { mark?.remove(); mark = null; try { localStorage.setItem(SEEN, newest()); } catch (x) { console.warn("that the news were seen can't be kept:", x.message); } };
let mark = null;
export function news() {
	seen(); open("whats-new", "What's New", NEWS.filter((v) => v.lines.length).flatMap((v) => { const list = el("ul", "help-news"); list.append(...v.lines.map((l) => el("li", "", l))); return [el("h3", "", `Version ${v.version}`), list]; }));
}
/** "New" beside the gear until the news of this version were opened once. A first start has nothing to compare with: no mark then. */
export function createNews(host, firstStart) {
	const was = read(); if (!newest() || was === newest()) return; if (was === null && firstStart) { seen(); return; }
	mark = el("button", "badge new-mark", "New"); mark.type = "button"; mark.dataset.k = "info"; mark.title = "See what is new in this version"; mark.addEventListener("click", () => { mark?.blur(); news(); }); host.prepend(mark);
}
