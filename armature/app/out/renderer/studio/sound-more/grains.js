// The page "Grains" (docs/180-grains.md): a sound of the document, its waveform with the path drawn on it, the sliders, and what becomes of it. The sounds are made in grains-worker.js, so the window is never held.
import { app } from "../app.js";
import { sizeOf, turnOf } from "../turns.js";
import { el, button, makeSwitch, press, showSwitch, choice, select, fill, withFoot, toPos, fromPos, rounded } from "../sound-fx-panel.js";
import { RATE, spanOf } from "../../../shared/sound.mjs";
import { VERSION, MOST, PARAMS, SWITCHES, WINDOWS, SCALES, MIXES, PATHS, READY, SEEDS, newRecipe, newSource, checkRecipe } from "../../../shared/sound-more/grains-recipe.mjs";
import { cutPart, nameFor } from "../../../shared/sound-more/grains.mjs";
import { putInPlace, creditOf } from "../../../shared/sound-more/grains-edit.mjs";

const BY = new Map(PARAMS.map((p) => [p[0], p])), within = (v, a, b) => Math.min(b, Math.max(a, v)), PAD = 8;
const MAIN = ["length", "speed", "size", "density", "pitch", "place", "spread"], MORE = [["Scatter", "How much chance each piece gets", ["timing", "pitchScatter", "sizeScatter", "pan", "reverse"]], ["Until the End", "What changes from the start to the end", ["pitchRise", "densityRise", "sizeRise", "levelFrom", "levelTo", "bend"]], ["Loudness", "Evenness, fades and volume", ["even", "fadeIn", "fadeOut", "volume"]]];
const INK = { bg: "", grid: "", line: "", path: "", point: "", wave1: "", wave2: "", wave3: "", now: "" };
let coloured = false;
const colours = () => { if (!coloured) { coloured = true; window.Look.colours(INK, { bg: "--sp-plot", grid: "--sp-grid", line: "--sp-zero", path: "--sp-curve", point: "--sp-point", wave1: "--sv-wave-1", wave2: "--sv-wave-3", wave3: "--sv-wave-4", now: "--sv-cti" }); } };

// --- the worker ---
/** ask({ recipe, ready, parts }, { done, said, wrong }): only the newest is answered. The worker starts with the first wish and `close` ends it, with what it was making. */
function createAsk() {
	let worker = null, job = 0, now = null, sent = new Set(), here = null;
	const got = (d) => { if (!now || d.job !== now.job) return; if (d.done !== undefined) return now.to.done(d.done); const { to } = now; now = null; if (d.result) to.said(d.recipe, d.result); else { if (!d.refused) console.error(`Grains: ${d.wrong}`); to.wrong(d.wrong); } };
	const inWindow = async () => { if (!here) { const m = await import("./grains-worker.js"); here ??= m.createMaker(got, m.restful()); sent = new Set(); } };
	const start = () => {
		try { const w = worker = new Worker(new URL("./grains-worker.js", import.meta.url), { type: "module" }); w.onmessage = ({ data }) => got(data); w.onerror = (e) => { e.preventDefault?.(); console.warn(`Grains are made in the window itself, because the worker for them failed: ${e.message || "it could not be loaded"}`); w.terminate(); if (worker === w) { worker = false; if (now) void send(now); } }; }
		catch (e) { console.warn(`Grains are made in the window itself, because no worker could be started: ${e.message}`); worker = false; } sent = new Set();
	};
	const send = async (n) => { if (worker === null) start(); if (worker === false) await inWindow(); if (now !== n) return; const parts = n.parts.map((p) => sent.has(p.key) ? { key: p.key } : p); sent = new Set(n.parts.map((p) => p.key)); const m = { job: n.job, recipe: n.recipe, ready: n.ready, parts }; if (worker) worker.postMessage(m); else void here(m); };
	return { ask(what, to) { now = { job: ++job, to, ...what }; void send(now); }, drop() { now = null; }, close() { now = null; if (worker) worker.terminate(); else void here?.({ job: ++job }); worker = null; sent = new Set(); } };
}

