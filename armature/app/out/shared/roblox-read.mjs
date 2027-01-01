// A Roblox animation read back (docs/140-contract.md, 8; docs/roblox.md): a KeyframeSequence or a CurveAnimation, from an .rbxmx or .rbxm file, or from what our text gave in an open place. Everything in it comes from outside: it is
// checked, counted and measured before it is used. Gives where the six parts are at any time; shared/roblox-doc.mjs makes an animation of it. Pure.
import { JOINTS, assemble, ways, matrix } from "./roblox.mjs";
import { isBinary, readBinary } from "./roblox-binary.mjs";
import { fromBytes, keysOf, orders, poseOf, turnOf } from "./roblox-curves.mjs";
/** text, unpacked: the largest Roblox file, and what is in it (bytes); file: the largest of Armature's own (index.js, MAX_FILE); keys: of all animations of a file together, of all parts. */
export const LIMITS = { text: 40 * 1024 * 1024, unpacked: 200 * 1024 * 1024, file: 50 * 1024 * 1024, depth: 60, items: 500000, frames: 20000, keys: 500000, seconds: 60, marks: 2000, found: 200, letters: 100, raw: 8000 };
const fail = (t) => { throw new Error(t); }, PARTS = JOINTS.map((j) => j.part), STILL = { p: [0, 0, 0], q: [1, 0, 0, 0] };
/** A text from outside as it may be shown: in one line, without control characters, cut short (never in the middle of a letter). Of a longer one only the first LIMITS.raw letters are looked at. */
const said = (v, most = LIMITS.letters) => typeof v === "string" ? v.slice(0, LIMITS.raw).replace(/[\s\0-\x1f\x7f-\x9f\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, most).replace(/[\ud800-\udbff]$/, "") : "";

const R15 = ["LowerTorso", "UpperTorso", "LeftUpperArm", "RightUpperArm", "LeftUpperLeg", "RightUpperLeg"];
/** Which character it is for: "R6", "R15" or "other". A head alone says little: every kind has one. One with the parts of both kinds is good for an R6 character too. */
export const rigOf = (names) => { const l = [...names]; return l.some((n) => n !== "Head" && PARTS.includes(n)) ? "R6" : l.some((n) => R15.includes(n)) ? "R15" : l.includes("Head") && l.every((n) => n === "Head" || n === "HumanoidRootPart") ? "R6" : "other"; };
const notOurs = (who, others) => [...others].some((n) => R15.includes(n)) ? `${who} is for an R15 character (the kind with 15 body parts). Armature animates R6 characters, which have six, so it can't be used here` : `${who} is not for an R6 character${others.size ? ` (it moves ${[...others].slice(0, 6).join(", ")})` : ""}, so it can't be used here`;
/** The part each part of an R6 character hangs on. */
export const HANGS = Object.freeze(Object.assign(Object.create(null), Object.fromEntries(JOINTS.map((j) => [j.part, j.part === "Torso" ? "HumanoidRootPart" : "Torso"]))));
/** One animation as { name, loop, priority, frames: [[time, { part: [x, y, z, r00…r22, style, direction, weight] }, [[name, value]]]] }, checked: { name, loop, priority, length, times, parts: { part: [{ t, p, q, style, way }] }, marks, others, odd }. odd: the parts with something that couldn't be taken as it is, for the notes: { bent, eased }. */
export function checked(s) {
	if (s !== null && typeof s === "object" && s.curves !== undefined) return checkedCurves(s); if (s === null || typeof s !== "object" || !Array.isArray(s.frames)) fail("this is no animation"); const name = said(s.name) || "Animation", who = `“${name}”`;
	if (!s.frames.length) fail(`${who} has no keyframes`); if (s.frames.length > LIMITS.frames) fail(`${who} has more than ${LIMITS.frames.toLocaleString("en-US")} keyframes`);
	const parts = {}, marks = [], others = new Set(), odd = oddities(), list = s.frames.map((f, i) => { if (!Array.isArray(f) || typeof f[0] !== "number" || !(f[0] >= 0 && f[0] <= 1e5)) fail(`${who}: the time of keyframe ${i + 1} can't be read`); return f; }).sort((a, b) => a[0] - b[0]);
	for (const [t, poses, events] of list) {
		for (const [part, v] of Object.entries(poses && typeof poses === "object" ? poses : {})) {
			if (!PARTS.includes(part)) { if (part !== "HumanoidRootPart" && others.size < 40) others.add(said(part)); continue; }
			if (!Array.isArray(v) || v.length !== 15 || !v.every((x) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 1e6)) fail(`${who}: the pose of ${part} at ${t} s can't be read`); if (v[14] <= 0) continue;
			const r = turnOf(v.slice(3, 12)); if (!r) fail(`${who}: the pose of ${part} at ${t} s is no turn`); if (r.bent) odd.bent.add(part);
			const known = Number.isInteger(v[12]) && v[12] >= 0 && v[12] <= 5 && (v[12] === 0 || v[13] === 0 || v[13] === 1 || v[13] === 2); if (!known) odd.eased.add(part); const l = parts[part] ??= [], k = { t, p: v.slice(0, 3), q: r.q, style: known ? v[12] : 0, way: known ? v[13] : 0 }; if (l.length && l.at(-1).t === t) l[l.length - 1] = k; else l.push(k);
		}
		for (const e of Array.isArray(events) ? events : []) { if (marks.length >= LIMITS.marks) fail(`${who} has more than ${LIMITS.marks} events`); if (Array.isArray(e)) marks.push({ t, name: said(e[0]) || "Marker", note: said(e[1], 1000) }); }
	}
	if (!Object.keys(parts).length || rigOf([...Object.keys(parts), ...others]) !== "R6") fail(notOurs(who, others));
	// Keyframes that are nearly evenly spaced, all Linear and all of the same parts, Roblox plays as if they stood evenly from 0 to the end, whatever their times say. In every other animation they count as they are, and the first holds from 0 until its time (measured in Studio)
	const times = [...new Set(list.map((f) => f[0]))], length = times.at(-1), regular = evenly(list); if (length > LIMITS.seconds) fail(tooLong(who, length));
	if (regular) { const at = new Map(times.map((t, i) => [t, i * length / (times.length - 1)])); for (const l of Object.values(parts)) for (const k of l) k.t = at.get(k.t); times.forEach((t, i) => { times[i] = at.get(t); }); }
	return { name, loop: s.loop === true, priority: Number.isInteger(s.priority) ? s.priority : null, length, times, regular, parts, marks, others: [...others], odd: told(odd) };
}
/** What is gathered for `odd`, and how it is given: lists of the six parts only. */
const oddities = () => ({ bent: new Set(), eased: new Set() }), told = (odd) => Object.fromEntries(Object.entries(odd).map(([k, l]) => [k, PARTS.filter((p) => l.has(p))]));
/** Whether Roblox takes these keyframes for evenly spaced: no gap more than a tenth off the first one, and in each the same poses that count, all Linear. HumanoidRootPart's doesn't count. */
function evenly(list) {
	const first = list[1]?.[0] - list[0][0]; if (!(first > 0)) return false; let same = null;
	return list.every(([t, poses], i) => { if (i && Math.abs(t - list[i - 1][0] - first) > first * .1 + 1e-6) return false; const l = Object.entries(poses && typeof poses === "object" ? poses : {}).filter(([part, v]) => part !== "HumanoidRootPart" && v?.[14] > 0); if (!l.every(([, v]) => v[12] === 0)) return false; const names = l.map(([part]) => part).sort().join("\n"); same ??= names; return names === same; });
}
const latest = (times) => { let n = 0; for (const t of times) if (t > n) n = t; return n; };
const tooLong = (who, length) => `${who} is ${Number(length.toFixed(1))} s long; at most ${LIMITS.seconds} s can be read`;
/** The same of a CurveAnimation: { name, loop, priority, curves: { part: { p: [x, y, z] or null, e: [x, y, z], order, or q } }, marks: [[time, name, value]] }, every one of them a list of keys. Its `parts` are curves, not keys. */
function checkedCurves(s) {
	const name = said(s.name) || "Animation", who = `“${name}”`, no = () => fail(`${who}: one of its curves can't be read`), parts = {}, others = new Set(), odd = oddities(), times = new Set(); if (s.curves === null || typeof s.curves !== "object") fail("this is no animation"); let keys = 0;
	const three = (l, whole) => { if (!Array.isArray(l) || l.length !== 3) no(); return l.map((k) => one(k, whole)); }, one = (l, whole) => { if (!Array.isArray(l)) no(); if ((keys += l.length) > LIMITS.frames * 6) fail(`${who} has too many keys`); const k = keysOf(l, whole, no); for (const x of k) times.add(x.t); return k; };
	for (const [part, c] of Object.entries(s.curves)) {
		if (c === null || typeof c !== "object") no(); const p = c.p ? three(c.p) : null, e = c.e ? three(c.e) : null, q = c.q ? one(c.q, true) : null; if (e && !(Number.isInteger(c.order) && c.order >= 0 && c.order < orders)) no();
		if (![...p ?? [], ...e ?? [], q ?? []].some((l) => l.length)) continue; if (q?.some((k) => k.bent)) odd.bent.add(part); if (PARTS.includes(part)) parts[part] = { p, ...q?.length ? { q } : e ? { e, order: c.order } : {} }; else if (part !== "HumanoidRootPart" && others.size < 40) others.add(said(part));
	}
	if (!Object.keys(parts).length || rigOf([...Object.keys(parts), ...others]) !== "R6") fail(Object.keys(parts).length || others.size ? notOurs(who, others) : `${who} has no keys`); const length = latest(times); if (length > LIMITS.seconds) fail(tooLong(who, length)); const marks = [];
	for (const m of Array.isArray(s.marks) ? s.marks : []) { if (marks.length >= LIMITS.marks) fail(`${who} has more than ${LIMITS.marks} events`); if (Array.isArray(m) && typeof m[0] === "number" && m[0] >= 0 && m[0] <= 1e5) marks.push({ t: m[0], name: said(m[1]) || "Marker", note: said(m[2], 1000) }); }
	return { name, loop: s.loop === true, priority: Number.isInteger(s.priority) ? s.priority : null, length, times: [...times].sort((a, b) => a - b), parts, marks, others: [...others], odd: told(odd) };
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
	const root = { p: [0, 3, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, regular = a.regular === true, made = new Map();
	const at = (l, t) => {
		if (!l) return STILL; if (!Array.isArray(l)) return poseOf(l, t); let n = 0, b = l.length - 1; while (n < b) { const m = n + b + 1 >> 1; if (l[m].t <= t + 1e-9) n = m; else b = m - 1; } const x = l[n], y = l[n + 1]; if (!y || t <= x.t) return x;
		const k = eased(x.style, x.way, (t - x.t) / (y.t - x.t)); let w = made.get(x); if (!w) made.set(x, w = ways(x.q, y.q)[regular ? 0 : 1]); return { p: x.p.map((v, i) => v + (y.p[i] - v) * k), q: w(k) };
	};
	return (t) => assemble(JOINTS.map((j) => { const { p, q } = at(a.parts[j.part], t); return { p, r: matrix(q) }; }), root);
}
/** The world frames the importer takes, at `fps`; the last frame is at or just after the end. */
export function framesOf(a, fps = 60) { const at = player(a), n = Math.max(1, Math.ceil(a.length * fps - 1e-6)); return { name: a.name, fps, frames: Array.from({ length: n + 1 }, (_, i) => Object.fromEntries(Object.entries(at(Math.min(a.length, i / fps))).map(([part, { p, r }]) => [part, [...p, ...r]]))) }; }

const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }, plain = (s) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,4});/gi, (all, e) => { if (e[0] !== "#") return ENTITY[e] ?? all; const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : ""; });
const CF = ["X", "Y", "Z", "R00", "R01", "R02", "R10", "R11", "R12", "R20", "R21", "R22"], OURS = new Set(["KeyframeSequence", "Keyframe", "Pose", "KeyframeMarker", "CurveAnimation", "FloatCurve", "Vector3Curve", "EulerRotationCurve", "RotationCurve", "MarkerCurve", "Folder"]), WANTED = new Set(["Loop", "Priority", "Time", "CFrame", "EasingStyle", "EasingDirection", "Weight", "Value", "RotationOrder", "ValuesAndTimes"]), ROOTS = new Set(["KeyframeSequence", "CurveAnimation"]);
/** Every animation of a Roblox file, of either kind: see `animations`. b: its bytes. unzstd(bytes, most): see readBinary. */
export function fromFile(b, unzstd) {
	if (b.length > LIMITS.text) fail("this file is larger than 40 MB"); if (!isBinary(b)) return fromXml(new TextDecoder().decode(b)); const utf = new TextDecoder(), kinds = new Set(OURS); kinds.delete("Folder");
	const list = readBinary(b, kinds, WANTED, { most: LIMITS.items, depth: LIMITS.depth, unpacked: LIMITS.unpacked, unzstd }); for (const o of list) for (const k of ["Name", "Value"]) if (o.props[k] instanceof Uint8Array) o.props[k] = utf.decode(o.props[k].subarray(0, LIMITS.raw)); return animations(list.filter((o) => ROOTS.has(o.cls)));
}
/** Every animation of an .rbxmx (or .rbxlx) file. Only tags, no other XML: a document type or an entity of its own is refused. */
export function fromXml(text) {
	if (text.length > LIMITS.text) fail("this file is larger than 40 MB");
	if (!/^\s*(<\?xml[^>]*>\s*)?<roblox[\s>]/.test(text.slice(0, 2000))) fail("this is no Roblox model file (.rbxm or .rbxmx)");
	const tag = /(<!\[CDATA\[)|<(\/?)([A-Za-z][\w.-]*)((?:\s+[\w:.-]+\s*=\s*"[^"<]*"){0,20})\s*(\/?)>/g, open = [], found = []; let items = 0, m, last = 0, held = "", prop = null, field = null;
	const put = (o, name, v) => { if (name === "Name" || OURS.has(o.cls) && WANTED.has(name)) o.props[name] = typeof v === "string" && name !== "ValuesAndTimes" ? v.slice(0, LIMITS.raw) : v; };
	/** What stands between two tags. Text in a CDATA part is only text, whatever it says. */
	const between = (to) => { const s = text.slice(last, to); if (/<!(DOCTYPE|ENTITY)/i.test(s)) fail("this file defines things of its own, which no Roblox file does"); return s; };
	while ((m = tag.exec(text))) {
		const s = between(m.index); if (prop) held += plain(s); last = tag.lastIndex; if (m[1]) { const end = text.indexOf("]]>", last); if (end < 0) fail("this file is broken: it ends too early"); if (prop) held += text.slice(last, end); last = tag.lastIndex = end + 3; continue; } const [, , shut, name, given, alone] = m, top = open.at(-1);
		if (name === "Item") {
			if (shut) { const o = open.pop(); if (!o) fail("this file is broken: something ends that never began"); if (ROOTS.has(o.cls)) { if (found.length >= LIMITS.found) fail(`this file has more than ${LIMITS.found} animations`); found.push(o); } prop = null; continue; }
			if (++items > LIMITS.items) fail("this file has too many things in it"); if (open.length >= LIMITS.depth) fail("this file is nested too deep");
			const o = { cls: / class="([^"]*)"/.exec(given)?.[1] ?? "", props: {}, kids: [], up: top ?? null }; if (OURS.has(o.cls) && top && OURS.has(top.cls)) top.kids.push(o); if (!alone) open.push(o); prop = null; continue;
		}
		if (!top || name === "Properties") continue; const known = / name="([^"]*)"/.exec(given)?.[1];
		if (!prop) { if (!shut && !alone && known !== undefined) { prop = { tag: name, name: known, of: name === "CoordinateFrame" ? {} : null }; held = ""; } continue; }
		if (shut && name === prop.tag) { put(top, prop.name, prop.of ?? held); prop = null; continue; } if (prop.of) { if (!shut) { field = name; held = ""; } else if (name === field) { prop.of[name] = Number(held.trim() || NaN); field = null; } }
	}
	between(); if (open.length || !/<\/roblox>\s*$/.test(text.slice(-1000))) fail("this file is broken: it ends too early");
	return animations(found);
}
/** The animations of a file as [{ name, where, kind, rig, length, keys, read() }]: kind "keyframes" or "curves", rig as `rigOf` says, keys: how many moments have one; read() gives what `checked` gives. Things: { cls, props, up, kids }. */
function animations(found) {
	if (found.length > LIMITS.found) fail(`this file has more than ${LIMITS.found} animations`);
	const number = (v, d) => { const n = v === undefined ? d : typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : NaN; }, frame = (c) => Array.isArray(c) ? c : CF.map((k) => c?.[k] ?? NaN), name = (o) => o.props.Name ?? "", yes = (v) => v === true || typeof v === "string" && v.trim() === "true";
	/** A pose moves a joint only when it lies in the pose of the part that joint hangs on; anywhere else Roblox passes over it (measured in Studio). */
	const poses = (l, into, on = "") => { for (const p of l) if (p.cls === "Pose") { if (!(name(p) in HANGS) || HANGS[name(p)] === on) into[name(p)] = [...frame(p.props.CFrame), number(p.props.EasingStyle, 0), number(p.props.EasingDirection, 0), number(p.props.Weight, 1)]; poses(p.kids, into, name(p)); } return into; };
	const where = (o) => { const l = []; for (let u = o.up; u; u = u.up) l.unshift(said(u.props.Name) || u.cls); return l.join("."); }, bytes = (v) => v instanceof Uint8Array ? v : from64(typeof v === "string" ? v : ""), keys = (o) => fromBytes(o.cls, bytes(o.props.ValuesAndTimes), LIMITS.frames);
	const axes = (o) => ["X", "Y", "Z"].map((n) => { const k = o.kids.find((x) => x.cls === "FloatCurve" && name(x) === n); return k ? keys(k) : []; });
	/**
	 * A part is a folder with its name; its curves are called Position and Rotation. Folders can lie in each other, and Studio plays one for each part (tried there, 2026-12-31): the one that most of the parts it hangs on are right above
	 * (Right Arm in Torso in HumanoidRootPart), of equals the first. Above those there may be one folder more, whatever its name; deeper ones it passes over, and so it does ones without curves. up: the names above, the nearest first.
	 */
	const fits = (part, up) => { let m = 0; for (let on = HANGS[part]; on && up[m] === on; on = HANGS[on]) m++; return !(part in HANGS) ? 0 : up.length - m <= 1 ? m : -1; };
	const curves = (l, into, up = [], best = Object.create(null)) => { for (const f of l) if (f.cls === "Folder") { const c = {}; for (const k of f.kids) { if (k.cls === "Vector3Curve" && name(k) === "Position") c.p = axes(k); else if (name(k) === "Rotation" && k.cls === "EulerRotationCurve") { c.e = axes(k); c.order = number(k.props.RotationOrder, 0); } else if (name(k) === "Rotation" && k.cls === "RotationCurve") c.q = keys(k); } const n = name(f), fit = Object.keys(c).length ? fits(n, up) : -1; if (fit > (best[n] ?? -1)) { into[n] = c; best[n] = fit; } curves(f.kids, into, [n, ...up], best); } return into; };
	/** The events of a CurveAnimation: counted while they are read, as each is one byte of a file and much more here. */
	const events = (o) => { const all = []; for (const k of o.kids) if (k.cls === "MarkerCurve") for (const [t, v] of fromBytes(k.cls, bytes(k.props.ValuesAndTimes), LIMITS.marks - all.length)) all.push([t, name(k), v]); return all; };
	const raw = (o) => ({ name: name(o), loop: yes(o.props.Loop), priority: number(o.props.Priority, NaN), ...o.cls === "CurveAnimation" ? { curves: curves(o.kids, Object.create(null)), marks: events(o) } : { frames: o.kids.filter((k) => k.cls === "Keyframe").map((k) => [number(k.props.Time, 0), poses(k.kids, Object.create(null)), k.kids.filter((x) => x.cls === "KeyframeMarker").map((x) => [name(x), x.props.Value])]) } });
	let all = 0; return found.map((o) => { const { count, ...a } = about(raw, o); if ((all += count) > LIMITS.keys) fail(`this file has more than ${LIMITS.keys.toLocaleString("en-US")} keys in all its animations together. In Roblox Studio, save fewer of them in one file`); return { name: said(name(o)) || "Animation", where: where(o), ...a, read: () => checked(raw(o)) }; });
}
/** What a list says about an animation without checking all of it, and how many keys of any part it has (count). One that can't be read says so when it is read. */
function about(raw, o) {
	const kind = o.cls === "CurveAnimation" ? "curves" : "keyframes", names = new Set(), times = new Set(); let s; try { s = raw(o); } catch (e) { return { kind, rig: "other", length: 0, keys: 0, count: 0, why: e.message }; } let count = 0;
	if (s.curves) for (const [part, c] of Object.entries(s.curves)) { names.add(part); for (const l of [...c.p ?? [], ...c.e ?? [], c.q ?? []]) { count += l.length; for (const k of l) times.add(k[0]); } } else for (const [t, p] of s.frames) { times.add(t); for (const [part, v] of Object.entries(p)) { count++; if (v[14] > 0) names.add(part); } }
	return { kind, rig: rigOf(names), length: latest(times), keys: times.size, count };
}
/** The most letters one curve can have in base 64: the keys it may have, with room for the blanks between them and the texts of events. */
const LONGEST = 4 * 1024 * 1024;
/** The bytes of a text in base 64, as XML keeps them. */
function from64(s) {
	if (s.length > LONGEST) fail("a curve in this file has too many keys"); const no = () => fail("a curve in this file can't be read"), t = s.replace(/\s+/g, ""); if (/[^A-Za-z0-9+/=]/.test(t)) no(); let b; try { b = atob(t); } catch { no(); }
	const bytes = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) bytes[i] = b.charCodeAt(i); return bytes;
}
