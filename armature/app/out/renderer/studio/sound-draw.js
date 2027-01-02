// The Sound view's canvas: where everything lies (sums only, tried in plain node by tools/tests/sound-view-math.cjs) and how it is painted. All places are whole samples of
// the timeline; `g` is what the view shows: { w, h, t0: the sample at the left margin, px: pixels a sample, y: how far the tracks are scrolled }.
import { RATE, SILENT, fadeAt, frameSample, gainOf, hitIn, lineAt, rateOf, spanOf, stepOf } from "../../shared/sound.mjs";

export const MARGIN = 14, RULER = 32, KEYS = 12, FREE = 44, STRIP = 13, CLOSEST = 40; // CLOSEST: pixels a sample at the nearest
/** Where the tracks begin: under the ruler and, when it is shown, the row of the picture's keyframes. */
export let FLOOR = RULER + KEYS;
export const showKeyRow = (on) => { FLOOR = on ? RULER + KEYS : RULER; };
export const xOf = (g, s) => MARGIN + (s - g.t0) * g.px, sOf = (g, x) => g.t0 + (x - MARGIN) / g.px;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pad = (n) => String(n).padStart(2, "0"), short = (n, d) => String(Number(n.toFixed(d)));

// --- what lies where -------------------------------------------------------------------------------------------------------------------------------
const lays = new WeakMap();
/** The tracks from top to bottom with their clips in order, worked out once for each state of the sound. */
export function layoutOf(sound) {
	const had = lays.get(sound); if (had) return had;
	const files = new Map(sound.files.map((f) => [f.id, f])), patterns = new Map(sound.patterns.map((p) => [p.id, p])), rows = [], byTrack = new Map(), byClip = new Map(); let top = 0, end = 0;
	for (const track of sound.tracks) { const row = { track, top, height: track.height, clips: [], longest: 0 }; rows.push(row); byTrack.set(track.id, row); top += track.height; }
	for (const c of sound.clips) { const row = byTrack.get(c.track); if (!row) continue; row.clips.push(c); byClip.set(c.id, c); if (c.length > row.longest) row.longest = c.length; if (c.at + c.length > end) end = c.at + c.length; }
	for (const r of rows) r.clips.sort((a, b) => a.at - b.at);
	const lay = { rows, byTrack, byClip, files, patterns, total: top, end }; lays.set(sound, lay); return lay;
}
/** The first clip of a row that may reach past sample `a`: long ones begin far before it. */
function firstAt(row, a) { let lo = 0, hi = row.clips.length; const from = a - row.longest; while (lo < hi) { const m = lo + hi >> 1; if (row.clips[m].at < from) lo = m + 1; else hi = m; } return lo; }
/** The clips of a row that touch the stretch a..b, in the order they are drawn: one that begins later lies on top. */
export function clipsIn(row, a, b) { const out = []; for (let i = firstAt(row, a); i < row.clips.length; i++) { const c = row.clips[i]; if (c.at > b) break; if (c.at + c.length >= a) out.push(c); } return out; }
export const rowTop = (g, row) => FLOOR + row.top - g.y;
/** The row under a height of the canvas; null under the last one. */
export function rowAt(lay, g, y) {
	const v = y - FLOOR + g.y; let lo = 0, hi = lay.rows.length - 1; if (v < 0 || v >= lay.total) return null;
	while (lo < hi) { const m = lo + hi + 1 >> 1; if (lay.rows[m].top <= v) lo = m; else hi = m - 1; } return lay.rows[lo];
}
export const maxScroll = (lay, h) => Math.max(0, lay.total + FREE + 8 - (h - FLOOR));

/** HEADS and BESIDE: as wide as they are until they are dragged. */
export const HEADS = 380, BESIDE = 260; const NARROW = 900, SIDE = 200;
/** How wide the heads and the strip are in a window of this width: `heads` is what was dragged (null: not yet), `strip` 0 when it is shut. The tracks keep at least 160 px. */
export function widths(w, heads, strip) {
	const left = Math.round(clamp(heads ?? (w < NARROW ? Math.max(170, w * .26) : HEADS), 120, Math.max(120, w * .5))), right = strip > 0 ? Math.round(clamp(strip, SIDE, Math.max(120, w - left - 160))) : 0; return { heads: left, strip: right };
}
/** How wide the panel beside the tracks wants to be: the mixer takes more where there is more, for its strips and the effects beside them. A width that was dragged (`set`) counts for every panel. */
export const stripOf = (w, panel, set) => set === BESIDE && panel === "mixer" ? Math.round(clamp(w * .34, BESIDE, 560)) : set;

// --- zoom ------------------------------------------------------------------------------------------------------------------------------------------
/** Pixels a sample that show everything: the animation and what is heard after its end. */
export const fitPx = (w, extent) => Math.max(w - 2 * MARGIN, 10) / Math.max(1, extent);
export const zoomRange = (w, extent) => [fitPx(w, extent) / 4, CLOSEST];
/** How far sideways the view may go: from the start to half a window after the end. */
export const edge = (g, t0, extent) => clamp(t0, 0, Math.max(0, extent - Math.max(g.w - 2 * MARGIN, 10) / g.px / 2));
/** The view after a zoom to `px`, with what is under pixel x kept there. */
export function zoomed(g, px, x, extent) { const [a, b] = zoomRange(g.w, extent), next = clamp(px, a, b), s = sOf(g, x); return { ...g, px: next, t0: edge({ ...g, px: next }, s - (x - MARGIN) / next, extent) }; }
/** While it plays: the view turns over like a page when the playhead leaves it. */
export function follow(g, s, extent) { const x = xOf(g, s); return x >= 0 && x <= g.w ? g.t0 : edge(g, s - (g.w - 2 * MARGIN) / g.px / 10, extent); }

// --- time and numbers in words ---------------------------------------------------------------------------------------------------------------------
const frameWord = (f, fps, timecode) => {
	if (!timecode) return String(f); const n = Math.max(1, Math.round(fps)), a = Math.abs(f), s = Math.floor(a / n); return `${f < 0 ? "-" : ""}${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}:${pad(a % n)}`;
};
/** "frame 24", or "frame 24 + 3.2 ms" beside it. */
export function whenText(sample, fps, timecode = false) {
	const f = Math.round(sample * fps / RATE), off = Math.round(sample) - frameSample(f, fps), ms = Math.abs(off) / RATE * 1000;
	return `${timecode ? "" : "frame "}${frameWord(f, fps, timecode)}${off === 0 ? "" : ` ${off < 0 ? "-" : "+"} ${short(ms, ms < 1 ? 2 : 1)} ms`}`;
}
/** How far something moved: "+12 frames", "-3.2 ms". */
export function byText(by, fps) {
	const f = by * fps / RATE, whole = Math.round(f), sign = by < 0 ? "-" : "+"; if (Math.abs(by - whole * RATE / fps) <= 1) return `${whole < 0 ? "" : "+"}${whole} ${Math.abs(whole) === 1 ? "frame" : "frames"}`;
	return Math.abs(f) < 1 ? `${sign}${short(Math.abs(by) / RATE * 1000, 1)} ms` : `${sign}${short(Math.abs(f), 1)} frames`;
}
export const longText = (n, fps) => { const f = n * fps / RATE, t = short(f, 1); return f < 1 ? `${short(n / RATE * 1000, 1)} ms` : `${t} ${t === "1" ? "frame" : "frames"}`; };
export const dbText = (v) => v <= SILENT ? "silent" : `${v > 0 ? "+" : ""}${short(v, 1)} dB`;
export const panText = (v) => Math.round(v) === 0 ? "middle" : `${short(Math.abs(v), 0)}% ${v < 0 ? "left" : "right"}`;

