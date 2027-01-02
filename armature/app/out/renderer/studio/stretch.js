// Alt+drag on the first or last selected key, in the timeline and in the graphs: all selected keys are pulled apart or pushed together evenly (the sums: shared/stretch.mjs).
// Also what both of them need while something is dragged: the view that runs on at an edge, and the little label by the pointer. Imports nothing from the bundle, as graph.js.
import { distinct, stretched, movedTrack } from "../../shared/stretch.mjs";
import { settle } from "../../shared/base.mjs";
import { ampOf } from "../../shared/shake.mjs";

const SAME = 1e-6, EDGE = 12, LONGEST = 3600;
/** A drag sticks to things this close, in pixels. */
export const SNAP = 8;
/** The place nearest to `t` among `places` (lists of times), if it is within SNAP pixels; else null. */
export function nearest(t, pxPerSec, ...places) {
	let least = SNAP / pxPerSec, best = null;
	for (const list of places) for (const p of list) { const d = Math.abs(p - t); if (d <= least) { least = d; best = p; } }
	return best;
}
/** What everything sticks to: markers and the work area's ends. */
export const fixtures = (doc) => [...doc.markers.map((m) => m.t), ...doc.comp.workArea];

let box = null;
/** A few words by the pointer; null puts them away. With `within` (left, top, right, bottom) they stand beside that place, never over it and never outside. */
export function label(text, x = 0, y = 0, within = null) {
	if (text === null) { if (box) box.hidden = true; return; }
	if (!box) { box = document.createElement("div"); box.id = "graph-tip"; document.body.append(box); }
	if (box.textContent !== text) box.textContent = text;
	box.hidden = false;
	if (within) {
		const w = box.offsetWidth, h = box.offsetHeight, [left, top, right, bottom] = within, mid = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
		box.style.left = (x + 14 + w <= right ? x + 14 : x - 14 - w >= left ? x - 14 - w : mid(x - w / 2, left, right - w)) + "px";
		box.style.top = (y - 12 - h >= top ? y - 12 - h : y + 16 + h <= bottom ? y + 16 : mid(y - h / 2, top, bottom - h)) + "px"; return;
	}
	box.style.left = Math.max(4, Math.min(x + 14, innerWidth - box.offsetWidth - 6)) + "px"; box.style.top = Math.max(4, y - box.offsetHeight - 12) + "px";
}

/**
 * While a drag is held at the left or right edge, the view runs on. `at()` is the pointer's place in the view, `run(px)` moves the view by so many pixels.
 * Returns { start, stop }; it begins with the first movement, so a mere click near the edge moves nothing.
 */
export function runner(width, at, run) {
	let frame = 0, last = 0;
	// pixels a second, gentle at the edge and faster further out; a slow frame never makes it leap
	const speed = (d) => d <= 0 ? 0 : Math.min(1800, 90 + d * 8), tick = (now) => { const x = at(), d = (speed(x - (width() - EDGE)) - speed(EDGE - x)) * Math.min(32, Math.max(0, now - last)) / 1e3; last = now; frame = requestAnimationFrame(tick); if (d) run(d); };
	return { start() { if (!frame) last = performance.now(), frame = requestAnimationFrame(tick); }, stop() { cancelAnimationFrame(frame); frame = 0; } };
}

