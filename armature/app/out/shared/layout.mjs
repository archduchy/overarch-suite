// Where every panel of the window stands: a tree of rows, columns and groups of tabs, as pure numbers and names. No element of the page is known here, so all rules are
// tested without a window. The page (renderer/studio/dock.js) draws it, the main program (main/layout.cjs) keeps it, Claude's tool reads and sets it.
//
// A layout is { tree, closed, order, tabs }. Nothing in it is ever changed in place.
//   tree    { row: [nodes], sizes } side by side, { col: [nodes], sizes } one above the other, { tabs: [ids], on: id } a group with one panel in front.
//           A size is a number (a share of what is left) or { px: n } (a fixed width or height, as the right column has).
//   closed  { id: place }: panels the owner closed, and where they come back.
//   order   the sections of the right column in the owner's order, or null: as they come.
//   tabs    whether a group with a single panel shows its tab too.
// Panels are told as a map id -> { name, inside?, min: [w, h], home?, open? }. One with `inside` is a part of another panel (the graph and the layer list in the timeline,
// the sections in the right column) for as long as the tree doesn't name it. A name in the tree that nobody knows (from a newer version, or a panel that comes later)
// keeps its place and takes no room.

export const GAP = 6, STRIP = 24, MOST = { depth: 12, nodes: 200, own: 40, name: 60, screens: 24 };
const SMALLEST = [120, 80], ID = /^[a-z][a-z0-9-]{0,39}$/i;

const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
export const dirOf = (n) => n.row ? "row" : n.col ? "col" : null;
export const kidsOf = (n) => n.row ?? n.col ?? [];
const split = (dir, kids, sizes) => ({ [dir]: kids, sizes });
const group = (tabs, on = tabs[0]) => ({ tabs, on });
export const idsIn = (n) => n ? n.tabs ? n.tabs : kidsOf(n).flatMap(idsIn) : [];
const share = (s) => typeof s === "number", sum = (l) => l.reduce((a, b) => a + b, 0);

// --- keeping a tree tidy ---
/** Who gets the room of the part `i` when it goes: a neighbour of the same size (it had given half of its own), else the one before it, else the one after it. Null: only fixed ones beside it. */
function heir(sizes, i, stays) {
	const next = (by) => { let j = i + by; while (j >= 0 && j < sizes.length && !stays(j)) j += by; return j; }, near = [next(-1), next(1)].filter((j) => sizes[j] !== undefined && share(sizes[j]));
	return near.find((j) => Math.abs(sizes[j] - sizes[i]) <= 1e-6 * sizes[i]) ?? near[0] ?? null;
}
/** No empty groups, no row with one part, no row inside a row. A part that goes leaves its room to a neighbour. Null when nothing remains. */
export function tidy(node) {
	if (!node) return null;
	if (node.tabs) return node.tabs.length ? node.tabs.includes(node.on) ? node : group(node.tabs) : null;
	const dir = dirOf(node), kids = [], sizes = [], left = kidsOf(node).map(tidy), given = [...node.sizes];
	left.forEach((k, i) => { if (k || !share(node.sizes[i])) return; const to = heir(node.sizes, i, (j) => left[j]); if (to !== null) given[to] += node.sizes[i]; });
	left.forEach((kid, i) => {
		const size = given[i]; if (!kid) return;
		if (dirOf(kid) !== dir) { kids.push(kid); sizes.push(size); return; }
		// the same direction once more: its parts come up here, and share out what it had
		const fixed = sum(kid.sizes.map((s) => share(s) ? 0 : s.px)), shares = sum(kid.sizes.filter(share)) || 1;
		kidsOf(kid).forEach((x, j) => { const s = kid.sizes[j]; kids.push(x); sizes.push(!share(s) ? s : share(size) ? size * s / shares : { px: Math.max(1, Math.max(1, size.px - fixed) * s / shares) }); });
	});
	if (kids.length < 2) return kids[0] ?? null;
	// shares count only among each other: brought back to usual numbers before they get too small or too large to be kept
	const all = sizes.filter(share), k = all.some((s) => s < 1e-3 || s > 1e4) ? 1 / sum(all) : null; return split(dir, kids, k === null ? sizes : sizes.map((s) => share(s) ? Math.max(1e-4, s * k) : s));
}
/** The tree with one node, told by its path (the numbers of the parts on the way), made into another. */
export function replaced(tree, path, make) {
	if (!path.length) return make(tree);
	const [i, ...rest] = path, dir = dirOf(tree);
	return split(dir, kidsOf(tree).map((k, j) => j === i ? replaced(k, rest, make) : k), tree.sizes);
}
export const nodeAt = (tree, path) => path.reduce((n, i) => n && kidsOf(n)[i], tree) ?? null;
/** The path of the group a panel stands in, or null. */
export function pathOf(tree, id) {
	if (!tree) return null; if (tree.tabs) return tree.tabs.includes(id) ? [] : null;
	for (const [i, k] of kidsOf(tree).entries()) { const p = pathOf(k, id); if (p) return [i, ...p]; }
	return null;
}

