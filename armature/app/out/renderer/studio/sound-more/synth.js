// The page "Synth" (docs/180-synth.md): a category, its large sliders, the sound at once; under "All Settings" every layer, effect and number of it. The sounds are made in synth-worker.js, so the window is never held.
// Nothing here changes the document before the sound is added, so the page has its own way back: every finished change is a try, and Back goes through them.
import { app } from "../app.js";
import { el, button, iconButton, press, choice, select, fill, nameField, toPos, fromPos, rounded } from "../sound-fx-panel.js";
import { RATE } from "../../../shared/sound.mjs";
import { asleep, FX, GROUPS, LIMITS, MASTER, paramAt, paramsOf, readRecipe, ROLES, SOURCES, valueAt, VERSION, withSource, fxOf } from "../../../shared/sound-more/synth-list.mjs";
import { isKnown, KINDS, startOf } from "../../../shared/sound-more/synth-kinds.mjs";
import { addFx, addLayer, BIG, copyLayer, dice, dropLayer, mutate, setFx, setLayer, variations, withBig, withLock, withSeed, withSet } from "../../../shared/sound-more/synth-dice.mjs";
import { addToKind, putInPlace } from "../../../shared/sound-more/synth-edit.mjs";

const POINTS = 600, PATIENCE = 300, TRIES = 200, newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] % LIMITS.seed, INK = { bg: "", mid: "", wave: "", now: "" };
let coloured = false;

// --- the worker ---
/** A sound can take 10 s, so it is made in the worker and nowhere else. `live(recipe, only)`: only the newest of these is wanted; the ones it overtakes give null, and one that is being made is stopped once it has had PATIENCE ms. `sure(recipe)`: made in any case, one after the other. Both give { channels, frames, silent, outline }. */
function createMaker() {
	let worker = null, job = 0, now = null, next = null, clock = 0, hidden = false; const line = [];
	const end = () => { clearTimeout(clock); clock = 0; worker?.terminate(); worker = null; }, done = (give) => { const n = now; now = null; clearTimeout(clock); clock = 0; give(n); turn(); };
	const start = () => { const w = worker = new Worker(new URL("./synth-worker.js", import.meta.url), { type: "module" }); w.onmessage = ({ data: d }) => { if (worker === w && now?.job === d.job) done((n) => d.result ? n.yes(d.result) : n.no(new Error(d.wrong))); }; w.onerror = (e) => { e.preventDefault(); if (worker !== w) return; end(); if (now) done((n) => n.no(new Error(`the worker failed: ${e.message || "it could not be loaded"}`))); }; };
	const turn = () => { if (now) return; now = line.shift() ?? next; if (now === next) next = null; if (!now) { if (hidden) end(); return; } now.since = performance.now(); try { if (!worker) start(); worker.postMessage({ job: now.job, ...now.what }); } catch (e) { done((n) => n.no(e)); } };
	/** A short sound is let finish, so the picture follows a slider; a long one that nobody waits for any more goes, and its worker with it. */
	const overtake = () => { if (!now?.live || !next || clock) return; clock = setTimeout(() => { clock = 0; end(); done((n) => n.yes(null)); }, Math.max(0, PATIENCE - (performance.now() - now.since))); };
	const wish = (recipe, only, live) => { const n = { job: ++job, live, what: { recipe, only, points: POINTS } }; n.promise = new Promise((yes, no) => { n.yes = yes; n.no = no; }); hidden = false; return n; };
	return {
		live(recipe, only = null) { next?.yes(null); const n = next = wish(recipe, only, true); turn(); overtake(); return n.promise; }, sure(recipe) { const n = wish(recipe, null, false); line.push(n); turn(); return n.promise; },
		/** The page is hidden: what was only to be seen or heard is stopped; what goes into the document is still made, then the worker ends. */
		rest() { hidden = true; next?.yes(null); next = null; if (now?.live) { end(); done((n) => n.yes(null)); } else if (!now) end(); }
	};
}

