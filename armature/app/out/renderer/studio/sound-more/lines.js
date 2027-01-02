// The page "Lines": everything that changes over time in one clip, track, bus or the whole, one line under the other, drawn and changed by hand (docs/180-routing.md).
// What is shown is what is heard: volume, pan and pitch with the setting they are added to; a parameter of an effect as it is in the line. The sums are tried in plain node by tools/tests/sound-routing-math.cjs.
import { sizeOf } from "../turns.js";
import { RATE, SHAPES, lineAt } from "../../../shared/sound.mjs";
import { fromUnit, toUnit } from "../../../shared/sound-fx.mjs";
import { MARGIN, clamp, dbShare, dbText, edge, fitPx, follow, panText, sOf, shareDb, ticksOf, whenText, xOf, zoomed } from "../sound-draw.js";
import { OWN, button, el, fill, fineOf, fullName, gesture, iconButton, keyIn, keysOf, kindAt, moreOn, moveMenu, moversOf, numberBox, paramAt, placeIn, pointHere, press, recordAt, rounded, select, settingOf, spreadOf, valueText } from "../sound-fx-panel.js";

// --- sums -----------------------------------------------------------------------------------------------------------------------------------------
const PAD = 8, NEAR = 7, HEIGHT = 84, TALL = 260, RULE = 26, WORDS = { line: "Straight", smooth: "Soft", hold: "Hold" }, TOLD = { line: "Straight to the next point.", smooth: "Soft to the next point.", hold: "Held until the next point." };
/**
 * How one line is drawn: { base: what is added to its points, least, most, share(v): 0 at the bottom to 1 at the top, value(share), text(v), round(v, snap) }. Values are what is heard, with the setting.
 * Pan has left at the top, as in the tracks. Pitch shows two octaves, and all four when it goes further.
 */
export function scaleOf(rec, key) {
	const { param } = keyIn(rec, key), base = OWN[key] ? rec[key] : 0, [, , least, most, , , how] = param;
	if (key === "volume") return { base, least, most, share: dbShare, value: shareDb, text: dbText, round: (v, snap) => rounded(snap && Math.abs(v - base) < .6 ? base : v, 1) };
	if (key === "pan") return { base, least, most, share: (v) => (100 - v) / 200, value: (u) => 100 - clamp(u, 0, 1) * 200, text: panText, round: (v, snap) => snap && Math.abs(v - base) < 4 ? base : Math.round(v) + 0 };
	if (key === "pitch") { const wide = Math.max(...[0, ...(rec.lines.pitch ?? []).map((p) => p[1])].map((v) => Math.abs(v + base))) > 24 ? 48 : 24; return { base, least, most, share: (v) => clamp((v + wide) / 2 / wide, 0, 1), value: (u) => clamp(u, 0, 1) * 2 * wide - wide, text: (v) => valueText(param, v), round: (v, snap) => (snap ? Math.round(v) : rounded(v, 2)) + 0 }; }
	const { decimals } = fineOf(param), set = settingOf(rec, key), close = (v) => Math.abs(toUnit(param, v) - toUnit(param, set)) < .03;
	return { base, least, most, share: (v) => toUnit(param, v), value: (u) => fromUnit(param, u), text: (v) => valueText(param, v), round: (v, snap) => Array.isArray(how) ? Math.round(v) : clamp(snap && close(v) ? set : rounded(v, decimals), least, most) };
}
/** What is heard of a line at a place, before modulators. */
export const heardAt = (rec, key, place, s = scaleOf(rec, key)) => { const l = rec.lines[key]; return OWN[key] ? clamp(s.base + (lineAt(l, place) ?? 0), s.least, s.most) : paramAt(keyIn(rec, key).param, l, place); };
/** The height of a share in a lane `h` high, and back. */
export const yOf = (h, share) => PAD + (1 - share) * (h - 2 * PAD), shareOf = (h, y) => clamp(1 - (y - PAD) / Math.max(1, h - 2 * PAD), 0, 1);
/** The point of a line under a place of its lane, or -1. `from`: where the time of the line begins in the timeline. */
export function pointUnder(points, s, g, h, from, x, y) { let best = -1, far = NEAR; points.forEach((p, i) => { const d = Math.hypot(xOf(g, from + p[0]) - x, yOf(h, s.share(s.base + p[1])) - y); if (d < far) { far = d; best = i; } }); return best; }
/** Where a new point may go without leaving its place among the others, and inside the clip. */
export function roomAt(points, place, end) { const i = points.findLastIndex((p) => p[0] <= place); return [Math.max(0, i < 0 ? 0 : points[i][0] + (points[i][0] === place ? 0 : 1)), Math.min(end, i + 1 < points.length ? points[i + 1][0] - 1 : Infinity)]; }
/** Every target there is to choose: [[value, words], …]; "c:", "t:" and "m:" with its id. Of chosen clips at most 50. */
export const targetsOf = (sound, clips) => [...sound.clips.filter((c) => clips.has(c.id)).slice(0, 50).map((c) => [`c:${c.id}`, `Clip: ${c.name || sound.files.find((f) => f.id === c.file)?.name || sound.patterns.find((p) => p.id === c.pattern)?.name || "sound"}`]), ...sound.tracks.map((t) => [`t:${t.id}`, `${t.kind === "bus" ? "Bus" : "Track"}: ${t.name}`]), ["m:", "Master"]];
export const wordOf = (t) => t.master ? "m:" : t.track ? `t:${t.track}` : `c:${[t.clip].flat()[0]}`, targetOf = (w) => w === "m:" ? { master: true } : w[0] === "t" ? { track: w.slice(2) } : { clip: [w.slice(2)] };

