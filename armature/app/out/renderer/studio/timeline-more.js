// The timeline's own extras: the "All" row with whole poses, copies made by dragging with Ctrl, taking many keys at once, and what the right-click menus hold.
// Imports nothing from the bundle, as graph.js: the timeline hands over what is needed (`core`).

const SAME = 1e-6, HAND = "Weapon.hand", OPEN = { has: () => true };
const same = (a, b) => Math.abs(a - b) <= SAME;

export function timelineMore(core) {
	const { isScene, layerDefs, layerPropIds, partDefs, liveSolo, layerVisible, splitRows, valueAt, stopwatchOn, copyKeys, pasteKeys, pasted, keyIds, rowOf } = core;

	// ---- the diamonds of a row
	const shapeOf = (k, side, hand) => hand ? "hold" : k.auto === true && k.inInterp === "bezier" && k.outInterp === "bezier" ? "auto" : side ? k.outInterp : k.inInterp;
	/** One more key at this moment: its shape on one side, among those that something moves on or the others. */
	const add = (c, side, shape, live) => { const l = live ? c.live : c.rest; l[side] = l[side] === null || l[side] === shape ? shape : "bezier"; };
	const made = new WeakMap(), marked = new WeakMap();
	/**
	 * A row's diamonds in time order: { t, refs, inI, outI, inDim, outDim }. The sides have the shape of the keys when they agree, else the eased one; only keys that something moves
	 * on count, when there are any: a side is dim when nothing does (before a channel's first key, after its last, after a hold). Worked out once for each state of the document, because the "All" row of a big model holds thousands of keys and is drawn again with every step of the playhead.
	 */
	function keysOf(doc, row) {
		const had = made.get(row); if (had && had.tracks === doc.tracks && had.hand === doc.handTrack) return had.list;
		const at = new Map(), alone = row.ids.length === 1;
		for (const id of row.ids) {
			const track = doc.tracks[id], hand = !track && id === HAND && !isScene(doc);
			const keys = track ?? (hand ? doc.handTrack : []);
			for (let j = 0; j < keys.length; j++) {
				const k = keys[j], r = Math.round(k.t * 1e6); let c = at.get(r); if (!c) at.set(r, c = { t: k.t, refs: [], live: [null, null], rest: [null, null] }); else if (k.t < c.t) c.t = k.t;
				c.refs.push({ id, t: k.t }); if (hand && !alone) continue; // the hand has no shape of its own beside other keys
				add(c, 0, shapeOf(k, 0, hand), !hand && j > 0 && keys[j - 1].outInterp !== "hold"); add(c, 1, shapeOf(k, 1, hand), j < keys.length - 1);
			}
		}
		const list = [];
		for (const c of [...at.values()].sort((a, b) => a.t - b.t)) {
			const last = list.at(-1);
			// one moment that rounding cut in two
			if (last && c.t - last.t <= SAME) { last.refs.push(...c.refs); for (const s of [0, 1]) for (const [w, live] of [["live", true], ["rest", false]]) if (c[w][s] !== null) add(last, s, c[w][s], live); } else list.push(c);
		}
		for (const c of list) {
			// a moment with nothing but the hand's keys: they change at once, whatever the row
			const none = c.live[0] === null && c.live[1] === null && c.rest[0] === null && c.rest[1] === null;
			c.inI = c.live[0] ?? c.rest[0] ?? (none ? "hold" : "linear"); c.outI = c.live[1] ?? c.rest[1] ?? (none ? "hold" : "linear"); c.inDim = !none && c.live[0] === null; c.outDim = !none && c.live[1] === null; delete c.live; delete c.rest;
		}
		made.set(row, { tracks: doc.tracks, hand: doc.handTrack, list }); return list;
	}
	/** "yes", "no" or "part" for each of these diamonds: whether its keys are selected. */
	function chosenOf(list, has) {
		const had = marked.get(list); if (had?.has === has) return had.on;
		const on = list.map(({ refs }) => { let n = 0; for (const r of refs) if (has(r.id, r.t)) n++; return n === 0 ? "no" : n === refs.length ? "yes" : "part"; });
		marked.set(list, { has, on }); return on;
	}

	// ---- the "All" row
	const defsOf = (doc) => splitRows() ? layerDefs(doc).map((l) => ({ layer: l.id, ids: layerPropIds(l), under: l.under })) : partDefs(doc).map((p) => ({ layer: p.layer, ids: p.props.flatMap((q) => q.ids), under: p.under }));
	/** The parts that Solo and Shy let through. A folded one counts (a model's bones too): folding tidies up, it doesn't put anything away. */
	const partsSeen = (outline, doc) => { const defs = defsOf(doc), s = { ...liveSolo(outline, defs.map((d) => d.layer)), open: OPEN }; return defs.filter((d) => layerVisible(s, d.layer, d.under)); };
	/** The row on top: a diamond for every time at which one of the parts has a key. Null when no part is shown. */
	function allRow(outline, doc) { const ids = partsSeen(outline, doc).flatMap((d) => d.ids); return ids.length ? { kind: "all", key: "All", layer: null, label: "All", depth: 0, ids, keys: true } : null; }
	/** The channels of a part, with those of what belongs to it (a model's bones). */
	const partIdsSeen = (outline, doc, layer) => partsSeen(outline, doc).filter((d) => d.layer === layer || d.under === layer).flatMap((d) => d.ids);
	const allKeys = (doc, ids) => keysOf(doc, { ids }).flatMap((c) => c.refs);

	// ---- Ctrl+drag
	/** The doc with copies of the keys in `clip`, moved by dt: what Ctrl+V at that time makes. { doc, keys (the copies), dropped } */
	function copied(doc, clip, dt) { const r = pasteKeys(doc, clip, clip.t0 + dt); return { ...r, doc: pasted(doc, r) }; }

	// ---- many keys at once
	/** The keys of these channels before (side -1) or after (1) `t`. One that stands right there belongs to both. */
	const sideKeys = (doc, ids, t, side) => keysOf(doc, { ids }).filter((c) => same(c.t, t) || (c.t - t) * side > 0).flatMap((c) => c.refs);
	/** In each group { ids, ts }: the diamonds where all of `ids` have the values they have at one of the times `ts`. */
	const equalKeys = (doc, groups) => groups.flatMap(({ ids, ts }) => {
		const at = (t) => ids.map((id) => valueAt(doc, id, t)), want = ts.map(at);
		return keysOf(doc, { ids }).filter((c) => { const now = at(c.t); return want.some((w) => w.every((v, i) => Math.abs(v - now[i]) <= 1e-4)); }).flatMap((c) => c.refs);
	});
	/** Selected keys by row, as equalKeys wants them. */
	function groupsOf(doc, keys) {
		const by = new Map(); for (const k of keys) { const row = splitRows() ? k.id : rowOf(doc, k.id); let s = by.get(row); if (!s) by.set(row, s = new Set()); s.add(k.t); }
		const defs = splitRows() ? null : new Map(defsOf(doc).map((d) => [d.layer, d.ids])); return [...by].map(([row, ts]) => ({ ids: defs ? defs.get(row) ?? [] : [row], ts: [...ts] })).filter((g) => g.ids.length);
	}
	/** These channels as they stand at t, as copied keys. A weapon that isn't held is left out, as Key Whole Pose does. */
	function poseClip(doc, ids, t) {
		const own = isScene(doc) ? ids : ids.filter((id) => !id.startsWith("Weapon.") || doc.weapon !== null && (id !== HAND || stopwatchOn(doc, id)));
		return own.length ? copyKeys(keyIds(doc, own, t), own.map((id) => ({ id, t }))) : null;
	}

	// ---- the right-click menus. An entry: { id: a command, label (else the command's own), at: the playhead goes there first, from: { t, ids } for the Select commands, bare: its
	// hotkey does something else, so it isn't shown } or { key, label, run, off }. "-" is a line. Commands that don't exist are left out by the menu itself.
	/** On a diamond: { t, ids } are its time and its row's channels. */
	const keyItems = (from) => [
		{ id: "cut", label: "Cut" }, { id: "copy", label: "Copy" }, { id: "duplicate", label: "Duplicate" }, "-",
		{ id: "easyEase", label: "Easy Ease" }, { id: "linearKeys", label: "Linear" }, { id: "autoBezier", label: "Auto Bezier" }, { id: "toggleHold", label: "Toggle Hold" }, { id: "keyInterpolation" }, { id: "pasteEase" }, { id: "reverseKeys" }, "-",
		{ id: "selectBefore", label: "Select Previous", from, bare: true }, { id: "selectAfter", label: "Select Following", from, bare: true }, { id: "selectEqual", label: "Select Equal", from }, "-", { id: "deleteKeys", label: "Delete" }
	];
	const workArea = (at) => [{ id: "workAreaStartHere", label: "Work Area Starts Here", at }, { id: "workAreaEndHere", label: "Work Area Ends Here", at }];
	const marker = (doc, at) => ({ id: "addMarker", label: "Add Marker Here", at, off: doc.markers.some((m) => same(m.t, at)) });
	/** On empty space among the rows. */
	const spaceItems = (doc, at) => [{ id: "paste", label: "Paste Here", at }, marker(doc, at), "-", ...workArea(at), "-", { id: "selectBefore", label: "Select Keys Before Here", at, from: { t: at } }, { id: "selectAfter", label: "Select Keys After Here", at, from: { t: at } }];
	/** On the ruler; `on` = { edit, remove } when a marker was pressed. */
	const rulerItems = (doc, at, on) => [on ? { key: "editMarker", label: "Edit Marker…", run: on.edit } : marker(doc, at), "-", ...workArea(at), ...on ? ["-", { key: "deleteMarker", label: "Delete Marker", run: on.remove }] : []];
	/** On a part's name, or on "All". */
	const nameItems = ({ take, hasKeys, copy, solo, soloed, doc, hidden, hide, link = [], remove = null }) => [
		{ key: "partKeys", label: "Select All Keys", run: take, off: !hasKeys }, { key: "copyPose", label: "Copy Pose", run: copy }, ...solo ? ["-", { id: "turnBack" }, { id: "placeBack" }, { id: "sizeBack" }, ...isScene(doc) ? ["-", { id: "anchorToMiddle" }, { id: "anchorReset" }] : [], "-", ...isScene(doc) ? [] : [{ id: "selectOtherSide" }], ...doc.stage ? [] : [{ id: "hidePart", label: hidden ? "Show Again" : "Hide", run: () => hide(!hidden) }], { key: "solo", label: soloed ? "Stop Solo" : "Solo", run: solo }] : [], ...link, ...remove ? ["-", { key: "deleteCamera", label: "Delete Camera", run: remove }] : []
	];
	return { keysOf, chosenOf, allRow, partIdsSeen, allKeys, copied, sideKeys, equalKeys, groupsOf, poseClip, keyItems, spaceItems, rulerItems, nameItems };
}

/** A menu's entries as they are shown: without commands that don't exist (yet), and without a line at an end or beside another. */
export function shownItems(items, exists) {
	const out = []; for (const it of items) if (it === "-") { if (out.length && out.at(-1) !== "-") out.push(it); } else if (it.run || exists(it.id)) out.push(it);
	while (out.at(-1) === "-") out.pop(); return out;
}
