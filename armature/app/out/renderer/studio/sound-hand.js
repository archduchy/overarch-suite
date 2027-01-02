// What the mouse does in the Sound view and on the strip under the keyframes (sound-lane.js): every drag is one undo step, worked out anew from the document at the press, so Escape puts all back. The first half are sums only
// (tried in plain node by tools/tests/sound-view-math.cjs); what is changed is always one of the edits of shared/sound-edit.mjs.
import { FLOOR, boxOf, byText, clamp, clipsInBox, dbText, hitFrom, hitTest, lineValue, longText, nearest, panText, rowAt, rowTop, sOf, whenText, xOf, yLine } from "./sound-draw.js";
import { RATE, frameSample, spanOf } from "../../shared/sound.mjs";

// --- what a press means ----------------------------------------------------------------------------------------------------------------------------
/** What a drag from here does: "scrub", "wa", "jump", "box", "move", "copy", "slip", "trim", "ripple", "roll", "fade", "hit", "point", "line", "addPoint", "cut", "paint", "erase". `m`: { alt, ctrl, shift } at the press. */
export function meaning(at, tool, m = {}, chosen = false, button = 0) {
	const z = at.zone, onClip = at.clip !== undefined, own = { ruler: "scrub", "wa-start": "wa", "wa-end": "wa", keys: "scrub", key: "jump" }[z]; if (button === 2) return tool === "draw" && onClip && z !== "point" ? "erase" : "menu"; if (own) return own;
	if (tool === "razor") return onClip ? "cut" : "box"; if (tool === "slip" && onClip) return "slip"; if (tool === "draw" && !onClip) return z === "lane-point" ? "point" : "paint";
	if (z === "lane" || z === "free") return "box"; if (z === "lane-point" || z === "point") return "point"; if (z === "lane-line") return m.ctrl ? "addPoint" : "line";
	if (z === "in" || z === "out") return m.ctrl ? "ripple" : "trim"; if (z === "roll") return "roll"; if (z === "fadeIn" || z === "fadeOut") return "fade"; if (z === "hit") return "hit";
	if (z === "line" && m.ctrl) return "addPoint"; if (z === "line" && chosen && !m.alt) return "line"; return m.alt ? m.shift ? "slip" : "copy" : "move";
}
/** With Shift a drag keeps the direction it went most. */
export const mainAxis = (dx, dy, shift) => !shift ? [dx, dy] : Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy];
/** How a dragged clip lies among the others: Ctrl makes room for it, else as it is set in the toolbar. */
export const modeOf = (overlap, ctrl) => ctrl ? "insert" : overlap;
/** How many sound tracks lower (or higher) a drag has gone, and how many new ones it asks for: `y` counted from the top of the first track. */
export function tracksDown(lay, row, y) {
	const rows = lay.rows.filter((r) => r.track.kind === "sound"), from = rows.indexOf(row); if (from < 0) return { by: 0, fresh: false }; if (y >= lay.total) return { by: rows.length - from, fresh: true };
	let best = from, far = Infinity; rows.forEach((r, i) => { const d = y < r.top ? r.top - y : y >= r.top + r.height ? y - r.top - r.height + 1 : 0; if (d < far) { far = d; best = i; } }); return { by: best - from, fresh: false };
}
const KIND = { key: "key", marker: "marker", playhead: "playhead", start: "start of", end: "end of", hit: "hit of", area: "work area" };
/** What something snapped to, in words: "hit on key, frame 24". */
export function snapWords(s, fps, timecode) {
	const p = s.point, when = whenText(p.at, fps, timecode), to = p.kind === "frame" ? when : `${KIND[p.kind] ?? p.kind}${p.name && p.kind !== "key" ? ` ${p.name}` : /of$/.test(KIND[p.kind] ?? "") ? " another clip" : ""}, ${when}`; return `${s.what ? `${s.what} on ` : ""}${to}`;
}
/** Pixels a frame of the screen the view goes on by itself, for a pointer `d` pixels over the edge. */
export const autoSpeed = (d) => d <= 0 ? 0 : Math.min(48, 2 + d * .4);
/** Where painted copies start: one behind the other from `at` on, as far as the pointer went. */
export const paintPlaces = (at, to, length) => Array.from({ length: clamp(Math.floor((to - at) / Math.max(1, length)) + 1, 1, 256) }, (_, i) => at + i * length);
/** The value a line is dragged to: whole tenths, and with snapping it holds at 0. */
export const lineStep = (key, v, snap) => { const r = key === "pan" ? Math.round(v) : Math.round(v * 10) / 10; return snap && Math.abs(r) < (key === "pan" ? 4 : .6) ? 0 : r; };
const CURSOR = { "wa-start": "ew-resize", "wa-end": "ew-resize", key: "pointer", in: "w-resize", out: "e-resize", roll: "col-resize", fadeIn: "nwse-resize", fadeOut: "nesw-resize", hit: "ew-resize", point: "move", "lane-point": "move", line: "ns-resize", "lane-line": "ns-resize" };
export const cursorOf = (at, tool, chosen, ctrl) => tool === "razor" && at.clip ? "crosshair" : tool === "slip" && at.clip ? "ew-resize" : tool === "draw" && !at.clip && at.row ? "copy" : at.zone === "line" && !chosen && !ctrl ? "" : CURSOR[at.zone] ?? "";

