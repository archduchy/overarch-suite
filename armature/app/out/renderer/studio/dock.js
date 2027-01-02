// The panels of the window and how they are laid out. What a layout is and every rule of moving, closing and sizing is in shared/layout.mjs; this file draws it.
// The start look is left to the css grid (look/app.css, "#app"), number for number as before: only the thin places to grab lie over it. In any other layout #app has the class "laid"
// and every panel gets its place in pixels. The big panels never move in the page, so scrolling, typing, the 3D view and playing go on; only parts that leave their
// panel (the graph, the layer list, a section of the right column) go to a place of their own, with moveBefore, which keeps them alive too.
import { app } from "./app.js";
import * as L from "../../shared/layout.mjs";
import { headOf, revealIn, setDock, showFolds } from "./fold.js";
import { grab, grabLine } from "./dock-drag.js";
import { panelsPlaced } from "./turns.js";
import { answer, manage, rows, saveAs } from "./workspaces.js";

const root = document.getElementById("app"), el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
/** id -> { name, el, inside, min, home, open, shown, host }. name and min can be functions. */
const panels = new Map(), told = new Map(), said = (x) => typeof x === "function" ? x() : x;
let kept = { v: 1, own: [], screens: {}, last: null }, key = "", active = "view", maxed = null, live = null, started = false, solved = { groups: [], lines: [] }, sight = new Map(), pointer = null, laid = false, spot = "";

const notice = (text, ...more) => app.timeline.notice(text, 7000, ...more);
/** The panels as shared/layout.mjs wants them. */
const known = () => new Map([...panels].map(([id, p]) => [id, { name: said(p.name), inside: p.inside, min: said(p.min), home: p.home, open: p.open }]));
const boxNow = () => ({ x: 6, y: 4, w: Math.max(0, root.clientWidth - 12), h: Math.max(0, root.clientHeight - 10) });

// ---- what is remembered
const entry = () => kept.screens[key];
const saved = (name = entry().active) => L.settle(L.savedOf(kept, name, innerWidth, innerHeight), known());
const current = () => { const e = entry(); return e.changed[e.active] ? L.settle(e.changed[e.active], known()) : saved(); };
function keep() { kept.last = key; return window.layouts.keep(structuredClone(kept)).catch((e) => notice(`The layout could not be saved: ${e.message}`)); }
/** The entry of the screen the window is on. A new screen starts with what the last one had. */
function useScreen() {
	const now = `${window.screen.width}x${window.screen.height}`; if (now === key) return false; const was = L.screenOf(kept, now), first = !Object.hasOwn(kept.screens, now);
	key = now; if (first) kept.screens[now] = structuredClone(was);
	// a layout without one panel that this version knows, or a workspace that is gone: Standard, never an empty window
	const e = entry(); if (!L.isReady(e.active) && !kept.own.some((o) => o.name === e.active)) e.active = "Standard";
	if (!L.usable(current(), known())) delete e.changed[e.active]; if (!L.usable(current(), known())) e.active = "Standard"; if (!L.usable(current(), known())) delete e.changed.Standard;
	return true;
}
const text = (x) => JSON.stringify(x);
/** Another layout from now on. The same as the workspace was saved: then nothing counts as changed. */
function apply(next) {
	// nothing that couldn't be saved: it would stop every later save too
	try { L.readLayout(next); } catch (e) { if (!(e instanceof L.NotALayout)) throw e; notice(`The panels can't be put like that: ${e.message}.`); return false; }
	if (text(next) === text(current())) { place(); return; } const e = entry();
	if (L.alike(next, saved())) delete e.changed[e.active]; else e.changed[e.active] = next;
	place(); void keep();
}

