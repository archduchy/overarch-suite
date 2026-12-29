// The bones of the selected model, drawn over everything: from each joint a slim wire shape to the joints it carries, the selected bones in their own colour and twice as wide.
// Each shape has a see-through body as well, faint, and strong for the selected bone: lines alone get lost on a model of a like colour.
// The selected one has an edge in the colour of the ground besides, so it stands out from a model of any colour.
import { THREE } from "./app.js";

const COLOURS = { bone: "--v3-bone", on: "--v3-bone-on", edge: "--v3-bg" };
/** Every set of lines there is: { lines, body, v (the drawn model), on (the selected bones), of (the bone each shape belongs to) }. */
const shown = new Set();
let colour = null;
window.Look.onTheme(() => { colour = Object.fromEntries(Object.entries(COLOURS).map(([k, v]) => [k, new THREE.Color(window.Look.css(v))])); for (const s of shown) paint(s); });

const sets = new WeakMap(), head = new THREE.Vector3(), tail = new THREE.Vector3(), dir = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), past = new THREE.Vector3(), ring = [0, 1, 2, 3].map(() => new THREE.Vector3());
/** 12 lines a shape: from the joint to a ring near it, round the ring, and from the ring to the end. */
const LINES = 12, RING = .12, WIDE = .08, WIDE_ON = .16;
/** The body: its 6 corners (joint, ring, end) in 8 faces; how solid it is. */
const BODY = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 5, 2, 1, 5, 3, 2, 5, 4, 3, 5, 1, 4], FAINT = .25, STRONG = .95, EDGE = .06;

