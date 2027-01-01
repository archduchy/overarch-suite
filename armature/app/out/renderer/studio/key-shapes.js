// The keys in the timeline (1.2.0): drawn from whole pixels of the screen, so that every kind has the same height, a middle line one wide, and no blurred edge at 100 to 200 %.
// Each half says how the movement comes in or goes out: a slope for linear, an hourglass for eased, a square for hold, a round side for Auto Bezier. A half that nothing moves on is darker.
// Imports nothing from the bundle, as timeline-more.js. Colours come in from look/app.css. How it is worked out: docs/120-keys.md.

/** How wide the middle line, the edge and the playhead are, in pixels of the screen, and how far a key reaches from the middle line. */
export function keysSize(D) { const L = Math.max(1, Math.round(D)); return { L, n: Math.round((13 * D - L) / 2) }; }
/** The first pixel of a line at `v` (css pixels). The keys and the playhead both ask here, so they always stand on each other; the millionth makes a half go up whatever the sums before left. */
export const keysPixel = (v, D) => Math.round(v * D - Math.max(1, Math.round(D)) / 2 + 1e-6);
/** How far one half reaches sideways, `d` rows of pixels away from the middle. */
export function keysReach(kind, d, n, L) {
	if (kind === "linear") return n - d;
	if (kind === "hold") return n - L;
	if (kind === "auto") { const y = d === 0 ? 0 : d + (L - 1) / 2, R = n + L / 2; return Math.floor(Math.sqrt(R * R - y * y) - L / 2 + .5); }
	return Math.max(d, L);
}
/** The rows of pixels of a whole key from top to bottom: [reach to the left, reach to the right] of the middle line. */
export function keysRows(inI, outI, D) {
	const { L, n } = keysSize(D), out = [];
	for (let r = 0; r < 2 * n + L; r++) { const d = r < n ? n - r : r < n + L ? 0 : r - n - L + 1; out.push([keysReach(inI, d, n, L), keysReach(outI, d, n, L)]); }
	return out;
}

const MOST = 600; // so many shapes are kept; one more and they start again
/**
 * Draws keys. `C`: the canvas colours (key, keyDim, keySel, keySelDim, keyLine, keySelLine), looked up each time a key is drawn for the first time.
 * line(ctx, x, y0, y1): the playhead's line. row(ctx, o): the keys of one row. clear(): after a change of colours.
 */