const STEPS = [1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 300, 600, 1200, 3600], INSIDE = [10, 5, 2, 1, .5, .2, .1, .05];
/** The ruler's marks: frames as the timeline has them, and close by, inside a frame, milliseconds from it: [{ x, big, text }], a text only where there is room. */
export function ticksOf(g, fps, timecode) {
	const out = [], per = g.px * RATE / fps, first = Math.max(0, Math.floor(sOf(g, 0) * fps / RATE)), last = Math.ceil(sOf(g, g.w) * fps / RATE);
	const label = (f) => { if (!timecode) return String(f); const n = Math.max(1, Math.round(fps)), s = Math.floor(f / n); return f % n === 0 ? `${pad(s)}s` : `${pad(s)}:${pad(f % n)}f`; };
	let major = STEPS.find((n) => n * per >= 64) ?? STEPS.at(-1); while (major * per < 64) major *= 2;
	const minor = [major / 5, major / 2, major].find((n) => Number.isInteger(n) && n * per >= 7) ?? major;
	for (let f = Math.floor(first / minor) * minor; f <= last; f += minor) out.push({ x: xOf(g, frameSample(f, fps)), big: f % major === 0, text: f % major === 0 ? label(f) : null });
	const long = 1000 / fps, wide = (n) => n * RATE / 1000 * g.px, small = INSIDE.filter((n) => n < long && wide(n) >= 7).at(-1); if (major > 1 || per < 160 || small === undefined) return out;
	const named = INSIDE.filter((n) => n < long && wide(n) >= 58 && Math.abs(n / small - Math.round(n / small)) < 1e-6).at(-1), from = sOf(g, -40), to = sOf(g, g.w + 40);
	for (let f = first; f <= last; f++) {
		const s = frameSample(f, fps), next = frameSample(f + 1, fps), one = small * RATE / 1000;
		for (let k = Math.max(1, Math.ceil((from - s) / one)); s + k * one < Math.min(next - one / 4, to); k++) {
			const x = xOf(g, s + k * one), t = k * small, big = named !== undefined && Math.abs(t / named - Math.round(t / named)) < 1e-6;
			out.push({ x, big: false, text: big && x < xOf(g, next) - 44 && x > xOf(g, s) + 30 ? `+${short(t, 2)} ms` : null, inside: true });
		}
	}
	return out;
}

// --- a clip's parts --------------------------------------------------------------------------------------------------------------------------------
/** Where a clip lies on the canvas; `top` and `body`: what is under its name. */
export function boxOf(g, row, c) { const x = xOf(g, c.at), right = xOf(g, c.at + c.length), y = rowTop(g, row) + 1, h = row.height - 3, strip = h >= 34 ? STRIP : 0; return { x, right, y, h, strip, top: y + strip, body: h - strip }; }
const FADER = [[SILENT, 0], [-40, .12], [-24, .3], [-12, .5], [0, .72], [12, .88], [24, 1]];
/** Loudness as a height from 0 to 1, with most room around 0 dB, and back. */
export function dbShare(db) { const v = clamp(db, SILENT, 24); for (let i = 1; i < FADER.length; i++) if (v <= FADER[i][0]) { const [a, p] = FADER[i - 1], [b, q] = FADER[i]; return p + (q - p) * (v - a) / (b - a); } return 1; }
export function shareDb(u) { const v = clamp(u, 0, 1); for (let i = 1; i < FADER.length; i++) if (v <= FADER[i][1]) { const [a, p] = FADER[i - 1], [b, q] = FADER[i]; return a + (b - a) * (v - p) / (q - p); } return 24; }
const LINE_PAD = 4, least = { volume: SILENT, pan: -100 }, most = { volume: 24, pan: 100 };
/** The height a value of the volume or pan line has in a box { top, body }, and the value of a height. Left is up. */
export const lineY = (box, key, v) => box.top + LINE_PAD + (key === "pan" ? (clamp(v, -100, 100) + 100) / 200 : 1 - dbShare(v)) * Math.max(1, box.body - 2 * LINE_PAD);
export const yLine = (box, key, y) => { const u = clamp((y - box.top - LINE_PAD) / Math.max(1, box.body - 2 * LINE_PAD), 0, 1); return key === "pan" ? u * 200 - 100 : shareDb(1 - u); };
/** What a clip or a track has at a place of its line: its plain value and what the line adds. */
export const lineValue = (o, key, n) => clamp(o[key] + (lineAt(o.lines[key], n) ?? 0), least[key], most[key]);
/** Whether a clip is big enough to have its line and its fade corners taken with the mouse. */
export const roomy = (b) => b.right - b.x >= 26 && b.body >= 18;
const hits = new WeakMap();
/** Samples from a clip's start to its hit; remembered with the clip, which is never changed in place. */
export function hitFrom(lay, c) {
	if (c.file === null) return 0; const f = lay.files.get(c.file), had = hits.get(c); if (had && had.f === f) return had.n;
	const span = spanOf(c), p = hitIn(f, c.from, c.from + span, c.hit), n = p === c.from && !c.reverse ? 0 : (c.reverse ? c.from + span - p : p - c.from) / rateOf(c); hits.set(c, { f, n }); return n;
}
export const laneBox = (g, row) => ({ top: rowTop(g, row) + 1, body: row.height - 3 });
function nearPoint(points, place, x, y) { let best = -1, far = 7; points.forEach((p, i) => { const [a, b] = place(p), d = Math.hypot(a - x, b - y); if (d < far) { far = d; best = i; } }); return best; }

const HANDLE = 9;
/**
 * What is under the pointer: { zone, … }: "ruler", "wa-start", "wa-end", "keys", "key" (with at: a keyframe of the picture), "free" (under the last track), "lane" (with row), "lane-point" and "lane-line" (the line of a track that is shown), and of a clip
 * "fadeIn", "fadeOut", "hit", "point", "in", "out", "roll" (`clip` ends where `other` begins), "line", "clip". Chosen clips lie on top.
 * `line`: "volume" | "pan" of the clips; `lanes`: Map(track id -> key) of tracks whose own line is shown; `workArea` in samples; `keys`: the picture's keyframes in samples, in order.
 */