// --- a value of the recipe ---
/** How fine it is shown and how far one pixel of dragging goes. */
function fine([, , least, most, , unit, how]) {
	const decimals = how === "whole" || unit === "%" || unit === "ct" ? 0 : unit === "Hz" ? least < 1 ? 2 : least < 1000 && most <= 200 ? 1 : 0 : unit === "ms" ? least < .5 && most < 100 ? 2 : most <= 250 ? 1 : 0 : ["st", "dB", "oct", "/s"].includes(unit) ? 1 : most - least > 50 ? 0 : 2; return { decimals, step: Math.max(10 ** -decimals, rounded((most - least) / 400, decimals)) };
}
/** One line: name, slider, number, lock. `to.move(v)` while it moves, `to.end()` when it is let go. */
function line(p, { value, rest = p[4], move, end, lock = null, locked = false }) {
	const [key, label, least, most, , unit, how, tip] = p, box = el("div", "sy-line"), name = el("span", "sp-label", label), isList = Array.isArray(how); name.title = tip ?? label; box.dataset.param = key; box.append(name); let set;
	if (isList) { const s = select(label, how.map((t, i) => [String(i), t]), (v) => { move(Number(v)); end(); }); s.title = tip ?? label; set = (v) => { s.value = String(v); }; box.append(s); }
	else {
		const log = how === "log", { decimals, step } = fine(p), r = el("input"), show = (v) => { r.value = String(Math.round(toPos(v, least, most, log) * 1000)); window.Look.range(r); }, all = (v) => { show(v); n.set(v); move(v); };
		const n = app.numberField({ value, step, decimals, suffix: unit ? ` ${unit}` : "", min: least, max: most, rest: () => rest, onScrubStart() {}, onScrubEnd: end, onScrubCancel: end, onChange: all, onEditStart: () => (v) => { all(v); end(); } }); n.el.title = `${tip ?? label}. Double-click the slider for the first value`; n.el.setAttribute("aria-label", label);
		r.type = "range"; r.min = "0"; r.max = "1000"; r.step = "1"; r.title = tip ?? label; r.setAttribute("aria-label", label); r.addEventListener("input", () => { const v = Math.min(most, Math.max(least, rounded(fromPos(r.value / 1000, least, most, log), decimals))); n.set(v); move(v); }); r.addEventListener("change", end); r.addEventListener("dblclick", () => { all(rest); end(); }); r.addEventListener("pointerup", () => r.blur());
		set = (v) => { show(v); n.set(v); }; const w = el("div", "sp-slider"); w.append(r, n.el); box.append(w);
	}
	if (lock) { const b = iconButton("lock", locked ? `${label} is locked: the dice and the large sliders leave it alone` : `Lock ${label}, so the dice and the large sliders leave it alone`, () => lock(!b.classList.contains("on")), "sy-lock"); press(b, locked); box.append(b); } set(value); return { el: box, set };
}

// --- the picture of the sound ---
function createWave(run) {
	if (!coloured) { coloured = true; window.Look.colours(INK, { bg: "--sp-plot", mid: "--sp-zero", wave: "--sv-wave-1", now: "--sv-cti" }); } const c = el("canvas", "sy-wave"); c.title = "The sound. Click to hear it from there"; c.setAttribute("role", "img"); c.setAttribute("aria-label", "Waveform of the sound"); let lows = null, at = null, wait = false;
	const draw = () => {
		wait = false; const w = c.clientWidth, h = c.clientHeight, k = window.devicePixelRatio || 1; if (!w || !h) return; const W = Math.round(w * k), H = Math.round(h * k); if (c.width !== W) c.width = W; if (c.height !== H) c.height = H; const x = c.getContext("2d"); x.fillStyle = INK.bg; x.fillRect(0, 0, W, H); x.fillStyle = INK.mid; x.fillRect(0, Math.round(H / 2), W, 1);
		if (lows) { const n = lows.length / 2, y = (v) => H / 2 - v * (H / 2 - 2 * k); x.fillStyle = INK.wave; for (let i = 0; i < W; i++) { const a = Math.floor(i * n / W), b = Math.max(a + 1, Math.ceil((i + 1) * n / W)); let lo = 0, hi = 0; for (let j = a; j < b && j < n; j++) { lo = Math.min(lo, lows[2 * j]); hi = Math.max(hi, lows[2 * j + 1]); } const top = y(hi), low = y(lo); x.fillRect(i, top, 1, Math.max(1, low - top)); } } if (at !== null) { x.fillStyle = INK.now; x.fillRect(at * W - k / 2, 0, Math.max(1, 1.5 * k), H); }
	}, soon = () => { if (!wait) { wait = true; requestAnimationFrame(draw); } };
	c.addEventListener("click", (e) => { const r = c.getBoundingClientRect(); run((e.clientX - r.left) / r.width); }); new ResizeObserver(soon).observe(c); window.Look.onTheme(soon, false); return { el: c, sound(o) { lows = o; soon(); }, now(u) { at = u; soon(); } };
}