// --- sizes ---
const inTree = (panels, ids) => ids.filter((id) => panels.has(id));
/** Whether anything of a node is known, so that it takes room. */
const lives = (node, panels) => inTree(panels, idsIn(node)).length > 0;
/** Whether a group shows its tabs. */
export const stripOf = (node, panels, tabs) => tabs || inTree(panels, node.tabs).length > 1;

/** The smallest [width, height] a node can be used at. */
export function least(node, panels, tabs) {
	if (node.tabs) {
		const mins = inTree(panels, node.tabs).map((id) => panels.get(id).min ?? SMALLEST);
		return [Math.max(0, ...mins.map((m) => m[0])), Math.max(0, ...mins.map((m) => m[1])) + (stripOf(node, panels, tabs) ? STRIP : 0)];
	}
	const all = kidsOf(node).filter((k) => lives(k, panels)).map((k) => least(k, panels, tabs)), along = dirOf(node) === "row" ? 0 : 1, out = [0, 0];
	out[along] = sum(all.map((m) => m[along])) + GAP * Math.max(0, all.length - 1); out[1 - along] = Math.max(0, ...all.map((m) => m[1 - along]));
	return out;
}
/** `room` shared out: the fixed ones first, the others by their share, none under its smallest while there is room for all of them. */
export function shareOut(sizes, mins, room) {
	const least = sum(mins); if (least >= room) return mins.map((m) => least ? Math.max(0, room) * m / least : Math.max(0, room) / mins.length);
	const fixed = sum(sizes.map((s) => share(s) ? 0 : s.px)), shares = sum(sizes.filter(share)), left = Math.max(0, room - fixed);
	const out = sizes.map((s, i) => Math.max(mins[i], share(s) ? shares ? left * s / shares : 0 : s.px));
	for (const kind of [true, false]) {
		const over = sum(out) - room; if (over <= 1e-9) break;
		const loose = out.map((v, i) => share(sizes[i]) === kind ? v - mins[i] : 0), most = sum(loose); if (most <= 0) continue;
		const take = Math.min(1, over / most); loose.forEach((l, i) => { out[i] -= l * take; });
	}
	const under = room - sum(out); if (under > 1e-9) { const i = sizes.findLastIndex(share), big = sizes.reduce((b, s, j) => share(s) || s.px <= sizes[b].px ? b : j, 0); out[i < 0 ? big : i] += under; }
	return out;
}
/**
 * Where everything stands in `box` { x, y, w, h }: { groups, lines }. A group is { path, rect, tabs, on, strip }: the known panels of it, the one in front, whether it shows
 * tabs. A line lies in the gap between two parts: { path, i, j, dir, rect }, i and j being the parts' numbers in the tree (parts nobody knows are skipped).
 */
