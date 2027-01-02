// The Effects list: everything that can be put on a part, to search, apply and drag. It opens over the right column (Ctrl+5) and stays until it is closed, so several can be tried. The owner's presets are
// files (window.effectPresets, main/presets.cjs), read anew each time it opens. What applying does is in effects.js.
import { app } from "./app.js";
import { dialog } from "./flat-edit.js";
import { layerAt } from "./flat-stage.js";
import { apply, BUILT_IN, door, onSaved, rowsNow, say, whyNone } from "./effects.js";
import * as fx from "../../shared/effects.mjs";
import * as presets from "../../shared/presets.mjs";

const { store } = app, api = window.effectPresets, KEY = "r6anim.effects.shut", LONG = 8000, MINE = "My Presets", BUILT = "Shake Presets", GROUPS = ["Movement", "Time", "Look", BUILT, MINE];
/** Other words one might look for. */
const WORDS = {
	shake: "wobble tremble jitter random camera handheld earthquake noise wiggle vibrate", sway: "wave breathe idle float swing sine pendulum hover rock", overshoot: "spring elastic wobble follow through jiggle settle", bounce: "ball drop hit ground", delay: "late lag follow offset drag behind",
	steps: "stop motion posterize low fps choppy frames per second", smooth: "soften ease average filter clean", loop: "repeat cycle ping pong again endless", blur: "soft focus defocus gaussian", glow: "bloom shine light neon", dropShadow: "shade cast depth", outline: "stroke border edge line", tint: "colour color hue recolor flash", brightnessContrast: "light dark levels exposure", hueSaturation: "colour color grey gray black white grayscale vivid"
};
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const plain = (e) => String(e?.message ?? e).replace(/^Error invoking.*?Error: /, ""), taken = (name, but) => presets.BUILT.some((b) => presets.sameName(b.name, name)) || own.items.some((x) => x.file !== but && presets.sameName(x.preset.name, name));
let own = { items: [], bad: [], more: 0 }, shut = new Set(); try { const l = JSON.parse(localStorage.getItem(KEY) ?? "[]"); if (Array.isArray(l)) shut = new Set(l.filter((x) => GROUPS.includes(x))); } catch { /* all open */ }

const box = el("div", "fx-list"), top = el("div", "fx-list-top"), find = el("input", "txt"), close = el("button", "fx-close ico"), list = el("div", "fx-items"), foot = el("div", "fx-foot"), from = el("button", "btn", "Import…"), folder = el("button", "btn", "Show Folder"), said = el("div", "fx-said");
box.hidden = true; box.dataset.fxList = ""; box.setAttribute("role", "region"); box.setAttribute("aria-label", "Effects List"); find.type = "text"; find.spellcheck = false; find.placeholder = "Search effects and presets"; find.dataset.fx = "search"; said.setAttribute("role", "status");
find.setAttribute("role", "combobox"); find.setAttribute("aria-label", "Search effects and presets"); find.setAttribute("aria-expanded", "true"); find.setAttribute("aria-controls", "fx-items"); find.setAttribute("aria-autocomplete", "list"); list.id = "fx-items"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Effects and presets");
close.type = from.type = folder.type = "button"; close.title = "Close (Esc)"; close.setAttribute("aria-label", "Close"); from.dataset.fx = "import"; from.title = "Takes in presets from files, .r6fx"; folder.title = "Your presets are files in this folder"; folder.dataset.fx = "folder"; close.dataset.fx = "close";
top.append(el("h2", undefined, "Effects List"), close); foot.append(from, folder); box.append(top, find, list, said, foot); document.getElementById("app").append(box);

let rows = [], at = -1, wait = 0;
const items = () => [...Object.entries(fx.KINDS).map(([kind, k]) => ({ key: kind, group: k.menu, name: k.label, what: { kind }, tip: k.tip, words: `${k.label} ${k.menu} ${WORDS[kind] ?? ""}` })),
	...presets.BUILT.map((preset) => ({ key: `built:${preset.name}`, group: BUILT, name: preset.name, what: { preset }, tip: preset.tip ?? presets.about(preset), words: `${preset.name} ${presets.about(preset)} ${BUILT}` })),
	...own.items.map((x) => ({ key: `own:${x.file}`, group: MINE, name: x.preset.name, file: x.file, what: { preset: x.preset }, tip: presets.about(x.preset), words: `${x.preset.name} ${presets.about(x.preset)} ${MINE}` }))];
