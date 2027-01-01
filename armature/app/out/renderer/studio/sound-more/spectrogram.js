// The spectrogram (docs/180-repair.md): a sound as a picture, time to the right and pitch upwards, on which one chooses an area and erases, heals, moves or cleans it. The sums run in a worker of its own; here are the picture, the
// drawing of areas, the list of steps with its own undo, and the one step in the document when it is applied.
import { app } from "../app.js";
import { sizeOf } from "../turns.js";
import { soundOf } from "../../../shared/sound.mjs";
import { BY, LIMITS, STEPS, VERSION, boundsOf, checkRecipe, newStep } from "../../../shared/sound-more/repair.mjs";
import { AREA } from "../../../shared/sound-more/repair-area.mjs";
import { SHARP, TILE, hzAt, levelFor, marksOf, paint, rowsOf, sayHz, saySeconds, thinned, timeStep, toDb, upAt } from "../../../shared/sound-more/repair-view.mjs";
import { isRepaired, originalOf, swapSound } from "../../../shared/sound-more/repair-edit.mjs";
import { button, choice, el, iconButton, press, select, slider } from "../sound-fx-panel.js";

const LEFT = 44, RULER = 18, WAVE = 54, RATE = 48000, MEMORY = 220e6, { min, max, round, floor, abs } = Math, clamp = (v, a, b) => min(b, max(a, v));
const TOOLS = [["box", "Box", "Choose a rectangle of time and pitch (1)"], ["lasso", "Outline", "Draw round what you mean (2)"], ["brush", "Brush", "Paint over what you mean (3)"], ["lines", "Harmonics", "Choose a tone and its multiples: press on the lowest line and drag over its time (4)"]];
const VIEWS = [["now", "Repaired", "See and hear the sound with all steps"], ["before", "Original", "See and hear the sound as it came"], ["removed", "Removed", "See and hear only what the steps took away"]];
/** What to do before Noise can work. */
const LEARN = "First choose a place on the picture where only the noise is heard. It is learnt there and taken from the whole sound";
const DOES = [["Erase", "Takes the area out of the sound (Delete)", "gain", {}], ["Volume", "Makes the area quieter or louder", "gain", { volume: -12 }], ...["heal", "pitch", "parts", "noise", "hum", "clicks", "clip", "reverb"].map((k) => [STEPS[k].name, STEPS[k].tip, k, {}])];
const fineness = ([, , lo, hi, , unit, how]) => how === "whole" ? [0, .1] : unit === "s" || unit === "Hz" && hi <= 20 ? [2, .02] : unit === "dB" || unit === "ms" && hi <= 20 || unit === "Hz" ? [1, .2] : unit === "st" ? [2, .05] : [0, .5];

/** The steps of a sound while they are worked on: { steps, volume, area (what is chosen now), open (the step whose settings show) } with an undo of its own. A group is one movement by hand. */
class Work {
	constructor(doc, tell) { Object.assign(this, { now: doc, past: [], future: [], group: null, tell }); }
	doc = () => this.now;
	edit = (fn, label, group) => { const r = fn(this.now), d = r?.doc ?? r; if (!d || d === this.now) return {}; if (!group || group !== this.group) { this.past.push(this.now); if (this.past.length > 300) this.past.shift(); } this.future = []; this.group = group ?? null; this.now = d; this.tell(); return {}; };
	undo() { if (!this.past.length) return false; this.future.push(this.now); this.now = this.past.pop(); this.group = null; this.tell(); return true; }
	redo() { if (!this.future.length) return false; this.past.push(this.now); this.now = this.future.pop(); this.group = null; this.tell(); return true; }
}