export function solve(layout, box, panels) {
	const groups = [], lines = [];
	const walk = (node, r, path) => {
		if (node.tabs) { const tabs = inTree(panels, node.tabs); groups.push({ path, rect: r, tabs, on: tabs.includes(node.on) ? node.on : tabs[0], strip: stripOf(node, panels, layout.tabs) }); return; }
		const dir = dirOf(node), row = dir === "row", at = kidsOf(node).map((k, i) => i).filter((i) => lives(kidsOf(node)[i], panels)), kids = at.map((i) => kidsOf(node)[i]);
		const px = shareOut(at.map((i) => node.sizes[i]), kids.map((k) => least(k, panels, layout.tabs)[row ? 0 : 1]), (row ? r.w : r.h) - GAP * (kids.length - 1));
		let p = row ? r.x : r.y;
		kids.forEach((k, n) => {
			walk(k, row ? { x: p, y: r.y, w: px[n], h: r.h } : { x: r.x, y: p, w: r.w, h: px[n] }, [...path, at[n]]); p += px[n];
			if (n + 1 < kids.length) { lines.push({ path, i: at[n], j: at[n + 1], dir, rect: row ? { x: p, y: r.y, w: GAP, h: r.h } : { x: r.x, y: p, w: r.w, h: GAP } }); p += GAP; }
		});
	};
	if (layout.tree && lives(layout.tree, panels)) walk(layout.tree, box, []);
	return { groups, lines };
}
/** What stands beside a line, in pixels, for moving it: { at: part numbers, px, mins, k: the line comes after at[k] }. */
export function lineParts(layout, box, panels, line) {
	const node = nodeAt(layout.tree, line.path), row = line.dir === "row"; let r = box;
	// the box of the node: walk down with the same sharing
	line.path.reduce((n, i) => { const at = kidsOf(n).map((_, x) => x).filter((x) => lives(kidsOf(n)[x], panels)), isRow = dirOf(n) === "row"; const px = shareOut(at.map((x) => n.sizes[x]), at.map((x) => least(kidsOf(n)[x], panels, layout.tabs)[isRow ? 0 : 1]), (isRow ? r.w : r.h) - GAP * (at.length - 1)); r = isRow ? { ...r, w: px[at.indexOf(i)] } : { ...r, h: px[at.indexOf(i)] }; return kidsOf(n)[i]; }, layout.tree);
	const at = kidsOf(node).map((_, x) => x).filter((x) => lives(kidsOf(node)[x], panels)), mins = at.map((x) => least(kidsOf(node)[x], panels, layout.tabs)[row ? 0 : 1]);
	return { at, mins, px: shareOut(at.map((x) => node.sizes[x]), mins, (row ? r.w : r.h) - GAP * (at.length - 1)), k: at.indexOf(line.i) };
}
/** Sizes after a line moved by `by` pixels: the neighbours follow, and once one is at its smallest the next one behind it gives. */
export function pushed(px, mins, k, by) {
	const out = [...px], back = by < 0, from = back ? out.slice(0, k + 1).map((_, i) => k - i) : out.slice(k + 1).map((_, i) => k + 1 + i); let left = Math.abs(by);
	for (const i of from) { const give = Math.min(left, Math.max(0, out[i] - mins[i])); out[i] -= give; left -= give; if (left <= 1e-9) break; }
	out[back ? k + 1 : k] += Math.abs(by) - left; return out;
}
/** The layout with a row's or column's parts at these pixels: fixed ones stay fixed, the others share as before, so that a part nobody knows keeps its share too. */
export function withPixels(layout, path, at, px) {
	return { ...layout, tree: replaced(layout.tree, path, (n) => {
		const mine = at.filter((i) => share(n.sizes[i])), was = sum(mine.map((i) => n.sizes[i])), now = sum(mine.map((i) => px[at.indexOf(i)])) || 1;
		return split(dirOf(n), kidsOf(n), n.sizes.map((s, i) => { const k = at.indexOf(i); return k < 0 ? s : share(s) ? Math.max(1e-4, px[k] / now) * was : { px: Math.max(1, Math.round(px[k] * 100) / 100) }; }));
	}) };
}
/** A line put back: as the workspace has the row or column when it has the same parts there. Else its two neighbours are made alike, and one of a fixed size gets the size the workspace gives it. */
export function lineBack(layout, line, saved) {
	const { path, i, j } = line, ids = (n) => [...idsIn(n)].sort().join(), fixed = (n, of) => { for (const [x, k] of n?.tabs || !n ? [] : kidsOf(n).entries()) { const s = ids(k) === of && !share(n.sizes[x]) ? n.sizes[x] : fixed(k, of); if (s) return s; } return null; };
	const even = (n) => { const a = n.sizes[i], b = n.sizes[j], out = [...n.sizes]; if (share(a) && share(b)) out[i] = out[j] = (a + b) / 2; else for (const x of [i, j]) if (!share(out[x])) out[x] = fixed(saved?.tree, ids(kidsOf(n)[x])) ?? out[x]; return out; };
	const node = nodeAt(layout.tree, path), sets = (n) => kidsOf(n).map((k) => [...idsIn(k)].sort().join()).join("|"), dir = dirOf(node); let found = null;
	const look = (n) => { if (!n || n.tabs || found) return; if (dirOf(n) === dir && sets(n) === sets(node)) found = n; else kidsOf(n).forEach(look); }; look(saved?.tree);
	return { ...layout, tree: replaced(layout.tree, path, (n) => split(dir, kidsOf(n), found ? found.sizes : even(n))) };
}

// --- putting panels somewhere, taking them away ---
/**
 * Beside the node at `path`: into the row it stands in when that runs the same way, else a new row or column of the two. `size`: a share of 0 to 1, or { px }. `other`: the
 * fixed size that the node there gets back.
 */
