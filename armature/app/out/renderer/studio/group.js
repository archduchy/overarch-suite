// Several things chosen at once (1.2.0, docs/120-several.md): who of them moves, the one handle they share, and the writing of a drag. The numbers are in
// shared/group.mjs. The 3D view asks here (createViewport: `several`); with one thing chosen it never does, so a single thing is dragged as it always was.
import { app } from "./app.js";
import * as G from "../../shared/group.mjs";
import { boneOf, boneRow, unsized, valueOr } from "../../shared/kinds.mjs";
import { resting, shown as calm } from "./effects-rest.js";
import { linkedAt } from "../../shared/links.mjs";
import { createBox } from "./box-select.js";

const S = app.severalParts, XYZ = ["x", "y", "z"], EVEN = [1, 0, 0, 0, 1, 0, 0, 0, 1], NEAR = 1e-12;
const rowPart = (id) => id.slice(0, id.indexOf("."));

// --- what is chosen ---
const memo = new WeakMap(), none = [];
/** The rows chosen as things: not those of which only keys are selected, so that Ctrl+A and a drag of one arm still turn that arm alone. Gone ones are left out, and the camera of an animation: it is moved by itself, never with the body. */
export function chosenThings(doc = app.store.doc, sel = app.store.selection) {
	if (sel.layer === null && !sel.props.length) return none;
	const had = memo.get(sel); if (had && had.layers === doc.layers && had.split === app.editPrefs().splitRows) return had.rows;
	const rows = [...app.chosenRows(doc, sel.keys.length ? { ...sel, keys: [] } : sel)].filter((id) => app.isScene(doc) ? layerOf(doc, id) : !app.isAnimCam(doc, id));
	memo.set(sel, { layers: doc.layers, split: app.editPrefs().splitRows, rows }); return rows;
}
/** The layer a row belongs to: its own, or the model of a bone. */
export const layerOf = (doc, id) => doc.layers.find((l) => l.id === id) ?? doc.layers.find((l) => app.layerKinds.get(l.kind)?.owns(l, id));
const main = (rows, sel) => rows.includes(sel.layer) ? sel.layer : rows.includes(S.rowOf(app.store.doc, sel.layer ?? "")) ? S.rowOf(app.store.doc, sel.layer) : rows.at(-1);
const props = (doc, id) => app.layerDefs(doc).find((l) => l.id === id)?.props.map((p) => p.id) ?? [];

/** What a thing hangs from: a layer, a bone's row, or for a part of a character the arm that holds it or the torso, unless it is unlinked from that. */
export function above(doc, id) {
	if (!app.isScene(doc)) return id === "Root" || id === "Body" ? null : id === "Weapon" ? app.valueAt(doc, "Weapon.hand", app.store.time) >= .5 ? "LeftShoulder" : "RightShoulder" : linkedAt(doc, id, app.store.time) ? "Root" : null;
	const l = doc.layers.find((x) => x.id === id);
	if (!l) { const m = layerOf(doc, id); if (!m) return null; const up = m.bones[boneOf(m, id)].parent; return up === null ? m.id : boneRow(m, up); }
	if (!l.parent) return null;
	const p = doc.layers.find((x) => x.id === l.parent.layer); return p?.kind === "model" && l.parent.part !== undefined ? boneRow(p, Number(l.parent.part.slice(1))) : l.parent.layer;
}

// --- Turn round: Middle | Each Own ---
const KEY = "r6anim.turnRound", heard = new Set(); let round = "middle";
try { if (localStorage.getItem(KEY) === "own") round = "own"; } catch { }
export const turnRound = () => round;
export function setTurnRound(how) { if (how === round) return; round = how; try { localStorage.setItem(KEY, how); } catch { } for (const f of heard) f(); }
export const onTurnRound = (f) => void heard.add(f);

// --- writing many things fast ---
/**
 * A writer for these rows. Every edit of a value copies all values and tracks of its document, and Auto Key looks through all of them, so each layer is worked on in
 * a small document of its own that holds only its rows; what comes out is put together once. The result is the same as doing it all in the whole document (the test
 * group-math compares them). `write(small, id)` gives the small document with that row changed. Gives null when one of them can't be edited (Auto Key off, and it has
 * keys, but none here): then nothing is written, and the notice names that one.
 */