function create(host, hub) {
	// ---- what is there
	const root = el("div", "sg-page"), bar = el("div", "sg-bar"), main = el("div", "sg-main"), view = el("div", "sg-view"), base = el("canvas"), over = el("canvas", "sg-over"), empty = el("div", "sg-empty"), side = el("div", "sg-side"), foot = el("div", "sg-foot");
	root.dataset.editor = "spectrogram"; over.setAttribute("role", "img"); over.setAttribute("aria-label", "Spectrogram: drag to choose an area"); view.append(base, over, empty); main.append(view, side); root.append(bar, main, foot); host.append(root);
	/** s: the sound in front: { file, clip, from: {sha, ext, name}, audio, work, see, applied, lost }. Steps that were not applied yet stay for as long as the app runs. */
	let s = null, shown = false, worker = null, gen = 0, id = 0, tool = "box", of = "now", scale = "log", size = SHARP[1], floorDb = -100, soft = 30, brush = 14, count = 12, width = 40, hover = null, drag = null, playing = null, busy = "", said = "", wanted = "", dirty = false, frame = 0, want = null, applying = false, lacking = 0;
	const perFile = new WeakMap(), keptHere = () => { const t = app.tabs.active(); let m = perFile.get(t); if (!m) perFile.set(t, m = new Map()); return m; }; // each open file has its own: the same sound can be in two
	const tiles = new Map(), waits = new Map(), notes = new Map(); let bytes = 0, clockNow = 0;
	const C = {}, names = Object.fromEntries(["0", "1", "2", "3", "4", "5", "6", "ground", "line", "label", "wave", "area", "old", "play"].map((k) => [k, `--sg-${k}`])); let colours = null, theme = 0;
	window.Look.colours(C, names); window.Look.onTheme(() => { colours = null; theme++; draw(); }, false);
	const map = () => { if (colours) return colours; const c = document.createElement("canvas"); c.width = 256; c.height = 1; const g = c.getContext("2d", { willReadFrequently: true }), l = g.createLinearGradient(0, 0, 256, 0); for (let i = 0; i < 7; i++) l.addColorStop(i / 6, C[i]); g.fillStyle = l; g.fillRect(0, 0, 256, 1); return colours = new Uint32Array(g.getImageData(0, 0, 256, 1).data.buffer.slice(0)); };

	// ---- the worker
	const ask = (d) => new Promise((yes, no) => { const n = ++id; waits.set(n, { yes, no }); worker.postMessage({ ...d, id: n }); });
	function stop() { worker?.terminate(); worker = null; for (const w of waits.values()) w.no(new Error("The spectrogram was closed.")); waits.clear(); tiles.clear(); bytes = 0; wanted = ""; busy = ""; }
	function start() {
		stop(); const mine = s; try { worker = new Worker(new URL("./spectrogram-worker.js", import.meta.url), { type: "module" }); } catch (e) { broke(e.message); return; }
		const w = worker; w.onerror = (e) => { if (w === worker) broke(e.message || "its worker could not be loaded"); }; w.onmessage = ({ data }) => { if (w === worker && mine === s) heard(data); }; w.postMessage({ do: "open", gen: ++gen, channels: s.audio.channels }); steps(); draw();
	}
	function broke(why) { stop(); nothing(`The spectrogram stopped: ${why}`, "Try Again", () => { if (s) { empty.hidden = true; start(); } }); }
	function heard(d) {
		if (d.do === "fault") return broke(d.why); if (d.do === "answer") { const w = waits.get(d.id); waits.delete(d.id); if (d.wrong) w?.no(new Error(d.wrong)); else w?.yes(d); return; } if (d.gen !== undefined && d.gen !== gen && d.do !== "tile" && d.do !== "changed") return;
		switch (d.do) {
			case "tile": { const key = keyOf(d.of, d.size, d.z, d.i), old = tiles.get(key); if (old) bytes -= old.bytes; const t = { ...d, bytes: d.out.length + d.lo.length * 8, used: ++clockNow, stale: false, picture: null }; tiles.set(key, t); bytes += t.bytes; draw(); break; }
			case "changed": for (const t of tiles.values()) if (t.of !== "before") { const hop = 2 ** t.z, a = t.i * TILE * hop - t.size, b = (t.i + 1) * TILE * hop + t.size; if (a < d.to && b > d.from) t.stale = true; } wanted = ""; draw(); break;
			case "step": busy = d.of > 1 ? `Step ${d.i + 1} of ${d.of}…` : "Working…"; tell(); break;
			case "stepped": notes.set(d.i, d.note); told(); break;
			case "wrong": notes.set(d.i, d.why); told(); break;
			case "ready": busy = ""; tell(); break;
		}
	}
	let later = 0;
	/** The steps go to the worker once in a picture's time, however fast a slider moves. */
	function steps() {
		later ||= requestAnimationFrame(() => { later = 0; if (!worker || !s) return; const d = s.work.now; notes.clear(); try { checkRecipe({ steps: d.steps, volume: d.volume }); said = ""; } catch (e) { said = e.message; tell(); return; } busy = d.steps.some((x) => x.on) ? "Working…" : ""; worker.postMessage({ do: "steps", gen: ++gen, steps: d.steps, volume: d.volume }); tell(); });
	}

	// ---- opening a sound
	function nothing(text, label, run) { empty.replaceChildren(el("p", "sp-hint", text)); if (label) empty.append(button("btn sp-small", label, label, run)); empty.hidden = false; }
	const clipNow = () => hub.selection.size ? [...hub.selection][0] : null;
	/** A sound that isn't in memory is looked for when it is asked for; missing is only what was looked for. */
	const reading = (a, sha) => { const first = !want.looked?.has(sha); (want.looked ??= new Set()).add(sha); return a.state === "loading" || a.state === "missing" && first; };
	/** Steps that were all in the document follow it; what was not applied yet stays as it is. */
	const follows = (k, recipe) => { const was = k.applied; k.applied = key(recipe ?? { steps: [], volume: 0 }); if (key(k.work.now) === was && was !== k.applied) k.work.edit((d) => ({ ...d, steps: recipe?.steps ?? [], volume: recipe?.volume ?? 0, open: null }), "from the animation"); };
	function open(what) {
		want = what ?? want; if (!shown || !want) { if (shown && !s) none(); return; } const sound = soundOf(hub.doc()), clip = want.clip ? sound.clips.find((c) => c.id === want.clip) : null, file = sound.files.find((f) => f.id === (clip?.file ?? want.file)); if (!file) { shut(); none(); return; }
		let from = { sha: file.sha, ext: file.ext, name: file.name }, recipe = null, lost = ""; if (isRepaired(file)) {
			try { recipe = checkRecipe(file.made.data); } catch { recipe = null; lost = "The steps of this repair can't be read, so it is taken as it is."; }
			if (recipe?.from) { const o = originalOf(sound, file) ?? { ...recipe.from, name: file.name, path: null }, a = hub.audioFor(o); if (a.state === "ready" && a.frames === file.frames) from = { sha: o.sha, ext: o.ext, name: originalOf(sound, file)?.name ?? file.name }; else if (reading(a, o.sha)) { shut(); nothing("The sound is being read…"); return; } else { recipe = null; lost = "The original isn't there any more, so the steps done before can't be changed. You go on from the sound as it is."; } }
		}
		if (s && s.file.sha === file.sha && worker) { Object.assign(s, { file, clip: clip?.id ?? null }); refresh(); return; }
		const audio = hub.audioFor(from.sha === file.sha ? file : { ...from, path: null }); if (audio.state !== "ready") { shut(); nothing(reading(audio, from.sha) ? "The sound is being read…" : audio.why ? `This sound can't be read: ${audio.why}` : "The file of this sound is missing. Find it in the Library first."); return; }
		if (audio.frames > LIMITS.longest) { shut(); nothing("This sound is longer than ten minutes, the most the spectrogram takes. Cut it first."); return; } if (!audio.frames) { shut(); nothing("There is nothing in this sound."); return; }
		shut(); const kept = keptHere(); let k = kept.get(file.sha); if (!k) { const doc = { steps: recipe?.steps ?? [], volume: recipe?.volume ?? 0, area: null, open: null }; k = { see: null, applied: key(doc), work: new Work(doc, () => changed()) }; kept.set(file.sha, k); }
		s = { file, clip: clip?.id ?? null, from, audio, lost, k, get work() { return k.work; }, get see() { return k.see; } }; empty.hidden = true; if (!k.see) whole(); start(); refresh();
	}
	const key = (d) => JSON.stringify([d.steps, d.volume]);
	function none() { nothing("Choose a clip to see its sound here.", "Open the Chosen Clip", () => { const c = clipNow(); if (c) open({ clip: c }); else hub.notice("Choose a clip first."); }); refresh(); }
	function shut() { quiet(); stop(); s = null; drag = null; hover = null; }

	// ---- where things are
	const dims = () => { const { w, h } = sizeOf(base); return { w: max(1, w - LEFT), h: max(1, h - RULER - WAVE), W: w, H: h }; };
	const xOf = (t) => LEFT + (t - s.see.from) / s.see.per, tOf = (x) => s.see.from + (x - LEFT) * s.see.per, yOf = (hz) => { const { h } = dims(), { lo, hi } = s.see; return RULER + (hi - upAt(scale, hz)) / (hi - lo) * h; }, hzOf = (y) => { const { h } = dims(), { lo, hi } = s.see; return hzAt(scale, hi - (y - RULER) / h * (hi - lo)); };
	function whole() { s.k.see = { from: 0, per: s.audio.frames / dims().w, lo: 0, hi: 1, all: true }; draw(); }
	function look(v) { const { w } = dims(), n = s.audio.frames, per = clamp(v.per, .25, max(.25, n / w)); let span = clamp(v.hi - v.lo, .05, 1), lo = clamp(v.lo, 0, 1 - span); s.k.see = { per, from: clamp(v.from, 0, max(0, n - w * per)), lo, hi: lo + span, all: per >= n / w * (1 - 1e-9) }; draw(); }
	const zoomTime = (by, x) => { const t = tOf(x), w = dims().w, per = clamp(s.see.per * by, .25, max(.25, s.audio.frames / w)); look({ ...s.see, per, from: t - (x - LEFT) * per }); };
	const zoomPitch = (by, y) => { const { lo, hi } = s.see, { h } = dims(), u = hi - (y - RULER) / h * (hi - lo), k = clamp((hi - lo) * by, .05, 1) / (hi - lo); look({ ...s.see, lo: u - (u - lo) * k, hi: u + (hi - u) * k }); };

	// ---- the picture
	const keyOf = (o, n, z, i) => `${o}/${n}/${z}/${i}`, draw = () => { frame ||= requestAnimationFrame(() => { frame = 0; if (shown) paintAll(); }); };
	const fitted = (c, { W, H }) => { const k = window.devicePixelRatio || 1, w = round(W * k), h = round(H * k); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext("2d"); g.setTransform(k, 0, 0, k, 0, 0); return g; };
	function picture(t, h) { const k = `${scale}/${s.see.lo}/${s.see.hi}/${h}/${floorDb}/${theme}`; t.used = ++clockNow; if (t.picture && t.pictured === k) return t.picture; const rows = rowsNow(t.size, h), c = t.picture ?? document.createElement("canvas"); c.width = TILE; c.height = h; const g = c.getContext("2d"), d = g.createImageData(TILE, h); paint(t, rows, h, map(), floorDb, new Uint32Array(d.data.buffer)); g.putImageData(d, 0, 0); t.picture = c; t.pictured = k; return c; }
	const rowMemory = new Map(); function rowsNow(n, h) { const k = `${n}/${scale}/${s.see.lo}/${s.see.hi}/${h}`; let r = rowMemory.get(k); if (!r) { if (rowMemory.size > 6) rowMemory.clear(); rowMemory.set(k, r = rowsOf(n, scale, s.see.lo, s.see.hi, h)); } return r; }
	/** The best tile that is there for a place: the right one, else one of a coarser level, else one of another kind of picture. */
	function best(z, i) { for (const n of [size, ...SHARP.filter((x) => x !== size)]) for (let q = z; q <= 16; q++) { const t = tiles.get(keyOf(of, n, q, i >> q - z)); if (t) return t; } return null; }
	function paintAll() {
		const d = dims(), g = fitted(base, d); g.fillStyle = C.ground; g.fillRect(0, 0, d.W, d.H); if (!s || !s.see) { fitted(over, d).clearRect(0, 0, d.W, d.H); return; } if (s.see.all ? s.see.per !== s.audio.frames / d.w : s.see.per > s.audio.frames / d.w) look({ ...s.see, per: s.audio.frames / d.w });
		const { per, from } = s.see, n = s.audio.frames, k = window.devicePixelRatio || 1, z = levelFor(per / k), span = TILE * 2 ** z, a = floor(from / span), b = min(floor((n - 1) / span), floor((from + d.w * per) / span)), h = round(d.h * k), mid = RULER + d.h + WAVE / 2, high = WAVE / 2 - 4, list = [];
		const top = levelFor(n / TILE) + 1; for (let i = 0; i <= floor((n - 1) / (TILE * 2 ** min(16, top))); i++) { const t = tiles.get(keyOf(of, size, min(16, top), i)); if (!t || t.stale) list.push({ of, size, z: min(16, top), i }); } // one look at the whole comes first: there is never nothing to see
		g.save(); g.beginPath(); g.rect(LEFT, 0, d.w, d.H); g.clip(); g.fillStyle = C.wave; const order = []; for (let i = a; i <= b; i++) order.push(i); const middle = (a + b) / 2; order.sort((p, q) => abs(p - middle) - abs(q - middle));
		for (const i of order) {
			const own = tiles.get(keyOf(of, size, z, i)); if (!own || own.stale) list.push({ of, size, z, i }); const t = best(z, i); if (!t) continue; const q = 2 ** t.z, x0 = max(i * span, t.i * TILE * q), x1 = min((i + 1) * span, t.i * TILE * q + t.count * q), sx = x0 / q - t.i * TILE, sw = (x1 - x0) / q; if (sw <= 0) continue;
			g.drawImage(picture(t, h), sx, 0, sw, h, xOf(x0), RULER, (x1 - x0) / per, d.h); const wide = max(1 / k, q / per); for (let c = floor(sx), e = min(t.count, sx + sw); c < e; c++) { const y = clamp(t.hi[c], -1, 1) * high, y2 = clamp(t.lo[c], -1, 1) * high; g.fillRect(xOf((t.i * TILE + c) * q), mid - y, wide, max(1 / k, y - y2)); }
		}
		g.restore(); scales(g, d); lacking = list.length; const w = JSON.stringify(list); if (worker && w !== wanted) { wanted = w; worker.postMessage({ do: "tiles", tiles: list }); } if (bytes > MEMORY) { const old = [...tiles].sort((p, q) => p[1].used - q[1].used); for (const [name, t] of old) { if (bytes < MEMORY * .7) break; tiles.delete(name); bytes -= t.bytes; } } drawOver();
	}
	function scales(g, d) {
		g.font = `10px ${getComputedStyle(root).fontFamily}`; g.textBaseline = "middle"; g.textAlign = "right"; let last = Infinity; for (const hz of marksOf(scale)) { const u = upAt(scale, hz); if (u < s.see.lo || u > s.see.hi) continue; const y = yOf(hz); g.fillStyle = C.line; g.fillRect(LEFT, round(y), d.w, 1); if (last - y > 13 && y > RULER + 4) { g.fillStyle = C.label; g.fillText(hz >= 1000 ? `${hz / 1000} k` : String(hz), LEFT - 5, y); last = y; } }
		g.textAlign = "left"; const step = timeStep(s.see.per), one = step * RATE; for (let i = Math.ceil(s.see.from / one); i * one <= min(s.audio.frames, s.see.from + d.w * s.see.per); i++) { const x = xOf(i * one); g.fillStyle = C.line; g.fillRect(round(x), 0, 1, d.H); g.fillStyle = C.label; if (x < d.W - 40) g.fillText(saySeconds(i * one, step), x + 3, RULER / 2); }
	}

	// ---- areas on the picture
	const form = (g, shape) => { // the path of a shape in points of the screen
		g.beginPath(); if (shape.kind === "box") { const y0 = yOf(shape.f[1]), y1 = yOf(shape.f[0]); g.rect(xOf(shape.t[0]), y0, (shape.t[1] - shape.t[0]) / s.see.per, max(1, y1 - y0)); return; }
		if (shape.kind === "lines") { for (let i = 1; i <= shape.count && shape.base * i < 24000; i++) { const y0 = yOf(min(24000, shape.base * i + shape.width / 2)), y1 = yOf(max(0, shape.base * i - shape.width / 2)); g.rect(xOf(shape.t[0]), y0, (shape.t[1] - shape.t[0]) / s.see.per, max(1, y1 - y0)); } return; }
		shape.points.forEach(([t, hz], i) => i ? g.lineTo(xOf(t), yOf(hz)) : g.moveTo(xOf(t), yOf(hz))); g.closePath();
	};
	const stroke = (g, shape) => { // a brush: its line, as thick as the brush is wide and high
		const p = shape.points.map(([t, hz]) => [xOf(t), yOf(hz)]), m = shape.points[shape.points.length >> 1][1], rx = shape.rt / s.see.per, ry = max(.5, shape.scale === "log" ? abs(yOf(m * 2 ** shape.rf) - yOf(m)) : abs(yOf(min(24000, m + shape.rf)) - yOf(max(0, m - shape.rf))) / 2); g.save(); g.scale(rx, ry); g.lineWidth = 2; g.lineCap = g.lineJoin = "round"; g.beginPath(); p.forEach(([x, y], i) => i ? g.lineTo(x / rx, y / ry) : g.moveTo(x / rx, y / ry)); if (p.length === 1) g.lineTo(p[0][0] / rx + .001, p[0][1] / ry); g.stroke(); g.restore();
	};
	const sheet = document.createElement("canvas");
	function veil(g, d, area, colour, strong) { // laid together first, so that what overlaps is no darker and what is taken out is open
		const q = fitted(sheet, d); q.globalCompositeOperation = "source-over"; q.clearRect(0, 0, d.W, d.H); q.fillStyle = q.strokeStyle = colour; for (const shape of area.shapes) { q.globalCompositeOperation = shape.cut ? "destination-out" : "source-over"; if (shape.kind === "brush") stroke(q, shape); else { form(q, shape); q.fill("evenodd"); } } q.globalCompositeOperation = "source-over";
		g.save(); g.beginPath(); g.rect(LEFT, RULER, d.w, d.h); g.clip(); g.globalAlpha = strong ? .3 : .14; g.drawImage(sheet, 0, 0, d.W, d.H); g.globalAlpha = 1; g.strokeStyle = colour; g.lineWidth = 1; if (!strong) g.setLineDash([4, 3]); for (const shape of area.shapes) if (shape.kind !== "brush") { form(g, shape); g.stroke(); } g.restore();
	}
	function drawOver() {
		const d = dims(), g = fitted(over, d); g.clearRect(0, 0, d.W, d.H); if (!s) return; const w = s.work.now, opened = w.steps[w.open], area = drag?.area ?? w.area; if (opened?.area && JSON.stringify(opened.area) !== JSON.stringify(area)) veil(g, d, opened.area, C.old, false); if (area) { veil(g, d, area, C.area, true); const b = boundsOf(area).t; g.fillStyle = C.area; g.globalAlpha = .18; g.fillRect(max(LEFT, xOf(b[0])), RULER + d.h, min(d.W, xOf(b[1])) - max(LEFT, xOf(b[0])), WAVE); g.globalAlpha = 1; }
		if (hover && !drag && tool === "brush" && hover.y > RULER && hover.y < RULER + d.h && hover.x > LEFT) { g.strokeStyle = C.area; g.beginPath(); g.arc(hover.x, hover.y, brush, 0, 7); g.stroke(); }
		if (playing) { const t = playing.from + (performance.now() - playing.at) / 1000 * RATE; if (t > playing.to) { playing = null; tell(); } else { const x = xOf(t); g.fillStyle = C.play; if (x >= LEFT) g.fillRect(x, 0, 1.5, d.H); requestAnimationFrame(() => { if (shown && playing) drawOver(); }); } }
	}
	/** The level at a place, for the line of words and for finding the line that is meant. */
	function levelAt(t, hz) { const z = levelFor(s.see.per / (window.devicePixelRatio || 1)), i = floor(t / 2 ** z), q = best(z, floor(i / TILE)); if (!q) return null; const c = floor(t / 2 ** q.z) - q.i * TILE, k = clamp(round(hz * q.size / RATE), 0, q.size / 2); return c >= 0 && c < q.count ? toDb(q.out[c * (q.size / 2 + 1) + k]) : null; }
	const nearest = (t, y) => { let hz = hzOf(y), most = -Infinity; for (let o = -7; o <= 7; o += .5) { const f = hzOf(y + o), l = levelAt(t, f); if (l !== null && l - abs(o) * .3 > most) { most = l - abs(o) * .3; hz = f; } } return max(10, hz); };
	const spot = (e) => { const r = over.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }, mode = (e) => e.altKey ? "cut" : e.shiftKey ? "add" : "new";
	const timeIn = (x) => clamp(tOf(x), 0, s.audio.frames), joined = (shape, how) => { const was = s.work.now.area; return how === "new" || !was ? how === "cut" ? was : { shapes: [shape], soft: soft / 100 } : { ...was, shapes: [...was.shapes, how === "cut" ? { ...shape, cut: true } : shape] }; };
	over.addEventListener("pointerdown", (e) => {
		if (!s || drag) return; const p = spot(e), { h } = dims(); if (e.button === 1) { e.preventDefault(); over.setPointerCapture(e.pointerId); drag = { pan: true, p, see: { ...s.see } }; return; } if (e.button !== 0) return; if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); over.setPointerCapture(e.pointerId);
		const how = mode(e); if (how !== "new" && (s.work.now.area?.shapes.length ?? 0) >= AREA.shapes) { hub.notice(`An area can have ${AREA.shapes} parts at most.`); return; } const band = p.y < RULER || p.y > RULER + h; drag = { p, how, band, points: [[p.x, p.y]], area: null, base: !band && tool === "lines" ? nearest(timeIn(p.x), p.y) : 0 }; if (!band && tool === "brush") move(p);
	});
	function move(p) {
		const g = drag, d = dims(); if (g.pan) { const { lo, hi, per, from } = g.see, by = (p.y - g.p.y) / d.h * (hi - lo); look({ per, from: from - (p.x - g.p.x) * per, lo: lo + by, hi: hi + by }); return; } const q = { x: clamp(p.x, LEFT, d.W), y: clamp(p.y, RULER, RULER + d.h) }, t = [timeIn(min(g.p.x, q.x)), timeIn(max(g.p.x, q.x))]; let shape = null;
		if (g.band) { if (t[1] - t[0] >= 1) shape = { kind: "box", t, f: [0, 24000] }; }
		else if (tool === "box") { const f = [hzOf(max(g.p.y, q.y)), hzOf(min(g.p.y, q.y))]; if (t[1] - t[0] >= 1 && f[1] > f[0] && abs(p.x - g.p.x) + abs(p.y - g.p.y) > 3) shape = { kind: "box", t, f }; }
		else if (tool === "lines") { if (t[1] - t[0] >= 1 && abs(p.x - g.p.x) > 2) shape = { kind: "lines", t, base: g.base, count, width }; }
		else { g.points.push([q.x, q.y]); const l = thinned(g.points, AREA.points, tool === "brush" ? 2 : 1.5).map(([x, y]) => [timeIn(x), hzOf(y)]); if (tool === "lasso") { if (l.length > 2) shape = { kind: "lasso", scale, points: l }; } else shape = { kind: "brush", scale, points: l, rt: clamp(brush * s.see.per, 1, 480000), rf: brushHigh() }; } g.area = shape ? joined(shape, g.how) : null; drawOver();
	}
	const brushHigh = () => { const u = brush / dims().h * (s.see.hi - s.see.lo); return scale === "log" ? clamp(u * Math.log2(1200), .001, 12) : clamp(u * 24000, 1, 24000); };
	over.addEventListener("pointermove", (e) => { if (!s) return; const p = hover = spot(e); if (drag) move(p); else drawOver(); tell(); });
	over.addEventListener("pointerleave", () => { hover = null; drawOver(); tell(); });
	over.addEventListener("pointerup", () => { const g = drag; drag = null; if (!g || g.pan || !s) return; if (g.area || g.how === "new") choose(g.area); else drawOver(); });
	/** As if the movement had never begun: a picture that was pushed along is back in its place too. */
	const letGo = () => { const g = drag; drag = null; if (g?.pan && s) look(g.see); drawOver(); }; over.addEventListener("pointercancel", letGo);
	over.addEventListener("wheel", (e) => { if (!s) return; e.preventDefault(); const p = spot(e), k = e.deltaMode === 1 ? 16 : 1, d = e.deltaY * k; if (e.ctrlKey) zoomTime(Math.exp(d * .002), p.x); else if (e.altKey) zoomPitch(Math.exp(d * .002), p.y); else { const by = (d || e.deltaX * k) * s.see.per; look({ ...s.see, from: s.see.from + by }); } }, { passive: false });
	const choose = (area) => s.work.edit((d) => JSON.stringify(d.area) === JSON.stringify(area) ? d : { ...d, area }, "choose");

	// ---- steps
	async function add(kind, more) {
		if (!s) return; const d = s.work.now, mine = s, area = d.area; if (STEPS[kind].area === "need" && !area || kind === "gain" && !area) { hub.notice("Choose an area on the picture first."); return; } let step;
		try {
			if (kind === "noise") { if (!area) { hub.notice(LEARN); return; } const [from, to] = boundsOf(area).t, { profile } = await ask({ do: "learn", from, to }); step = newStep("noise", { profile }); }
			else if (kind === "hum") { const { found } = await ask({ do: "look" }); if (!found.hum) hub.notice("No hum was found by itself: set its frequency by hand."); step = newStep("hum", { area, ...found.hum && { base: found.hum.base } }); } else step = newStep(kind, { ...more, area });
		} catch (e) { if (mine === s && worker) hub.notice(e.message); return; } if (mine !== s) return; if (s.work.now.steps.length >= LIMITS.steps) { hub.notice(`${LIMITS.steps} steps are the most. Apply them and go on with the repaired sound.`); return; } s.work.edit((w) => ({ ...w, steps: [...w.steps, step], open: w.steps.length }), STEPS[kind].name);
	}
	const set = (i, values) => (d) => ({ ...d, steps: d.steps.map((x, k) => k === i ? { ...x, ...values } : x) });
	function changed() { steps(); refresh(); draw(); }

	// ---- listening
	function quiet() { if (playing) { playing = null; hub.endPreview(); tell(); } }
	async function play(only) {
		if (!s) return; if (playing) { quiet(); return; } const area = s.work.now.area, mine = s; if (only && !area) { hub.notice("Choose an area on the picture first."); return; } const b = area && boundsOf(area).t;
		try { const r = await ask({ do: "listen", of: only && of === "removed" ? "before" : of, ...only ? { area } : b ? { from: b[0], to: b[1] } : {} }); if (mine !== s || !shown) return; const n = r.channels[0].length; if (hub.playing()) hub.toggle(); hub.preview({ channels: r.channels, frames: n }); playing = { from: r.from, to: r.from + n, at: performance.now() }; if (r.top > 0) said = `This goes ${r.top.toFixed(1)} dB over the top: turn it down with Volume of All.`; tell(); drawOver(); } catch (e) { if (mine === s && worker) hub.notice(e.message); }
	}

	// ---- into the document
	const moved = (f) => { const kept = keptHere(); if (kept.get(s.file.sha) === s.k) kept.delete(s.file.sha); s.file = f; kept.set(f.sha, s.k); };
	const uses = () => s ? soundOf(hub.doc()).clips.filter((c) => c.file === s.file.id).length : 0;
	async function apply() {
		if (!s || applying) return; const mine = s, d = s.work.now, only = onlyOne.input.checked && s.clip !== null && uses() > 1, ids = only ? [s.clip] : null, was = s.file; applying = true; refresh();
		try {
			const sound = soundOf(hub.doc()), itself = s.from.sha === was.sha, still = itself ? null : originalOf(sound, was); if (!d.steps.some((x) => x.on) && !d.volume && (still || itself)) { if (!still) hub.notice("There is no step to apply yet."); else { const r = hub.edit((x) => swapSound(x, was.id, still.id, ids), "repair sound"); if (r.clips) { mine.k.applied = key(d); follow(still.id, mine); } } return; }
			const recipe = checkRecipe({ from: { sha: s.from.sha, ext: s.from.ext }, volume: d.volume, steps: d.steps }), { channels, top } = await ask({ do: "take" }); if (mine !== s || hub.doc().sound?.files.find((f) => f.id === was.id)?.sha !== was.sha) { hub.notice("The sound was changed meanwhile, so nothing was applied. Press Apply again."); return; }
			const label = "repair sound", group = {}, what = { name: isRepaired(was) ? was.name : `${was.name} repaired`.slice(0, 200), channels, by: BY, version: VERSION, data: recipe, source: was.source ?? null }; let file;
			// the original stays in the document beside the repaired sound, so the steps can always be changed; a sound that was repaired before is simply made anew
			if (!itself && !only) { const r = await hub.made(what, { replace: was.id, label, group }); if (!r) return; file = r.file; } else { const r = await hub.made(what, { place: false, label, group }); if (!r) return; file = r.file; const t = hub.edit((x) => swapSound(x, was.id, file, ids), label, group); if (!t.clips) return; }
			mine.k.applied = key(d); follow(file, mine); hub.notice(top > 0 ? `Applied. The sound goes ${top.toFixed(1)} dB over the top: nothing is cut off, but it is loud.` : "Applied. The original stays in the document, so every step can still be changed.");
		} catch (e) { if (mine === s && worker) hub.notice(e.message); } finally { applying = false; refresh(); }
	}
	const follow = (fileId, mine) => { if (mine !== s) return; const f = soundOf(hub.doc()).files.find((x) => x.id === fileId); if (!f) return; moved(f); want = s.clip ? { clip: s.clip } : { file: f.id }; };

	// ---- the controls
	const mini = { doc: () => s?.work.now ?? null, edit: (fn, label, group) => s?.work.edit(fn, label, group) ?? {} };
	const local = (label, tip, o, get, put) => { const c = slider({ doc: () => null, edit: (fn) => { fn(null); return {}; } }, { label, tip, ...o, edit: (_, v) => { put(v); c.set(get()); return null; } }); c.set(get()); return c; };
	const row = (label, c, cls = "sp-param") => { const r = el("div", cls); /* no <label>: a press on the number would give the slider the focus, and nothing could be typed */ r.append(el("span", "sp-label", label), c); return r; };
	const tools = choice("Tool", TOOLS, (t) => { tool = t; refresh(); drawOver(); }), views = choice("What you see and hear", VIEWS, (v) => { of = v; wanted = ""; quiet(); draw(); refresh(); }), scales_ = choice("Pitch", [["log", "Octaves", "Every octave is equally high, as one hears"], ["straight", "Straight", "Every 1000 Hz are equally high: harmonics are evenly apart"]], (v) => { scale = v; draw(); scales_.set(v); });
	const detail = select("How sharp the picture is", [[SHARP[0], "Sharp in Time"], [SHARP[1], "Balanced"], [SHARP[2], "Sharp in Pitch"]], (v) => { size = Number(v); wanted = ""; draw(); }); detail.value = String(size);
	const softly = local("Soft Edge", "How softly the area begins and ends, inwards", { min: 0, max: 100, step: .5, decimals: 0, suffix: " %", rest: 30 }, () => round((s?.work.now.area?.soft ?? soft / 100) * 100), (v) => { soft = v; if (s?.work.now.area) s.work.edit((d) => ({ ...d, area: { ...d.area, soft: v / 100 } }), "soft edge", softGroup); }); let softGroup = {}; softly.el.addEventListener("pointerdown", () => { softGroup = {}; }, true);
	const again = (v, put) => { put(v); const a = s?.work.now.area, l = a?.shapes.at(-1); if (l?.kind === "lines") s.work.edit((d) => ({ ...d, area: { ...d.area, shapes: [...d.area.shapes.slice(0, -1), { ...l, count, width }] } }), "harmonics", softGroup); drawOver(); };
	const wide = row("Size", local("Brush", "How big the brush is", { min: 2, max: 100, step: .3, decimals: 0, suffix: " px", rest: 14 }, () => brush, (v) => { brush = v; drawOver(); }).el, "sp-late"), many = row("Lines", local("Lines", "How many multiples of the tone are chosen", { min: 1, max: 40, step: .1, decimals: 0, rest: 12 }, () => count, (v) => again(round(v), (x) => { count = x; })).el, "sp-late"), broad = row("Width", local("Width", "How wide each line is", { min: 4, max: 400, step: 1, decimals: 0, suffix: " Hz", rest: 40, log: true }, () => width, (v) => again(v, (x) => { width = x; })).el, "sp-late");
	const dark = local("Darkest", "What is quieter than this isn't shown", { min: -140, max: -40, step: .5, decimals: 0, suffix: " dB", rest: -100 }, () => floorDb, (v) => { floorDb = v; draw(); });
	const undo = button("btn sp-small", "Undo", "Undo in the spectrogram (Ctrl+Z)", () => s?.work.undo()), redo = button("btn sp-small", "Redo", "Redo in the spectrogram (Ctrl+Shift+Z)", () => s?.work.redo());
	bar.append(tools.el, wide, many, broad, row("Soft Edge", softly.el, "sp-late"), views.el, scales_.el, detail, row("Darkest", dark.el, "sp-late"), button("btn sp-small", "Show All", "The whole sound and all pitches (F). Ctrl+wheel zooms time, Alt+wheel pitch, the wheel scrolls", () => { if (s) whole(); }));
	const does = el("div", "sg-do"), buttons = DOES.map(([text, tip, kind, more]) => { const b = button("btn sp-small", text, tip, () => void add(kind, more)); b.dataset.does = text; does.append(b); return [b, kind, tip]; }), heading = el("h3", undefined, "Steps"), list = el("div", "sg-steps"), hint = el("p", "sp-hint"), lostText = el("p", "sp-hint");
	const all = slider(mini, { label: "Volume of All", tip: "Of the whole sound, after all steps", min: -24, max: 24, step: .1, decimals: 1, suffix: " dB", rest: 0, edit: (d, v) => ({ ...d, volume: v }) }), clear = button("btn sp-small", "Remove All Steps", "Back to the sound as it came (can be undone)", () => s?.work.edit((d) => d.steps.length || d.volume ? { ...d, steps: [], volume: 0, open: null } : d, "remove all steps"));
	side.append(does, lostText, heading, list, hint, row("Volume of All", all.el), clear);
	const player = button("btn sp-small", "Play", "Play what the picture shows: the time of the area, or all (Space)", () => void play(false)), lone = button("btn sp-small", "Play Only the Area", "Only what the area holds, nothing round it (Shift+Space)", () => void play(true)), words = el("div", "sg-said"), onlyOne = (() => { const box = el("label", "sg-only"), input = el("input"); input.type = "checkbox"; box.title = "The other clips with this sound keep it as it is"; box.append(input, "Only This Clip"); return { box, input }; })(), ok = button("btn primary sp-small", "Apply", "Put the repaired sound into the animation, as one step to undo", () => void apply()); words.setAttribute("aria-live", "polite"); foot.append(player, lone, undo, redo, words, onlyOne.box, ok);
	const place = (area) => { const b = boundsOf(area); return `${saySeconds(b.t[0])} to ${saySeconds(b.t[1])}, ${sayHz(b.f[0])} to ${sayHz(b.f[1])}`; };

	let built = "", sets = [], noteEls = [];
	/** The list is built again only when steps come, go, open or close; else its controls get their new values, so that a slider one holds stays. */
	function listed() {
		const d = s.work.now, mark = JSON.stringify([s.from.sha, d.open, d.steps.map((x) => x.kind)]); if (mark !== built) {
			built = mark; sets = []; noteEls = []; list.replaceChildren(...d.steps.map((step, i) => {
				const def = STEPS[step.kind], box = el("div", "sp-fx-item"), top = el("div", "sp-fx-top"), body = el("div", "sp-fx-body"), where = el("div", "sg-where"), note = el("div", "sg-where"), isOpen = d.open === i; box.dataset.step = step.kind; noteEls.push(note); const mine = [];
				const sw = button("switch", undefined, "Step on or off", () => s.work.edit(set(i, { on: !s.work.now.steps[i].on }), "step on or off")); sw.setAttribute("role", "switch"); sw.setAttribute("aria-label", `${def.name} on or off`); const fold = button("sp-fold", def.name, "Show its settings, and its area on the picture", () => s.work.edit((w) => ({ ...w, open: w.open === i ? null : i }), "open", "open")); fold.prepend(window.Suite.icon("right")); fold.setAttribute("aria-expanded", String(isOpen));
				top.append(sw, fold, iconButton("x", `Remove ${def.name}`, () => s.work.edit((w) => ({ ...w, steps: w.steps.filter((_, k) => k !== i), open: null }), `remove ${def.name}`))); box.append(top, where, note); mine.push((x) => { sw.setAttribute("aria-checked", String(x.on)); box.classList.toggle("sp-off", !x.on); where.textContent = x.area ? place(x.area) : "The whole sound"; });
				if (isOpen) {
					for (const p of def.params) { const [k, label, lo, hi, first, unit, how, tip] = p; if (Array.isArray(how)) { const l = how.map((w, n) => [lo + n, w, tip]), put = (v) => s.work.edit(set(i, { [k]: Number(v) }), label), c = how.length <= 3 ? choice(label, l, put) : null, e = c ? c.el : select(label, l, put); body.append(row(label, e)); mine.push((x) => { if (c) c.set(x[k]); else e.value = String(x[k]); }); } else { const [decimals, step_] = fineness(p), c = slider(mini, { label, tip, min: lo, max: hi, step: step_, decimals, suffix: unit ? ` ${unit}` : "", rest: first, log: how === "log", edit: (w, v) => set(i, { [k]: v })(w) }); body.append(row(label, c.el)); mine.push((x) => c.set(x[k])); } }
					const more = el("div", "sp-acts"); more.append(button("btn sp-small", "Use the Chosen Area", "This step gets the area that is chosen on the picture now", () => { const a = s.work.now.area; if (!a) { if (def.area === "need") hub.notice("Choose an area on the picture first."); else s.work.edit(set(i, { area: null }), "area"); } else s.work.edit(set(i, { area: a }), "area"); }), button("btn sp-small", "Choose Its Area", "The area of this step is chosen on the picture, to change it", () => { const a = s.work.now.steps[i].area; if (a) choose(a); else hub.notice("This step is for the whole sound."); }));
					if (i) more.append(iconButton("up", "Do this step earlier", () => s.work.edit((w) => { const l = [...w.steps]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; return { ...w, steps: l, open: i - 1 }; }, "order"))); body.append(more); box.append(body);
				} sets.push((all) => mine.forEach((f) => f(all[i]))); return box;
			}));
		}
		for (const f of sets) f(d.steps); told();
	}
	const told = () => noteEls.forEach((e, i) => { e.textContent = notes.get(i) ?? ""; e.hidden = !e.textContent; });
	function tell() {
		let t = busy || said; if (!t && s && hover && hover.x > LEFT && hover.y > RULER && hover.y < RULER + dims().h) { const a = clamp(tOf(hover.x), 0, s.audio.frames), hz = hzOf(hover.y), l = levelAt(a, hz); t = `${saySeconds(a, .001)}, ${sayHz(hz)}${l === null ? "" : `, ${round(l)} dB`}`; } else if (!t && s?.work.now.area) t = place(s.work.now.area); if (words.textContent !== t) words.textContent = t; const p = playing ? "Stop" : "Play"; if (player.textContent !== p) player.textContent = p;
	}
	function refresh() {
		tools.set(tool); views.set(of); scales_.set(scale); wide.hidden = tool !== "brush"; many.hidden = broad.hidden = tool !== "lines"; const d = s?.work.now, area = !!d?.area; for (const [b, kind, tip] of buttons) { const learns = kind === "noise" && !area; b.disabled = !s || learns; if (kind === "noise") b.title = learns ? LEARN : tip; b.classList.toggle("sp-off", !!s && !area && (STEPS[kind].area === "need" || kind === "gain")); } lone.disabled = player.disabled = !s; undo.disabled = !s?.work.past.length; redo.disabled = !s?.work.future.length; clear.hidden = !d?.steps.length; all.el.parentElement.hidden = !s; lostText.hidden = !s?.lost; lostText.textContent = s?.lost ?? "";
		hint.hidden = !!d?.steps.length; hint.textContent = s ? "Drag on the picture to choose an area (Shift adds, Alt takes away), then press what shall be done with it. Steps can be changed later and in any order." : ""; if (!s) { list.replaceChildren(); built = ""; ok.disabled = true; onlyOne.box.hidden = true; tell(); return; } all.set(d.volume); softly.set(round((d.area?.soft ?? soft / 100) * 100)); listed(); onlyOne.box.hidden = s.clip === null || uses() < 2; ok.disabled = applying || key(d) === s.k.applied; tell();
	}

	// ---- what comes from outside
	hub.on("audio", () => { if (shown && want && !s) open(); }); hub.on("tab", () => { shut(); want = null; if (shown) none(); });
	hub.on("doc", () => { if (!shown || !s || applying) return; const sound = soundOf(hub.doc()), f = s.clip ? sound.files.find((x) => x.id === sound.clips.find((c) => c.id === s.clip)?.file) : sound.files.find((x) => x.id === s.file.id); if (!f) { shut(); want = null; none(); return; } if (f.sha === s.file.sha) { s.file = f; refresh(); return; } // undone or changed from outside: the steps follow what the document holds now
		const sha = isRepaired(f) ? f.made.data?.from?.sha : f.sha; if (sha !== s.from.sha) { want = s.clip ? { clip: s.clip } : { file: f.id }; shut(); open(); return; } moved(f); let recipe = null; if (isRepaired(f)) try { recipe = checkRecipe(f.made.data); } catch { want = s.clip ? { clip: s.clip } : { file: f.id }; shut(); open(); return; } follows(s.k, recipe); refresh(); });
	new ResizeObserver(() => { if (shown && s) { paintAll(); cancelAnimationFrame(frame); frame = 0; } }).observe(view); // at once; what waited, or what fitting the sound into the new width asked for, is in it
	refresh();
	const ownCommand = (id) => (s && { undo: () => s.work.undo(), redo: () => s.work.redo(), deleteKeys: () => void add("gain", {}), selectAllKeys: () => choose({ shapes: [{ kind: "box", t: [0, s.audio.frames], f: [0, 24000] }], soft: 0 }), deselect: () => choose(null), play: () => void play(false) }[id]) || null;
	return root.page = {
		show(yes) { if (yes === shown) return; shown = yes; if (yes) { open(); draw(); } else { const w = want; shut(); want = w; } },
		open(what) { if (what) { want = { ...what }; } open(); }, opened: () => s && (s.clip ? { clip: s.clip } : { file: s.file.id }),
		key(e) {
			const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, ctrl = e.ctrlKey || e.metaKey; if (!s) return false; if (e.code === "Space" && !ctrl && !e.altKey) { if (!e.repeat) void play(e.shiftKey); return true; } if (ctrl && k === "z") { if (e.shiftKey) s.work.redo(); else s.work.undo(); return true; } if (ctrl && k === "y") { s.work.redo(); return true; } if (ctrl && k === "a") { choose({ shapes: [{ kind: "box", t: [0, s.audio.frames], f: [0, 24000] }], soft: 0 }); return true; } if (ctrl || e.altKey) return false;
			if (k === "Delete" || k === "Backspace") { void add("gain", {}); return true; } if (k === "f") { whole(); return true; } if ("1234".includes(k) && k.length === 1) { tool = TOOLS[Number(k) - 1][0]; refresh(); drawOver(); return true; } if (k === "Escape") { if (drag) { letGo(); return true; } if (playing) { quiet(); return true; } if (s.work.now.area) { choose(null); return true; } } return false;
		},
		/** The commands of the window's menus: the same as its keys. */
		command(id) { const f = ownCommand(id); if (!f) return false; f(); return true; }, can: (id) => Boolean(ownCommand(id)),
		/** For tests, which find this at the page's element: what is there, and where a time and a pitch are on the screen. */
		state: () => s && { work: s.work, see: s.see, file: s.file, tiles: tiles.size, lacking: frame ? lacking + 1 : lacking, busy, of, playing: playing !== null }, at: (t, hz) => { const r = over.getBoundingClientRect(); return [r.left + xOf(t), r.top + yOf(hz)]; }
	};
}

export const spectrogram = { id: "spectrogram", text: "Spectrogram", tip: "See a sound as time and pitch, and repair it", create };
/** A line for the menu of chosen clips. */
export const clipLines = (hub, ids) => [{ text: "Repair in the Spectrogram…", disabled: ids.length !== 1, run: () => hub.design("spectrogram", { clip: ids[0] }) }];
