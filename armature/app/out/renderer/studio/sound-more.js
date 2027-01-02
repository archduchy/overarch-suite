// The sound design panels (docs/180-contract.md): three places that hold pages, one page for each area. A page is a file of its own in sound-more/ and gives
// { id, text, tip, create(host, hub) -> { show(yes), key?(e) -> true when used, command?(id) -> true when it was one of its own, can?(id) -> whether that command would do something now, open?(what), opened?() -> what it shows now, { clip } or { file }, or null } }. "make" and "measure" are panels in the strip beside the tracks; "editor" is a large one over the tracks.
import { el, button, press } from "./sound-fx-panel.js";
import { COMMANDS } from "./sound-keys.js";
import { PAGES } from "./sound-more/pages.js";

/** The panels for the bar of the Sound view: [id, text, title], as the others there. */
export const MORE_PANELS = [["make", "Make", "Make sounds: synthesiser, whooshes, grains, recording"], ["measure", "Measure", "Loudness, frequencies, distance, versions"]].filter(([k]) => PAGES[k].length);
/** One place with its pages: made when first seen, one in sight at a time. */
function place(name, host, hub, close) {
	const root = el("section", `sp-root sm-place sm-${name}`), bar = el("div", "seg sm-pages"), body = el("div", "sm-body"), made = new Map(), tabs = new Map(); let now = null, seen = false;
	bar.setAttribute("role", "group"); bar.setAttribute("aria-label", "Page"); root.hidden = true;
	const made1 = (id) => { let p = made.get(id); if (!p) { const d = PAGES[name].find((x) => x.id === id), box = el("div", "sm-page"); box.dataset.page = id; body.append(box); made.set(id, p = { box, page: d.create(box, hub) }); } return p; };
	const turn = (id) => { now = id; for (const [k, b] of tabs) press(b, k === id); if (seen) made1(id); for (const [k, p] of made) { const on = seen && k === id; p.box.hidden = !on; p.page.show(on); } };
	/** By its button: what is open on the page before is shown on this one too, where both tell what they show. */
	const go = (id) => { const from = made.get(now)?.page.opened?.(); turn(id); const { page } = made.get(id); if (from && page.opened && JSON.stringify(from) !== JSON.stringify(page.opened())) page.open(from); };
	for (const d of PAGES[name]) { const b = button("", d.text, d.tip, () => go(d.id)); tabs.set(d.id, b); bar.append(b); }
	const head = el("div", "sm-head"); head.append(bar); if (close) head.append(button("btn sp-small", "Close", "Back to the tracks (Escape)", close)); root.append(head, body); host.append(root); now = PAGES[name][0]?.id ?? null;
	return {
		el: root, show(yes) { seen = yes; root.hidden = !yes; if (now) turn(now); }, get page() { return now; },
		open(id, what) { if (!tabs.has(id)) throw new Error(`there is no page ${id}`); turn(id); made1(id).page.open?.(what); },
		command: (id) => seen && now !== null && made.get(now)?.page.command?.(id) === true, can: (id) => seen && now !== null && made.get(now)?.page.can?.(id) === true,
		key(e) { if (!seen || !now) return false; if (made.get(now)?.page.key?.(e) === true) return true; if (close && e.key === "Escape") { close(); return true; } return false; }
	};
}
/** `strip`: where panels are; `big`: what the editor covers. Gives the panels for the hub and hub.design. */
export function createMore(strip, big, hub) {
	const panels = Object.fromEntries(MORE_PANELS.map(([k]) => [k, place(k, strip, hub)])); let editor = null;
	return {
		panels,
		/** Opens a page wherever it is: design("wave", { clip: "c3" }). */
		open(id, what) {
			for (const [k] of MORE_PANELS) if (PAGES[k].some((p) => p.id === id)) { hub.panel(k); panels[k].open(id, what); return; }
			if (!editor) { editor = place("editor", big, hub, () => editor.show(false)); } editor.show(true); editor.open(id, what);
		},
		/** A command of the window's menus while the editor is in front: its page's, and none of those about clips gets through to the tracks nobody can see. What the page leaves (undo without steps of its own) is the app's. */
		command: (id) => editor.command(id) || Object.hasOwn(COMMANDS, id),
		/** What the menu bar shows as there to be used meanwhile: only what the page does itself. */
		can: (id) => editor.can(id),
		close() { editor?.show(false); }, key: (e) => editor !== null && !editor.el.hidden && editor.key(e), get editing() { return editor !== null && !editor.el.hidden; }
	};
}
/** Lines for the menu of chosen clips, from the areas: [{ text, run, first } | "-"]. `first`: it opens the sound where it was made and stands at the top, all others are in the list Effects and Tools. */
export const clipLines = (hub, ids) => PAGES.clip.flatMap((fn) => fn(hub, ids));
