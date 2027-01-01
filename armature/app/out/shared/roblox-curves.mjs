// The other kind of Roblox animation, CurveAnimation: every part has curves of its own, one per axis, each with its own keys. Pure. Measured in Studio (docs/roblox.md, "Curves"; tools/roblox/curves.luau).
import { quat, matrix } from "./roblox.mjs";
/** Enum.KeyInterpolationMode. A key's mode counts for the way from it to the next one. */
export const MODE = { constant: 0, linear: 1, cubic: 2 };
/** How far a cubic way is at k of 1 (d seconds long), from v to w, leaving with slope a and arriving with slope b (per second). A slope that isn't set is 0. */
const cubic = (v, w, a, b, d, k) => { const s = k * k, c = s * k; return (2 * c - 3 * s + 1) * v + (c - 2 * s + k) * d * a + (3 * s - 2 * c) * w + (c - s) * d * b; };
/** The last key at or before t. */
const before = (l, t) => { let a = 0, b = l.length - 1; while (a < b) { const m = a + b + 1 >> 1; if (l[m].t <= t + 1e-9) a = m; else b = m - 1; } return a; };
const along = (x, y, t, from, to) => { const d = y.t - x.t, k = (t - x.t) / d; return x.mode === MODE.constant ? from : x.mode === MODE.cubic ? cubic(from, to, x.right, y.left, d, k) : from + (to - from) * k; };
/** One axis at t. An axis without keys stays 0. */
export function valueAt(l, t) { if (!l.length) return 0; const n = before(l, t), x = l[n], y = l[n + 1]; return !y || t <= x.t ? x.v : along(x, y, t, x.v, y.v); }
/** An even turn from a to b, the short way. */
function turned(a, b, k) { let c = a.reduce((s, v, i) => s + v * b[i], 0), g = 1; if (c < 0) { c = -c; g = -1; } let x = 1 - k, y = k; if (c < 1 - 1e-9) { const h = Math.acos(c), s = Math.sin(h); x = Math.sin((1 - k) * h) / s; y = Math.sin(k * h) / s; } const q = a.map((v, i) => v * x + b[i] * y * g), n = Math.hypot(...q); return q.map((v) => v / n); }
/** A curve of whole turns at t. */
export function turnAt(l, t) { const n = before(l, t), x = l[n], y = l[n + 1]; return !y || t <= x.t ? x.q : turned(x.q, y.q, along(x, y, t, 0, 1)); }
const times = (a, b) => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
/** Enum.RotationOrder by its number: the order the three turns are multiplied in. */
const ORDER = ["XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX"];
export const orders = ORDER.length;
/** Three angles (radians) as one turn. */
export function byAngles(v, order) { let q = [1, 0, 0, 0]; for (const c of ORDER[order]) { const i = "XYZ".indexOf(c), h = v[i] / 2, one = [Math.cos(h), 0, 0, 0]; one[i + 1] = Math.sin(h); q = times(q, one); } return q; }
/** A part's place and turn at t. c: { p: [x, y, z] or null, e: [x, y, z] and order, or q }, each a list of keys. */
export const poseOf = (c, t) => ({ p: c.p ? c.p.map((l) => valueAt(l, t)) : [0, 0, 0], q: c.q ? turnAt(c.q, t) : c.e ? byAngles(c.e.map((l) => valueAt(l, t)), c.order) : [1, 0, 0, 0] });

/**
 * The turn in nine numbers, as { q, bent }, or null when it is none (it makes things larger, smaller or mirrors them). bent: its three rows aren't each of length 1 and at right angles, so it also stretches or skews; then it is the
 * nearest real turn (the mean of the matrix and its turned-over inverse, again and again, comes to it).
 */