// --- a slider of the recipe ---
/** As those of the effects, but what it sets is no step to undo: nothing of the document changes before the sound is added. */
function slider([key, label, min, max, rest, unit, how, tip], run) {
	const box = el("div", "sp-slider"), r = el("input"), log = how === "log", fine = unit === "×" ? 2 : unit === "s" ? 2 : unit === "st" ? 1 : max - min > 500 || unit === "%" ? 0 : 1, suffix = unit === "×" ? "×" : ` ${unit}`; let value = rest;
	const put = (v) => { value = v; r.value = String(Math.round(toPos(v, min, max, log) * 1000)); window.Look.range(r); n.set(v); };
	const n = app.numberField({ value, step: (max - min) / 400 > 1 ? 1 : 10 ** -fine, decimals: fine, suffix, min, max, rest: () => rest, onScrubStart() {}, onScrubEnd() {}, onScrubCancel() {}, onChange: (v) => { put(v); run(key, v); }, onEditStart: () => (v) => { put(v); run(key, v); } });
	n.el.title = `${tip}. Double-click the slider for the usual value`; n.el.setAttribute("aria-label", `${label}, ${unit}`);
	r.type = "range"; r.min = "0"; r.max = "1000"; r.step = "1"; r.title = tip; r.setAttribute("aria-label", label); r.addEventListener("input", () => { value = rounded(fromPos(r.value / 1000, min, max, log), fine); n.set(value); run(key, value); }); r.addEventListener("dblclick", () => { put(rest); run(key, rest); }); r.addEventListener("pointerup", () => r.blur());
	box.append(r, n.el); const f = el("div", "sp-field"); f.dataset.param = key; const t = el("span", undefined, label); t.title = tip; f.append(t, box); return { el: f, set: put };
}

