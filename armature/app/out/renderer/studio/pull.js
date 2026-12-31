// The dots at the ends of arms, legs and chains of bones: drag one and the limb follows (shared/pull.mjs works out how). Of an R6 character the four hands and
// feet; of the selected model the ends of its limbs, the end of the selected bone, and beside its middle joint a diamond that swings the bend round.
// They are drawn as an SVG over the 3D view, so they keep their size, take their colours from app.css, and are in no export.
import { app, THREE } from "./app.js";
import { allBones, boneOf, boneRow, placeOf, restFor } from "../../shared/kinds.mjs";
import { chainOf, endAt, endsOf, limbOf, limbPoints, math, mender, pulling, reachable, rigOf, spaceOf, steering } from "../../shared/pull.mjs";
import { kept as restKept, restBegin, restEnd, shown as resting } from "./effects-rest.js";

const { add, sub, mul, dot, len, unit, off, by, spin, turn } = math;
/** Sizes in points of the screen: how near a press must be, how far the diamond stands off its joint, how short a limb may look, up to where a press is a click. */
const NEAR = 9, STAND = 30, SHORT = 14, CLICK = 3, SVG = "http://www.w3.org/2000/svg";

// --- how many bones bend: kept on this PC by model and bone, never in the file ------------------------------------------------------------------
const KEY = "r6anim.pull", MOST = 300;
let kept = {}, version = 0;
try { const o = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (o && typeof o === "object" && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (Number.isInteger(v) && v > 0) kept[k] = v; } catch (x) { console.warn("the bone counts of limbs can't be kept:", x.message); }
const keyOf = (l, i) => `${l.asset.slice(0, 16)}:${l.bones[i].node}`;
/** Another number after every change of how many bones bend. */
export const countsNow = () => version;
export const countOf = (l, i) => kept[keyOf(l, i)] ?? null;
export function setCount(l, i, n) {
	const k = keyOf(l, i); delete kept[k];
	if (n !== chainOf(rigOf(restFor(l)), i).guess) kept[k] = n;
	const all = Object.entries(kept); if (all.length > MOST) kept = Object.fromEntries(all.slice(-MOST));
	version++; try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch (x) { console.warn("the bone counts of limbs can't be kept:", x.message); }
}
/** The Layer panel's row for a selected bone. */
export function partRows(body, store, layer) {
	const own = ownOf(store.doc, layer.id), rest = own && restFor(own.l); if (!rest) return null;
	const { l, i } = own, now = () => chainOf(rigOf(rest), i, countOf(l, i)), c = now(); if (c.most < 2) return null;
	const row = document.createElement("div"), label = document.createElement("label"), group = document.createElement("div");
	row.className = "row"; label.className = "lbl"; label.textContent = "Bones that Bend"; group.className = "fields"; label.title = group.title = "Dragging the dot at this bone's end bends this many bones: this one and those above it";
	// bones are whole: a drag goes in tenths, but what it leaves, and what is typed or pasted, is the whole number that is shown
	const put = (v) => setCount(l, i, Math.round(v)), whole = () => field.set(now().bones.length);
	const field = app.numberField({ value: c.bones.length, min: 1, max: c.most, step: .1, keyStep: 1, decimals: 0, rest: () => chainOf(rigOf(rest), i).guess, onChange: put, onScrubEnd: whole, onEditStart: () => (v) => { put(v); whole(); } });
	field.el.dataset.scene = "pull"; group.appendChild(field.el); row.append(label, group); body.appendChild(row);
	return () => { if (!field.el.querySelector("input")) field.set(now().bones.length); };
}

// --- what can be pulled ---------------------------------------------------------------------------------------------------------------------------
const LIMBS = { RightShoulder: "Right Arm", LeftShoulder: "Left Arm", RightHip: "Right Leg", LeftHip: "Left Leg" };
/** The other parts of the body, a little smaller than they are: a hand behind one can't be seen. */
const PARTS = { Torso: [.95, .95, .45], Head: [.55, .55, .55], "Right Arm": [.45, .95, .45], "Left Arm": [.45, .95, .45], "Right Leg": [.45, .95, .45], "Left Leg": [.45, .95, .45] };
/** The row of each part. */
const ROWS = { Torso: "Root", Head: "Neck", ...Object.fromEntries(Object.entries(LIMBS).map(([id, part]) => [part, id])) };
const at = (cf, p) => app.cfMul(cf, { p, r: [1, 0, 0, 0, 1, 0, 0, 0, 1] }).p;
/** The model (and bone) a row of the timeline belongs to: { l, i }, i is -1 for the model itself. Only models have bones. */
function ownOf(doc, row) {
	if (row === null || !app.isScene(doc)) return null;
	for (const l of doc.layers) if (l.kind === "model") { if (l.id === row) return { l, i: -1 }; const i = boneOf(l, row); if (i >= 0) return { l, i }; }
	return null;
}
/** An arm or leg of an R6 character at t: one stiff bone, in the world. `write` gives the doc after a pull from `doc`. */
function r6Limb(doc, t, layer, holds) {
	const pose = app.poseAt(doc, t), frame = app.layerFrame(pose, layer, holds), { p, q } = app.gizmoLocal(pose, layer), was = pose.joints[layer].angles, P = app.quatFromMatrix(frame.r), joint = at(frame, p), end = at(app.poseToWorld(pose, holds)[LIMBS[layer]], [0, -1, 0]);
	return {
		pts: [joint, end], way: null, space: spaceOf(null),
		write: (turns) => turns[0][0] === 1 ? doc : app.setRotation(doc, layer, t, app.gizmoRotation(pose, layer, by(by(by(math.back(P), turns[0]), P), q), was))
	};
}
/** The chain above the end of bone i of a model at t, in the model's own space. */
function chainLimb(doc, t, l, i, frame) {
	const locals = new Map(), local = (b) => { let c = locals.get(b); if (!c) locals.set(b, c = app.nullLocal(doc, boneRow(l, b), t)); return c; }, limb = limbOf(l, i, countOf(l, i), local, app.quatFromMatrix);
	if (!limb || !frame.nulls[l.id]) return null;
	let near = null;
	return {
		...limb, space: spaceOf(placeOf(doc, l, frame)), mend: mender(limb), reached: limb.reached,
		write(turns) {
			near ??= limb.bones.map((b) => app.sceneAngles(doc, boneRow(l, b), t));
			let next = doc; limb.turned(turns).forEach(({ bone, q }, k) => { if (q) next = app.setSceneRotation(next, boneRow(l, bone), t, q, near[k]); });
			return next;
		}
	};
}
/** The joint that stands out most, and which way: where the diamond is. */
function middleOf(limb) {
	const { pts } = limb, u = unit(sub(pts[pts.length - 1], pts[0])) ?? [0, 1, 0]; let k = 1, out = null, most = 1e-3 * pts.slice(1).reduce((s, p, i) => s + len(sub(p, pts[i])), 0);
	for (let i = 1; i < pts.length - 1; i++) { const o = off(sub(pts[i], pts[0]), u), l = len(o); if (l > most) { most = l; k = i; out = mul(o, 1 / l); } }
	if (!out) { k = pts.length >> 1; out = unit(off(limb.way, u)) ?? math.unit(math.cross(u, [1, 0, 0])) ?? [0, 0, 1]; }
	return { joint: pts[k], out, line: u };
}

// --- the dots -------------------------------------------------------------------------------------------------------------------------------------
export function createPulls(view) {
	const { el, canvas, store, camera } = view, svg = document.createElementNS(SVG, "svg"); svg.id = "pulls"; svg.setAttribute("aria-hidden", "true");
	const make = (tag, cls) => { const e = document.createElementNS(SVG, tag); e.setAttribute("class", cls); svg.appendChild(e); return e; };
	const line = make("polyline", "chain"), stem = make("line", "stem"), marks = []; el.appendChild(svg);
	let key = [], items = [], chain = null, eye = [], hot = null, held = null, dirty = false;
	const v = new THREE.Vector3();
	const screen = (p) => { v.set(p[0], p[1], p[2]).project(camera); return v.z > 1 || v.z < -1 ? null : [(v.x + 1) / 2 * el.clientWidth, (1 - v.y) / 2 * el.clientHeight]; };
	const sameKey = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

	/** What there is to pull now: the places in the world. Only when the pose, the time or the selection changed. */
	function find() {
		const doc = resting(store.doc), t = store.time, layer = store.selection.layer, frame = view.frame(); items = []; chain = null;
		if (!view.shown() || app.isPlaying() && !held) return;
		if (!app.isScene(doc)) {
			for (const [id, part] of Object.entries(LIMBS)) { const cf = view.hidden(id) ? null : view.partCF(part); if (cf) items.push({ id, row: id, part, end: at(cf, [0, -1, 0]), from: at(cf, [0, .5, 0]) }); }
			return;
		}
		const own = held?.own ?? ownOf(doc, layer); if (!own || !frame || view.hidden(own.l.id)) return;
		const l = doc.layers.find((x) => x.id === own.l.id), rest = l && restFor(l), world = rest && l.visible !== false && allBones(doc, l, frame); if (!world?.length) return;
		const g = rigOf(rest), ends = endsOf(g), list = own.i >= 0 && !ends.includes(own.i) ? [...ends, own.i] : ends;
		for (const i of list) { const c = chainOf(g, i, countOf(l, i)); items.push({ id: `end:${boneRow(l, i)}`, row: boneRow(l, i), own: { l, i }, end: endAt(g, i, (b) => world[b]), from: world[c.bones[0]].p }); }
		if (own.i < 0) return;
		const limb = chainLimb(doc, t, l, own.i, frame); if (!limb) return;
		chain = limb.pts.map(limb.space.out);
		if (limb.pts.length > 2) { const m = middleOf(limb); items.push({ id: `bend:${boneRow(l, own.i)}`, row: boneRow(l, own.i), own: { l, i: own.i }, bend: true, joint: limb.space.out(m.joint), away: limb.space.out(add(m.joint, m.out, .01 * len(sub(limb.pts[0], limb.pts[1])))) }); }
	}
	/** Whether another part of the body is between the eye and p. */
	function behind(p, own) {
		const e = [camera.position.x, camera.position.y, camera.position.z];
		return Object.entries(PARTS).some(([part, half]) => {
			if (part === own || view.hidden(ROWS[part])) return false; const cf = view.partCF(part); if (!cf) return false;
			const m = app.cfInvAffine(cf), a = at(m, e), d = sub(at(m, p), a); let lo = 0, hi = .999;
			for (let k = 0; k < 3; k++) { if (Math.abs(d[k]) < 1e-9) { if (Math.abs(a[k]) > half[k]) return false; continue; } const x = (-half[k] - a[k]) / d[k], y = (half[k] - a[k]) / d[k]; lo = Math.max(lo, Math.min(x, y)); hi = Math.min(hi, Math.max(x, y)); }
			return lo < hi;
		});
	}
	/** Where each is on the screen, and whether it can be seen. */
	function project() {
		const sel = store.selection.layer;
		for (const it of items) {
			it.p = null;
			if (it.bend) { const a = screen(it.joint), b = screen(it.away); if (!a || !b) continue; const d = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(...d); it.from2 = a; it.p = n > 1e-4 ? [a[0] + d[0] / n * STAND, a[1] + d[1] / n * STAND] : [a[0], a[1] - STAND]; continue; }
			const a = screen(it.end); if (!a) continue;
			if (held?.id !== it.id && it.row !== sel && (len(sub(it.end, it.from)) * scaleAt(it.end) < SHORT || it.part && behind(it.end, it.part))) continue;
			it.p = a;
		}
	}
	/** Points of the screen for 1 stud at p. */
	const scaleAt = (p) => { const e = camera.matrixWorld.elements, d = -(e[8] * (p[0] - e[12]) + e[9] * (p[1] - e[13]) + e[10] * (p[2] - e[14])); return el.clientHeight / (2 * Math.tan(camera.fov * Math.PI / 360) * Math.max(d, .01)); };
	function draw() {
		const live = items.filter((i) => i.p && (!held || held.id === i.id)), busy = hot || held;
		while (marks.length < live.length) marks.push(make("path", "dot"));
		marks.forEach((m, k) => {
			const i = live[k]; m.style.display = i ? "" : "none"; if (!i) return;
			const on = busy?.id === i.id, r = i.bend ? on ? 8 : 6.5 : on ? 7 : 5.5, [x, y] = i.p;
			m.setAttribute("class", `${i.bend ? "bend" : "dot"}${on ? " on" : ""}${on && held?.short ? " short" : ""}`);
			m.setAttribute("d", i.bend ? `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z` : `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`);
		});
		const b = live.find((i) => i.bend); stem.style.display = b ? "" : "none"; if (b) for (const [k, val] of [["x1", b.from2[0]], ["y1", b.from2[1]], ["x2", b.p[0]], ["y2", b.p[1]]]) stem.setAttribute(k, val);
		const pts = chain?.map(screen); line.style.display = pts && pts.every(Boolean) ? "" : "none"; if (pts && pts.every(Boolean)) line.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
		svg.style.display = live.length || pts ? "" : "none";
	}
	/** Once a frame, before it is drawn: does nothing while nothing changed. */
	function place() {
		const now = [store.doc, store.time, store.selection.layer, view.frame(), view.shown(), app.isPlaying(), version, held?.id ?? null, view.veils()], m = camera.matrixWorld.elements, seen = [...m, camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5], el.clientWidth, el.clientHeight];
		const other = !sameKey(now, key); if (!other && !dirty && sameKey(seen, eye)) return;
		if (other) find();
		key = now; eye = seen; dirty = false; project(); if (hot) { hot = items.find((i) => i.id === hot.id && i.p) ?? null; if (!hot) cursor(); } draw();
	}
	function under(x, y) {
		place(); const r = canvas.getBoundingClientRect(); let best = null, least = NEAR;
		for (const i of items) { if (!i.p) continue; const d = Math.hypot(i.p[0] + r.left - x, i.p[1] + r.top - y); if (d <= least) { least = d; best = i; } }
		return best;
	}
	/** The line of sight through a point of the page: { o, d }. */
	function rayAt(x, y) { const r = canvas.getBoundingClientRect(), o = [camera.matrixWorld.elements[12], camera.matrixWorld.elements[13], camera.matrixWorld.elements[14]]; v.set((x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height * 2 - 1), .5).unproject(camera); return { o, d: unit(sub([v.x, v.y, v.z], o)) }; }
	const forward = () => { const e = camera.matrixWorld.elements; return unit([-e[8], -e[9], -e[10]]); };
	/** Where a line of sight meets the plane through p that faces the eye. */
	const onPlane = (ray, p, n) => add(ray.o, ray.d, dot(sub(p, ray.o), n) / Math.max(1e-6, dot(ray.d, n)));

	/** One drag of a dot: from where the pointer is to the doc. */
	function pullOf(limb, end) {
		const { pts, space, mend, reached } = limb, n = forward(), start = space.out(pts[pts.length - 1]), p = pulling(pts, limb.way, unit(space.way(n))), whole = pts.slice(1).reduce((s, x, k) => s + len(sub(x, pts[k])), 0);
		return (ray) => { const w = onPlane(ray, start, n), got = p.to(reachable(space.in(w), space.way(ray.d), pts[0], whole)), made = mend ? mend(got) : got; if (held && reached) told(len(sub(space.out(reached(made.turns)), space.out(got.end)))); return made.turns; };
	}
	/** The end of the limb in hand stays `far` studs away from where it should be: its dot shows it, and a notice says it once a drag. */
	function told(far) {
		held.short = far > .01; if (!held.short || held.said) return;
		held.said = true; app.timeline.notice("The end can't get all the way there: the bones of this model are scaled unevenly.", 6000);
	}
	/** One drag of the diamond: seen from the side it rolls the limb like a cylinder, seen along the limb it goes round on a circle. */
	function bendOf(limb, grip) {
		const { pts, space } = limb, n = forward(), m = middleOf(limb), hand = space.in(grip), foot = add(pts[0], m.line, dot(sub(hand, pts[0]), m.line)), out = sub(hand, foot), size = len(out), s = steering(foot, m.line, out);
		const away = dot(space.dir(m.line), n) / len(space.dir(m.line)), ringed = Math.abs(away) > .5, toEye = off(mul(space.way(n), -1), m.line), front = dot(out, toEye) >= 0;
		const target = (ray) => {
			const o = space.in(ray.o), d = space.way(ray.d);
			if (ringed) { const k = dot(d, m.line); return Math.abs(k) < 1e-6 ? null : add(o, d, dot(sub(foot, o), m.line) / k); }
			const a = off(sub(o, foot), m.line), b = off(d, m.line), bb = dot(b, b), mid = -dot(a, b) / bb, near = len(add(a, b, mid)), half = near < size ? Math.sqrt((size * size - near * near) / bb) : 0;
			return add(o, d, front ? mid - half : mid + half);
		};
		return (ray) => { const w = target(ray), q = w === null ? null : turn(m.line, s.to(w)); return q && pts.slice(1).map(() => q); };
	}

	function begin(e, item) {
		const t = store.time, scene = app.isScene(store.doc), make = () => { const doc = resting(store.doc); return scene ? chainLimb(doc, t, item.own.l, item.own.i, view.frame()) : r6Limb(doc, t, item.id, view.holds()); }; let limb = make(); if (!limb) return;
		if (restBegin(store.doc, scene ? limb.bones.map((b) => boneRow(item.own.l, b)) : [item.id])) { app.viewport.redraw(); dirty = true; place(); item = items.find((i) => i.id === item.id && i.p) ?? item; limb = make(); }
		const gesture = app.snapshotGesture(store, `${item.bend ? "bend" : "pull"} ${view.name(item.row)}`), r = canvas.getBoundingClientRect(), off2 = [item.p[0] + r.left - e.clientX, item.p[1] + r.top - e.clientY];
		// the diamond stands off its joint by points of the screen: that place, at the joint's depth
		const grip = item.bend ? onPlane(rayAt(item.p[0] + r.left, item.p[1] + r.top), item.joint, forward()) : item.end, go = item.bend ? bendOf(limb, grip) : pullOf(limb, grip);
		let moved = false, applying = false;
		const move = (m) => {
			if (!gesture.alive()) { end(); return; }
			if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < CLICK) return; moved = true;
			const turns = go(rayAt(m.clientX + off2[0], m.clientY + off2[1])); if (!turns) return;
			applying = true; try { gesture.apply(restKept(gesture.start, app.recorded(resting(gesture.start), limb.write(turns), t))); } finally { applying = false; }
		};
		const end = (u) => {
			// a click, not a drag: on a model it takes the bone that is there, as a click on a ring does. The end of one bone is the joint of the next, which could not be clicked else.
			const row = !moved && item.own && u?.type === "pointerup" ? view.pick(u.clientX, u.clientY) : null;
			if (row !== null && row !== item.own.l.id && ownOf(store.doc, row)?.l.id === item.own.l.id) window.removeEventListener("click", swallow, true);
			for (const [type, f] of [["pointermove", move], ["pointerup", end], ["pointercancel", end]]) window.removeEventListener(type, f);
			window.removeEventListener("keydown", esc, true); const quiet = () => setTimeout(() => window.removeEventListener("click", swallow, true), 0);
			if (u?.type === "keydown") window.addEventListener("pointerup", quiet, { once: true }); else quiet(); // after Escape the button is still down
			held = null; dirty = true; if (restEnd()) app.viewport.redraw(); cursor(); place();
		};
		/** Escape: the limb is as it was, and what is chosen stays. */
		const esc = (k) => { if (k.key !== "Escape") return; k.preventDefault(); k.stopImmediatePropagation(); applying = true; try { gesture.back(); } finally { applying = false; } end(k); };
		held = { id: item.id, own: item.own, check: () => { if (!applying && !gesture.alive()) end(); } };
		window.addEventListener("pointermove", move); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end); window.addEventListener("keydown", esc, true); dirty = true; cursor(); place();
	}
	/** Takes hold of a dot. Its limb is selected, as a click on it would. */
	function take(e, item) {
		window.addEventListener("click", swallow, true);
		if (store.selection.layer !== item.row) { store.setSelection({ keys: [], layer: item.row, props: [] }); place(); item = items.find((i) => i.id === item.id && i.p) ?? item; }
		begin(e, item); if (!held) setTimeout(() => window.removeEventListener("click", swallow, true), 0);
	}
	/** With Ctrl or Shift held it may be a click that chooses what is under the dot: it is taken hold of once the pointer moves. */
	function wait(e, item) {
		const off = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", off); window.removeEventListener("pointercancel", off); };
		const move = (m) => { if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) >= CLICK) { off(); take(e, item); } };
		window.addEventListener("pointermove", move); window.addEventListener("pointerup", off); window.addEventListener("pointercancel", off);
	}
	const swallow = (e) => { e.stopImmediatePropagation(); e.preventDefault(); window.removeEventListener("click", swallow, true); };
	store.on("doc", () => held?.check());
	const cursor = () => { const i = held ?? hot; canvas.style.cursor = held ? "grabbing" : hot ? "grab" : ""; const say = !i || held ? "" : hot.bend ? "Drag: the bend goes round, the end stays" : hot.part ? `Drag: the ${hot.part.toLowerCase()} follows` : "Drag: the bones above follow"; if (canvas.title !== say) canvas.title = say; };
	canvas.addEventListener("pointerleave", () => { if (hot && !held) { hot = null; dirty = true; cursor(); } });

	return {
		place,
		busy: () => held !== null,
		/** The pointer moved with no button down: whether it is on a dot. */
		hover(e) { const was = hot?.id; hot = under(e.clientX, e.clientY); if (was !== hot?.id) { dirty = true; cursor(); } return hot !== null; },
		/** A press: whether it was on a dot, which then is dragged. */
		press(e) {
			if (held) return false; const item = under(e.clientX, e.clientY); if (!item) return false;
			e.stopImmediatePropagation(); e.preventDefault(); view.stop(); (e.ctrlKey || e.shiftKey ? wait : take)(e, item); return true;
		},
		/** For the tests: what is there, in points of the page. */
		dots() { place(); const r = canvas.getBoundingClientRect(); return items.filter((i) => i.p).map((i) => ({ id: i.id, x: i.p[0] + r.left, y: i.p[1] + r.top, end: i.end ?? null, bend: i.bend === true })); },
		chain: () => { place(); return chain; }
	};
}
