// Workspaces: the list beside Window > Workspaces, "Save as New Workspace…", renaming and deleting, and what Claude's tool "layout" asks (main/layout.cjs).
import * as L from "../../shared/layout.mjs";
import { dialog } from "./flat-edit.js";
const names = (dock) => [...Object.keys(L.READY), ...dock.kept().own.map((o) => o.name)], own = (dock, name) => dock.kept().own.find((o) => L.nameKey(o.name) === L.nameKey(name));

export const rows = (dock) => names(dock).map((name) => ({ key: name, name: dock.entry().changed[name] ? `${name} (changed)` : name, on: dock.entry().active === name, run: () => dock.use(name) }));

/** The layout as it is now, under this name; the workspace it was made from goes back to how it was saved. */
function store(dock, name) {
	const kept = dock.kept(), e = dock.entry(), layout = structuredClone(dock.now()), was = own(dock, name); if (was) { was.layout = layout; for (const s of Object.values(kept.screens)) delete s.changed[was.name]; } else kept.own = [...kept.own, { name, layout }];
	delete e.changed[e.active]; e.active = was?.name ?? name; dock.place(); void dock.keep();
}
export async function saveAs(dock) {
	if (document.querySelector("[data-dialog=workspace]")) return; if (dock.kept().own.length >= L.MOST.own) { dock.notice(`There are ${L.MOST.own} workspaces already. Delete one first.`); return; }
	const d = dialog("workspace", "Save as New Workspace"), field = d.field("name", ""), says = document.createElement("div"); says.className = "hint"; field.maxLength = 100; d.row("Name", field); d.box.append(says);
	const name = await d.ask(field, () => { const r = L.readName(field.value); says.textContent = r.why ? field.value ? r.why : "The panels as they are now, to come back to at any time." : own(dock, r.name) ? "One of this name is there already: it is replaced." : "The panels as they are now, to come back to at any time."; return r.name ?? null; });
	if (!name) return; store(dock, name); dock.notice(`Workspace "${name}" saved.`);
}
/** Rename or delete the owner's own ones. */
export async function manage(dock) {
	if (document.querySelector("[data-dialog=workspaces]")) return; const mine = dock.kept().own; if (!mine.length) { dock.notice("There is no workspace of your own yet: Window > Save as New Workspace… makes one."); return; }
	const d = dialog("workspaces", "Rename or Delete Workspaces"), gone = new Set(), fields = mine.map((o, i) => {
		const f = d.field(`name-${i}`, o.name, `Name of the workspace ${o.name}`), b = document.createElement("button"); b.className = "btn"; b.type = "button"; b.textContent = "Delete"; b.dataset.workspaceDelete = o.name;
		b.addEventListener("click", () => { if (gone.has(i)) gone.delete(i); else gone.add(i); b.textContent = gone.has(i) ? "Keep" : "Delete"; f.disabled = gone.has(i); f.dispatchEvent(new Event("input", { bubbles: true })); }); d.row(i ? "" : "Name", f, b); return f;
	}), says = document.createElement("div"); says.className = "hint"; d.box.append(says);
	const next = await d.ask(fields[0], () => {
		const seen = new Set(); let why = "";
		const list = fields.map((f, i) => { if (gone.has(i)) { f.classList.remove("bad"); return null; } const r = L.readName(f.value), twice = r.name && seen.has(L.nameKey(r.name)); if (r.name) seen.add(L.nameKey(r.name)); f.classList.toggle("bad", !r.name || twice); why ||= r.why ?? (twice ? `"${r.name}" is there twice.` : ""); return r.name; });
		says.textContent = why || (gone.size ? `${gone.size === 1 ? "One is" : `${gone.size} are`} deleted with OK.` : ""); return why ? null : list;
	});
	if (!next) return; if (dock.kept().own !== mine) { dock.notice("The workspaces were changed meanwhile, so nothing was renamed or deleted. Open the list again."); return; }
	const kept = dock.kept(), was = structuredClone({ own: kept.own, screens: kept.screens }); rename(dock, next); const all = () => JSON.stringify([kept.own, kept.screens]), after = all(), names = mine.filter((o, i) => next[i] === null).map((o) => `"${o.name}"`); if (!names.length) return;
	dock.notice(`Deleted ${names.length === 1 ? `the workspace ${names[0]}` : `${names.length} workspaces`}.`, () => { if (all() !== after) { dock.notice("The workspaces were changed meanwhile, so nothing was brought back."); return; } Object.assign(kept, was); dock.place(); void dock.keep(); }, "Click to take it back", "Undo");
}
/** `next`: a new name for each of the owner's workspaces, null: deleted. Whoever used a deleted one is back in Standard. */
function rename(dock, next) {
	const kept = dock.kept(), to = new Map(kept.own.map((o, i) => [o.name, next[i]]));
	kept.own = kept.own.flatMap((o, i) => next[i] === null ? [] : [{ ...o, name: next[i] }]);
	for (const s of Object.values(kept.screens)) { if (to.has(s.active)) s.active = to.get(s.active) ?? "Standard"; s.changed = Object.fromEntries(Object.entries(s.changed).flatMap(([n, l]) => !to.has(n) ? [[n, l]] : to.get(n) === null ? [] : [[to.get(n), l]])); }
	dock.place(); void dock.keep();
}