const mark = (i, seen = true) => { rows[at]?.n.setAttribute("aria-selected", "false"); at = i; const r = rows[at]; if (!r) { find.removeAttribute("aria-activedescendant"); return; } r.n.setAttribute("aria-selected", "true"); find.setAttribute("aria-activedescendant", r.n.id); if (seen) r.n.scrollIntoView({ block: "nearest" }); };
function draw(keep = rows[at]?.x?.key) {
	const words = find.value.toLowerCase().split(/\s+/).filter(Boolean), all = items(), out = []; rows = [];
	for (const g of GROUPS) {
		const some = all.filter((x) => x.group === g && words.every((w) => x.words.toLowerCase().includes(w))); if (!some.length && (words.length || g !== MINE)) continue; const off = shut.has(g) && !words.length, i = rows.length, h = el("div", "fx-group"); h.append(el("span", `twirl ico${off ? "" : " open"}`), g); h.id = `fx-item-${i}`; h.setAttribute("role", "option"); h.setAttribute("aria-expanded", String(!off)); h.dataset.fxGroup = g; h.title = "Fold or open"; h.setAttribute("aria-selected", "false");
		h.addEventListener("click", () => { mark(i, false); fold(g); }); rows.push({ n: h, group: g }); out.push(h); if (off) continue;
		for (const x of some) { const n = el("div", "fx-item"), j = rows.length; n.append(el("span", "fx-item-name", x.name)); if (x.what.preset && x.group === MINE) n.append(el("span", "fx-item-says", presets.about(x.what.preset))); n.id = `fx-item-${j}`; n.dataset.fxItem = x.key; n.setAttribute("role", "option"); n.setAttribute("aria-selected", "false"); hear(n, x, j); rows.push({ n, x }); out.push(n); }
		if (g === MINE && !words.length) { if (!own.items.length) out.push(el("div", "fx-none", "Nothing yet. Choose an effect in Effect Controls, then Effect > Save as Preset…")); if (own.bad.length) { const b = el("button", "fx-bad", `${own.bad.length === 1 ? "1 preset" : `${own.bad.length} presets`} can't be read. Show in Folder`); b.type = "button"; b.title = own.bad.slice(0, 8).map((x) => `${x.file}: ${x.why}`).join("\n"); b.addEventListener("click", () => { b.blur(); run(api.show(own.bad[0].file)); }); out.push(b); } if (own.more) out.push(el("div", "fx-none", `${own.more} more are not shown.`)); }
	}
	if (!rows.length) out.push(el("div", "fx-none", "No effect and no preset has that in its name.")); list.replaceChildren(...out); at = -1; const i = rows.findIndex((r) => r.x && r.x.key === keep); mark(i >= 0 ? i : rows.findIndex((r) => r.x), i >= 0); suit();
}
/** Dims what doesn't suit the chosen parts, with the reason. */
function suit() { wait = 0; if (box.hidden) return; const now = rowsNow(), { doc } = store; for (const { n, x } of rows) if (x) { const no = now.length ? whyNone(x.what, now, doc) : null; n.classList.toggle("unfit", no !== null); n.setAttribute("aria-disabled", String(no !== null)); n.title = [x.tip, no].filter(Boolean).join(". "); } }
const later = () => { if (!box.hidden && !wait) wait = requestAnimationFrame(suit); }; for (const e of ["doc", "selection"]) store.on(e, later); app.tabs.on("switch", later);
function fold(g) { if (!shut.delete(g)) shut.add(g); try { localStorage.setItem(KEY, JSON.stringify([...shut])); } catch { /* only for now */ } const i = at; draw(null); mark(Math.min(i, rows.length - 1)); }
function use(x) { apply(x.what); }

