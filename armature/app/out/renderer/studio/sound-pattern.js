// Patterns, as in a step sequencer: one row for each sound, its steps switched by clicks and drags, and a graph of volume, pan, pitch or shift for the chosen row.
import { RATE, SILENT, longOf, stepOf } from "../../shared/sound.mjs";
import { button, choice, el, gesture, iconButton, moreOn, nameField, numberBox, press, select, fill, rounded, withFoot } from "./sound-fx-panel.js";
import { DRAG } from "./sound-library.js";

const CELL = 22, HIGH = 64, PAD = 4;
/** What the graph shows: from, to, where its bars start, and the decimals. */
export const GRAPHS = { volume: [-24, 12, 0, 1], pan: [-100, 100, 0, 0], pitch: [-12, 12, 0, 1], shift: [-50, 50, 0, 0] };

// --- sums -----------------------------------------------------------------------------------------------------------------------------------------
/** The height a value has in a graph `h` high, and the value of a height. */
export const graphY = (v, h, key) => { const [a, b] = GRAPHS[key]; return PAD + (1 - (Math.min(b, Math.max(a, v)) - a) / (b - a)) * (h - 2 * PAD); };
export const graphValue = (y, h, key) => { const [a, b, , d] = GRAPHS[key]; return rounded(Math.min(b, Math.max(a, a + (1 - (y - PAD) / (h - 2 * PAD)) * (b - a))), d) + 0; };
/** The steps a drag goes over from one to the next, so that a fast one leaves none out: [[step, value], …] without the first. */
export function stepsBetween(i0, v0, i1, v1) {
	const n = Math.abs(i1 - i0), d = Math.sign(i1 - i0); if (!n) return [[i1, v1]];
	return Array.from({ length: n }, (_, k) => [i0 + d * (k + 1), v0 + (v1 - v0) * (k + 1) / n]);
}
/** Which step of a pattern is heard at a place on the timeline, given the clips that show it; -1 when none does. */
export function stepAt(pattern, clips, fps, sample) {
	const c = clips.find((k) => k.pattern === pattern.id && sample >= k.at && sample < k.at + k.length); if (!c) return -1;
	return Math.min(pattern.steps - 1, Math.floor((sample - c.at + c.from) % longOf(pattern, fps) / stepOf(pattern, fps)));
}

const INK = { bar: "", zero: "", grid: "", bg: "" };
let coloured = false;

