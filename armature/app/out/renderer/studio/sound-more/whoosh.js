// The page "Whoosh" (docs/180-whoosh.md): what moves, how fast it is over time with its swings, the sliders, and the whooshes that are made for them. Below it: lines that follow the motion, and sounds on footsteps.
// Motion and sounds are worked out in small pieces between two pictures of the window, so it is never held.
import { app } from "../app.js";
import { sizeOf, turnOf } from "../turns.js";
import { el, button, makeSwitch, showSwitch, choice, select, fill, withFoot, toPos, fromPos, rounded } from "../sound-fx-panel.js";
import { RATE, hitOf } from "../../../shared/sound.mjs";
import { contacts, whyNone, feetOf, motionOf, pointsOf, sameMotion, surveying, swings as swingsOf, tracing, SWING } from "../../../shared/sound-more/path.mjs";
import { CONTROLS, KINDS, VERSION, first, allNow, kindFor, read, recipe, rendering } from "../../../shared/sound-more/whoosh.mjs";
import { FOLLOWS, LINES, lineFromMotion, placeOnMoments, putWhoosh } from "../../../shared/sound-more/whoosh-edit.mjs";

const PAD = 6, within = (v, a, b) => Math.min(b, Math.max(a, v)), SEEDS = 1000000, STEP = 7919, sec = (n) => `${(n / RATE).toFixed(2)} s`, INK = { bg: "", grid: "", line: "", curve: "", point: "", swing: "", now: "" };
let coloured = false; const colours = () => { if (!coloured) { coloured = true; window.Look.colours(INK, { bg: "--sp-plot", grid: "--sp-grid", line: "--sp-zero", curve: "--sp-curve", point: "--sp-point", swing: "--wh-swing", now: "--sv-cti" }); } };
const rig = { poseAt: app.poseAt, poseToWorld: app.poseToWorld, holds: app.sceneDeps.holds, sceneAt: app.sceneAt, anims: app.sceneDeps.anims };

// --- work in small pieces ---
const line = new MessageChannel(), waiting = []; line.port1.onmessage = () => waiting.shift()?.();
const breath = () => new Promise((r) => { waiting.push(r); line.port2.postMessage(0); });
/** Runs a generator for a few milliseconds at a time. null when `alive` says that nobody needs it any more. */
async function slices(g, alive, said) { for (;;) { const t = performance.now(); let r; do { r = g.next(); if (r.done) return r.value; } while (performance.now() - t < 6); said?.(r.value); await breath(); if (!alive()) return null; } }

/** A slider of the page. What it sets is no step to undo: the document changes when a whoosh is added. */
function slider([key, label, min, max, unit, tip], rest, run) {
	const box = el("div", "sp-slider"), r = el("input"), fine = unit === "st" ? 1 : 0; let value = min;
	const put = (v) => { value = v; r.value = String(Math.round(toPos(v, min, max) * 1000)); window.Look.range(r); n.set(v); }, n = app.numberField({ value, step: unit === "ms" ? 5 : unit === "st" ? .1 : 1, decimals: fine, suffix: ` ${unit}`, min, max, rest: () => rest(key), onScrubStart() {}, onScrubEnd() {}, onScrubCancel() {}, onChange: (v) => { put(v); run(key, v); }, onEditStart: () => (v) => { put(v); run(key, v); } });
	n.el.title = `${tip}. Double-click the slider for the usual value`; n.el.setAttribute("aria-label", `${label}, ${unit}`); r.type = "range"; r.min = "0"; r.max = "1000"; r.step = "1"; r.title = tip; r.setAttribute("aria-label", label);
	r.addEventListener("input", () => { value = rounded(fromPos(r.value / 1000, min, max), fine); n.set(value); run(key, value); }); r.addEventListener("dblclick", () => { put(rest(key)); run(key, rest(key)); }); r.addEventListener("pointerup", () => r.blur());
	box.append(r, n.el); const f = el("div", "sp-field"), t = el("span", undefined, label); f.dataset.param = key; t.title = tip; f.append(t, box); return { el: f, set: put };
}
const field = (text, tip, what) => { const f = el("div", "sp-field"), t = el("span", undefined, text); t.title = tip; f.append(t, what); return f; };