function beside(tree, path, node, side, size = .5, other = null) {
	const dir = side === "left" || side === "right" ? "row" : "col", first = side === "left" || side === "top", up = path.slice(0, -1), parent = path.length ? nodeAt(tree, up) : null;
	const f = share(size) ? Math.min(.95, Math.max(.05, size)) : null;
	if (parent && dirOf(parent) === dir) {
		const i = path.at(-1), was = parent.sizes[i], kids = [...kidsOf(parent)], sizes = [...parent.sizes];
		// it takes its part from the one it was put beside. One of a fixed size keeps it, and the new one gets the same: the room comes from those that share it
		if (other) sizes[i] = other; const rest = sum(sizes.filter(share)), mine = f === null ? size : other ? rest ? rest * f / (1 - f) : 1 : share(was) ? was * f : { px: was.px }; if (f !== null && !other && share(was)) sizes[i] = was * (1 - f);
		kids.splice(first ? i : i + 1, 0, node); sizes.splice(first ? i : i + 1, 0, mine); return tidy(replaced(tree, up, () => split(dir, kids, sizes)));
	}
	if (other) return tidy(replaced(tree, path, (n) => split(dir, first ? [node, n] : [n, node], first ? [1, other] : [other, 1])));
	return tidy(replaced(tree, path, (n) => f === null ? split(dir, first ? [node, n] : [n, node], first ? [size, 1] : [1, size]) : split(dir, first ? [node, n] : [n, node], first ? [f, 1 - f] : [1 - f, f])));
}
/** The smallest node that holds all of these panels: its path. */
function around(tree, ids) {
	const here = ids.filter((id) => pathOf(tree, id)); if (!here.length) return null;
	const paths = here.map((id) => pathOf(tree, id)), path = []; for (let d = 0; paths.every((p) => p.length > d && p[d] === paths[0][d]); d++) path.push(paths[0][d]);
	return path;
}
const without = (tree, ids) => { const cut = (n) => n.tabs ? { tabs: n.tabs.filter((x) => !ids.includes(x)), on: ids.includes(n.on) ? n.tabs[Math.max(0, n.tabs.indexOf(n.on) - 1)] : n.on } : split(dirOf(n), kidsOf(n).map(cut), n.sizes); return tree ? tidy(cut(tree)) : null; };
/** Where a panel stands now, told so that it can come back there after others have moved. */
export function placeOf(tree, id) {
	const path = pathOf(tree, id); if (!path) return { inside: true };
	const g = nodeAt(tree, path), i = g.tabs.indexOf(id); if (g.tabs.length > 1) return { with: g.tabs.filter((x) => x !== id), at: i };
	if (!path.length) return { alone: true };
	const parent = nodeAt(tree, path.slice(0, -1)), n = path.at(-1), next = heir(parent.sizes, n, () => true) ?? (n > 0 ? n - 1 : n + 1), size = parent.sizes[n], dir = dirOf(parent);
	// its share of itself and that neighbour, as it is the neighbour that gives the room when it comes back
	const other = parent.sizes[next], part = share(size) ? size / (share(other) ? size + other : sum(parent.sizes.filter(share))) : { px: size.px };
	return { beside: idsIn(kidsOf(parent)[next]), side: dir === "row" ? next < n ? "right" : "left" : next < n ? "bottom" : "top", size: part, ...share(size) && !share(other) ? { other } : {} };
}
/** The tree with a panel put at a place; a place that is gone leads to the window's edge. */
export function putAt(tree, id, place) {
	if (!tree) return group([id]);
	if (place?.with) {
		const near = [place.with].flat().find((x) => pathOf(tree, x)), path = near && pathOf(tree, near);
		if (path) return replaced(tree, path, (g) => { const tabs = [...g.tabs]; tabs.splice(Math.min(place.at ?? tabs.length, tabs.length), 0, id); return group(tabs, id); });
	}
	if (place?.beside) { const path = around(tree, [place.beside].flat()); if (path) return beside(tree, path, group([id]), place.side ?? "right", place.size ?? place.part ?? .5, place.other); }
	return beside(tree, [], group([id]), place?.side ?? "right", place?.size ?? place?.part ?? .28);
}

/** Whether the owner can see a panel's place at all: in the tree, or a part of one that is. Not whether its tab is in front. */
export const isOpen = (layout, panels, id) => { const p = panels.get(id); if (!p || Object.hasOwn(layout.closed, id)) return false; return pathOf(layout.tree, id) ? true : p.inside ? isOpen(layout, panels, p.inside) : false; };
/** Whether two layouts are the same to the eye. Shares count only among each other: 538 and 370 are the same as .5925 and .4075, which is what they are after a panel was closed and came back. */
export function alike(a, b) {
	const all = (n) => sum(n.sizes.filter(share)), size = (m, n, i) => { const s = m.sizes[i], t = n.sizes[i]; return share(s) === share(t) && Math.abs(share(s) ? s / all(m) - t / all(n) : s.px - t.px) < 1e-6; };
	const tree = (m, n) => m.tabs || n.tabs ? m.on === n.on && JSON.stringify(m.tabs) === JSON.stringify(n.tabs) : dirOf(m) === dirOf(n) && kidsOf(m).length === kidsOf(n).length && kidsOf(m).every((k, i) => size(m, n, i) && tree(k, kidsOf(n)[i]));
	const rest = (l) => JSON.stringify([Object.entries(l.closed).sort(([x], [y]) => x < y ? -1 : 1), l.order, l.tabs]); return rest(a) === rest(b) && tree(a.tree, b.tree);
}
export const isApart = (layout, id) => pathOf(layout.tree, id) !== null;
/** The sections of the right column in the order they are shown. */
export function inOrder(layout, ids) { const o = layout.order ?? []; return [...o.filter((id) => ids.includes(id)), ...ids.filter((id) => !o.includes(id))].sort((a, b) => o.length ? rank(o, ids, a) - rank(o, ids, b) : 0); }
/** One that the order doesn't know stands behind the one it came after. */
function rank(o, ids, id) { if (o.includes(id)) return o.indexOf(id); for (let i = ids.indexOf(id) - 1, n = 1; i >= 0; i--, n++) if (o.includes(ids[i])) return o.indexOf(ids[i]) + 1 - .5 ** n; return -1 + ids.indexOf(id) / (ids.length + 1); }

