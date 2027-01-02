"use strict";
/* What the suite's page code (kit/suite.js) does not do by itself: the app's own menus, dialogs and notices open and close like the suite's, its canvases take
   their colours from look/app.css, and its keys rest while Settings or a list is open. Loaded before the app (assets/index-BarETlm1.js). */
(() => {
	const Look = window.Look, S = window.Suite, root = document.documentElement, body = document.body, L = window.look;
	const $ = (s, n = document) => n.querySelector(s);
	Look.loaded();

	// ---- colours and the theme. The canvases' colours are css variables; a change of theme fills them in anew and draws
	const filled = [], drawn = [];
	const light = () => root.classList.contains("light");
	Look.css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
	Look.font = Look.css("--sans");
	const fill = ([to, names]) => { const css = getComputedStyle(root); for (const [k, v] of Object.entries(names)) to[k] = css.getPropertyValue(v).trim(); return to; };
	/** colours({bg: ""}, {bg: "--tl-bg"}): fills the object now and after every change of theme. */
	Look.colours = (to, names) => { const f = [to, names]; filled.push(f); return fill(f); };
	/** Runs fn now, and again after a change of theme. */
	Look.onTheme = (fn, now = true) => { drawn.push(fn); if (now) fn(); };
	Look.light = light;
	let was = light();
	new MutationObserver(() => { if (light() === was) return; was = light(); filled.forEach(fill); for (const fn of drawn) fn(); }).observe(root, { attributes: true, attributeFilter: ["class"] });
	Look.theme = (t) => { root.classList.remove("dark", "light"); root.classList.add(t); return L?.keep({ theme: t }); };

	// ---- where a panel opens out of: what was pressed last
	let last = null;
	const from = (n) => { if (n) last = { n, r: n.getBoundingClientRect(), at: performance.now() }; };
	addEventListener("pointerdown", (e) => from(e.target.closest?.("button,select,label,.menu-item,.menu-title,.tab,.preset-tile,.take-row,.tl-row,.toast")), true);
	addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") from($(".menu-item.active") ?? document.activeElement?.closest?.("button,select")); }, true);
	// a click on a window button or the gear doesn't leave the keyboard there: Space and the arrows go on belonging to the timeline
	addEventListener("click", (e) => { const b = e.detail && e.target.closest?.(".lights button,#wfull,#gear"); if (b && b === document.activeElement) b.blur(); });
	const seenRect = (n) => { const r = n?.isConnected && n.getBoundingClientRect(); return r && r.width ? r : null; };
	const line = (G, h = 10) => { const m = (G.top + G.bottom) / 2, d = Math.min(h, G.height) / 2; return { left: G.left, right: G.right, top: m - d, bottom: m + d }; };

	// ---- pressed while it still opens: what is clipped away can't be pressed, so the press would go to whatever lies under the list. It opens at once instead and takes the press
	const finite = (a) => Number.isFinite(a.effect?.getComputedTiming().endTime);
	const opening = (n) => !n.closest(".leaving") && n.getAnimations().some((a) => a.playState === "running" && finite(a));
	let late = null, spent = false;
	addEventListener("pointerdown", (e) => {
		if (!e.isTrusted) return; // the one sent on below
		late = null; spent = false;
		if (e.button) return;
		const n = [...document.querySelectorAll(".menu-list:not([hidden]),.key-menu,body>.menu,.modal:not([inert])>.dialog")].filter(opening).pop(), r = n?.getBoundingClientRect();
		if (!n || (n.contains(e.target) && !n.matches(".dialog")) || e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom) return;
		e.preventDefault(); e.stopImmediatePropagation();
		n.getAnimations().filter(finite).forEach((a) => a.finish());
		const at = document.elementFromPoint(e.clientX, e.clientY), t = n.matches(".dialog") ? null : at; late = { t }; // a dialog may be a question nobody has read yet: the press only ends its opening, also where a button already shows
		if (!t || !n.contains(t)) return;
		const o = { bubbles: true, cancelable: true, composed: true, view: window, detail: 1, button: 0, buttons: 1, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey };
		t.dispatchEvent(new PointerEvent("pointerdown", { ...o, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary }));
		if (t.dispatchEvent(new MouseEvent("mousedown", o))) t.closest("button,input,textarea,select,[tabindex]")?.focus({ preventScroll: true });
	}, true);
	// the press began on something else, so the browser itself may send no click, or one to the wrong place: the release does it
	addEventListener("click", (e) => { if (spent && e.isTrusted && e.detail) { spent = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
	addEventListener("pointerup", (e) => {
		if (!late || !e.isTrusted) return;
		const { t } = late, at = document.elementFromPoint(e.clientX, e.clientY); late = null; spent = true;
		const b = t?.closest("button,.menu-item,.item,label") ?? t;
		if (b?.isConnected && at && b.contains(at)) b.click();
	}, true);

	// ---- a copy that closes in the page while the real one is gone at once
	const scrolls = new WeakMap();
	addEventListener("scroll", (e) => { if (e.target instanceof Element) scrolls.set(e.target, e.target.scrollTop); }, { capture: true, passive: true });
	function copy(node) {
		const c = node.cloneNode(true), a = [node, ...node.querySelectorAll("*")], b = [c, ...c.querySelectorAll("*")], tops = [];
		b.forEach((n, i) => {
			for (const x of [...n.attributes]) if (x.name.startsWith("data-") || x.name === "id") n.removeAttribute(x.name);
			if ("value" in a[i] && a[i].tagName !== "BUTTON") n.value = a[i].value;
			if (a[i].tagName === "CANVAS") n.getContext("2d")?.drawImage(a[i], 0, 0);
			if (scrolls.get(a[i])) tops.push([n, scrolls.get(a[i])]);
		});
		for (const n of c.querySelectorAll(".rim")) n.remove(); // the outline of something in it that was still opening would stand still in the copy
		c.inert = true; c.classList.add("leaving"); c.setAttribute("aria-hidden", "true");
		return [c, () => { for (const [n, y] of tops) n.scrollTop = y; }];
	}
	/* The kit draws the outline of a panel that opens or closes as an element of its own beside it (.rim), which goes when the movement is over. Whoever hides or takes away the panel before that
	   must end it, or the outline runs on without its panel. Asking the kit for a movement out of nothing ends the running one and starts none. */
	const still = (n) => S.outline(n, null);
	const MENU = ".menu-list,.key-menu,body>.menu";
	/** One menu at a time: every other one, the copies that close included, is gone at once. `keep`: the panels that stay. */
	function only(...keep) {
		for (const n of document.querySelectorAll(MENU)) if (!keep.includes(n)) { still(n); if (n.classList.contains("leaving")) n.remove(); }
	}
	/** Closes a list that is about to be hidden or taken away: a copy goes back into `to`, from as far as the list was open. */
	function ghost(node, to) {
		if (S.still() || !seenRect(node)) return still(node);
		const run = node.getAnimations().find((a) => a.playState === "running" && finite(a)), far = run?.currentTime ?? null; still(node);
		const r = node.getBoundingClientRect(), [c, scroll] = copy(node);
		Object.assign(c.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: "0", maxHeight: "none" });
		body.append(c); scroll();
		if (far !== null) { S.outline(c, to ?? line(r)); for (const n of [c, c.previousElementSibling]) for (const a of n.getAnimations()) if (finite(a)) a.currentTime = far; }
		S.outline(c, to ?? line(r), true).then(() => c.remove());
	}

	// ---- the menu bar's lists: they lie over the page, not in the glass bar, and open out of their title
	const holder = $("#menus");
	Look.menus = holder;
	const mark = (box, it) => {
		let hl = $(".hl", box); if (!hl) { hl = S.el("i", "hl"); hl.hidden = true; box.prepend(hl); }
		if (!it) { hl.hidden = true; return; }
		it.scrollIntoView({ block: "nearest" });
		if (hl.hidden) hl.style.transition = "none";
		hl.hidden = false; Object.assign(hl.style, { width: it.offsetWidth + "px", height: it.offsetHeight + "px", transform: `translate(${it.offsetLeft}px,${it.offsetTop}px)` });
		hl.offsetWidth; hl.style.transition = "";
	};
	Look.mark = mark;
	// A menu taller than its room is scrolled: an arrow at the edge says that there is more, and scrolls while the mouse is on it
	const arrows = new WeakMap();
	function more(list) {
		let a = arrows.get(list);
		if (!a) {
			const make = (dir) => {
				const n = S.el("i", `more ${dir < 0 ? "up" : "down"}`); n.setAttribute("aria-hidden", "true"); let last = 0;
				const go = (t) => { if (!n.matches(":hover") || n.hidden) { last = 0; return; } if (last) list.scrollTop += dir * Math.min(50, t - last) * .45; last = t; requestAnimationFrame(go); };
				n.addEventListener("pointerenter", () => { if (!last) requestAnimationFrame(go); });
				for (const type of ["pointerdown", "click"]) n.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation(); });
				return n;
			};
			a = { up: make(-1), down: make(1), see: () => { const y = list.scrollTop, end = list.scrollHeight - list.clientHeight; a.up.hidden = y < 2; a.down.hidden = y > end - 2; } };
			arrows.set(list, a); list.addEventListener("scroll", a.see, { passive: true });
		}
		list.prepend(a.up); list.append(a.down); list.classList.toggle("tall", list.scrollHeight > list.clientHeight + 1); a.see();
	}
	Look.openList = (list, title) => {
		only(list);
		Object.assign(list.style, { left: "0", top: "0", maxHeight: "" });
		const t = title.getBoundingClientRect(), top = Math.round(t.bottom + 4);
		Object.assign(list.style, { top: top + "px", maxHeight: innerHeight - top - 8 + "px" });
		// only now it has its bar for scrolling, which counts for the width
		Object.assign(list.style, { left: Math.round(Math.max(8, Math.min(t.left - 4, innerWidth - list.offsetWidth - 8))) + "px" });
		list.scrollTop = 0; more(list); mark(list, null); body.classList.add("listing"); S.outline(list, t);
	};
	/** A list beside the item of an open one that it belongs to: at its right, or at its left where there is no room. `again`: what is in it has changed. */
	Look.openBeside = (list, item, again) => {
		const y = list.scrollTop; if (again) still(list); else only(list, item.closest(".menu-list"));
		Object.assign(list.style, { left: "0", top: "0", maxHeight: innerHeight - 16 + "px", maxWidth: Math.min(460, innerWidth - 16) + "px" });
		const t = item.getBoundingClientRect(), w = list.offsetWidth, h = list.offsetHeight, right = t.right + 3, left = t.left - 3 - w;
		Object.assign(list.style, { left: Math.round(right + w <= innerWidth - 8 ? right : left >= 8 ? left : Math.max(8, innerWidth - 8 - w)) + "px", top: Math.round(Math.max(8, Math.min(t.top - 5, innerHeight - 8 - h))) + "px" });
		list.scrollTop = again ? y : 0; more(list); mark(list, null); if (!again) S.outline(list, t);
	};
	/** Closes it again; `now`: without the movement, because the whole menu goes or another one comes. */
	Look.shutBeside = (list, item, now) => { if (now) still(list); else ghost(list, item.getBoundingClientRect()); };
	Look.shutList = (list, title) => { body.classList.remove("listing"); ghost(list, title.getBoundingClientRect()); };
	/** The menu of a right click on a key: out of the place that was pressed. */
	Look.openAt = (m, x, y) => { only(m); more(m); S.outline(m, { left: x, right: x + 2, top: y, bottom: y + 2 }); };
	Look.shutAt = (m, x, y) => ghost(m, { left: x, right: x + 2, top: y, bottom: y + 2 });

	/** Every open list is closed: a question that comes on top must not leave the keyboard with one. */
	const LISTS = ".menu-list:not([hidden]),body>:is(.menu,.key-menu):not(.leaving)";
	Look.shutMenus = () => { for (let i = 0; i < 3 && $(LISTS); i++) body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })); };

	// ---- the app's dialogs (.modal > .dialog): dressed when they come, closed as a copy when they go
	const homes = new WeakMap();
	const DANGER = /^(Delete|Remove|Close It)$/;
	/** What a dialog holds: compared when somebody presses beside it. */
	const holds = (box) => [...box.querySelectorAll("input:not(.hk-search),textarea,select,.num,.hk-keys")].map((n) => (n.type === "checkbox" || n.type === "radio" ? n.checked : n.value ?? n.textContent)).join("\n");
	const came = new WeakMap();
	function dress(back) {
		const box = $(".dialog", back); if (!box) return;
		const title = $("h2", box), rows = $(".buttons", box), all = rows ? [...rows.querySelectorAll("button")] : [];
		box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); if (title) box.setAttribute("aria-label", title.textContent);
		const lone = all.length === 1 && all[0].textContent === "Close" ? all[0] : null;
		// Cancel first and the blue one at the right; the order the keys go through them stays
		if (!lone) { const n = all.length, main = [...box.querySelectorAll(".btn.primary")].some((b) => !rows?.contains(b)); /* one blue button is enough */ if (!$(".hk-gap", rows ?? box)) all.forEach((b, i) => { b.style.order = String(n - i); b.classList.toggle(DANGER.test(b.textContent) ? "danger" : "primary", i === 0 && !main); }); else { const save = all.find((b) => b.textContent === "Save"); if (save) { save.style.order = "9"; save.classList.add("primary"); } } }
		if (lone) { lone.classList.add("modal-close"); rows.classList.add("lone"); }
		else {
			const no = all.find((b) => b.textContent === "Cancel");
			if (!all.some((b) => b.textContent === "Close" || "leave" in b.dataset)) { // one way out is enough
			const x = S.btn("Close", "modal-close", () => leave(box, no)); box.append(x);
			x.addEventListener("keydown", (e) => { if (e.key === "Enter") e.stopPropagation(); }); // Enter on it closes; the dialog itself would take it for OK
			}
		}
		came.set(back, holds(box));
		const p = last && performance.now() - last.at < 1500 ? last : null, title0 = p?.n.closest?.(".menu-list") ? holder.titles?.get(p.n.closest(".menu-list")) : null;
		homes.set(back, () => seenRect(p?.n) ?? seenRect(title0));
		const at = p ? seenRect(p.n) ?? seenRect(title0) ?? p.r : null;
		S.outline(box, at && at.width ? at : line(box.getBoundingClientRect()));
		shade(back, 440, "normal");
	}
	/** Closes a dialog as its Cancel does, or Escape where it has none. */
	function leave(box, no = [...box.querySelectorAll(".buttons button")].find((b) => /^(Cancel|Close)$/.test(b.textContent) || "leave" in b.dataset)) {
		if (no && no.isConnected) no.click(); else box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
	}
	let ask = null;
	addEventListener("mousedown", (e) => {
		const back = e.target; if (!back.classList?.contains("modal")) return;
		e.preventDefault(); e.stopImmediatePropagation(); if (e.button) return; // the app's own handler closes on any button
		const box = $(".dialog", back), shut = () => { if (back.isConnected) leave(box); };
		if (!ask || holds(box) === came.get(back)) shut();
		else ask("Close this and lose what you typed?", "", ["Close It", "Keep Writing"], 1).then((v) => { if (v === "Close It") shut(); });
	}, true);
	const shade = (n, ms, direction) => { if (!S.still()) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: "cubic-bezier(.35,0,.15,1)", direction, fill: direction === "reverse" ? "both" : "none", pseudoElement: "::before" }); };
	function undress(back) {
		if (S.still() || !$(".dialog", back)) return;
		const [c, scroll] = copy(back); c.className = `modal-ghost leaving${back.classList.contains("quick") ? " quick" : ""}`; body.append(c); scroll();
		const box = $(".dialog", c); shade(c, 220, "reverse");
		S.outline(box, homes.get(back)?.() ?? line(box.getBoundingClientRect()), true).then(() => c.remove());
	}
	new MutationObserver((list) => {
		let any = false;
		for (const m of list) {
			for (const n of m.addedNodes) if (n.classList?.contains("modal")) { any = true; if (n.isConnected) dress(n); } else if (n.matches?.(".menu:not(.leaving)") && n.isConnected) only(n); // the kit's own lists come this way
			for (const n of m.removedNodes) if (n.matches?.(".menu,.key-menu") && !n.isConnected) still(n);
			for (const n of m.removedNodes) if (n.classList?.contains("modal") && !n.isConnected) { any = true; undress(n); }
		}
		body.classList.toggle("menued", !!$("body>.menu:not(.leaving),body>.key-menu:not(.leaving)"));
		if (any) { Look.behind(); place(); }
	}).observe(body, { childList: true });
	/** Only the dialog on top can be used. Also called by one that closes, before it gives the focus back. */
	Look.behind = () => {
		const open = [...body.children].filter((n) => n.classList.contains("modal")), top = open[open.length - 1];
		for (const n of [$(".chrome"), $(".scroller"), holder, ...open]) n.inert = !!top && n !== top;
	};

	const inSettings = () => body.classList.contains("settings");

	// ---- one of several: the suite's segmented control, its pill glides to the new choice
	Look.choose = (group, b) => { if (b && !b.classList.contains("on")) S.pick(group, b); };

	// ---- the open files: the light patch under the chosen one glides to the next. The strip is drawn anew on every change, so the patch is put back each time
	const seats = new WeakMap(), GLIDE = { duration: 440, easing: "cubic-bezier(.35,0,.15,1)" };
	Look.tabs = (strip) => {
		const on = $(".tab.on", strip), old = seats.get(strip), patch = old?.patch ?? S.el("i", "patch");
		if (!on) { seats.delete(strip); return; }
		strip.prepend(patch);
		const to = { left: on.offsetLeft, width: on.offsetWidth, id: on.dataset.tab };
		Object.assign(patch.style, { left: to.left + "px", width: to.width + "px" });
		const run = old?.run, p = run?.playState === "running" ? run.effect.getComputedTiming().progress ?? 1 : 1, mid = (k) => old.from[k] + (old.to[k] - old.from[k]) * p;
		const same = old?.to.id === to.id, from = old && (p < 1 ? { left: mid("left"), width: mid("width") } : same ? null : old.to), passed = same && p < 1 ? run.currentTime : 0;
		run?.cancel();
		const seat = { patch, to, from: to, run: null }; seats.set(strip, seat);
		if (!from || !to.width || S.still()) return;
		seat.from = passed ? old.from : from;
		seat.run = patch.animate([{ transform: `translateX(${seat.from.left - to.left}px)`, width: seat.from.width + "px" }, { transform: "none", width: to.width + "px" }], GLIDE);
		seat.run.currentTime = passed;
	};

	// ---- notices: the timeline's one line of news stands at the top right, over the 3D view, not over the ruler or the panels
	const box = S.el("div", "toasts"); box.setAttribute("role", "status"); body.append(box);
	const moved = []; // each notice's own record of where it stands
	const place = () => { settle(); moved.forEach((f) => f()); };
	// a dialog grows and shrinks with what is picked in it: what stood under it moves along
	let beside = null; const grows = new ResizeObserver(() => place());
	const besides = (dialog) => { if (dialog === beside) return; grows.disconnect(); beside = dialog; if (dialog) grows.observe(dialog); };
	function settle() {
		const v = seenRect($("#viewport")), bar = v && seenRect($(".vp-toolbar")), under = $(".chrome").getBoundingClientRect().bottom + 12;
		const put = (top, right) => { box.style.top = top + "px"; box.style.right = right + "px"; return box.getBoundingClientRect(); };
		box.style.setProperty("--room", (v ? Math.max(200, v.width - 24) : innerWidth - 32) + "px"); box.style.marginTop = "0";
		const w = put(under, v ? innerWidth - v.right + 12 : 16);
		besides(w.height ? $(".modal:not([inert])>.dialog") : null);
		if (!w.height) return;
		if (inSettings()) { put(innerHeight - w.height - 16, 16); return; } // the page's switches are at its right edge
		if (bar && w.left < bar.right + 8 && w.top < bar.bottom) box.style.marginTop = bar.bottom + 8 - w.top + "px";
		// never over a dialog: beside it, else under it, else above it
		const dialog = $(".modal:not([inert])>.dialog"), d = seenRect(dialog), over = (r) => r.left < d.right + 8 && r.right > d.left - 8 && r.top < d.bottom + 8 && r.bottom > d.top - 8;
		if (!d || !over(box.getBoundingClientRect())) return;
		box.style.marginTop = "0";
		const low = Math.max(d.bottom + 12, innerHeight - w.height - 16), fits = low + w.height <= innerHeight - 4;
		if (over(put(under, 16)) && (!fits || over(put(low, 16)))) put(4, Math.max(16, (innerWidth - w.width) / 2));
	}
	addEventListener("resize", place); addEventListener("laid", place); // the panels stand elsewhere (studio/dock.js)
	Look.holdNotice = (el) => {
		el.classList.add("toast"); box.prepend(el);
		const flat = (r) => ({ left: r.right - 6, right: r.right, top: r.top + r.height * .3, bottom: r.bottom - r.height * .3 });
		let said = "";
		new MutationObserver(() => {
			const now = el.textContent, before = said; said = now;
			if (now) { place(); if (!before) S.outline(el, flat(el.getBoundingClientRect())); shown = [now, el.getBoundingClientRect(), el.className]; }
			else if (before && shown && !S.still()) {
				const [text, r, cls] = shown, c = S.el("div", cls + " leaving", text); Object.assign(c.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", maxWidth: "none", zIndex: "300" });
				body.append(c); S.outline(c, flat(r), true).then(() => c.remove());
			}
		}).observe(el, { childList: true, characterData: true, subtree: true });
		let shown = null;
		moved.push(() => { if (shown && el.textContent) shown[1] = el.getBoundingClientRect(); }); // so it also closes there
	};
	/** While Claude takes a picture of the window nothing of the page's own news lies over it. */
	Look.clean = (on) => body.classList.toggle("snap", on);

	// ---- Settings, and the app's keys while it or a list is open
	/** Back from Settings; `now`: without the movement (Claude's picture of the window). */
	Look.leave = (now) => {
		if (inSettings()) S.settings(false);
		if (now === true) for (const a of document.getAnimations()) if (finite(a)) a.finish();
	};
	Look.rests = (e, isFile) => {
		if (Look.used(e)) return true;
		if (!S.busy()) return false;
		if ($("body>.menu:not(.leaving,.key-menu),.veil:not(.leaving)") || !inSettings() || !isFile) return true;
		Look.leave(); return false;
	};
	/** Settings' further cards: a file of ours adds a function that gives one. */
	Look.cards = [];
	S.init({ cards: Look.cards, settingsKey: true, onSettings: (on) => { body.classList.toggle("settings", on); place(); } });
	$("#tabs").addEventListener("click", Look.leave, true);
	const full = $("#wfull"), name = () => { if (Look.bound({ key: "F11", code: "F11", ctrl: false, shift: false, alt: false, target: null }) && full.title.includes(" (F11)")) for (const a of ["title", "aria-label"]) full.setAttribute(a, full.title.replace(" (F11)", "")); };
	new MutationObserver(name).observe(full, { attributes: true, attributeFilter: ["title"] });
	Look.named = name;
	L?.onWindow(() => dispatchEvent(new Event("resize")));

	/** A slider's blue part. */
	Look.range = (r) => r.style.setProperty("--p", ((r.value - r.min) / (r.max - r.min)) * 100 + "%");
	addEventListener("input", (e) => { if (e.target?.type === "range") Look.range(e.target); }, true);

	/** The app is there: main's questions are asked with its own message box. */
	Look.begin = (showMessage) => { ask = showMessage; L?.onAsk((q) => { Look.leave(); return showMessage(q.title, q.text, q.buttons, q.focus).then((v) => (v === null ? q.cancel : q.buttons.indexOf(v))); }); };
})();
