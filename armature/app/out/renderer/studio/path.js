// The path of the selected part: a line with a dot for each frame of the work area, bigger at its keys, and a ring at the playhead. Of an arm or leg the hand or foot,
// of a bone its end, of anything else its place. Only to look at: drawn on a sheet of its own over the 3D view, in no file and no export.
// After a change only the frames between the changed keys are worked out again, a few milliseconds' worth for each picture, from coarse to fine; until a frame has
// its turn its dot lies on the curve through those that had theirs.
import { app, THREE } from "./app.js";
import { boneOf, boneRow, placeOf, restFor } from "../../shared/kinds.mjs";
import { apart, moves } from "../../shared/base.mjs";
import { chainOf, endAt, rigOf } from "../../shared/pull.mjs";
import { isShakeId } from "../../shared/shake.mjs";
import { countOf, countsNow } from "./pull.js";

/** Milliseconds of work for each picture, and how many the first few frames may take at most (both less while something is being dragged); the most frames shown (a longer work area shows those round the playhead, moving on in steps); how many frames come first. */
const WORK = 3, FIRST = 7, DRAGGED = .5, MOST = 1200, MOVE = 300, AT_ONCE = 24, KEY = "r6anim.path", SAME = 1e-6;
const PARTS = { Neck: "Head", Root: "Torso", RightShoulder: "Right Arm", LeftShoulder: "Left Arm", RightHip: "Right Leg", LeftHip: "Left Leg", Weapon: "Weapon" };

// --- the switch: kept on this PC, off until it is wanted -----------------------------------------------------------------------------------------
let on = false; try { on = localStorage.getItem(KEY) === "1"; } catch (x) { console.warn("the path switch can't be kept:", x.message); }
export const pathOn = () => on;
export function showPath(to = !on) { on = to === true; try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (x) { console.warn("the path switch can't be kept:", x.message); } for (const b of document.querySelectorAll("[data-onion=path]")) b.setAttribute("aria-checked", String(on)); }
/** The switch in the Onion Skin window. */
export function pathRow(box) {
	if (app.isFlat(app.store.doc)) return;
	const row = document.createElement("div"), label = document.createElement("label"), b = document.createElement("button"); row.className = "row"; label.className = "lbl"; label.textContent = "Path"; b.className = "switch"; b.type = "button"; b.dataset.onion = "path";
	b.setAttribute("role", "switch"); b.setAttribute("aria-checked", String(on)); b.setAttribute("aria-label", "Path of the selected part"); label.title = b.title = "A line with a dot for each frame shows how the end of the selected part travels; keys have a bigger dot";
	b.addEventListener("click", () => showPath(!on)); row.append(label, b); box.append(row);
}

// --- where the part is at a time ------------------------------------------------------------------------------------------------------------------
const point = (cf, p) => cf.p.map((v, i) => v + cf.r[i * 3] * p[0] + cf.r[i * 3 + 1] * p[1] + cf.r[i * 3 + 2] * p[2]);
const channels = (row, props) => props.flatMap((p) => ["x", "y", "z"].map((c) => `${row}.${p}.${c}`));
/** The scene around a model that stays where it is, worked out again only when its own place changed. */
let stood = { key: "", frame: null };
function stillFrame(doc, m, frameAt) {
	const key = [m.asset, ...channels(m.id, ["position", "rotation", "scale"]).map((id) => app.valueAt(doc, id, 0))].join(); if (stood.key !== key || !stood.frame.nulls[m.id]) stood = { key, frame: frameAt(0) };
	return stood.frame;
}
/** Where Position lies in the world: at the anchor of a thing that has one. */
const anchorIn = (doc, frame, id) => { const g = app.severalParts.sceneGizmoLocal(doc, frame, id); return g ? point(g.parent, g.p) : null; };
/** Of the selected row: { row, at(t), keys: the channels whose keys get a bigger dot }, or null when it has no path. */
function subjectOf(doc, layer) {
	const holds = app.sceneDeps.holds, frameAt = (t) => app.sceneAt(doc, app.sceneDeps.anims, t, holds);
	if (app.isAnimCam(doc, layer)) return { row: layer, keys: app.partIds(doc, layer), at: (t) => app.animCamAt(doc, t)?.camera.cf.p ?? null };
	if (!app.isScene(doc)) {
		const row = layer === "Body" ? "Root" : layer, part = PARTS[row], hold = holds(doc.weapon), end = /Shoulder|Hip/.test(row) ? [0, -1, 0] : [0, 0, 0];
		return part && (row !== "Weapon" || doc.weapon !== null) ? { row, keys: app.partIds(doc, row), at: (t) => { const cf = app.poseToWorld(app.poseAt(doc, t), hold)[part]; return cf ? point(cf, end) : null; } } : null;
	}
	const l = doc.layers.find((x) => x.id === layer);
	if (l) return { row: layer, keys: app.partIds(doc, layer), at: (t) => { const f = frameAt(t); return (l.kind === "camera" ? f.camera?.id === l.id ? f.camera.cf : null : l.kind === "precomp" ? f.precomps[l.id]?.place : f.nulls[l.id] && l.anchor ? { p: anchorIn(doc, f, l.id) } : f.nulls[l.id])?.p ?? null; } };
	const m = doc.layers.find((x) => x.kind === "model" && boneOf(x, layer) >= 0), rest = m && restFor(m); if (!rest) return null;
	// a model that neither moves nor shakes nor hangs from anything needs the scene worked out once
	const i = boneOf(m, layer), g = rigOf(rest), still = !m.parent && !moves(doc, m.id, { from: 0, to: doc.comp.length }) && !Object.keys(doc.tracks).some((id) => id.startsWith(`${m.id}.`) && doc.tracks[id].length) ? stillFrame(doc, m, frameAt) : null;
	return { row: layer, asset: m.asset, keys: [...new Set([i, ...chainOf(g, i, countOf(m, i)).bones])].flatMap((b) => channels(boneRow(m, b), ["rotation", "position"])), at(t) {
		const frame = still ? { ...still, t } : frameAt(t); if (!frame.nulls[m.id]) return null;
		const top = placeOf(doc, m, frame), had = new Map(), world = (b) => { let c = had.get(b); if (!c) had.set(b, c = app.cfMul(app.cfMul(rest.bones[b].parent < 0 ? top : world(rest.bones[b].parent), rest.rest[b]), app.nullLocal(doc, boneRow(m, b), t))); return c; };
		return endAt(g, i, world);
	} };
}