export function hitTest(lay, g, x, y, { selection = new Set(), line = "volume", lanes = new Map(), workArea = null, keys = [] } = {}) {
	if (y < RULER) { if (workArea && y >= 21) { const a = Math.abs(x - xOf(g, workArea[0])), b = Math.abs(x - xOf(g, workArea[1])); if (Math.min(a, b) <= 6) return { zone: b <= a ? "wa-end" : "wa-start" }; } return { zone: "ruler" }; }
	if (y < FLOOR) { const at = nearest(keys, sOf(g, x), 5 / g.px); return at === null ? { zone: "keys" } : { zone: "key", at }; }
	const row = rowAt(lay, g, y); if (!row) return { zone: "free" };
	const key = lanes.get(row.track.id);
	if (key) {
		const box = laneBox(g, row), i = nearPoint(row.track.lines[key] ?? [], (p) => [xOf(g, p[0]), lineY(box, key, row.track[key] + p[1])], x, y); if (i >= 0) return { zone: "lane-point", row, box, key, point: i };
		if (Math.abs(y - lineY(box, key, lineValue(row.track, key, sOf(g, x)))) <= 4) return { zone: "lane-line", row, box, key };
	}
	const near = clipsIn(row, sOf(g, x - 6), sOf(g, x + 6)), over = near.filter((c) => { const b = boxOf(g, row, c); return x >= b.x && x <= Math.max(b.right, b.x + 3); }).reverse(), c = over.find((n) => selection.has(n.id)) ?? over[0];
	if (!c) {
		// just beside an end counts as the end, so a clip of a few pixels can be taken there too
		for (const n of near) { const b = boxOf(g, row, n); if (x < b.x && b.x - x <= 4) return { zone: "in", clip: n, row, box: b }; if (x > b.right && x - b.right <= 4) return { zone: "out", clip: n, row, box: b }; } return { zone: "lane", row };
	}
	const b = boxOf(g, row, c), wide = b.right - b.x, at = { clip: c, row, box: b };
	if (roomy(b)) {
		const a = xOf(g, c.at + c.fadeIn), z = xOf(g, c.at + c.length - c.fadeOut), points = c.lines[line] ?? [];
		if (y <= b.y + HANDLE + 1) { if (x >= a - (c.fadeIn ? 5 : 0) && x <= a + HANDLE) return { zone: "fadeIn", ...at }; if (x <= z + (c.fadeOut ? 5 : 0) && x >= z - HANDLE) return { zone: "fadeOut", ...at }; }
		if (c.file !== null && selection.has(c.id) && y >= b.top && y <= b.top + 9) { const n = hitFrom(lay, c), hx = xOf(g, c.at + n); if (n > 0 && n < c.length && x >= hx - 3 && x <= hx + 6) return { zone: "hit", ...at }; }
		const i = nearPoint(points, (p) => p[0] < 0 || p[0] > c.length ? [1e9, 0] : [xOf(g, c.at + p[0]), lineY(b, line, c[line] + p[1])], x, y); if (i >= 0) return { zone: "point", ...at, key: line, point: i };
	}
	const grip = Math.min(6, wide / 4), left = x - b.x, right = b.right - x;
	if (Math.min(left, right) <= grip) {
		const side = left <= right ? "in" : "out", place = side === "in" ? c.at : c.at + c.length, other = clipsIn(row, place, place).find((o) => o !== c && (side === "in" ? o.at + o.length : o.at) === place);
		if (other && Math.min(left, right) <= 2.5) return { zone: "roll", row, box: b, clip: side === "out" ? c : other, other: side === "out" ? other : c }; return { zone: side, ...at };
	}
	if (line && roomy(b) && Math.abs(y - lineY(b, line, lineValue(c, line, sOf(g, x) - c.at))) <= 3) return { zone: "line", ...at, key: line };
	return { zone: "clip", ...at };
}

/** The clips touched by a box in the timeline: between the samples a and b, and the heights ya and yb counted from the top of the first track. */
export function clipsInBox(lay, a, b, ya, yb) { const [s, e] = a < b ? [a, b] : [b, a], [p, q] = ya < yb ? [ya, yb] : [yb, ya], out = []; for (const r of lay.rows) if (r.top < q && r.top + r.height > p) for (const c of clipsIn(r, s, e)) if (c.at < e && c.at + c.length > s) out.push(c.id); return out; }

/** The steps of a pattern that are heard in a clip between the samples a and b after its start: [{ row, at, volume, off }]. The same sum as voicesOf, without its voices. */
export function stepsOf(p, c, fps, a = 0, b = c.length) {
	const step = stepOf(p, fps), long = p.steps * step, out = [], solo = p.rows.some((r) => r.solo), from = Math.max(0, a), to = Math.min(c.length, b);
	for (let k = Math.max(0, Math.floor((c.from + from) / long) - 1); k <= Math.floor((c.from + to) / long); k++) p.rows.forEach((r, row) => {
		for (const x of r.steps) { if (x.i >= p.steps) continue; const at = k * long + (x.i + (x.i % 2 ? p.swing / 200 : 0) + x.shift / 100) * step - c.from; if (at >= -1e-6 && at < c.length && at >= from - step && at <= to) out.push({ row, at, volume: x.volume + r.volume, off: r.mute || solo && !r.solo }); }
	});
	return out;
}

// --- the waveform ----------------------------------------------------------------------------------------------------------------------------------
/** Which halving of the peaks to draw from: the coarsest whose steps are no longer than a pixel, so a column looks at two or three of them. -1: closer than the peaks go, from the sound itself. */
export const levelFor = (perPixel, per, levels) => perPixel < per ? -1 : Math.min(levels - 1, Math.floor(Math.log2(perPixel / per) + 1e-9));
/** The lowest, highest and the loudness of what lies between two places of a sound, from one level of its peaks. `ch`: a channel, or -1 for all of them together. */
function span(level, size, ch, a, b, to) {
	let lo = 0, hi = 0, loud = 0; const n = level[0].lo.length, i = Math.max(0, Math.floor(a / size)), j = Math.min(n - 1, Math.max(i, Math.ceil(b / size) - 1));
	for (let c = ch < 0 ? 0 : ch; c < (ch < 0 ? level.length : ch + 1); c++) { const l = level[c]; for (let k = i; k <= j; k++) { if (l.lo[k] < lo) lo = l.lo[k]; if (l.hi[k] > hi) hi = l.hi[k]; if (l.loud[k] > loud) loud = l.loud[k]; } }
	to.lo = lo; to.hi = hi; to.loud = loud;
}
function rawSpan(channels, ch, a, b, to) {
	let lo = Infinity, hi = -Infinity, sum = 0, n = 0; const i = Math.max(0, Math.floor(a));
	for (let c = ch < 0 ? 0 : ch; c < (ch < 0 ? channels.length : ch + 1); c++) { const d = channels[c], j = Math.min(d.length - 1, Math.max(i, Math.ceil(b))); for (let k = i; k <= j; k++) { const v = d[k]; if (v < lo) lo = v; if (v > hi) hi = v; sum += v * v; n++; } }
	if (n === 0) lo = hi = 0; to.lo = lo; to.hi = hi; to.loud = n ? Math.sqrt(sum / n) : 0;
}