/**
 * Panels put somewhere else. `to`: { group: a panel in it, at } a tab there, { group, side } beside that group, { edge: side } at the window's edge,
 * { into: a panel, before } back inside the panel it is a part of (`before`: the section it comes before, null: at the end). Gives the layout; the same one when nothing changes.
 */
export function move(layout, ids, to, panels) {
	// back into a panel that is closed: that one opens too, or the part would be gone without a word
	if (to.into && Object.hasOwn(layout.closed, to.into)) layout = open(layout, to.into, panels);
	const list = [ids].flat(), closed = Object.fromEntries(Object.entries(layout.closed).filter(([k]) => !list.includes(k)));
	if (to.into) {
		const mine = list.filter((id) => panels.get(id)?.inside === to.into); if (!mine.length) return layout; let order = layout.order;
		if (to.before !== undefined) { const all = [...panels].filter(([, p]) => p.inside === to.into).map(([id]) => id), rest = inOrder(layout, all).filter((id) => !mine.includes(id)), at = to.before === null ? rest.length : Math.max(0, rest.indexOf(to.before)); order = [...rest.slice(0, at), ...mine, ...rest.slice(at)]; }
		const rest = without(layout.tree, mine); return rest ? { ...layout, tree: rest, closed, order } : layout;
	}
	const now = nodeAt(layout.tree, pathOf(layout.tree, list[0]) ?? [-1]), on = now?.tabs?.includes(now.on) && list.includes(now.on) ? now.on : list[0];
	if (to.group !== undefined && to.side === undefined) {
		const path = pathOf(layout.tree, to.group); if (!path) return layout; const g = nodeAt(layout.tree, path), i = Math.min(to.at ?? g.tabs.length, g.tabs.length);
		const tabs = [...g.tabs.slice(0, i).filter((x) => !list.includes(x)), ...list, ...g.tabs.slice(i).filter((x) => !list.includes(x))];
		return { ...layout, closed, tree: tidy(without2(replaced(layout.tree, path, () => ({ tabs, on, keep: true })), list)) };
	}
	if (to.group !== undefined) {
		const path = pathOf(layout.tree, to.group); if (!path) return layout; const g = nodeAt(layout.tree, path); if (g.tabs.every((x) => list.includes(x))) return layout;
		const stays = g.tabs.find((x) => !list.includes(x)), rest = without(layout.tree, list); return { ...layout, closed, tree: beside(rest, pathOf(rest, stays), group(list, on), to.side) };
	}
	const rest = without(layout.tree, list); if (!rest) return layout; return { ...layout, closed, tree: beside(rest, [], group(list, on), to.edge, .28) };
}
/** Takes panels out everywhere but in the group marked `keep`. */
function without2(node, ids) { if (node.tabs) { if (node.keep) return group(node.tabs, node.on); return { tabs: node.tabs.filter((x) => !ids.includes(x)), on: node.on }; } return split(dirOf(node), kidsOf(node).map((k) => without2(k, ids)), node.sizes); }