// --- what a change changed ------------------------------------------------------------------------------------------------------------------------
/** The same all the way down. A drag of 100 bones copies thousands of keys each time, so this must be quick. */
function alike(a, b) {
	if (a === b) return true; if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	let n = 0; for (const k in a) { const x = a[k], y = b[k]; n++; if (x !== y && !alike(x, y)) return false; }
	for (const _ in b) n--; return n === 0;
}
/** The times between which a differs from b, as [from, to] pairs, or null for all of it. */
export function changedBetween(a, b) {
	const out = new Map(); if (a.effects !== undefined || b.effects !== undefined) { if (a === b) return []; return null; } // an effect may look at any other time
	for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
		if (a[k] === b[k] || k === "meta" || k === "markers") continue;
		if (k !== "tracks") { if (alike(a[k], b[k])) continue; return null; }
		for (const id of new Set([...Object.keys(a.tracks), ...Object.keys(b.tracks)])) {
			const x = a.tracks[id] ?? [], y = b.tracks[id] ?? []; if (x === y) continue;
			// how fast a shake is counts for every time after it, and in a loop for those before it too
			if (apart(id) && !(isShakeId(id) && id.endsWith("Amplitude"))) return null;
			if (!x.length || !y.length) { if (x.length !== y.length) return null; continue; }
			let i = 0, j = 0; while (i < x.length && i < y.length && alike(x[i], y[i])) i++; if (i === x.length && i === y.length) continue;
			while (j < x.length - i && j < y.length - i && alike(x[x.length - 1 - j], y[y.length - 1 - j])) j++;
			// up to the last key before the change and the first one after it, which are the same in both
			const from = i > 0 ? x[i - 1].t : -Infinity, to = j > 0 ? x[x.length - j].t : Infinity; out.set(`${from} ${to}`, [from, to]);
		}
	}
	return [...out.values()];
}
/** The frames of the work area and the keys in it, in order: { t, key, p, ok }. */
function listOf(doc, keys, from) {
	const { fps, workArea: [a, b] } = doc.comp, first = Math.ceil(a * fps - 1e-4), last = Math.floor(b * fps + 1e-4), lo = last - first > MOST ? Math.min(last - MOST, Math.max(first, from)) : first, hi = Math.min(last, lo + MOST), at = new Map();
	for (let k = lo; k <= hi; k++) at.set(Math.round(k / fps * 1e5), { t: k / fps, key: false, p: null, ok: false });
	const times = new Set(); for (const id of keys) for (const t of app.keyTimes(doc, id)) times.add(t);
	for (const t of times) { if (t < lo / fps - SAME || t > hi / fps + SAME) continue; const n = Math.round(t * 1e5), s = at.get(n); if (s) s.key = true; else at.set(n, { t, key: true, p: null, ok: false }); }
	return [...at].sort((x, y) => x[0] - y[0]);
}

