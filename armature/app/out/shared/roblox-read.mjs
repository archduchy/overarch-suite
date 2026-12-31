// A KeyframeSequence of Roblox read back (docs/140-contract.md, 8): from an .rbxmx file, or from what our text gave in an open place. Everything in it comes from outside: it is checked, counted and measured before it is used.
// Gives where the six parts are at every frame, so that the importer of world frames makes the keys. Pure.
import { JOINTS, assemble, ways, quat, matrix } from "./roblox.mjs";
export const LIMITS = { text: 40 * 1024 * 1024, depth: 60, items: 500000, frames: 20000, seconds: 60, marks: 2000, found: 200, letters: 100 };
const fail = (t) => { throw new Error(t); }, PARTS = JOINTS.map((j) => j.part), STILL = { p: [0, 0, 0], q: [1, 0, 0, 0] };
const said = (v, most = LIMITS.letters) => typeof v === "string" ? v.replace(/[\s\0-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, most) : "";

/** One animation as { name, loop, priority, frames: [[time, { part: [x, y, z, r00…r22, style, direction, weight] }, [[name, value]]]] }, checked: { name, loop, priority, length, times, parts: { part: [{ t, p, q, style, way }] }, marks, others }. */
export function checked(s) {
	if (s === null || typeof s !== "object" || !Array.isArray(s.frames)) fail("this is no animation"); const name = said(s.name) || "Animation", who = `“${name}”`;
	if (!s.frames.length) fail(`${who} has no keyframes`); if (s.frames.length > LIMITS.frames) fail(`${who} has more than ${LIMITS.frames.toLocaleString("en-US")} keyframes`);
	const parts = {}, marks = [], others = new Set(), list = s.frames.map((f, i) => { if (!Array.isArray(f) || typeof f[0] !== "number" || !(f[0] >= 0 && f[0] <= 1e5)) fail(`${who}: keyframe ${i + 1} has no time`); return f; }).sort((a, b) => a[0] - b[0]);
	for (const [t, poses, events] of list) {
		for (const [part, v] of Object.entries(poses && typeof poses === "object" ? poses : {})) {
			if (!PARTS.includes(part)) { if (part !== "HumanoidRootPart" && others.size < 40) others.add(said(part)); continue; }
			if (!Array.isArray(v) || v.length !== 15 || !v.every((x) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 1e6)) fail(`${who}: the pose of ${part} at ${t} s can't be read`); if (v[14] <= 0) continue;
			const r = v.slice(3, 12), det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]); if (Math.abs(det - 1) > .01) fail(`${who}: the pose of ${part} at ${t} s is no turn`);
			const l = parts[part] ??= [], k = { t, p: v.slice(0, 3), q: quat(r), style: v[12], way: v[13] }; if (l.length && l.at(-1).t === t) l[l.length - 1] = k; else l.push(k);
		}
		for (const e of Array.isArray(events) ? events : []) { if (marks.length >= LIMITS.marks) fail(`${who} has more than ${LIMITS.marks} events`); if (Array.isArray(e)) marks.push({ t, name: said(e[0]) || "Marker", note: said(e[1], 1000) }); }
	}
	if (!Object.keys(parts).length) fail(`${who} moves none of the six parts of an R6 character${others.size ? ` (it has ${[...others].slice(0, 6).join(", ")}): an R15 animation or one of another rig can't become an R6 one` : ""}`);
	if ("Torso" in parts === false && others.has("LowerTorso")) fail(`${who} is for R15 characters; Armature animates R6 ones`);
	const from = list[0][0], length = list.at(-1)[0] - from; if (length > LIMITS.seconds) fail(`${who} is ${Number(length.toFixed(1))} s long; at most ${LIMITS.seconds} s can be read`);
	for (const l of Object.values(parts)) for (const k of l) k.t -= from; for (const m of marks) m.t -= from;
	return { name, loop: s.loop === true, priority: Number.isInteger(s.priority) ? s.priority : null, length, times: [...new Set(list.map((f) => f[0] - from))], parts, marks, others: [...others] };
}

