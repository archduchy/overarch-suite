// Which tool is in hand in a 2D project, with its size and colour: the buttons over the stage, the keys, and what is remembered for the next time.
import { app } from "./app.js";
import { isPixel, snapper } from "../../shared/pixel.mjs";
import { isInk } from "../../shared/curves2d.mjs";

const KEY = "r6anim.draw", host = document.querySelector("#viewport .vp-toolbar"), changed = new Set(), clamp = (v) => Math.min(500, Math.max(1, Math.round(v)));
export const TOOLS = [["select", "Select", "Pick and move layers (V)"], ["brush", "Brush", "Draw (B)"], ["eraser", "Eraser", "Rub out what is drawn (E)"], ["fill", "Fill", "Colour the place you click (G or F)"], ["pick", "", "Take a colour from the stage (I)", "Pick a colour"], ["hand", "", "Push the stage around (H, or the middle mouse button)", "Hand"]];
/** What draws with the colour: the tool a picked colour goes back to. */
let inked = "brush";
const now = { name: "select", brush: 8, eraser: 24, dot: 1, rubber: 1, color: "#1a1a20" }; // dot and rubber: the sizes in pixel mode
try { const o = JSON.parse(localStorage.getItem(KEY) ?? "null"); for (const k of ["brush", "eraser", "dot", "rubber"]) if (Number.isFinite(o?.[k])) now[k] = clamp(o[k]); if (/^#[0-9a-f]{6}$/.test(o?.color)) now.color = o.color; } catch (x) { console.warn("the tool sizes can't be kept:", x.message); }
const slot = () => isPixel(app.store.doc) ? now.name === "eraser" ? "rubber" : "dot" : now.name === "eraser" ? "eraser" : "brush";
/** In pixel mode the colour is always one of the project's: the remembered one, or what is nearest to it. */
export const tool = () => { const { doc } = app.store; return { name: now.name, size: now[slot()], color: isPixel(doc) ? doc.stage.colors[snapper(doc.stage.colors).hex(now.color) - 1] : now.color }; };
export const onTool = (fn) => { changed.add(fn); };

const box = document.createElement("div"); box.className = "flat-tools";
const seg = document.createElement("div"); seg.className = "seg"; seg.setAttribute("role", "group"); seg.setAttribute("aria-label", "Tool");
const buttons = TOOLS.map(([name, text, title, label]) => { const b = document.createElement("button"); b.className = "ico"; b.dataset["tool"] = name; b.textContent = text; b.title = title; if (label) b.setAttribute("aria-label", label); b.addEventListener("click", () => { b.blur(); setTool(name); }); seg.append(b); return [name, b]; });
// not a tool of its own: Select, with the pointer moving the point a picture turns about (anchor.js)
const S = app.severalParts, point = document.createElement("button"); point.className = "ico"; point.dataset["flat"] = "anchor"; point.textContent = "Anchor"; point.title = "Move the point a picture turns and scales around. The picture stays where it is (Y)"; point.addEventListener("click", () => { point.blur(); if (S.handleMode() !== "anchor") app.runCommand("anchorTool", app.commandCtx); }); buttons[0][1].after(point);
const size = document.createElement("input"); size.type = "text"; size.className = "txt"; size.spellcheck = false; size.dataset["flat"] = "size"; size.title = "Size in pixels ([ smaller, ] larger)"; size.setAttribute("aria-label", "Size in pixels");
const color = document.createElement("input"); color.type = "color"; color.className = "colour"; color.dataset["flat"] = "ink"; color.title = "Colour";
box.append(seg, size, color); host.prepend(box);

function show() {
	const t = tool(), about = t.name === "select" && S.handleMode() === "anchor"; for (const [name, b] of [...buttons, ["anchor", point]]) { const on = name === (about ? "anchor" : t.name); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }
	size.hidden = t.name !== "brush" && t.name !== "eraser"; color.hidden = !["brush", "fill", "pick"].includes(t.name) || isPixel(app.store.doc);
	if (document.activeElement !== size) size.value = `${t.size} px`; if (color.value !== t.color) color.value = t.color;
}
function set(o) {
	if (o.name === "brush" || o.name === "fill") inked = o.name;
	Object.assign(now, o); show(); for (const fn of changed) fn();
	try { localStorage.setItem(KEY, JSON.stringify({ brush: now.brush, eraser: now.eraser, dot: now.dot, rubber: now.rubber, color: now.color })); } catch (x) { console.warn("the tool sizes can't be kept:", x.message); }
}
export function setTool(name) { if (!app.isFlat(app.store.doc)) return; given = false; if (S.handleMode() === "anchor") S.setHandleMode("rotate"); set({ name }); }
// A new project without a picture starts with the brush. When a picture is the first thing that comes in, it wants to be moved: Select is back then, unless a tool was picked in between.
let given = false;
export function projectMade() { if (app.store.doc.layers.length) return; setTool("brush"); given = true; }
function firstLayer() { const { layers } = app.store.doc; if (!given || !layers?.length) return; given = false; if (!layers.some(isInk)) set({ name: "select" }); }
export const setColor = (c) => set({ color: c });
/** A colour taken from the stage, and the tool that used one last is in hand again. */
export const picked = (c) => set({ color: c, name: inked });
export const setSize = (v) => set({ [slot()]: clamp(v) });
/** One step smaller or larger, in steps that suit the size. */
export const sizeBy = (dir) => { if (!app.isFlat(app.store.doc)) return; const v = now[slot()], step = v + (dir < 0 ? -.5 : 0) >= 50 ? 10 : v + (dir < 0 ? -.5 : 0) >= 10 ? 5 : 1; setSize(v + dir * step); };
const typed = () => { const v = /^\s*(\d+(?:[.,]\d+)?)\s*(?:px)?\s*$/.exec(size.value); if (v) setSize(Number(v[1].replace(",", "."))); size.blur(); show(); };
size.addEventListener("focus", () => size.select());
size.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") typed(); else if (e.key === "Escape") { size.value = ""; size.blur(); show(); } else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); sizeBy(e.key === "ArrowUp" ? 1 : -1); size.value = `${tool().size} px`; } });
size.addEventListener("blur", () => { if (size.value) typed(); show(); });
color.addEventListener("input", () => set({ color: color.value.toLowerCase() })); color.addEventListener("change", () => color.blur());
let was = null; const look = () => { const c = app.store.doc.stage?.colors ?? null; if (c !== was) { was = c; show(); } };
S.onHandlesChange(show); app.store.on("doc", look); app.store.on("doc", firstLayer); app.tabs.on("switch", () => { given = false; show(); }); show();
