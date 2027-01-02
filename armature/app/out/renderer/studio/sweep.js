// Sweeping over the switches in the timeline's rows and in Effect Controls (1.2.0): press one, hold, move up or down, and every row passed gets the state the first one got.
// One listener on a list (sweepOver) and one table of columns for the timeline. A new kind of row whose switch is one of these needs nothing; a new kind of switch adds its column with addSweepColumn().
// Imports nothing from the bundle, as timeline-more.js: the timeline hands over what is needed (`core`).

const EDGE = 24;
/**
 * A column of switches: { name, selector: its buttons, id(button): what it switches, on(doc, id, time): its state,
 *   either set(doc, ids, on, time, core): the document with these switched (one undo step, shown while sweeping), or view(ids, on): applied when the button is let go, without an undo step,
 *   look(button, on): how it looks meanwhile, only: true or false when only that state can be swept, label(count, on): the undo step's name, said(before, after, count, core): a notice, or null }
 */
const columns = [];
/** Adds a column, or takes the place of the one with its name. */
export function addSweepColumn(c) { const i = columns.findIndex((o) => o.name === c.name); if (i < 0) columns.push(c); else columns[i] = c; }
export const rowsWord = (n) => n === 1 ? "1 row" : `${n} rows`;

/** Channels that had keys and have none any more: { channels, keys }. */
export function lostKeys(before, after, times, ids) { let channels = 0, keys = 0; for (const id of ids) { const n = times(before, id).length; if (n && !times(after, id).length) { channels++; keys += n; } } return { channels, keys }; }

/** The timeline's words about lost keys, for the stopwatches elsewhere: said once a timeline is there. */
let lost = null;
export const tellLost = (...a) => lost?.(...a);

export function timelineSweep(core) {
	const { list, scroller, notice, undoKey, times, idsOf } = core;
	/** What a click or a sweep took away for good, said where it can be taken back. `what`: "stopwatch" or "key"; rows: how many. */
	function tell(store, before, what, rows) {
		const after = store.doc, { channels, keys } = lostKeys(before, after, times, idsOf(before)); if (!channels || what === "stopwatch" && keys < 2) return;
		const where = rows > 1 ? ` in ${rowsWord(rows)}` : "", back = `${undoKey()} brings ${keys === 1 ? "it" : "them"} back`;
		notice(what === "stopwatch" ? `Stopwatch off${where}, ${keys} keys removed. ${back}` : `Last key removed${where}, so the stopwatch is off. ${back}`, void 0, () => { if (store.doc === after) store.undo(); }, "Click to take it back", "Undo");
	}
	const own = [
		{ name: "solo", selector: "[data-solo]", id: (b) => b.dataset.solo, on: (doc, id) => core.outline().solo.has(id), view: (ids, on) => core.switchRows("solo", ids, on) },
		{ name: "shy", selector: "[data-shy]", id: (b) => b.dataset.shy, on: (doc, id) => core.outline().shy.has(id), view: (ids, on) => core.switchRows("shy", ids, on) },
		{ name: "stopwatch", selector: "[data-stopwatch]", id: (b) => b.dataset.stopwatch, on: core.stopwatchOn, set: (doc, ids, on, t) => ids.reduce((d, id) => core.stopwatchOn(d, id) === on ? d : core.toggleStopwatch(d, id, t), doc), label: (n, on) => `stopwatch ${on ? "on" : "off"} in ${rowsWord(n)}`, said: (store, before, n, on) => on || tell(store, before, "stopwatch", n) },
		{
			name: "key", selector: '[data-nav="key"]', id: (b) => b.dataset.id, on: (doc, id, t) => core.keysAt(doc, id.split(" "), t).length > 0, label: (n, on) => `${on ? "add" : "remove"} keys in ${rowsWord(n)}`, said: (store, before, n, on) => on || tell(store, before, "key", n),
			set: (doc, ids, on, t) => { const all = [...new Set(ids.flatMap((s) => s.split(" ")))]; return core.keptCurves(doc, on ? core.keyIds(doc, all, t) : core.removeKeys(doc, core.keysAt(doc, all, t))); }
		}
	];
	lost = tell;
	const { look } = sweepOver({ ...core, scroller: () => scroller, columns: () => [...columns, ...own], core, lines: () => [...list.children], line: (b) => b.closest(".tl-row"), pinned: (l) => l.classList.contains("all") });
	return { look, tellLost: tell };
}

/**
 * Sweeping in one list: { store, pin, list, scroller(): what scrolls, scrollBy, held(on): while a sweep goes on, columns(), core: handed to a column's set and said,
 *   lines(column): the list's lines from the top, line(button): the one a button stands in, pinned(line): it stays at the top while the others scroll }
 */