/** The speed over the whole animation, its swings, and where the playhead is. A click chooses the swing there. */
function createGraph(pick) {
	colours(); const c = el("canvas", "wh-graph"); c.title = "How fast it is over the whole animation. Click a swing to choose it"; c.setAttribute("aria-label", "Speed over time. The list below holds the same swings"); let o = { m: null, list: [], at: -1, now: 0, long: 1 };
	const draw = () => {
		const { w, h, W, H, k } = sizeOf(c); if (!w || !h) return; if (c.width !== W) c.width = W; if (c.height !== H) c.height = H; const x = c.getContext("2d"), { m, list, at, now, long } = o, X = (s) => PAD + s / long * (w - 2 * PAD); x.setTransform(k, 0, 0, k, 0, 0); x.fillStyle = INK.bg; x.fillRect(0, 0, w, h); if (!m) return;
		let top = SWING.least; for (const v of m.speed) if (v > top) top = v; const Y = (v) => h - PAD - v / top * (h - 2 * PAD - 4); list.forEach((s, i) => { x.globalAlpha = i === at ? 1 : .45; x.fillStyle = INK.swing; x.fillRect(X(s.start), PAD, Math.max(1, X(s.end) - X(s.start)), h - 2 * PAD); }); x.globalAlpha = 1; x.fillStyle = INK.line; x.fillRect(PAD, h - PAD, w - 2 * PAD, 1);
		x.strokeStyle = INK.curve; x.lineWidth = 1.5; x.lineJoin = "round"; x.beginPath(); const n = Math.max(1, Math.floor(m.n / (w - 2 * PAD))); for (let i = 0; i < m.n; i += n) { let v = 0; for (let j = i; j < Math.min(m.n, i + n); j++) v = Math.max(v, m.speed[j]); x.lineTo(X(m.from + i * m.step), Y(v)); } x.stroke();
		x.fillStyle = INK.point; list.forEach((s, i) => { x.beginPath(); x.arc(X(s.peak), Y(s.speed), i === at ? 4.5 : 3, 0, 7); x.fill(); }); x.fillStyle = INK.now; x.fillRect(X(now) - .75, PAD, 1.5, h - 2 * PAD);
	}, { now: drawNow, soon } = turnOf(draw);
	c.addEventListener("click", (e) => { const r = c.getBoundingClientRect(), s = (e.clientX - r.left - PAD) / (r.width - 2 * PAD) * o.long; let best = -1, far = Infinity; o.list.forEach((w, i) => { const d = s >= w.start && s <= w.end ? 0 : Math.min(Math.abs(s - w.start), Math.abs(s - w.end)); if (d < far) { far = d; best = i; } }); if (best >= 0) pick(best); });
	new ResizeObserver(drawNow).observe(c); window.Look.onTheme(soon, false); return { el: c, set(p) { o = { ...o, ...p }; soon(); } };
}

