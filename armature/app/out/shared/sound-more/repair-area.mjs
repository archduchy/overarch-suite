// The chosen area of a spectral repair: boxes, drawn outlines, brush strokes and lines of harmonics over time (samples of the sound) and frequency (Hz). An area is { shapes, soft }; each shape adds to it, or
// takes away with `cut`. Soft edges run inwards: outside of what was drawn nothing is chosen. A mask says how much (0 to 1) of each cell of a frame belongs to it.
import { WINDOWS, binOf, hzOf } from "./repair-fft.mjs";

const { PI, abs, min, max, ceil, floor, cos, log2, sqrt, round } = Math, TOP = 24000, clamp = (v, a, b) => min(b, max(a, v));
export const AREA = { shapes: 24, points: 500, lines: 40, samples: 3600 * 48000 * 4 }, SIZES = [256, 512, 1024, 2048, 4096, 8192, 16384];
/** Frequencies as they lie on the picture: in octaves, or straight. What is drawn on one picture keeps its form on the other. */
export const upOf = (scale, hz) => scale === "log" ? log2(max(10, hz)) : hz, downOf = (scale, y) => scale === "log" ? 2 ** y : y;

const num = (v, a, b, at, fail) => { if (typeof v !== "number" || !(v >= a && v <= b)) fail(`${at} must be a number from ${a} to ${b}`); return v + 0; };
const span = (v, a, b, at, fail) => { if (!Array.isArray(v) || v.length !== 2) fail(`${at} must be [from, to]`); const r = [num(v[0], a, b, at, fail), num(v[1], a, b, at, fail)]; if (!(r[1] > r[0])) fail(`${at} must go upwards`); return r; };
const KEYS = { box: ["t", "f"], lasso: ["scale", "points"], brush: ["scale", "points", "rt", "rf"], lines: ["t", "base", "count", "width"] };
/** An area from anywhere, value by value, or null. `fail` gets a sentence and throws. */
export function checkArea(v, at, fail) {
	if (v === null || v === undefined) return null; if (typeof v !== "object" || Array.isArray(v)) fail(`${at} must be an area or null`); for (const k of Object.keys(v)) if (k !== "shapes" && k !== "soft") fail(`${at}: unknown field ${JSON.stringify(k).slice(0, 60)}`);
	if (!Array.isArray(v.shapes) || !v.shapes.length || v.shapes.length > AREA.shapes) fail(`${at}.shapes must be a list of 1 to ${AREA.shapes}`);
	const shapes = v.shapes.map((s, i) => {
		const w = `${at}.shapes[${i}]`; if (s === null || typeof s !== "object" || Array.isArray(s) || typeof s.kind !== "string" || !Object.hasOwn(KEYS, s.kind)) fail(`${w}.kind must be ${Object.keys(KEYS).join(", ")}`);
		const keys = KEYS[s.kind]; for (const k of Object.keys(s)) if (k !== "kind" && k !== "cut" && !keys.includes(k)) fail(`${w}: unknown field ${JSON.stringify(k).slice(0, 60)}`); if (s.cut !== undefined && typeof s.cut !== "boolean") fail(`${w}.cut must be true or false`);
		const o = { kind: s.kind, ...s.cut && { cut: true } }; if (keys.includes("t")) o.t = span(s.t, 0, AREA.samples, `${w}.t`, fail); if (keys.includes("f")) o.f = span(s.f, 0, TOP, `${w}.f`, fail);
		if (keys.includes("scale")) { if (s.scale !== "log" && s.scale !== "straight") fail(`${w}.scale must be log or straight`); o.scale = s.scale; }
		if (keys.includes("points")) { const least = s.kind === "lasso" ? 3 : 1; if (!Array.isArray(s.points) || s.points.length < least || s.points.length > AREA.points) fail(`${w}.points must be a list of ${least} to ${AREA.points}`); o.points = s.points.map((p, j) => { const q = `${w}.points[${j}]`; if (!Array.isArray(p) || p.length !== 2) fail(`${q} must be [sample, Hz]`); return [num(p[0], 0, AREA.samples, q, fail), num(p[1], 0, TOP, q, fail)]; }); }
		if (s.kind === "brush") { o.rt = num(s.rt, 1, 480000, `${w}.rt`, fail); o.rf = num(s.rf, .001, s.scale === "log" ? 12 : TOP, `${w}.rf`, fail); }
		if (s.kind === "lines") { o.base = num(s.base, 10, TOP, `${w}.base`, fail); o.count = num(s.count, 1, AREA.lines, `${w}.count`, fail); if (!Number.isInteger(o.count)) fail(`${w}.count must be a whole number`); o.width = num(s.width, .5, 4000, `${w}.width`, fail); }
		return o;
	});
	if (shapes[0].cut) fail(`${at}: the first shape can't take away`); return { shapes, soft: v.soft === undefined ? .3 : num(v.soft, 0, 1, `${at}.soft`, fail) };
}
/** From where to where a shape goes: { t: [a, b], f: [a, b] }. */
export function boxOf(s) {
	if (s.kind === "box") return { t: s.t, f: s.f }; if (s.kind === "lines") return { t: s.t, f: [max(0, s.base - s.width / 2), min(TOP, s.base * s.count + s.width / 2)] };
	let a = Infinity, b = -Infinity, lo = Infinity, hi = -Infinity; for (const [t, f] of s.points) { const y = upOf(s.scale, f); a = min(a, t); b = max(b, t); lo = min(lo, y); hi = max(hi, y); } if (s.kind === "brush") { a -= s.rt; b += s.rt; lo -= s.rf; hi += s.rf; }
	return { t: [max(0, a), b], f: [clamp(s.scale === "log" && lo <= upOf("log", 10) ? 0 : downOf(s.scale, lo), 0, TOP), clamp(downOf(s.scale, hi), 0, TOP)] };
}
export function boundsOf(area) { const l = area.shapes.filter((s) => !s.cut).map(boxOf); return { t: [min(...l.map((b) => b.t[0])), max(...l.map((b) => b.t[1]))], f: [min(...l.map((b) => b.f[0])), max(...l.map((b) => b.f[1]))] }; }