/** What Claude is told about the window. */
function state(dock) {
	const e = dock.entry(), l = dock.now(), P = dock.known(), at = dock.sight();
	return { workspace: e.active, changed: e.changed[e.active] !== undefined, workspaces: names(dock).map((name) => ({ name, readyMade: L.isReady(name) })), maximized: dock.maximized(), panels: [...P].map(([id, p]) => { const r = at.get(id); return { id, name: p.name, ...p.inside && !L.isApart(l, id) ? { inside: p.inside } : {}, open: dock.isOpen(id), inSight: dock.shows(id), ...r ? { place: { x: r.x, y: r.y, width: r.w, height: r.h } } : {} }; }), layout: l };
}
/** Claude's call. One thing after the other, in the order they are listed; the first that can't be done is refused with a sentence, and nothing after it happens. */
export function answer(dock, a) {
	const is = (id) => { if (!dock.known().has(id)) throw new Error(`There is no panel "${id}". The panels are ${[...dock.known().keys()].join(", ")}.`); return id; }, main = (id) => { const l = dock.now(), p = dock.known().get(is(id)), g = L.isApart(l, id) ? id : p.inside; if (!g || !L.isApart(l, g)) throw new Error(`The panel "${id}" is closed: show it first.`); return g; };
	if (a.workspace !== undefined) { const name = names(dock).find((n) => L.nameKey(n) === L.nameKey(a.workspace)); if (!name) throw new Error(`There is no workspace "${a.workspace}". There are ${names(dock).join(", ")}.`); dock.use(name); }
	if (a.reset) dock.reset();
	if (a.layout !== undefined) { let l; try { l = L.readLayout(a.layout); } catch (e) { if (!(e instanceof L.NotALayout)) throw e; throw new Error(`That is not a layout: ${e.message}.`); } if (!L.usable(l, dock.known())) throw new Error("That layout has no panel in it that the app knows."); if (dock.apply(L.settle(l, dock.known())) === false) throw new Error("That layout can't be kept."); }
	if (a.move) {
		const { panel, to, side } = a.move, home = dock.known().get(is(panel)).inside; if (!to && side === "tab") throw new Error("A tab needs the panel it goes to."); if (to === panel) throw new Error("A panel can't go beside itself.");
		const went = dock.moveTo([panel], !to ? { edge: side } : side !== "tab" ? { group: main(to), side } : is(to) === home ? { into: home } : { group: main(to) }); if (!went) throw new Error(`"${panel}" can't go there: nothing was moved.`);
	}
	if (a.show !== undefined) dock.show(is(a.show)); if (a.hide !== undefined && dock.shows(is(a.hide)) && !dock.close(a.hide)) throw new Error("The last panel stays open.");
	if (a.saveAs !== undefined) { const r = L.readName(a.saveAs); if (r.why) throw new Error(r.why); if (own(dock, r.name)) throw new Error(`There is a workspace "${r.name}" already. Take another name.`); if (dock.kept().own.length >= L.MOST.own) throw new Error(`There are ${L.MOST.own} workspaces already.`); store(dock, r.name); }
	return state(dock);
}
