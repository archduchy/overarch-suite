"use strict";
/* Runs before anything is drawn: the theme's class, the way from the suite's page code (kit/suite.js, made for pywebview) to this window, and which keys stay the app's own. */
(() => {
	const root = document.documentElement, L = window.look, first = L?.start ?? { theme: "dark", reduced: false };
	root.classList.add(first.theme === "light" ? "light" : "dark");
	root.classList.toggle("oa-reduced", !!first.reduced);
	const api = {
		win_state: () => L.state(), win_min: () => L.window("min"), win_zoom: () => L.window("zoom"), win_close: () => L.window("close"),
		win_fullscreen: () => L.window("full"), win_theme: (t) => L.keep({ theme: t }), win_motion: (r) => L.keep({ reduced: !!r }),
		win_edit: (what) => L.edit(what),
		win_drag: () => null, win_frame: () => null // Windows itself moves and sizes the window (look/app.css: app-region)
	};
	if (L) window.pywebview = { api };
	const used = new WeakSet();
	let held = false;
	for (const t of ["pointerdown", "pointerup", "pointercancel", "blur"]) window.addEventListener(t, (e) => { held = t === "pointerdown" && e.isTrusted; }, true);
	window.Look = {
		/** Whether this PC never had the app open before: nothing was kept yet. */
		firstStart: localStorage.length === 0,
		/** Whether a key runs one of the app's own commands (commands.ts fills this in). */
		bound: () => false,
		plain: (e) => ({ key: e.key, code: e.code, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, target: e.target instanceof Element ? e.target : null }),
		/** A key the suite's code already used (Escape that closed Settings): the app leaves it alone. */
		used: (e) => used.has(e),
		/* F11 is Custom View 1 unless the owner gave it another key; Space on a list plays; Enter in a dialog's list is OK. */
		mine(e) {
			if (e.key === "F11") return Look.bound(Look.plain(e)) || !!document.querySelector(".hk-row.capturing");
			const list = e.target?.tagName === "SELECT", asked = !!e.target?.closest?.(".modal");
			return list && (asked ? e.key === "Enter" : e.key === " " && Look.bound(Look.plain(e)));
		}
	};
	const add = window.addEventListener;
	// only while kit/suite.js loads (look.js takes this away again): its key listeners pass over the keys above
	window.addEventListener = function (type, fn, o) {
		if (type !== "keydown") return add.call(window, type, fn, o);
		return add.call(window, type, (e) => {
			if (Look.mine(e) || (held && e.key === "Escape")) return; // Escape in the middle of a drag belongs to the drag, not to full screen
			const busy = () => window.Suite.busy() || document.body.classList.contains("fs"), was = e.key === "Escape" && busy();
			fn(e);
			if (was && (e.defaultPrevented || !window.Suite.busy())) used.add(e);
		}, o);
	};
	Look.loaded = () => { delete window.addEventListener; if (window.addEventListener !== add) window.addEventListener = add; };
})();
