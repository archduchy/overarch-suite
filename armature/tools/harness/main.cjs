// Hidden test host for R6 Animator. Runs inside the test runtime (test-runs/runtime/electron.exe), never the real app.
// Env: R6T_APP = folder of the app to load, R6T_SCRIPT = test script, R6T_OUT = folder for results.
// The window is never shown to the owner, dialogs are answered from a queue and the clipboard is a variable.
const Module = require("module");
const path = require("path");
const fs = require("fs");
const electron = require("electron");
const { app } = electron;
// A page that is not on screen gets full priority, so that it loads and draws.
for (const s of ["disable-renderer-backgrounding", "disable-backgrounding-occluded-windows", "disable-background-timer-throttling"]) app.commandLine.appendSwitch(s);
// Nothing a test plays may be heard on this PC; levels, waveforms and recordings are worked out in the page and stay as they are
app.commandLine.appendSwitch("mute-audio");
const OUT = process.env.R6T_OUT;
const results = { script: path.basename(process.env.R6T_SCRIPT || ""), app: process.env.R6T_APP, checks: [], notes: [], console: [], error: null };
// The first end counts: after a time limit the window is closed, and what the test then says about it ("Object has been destroyed") is no fault of the program
let over = false;
const finish = (code) => {
	if (over) return; over = true;
	fs.mkdirSync(OUT, { recursive: true });
	fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(results, null, 1));
	app.exit(code);
};
const LIMIT = Number(process.env.R6T_LIMIT || 90000);
let stage = "no window yet";
// What a test provokes on purpose, named by the test: h.allow(/the whole message/), h.expectCrash()
const allowed = []; let mayCrash = false;
const failure = (name, got) => results.checks.push({ name, ok: false, got });
setTimeout(() => { results.error = `time limit ${LIMIT} ms (${stage})`; finish(3); }, LIMIT);
process.on("uncaughtException", (e) => { results.error = "main: " + (e.stack || e); finish(4); });
process.on("unhandledRejection", (e) => { results.error = "main unhandled rejection: " + (e && e.stack || e); finish(4); });

const queue = { open: [], save: [], box: [] };
const seen = { open: [], save: [], box: [], gone: [] };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const dialog = new Proxy(electron.dialog, {
	get(t, k) {
		if (k === "showOpenDialog") return async (...a) => { seen.open.push(a[a.length - 1]); const p = queue.open.shift(); return p ? { canceled: false, filePaths: [].concat(p) } : { canceled: true, filePaths: [] }; };
		if (k === "showSaveDialog") return async (...a) => { seen.save.push(a[a.length - 1]); const p = queue.save.shift(); return p ? { canceled: false, filePath: p } : { canceled: true, filePath: undefined }; };
		if (k === "showMessageBox") return async (...a) => { const o = a[a.length - 1]; seen.box.push({ message: o.message, detail: o.detail, buttons: o.buttons, windows: true }); if (o.signal) o.signal.addEventListener("abort", () => seen.gone.push(o.message)); const v = queue.box.shift(); const r = typeof v === "function" ? await v(o) : v; return { response: r ?? o.cancelId ?? 0, checkboxChecked: false }; };
		return t[k];
	}
});
let clip = "";
const clipboard = { writeText: (s) => { clip = s; }, readText: () => clip };
let win = null;
class HiddenWindow extends electron.BrowserWindow {
	constructor(o) {
		super({ ...o, x: -32000, y: -32000, show: false, focusable: false, skipTaskbar: true, enableLargerThanScreen: true, webPreferences: { ...o.webPreferences, backgroundThrottling: false } });
		win = this;
		this.webContents.on("console-message", (e) => { const said = String(e.message ?? ""); if (results.console.length < 60) results.console.push(`${e.level ?? ""}: ${said.slice(0, 400)}`); if (e.level === "error" && !allowed.some((x) => x.test(said))) failure("no errors in the window", said.slice(0, 400)); });
		this.webContents.on("render-process-gone", (_e, d) => { if (!mayCrash) failure("the page's process stays", `${d.reason}, exit code ${d.exitCode}, ${stage}`); });
		const post = this.webContents.send.bind(this.webContents);
		this.webContents.send = (ch, ...a) => { post(ch, ...a); if (ch === "look:ask") answerInPage(a[0]); };
		this.showInactive();
		this.setPosition(-32000, -32000);
	}
	// raised: how the window was brought up again (low = the test says it is minimised)
	low = false; raised = [];
	focus() { this.raised.push("focus"); } show() {} restore() { this.low = false; this.raised.push("restore"); }
	isMinimized() { return this.low; }
	// these would put the window on the owner's screen: only noted, with the state and the events the app hears. The real thing: tools/look/window.cjs
	did = []; big = false; whole = false;
	minimize() { this.did.push("minimize"); }
	maximize() { this.did.push("maximize"); this.big = true; this.emit("maximize"); }
	unmaximize() { this.did.push("unmaximize"); this.big = false; this.emit("unmaximize"); }
	setFullScreen(on) { this.did.push("fullscreen " + on); this.whole = on; this.emit(on ? "enter-full-screen" : "leave-full-screen"); }
	isMaximized() { return this.big; }
	isFullScreen() { return this.whole; }
}
// The questions main asks in the page (look/look.js) take their answer from queue.box too, by a real click on that button. queue.page = true: the test answers itself.
async function answerInPage(q) {
	seen.box.push({ message: q.text, buttons: q.buttons, title: q.title }); if (queue.page) return;
	const v = queue.box.shift(), at = (typeof v === "function" ? await v() : v) ?? q.cancel ?? 0, sel = `[data-dialog="message"] [data-message=${JSON.stringify(q.buttons[at])}]`;
	try { if (!await live.until(`!!document.querySelector(${JSON.stringify(sel)})`)) throw new Error("the question never came: " + q.text); await live.press(sel); } catch (e) { failure("a question of the app is answered", e.message); }
}
let live = null;
const fake = new Proxy(electron, { get(t, k) { return k === "BrowserWindow" ? HiddenWindow : k === "dialog" ? dialog : k === "clipboard" ? clipboard : t[k]; } });
const load = Module._load;
Module._load = function (id, ...r) { return id === "electron" ? fake : load.call(this, id, ...r); };