/** A panel closed; it remembers its place. The same layout when it is the last one that shows. */
export function close(layout, id, panels) {
	if (Object.hasOwn(layout.closed, id)) return layout; const place = placeOf(layout.tree, id), tree = place.inside ? layout.tree : without(layout.tree, [id]);
	if (!tree || !lives(tree, panels)) return layout;
	// neighbours that were closed before it belong to its place too: whoever comes back first, the other one finds the same spot
	if (place.beside) for (const [x, p] of Object.entries(layout.closed)) { const by = p.beside ?? p.with; if (by && by.every((n) => place.beside.includes(n))) place.beside.push(x); }
	return { ...layout, tree, closed: { ...layout.closed, [id]: place } };
}
const ACROSS = { left: "right", right: "left", top: "bottom", bottom: "top" };
/** A panel at the place it remembers. When all its neighbours there are closed too, it takes the spot of one of them, and that one will come back beside it. */
function comeBack(tree, closed, id, place) {
	const n = place.beside && !place.beside.some((x) => pathOf(tree, x)) ? place.beside.find((x) => closed[x]?.beside || closed[x]?.with) : undefined; if (n === undefined) return { tree: putAt(tree, id, place), closed };
	const { [n]: its, ...others } = closed, r = comeBack(tree, others, id, its), size = place.size ?? .5;
	return { tree: r.tree, closed: { ...r.closed, [n]: { beside: [id], side: ACROSS[place.side], size: place.other ?? (share(size) ? 1 - size : .5), ...share(size) ? {} : { other: size } } } };
}
/** A closed panel comes back where it was, in front; one that is there comes to the front. A part of another panel brings that one along. */
export function open(layout, id, panels) {
	const p = panels.get(id); if (!p) return layout;
	if (Object.hasOwn(layout.closed, id)) { const { [id]: place, ...closed } = layout.closed; if (place.inside && p.inside) return open({ ...layout, closed }, id, panels); return { ...layout, ...place.with || place.beside ? comeBack(layout.tree, closed, id, place) : { closed, tree: putAt(layout.tree, id, p.home) } }; }
	const path = pathOf(layout.tree, id); if (path) return { ...layout, tree: replaced(layout.tree, path, (g) => group(g.tabs, id)) };
	if (p.inside) return open(layout, p.inside, panels); return { ...layout, tree: putAt(layout.tree, id, p.home) };
}
/** Panels that a layout says nothing about come in: where they want to be, or closed when they are not meant to be open by themselves. */
export function settle(layout, panels) {
	let out = layout;
	for (const [id, p] of panels) { if (p.inside || pathOf(out.tree, id) || Object.hasOwn(out.closed, id)) continue; out = p.open === false ? { ...out, closed: { ...out.closed, [id]: readPlace(p.home) } } : { ...out, tree: behind(putAt(out.tree, id, p.home), out.tree, id) }; }
	return out;
}
/** A new panel in a group doesn't push itself in front of what the owner had there. */
function behind(tree, was, id) { const path = pathOf(tree, id), g = nodeAt(tree, path), front = g.tabs.find((x) => { const p = pathOf(was, x); return p && nodeAt(was, p).on === x; }); return front ? replaced(tree, path, () => group(g.tabs, front)) : tree; }

// --- reading what a file or Claude says ---
/** Why something isn't a layout, as a sentence without a point; thrown by readLayout. */
export class NotALayout extends Error { }
const no = (text) => { throw new NotALayout(text); };
const finite = (x, lo, hi) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
function readTree(raw, seen, count, depth) {
	if (!isObject(raw)) no("a part of the tree is not an object"); if (depth > MOST.depth) no(`it is nested deeper than ${MOST.depth}`); if (++count.n > MOST.nodes) no(`it has more than ${MOST.nodes} parts`);
	if (raw.tabs !== undefined) {
		if (!Array.isArray(raw.tabs) || !raw.tabs.length || raw.tabs.length > 60) no("a group needs 1 to 60 tabs");
		for (const id of raw.tabs) { if (typeof id !== "string" || !ID.test(id)) no("a panel's id is not a plain name"); if (seen.has(id)) no(`"${id}" is in it twice`); seen.add(id); }
		return group([...raw.tabs], raw.tabs.includes(raw.on) ? raw.on : raw.tabs[0]);
	}
	const dir = raw.row !== undefined ? "row" : "col", kids = raw[dir]; if (!Array.isArray(kids) || !kids.length || kids.length > 40) no("a part has to be a row, a col or tabs");
	if (raw.sizes !== undefined && (!Array.isArray(raw.sizes) || raw.sizes.length !== kids.length)) no("a row or col needs one size for each of its parts");
	const sizes = (raw.sizes ?? kids.map(() => 1)).map((s) => finite(s, 1e-6, 1e6) ? s : isObject(s) && finite(s.px, 1, 2e4) ? { px: s.px } : no("a size is a number over 0 or { px: number }"));
	return split(dir, kids.map((k) => readTree(k, seen, count, depth + 1)), sizes);
}
const names = (l) => (Array.isArray(l) ? l : [l]).filter((x) => typeof x === "string" && ID.test(x)).slice(0, 60), SIDES = ["left", "right", "top", "bottom"];
function readPlace(p) {
	if (!isObject(p)) return {}; if (p.inside === true) return { inside: true }; if (p.with !== undefined && names(p.with).length) return { with: names(p.with), ...finite(p.at, 0, 60) ? { at: Math.floor(p.at) } : {} };
	if (p.beside === undefined || !names(p.beside).length || !SIDES.includes(p.side)) return {};
	const px = (s) => isObject(s) && finite(s.px, 1, 2e4) ? { px: s.px } : null, size = p.size ?? p.part;
	return { beside: names(p.beside), side: p.side, size: finite(size, 1e-6, 1) ? size : px(size) ?? .5, ...px(p.other) ? { other: px(p.other) } : {} };
}
/** A layout from a file or from Claude, built anew from what is right in it; throws NotALayout when it can't be used. */
export function readLayout(raw) {
	if (!isObject(raw)) no("it is not an object"); const seen = new Set(), tree = tidy(readTree(raw.tree, seen, { n: 0 }, 0)); if (!tree) no("it is empty");
	if (raw.closed !== undefined && !isObject(raw.closed)) no("closed is not an object");
	const closed = Object.fromEntries(Object.entries(raw.closed ?? {}).filter(([id]) => ID.test(id) && !seen.has(id)).slice(0, 100).map(([id, p]) => [id, readPlace(p)]));
	return { tree, closed, order: Array.isArray(raw.order) ? [...new Set(names(raw.order))] : null, tabs: raw.tabs === true };
}
/** Whether a layout shows at least one panel that is known. */
export const usable = (layout, panels) => !!layout?.tree && lives(layout.tree, panels);