// --- painting --------------------------------------------------------------------------------------------------------------------------------------
/** The colours by name, as css variables of look/sound.css; `Look.colours` fills them in and again after a change of theme. */
export const COLOURS = Object.fromEntries([
	["bg", "bg"], ["row", "row"], ["focus", "row-focus"], ["bus", "row-bus"], ["line", "line"], ["outside", "outside"], ["ruler", "ruler"], ["tick", "tick"], ["label", "label"], ["wa", "wa"], ["waEnd", "wa-end"], ["marker", "marker"], ["key", "key"],
	["keyOn", "key-on"], ["name", "name"], ["sel", "sel"], ["cti", "cti"], ["snap", "snap"], ["snapText", "snap-text"], ["shade", "shade"], ["band", "band"], ["bandDim", "band-dim"], ["pan", "pan"], ["hit", "hit"], ["bad", "bad"], ["off", "off"], ["guide", "guide"], ["guideMark", "guide-mark"], ["offWave", "off-wave"], ["ghost", "ghost"],
	...Array.from({ length: 8 }, (_, i) => [[`fill${i}`, `fill-${i + 1}`], [`head${i}`, `head-${i + 1}`], [`wave${i}`, `wave-${i + 1}`]]).flat()
].map(([k, v]) => [k, `--sv-${v}`]));

const crisp = (v, dpr) => Math.round(v * dpr) / dpr, tops = [], lows = [], loudT = [], loudB = [], got = { lo: 0, hi: 0, loud: 0 };

/** The part of a clip's sound that can be seen, as loud as it is heard: with the clip's volume, its line and its fades. */
function paintWave(ctx, v, c, b, audio, colour) {
	const { g } = v, rate = rateOf(c), step = v.dpr >= 2 ? .5 : 1, from = Math.max(Math.floor(b.x), -1), to = Math.min(Math.ceil(b.right), g.w + 1), each = rate * step / g.px, { per } = audio.peaks, levels = audio.peaks.levels;
	let l = levelFor(each, per, levels.length); const raw = l < 0 && audio.channels ? audio.channels : null; if (l < 0) l = 0;
	const size = per * 2 ** l, wide = levels[0].length, sides = c.side === "both" ? wide > 1 && b.body >= 60 ? [0, 1] : [-1] : [Math.min(c.side === "left" ? 0 : 1, wide - 1)];
	const line = c.lines.volume, plain = gainOf(c.volume), h = b.body / sides.length, start = c.at, source = (n) => c.reverse ? c.from + c.length * rate - n * rate : c.from + n * rate;
	const loudness = (n) => { let k = line ? gainOf(clamp(c.volume + (lineAt(line, n) ?? 0), SILENT, 24)) : plain; if (n < c.fadeIn) k *= fadeAt(c.fadeInCurve, n / c.fadeIn); if (n > c.length - c.fadeOut) k *= fadeAt(c.fadeOutCurve, (c.length - n) / c.fadeOut); return k; };
	ctx.fillStyle = ctx.strokeStyle = colour;
	sides.forEach((ch, s) => {
		const mid = b.top + h * (s + .5), half = h / 2 - 1; let n = 0; const hold = (y) => Math.max(-half, Math.min(half, y * half));
		if (raw && each < .5) { // single samples: the curve through them, and a dot on each when they are far enough apart
			const d = raw[Math.max(0, ch)], a = sOf(g, from) - start, z = sOf(g, to) - start, p = Math.max(0, Math.floor(Math.min(source(a), source(z)))), q = Math.min(d.length - 1, Math.ceil(Math.max(source(a), source(z)))), dots = g.px / rate >= 6;
			ctx.beginPath(); for (let k = p; k <= q; k++) { const at = c.reverse ? (c.from + c.length * rate - k) / rate : (k - c.from) / rate, y = mid - hold(d[k] * loudness(clamp(at, 0, c.length))); ctx.lineTo(xOf(g, start + at), y); if (dots) { ctx.rect(xOf(g, start + at) - 1.5, y - 1.5, 3, 3); ctx.moveTo(xOf(g, start + at), y); } } ctx.lineWidth = 1.2; ctx.stroke(); return;
		}
		for (let x = from; x <= to; x += step) {
			const at = clamp(sOf(g, x) - start, 0, c.length), next = clamp(sOf(g, x + step) - start, 0, c.length), p = source(at), q = source(next), a = Math.min(p, q), z = Math.max(p, q);
			if (raw) rawSpan(raw, ch, a, z, got); else span(levels[l], size, ch, a, z, got);
			const k = loudness((at + next) / 2); tops[n] = mid - Math.max(.4, hold(got.hi * k)); lows[n] = mid + Math.max(.4, -hold(got.lo * k)); loudT[n] = Math.max(tops[n], mid - hold(got.loud * k)); loudB[n] = Math.min(lows[n], mid + hold(got.loud * k)); n++;
		}
		const body = (up, down) => { ctx.beginPath(); for (let i = 0; i < n; i++) ctx.lineTo(from + i * step, up[i]); for (let i = n - 1; i >= 0; i--) ctx.lineTo(from + i * step, down[i]); ctx.fill(); };
		ctx.globalAlpha *= .55; body(tops, lows); ctx.globalAlpha /= .55; body(loudT, loudB);
	});
}

/** A pattern's steps, a lane for each of its rows, and a thin line where it begins again. */
function paintSteps(ctx, v, c, b, p, colour) {
	const { g } = v, a = sOf(g, 0) - c.at, z = sOf(g, g.w) - c.at, rows = Math.max(1, p.rows.length), h = (b.body - 2) / rows, long = p.steps * stepOf(p, v.fps); ctx.fillStyle = colour; const was = ctx.globalAlpha;
	if (long * g.px >= 8) { ctx.globalAlpha = was * .35; for (let k = Math.ceil((c.from + Math.max(0, a)) / long); k * long < c.from + Math.min(c.length, z); k++) { const x = xOf(g, c.at + k * long - c.from); if (x > b.x + 1) ctx.fillRect(crisp(x, v.dpr), b.top, 1, b.body); } }
	const w = clamp(stepOf(p, v.fps) * g.px - 1, 1, 9), least = stepOf(p, v.fps) * g.px < .35; if (least) { ctx.globalAlpha = was * .5; ctx.fillRect(Math.max(b.x, 0), b.top + 2, Math.min(b.right, g.w) - Math.max(b.x, 0), b.body - 4); ctx.globalAlpha = was; return; }
	for (const s of stepsOf(p, c, v.fps, a, z)) { const tall = Math.max(1, (h - 1) * (.25 + .75 * dbShare(s.volume + c.volume) / .72 * .9)), y = b.top + 1 + s.row * h; ctx.globalAlpha = was * (s.off ? .25 : .95); ctx.fillRect(xOf(g, c.at + s.at), y + Math.max(0, h - 1 - tall), Math.min(w, b.right - xOf(g, c.at + s.at)), Math.min(tall, h - .5)); }
	ctx.globalAlpha = was;
}

