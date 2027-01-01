// Helpers for the tests of the export to Roblox: a reader of its own for the .rbxmx, and a player that does what Roblox Studio was seen to do with it
// (docs/roblox.md: straight lines; turns by axis times angle, or by quaternions when the keyframes are evenly spaced; both hold for Linear poses, so any other one is refused). Nothing of the app's own code is used for that.
const one = { p: [0, 0, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
const mul = (a, b) => ({ p: [0, 1, 2].map((i) => a.p[i] + a.r[i * 3] * b.p[0] + a.r[i * 3 + 1] * b.p[1] + a.r[i * 3 + 2] * b.p[2]), r: [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a.r[i * 3] * b.r[j] + a.r[i * 3 + 1] * b.r[j + 3] + a.r[i * 3 + 2] * b.r[j + 6])) });
const inv = (a) => { const r = [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => a.r[i]); return mul({ p: [0, 0, 0], r }, { p: a.p.map((v) => -v), r: one.r }); };
const quat = (m) => { const [a, b, c, d, e, f, g, h, i] = m, n = [1 + a + e + i, 1 + a - e - i, 1 - a + e - i, 1 - a - e + i], k = n.indexOf(Math.max(...n)), s = [[n[0], h - f, c - g, d - b], [h - f, n[1], b + d, c + g], [c - g, b + d, n[2], f + h], [d - b, c + g, f + h, n[3]]][k], l = Math.hypot(...s); return s.map((v) => v / l); };
const matrix = ([w, x, y, z]) => [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
const A = [-1, 0, 0, 0, 0, 1, 0, 1, 0], R = [0, 0, 1, 0, 1, 0, -1, 0, 0], L = [0, 0, -1, 0, 1, 0, 1, 0, 0];
/** The joints of Studio's own R6 character, read off it in Studio. */
const RIG = { Torso: ["HumanoidRootPart", A, [0, 0, 0], [0, 0, 0]], Head: ["Torso", A, [0, 1, 0], [0, -.5, 0]], "Right Arm": ["Torso", R, [1, .5, 0], [-.5, .5, 0]], "Left Arm": ["Torso", L, [-1, .5, 0], [.5, .5, 0]], "Right Leg": ["Torso", R, [1, -1, 0], [.5, 1, 0]], "Left Leg": ["Torso", L, [-1, -1, 0], [-.5, 1, 0]] };
const angle = (a, b) => { const m = mul(inv({ p: [0, 0, 0], r: a }), { p: [0, 0, 0], r: b }).r; return Math.atan2(Math.hypot(m[7] - m[5], m[2] - m[6], m[3] - m[1]) / 2, (m[0] + m[4] + m[8] - 1) / 2) * 180 / Math.PI; };

/** The file as a tree: { cls, props, kids }. Throws when a tag isn't closed or something stands where it can't. */
function parse(text) {
	const back = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&(lt|gt|quot|amp);/g, (_, n) => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[n]);
	const root = { kids: [] }, stack = [root], open = []; let at = 0;
	for (const m of text.matchAll(/<(\/?)([A-Za-z0-9]+)((?:\s[^<>]*)?)>|([^<]+)/g)) {
		if (m.index !== at) throw new Error(`something odd at ${at}: ${text.slice(at, at + 40)}`); at += m[0].length;
		if (m[4] !== undefined) { if (open.length) open.at(-1).text += m[4]; continue; }
		if (m[1]) { const o = open.pop(); if (o?.tag !== m[2]) throw new Error(`</${m[2]}> closes <${o?.tag}>`); if (o.tag === "Item") stack.pop(); else if (o.name) stack.at(-1).props[o.name] = o.tag === "CoordinateFrame" ? o.parts : back(o.text); else if (open.at(-1)?.tag === "CoordinateFrame") open.at(-1).parts.push(Number(o.text)); continue; }
		const o = { tag: m[2], name: /name="([^"]*)"/.exec(m[3])?.[1], text: "", parts: [] }; open.push(o);
		if (o.tag === "Item") { const k = { cls: /class="([^"]*)"/.exec(m[3])[1], ref: /referent="([^"]*)"/.exec(m[3])[1], props: {}, kids: [] }; stack.at(-1).kids.push(k); stack.push(k); }
	}
	if (at !== text.length || open.length) throw new Error("not closed"); return root.kids;
}
function read(text) {
	const top = parse(text), [seq] = top; if (top.length !== 1 || seq.cls !== "KeyframeSequence") throw new Error("not one KeyframeSequence");
	const refs = new Set(); let many = 0; const walk = (i) => { many++; refs.add(i.ref); i.kids.forEach(walk); }; walk(seq);
	const keys = seq.kids.map((k) => { const poses = {}, marks = [], down = (i, from) => { if (i.cls === "KeyframeMarker") { marks.push([i.props.Name, i.props.Value]); return; } const [, , ...r] = i.props.CFrame, c = i.props.CFrame; poses[i.props.Name] = { from, p: c.slice(0, 3), r: c.slice(3), weight: Number(i.props.Weight), style: i.props.EasingStyle, way: i.props.EasingDirection }; if (c.length !== 12 || r.some((v) => !Number.isFinite(v))) throw new Error("not a place"); i.kids.forEach((n) => down(n, i.props.Name)); }; k.kids.forEach((n) => down(n, null)); return { cls: k.cls, t: Number(k.props.Time), poses, marks }; });
	return { name: seq.props.Name, loop: seq.props.Loop, priority: seq.props.Priority, keys, refs: refs.size === many };
}
const vec = (q) => { const h = Math.acos(Math.max(-1, Math.min(1, q[0]))), s = Math.hypot(q[1], q[2], q[3]); return s < 1e-9 ? [0, 0, 0] : q.slice(1).map((v) => v / s * h); };
/** Where the parts are at t. way: "quaternion" or "angle". */
function play(seq, t, way) {
	const { keys } = seq; let n = keys.findLastIndex((k) => k.t <= t); if (n < 0) n = 0; const a = keys[n], b = keys[n + 1] ?? a, k = a === b ? 0 : (t - a.t) / (b.t - a.t), at = { HumanoidRootPart: { p: [0, 3, 0], r: one.r } };
	for (const [part, [from, r, c0, c1]] of Object.entries(RIG)) {
		const x = a.poses[part], y = b.poses[part]; let m = one;
		if (x?.weight) { if (x.style !== "0" || y.style !== "0") throw new Error("not Linear"); const now = k, p = quat(x.r).map((v, i, l) => l[0] < 0 ? -v : v); let q = quat(y.r).map((v, i, l) => l[0] < 0 ? -v : v); if (p.reduce((s, v, i) => s + v * q[i], 0) < 0) q = q.map((v) => -v); let g = p.map((v, i) => v + (q[i] - v) * now); if (way === "angle") { const a = vec(p), b = vec(q), c = a.map((v, i) => v + (b[i] - v) * now), h = Math.hypot(...c); g = [Math.cos(h), ...c.map((v) => h < 1e-9 ? 0 : v / h * Math.sin(h))]; } const l = Math.hypot(...g); m = { p: x.p.map((v, i) => v + (y.p[i] - v) * now), r: matrix(g.map((v) => v / l)) }; }
		at[part] = mul(mul(mul(at[from], { p: c0, r }), m), inv({ p: c1, r }));
	}
	return at;
}
module.exports = { RIG, read, play, angle, PARTS: Object.keys(RIG) };