// --- the page ---
function create(host, hub) {
	let recipe = startOf("punch"), made = null, editing = null, seen = false, loud = true, tries = [recipe], spot = 0, side = "a", other = recipe, from = null, open = null, stopAt = 0, moving = 0, asked = 0, slow = 0, building = null, amount = 30, working = false; const maker = createMaker();
	const files = () => hub.sound()?.files ?? [], chosen = () => { const s = hub.sound(), l = s ? s.clips.filter((c) => hub.selection.has(c.id)) : []; return l.length === 1 && l[0].file !== null ? l[0] : null; }, mine = (id) => { const f = files().find((x) => x.id === id); return f?.made?.by === "synth" ? f : null; };

	// --- what is heard ---
	function play(part = 0) {
		if (!made || made.silent) return; const t0 = performance.now(), long = made.frames / RATE * 1000; hub.preview({ channels: made.channels, frames: made.frames }, { from: Math.round(part * made.frames) }); stopAt = t0 + long * (1 - part); playButton.textContent = "Stop"; cancelAnimationFrame(moving);
		const step = (t) => { if (!stopAt) return; if (t >= stopAt) return silence(false); wave.now(Math.min(1, part + Math.max(0, t - t0) / long)); moving = requestAnimationFrame(step); }; moving = requestAnimationFrame(step);
	}
	function silence(end = true) { if (!stopAt) return; stopAt = 0; cancelAnimationFrame(moving); playButton.textContent = "Play"; wave.now(null); if (end) hub.endPreview(); }
	/** Has the sound made as the recipe says now. `hear`: and played. `only`: one layer of it, just to listen. */
	function build(hear, only = null) { const p = building = work(hear, only); return p; }
	async function work(hear, only) {
		const r = recipe, n = ++asked, newest = () => n === asked; page.setAttribute("aria-busy", "true"); slow ||= setTimeout(() => say("Making the sound…"), 200); let got = null, wrong = null; try { got = await maker.live(r, only); } catch (e) { wrong = e; console.error(`Synth: ${e.message}`); }
		if (newest()) { page.removeAttribute("aria-busy"); clearTimeout(slow); slow = 0; } if (wrong) { if (newest()) say("This sound could not be made. Go back one try."); return; } if (!got) return;
		if (only) { if (newest()) { silence(); hub.preview({ channels: got.channels, frames: got.frames }); if (made?.recipe === recipe) tell(); else void build(false); } return; } made = { recipe: r, ...got }; wave.sound(got.outline); if (newest()) tell(); if (hear && seen && recipe === r) { silence(); play(); }
	}
	const tell = () => say(made.silent ? "Nothing is heard: every layer is off or silent." : `${(made.frames / RATE).toFixed(2)} s, ${made.channels.length === 1 ? "mono" : "stereo"}`);

	const say = (t) => { state.textContent = t; };

	// --- changing it ---
	/** While something moves: the picture follows. `settle` keeps it as a try and plays it. */
	function move(r) { recipe = r; void build(false); }
	function settle() { from = null; if (recipe !== tries[spot]) { tries = [...tries.slice(0, spot + 1), recipe].slice(-TRIES); spot = tries.length - 1; } show(); void build(loud); }
	const put = (r) => { recipe = r; settle(); }, go = (by) => { const n = spot + by; if (n < 0 || n >= tries.length) return; spot = n; recipe = tries[n]; from = null; show(); void build(loud); };
	/** What a movement starts from: each of its steps is counted from there, so going back and forth leaves nothing behind. */
	const start = () => from ??= recipe;

	// --- the top ---
	const kind = select("Category", Object.entries(KINDS).map(([k, v]) => [k, v.name]), (k) => put({ ...startOf(k), seed: recipe.seed })), style = select("Which one of this category", [], (s) => put(startOf(recipe.kind, s)));
	const edit = button("btn sp-small", "Open Chosen Clip", "Opens the chosen clip's recipe, to change that sound", () => { const c = chosen(); if (c) openClip(c); }), top = el("div", "sp-acts sy-top"); top.append(kind, style, edit);
	const wave = createWave((u) => { silence(); play(u); }), state = el("p", "sp-hint sy-state"); state.setAttribute("role", "status");
	const playButton = button("btn primary sp-small sy-play", "Play", "Plays the sound; again stops it", () => { if (stopAt) silence(); else if (made?.recipe === recipe) play(); else void build(true); }), auto = button("btn sp-small", "Play at Once", "Plays the sound after every change", () => { loud = !loud; press(auto, loud); if (!loud) silence(); }); press(auto, loud);
	const roll = button("btn sp-small", "Dice", "Another sound of this category. What is locked stays", () => put(dice(recipe, newSeed()))), mix = button("btn sp-small", "Mutate", "A little different from what it is now", () => put(mutate(recipe, amount, newSeed())));
	const much = app.numberField({ value: amount, step: 1, decimals: 0, suffix: " %", min: 1, max: 100, rest: () => 30, onScrubStart() {}, onScrubEnd() {}, onScrubCancel() {}, onChange: (v) => { amount = v; }, onEditStart: () => (v) => { amount = v; } }); much.el.title = "How far Mutate goes"; much.el.setAttribute("aria-label", "How far Mutate goes");
	const back = iconButton("back", "Back to the try before", () => go(-1)), ahead = iconButton("next", "The try after this one", () => go(1)), count = el("span", "sp-label sy-count"); count.title = "Which try this is";
	const sides = choice("Compare two sounds", [["a", "A", "The first of two sounds to compare"], ["b", "B", "The second of two sounds to compare. It starts as a copy of A"]], (s) => { if (s === side) return; const was = recipe; side = s; recipe = other; other = was; settle(); }); sides.set(side);
	const acts = el("div", "sp-acts"), more = el("div", "sp-acts"); acts.append(playButton, auto, state); more.append(roll, mix, much.el, back, count, ahead, sides.el);

	// --- the large sliders ---
	const big = el("div", "sy-lines sy-big"); let bigs = new Map(), bigOf = "";
	function showBig() { if (bigOf !== recipe.kind) { bigOf = recipe.kind; bigs = new Map(KINDS[recipe.kind].sliders.map((k) => [k, line([k, BIG[k][0], 0, 100, 50, "", undefined, BIG[k][1]], { value: recipe.big[k], move: (v) => move(withBig(start(), { [k]: v })), end: settle })])); big.replaceChildren(...[...bigs.values()].map((x) => x.el)); } for (const [k, x] of bigs) x.set(recipe.big[k]); }

	// --- all settings ---
	const fold = button("sp-fold", "All Settings", "Every layer, every effect and every number of this sound", () => { deep.hidden = !deep.hidden; fold.setAttribute("aria-expanded", String(!deep.hidden)); showDeep(); }), deep = el("div", "sy-deep"); fold.prepend(window.Suite.icon("right")); fold.setAttribute("aria-expanded", "false"); deep.hidden = true;
	const layers = el("div", "sy-list"), effects = el("div", "sy-list"), master = el("div", "sy-lines"), heading = (text, ...x) => { const h = el("div", "sp-head"); h.append(el("h3", undefined, text), ...x); return h; };
	const plus = (text, tip, list, run) => { const b = button("btn sp-small", text, tip, () => void window.Suite.menu(b, list.map(([id, t, title]) => ({ text: t, title, run: () => run(id) })), { label: text })); return b; };
	const addOne = plus("Add Layer", `One more part of the sound, up to ${LIMITS.layers}`, Object.entries(SOURCES).map(([k, s]) => [k, s.name, s.tip]), (k) => { const r = addLayer(recipe, k); if (!r) return; open = r.layers.at(-1).id; put(r); }), addEffect = plus("Add Effect", `An effect on the whole sound, up to ${LIMITS.fx}`, Object.entries(FX).filter(([, f]) => !f.listens).map(([k, f]) => [k, f.name, ""]), (k) => { const r = addFx(recipe, fxOf("x1", k)); if (!r) return; open = r.fx.at(-1).id; put(r); });
	const again = button("btn sp-small", "New Seed", "The same settings, other chance: another grain of the same noise", () => put(withSeed(recipe, newSeed()))), unlock = button("btn sp-small", "Unlock All", "Takes every lock away", () => put({ ...recipe, locks: [] }));
	deep.append(heading("Layers", addOne, unlock), layers, heading("Effects", addEffect), effects, heading("Whole Sound", again), master);
	/** The lines of one thing's parameters. */
	let shown = new Map(), shape = "";
	const lines = (id, params) => params.map((p) => { const key = `${id}.${p[0]}`, first = firstValue(key), l = line([key, ...p.slice(1)], { value: valueAt(recipe, key), rest: first, move: (v) => move(withSet(start(), { [key]: v })), end: settle, lock: (on) => put(withLock(recipe, key, on)), locked: recipe.locks.includes(key) }); shown.set(key, l); return l.el; });
	const firstValue = (key) => { const f = startOf(recipe.kind, recipe.style); return paramAt(f, key) && paramAt(f, key) === paramAt(recipe, key) ? valueAt(f, key) : paramAt(recipe, key)[4]; };
	function item(x, title, inside, acts) {
		const box = el("div", "sp-fx-item sy-item"), head = el("div", "sp-head"), isOpen = open === x.id, name = button("sp-fold", title, isOpen ? "Close" : "Show its settings", () => { open = isOpen ? null : x.id; showDeep(); }); name.prepend(window.Suite.icon("right")); name.setAttribute("aria-expanded", String(isOpen)); box.dataset.item = x.id; box.classList.toggle("sp-off", !x.on); head.append(name, ...acts); box.append(head); if (isOpen) box.append(...inside()); return box;
	}
	const onOff = (x, set) => { const b = button("btn sp-small", "On", x.on ? "Turn it off" : "Turn it on", () => put(set(recipe, x.id, (y) => ({ ...y, on: !y.on })))); press(b, x.on); return b; };
	const locking = (x) => { const on = recipe.locks.includes(x.id), b = iconButton("lock", on ? "Locked: the dice and the large sliders leave all of it alone" : "Lock all of it, so the dice and the large sliders leave it alone", () => put(withLock(recipe, x.id, !on))); press(b, on); return b; };
	function layer(l) {
		const params = new Set(SOURCES[l.src].params.map((p) => p[0])), awake = (list) => list.filter((p) => !asleep(l, p[0]));
		const inside = () => {
			const name = nameField("Name of the layer", (v) => put(setLayer(recipe, l.id, (y) => ({ ...y, name: v.slice(0, LIMITS.name) })))), src = select("What it is made of", Object.entries(SOURCES).map(([k, s]) => [k, s.name]), (k) => put(setLayer(recipe, l.id, (y) => withSource(y, k)))), role = select("Its part: which large sliders move it", ROLES, (k) => put(setLayer(recipe, l.id, (y) => ({ ...y, role: k })))), what = el("div", "sp-acts"); name.set(l.name); src.value = l.src; role.value = l.role; what.append(name.el, src, role);
			const own = el("div", "sy-lines"); own.append(...lines(l.id, awake(SOURCES[l.src].params))); return [what, own, ...GROUPS.flatMap(([title, list]) => { const g = el("div", "sy-lines"); g.append(...lines(l.id, awake(list.filter((p) => !params.has(p[0]))))); return [el("h3", "sy-group", title), g]; })];
		};
		const ear = iconButton("sound", "Hear only this layer", () => void build(true, l.id)), menu = iconButton("more", "More for this layer", () => void window.Suite.menu(menu, [{ text: "Duplicate", disabled: recipe.layers.length >= LIMITS.layers, run: () => { const r = copyLayer(recipe, l.id); open = r.layers.at(-1).id; put(r); } }, { text: "Remove", run: () => put(dropLayer(recipe, l.id)) }], { label: "Layer" })); return item(l, l.name || SOURCES[l.src].name, inside, [onOff(l, setLayer), ear, locking(l), menu]);
	}
	const effect = (f) => item(f, FX[f.kind].name, () => { const g = el("div", "sy-lines"); g.append(...lines(f.id, FX[f.kind].params)); return [g]; }, [onOff(f, setFx), locking(f), iconButton("clear", "Remove this effect", () => put(setFx(recipe, f.id, () => null)))]);
	/** Written anew only when something came, went or changed its kind; else only the values are set, so the field the keys are in stays. */
	function showDeep() {
		if (deep.hidden) return; const now = JSON.stringify([open, recipe.kind, recipe.style, recipe.locks, recipe.layers.map((l) => [l.id, l.src, l.on, l.name, l.role, l.id === open && paramsOf(l.src).filter((p) => asleep(l, p[0])).map((p) => p[0])]), recipe.fx.map((f) => [f.id, f.kind, f.on])]); if (now === shape) { for (const [k, l] of shown) l.set(valueAt(recipe, k)); return; } shape = now; shown = new Map(); const top = host.scrollTop; layers.replaceChildren(...recipe.layers.map(layer)); effects.replaceChildren(...recipe.fx.map(effect)); master.replaceChildren(...lines("master", MASTER)); addOne.disabled = recipe.layers.length >= LIMITS.layers; addEffect.disabled = recipe.fx.length >= LIMITS.fx; unlock.disabled = !recipe.locks.length; host.scrollTop = top;
	}

	// --- where it goes ---
	const name = nameField("Name of the new sound", (v) => { recipe = { ...recipe, name: v.slice(0, LIMITS.name) }; settle(); }), add = button("btn sp-small", "Add at Playhead", "Puts the sound into the tracks, its start at the playhead", () => use("add")), swap = button("btn sp-small", "Replace", "", () => use("replace")), eight = button("btn sp-small", "Make 8 Variations", "Eight sounds of this kind, each a little different, for steps and hits that come often. They go into the document's sounds", () => use("eight")), end = el("div", "sp-acts sy-end"); end.append(name.el, add, swap, eight);
	/** What "Replace" means now: the made sound that is open, wherever it is used, or the chosen clip. */
	const target = () => { const f = editing && mine(editing); if (f) return { file: f }; const c = chosen(); return c ? { clip: c } : null; }, pack = (r, channels) => ({ name: r.name || KINDS[r.kind].name, channels, by: "synth", version: VERSION, data: r });
	async function use(how) {
		const to = how === "replace" ? target() : null; if (working || how === "replace" && !to) return; const tab = app.tabs.active(); working = true; buttons();
		try {
			if (how === "eight") { const group = {}, label = "make 8 variations"; let n = 0; for (const r of variations(recipe, newSeed())) { say(`Making variation ${n + 1} of 8`); const got = await maker.sure(r); if (!await hub.made(pack(r, got.channels), { tab, place: false, label, group })) break; n++; } if (made?.recipe === recipe) tell(); if (n && app.tabs.active() === tab) hub.notice(`${n} variations of ${recipe.name || "this sound"} are in the document's sounds.`); return; }
			const r = recipe; if (made?.recipe !== r) await building; const got = made?.recipe === r ? made : await maker.sure(r); if (got.silent) { hub.notice("There is nothing to hear yet, so nothing was added."); return; } const what = pack(r, got.channels);
			if (!to) { const at = hub.sample(), x = await hub.made(what, { tab, label: "add made sound", edit: (d, record) => addToKind(d, record, { at, mode: hub.prefs.overlap === "overwrite" ? "overwrite" : "layer" }) }); if (x) { editing = x.file; hub.select(x.clips); hub.notice(`${what.name} was added at the playhead.`); } }
			else if (to.file) { if (await hub.made(what, { tab, replace: to.file.id })) hub.notice(`${to.file.name} was changed wherever it is used.`); }
			else { const group = {}, label = "replace with a made sound", x = await hub.made(what, { tab, place: false, label, group }); if (x) { hub.edit((d) => putInPlace(d, to.clip.id, x.file), label, group); editing = x.file; hub.notice(`The clip now plays ${what.name}.`); } }
		} catch (e) { console.error(`Synth: ${e.message}`); hub.notice("The sound could not be made, so the document was not changed by it."); } finally { working = false; buttons(); }
	}
	function buttons() { const t = target(), c = chosen(); swap.disabled = working || !t; swap.title = t?.file ? `Changes ${t.file.name} wherever it is used` : t ? "The chosen clip plays this sound instead. The old sound stays in the document" : "Choose the clip it should take the place of"; add.disabled = eight.disabled = working; edit.hidden = !(c && mine(c.file) && c.file !== editing); }

	// --- opening ---
	function openFile(f) { const { recipe: r, wrong } = f.made.version > VERSION ? { wrong: "It was made by a newer Armature." } : readRecipe(f.made.data); if (wrong || !isKnown(r)) { hub.notice(`The recipe of ${f.name} can't be opened: ${wrong ?? "its category is not known here."}`, 8000); return; } silence(); editing = f.id; recipe = r; tries = [r]; spot = 0; other = r; side = "a"; sides.set(side); show(); void build(false); }
	function openClip(c) { const f = mine(c.file); if (f) openFile(f); else { editing = null; buttons(); } }

	function show() { kind.value = recipe.kind; kind.title = `Category: ${KINDS[recipe.kind].tip}`; const styles = Object.entries(KINDS[recipe.kind].styles).map(([k, s]) => [k, s.name]); fill(style, styles); style.value = recipe.style; style.hidden = styles.length < 2; name.set(recipe.name || KINDS[recipe.kind].name); back.disabled = spot === 0; ahead.disabled = spot === tries.length - 1; count.textContent = `${spot + 1}/${tries.length}`; showBig(); showDeep(); buttons(); }
	const page = host; host.classList.add("sy-page"); const rest = el("div", "sy-rest"); rest.append(top, wave.el, acts, more, big, fold, deep); host.append(rest, end); /* what the sound is put in with stands below what scrolls, never over it */ show(); for (const e of ["selection", "doc"]) hub.on(e, () => { if (seen) buttons(); });
	hub.on("tab", () => { editing = null; if (seen) buttons(); }); // what was open is a sound of the file before; the recipe stays, it belongs to no file
	return {
		show(yes) { const was = seen; seen = yes; if (yes) { buttons(); if (made?.recipe !== recipe) void build(false); } else if (was) { silence(); maker.rest(); } },
		open(what) { const c = what?.clip && hub.sound()?.clips.find((x) => x.id === what.clip); if (c) openClip(c); else if (what?.file && mine(what.file)) openFile(mine(what.file)); }
	};
}
export const SYNTH = { id: "synth", text: "Synth", tip: "Makes a sound effect from nothing: hits, explosions, magic, wind, clicks and more", create };
/** A line for the menu of a clip whose sound was made here. */
export function clipLines(hub, ids) { const s = hub.sound(), c = ids.length === 1 ? s?.clips.find((x) => x.id === ids[0]) : null; return c && s.files.find((f) => f.id === c.file)?.made?.by === "synth" ? [{ text: "Open in Synth", run: () => hub.design("synth", { clip: c.id }) }] : []; }