/** A line over a box: between the samples from and to, `value(n)` as it is heard, its points as small squares. */
function paintLine(ctx, g, box, key, o, from, to, colour, { points = true, dot = -1, dpr = 1 } = {}) {
	const line = o.lines[key], a = Math.max(from, sOf(g, 0)), b = Math.min(to, sOf(g, g.w)); if (b <= a) return; ctx.strokeStyle = ctx.fillStyle = colour; ctx.lineWidth = 1.2; ctx.beginPath();
	if (!line) { const y = crisp(lineY(box, key, o[key]), dpr) + .5; ctx.moveTo(xOf(g, a), y); ctx.lineTo(xOf(g, b), y); ctx.stroke(); return; }
	const x0 = xOf(g, a), x1 = xOf(g, b); for (let x = x0; x < x1; x += 2) ctx.lineTo(x, lineY(box, key, lineValue(o, key, sOf(g, x) - from))); ctx.lineTo(x1, lineY(box, key, lineValue(o, key, b - from))); ctx.stroke();
	if (points) line.forEach((p, i) => { const x = xOf(g, from + p[0]); if (p[0] < 0 || from + p[0] > to || x < -6 || x > g.w + 6) return; const y = lineY(box, key, o[key] + p[1]), r = i === dot ? 4 : 2.5; ctx.fillRect(x - r, y - r, 2 * r, 2 * r); });
}

/** What stands on a clip in words: its name, and what was done to it. */
export function wordsOf(lay, c, audio) {
	const p = c.pattern !== null ? lay.patterns.get(c.pattern) : null, f = c.file !== null ? lay.files.get(c.file) : null, out = [c.name || (p ? p.name : f?.name ?? "") || (p ? "Pattern" : "Sound")];
	if (c.mute) out.push("muted"); if (audio?.state === "missing") out.push("file missing"); if (audio?.state === "wrong") out.push("can't be read"); if (audio?.state === "loading") out.push("loading");
	if (c.speed !== 1) out.push(`${short(c.speed, 2)}x`); if (c.pitch !== 0) out.push(`${c.pitch > 0 ? "+" : ""}${short(c.pitch, 2)} st`); if (c.reverse) out.push("reversed"); if (c.side !== "both") out.push(c.side); if (c.vary !== null) out.push("varied"); if (c.fx.length) out.push("fx"); return out;
}

function paintClip(ctx, v, row, c, b) {
	const { lay, col, dpr } = v, chosen = v.selection.has(c.id), t = row.track.tint % 8, x = crisp(b.x, dpr), w = Math.max(1, crisp(b.right, dpr) - x), off = c.mute || v.silent.has(row.track.id); ctx.globalAlpha = off ? .5 : 1;
	if (w < 4) { ctx.fillStyle = chosen ? col.sel : off ? col.offWave : col[`wave${t}`]; ctx.fillRect(x, b.y, w, b.h); ctx.globalAlpha = 1; return; }
	const audio = c.file !== null ? v.audioFor(lay.files.get(c.file)) : null, wave = off ? col.offWave : col[`wave${t}`];
	ctx.save(); ctx.beginPath(); if (w >= 10) ctx.roundRect(x, b.y, w, b.h, 3); else ctx.rect(x, b.y, w, b.h); ctx.fillStyle = off ? col.off : col[`fill${t}`]; ctx.fill(); ctx.clip();
	if (b.strip) { ctx.fillStyle = off ? col.off : col[`head${t}`]; ctx.fillRect(x, b.y, w, b.strip); }
	if (c.pattern !== null) { const p = lay.patterns.get(c.pattern); if (p) paintSteps(ctx, v, c, b, p, wave); }
	else if (audio.state === "ready" && audio.peaks) { if (v.waves !== false) paintWave(ctx, v, c, b, audio, wave); }
	else if (audio.state !== "loading") { ctx.fillStyle = col.bad; ctx.globalAlpha *= .35; for (let k = Math.max(x, 0) - (Math.max(x, 0) - x) % 9 - b.h; k < Math.min(x + w, v.g.w); k += 9) { ctx.beginPath(); ctx.moveTo(k, b.y + b.h); ctx.lineTo(k + b.h, b.y); ctx.lineTo(k + b.h + 3, b.y); ctx.lineTo(k + 3, b.y + b.h); ctx.fill(); } ctx.globalAlpha = off ? .5 : 1; }
	if (w >= 8) for (const [long, curve, end] of [[c.fadeIn, c.fadeInCurve, 0], [c.fadeOut, c.fadeOutCurve, 1]]) {
		if (long <= 0) continue; const X = (u) => end ? xOf(v.g, c.at + c.length - u * long) : xOf(v.g, c.at + u * long), Y = (u) => b.top + b.body * (1 - fadeAt(curve, u)), n = clamp(Math.ceil(long * v.g.px / 3), 2, 60);
		ctx.beginPath(); for (let i = 0; i <= n; i++) ctx.lineTo(X(i / n), Y(i / n)); ctx.strokeStyle = col.band; ctx.lineWidth = 1; ctx.stroke(); ctx.lineTo(X(0), b.top); ctx.closePath(); ctx.fillStyle = col.shade; ctx.fill();
	}
	if (v.line && roomy(b)) { const live = chosen || v.hover === c.id; if (live || c.lines[v.line] || c[v.line] !== 0) paintLine(ctx, v.g, b, v.line, c, c.at, c.at + c.length, v.line === "pan" ? col.pan : live ? col.band : col.bandDim, { points: true, dot: v.dot?.clip === c.id ? v.dot.point : -1, dpr }); }
	if (c.file !== null && w >= 14) { const n = hitFrom(lay, c), hx = crisp(xOf(v.g, c.at + n), dpr); if (n > 0 && n < c.length) { ctx.fillStyle = col.hit; ctx.fillRect(hx, b.top, 1, b.body); ctx.beginPath(); ctx.moveTo(hx, b.top); ctx.lineTo(hx + 5, b.top + 3); ctx.lineTo(hx, b.top + 6); ctx.fill(); } }
	if (b.strip && w >= 24) {
		const tx = Math.max(x, 0) + 5, marks = (c.group ? 1 : 0) + (c.link ? 1 : 0), room = Math.min(x + w, v.g.w) - tx - 4 - marks * 11; ctx.fillStyle = col.name; ctx.textBaseline = "middle"; ctx.textAlign = "left";
		if (room > 12) { ctx.save(); ctx.beginPath(); ctx.rect(tx, b.y, room, b.strip); ctx.clip(); ctx.fillText(wordsOf(lay, c, audio).join("  ·  "), tx, b.y + b.strip / 2 + .5); ctx.restore(); }
		if (w >= 44) { let mx = x + w - 13; const my = b.y + 3; ctx.strokeStyle = col.name; ctx.lineWidth = 1; if (c.link) { ctx.beginPath(); ctx.arc(mx + 2.5, my + 3.5, 2.2, 0, 7); ctx.moveTo(mx + 7.7, my + 3.5); ctx.arc(mx + 5.5, my + 3.5, 2.2, 0, 7); ctx.stroke(); mx -= 11; } if (c.group) { ctx.strokeRect(mx + .5, my + .5, 4, 4); ctx.strokeRect(mx + 3.5, my + 2.5, 4, 4); } }
	}
	ctx.restore();
	// what says that the ends can be dragged; the corners to take a fade with; the outline
	if (w >= 20 && (chosen || v.hover === c.id)) { ctx.fillStyle = col.band; ctx.globalAlpha = .9; const h = Math.min(12, b.body * .6), y = b.top + (b.body - h) / 2; for (const gx of [x + 3, x + w - 5]) { ctx.beginPath(); ctx.roundRect(gx, y, 2, h, 1); ctx.fill(); } ctx.globalAlpha = off ? .5 : 1; }
	if (roomy(b) && (chosen || v.hover === c.id)) { ctx.fillStyle = col.band; for (const [fx, d] of [[xOf(v.g, c.at + c.fadeIn), 1], [xOf(v.g, c.at + c.length - c.fadeOut), -1]]) { ctx.beginPath(); ctx.moveTo(fx, b.y); ctx.lineTo(fx + 8 * d, b.y); ctx.lineTo(fx, b.y + 8); ctx.fill(); } }
	ctx.globalAlpha = 1; if (chosen) { ctx.strokeStyle = col.sel; ctx.lineWidth = 2; } else { ctx.strokeStyle = col.line; ctx.lineWidth = 1; }
	const o = chosen ? 1 : .5; ctx.beginPath(); if (w >= 10) ctx.roundRect(x + o, b.y + o, w - 2 * o, b.h - 2 * o, 3); else ctx.rect(x + o, b.y + o, Math.max(.5, w - 2 * o), b.h - 2 * o); ctx.stroke();
}