// --- workspaces ---
const g = (...tabs) => group(tabs), row = (sizes, ...kids) => split("row", kids, sizes), col = (sizes, ...kids) => split("col", kids, sizes);
/** The sections of the right column in the order they are used in: the file, what is chosen, then how it is looked at. Only for the ready-made workspaces; a layout that was saved keeps its own. */
const SECTIONS = ["file", "pose", "layer", "link", "anchor", "effects", "camera", "note", "presets", "mcp"];
const wide = (w) => ({ px: w <= 640 ? 232 : w >= 1400 ? 380 : 300 }), L = (tree, tabs = true, closed = {}) => ({ tree, closed, order: [...SECTIONS], tabs });
/** The ready-made ones, for a window of this size. Standard has the css grid's own numbers (look/app.css, "#app"): the page leaves it to the css as long as nothing was changed.
 * Other numbers here than there, and the places to grab lie over the panels instead of between them: `layout-math` reads the css and compares. */
export const READY = {
	Standard: (w, h) => L(col(h <= 520 ? [57, 43] : h <= 700 ? [335, 240] : [538, 370], row([1, wide(w)], g("view"), g("side")), g("timeline")), false),
	Animate: (w) => w < 1100
		? L(col([46, 54], row([1, wide(w)], g("view"), g("side")), g("timeline")))
		: L(col([46, 54], row([1, wide(w)], g("view"), g("side")), row([56, 44], g("timeline"), g("graph")))),
	"Draw 2D": (w) => L(row([1, wide(w)], col([70, 30], g("view"), g("timeline")), g("side"))),
	Sound: (w) => L(col([42, 58], row([1, wide(w)], g("view"), g("side")), group(["timeline", "sound"], "sound"))),
	"Small screen": () => L(col([54, 46], g("view"), group(["timeline", "side"], "timeline")))
};
export const isReady = (name) => Object.hasOwn(READY, name);
export const nameKey = (name) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
/** A workspace's name as it is kept, or a sentence saying why not. */
export function readName(text) {
	const name = typeof text === "string" ? text.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim().replace(/\s+/g, " ") : ""; if (!name) return { why: "Type a name." };
	if ([...name].length > MOST.name) return { why: `A name has ${MOST.name} letters at most.` }; if (Object.keys(READY).some((r) => nameKey(r) === nameKey(name))) return { why: `"${name}" is a ready-made workspace. Take another name.` };
	// layouts are kept by name in plain objects, which know these words already
	if (name in Object.prototype) return { why: `"${name}" can't be used as a name. Take another one.` }; return { name };
}

/**
 * All that is remembered (layout.json): { v: 1, own: [{ name, layout }], screens: { "2560x1440": { active, changed: { workspace: layout } } }, last }.
 * What can't be read is left out and told in `lost`, so the rest is kept: a broken workspace never costs the others.
 */
export function readKept(raw) {
	const lost = [], own = [], screens = {}, tried = (x, what) => { try { return readLayout(x); } catch (e) { if (!(e instanceof NotALayout)) throw e; lost.push(`${what}: ${e.message}`); return null; } };
	if (raw === null || raw === undefined) return { kept: { v: 1, own, screens, last: null }, lost };
	if (!isObject(raw) || raw.v !== 1) return { kept: { v: 1, own, screens, last: null }, lost: ["the file is not one this version knows"] };
	for (const x of Array.isArray(raw.own) ? raw.own.slice(0, MOST.own) : []) { const r = readName(x?.name); if (r.why || own.some((o) => nameKey(o.name) === nameKey(r.name))) { lost.push("a workspace without a name of its own"); continue; } const layout = tried(x.layout, `the workspace "${r.name}"`); if (layout) own.push({ name: r.name, layout }); }
	const there = (n) => typeof n === "string" && (isReady(n) || own.some((o) => o.name === n));
	for (const [key, s] of isObject(raw.screens) ? Object.entries(raw.screens).slice(-MOST.screens) : []) {
		if (!/^\d{2,5}x\d{2,5}$/.test(key) || !isObject(s)) continue; const changed = {};
		for (const [n, x] of isObject(s.changed) ? Object.entries(s.changed) : []) if (there(n)) { const layout = tried(x, `the layout "${n}" for ${key}`); if (layout) changed[n] = layout; }
		screens[key] = { active: there(s.active) ? s.active : "Standard", changed };
	}
	return { kept: { v: 1, own, screens, last: Object.hasOwn(screens, raw.last) ? raw.last : null }, lost };
}
/** The screen's own entry; a screen seen for the first time takes over what the owner had on the last one. */
export function screenOf(kept, key) { return kept.screens[key] ?? (kept.last && kept.screens[kept.last]) ?? { active: "Standard", changed: {} }; }
/** What a workspace looks like as it was saved. */
export const savedOf = (kept, name, w, h) => kept.own.find((o) => o.name === name)?.layout ?? (READY[name] ?? READY.Standard)(w, h);