export function createPattern(host, hub) {
	const root = el("div", "sp-root sp-pattern"); root.dataset.panel = "pattern"; root.hidden = true; host.append(root);
	if (!coloured) { coloured = true; window.Look.colours(INK, { bar: "--sp-curve", zero: "--sp-zero", grid: "--sp-grid", bg: "--sp-plot" }); }
	const edits = () => hub.edits;
	let shown = false, pid = null, rowId = null, key = "volume", shape = "", rows = [], now = -1;
	const pattern = () => hub.sound().patterns.find((p) => p.id === pid) ?? null;
	const rowOf = (id) => pattern()?.rows.find((r) => r.id === id) ?? null;
	const fileName = (id) => hub.sound().files.find((f) => f.id === id)?.name ?? "Sound";
	const setRow = (id, values, label, o) => hub.edit((d) => edits().setRow(d, pid, id, values, o), label);
	const setPattern = (values, label) => hub.edit((d) => edits().setPattern(d, pid, values), label);
	const show = (id) => { pid = id; rowId = null; refresh(); };

	function newPattern() { const r = hub.edit((d) => edits().addPattern(d, {}), "new pattern"); if (r.pattern) show(r.pattern.id ?? r.pattern); }
	const chosenOfThis = () => hub.sound().clips.filter((c) => hub.selection.has(c.id) && c.pattern === pid).map((c) => c.id);

	// ---- the head: which pattern, how long, how fast
	const empty = el("div", "sp-empty"); empty.append(el("p", "sp-hint", "No patterns yet. A pattern is a loop of steps, as on a drum machine."), button("btn sp-small", "New Pattern", "Make an empty pattern", newPattern));
	const body = el("div", "sp-body");
	const which = select("Pattern", [], show), name = nameField("Name of the pattern", (v) => setPattern({ name: v }, "rename pattern"));
	const openPatternMenu = (at) => {
		const sel = [...hub.selection].filter((id) => hub.sound().clips.some((c) => c.id === id && c.file !== null));
		window.Suite.menu(at, [{ text: "New From Chosen Clips", value: "from", disabled: !sel.length }, { text: "Delete This Pattern and Its Clips", value: "remove", danger: true }]).then((v) => {
			if (v === "from") { const r = hub.edit((d) => edits().patternFromClips(d, sel, {}), "pattern from clips"); if (r.pattern) show(r.pattern.id ?? r.pattern); }
			else if (v === "remove") hub.edit((d) => edits().removePattern(d, pid), "delete pattern");
		});
	}, patternMenu = iconButton("more", "More for patterns", (e, b) => openPatternMenu(b));
	const top = el("div", "sp-head"); top.append(which, name.el, iconButton("plus", "New pattern", newPattern), patternMenu); moreOn(top, openPatternMenu);
	const steps = numberBox(hub, { label: "Steps", tip: "How many steps the pattern has", edit: (d, v) => edits().setPattern(d, pid, { steps: Math.round(v) }), step: .1, decimals: 0, min: 1, max: 512, rest: 16 });
	const unit = choice("Step length in", [["frames", "Frames", "A step is so many frames of the animation"], ["bpm", "BPM", "Four steps a beat"]], (v) => setPattern({ unit: v, every: v === "bpm" ? 120 : 3 }, "step length"));
	const every = numberBox(hub, { label: "Every", tip: "Frames for one step, or beats a minute", edit: (d, v) => edits().setPattern(d, pid, { every: v }), step: .05, decimals: 2, min: .25, max: 999 });
	const swing = numberBox(hub, { label: "Swing", tip: "Every second step comes later", edit: (d, v) => edits().setPattern(d, pid, { swing: v }), step: .5, decimals: 0, suffix: " %", min: 0, max: 100, rest: 0 });
	const timing = el("div", "sp-head"), word = (t, part) => { const w = el("label", "sp-word"); w.append(el("span", "sp-label", t), part); return w; };
	timing.append(word("Steps", steps.el), unit.el, word("Every", every.el), word("Swing", swing.el));
	const draw = button("btn sp-small", "Draw with This", "Then draw this pattern onto a track in the timeline", () => { hub.drawWith = { pattern: pid }; hub.setTool("draw"); refresh(); });
	const acts = el("div", "sp-acts");
	acts.append(
		button("btn sp-small", "Put in Timeline", "A clip of this pattern at the playhead", () => hub.edit((d) => edits().clipFromPattern(d, pid, { at: hub.sample(), track: null }), "add pattern")), draw,
		button("btn sp-small", "Make Unique", "A pattern of their own for the chosen clips", () => {
			const ids = chosenOfThis(); if (!ids.length) return hub.notice("Choose a clip of this pattern in the timeline first.");
			const r = hub.edit((d) => edits().makeUnique(d, ids, { alone: true }), "make unique"); if (r.pattern) show(r.pattern.id ?? r.pattern);
		}),
		button("btn sp-small", "Break into Clips", "One clip for each step of the chosen clips. Alt+click: a track for each sound", (e) => {
			const ids = chosenOfThis(); if (!ids.length) return hub.notice("Choose a clip of this pattern in the timeline first.");
			hub.edit((d) => edits().breakPattern(d, ids, { rows: e.altKey, alone: true }), "break into clips");
		}));

	// ---- the grid
	const grid = el("div", "sp-grid"), lines = el("div", "sp-lines"), graphRow = el("div", "sp-line sp-graph-line"), graphHead = el("div", "sp-rowhead"), canvas = el("canvas", "sp-graph");
	const kind = choice("The graph shows", [["volume", "Vol"], ["pan", "Pan"], ["pitch", "Pitch"], ["shift", "Shift", "How much early or late, in parts of a step"]], (v) => { key = v; paintGraph(); });
	const graphName = el("div", "sp-graph-name"); graphHead.append(graphName, kind.el); canvas.title = "Drag to set this for each step that is on. Double-click a step to put it back"; canvas.setAttribute("aria-label", "Graph of the chosen row"); graphRow.append(graphHead, canvas);
	grid.append(lines, graphRow);
	const addSound = button("btn sp-small", "Add Sound", "A new row for a sound of this file, or drag one here from the library", (e, b) => {
		const files = hub.sound().files;
		window.Suite.menu(b, [...files.map((f) => ({ text: f.name, value: f.id })), ...files.length ? ["-"] : [], { text: "From Your Library…", value: "" }]).then((v) => {
			if (v === "") hub.panel("library"); else if (v) addRowOf(v);
		});
	});
	const addRowOf = (file) => { const r = hub.edit((d) => edits().addRow(d, pid, { file }), "add row"); if (r.row) { rowId = r.row.id ?? r.row; refresh(); } };
	const rowBar = el("div", "sp-rowbar");
	withFoot(body, [top, timing, grid, rowBar, addSound], [acts]); root.append(empty, body);

	/** Volume, pan, pitch and "cut itself" of a row, and its menu: beside the row when there is room, under the grid when not. */
	function numbers(id) {
		const box = el("div", "sp-nums"), field = (label, tip, k, o) => {
			const n = numberBox(hub, { label, tip, edit: (d, v) => edits().setRow(d, pid, id(), { [k]: v }), rest: 0, ...o }); n.el.dataset.num = k; box.append(n.el); return n;
		};
		const volume = field("Volume", "Loudness of this row in dB", "volume", { step: .2, decimals: 1, min: SILENT, max: 24 });
		const pan = field("Pan", "Left (-100) to right (100)", "pan", { step: .5, decimals: 0, min: -100, max: 100 });
		const pitch = field("Pitch", "Higher or lower, in half tones", "pitch", { step: .05, decimals: 1, min: -48, max: 48 });
		const cut = button("btn sp-small sp-cut", "Cut", "Cut itself: the next step of this row stops the one before", () => setRow(id(), { choke: !rowOf(id())?.choke }, "cut itself"));
		const more = iconButton("more", "Fill, rotate, clear, random, delete", (e, b) => rowMenu(b, id()));
		box.append(cut, more);
		return { el: box, set(r) { volume.set(r.volume); pan.set(r.pan); pitch.set(r.pitch); press(cut, r.choke); } };
	}
	const bar = numbers(() => rowId); rowBar.append(bar.el); moreOn(rowBar, (at) => { if (rowId) rowMenu(at, rowId); });

	function rowMenu(at, id) {
		const p = pattern(), i = p.rows.findIndex((r) => r.id === id), seed = () => Math.floor(Math.random() * 999999);
		const act = (fn, label) => () => hub.edit((d) => fn(edits(), d), label);
		window.Suite.menu(at, [
			...[2, 4, 8].map((n) => ({ text: `Fill Every ${n} Steps`, value: `f${n}`, run: act((e, d) => e.fillSteps(d, pid, id, n), "fill steps") })), "-",
			{ text: "Rotate Left", value: "l", run: act((e, d) => e.rotateSteps(d, pid, id, -1), "rotate") }, { text: "Rotate Right", value: "r", run: act((e, d) => e.rotateSteps(d, pid, id, 1), "rotate") },
			{ text: "Clear", value: "c", run: act((e, d) => e.setSteps(d, pid, id, []), "clear steps") }, "-",
			...[25, 50, 75].map((n) => ({ text: `Random Steps, ${n} %`, value: `s${n}`, run: act((e, d) => e.randomSteps(d, pid, id, { seed: seed(), chance: n / 100 }), "random steps") })),
			{ text: "Random Volume and Pan", value: "v", run: act((e, d) => e.randomSteps(d, pid, id, { seed: seed(), keep: true, volume: 6, pan: 30 }), "random volume") },
			{ text: "Random Pitch", value: "p", run: act((e, d) => e.randomSteps(d, pid, id, { seed: seed(), keep: true, pitch: 3 }), "random pitch") }, "-",
			{ text: "Move Up", value: "u", disabled: i <= 0, run: act((e, d) => e.moveRow(d, pid, id, i - 1), "move row") }, { text: "Move Down", value: "d", disabled: i >= p.rows.length - 1, run: act((e, d) => e.moveRow(d, pid, id, i + 1), "move row") },
			{ text: "Delete Row", value: "x", danger: true, run: act((e, d) => e.removeRow(d, pid, id), "delete row") }
		]);
	}

	/** A number that is still being typed is taken before anything else happens: it belongs to the row that was chosen, and to the document as it was. */
	const settled = (e) => { const a = document.activeElement?.closest(".sp-nums"); if (a && body.contains(a) && !a.contains(e?.target ?? null)) document.activeElement.blur(); };
	body.addEventListener("pointerdown", settled, true);
	const chooseRow = (id) => { if (rowId === id) return; settled(); rowId = id; values(); };
	function line(r, n) {
		const box = el("div", "sp-line"), head = el("div", "sp-rowhead"), cells = el("div", "sp-cells"), id = () => r.id;
		box.dataset.row = r.id; head.addEventListener("pointerdown", () => chooseRow(r.id)); head.addEventListener("focusin", () => chooseRow(r.id));
		const play = iconButton("play", "Play this sound", () => {
			const row = rowOf(r.id), f = hub.sound().files.find((x) => x.id === row.file), a = f && hub.audioFor(f);
			if (a?.state === "ready") hub.preview(a, { volume: row.volume }); else hub.notice(a?.state === "loading" ? "That sound is still being read." : "That sound file is missing.");
		});
		const title = nameField("Name of the row", (v) => setRow(r.id, { name: v }, "rename row"));
		const mute = button("btn sp-small sp-ms", "M", "Mute this row", () => setRow(r.id, { mute: !rowOf(r.id).mute }, "mute row"));
		const solo = button("btn sp-small sp-ms", "S", "Hear only this row. Ctrl+click: this one and no other", (e) => setRow(r.id, { solo: !rowOf(r.id).solo }, "solo row", { only: e.ctrlKey || e.altKey }));
		const own = numbers(id);
		head.append(play, title.el, mute, solo, own.el); moreOn(head, (at) => { chooseRow(r.id); rowMenu(at, r.id); });
		const count = pattern().steps, list = [];
		for (let i = 0; i < count; i++) {
			const c = el("button", `sp-step ${Math.floor(i / 4) % 2 ? "alt" : ""}`); c.type = "button"; c.tabIndex = n === 0 && i === 0 ? 0 : -1; c.dataset.i = i; c.setAttribute("aria-label", `${fileName(r.file)}, step ${i + 1}`); list.push(c); cells.append(c);
		}
		box.append(head, cells);
		return {
			el: box, cells: list,
			update(x) {
				box.classList.toggle("on", rowId === x.id); box.classList.toggle("sp-off", x.mute); title.set(x.name || fileName(x.file)); press(mute, x.mute); press(solo, x.solo); own.set(x);
				const on = new Set(x.steps.map((s) => s.i));
				list.forEach((c, i) => { const is = on.has(i); if (c.classList.contains("is") !== is) c.classList.toggle("is", is); c.setAttribute("aria-pressed", String(is)); });
			}
		};
	}

	// ---- painting steps: the left button switches on, the right one off, also across others
	let painting = null;
	const cellAt = (x, y) => { const c = document.elementFromPoint(x, y)?.closest?.(".sp-step"); return c && lines.contains(c) ? [c.closest(".sp-line").dataset.row, Number(c.dataset.i)] : null; };
	const paintNow = () => painting.g.apply((d) => { let x = d; for (const [row, set] of painting.cells) for (const i of set) x = edits().setStep(x, pid, row, i, { on: painting.on }).doc; return x; });
	const paintTo = (row, i) => {
		let set = painting.cells.get(row); if (!set) painting.cells.set(row, set = new Set());
		for (const [k] of painting.last?.[0] === row ? stepsBetween(painting.last[1], 0, i, 0) : [[i, 0]]) set.add(k);
		painting.last = [row, i]; paintNow();
	};
	const paintEnd = () => { painting = null; window.removeEventListener("keydown", paintEscape, true); window.removeEventListener("pointerup", paintEnd); window.removeEventListener("pointermove", paintMove); };
	const paintMove = (e) => { const at = cellAt(e.clientX, e.clientY); if (at && !(painting.last?.[0] === at[0] && painting.last[1] === at[1])) paintTo(...at); };
	const paintEscape = (e) => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); painting.g.cancel(); paintEnd(); };
	lines.addEventListener("pointerdown", (e) => {
		if (e.button !== 0 && e.button !== 2 || !e.target.closest(".sp-step")) return; const at = cellAt(e.clientX, e.clientY); if (!at) return; e.preventDefault();
		chooseRow(at[0]); painting = { on: e.button === 0, g: gesture(hub, e.button === 0 ? "switch steps on" : "switch steps off"), cells: new Map(), last: null }; paintTo(...at);
		window.addEventListener("pointermove", paintMove); window.addEventListener("pointerup", paintEnd); window.addEventListener("keydown", paintEscape, true);
	});
	lines.addEventListener("contextmenu", (e) => { if (e.target.closest(".sp-step")) e.preventDefault(); });
	function focusStep(row, i) {
		const l = rows[row]; if (!l?.cells[i]) return; for (const r of rows) for (const c of r.cells) c.tabIndex = -1;
		l.cells[i].tabIndex = 0; l.cells[i].focus(); chooseRow(l.el.dataset.row);
	}

	// ---- the graph of the chosen row
	function paintGraph() {
		const p = pattern(), r = rowOf(rowId); graphRow.hidden = !r; if (!r) return;
		graphName.textContent = r.name || fileName(r.file); kind.set(key);
		const w = p.steps * CELL, k = window.devicePixelRatio || 1; canvas.style.width = `${w}px`; canvas.width = Math.round(w * k); canvas.height = Math.round(HIGH * k);
		const x = canvas.getContext("2d"); x.scale(k, k); x.fillStyle = INK.bg; x.fillRect(0, 0, w, HIGH);
		x.fillStyle = INK.grid; for (let i = 4; i < p.steps; i += 4) x.fillRect(i * CELL, 0, 1, HIGH);
		const zero = graphY(GRAPHS[key][2], HIGH, key); x.fillStyle = INK.zero; x.fillRect(0, zero, w, 1);
		x.fillStyle = INK.bar; for (const s of r.steps) { if (s.i >= p.steps) continue; const y = graphY(s[key], HIGH, key); x.fillRect(s.i * CELL + CELL / 2 - 3, Math.min(y, zero), 6, Math.max(1, Math.abs(zero - y))); x.fillRect(s.i * CELL + 4, y - 1.5, CELL - 8, 3); }
	}
	let drawing = null;
	const graphAt = (e) => { const r = canvas.getBoundingClientRect(); return [Math.max(0, Math.min(pattern().steps - 1, Math.floor((e.clientX - r.left) / CELL))), graphValue(e.clientY - r.top, r.height, key)]; };
	const graphTo = ([i, v]) => {
		for (const [k, w] of drawing.last ? stepsBetween(...drawing.last, i, v) : [[i, v]]) drawing.values.set(k, rounded(w, GRAPHS[key][3]));
		drawing.last = [i, v];
		const on = new Set(drawing.g.start.sound.patterns.find((p) => p.id === pid).rows.find((r) => r.id === rowId).steps.map((s) => s.i)); // only steps that are on: a value would switch one on
		drawing.g.apply((d) => { let x = d; for (const [k, w] of drawing.values) if (on.has(k)) x = edits().setStep(x, pid, rowId, k, { [key]: w }).doc; return x; });
	};
	const graphEnd = () => { drawing = null; window.removeEventListener("keydown", graphEscape, true); };
	const graphEscape = (e) => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); drawing?.g.cancel(); graphEnd(); };
	canvas.addEventListener("pointerdown", (e) => {
		if (e.button !== 0 || !rowOf(rowId)) return; e.preventDefault(); canvas.setPointerCapture(e.pointerId); drawing = { g: gesture(hub, `step ${key}`), values: new Map(), last: null }; window.addEventListener("keydown", graphEscape, true); graphTo(graphAt(e));
	});
	canvas.addEventListener("pointermove", (e) => { if (drawing) graphTo(graphAt(e)); });
	for (const t of ["pointerup", "pointercancel"]) canvas.addEventListener(t, graphEnd);
	canvas.addEventListener("dblclick", (e) => { const [i] = graphAt(e), r = rowOf(rowId); if (r?.steps.some((s) => s.i === i)) hub.edit((d) => edits().setStep(d, pid, rowId, i, { [key]: GRAPHS[key][2] }), `step ${key}`); });

	// ---- a sound dropped here gets a row
	root.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
	root.addEventListener("drop", async (e) => {
		const data = e.dataTransfer.getData(DRAG); if (!data) return; e.preventDefault(); e.stopPropagation();
		try {
			const { from, id } = JSON.parse(data); if (!pid) newPattern();
			if (from === "file") return addRowOf(id);
			for (const file of await hub.importFiles(await window.sounds.foley.take(id), { place: false })) addRowOf(file.id ?? file);
		} catch (err) { hub.notice(`That sound could not be added: ${err.message}`); }
	});

	/** The values of what is there; the rows are made anew only when rows or steps were added or taken. */
	function values() {
		const p = pattern(); if (!p) return;
		if (!rowOf(rowId)) rowId = p.rows[0]?.id ?? null;
		p.rows.forEach((r, i) => rows[i]?.update(r));
		const r = rowOf(rowId); rowBar.hidden = !r; if (r) bar.set(r);
		paintGraph(); position(true);
	}
	function position(again = false) {
		const p = pattern(), at = p ? stepAt(p, hub.sound().clips, hub.doc().comp.fps, hub.sample()) : -1; if (at === now && !again) return;
		for (const l of rows) { l.cells[now]?.classList.remove("now"); l.cells[at]?.classList.add("now"); } now = at;
	}
	function refresh() {
		if (!shown) return;
		const all = hub.sound().patterns; if (!all.some((p) => p.id === pid)) { pid = all[0]?.id ?? null; rowId = null; }
		const p = pattern(); empty.hidden = !!p; body.hidden = !p; if (!p) { shape = ""; return; }
		fill(which, all.map((x) => [x.id, x.name])); which.value = pid; name.set(p.name); steps.set(p.steps); unit.set(p.unit); every.set(p.every); swing.set(p.swing);
		const next = JSON.stringify([pid, p.steps, p.rows.map((r) => [r.id, r.file])]);
		if (next !== shape) { shape = next; rows = p.rows.map(line); lines.replaceChildren(...rows.map((r) => r.el)); now = -1; }
		press(draw, hub.tool === "draw" && hub.drawWith?.pattern === pid);
		values();
	}
	hub.on("doc", refresh); hub.on("tool", () => { if (hub.tool !== "draw") hub.drawWith = null; refresh(); }); hub.on("audio", () => { if (shown) values(); });
	hub.on("tab", () => { pid = rowId = null; shape = ""; refresh(); });
	hub.on("time", () => { if (shown) position(); });
	hub.on("selection", () => { const c = hub.sound().clips.find((x) => hub.selection.has(x.id) && x.pattern !== null); if (c && c.pattern !== pid) show(c.pattern); });
	window.Look.onTheme(() => requestAnimationFrame(() => { if (shown && pattern()) paintGraph(); }), false);

	function onKey(e) {
		const c = e.target.closest?.(".sp-step"); if (!c || e.ctrlKey || e.altKey || e.metaKey) return false;
		const row = rows.findIndex((r) => r.cells.includes(c)), i = Number(c.dataset.i), id = rows[row].el.dataset.row;
		const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
		if (move) { focusStep(row + move[0], i + move[1]); return true; }
		if (e.key === " " || e.key === "Enter") { hub.edit((d) => edits().setStep(d, pid, id, i, {}), "switch a step"); return true; }
		if (e.key === "Delete" || e.key === "Backspace") { hub.edit((d) => edits().setStep(d, pid, id, i, { on: false }), "switch a step off"); return true; }
		return false;
	}
	root.addEventListener("keydown", (e) => { if (onKey(e)) { e.preventDefault(); e.stopPropagation(); } else if ((e.key === "Enter" || e.key === " ") && e.target.closest("button")) e.stopPropagation(); });
	root.addEventListener("keyup", (e) => { if (e.key === " " && e.target.closest(".sp-step")) e.preventDefault(); });
	return { show(on) { if (on === shown) return; shown = on; root.hidden = !on; if (on) refresh(); }, refresh, key: (e) => root.contains(e.target) && onKey(e) };
}