function create(host, hub) {
	let seen = false, known = null, turn = 0, points = [], motion = null, list = [], at = 0, chosen = null, settings = first("fist"), auto = true, byHand = false, hear = true, sound = null, making = 0, stopAt = 0, timer = 0, busy = false, working = false, moves = new Map(), old = [], steps = null, noSteps = "", latency = 0;
	const traces = new Map(), files = () => hub.sound().files, mine = () => files().filter((f) => f.made?.by === "whoosh"), long = () => Math.round(hub.doc().comp.length * RATE), point = () => points.find((p) => p.id === chosen) ?? null;

	// --- what there is to see ---
	const hint = el("p", "sp-hint"), body = el("div", "wh-body"), what = select("What moves", [], (id) => { chosen = id; byHand = true; at = 0; if (auto) kindOf(); void look(); }), kind = select("Kind of whoosh", Object.entries(KINDS).map(([k, v]) => [k, v.text]), (k) => { auto = false; settings = { ...first(k), pan: settings.pan, even: settings.even, seed: settings.seed }; show(); wish(true); });
	const graph = createGraph((i) => { at = i; listed(); wish(true); }), rows = el("div", "wh-list"); rows.setAttribute("role", "listbox"); rows.setAttribute("aria-label", "Swings");
	const play = button("btn primary sp-small", "Play", "Plays the whoosh of the chosen swing; again stops it", () => { if (stopAt) return silence(); void get().then((s) => { if (s) start(s); }); }), film = button("btn sp-small", "Play with Picture", "Plays the animation around this swing with the whoosh", () => void withPicture()), once = makeSwitch("Play at Once", "On: plays the whoosh after every change", () => { hear = !hear; showSwitch(once, hear); if (!hear) silence(); });
	const other = button("btn sp-small", "Another Take", "The same settings with other noise", () => { settings = { ...settings, seed: (settings.seed + 1) % SEEDS }; wish(true); }), one = button("btn sp-small", "Add This", "", () => void add([at])), all = button("btn sp-small", "Add All", "", () => void add(list.map((_, i) => i))), acts = el("div", "sp-acts"), state = el("p", "sp-hint wh-state"); acts.append(film, other, once); state.setAttribute("role", "status"); showSwitch(once, hear);
	const sliders = new Map(CONTROLS.map((c) => [c[0], slider(c, (k) => first(settings.kind)[k], (k, v) => { settings = { ...settings, [k]: v }; wish(true); })])), main = el("div", "wh-main"); main.append(...[...sliders.values()].map((s) => s.el));
	const loud = choice("Loudness of slower swings", [[false, "As Fast", "A slower swing is quieter than the fastest one"], [true, "All Equal", "Every swing is equally loud"]], (v) => { settings = { ...settings, even: v }; show(); wish(true); }); main.append(field("Loudness", "Whether a slower swing is quieter than the fastest one", loud.el));
	const warn = el("div", "wh-warn"), told = el("span"), again = button("btn sp-small", "Make Again", "Makes them anew for the animation as it is now. Their clips stay where they are", () => void renew()), go = button("btn sp-small", "Move to Swings", "Puts the clips on the swings' new places", () => { const group = {}; for (const [id, to] of moves) hub.edit((d) => hub.edits.placeHit(d, [id], to, { alone: true }), "move whooshes", group); moves = new Map(); stale(); }); warn.append(told, again, go); warn.setAttribute("role", "status");

	// lines that follow the motion
	const follow = { to: "clip", key: "volume", by: "speed", low: LINES.volume.low, high: LINES.volume.high }, target = select("What gets the line", [], (v) => { follow.to = v; buttons(); }), key = select("What the line sets", Object.entries(LINES).map(([k, v]) => [k, v.text]), (k) => { follow.key = k; follow.low = LINES[k].low; follow.high = LINES[k].high; ends(); buttons(); }), by = choice("What it follows", Object.entries(FOLLOWS).map(([k, v]) => [k, v, { speed: "Faster is more", height: "Higher is more", side: "From the left to the right of the picture" }[k]]), (v) => { follow.by = v; by.set(v); });
	const edges = el("div", "sp-acts wh-ends"), ends = () => { const L = LINES[follow.key], box = (k, text) => { const n = app.numberField({ value: follow[k], step: follow.key === "filter" ? 20 : .5, decimals: follow.key === "filter" ? 0 : 1, suffix: L.unit && ` ${L.unit}`, min: L.range[0], max: L.range[1], rest: () => L[k], onScrubStart() {}, onScrubEnd() {}, onScrubCancel() {}, onChange: (v) => { follow[k] = v; }, onEditStart: () => (v) => { follow[k] = v; } }); n.el.title = text; n.el.setAttribute("aria-label", text); n.el.dataset.end = k; return n.el; }; edges.replaceChildren(box("low", "Value at the least"), el("span", "sp-label", "to"), box("high", "Value at the most")); };
	const draw = button("btn sp-small", "Draw Line", "Draws the line from the motion. It can be changed by hand afterwards", () => { const c = [...hub.selection], r = hub.edit((d) => lineFromMotion(d, follow.to === "clip" ? { clip: c[0] } : { track: follow.to }, motion, follow), "line from motion"); if (r.points) hub.notice(`The line follows ${point().text} with ${r.points} points.`); }), lines = el("div", "wh-main"); lines.append(field("Of", "The chosen clip, or a whole track", target), field("Sets", "What the line changes", key), field("Follows", "What of the motion it follows", by.el), field("From", "The values at the least and at the most", edges), draw);
	// sounds on footsteps
	const step = { file: "", only: "all", vary: true }, foot = select("Sound for the steps", [], (v) => { step.file = v; buttons(); }), which = choice("Which", [["all", "All", "Footsteps and landings"], ["step", "Steps", "One foot after the other"], ["landing", "Landings", "Both feet after a jump"]], (v) => { step.only = v; which.set(v); counts(); }), change = makeSwitch("A Little Different", "On: each one gets a slightly different pitch and volume", () => { step.vary = !step.vary; showSwitch(change, step.vary); }), found = el("p", "sp-hint");
	const on = button("btn sp-small", "Put on Steps", "Puts the sound on every one, its hit on the moment the foot comes down. Softer steps are quieter", () => { const l = chosenSteps(); hub.edit((d) => placeOnMoments(d, { file: step.file }, l, { vary: step.vary ? { pitch: 1, volume: 1.5 } : undefined }), "sounds on steps"); }), ground = el("div", "wh-main"); ground.append(found, field("Sound", "A sound of this document", foot), field("Which", "Footsteps, landings or both", which.el), on, change); showSwitch(change, step.vary); which.set("all"); by.set("speed"); ends();
	const fold = (text, tip, box) => { const b = button("sp-fold", text, tip, () => { box.hidden = !box.hidden; b.setAttribute("aria-expanded", String(!box.hidden)); }), all = el("div", "wh-more"); b.prepend(window.Suite.icon("right")); b.setAttribute("aria-expanded", String(!box.hidden)); all.append(b, box); return all; }; lines.hidden = true;
	const head = el("div", "wh-head"); head.append(what, kind); body.append(graph.el, rows, acts, state, main); host.classList.add("wh-page"); const end = el("div", "sp-acts"); end.append(play, one, all); const [, low] = withFoot(host, [warn, head, hint, body, fold("Line from Motion", "Volume, pan, pitch or a filter that goes as something moves", lines), fold("Footsteps", "Sounds where feet come down", ground)], [end]);

	// --- the motion ---
	const say = (text) => { state.textContent = text; }, moved = () => known === null || known.doc !== hub.doc() && !sameMotion(known.doc, hub.doc());
	/** Only when something that moves has changed: everything is looked at anew, after a moment of rest. */
	const changed = () => { if (!seen) return; if (moved()) { clearTimeout(timer); timer = setTimeout(() => void fresh(), known ? 250 : 0); } else { known.doc = hub.doc(); listed(); if (!busy && mine().some((f) => !traces.has(f.made.data?.point) && points.some((p) => p.id === f.made.data?.point))) void look(); else stale(); } buttons(); };
	async function fresh() {
		const doc = hub.doc(), mineNow = ++turn, alive = () => mineNow === turn && seen; known = { doc }; traces.clear(); steps = null; sound = null; making++; busy = true; say("Looking at the motion."); const pts = pointsOf(doc, rig), l = await slices(surveying(doc, rig, pts), alive, (v) => say(`Looking at the motion: ${Math.round(v * 100)} %`)); if (!l) { if (mineNow === turn) known = null; return; }
		points = l.toSorted((a, b) => b.speed - a.speed); const best = points[0], now = points.find((p) => p.id === chosen); if (!now || !byHand && now.speed < SWING.least && best !== now) { // the fastest first; what was chosen by hand stays
			byHand = false; chosen = best?.id ?? null; at = 0; if (auto) kindOf(); } fill(what, points.map((p) => [p.id, `${p.text}, ${p.speed < SWING.least ? "too slow" : p === best ? "fastest" : "fast"}`])); what.value = chosen ?? ""; await look(); if (alive()) await findSteps();
	}
	/** The exact motion of the chosen point and of those that whooshes of this document were made for. */
	async function look() {
		if (!known) return; const mineNow = turn, want = [chosen, ...mine().map((f) => f.made.data?.point)].filter((id, i, a) => id && a.indexOf(id) === i && !traces.has(id) && points.some((p) => p.id === id)); busy = true;
		if (want.length) { const pts = points.filter((p) => want.includes(p.id)), t = await slices(tracing(known.doc, rig, pts), () => mineNow === turn && seen, (v) => say(`Looking at the motion: ${Math.round(v * 100)} %`)); if (!t) { if (mineNow === turn) known = null; return; } for (const p of pts) { const m = motionOf(t, p.id); traces.set(p.id, { m, list: m ? swingsOf(m) : [] }); } }
		if (chosen && points.length && !traces.has(chosen)) return; /* something else was chosen meanwhile: that look goes on */ const mineT = traces.get(chosen); motion = mineT?.m ?? null; list = mineT?.list ?? []; at = within(at, 0, Math.max(0, list.length - 1)); busy = false; show(); stale(); wish(false);
	}
	const kindOf = () => { const k = kindFor(point()); if (settings.kind !== k) settings = { ...first(k), pan: settings.pan, even: settings.even, seed: settings.seed }; };

	// --- the whooshes in the document ---
	const clipsOf = (f) => hub.sound().clips.filter((c) => c.file === f.id), fileFor = (s) => mine().find((f) => f.made.data?.point === chosen && Math.abs(f.made.data.peak - s.peak) < 48 && clipsOf(f).length) ?? null;
	/** Those that no longer fit the animation. */
	function stale() {
		old = []; const by = new Map(); if (!busy) for (const f of mine()) { const id = f.made.data?.point, t = traces.get(id); if (!t?.m) { if (id && points.length && !points.some((p) => p.id === id)) old.push({ f, to: null }); continue; } const r = read(f.made.data, () => null); if (r) { if (!by.has(id)) by.set(id, []); by.get(id).push({ f, r, t }); } }
		for (const l of by.values()) allNow(l.map((o) => o.r), l[0].t.m, l[0].t.list).forEach((n, i) => { if (!n?.same) old.push({ ...l[i], to: n?.swing ?? null }); });
		const can = old.filter((o) => o.to), n = can.length, gone = old.length - n; for (const id of [...moves.keys()]) if (!hub.sound().clips.some((c) => c.id === id)) moves.delete(id);
		told.textContent = [n && `The animation changed: ${n === 1 ? "1 whoosh no longer fits" : `${n} whooshes no longer fit`}.`, gone && `${gone === 1 ? "1 whoosh has" : `${gone} whooshes have`} no swing any more.`, !old.length && moves.size && `${moves.size === 1 ? "1 whoosh stayed" : `${moves.size} whooshes stayed`} in place while the swing moved.`].filter(Boolean).join(" "); again.hidden = !n; go.hidden = n > 0 || !moves.size; warn.hidden = !old.length && !moves.size;
	}
	/** hub.made writes the sound file; where it goes is this page's own edit, for it knows the hit to the sample. */
	const store = (r, s, name, label, group, to, tab) => hub.made({ name: name ?? `${KINDS[r.kind].text} Whoosh`, channels: s.channels, by: "whoosh", version: VERSION, data: r }, { tab, label, group, edit: (d, record) => putWhoosh(d, record, { hit: s.hit, ...to }) });
	/** Whether what was begun for this file and its motion can go on: another file can have the same motion, and is another one all the same. */
	const still = (tab, doc) => app.tabs.active() === tab && sameMotion(doc, hub.doc()), left = (n, of) => hub.notice(`Another file was opened meanwhile, so ${n ? `only ${n} of ${of} whooshes ${n === 1 ? "was" : "were"}` : of === 1 ? "the whoosh was not" : "no whoosh was"} made.`);
	async function renew() {
		if (working || !known) return; working = true; buttons(); const group = {}, label = "make whooshes again", doc = known.doc, tab = app.tabs.active(), todo = old.filter((o) => o.to); let n = 0;
		try { for (const { f, r, t, to } of todo) {
			const top = Math.max(...t.list.map((s) => s.speed)), { start: _a, peak, end: _b, speed: _c, top: _d, shape: _e, point: p, ...own } = r, next = recipe(p, own, t.m, to, top), s = await slices(rendering(next, t.m), () => still(tab, doc)); if (!s) break;
			const were = clipsOf(f).filter((c) => Math.abs(hitOf(hub.sound(), c) - peak) < 48).map((c) => c.id); if (!await store(next, s, f.name, label, group, { replace: f.id }, tab)) break; n++; if (Math.abs(to.peak - peak) >= 48) for (const id of were) moves.set(id, to.peak);
		} } finally { working = false; buttons(); } if (app.tabs.active() !== tab) { left(n, todo.length); return; }
		if (n) hub.notice(`${n === 1 ? "1 whoosh was" : `${n} whooshes were`} made again.`); if (known && sameMotion(doc, hub.doc())) known.doc = hub.doc(); listed(); stale();
	}

	// --- making one ---
	const seeded = (i) => (settings.seed + i * STEP) % SEEDS, recipeFor = (i) => recipe(chosen, { ...settings, seed: seeded(i) }, motion, list[i], Math.max(...list.map((s) => s.speed)));
	/** The whoosh of the chosen swing is made a moment after the last change. */
	function wish(loud) { sound = null; making++; if (loud) silence(); if (!list.length || busy || !seen) return; const mineNow = making; void get().then((s) => { if (s && mineNow === making && loud && hear && seen) start(s); }); }
	let under = null;
	function get() {
		if (sound) return Promise.resolve(sound); if (!list.length || busy) return Promise.resolve(null); const mineNow = making; if (under?.id === mineNow) return under.p; const r = recipeFor(at), m = motion, s0 = list[at];
		const p = slices(rendering(r, m), () => mineNow === making).then((s) => { if (!s || mineNow !== making) return null; sound = { ...s, r, swing: s0 }; say(`${sec(s.frames)} of sound, loudest at ${sec(s0.peak)}, ${s0.speed.toFixed(0)} studs a second.`); return sound; }, (e) => { console.error(e); say("This whoosh could not be made."); return null; }); under = { id: mineNow, p }; return p;
	}
	async function add(which) {
		if (one.disabled || working || !which.length) return; working = true; buttons(); const group = {}, label = which.length > 1 ? "add whooshes" : "add whoosh", doc = hub.doc(), tab = app.tabs.active(), jobs = which.map((i) => ({ i, r: recipeFor(i), s: list[i], f: fileFor(list[i]) })), m = motion, ids = []; let put = 0, kept = 0;
		try {
			for (const j of jobs) {
				if (jobs.length > 1) say(`Making ${put + kept + 1} of ${jobs.length}.`); const s = await slices(rendering(j.r, m), () => still(tab, doc)); if (!s) break;
				if (j.f && files().some((f) => f.id === j.f.id)) { if (!await store(j.r, s, j.f.name, label, group, { replace: j.f.id }, tab)) break; kept++; continue; }
				const got = await store(j.r, s, null, label, group, { at: j.s.peak }, tab); if (!got) break; put++; ids.push(...got.clips);
			}
		} finally { working = false; buttons(); } if (app.tabs.active() !== tab) { left(put + kept, jobs.length); return; } if (ids.length) hub.select(ids); if (put + kept) hub.notice([put && `${put === 1 ? "1 whoosh was" : `${put} whooshes were`} added.`, kept && `${kept === 1 ? "1 was" : `${kept} were`} changed.`].filter(Boolean).join(" ")); say(""); listed(); stale(); buttons();
	}

	// --- hearing it ---
	function start(s, from = 0) { hub.preview({ channels: s.channels, frames: s.frames }, { from }); stopAt = performance.now() + (s.frames - from) / RATE * 1000; play.textContent = "Stop"; const mineNow = stopAt; setTimeout(() => { if (stopAt === mineNow) silence(false); }, (s.frames - from) / RATE * 1000 + 30); }
	function silence(end = true) { if (!stopAt) return; stopAt = 0; play.textContent = "Play"; if (end) hub.endPreview(); }
	/** The animation plays from a little before the swing. As soon as its picture moves the whoosh starts at the place it is at, as much further on as the output is late. */
	let filming = 0;
	async function withPicture() {
		if (filming) { filming = 0; if (hub.playing()) hub.toggle(); silence(); return; } const s = await get(); if (!s) return; silence(); if (hub.playing()) hub.toggle(); const store = hub.store(), was = store.time, before = Math.round(.35 * RATE), t0 = s.at - before, n = s.frames + before, channels = s.channels.map((c) => { const o = new Float32Array(n); o.set(c, before); return o; }), mineNow = filming = performance.now(); latency = (await hub.player.report()).latency ?? latency; if (filming !== mineNow) return;
		const fps = hub.doc().comp.fps, from = Math.max(0, Math.floor(Math.max(0, t0) / RATE * fps) / fps), to = (t0 + n) / RATE + .15; store.setTime(from); hub.toggle(); film.textContent = "Stop"; let on = false; const end = () => { filming = 0; film.textContent = "Play with Picture"; silence(); if (hub.store() === store) store.setTime(was); };
		const step = () => { if (filming !== mineNow || hub.store() !== store || !seen || !hub.playing()) { if (filming === mineNow || !filming) end(); return; } const t = store.time; if (!on && t > from) { on = true; start({ channels, frames: n }, Math.max(0, Math.round(t * RATE) - t0 + Math.round(latency * RATE / 1000))); } if (t >= to || on && t < from) { hub.toggle(); return end(); } if (performance.now() - mineNow > (to - from) * 1000 + 3000) { hub.toggle(); return end(); } requestAnimationFrame(step); }; requestAnimationFrame(step);
	}

	// --- footsteps ---
	async function findSteps() { if (!known || steps) return; const mineNow = turn, feet = feetOf(known.doc, rig); found.textContent = "Looking for footsteps."; const t = feet.length ? await slices(tracing(known.doc, rig, feet), () => mineNow === turn && seen) : null; if (mineNow !== turn) return; steps = t ? contacts(t, feet) : feet.length ? null : []; noSteps = steps && !steps.length ? whyNone(t, feet) : ""; counts(); }
	const chosenSteps = () => (steps ?? []).filter((s) => step.only === "all" || s.kind === step.only), counts = () => { const n = (k) => (steps ?? []).filter((s) => s.kind === k).length, a = n("step"), b = n("landing"); found.textContent = a + b ? `${a} footstep${a === 1 ? "" : "s"}, ${b} landing${b === 1 ? "" : "s"}.` : steps && noSteps ? `No footsteps: ${noSteps}.` : ""; buttons(); };

	// --- showing ---
	function listed() {
		const has = list.map((s) => fileFor(s) !== null), sign = JSON.stringify([list.map((s) => s.peak), has, at, chosen]); graph.set({ m: motion, list, at, long: long(), now: hub.sample() }); if (rows.dataset.all !== sign) { rows.dataset.all = sign; rows.replaceChildren(...list.map((s, i) => { const b = button("wh-row", undefined, `Swing ${i + 1}: from ${sec(s.start)} to ${sec(s.end)}, fastest at ${sec(s.peak)}. Click to choose and hear it`, () => { at = i; listed(); wish(true); if (!hub.playing()) hub.store().setTime(s.peak / RATE); }); b.setAttribute("role", "option"); b.setAttribute("aria-selected", String(i === at)); b.classList.toggle("on", i === at); b.dataset.swing = String(i); b.append(el("span", "wh-n", String(i + 1)), el("span", undefined, sec(s.peak)), el("span", "wh-fast", `${s.speed.toFixed(0)} studs/s`), el("span", "wh-has", has[i] ? "Added" : "")); return b; })); }
		one.textContent = has[at] ? "Change This" : "Add This"; one.title = has[at] ? "Makes the whoosh of this swing anew with these settings. Its clip stays where it is" : "Puts the whoosh into the tracks, its loudest moment on the fastest moment of the swing"; const every = list.length > 0 && has.every(Boolean); all.textContent = every ? "Change All" : "Add All"; all.title = every ? "Makes all whooshes of this list anew with these settings" : "A whoosh for every swing in the list. Those that are there are made anew with these settings"; buttons();
	}
	function show() {
		kind.value = settings.kind; kind.title = KINDS[settings.kind].tip; for (const [k, s] of sliders) s.set(settings[k]); loud.set(settings.even); what.value = chosen ?? ""; const still = !busy && !list.length; hint.hidden = !still; hint.textContent = !points.length ? "Nothing moves here yet. Animate something, or wait until the characters are loaded." : points.every((p) => p.speed < SWING.least) ? "Nothing in this animation moves fast enough for a whoosh. Make a movement faster." : "It makes no swing that is fast enough. Choose something else that moves, or make it faster."; body.hidden = low.hidden = !points.length; if (still) say(""); listed();
	}
	const buttons = () => {
		const no = !list.length || busy; for (const b of [play, film, other]) b.disabled = no; one.disabled = all.disabled = no || working; again.disabled = working; const s = hub.sound(), c = [...hub.selection]; fill(target, [["clip", c.length === 1 ? "Chosen Clip" : "Chosen Clip (choose one)"], ...s.tracks.map((t) => [t.id, t.name])]); if (follow.to !== "clip" && !s.tracks.some((t) => t.id === follow.to)) follow.to = "clip"; target.value = follow.to; draw.disabled = !motion || follow.to === "clip" && c.length !== 1 || follow.to !== "clip" && follow.key === "pitch"; draw.title = follow.to !== "clip" && follow.key === "pitch" ? "Only clips have a line for pitch" : "Draws the line from the motion. It can be changed by hand afterwards";
		const l = s.files.filter((f) => f.made?.by !== "whoosh"); fill(foot, l.length ? l.map((f) => [f.id, f.name]) : [["", "No sounds yet"]]); if (!l.some((f) => f.id === step.file)) step.file = l[0]?.id ?? ""; foot.value = step.file; on.disabled = !step.file || !chosenSteps().length;
	};

	hub.on("doc", changed); hub.on("selection", () => { if (seen) buttons(); }); hub.on("time", () => { if (seen) graph.set({ now: hub.sample() }); }); hub.on("tab", () => { silence(); filming = 0; turn++; making++; known = null; chosen = null; byHand = false; auto = true; moves = new Map(); points = []; list = []; motion = null; sound = null; settings = first("fist"); if (seen) { show(); changed(); } });
	app.sceneDeps.onChange(() => { if (!known) return; known = null; if (seen) { clearTimeout(timer); timer = setTimeout(() => void fresh(), 250); } });
	warn.hidden = true; show();
	return {
		show(yes) { if (seen === yes) return; seen = yes; if (!yes) { silence(); making++; if (filming) { filming = 0; if (hub.playing()) hub.toggle(); } return; } changed(); if (known && !moved()) { show(); stale(); } },
		/** A clip that was made here opens with its own settings. */
		async open(o) {
			const c = o?.clip && hub.sound().clips.find((x) => x.id === o.clip), f = c && files().find((x) => x.id === c.file); if (f?.made?.by !== "whoosh") return; const r = read(f.made.data, (t) => { hub.notice(t, 8000); return null; }); if (!r) return; const tab = app.tabs.active(), here = () => seen && app.tabs.active() === tab; while (here() && (busy || !known)) await new Promise((go) => setTimeout(go, 50)); if (!here()) return; if (!points.some((p) => p.id === r.point)) { hub.notice("What this whoosh was made for is not in the animation any more."); return; }
			chosen = r.point; byHand = true; auto = false; const { start: _a, peak, end: _b, speed: _c, top: _d, shape: _e, point: _p, seed, ...own } = r; settings = { ...own, seed }; await look(); if (!here()) return; const i = list.reduce((a, s, n) => a < 0 || Math.abs(s.peak - peak) < Math.abs(list[a].peak - peak) ? n : a, -1); at = Math.max(0, i); settings = { ...settings, seed: (((seed - at * STEP) % SEEDS) + SEEDS) % SEEDS }; show(); wish(false);
		}
	};
}
export const whooshPage = { id: "whoosh", text: "Whoosh and Steps", tip: "Whooshes that follow a hand, a foot or a weapon, and sounds on footsteps", create };
/** For the menu of a clip: its settings when it was made here. */
export const clipLines = (hub, ids) => { const c = ids.length === 1 && hub.sound().clips.find((x) => x.id === ids[0]), f = c && hub.sound().files.find((x) => x.id === c.file); return f?.made?.by === "whoosh" ? [{ text: "Change Whoosh", first: true, run: () => hub.design("whoosh", { clip: c.id }) }] : []; };