export function writer(doc, ids, t) {
	const parts = [];
	if (!app.isScene(doc)) parts.push({ doc, ids });
	else {
		const owner = new Map(), of = new Map();
		for (const id of ids) { const l = layerOf(doc, id); if (!of.has(l)) of.set(l, []); of.get(l).push(id); }
		for (const l of doc.layers) if (of.has(l)) { const p = { doc: { ...doc, layers: [l], tracks: {}, statics: {} }, ids: of.get(l) }; parts.push(p); for (const d of app.layerKinds.get(l.kind)?.defs(l) ?? [{ id: l.id }]) owner.set(d.id, p); }
		for (const what of ["tracks", "statics"]) for (const [k, v] of Object.entries(doc[what])) { const p = owner.get(rowPart(k)); if (p) p.doc[what][k] = v; }
	}
	let hard = null; // the one that was refused is asked first the next time, so the notice stays while the drag goes on
	return (write) => {
		const made = new Map();
		for (const p of hard ? [hard, ...parts.filter((x) => x !== hard)] : parts) {
			let after = p.doc; for (const id of p.ids) after = write(after, id); if (after === p.doc) continue;
			const r = app.recorded(p.doc, after, t); if (r.tracks === p.doc.tracks && r.statics === p.doc.statics && r.handTrack === p.doc.handTrack) { hard = p; return null; }
			made.set(p, r);
		}
		if (!made.size) return doc; if (parts[0].doc === doc) return made.get(parts[0]);
		const out = { ...doc, tracks: { ...doc.tracks }, statics: { ...doc.statics } };
		for (const p of parts) { const r = made.get(p); if (r) for (const what of ["tracks", "statics"]) { const was = p.doc[what], now = r[what], to = out[what]; for (const k in was) if (!(k in now)) delete to[k]; for (const k in now) if (now[k] !== was[k] || !(k in was)) to[k] = now[k]; } }
		return out;
	};
}
/** A value that was read from the picture, only when it is another one. */
const put = (doc, id, t, v) => Math.abs(S.shownAt(doc, id, t) - v) <= 1e-9 ? doc : S.setShown(doc, id, t, v);

// --- the things, their places and the handle ---
/** Of these rows those that can be moved in the 3D view now: not hidden, and not the camera one looks through. */
function movers(view, doc, rows) {
	const cam = view.looking() ? view.frame()?.camera?.id : undefined, both = !app.isScene(doc) && rows.includes("Root");
	return rows.filter((id) => !view.hidden(id) && id !== cam && !(both && id === "Body"));
}
/** Each of these with its place: { id, l, parent (its place, sizes included), back (undoes that), turn (that without sizes), p and q in it, world }. */
function placed(view, doc, t, ids) {
	const out = new Map(), scene = app.isScene(doc), frame = scene ? view.frame() : null, pose = scene ? null : app.poseAt(doc, t); if (scene && !frame) return out;
	for (const id of ids) {
		let g; if (scene) g = S.sceneGizmoLocal(doc, frame, id); else { const parent = app.layerFrame(pose, id, view.holds()); g = parent && (id !== "Weapon" || view.partCF("Weapon")) ? { parent, ...app.gizmoLocal(pose, id) } : null; }
		const back = g && G.undone(g.parent.r); if (!back) continue;
		const l = scene ? layerOf(doc, id) : null, turn = unsized(g.parent).r;
		out.set(id, { id, l, joint: !scene || l.id !== id, has: props(doc, id), pose, parent: g.parent, back, turn, p: g.p, q: g.q, world: { p: G.add(g.parent.p, G.turned(g.parent.r, g.p)), r: G.product(turn, G.turnOf(g.q)) } });
	}
	return out;
}
const turns = (s) => s.joint ? s.id !== "Body" : s.has.includes("rotation") || s.has.includes("facing");

let shown = null;
export const hiddenNow = (id) => shown?.hidden(id) ?? false;
/** The 3D view and the places of these rows in it, those left out that can't be moved there. */
export const placesOfThings = (rows) => ({ view: shown, spots: placed(shown, app.store.doc, app.store.time, movers(shown, app.store.doc, rows)) });