/** The window that suits an area: long enough to tell its frequencies from those beside it, short enough to stay inside its time; when both can't be had, in the middle. */
export function sizeFor(area) {
	if (!area) return 2048; let wide = TOP, long = Infinity;
	for (const s of area.shapes) { if (s.cut) continue; const b = boxOf(s); long = min(long, s.kind === "brush" ? max(2 * s.rt, (b.t[1] - b.t[0]) / 2) : b.t[1] - b.t[0]); wide = min(wide, s.kind === "lines" ? s.width : s.kind === "brush" ? s.scale === "log" ? sqrt(max(10, b.f[0]) * max(10, b.f[1])) * (2 ** s.rf - 2 ** -s.rf) : 2 * s.rf : b.f[1] - b.f[0]); }
	const lo = WINDOWS.sharp.wide * 48000 / max(1, wide), hi = max(64, long), n = lo <= hi ? clamp(2048, lo, hi) : sqrt(lo * hi); return clamp(2 ** round(log2(n)), SIZES[0], SIZES.at(-1));
}
/** How far beside an area a change can be felt: in time nothing at all from there on, in frequency 120 dB down. */
export const reachOf = (size) => ({ samples: size / 2, hz: WINDOWS.sharp.wide * 48000 / size });

const wave = (u) => u >= 1 ? 1 : u <= 0 ? 0 : (1 - cos(PI * u)) / 2;
/** How far inside [a, b] x is, with soft edges; an end that is open has none. */
const inside = (x, a, b, soft, openA, openB) => { if (x < a || x > b) return 0; if (!soft) return 1; const h = (b - a) / 2 * soft; return min(openA ? 1 : wave((x - a) / h), openB ? 1 : wave((b - x) / h)); };
/** How much of each cell is chosen, frame by frame. from and to: the frames that hold anything; row(m, out) fills the bins of frame m and gives [first, after the last], or null. */
export class Mask {
	constructor(area, frames) {
		const { size, hop, n, bins } = frames; this.f = frames; this.area = area; this.soft = area?.soft ?? 0; if (!area) { this.from = frames.first; this.to = frames.last; return; }
		this.shapes = area.shapes.map((s) => this.ready(s)); this.one = new Float64Array(bins); this.near = new Float64Array(bins);
		const on = this.shapes.filter((s) => !s.cut); this.from = min(...on.map((s) => s.from)); this.to = max(...on.map((s) => s.to));
	}
	ready(s) {
		const { size, hop, n, bins, first, last } = this.f, b = boxOf(s); let [a, e] = b.t; const o = { ...s }; if (s.t) { const c = (a + e) / 2, h = max((e - a) / 2, hop / 2); a = c - h; e = c + h; } // never so short that it falls between two frames
		o.a = a; o.e = e; o.openA = a <= 0; o.openE = e >= n - 1; o.from = o.openA ? first : ceil(a / hop); o.to = o.openE ? last : floor(e / hop);
		const band = (lo, hi) => { let p = binOf(lo, size), q = binOf(hi, size); const c = (p + q) / 2, h = max((q - p) / 2, .5); p = c - h; q = c + h; return { p, q, k0: max(0, ceil(p)), k1: min(bins, floor(q) + 1), openP: lo <= 0, openQ: hi >= TOP }; };
		if (s.kind === "box") o.bands = [band(...s.f)];
		else if (s.kind === "lines") { o.bands = []; for (let i = 1; i <= s.count && s.base * i - s.width / 2 < TOP; i++) o.bands.push(band(max(0, s.base * i - s.width / 2), min(TOP, s.base * i + s.width / 2))); }
		else {
			o.y = Float64Array.from({ length: bins }, (_, k) => upOf(s.scale, hzOf(k || .5, size))); const ys = s.points.map((p) => upOf(s.scale, p[1])), ts = s.points.map((p) => p[0]), lasso = s.kind === "lasso";
			o.ht = lasso ? max(1, (max(...ts) - min(...ts)) / 2) : max(s.rt, hop / 2); o.hy = lasso ? max(1e-6, (max(...ys) - min(...ys)) / 2) : s.rf; const P = ts.map((t, i) => [t / o.ht, ys[i] / o.hy]); o.edges = []; if (P.length === 1) o.edges.push([...P[0], ...P[0]]); for (let i = 0; i < P.length - (lasso ? 0 : 1); i++) o.edges.push([...P[i], ...P[(i + 1) % P.length]]);
		}
		return o;
	}
	/** The distance of each bin of a row to lines and strokes, in parts of the shape's size, as far as `far`. */
	far(o, T, far, near) {
		const { y, hy, edges } = o, bins = y.length; near.fill(9);
		for (const [t0, y0, t1, y1] of edges) {
			if (T < min(t0, t1) - far || T > max(t0, t1) + far) continue; const lo = (min(y0, y1) - far) * hy, hi = (max(y0, y1) + far) * hy, dt = t1 - t0, dy = y1 - y0, L = dt * dt + dy * dy;
			for (let k = first(y, lo); k < bins && y[k] <= hi; k++) { const Y = y[k] / hy, u = L ? clamp(((T - t0) * dt + (Y - y0) * dy) / L, 0, 1) : 0, d = (T - t0 - u * dt) ** 2 + (Y - y0 - u * dy) ** 2; if (d < near[k] * near[k]) near[k] = sqrt(d); }
		}
	}
	part(o, m, out) {
		const { hop, n, bins } = this.f, { soft } = this, t = clamp(m * hop, 0, n - 1); out.fill(0);
		if (o.bands) { const v = inside(m * hop, o.a, o.e, soft, o.openA, o.openE) || (o.openA && m * hop < o.a || o.openE && m * hop > o.e ? 1 : 0); if (v) for (const b of o.bands) for (let k = b.k0; k < b.k1; k++) out[k] = max(out[k], v * inside(k, b.p, b.q, soft, b.openP, b.openQ)); return; }
		const T = t / o.ht, { near } = this;
		if (o.kind === "brush") { this.far(o, T, 1, near); for (let k = 0; k < bins; k++) if (near[k] < 1) out[k] = soft ? wave((1 - near[k]) / soft) : 1; return; }
		const cross = []; for (const [t0, y0, t1, y1] of o.edges) if (t0 <= T !== t1 <= T) cross.push((y0 + (T - t0) / (t1 - t0) * (y1 - y0)) * o.hy); cross.sort((a, b) => a - b); if (!cross.length) return; if (soft) this.far(o, T, soft, near);
		for (let i = 0; i + 1 < cross.length; i += 2) for (let k = first(o.y, cross[i]); k < bins && o.y[k] <= cross[i + 1]; k++) out[k] = soft ? wave(near[k] / soft) : 1;
	}
	row(m, out) {
		const { bins } = this.f; if (m < this.from || m > this.to) return null; if (!this.area) { out.fill(1); return [0, bins]; } out.fill(0); let any = false;
		for (const o of this.shapes) { if (m < o.from || m > o.to) continue; if (o.cut && !any) continue; this.part(o, m, this.one); if (o.cut) for (let k = 0; k < bins; k++) out[k] = min(out[k], 1 - this.one[k]); else { any = true; for (let k = 0; k < bins; k++) if (this.one[k] > out[k]) out[k] = this.one[k]; } }
		let a = 0, b = bins; while (a < b && !out[a]) a++; while (b > a && !out[b - 1]) b--; return a < b ? [a, b] : null;
	}
}
/** The first place in a rising list with at least v. */
function first(y, v) { let a = 0, b = y.length; while (a < b) { const c = a + b >> 1; if (y[c] < v) a = c + 1; else b = c; } return a; }
