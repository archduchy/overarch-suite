"use strict";
// Armature without a window, for Claude: `Armature.exe --background`. Nothing shows, not in the taskbar either; what the owner had open, their copies of unsaved work and the window's place are not touched.
// It ends by itself when nobody has asked anything for a while. When the owner starts Armature meanwhile, this one goes at once and an ordinary one opens. docs/140-contract.md, 0.
const FLAG = "--background", IDLE = 10 * 60000, LOOK = 15000;
/** What the hidden page hears instead of what the owner had open and left behind. */
const QUIET = { "session:start": () => ({ files: [], active: -1, view: null, held: [], damaged: false, unkept: false }), "session:asked": () => [], "session:opened": () => undefined, "session:keep": () => undefined, "recovery:start": () => ({ went: [], left: [] }), "recovery:shown": () => undefined };
const NO_WINDOW = "Armature runs without a window now, so there is nothing to see and nobody to ask. Open Armature first.";

/** o: { argv, app (Electron's), busy() (an export or Blender at work), stop() (ends what runs beside it), now, idle } */
function createBackground({ argv, app, busy, stop, now = Date.now, idle = IDLE }) {
	const on = argv.includes(FLAG); let last = now(), active = 0, timer = null, gone = false, handed = "", closing = false; // gone: it is ending; handed: who has taken over, "claude" (one without a window) or "owner"
	const look = () => { if (gone || active || busy()) { last = now(); return; } if (now() - last >= idle) { gone = true; clearInterval(timer); app.quit(); } };
	if (on) { timer = setInterval(look, LOOK); timer.unref?.(); }
	return {
		on, NO_WINDOW, look,
		/** What createWindow adds: no window, but a page at full speed. */
		window: on ? { show: false, skipTaskbar: true } : {}, page: on ? { backgroundThrottling: false } : {},
		/** `handle` for the parts that keep what the owner had open. */
		quiet: (handle) => (name, fn) => handle(name, on && Object.hasOwn(QUIET, name) ? async () => QUIET[name]() : fn),
		/** A question of Claude's has come; the function it gives is called when it is answered. */
		asked() { active++; last = now(); let open = true; return () => { if (open) { open = false; active--; last = now(); } }; },
		/** The program was started once more. True: nothing more to do here. */
		again(other, cwd) {
			const quiet = (other ?? []).includes(FLAG), ending = closing || gone; // also while it is ending: the start that came in just then would open nothing
			if (quiet && !ending) return true; if (!on && !closing) return false; if (handed === "owner" || quiet && handed) return true;
			gone = true; handed = quiet ? "claude" : "owner"; clearInterval(timer);
			// the switches this one was started with (another settings folder in a test), and the files the owner opens. An owner's start after Claude's brings one more, and that one takes the place of the other
			const path = require("node:path"), files = quiet ? [] : other.slice(1).filter((a) => typeof a === "string" && !a.startsWith("-")).map((a) => path.resolve(typeof cwd === "string" ? cwd : ".", a));
			try { stop(); } catch (e) { console.warn("background:", e.message); } app.relaunch({ args: [...argv.slice(1).filter((a) => a.startsWith("-") && a !== FLAG), ...quiet ? [FLAG] : [], ...files] }); if (on) app.exit(0); return true;
		},
		/** The window is going (its close was accepted; until it is gone takes up to half a second), or gone: a start that comes in from now on gets a program of its own, once this one has gone. */
		closing() { closing = true; },
		/** The server could not start, or the page broke: nobody can ask anything here. */
		useless() { if (on && !gone) { gone = true; clearInterval(timer); app.quit(); } }
	};
}
module.exports = { createBackground, FLAG, IDLE };
