// The Graph Editor: the Value, Easing ("transition" in the code) and Speed graphs of every chosen part, with all its keys, over the whole animation. The bundle makes one with createGraph(el, store, opts).
// This file must not import the bundle, which imports it: the app's own functions come in through `core` (graphEditor(core), called once in the bundle).
import { axisOf, axisSort, axisWords } from "../../shared/axes.mjs";
import { drawing, RULER, KEY_R, STRIP, PART_VARS, DASHES, partColour, axisColour, axisVar } from "./graph-draw.js";
import { fileTrack, perOf, shownTrack, toShown } from "../../shared/shake.mjs";
import { rule, fit as allowed } from "../../shared/base.mjs";
import { label, runner, stretching, nearest, fixtures } from "./stretch.js";
import { ACROSS } from "../../shared/one-side.mjs";

const { Look, Suite } = window;
const SAME = 1e-6, HAND = "Weapon.hand", PAD = 14, MOST = 400, LANE = 40;
/** How near to a key's point a press takes hold of it, in pixels; points this close together are one spot, where the axis taken last comes first. */
const GRAB = 10, SPOT = 3;
/** Which graph was chosen last, on this PC and for every file. Value for whoever never chose one. */
const KEPT = "r6anim.graph", KINDS = ["value", "transition", "speed"];
function keptKind() { try { const k = localStorage.getItem(KEPT); return KINDS.includes(k) ? k : "value"; } catch (x) { console.warn("which graph was shown last can't be read:", x.message); return "value"; } }
/** What each graph is for, in a few words beside the names. */
const WHAT = { value: "Drag a point: up or down changes its value, sideways its frame", transition: "How it moves from one keyframe to the next, not its value", speed: "How fast the value changes" };
const near = (a, b) => Math.abs(a - b) <= SAME, r5 = (t) => Math.round(t * 1e5), clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const T1 = 1 / 3, T2 = 2 / 3, NEAR_END = ACROSS / 100, FAR_END = 1 - NEAR_END;

/** Which keys are selected, to be asked thousands of times a picture. */
export function keyIndex(keys) {
	const by = new Map(); for (const k of keys) { let s = by.get(k.id); if (!s) by.set(k.id, s = new Set()); s.add(r5(k.t)); }
	return (id, t) => { const s = by.get(id); return s !== undefined && (s.has(Math.round(t * 1e5 - .1)) || s.has(Math.round(t * 1e5 + .1))); };
}

