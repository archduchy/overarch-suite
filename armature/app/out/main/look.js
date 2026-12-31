"use strict";
/* The window's look, on the main side: theme and motion as the owner set them, a window without Windows' own title bar, its three buttons and full screen,
   the place it was closed at, and main's own questions asked in the page. Kept in look.json in the settings folder. */
const { app, dialog, ipcMain, screen } = require("electron");
const fs = require("node:fs"), path = require("node:path");
const SIZE = { width: 1600, height: 1000 }, MIN = { minWidth: 800, minHeight: 500 };
const FIRST = { dark: "#111115", light: "#f5f5f7" }, EDGE = { dark: "#2a2a33", light: "#d1d1d6" };
const file = () => path.join(app.getPath("userData"), "look.json");
let kept = null, win = null, before = null;

const whole = (r) => !!r && ["x", "y", "width", "height"].every((k) => Number.isFinite(r[k]));
function read() {
	if (kept) return kept;
	let j = null;
	try { j = JSON.parse(fs.readFileSync(file(), "utf8")); } catch (e) { if (e.code !== "ENOENT") console.warn("look.json:", e.message); }
	if (!j || typeof j !== "object") j = {};
	return kept = { theme: j.theme === "light" ? "light" : "dark", reduced: j.reduced === true, window: whole(j.window) ? j.window : null, max: j.max === true };
}
function write() {
	const f = file(), t = `${f}.${process.pid}.tmp`;
	try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(t, JSON.stringify(kept)); fs.renameSync(t, f); } catch (e) { console.warn("look.json:", e.message); }
}
/** Where the window opens: as it was closed, when enough of its top edge to take hold of lies on a screen; else as big, but in the middle of the main screen. */
function placeFor(r, areas, main) {
	if (!whole(r) || r.width < 300 || r.height < 200) return { ...SIZE };
	const seen = areas.some((a) => r.x + r.width - 40 > a.x && r.x + 40 < a.x + a.width && r.y >= a.y - 8 && r.y + 32 <= a.y + a.height);
	const across = (at, size) => Math.max(...areas.map((a) => a[at] + a[size])) - Math.min(...areas.map((a) => a[at])); // over all screens together
	if (seen) return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(Math.min(r.width, across("x", "width"))), height: Math.round(Math.min(r.height, across("y", "height"))) };
	return { width: Math.min(Math.round(r.width), main.width), height: Math.min(Math.round(r.height), main.height) };
}
/** What createWindow adds to its options. */
function options() {
	const { theme, window: r } = read();
	return { frame: false, ...MIN, ...placeFor(r, screen.getAllDisplays().map((d) => d.workArea), screen.getPrimaryDisplay().workArea), backgroundColor: FIRST[theme], accentColor: EDGE[theme] };
}
function dress(theme) {
	if (!win || win.isDestroyed()) return;
	win.setBackgroundColor(FIRST[theme]);
	try { win.setAccentColor?.(EDGE[theme]); } catch (e) { console.warn("window edge:", e.message); }
}
const state = () => ({ max: !!win?.isMaximized(), fullscreen: !!win?.isFullScreen(), hidden: false });
const DO = {
	min: () => win.minimize(),
	zoom: () => win.isFullScreen() ? win.setFullScreen(false) : win.isMaximized() ? win.unmaximize() : win.maximize(),
	full: () => win.setFullScreen(!win.isFullScreen()),
	close: () => win.close() // asks about unsaved work, as Windows' own X did
};
/** After createWindow made its window. */
/** hidden: it has no window that shows (background.cjs), so it is never made large and its place is not kept. */
function attach(w, hidden = false) {
	win = w; before = null; if (hidden) { w.on("closed", () => { win = null; }); return; }
	if (read().max) w.maximize();
	w.on("enter-full-screen", () => { before = { window: w.getNormalBounds(), max: before?.max ?? false }; tell(); });
	w.on("leave-full-screen", () => { before = null; tell(); });
	w.on("maximize", () => { if (before) before.max = true; tell(); });
	w.on("unmaximize", tell);
	w.on("close", (e) => { if (!e.defaultPrevented) keepPlace(w); });
	w.on("closed", () => { win = null; for (const a of [...asks.values()]) a.done(a.cancel); });
	w.webContents.on("render-process-gone", (_e, d) => { page = false; for (const a of [...asks.values()]) a.done(a.cancel); if (d?.reason !== "clean-exit") stopped(w); });
	w.on("unresponsive", () => waits(w));
	w.on("responsive", () => waiting?.abort());
	function tell() { if (!w.isDestroyed()) w.webContents.send("look:window"); }
}
// ---- the page has stopped or hangs: there is no title bar of Windows' to say so or to close it with, so Windows' own box asks
let waiting = null;
async function stopped(w) {
	waiting?.abort();
	if (w.isDestroyed()) return;
	const { response } = await dialog.showMessageBox(w, { type: "error", title: "Armature", message: "The window stopped working.", detail: "Armature keeps copies of unsaved work and offers them when the window opens again; only the last few seconds may be missing. The files on disk are as you last saved them.", buttons: ["Open It Again", "Close Armature"], defaultId: 0, cancelId: 1, noLink: true });
	if (w.isDestroyed()) return;
	if (response === 0) w.webContents.reload(); else { keepPlace(w); w.destroy(); }
}
async function waits(w) {
	if (waiting || w.isDestroyed()) return;
	const me = waiting = new AbortController();
	try {
		const { response } = await dialog.showMessageBox(w, { type: "warning", title: "Armature", message: "Armature does not respond.", detail: "It may still be busy. If you close it now, the copies it kept of unsaved work are offered at the next start; the last few seconds may be missing.", buttons: ["Wait", "Close Armature"], defaultId: 0, cancelId: 0, noLink: true, signal: me.signal });
		if (response === 1 && !me.signal.aborted && !w.isDestroyed()) { keepPlace(w); w.destroy(); }
	} finally { if (waiting === me) waiting = null; }
}
function keepPlace(w) {
	const p = w.isFullScreen() && before ? before : { window: w.getNormalBounds(), max: w.isMaximized() };
	read(); kept.window = p.window; kept.max = p.max; write();
}