/** What can be done where the pointer rests, for the tip of the browser: that an edge shortens a sound and where its pitch is must not have to be found by chance. */
export const hintOf = (at, tool, chosen) => tool !== "select" || !at.clip ? "" : { in: "Drag to shorten or lengthen the sound", out: "Drag to shorten or lengthen the sound", roll: "Drag to move the cut between the two sounds", fadeIn: "Drag for a fade in", fadeOut: "Drag for a fade out", hit: "Drag to say where the hit of the sound is", line: chosen ? "Drag up or down for the volume" : "Drag to move. Double click for pitch, speed, volume and more", clip: "Drag to move. Double click for pitch, speed, volume and more" }[at.zone] ?? "";

// --- the hand --------------------------------------------------------------------------------------------------------------------------------------
/**
 * `S`: the view's state (g, hover, dot, box, snap, cut, ghosts, guide, focus, lanes, line). `see`: { lay(), draw(), moved(): draw() after a scroll up or down or another hover, over(), scroll(dx, dy), zoomAt(factor, x), tip(text, x, y), keys(), fps(), timecode(), workArea(), menu(at, place, sample), open(clip), chose(clip): after a plain click on it,
 * tool: the tool that is always used here, else the one of the bar; lift: how far above the canvas the tracks would begin under the ruler, where there is none (asked each time: it changes with the row of keyframes); keyRow(): whether the animation's keyframes are in sight, so that things snap to them; edge: how near to the upper or lower edge a drag scrolls; ownWheel: the wheel is someone else's; hint: what the browser's tip says beside the clips;
 * brush(): what is painted, { fields, length, hit, name } or { far: true } for a sound that has yet to be fetched, placeAt(sample, track), points(): what to snap to while nothing is dragged, nameOf(clip) }.
 */