// --- the page --------------------------------------------------------------------------------------------------------------------------------------
const INK = { bg: "", grid: "", big: "", line: "", fill: "", point: "", on: "", moves: "", text: "", rule: "", set: "" }; let coloured = false;
const crisp = (x, dpr) => Math.round(x * dpr) / dpr;

function create(host, hub) {
	if (!coloured) { coloured = true; window.Look.colours(INK, Object.fromEntries(Object.keys(INK).map((k) => [k, `--sl-${k}`]))); }
	const root = el("div", "sl-page"), bar = el("div", "sp-head"), body = el("div", "sl-body"), none = el("p", "sp-hint", "No lines yet. Add one for anything that should change over time."), lanes = el("div", "sl-lanes"), dpr = () => window.devicePixelRatio || 1;
	let shown = false, target = null, chosen = null, g = { w: 0, t0: 0, px: 0 }, fitted = true, made = new Map(), shape = "", drag = null, high = HEIGHT, frame = 0, stood = null, near = {};
	const rec = () => target && recordAt(hub.sound(), target), from = (r) => kindAt(target) === "clip" ? r.at : 0, endOf = (r) => kindAt(target) === "clip" ? r.length : Infinity, fps = () => hub.doc().comp.fps, timecode = () => hub.timecode?.() === true;
	const extent = () => hub.sound().clips.reduce((n, c) => Math.max(n, c.at + c.length), hub.doc().comp.length * RATE) * 1.02;

	const who = select("Whose lines", [], (v) => turnTo(targetOf(v))); who.classList.add("sl-who");
	const add = button("btn sp-small", "Add Line", "Let something change over time", () => {
		const r = rec(); if (!r) return; const groups = keysOf(r, kindAt(target)).map((l) => l.filter((k) => !r.lines[k.key])).filter((l) => l.length), t = target;
		window.Suite.menu(add, groups.flatMap((l, i) => [...i || l[0].of ? [{ head: l[0].of }] : [], ...l.map((k) => ({ text: fullName(k), value: k.key }))]), { filter: "Find a setting", label: "Add a line for" }).then((key) => { if (!key) return; hub.edit((d) => pointHere(hub, d, t, key), `automate ${keyIn(r, key).name}`); reveal(key); });
	});
	const snap = button("btn sp-small", "Snap", "Points snap to frames, keys, markers and clips, values to the setting (S). Hold Alt while dragging for once without", () => hub.setPref("snap", !hub.prefs.snap));
	const zoomBy = (f) => { g = zoomed(g, g.px * f, MARGIN + (g.w - 2 * MARGIN) / 2, extent()); fitted = false; draw(); };
	const zoom = el("div", "sp-acts"); zoom.append(iconButton("minus", "Zoom out (Ctrl+wheel)", () => zoomBy(1 / 1.5)), iconButton("plus", "Zoom in (Ctrl+wheel)", () => zoomBy(1.5)), button("btn sp-small", "Fit", "Show the clip, or the whole time", () => { fitted = true; fit(); draw(); }));
	bar.append(who, add, snap, zoom);
	const rule = el("div", "sl-row sl-rule"), ruleHead = el("div", "sl-when"), rulePlot = el("div", "sl-plot"), ruler = el("canvas"); ruler.title = "Click or drag to move the playhead"; ruler.setAttribute("aria-hidden", "true"); rulePlot.append(ruler, el("i", "sl-now")); rule.append(ruleHead, rulePlot); body.append(rule, lanes); root.append(bar, none, body); host.append(root);

	// ---- what is in sight
	function fit() { const r = rec(); if (!r || !g.w) return; const clip = kindAt(target) === "clip"; g.px = fitPx(g.w, clip ? r.length : extent()); g.t0 = clip ? r.at : 0; }
	const points = () => { const doc = hub.doc(), at = hub.sample(); if (near.doc !== doc || near.at !== at) near = { doc, at, list: hub.edits.snapPoints(doc, { frames: true, clips: true, hits: true, keys: true, markers: true, area: true, playhead: at }) }; return near.list; };
	/** A place of the timeline, snapped when snapping is on and Alt isn't held. */
	const placed = (x, list, free) => { const at = sOf(g, x), s = hub.prefs.snap && !free ? hub.edits.snap(hub.doc(), at, { points: list, within: Math.max(1, 8 / g.px) }) : null; return Math.round(s?.point ? s.at : at); };
	const scroll = (dx) => { const t0 = edge(g, g.t0 + dx / g.px, extent()); if (t0 === g.t0) return; g.t0 = t0; fitted = false; draw(); };
	function reveal(key) { chosen = null; refresh(); const l = made.get(key); if (!l) return; l.box.scrollIntoView({ block: "nearest" }); const r = rec(), at = r.lines[key]?.findIndex((p) => p[0] === Math.round(placeIn(hub, r, target))); chosen = at >= 0 ? { key, i: at } : null; draw(); }
	function turnTo(t, key) { drag?.stop(); target = t; chosen = null; fitted = true; refresh(); fit(); draw(); if (key) reveal(key); }

	// ---- one line: its head and its plot
	function lane(key) {
		const box = el("div", "sl-row"), head = el("div", "sl-head"), plot = el("div", "sl-plot"), c = el("canvas"), r0 = rec(), k = keyIn(r0, key), name = el("span", "sp-title", fullName(k)), says = el("span", "sl-says"), own = OWN[key], t = target; box.dataset.line = key; c.tabIndex = 0; name.title = fullName(k);
		c.setAttribute("aria-label", `Line of ${fullName(k)}. Ctrl+Left and Ctrl+Right choose a point, the arrows move it, Delete removes it`);
		const [, , least, most, , unit] = k.param, n = Array.isArray(k.param[6]) ? null : numberBox(hub, { label: fullName(k), tip: "What it is at the playhead. Changing it puts a point there", edit: (d, v) => pointHere(hub, d, t, key, own ? v - recordAt(hub.sound(), t)[key] : v), min: least, max: most, rest: settingOf(r0, key), suffix: unit && unit !== ": 1" ? ` ${unit}` : "", ...key === "volume" ? { step: .2, decimals: 1 } : key === "pan" ? { step: .5, decimals: 0 } : key === "pitch" ? { step: .05, decimals: 2 } : fineOf(k.param) });
		const more = iconButton("more", `What else moves ${k.name}`, () => moveMenu(hub, t, key, more, {}), "sp-moves"), x = iconButton("x", `Delete the line of ${fullName(k)}`, () => hub.edit((d) => hub.edits.setLine(d, t, key, null), "delete line"), "sp-tiny"), top = el("div", "sl-top"), low = el("div", "sl-top"); top.append(name, more, x); moreOn(head, (at) => moveMenu(hub, t, key, at, {})); says.classList.toggle("sl-value", !n); low.append(n ? n.el : says); if (n) low.append(says); head.append(top, low); plot.append(c, el("i", "sl-now")); box.append(head, plot);
		const under = (p, r) => pointUnder(r.lines[key], scaleOf(r, key), g, high, from(r), p.x, p.y);
		c.addEventListener("pointermove", (e) => { if (drag) return; const p = spot(c, e), r = rec(), i = under(p, r); c.style.cursor = i >= 0 ? "move" : "crosshair"; c.title = i >= 0 ? pointText(r, key, i) : "Click to add a point. Right-click a point for its shape"; });
		c.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); c.focus({ preventScroll: true }); hold(e, key, c, under(spot(c, e), rec())); } });
		c.addEventListener("dblclick", (e) => { const r = rec(), i = under(spot(c, e), r); if (i < 0 || fresh) return; nextShape(key, i); });
		c.addEventListener("contextmenu", (e) => {
			e.preventDefault(); e.stopPropagation(); if (drag) return; const r = rec(), i = under(spot(c, e), r), at = { x: e.clientX, y: e.clientY }; if (i < 0) { moveMenu(hub, t, key, at, {}); return; } chosen = { key, i }; draw(); const now = r.lines[key][i][2];
			window.Suite.menu(at, [{ head: pointText(r, key, i) }, ...SHAPES.map((s) => ({ text: WORDS[s], title: TOLD[s], on: s === now, run: () => shapeTo(key, i, s) })), "-", { text: "Delete Point", icon: "x", run: () => remove(key, i) }], { label: "This point" });
		});
		return { box, c, set(r) { const here = placeIn(hub, r, target), v = heardAt(r, key, here), s = scaleOf(r, key), count = r.lines[key].length; n?.set(v); says.textContent = n ? `${count} ${count === 1 ? "point" : "points"}` : s.text(v); } };
	}
	const spot = (c, e) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
	const pointText = (r, key, i) => { const p = r.lines[key][i], s = scaleOf(r, key); return `${s.text(s.base + p[1])}, ${whenText(from(r) + p[0], fps(), timecode())}`; };
	const shapeTo = (key, i, s) => { const was = hub.doc(); hub.edit((d) => hub.edits.movePoint(d, target, key, i, { shape: s }), "shape of a line"); if (hub.doc() !== was) hub.notice(TOLD[s]); };
	const nextShape = (key, i) => { const now = rec().lines[key][i][2]; shapeTo(key, i, SHAPES[(SHAPES.indexOf(now) + 1) % SHAPES.length]); };
	function remove(key, i) { chosen = null; hub.edit((d) => hub.edits.removePoint(d, target, key, i), "delete point"); draw(); }

	// ---- a point in the hand: one drag is one step to undo, Escape puts it back
	let fresh = false; // the last press made a point: the second half of a double click leaves it as it is
	function hold(e, key, c, i) {
		const r = rec(), t = target, line = r.lines[key], s = scaleOf(r, key), zero = from(r), p0 = spot(c, e), by = gesture(hub, i < 0 ? "add point" : "move point"), list = points(), had = i < 0 ? null : line[i], x0 = had ? xOf(g, zero + had[0]) : p0.x, y0 = had ? yOf(high, s.share(s.base + had[1])) : p0.y; let moved = false, last = e; if (!fresh || e.detail < 2) fresh = i < 0;
		const put = (m) => {
			last = m; const p = spot(c, m); let dx = p.x - p0.x, dy = p.y - p0.y; if (!moved && had && Math.hypot(dx, dy) < 3) return; moved = true; if (m.shiftKey && had) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
			const v = had && dy === 0 ? had[1] : rounded(s.round(s.value(shareOf(high, y0 + dy)), hub.prefs.snap && !m.altKey) - s.base, 6), want = had && dx === 0 ? had[0] : placed(x0 + dx, list, m.altKey) - zero; let index = i;
			if (had) by.apply((d) => hub.edits.movePoint(d, t, key, i, { at: clamp(want, 0, endOf(r)), value: v }));
			else { const [a, b] = room; by.apply((d) => { const made = hub.edits.addPoint(d, t, key, clamp(want, a, b), v, line[before]?.[2] ?? "line"); index = made.index ?? index; return made; }); }
			chosen = index >= 0 ? { key, i: index } : null; draw(); const now = rec()?.lines[key]?.[index]; tip(now ? pointText(rec(), key, index) : "", c, p);
		};
		const start = had ? null : clamp(placed(p0.x, list, e.altKey) - zero, 0, endOf(r)), before = had ? -1 : line.findLastIndex((p) => p[0] <= start), room = had ? null : roomAt(line, start, endOf(r));
		const key_ = (k) => { if (k.code === "Space") return; k.preventDefault(); k.stopImmediatePropagation(); if (k.key === "Escape") { by.cancel(); chosen = had ? { key, i } : null; stop(); } else if (k.key === "Alt" || k.key === "Shift") put({ clientX: last.clientX, clientY: last.clientY, altKey: k.altKey, shiftKey: k.shiftKey }); };
		const mv = (m) => { if (m.pointerId !== e.pointerId) return; if (m.buttons === 0) stop(); else put(m); }, up = (m) => { if (m.pointerId === e.pointerId) stop(); }, keyUp = (k) => { if (k.key === "Alt" || k.key === "Shift") key_(k); };
		const on = [["pointermove", mv], ["pointerup", up], ["pointercancel", up], ["blur", () => stop()], ["keydown", key_, true], ["keyup", keyUp, true]];
		const stop = () => { if (drag !== me) return; drag = null; for (const [n, f, cap] of on) window.removeEventListener(n, f, cap); if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId); tip(""); refresh(); };
		drag?.stop(); const me = drag = { stop }; c.setPointerCapture(e.pointerId); for (const [n, f, cap] of on) window.addEventListener(n, f, cap); chosen = had ? { key, i } : null; if (had) draw(); else put(e);
	}
	const word = el("div", "sl-tip"); word.hidden = true; root.append(word);
	function tip(text, c, p) { word.hidden = !text; if (!text) return; word.textContent = text; const a = root.getBoundingClientRect(), b = c.getBoundingClientRect(); word.style.left = `${clamp(b.left - a.left + p.x + 12, 0, Math.max(0, a.width - word.offsetWidth - 4))}px`; word.style.top = `${b.top - a.top + Math.max(0, p.y - 26)}px`; }

	// ---- the playhead and the view
	ruler.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return; e.preventDefault(); ruler.setPointerCapture(e.pointerId); const to = (m) => hub.store().setTime(Math.max(0, sOf(g, spot(ruler, m).x)) / RATE), up = () => { ruler.removeEventListener("pointermove", to); ruler.removeEventListener("pointerup", up); ruler.removeEventListener("pointercancel", up); }; to(e); ruler.addEventListener("pointermove", to); ruler.addEventListener("pointerup", up); ruler.addEventListener("pointercancel", up);
	});
	body.addEventListener("wheel", (e) => {
		const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, side = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX; if (!e.ctrlKey && !e.altKey && !e.shiftKey && !side) return; e.preventDefault(); // up and down go through the lines
		if (e.ctrlKey || e.altKey) { g = zoomed(g, g.px * Math.exp(-d * .002), Math.max(0, spot(ruler, e).x), extent()); fitted = false; draw(); } else scroll(e.shiftKey ? d || side : side);
	}, { passive: false });
	function now() { const x = xOf(g, hub.sample()); body.style.setProperty("--x", `${crisp(x, dpr())}px`); body.classList.toggle("sl-away", x < 0 || x > g.w); ruleHead.textContent = whenText(hub.sample(), fps(), timecode()); }

	// ---- drawing
	function size(c, h) { const k = dpr(), w = Math.max(1, Math.round(g.w * k)), t = Math.round(h * k); if (c.width !== w || c.height !== t) { c.width = w; c.height = t; } const x = c.getContext("2d"); x.setTransform(k, 0, 0, k, 0, 0); x.fillStyle = INK.bg; x.fillRect(0, 0, g.w, h); return x; }
	function paintLane(l, key, r, marks) {
		const x = size(l.c, high), s = scaleOf(r, key), zero = from(r), end = zero + endOf(r), k = dpr(), a = Math.max(0, xOf(g, zero)), b = Math.min(g.w, xOf(g, end)), at = (px, off = 0) => yOf(high, clamp(s.share(heardAt(r, key, sOf(g, px) - zero, s)) + off, 0, 1));
		for (const m of marks) { x.fillStyle = m.big ? INK.big : INK.grid; x.fillRect(crisp(m.x, k), 0, 1, high); } x.fillStyle = INK.set; for (let px = 0; px < g.w; px += 8) x.fillRect(px, crisp(yOf(high, s.share(settingOf(r, key))), k), 4, 1);
		x.save(); x.beginPath(); x.rect(a, 0, Math.max(0, b - a), high); x.clip(); const xs = []; for (let px = a; px < b; px += 2) xs.push(px); xs.push(b);
		const spread = moversOf(r, key).length ? spreadOf(r, key) : null;
		if (spread) { const off = (px, n) => OWN[key] ? yOf(high, s.share(clamp(heardAt(r, key, sOf(g, px) - zero, s) + n, s.least, s.most))) : at(px, n); x.fillStyle = INK.moves; x.beginPath(); xs.forEach((px) => x.lineTo(px, off(px, spread[1]))); xs.toReversed().forEach((px) => x.lineTo(px, off(px, spread[0]))); x.fill(); }
		x.beginPath(); xs.forEach((px) => x.lineTo(px, at(px))); x.strokeStyle = INK.line; x.lineWidth = 1.5; x.stroke(); x.lineTo(b, high); x.lineTo(a, high); x.fillStyle = INK.fill; x.fill(); x.restore();
		r.lines[key].forEach((p, i) => { const px = xOf(g, zero + p[0]); if (p[0] < 0 || zero + p[0] > end || px < -8 || px > g.w + 8) return; const y = yOf(high, s.share(s.base + p[1])), on = chosen?.key === key && chosen.i === i, q = on ? 5 : 3.5; x.fillStyle = on ? INK.on : INK.point; x.beginPath(); if (p[2] === "hold") x.rect(px - q, y - q, 2 * q, 2 * q); else if (p[2] === "smooth") x.arc(px, y, q, 0, 7); else { x.moveTo(px, y - q - 1); x.lineTo(px + q + 1, y); x.lineTo(px, y + q + 1); x.lineTo(px - q - 1, y); } x.fill(); });
		if (kindAt(target) === "clip") { x.fillStyle = INK.rule; for (const px of [xOf(g, zero), xOf(g, end)]) x.fillRect(crisp(px, k), 0, 1, high); }
	}
	function paint() {
		cancelAnimationFrame(frame); frame = 0; const r = rec(); if (!shown || !r || !g.w) return; const marks = ticksOf(g, fps(), timecode()), x = size(ruler, RULE); x.font = `11px ${getComputedStyle(root).fontFamily}`; x.textBaseline = "middle";
		for (const m of marks) { x.fillStyle = m.big ? INK.rule : INK.big; const px = crisp(m.x, dpr()); x.fillRect(px, m.big ? 12 : 19, 1, RULE); if (m.text) { x.fillStyle = INK.text; x.fillText(m.text, px + 4, 10); } }
		for (const [key, l] of made) { paintLane(l, key, r, marks); l.set(r); } now();
	}
	const draw = () => { if (shown) frame ||= requestAnimationFrame(paint); };
	/** The lines share the height there is, each between 84 and 260 px. */
	function grow() { if (drag || !made.size || !body.clientHeight) return; const n = Math.max(HEIGHT, Math.min(TALL, Math.floor((body.clientHeight - rule.offsetHeight - 3 - 3 * made.size) / made.size))); if (n === high) return; high = n; lanes.style.setProperty("--tall", `${n}px`); draw(); }
	function widen() { const { w } = sizeOf(ruler); if (!w || w === g.w) return; const was = g.w; g.w = w; if (fitted || !was) fit(); draw(); }
	// what they ask for is drawn before the picture is shown, once for both
	const watch = new ResizeObserver(() => { grow(); widen(); if (frame) paint(); }); watch.observe(body); watch.observe(rulePlot);
	window.Look.onTheme(() => draw(), false);

	// ---- what is shown
	function refresh() {
		if (!shown) return; const sound = hub.sound();
		if (!target || !recordAt(sound, target)) { const first = sound.clips.find((c) => hub.selection.has(c.id)), focus = hub.view?.state?.focus; target = first ? { clip: [first.id] } : sound.tracks.some((t) => t.id === focus) ? { track: focus } : sound.tracks.length ? { track: sound.tracks[0].id } : { master: true }; chosen = null; drag?.stop(); fitted = true; fit(); }
		const all = targetsOf(sound, new Set([...hub.selection, ...target.clip ?? []])), r = rec(), keys = keysOf(r, kindAt(target)).flat().map((k) => k.key).filter((k) => r.lines[k]), words = JSON.stringify([target, keys.map((k) => [k, fullName(keyIn(r, k)), settingOf(r, k)])]); fill(who, all); who.value = wordOf(target); press(snap, hub.prefs.snap);
		if (words !== shape && !(drag && keys.join() === [...made.keys()].join())) { shape = words; const focused = document.activeElement?.closest?.("[data-line]")?.dataset.line, inField = document.activeElement?.tagName === "INPUT"; made = new Map(keys.map((k) => [k, lane(k)])); lanes.replaceChildren(...[...made.values()].map((l) => l.box)); if (focused && !inField) made.get(focused)?.c.focus({ preventScroll: true }); }
		if (chosen && !r.lines[chosen.key]?.[chosen.i]) chosen = null; none.hidden = keys.length > 0; rule.hidden = keys.length === 0; grow(); draw();
	}
	hub.on("doc", () => { if (fitted && !drag) fit(); refresh(); }); hub.on("selection", refresh); hub.on("view", refresh); hub.on("tab", () => { target = null; stood = null; refresh(); });
	hub.on("time", () => { if (!shown || !rec() || !g.w) return; const s = hub.sample(), moved = s !== stood; stood = s; if (moved && !drag && !fitted) { const t0 = follow(g, s, extent()); if (t0 !== g.t0) { g.t0 = t0; draw(); return; } } now(); const r = rec(); for (const l of made.values()) l.set(r); });

	// ---- keys
	function key(e) {
		if (drag) return true; const at = document.activeElement?.closest?.(".sl-plot canvas")?.closest("[data-line]")?.dataset.line; if (e.target.closest?.("input,select,.num")) return false;
		if (e.code === "KeyS" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) { hub.setPref("snap", !hub.prefs.snap); return true; }
		const r = rec(), side = { ArrowLeft: -1, ArrowRight: 1 }[e.key], up = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (!r) return false;
		if (e.ctrlKey && side && at) { const n = r.lines[at].length, i = chosen?.key === at ? clamp(chosen.i + side, 0, n - 1) : side > 0 ? 0 : n - 1; chosen = { key: at, i }; draw(); return true; }
		if (!chosen || at !== chosen.key) return false; const { key: k, i } = chosen, p = r.lines[k][i], s = scaleOf(r, k);
		if (e.key === "Delete" || e.key === "Backspace") { remove(k, i); return true; } if (e.key === "Enter") { nextShape(k, i); return true; }
		if (side) { const f = (from(r) + p[0]) * fps() / RATE, whole = side > 0 ? Math.floor(f + 1e-3) + 1 : Math.ceil(f - 1e-3) - 1, to = Math.round((whole + side * (e.shiftKey ? 9 : 0)) * RATE / fps()) - from(r); hub.edit((d) => hub.edits.movePoint(d, target, k, i, { at: clamp(to, 0, endOf(r)) }), "move point"); return true; }
		if (up) { const { param } = keyIn(r, k), v = Array.isArray(param[6]) ? clamp(p[1] + up, s.least, s.most) : s.round(s.value(clamp(s.share(s.base + p[1]) + up * (e.shiftKey ? .1 : .01), 0, 1)), false); hub.edit((d) => hub.edits.movePoint(d, target, k, i, { value: rounded(v - s.base, 6) }), "move point"); return true; }
		return false;
	}
	return { show(yes) { if (yes === shown) return; shown = yes; if (!yes) { drag?.stop(); cancelAnimationFrame(frame); frame = 0; return; } refresh(); draw(); }, key,
		/** Delete from the window's menu: the point that is chosen. */
		command(id) { if (id !== "deleteKeys" || drag || !chosen) return false; remove(chosen.key, chosen.i); return true; }, can: (id) => id === "deleteKeys" && !drag && Boolean(chosen),
		open(what) { if (!what) return; const { key, ...t } = what; turnTo(t.clip ? { clip: [t.clip].flat().slice(0, 1) } : t, key); } };
}
export const PAGE = { id: "lines", text: "Lines", tip: "Everything that changes over time: loudness, pan, pitch, effects", create };
/** For the menu of chosen clips. */
export const clipLines = (hub, ids) => ids.length ? [{ text: "Lines…", title: "Draw how its volume, pan, pitch and effects change", icon: "trend", run: () => hub.design("lines", { clip: ids[0] }) }] : [];
