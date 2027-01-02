// How the graphs look: the lanes of the Easing graph ("transition" in the code; one per part) and the curves of the Value and Speed graphs, every key of every chosen part.
// Nothing here is imported from the bundle, because the bundle imports graph.js, which imports this: what it needs of the app's own code comes in through `core`.
const { Look } = window;

export const RULER = 20, KEY_R = 3.5, HANDLE_R = 3.5, STRIP = 14;
/** Colours for parts: eight, told apart also with a colour-blind eye (docs/look.md). With more parts they come round again, with another shape of key: 32 pairs. */
export const PART_VARS = ["--gr-part-1", "--gr-part-2", "--gr-part-3", "--gr-part-4", "--gr-part-5", "--gr-part-6", "--gr-part-7", "--gr-part-8"];
const PARTS = Look.colours({}, { p0: "--gr-part-1", p1: "--gr-part-2", p2: "--gr-part-3", p3: "--gr-part-4", p4: "--gr-part-5", p5: "--gr-part-6", p6: "--gr-part-7", p7: "--gr-part-8" });
export const partColour = (part) => PARTS["p" + part.colour];
const AXES = Look.colours({}, {
	pitch: "--cv-red", out: "--cv-red", x: "--cv-red", yaw: "--cv-green", up: "--cv-green", y: "--cv-green", roll: "--cv-blue", forward: "--cv-blue", z: "--cv-blue",
	Side: "--cv-red", Lift: "--cv-green", Forward: "--cv-blue", Air: "--cv-air", other: "--cv-other"
});
// X red, Y green, Z blue, whatever the number is called (a limb's Forward is Z, its Out is X). Air is a second Y and keeps a colour of its own.
const AXIS_VARS = { pitch: "--cv-red", out: "--cv-red", x: "--cv-red", yaw: "--cv-green", up: "--cv-green", y: "--cv-green", roll: "--cv-blue", forward: "--cv-blue", z: "--cv-blue", Side: "--cv-red", Lift: "--cv-green", Forward: "--cv-blue", Air: "--cv-air" };
/** As in After Effects: the first axis red, the second green, the third blue (one part shown). */
export const axisColour = (id) => AXES[id.split(".").pop()] ?? AXES.other;
export const axisVar = (id) => AXIS_VARS[id.split(".").pop()] ?? "--cv-other";
/** The line of an axis when the colour already says the part: whole, dashes, dots; the second property of the part long dashes, and so on. */
export const DASHES = [[], [7, 4], [2, 4], [16, 5], [16, 4, 3, 4], [9, 3, 2, 3, 2, 3], [4, 8], [1, 7], [12, 3, 5, 3]];
const C = Look.colours({}, {
	bg: "--tl-bg", outside: "--tl-outside", grid: "--gr-grid", zero: "--gr-axis", label: "--tl-label", ruler: "--tl-ruler", key: "--gr-key", keyEdge: "--gr-key-edge", handleLine: "--gr-line",
	pick: "--gr-pick", ink: "--ink", cti: "--tl-cti", boxFill: "--box-fill", boxLine: "--box-line"
});

/** The outline of a key's mark, added to the path: a square, a diamond, a round one, a triangle. */
function mark(ctx, x, y, shape, r) {
	if (shape === 0) ctx.rect(x - r, y - r, r * 2, r * 2);
	else if (shape === 1) { const d = r * 1.35; ctx.moveTo(x, y - d); ctx.lineTo(x + d, y); ctx.lineTo(x, y + d); ctx.lineTo(x - d, y); ctx.closePath(); }
	else if (shape === 2) { const d = r * 1.13; ctx.moveTo(x + d, y); ctx.arc(x, y, d, 0, Math.PI * 2); }
	else { const d = r * 1.25; ctx.moveTo(x, y - d); ctx.lineTo(x + d, y + d * .8); ctx.lineTo(x - d, y + d * .8); ctx.closePath(); }
}