export function createHand(canvas, hub, S, see) {
	const { edits } = hub, lift = () => see.lift ?? 0, linesOn = () => hub.prefs.soundKeys !== false, toolNow = () => see.tool ?? hub.tool, options = () => ({ selection: hub.selection, line: linesOn() ? S.line : null, lanes: linesOn() ? S.lanes : new Map(), workArea: see.workArea(), keys: see.keys().all }), spot = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top + lift(), w: r.width, h: r.height + lift() }; };
	const mods = (e) => ({ alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey }), under = (x, y) => hitTest(see.lay(), S.g, x, y, options()), words = (at) => whenText(at, see.fps(), see.timecode());
	/** The chosen clips with the taken one in front; `lone` when only a part of a group was chosen (Alt+click), so the rest stays. */
	const withFirst = (id) => [id, ...[...hub.selection].filter((x) => x !== id)], lone = (doc, ids) => edits.family(doc, ids).length > ids.length;
	const clear = () => { S.snap = S.cut = S.box = S.guide = S.ghosts = null; S.dot = null; see.tip(null); see.over(); };

	// ---- one drag = one undo step
	const steps = (label) => {
		const start = hub.doc(), group = {}, chosen = [...hub.selection]; let last = start;
		return {
			start, alive: () => hub.doc() === last,
			do(fn) { const out = hub.edit(() => fn(start), label, group); last = hub.doc(); return out; },
			back() { if (hub.doc() !== last) return; if (last !== start) hub.edit(() => start, label, group); last = hub.doc(); hub.select(chosen); }
		};
	};
	const pointsOf = (doc, except = []) => edits.snapPoints(doc, { frames: true, clips: true, hits: true, keys: see.keyRow?.() ?? true, markers: true, area: true, playhead: hub.sample(), except });
	/** Snaps a place, or the parts of dragged clips; shows the line and its words. Null when nothing is near or snapping is off (S, or Alt while dragging). */
	const snapped = (doc, what, points, by, free) => {
		const s = hub.prefs.snap && !free ? edits.snap(doc, what, { points, within: Math.max(1, 8 / S.g.px), by }) : null, ok = s && s.point; S.snap = ok ? { at: s.point.at, text: snapWords(s, see.fps(), see.timecode()) } : null; S.guide = ok && (s.point.kind === "key" || s.point.kind === "marker") ? s.point.at : null; return ok ? s : null;
	};
	const placed = (doc, at, points, free) => { const s = snapped(doc, at, points, undefined, free); return Math.max(0, Math.round(s ? s.at : at)); };

	let now = null;
	/** Follows the pointer until it is let go. `move(p, m)` is called again when a modifier key goes down or up, and while the view goes on by itself at an edge. */
	const follow = (e, { move, up = () => {}, back = () => {}, least = 3, edges = true, alive = () => true }) => {
		now?.end(false); const p0 = spot(e); let p = p0, m = mods(e), moved = least === 0, turn = 0;
		const again = () => { if (!alive()) { end(false); return; } move(p, m); see.over(); };
		const run = () => {
			turn = requestAnimationFrame(run); if (!moved || !edges) return; const EDGE = 24, LOW = see.edge ?? EDGE, dx = autoSpeed(p.x - p.w + EDGE) - autoSpeed(EDGE - p.x), dy = p.y > FLOOR || p0.y > FLOOR ? autoSpeed(p.y - p.h + LOW) - autoSpeed(FLOOR + LOW / 2 - p.y) : 0;
			if ((dx || dy) && see.scroll(dx, dy)) again();
		};
		const mv = (n) => { if (n.pointerId !== e.pointerId) return; if (n.buttons === 0) { end(true); return; } p = spot(n); m = mods(n); if (!moved && Math.hypot(p.x - p0.x, p.y - p0.y) < least) return; moved = true; again(); };
		const let_go = (n) => { if (n.pointerId === e.pointerId) end(true); }, blur = () => end(true);
		const seen = new WeakSet(), key = (k) => { // while something is dragged the keyboard belongs to the drag; only Space goes on to the app
			if (k.code === "Space" || seen.has(k)) return; seen.add(k); k.preventDefault(); k.stopImmediatePropagation(); if (k.type === "keydown" && k.key === "Escape") { back(); moved = false; end(false); return; }
			if (["Alt", "Control", "Shift", "Meta"].includes(k.key)) { m = mods(k); if (moved) again(); }
		};
		const end = (good) => {
			if (now !== me) return; now = null; cancelAnimationFrame(turn); for (const [t, f, c] of on) window.removeEventListener(t, f, c); if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); clear(); up(moved && good !== null, m); see.draw();
		};
		const on = [["pointermove", mv], ["pointerup", let_go], ["pointercancel", let_go], ["blur", blur], ["keydown", key, true], ["keyup", key, true]], me = now = { end, key }; canvas.setPointerCapture(e.pointerId); for (const [t, f, c] of on) window.addEventListener(t, f, c); turn = requestAnimationFrame(run); if (moved) again();
	};

	// ---- what the drags do
	const drags = {
		scrub(e) { const set = (p, m) => { const s = sOf(S.g, p.x), stick = m.shift ? nearest(see.keys().stops, s, 10 / S.g.px) : null; S.guide = stick; hub.store().setTime(Math.max(0, stick ?? s) / RATE); }; follow(e, { least: 0, move: set }); },
		jump(e, at) { hub.store().setTime(at.at / RATE); S.guide = at.at; follow(e, { move: (p) => hub.store().setTime(Math.max(0, sOf(S.g, p.x)) / RATE) }); },
		wa(e, at) {
			const s = steps("work area"), fps = see.fps(), all = Math.max(1, Math.round(s.start.comp.length * fps)), [a, b] = s.start.comp.workArea.map((t) => Math.round(t * fps)), first = at.zone === "wa-start";
			follow(e, { alive: s.alive, back: s.back, move: (p) => {
				const f = Math.round(sOf(S.g, p.x) * fps / RATE), area = first ? [clamp(f, 0, b - 1), b] : [a, clamp(f, a + 1, all)]; s.do((d) => ({ ...d, comp: { ...d.comp, workArea: area.map((n) => n / fps) } })); see.tip(words(frameSample(first ? area[0] : area[1], fps)), p.x, p.y);
			} });
		},
		box(e, at) {
			const p0 = spot(e), a = sOf(S.g, p0.x), ya = p0.y - FLOOR + S.g.y, m0 = mods(e), add = m0.ctrl || m0.shift, had = add ? [...hub.selection] : []; if (at.row) S.focus = at.row.track.id; see.draw();
			follow(e, {
				move: (p) => { const b = sOf(S.g, p.x), yb = p.y - FLOOR + S.g.y; S.box = { a, b, ya, yb }; const doc = hub.doc(); hub.select(edits.family(doc, [...had, ...clipsInBox(see.lay(), a, b, ya, yb)])); },
				back: () => hub.select(had), up: (moved) => { if (!moved && !add) hub.select([]); }
			});
		},
		/** Moving and copying. A click without a drag chooses, with Ctrl or Shift it adds or takes away. */
		move(e, at, copy) {
			const id = at.clip.id, m0 = mods(e), had = hub.selection.has(id), more = !copy && (m0.ctrl || m0.shift), kin = (one) => one ? [id] : edits.family(hub.doc(), [id]); S.focus = at.row.track.id;
			if (!had) hub.select(kin(copy), { add: more }); const s = steps(copy ? "copy sounds" : "move sounds"), ids = withFirst(id), alone = lone(s.start, ids), from = sOf(S.g, spot(e).x), lay = see.lay(), points = pointsOf(s.start, copy ? [] : ids), movers = edits.snapMovers(s.start, ids, { alone }), y0 = spot(e).y; see.draw();
			follow(e, {
				alive: s.alive, back: s.back,
				move: (p, m) => {
					const [dx, dy] = mainAxis((sOf(S.g, p.x) - from) * S.g.px, p.y - y0, m.shift), wish = dx / S.g.px, near = dx === 0 && m.shift ? null : snapped(s.start, movers, points, wish, copy ? false : m.alt), by = Math.round(near ? near.by : wish), down = dy === 0 && m.shift ? { by: 0, fresh: false } : tracksDown(lay, at.row, p.y - FLOOR + S.g.y), mode = modeOf(hub.prefs.overlap, m.ctrl);
					if (near === null) S.snap = S.guide = null;
					const out = s.do((d) => { if (by === 0 && down.by === 0) return { doc: d, ids }; const wide = down.fresh ? edits.addTrack(d, {}).doc : d; return copy ? edits.copyClips(wide, ids, by, down.by, { mode, alone }) : edits.moveClips(wide, ids, by, down.by, { mode, alone }); });
					const went = out.by ?? by; see.tip([copy ? "copy" : "", byText(went, see.fps()), words(at.clip.at + went), m.ctrl ? "makes room" : "", down.fresh ? "new track" : ""].filter(Boolean).join("  ·  "), p.x, p.y);
				},
				up: (moved) => { if (moved) return; if (more) { if (had) hub.select([...hub.selection].filter((x) => !kin(false).includes(x))); } else { hub.select(kin(m0.alt)); see.chose?.(at.clip); } }
			});
		},
		copy(e, at) { drags.move(e, at, true); },
		slip(e, at) {
			const id = at.clip.id; if (!hub.selection.has(id)) hub.select(edits.family(hub.doc(), [id])); const s = steps("slip sound"), ids = withFirst(id), alone = lone(s.start, ids), from = sOf(S.g, spot(e).x), hit = at.clip.at + hitFrom(see.lay(), at.clip), points = pointsOf(s.start, ids), m0 = mods(e);
			follow(e, { alive: s.alive, back: s.back, move: (p, m) => {
				const wish = sOf(S.g, p.x) - from, near = at.clip.file === null ? null : snapped(s.start, [{ at: hit, what: "hit" }], points, wish, m.alt && !m0.alt), out = s.do((d) => edits.slip(d, ids, Math.round(near ? near.by : wish), { alone })); see.tip(`inside the clip  ·  ${byText(out.by ?? 0, see.fps())}`, p.x, p.y);
			} });
		},
		trim(e, at, ripple) {
			const id = at.clip.id, side = at.zone === "in" ? "start" : "end"; if (!hub.selection.has(id)) hub.select(edits.family(hub.doc(), [id])); const s = steps(ripple ? "trim and close up" : "trim sound"), ids = withFirst(id), m0 = mods(e), alone = m0.alt || lone(s.start, ids), edge = side === "start" ? at.clip.at : at.clip.at + at.clip.length, off = edge - sOf(S.g, spot(e).x), points = pointsOf(s.start, ids);
			follow(e, { alive: s.alive, back: s.back, move: (p, m) => {
				const to = placed(s.start, sOf(S.g, p.x) + off, points, m.alt && !m0.alt); s.do((d) => ripple ? edits.rippleTrim(d, ids, side, to, { alone }) : edits.trim(d, ids, side, to, { alone, mode: modeOf(hub.prefs.overlap, false) }));
				const c = see.lay().byClip.get(id); if (c) see.tip([ripple ? "closes up" : "", words(side === "start" && !ripple ? c.at : c.at + c.length), longText(c.length, see.fps())].filter(Boolean).join("  ·  "), p.x, p.y);
			} });
		},
		ripple(e, at) { drags.trim(e, at, true); },
		roll(e, at) {
			const s = steps("move the cut"), edge = at.other.at, off = edge - sOf(S.g, spot(e).x), points = pointsOf(s.start, [at.clip.id, at.other.id]);
			follow(e, { alive: s.alive, back: s.back, move: (p, m) => { const to = placed(s.start, sOf(S.g, p.x) + off, points, m.alt), out = s.do((d) => edits.roll(d, at.clip.id, at.other.id, to)); see.tip(`cut  ·  ${words(out.to ?? edge)}  ·  ${byText((out.to ?? edge) - edge, see.fps())}`, p.x, p.y); } });
		},
		fade(e, at) {
			const id = at.clip.id, c = at.clip, start = at.zone === "fadeIn"; if (!hub.selection.has(id)) hub.select(edits.family(hub.doc(), [id])); const s = steps(start ? "fade in" : "fade out"), ids = withFirst(id), alone = lone(s.start, ids), corner = start ? c.at + c.fadeIn : c.at + c.length - c.fadeOut, off = corner - sOf(S.g, spot(e).x), points = pointsOf(s.start, []);
			follow(e, { alive: s.alive, back: s.back, move: (p, m) => { const to = placed(s.start, sOf(S.g, p.x) + off, points, m.alt), long = clamp(start ? to - c.at : c.at + c.length - to, 0, c.length); s.do((d) => edits.setFades(d, ids, start ? { fadeIn: long } : { fadeOut: long }, { alone })); see.tip(`${start ? "fade in" : "fade out"}  ·  ${longText(long, see.fps())}`, p.x, p.y); } });
		},
		hit(e, at) {
			const s = steps("hit mark"), c = at.clip, off = c.at + hitFrom(see.lay(), c) - sOf(S.g, spot(e).x);
			follow(e, { alive: s.alive, back: s.back, move: (p) => { const to = clamp(Math.round(sOf(S.g, p.x) + off), c.at, c.at + c.length); s.do((d) => edits.setHitAt(d, c.id, to)); see.tip(`hit  ·  ${words(to)}`, p.x, p.y); } });
		},
		/** A point of a line, of a clip or of a track. */
		point(e, at, index = at.point, s = steps("move point")) {
			const { key } = at, clip = at.clip ?? null, target = clip ? { clip: clip.id } : { track: at.row.track.id }, plain = clip ?? at.row.track, zero = clip ? clip.at : 0, p0 = spot(e), points = pointsOf(s.start, []), first = s.first ?? ((d) => d); S.dot = { clip: clip?.id, track: clip ? null : at.row.track.id, point: index }; see.draw();
			const value = (d) => (clip ? d.sound.clips.find((c) => c.id === clip.id) : d.sound.tracks.find((t) => t.id === at.row.track.id)).lines[key][index], ready = first(s.start), was = value(ready), oy = 0;
			const dot = S.dot; follow(e, { alive: s.alive, back: s.back, least: 2, move: (p, m) => {
				const [dx, dy] = mainAxis(p.x - p0.x, p.y - p0.y, m.shift), to = dx === 0 ? zero + was[0] : placed(s.start, sOf(S.g, p.x) - sOf(S.g, p0.x) + zero + was[0], points, m.alt), v = dy === 0 ? plain[key] + was[1] : lineStep(key, yLine(at.box, key, p.y + oy), hub.prefs.snap && !m.alt); S.dot = dot;
				s.do((d) => edits.movePoint(first(d), target, key, index, { at: to - zero, value: v - plain[key] })); see.tip(`${key === "pan" ? panText(v) : dbText(v)}  ·  ${words(to)}`, p.x, p.y);
			} });
		},
		addPoint(e, at) {
			const s = steps("add point"), clip = at.clip ?? null, target = clip ? { clip: clip.id } : { track: at.row.track.id }, n = Math.round(sOf(S.g, spot(e).x)) - (clip ? clip.at : 0), made = s.do((d) => edits.addPoint(d, target, at.key, n)); if (made.index === undefined) return;
			drags.point(e, at, made.index, { ...s, first: (d) => edits.addPoint(d, target, at.key, n).doc });
		},
		/** The line itself: up and down. Without points it is the plain volume or pan (of all chosen clips), else the two points beside the pointer go along. */
		line(e, at) {
			const { key } = at, clip = at.clip ?? null, o = clip ?? at.row.track, target = clip ? { clip: clip.id } : { track: o.id }, p0 = spot(e), n = sOf(S.g, p0.x) - (clip ? clip.at : 0), was = lineValue(o, key, n), list = o.lines[key], s = steps(key === "pan" ? "pan" : "volume"), ids = clip ? withFirst(clip.id) : [];
			follow(e, { alive: s.alive, back: s.back, edges: false, move: (p, m) => {
				const v = lineStep(key, yLine(at.box, key, p.y), hub.prefs.snap && !m.alt), add = v - was;
				s.do((d) => {
					if (!list) return clip ? edits.setClip(d, ids, { [key]: add }, { add: true, alone: lone(d, ids) }) : edits.setTrack(d, o.id, { [key]: v });
					const i = list.findIndex((q) => q[0] > n), both = i < 0 ? [list.length - 1] : i === 0 ? [0] : [i - 1, i]; return { doc: both.reduce((x, k) => edits.movePoint(x, target, key, k, { value: list[k][1] + add }).doc, d) };
				}); see.tip(key === "pan" ? panText(v) : dbText(v), p.x, p.y);
			} });
		},
		cut(e, at) {
			const p = spot(e), m = mods(e), doc = hub.doc(), to = placed(doc, sOf(S.g, p.x), pointsOf(doc, []), m.alt); clear();
			hub.edit((d) => edits.cut(d, m.shift ? "all" : at.clip.id, to, m.shift ? {} : { alone: m.alt }), "cut sound"); see.draw();
		},
		/** Paints what is chosen in the library (or the clip that was chosen last), and goes on to the right as far as the pointer does. */
		paint(e, at) {
			const brush = see.brush(); if (brush?.far) { void see.placeAt(placed(hub.doc(), sOf(S.g, spot(e).x), see.points(), e.altKey), at.row?.track.id ?? null); clear(); return; } if (!brush) { hub.notice("Choose a sound in the library first, or a clip to paint more of it."); return; } if (at.row && (at.row.track.kind === "bus" || at.row.track.lock)) { hub.notice(at.row.track.lock ? "This track is locked." : "A bus holds no clips."); return; }
			const s = steps("paint sounds"), points = pointsOf(s.start, []), p0 = spot(e), long = brush.length, off = brush.hit ?? 0; if (at.row) S.focus = at.row.track.id;
			follow(e, { alive: s.alive, back: s.back, least: 0, move: (p, m) => {
				const hit = placed(s.start, sOf(S.g, p0.x), points, m.alt), to = Math.max(sOf(S.g, p.x), hit - off), at0 = hit - off, many = paintPlaces(at0, to, long), mode = modeOf(hub.prefs.overlap, false);
				s.do((d) => { let x = d, ids = [], track = at.row?.track.id; if (!track) { const t = edits.addTrack(x, {}); x = t.doc; track = t.track; } many.forEach((n) => { const r = edits.addClip(x, { ...brush.fields, track, at: n + off, atHit: true, mode }); x = r.doc; ids.push(...r.ids ?? []); }); return { doc: x, ids }; });
				see.tip([words(hit), many.length > 1 ? `${many.length} times` : ""].filter(Boolean).join("  ·  "), p.x, p.y);
			} });
		},
		erase(e, at) { const s = steps("delete sounds"), gone = new Set(), add = (p) => { const c = under(p.x, p.y).clip; if (c) gone.add(c.id); }; gone.add(at.clip.id); follow(e, { alive: s.alive, back: s.back, least: 0, move: (p) => { add(p); s.do((d) => edits.removeClips(d, [...gone])); } }); }
	};

	const pan = (e) => { let last = spot(e); follow(e, { least: 0, edges: false, move: (p) => { see.scroll(last.x - p.x, last.y - p.y); last = p; } }); };
	/** What is seen when nothing is held: the cursor, the clip under the pointer, where a cut would be, what the pencil would put down. */
	let over = null;
	const hover = (p, m) => {
		if (now) return; over = p; const at = under(p.x, p.y), id = at.clip?.id ?? null; canvas.style.cursor = cursorOf(at, toolNow(), id !== null && hub.selection.has(id), m.ctrl); S.cut = S.ghosts = S.snap = null;
		const hint = hintOf(at, toolNow(), id !== null && hub.selection.has(id)) || (see.hint ?? ""); if (canvas.title !== hint) canvas.title = hint;
		S.guide = at.zone === "key" ? at.at : S.guides && p.y > FLOOR ? nearest(see.keys().stops, sOf(S.g, p.x), 3 / S.g.px) : null;
		if (toolNow() === "razor" && at.clip) { const to = placed(hub.doc(), sOf(S.g, p.x), see.points(), m.alt), y = rowTop(S.g, at.row); S.cut = m.shift ? { at: to } : { at: to, y: Math.max(FLOOR, y), h: at.row.height - Math.max(0, FLOOR - y) }; }
		if (toolNow() === "draw" && !at.clip && (at.row || at.zone === "free") && p.y > FLOOR) { const b = see.brush(); if (b) { const to = placed(hub.doc(), sOf(S.g, p.x), see.points(), m.alt); S.ghosts = [ghost(at, to, b)]; } }
		if (at.zone === "key") see.tip(`${words(at.at)}  ·  double click puts the chosen sound here`, p.x, p.y); else if (at.zone === "clip" && id !== null && at.box.right - at.box.x < 60) see.tip(see.nameOf(at.clip), p.x, p.y); else if (at.zone === "ruler" && p.y >= 10 && p.y < 24) see.tip((hub.doc().markers ?? []).filter((n) => n.name && Math.abs(xOf(S.g, n.t * RATE) - p.x) <= 5).map((n) => n.name).join("  ·  "), p.x, p.y); else see.tip(null);
		const dot = at.zone === "point" ? { clip: id, point: at.point } : at.zone === "lane-point" ? { track: at.row.track.id, point: at.point } : null; if (S.hover !== id || JSON.stringify(S.dot) !== JSON.stringify(dot)) { S.hover = id; S.dot = dot; see.moved(); } see.over();
	};
	/** The shape of something that is about to come in, with its hit on `to`. */
	const ghost = (at, to, b) => { const row = at.row ?? null, y = row ? rowTop(S.g, row) + 1 : FLOOR + see.lay().total - S.g.y + 2; return { at: to - (b.hit ?? 0), length: b.length, hit: b.hit ?? 0, y, h: row ? row.height - 3 : 40, text: row ? b.name : `${b.name}  ·  new track` }; };

	canvas.addEventListener("pointerdown", (e) => {
		if (e.button === 1) { e.preventDefault(); pan(e); return; } if (e.button === 2 && now) return; const p = spot(e), at = under(p.x, p.y), what = meaning(at, toolNow(), mods(e), at.clip !== undefined && hub.selection.has(at.clip.id), e.button); if (what === "menu") return;
		S.ghosts = S.cut = null; see.tip(null); erased = what === "erase"; if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur(); drags[what](e, at);
	});
	let erased = false;
	canvas.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
	canvas.addEventListener("contextmenu", (e) => {
		e.preventDefault(); if (erased || now) { erased = false; return; } const p = spot(e), at = under(p.x, p.y); if (at.clip && !hub.selection.has(at.clip.id)) hub.select(edits.family(hub.doc(), [at.clip.id])); if (at.row) S.focus = at.row.track.id; see.tip(null); see.menu(at, { x: e.clientX, y: e.clientY }, Math.max(0, Math.round(sOf(S.g, p.x))));
	});
	canvas.addEventListener("pointermove", (e) => { if (!now) hover(spot(e), mods(e)); });
	canvas.addEventListener("pointerleave", () => { if (now) return; over = null; S.hover = null; clear(); see.moved(); });
	canvas.addEventListener("dblclick", (e) => { const p = spot(e), at = under(p.x, p.y); if (at.zone === "key") void see.placeAt(at.at); else if (at.zone === "point" || at.zone === "lane-point") see.nextShape(at); else if (at.clip && toolNow() === "select" && ["clip", "line"].includes(at.zone)) see.open(at.clip); });
	if (!see.ownWheel) canvas.addEventListener("wheel", (e) => {
		e.preventDefault(); const p = spot(e), d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, s = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX;
		if (e.ctrlKey || e.altKey) see.zoomAt(Math.exp(-d * .002), p.x); else if (e.shiftKey) see.scroll(d || s, 0); else see.scroll(s, d); if (!now && over) hover(p, mods(e));
	}, { passive: false });

	return {
		busy: () => now !== null, end: () => now?.end(true), key: (e) => now?.key(e), under, spot, ghost, clear, snapTo: (at, free) => placed(hub.doc(), at, see.points(), free),
		/** A modifier key went up or down without a move: the cursor and the cut line follow. */
		again: (e) => { if (over && !now) hover(over, mods(e)); }
	};
}