export function keysPainter(C) {
	let D = 0, size = null; const made = new Map();
	const clear = () => made.clear();
	function fit(d) { if (d === D) return; D = d; size = keysSize(D); clear(); }
	/** An outline in steps round rows of pixels: `rows` gives [first, last + 1] of each, from `top` down. Every corner lies between pixels, so filling it leaves no blurred edge. */
	function outline(rows, top) {
		const p = new Path2D(); p.moveTo(rows[0][0], top);
		rows.forEach(([, b], r) => { p.lineTo(b, top + r); p.lineTo(b, top + r + 1); });
		for (let r = rows.length - 1; r >= 0; r--) { p.lineTo(rows[r][0], top + r + 1); p.lineTo(rows[r][0], top + r); }
		p.closePath(); return p;
	}
	/**
	 * `state`: "no", "yes", "part" (some of its keys are selected) or "over" (the mouse is on it). Gives { edge, fill }, lists of [colour, outline].
	 * Outlines and not ready pictures: copying a picture takes the page several times as long, and a crowded timeline has thousands of keys (docs/120-keys.md, speed).
	 */
	function cell(k, state) {
		const name = `${k.inI} ${k.outI} ${+k.inDim}${+k.outDim} ${state}`, had = made.get(name); if (had) return had;
		if (made.size >= MOST) clear();
		const { L, n } = size, rows = keysRows(k.inI, k.outI, D), mid = n + L, H = rows.length;
		// one edge round the whole shape, under it: never between the halves
		const wide = Array.from({ length: H + 2 * L }, (_, r) => { const near = rows.slice(Math.max(0, r - 2 * L), r + 1); return [mid - L - Math.max(...near.map((q) => q[0])), mid + 2 * L + Math.max(...near.map((q) => q[1]))]; });
		const full = state === "yes" ? C.keySel : C.key, dim = state === "yes" ? C.keySelDim : C.keyDim, a = k.inDim ? dim : full, b = k.outDim ? dim : full, band = state === "part" ? C.keySel : k.inDim && k.outDim ? dim : full;
		const both = a === b && b === band, line = [mid, mid + L];
		const it = {
			edge: [[state === "yes" || state === "part" ? C.keySelLine : state === "over" ? C.keySel : C.keyLine, outline(wide, 0)]],
			fill: both ? [[a, outline(rows.map(([l, r]) => [mid - l, mid + L + r]), L)]] : [[a, outline(rows.map(([l]) => [mid - l, mid]), L)], [b, outline(rows.map(([, r]) => [mid + L, mid + L + r]), L)], [band, outline(rows.map(() => line), L)]]
		};
		made.set(name, it); return it;
	}
	/** o: { keys: from keysOf, on: "yes" | "no" | "part" of each, x: (t) => css x, y: the row's middle, width, over: the time of the key under the mouse or null } */
	function row(ctx, o) {
		fit(ctx.getTransform().a); const { L, n } = size, y = keysPixel(o.y - .5, D) - n - L, list = [];
		o.keys.forEach((k, j) => { const x = o.x(k.t); if (x < -9 || x > o.width + 9) return; list.push([keysPixel(x, D) - n - L, cell(k, o.on[j] === "no" && k.t === o.over ? "over" : o.on[j])]); });
		if (!list.length) return;
		ctx.save();
		// all edges first: where keys touch, each would bite into the one before it
		for (const what of ["edge", "fill"]) for (const [px, it] of list) { ctx.setTransform(1, 0, 0, 1, px, y); for (const [colour, p] of it[what]) { ctx.fillStyle = colour; ctx.fill(p); } }
		ctx.restore();
	}
	function line(ctx, x, y0, y1) { const d = ctx.getTransform().a, { L } = keysSize(d); ctx.fillStyle = C.cti; ctx.fillRect(keysPixel(x, d) / d, y0, L / d, y1 - y0); }
	return { row, line, clear };
}
/** The middle of that line in css pixels, for the playhead's head and the ruler's ticks. */
export const keysMiddle = (ctx, x) => { const D = ctx.getTransform().a; return (keysPixel(x, D) + keysSize(D).L / 2) / D; };
/**
 * How many pixels of the screen a canvas really covers. At 125 % that may be one more or fewer than its size says, and then everything on it is blurred.
 * Returns (w, h), the size in css pixels => the pixels: what was measured for this size in this place, or what it comes to there, each edge on the nearest pixel, so that a canvas with a new size is right before it
 * was measured. It is measured before the picture is shown: `redraw` draws again at once should it be another number.
 */
export function keysCanvas(canvas, redraw) {
	let seen = null, size = [0, 0];
	const ends = (from, long, d) => Math.round((from + long) * d) - Math.round(from * d), place = () => { const { left, top } = canvas.getBoundingClientRect(); return { left, top, d: window.devicePixelRatio || 1, w: size[0], h: size[1] }; }, same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);
	const reckoned = (at) => [ends(at.left, at.w, at.d), ends(at.top, at.h, at.d)];
	// a page that only plays another scale is told numbers of its real one: those are no measure
	try { new ResizeObserver((l) => {
		const { contentRect: was, devicePixelContentBoxSize: box } = l.at(-1), b = box?.[0]; if (!b || !b.inlineSize || !size[0]) return;
		// measured before the canvas got the size it has now: it is measured once more before the picture is shown
		if (Math.abs(was.width - size[0]) > .05 || Math.abs(was.height - size[1]) > .05) return;
		const at = place(), r = reckoned(at), fits = Math.abs(b.inlineSize - r[0]) <= 1 && Math.abs(b.blockSize - r[1]) <= 1;
		if (fits) seen = { at, pixels: [b.inlineSize, b.blockSize] }; const [w, h] = fits ? seen.pixels : r; if (canvas.width !== w || canvas.height !== h) redraw();
	}).observe(canvas, { box: "device-pixel-content-box" }); } catch { /* the plain numbers do */ }
	return (w, h) => { size = [w, h]; const at = place(); return seen && same(at, seen.at) ? seen.pixels : reckoned(at); };
}