// --- opening and closing ---
let round = 0;
async function read() { const n = ++round; let got; try { got = await api.list(); } catch (e) { say(`Your presets can't be read: ${plain(e)}`, LONG); return; } if (n !== round) return; own = got; if (!box.hidden) draw(); }
export function openList() { if (box.hidden) { box.hidden = false; find.value = ""; said.replaceChildren(); draw(null); list.scrollTop = 0; void read(); } find.focus(); find.select(); }
export function closeList() { if (box.hidden) return; box.hidden = true; if (box.contains(document.activeElement)) document.activeElement.blur(); }
door("list", () => { if (box.hidden || !box.contains(document.activeElement)) openList(); else closeList(); }); close.addEventListener("click", closeList); onSaved(() => void read());
find.addEventListener("input", () => draw(null));
/** The keyboard stays in the search field, whatever of the list is pressed. */
const stay = () => { if (!box.hidden) find.focus({ preventScroll: true }); }; list.addEventListener("mousedown", (e) => { if (e.target.closest("button")) return; e.preventDefault(); stay(); });
box.addEventListener("keydown", (e) => {
	if (e.isComposing) return; const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key], r = rows[at], here = e.target.tagName !== "BUTTON"; if (e.ctrlKey || e.altKey || e.metaKey) return; e.stopPropagation();
	if (e.key === "Escape") { e.preventDefault(); closeList(); } else if (step && rows.length) { e.preventDefault(); mark(Math.min(rows.length - 1, Math.max(0, at + step))); if (at === 0) list.scrollTop = 0; }
	else if (e.key === "Enter" && here) { e.preventDefault(); if (!e.repeat) { if (r?.x) use(r.x); else if (r) fold(r.group); } }
	else if (r?.group && (e.key === "ArrowLeft" || e.key === "ArrowRight") && find.value === "") { e.preventDefault(); if (shut.has(r.group) === (e.key === "ArrowRight")) fold(r.group); }
	else if (r?.x?.file && e.key === "F2") { e.preventDefault(); void rename(r.x); } else if (r?.x?.file && e.key === "Delete" && find.value === "") { e.preventDefault(); void erase(r.x); }
	else if (e.key === "ContextMenu" || e.shiftKey && e.key === "F10") { e.preventDefault(); if (r?.x) { const b = r.n.getBoundingClientRect(); menu(r.x, b.left + 24, b.bottom); } }
});

// --- the owner's presets ---
const run = async (p) => { try { return await p; } catch (e) { await app.showMessage("Presets", plain(e)); void read(); return null; } };
function menu(x, px, py) {
	const own = x.file !== undefined, built = x.group === BUILT, items = [{ key: "fxApply", label: "Apply", run: () => use(x), off: whyNone(x.what, rowsNow()) !== null }];
	if (own || built) items.push("-", ...own ? [{ key: "fxRename", label: "Rename…", run: () => void rename(x) }] : [], { key: "fxTwin", label: "Duplicate", run: () => void twin(x) }, ...own ? [{ key: "fxExport", label: "Export…", run: () => void out(x) }, { key: "fxShow", label: "Show in Folder", run: () => void run(api.show(x.file)) }, "-", { key: "fxErase", label: "Delete", run: () => void erase(x) }] : []); app.timeline.onMenu(px, py, items.map((i) => i === "-" ? i : { ...i, run: () => { stay(); i.run(); } }));
}
async function out(x) { const name = await run(api.export(x.file)); if (name) saying(`Exported ${name}`, "Show in Folder", "show-exported", () => void run(api.showExported())); }
/** A line with a button; both go after a while. */
function saying(text, label, key, does) {
	const b = el("button", "btn", label), line = [el("span", undefined, text), b]; b.type = "button"; b.dataset.fx = key; said.replaceChildren(...line); const gone = setTimeout(() => { if (b.isConnected) said.replaceChildren(); }, 15000);
	b.addEventListener("click", () => { clearTimeout(gone); said.replaceChildren(); does(); });
}
async function twin(x) { const name = presets.freeName(x.name, (n) => taken(n)), r = await run(api.save(presets.write({ ...x.what.preset, name }), false)); if (r?.file) { find.value = ""; shut.delete(MINE); await read(); draw(`own:${r.file}`); } }
async function rename(x) {
	if (document.querySelector("[data-dialog=preset-name]")) return; let first = x.name;
	for (;;) {
		const d = dialog("preset-name", "Rename Preset"), name = d.field("name", first), says = el("div", "hint"); says.dataset.flat = "says"; d.row("Name", name); d.box.append(says); const got = await d.ask(name, () => { const bad = presets.wrongName(name.value); says.textContent = bad ?? ""; return bad ? null : name.value.trim(); });
		if (!got || got === x.name) break; first = got; const r = await run(api.rename(x.file, got)); if (!r) break; if (r.built || r.exists) { await app.showMessage("Rename Preset", r.built ? BUILT_IN : `There is already a preset called “${got}”.`); continue; } await read(); draw(`own:${r.file}`); break;
	}
	if (!box.hidden) find.focus();
}
/** Asks nothing: it can be taken back as long as the line stands there, and the file stays in old\. */
async function erase(x) {
	const r = await run(api.remove(x.file)); if (!r) return; await read(); 
	saying(`Deleted “${x.name}”.`, "Undo", "undo-delete", async () => { const b = await run(api.back(r.undo)); if (b) { await read(); draw(`own:${b.file}`); } find.focus(); });
}
/** Presets that came in: how many, and what couldn't. got: [{ name, file } | { from, why }]. */
export async function came(got) {
	if (!got?.length) return; const good = got.filter((x) => x.file), bad = got.filter((x) => x.why); if (good.length) { find.value = ""; shut.delete(MINE); openList(); await read(); draw(`own:${good.at(-1).file}`); say(good.length === 1 ? `“${good[0].name}” is in My Presets` : `${good.length} presets are in My Presets`); }
	if (bad.length) await app.showMessage("Import Preset", bad.slice(0, 8).map((x) => `${x.from}\n${x.why}`).join("\n\n") + (bad.length > 8 ? `\n\nand ${bad.length - 8} more` : ""));
}
const bringIn = async () => came(await run(api.import())); door("import", () => void bringIn()); from.addEventListener("click", () => { from.blur(); void bringIn(); }); folder.addEventListener("click", () => { folder.blur(); void run(api.show(null)); });

