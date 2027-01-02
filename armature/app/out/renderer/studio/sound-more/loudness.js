// The page Loudness: how loud it is while it plays and as a whole, what to look at, and clips made as loud as each other (docs/180-measure.md).
import { app } from "../app.js";
import { TARGETS, CEILING, gainTo } from "../../../shared/sound-more/loudness.mjs";
import { sayChange, sayLevel, warningsOf } from "../../../shared/sound-more/loudness-words.mjs";
import { button, choice, el, iconButton, press, select, withFoot } from "../sound-fx-panel.js";
import { INK, colour, createHead, createPlot, deskOf, measureButton, perFile } from "./loudness-desk.js";

const LOW = -60, TOP = 3, LINES = [-50, -40, -30, -24, -18, -12, -6, 0], MINUTE = 600, clampTo = (v) => Math.max(LOW, Math.min(TOP, v ?? LOW));
const ROWS = [["whole", "Whole", "As one number, with quiet parts left out (Integrated, LUFS)"], ["loudest", "Loudest Moment", "The loudest 400 ms (Momentary Max, LUFS). The fair number for a short effect"], ["shortMost", "Loudest 3 s", "The loudest 3 seconds (Short-Term Max, LUFS)"], ["range", "Range", "How far quiet and loud parts are apart (Loudness Range, LU)"], ["truePeak", "True Peak", "The highest point, also between the samples (dBTP)"]];
const WAY = [["loudest", "Loudest Moment", "Go by the loudest 400 ms: fair for short effects"], ["whole", "Whole", "Go by the whole of each clip: better for voices, music and ambience of 3 s or more"]];
const count = (n, one) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`, db = (v) => `${v > 0 ? "+" : ""}${sayLevel(v)} dB`;

/** What the page remembers while the app runs. */
const own = { part: "all", aim: "phone", number: -16, way: "loudest", to: "average", ceiling: CEILING, guard: true };
const targetNow = () => own.aim === "own" ? own.number : TARGETS[own.aim][1];

function createPage(host, hub) {
	colour(); const desk = deskOf(hub), head = createHead(hub, desk); const file = perFile(() => ({ done: null, each: null, hint: "" })); let seen = false, live = null; const trace = new Float32Array(MINUTE).fill(LOW), traceShort = new Float32Array(MINUTE).fill(LOW); let n = 0, tenths = 0;
	const number = (label, o) => { const f = app.numberField({ value: o.get(), step: o.step ?? .1, decimals: 1, suffix: o.suffix ?? " LUFS", min: -60, max: o.max ?? 0, rest: o.rest, onChange: (v) => { o.set(v); show(); } }); f.el.title = label; f.el.setAttribute("aria-label", label); return f; };

	// ---- the meters, and the last minute
	const meters = createPlot("ms-meters", "Loudness now: the last 400 ms and the last 3 seconds", (x, w, h) => {
		const left = 44, right = 40, wide = w - left - right, xOf = (v) => left + (clampTo(v) - LOW) / (TOP - LOW) * wide, l = live?.loud; x.fillStyle = INK.bg; x.fillRect(0, 0, w, h); const aim = targetNow(), tall = (h - 20) / 2;
		x.textAlign = "center"; let last = -99; for (const v of LINES) { const p = Math.round(xOf(v)) + .5; x.fillStyle = INK.grid; x.fillRect(p - .5, 4, 1, h - 18); if (p - last > 24) { x.fillStyle = INK.words; x.fillText(sayLevel(v).replace(".0", ""), p, h - 7); last = p; } }
		for (const [i, [name, v, top]] of [["400 ms", l?.moment, l?.loudest], ["3 s", l?.short, l?.shortMost]].entries()) {
			const y = 5 + i * tall, high = tall - 4, end = xOf(v), turn = xOf(aim); x.fillStyle = INK.words; x.textAlign = "left"; x.fillText(name, 6, y + high / 2); x.fillStyle = INK.low; x.fillRect(left, y, Math.max(0, Math.min(end, turn) - left), high); if (end > turn) { x.fillStyle = INK.high; x.fillRect(turn, y, end - turn, high); }
			if (top !== null && top !== undefined) { x.fillStyle = INK.hold; x.fillRect(xOf(top) - 1, y, 2, high); } x.fillStyle = INK.words; x.textAlign = "right"; x.fillText(sayLevel(v), w - 6, y + high / 2);
		} x.fillStyle = INK.point; x.fillRect(Math.round(xOf(aim)) - 1, 2, 2, h - 16);
	});
	const minute = createPlot("ms-minute", "The loudness of the last minute", (x, w, h) => {
		x.fillStyle = INK.bg; x.fillRect(0, 0, w, h); const yOf = (v) => 4 + (TOP - clampTo(v)) / (TOP - LOW) * (h - 8), at = (i) => w - (MINUTE - 1 - i) / (MINUTE - 1) * w; for (const v of [-48, -36, -24, -12, 0]) { x.fillStyle = INK.grid; x.fillRect(0, Math.round(yOf(v)), w, 1); }
		const line = (from, colour, wide) => { x.strokeStyle = colour; x.lineWidth = wide; x.beginPath(); let down = false; for (let i = Math.max(0, MINUTE - n); i < MINUTE; i++) { const v = from[(tenths + i) % MINUTE]; if (v <= LOW) { down = false; continue; } if (down) x.lineTo(at(i), yOf(v)); else x.moveTo(at(i), yOf(v)); down = true; } x.stroke(); };
		line(trace, INK.low, 1); line(traceShort, INK.curve, 2); x.fillStyle = INK.point; x.fillRect(0, Math.round(yOf(targetNow())), w, 1); if (!n) { x.fillStyle = INK.words; x.textAlign = "center"; x.fillText("The last minute, once it plays", w / 2, h / 2); }
	});

	// ---- the numbers
	const table = el("table", "ms-table"), tops = el("tr"), cells = {}; tops.append(el("th"), el("th", undefined, "Playing"), el("th", undefined, "Measured")); tops.children[1].title = "Since it was started, or since Start Over"; tops.children[2].title = "By Measure below"; table.append(tops);
	for (const [id, text, tip] of ROWS) { const r = el("tr"), t = el("th", undefined, text), a = el("td"), b = el("td"); t.title = tip; t.scope = "row"; a.dataset.now = b.dataset.measured = id; r.append(t, a, b); table.append(r); cells[id] = [a, b]; }
	const hint = el("p", "sp-hint ms-hint"), says = (t, tab) => { file(tab).hint = t; told(); }, told = () => { const t = file().hint; if (hint.textContent !== t) hint.textContent = t; hint.hidden = !t; }, words = el("ul", "ms-words"); words.setAttribute("aria-live", "polite"); says("");
	const part = choice("Which part", [["all", "Whole", "From the first frame to the last"], ["work", "Work Area", "Only the work area"]], (v) => { own.part = v; show(); });
	const run = measureButton(hub, desk, "Measure", "Measures it all at once, without playing it. Again to stop", async (progress, tab) => { const r = await desk.mix(own.part, progress, tab); file(tab).done = r.loud ? r : null; if (!r.loud) says("There is nothing to measure in this part.", tab); else if (r.lost.length) says(r.lost[0], tab); show(); }, says);
	const clear = () => { live = null; n = 0; trace.fill(LOW); traceShort.fill(LOW); }, again = iconButton("refresh", "Start over: the numbers of what plays from zero", () => { hub.player.again(); clear(); show(); }), measureRow = el("div", "sp-acts"); measureRow.append(part.el, run); tops.firstChild.append(again);

	// ---- what it is brought to
	const aim = select("How loud the whole mix should be. Roblox names no number; these are usual for games", [...Object.entries(TARGETS).map(([k, [t, v]]) => [k, `${t} (${sayLevel(v).replace(".0", "")} LUFS)`]), ["own", "Own Number"]], (v) => { own.aim = v; show(); }), aimNumber = number("The loudness the mix should have", { get: () => own.number, set: (v) => { own.number = v; }, rest: () => -16 });
	const bring = button("btn sp-small", "Set Master", "", () => { const by = raise(); if (by === null) return; const was = hub.sound().master.volume, v = Math.max(-60, Math.min(24, Math.round((was + by) * 10) / 10)); if (v === was) { says(`The master is at ${sayLevel(v)} dB already, further it doesn't go.`); return; } hub.edit((d) => hub.edits.setMaster(d, { volume: v }), "master volume"); says(`The master is ${sayChange(v - was)} now.${by > 0 ? " Measure again: the limiter may hold some of it back." : ""}`); });
	const raise = () => { const { done } = file(); return done?.loud && !done.track && done.doc.sound === hub.doc().sound && done.loud.whole !== null ? gainTo(done.loud, "whole", targetNow()) : null; }, aimRow = el("div", "sp-acts"); aimRow.append(el("span", "sp-label", "Aim"), aim, aimNumber.el, bring);

	// ---- the chosen clips
	const box = el("section", "ms-clips"), name = el("h3"), way = choice("Go by", WAY, (v) => { own.way = v; show(); }), to = select("What the clips are brought to", [["average", "Their Average"], ["first", "The First Chosen"], ["own", "A Number"]], (v) => { own.to = v; show(); }), toNumber = number("The loudness each clip gets", { get: () => own.each ?? -20, set: (v) => { own.each = v; }, rest: () => -20 }), top = number("The highest true peak a clip may have", { get: () => own.ceiling, set: (v) => { own.ceiling = v; }, suffix: " dB", rest: () => CEILING });
	const guard = button("btn sp-small", "Hold Peaks", "No clip is made so loud that its peak passes the number beside this", () => { own.guard = !own.guard; show(); }), ids = () => [...hub.selection];
	const match = (by, goal, ceiling) => async (progress, tab) => { const chosen = ids(), w = by(), r = await desk.match(chosen, { way: w, to: goal(), ceiling: ceiling() }, progress, tab); file(tab).each = null; if (r.changed) { const moved = Object.values(r.moved); says(`${count(chosen.length, "clip")} brought to ${sayLevel(r.to)} ${w === "peak" ? "dB" : "LUFS"}, by ${db(Math.min(...moved))}${moved.length > 1 ? ` to ${db(Math.max(...moved))}` : ""}.${r.note ? ` ${r.note}` : ""}${r.lost[0] ? ` ${r.lost[0]}` : ""}`, tab); } else says(r.note ?? r.lost[0] ?? "They are that loud already.", tab); show(); };
	const doMatch = measureButton(hub, desk, "Match Loudness", "Changes the volume of the chosen clips until they are equally loud. Their tracks and effects stay as they are", match(() => own.way, () => own.to === "own" ? own.each ?? -20 : own.to, () => own.guard ? own.ceiling : null), says), doPeak = measureButton(hub, desk, "Normalise Peak", "Changes the volume of each chosen clip until its highest point is at the number beside Hold Peaks", match(() => "peak", () => own.ceiling, () => null), says);
	const list = el("table", "ms-table ms-each"), look = measureButton(hub, desk, "Look at Each", "Measures each chosen clip by itself and lists them, loudest first", async (progress, tab) => { const chosen = ids(), doc = hub.doc(), { levels, lost } = await desk.clips(doc, chosen, progress, tab); file(tab).each = { doc, levels }; if (lost.length) says(lost[0], tab); show(); }, says);
	const row = (...l) => { const r = el("div", "sp-acts"); r.append(...l); return r; }; box.append(name, row(way.el), row(el("span", "sp-label", "To"), to, toNumber.el), row(guard, top.el), row(doMatch, doPeak, look), list);

	const body = el("div", "ms-body"), one = el("div", "ms-column"), two = el("div", "ms-column"); one.append(meters.el, minute.el, table); two.append(words, aimRow, box); body.append(one, two); withFoot(host, [head.el, body], [hint, measureRow]);
	const write = (cell, v) => { const t = sayLevel(v); if (cell.textContent !== t) cell.textContent = t; };
	const numbers = () => { for (const [id] of ROWS) write(cells[id][0], live?.loud?.[id]); };
	function show() {
		if (!seen) return; const f = file(); told(); head.show(); part.set(own.part); aim.value = own.aim; aimNumber.el.hidden = own.aim !== "own"; way.set(own.way); to.value = own.to; toNumber.el.hidden = own.to !== "own"; press(guard, own.guard); numbers();
		if (f.done && f.done.track !== desk.track) f.done = null; const { done } = f, old = done && done.doc.sound !== hub.doc().sound; for (const [id] of ROWS) { write(cells[id][1], done?.loud[id]); cells[id][1].classList.toggle("ms-old", !!old); }
		const list1 = done ? warningsOf(done, { mix: !done.track }) : []; if (old) list1.unshift({ bad: false, text: "The sound was changed since this was measured." }); else if (done && done.loud.seconds < 3 && done.loud.peak !== null) list1.push({ bad: false, text: "Shorter than 3 s: go by its loudest moment, the whole says little." }); else if (done && !list1.length) list1.push({ bad: false, text: "Nothing stands out: it is clean, and a phone plays most of it." });
		words.replaceChildren(...list1.map((w) => { const li = el("li", w.bad ? "ms-bad" : undefined); li.append(window.Suite.icon(w.bad ? "alert" : "note"), el("span", undefined, w.text)); return li; }));
		const by = raise(); bring.disabled = by === null || Math.abs(by) < .05; bring.title = by === null ? "Measure the whole mix first" : Math.abs(by) < .05 ? "It is that loud already" : `Makes the master ${sayChange(by)}, so that the whole mix is ${sayLevel(targetNow())} LUFS`;
		const k = hub.selection.size; name.textContent = k ? `${count(k, "Chosen Clip")}` : "No Clip Is Chosen"; for (const b of [doMatch, doPeak, look]) b.disabled = !k; doMatch.disabled ||= k < 2 && own.to !== "own"; if (f.each && f.each.doc.sound !== hub.doc().sound) f.each = null; const { each } = f, names = new Map(hub.sound().clips.map((c) => [c.id, c.name || hub.sound().files.find((f) => f.id === c.file)?.name || hub.sound().patterns.find((p) => p.id === c.pattern)?.name || c.id]));
		list.hidden = !each; if (each) { const l = [...each.levels].sort((a, b) => (b[1]?.loud[own.way] ?? -999) - (a[1]?.loud[own.way] ?? -999)), h = el("tr"); h.append(el("th", undefined, "Clip"), el("th", undefined, own.way === "whole" ? "Whole" : "Loudest"), el("th", undefined, "Peak"), el("th")); list.replaceChildren(h, ...l.slice(0, 200).map(([id, m]) => { const r = el("tr"), w = m ? warningsOf(m)[0] : null, t = el("th", undefined, names.get(id)), i = el("td"); t.scope = "row"; t.title = names.get(id) ?? ""; if (w) { const s = el("span", w.bad ? "ms-bad" : undefined); s.append(window.Suite.icon(w.bad ? "alert" : "note")); s.title = w.text; i.append(s); } r.append(t, el("td", undefined, sayLevel(m?.loud[own.way])), el("td", undefined, sayLevel(m?.loud.truePeak)), i); return r; })); }
		meters.paint(); minute.paint();
	}
	hub.player.onLive((l) => { if (!seen || !l.loud) return; live = l; const t = Math.floor(l.loud.seconds * 10); if (t < own.last) own.last = t; if (t !== own.last) { own.last = t; trace[tenths] = l.loud.moment ?? LOW; traceShort[tenths] = l.loud.short ?? LOW; tenths = (tenths + 1) % MINUTE; n = Math.min(MINUTE, n + 1); minute.paint(); } numbers(); meters.paint(); });
	for (const e of ["doc", "selection", "tab"]) hub.on(e, () => { if (e === "tab") clear(); show(); }); desk.on(() => { live = null; show(); });
	return { show(yes) { seen = yes; desk.look("loudness", yes ? { loud: true } : null); show(); }, open(what) { if (what?.clips) hub.select(what.clips); show(); } };
}
/** For pages.js. */
export const loudnessPage = { id: "loudness", text: "Loudness", tip: "How loud it is, what to look at, and clips made as loud as each other", create: createPage };
/** For the menu of a clip: the same as the page's button, with what is set there. */
export const loudnessMenu = (hub, ids) => [{ text: ids.length > 1 ? "Match Loudness…" : "Loudness…", run: () => hub.design("loudness", { clips: ids }) }];