/** As much of a text as fits into `room`, with "…" where it was cut; "" when not even two letters would be left. */
export function shortTo(ctx, text, room) { if (ctx.measureText(text).width <= room) return text; const letters = [...text]; for (let n = letters.length - 1; n > 1; n--) { const s = `${letters.slice(0, n).join("").trimEnd()}…`; if (ctx.measureText(s).width <= room) return s; } return ""; }
/**
 * What the ruler writes beside the markers: [{ x, text }], in order. A name ends before the next marker; where there is no room, or another marker stands at the same place, only the mark is left and its tip has the name.
 */
export function namesOf(ctx, g, markers) {
	const list = [...markers].sort((a, b) => a.at - b.at), out = []; let last = -1;
	for (const [i, m] of list.entries()) { if (!m.name || m.at === last) continue; last = m.at; const x = xOf(g, m.at) + 6; if (x > g.w) break; const next = list.slice(i + 1).find((o) => o.at > m.at), text = next ? shortTo(ctx, m.name, xOf(g, next.at) - 8 - x) : m.name; if (text) out.push({ x, text }); } return out;
}
/**
 * All that changes only with the document, the zoom or the scrolling. `v`: { lay, g, fps, dpr, col, font, timecode, length (samples of the animation), workArea [a, b], markers [{ at, name, length }], keys { all, chosen, marks: the markers } (samples, in order), guides: whether they run down through the tracks,
 * waves: false hides the waveforms, selection, silent: Set of tracks that aren't heard, focus: a track's id, lanes: Map(track -> key), line, hover, dot, audioFor(file) }.
 * `bands`: only these stretches of height of the tracks, [[from, to], ...]; the rest stays as it was painted before.
 */
