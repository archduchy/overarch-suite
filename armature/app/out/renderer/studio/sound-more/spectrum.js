// The page Spectrum: what plays and what was measured, from deep to high; how much lies in which band; how both sides go together; and how it differs from another sound (docs/180-measure.md).
import { soundOf } from "../../../shared/sound.mjs";
import { BANDS, HIGH, LOW, POINTS, SMOOTH, averageOf, balanceOf, compare, curveOf, hzAt, placeOf, sayHz } from "../../../shared/sound-more/spectrum.mjs";
import { sayLevel } from "../../../shared/sound-more/loudness-words.mjs";
import { button, choice, el, fill, iconButton, makeSwitch, select, showSwitch, withFoot } from "../sound-fx-panel.js";
import { INK, colour, createHead, createPlot, deskOf, measureButton, perFile } from "./loudness-desk.js";

const FALL = 26, DEEP = 84, HZ = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000], NONE = -180, short = (hz) => hz < 1000 ? String(hz) : `${hz / 1000}k`;
const own = { octaves: 6, tilt: 4.5, hold: false, part: "all" };

function createPage(host, hub) {
	colour(); const desk = deskOf(hub), head = createHead(hub, desk), now = new Float32Array(POINTS).fill(NONE), most = new Float32Array(POINTS).fill(NONE), file = perFile(() => ({ mine: null, other: null, against: "", hint: "" })); let seen = false, live = null, last = 0, still = false, mouse = null, diff = null, mineCurve = null, otherCurve = null;
	const wants = () => desk.look("spectrum", seen ? { spec: { octaves: own.octaves, tilt: own.tilt } } : null);
	const topOf = () => { let t = -12; for (const c of [now, mineCurve, otherCurve, own.hold ? most : null]) if (c) for (const v of c) if (v > t) t = v; return Math.min(36, Math.ceil((t + 3) / 12) * 12); };
	const plot = createPlot("ms-plot", "How loud each frequency is, from 20 Hz to 20,000 Hz", (x, w, h) => {
		const left = 26, foot = 14, wide = w - left, tall = h - foot, top = topOf(), xOf = (i) => left + i / (POINTS - 1) * wide, yOf = (v) => 2 + (top - v) / DEEP * (tall - 2); x.fillStyle = INK.bg; x.fillRect(0, 0, w, h);
		x.textAlign = "right"; for (let v = top; v > top - DEEP; v -= 12) { const y = Math.round(yOf(v)); x.fillStyle = INK.grid; x.fillRect(left, y, wide, 1); x.fillStyle = INK.words; if (y > 6 && y < tall - 4) x.fillText(sayLevel(v).replace(".0", ""), left - 4, y); }
		x.textAlign = "center"; let free = -99; for (const hz of HZ) { const p = Math.round(xOf(placeOf(hz))); x.fillStyle = INK.grid; x.fillRect(p, 0, 1, tall); const q = Math.max(left + 6, Math.min(w - 11, p)); if (q - free > 26) { x.fillStyle = INK.words; x.fillText(short(hz), q, h - 6); free = q; } }
		x.save(); x.beginPath(); x.rect(left, 0, wide, tall); x.clip();
		const path = (c) => { x.beginPath(); for (let i = 0; i < POINTS; i++) { const y = yOf(Math.max(c[i], top - DEEP - 6)); if (i) x.lineTo(xOf(i), y); else x.moveTo(xOf(i), y); } }, line = (c, colour, wide1) => { path(c); x.strokeStyle = colour; x.lineWidth = wide1; x.stroke(); };
		path(now); x.lineTo(w, tall + 6); x.lineTo(left, tall + 6); x.closePath(); x.globalAlpha = .28; x.fillStyle = INK.low; x.fill(); x.globalAlpha = 1; line(now, INK.low, 1.5); if (own.hold) line(most, INK.hold, 1); if (mineCurve) line(mineCurve, INK.curve, 2); if (otherCurve) line(otherCurve, INK.point, 2); x.restore();
		if (mouse !== null) { const p = Math.max(0, Math.min(1, (mouse - left) / wide)), i = Math.round(p * (POINTS - 1)), v = mineCurve && !live ? mineCurve[i] : now[i]; x.fillStyle = INK.line; x.fillRect(Math.round(xOf(i)), 0, 1, tall); x.fillStyle = INK.words; const right = p < .5; x.textAlign = right ? "right" : "left"; x.fillText(`${sayHz(hzAt(i))}${v > NONE + 90 ? `   ${sayLevel(v)} dB` : ""}`, right ? w - 6 : left + 6, 9); }
		else if (!live && !file().mine) { x.fillStyle = INK.words; x.textAlign = "center"; x.fillText("Play it, or press Measure", left + wide / 2, tall / 2); }
	});
	plot.el.addEventListener("pointermove", (e) => { mouse = e.offsetX; plot.paint(); }); plot.el.addEventListener("pointerleave", () => { mouse = null; plot.paint(); });

	const key = el("div", "ms-key"), mark = (cls, text) => { const s = el("span", cls, text); key.append(s); return s; }; mark("ms-live", "Playing"); const keyHold = mark("ms-hold", "Highest"), keyMine = mark("ms-mine", "Measured"), keyOther = mark("ms-other", "");
	/** The curves of the file in front. */
	const redraw = () => { const { mine, other } = file(); if (mine) mineCurve = curveOf(mine.spec.power, { octaves: own.octaves || 24, tilt: own.tilt }); else mineCurve = null; diff = mine && other ? compare(mine.spec.power, other.power) : null; if (diff) { const by = loudness(mine.spec.power) - loudness(other.power); otherCurve = curveOf(other.power, { octaves: own.octaves || 24, tilt: own.tilt }).map((v) => v + by); } else otherCurve = null; };
	const loudness = (p) => { let a = 0; for (const v of p) a += v; return a > 0 ? 10 * Math.log10(a) : 0; }, clear = () => { now.fill(NONE); most.fill(NONE); live = null; };
	const smooth = select("How much the curve is evened out", Object.entries(SMOOTH).sort((a, b) => a[0] === "0" ? -1 : b[0] === "0" ? 1 : b[0] - a[0]), (v) => { own.octaves = Number(v); clear(); redraw(); wants(); show(); }), tilt = select("Lifts the highs by so much an octave, because most sounds have less there: what sounds even then looks level", [[0, "No Tilt"], [3, "Tilt 3 dB"], [4.5, "Tilt 4.5 dB"]], (v) => { own.tilt = Number(v); clear(); redraw(); wants(); show(); });
	const hold = makeSwitch("Hold", "On: keeps the highest of each frequency in sight", () => { own.hold = !own.hold; most.set(now); show(); }), freeze = makeSwitch("Freeze", "On: stops the picture, not the sound", () => { still = !still; show(); }), reset = iconButton("refresh", "Start over", () => { clear(); file().mine = null; redraw(); says(""); show(); }), tools = el("div", "sp-acts ms-tools"); tools.append(smooth, tilt); const acts = el("div", "sp-acts ms-acts"); acts.append(hold, freeze, reset);

	// ---- the bands, and both sides
	const bands = el("div", "ms-bands"), bars = new Map(); for (const [id, text, a, b] of BANDS) { const r = el("div", "ms-band"), i = el("i"), v = el("b", undefined, "–"); r.title = `${a.toLocaleString("en-US")} to ${b.toLocaleString("en-US")} Hz`; r.append(el("span", undefined, text), i, v); r.dataset.band = id; bands.append(r); bars.set(id, [i, v]); }
	const sides = el("div", "ms-sides"), needle = el("i"), rail = el("div", "ms-rail"), together = el("b", undefined, "–"), lost = el("b", undefined, "–"); rail.append(needle); rail.title = "How both sides go together (Correlation): right, the same; middle, nothing in common; left, against each other, and then it gets lost on one loudspeaker"; sides.append(el("span", undefined, "Sides"), rail, together, el("span", undefined, "Lost in Mono"), lost);
	// ---- measuring and comparing
	const hint = el("p", "sp-hint ms-hint"), says = (t, tab) => { file(tab).hint = t; told(); }, told = () => { const t = file().hint; if (hint.textContent !== t) hint.textContent = t; hint.hidden = !t; }; says(""); const part = choice("Which part", [["all", "Whole", "From the first frame to the last"], ["work", "Work Area", "Only the work area"]], (v) => { own.part = v; show(); });
	const measured = async (progress, tab) => { const r = await desk.mix(own.part, progress, tab); file(tab).mine = r.loud ? r : null; if (!r.loud) says("There is nothing to measure in this part.", tab); else if (r.lost.length) says(r.lost[0], tab); };
	const run = measureButton(hub, desk, "Measure", "Shows all of it at once, as one curve, without playing it. Again to stop", async (p, tab) => { await measured(p, tab); redraw(); show(); }, says);
	const versus = select("Compare with another sound, made as loud as this one", [], (v) => { const f = file(); f.against = v; f.other = null; if (v) doCompare.click(); else { redraw(); show(); } });
	const doCompare = measureButton(hub, desk, "Compare", "Measures both again and shows where they differ", async (progress, tab) => {
		const doc = hub.doc(), s = soundOf(doc), chosen = hub.selection, f = file(tab), { against } = f; if (!f.mine || f.mine.doc.sound !== s) await measured((p) => progress(p / 2), tab); let list, name;
		if (against === "chosen") { const ids = new Set(s.clips.filter((c) => chosen.has(c.id)).flatMap((c) => c.file ? [c.file] : (s.patterns.find((p) => p.id === c.pattern)?.rows ?? []).map((r) => r.file))); list = s.files.filter((f) => ids.has(f.id)); if (!list.length) { says("Choose some clips first: their sounds are averaged.", tab); f.other = null; redraw(); show(); return; } name = list.length === 1 ? list[0].name : `Average of ${list.length} Sounds`; } else { list = s.files.filter((f) => f.id === against); name = list[0]?.name; }
		const { found, lost: gone } = await desk.files(doc, list, (p) => progress(.5 + p / 2), tab); if (gone.length) says(gone[0], tab); f.other = found.length ? { power: averageOf(found.map((x) => x.spec.power)), name } : null; redraw(); if (f.other && f.mine && !compare(f.mine.spec.power, f.other.power)) says("One of the two is silent.", tab); show();
	}, says), measureRow = el("div", "sp-acts"), versusRow = el("div", "sp-acts ms-versus"); measureRow.append(part.el, run); versusRow.append(el("span", "sp-label", "Compare"), versus, doCompare);

	const body = el("div", "ms-body"), one = el("div", "ms-column"), two = el("div", "ms-column"); one.append(plot.el, key, tools, acts); two.append(bands, sides, versusRow); body.append(one, two); withFoot(host, [head.el, body], [hint, measureRow]);
	const write = (e, t) => { if (e.textContent !== t) e.textContent = t; };
	/** The bands of what plays or was measured; while comparing: how much more or less than the other sound. */
	function figures() {
		const { mine } = file(), b = diff ? diff.bands : live?.bands ?? (mine ? balanceOf(mine.spec.power) : null), s = live ?? mine?.spec ?? null; bands.classList.toggle("ms-diff", !!diff);
		for (const [id, [i, v]] of bars) { const x = b ? b[id] : null; write(v, x === null ? "–" : `${diff && x > .05 ? "+" : ""}${sayLevel(x)}`); i.style.setProperty("--from", diff ? String(x < 0 ? .5 + Math.max(-12, x) / 24 : .5) : "0"); i.style.setProperty("--long", x === null ? "0" : String(diff ? Math.min(12, Math.abs(x)) / 24 : Math.max(0, 1 + x / 48))); }
		needle.style.setProperty("--at", String(((s?.together ?? 0) + 1) / 2)); needle.hidden = !s; rail.classList.toggle("ms-against", !!s && s.together < -.2); write(together, s ? s.together.toFixed(2).replace("-", "−") : "–"); write(lost, s ? `${Math.max(0, Math.min(60, -s.mono)).toFixed(1)} dB` : "–");
	}
	function show() {
		if (!seen) return; const f = file(); told(); head.show(); smooth.value = String(own.octaves); tilt.value = String(own.tilt); showSwitch(hold, own.hold); showSwitch(freeze, still); part.set(own.part); if (f.mine && f.mine.track !== desk.track) { f.mine = null; redraw(); } if (f.mine && f.mine.doc.sound !== hub.doc().sound && !f.hint) says("The sound was changed since this was measured.");
		const files = hub.sound().files; if (f.against && f.against !== "chosen" && !files.some((x) => x.id === f.against)) { f.against = ""; f.other = null; redraw(); } fill(versus, [["", "Nothing"], ["chosen", "Average of the Chosen Clips"], ...files.map((x) => [x.id, x.name])]); versus.value = f.against; doCompare.hidden = !f.against; keyHold.hidden = !own.hold; keyMine.hidden = !f.mine; keyOther.hidden = !f.other; write(keyOther, f.other?.name ?? ""); figures(); plot.paint();
	}
	hub.player.onLive((l) => {
		if (!seen || !l.curve || still) return; const t = performance.now(), fall = FALL * Math.min(.2, (t - last) / 1000); last = t; live = l; for (let i = 0; i < POINTS; i++) { now[i] = Math.max(l.curve[i], now[i] - fall); if (now[i] > most[i]) most[i] = now[i]; } figures(); plot.paint();
	});
	for (const e of ["doc", "selection", "tab"]) hub.on(e, () => { if (e === "tab") { clear(); redraw(); } show(); }); desk.on(() => { if (desk.track !== shownOf) { shownOf = desk.track; clear(); } show(); }); let shownOf = desk.track;
	return { show(yes) { seen = yes; wants(); show(); }, open(what) { if (what?.against) { file().against = what.against; show(); doCompare.click(); } } };
}
/** For pages.js. */
export const spectrumPage = { id: "spectrum", text: "Spectrum", tip: "What it is made of from deep to high, and how it differs from another sound", create: createPage };