const VK = { Enter: 13, Escape: 27, Backspace: 8, Tab: 9, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, " ": 32 };
const CODE = { " ": "Space", "[": "BracketLeft", "]": "BracketRight", "=": "Equal", "-": "Minus", ";": "Semicolon", ",": "Comma", ".": "Period", "/": "Slash" };
const SHIFTED = { 1: "!", 2: "@", 3: "#", 4: "$", 5: "%", "=": "+", "-": "_" };
function helper() {
	const dbg = win.webContents.debugger;
	const send = (m, p) => dbg.sendCommand(m, p);
	const mods = (s) => (s.includes("Alt") ? 1 : 0) | (s.includes("Ctrl") ? 2 : 0) | (s.includes("Shift") ? 8 : 0);
	const h = {
		win, queue, seen, nap, send, results, fs, path, electron,
		clip: () => clip,
		js: (code) => win.webContents.executeJavaScript(code, true),
		// key("Ctrl+Shift+a"), key("F9"), key(" ")
		async key(chord, times = 1, o = {}) {
			const parts = chord === "+" ? ["+"] : chord.split("+");
			let k = parts.pop();
			const m = mods(parts);
			let key = k, code = CODE[k] ?? k, vk = VK[k] ?? 0;
			if (/^[a-z]$/i.test(k)) { key = m & 8 ? k.toUpperCase() : k.toLowerCase(); code = "Key" + k.toUpperCase(); vk = k.toUpperCase().charCodeAt(0); }
			else if (/^\d$/.test(k)) { key = m & 8 ? SHIFTED[k] ?? k : k; code = "Digit" + k; vk = k.charCodeAt(0); }
			else if (/^F\d+$/.test(k)) vk = 111 + Number(k.slice(1));
			else if (m & 8 && SHIFTED[k]) key = SHIFTED[k];
			const text = key.length === 1 && !(m & 3) ? key : k === "Enter" ? "\r" : undefined;
			for (let i = 0; i < times; i++) {
				await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", modifiers: m, key, code, windowsVirtualKeyCode: vk, text, autoRepeat: !!o.repeat && i > 0 });
				if (!o.repeat) await send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: m, key, code, windowsVirtualKeyCode: vk });
			}
			if (o.repeat) await send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: m, key, code, windowsVirtualKeyCode: vk });
			await nap(o.wait ?? 40);
		},
		type: async (s) => { await send("Input.insertText", { text: s }); await nap(20); },
		async mouse(type, x, y, o = {}) {
			await send("Input.dispatchMouseEvent", { type, x, y, button: o.button ?? (type === "mouseMoved" && !o.down ? "none" : "left"), buttons: type === "mouseReleased" ? 0 : o.down || type === "mousePressed" ? { left: 1, right: 2, middle: 4 }[o.button ?? "left"] : 0, clickCount: o.count ?? (type === "mouseMoved" ? 0 : 1), modifiers: mods(o.mods ?? ""), deltaX: o.dx, deltaY: o.dy });
		},
		async click(x, y, o = {}) {
			await h.mouse("mouseMoved", x, y, { mods: o.mods });
			for (let c = 1; c <= (o.count ?? 1); c++) { await h.mouse("mousePressed", x, y, { ...o, count: c }); await h.mouse("mouseReleased", x, y, { ...o, count: c }); }
			await nap(o.wait ?? 60);
		},
		// during(): run while the button is still held
		async drag(a, b, o = {}) {
			const n = o.steps ?? 8;
			await h.mouse("mouseMoved", a[0], a[1], { mods: o.mods }); await nap(40);
			await h.mouse("mousePressed", a[0], a[1], o); await nap(20);
			for (let i = 1; i <= n; i++) { await h.mouse("mouseMoved", a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, { ...o, down: true }); await nap(o.gap ?? 16); }
			if (o.during) await o.during();
			await h.mouse("mouseReleased", b[0], b[1], o); await nap(60);
		},
		// the middle of the first element matching a selector (optionally the one whose text matches)
		at: async (sel, text = null, i = 0) => (await h.settled(), h.js(`(()=>{const l=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>${text === null ? "true" : `e.textContent.trim()===${JSON.stringify(text)}`});const e=l[${i}];if(!e)return null;e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`)),
		// menus, dialogs and notices have finished opening
		settled: () => h.until(`!document.getAnimations().some((a)=>a.playState==="running"&&a.effect?.target?.closest?.(".modal,.veil,.menu-list,.key-menu,.menu,.toast,.rim"))`, 1500),
		// an entry of a closed list beside the open menu: its list is opened first, as a hand has to
		async beside(sel) { const key = await h.js(`(()=>{const l=document.querySelector(${JSON.stringify(sel)})?.closest(".menu-sub-list[hidden]"),b=l&&document.querySelector('[data-opens="'+l.dataset.sub+'"]');return b?.offsetParent?l.dataset.sub:null})()`); if (key) { await h.press(`[data-opens="${key}"]`); await h.nap(120); } },
		async press(sel, text = null, i = 0, o = {}) { if (/data-command/.test(sel)) await h.beside(sel); const p = await h.at(sel, text, i); if (!p) throw new Error(`not on the page: ${sel} ${text ?? ""}`); await h.click(p[0], p[1], o); return p; },
		// opens rows that are folded at first ([data-fold], studio/fold.js)
		async unfold(key) { const b = `[data-fold-rows="${key}"]`; if (await h.js(`document.querySelector(${JSON.stringify(b)})?.getAttribute("aria-expanded")==="false"`)) await h.press(b); },
		doc: () => h.js("JSON.parse(JSON.stringify(__animator.store.doc))"),
		st: () => h.js("(()=>{const s=__animator.store;return {time:s.time,dirty:s.dirty,sel:JSON.parse(JSON.stringify(s.selection)),undo:s.canUndo(),redo:s.redoSteps().length,tabs:__animator.tabs.list(),path:__animator.file.path(),title:document.title}})()"),
		// run code that gets the page's store: h.store("s.setTime(0.5)")
		store: (code) => h.js(`(()=>{const s=__animator.store;const r=(()=>{${code}})();return r===undefined?null:JSON.parse(JSON.stringify(r))})()`),
		modal: () => h.js(`(()=>{const m=[...document.querySelectorAll(".modal")];return m.map(x=>x.innerText)})()`),
		notice: () => h.js(`[...document.querySelectorAll(".tl-notice,[data-notice]")].map(e=>e.textContent).join("|")`),
		async until(code, ms = 5000) { const t = Date.now(); while (Date.now() - t < ms) { if (await h.js(code)) return true; await nap(50); } return false; },
		async shot(name) { const img = await win.webContents.capturePage(); fs.mkdirSync(OUT, { recursive: true }); const f = path.join(OUT, name + ".png"); fs.writeFileSync(f, img.toPNG()); return f; },
		// one MCP tool call over the app's own local port; the key never leaves this process
		async mcp(name, args = {}, raw = false) {
			const t0 = Date.now(); while (!globalThis.__r6mcp && Date.now() - t0 < 5000) await nap(50);
			const { port, token } = globalThis.__r6mcp;
			const body = name === "tools/list" ? { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } : { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
			const r = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
			const text = await r.text();
			const line = text.startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:")) ?? "").slice(5);
			let j; try { j = JSON.parse(line); } catch { return { status: r.status, text }; }
			if (raw || name === "tools/list") return { status: r.status, ...j };
			const c = j.result?.content ?? [];
			return { status: r.status, isError: j.result?.isError ?? !!j.error, text: c.filter((x) => x.type === "text").map((x) => x.text).join("\n") || JSON.stringify(j.error ?? null), images: c.filter((x) => x.type === "image").length, imageData: c.find((x) => x.type === "image")?.data };
		},
		check(name, ok, got) { results.checks.push({ name, ok: !!ok, got }); },
		allow: (message) => allowed.push(message), expectCrash: () => { mayCrash = true; },
		note: (x) => results.notes.push(x),
	};
	return h;
}
app.on("browser-window-created", (_e, made) => {
	if (stage !== "in the test") { // a test may open a window of its own
		stage = "page loading";
		made.webContents.once("did-finish-load", async () => {
			try {
				stage = "page loaded, attaching";
				win.webContents.debugger.attach("1.3");
				await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
				const h = live = helper(); stage = "waiting for the app to be ready";
				if (!await h.until("window.__animator && window.__animator.ready", 120000)) throw new Error("the page never became ready");
				stage = "in the test";
				await require(process.env.R6T_SCRIPT)(h);
				if (!results.checks.length && path.basename(path.dirname(process.env.R6T_SCRIPT)) === "tests") failure("the test checks something");
				finish(results.checks.every((c) => c.ok) ? 0 : 1);
			} catch (e) { results.error = String(e && e.stack || e); finish(2); }
		});
	}
});
// a test that wants something to be there before the app starts (files, words of the command line): module.exports.before
require(process.env.R6T_SCRIPT).before?.({ OUT, dir: process.env.R6ANIM_DIR, fs, path });
require(path.join(process.env.R6T_APP, "out/main/index.js"));