const bounce = (k) => { const n = 7.5625, d = 2.75; if (k < 1 / d) return n * k * k; if (k < 2 / d) return n * (k -= 1.5 / d) * k + .75; if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + .9375; return n * (k -= 2.625 / d) * k + .984375; };
/** Eases towards the end of the way, slowest there. */
const SLOW_END = { 2: (k) => k <= 0 ? 0 : k >= 1 ? 1 : 2 ** (-10 * k) * Math.sin((k - .075) * 2 * Math.PI / .3) + 1, 3: (k) => 1 - (1 - k) ** 3, 4: bounce, 5: (k) => 1 - (1 - k) ** 3 };
/**
 * How far it is between two poses. Enum.PoseEasingStyle: 0 Linear, 1 Constant, 2 Elastic, 3 Cubic, 4 Bounce, 5 CubicV2; Enum.PoseEasingDirection: 0 In, 1 Out, 2 InOut. All measured in Studio (tools/roblox/eases.luau,
 * tools/tests/claude-roblox.cjs): In and Out stand the other way round than their names say for Constant and Cubic alone; InOut of Bounce is In twice, that of Elastic swings slower.
 */
export function eased(style, way, k) {
	if (style === 1) return way === 1 ? k < 1 ? 0 : 1 : way === 2 ? k < .5 ? 0 : 1 : k > 0 ? 1 : 0; const f = SLOW_END[style]; if (!f) return k;
	const out = f, into = (x) => 1 - f(1 - x); if (way !== 2) return (way === 0) === (style === 3) ? out(k) : into(k); if (k <= 0 || k >= 1) return k <= 0 ? 0 : 1;
	if (style === 2) { const w = Math.sin((20 * k - 11.125) * 2 * Math.PI / 4.5) / 2; return k < .5 ? -(2 ** (20 * k - 10)) * w : 2 ** (10 - 20 * k) * w + 1; }
	return k < .5 ? into(2 * k) / 2 : .5 + (style === 4 ? into : out)(2 * k - 1) / 2;
}
/** (seconds) => where the parts are, as `world` of sample_pose gives it, the character standing at the origin. */
export function player(a) {
	const root = { p: [0, 3, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, gaps = a.times.slice(1).map((t, i) => t - a.times[i]), even = gaps.length > 0 && gaps.every((g) => Math.abs(g - gaps[0]) < 1e-4), made = new Map();
	const at = (l, t) => {
		if (!l) return STILL; let n = 0, b = l.length - 1; while (n < b) { const m = n + b + 1 >> 1; if (l[m].t <= t + 1e-9) n = m; else b = m - 1; } const x = l[n], y = l[n + 1]; if (!y || t <= x.t) return x;
		const k = eased(x.style, x.way, (t - x.t) / (y.t - x.t)); let w = made.get(x); if (!w) made.set(x, w = ways(x.q, y.q)[even ? 0 : 1]); return { p: x.p.map((v, i) => v + (y.p[i] - v) * k), q: w(k) };
	};
	return (t) => assemble(JOINTS.map((j) => { const { p, q } = at(a.parts[j.part], t); return { p, r: matrix(q) }; }), root);
}
/** The world frames the importer takes, at `fps`; the last frame is at or just after the end. */
export function framesOf(a, fps = 60) { const at = player(a), n = Math.max(1, Math.ceil(a.length * fps - 1e-6)); return { name: a.name, fps, frames: Array.from({ length: n + 1 }, (_, i) => Object.fromEntries(Object.entries(at(Math.min(a.length, i / fps))).map(([part, { p, r }]) => [part, [...p, ...r]]))) }; }

const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }, plain = (s) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,4});/gi, (all, e) => { if (e[0] !== "#") return ENTITY[e] ?? all; const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : ""; });
const CF = ["X", "Y", "Z", "R00", "R01", "R02", "R10", "R11", "R12", "R20", "R21", "R22"], OURS = new Set(["KeyframeSequence", "Keyframe", "Pose", "KeyframeMarker"]);
/** Every KeyframeSequence of an .rbxmx (or .rbxlx) file: [{ name, where, read() }], read() giving what `checked` gives. Only tags, no other XML: a document type or an entity of its own is refused. */
export function fromXml(text) {
	if (text.length > LIMITS.text) fail("this file is larger than 40 MB"); if (text.startsWith("<roblox!")) fail("this is a binary Roblox file (.rbxm). In Studio, save it as .rbxmx: right-click it > Save to File…, and pick Roblox XML Model Files");
	if (!/^\s*(<\?xml[^>]*>\s*)?<roblox[\s>]/.test(text.slice(0, 2000))) fail("this is no Roblox model file (.rbxmx)");
	const tag = /(<!\[CDATA\[)|<(\/?)([A-Za-z][\w.-]*)((?:\s+[\w:.-]+\s*=\s*"[^"<]*")*)\s*(\/?)>/g, open = [], found = []; let items = 0, m, last = 0, held = "", prop = null, field = null;
	const put = (o, name, v) => { if (OURS.has(o.cls) || name === "Name") o.props[name] = v; };
	/** What stands between two tags. Text in a CDATA part is only text, whatever it says. */
	const between = (to) => { const s = text.slice(last, to); if (/<!(DOCTYPE|ENTITY)/i.test(s)) fail("this file defines things of its own, which no Roblox file does"); return s; };
	while ((m = tag.exec(text))) {
		const s = between(m.index); if (prop) held += plain(s); last = tag.lastIndex; if (m[1]) { const end = text.indexOf("]]>", last); if (end < 0) fail("this file is broken: it ends too early"); if (prop) held += text.slice(last, end); last = tag.lastIndex = end + 3; continue; } const [, , shut, name, given, alone] = m, top = open.at(-1);
		if (name === "Item") {
			if (shut) { const o = open.pop(); if (!o) fail("this file is broken: something ends that never began"); if (o.cls === "KeyframeSequence") { if (found.length >= LIMITS.found) fail(`this file has more than ${LIMITS.found} animations`); found.push(o); } prop = null; continue; }
			if (++items > LIMITS.items) fail("this file has too many things in it"); if (open.length >= LIMITS.depth) fail("this file is nested too deep");
			const o = { cls: / class="([^"]*)"/.exec(given)?.[1] ?? "", props: {}, kids: [], up: top ?? null }; if (OURS.has(o.cls) && top && OURS.has(top.cls)) top.kids.push(o); if (!alone) open.push(o); prop = null; continue;
		}
		if (!top || name === "Properties") continue; const known = / name="([^"]*)"/.exec(given)?.[1];
		if (!prop) { if (!shut && !alone && known !== undefined) { prop = { tag: name, name: known, of: name === "CoordinateFrame" ? {} : null }; held = ""; } continue; }
		if (shut && name === prop.tag) { put(top, prop.name, prop.of ?? held); prop = null; continue; } if (prop.of) { if (!shut) { field = name; held = ""; } else if (name === field) { prop.of[name] = Number(held.trim() || NaN); field = null; } }
	}
	between(); if (open.length) fail("this file is broken: it ends too early");
	const number = (v, d) => { const n = v === undefined ? d : Number(String(v).trim()); return Number.isFinite(n) ? n : NaN; }, poses = (l, into) => { for (const p of l) if (p.cls === "Pose") { const c = p.props.CFrame ?? {}; into[p.props.Name ?? ""] = [...CF.map((k) => c[k] ?? NaN), number(p.props.EasingStyle, 0), number(p.props.EasingDirection, 0), number(p.props.Weight, 1)]; poses(p.kids, into); } return into; };
	const where = (o) => { const l = []; for (let u = o.up; u; u = u.up) l.unshift(said(u.props.Name) || u.cls); return l.join("."); };
	return found.map((o) => ({ name: said(o.props.Name) || "Animation", where: where(o), read: () => checked({ name: o.props.Name, loop: String(o.props.Loop).trim() === "true", priority: number(o.props.Priority, NaN), frames: o.kids.filter((k) => k.cls === "Keyframe").map((k) => [number(k.props.Time, 0), poses(k.kids, Object.create(null)), k.kids.filter((x) => x.cls === "KeyframeMarker").map((x) => [x.props.Name, x.props.Value])]) }) }));
}