export function paint(ctx, v, bands = null) {
	const { g, col, lay, dpr } = v; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.font = `11px ${v.font}`; const marks = ticksOf(g, v.fps, v.timecode);
	if (bands) { for (const [from, to] of bands) paintRows(ctx, v, marks, from, to); return; }
	ctx.clearRect(0, 0, g.w + 1, FLOOR); paintRows(ctx, v, marks, FLOOR, g.h);
	// ruler
	ctx.fillStyle = col.ruler; ctx.fillRect(0, 0, g.w, FLOOR); ctx.textBaseline = "middle"; ctx.textAlign = "center";
	for (const t of marks) { ctx.fillStyle = col.tick; ctx.globalAlpha = t.inside ? .6 : 1; const x = crisp(t.x, dpr), h = t.big ? 7 : 4; ctx.fillRect(x, 19 - h, 1, h); if (t.text !== null) { ctx.fillStyle = col.label; ctx.fillText(t.text, x, 6.5); } } ctx.globalAlpha = 1;
	const a = sOf(g, 0), wa = xOf(g, v.workArea[0]), wz = xOf(g, v.workArea[1]); ctx.fillStyle = col.wa; ctx.fillRect(wa, 24, Math.max(1, wz - wa), 7); ctx.fillStyle = col.waEnd; ctx.fillRect(wa, 24, 3, 7); ctx.fillRect(wz - 3, 24, 3, 7);
	ctx.textAlign = "left"; for (const m of v.markers) { const x = xOf(g, m.at); if (x > g.w + 8 || xOf(g, m.at + m.length) < -200) continue; ctx.fillStyle = col.marker; if (m.length > 0) { ctx.globalAlpha = .4; ctx.fillRect(x, 20, m.length * g.px, 2); ctx.globalAlpha = 1; } ctx.beginPath(); ctx.moveTo(x - 4, 12); ctx.lineTo(x + 4, 12); ctx.lineTo(x + 4, 17); ctx.lineTo(x, 22); ctx.lineTo(x - 4, 17); ctx.fill(); }
	for (const n of namesOf(ctx, g, v.markers)) { ctx.fillStyle = col.ruler; ctx.fillRect(n.x - 1, 12, ctx.measureText(n.text).width + 3, 8); ctx.fillStyle = col.label; ctx.fillText(n.text, n.x, 17); } // the ticks would run through the letters
	// the picture's keyframes, those of the chosen rows on top of the others
	ctx.fillStyle = col.line; ctx.fillRect(0, RULER - 1, g.w, 1); ctx.fillRect(0, FLOOR - 1, g.w, 1);
	for (const [list, colour, r] of FLOOR > RULER ? [[v.keys.all, col.key, 2.5], [v.keys.chosen, col.keyOn, 3.5]] : []) { ctx.fillStyle = colour; let last = -9; ctx.beginPath(); for (let i = firstFrom(list, a - 10 / g.px); i < list.length; i++) { const x = xOf(g, list[i]), y = RULER + (KEYS - 1) / 2; if (x > g.w + 5) break; if (x - last < 1) continue; last = x; ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); } ctx.fill(); }
}
/** The tracks between two heights of the canvas, with all that lies on them. */
function paintRows(ctx, v, marks, from, to) {
	const { g, col, lay, dpr } = v, zero = xOf(g, 0), end = xOf(g, v.length), a = sOf(g, 0), z = sOf(g, g.w), top = Math.max(FLOOR, Math.floor(from * dpr) / dpr), low = Math.ceil(to * dpr) / dpr; if (low <= top) return;
	ctx.clearRect(0, top, g.w + 1, low - top); // the last pixels are only partly covered: nothing of the picture before may shine through them
	ctx.save(); ctx.beginPath(); ctx.rect(0, top, g.w + 1, low - top); ctx.clip(); ctx.fillStyle = col.bg; ctx.fillRect(0, top, g.w, Math.min(low, g.h) - top);
	const rows = lay.rows.filter((row) => { const y = rowTop(g, row); return y <= low + EDGE && y + row.height >= top - EDGE; });
	for (const row of rows) {
		const y = rowTop(g, row); ctx.fillStyle = row.track.kind === "bus" ? col.bus : row.track.id === v.focus ? col.focus : col.row; ctx.fillRect(0, y, g.w, row.height - 1); ctx.fillStyle = col.line; ctx.fillRect(0, y + row.height - 1, g.w, 1);
	}
	// lines of the ruler go on faintly through the tracks
	ctx.fillStyle = col.line; for (const t of marks) if (t.big) ctx.fillRect(crisp(t.x, dpr), FLOOR, 1, Math.min(g.h, FLOOR + lay.total - g.y) - FLOOR);
	for (const row of rows) {
		const y = rowTop(g, row), seen = clipsIn(row, a, z);
		for (const c of seen) if (!v.selection.has(c.id)) paintClip(ctx, v, row, c, boxOf(g, row, c)); for (const c of seen) if (v.selection.has(c.id)) paintClip(ctx, v, row, c, boxOf(g, row, c));
		const key = v.lanes.get(row.track.id); if (key) paintLine(ctx, g, laneBox(g, row), key, row.track, 0, Math.max(v.length, lay.end, z), key === "pan" ? col.pan : col.sel, { dot: v.dot?.track === row.track.id ? v.dot.point : -1, dpr });
		if (row.track.lock) { ctx.strokeStyle = col.outside; ctx.lineWidth = 2; ctx.beginPath(); for (let x = -row.height; x < g.w; x += 12) { ctx.moveTo(x, y + row.height); ctx.lineTo(x + row.height, y); } ctx.save(); ctx.clip(new Path2D(`M0 ${y}H${g.w}V${y + row.height}H0Z`)); ctx.stroke(); ctx.restore(); }
	}
	if (v.guides) for (const [list, colour] of [[v.keys.all, col.guide], [v.keys.marks, col.guideMark]]) { ctx.fillStyle = colour; for (const x of guidesOf(g, list)) ctx.fillRect(crisp(x, dpr), FLOOR, 1 / dpr, g.h); }
	ctx.fillStyle = col.outside; if (zero > 0) ctx.fillRect(0, FLOOR, zero, g.h); if (end < g.w) ctx.fillRect(Math.max(0, end), FLOOR, g.w, g.h);
	ctx.restore();
}
const EDGE = 8; // no line of a row reaches farther out of it
/**
 * Moves the painted tracks up by `dy` (down when it is negative) and gives the stretches that have to be painted then; null when that can't be done in whole pixels: paint everything. The lowest two pixels are painted
 * again too, because the picture's edge may lie inside of one.
 */
export function shiftRows(ctx, g, dpr, dy) {
	if (!Number.isInteger(dpr)) return null; // at 125 or 150 % shapes start between two pixels, and their smooth edges come out differently when only a part is painted
	const c = ctx.canvas, whole = (v) => Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : null, top = whole(FLOOR * dpr), d = whole(dy * dpr), room = c.height - top, long = Math.abs(d); if (top === null || d === null || long >= room) return null; if (d === 0) return [];
	const to = top + Math.max(-d, 0); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath(); ctx.rect(0, to, c.width, room - long); ctx.clip(); ctx.globalCompositeOperation = "copy"; ctx.drawImage(c, 0, top + Math.max(d, 0), c.width, room - long, 0, to, c.width, room - long); ctx.restore();
	return d > 0 ? [[g.h - dy - 2, g.h]] : [[FLOOR, FLOOR - dy], [g.h - 2, g.h]];
}
/** The value of a sorted list next to `s`, when it is no farther than `within`; else null. */
export function nearest(list, s, within = Infinity) { const i = firstFrom(list, s), a = list[i - 1], b = list[i], v = a === undefined ? b : b === undefined || s - a <= b - s ? a : b; return v === undefined || Math.abs(v - s) > within ? null : v; }
/** Where guide lines of the picture's keyframes go: those in the window, and where they crowd only one for each few pixels. */
export function guidesOf(g, list, least = 4) { const out = []; let last = -Infinity; for (let i = firstFrom(list, sOf(g, -1)); i < list.length; i++) { const x = xOf(g, list[i]); if (x > g.w) break; if (x - last >= least) { out.push(x); last = x; } } return out; }
function firstFrom(list, s) { let lo = 0, hi = list.length; while (lo < hi) { const m = lo + hi >> 1; if (list[m] < s) lo = m + 1; else hi = m; } return lo; }