export function turnOf(r) {
	const cross = (m) => [m[4] * m[8] - m[5] * m[7], m[5] * m[6] - m[3] * m[8], m[3] * m[7] - m[4] * m[6], m[2] * m[7] - m[1] * m[8], m[0] * m[8] - m[2] * m[6], m[1] * m[6] - m[0] * m[7], m[1] * m[5] - m[2] * m[4], m[2] * m[3] - m[0] * m[5], m[0] * m[4] - m[1] * m[3]], size = (m, c) => m[0] * c[0] + m[1] * c[1] + m[2] * c[2];
	if (!(Math.abs(size(r, cross(r)) - 1) <= .01)) return null; const row = (i, j) => r[i * 3] * r[j * 3] + r[i * 3 + 1] * r[j * 3 + 1] + r[i * 3 + 2] * r[j * 3 + 2]; if ([0, 1, 2].every((i) => Math.abs(Math.sqrt(row(i, i)) - 1) <= .01 && Math.abs(row(i, (i + 1) % 3)) <= .01)) return { q: quat(r), bent: false };
	let m = r; for (let n = 0; n < 100; n++) { const c = cross(m), d = size(m, c), next = m.map((v, i) => (v + c[i] / d) / 2), off = Math.max(...next.map((v, i) => Math.abs(v - m[i]))); m = next; if (!(off < Infinity)) return null; if (off < 1e-12) return { q: quat(m), bent: true }; } return null;
}

const number = (v, most = 1e6) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= most;
/** Keys as they come from outside, [time, value, mode, slope in, slope out] (a turn has nine numbers as its value; null or false: no slope of its own), checked and in order. */
export function keysOf(raw, whole, no) {
	if (!Array.isArray(raw)) no(); const out = [];
	for (const k of raw) {
		if (!Array.isArray(k) || k.length !== 5 || !number(k[0], 1e5) || k[0] < 0 || ![0, 1, 2].includes(k[2]) || ![k[3], k[4]].every((v) => v === null || v === false || number(v, 1e9))) no(); const key = { t: k[0], mode: k[2], left: k[3] || 0, right: k[4] || 0 };
		if (!whole) { if (!number(k[1])) no(); key.v = k[1]; } else { const r = k[1]; if (!Array.isArray(r) || r.length !== 9 || !r.every((v) => number(v, 2))) no(); const q = turnOf(r); if (!q) no(); key.q = q.q; if (q.bent) key.bent = true; }
		out.push(key);
	}
	out.sort((a, b) => a.t - b.t); return out.filter((k, i) => i === out.length - 1 || out[i + 1].t - k.t > 1e-9);
}

/** Letters of an event that are read; what is kept of them is far less. */
const TEXT = 8000;
/** What a file keeps of one curve: its keys, 2,400 moments to the second. cls: FloatCurve, RotationCurve or MarkerCurve. Gives keys as `keysOf` takes them; of a MarkerCurve [time, text]. */
export function fromBytes(cls, b, most) {
	const no = () => { throw new Error("a curve in this file can't be read: it is broken, or of a newer kind than Armature knows"); }, view = new DataView(b.buffer, b.byteOffset, b.byteLength), turn = cls === "RotationCurve", marks = cls === "MarkerCurve"; let at = 8;
	if (b.length < 8 || view.getUint32(0, true) !== (turn ? 1 : 2)) no(); const n = view.getUint32(4, true), one = turn ? 25 : marks ? 1 : 14; if (n > most) throw new Error(marks ? "an animation in this file has too many events" : "a curve in this file has too many keys"); if (at + n * (one + 4) + 8 > b.length) no(); const f = (i) => view.getFloat32(at + i, true), out = [];
	const utf = new TextDecoder(); for (let i = 0; i < n; i++) {
		if (marks) { const end = b.indexOf(0, at); if (end < 0) no(); out.push([0, utf.decode(b.subarray(at, Math.min(end, at + TEXT)))]); at = end + 1; continue; }
		const mode = turn ? b[at] & 3 : b[at], set = turn ? b[at] >> 2 : b[at + 1], left = set & 1, right = set & 2;
		if (turn) { const [x, y, z, w] = [1, 5, 9, 13].map(f); out.push([0, matrix(unit([w, x, y, z], no)), mode, left ? f(17) : null, right ? f(21) : null]); } else out.push([0, f(2), mode, left ? f(6) : null, right ? f(10) : null]); at += one;
	}
	if (b.length !== at + 8 + n * 4 || view.getUint32(at, true) !== 1 || view.getUint32(at + 4, true) !== n) no(); at += 8; for (let i = 0; i < n; i++) out[i][0] = view.getInt32(at + i * 4, true) / 2400; return out;
}
const unit = (q, no) => { const n = Math.hypot(...q); if (!(Math.abs(n - 1) < .01)) no(); return q.map((v) => v / n); };
