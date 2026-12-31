// Several layers chosen at once in a 2D project (1.2.0): one box round them all with holds in its corners and a knob, and what a drag of it does. The stage
// (flat-stage.js) draws it and gives the pointer; who is chosen, the writing and "Turn round" are the same as in the 3D view (group.js).
import { app } from "./app.js";
import * as G from "../../shared/group.mjs";
import { back, isFlat, poseOf, put } from "../../shared/flat.mjs";
import { bare } from "../../shared/base.mjs";
import { above, chosenThings, onTurnRound, turnRound, writer } from "./group.js";
import { offsetIn } from "./several.js";
import { resting, shown } from "./effects-rest.js";

const { store } = app, KNOB = 24, two = (v, n = 2) => Number(v.toFixed(n)) + 0, six = (v) => { const a = Math.min(1000, Math.max(.001, Math.abs(v))); return Number(a.toPrecision(6)) * (v < 0 ? -1 : 1); };
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
let keep = null, drag = null; onTurnRound(() => { keep = null; });

/** The layers that move together: { doc, rows (the chosen ones that can be moved), roots }, or null when fewer than two are chosen or none can be moved. */
export function flatGroup() {
	const { doc } = store; if (!isFlat(doc)) return null; const all = chosenThings(); if (all.length < 2) return null;
	const rows = all.filter((id) => { const l = doc.layers.find((x) => x.id === id); return l?.visible && !l.locked; });
	return rows.length ? { doc, rows, roots: G.rootsOf(rows, (id) => above(doc, id)) } : null;
}
/** Its box on the canvas. `boxes`: the boxes of its layers (boxOf of the stage), K: canvas pixels for one of the page. While it is turned or sized the box goes along. */
export function boxOfGroup(boxes, K, base) {
	if (drag?.shape) return drag.shape;
	const p = boxes.flatMap((b) => b.corners); if (!p.length) return null; const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys), mid = [(x0 + x1) / 2, (y0 + y1) / 2];
	const same = keep && keep.doc === store.doc && keep.sel === store.selection && keep.t === store.time;
	return { corners: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], top: [mid[0], y0], knob: [mid[0], y0 - KNOB * K], mid: same ? put(base, keep.at) : mid, reach: Math.min(9 * K, Math.max(4 * K, Math.min(x1 - x0, y1 - y0) / 4)) };
}
/** What of it lies under p: { kind: "turn" | "size" | "move" }, or null. `over`: whether p is on one of its layers. */
export function holdOfGroup(box, p, K, over) {
	if (far(p, box.knob) <= 9 * K) return { kind: "turn" }; const i = box.corners.map((c, n) => [far(c, p), n]).sort((a, b) => a[0] - b[0])[0];
	return i[0] <= box.reach ? { kind: "size", corner: i[1] } : over ? { kind: "move" } : null;
}
/** A drag of it: { next(p, shift): the document with the pointer at p, end() }. */
export function pullGroup({ kind, corner }, box, p0, base, places) {
	const g = flatGroup(), { roots } = g, doc = shown(g.doc), t = store.time, write = writer(doc, roots, t), inv = back(base), q0 = put(inv, p0), c = put(inv, box.mid), under = bare(doc), own = turnRound() === "own";
	const pose = new Map(roots.map((id) => [id, poseOf(under, id, t)])), up = (id) => { const l = doc.layers.find((x) => x.id === id).parent; return l && places.get(l.layer ?? l); };
	/** Where a layer's own point lies on the stage; an own anchor of the group's comes in at turningPoint (shared/group.mjs), as in 3D. */
	const spot = new Map(roots.map((id) => { const p = poseOf(doc, id, t).p, m = up(id); return [id, m ? put(m, p) : p]; }));
	const goes = (small, id, d) => offsetIn(doc, places, id, d).reduce((x, by, i) => Math.abs(by) < 1e-9 ? x : app.setValue(x, `${id}.position.${"xy"[i]}`, t, two(pose.get(id).p[i] + by)), small);
	const about = (id, to) => { if (own) return [0, 0]; const w = spot.get(id), n = to([w[0] - c[0], w[1] - c[1]]); return [n[0] + c[0] - w[0], n[1] + c[1] - w[1]]; };
	const finish = (make) => write(make) ?? { ...doc }, shaped = (to) => { const f = (q) => { const m = to([q[0] - box.mid[0], q[1] - box.mid[1]]); return [m[0] + box.mid[0], m[1] + box.mid[1]]; }; drag = { shape: { ...box, corners: box.corners.map(f), top: f(box.top), knob: f(box.knob) } }; };
	let at = c, last = Math.atan2(q0[1] - c[1], q0[0] - c[0]), all = 0;
	const next = {
		move(p, shift) {
			const q = put(inv, p), d = [q[0] - q0[0], q[1] - q0[1]]; if (shift) d[Math.abs(p[0] - p0[0]) >= Math.abs(p[1] - p0[1]) ? 1 : 0] = 0;
			const by = d.map((v) => Math.round(v) + 0); at = [c[0] + by[0], c[1] + by[1]]; return by[0] || by[1] ? finish((small, id) => goes(small, id, by)) : doc;
		},
		turn(p, shift) {
			const q = put(inv, p), now = Math.atan2(q[1] - c[1], q[0] - c[0]); let by = now - last; by -= 2 * Math.PI * Math.round(by / (2 * Math.PI)); last = now; all += by;
			const deg = shift ? Math.round(all * 12 / Math.PI) * 15 : two(all * 180 / Math.PI, 1), r = deg * Math.PI / 180, s = Math.sin(r), k = Math.cos(r), to = ([x, y]) => [k * x - s * y, s * x + k * y]; shaped(to); if (!deg) return doc;
			return finish((small, id) => { const m = up(id), way = m && m[0] * m[3] - m[1] * m[2] < 0 ? -1 : 1; return app.setValue(goes(small, id, about(id, to)), `${id}.rotation`, t, two(pose.get(id).turn + way * deg, 1)); });
		},
		size(p) {
			const h = [box.corners[corner][0] - box.mid[0], box.corners[corner][1] - box.mid[1]], long = h[0] ** 2 + h[1] ** 2, f = long < 1e-6 ? 1 : Math.max(.01, 1 + ((p[0] - p0[0]) * h[0] + (p[1] - p0[1]) * h[1]) / long), to = ([x, y]) => [x * f, y * f];
			shaped(to); if (f === 1) return doc;
			return finish((small, id) => ["x", "y"].reduce((d, a, i) => app.setValue(d, `${id}.scale.${a}`, t, six(pose.get(id).s[i] * f)), goes(small, id, about(id, to))));
		}
	}[kind];
	return { next, what: `${g.rows.length} layers`, ids: new Set(roots), end() { drag = null; keep = resting() ? null : { doc: store.doc, sel: store.selection, t, at }; } };
}