/** The strip under the keyframes (sound-lane.js): the tracks and their clips, nothing else; `v` as for paint. */
export function paintStrip(ctx, v) {
	const { g, col, lay, dpr } = v; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = col.bg; ctx.fillRect(0, 0, g.w, g.h); ctx.font = `11px ${v.font}`; const a = sOf(g, 0), z = sOf(g, g.w), zero = xOf(g, 0), end = xOf(g, v.length);
	for (const row of lay.rows) {
		const y = rowTop(g, row); if (y > g.h || y + row.height < 0) continue; ctx.fillStyle = col.row; ctx.fillRect(0, y, g.w, row.height - 1); ctx.fillStyle = col.line; ctx.fillRect(0, y + row.height - 1, g.w, 1);
		const seen = clipsIn(row, a, z); for (const on of [false, true]) for (const c of seen) if (v.selection.has(c.id) === on) paintClip(ctx, v, row, c, boxOf(g, row, c));
	}
	ctx.fillStyle = col.outside; if (zero > 0) ctx.fillRect(0, 0, zero, g.h); if (end < g.w) ctx.fillRect(Math.max(0, end), 0, g.w, g.h);
}
/** On top of it: the playhead (`time`, null for none), what is dragged in, the box that chooses, and what a dragged sound snaps to. */
export function paintStripOver(ctx, v) {
	const { g, col, dpr } = v; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, g.w, g.h); ctx.font = `11px ${v.font}`; if (v.coming) paintComing(ctx, v, v.coming, 0);
	if (v.time !== null) { const x = xOf(g, v.time); if (x >= 0 && x <= g.w) { ctx.fillStyle = col.cti; ctx.fillRect(crisp(x, dpr), 0, 1, g.h); } }
	if (v.box) paintBox(ctx, v, 0); if (v.snap) paintSnap(ctx, v, 0, 2);
}
function paintBox(ctx, { g, col, box }, floor) { const x = xOf(g, Math.min(box.a, box.b)), w = Math.abs(box.b - box.a) * g.px, y = Math.max(floor, FLOOR + Math.min(box.ya, box.yb) - g.y), h = FLOOR + Math.max(box.ya, box.yb) - g.y - y; ctx.globalAlpha = .14; ctx.fillStyle = col.sel; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1; ctx.strokeStyle = col.sel; ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, w, h); }
/** The line something snapped to, from the height `top` on, and at the height `y` what it is in words. */
function paintSnap(ctx, { g, col, dpr, snap }, top, y) {
	const x = crisp(xOf(g, snap.at), dpr); ctx.fillStyle = col.snap; ctx.fillRect(x, top, 1, g.h); const w = ctx.measureText(snap.text).width + 10, tx = x + 4 + w > g.w ? x - 4 - w : x + 4; ctx.beginPath(); ctx.roundRect(tx, y, w, 16, 4); ctx.fill(); ctx.fillStyle = col.snapText; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(snap.text, tx + 5, y + 8.5);
}
const NONE = new Set();
/**
 * What is about to be put down (sound-coming.js), below the height `floor`: the clips as they will be, in a dashed frame, a new track with its row. A sound that can't be looked into yet has no length and no waveform here, only the line of its hit and
 * a band that fades out, so that nobody takes it for a clip; `whole`: over all tracks, because the track is chosen when the length is known.
 */
function paintComing(ctx, v, t, floor) {
	const { g, col, dpr } = v; ctx.save(); ctx.beginPath(); ctx.rect(0, floor, g.w, g.h - floor); ctx.clip();
	if (t.open) {
		const row = t.track ? v.lay?.byTrack.get(t.track) : null, x = xOf(g, t.at), y = t.whole ? floor : row ? rowTop(g, row) + 1 : t.y, h = t.whole ? g.h - floor : row ? row.height - 3 : 40, said = t.text ? ctx.measureText(t.text).width : 0, w = Math.max(160, said + 60), tx = clamp(x + 8, 8, Math.max(8, g.w - said - 8)), band = ctx.createLinearGradient(x, 0, x + w, 0);
		if (t.fresh && !t.whole) { ctx.fillStyle = col.focus; ctx.fillRect(0, y, g.w, h); }
		band.addColorStop(0, col.ghost); band.addColorStop(1, "transparent"); ctx.globalAlpha = .45; ctx.fillStyle = band; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1; ctx.fillStyle = col.hit; ctx.fillRect(crisp(x, dpr), y, 1, h);
		if (said) { ctx.fillStyle = col.bg; ctx.beginPath(); ctx.roundRect(tx - 5, y + h / 2 - 9, said + 10, 18, 5); ctx.fill(); ctx.fillStyle = col.name; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(t.text, tx, y + h / 2 + .5); }
	} else {
		const lay = layoutOf(t.sound), row = lay.byTrack.get(t.track), y = row ? rowTop(g, row) : 0;
		if (row && t.fresh) { ctx.fillStyle = col.focus; ctx.fillRect(0, y, g.w, row.height - 1); ctx.fillStyle = col.line; ctx.fillRect(0, y + row.height - 1, g.w, 1); }
		for (const c of t.clips) { const b = boxOf(g, row, c); paintClip(ctx, { ...v, lay, selection: NONE, silent: NONE, hover: null, dot: null, audioFor: t.audioFor }, row, c, b); ctx.strokeStyle = col.ghost; ctx.lineWidth = 1.5; ctx.setLineDash([5, 3]); ctx.strokeRect(b.x + .75, b.y + .75, Math.max(1, b.right - b.x - 1.5), b.h - 1.5); ctx.setLineDash([]); }
	}
	ctx.restore();
}

/** What moves without the document: the playhead, the frame of a selection, the line something snapped to, and what is about to be dropped. */
export function paintOver(ctx, v) {
	const { g, col, dpr } = v; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, g.w, g.h); ctx.font = `11px ${v.font}`;
	if (v.ghosts) for (const h of v.ghosts) if (h.coming) paintComing(ctx, v, h.coming, FLOOR); else { const x = xOf(g, h.at), w = Math.max(2, h.length * g.px), y = Math.max(h.y, FLOOR); ctx.globalAlpha = .35; ctx.fillStyle = col.ghost; ctx.fillRect(x, y, w, h.h); ctx.globalAlpha = 1; ctx.strokeStyle = col.ghost; ctx.setLineDash([4, 3]); ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, w - 1, h.h - 1); ctx.setLineDash([]); if (h.hit > 0) ctx.fillRect(x + h.hit * g.px, y, 1, h.h); if (h.text) { ctx.fillStyle = col.label; ctx.textBaseline = "middle"; ctx.fillText(h.text, Math.max(x, 0) + 5, y + 8); } }
	if (v.guide !== null && v.guide !== undefined) { ctx.fillStyle = col.keyOn; ctx.globalAlpha = .8; ctx.fillRect(crisp(xOf(g, v.guide), dpr), RULER, 1, g.h); ctx.globalAlpha = 1; }
	if (v.box) paintBox(ctx, v, FLOOR);
	const px = xOf(g, v.time); if (px >= -8 && px <= g.w + 8) { const x = crisp(px, dpr); ctx.fillStyle = col.cti; ctx.fillRect(x, 18, 1, g.h); ctx.beginPath(); ctx.moveTo(px - 5, 9); ctx.lineTo(px + 6, 9); ctx.lineTo(px + 6, 15); ctx.lineTo(px + .5, 21); ctx.lineTo(px - 5, 15); ctx.fill(); }
	if (v.cut !== null && v.cut !== undefined) { ctx.fillStyle = col.bad; const x = crisp(xOf(g, v.cut.at), dpr); ctx.fillRect(x, v.cut.y ?? FLOOR, 1, v.cut.h ?? g.h); }
	if (v.snap) paintSnap(ctx, v, RULER, v.ghosts?.some((h) => h.coming) ? RULER - 18 : FLOOR + 3); // its words are in the ruler while a sound is dragged in: the first track shows its name there
}