// --- the picture: the sound standing up, its start at the bottom, the new sound from left to right ---
function createPicture(change) {
	colours(); const c = el("canvas", "gr-map"); c.title = "Draw the way through the sound: left to right is the new sound, bottom to top is the place in the old one"; c.setAttribute("aria-label", "Path through the sound. The buttons below put down ready-made paths");
	let path = null, lanes = [], grains = null, held = null, now = null, still = null;
	const X = (u, w) => PAD + u * (w - 2 * PAD), Y = (v, h) => h - PAD - v * (h - 2 * PAD);
	const draw = () => {
		const { w, h, W, H, k } = sizeOf(c); if (!w || !h) return; if (c.width !== W) c.width = W; if (c.height !== H) c.height = H;
		const x = c.getContext("2d"); x.setTransform(k, 0, 0, k, 0, 0); x.fillStyle = INK.bg; x.fillRect(0, 0, w, h); x.fillStyle = INK.grid; for (const q of [0, .25, .5, .75, 1]) { x.fillRect(Math.round(X(q, w)), PAD, 1, h - 2 * PAD); x.fillRect(PAD, Math.round(Y(q, h)), w - 2 * PAD, 1); }
		lanes.forEach((loud, i) => { const wide = (w - 2 * PAD) / lanes.length, mid = PAD + wide * (i + .5), n = loud.length; x.fillStyle = [INK.wave1, INK.wave2, INK.wave3][i]; x.globalAlpha = .34; for (let y = PAD; y < h - PAD; y++) { const a = Math.floor((h - PAD - y - 1) / (h - 2 * PAD) * n), v = loud[within(a, 0, n - 1)] * wide * .48; x.fillRect(mid - v, y, Math.max(1, 2 * v), 1); } x.globalAlpha = 1; });
		if (grains) { x.globalAlpha = .75; for (let i = 0; i < grains.length; i += 3) { x.fillStyle = [INK.wave1, INK.wave2, INK.wave3][grains[i + 2]]; x.fillRect(X(grains[i], w) - 1, Y(grains[i + 1], h) - 1, 2, 2); } x.globalAlpha = 1; }
		if (path) { x.strokeStyle = INK.path; x.lineWidth = 2.5; x.lineJoin = "round"; x.beginPath(); const l = still === null ? path : [[0, still], [1, still]]; x.moveTo(X(0, w), Y(l[0][1], h)); for (const [u, v] of l) x.lineTo(X(u, w), Y(v, h)); x.lineTo(X(1, w), Y(l.at(-1)[1], h)); x.stroke(); }
		if (now !== null) { x.fillStyle = INK.now; x.fillRect(X(now, w) - .5, PAD, 1.5, h - 2 * PAD); }
	};
	const { now: drawNow, soon } = turnOf(draw);
	const at = (e) => { const r = c.getBoundingClientRect(); return [within((e.clientX - r.left - PAD) / (r.width - 2 * PAD), 0, 1), within((r.bottom - PAD - e.clientY) / (r.height - 2 * PAD), 0, 1)]; };
	/** The drawn stretch takes the place of the old path there, whichever way the hand goes. */
	const stroke = (a, b) => { const [p, q] = a[0] <= b[0] ? [a, b] : [b, a], keep = held.path.filter(([u]) => u < p[0] || u > q[0]), l = [...keep.filter(([u]) => u < p[0]), p, ...(q[0] > p[0] ? [q] : []), ...keep.filter(([u]) => u > q[0])]; held.path = l; path = l; soon(); };
	const end = (keep) => { if (!held) return; const h = held; held = null; window.removeEventListener("keydown", escape, true); path = h.was; if (keep) change(thinned(h.path)); soon(); }, escape = (e) => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); end(false); };
	c.addEventListener("pointerdown", (e) => { if (e.button !== 0 || !path) return; e.preventDefault(); c.setPointerCapture(e.pointerId); held = { was: path, path: path.map((p) => [...p]), last: at(e) }; window.addEventListener("keydown", escape, true); stroke(held.last, held.last); });
	c.addEventListener("pointermove", (e) => { if (!held) return; for (const m of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const p = at(m); stroke(held.last, p); held.last = p; } }); c.addEventListener("pointerup", () => end(true)); c.addEventListener("pointercancel", () => end(false));
	new ResizeObserver(drawNow).observe(c); window.Look.onTheme(soon, false);
	return { el: c, /** A line that is being drawn is forgotten: it was for a sound that is no longer in front. */ drop: () => end(false), set(o) { if (o.path !== undefined && !held) path = o.path; for (const [k, v] of Object.entries(o)) if (k === "lanes") lanes = v; else if (k === "grains") grains = v; else if (k === "now") now = v; else if (k === "still") still = v; soon(); } };
}
/** As few points as say the same line (within a hundredth), so a path by hand fits into the recipe. */
function thinned(l) {
	const keep = new Set([0, l.length - 1]), go = (a, b) => { let far = .006, m = -1; for (let i = a + 1; i < b; i++) { const [x, v] = l[a], [y, w] = l[b], on = y > x ? v + (w - v) * (l[i][0] - x) / (y - x) : v, d = Math.abs(l[i][1] - on); if (d > far) { far = d; m = i; } } if (m > 0) { keep.add(m); go(a, m); go(m, b); } }; go(0, l.length - 1);
	let out = l.filter((_, i) => keep.has(i)); if (out.length > MOST.points) out = Array.from({ length: MOST.points }, (_, i) => out[Math.round(i * (out.length - 1) / (MOST.points - 1))]); return out.map(([u, v]) => [Number(u.toFixed(4)), Number(v.toFixed(4))]);
}
/** How loud a stretch of a sound is from its start to its end, 200 values from 0 to 1. */
function loudnessOf({ channels, frames }) { const n = 200, out = new Float32Array(n); let top = 1e-6; for (let i = 0; i < n; i++) { const a = Math.floor(i * frames / n), b = Math.max(a + 1, Math.floor((i + 1) * frames / n)), by = Math.max(1, Math.floor((b - a) / 400)); let m = 0; for (const x of channels) for (let j = a; j < b && j < frames; j += by) m = Math.max(m, Math.abs(x[j])); out[i] = m; top = Math.max(top, m); } return out.map((v) => Math.sqrt(v / top)); }