// --- where a dragged panel would land ---
const EDGE = 12, inside = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const part = (r, side, f) => side === "left" ? { ...r, w: r.w * f } : side === "right" ? { ...r, x: r.x + r.w * (1 - f), w: r.w * f } : side === "top" ? { ...r, h: r.h * f } : { ...r, y: r.y + r.h * (1 - f), h: r.h * f };
/** The arrangement alone, without how large anything is: letting go where a panel stands already must not change a size either. */
const plan = (n) => n.tabs ? n.tabs : { [dirOf(n)]: kidsOf(n).map(plan) };
const same = (a, b, panels) => { const say = (l) => JSON.stringify([plan(l.tree), Object.keys(l.closed).sort(), inOrder(l, [...panels.keys()].filter((id) => panels.get(id).inside))]); return say(a) === say(b); };
/**
 * What letting go of these panels at x, y does: { to, rect, mark? }, `to` for move(), `rect` the place to light up, `mark` a thin line between two tabs or sections; null when
 * it does nothing. At the window's edge: along it. At an edge of a panel (a quarter of it, 130 pixels at most): beside it. In its middle or on its tabs: a tab with it, or back into
 * it when it is a part of that panel. `see`: what only the page knows: tabAt(group, x) -> { at, x }, before(x, y) -> { id, y } in the right column.
 */
export function target(layout, box, panels, ids, x, y, see = {}) {
	const list = [ids].flat(), give = (to, rect, mark) => same(move(layout, list, to, panels), layout, panels) ? null : mark ? { to, rect, mark } : { to, rect };
	if (x < box.x - 40 || y < box.y - 40 || x > box.x + box.w + 40 || y > box.y + box.h + 40) return null;
	const edge = x < box.x + EDGE ? "left" : x > box.x + box.w - EDGE ? "right" : y > box.y + box.h - EDGE ? "bottom" : y < box.y + 3 ? "top" : null; if (edge) return give({ edge }, part(box, edge, .28));
	const g = solve(layout, box, panels).groups.find((o) => inside({ x: o.rect.x - GAP / 2, y: o.rect.y - GAP / 2, w: o.rect.w + GAP, h: o.rect.h + GAP }, x, y)); if (!g) return null;
	const r = g.rect, whole = list.length === 1 && g.tabs.length === 1 && g.tabs[0] === list[0], home = list.length === 1 ? panels.get(list[0])?.inside : undefined, into = home !== undefined && g.tabs.includes(home);
	if (g.strip && y < r.y + STRIP) { if (into) return give({ into: home }, r); if (whole) return null; const t = see.tabAt?.(g, x) ?? { at: g.tabs.length }; return give({ group: g.tabs[0], at: full(layout, g, t.at) }, r, t.x === undefined ? undefined : { x: t.x - 1, y: r.y, w: 2, h: STRIP }); }
	const section = into && g.on === home && home === "side", most = (n) => Math.min(130, n / 4), near = { left: (x - r.x) / most(r.w), right: (r.x + r.w - x) / most(r.w), ...section ? {} : { top: (y - r.y) / most(r.h), bottom: (r.y + r.h - y) / most(r.h) } };
	const [side, how] = Object.entries(near).reduce((a, b) => b[1] < a[1] ? b : a); if (how < 1) return whole ? null : give({ group: g.on, side }, part(r, side, .5));
	if (section) { const b = see.before?.(x, y) ?? { id: null }; return give({ into: home, before: b.id }, r, b.y === undefined ? undefined : { x: r.x + 8, y: b.y - 1, w: r.w - 16, h: 2 }); }
	if (into) return give({ into: home }, r); return whole ? null : give({ group: g.on, at: undefined }, r);
}
/** A place among the tabs that are seen, as a place among all of the group's, those of panels nobody knows included. */
function full(layout, g, at) { const all = nodeAt(layout.tree, g.path).tabs; return at >= g.tabs.length ? all.length : all.indexOf(g.tabs[at]); }