export function createPath(view) {
	const { el, store, camera } = view, sheet = document.createElement("canvas"), g = sheet.getContext("2d"), css = window.Look.colours({ line: "", key: "", edge: "" }, { line: "--v3-path", key: "--v3-path-key", edge: "--v3-path-edge" });
	sheet.id = "path"; sheet.setAttribute("aria-hidden", "true"); sheet.style.display = "none"; (document.getElementById("pulls") ?? el.lastChild).before(sheet);
	let version = 0, key = [], eye = [], now = null, dirty = true;
	/** What is worked out: { tab, row, asset, doc, version, from, subject, list, by, todo, order, i } */
	let S = null;
	app.sceneDeps.onChange(() => { version++; }); window.Look.onTheme(() => { dirty = true; }, false);
	const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

	/** The part and its frames; keeps what a change left as it was. */
	function find() {
		const doc = store.doc, layer = store.selection.layer; now = null;
		const { fps } = doc.comp, from = Math.floor(store.time * fps / MOVE) * MOVE - (MOST - MOVE) / 2, tab = store.current(), was = S, counts = countsNow(), wanted = on && view.shown() && layer !== null && !view.hidden(layer) && !(app.isScene(doc) && view.looking() && view.frame()?.camera?.id === layer);
		if (wanted && was && was.doc === doc && was.layer === layer && was.tab === tab && was.version === version && was.from === from && was.counts === counts) return;
		const subject = wanted ? subjectOf(doc, layer) : null;
		if (!subject) { S = null; return; }
		const kept = was && was.tab === tab && was.row === subject.row && was.asset === subject.asset && was.version === version;
		const ranges = kept ? was.doc === doc ? [] : changedBetween(was.doc, doc) : null, list = listOf(doc, subject.keys, from); let todo = list.length;
		if (ranges) for (const [n, s] of list) { const o = was.by.get(n); if (!o?.ok || ranges.some(([a, b]) => s.t > a + SAME && s.t < b - SAME)) continue; s.p = o.p; s.ok = true; todo--; }
		S = { tab, row: subject.row, asset: subject.asset, layer, version, doc, from, counts, subject, by: new Map(list), list: list.map((x) => x[1]), todo, order: null, i: 0, filled: false };
		if (todo) plan();
	}
	/** In what order: the ends, the keys and a few between them at once, then every 8th, every 4th, every 2nd, every one. */
	function plan() {
		const { list } = S, n = list.length, first = new Set([0, n - 1]), rest = [], keyed = list.flatMap((s, i) => s.key ? [i] : []);
		// every fourth of them first, so a heavy model has some all along the path
		const spread = (l) => { const s = Math.max(1, Math.ceil(l.length / AT_ONCE)); for (const o of [0, 2, 1, 3]) for (let k = o * s; k < l.length; k += 4 * s) first.add(l[k]); };
		spread(list.map((_, i) => i)); spread(keyed);
		S.order = [...first]; S.atOnce = S.order.length; for (const step of [8, 4, 2, 1]) for (let k = 0; k < n; k += step) if (step === 8 || k % (step * 2)) rest.push(k); S.order.push(...rest);
	}
	function work(k) {
		if (!S.todo) return false;
		const { list, order, atOnce, subject } = S, began = performance.now();
		for (; S.i < order.length && S.todo; S.i++) { const s = list[order[S.i]]; if (s.ok) continue; if (performance.now() - began > (S.i < atOnce ? FIRST : WORK) * k) break; s.p = subject.at(s.t); s.ok = true; S.todo--; }
		fill(); return true;
	}
	/** The frames that still wait: on the curve through the ones that don't. */
	function fill() {
		const { list } = S, done = []; if (!S.todo) return; list.forEach((s, i) => { if (s.ok) done.push(i); });
		const way = (k, c) => { const a = list[done[Math.max(0, k - 1)]], b = list[done[Math.min(done.length - 1, k + 1)]]; return a.p && b.p && b.t > a.t ? (b.p[c] - a.p[c]) / (b.t - a.t) : 0; };
		for (let k = 0; k + 1 < done.length; k++) {
			const i0 = done[k], i1 = done[k + 1]; if (i1 - i0 < 2) continue; const a = list[i0], b = list[i1], d = b.t - a.t;
			if (!a.p || !b.p) { for (let i = i0 + 1; i < i1; i++) list[i].p = null; continue; }
			const m = [0, 1, 2].map((c) => [way(k, c) * d, way(k + 1, c) * d]);
			for (let i = i0 + 1; i < i1; i++) { const u = (list[i].t - a.t) / d, u2 = u * u, u3 = u2 * u; list[i].p = [0, 1, 2].map((c) => (2 * u3 - 3 * u2 + 1) * a.p[c] + (u3 - 2 * u2 + u) * m[c][0] + (3 * u2 - 2 * u3) * b.p[c] + (u3 - u2) * m[c][1]); }
		}
	}

	const v = new THREE.Vector3(), screen = (p) => { if (!p) return null; v.set(p[0], p[1], p[2]).project(camera); return v.z > 1 || v.z < -1 || !Number.isFinite(v.x + v.y) ? null : [(v.x + 1) / 2 * el.clientWidth, (1 - v.y) / 2 * el.clientHeight]; };
	/** Hundreds of equal dots: one is drawn once and then stamped, which is far quicker than a round shape each time. */
	const stamps = new Map();
	function stamp(at, size, colour, r) {
		const id = `${size} ${colour} ${r}`, side = Math.ceil(size + 1) * 2; let s = stamps.get(id);
		if (!s) { if (stamps.size > 8) stamps.clear(); stamps.set(id, s = new OffscreenCanvas(Math.ceil(side * r), Math.ceil(side * r))); const c = s.getContext("2d"); c.scale(r, r); c.fillStyle = colour; c.beginPath(); c.arc(side / 2, side / 2, size, 0, 7); c.fill(); }
		for (const p of at) g.drawImage(s, p[0] - side / 2, p[1] - side / 2, s.width / r, s.height / r);
	}
	function draw() {
		const w = el.clientWidth, h = el.clientHeight, r = window.devicePixelRatio; if (sheet.width !== Math.round(w * r) || sheet.height !== Math.round(h * r)) { sheet.width = Math.round(w * r); sheet.height = Math.round(h * r); sheet.style.width = `${w}px`; sheet.style.height = `${h}px`; }
		g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); g.lineJoin = g.lineCap = "round";
		const at = S.list.map((s) => screen(s.p)), line = new Path2D(), dots = [], keys = new Path2D(), dot = (to, p, size) => { to.moveTo(p[0] + size, p[1]); to.arc(p[0], p[1], size, 0, 7); }; let pen = false, last = null;
		at.forEach((p, i) => {
			if (!p) { pen = false; last = null; return; }
			if (pen) line.lineTo(p[0], p[1]); else line.moveTo(p[0], p[1]); pen = true;
			if (S.list[i].key) dot(keys, p, 5); else if (!last || Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) > 4) { dots.push(p); last = p; }
		});
		g.strokeStyle = g.fillStyle = css.edge; g.lineWidth = 3.4; g.stroke(line); stamp(dots, 3.6, css.edge, r);
		g.strokeStyle = g.fillStyle = css.line; g.lineWidth = 1.4; g.stroke(line); stamp(dots, 2.3, css.line, r);
		g.strokeStyle = css.edge; g.lineWidth = 3; g.stroke(keys); g.fillStyle = css.key; g.fill(keys);
		const p = screen(now); if (p) { const ring = new Path2D(); ring.arc(p[0], p[1], 10, 0, 7); g.strokeStyle = css.edge; g.lineWidth = 5; g.stroke(ring); g.strokeStyle = css.key; g.lineWidth = 2.2; g.stroke(ring); }
	}
	/** Once a picture, before it is drawn: does nothing while nothing changed and nothing waits. */
	function place() {
		if (!on && !S) return;
		const next = [on, store.current(), store.doc, store.time, store.selection.layer, view.shown(), view.veils(), view.looking(), version, countsNow()], other = !same(next, key), m = camera.matrixWorld.elements, seen = [...m, ...[0, 5, 8, 9].map((i) => camera.projectionMatrix.elements[i]), el.clientWidth, el.clientHeight, window.devicePixelRatio];
		const changed = S !== null && key[2] !== store.doc; if (other) { key = next; find(); if (S) now = S.subject.at(store.time); sheet.style.display = S ? "block" : "none"; }
		if (!S) return;
		const more = work(changed ? DRAGGED : 1); if (!other && !more && !dirty && same(seen, eye)) return;
		eye = seen; dirty = false; draw();
	}
	return {
		place,
		/** For the tests: the dots in the world and on the page, how many still wait. */
		state() { if (!S) return null; const r = view.canvas.getBoundingClientRect(), on2 = (p) => { const s = screen(p); return s && [s[0] + r.left, s[1] + r.top]; }; return { row: S.row, wait: S.todo, now, ring: on2(now), dots: S.list.map((s) => ({ t: s.t, key: s.key, ok: s.ok, p: s.p })) }; },
		at: (t) => S?.subject.at(t) ?? null
	};
}