// --- the page ---
function create(host, hub) {
	let recipe = null, ready = null, editing = null, made = null, busy = false, seen = false, hear = true, wanted = [], stopAt = 0, drawn = "", held = null;
	const asked = createAsk(), files = () => hub.sound()?.files ?? [], fileOf = (sha) => files().find((f) => f.sha === sha), chosen = () => { const s = hub.sound(), l = s ? s.clips.filter((c) => hub.selection.has(c.id)) : []; return l.length === 1 && l[0].file !== null ? l[0] : null; };

	const hint = el("p", "sp-hint"), body = el("div", "gr-body"), sources = el("div", "gr-sources"), picture = createPicture((path) => set({ path, freeze: false }));
	const take = button("btn sp-small", "Use Chosen Clip", "Makes grains of the clip that is chosen in the tracks. A sound that was made here opens with its settings", () => { const c = chosen(); if (c) openClip(c); });
	const from = select("Sound", [], (id) => { const f = files().find((x) => x.id === id); if (f) openFile(f, null); }), head = el("div", "sp-acts gr-head"); head.append(from, take);
	const paths = el("div", "sp-acts"); for (const [k, [text, tip, points]] of Object.entries(PATHS)) { const b = button("btn sp-small", text, tip, () => set({ path: points.map((p) => [...p]), freeze: false })); b.dataset.path = k; paths.append(b); } paths.setAttribute("role", "group"); paths.setAttribute("aria-label", "Ready-made paths");
	const switches = Object.fromEntries(SWITCHES.map(([k, text, tip]) => { const b = makeSwitch(text, tip, () => set({ [k]: !recipe[k] })); b.dataset.switch = k; paths.append(b); return [k, b]; }));
	const readies = el("div", "sp-acts gr-ready"); readies.setAttribute("role", "group"); readies.setAttribute("aria-label", "Ready-made settings"); const readyButtons = Object.entries(READY).map(([id, [text, tip]]) => { const b = button("btn sp-small", text, tip, () => { ready = id; wish(true, id); }); b.dataset.ready = id; readies.append(b); return [id, b]; });
	const sliders = new Map(PARAMS.filter(([k]) => !k.startsWith("morph")).concat([BY.get("morphFrom"), BY.get("morphTo")]).map((p) => [p[0], slider(p, (k, v) => set({ [k]: v }, k))])), main = el("div", "gr-main"); main.append(sliders.get("still").el, ...MAIN.map((k) => sliders.get(k).el));
	const field = (text, tip, what) => { const f = el("div", "sp-field"), t = el("span", undefined, text); t.title = tip; f.append(t, what); return f; };
	const shape = select("Shape of each piece", Object.entries(WINDOWS).map(([v, [text]]) => [v, text]), (v) => set({ window: v })), scale = select("Scale: pitches are brought to its notes", Object.entries(SCALES).map(([v, [text]]) => [v, text]), (v) => set({ scale: v })), seed = button("btn sp-small", "Another Take", "The same settings with other chance", () => set({ seed: (recipe.seed + 1) % (SEEDS + 1) }));
	main.append(field("Scale", "Pitches are brought to the notes of this scale, counted from the sound's own pitch", scale), field("Shape", "How each piece comes and goes", shape));
	const folds = MORE.map(([text, tip, keys], i) => { const box = el("div", "gr-main"), b = button("sp-fold", text, tip, () => { const on = box.hidden; box.hidden = !on; b.setAttribute("aria-expanded", String(on)); }); b.prepend(window.Suite.icon("right")); b.setAttribute("aria-expanded", "false"); box.hidden = true; box.append(...keys.map((k) => sliders.get(k).el)); const all = el("div", "gr-more"); all.dataset.more = String(i); all.append(b, box); return all; });
	const play = button("btn primary sp-small", "Play", "Plays the new sound; again stops it", () => { if (stopAt) return silence(); if (made) sound(); else { hear1 = true; wish(false); } }), auto = makeSwitch("Play at Once", "On: plays the new sound after every change", () => { hear = !hear; showSwitch(auto, hear); if (!hear) silence(); });
	const add = button("btn sp-small", "Add at Playhead", "Puts the new sound into the tracks, its start at the playhead", () => use("add")), swap = button("btn sp-small", "Replace", "", () => use("replace")), acts = el("div", "sp-acts gr-acts"), state = el("p", "sp-hint gr-state"); acts.append(auto, seed); state.setAttribute("role", "status"); showSwitch(auto, hear);
	let hear1 = false;
	body.append(readies, picture.el, acts, state, paths, sources, main, ...folds); host.classList.add("gr-page"); const end = el("div", "sp-acts"); end.append(play, add, swap); const [, low] = withFoot(host, [head, hint, body], [end]);

	// --- what is made ---
	const partsOf = (r) => r.sources.map((s) => { const f = fileOf(s.sha); if (!f) return { why: `${s.name} is not in this document any more.` }; const a = hub.audioFor(f); if (a.state !== "ready") return { why: a.state === "loading" ? null : a.why || `${s.name} can't be read.` }; return { ...cutPart(s, a), key: `${s.sha} ${s.from} ${s.to}` }; });
	/** Has the sound made anew. What was asked of the last one (add, replace) waits for this one. */
	function wish(loud, id = null) {
		if (!recipe) return; if (loud) silence(); made = null; picture.set({ grains: null }); if (!seen && !wanted.length) return; let parts; try { parts = partsOf(recipe); } catch (e) { return stopped(e.message); } const bad = parts.find((p) => p.why !== undefined); held = null;
		if (bad) { if (bad.why) return stopped(bad.why); held = { loud, id }; asked.drop(); busy = true; return tell("The sound is still being read."); }
		const key = parts.map((p) => p.key).join(); if (drawn !== key) { drawn = key; picture.set({ lanes: parts.map(loudnessOf) }); } busy = true; tell("");
		asked.ask({ recipe, ready: id, parts: parts.map((p) => ({ key: p.key, channels: p.channels, frames: p.frames, cut: p.cut })) }, {
			done: (v) => tell(`Making it: ${Math.round(v * 100)} %`), wrong: stopped,
			said(r, result) { busy = false; if (id) { recipe = r; show(); } made = { recipe: r, ...result, ready }; picture.set({ grains: result.grains }); tell([`${(result.frames / RATE).toFixed(2)} s, ${result.pieces} pieces.`, result.note].filter(Boolean).join(" ")); if (seen && (loud && hear || hear1)) sound(); hear1 = false; const l = wanted; wanted = []; for (const go of l) go(made); if (!seen) asked.close(); }
		});
	}
	/** Nobody sees the page: what is being made stops, unless the document waits for it; then that ends it. */
	const rest = () => { hear1 = false; if (wanted.length) return; asked.close(); held = null; busy = false; tell(""); };
	const stopped = (why) => { busy = false; held = null; hear1 = false; asked.drop(); tell(why); const l = wanted; wanted = []; for (const go of l) go(null); if (!seen) asked.close(); }, tell = (text) => { state.textContent = text; acts.toggleAttribute("aria-busy", busy); };
	function set(fields, key = null) { if (!recipe) return; recipe = { ...recipe, ...fields }; show(key); wish(true); }

	// --- hearing it ---
	let moving = 0;
	function sound() {
		if (!made) return; const twice = made.recipe.loop && made.frames < 12 * RATE, channels = twice ? made.channels.map((c) => { const o = new Float32Array(2 * c.length); o.set(c); o.set(c, c.length); return o; }) : made.channels, frames = channels[0].length, long = made.frames, t0 = performance.now(); // a loop is heard twice, so its seam can be judged
		hub.preview({ channels, frames }); stopAt = t0 + frames / RATE * 1000; play.textContent = "Stop"; cancelAnimationFrame(moving); const step = (t) => { if (!stopAt) return; if (t >= stopAt) return silence(false); picture.set({ now: Math.max(0, t - t0) / 1000 * RATE / long % 1 }); moving = requestAnimationFrame(step); }; moving = requestAnimationFrame(step);
	}
	function silence(end = true) { if (!stopAt) return; stopAt = 0; cancelAnimationFrame(moving); play.textContent = "Play"; picture.set({ now: null }); if (end) hub.endPreview(); }

	// --- where it goes ---
	const mineOf = (clip) => { const f = clip && files().find((x) => x.id === clip.file); return f?.made?.by === "grains" ? f : null; };
	/** What "Replace" means now: the made sound that is open, wherever it is used, or the chosen clip. */
	const target = () => { const f = editing && files().find((x) => x.id === editing); if (f?.made?.by === "grains") return { file: f }; const c = chosen(); return c ? { clip: c } : null; };
	async function use(how) {
		const to = how === "replace" ? target() : null; if (!recipe || how === "replace" && !to) return; const tab = app.tabs.active(), m = made ?? await new Promise((go) => { wanted.push(go); if (!busy) wish(false); });
		if (!m) { if (app.tabs.active() !== tab) hub.notice("The sound was not put in, because another file was opened meanwhile."); return; }
		const r = m.recipe, name = to?.file ? to.file.name : nameFor(r, m.ready ? READY[m.ready][0].replace(" from Anything", "") : null), what = { name, channels: m.channels, by: "grains", version: VERSION, data: r, source: creditOf(r.sources.map((s) => fileOf(s.sha)).filter(Boolean)) };
		if (!to) { const got = await hub.made(what, { at: hub.sample() }); if (got) { editing = got.file; hub.select(got.clips); hub.notice(`${name} was added at the playhead.`); } }
		else if (to.file) { if (await hub.made(what, { replace: to.file.id })) hub.notice(`${name} was changed wherever it is used.`); }
		else { const group = {}, label = "replace with grains", got = await hub.made(what, { place: false, label, group }); if (got) { hub.edit((d) => putInPlace(d, to.clip.id, got.file), label, group); editing = got.file; hub.notice(`The clip now plays ${name}.`); } }
		buttons();
	}
	const buttons = () => { const t = target(), on = !!recipe; for (const b of [play, auto, seed, add]) b.disabled = !on; swap.disabled = !on || !t; swap.title = t?.file ? `Changes ${t.file.name} wherever it is used` : t ? "The chosen clip plays the new sound instead. The old sound stays in the document" : "Choose the clip it should take the place of"; take.disabled = !chosen(); };

	// --- what is open ---
	const start = (source, frames) => ({ ...newRecipe([source]), length: rounded(within(frames / RATE * 2, .5, 10), 2) });
	function openFile(f, part) {
		silence(); picture.drop(); ready = null; editing = null; if (f.made?.by === "grains" && !part) { try { recipe = checkRecipe(f.made.data); editing = f.id; show(); wish(false); return; } catch (e) { hub.notice(e.message, 8000); } }
		recipe = start(newSource(f, part), part ? part[1] - part[0] : f.frames); show(); wish(false);
	}
	function openClip(c) { const f = files().find((x) => x.id === c.file); if (!f) return; if (mineOf(c)) return openFile(f, null); const to = c.from + spanOf(c), all = c.from < 1 && to > f.frames - 2; openFile(f, all ? null : [Math.floor(c.from), Math.ceil(to)]); }
	/** The list of sounds that are mixed: the first is chosen above, the others here. */
	let listed = "";
	function others() {
		const l = files(), key = JSON.stringify([recipe?.sources, recipe?.mix, l.map((f) => [f.sha, f.name])]); if (key === listed) return; listed = key; sources.replaceChildren(); if (!recipe) return;
		const put = (i, fields) => { const all = recipe.sources.map((s, n) => n === i ? { ...s, ...fields } : s); set({ sources: all }); }, names = l.map((f) => [f.id, f.name]);
		recipe.sources.forEach((s, i) => {
			if (recipe.sources.length < 2) return; const row = el("div", "gr-source"); row.dataset.source = String(i); const top = el("div", "sp-acts");
			if (i) { const pick = select(`Sound ${i + 1}`, names, (id) => { const f = l.find((x) => x.id === id); put(i, newSource(f)); }); pick.value = fileOf(s.sha)?.id ?? ""; top.append(pick, button("btn sp-small", "Remove", `Leaves ${s.name} out`, () => { const all = recipe.sources.filter((_, n) => n !== i); set({ sources: all, mix: all.length === 2 ? recipe.mix : "layer" }); })); } else top.append(el("b", undefined, s.name));
			const lv = slider(["level", `Level ${i + 1}`, -60, 24, 0, "dB", "", `How loud ${s.name} is in the mix`], (_, v) => put2(i, { level: v })), pt = slider(["pitch", `Pitch ${i + 1}`, -24, 24, 0, "st", "", `How much higher or lower ${s.name} is`], (_, v) => put2(i, { pitch: v })); lv.set(s.level); pt.set(s.pitch); row.append(top, lv.el, pt.el); sources.append(row);
		});
		const acts = el("div", "sp-acts"); if (recipe.sources.length < MOST.sources && l.length) acts.append(button("btn sp-small", "Add a Sound", "Mixes a second or third sound in, or turns the first into it", () => { const used = new Set(recipe.sources.map((s) => s.sha)), f = l.find((x) => !used.has(x.sha)) ?? l[0]; set({ sources: [...recipe.sources, newSource(f)], mix: "layer" }); }));
		if (recipe.sources.length === 2) { const m = choice("How they are mixed", Object.entries(MIXES).map(([v, [text, tip]]) => [v, text, tip]), (v) => set({ mix: v })); m.set(recipe.mix); acts.append(m.el); } sources.append(acts); if (recipe.mix === "morph") sources.append(sliders.get("morphFrom").el, sliders.get("morphTo").el);
	}
	/** A slider of a source: the list stays as it is, or the slider in the hand would be gone. */
	const put2 = (i, fields) => { recipe = { ...recipe, sources: recipe.sources.map((s, n) => n === i ? { ...s, ...fields } : s) }; listed = JSON.stringify([recipe.sources, recipe.mix, files().map((f) => [f.sha, f.name])]); wish(true); };
	function show(key = null) {
		const l = files(), f = recipe && (editing ? l.find((x) => x.id === editing) : fileOf(recipe.sources[0].sha)); fill(from, l.length ? [...(f ? [] : [["", "Choose a sound"]]), ...l.map((x) => [x.id, x.name])] : [["", "No sounds yet"]]); from.value = f?.id ?? ""; from.disabled = !l.length;
		body.hidden = low.hidden = !recipe; hint.hidden = !!recipe; hint.textContent = l.length ? "Choose a sound. It is cut into tiny pieces, and many of them make a new one: a charge, a hum that loops, a shatter." : "This document has no sounds yet. Import one, or drop it on the tracks; then make a new one of its pieces here."; buttons(); others(); if (!recipe) return;
		for (const [k, s] of sliders) if (k !== key) s.set(recipe[k]); for (const [k, b] of Object.entries(switches)) showSwitch(b, recipe[k]); for (const [id, b] of readyButtons) press(b, id === ready); shape.value = recipe.window; shape.title = WINDOWS[recipe.window][1]; scale.value = recipe.scale;
		sliders.get("still").el.hidden = !recipe.freeze; sliders.get("speed").el.hidden = recipe.freeze; for (const k of ["fadeIn", "fadeOut"]) sliders.get(k).el.hidden = recipe.loop; picture.set({ path: recipe.path, still: recipe.freeze ? recipe.still / 100 : null });
	}
	const nothing = () => { silence(); picture.drop(); asked.close(); recipe = ready = editing = made = held = null; busy = false; drawn = ""; stopped(""); };
	const begin = () => { if (!recipe) { const c = chosen(); if (c) openClip(c); } show(); if (recipe && !made && !busy) wish(false); };
	hub.on("doc", () => { if (seen) show(); }); hub.on("selection", () => { if (seen) { if (!recipe) begin(); else buttons(); } }); hub.on("tab", () => { nothing(); if (seen) begin(); }); hub.on("audio", () => { if (held) wish(held.loud, held.id); });
	show();
	return {
		show(yes) { if (yes === seen) return; seen = yes; if (yes) begin(); else { silence(); picture.drop(); rest(); } },
		open(what) { const s = hub.sound(), c = what?.clip && s?.clips.find((x) => x.id === what.clip), f = what?.file && files().find((x) => x.id === what.file); if (c && c.file !== null) openClip(c); else if (f) openFile(f, null); },
		key(e) { if (e.key !== "Escape" || !stopAt) return false; silence(); return true; }
	};
}
export const page = { id: "grains", text: "Grains", tip: "Makes a new sound out of tiny pieces of one you have: charges, hums that loop, shatters, risers", create };
/** For the menu of a clip. */
export const clipLines = (hub, ids) => { const s = hub.sound(), c = ids.length === 1 && s?.clips.find((x) => x.id === ids[0]); if (!c || c.file === null) return []; const own = s.files.find((f) => f.id === c.file)?.made?.by === "grains"; return [{ text: own ? "Change Its Grains" : "Make Grains of It", first: own, run: () => hub.design("grains", { clip: c.id }) }]; };