/** What to draw: a shape from each bone to each bone on it; one without any goes on the way its parent came, half as long. */
function shapesOf(v) {
	const at = new Map(v.bones.map((o, i) => [o, i])), out = [];
	v.bones.forEach((o, i) => {
		const kids = o.children.filter((c) => at.has(c));
		if (kids.length) for (const c of kids) out.push([i, at.get(c)]); else out.push([i, -1]);
	});
	return out;
}
function paint(s) {
	const c = s.lines.geometry.getAttribute("color");
	s.of.forEach(([bone], k) => { const x = s.on.has(bone) ? colour.on : colour.bone; for (let i = 0; i < LINES * 2; i++) c.setXYZ(k * LINES * 2 + i, x.r, x.g, x.b); });
	c.needsUpdate = true;
	const f = s.body.geometry.getAttribute("color");
	s.of.forEach(([bone], k) => { const x = s.on.has(bone) ? colour.on : colour.bone; for (let i = 0; i < 6; i++) f.setXYZW(k * 6 + i, x.r, x.g, x.b, s.on.has(bone) ? STRONG : FAINT); for (let i = 0; i < 6; i++) f.setXYZW((s.of.length + k) * 6 + i, colour.edge.r, colour.edge.g, colour.edge.b, 1); });
	f.needsUpdate = true;
}
function place(s) {
	const p = s.lines.geometry.getAttribute("position"), to = p.array, q = s.body.geometry.getAttribute("position"), skin = q.array;
	let n = 0, m = 0, e = s.of.length * 18;
	const edge = (u) => { skin[e++] = u.x; skin[e++] = u.y; skin[e++] = u.z; };
	const corner = (u) => { skin[m++] = u.x; skin[m++] = u.y; skin[m++] = u.z; };
	const line = (u, w) => { to[n++] = u.x; to[n++] = u.y; to[n++] = u.z; to[n++] = w.x; to[n++] = w.y; to[n++] = w.z; };
	for (const [i, kid] of s.of) {
		const o = s.v.bones[i];
		head.setFromMatrixPosition(o.matrixWorld);
		if (kid >= 0) tail.setFromMatrixPosition(s.v.bones[kid].matrixWorld);
		else {
			// an end bone's own turn has to show, so its tail is a place in its own space
			tail.copy(s.ends.get(i)).applyMatrix4(o.matrixWorld);
		}
		dir.subVectors(tail, head);
		const len = dir.length(), wide = len * (s.on.has(i) ? WIDE_ON : WIDE);
		if (len > 1e-9) dir.divideScalar(len); else dir.set(0, 1, 0);
		a.set(Math.abs(dir.y) < .9 ? 0 : 1, Math.abs(dir.y) < .9 ? 1 : 0, 0).cross(dir).normalize(); b.crossVectors(dir, a);
		for (let k = 0; k < 4; k++) ring[k].copy(head).addScaledVector(dir, len * RING).addScaledVector(k % 2 ? b : a, (k < 2 ? 1 : -1) * wide);
		for (let k = 0; k < 4; k++) { line(head, ring[k]); line(ring[k], ring[(k + 1) % 4]); line(ring[k], tail); }
		corner(head); for (let k = 0; k < 4; k++) corner(ring[k]); corner(tail);
		// the edge: the same shape a little bigger; for a bone that isn't selected all its corners are in one place, so nothing is drawn
		if (!s.on.has(i)) { for (let k = 0; k < 6; k++) edge(head); continue; }
		const more = len * EDGE;
		edge(past.copy(head).addScaledVector(dir, -more * 1.5)); for (let k = 0; k < 4; k++) edge(past.copy(ring[k]).addScaledVector(k % 2 ? b : a, (k < 2 ? 1 : -1) * more)); edge(past.copy(tail).addScaledVector(dir, more * 1.5));
	}
	p.needsUpdate = true; q.needsUpdate = true;
}
/** Where an end bone's shape ends, in its own space at rest: on along the line from its parent, half as far. A bone alone goes up. */
function endsOf(v) {
	const out = new Map(), m = new THREE.Matrix4(), p = new THREE.Vector3();
	v.bones.forEach((o, i) => {
		if (!o.parent?.isBone) { out.set(i, new THREE.Vector3(0, 1, 0)); return; }
		m.fromArray(v.from.model.rest[i]); p.setFromMatrixPosition(m).multiplyScalar(.5);
		m.setPosition(0, 0, 0);
		if (Math.abs(m.determinant()) > 1e-12 && p.length() > 1e-9) p.applyMatrix4(m.invert()); else p.set(0, .5, 0);
		out.set(i, p.clone());
	});
	return out;
}
/** Draw the bones of `v` (a drawn model whose bones stand where they are now), or nothing when it is null. `on`: the selected bones. */
export function showBones(group, v, on) {
	let s = sets.get(group);
	if (s && s.v !== v) { for (const x of [s.lines, s.body]) { group.remove(x); x.geometry.dispose(); x.material.dispose(); } shown.delete(s); sets.delete(group); s = null; }
	if (!v) return;
	if (!s) {
		const of = shapesOf(v), g = new THREE.BufferGeometry(), n = of.length * LINES * 2;
		g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
		const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true }));
		lines.frustumCulled = false; lines.renderOrder = 10; lines.raycast = () => {}; lines.name = "bones";
		const f = new THREE.BufferGeometry(); f.setAttribute("position", new THREE.BufferAttribute(new Float32Array(of.length * 36), 3)); f.setAttribute("color", new THREE.BufferAttribute(new Float32Array(of.length * 48), 4));
		f.setIndex([...of.flatMap((_, k) => BODY.map((i) => (of.length + k) * 6 + i)), ...of.flatMap((_, k) => BODY.map((i) => k * 6 + i))]); // edges first: what comes later is drawn over them
		const body = new THREE.Mesh(f, new THREE.MeshBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true }));
		body.frustumCulled = false; body.renderOrder = 9; body.raycast = () => {}; body.name = "bone bodies";
		s = { lines, body, v, on: new Set(), key: "", of, ends: endsOf(v) };
		sets.set(group, s); shown.add(s); group.add(body, lines); paint(s);
	}
	const key = [...new Set(on)].sort((x, y) => x - y).join(); if (s.key !== key) { s.key = key; s.on = new Set(on); paint(s); }
	place(s);
}