// --- pressing and dragging ---
function hear(n, x, i) {
	n.addEventListener("dblclick", () => use(x)); n.addEventListener("contextmenu", (e) => { e.preventDefault(); mark(i, false); if (e.button === 2) menu(x, e.clientX, e.clientY); });
	n.addEventListener("pointerdown", (e) => { if (e.button !== 0) return; e.preventDefault(); find.focus({ preventScroll: true }); mark(i, false); drag(e, x); });
}
/** Where the pointer is: { rows, mark: what is lit } or null. */
function under(x, y) {
	const n = document.elementFromPoint(x, y), tl = n?.closest?.(".tl-row[data-row]"), flat = app.isFlat(store.doc); if (!n) return null;
	if (tl) { const id = tl.dataset.row.split(".")[0]; const r = fx.rowsFor(store.doc, [id]); return r.length ? { rows: r, mark: tl } : null; }
	const side = n.closest('[data-panel="effects"]'); if (side) return { rows: rowsNow(), mark: side };
	if (!n.closest("#viewport") || n.closest(".vp-toolbar")) return null; const id = flat ? layerAt(x, y) : app.viewport.pick(x, y); if (id === null || id === undefined) return null; const r = fx.rowsFor(store.doc, [String(id).split(".")[0]]); return r.length ? { rows: r, mark: null } : null;
}
/** Out of the list onto a part. The list steps aside so that what lies under it can be reached; Escape ends it. */
function drag(e, x) {
	const x0 = e.clientX, y0 = e.clientY; let on = false, to = null, lit = null; const tag = el("div", "fx-drag");
	const light = (n) => { if (n === lit) return; lit?.classList.remove("fx-over"); lit = n; lit?.classList.add("fx-over"); };
	const move = (m) => {
		if (!on) { if (Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return; on = true; tag.append(el("b", undefined, x.name), el("span")); document.body.append(tag); document.body.classList.add("fx-dragging"); box.classList.add("away"); }
		const u = under(m.clientX, m.clientY), no = u ? whyNone(x.what, u.rows) : null; to = u && no === null ? u : null; light(to?.mark ?? null); tag.classList.toggle("no", no !== null); tag.lastChild.textContent = !u ? "" : no ?? (u.rows.length > 1 ? `${u.rows.length} parts` : fx.rowName(store.doc, u.rows[0]));
		const w = tag.offsetWidth; tag.style.transform = `translate(${Math.max(4, Math.min(m.clientX + 14, innerWidth - w - 8))}px,${Math.min(m.clientY + 16, innerHeight - tag.offsetHeight - 8)}px)`;
	};
	const stop = () => { for (const [n, f, c] of all) window.removeEventListener(n, f, c); light(null); tag.remove(); document.body.classList.remove("fx-dragging"); box.classList.remove("away"); if (on) stay(); };
	const up = () => { stop(); if (on && to) apply(x.what, to.rows); stay(); }, esc = (k) => { if (k.key !== "Escape" || !on) return; k.preventDefault(); k.stopImmediatePropagation(); stop(); };
	const all = [["pointermove", move, false], ["pointerup", up, false], ["pointercancel", stop, false], ["blur", stop, false], ["keydown", esc, true]]; for (const [n, f, c] of all) window.addEventListener(n, f, c);
}