export function createGroup(view) {
	const { store, stand, gizmoFrame } = view; shown = view; onTurnRound(() => { keep = null; view.sync(); view.redraw(); });
	let seen = null, state = null, showing = null, keep = null, held = false;
	/** The chosen things as they stand now, or null with fewer than two. */
	function look() {
		const doc = calm(store.doc), sel = store.selection; if (app.isFlat(doc)) return null;
		const rows = chosenThings(doc, sel); if (rows.length < 2) return null;
		const now = [doc, sel, store.time, view.frame(), view.veils(), view.looking(), app.editPrefs().splitRows]; if (seen && now.every((v, i) => v === seen[i])) return state;
		seen = now; const spots = placed(view, doc, store.time, movers(view, doc, rows)), ids = [...spots.keys()], roots = G.rootsOf(ids, (id) => above(doc, id));
		return state = { doc, rows, spots, ids, roots, main: spots.has(main(rows, sel)) ? main(rows, sel) : roots[0] ?? null };
	}
	/** Which way the handle of this kind stands: along the world's axes, or the main one's. */
	function facing(s, mode, upright) {
		if (upright || S.handleSpace() === "world" && mode !== "scale") return EVEN;
		const m = s.spots.get(s.main); return mode === "translate" ? m.turn : m.world.r;
	}
	/** The point the handle stands on and everything turns round. After a turn the box round the things is another one; the point stays while nothing else changed. */
	function point(s) {
		const p = G.turningPoint(new Map(s.roots.map((id) => [id, s.spots.get(id).world])), round);
		return keep && keep.doc === store.doc && keep.sel === store.selection && keep.t === store.time ? { at: keep.at, of: round === "own" ? p.of : () => keep.at } : p;
	}
	/** What the view should show: undefined = this isn't about several things, null = nothing of them can be moved, else the handle. */
	function wanted() {
		const s = look(); if (!s) return undefined; if (!s.ids.length) return null;
		const list = s.ids.map((id) => s.spots.get(id)), mode = S.handleMode(), loose = s.roots.filter((id) => !s.spots.get(id).joint);
		const can = { scale: list.some((x) => !x.joint && x.has.includes("scale")), rotate: s.roots.some((id) => turns(s.spots.get(id))) || loose.length > 1 && round !== "own" };
		const as = mode === "scale" && can.scale ? "scale" : mode === "move" || !can.rotate ? "translate" : "rotate";
		return showing = { mode: as, layer: s.main, all: true, yaw: as === "rotate" && s.roots.some((id) => s.spots.get(id).l?.kind === "precomp") };
	}
	/** Puts the handle where it belongs. While it is dragged it stays with the hand, unless the edit was refused: then it stays where it was. */
	function place(dragging) {
		if (dragging) { if (held) rest(); return; }
		const s = look(); if (!s || !showing) return;
		const { at } = point(s), r = facing(s, showing.mode, showing.yaw);
		gizmoFrame.matrix.set(r[0], r[1], r[2], at[0], r[3], r[4], r[5], at[1], r[6], r[7], r[8], at[2], 0, 0, 0, 1); rest();
	}
	function rest() { stand.position.set(0, 0, 0); stand.quaternion.identity(); stand.scale.set(1, 1, 1); gizmoFrame.updateMatrixWorld(true); }

	/** Whose values a drag of this kind writes: a size those of all layers, the rest only of those that don't come along by themselves. */
	const written = (s, mode) => mode === "scale" ? s.ids.filter((id) => !s.spots.get(id).joint) : s.roots;
	/** One drag of the handle, from the document as the view shows it: { what (for the undo step), next(axis): the document it makes now, end() }. */
	function begin(mode, doc, t) {
		const s = look(), at = point(s), ids = written(s, mode), r = facing(s, mode, showing.yaw), upright = showing.yaw, write = writer(doc, ids, t), near = new Map();
		if (mode === "rotate") for (const id of ids) { const x = s.spots.get(id); if (turns(x)) near.set(id, app.isScene(doc) ? app.sceneAngles(doc, id, t) : id === "Weapon" ? x.pose.weapon.angles : x.pose.joints[id].angles); }
		const sizes = new Map(ids.filter((id) => s.spots.get(id).has.includes("scale")).map((id) => [id, XYZ.map((c) => valueOr(doc, `${id}.scale.${c}`, t, 1))]));
		const own = round === "own"; let gone = [0, 0, 0]; held = false;
		const moved = (small, x, p) => Math.hypot(...G.add(p, x.p, -1)) < NEAR ? small : app.isScene(doc) ? S.setSceneTranslation(small, x.id, t, p) : S.setTranslation(small, x.id, t, p);
		/** The camera's Point of Interest goes along; `to` gives where a point of the world comes to. */
		const aim = (small, x, to) => { if (x.l?.kind !== "camera" || !x.l.twoNode) return small; const id = `${x.id}.poi.`, was = XYZ.map((c) => S.shownAt(doc, id + c, t)), now = G.turned(x.back, G.add(to(G.add(x.parent.p, G.turned(x.parent.r, was))), x.parent.p, -1)); XYZ.forEach((c, i) => { small = put(small, id + c, t, now[i]); }); return small; };
		const doing = {
			translate() {
				const d = G.turned(r, stand.position.toArray()); gone = d; if (Math.hypot(...d) < NEAR) return null;
				return (small, id) => { const x = s.spots.get(id); return aim(moved(small, x, G.add(x.p, G.turned(x.back, d))), x, (p) => G.add(p, d)); };
			},
			rotate() {
				const { x: a, y: b, z: c, w } = stand.quaternion, q = upright ? S.yawOnly([w, a, b, c]) : [w, a, b, c], turn = G.product(G.product(r, G.turnOf(q)), G.flipped(r)); if (G.still(turn)) return null;
				return (small, id) => {
					const x = s.spots.get(id), about = x.joint ? x.world.p : at.of(id);
					if (Math.hypot(...G.add(about, x.world.p, -1)) > NEAR) small = moved(small, x, G.seenFrom(x.parent, x.back, G.turnedAbout(x.world, about, turn)).p);
					small = aim(small, x, (p) => G.turnedAbout({ p, r: EVEN }, about, turn).p); if (!turns(x)) return small;
					const to = app.quatFromMatrix(G.product(G.flipped(x.turn), G.product(turn, x.world.r)));
					if (app.isScene(doc)) { small = app.setSceneRotation(small, id, t, to, near.get(id)); near.set(id, app.sceneAngles(small, id, t)); }
					else { const now = app.gizmoRotation(x.pose, id, to, near.get(id)); near.set(id, now); small = app.setRotation(small, id, t, now); }
					return small;
				};
			},
			scale(axis) {
				const f = G.evenFactor(stand.scale.toArray(), [1, 1, 1], axis); if (Math.abs(f - 1) < NEAR) return null;
				const far = new Map(), target = (id) => G.grown(s.spots.get(id).world, at.at, f).p;
				/** What hangs on a layer hangs on its zero point, which goes another way than its anchor when the size changes. */
				const moving = (id, m) => { const zero = sizes.has(id) && m.l.anchor !== undefined ? view.frame()?.nulls[id]?.p : undefined; return zero ? G.add(G.grown({ p: zero, r: EVEN }, at.at, f).p, zero, -1) : G.add(target(id), m.world.p, -1); };
				/** How far what x hangs from has gone, when that one is among the chosen or hangs from one that is: a size isn't handed on, a place is. */
				const carried = (id) => {
					if (far.has(id)) return far.get(id); far.set(id, [0, 0, 0]);
					const l = doc.layers.find((q) => q.id === id), up = l?.parent; let go = [0, 0, 0];
					if (up) { const m = s.spots.get(up.layer), bone = up.part !== undefined && m?.l.kind === "model" && !m.joint ? s.spots.get(id)?.parent.p ?? null : null; go = bone ? G.add(G.grown({ p: bone, r: EVEN }, at.at, f).p, bone, -1) : m && !m.joint ? moving(up.layer, m) : carried(up.layer); }
					far.set(id, go); return go;
				};
				return (small, id) => {
					const x = s.spots.get(id); if (!own) small = aim(moved(small, x, G.turned(x.back, G.add(target(id), G.add(x.parent.p, carried(id)), -1))), x, (p) => G.add(G.grown({ p, r: EVEN }, at.at, f).p, carried(id), -1));
					return sizes.has(id) ? S.setSceneScale(small, id, t, sizes.get(id).map((v) => G.sized(v, f))) : small;
				};
			}
		};
		return {
			what: many(doc, s.ids), at: at.at,
			next(axis) {
				const how = doing[mode](axis), made = how ? write(how) : doc; held = made === null; if (!held) return made;
				gone = [0, 0, 0]; rest(); return { ...doc };
			},
			end() { held = false; keep = resting() ? null : { doc: store.doc, sel: store.selection, t, at: mode === "translate" && store.doc !== doc ? G.add(at.at, gone) : at.at }; }
		};
	}
	const box = createBox(view);
	return {
		wanted, place, begin, dragged: (mode) => written(look(), mode), press: box.press, boxing: box.busy,
		/** With Ctrl or Shift a click on a chosen model is about the model, not about the bone under it; with a bone as the main one it is about bones. */
		whole(id) { const doc = store.doc; if (id === null || !app.isScene(doc) || doc.layers.some((l) => l.id === id)) return id; const l = layerOf(doc, id); return l && chosenThings().includes(l.id) ? l.id : id; },
		has: (id) => { const rows = chosenThings(); return rows.length > 1 && (rows.includes(S.rowOf(store.doc, id)) || app.isScene(store.doc) && rows.includes(layerOf(store.doc, id)?.id)); },
		look, point: () => { const s = look(); return s && point(s).at; }
	};
}
/** "5 layers", "2 bones", "3 parts" */
export function many(doc, ids) {
	const n = ids.length, what = !app.isScene(doc) ? "part" : ids.every((id) => layerOf(doc, id).id !== id) ? "bone" : "layer"; return `${n} ${what}${n === 1 ? "" : "s"}`;
}