// ---- main's own questions, asked in the page like every other one
const asks = new Map();
let page = false, asked = 0;
/** The number of the button pressed (`cancel` for Escape), or null when the page cannot ask: then Windows' own box does. */
function ask(q) {
	if (!win || !page || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) return Promise.resolve(null);
	return new Promise((resolve) => {
		const id = ++asked, done = (v) => { clearTimeout(timer); if (asks.delete(id)) resolve(v); }, timer = setTimeout(() => done(null), 3000);
		asks.set(id, { cancel: q.cancel, count: q.buttons.length, done, seen: () => clearTimeout(timer) });
		win.webContents.send("look:ask", { id, title: q.title, text: q.text, buttons: q.buttons, focus: q.focus ?? 0, cancel: q.cancel });
	});
}

/** `ours`: whether a message comes from the app's own page. */
function register(handle, ours) {
	ipcMain.on("look:get", (e) => { const { theme, reduced } = read(); e.returnValue = { theme, reduced }; });
	ipcMain.on("look:ready", (e) => { if (ours(e)) page = true; });
	// before it shows a question the page asks whether it still stands: after 3 seconds Windows' own box has asked it already
	ipcMain.on("look:seen", (e, id) => { const a = ours(e) ? asks.get(id) : null; a?.seen(); e.returnValue = !!a; });
	ipcMain.on("look:answer", (e, r) => { const a = ours(e) ? asks.get(r?.id) : null; if (a) a.done(Number.isInteger(r.at) && r.at >= 0 && r.at < a.count ? r.at : a.cancel); });
	handle("look:state", async () => state());
	handle("look:window", async (what) => { if (win && !win.isDestroyed() && Object.hasOwn(DO, what)) DO[what](); return true; });
	handle("look:keep", async (o) => {
		read();
		if (o?.theme === "light" || o?.theme === "dark") { kept.theme = o.theme; dress(o.theme); }
		if (typeof o?.reduced === "boolean") kept.reduced = o.reduced;
		write(); return true;
	});
}
module.exports = { register, options, attach, ask, placeFor };