export function drawing(core) {
	const { timeX, xTime, drawRulerTicks, drawCti, STEPS, segmentBezier, velocity, sideEase, handlePoints } = core;
	const valueY = (g, v) => g.bottom - (v - g.v0) * g.pxPerUnit, yValue = (g, y) => g.v0 + (g.bottom - y) / g.pxPerUnit;

	/** Where key i is drawn: one point in the Value graph; its speed on the way in and out in the Speed graph (they may differ). */
	function keyPoints(track, i, mode) {
		const k = track[i];
		if (!k) return [];
		if (mode === "value") return [[k.t, k.v]];
		const a = sideEase(track, i, "in").speed, b = sideEase(track, i, "out").speed, pts = [];
		if (track[i - 1]) pts.push([k.t, a]);
		if (track[i + 1] && (!track[i - 1] || Math.abs(a - b) > 1e-9)) pts.push([k.t, b]);
		if (!pts.length) pts.push([k.t, 0]);
		return pts;
	}
	/** The handles of key i; none on a side that is held, where they would shape nothing. Speed graph: level, at the side's speed, as long as its influence. */
	function handlesOf(track, i, mode) {
		const k = track[i], out = {};
		if (!k) return out;
		if (mode === "value") { const h = handlePoints(track, i); if (h.inP && track[i - 1]?.outInterp !== "hold") out.in = h.inP; if (h.outP) out.out = h.outP; return out; }
		const prev = track[i - 1], next = track[i + 1], share = (e) => Math.min(100, Math.max(.1, e.influence)) / 100;
		if (prev && k.inInterp === "bezier" && prev.outInterp !== "hold") { const e = sideEase(track, i, "in"); out.in = [k.t - share(e) * (k.t - prev.t), e.speed]; }
		if (next && k.outInterp === "bezier") { const e = sideEase(track, i, "out"); out.out = [k.t + share(e) * (next.t - k.t), e.speed]; }
		return out;
	}
	const plain = (a, b) => a.outInterp === "linear" && b.inInterp === "linear";
	/** The speeds along a move, worked out once: keys are never changed in place. */
	const speeds = new WeakMap(), POINTS = 32;
	function speedLine(a, b) {
		const had = speeds.get(a);
		if (had?.b === b) return had.pts;
		const pair = [a, b], dt = b.t - a.t, pts = [];
		if (a.outInterp === "hold" || dt <= 1e-9) pts.push([a.t, 0], [b.t, 0]);
		else if (plain(a, b)) { const v = (b.v - a.v) / dt; pts.push([a.t, v], [b.t, v]); }
		else for (let j = 0; j <= POINTS; j++) { const u = j / POINTS, t = a.t + dt * Math.min(1 - 1e-6, Math.max(1e-6, u * u * (3 - 2 * u))); pts.push([t, velocity(pair, t)]); }
		speeds.set(a, { b, pts });
		return pts;
	}
	/** The lowest and highest value of one track's keys, and how far its curve swings out between them: [keys' lowest, highest, the curve's lowest, highest]. */
	const reaches = new WeakMap();
	function reachOf(track) {
		const had = reaches.get(track); if (had) return had;
		let a = Infinity, b = -Infinity, lo, hi; for (const k of track) { if (k.v < a) a = k.v; if (k.v > b) b = k.v; } lo = a; hi = b;
		for (let i = 0; i + 1 < track.length; i++) {
			const k = track[i], n = track[i + 1]; if (k.outInterp === "hold" || plain(k, n)) continue;
			const z = segmentBezier(k, n), [p0, p1, p2, p3] = [k.v, z.p1[1], z.p2[1], n.v]; if (Math.min(p1, p2) >= lo && Math.max(p1, p2) <= hi) continue;
			// where the curve turns round: its slope is 0 there
			const A = p3 - 3 * p2 + 3 * p1 - p0, H = p2 - 2 * p1 + p0, C1 = p1 - p0, root = Math.sqrt(Math.max(0, H * H - A * C1)), at = Math.abs(A) < 1e-12 ? [-C1 / (2 * H)] : [(-H + root) / A, (-H - root) / A];
			for (const u of at) if (u > 0 && u < 1) { const w = 1 - u, v = w * w * w * p0 + 3 * w * w * u * p1 + 3 * w * u * u * p2 + u * u * u * p3; if (v < lo) lo = v; if (v > hi) hi = v; }
		}
		const out = [a, b, lo, hi]; reaches.set(track, out); return out;
	}
	/** What has to stay in view when something is edited: every key, and its curve, but no more of a wild swing than the keys' own height again. null: nothing is shown. */
	function spread(curves, mode) {
		if (mode !== "value") { const r = rangeOf(curves, mode), m = (r.v1 - r.v0) * .08 / 1.16; return curves.length ? [r.v0 + m, r.v1 - m] : null; }
		let lo = Infinity, hi = -Infinity;
		for (const { track, still } of curves) {
			if (!track) { lo = Math.min(lo, still); hi = Math.max(hi, still); continue; }
			const [a, b, l, h] = reachOf(track), most = b - a > 1e-6 ? b - a : Infinity; lo = Math.min(lo, Math.max(l, a - most)); hi = Math.max(hi, Math.min(h, b + most));
		}
		return lo <= hi ? [lo, hi] : null;
	}
	/** The lowest and highest place of a curve, its handles too, so the whole of it fits. Where nothing changes there is room round the lines (`room`: what is much for such a number), so none lies on an edge. */
	function rangeOf(curves, mode, room = () => 1) {
		let lo = Infinity, hi = -Infinity, moves = false;
		const add = (v) => { if (!Number.isFinite(v)) return; if (v < lo) lo = v; if (v > hi) hi = v; };
		for (const { track, still } of curves) {
			if (!track) { add(mode === "value" ? still : 0); continue; }
			track.forEach((k, i) => {
				if (mode === "value") { add(k.v); moves ||= Math.abs(k.v - track[0].v) > 1e-6; }
				const h = handlesOf(track, i, mode); if (h.in) add(h.in[1]); if (h.out) add(h.out[1]);
				const n = track[i + 1]; if (mode !== "value" && n) for (const p of speedLine(k, n)) add(p[1]);
			});
			if (mode !== "value") add(0);
		}
		if (!(lo <= hi)) [lo, hi] = [-1, 1];
		if (hi - lo < 1e-6) { const r = Math.max(...curves.map((c) => room(c.id)), mode === "value" ? Math.abs(lo) / 2 : 0, 1); return { v0: lo - r, v1: hi + r }; }
		const m = (hi - lo) * (mode === "value" && !moves ? .5 : .08);
		return { v0: lo - m, v1: hi + m };
	}
	/** One curve's line through the part of time that is in view. */
	function trace(ctx, g, track, mode) {
		const t0 = xTime(g, -3), t1 = xTime(g, g.width + 3), first = track[0], last = track[track.length - 1], y = (v) => valueY(g, v);
		if (mode === "value") {
			ctx.moveTo(-3, y(first.v)); let on = first.t > t0;
			if (on) ctx.lineTo(timeX(g, first.t), y(first.v));
			for (let i = 0; i + 1 < track.length; i++) {
				const a = track[i], b = track[i + 1];
				if (b.t < t0) continue;
				if (a.t > t1) return;
				const xa = timeX(g, a.t), xb = timeX(g, b.t);
				if (!on) { ctx.moveTo(xa, y(a.v)); on = true; }
				if (a.outInterp === "hold") { ctx.lineTo(xb, y(a.v)); ctx.lineTo(xb, y(b.v)); }
				else if (plain(a, b)) ctx.lineTo(xb, y(b.v));
				else { const z = segmentBezier(a, b); ctx.bezierCurveTo(timeX(g, z.p1[0]), y(z.p1[1]), timeX(g, z.p2[0]), y(z.p2[1]), xb, y(b.v)); }
			}
			if (last.t < t1) { if (!on) ctx.moveTo(-3, y(last.v)); ctx.lineTo(g.width + 3, y(last.v)); }
			return;
		}
		let on = first.t > t0;
		ctx.moveTo(-3, y(0)); if (on) ctx.lineTo(timeX(g, first.t), y(0));
		for (let i = 0; i + 1 < track.length; i++) {
			const a = track[i], b = track[i + 1];
			if (b.t < t0) continue;
			if (a.t > t1) return;
			for (const [t, v] of speedLine(a, b)) { if (on) ctx.lineTo(timeX(g, t), y(v)); else { ctx.moveTo(timeX(g, t), y(v)); on = true; } }
		}
		if (last.t < t1) { if (on) ctx.lineTo(timeX(g, last.t), y(0)); else ctx.moveTo(-3, y(0)); ctx.lineTo(g.width + 3, y(0)); }
	}
	/** A round step near `px` pixels apart. */
	function niceStep(pxPerUnit, px) {
		const raw = px / pxPerUnit, p = 10 ** Math.floor(Math.log10(raw));
		for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p;
		return 10 * p;
	}
	/** Upright lines on whole frames, as close as the zoom has room for (the same steps as the ruler). */
	function frameLines(ctx, g, fps, length, top) {
		const per = g.pxPerSec / fps; let major = STEPS.find((n) => n * per >= 64) ?? STEPS[STEPS.length - 1];
		while (major * per < 64 && Number.isFinite(major) && per > 0) major *= 2;
		const step = [major / 5, major / 2, major].find((n) => Number.isInteger(n) && n * per >= 7) ?? major, end = Math.min(Math.round(length * fps), Math.ceil(xTime(g, g.width) * fps));
		ctx.fillStyle = C.grid;
		for (let f = Math.max(0, Math.floor(xTime(g, 0) * fps / step) * step); f <= end; f += step) { ctx.globalAlpha = f % major === 0 ? 1 : .5; ctx.fillRect(Math.round(timeX(g, f / fps)), top, 1, g.height - top); }
		ctx.globalAlpha = 1;
	}
	function ground(ctx, g, s) {
		ctx.clearRect(0, 0, g.width, g.height); ctx.fillStyle = C.bg; ctx.fillRect(0, 0, g.width, g.height); ctx.textBaseline = "middle"; ctx.setLineDash([]);
		const { fps, length } = s.doc.comp, x0 = timeX(g, 0), x1 = timeX(g, length);
		frameLines(ctx, g, fps, length, RULER);
		ctx.fillStyle = C.outside; if (x0 > 0) ctx.fillRect(0, RULER, x0, g.height); if (x1 < g.width) ctx.fillRect(x1, RULER, g.width - x1, g.height);
	}
	function ruler(ctx, g, s) {
		const { fps, length } = s.doc.comp, x0 = timeX(g, 0), x1 = timeX(g, length);
		ctx.fillStyle = C.ruler; ctx.fillRect(0, 0, g.width, RULER); drawRulerTicks(ctx, g, fps, length, s.timecode);
		ctx.fillStyle = C.outside; if (x1 < g.width) ctx.fillRect(x1, 0, g.width - x1, RULER); if (x0 > 0) ctx.fillRect(0, 0, x0, RULER);
	}
	/** Marks of keys that aren't selected: hollow, in one colour, all in one go. `places`: x, y, x, y … */
	function marks(ctx, places, shape, colour) {
		if (!places.length) return;
		ctx.beginPath(); for (let i = 0; i < places.length; i += 2) mark(ctx, places[i], places[i + 1], shape, KEY_R);
		ctx.fillStyle = C.bg; ctx.fill(); ctx.strokeStyle = colour; ctx.lineWidth = 1.5; ctx.stroke();
	}
	/** Selected ones: bigger, full, with an edge, so they stand out from every colour. */
	function marksOn(ctx, places, shape) {
		if (!places.length) return;
		ctx.beginPath(); for (let i = 0; i < places.length; i += 2) mark(ctx, places[i], places[i + 1], shape, KEY_R + 1);
		ctx.strokeStyle = C.keyEdge; ctx.lineWidth = 3; ctx.stroke(); ctx.fillStyle = C.key; ctx.fill();
	}

	/** Lines of a few curves: each by itself, with the line of its axis. */
	function lines(ctx, g, list, mode) {
		for (const c of list) {
			ctx.strokeStyle = c.colour; ctx.globalAlpha = c.track ? 1 : .6; ctx.lineWidth = c.lead ? 2.5 : 1.5; ctx.setLineDash(c.dash ?? []); ctx.beginPath();
			if (c.track) trace(ctx, g, c.track, mode); else { const y = valueY(g, mode === "value" ? c.still : 0); ctx.moveTo(0, y); ctx.lineTo(g.width, y); }
			ctx.stroke();
		}
		ctx.setLineDash([]); ctx.globalAlpha = 1;
	}
	/** In a crowd the other parts' curves of one colour and shape go together: whole lines instead of dashes, which would only lie over each other, and full marks. One stroke and one fill for all of them. */
	function crowdOf(list) {
		const by = new Map(); for (const c of list) { const k = c.colour + c.shape, had = by.get(k); if (had) had.push(c); else by.set(k, [c]); }
		return [...by.values()];
	}
	/** The places of a curve's keys: selected ones go to `on`, as [x, y, shape], and their handles are drawn at the end; the others to `off`, as x, y, x, y … */
	function keysOf(ctx, g, s, c, off, on) {
		const tr = c.track, { mode } = s; let lx = NaN, ly = NaN;
		tr.forEach((k, i) => {
			const kx = timeX(g, k.t), sel = s.isOn(c.id, k.t); if (!sel && (kx < -8 || kx > g.width + 8)) return;
			const pts = keyPoints(tr, i, mode); if (sel) on.handles.push([tr, i, pts]);
			for (const p of pts) {
				const x = Math.round(timeX(g, p[0])) + .5, y = Math.round(valueY(g, p[1])) + .5;
				if (sel) on.places.push([x, y, c.shape]); else if (x !== lx || y !== ly) { off.push(x, y); lx = x; ly = y; }
			}
		});
	}
	/** These curves with their keys. */
	function someCurves(ctx, g, s, list) {
		const on = { places: [], handles: [] }, front = s.crowded ? list.filter((c) => c.lead) : list, crowd = s.crowded ? crowdOf(list.filter((c) => !c.lead && c.track)) : [];
		ctx.lineWidth = 1.5;
		for (const l of crowd) { ctx.strokeStyle = l[0].colour; ctx.beginPath(); for (const c of l) trace(ctx, g, c.track, s.mode); ctx.stroke(); }
		lines(ctx, g, front, s.mode);
		// the marks over all the lines, so no curve hides another part's keys
		for (const l of crowd) {
			const places = []; for (const c of l) keysOf(ctx, g, s, c, places, on);
			ctx.fillStyle = l[0].colour; ctx.beginPath(); for (let i = 0; i < places.length; i += 2) mark(ctx, places[i], places[i + 1], l[0].shape, 3); ctx.fill();
		}
		for (const c of front) if (c.track) { const off = []; keysOf(ctx, g, s, c, off, on); marks(ctx, off, c.shape, c.colour); }
		// all lines of handles at once, then all their ends: with thousands of keys selected, painting each by itself is what takes the time
		const ends = []; ctx.beginPath();
		for (const [tr, i, pts] of on.handles) {
			const h = handlesOf(tr, i, s.mode);
			for (const side of ["in", "out"]) {
				const p = h[side], at = s.mode === "value" || side === "in" ? pts[0] : pts[pts.length - 1]; if (!p || !at) continue;
				const x = timeX(g, p[0]), y = valueY(g, p[1]); ctx.moveTo(timeX(g, at[0]), valueY(g, at[1])); ctx.lineTo(x, y); ends.push(x, y);
			}
		}
		ctx.strokeStyle = C.handleLine; ctx.lineWidth = 1; ctx.stroke(); ctx.beginPath();
		for (let i = 0; i < ends.length; i += 2) { ctx.moveTo(ends[i] + HANDLE_R, ends[i + 1]); ctx.arc(ends[i], ends[i + 1], HANDLE_R, 0, Math.PI * 2); }
		ctx.fillStyle = C.key; ctx.fill();
		for (const shape of [0, 1, 2, 3]) marksOn(ctx, on.places.filter((p) => p[2] === shape).flatMap((p) => [p[0], p[1]]), shape);
	}
	/** Curves of several parts with less than this many pixels of height each lie over each other: then only the part taken hold of last, thicker and over the others' lines, keeps its dashes and hollow marks. */
	const ROOM = 12;
	/**
	 * The Value or Speed graph. s: { doc, mode, curves: [{ id, track, still, colour, dash, shape, lead, several }], isOn(id, t), timecode, unit: what stands after the numbers }. Returns { curves: how many it drew, crowded }.
	 * quick, while keys are dragged: { ctx: of the picture of what stays, moved: Set of the curves that don't, fresh: that picture must be made anew }.
	 */
	function drawCurves(ctx, g, s, quick = null) {
		const { mode } = s, step = niceStep(g.pxPerUnit, 36), levels = []; let n = 0;
		for (let v = Math.ceil(yValue(g, g.height) / step) * step, i = 0; s.curves.length && v <= yValue(g, RULER) && i < 400; v += step, i++) levels.push([v, Math.round(valueY(g, v))]);
		s = { ...s, crowded: s.curves.some((c) => c.several) && (g.height - RULER) / s.curves.length < ROOM };
		const plotOnly = (ctx) => { ctx.save(); ctx.beginPath(); ctx.rect(0, RULER, g.width, g.height - RULER); ctx.clip(); ctx.lineJoin = "round"; };
		const under = (ctx, list) => { ground(ctx, g, s); plotOnly(ctx); for (const [v, y] of levels) { ctx.fillStyle = Math.abs(v) < step / 1e3 ? C.zero : C.grid; ctx.fillRect(0, y, g.width, 1); } someCurves(ctx, g, s, list); ctx.restore(); n += list.length; };
		if (!quick) under(ctx, s.curves);
		else {
			const now = ctx.getTransform(); if (quick.fresh) { quick.ctx.setTransform(now); under(quick.ctx, s.curves.filter((c) => !quick.moved.has(c))); }
			ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, quick.ctx.canvas.width, quick.ctx.canvas.height); ctx.drawImage(quick.ctx.canvas, 0, 0); ctx.setTransform(now);
			plotOnly(ctx); someCurves(ctx, g, s, [...quick.moved]); ctx.restore(); n += quick.moved.size;
		}
		// the numbers last, each on a little ground of its own, so no curve crosses them out
		plotOnly(ctx); ctx.font = `10px ${Look.font}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
		for (const [v, at] of levels) { const text = Number(v.toPrecision(6)).toString() + (s.unit ?? "") + (mode === "speed" ? "/s" : ""), y = at - 6 < RULER + 7 ? at + 7 : at - 6, w = ctx.measureText(text).width; ctx.fillStyle = C.bg; ctx.fillRect(1, y - 6, w + 4, 12); ctx.fillStyle = C.label; ctx.fillText(text, 3, y + .5); }
		ctx.restore();
		ruler(ctx, g, s);
		return { curves: n, crowded: s.crowded };
	}

	/** Where a handle of a move is: [time, percent]. */
	const moveHandle = (m, side) => { const [x1, y1, x2, y2] = m.shape.curve; return side === "out" ? [m.ta + x1 * (m.tb - m.ta), y1 * 100] : [m.ta + x2 * (m.tb - m.ta), y2 * 100]; };
	/** A move's line, from 0 % at its first key to 100 % at the next. */
	function traceMove(ctx, g, r, m) {
		const xa = timeX(g, m.ta), xb = timeX(g, m.tb), y0 = r.y(0), y1 = r.y(100);
		ctx.moveTo(xa, y0);
		if (m.shape.kind === "hold") { ctx.lineTo(xb, y0); ctx.lineTo(xb, y1); return; }
		if (m.shape.kind === "linear") { ctx.lineTo(xb, y1); return; }
		const a = moveHandle(m, "out"), b = moveHandle(m, "in"); ctx.bezierCurveTo(timeX(g, a[0]), r.y(a[1]), timeX(g, b[0]), r.y(b[1]), xb, y1);
	}
	/** Where the dots of the move being shaped are in a lane; one that lies outside stands at the edge, so it can always be taken hold of. */
	function dotsOf(g, r, m) {
		if (m.shape.kind === "hold" || m.shape.still) return null;
		const at = (side) => { const p = moveHandle(m, side); return [timeX(g, p[0]), Math.min(g.height - 6, Math.max(RULER + 6, r.y(p[1])))]; };
		return { out: at("out"), in: at("in") };
	}
	/** The Easing graph: a lane for each part. s: { doc, lanes: [{ part, moves, times, r: its place }], picks: Set of moves, main: Set of moves, onAt(lane, time): "yes" | "part" | "no", timecode } */
	function drawLanes(ctx, g, s) {
		ground(ctx, g, s);
		ctx.save(); ctx.beginPath(); ctx.rect(0, RULER, g.width, g.height - RULER); ctx.clip();
		const t0 = xTime(g, -8), t1 = xTime(g, g.width + 8), alone = s.lanes.length === 1, seen = s.lanes.filter((l) => l.r.bottom > RULER && l.r.top < g.height);
		for (const l of seen) {
			const { r } = l, colour = partColour(l.part);
			const lines = alone && r.y(0) - r.y(100) > 90 ? [0, 25, 50, 75, 100] : [0, 100];
			for (const p of lines) { ctx.fillStyle = p % 100 ? C.grid : C.zero; ctx.fillRect(0, Math.round(r.y(p)), g.width, 1); }
			for (const m of l.moves) if (s.picks.has(m)) { ctx.fillStyle = C.pick; ctx.fillRect(timeX(g, m.ta), r.top, timeX(g, m.tb) - timeX(g, m.ta), r.bottom - r.top); }
			ctx.fillStyle = C.zero; ctx.fillRect(0, r.bottom - 1, g.width, 1);
			ctx.globalAlpha = .4; ctx.fillStyle = colour; let lx = NaN;
			for (const k of l.times) { if (k.t < t0 || k.t > t1) continue; const x = Math.round(timeX(g, k.t)); if (x === lx) continue; lx = x; ctx.fillRect(x, r.top + 1, 1, r.bottom - r.top - 2); }
			ctx.globalAlpha = 1; ctx.strokeStyle = colour; ctx.lineJoin = "round";
			for (const still of [true, false]) {
				ctx.beginPath(); for (const m of l.moves) if (m.tb >= t0 && m.ta <= t1 && m.shape.still === still && !s.picks.has(m)) traceMove(ctx, g, r, m);
				ctx.globalAlpha = still ? .45 : .8; ctx.lineWidth = 1.5; ctx.stroke();
			}
			ctx.globalAlpha = 1;
		}
		// what is being shaped comes over everything else, its dots over that
		for (const l of seen) {
			ctx.strokeStyle = partColour(l.part);
			for (const m of l.picked) { ctx.globalAlpha = 1; ctx.lineWidth = 3; ctx.beginPath(); traceMove(ctx, g, l.r, m); ctx.stroke(); }
			ctx.globalAlpha = 1;
		}
		for (const l of seen) {
			const off = [], on = [], some = [], y = Math.round(l.r.bottom - STRIP / 2) - .5; let lx = NaN;
			for (const k of l.times) {
				if (k.t < t0 || k.t > t1) continue;
				const x = Math.round(timeX(g, k.t)) + .5, how = s.onAt(l, k); if (how === "no" && x === lx) continue; lx = x;
				(how === "yes" ? on : how === "part" ? some : off).push(x, y);
			}
			marks(ctx, off, l.part.shape, partColour(l.part)); marks(ctx, some, l.part.shape, C.key); marksOn(ctx, on, l.part.shape);
		}
		for (const l of seen) for (const m of l.main) {
			const d = dotsOf(g, l.r, m), xa = timeX(g, m.ta), xb = timeX(g, m.tb), y0 = l.r.y(0), y1 = l.r.y(100);
			if (d) for (const side of ["out", "in"]) {
				ctx.strokeStyle = C.handleLine; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(side === "out" ? xa : xb, side === "out" ? y0 : y1); ctx.lineTo(...d[side]); ctx.stroke();
				ctx.beginPath(); ctx.arc(...d[side], 5, 0, Math.PI * 2); ctx.strokeStyle = C.keyEdge; ctx.lineWidth = 3; ctx.stroke(); ctx.fillStyle = C.key; ctx.fill();
			}
			marksOn(ctx, [xa, y0, xb, y1], 0);
		}
		// the words last, so neither a handle nor a curve crosses them out
		const words = (text, x, y, w) => { const left = ctx.textAlign === "right" ? x - w : x; ctx.fillStyle = C.bg; ctx.fillRect(left - 2, y - 6, w + 4, 12); };
		for (const l of seen) {
			ctx.font = `600 11px ${Look.font}`; ctx.textAlign = "left"; // the part's name in ink, the colour beside it says which line is its
			// a lane half scrolled away keeps its name; the name makes room for a handle or key of the move being shaped that lies where it would be
			const ly = Math.min(Math.max(l.r.top + (l.r.band ? l.r.band / 2 : 8) + 1, RULER + 9), l.r.bottom - 8), w = Math.min(ctx.measureText(l.part.label).width, Math.max(40, g.width - 40)); let lx = 4;
			const dots = l.main.flatMap((m) => { const d = dotsOf(g, l.r, m); return [...d ? [d.out, d.in] : [], [timeX(g, m.ta), l.r.y(0)], [timeX(g, m.tb), l.r.y(100)]]; }).filter((d) => Math.abs(d[1] - ly) < 13).sort((a, b) => a[0] - b[0]);
			for (const d of dots) if (d[0] > lx - 7 && d[0] < lx + w + 27) lx = d[0] + 8;
			ctx.fillStyle = C.bg; ctx.fillRect(lx, ly - 7, w + 20, 14);
			ctx.beginPath(); mark(ctx, lx + 7, ly, l.part.shape, KEY_R + .5); ctx.fillStyle = partColour(l.part); ctx.fill();
			ctx.fillStyle = C.ink; ctx.fillText(l.part.label, lx + 16, ly + .5, w);
			ctx.fillStyle = partColour(l.part); ctx.fillRect(0, l.r.top, 3, l.r.bottom - l.r.top - 1);
			if (alone || l.r.y(0) - l.r.y(100) > 44) {
				ctx.font = `10px ${Look.font}`; ctx.textAlign = "right";
				for (const p of [0, 100]) { const y = l.r.y(p) + (p ? 7 : -6), text = p + "%"; words(text, g.width - 6, y, ctx.measureText(text).width); ctx.fillStyle = C.label; ctx.fillText(text, g.width - 6, y); }
			}
		}
		ctx.restore();
		ruler(ctx, g, s);
	}
	/** What changes without the curves: the playhead (an arrow at the ruler's end when it is out of view) and the box being dragged. */
	function drawOver(ctx, g, time, box) {
		const x = timeX(g, time);
		if (x >= -6 && x <= g.width + 6) drawCti(ctx, g, time);
		else { const d = x < 0 ? 1 : -1, a = x < 0 ? 3 : g.width - 3; ctx.fillStyle = C.cti; ctx.beginPath(); ctx.moveTo(a, RULER / 2); ctx.lineTo(a + 8 * d, RULER / 2 - 6); ctx.lineTo(a + 8 * d, RULER / 2 + 6); ctx.closePath(); ctx.fill(); }
		if (!box) return;
		const bx = Math.min(box.x0, box.x1), by = Math.min(box.y0, box.y1), w = Math.abs(box.x1 - box.x0), h = Math.abs(box.y1 - box.y0);
		ctx.fillStyle = C.boxFill; ctx.strokeStyle = C.boxLine; ctx.lineWidth = 1; ctx.fillRect(bx, by, w, h); ctx.strokeRect(bx + .5, by + .5, w, h);
	}
	return { valueY, yValue, keyPoints, handlesOf, rangeOf, spread, drawCurves, drawLanes, drawOver, moveHandle, dotsOf };
}