export function graphEditor(core) {
	const { timeX, xTime, follow, snapshotGesture, trioOf, valueAt, evaluate, velocity, transitionOf, setTransition, clampCurve, moveDocKeys, shiftDocKeyValues, setDocKeysEase, setHandleFromPoint, setEaseSide, editDocKeys, keptCurves, propName, propLabel } = core;
	const D = drawing(core), S = stretching(core), { valueY, yValue } = D;

	/** One colour for each part, the same whatever else is chosen as long as eight are enough; two that fall together: the later one takes a free colour. */
	function dye(parts) {
		const used = PART_VARS.map(() => 0);
		for (const p of parts) { let c = p.home % 8; if (used[c] && used.includes(0)) while (used[c]) c = (c + 1) % 8; p.colour = c; p.shape = (c + used[c]++) % 4; }
	}
	/** What a lane shows, worked out once for each state of its tracks: its key times and its moves, axes that go from the same key to the same key together. */
	function laneOf(part, ids, tracks) {
		const times = new Map(), groups = new Map(), lane = { part, ids, tracks };
		ids.forEach((id, n) => tracks[n].forEach((k, i, tr) => {
			const a = r5(k.t); let at = times.get(a); if (!at) times.set(a, at = { t: k.t, ids: [] }); at.ids.push(id);
			const next = tr[i + 1]; if (!next) return;
			const key = a + "|" + r5(next.t); let g = groups.get(key); if (!g) groups.set(key, g = { ta: k.t, tb: next.t, segs: [] }); g.segs.push({ id, n, i });
		}));
		lane.times = [...times.values()].sort((a, b) => a.t - b.t);
		lane.moves = [...groups.values()].sort((a, b) => a.ta - b.ta || a.tb - b.tb).map((g) => moveOf(lane, g.ta, g.tb, g.segs));
		return lane;
	}
	/** Only the keys round a move are handed over: the app's own function looks for the key from the start of a track. */
	const shapeOf = (list, ta) => transitionOf({ tracks: Object.fromEntries(list.flatMap(({ lane, segs }) => segs.map(({ id, n, i }) => [id, lane.tracks[n].slice(Math.max(0, i - 1), i + 3)]))) }, list.flatMap((m) => m.segs.map((s) => s.id)), ta);
	function moveOf(lane, ta, tb, segs) { let shape = null; return { lane, ta, tb, segs, get shape() { return shape ??= shapeOf([this], ta); } }; }

	return function createGraph(host, store, opts = {}) {
		const first = keptKind(); let mode = first === "speed" ? "speed" : "value", trans = first === "transition", separate = true, snap = false, visible = false, busy = false, box = null;
		const root = el("div", "graph"); root.dataset.graphEditor = "";
		const head = el("div", "graph-head"), plot = el("div", "graph-plot"), canvas = el("canvas"), hint = el("div", "graph-hint"), over = el("i", "graph-bar-x"), overY = el("i", "graph-bar-y"), foot = el("div", "graph-foot"), bar = el("div", "graph-bar"), zoomer = el("div", "graph-zoom"), timer = el("div", "graph-zoom graph-time"), offer = el("div", "graph-offer");
		offer.hidden = true; plot.append(canvas, hint, over, overY, offer); foot.append(timer, bar, zoomer); root.append(head, plot, foot); root.style.display = "none"; host.appendChild(root);
		const kinds = el("div", "seg"); bar.appendChild(kinds);
		const button = (id, text, title, to = bar) => { const b = el("button", to === kinds ? "" : "btn", text); b.dataset.graph = id; b.title = title; to.appendChild(b); return b; };
		const drawn = (b, icon) => { b.append(Suite.icon(icon)); b.setAttribute("aria-label", b.title); return b; };
		const valueBtn = button("value", "Value", "The value at each keyframe. Drag a point to change it", kinds), transBtn = button("transition", "Easing", "How it moves from one keyframe to the next, not its value. One curve for every axis at once", kinds), speedBtn = button("speed", "Speed", "How fast the value changes", kinds);
		bar.appendChild(el("span", "sep"));
		const sepBtn = button("separate", "Separate Dimensions", "Rotation as pitch, yaw and roll curves (off: only the selected one)"), snapBtn = button("snap", "Snap", "Snap dragged keys to the CTI, markers and other keys");
		const prevBtn = drawn(button("prev-move", "", "The move before this one"), "back"), nextBtn = drawn(button("next-move", "", "The move after this one"), "next");
		const holdBtn = button("hold", "Hold", "Toggle hold on the selected keys"), linBtn = button("linear", "Linear", "Linear in and out"), easeBtn = button("easy-ease", "Easy Ease", "Easy Ease (F9)");
		const inBtn = button("ease-in", "Ease In", "Easy Ease In (Shift+F9)"), outBtn = button("ease-out", "Ease Out", "Easy Ease Out (Ctrl+Shift+F9)"), velBtn = button("velocity", "Velocity…", "Keyframe Velocity (Ctrl+Shift+K)");
		// the zoom of the time stands where the timeline has its own, with the same sizes, so it stays put when the tab changes
		const glass = el("button", "graph-glass"); glass.type = "button"; glass.tabIndex = -1; glass.title = "Show the whole animation"; glass.setAttribute("aria-label", glass.title); glass.append(Suite.icon("search")); timer.append(glass);
		const slider = el("input"); Object.assign(slider, { type: "range", min: "0", max: "1", step: "0.001", value: "0", title: "Zoom in time, about the playhead (= - \\, or Alt+wheel at the pointer)" }); slider.dataset.graphZoom = ""; timer.append(slider);
		const outT = drawn(button("time-out", "", "Zoom out in time (-)", timer), "minus"), inT = drawn(button("time-in", "", "Zoom in on time, about the playhead (=, or Alt+wheel at the pointer)", timer), "plus");
		zoomer.append(el("span", "", "Height"));
		const outV = drawn(button("height-out", "", "Lower curves (Ctrl+wheel)", zoomer), "minus"), inV = drawn(button("height-in", "", "Higher curves (Ctrl+wheel at the pointer)", zoomer), "plus");
		const offerBtn = el("button", "btn", "Show Value Graph"); offerBtn.type = "button"; offer.append(el("span", "", "This graph has no values to drag."), offerBtn);
		const fitBtn = button("fit", "Fit", "Show the whole animation; press again for just the part with keyframes", zoomer);
		const ctx = canvas.getContext("2d"), base = document.createElement("canvas"), bctx = base.getContext("2d");
		const width = () => plot.clientWidth, height = () => plot.clientHeight, span = () => Math.max(store.doc.comp.length, 1 / store.doc.comp.fps), usable = () => Math.max(width() - PAD * 2, 10);

		// ---- the view, kept for each open file: `z` times the whole animation from `t0`; for the Value and Speed graph the values from v0 to v1, for the lanes their height
		const views = new WeakMap(), newView = () => ({ key: "", z: 1, t0: 0, vert: {}, tall: 1, scroll: 0, ranges: new Map(), fitted: false, held: null });
		const view = () => { const tab = opts.tab?.() ?? store; let v = views.get(tab); if (!v) views.set(tab, v = newView()); return v; };
		function geo() {
			const v = view(), w = width(), hh = height(), bottom = hh - 10, r = v.vert[mode]?.range ?? { v0: -1, v1: 1 }, flat = { width: w, height: hh, scrollY: 0, bottom, v0: r.v0, pxPerUnit: Math.max(bottom - RULER - 10, 10) / (r.v1 - r.v0) };
			if (v.held) return { ...flat, ...v.held };
			const px = usable() / span() * v.z; v.t0 = clamp(v.t0, 0, Math.max(0, span() - usable() / px));
			return { ...flat, t0: v.t0, pxPerSec: px };
		}
		const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }, clientOf = (x, y) => { const r = canvas.getBoundingClientRect(); return [r.left + x, r.top + y]; };

		// ---- what is shown: the chosen parts, whole, whichever of their keys are selected. Only a click on a property's own row (`only`) narrows it down to that property
		let seen = null, lanesHad = new Map();
		function scope() {
			const { doc, selection: sel } = store, split = core.splitRows();
			if (seen && seen.doc === doc && seen.sel === sel && seen.split === split && seen.separate === separate) return seen;
			const chosen = new Set(core.chosenRows(doc, sel)), only = sel.only === true && sel.props.length ? new Set(sel.props) : null, picked = new Set(sel.props);
			const parts = chosen.size ? core.rowDefs(doc, chosen).map((p) => ({ ...p, ids: p.ids.filter((id) => id !== HAND && rule(id)?.graph !== false && (!only || only.has(id))) })).filter((p) => p.ids.length) : [];
			dye(parts);
			const same = seen && seen.sel === sel; // the index of the selected keys outlives a change of the doc
			let lanes = null; // the Value and Speed graphs don't show them: with 100 bones, working them out would be most of the page's work at every step of a drag
			seen = { doc, sel, split, separate, parts, get lanes() { return lanes ??= lanesOf(doc, parts); }, get laned() { return lanes !== null; }, only, picked, on: same ? seen.on : keyIndex(sel.keys), curves: null, picks: null, now: null, tag: {} };
			return seen;
		}
		/** The lanes of these parts; one whose tracks are the ones it had is taken over as it is. */
		function lanesOf(doc, parts) {
			const had = lanesHad, lanes = []; lanesHad = new Map();
			for (const p of parts) {
				const ids = p.ids.filter((id) => doc.tracks[id]?.length); if (!ids.length) continue;
				const was = had.get(p.layer), tracks = ids.map((id) => doc.tracks[id]), lane = was && was.ids.length === ids.length && ids.every((id, i) => was.ids[i] === id && was.tracks[i] === tracks[i]) ? was : laneOf(p, ids, tracks);
				lane.part = p; lanes.push(lane); lanesHad.set(p.layer, lane);
			}
			return lanes;
		}
		/** The channels of the Value and Speed graphs. One part: its axes in their colours, still ones too. Several: the colour is the part's, the axes differ by their line. */
		function curves() {
			const s = scope(); if (s.curves) return s.curves;
			const several = s.parts.length > 1, out = [], lead = core.rowOf(s.doc, s.sel.layer ?? ""); // the part taken hold of last has the thicker lines
			for (const p of s.parts) {
				const ids = [], trios = new Set(), order = new Map(p.all.map((id, i) => [id, i])), kinds = []; // one part: its axes have the colours, and a second property with keys (a slide beside the rotation) has other dashes
				for (const id of p.ids) {
					const trio = trioOf(id); if (!trio) { ids.push(id); continue; }
					if (trios.has(trio)) continue; trios.add(trio);
					const three = p.all.filter((x) => trioOf(x) === trio); if (separate) ids.push(...three); else ids.push(three.find((x) => s.picked.has(x) && s.sel.keys.some((k) => k.id === x)) ?? three.find((x) => s.picked.has(x)) ?? three[0]);
				}
				for (const id of ids) {
					const track = s.doc.tracks[id]?.length ? shownTrack(id, s.doc.tracks[id]) : null; if (several && !track) continue; const kind = trioOf(id) ?? id; if (!several && track && !kinds.includes(kind)) kinds.push(kind);
					out.push({ id, part: p, track, still: track ? 0 : toShown(id, valueAt(s.doc, id, store.time)), colour: several ? partColour(p) : axisColour(id), dash: several ? DASHES[(order.get(id) ?? 0) % DASHES.length] : DASHES[Math.max(0, kinds.indexOf(kind)) % DASHES.length], shape: several ? p.shape : 0, lead: several && p.layer === lead, several });
				}
			}
			return s.curves = out;
		}
		const shownIds = () => trans ? scope().lanes.flatMap((l) => l.ids) : curves().map((c) => c.id);
		const allIds = () => scope().parts.flatMap((p) => p.ids);

		// ---- the move being shaped
		/** The moves both of whose keys are selected, lane by lane; of a move that is only partly selected, that part. */
		function picks() {
			const s = scope(); if (s.picks) return s.picks;
			const out = [];
			if (s.sel.keys.length) for (const lane of s.lanes) for (const m of lane.moves) {
				const segs = m.segs.filter(({ id }) => s.on(id, m.ta) && s.on(id, m.tb)); if (segs.length) out.push(segs.length === m.segs.length ? m : moveOf(lane, m.ta, m.tb, segs));
			}
			return s.picks = out;
		}
		/** The lanes with selected keys, narrowed to the selected channels: what the single picked key is about. */
		function touched() {
			const s = scope(), keys = s.sel.keys.filter((k) => k.id !== HAND); if (!keys.length) return { at: null, moves: s.lanes.flatMap((l) => l.moves) };
			const ids = new Set(keys.map((k) => k.id)), moves = s.lanes.filter((l) => l.ids.some((id) => ids.has(id))).flatMap((l) => l.moves.flatMap((m) => {
				const segs = s.picked.size ? m.segs.filter(({ id }) => s.picked.has(id)) : m.segs; return !segs.length ? [] : segs.length === m.segs.length ? [m] : [moveOf(l, m.ta, m.tb, segs)];
			}));
			return moves.length ? { at: keys[0].t, moves } : { at: null, moves: s.lanes.flatMap((l) => l.moves) };
		}
		/** The moves that leave together at the latest start up to `at` and arrive first. */
		function together(moves, at) {
			let ta = -Infinity, first = Infinity; for (const m of moves) { if (m.ta <= at + SAME && m.ta > ta) ta = m.ta; if (m.ta < first) first = m.ta; }
			if (ta === -Infinity) ta = first;
			let tb = Infinity; for (const m of moves) if (near(m.ta, ta) && m.tb < tb) tb = m.tb;
			return moves.filter((m) => near(m.ta, ta) && near(m.tb, tb));
		}
		/** { ta, tb, main (its part in each lane), all (every move an edit shapes), shape, ids, moves (how many) } or null. */
		function current() {
			const s = scope(), { time } = store; if (s.now?.time === time) return s.now.move;
			const chosen = picks(); let main, all;
			if (chosen.length) { const under = chosen.filter((m) => m.ta <= time + SAME && time < m.tb); main = under.length ? together(under, time) : together(chosen, -Infinity); all = chosen; }
			else { const t = s.touched ??= touched(); main = all = together(t.moves, t.at ?? time); }
			const { ta, tb } = main[0] ?? {}, had = s.now?.move, move = !main.length ? null : had && had.ta === ta && had.tb === tb && had.main.length === main.length && had.all.length === all.length ? had
				: { ta, tb, main, all, ids: main.flatMap((m) => m.segs.map((x) => x.id)), shape: main.length === 1 ? main[0].shape : shapeOf(main, ta), moves: new Set(all.map((m) => r5(m.ta))).size };
			s.now = { time, move }; return move;
		}
		const starts = (m) => m.all.flatMap(({ ta, segs }) => segs.map(({ id }) => ({ id, t: ta })));
		/** "Right Arm Rotation + Position, frame 12 to 30". */
		function titleOf(m) {
			const { doc } = store, { fps } = doc.comp, parts = [...new Set(m.all.map((x) => x.lane.part.label + "\n" + x.lane.part.layer))], props = [...new Set(m.ids.map((id) => propName(doc, id)))];
			const name = parts.length === 1 ? `${m.main[0].lane.part.label} ${props.join(" + ")}` : `${parts.length} parts`;
			return `${name}, frame ${Math.round(m.ta * fps)} to ${Math.round(m.tb * fps)}${m.moves > 1 ? ` (shaping ${m.moves} moves)` : ""}`;
		}
		const noteOf = (m) => m.shape.still ? "Nothing moves between these two keyframes" : m.shape.mixed || m.main.length > 1 && m.main.some((x) => x.shape.mixed) ? "The axes are eased differently: an edit here gives them all this curve" : m.shape.kind === "hold" ? "Hold: the pose jumps at the second keyframe" : null;
		/** Shape the picked moves, one undo step. */
		function shapeMove(kind, curve, text, straight) { const m = current(); if (m) store.apply((d) => setTransition(d, starts(m), { kind, curve, ...straight && { straight, across: ACROSS } }), text); }

		// ---- selecting from here. The keys' channels stay named in `props`, so a second Delete after the keys are gone never takes a whole layer (commands.ts deleteKeys, deleteSceneLayer)
		const select = (keys, layer) => { const sel = store.selection; store.setSelection({ ...sel, keys, layer: layer ?? sel.layer, props: sel.props.length || !keys.length && !core.isScene(store.doc) ? sel.props : allIds() }); };
		const endsOf = (list) => { const got = new Set(), keys = []; for (const m of list) for (const { id } of m.segs) for (const t of [m.ta, m.tb]) { const k = id + "|" + r5(t); if (!got.has(k)) { got.add(k); keys.push({ id, t }); } } return keys; };
		let stepped = null;
		/** The move before or after the one shown; it stays among the parts the first step began with. */
		function stepMove(dir) {
			const m = current(); if (!m) return;
			const s = scope(), moves = stepped?.sel === store.selection ? s.lanes.flatMap((l) => l.moves).filter((x) => stepped.layers.has(x.lane.part.layer)) : (s.touched ??= touched()).moves;
			const times = [...new Map(moves.map((x) => [r5(x.ta), x.ta])).values()].sort((a, b) => a - b), i = clamp(times.findIndex((t) => near(t, m.ta)) + dir, 0, times.length - 1), to = together(moves, times[i]); if (!to.length) return;
			store.setTime(to[0].ta); select(endsOf(to)); stepped = { sel: store.selection, layers: new Set(moves.map((x) => x.lane.part.layer)) };
		}

		// ---- where the lanes are
		function rangeOf(lane) {
			const v = view(); let r = v.ranges.get(lane.part.layer);
			if (!r) { let lo = 0, hi = 1; for (const m of lane.moves) if (m.shape.kind === "curve") { lo = Math.min(lo, m.shape.curve[1], m.shape.curve[3]); hi = Math.max(hi, m.shape.curve[1], m.shape.curve[3]); } v.ranges.set(lane.part.layer, r = [Math.max(-1.1, lo) * 100 - 10, Math.min(2.1, hi) * 100 + 10]); }
			return r;
		}
		function lanes() {
			const s = scope(), v = view(), n = s.lanes.length, room = Math.max(height() - RULER, 10), h = Math.max(n > 1 ? LANE : 10, Math.floor(room / Math.max(1, n))) * Math.max(1, v.tall), whole = h * n;
			v.scroll = clamp(v.scroll, 0, Math.max(0, whole - room));
			const list = s.lanes.map((lane, i) => {
				const top = RULER + i * h - v.scroll, bottom = top + h, band = h >= 60 ? 16 : 0, [a, b] = rangeOf(lane), mid = (a + b) / 2, half = (b - a) / 2 / Math.min(1, v.tall), y0 = bottom - STRIP - 2, y1 = top + band + 3;
				return Object.assign(lane, { r: { top, bottom, band, y: (p) => y0 - (p - mid + half) / (half * 2) * (y0 - y1), pct: (y) => (y0 - y) / (y0 - y1) * half * 2 + mid - half } });
			});
			return { list, h, whole, room };
		}

		// ---- fitting and zooming. The view stays where it was put until Fit is pressed or other parts are chosen: never because of the playhead or a drag in here. Only the height of the Value and Speed graph
		// follows an edit that takes a value out of view, unless it was set by hand
		const roomFor = (id) => core.isAngle(id) ? 30 : (core.fieldLook(store.doc, id)?.step ?? 0) >= 1 ? 50 : 1, rangeNow = () => D.rangeOf(curves(), mode, roomFor);
		let pressed = false; // somewhere a number, a ring or a key is being dragged
		const letGo = () => { if (!pressed) return; pressed = false; schedule(); };
		for (const n of ["pointerup", "pointercancel"]) window.addEventListener(n, letGo, true); window.addEventListener("blur", letGo); window.addEventListener("pointerdown", () => { pressed = true; }, true);
		/** Keep what was edited in view. During a drag elsewhere the range only grows, just as far as the value goes, so nothing jumps; afterwards it gets its margins back, and shrinks when it has become far too wide. */
		function followHeight() {
			const r = view().vert[mode], s = scope(); if (!r || r.own || from || view().held || (separate ? r.doc === s.doc : r.tag === s.tag)) return;
			const want = D.spread(curves(), mode), { v0, v1 } = r.range; if (!want) return;
			if (pressed) { if (want[0] < v0 || want[1] > v1) r.range = { v0: Math.min(v0, want[0]), v1: Math.max(v1, want[1]) }; return; }
			r.tag = s.tag; r.doc = s.doc; const edge = (v1 - v0) * .01, low = want[0] < v0 + edge, high = want[1] > v1 - edge;
			if (want[1] - want[0] < (v1 - v0) * .4) { const whole = rangeNow(); if (whole.v1 - whole.v0 < (v1 - v0) * .4) { r.range = whole; return; } }
			if (!low && !high) return; const lo = low ? want[0] : v0, hi = high ? want[1] : v1, m = (hi - lo) * .08; r.range = { v0: low ? lo - m : lo, v1: high ? hi + m : hi };
		}
		const keyed = () => curves().some((c) => c.track);
		function ensureFit() {
			if (!visible || busy) return;
			const s = scope(), v = view(); if (!s.parts.length) return;
			const key = s.parts.map((p) => p.layer).join() + (s.only ? "|" + [...s.only].join() : "");
			if (v.key !== key) Object.assign(v, newView(), { key });
			if (!trans && (!v.vert[mode] || !v.vert[mode].keyed && keyed())) v.vert[mode] = { range: rangeNow(), keyed: keyed(), tag: s.tag, doc: s.doc };
			if (!trans) followHeight();
		}
		function fit() {
			const v = view(), close = v.fitted, { key } = v; Object.assign(v, newView(), { key }); ensureFit();
			if (close) {
				const ts = trans ? scope().lanes.flatMap((l) => l.times.map((k) => k.t)) : curves().flatMap((c) => (c.track ?? []).map((k) => k.t)); let a = Infinity, b = -Infinity; for (const t of ts) { if (t < a) a = t; if (t > b) b = t; }
				if (b - a > SAME) { const m = (b - a) * .04, lo = Math.max(0, a - m); v.z = clamp(span() / (Math.min(span(), b + m) - lo), 1, MOST); v.t0 = lo; }
			}
			v.fitted = !close; schedule();
		}
		const touchedView = () => { view().fitted = false; schedule(); };
		/** Zoom time to z times the whole, the time `at` staying under pixel x. */
		function timeTo(z, at, x) { const v = view(); v.z = clamp(z, 1, MOST); v.t0 = at - (x - PAD) / (usable() / span() * v.z); touchedView(); }
		/** The buttons, the slider and the keys zoom about the playhead, or the middle when it isn't in view. */
		function timeBy(z) { const g = geo(), x = timeX(g, store.time), on = x >= 0 && x <= g.width; timeTo(z, on ? store.time : xTime(g, g.width / 2), on ? x : g.width / 2); }
		function heightBy(f, y = null) {
			const v = view(), g = geo();
			if (trans) {
				const { h } = lanes(), at = (y ?? RULER + (g.height - RULER) / 2) - RULER, row = (at + v.scroll) / h; v.tall = clamp(v.tall * f, .2, 40);
				v.scroll = row * lanes().h - at;
			} else { const at = yValue(g, y ?? (RULER + g.height) / 2), r = v.vert[mode]?.range ?? { v0: -1, v1: 1 }, k = clamp((r.v1 - r.v0) / f, 1e-6, 1e8) / (r.v1 - r.v0); v.vert[mode] = { range: { v0: at + (r.v0 - at) * k, v1: at + (r.v1 - at) * k }, keyed: true, own: true }; }
			touchedView();
		}
		const upBy = (px) => { const v = view(); if (trans) { v.scroll += px; lanes(); } else { const g = geo(), d = px / g.pxPerUnit, r = v.vert[mode]?.range ?? { v0: -1, v1: 1 }; v.vert[mode] = { range: { v0: r.v0 - d, v1: r.v1 - d }, keyed: true, own: true }; } touchedView(); };
		const alongBy = (px) => { const v = view(); v.t0 += px / geo().pxPerSec; geo(); touchedView(); };
		function zoomTime(kind) { if (kind === "fit") { view().t0 = 0; view().z = 1; touchedView(); } else timeBy(view().z * (kind === "in" ? 1.5 : 1 / 1.5)); }

		// ---- the line over the plot: which move is shaped, or which line is whose. It wraps; nothing is cut off
		let said = "", least = "", tallest = 0;
		const swatch = (part) => { const s = el("i", "graph-dot s" + part.shape); s.style.setProperty("--part", `var(${PART_VARS[part.colour]})`); return s; };
		/** "Right Arm Rotation X (Pitch)": a channel's whole name. */
		const nameOf = (id) => { const full = propLabel(store.doc, id); return axisOf(id) ? full.slice(0, -id.split(".").pop().length) + axisWords(id) : full; };
		const what = el("span", "graph-what"); let hotAt = "";
		/** The name of the curve that is under the pointer or dragged stands out. */
		function hot(id) { if (id === hotAt) return; hotAt = id; for (const c of head.querySelectorAll(".chip[data-of]")) c.classList.toggle("on", c.dataset.of === id); }
		function heading(m) {
			const s = scope(), several = s.parts.length > 1, title = trans && m ? titleOf(m) : "", note = trans && m ? noteOf(m) : null, room = `${root.clientWidth}|${root.clientHeight < 280}|${trans}|${view().key}`;
			const sig = trans ? `t|${title}|${note}` : `${mode}|${curves().map((c) => c.id + c.part.colour + c.part.shape + c.part.label + c.dash).join()}`;
			if (sig + room === said) return; said = sig + room;
			if (least !== room) { least = room; tallest = 0; head.style.minHeight = ""; }
			head.replaceChildren(); hotAt = "";
			if (trans) { if (m) { head.append(el("b", "", title)); if (note) head.append(el("span", "note", note)); } }
			else {
				const chips = [], chip = (first, text) => { const c = el("span", "chip"); c.append(first, el("span", "", text)); chips.push(c); return c; };
				if (!several) for (const id of axisSort(curves().map((c) => c.id))) { const c = curves().find((x) => x.id === id), i = el("i", "graph-line" + (c.track ? "" : " still")); i.style.setProperty("--part", `var(${axisVar(c.id)})`); if (c.dash.length) { i.classList.add("dashed"); i.style.setProperty("--on", c.dash[0] + "px"); i.style.setProperty("--off", c.dash[0] + c.dash[1] + "px"); } chip(i, nameOf(c.id)).dataset.of = id; }
				else {
					const parts = new Set(curves().map((c) => c.part)), lines = new Map();
					for (const p of parts) chip(swatch(p), p.label).dataset.of = p.layer;
					for (const c of curves()) { const text = propName(s.doc, c.id) + (axisOf(c.id) ? " " + axisWords(c.id) : c.id.split(".")[2] ? " " + c.id.split(".")[2].toUpperCase().replace(/^(.)(.+)$/, (_, a, b) => a + b.toLowerCase()) : ""); if (!lines.has(c.dash)) lines.set(c.dash, new Set()); lines.get(c.dash).add(text); }
					const names = [...lines].map(([dash, texts]) => { const g = document.createElementNS("http://www.w3.org/2000/svg", "svg"), l = document.createElementNS("http://www.w3.org/2000/svg", "line"); g.setAttribute("class", "graph-dash"); g.setAttribute("viewBox", "0 0 34 8"); for (const [k, v] of Object.entries({ x1: 1, x2: 33, y1: 4, y2: 4, "stroke-dasharray": dash.join(" ") })) l.setAttribute(k, v); g.append(l); const c = chip(g, [...texts].join(", ")); c.classList.add("axis"); return c; });
					head.append(...chips.filter((c) => !names.includes(c)), ...names);
					// at most two lines of names: the rest is counted, and each line says its name under the pointer
					const list = chips.filter((c) => !names.includes(c)), more = el("span", "chip more"); let hidden = 0;
					while (head.scrollHeight > 58 && hidden < list.length - 1) { hidden++; list[list.length - hidden].remove(); more.textContent = `+ ${hidden} more`; if (!more.isConnected) head.insertBefore(more, names[0] ?? null); }
				}
				if (!several) head.append(...chips);
			}
			// what the graph is for: behind the names, or in a line of its own unless the graph is low; its button's tip says it always
			what.textContent = WHAT[trans ? "transition" : mode]; const top = head.lastElementChild?.offsetTop; head.append(what); if (top !== undefined && what.offsetTop > top + 8 && root.clientHeight < 280) what.remove();
			const h = head.offsetHeight; if (h > tallest) { tallest = h; head.style.minHeight = h + "px"; } // it only grows, so the curves don't jump while the playhead moves
		}
		const wanted = () => trans ? current() ? "" : scope().parts.length ? "These parts have no two keyframes yet. Add some, and the moves between them show up here" : "Select a part with at least two keyframes to shape the moves between them" : curves().length ? "" : scope().parts.length ? "These parts have no keyframes yet" : "Select a part to see the curves of its values";

		// ---- drawing: the curves on a picture of their own, made anew only when they or the view changed; the playhead over it
		let pending = false, last = [], from = null, kept = "", count = null; const back = document.createElement("canvas"), kctx = back.getContext("2d");
		/** While keys are dragged in the Value and Speed graphs, the curves that stay as they were in `start` are a picture of their own (`back`), so only the others are drawn at each step. Afterwards all is drawn anew. */
		function dragged(start) { from = start; if (kept) { kept = ""; last = []; back.width = 0; } if (!start) schedule(); } // the height follows once the drag is over
		function quick(list, now, W, H) {
			if (!from) return null;
			const moved = new Set(list.filter((c) => c.track !== (from.tracks[c.id]?.length ? shownTrack(c.id, from.tracks[c.id]) : null))); if (moved.size * 2 > list.length) return null;
			// all that the kept picture shows: the view, the curves that stay, and which of their keys are selected
			const still = list.filter((c) => !moved.has(c)), ids = new Set(still.map((c) => c.id)), on = store.selection.keys.filter((k) => ids.has(k.id));
			const key = [...now.slice(1), W, H, ...still.map((c) => [c.id, c.colour, c.dash, c.shape, c.lead, c.still].join()), ...on.map((k) => k.id + "@" + k.t)].join("|"), fresh = key !== kept; if (fresh) { kept = key; back.width = W; back.height = H; }
			return { ctx: kctx, moved, fresh };
		}
		function paint() {
			pending = false; if (!visible || !plot.clientWidth || !plot.clientHeight) return; // a low panel can leave no room between the heading and the foot: the observer below paints once there is some
			ensureFit(); const m = trans ? current() : null; heading(m);
			const say = wanted(); if (hint.textContent !== say) hint.textContent = say; hint.hidden = !say;
			const dpr = window.devicePixelRatio || 1, g = geo(), W = Math.round(g.width * dpr), H = Math.round(g.height * dpr), v = view(), s = scope(), where = trans ? lanes() : null;
			for (const c of [canvas, base]) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; last = []; if (c === canvas) Object.assign(c.style, { width: g.width + "px", height: g.height + "px" }); }
			const timecode = opts.timecode?.() ?? false, now = [s.tag, trans ? "t" : mode, m, g.t0, g.pxPerSec, g.v0, g.pxPerUnit, trans && v.tall, trans && v.scroll, timecode, Look.light(), dpr];
			if (now.some((x, i) => x !== last[i]) || now.length !== last.length) {
				last = now; bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
				if (trans) {
					const all = new Set(m?.all), main = new Set(m?.main);
					for (const l of where.list) { l.picked = []; l.main = []; } for (const x of all) x.lane.picked.push(x); for (const x of main) x.lane.main.push(x);
					D.drawLanes(bctx, g, { doc: s.doc, lanes: where.list, picks: all, timecode, onAt: (l, k) => { let n = 0; for (const id of k.ids) if (s.on(id, k.t)) n++; return !n ? "no" : n === k.ids.length ? "yes" : "part"; } });
				} else count = D.drawCurves(bctx, g, { doc: s.doc, mode, curves: curves(), isOn: s.on, timecode, unit: curves().every((c) => core.isAngle(c.id)) ? "°" : "" }, quick(curves(), now, W, H));
			}
			ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(base, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); D.drawOver(ctx, g, store.time, box);
			bars(g, where); state(v); tell(g);
		}
		function schedule() { if (pending || !visible) return; pending = true; requestAnimationFrame(paint); }
		Look.onTheme(schedule, false);
		/** The slim bars: how much of the time, and of the lanes, is in view. */
		function bars(g, where) {
			const all = span() * g.pxPerSec + PAD * 2, on = all > g.width + 1; over.hidden = !on; if (on) { over.style.left = g.t0 * g.pxPerSec / all * g.width + "px"; over.style.width = Math.max(24, g.width / all * g.width) + "px"; }
			const up = where && where.whole > where.room + 1; overY.hidden = !up; if (up) { overY.style.top = RULER + view().scroll / where.whole * where.room + "px"; overY.style.height = Math.max(24, where.room / where.whole * where.room) + "px"; }
		}
		let shownState = "";
		function state(v) {
			const p = String(Math.log(v.z) / Math.log(MOST)); if (document.activeElement !== slider || !busy) if (slider.value !== p) { slider.value = p; Look.range(slider); }
			const now = [trans, mode, separate, snap].join(); if (now === shownState) return; shownState = now;
			Look.choose(kinds, trans ? transBtn : mode === "value" ? valueBtn : speedBtn);
			for (const b of [sepBtn, snapBtn, velBtn]) b.style.display = trans ? "none" : ""; offer.hidden = true; for (const b of [prevBtn, nextBtn]) b.style.display = trans ? "" : "none";
			outBtn.textContent = trans ? "Slow Start" : "Ease Out"; inBtn.textContent = trans ? "Slow End" : "Ease In"; inBtn.style.order = trans ? "1" : "";
			inBtn.title = trans ? "The move settles into the second keyframe" : "Easy Ease In (Shift+F9)"; outBtn.title = trans ? "The move builds up from the first keyframe" : "Easy Ease Out (Ctrl+Shift+F9)";
			sepBtn.classList.toggle("on", separate); snapBtn.classList.toggle("on", snap); footing();
		}
		/** The buttons go on in a second line when they don't all fit in one: the Easing graph has more of them than the others. */
		function footing() { if (!foot.clientWidth) return; foot.classList.remove("two"); foot.classList.toggle("two", foot.clientWidth < 820 || bar.scrollWidth > bar.clientWidth); }

		// ---- finding things under the pointer
		let front = null; // the channel taken hold of last
		const moving = (c) => c.track.some((k) => Math.abs(k.v - c.track[0].v) > 1e-9);
		/** The key at a place, and in `spot` all that lie there with it. Of those the selected one is taken, else the axis that was taken last when no other is nearer by a pixel, else the nearest that moves. */
		function keyAt(x, y) {
			const g = geo(), got = []; let least = GRAB, mid = null;
			for (const c of curves()) c.track?.forEach((k, i, tr) => {
				if (Math.abs(timeX(g, k.t) - x) > GRAB + SPOT) return; let best = null;
				const pts = D.keyPoints(tr, i, mode); pts.forEach((p, j) => { const px = timeX(g, p[0]), py = valueY(g, p[1]), d = Math.hypot(px - x, py - y); if (!best || d <= best.d) best = { c, ref: { id: c.id, t: k.t }, i, d, x: px, y: py, layer: c.part.layer, side: pts.length === 2 ? j ? "out" : "in" : tr[i + 1] ? "out" : "in" }; });
				got.push(best); if (best.d <= least) { least = best.d; mid = best; }
			});
			if (!mid) return null; const spot = got.filter((h) => Math.hypot(h.x - mid.x, h.y - mid.y) <= SPOT), s = scope(); if (spot.length === 1) return { ...mid, spot };
			const rank = (h) => s.on(h.ref.id, h.ref.t) ? 0 : h.ref.id === front && h.d <= mid.d + 1 ? 1 : moving(h.c) ? 2 : 3; return { ...spot.reduce((a, b) => rank(b) < rank(a) || rank(b) === rank(a) && b.d < a.d - 1e-6 ? b : a), spot };
		}
		/** A key's point wins over a handle, unless the handle is clearly the nearer one. */
		const keyFirst = (hit, hd) => hit !== null && (!hd || hit.d <= GRAB / 2 || hit.d <= hd.d);
		function handleAt(x, y) {
			const g = geo(), s = scope(); let best = null, least = 7;
			if (s.sel.keys.length) for (const c of curves()) c.track?.forEach((k, i, tr) => {
				if (!s.on(c.id, k.t) || tr[i - 1] && timeX(g, tr[i - 1].t) > x + 7 || tr[i + 1] && timeX(g, tr[i + 1].t) < x - 7) return; // a handle never reaches past the next key
				const hs = D.handlesOf(tr, i, mode); for (const side of ["in", "out"]) { const p = hs[side]; if (!p) continue; const d = Math.hypot(timeX(g, p[0]) - x, valueY(g, p[1]) - y); if (d <= least) { least = d; best = { ref: { id: c.id, t: k.t }, i, side, d }; } }
			});
			return best;
		}
		const laneAt = (y) => lanes().list.find((l) => y >= l.r.top && y < l.r.bottom) ?? null;
		/** A key in a lane's strip: every axis of the part that has one then. */
		function poseAt(x, y) {
			const g = geo(), l = laneAt(y); if (!l || y < l.r.bottom - STRIP - 3) return null; let best = null, least = GRAB;
			for (const k of l.times) { const d = Math.abs(timeX(g, k.t) - x); if (d <= least) { least = d; best = k; } }
			return best && { d: Math.hypot(least, y - (l.r.bottom - STRIP / 2)), lane: l, t: best.t, refs: best.ids.map((id) => ({ id, t: best.t })) };
		}
		function moveUnder(x, y) { const l = laneAt(y), t = xTime(geo(), x); if (!l) return null; let best = null; for (const m of l.moves) if (m.ta <= t && t < m.tb && (!best || m.ta > best.ta)) best = m; return best; }
		function dotAt(x, y) {
			const m = current(); if (!m) return null; const g = geo(); lanes(); let best = null, least = 10;
			for (const part of m.main) { const d = D.dotsOf(g, part.lane.r, part); if (d) for (const side of ["in", "out"]) { const w = Math.hypot(d[side][0] - x, d[side][1] - y); if (w <= least) { least = w; best = { side, part, d: w }; } } }
			return best;
		}
		/** The squares at both ends of the move being shaped: the part's keys at that time. */
		function endAt(x, y) {
			const m = current(); if (!m) return null; const g = geo(), pose = poseAt(x, y); let best = null, least = Math.min(GRAB, pose?.d ?? GRAB);
			for (const part of m.main) for (const [t, pct] of [[part.ta, 0], [part.tb, 100]]) { const d = Math.hypot(timeX(g, t) - x, part.lane.r.y(pct) - y); if (d <= least) { least = d; best = { part, lane: part.lane, t, pct, d, refs: part.lane.times.find((k) => near(k.t, t)).ids.map((id) => ({ id, t })) }; } }
			return best;
		}
		function keysInBox(b) {
			const g = geo(), [xa, xb] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1)], [ya, yb] = [Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)], out = [];
			if (trans) { for (const l of lanes().list) if (l.r.bottom >= ya && l.r.top <= yb) for (const k of l.times) { const x = timeX(g, k.t); if (x >= xa && x <= xb) for (const id of k.ids) out.push({ id, t: k.t }); } return out; }
			for (const c of curves()) c.track?.forEach((k, i, tr) => { if (D.keyPoints(tr, i, mode).some((p) => { const x = timeX(g, p[0]), y = valueY(g, p[1]); return x >= xa && x <= xb && y >= ya && y <= yb; })) out.push({ id: c.id, t: k.t }); });
			return out;
		}

		// ---- dragging
		function scrub(e) {
			let q = e; const ids = shownIds(), keys = () => ids.flatMap((id) => (store.doc.tracks[id] ?? []).map((k) => k.t));
			const at = () => { const g = geo(), t = xTime(g, clamp(local(q).x, 0, width())); store.setTime(q.shiftKey ? nearest(t, g.pxPerSec, fixtures(store.doc), keys()) ?? t : t); }, run = runner(width, () => local(q).x, (d) => { const was = geo().t0; view().t0 += d / geo().pxPerSec; if (geo().t0 !== was) { at(); schedule(); } });
			ensureFit(); busy = true; at(); follow(e, (m) => { q = m; run.start(); at(); }, () => { run.stop(); busy = false; schedule(); }, 0);
		}
		const hold = (h) => { const v = view(), was = v.held; v.held = h; if (!h && was) { v.z = v.z === 1 ? 1 : clamp(was.pxPerSec * span() / usable(), 1, MOST); v.t0 = was.t0; } schedule(); };
		function dragHandle(hit, e) {
			const gst = snapshotGesture(store, "move handle"), was = gst.start.tracks[hit.ref.id], start = shownTrack(hit.ref.id, was), k = start[hit.i], n = hit.side === "in" ? start[hit.i - 1] : start[hit.i + 1]; if (!k || !n) return;
			dragged(gst.start);
			follow(e, (m) => {
				if (!gst.alive()) return;
				const g = geo(), p = local(m), t = xTime(g, p.x), v = yValue(g, p.y), apart = e.altKey || m.altKey;
				const next = mode === "value" ? setHandleFromPoint(start, hit.i, hit.side, [t, v], apart) : setEaseSide(start, hit.i, hit.side, { speed: v, influence: Math.max(hit.side === "out" ? t - k.t : k.t - t, 0) / Math.abs(n.t - k.t) * 100 }, apart);
				gst.apply({ ...gst.start, tracks: { ...gst.start.tracks, [hit.ref.id]: fileTrack(hit.ref.id, was, next) } });
			}, () => dragged(null), undefined, () => gst.back());
		}
		/** Selected keys of channels that aren't shown stay where they are, and stay selected. */
		function split() { const ids = new Set(shownIds()), { keys } = store.selection; return [keys.filter((k) => ids.has(k.id) && k.id !== HAND), keys.filter((k) => !ids.has(k.id) || k.id === HAND)]; }
		const others = (doc, moving) => { const on = keyIndex(moving), out = []; for (const p of scope().parts) for (const id of p.ids) for (const k of doc.tracks[id] ?? []) if (!on(id, k.t)) out.push(k.t); return out; };
		/** The other axes' keys at the same times: with joined rows a rotation or place is one pose, so sideways they go along, as in the timeline. With Separate Axis Rows each axis goes alone. */
		function partners(doc, keys) {
			if (core.splitRows()) return []; const on = keyIndex(keys), got = new Set(), out = [];
			for (const k of keys) { const trio = trioOf(k.id); if (trio) for (const id of core.trioIds(doc, trio)) if (!on(id, k.t) && !got.has(id + r5(k.t)) && doc.tracks[id]?.some((x) => near(x.t, k.t))) { got.add(id + r5(k.t)); out.push({ id, t: k.t }); } }
			return out;
		}
		/** The doc with every one of these keys inside the limits its number field has (opacity 0 to 100 %, and so on). */
		function limited(doc, keys) {
			let tracks = null; const on = keyIndex(keys);
			for (const id of new Set(keys.map((k) => k.id))) {
				const f = core.fieldLook(doc, id), per = f?.file ?? 1, [lo, hi] = id.endsWith(".zoom") ? [1, 120] : [(f?.min ?? -Infinity) * per, (f?.max ?? Infinity) * per], to = (v) => allowed(id, clamp(v, lo, hi), doc);
				if (doc.tracks[id]?.some((k) => on(id, k.t) && to(k.v) !== k.v)) { tracks ??= { ...doc.tracks }; tracks[id] = tracks[id].map((k) => on(id, k.t) ? { ...k, v: to(k.v) } : k); }
			}
			return tracks ? { ...doc, tracks } : doc;
		}
		/**
		 * Drag the selected keys, or those of `end`, a square at the end of a move. Sideways: whole frames. Up and down: the value in the Value graph, in the Speed graph the pressed key's speed (both sides
		 * when it is continuous, never a held one), as in AE. The Easing graph has no values: the moves keep their curves as they do in the timeline, and the Value graph is offered.
		 * Alt on the first or last key stretches them all.
		 */
		function dragKeys(e, t0, wasOn, alone, hit = null, clicked = null, end = null) {
			const [picked, hidden] = split(), keys = end ? end.refs : picked, mine0 = keyIndex(keys), stay = end ? [...picked, ...endsOf([end.part]).filter((k) => !keyIndex(picked)(k.id, k.t))].filter((k) => !mine0(k.id, k.t)) : [];
			const pick = (l) => { const on = keyIndex(l); select([...hidden, ...stay.filter((k) => !on(k.id, k.t)), ...l], end?.lane.part.layer); }, click = clicked ?? (() => { if (wasOn && !e.shiftKey) pick(alone); });
			if (!end && e.altKey && S.can(keys, t0)) { S.drag(e, { store, keys, grab: t0, geo, left: () => canvas.getBoundingClientRect().left, hold, select: pick, rest: others(store.doc, keys), snapping: (m) => m.shiftKey || snap && !trans, click }); return; }
			const chosen = store.selection, gst = snapshotGesture(store, keys.length <= alone.length ? "move key" : "move keys"), start = gst.start, { fps, length } = start.comp, ts = keys.map((k) => k.t), lo = Math.min(0, -Math.min(...ts)), hi = Math.max(0, length - Math.max(...ts)), track = hit && start.tracks[hit.ref.id], was = track?.[hit.i], along = hit ? partners(start, keys) : [], all = [...keys, ...along], rest = others(start, all); let movedBy = null, mine = null;
			dragged(start);
			follow(e, (m) => {
				if (!gst.alive()) return;
				const g = geo(); let dx = m.clientX - e.clientX, dy = m.clientY - e.clientY;
				if (hit && m.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
				let dt = Math.round(dx / g.pxPerSec * fps) / fps;
				if (dx && (hit ? snap : m.shiftKey)) { const t = nearest(t0 + dx / g.pxPerSec, g.pxPerSec, [store.time], fixtures(start), rest); if (t !== null) dt = t - t0; }
				dt = clamp(dt, lo, hi);
				const r = moveDocKeys(start, dt ? all : keys, dt), now = along.length ? keys.map((k) => ({ id: k.id, t: k.t + dt })) : r.keys, dv = -dy / g.pxPerUnit; let next = r.doc;
				if (!hit) { const on = keyIndex(r.keys); next = keptCurves(start, next, (id, t) => dt !== 0 && on(id, t) ? t - dt : t); offer.hidden = !(trans && dt === 0 && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)); }
				else if (mode === "value" && dv !== 0) { for (const per of new Set(now.map((k) => perOf(k.id)))) next = shiftDocKeyValues(next, now.filter((k) => perOf(k.id) === per), dv * per); next = limited(next, now); }
				else if (dv !== 0 && was) { const patch = {}; for (const side of was.continuous ? ["in", "out"] : [hit.side]) { const s = core.sideEase(track, hit.i, side); patch[side] = { speed: s.speed + dv * perOf(hit.ref.id), influence: s.influence }; } next = setDocKeysEase(next, [{ id: hit.ref.id, t: hit.ref.t + dt }], patch); }
				told = { t: t0 + dt, id: hit?.ref.id, side: hit?.side, layer: end?.lane.part.layer ?? alone.layer, pct: end?.pct };
				gst.apply(next); if (dt !== movedBy || store.selection !== mine) { pick(now); movedBy = dt; mine = store.selection; } // up and down the selected keys stay the same ones
				schedule();
			}, (moved) => { told = null; label(null); hot(""); dragged(null); if (!moved) click(); }, undefined, () => { offer.hidden = true; gst.back(chosen); });
		}
		/** A press on a key (Value, Speed: one axis; Easing: a part's pose). Shift adds it, and while dragging keeps to one direction (Easing: snaps); only a click without a drag takes a selected key out. */
		function pressKeys(e, refs, t, layer, hit) {
			const s = scope(), { keys } = s.sel, all = refs.every((r) => s.on(r.id, r.t)), mine = keyIndex(refs), without = () => keys.filter((k) => !mine(k.id, k.t));
			if (e.shiftKey || trans && e.ctrlKey) { if (all && e.shiftKey) { dragKeys(e, t, all, Object.assign([...refs], { layer }), hit, () => select(without(), layer)); return; } select(all ? without() : [...without(), ...refs], layer); if (all) return; } else if (!all) select(refs, layer);
			// a click on the key that is selected alone takes the next one that lies on the same spot
			const at = hit?.spot.length > 1 && all && !e.shiftKey && split()[0].length === 1 ? hit.spot[(hit.spot.findIndex((h) => h.ref.id === hit.ref.id) + 1) % hit.spot.length] : null; if (hit) front = hit.ref.id;
			dragKeys(e, t, all, Object.assign([...refs], { layer }), hit, at && (() => { front = at.ref.id; select([...split()[1], at.ref], at.layer); hover(e); }));
		}
		function boxSelect(e) {
			const p = local(e), add = e.shiftKey || trans && e.ctrlKey, first = add ? store.selection.keys : [], had = keyIndex(first), chosen = store.selection;
			follow(e, (m) => { const q = local(m); box = { x0: p.x, y0: p.y, x1: q.x, y1: q.y }; select([...first, ...keysInBox(box).filter((k) => !had(k.id, k.t))]); schedule(); }, (moved) => {
				box = null; schedule(); if (moved) return;
				const m = trans ? moveUnder(p.x, p.y) : null; if (!m) { if (!add) select([]); return; }
				// one click on any move makes it the one being shaped; with Shift or Ctrl it is shaped along with the others, or no longer
				const keys = endsOf([m]); if (!add) return select(keys, m.lane.part.layer);
				const base = first.length ? first : endsOf(current()?.main ?? []), on = keyIndex(base), all = first.length > 0 && keys.every((k) => on(k.id, k.t)), rest = picks().filter((x) => x.lane !== m.lane || !near(x.ta, m.ta) || !near(x.tb, m.tb));
				select(all ? endsOf(rest) : [...base, ...keys.filter((k) => !on(k.id, k.t))], m.lane.part.layer);
			}, undefined, () => store.setSelection(chosen));
		}
		function pan(e) { let x = e.clientX, y = e.clientY; canvas.style.cursor = "grabbing"; follow(e, (m) => { alongBy(x - m.clientX); upBy(y - m.clientY); x = m.clientX; y = m.clientY; }, () => canvas.style.cursor = "", 0); }
		/** Drag a dot of the move: one undo step. It sticks to 0 % and 100 % (a flat start or end) unless Ctrl is held. A straight other side stays the straight line. */
		function dragDot({ side, part }, e) {
			const m = current(), gst = snapshotGesture(store, "shape easing"), { kind, straight, curve: from } = part.shape, list = starts(m), rest = kind === "linear" || straight === (side === "out" ? "in" : "out") ? { straight: side === "out" ? "in" : "out", across: ACROSS } : null;
			const far = rest ? [FAR_END, FAR_END] : [from[2], from[3]], near = rest ? [NEAR_END, NEAR_END] : [from[0], from[1]];
			follow(e, (p) => {
				if (!gst.alive()) return;
				const q = local(p), x = (xTime(geo(), q.x) - m.ta) / (m.tb - m.ta); let y = part.lane.r.pct(q.y) / 100;
				if (!p.ctrlKey) for (const flat of [0, 1]) if (Math.abs(y - flat) < .03) y = flat;
				const at = clampCurve([x, y, x, y]); gst.apply(setTransition(gst.start, list, { kind: "curve", curve: side === "out" ? [at[0], at[1], ...far] : [...near, at[2], at[3]], ...rest }));
			}, () => {}, undefined, () => gst.back());
		}
		canvas.addEventListener("pointerdown", (e) => {
			label(null); offer.hidden = true;
			if (e.button === 1) { e.preventDefault(); pan(e); return; }
			if (e.button !== 0) return;
			const { x, y } = local(e), onLine = Math.abs(x - timeX(geo(), store.time)) <= 3;
			if (y < RULER) return scrub(e);
			if (trans) {
				const dot = dotAt(x, y), end = endAt(x, y); if (dot && !(end && end.d <= dot.d)) return dragDot(dot, e);
				if (end) { const ends = endsOf([end.part]), { layer } = end.lane.part; return dragKeys(e, end.t, false, Object.assign([...end.refs], { layer }), null, () => select(ends, layer), end); }
				const pose = poseAt(x, y); if (pose) return pressKeys(e, pose.refs, pose.t, pose.lane.part.layer, null);
				return onLine ? scrub(e) : boxSelect(e);
			}
			const hd = handleAt(x, y), hit = keyAt(x, y);
			if (hd && !keyFirst(hit, hd)) return dragHandle(hd, e);
			if (hit) pressKeys(e, [hit.ref], hit.ref.t, hit.layer, hit); else if (onLine) scrub(e); else boxSelect(e);
		});
		canvas.addEventListener("wheel", (e) => {
			e.preventDefault(); label(null);
			const f = e.deltaMode === 1 ? 33 : 1, dy = e.deltaY * f, g = geo(), p = local(e);
			if (e.altKey) timeTo(view().z * Math.exp(-dy * .002), xTime(g, p.x), p.x);
			else if (e.ctrlKey) heightBy(Math.exp(-dy * .002), p.y);
			else if (e.shiftKey) alongBy(dy || e.deltaX * f);
			else { if (dy) upBy(dy); if (e.deltaX) alongBy(e.deltaX * f); }
		}, { passive: false });
		bar.addEventListener("wheel", (e) => { if (!e.deltaY || bar.scrollWidth <= bar.clientWidth) return; e.preventDefault(); bar.scrollLeft += e.deltaY; }, { passive: false });
		over.addEventListener("pointerdown", (e) => { if (e.button) return; let x = e.clientX; follow(e, (m) => { const g = geo(); alongBy((m.clientX - x) * (span() * g.pxPerSec + PAD * 2) / g.width); x = m.clientX; }, () => {}, 0); });
		overY.addEventListener("pointerdown", (e) => { if (e.button) return; let y = e.clientY; follow(e, (m) => { const { whole, room } = lanes(); upBy((m.clientY - y) * whole / room); y = m.clientY; }, () => {}, 0); });

		// ---- the name of what is under the pointer
		let hovered = null, told = null;
		/** As in the number fields: degrees, per cent; a shake's amplitude is a plain number, its frequency so many a second (docs/shake.md). */
		const unitOf = (id) => core.isAngle(id) || id.endsWith(".zoom") ? "°" : id.endsWith(".shakeFrequency") ? "/s" : core.fieldLook(store.doc, id)?.suffix ?? "";
		const frame = (t) => Math.round(t * store.doc.comp.fps), say = (id, v) => `${Number(v.toFixed(core.isAngle(id) ? 1 : core.fieldLook(store.doc, id)?.decimals ?? 2)) + 0}${unitOf(id)}${mode !== "speed" ? "" : unitOf(id) === "/s" ? "²" : "/s"}`;
		const sayKey = (id, tr, i, side) => `${nameOf(id)}, frame ${frame(tr[i].t)}: ${say(id, mode === "value" ? tr[i].v : core.sideEase(tr, i, side).speed)}`;
		/** Where the words may stand: the plot without its ruler. */
		const words = (text, x, y) => { const r = canvas.getBoundingClientRect(); label(text, r.left + x, r.top + y, [r.left + 2, r.top + RULER + 2, r.right - 2, r.bottom - 2]); };
		/** While keys are dragged, beside the one that is held: whose it is, its frame and its value. */
		function tell(g) {
			if (!told) return; const { t, id, side, layer, pct } = told;
			if (id) {
				const c = curves().find((c) => c.id === id), i = c?.track ? c.track.findIndex((k) => near(k.t, t)) : -1; if (i < 0) return label(null);
				const pts = D.keyPoints(c.track, i, mode), p = side === "in" ? pts[0] : pts.at(-1); hot(c.several ? c.part.layer : id); words(sayKey(id, c.track, i, side), timeX(g, p[0]), valueY(g, p[1]));
			} else { const l = lanes().list.find((l) => l.part.layer === layer); if (l) words(`${l.part.label}, frame ${frame(t)}`, timeX(g, t), pct === undefined ? l.r.bottom - STRIP / 2 : l.r.y(pct)); }
		}
		function hover(at = null) {
			const e = at?.clientX === undefined ? hovered : at; hovered = null; if (!e || !visible) return;
			const { x, y } = local(e), { doc } = store; let text = null, shape = "", place = [x, y], name = "";
			if (y >= RULER && x >= 0) {
				if (trans) {
					const dot = dotAt(x, y), end = endAt(x, y), pose = end ?? poseAt(x, y);
					if (dot && !(end && end.d <= dot.d)) shape = "grab"; else if (pose) { text = `${pose.lane.part.label}, frame ${frame(pose.t)}`; shape = "ew-resize"; place = [timeX(geo(), pose.t), end ? end.lane.r.y(end.pct) : pose.lane.r.bottom - STRIP / 2]; } else if (moveUnder(x, y)) shape = "pointer";
				}
				else {
					const g = geo(), t = xTime(g, x), hit = keyAt(x, y), hd = handleAt(x, y);
					if (keyFirst(hit, hd)) {
						const rest = hit.spot.filter((h) => h.ref.id !== hit.ref.id), names = rest.slice(0, 3).map((h) => h.layer === hit.layer ? axisWords(h.ref.id) : nameOf(h.ref.id));
						text = sayKey(hit.ref.id, hit.c.track, hit.i, hit.side); if (rest.length) text += `\nAlso here: ${names.join(", ")}${rest.length > 3 ? ` and ${rest.length - 3} more` : ""}. Click again for the next one`;
						shape = "move"; place = [hit.x, hit.y]; name = hit.c.several ? hit.layer : hit.ref.id;
					} else if (hd) shape = "grab";
					else { let least = 5; for (const c of curves()) { if (!c.track) continue; const v = mode === "value" ? evaluate(c.track, t) : velocity(c.track, t), d = Math.abs(valueY(g, v) - y); if (d < least) { least = d; text = `${nameOf(c.id)}: ${say(c.id, v)}`; name = c.several ? c.part.layer : c.id; } } }
				}
			}
			canvas.style.cursor = shape; hot(name); if (text === null) label(null); else words(text, ...place);
		}
		canvas.addEventListener("pointermove", (e) => { if (e.buttons) return; if (!hovered) requestAnimationFrame(hover); hovered = e; });
		canvas.addEventListener("pointerleave", (e) => { if (!e.buttons) { hovered = null; label(null); hot(""); } });

		// ---- the buttons
		const keyEdit = (fn, text) => { const { keys } = store.selection; if (keys.length) store.apply((d) => editDocKeys(d, keys, fn), text); };
		/** A graph chosen by hand is the one that opens next time. */
		function choose(kind) { api.mode = kind; try { localStorage.setItem(KEPT, kind); } catch (x) { console.warn("which graph was shown last can't be kept:", x.message); } }
		offerBtn.addEventListener("click", () => { offer.hidden = true; choose("value"); });
		glass.addEventListener("click", () => zoomTime("fit"));
		slider.addEventListener("input", () => timeBy(MOST ** Number(slider.value)));
		foot.addEventListener("click", (e) => {
			const b = e.target.closest("[data-graph]"); if (!b) return; b.blur();
			if (b === transBtn) choose("transition"); else if (b === valueBtn) choose("value"); else if (b === speedBtn) choose("speed");
			else if (b === prevBtn) stepMove(-1); else if (b === nextBtn) stepMove(1); else if (b === fitBtn) fit();
			else if (b === inT) zoomTime("in"); else if (b === outT) zoomTime("out"); else if (b === inV) heightBy(1.4); else if (b === outV) heightBy(1 / 1.4);
			else if (b === sepBtn) { separate = !separate; view().vert = {}; } else if (b === snapBtn) snap = !snap; else if (b === velBtn) core.openKeyVelocity(store);
			else if (trans) {
				if (b === holdBtn) { if (current()?.shape.kind === "hold") shapeMove("linear", core.LINEAR_CURVE, "linear"); else shapeMove("hold", core.LINEAR_CURVE, "toggle hold"); }
				else if (b === linBtn) shapeMove("linear", core.LINEAR_CURVE, "linear"); else if (b === easeBtn) shapeMove("curve", [T1, 0, T2, 1], "easy ease"); else if (b === outBtn) shapeMove("curve", [T1, 0, FAR_END, FAR_END], "slow start", "in"); else if (b === inBtn) shapeMove("curve", [NEAR_END, NEAR_END, T2, 1], "slow end", "out");
			}
			else if (b === holdBtn) keyEdit(core.toggleHold, "toggle hold"); else if (b === linBtn) keyEdit(core.setLinear, "linear"); else if (b === easeBtn) keyEdit(core.easyEase, "easy ease"); else if (b === inBtn) keyEdit(core.easyEaseIn, "easy ease in"); else if (b === outBtn) keyEdit(core.easyEaseOut, "easy ease out");
			schedule();
		});
		new ResizeObserver(() => { if (visible) paint(); }).observe(plot); new ResizeObserver(footing).observe(root);
		store.on("doc", () => { if (!store.selection.layer && !store.selection.keys.length && !store.canUndo()) view().key = ""; schedule(); }); // a file just opened is fitted anew
		store.on("time", schedule);
		store.on("selection", () => { ensureFit(); schedule(); });

		/** Where a percentage of the move is on the screen (its lane), or of the first lane. */
		const mainLane = () => { const { list } = lanes(); return current()?.main[0]?.lane ?? list[0] ?? null; };
		const api = {
			fit, zoomTime,
			get mode() { return trans ? "transition" : mode; },
			set mode(m) { if (m === api.mode) return; trans = m === "transition"; if (!trans) mode = m; view().fitted = false; ensureFit(); schedule(); },
			show(on) { visible = on; root.style.display = on ? "" : "none"; label(null); offer.hidden = true; if (on) { last = []; ensureFit(); paint(); } },
			sample(t) { return Object.fromEntries(curves().map((c) => [c.id, c.track ? mode === "value" ? evaluate(c.track, t) : velocity(c.track, t) : mode === "value" ? c.still : 0])); },
			/** The colour of each part shown (none for one part alone in the Value and Speed graphs: there the axes have the colours), as the name of its variable: the timeline marks the parts' rows with it. */
			partVars: () => new Map(visible && (trans || scope().parts.length > 1) ? scope().parts.map((p) => [p.layer, PART_VARS[p.colour]]) : []),
			hooks: {
				keyXY(id, t) {
					ensureFit(); const g = geo();
					if (trans) { const l = lanes().list.find((x) => x.ids.includes(id)); return l && l.times.some((k) => near(k.t, t) && k.ids.includes(id)) ? clientOf(timeX(g, t), l.r.bottom - STRIP / 2) : null; }
					const tr = curves().find((c) => c.id === id)?.track, i = tr ? tr.findIndex((k) => near(k.t, t)) : -1; if (i < 0) return null; const p = D.keyPoints(tr, i, mode).at(-1); return clientOf(timeX(g, p[0]), valueY(g, p[1]));
				},
				handleXY(id, t, side) { ensureFit(); const tr = scope().on(id, t) ? curves().find((c) => c.id === id)?.track : null, i = tr ? tr.findIndex((k) => near(k.t, t)) : -1, p = i < 0 ? null : D.handlesOf(tr, i, mode)[side], g = geo(); return p ? clientOf(timeX(g, p[0]), valueY(g, p[1])) : null; },
				toData(x, y) { const r = canvas.getBoundingClientRect(), g = geo(); return [xTime(g, x - r.left), trans ? mainLane()?.r.pct(y - r.top) ?? 0 : yValue(g, y - r.top)]; },
				toScreen(t, v) { ensureFit(); const g = geo(); return clientOf(timeX(g, t), trans ? mainLane()?.r.y(v) ?? g.bottom : valueY(g, v)); },
				shown: shownIds,
				mode: () => api.mode,
				transition() { const m = trans ? current() : null; return m ? { ta: m.ta, tb: m.tb, kind: m.shape.kind, curve: m.shape.curve, mixed: m.shape.mixed, moves: m.moves } : null; },
				transitionXY(side, layer) { ensureFit(); const m = trans ? current() : null; lanes(); const p = m?.main.find((x) => !layer || x.lane.part.layer === layer), d = p && D.dotsOf(geo(), p.lane.r, p); return d ? clientOf(...d[side]) : null; },
				/** For the tests: how many curves the last picture had to draw, and whether the lanes were worked out for it. */
				drawn: () => ({ ...count, lanes: scope().laned }),
				/** For the tests: the view, and the parts with their colours, moves and which of them is picked. */
				view() { ensureFit(); const g = geo(), v = view(); return { t0: g.t0, pxPerSec: g.pxPerSec, v0: g.v0, pxPerUnit: g.pxPerUnit, z: v.z, tall: v.tall, scroll: v.scroll }; },
				parts() { const m = trans ? current() : null; lanes(); return scope().parts.map((p) => { const l = scope().lanes.find((x) => x.part === p); return { layer: p.layer, label: p.label, colour: PART_VARS[p.colour], shape: p.shape, keys: l ? l.times.map((k) => k.t) : [], moves: l ? l.moves.map((x) => [x.ta, x.tb]) : [], picked: m ? m.all.filter((x) => x.lane.part === p).map((x) => [x.ta, x.tb]) : [], lane: l?.r ? [l.r.top, l.r.bottom] : null }; }); }
			}
		};
		return api;
	};
}