export function sweepOver({ store: active, pin, list, scroller, scrollBy, held, columns: table, core, lines: linesOf, line, pinned = () => false }) {
	const columnOf = (b) => table().find((c) => b.matches(c.selector)), lookOf = (c, b, on) => c.look ? c.look(b, on) : b.classList.toggle("on", on), topLine = (lines) => lines[0] && pinned(lines[0]) ? lines[0].offsetHeight : 0;
	let now = null;
	/** The buttons in the state they are getting, after the rows were brought up to date in between (playing does that with every frame). */
	const look = () => { if (now?.moved) for (const r of now.rows) if (r) lookOf(now.column, r.b, now.taken.has(r) ? now.want : r.on); };

	list.addEventListener("pointerdown", (e) => {
		const b = e.target.closest?.("button"); if (e.button !== 0 || now || !b || !list.contains(b)) return; const column = columnOf(b), first = column && line(b); if (!first) return;
		const store = pin(active), start = store.doc, time = store.time, lines = linesOf(column), at = lines.indexOf(first), want = !column.on(start, column.id(b), time);
		if (column.only !== undefined && column.only !== want) return;
		let rows = null, tops = null, lo = at, hi = at, y = e.clientY, frame = 0, last = start, over = false; const group = {};
		const begin = () => {
			// what each row is at the start decides, so going back and forth, or sweeping a part with its own rows, comes to the same
			rows = lines.map((l) => { const s = l.querySelector(column.selector); return s && s.getClientRects().length && getComputedStyle(s).visibility !== "hidden" ? { b: s, id: column.id(s), on: column.on(start, column.id(s), time) } : null; });
			now = { column, rows, want, taken: new Set(), moved: true }; held(true);
		};
		/** The row at this height: by its place, so that a fast hand skips none. Rows scrolled under the top one can't be meant. */
		const rowAt = () => {
			const from = list.getBoundingClientRect().top; tops ??= lines.map((l) => pinned(l) ? -1 : l.getBoundingClientRect().top - from); const box = scroller().getBoundingClientRect(), top = box.top + topLine(lines), v = Math.min(box.bottom - 1, Math.max(top, y)) - from;
			let i = tops.length - 1; while (i > 0 && tops[i] > v) i--; return Math.max(i, tops[0] < 0 ? 1 : 0);
		};
		const step = () => {
			const i = rowAt(); if (!rows) { if (i === at) return; begin(); }
			const a = Math.min(lo, i), z = Math.max(hi, i); if (a === lo && z === hi && now.taken.size) return; lo = a; hi = z;
			now.taken = new Set(rows.slice(lo, hi + 1).filter((r) => r && r.on !== want));
			if (column.set && !over) { if (store.doc !== last) over = true; else { const next = column.set(start, [...now.taken].map((r) => r.id), want, time, core); store.apply(() => next, column.label?.(now.taken.size, want) ?? column.name, group); last = store.doc; } }
			look();
		};
		const speed = (d) => d <= 0 ? 0 : Math.min(48, 2 + d * .4);
		const tick = () => { const box = scroller().getBoundingClientRect(), top = box.top + topLine(lines), d = speed(y - (box.bottom - EDGE)) - speed(top + EDGE - y); if (d && rows) { scrollBy(d); step(); } frame = requestAnimationFrame(tick); };
		const move = (m) => { if (!(m.buttons & 1)) return end(true); y = m.clientY; step(); if (rows && !frame) frame = requestAnimationFrame(tick); };
		const end = (keep) => {
			removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", away); removeEventListener("keydown", key, true); cancelAnimationFrame(frame); if (!rows) return;
			// the click that follows belongs to the sweep
			const swallow = (c) => { c.stopPropagation(); c.preventDefault(); }; addEventListener("click", swallow, true); setTimeout(() => removeEventListener("click", swallow, true), 0);
			const { taken } = now, n = taken.size; b.blur(); if (!keep) { now.taken = new Set(); look(); } now = null;
			if (column.set) {
				if (!keep && !over && store.doc === last) store.apply(() => start, column.name, group);
				const top = store.past?.at(-1); if (keep && !over && store.doc === last && last !== start && top) top.label = column.label?.(n, want) ?? column.name;
				held(false); if (keep && !over && store.doc !== start) column.said?.(store, start, n, want);
			} else { held(false); if (keep && n) column.view([...taken].map((r) => r.id), want); }
		};
		const up = () => end(true), away = () => end(false), key = (k) => { if (k.key !== "Escape" || !rows) return; k.preventDefault(); k.stopPropagation(); end(false); };
		addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", away); addEventListener("keydown", key, true);
	});
	return { look };
}

const KNOWN = "r6anim.boxSelected";
/** What the mouse says on empty space among the keys, until a box has been drawn there once. */
export const boxTip = {
	text() { try { return localStorage.getItem(KNOWN) ? "" : "Drag to select keys; Shift adds"; } catch { return ""; } },
	used() { try { if (!localStorage.getItem(KNOWN)) localStorage.setItem(KNOWN, "1"); } catch { /* it is only a tip */ } }
};