export function stretching(core) {
	const { follow, snapshotGesture, isHandId, isScene, setComp, sideEase, keptCurves } = core;
	/** The doc with the picked keys at their new times, and where they are now. */
	function moved(doc, refs, times, places) {
		if (places === times) return { doc, keys: refs };
		const place = (t) => { const i = times.findIndex((x) => Math.abs(x - t) <= SAME); return i < 0 ? t : places[i]; }, by = new Map(), tracks = { ...doc.tracks };
		for (const r of refs) { let l = by.get(r.id); if (!l) by.set(r.id, l = []); l.push(r.t); }
		let hand = doc.handTrack;
		for (const [id, ts] of by) {
			const to = (t) => ts.some((x) => Math.abs(x - t) <= SAME) ? place(t) : null;
			if (isHandId(doc, id)) { const at = hand.map((k) => ({ ...k, t: to(k.t) ?? k.t, on: to(k.t) !== null })); hand = at.filter((k) => k.on || !at.some((m) => m.on && Math.abs(m.t - k.t) <= SAME)).map(({ on, ...k }) => k).sort((a, b) => a.t - b.t); }
			else if (tracks[id]) tracks[id] = movedTrack(tracks[id], to, sideEase);
		}
		const keys = refs.map(({ id, t }) => ({ id, t: place(t) })), next = { ...doc, tracks, ...isScene(doc) ? {} : { handTrack: hand } };
		// moves between a stretched key and one that stayed keep their curve as after any drag; those between two stretched keys have theirs already
		const back = new Map(places.map((t, i) => [Math.round(t * 1e5), times[i]])), has = new Map([...by].map(([id, ts]) => [id, new Set(ts.map((t) => Math.round(place(t) * 1e5)))])), mine = (id, t) => has.get(id)?.has(Math.round(t * 1e5)) === true;
		// a shake that comes later stays as it is; between two stretched keys a time keeps its share of the way
		const last = Math.max(times.at(-1), places.at(-1)), share = (t) => { const i = times.findLastIndex((x) => x <= t); return i < 0 || i === times.length - 1 && t > times[i] ? t : i === times.length - 1 ? places[i] : places[i] + (t - times[i]) * (places[i + 1] - places[i]) / (times[i + 1] - times[i]); };
		return { doc: settle(doc, keptCurves(doc, next, (id, t) => mine(id, t) ? back.get(Math.round(t * 1e5)) ?? t : t, mine), { at: last, from: last, time: (t, row) => by.has(ampOf(row)) ? share(t) : t }), keys };
	}
	/** Alt on this key stretches: it is the first or the last of at least two times that are selected. */
	const can = (keys, t) => { const ts = distinct(keys.map((k) => k.t)); return ts.length > 1 && (Math.abs(ts[0] - t) <= SAME || Math.abs(ts.at(-1) - t) <= SAME); };
	/**
	 * o: { store, keys, grab (the pressed key's time), geo(), left (the plot's left edge on the screen), hold(view or null): the view stands still at { pxPerSec, t0 } meanwhile,
	 * select(keys), rest: the times of the other keys that can be seen, snapping(m), click(): the press was no drag }.
	 */
	function drag(e, o) {
		const { store, keys, grab } = o, chosen = store.selection, gst = snapshotGesture(store, "stretch keys"), doc = gst.start, { fps, length } = doc.comp, times = distinct(keys.map((k) => k.t));
		const g0 = o.geo(), px = g0.pxPerSec, span = times.at(-1) - times[0], frames = (s) => Math.round(s * fps), last = Math.abs(grab - times.at(-1)) <= SAME; let t0 = g0.t0, q = e;
		const update = () => {
			if (!gst.alive()) { run.stop(); return; }
			let to = grab + (q.clientX - e.clientX) / px + t0 - g0.t0, exact = false;
			if (o.snapping(q)) { const t = nearest(to, px, [store.time], fixtures(doc), o.rest); if (t !== null) { to = t; exact = true; } }
			const places = stretched(times, grab, to, { fps, max: LONGEST, exact }), r = moved(doc, keys, times, places), end = places.at(-1);
			// past the end the animation gets longer, in the same step; dragged back it is as long as it was, because each step starts from the beginning
			gst.apply(end > length + SAME ? setComp(r.doc, { fps, loop: doc.comp.loop, name: doc.meta.name, length: Math.ceil(end * fps - 1e-4) / fps }) : r.doc);
			o.hold({ pxPerSec: px, t0 }); o.select(r.keys);
			const now = end - places[0]; label(`${frames(span)} → ${frames(now)} frames (${Math.round(now / span * 100)}%)`, q.clientX, q.clientY);
		};
		const run = runner(() => o.geo().width, () => q.clientX - o.left(), (d) => {
			const g = o.geo(), most = Math.max(g0.t0, last ? LONGEST : store.doc.comp.length - (g.width - 28) / px), next = Math.max(0, Math.min(most, t0 + d / px));
			if (next === t0) return; t0 = next; update();
		});
		follow(e, (m) => { q = m; run.start(); update(); }, (went) => { run.stop(); label(null); o.hold(null); if (!went) o.click(); }, undefined, () => gst.back(chosen));
	}
	return { can, drag, moved };
}