// ---- drawing it
const styled = new WeakMap(), round = (r) => { const x = Math.round(r.x), y = Math.round(r.y); return { x, y, w: Math.round(r.x + r.w) - x, h: Math.round(r.y + r.h) - y }; };
/** Its place in pixels; null: out of sight; undefined: the css grid's. Written only when it is another one. */
function put(n, r) {
	const now = r === null ? "none" : r ? `${r.x},${r.y},${r.w},${r.h}` : ""; if (styled.get(n) === now) return; styled.set(n, now);
	// a field that is typed in is left first, so its value counts as when one clicks elsewhere
	if (r === null && n.contains(document.activeElement)) document.activeElement.blur();
	Object.assign(n.style, r ? { display: "", left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` } : { display: r === null ? "none" : "", left: "", top: "", width: "", height: "" });
}
let later = [];
/** Into another place of the page with what is typed, scrolled and played in it. */
function moveInto(host, n, before = null) {
	const on = n.contains(document.activeElement) ? document.activeElement : null; for (const x of [n, ...n.querySelectorAll("*")]) if (x.scrollTop || x.scrollLeft) later.push([x, x.scrollTop, x.scrollLeft]);
	if (n.isConnected) host.moveBefore(n, before); else host.insertBefore(n, before);
	if (on && document.activeElement !== on) on.focus({ preventScroll: true });
}
/** The element that stands for a panel in #app: its own, or the place made for a part that has left its panel. */
function hostOf(id) {
	const p = panels.get(id); if (!p.inside) return p.el; if (p.host) return p.host;
	const n = p.host = el("div", `dock-host ${p.inside === "side" ? "side-host" : "bottom-host"}`); n.dataset.dockPanel = id; n.style.display = "none"; root.append(n);
	if (p.inside === "side") { n.append(el("div", "dock-empty", "Nothing here for what is selected.")); new ResizeObserver(() => n.classList.toggle("empty", n.contains(p.el) && p.el.offsetHeight === 0)).observe(p.el); }
	return n;
}
const sections = () => [...panels].filter(([, p]) => p.inside === "side").map(([id]) => id);
/** Parts that stand by themselves go to their places, the others back into their panel. */
function sort(l) {
	const side = panels.get("side").el, list = sections(), home = L.inOrder(l, list).filter((id) => !L.isApart(l, id)), off = (id) => Object.hasOwn(l.closed, id); let moved = false;
	for (const id of list) { const p = panels.get(id); if (L.isApart(l, id) && p.el.parentElement !== hostOf(id)) { moveInto(hostOf(id), p.el); moved = true; } p.el.classList.toggle("dock-off", off(id)); }
	const now = [...side.children].filter((n) => list.some((id) => panels.get(id).el === n)), want = home.map((id) => panels.get(id).el);
	if (now.length !== want.length || now.some((n, i) => n !== want[i])) { const rest = [...side.children].filter((n) => !want.includes(n)); let at = rest[0] ?? null; for (const n of [...want].reverse()) { if (n.nextElementSibling !== at || n.parentElement !== side) moveInto(side, n, at); at = n; } moved = true; }
	const top = home.find((id) => !off(id)); for (const id of list) panels.get(id).el.classList.toggle("dock-top", id === top && id !== list[0]);
	const layers = panels.get("layers"), tl = document.querySelector("#bottom>.tl"); if (L.isApart(l, "layers")) { if (layers.el.parentElement !== hostOf("layers")) moveInto(hostOf("layers"), layers.el); } else if (layers.el.parentElement !== tl) moveInto(tl, layers.el, tl.firstElementChild);
	layers.el.classList.toggle("dock-off", off("layers"));
	if (moved) showFolds();
}
/** The graph's canvas wants its place before it draws there: so after the places are given. */
function sortGraph(l) {
	const p = panels.get("graph"), apart = L.isApart(l, "graph"), home = document.querySelector("#bottom .tl-right"), there = p.el.parentElement !== home; if (apart === there) return;
	if (apart) { moveInto(hostOf("graph"), p.el); app.timeline.setGraphApart(true); } else { app.timeline.setGraphApart(false); moveInto(home, p.el); }
}
/** Lets go of the css grid only when there is something to lay out. */
const isStart = (l, groups) => !live && !maxed && entry().active === "Standard" && !entry().changed.Standard && !l.tabs && groups.length === 3 && groups.every((g) => g.tabs.length === 1);

const frames = [], lines = [], grips = [];
const nth = (list, i, make) => list[i] ??= make();
function place() {
	if (!started) return; panelsPlaced(); const l = live ?? current(), P = known(); if (maxed && !L.pathOf(l.tree, maxed)) maxed = null;
	const shown = maxed ? { ...l, tree: L.nodeAt(l.tree, L.pathOf(l.tree, maxed)) } : l; solved = L.solve(shown, boxNow(), P);
	const start = isStart(l, solved.groups), was = sight, before = spot; sight = new Map(); laid = !start; root.classList.toggle("laid", laid); sort(l);
	for (const g of solved.groups) { const r = round(g.rect), strip = g.strip ? L.STRIP : 0; sight.set(g.on, { x: r.x, y: r.y + strip, w: r.w, h: Math.max(0, r.h - strip), strip: g.strip }); }
	for (const [id, p] of panels) {
		if (p.inside && !p.host && !sight.has(id)) continue; const n = hostOf(id), r = sight.get(id); put(n, r ? start ? undefined : r : null); n.classList.toggle("dock-tabbed", !!r?.strip); n.classList.toggle("narrow", !!r && !start && r.w < 280); n.classList.toggle("slim", !!r && !start && r.w < 360);
	}
	sortGraph(l);
	solved.groups.forEach((g, i) => { const f = nth(frames, i, makeFrame); put(f, g.strip ? round(g.rect) : null); if (g.strip) strip(f, g); });
	solved.groups.forEach((g, i) => { const n = nth(grips, i, makeGrip), r = round(g.rect); n.dockGroup = g; put(n, g.strip || maxed || solved.groups.length < 2 ? null : { x: Math.round(r.x + r.w / 2) - 32, y: Math.max(0, r.y - 6), w: 64, h: 8 }); });
	solved.lines.forEach((x, i) => { const n = nth(lines, i, makeLine); n.dockLine = x; n.classList.toggle("across", x.dir === "row"); put(n, round(x.rect)); n.setAttribute("aria-orientation", x.dir === "row" ? "vertical" : "horizontal"); });
	for (const [list, n] of [[frames, solved.groups.length], [grips, solved.groups.length], [lines, solved.lines.length]]) for (const x of list.slice(n)) put(x, null);
	for (const [n, top, left] of later.splice(0)) { n.scrollTop = top; n.scrollLeft = left; }
	// the in-between slider lies at the foot of the right column, or of the 3D view when that isn't there
	const foot = sight.get("side") ?? sight.get("view") ?? [...sight.values()][0]; if (foot && laid) { const w = Math.min(320, foot.w - 16); root.style.setProperty("--foot", `auto auto ${root.clientHeight - foot.y - foot.h + 8}px ${foot.x + foot.w - w - 8}px`); root.style.setProperty("--foot-w", `${w}px`); }
	// the Effects List lies over the right column (or that section, or the edge of the view), never over more than it needs, and never too small to use
	const over = sight.get("side") ?? sight.get("effects") ?? foot; if (over && laid) { const W = root.clientWidth, H = root.clientHeight, w = Math.min(W - 12, Math.max(260, Math.min(380, over.w))), hh = Math.min(H - 12, Math.max(320, over.h)), x = Math.max(6, over.x + over.w - w), y = Math.max(6, Math.min(over.y, H - 6 - hh)); root.style.setProperty("--list", `${y}px auto auto ${x}px`); root.style.setProperty("--list-w", `${w}px`); root.style.setProperty("--list-h", `${hh}px`); }
	for (const [id, p] of panels) { const on = shows(id); if (p.shown && told.get(id) !== on) { told.set(id, on); p.shown(on); } }
	spot = laid ? text([...sight]) : ""; if (spot !== before) window.dispatchEvent(new Event("laid"));
	if (![...was.keys()].every((id) => sight.has(id)) || !sight.has(active)) mark();
}

// ---- tabs
function makeFrame() {
	const f = el("div", "dock-frame"), s = el("div", "dock-strip"); s.setAttribute("role", "tablist"); s.setAttribute("aria-label", "Panels"); f.append(s); f.style.display = "none"; root.prepend(f);
	s.addEventListener("wheel", (e) => { e.preventDefault(); e.stopPropagation(); s.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; }, { passive: false }); s.addEventListener("scroll", () => ends(s));
	let last = null;
	s.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return; e.preventDefault(); const g = f.dockGroup, t = e.target.closest("[data-tab]"), id = t?.dataset.tab;
		if (e.target.closest(".dock-x")) { grab(null, e, [], { click: () => close(id) }); return; }
		grab(dock, e, id ? [id] : g.tabs, { source: s, click: () => { const twice = last && last.id === id && e.timeStamp - last.at < 450; last = twice ? null : { id, at: e.timeStamp }; if (twice) maximize(g.on); else if (id) press(id); } });
	});
	s.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); menu(e.clientX, e.clientY, e.target.closest("[data-tab]")?.dataset.tab ?? f.dockGroup.on); });
	s.addEventListener("keydown", (e) => {
		const t = e.target.closest?.("[data-tab]"), step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!t || e.ctrlKey || e.altKey || e.metaKey) return; const all = [...s.querySelectorAll("[data-tab]")];
		if (step) { const to = all[(all.indexOf(t) + step + all.length) % all.length].dataset.tab; press(to); s.querySelector(`[data-tab="${to}"]`)?.focus(); } else if (e.key === "Enter" || e.key === " ") press(t.dataset.tab); else if (e.key === "Delete") close(t.dataset.tab); else return;
		e.preventDefault(); e.stopPropagation();
	});
	return f;
}
const ends = (s) => { s.classList.toggle("more-left", s.scrollLeft > 1); s.classList.toggle("more-right", s.scrollLeft < s.scrollWidth - s.clientWidth - 1); };
/** The tabs a group shows: its panels, and beside the timeline the parts that can be pulled out of it. The layer list is the last, at the far end (look/dock.css), so a panel beside Timeline stands beside it. */
const tabsOf = (g) => { const all = g.tabs.flatMap((id) => id !== "timeline" ? [id] : [id, ...["graph", "layers"].filter((x) => L.isOpen(current(), known(), x) && !L.isApart(current(), x) && !Object.hasOwn(current().closed, x))]); return all.includes("layers") && !g.tabs.includes("layers") ? [...all.filter((x) => x !== "layers"), "layers"] : all; };
const front = (g, id) => g.on === id ? id !== "timeline" || !app.timeline.graphInside() : g.on === "timeline" && (id === "graph" && app.timeline.graphInside() && !L.isApart(current(), "graph"));
function strip(f, g) {
	const s = f.firstElementChild, ids = tabsOf(g), sig = text(ids.map((id) => [id, said(panels.get(id).name)])); f.dockGroup = g;
	if (f.dockSig !== sig) {
		f.dockSig = sig; s.replaceChildren(...ids.map((id) => {
			const t = el("div", "dock-tab"), x = el("span", "dock-x ico"), name = said(panels.get(id).name); t.dataset.tab = id; t.setAttribute("role", "tab"); t.append(el("span", "dock-name", name), x); x.title = `Close ${name}`; x.setAttribute("aria-hidden", "true");
			t.title = id === "layers" ? "Drag to give the layer list a place of its own" : "Drag to move the panel. Double-click: as large as the window. Right-click: more"; t.classList.toggle("dock-part", !g.tabs.includes(id)); return t;
		}));
	}
	for (const t of s.children) { const on = front(g, t.dataset.tab); if (on !== (t.getAttribute("aria-selected") === "true")) t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1; t.classList.toggle("at", on && at(g.on)); if (on && f.dockOn !== t.dataset.tab) { f.dockOn = t.dataset.tab; if (t.offsetLeft < s.scrollLeft || t.offsetLeft + t.offsetWidth > s.scrollLeft + s.clientWidth) s.scrollLeft = t.offsetLeft - 8; } }
	ends(s);
}
const strips = () => { for (const [i, g] of solved.groups.entries()) if (g.strip && frames[i]) strip(frames[i], g); };
/** A tab was pressed. */
function press(id) {
	if (id === "layers") { setActive("timeline"); return; }
	if ((id === "graph" && !L.isApart(current(), "graph")) || id === "timeline") { bring("timeline"); if (app.timeline.graphInside() !== (id === "graph")) app.timeline.toggleGraph(); setActive("timeline"); return; }
	bring(id); setActive(id);
}

// ---- places to grab
function makeGrip() {
	const n = el("div", "dock-grip"); n.append(el("i")); n.title = "Drag to move this panel. Right-click: more"; n.style.display = "none"; root.append(n);
	n.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); grab(dock, e, n.dockGroup.tabs, { source: n }); } }); n.addEventListener("dblclick", () => maximize(n.dockGroup.on));
	n.addEventListener("contextmenu", (e) => { e.preventDefault(); menu(e.clientX, e.clientY, n.dockGroup.on); }); return n;
}
function makeLine() {
	const n = el("div", "dock-line"); n.style.display = "none"; n.setAttribute("role", "separator"); n.title = "Drag to resize. Double-click: back to the workspace's size"; root.append(n);
	n.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); grabLine(dock, e, n, n.dockLine); } }); n.addEventListener("dblclick", () => apply(L.lineBack(current(), n.dockLine, saved()))); return n;
}
/** Sections of the right column go by their heading, in it or by themselves. A click on it still folds. */
document.addEventListener("pointerdown", (e) => {
	const bar = e.target.closest?.(".fold-bar"), id = bar?.closest("[data-panel]")?.dataset.panel; if (e.button !== 0 || !started || !id || !panels.has(id) || e.target.closest("button,input,select,textarea,a,.num")) return; grab(dock, e, [id], { source: bar });
});
document.addEventListener("contextmenu", (e) => { const id = e.target.closest?.(".fold-bar")?.closest("[data-panel]")?.dataset.panel; if (!started || !id || !panels.has(id) || e.target.closest("button,input,select,textarea,a,.num")) return; e.preventDefault(); menu(e.clientX, e.clientY, id); });

function menu(x, y, id) {
	const l = current(), p = panels.get(id), name = said(p.name), apart = L.isApart(l, id), big = maxed !== null, item = (key, label, run, off = false) => ({ key, label, run, off });
	const part = (x, side) => L.isApart(l, x) ? item(`back-${x}`, `Put ${said(panels.get(x).name)} Back into Timeline`, () => moveTo([x], { into: "timeline" })) : item(`out-${x}`, `Give ${said(panels.get(x).name)} a Place of Its Own`, () => moveTo([x], { group: "timeline", side }));
	const own = id === "timeline" || (!apart && p.inside === "timeline") ? ["-", part("graph", "right"), part("layers", "left")] : p.inside ? ["-", apart ? item("back", `Put Back into ${said(panels.get(p.inside).name)}`, () => moveTo([id], { into: p.inside })) : item("out", "Give It a Place of Its Own", () => moveTo([id], { group: p.inside, side: "left" }))] : [];
	app.openKeyMenu(x, y, [item("close", `Close ${name}`, () => close(id)), item("maximize", big ? "Back to Normal Size" : "Maximize Panel", () => maximize(id)), ...own, "-", item("tabs", l.tabs ? "Hide Panel Tabs" : "Show Panel Tabs", tabs), item("reset", "Reset to Saved Layout", reset, !entry().changed[entry().active])], app.commandCtx, () => "");
}

// ---- what can be done with them
const inTree = (l, id) => L.pathOf(l.tree, id) ? id : panels.get(id)?.inside;
/** Presets are hidden by a switch of their own until they are asked for (the bundle's presets panel). In the right column that switch is what closes and opens them. */
const sleeps = (id) => id === "presets" && panels.get(id)?.el.hidden === true;
const isOpen = (id) => !sleeps(id) && L.isOpen(current(), known(), id);
/** Whether a panel can be seen now: a part of another one with it, the graph only while it is shown there. */
function shows(id) {
	const p = panels.get(id); if (!p || sleeps(id)) return false; if (!started) return true; const l = current(); if (Object.hasOwn(l.closed, id)) return false; if (L.isApart(l, id) || !p.inside) return sight.has(id);
	return sight.has(p.inside) && (id !== "graph" || app.timeline.graphInside());
}
function bring(id) { const l = current(); if (maxed && !L.nodeAt(l.tree, L.pathOf(l.tree, maxed) ?? [])?.tabs?.includes(inTree(l, id))) maxed = null; apply(L.open(l, id, known())); }
export function show(id) {
	if (!panels.has(id)) return false; if (sleeps(id)) app.layoutPresets(true); bring(id); const l = current(), apart = L.isApart(l, id), p = panels.get(id);
	if (id === "graph" && !apart && !app.timeline.graphInside()) app.timeline.toggleGraph(); if (id === "timeline" && app.timeline.graphInside()) app.timeline.toggleGraph();
	if (p.inside === "side" && !apart) revealIn(id); setActive(apart || !p.inside ? id : p.inside); return true;
}
function close(id) {
	const l = current(); if (id === "graph" && !L.isApart(l, id)) { if (app.timeline.graphInside()) app.timeline.toggleGraph(); return true; }
	if (id === "presets" && !L.isApart(l, id) && !Object.hasOwn(l.closed, id)) { app.layoutPresets(false); return true; }
	const next = L.close(l, id, known()); if (next === l) { if (!Object.hasOwn(l.closed, id)) notice("The last panel stays open."); return false; } apply(next); return true;
}
const toggle = (id) => shows(id) ? close(id) : show(id);
/** Panels put somewhere else. From the first one on tabs are shown, as then there is something to tell apart. */
function moveTo(ids, to) {
	const l = current(), first = !l.tabs && text(bare(l)) === text(bare(L.settle(L.READY.Standard(innerWidth, innerHeight), known()))); let next = L.move(l, ids, to, known());
	// where it stands already nothing is moved. Only Presets that are hidden by their own switch come into sight by it
	if (next === l || (L.alike(next, l) && !ids.some(sleeps))) return false;
	if (first && to.into !== "side") next = { ...next, tabs: true }; maxed = null; if (apply(next) === false) return false; for (const id of ids) if (sleeps(id)) app.layoutPresets(true); if (to.into === "timeline" && ids.includes("graph") && !app.timeline.graphInside()) app.timeline.toggleGraph(); setActive(to.into ?? ids[0]); return true;
}
/** The arrangement of the big panels without sizes. */
const bare = ({ tree }) => { const cut = (n) => n.tabs ?? [L.dirOf(n), ...L.kidsOf(n).map(cut)]; return cut(tree); };
/** As large as the window: the panel under the mouse, or the one used last. Once more: back. */
function maximize(id) {
	if (maxed) { maxed = null; place(); return; } const l = current(), at = id ?? (pointer && solved.groups.find((g) => pointer.x >= g.rect.x && pointer.x < g.rect.x + g.rect.w && pointer.y >= g.rect.y && pointer.y < g.rect.y + g.rect.h)?.on) ?? active, of = inTree(l, at);
	if (!of || !L.pathOf(l.tree, of) || solved.groups.length < 2) return; maxed = of; setActive(of); place();
}
function tabs() { const l = current(); apply({ ...l, tabs: !l.tabs }); }
function reset() { const e = entry(); maxed = null; if (!e.changed[e.active]) { place(); return; } delete e.changed[e.active]; place(); void keep(); notice(`Back to the saved layout of "${e.active}".`); }
/** Another workspace; what was changed in this one is kept until Reset to Saved Layout. */
function use(name) { const e = entry(); maxed = null; e.active = name; if (!L.usable(current(), known())) delete e.changed[name]; place(); void keep(); }

// ---- the panel used last
const at = (id) => (sight.has(active) ? active : [...sight.keys()][0]) === id;
function mark() { for (const [id, p] of panels) (p.host ?? (p.inside ? null : p.el))?.classList.toggle("dock-at", at(id)); strips(); }
function setActive(id) { const of = sight.has(id) ? id : panels.get(id)?.inside ?? id; if (of === active) return; active = of; mark(); }
document.addEventListener("pointerdown", (e) => { for (const id of sight.keys()) if (hostOf(id).contains(e.target)) { setActive(id); return; } }, true);
document.addEventListener("focusin", (e) => { for (const id of sight.keys()) if (hostOf(id).contains(e.target)) { setActive(id); return; } });
document.addEventListener("pointermove", (e) => { if (!root.contains(e.target)) { pointer = null; return; } const r = root.getBoundingClientRect(); pointer = { x: e.clientX - r.left, y: e.clientY - r.top }; }, { capture: true, passive: true });

/** The rows of the Window menu. */
function panelRows() {
	const l = current(), row = (id) => ({ id, name: said(panels.get(id).name), on: id === "graph" && !L.isApart(l, id) ? !Object.hasOwn(l.closed, id) && shows(id) : isOpen(id) }), ids = [...panels.keys()], secs = sections();
	return [{ head: "Panels" }, ...ids.filter((id) => !secs.includes(id)).map(row), { beside: `Sections in ${said(panels.get("side").name)}` }, ...secs.map(row)];
}
/** What a module or the bundle asks. dock.add: docs/130-layout-contract.md. */
export const dock = {
	add({ id, name = id, el: n, home = { with: "timeline" }, min = [240, 120], open = true, shown }) {
		if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,39}$/i.test(id) || panels.has(id) || !(n instanceof HTMLElement)) throw new Error(`dock.add: "${id}" is taken, not a plain name, or has no element`);
		n.classList.add("dock-panel"); n.dataset.dockPanel = id; n.style.display = "none"; styled.set(n, "none"); root.append(n); panels.set(id, { name, el: n, min, home, open, shown }); place(); return dock;
	},
	active: () => active, show, shows, isOpen, close, toggle, maximize, tabs, reset, use, moveTo, apply, panelRows, menu,
	maximized: () => maxed !== null, tabsShown: () => current().tabs, workspaceRows: () => rows(dock), save: () => saveAs(dock), manage: () => manage(dock), turned: () => { if (started) { strips(); place(); } },
	/** The key and the button of the graph while it has, or had, a place of its own: to the graph, and from it back to the timeline. */
	turn: () => { if (active === "graph" && sight.has("graph")) { bring("timeline"); setActive("timeline"); } else show("graph"); }, graphGone: () => started && Object.hasOwn(current().closed, "graph"),
	/** The timeline is out of sight (Sound is in front of it, or it is closed) with the graph in it: the key of the graph shows it then, instead of switching something nobody sees. */
	behind: () => started && !sight.has("timeline") && !L.isApart(current(), "graph"),
	// for studio/dock-drag.js, studio/workspaces.js and tests
	root, now: current, saved, known, box: boxNow, entry: () => entry(), kept: () => kept, keep, place, notice, solved: () => solved, sight: () => sight, laid: () => laid, live(l) { live = l; place(); }, stripOf: (g) => frames[solved.groups.indexOf(g)]?.firstElementChild ?? null, sections: () => sections().map((id) => ({ id, el: panels.get(id).el })), nameOf: (id) => said(panels.get(id)?.name ?? id)
};

/** Call when every panel of the window is there. */
export function createDock() {
	const side = document.getElementById("side"), big = (id, name, n, min) => panels.set(id, { name, el: n, min }), part = (id, name, n, inside, min) => panels.set(id, { name, el: n, inside, min });
	const more = [...panels]; panels.clear();
	big("view", "View", document.getElementById("stage"), [240, 160]); big("timeline", "Timeline", document.getElementById("bottom"), () => started && (L.isApart(current0(), "layers") || Object.hasOwn(current0().closed, "layers")) ? [260, 140] : [520, 140]);
	part("graph", "Graph", document.querySelector("#bottom [data-graph-editor]"), "timeline", [320, 160]); part("layers", "Layers", document.querySelector("#bottom .tl-left"), "timeline", [340, 120]); big("side", "Properties", side, [220, 120]);
	for (const n of side.querySelectorAll(":scope>.panel[data-panel]")) if (!panels.has(n.dataset.panel)) part(n.dataset.panel, () => headOf(n)?.textContent.trim().replace(/ \(.*$/, "").slice(0, 40) || n.dataset.panel, n, "side", [220, 80]);
	for (const [id, p] of more) panels.set(id, p);
	const first = window.layouts.start; if (first) kept = structuredClone(first.kept); useScreen(); started = true; setDock({ inPlace: (id) => { const l = current(); return !panels.has(id) || (!L.isApart(l, id) && !Object.hasOwn(l.closed, id) && sight.has("side")); }, show }); place();
	if (first?.lost.length) notice(`The saved layout could not be read whole (${first.lost[0]}). What was right in it is used${first.aside ? "; the file was kept as layout.unread.json" : ""}.`);
	// what is right in it is the file from now on, or the same would be said at every start
	if (first?.lost.length) void keep();
	new ResizeObserver(() => place()).observe(root); const moved = () => { if (useScreen()) { maxed = null; place(); if (Object.values(kept.screens).some((s) => s.active !== "Standard" || Object.keys(s.changed).length)) void keep(); } };
	window.addEventListener("resize", () => { moved(); place(); }); /* before the turn for drawing, so the 3D view has its size in it */ window.addEventListener("focus", moved); window.layouts.onAsk((a) => answer(dock, a)); return dock;
}
/** The layout itself, for the smallest sizes, which settling a layout asks for in turn. */
const current0 = () => { const e = entry(); return live ?? e.changed[e.active] ?? L.savedOf(kept, e.active, innerWidth, innerHeight); };
