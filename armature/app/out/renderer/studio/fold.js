// The sections of the right column fold by a click on their heading, all in the same way; Alt+click folds or opens all of them. Which are folded is remembered by the
// section's name (data-panel), so a section that only shows for some selections keeps its state too. What is folded away is hidden by css alone (.panel.folded).
// A section can stand in a panel of its own (studio/dock.js). There it is always open; back in the column it is as it was.
// A few rows inside a section can fold too ([data-fold], see foldRows): they are folded until somebody opens them.
const KEY = "r6anim.folded", OPEN = "r6anim.openRows", FIRST = ["mcp"], side = document.getElementById("side");
let folded = new Set(FIRST); try { const l = JSON.parse(localStorage.getItem(KEY) ?? JSON.stringify(FIRST)); if (Array.isArray(l)) folded = new Set(l.filter((n) => typeof n === "string" && n.length < 40).slice(0, 100)); } catch (x) { console.warn("the folded sections can't be kept:", x.message); }
const panels = () => [...side.querySelectorAll(":scope>.panel[data-panel]")], name = (p) => p.dataset.panel, find = (which) => [...document.querySelectorAll(".panel[data-panel]")].find((p) => name(p) === which), inColumn = (p) => p.parentElement === side;
export const headOf = (p) => p.querySelector(":scope>h2,:scope>.shake-head>h2,:scope>.side-head>h2");

function show(p) { const off = inColumn(p) && folded.has(name(p)); p.classList.toggle("folded", off); headOf(p)?.setAttribute("aria-expanded", String(!off)); }
/** Folds or opens these sections; the heading `at` stays where it is on the screen. */
function set(list, off, at = null) {
	const was = at?.getBoundingClientRect().top;
	for (const p of list) {
		// a field that is typed in is left first, so its value counts as when one clicks elsewhere
		const on = document.activeElement; if (off && p.contains(on) && on !== headOf(p)) on.blur();
		if (off) folded.add(name(p)); else folded.delete(name(p)); show(p);
	}
	try { localStorage.setItem(KEY, JSON.stringify([...folded])); } catch (x) { console.warn("the folded sections can't be kept:", x.message); }
	if (at) { side.style.overflowAnchor = "none"; side.scrollTop += at.getBoundingClientRect().top - was; requestAnimationFrame(() => requestAnimationFrame(() => { side.style.overflowAnchor = ""; })); }
}
/** Every heading shown as it is folded, after sections were moved. */
export const showFolds = () => { for (const p of document.querySelectorAll(".panel[data-panel]")) show(p); };
let dock = null; export const setDock = (d) => { dock = d; };
/** Something led to this section: it opens and comes into view, wherever it stands. */
export function reveal(which) { if (dock) dock.show(which); else revealIn(which); }
export function revealIn(which) {
	const p = find(which); if (!p || !inColumn(p)) return; if (folded.has(which)) set([p], false);
	const a = p.getBoundingClientRect(), b = side.getBoundingClientRect(); p.scrollIntoView({ block: a.height > b.height ? "start" : "nearest" });
}
export const unfold = (which) => { if (dock && !dock.inPlace(which)) dock.show(which); else unfoldIn(which); };
const unfoldIn = (which) => { const p = find(which); if (p && inColumn(p) && folded.has(which)) set([p], false); };

/** Rows that are seldom needed, under a small heading of their own. */
function foldRows() {
	let open = new Set(); try { const l = JSON.parse(localStorage.getItem(OPEN) ?? "[]"); if (Array.isArray(l)) open = new Set(l.filter((n) => typeof n === "string").slice(0, 100)); } catch (x) { console.warn("which rows are open can't be read:", x.message); }
	for (const box of document.querySelectorAll("[data-fold]")) {
		const key = box.dataset.fold, b = document.createElement("button"), arrow = document.createElement("span"); b.type = "button"; b.className = "shake-fold"; b.dataset.foldRows = key; arrow.className = "twirl ico"; b.append(arrow, box.dataset.foldName); b.title = "Click to fold or open"; box.prepend(b);
		const draw = () => { const on = open.has(key); box.classList.toggle("open", on); arrow.classList.toggle("open", on); b.setAttribute("aria-expanded", String(on)); }; draw();
		b.addEventListener("click", () => { b.blur(); if (!open.delete(key)) open.add(key); draw(); try { localStorage.setItem(OPEN, JSON.stringify([...open])); } catch (x) { console.warn("which rows are open can't be kept:", x.message); } });
	}
}
/** Call when every section is there. */
export function createFolds() {
	foldRows();
	for (const p of panels()) {
		const h = headOf(p); if (!h) continue; const bar = h.parentElement === p ? h : h.parentElement; h.id ||= `side-${name(p)}`; p.setAttribute("aria-labelledby", h.id);
		h.tabIndex = 0; h.setAttribute("role", "button"); h.classList.add("fold"); bar.classList.add("fold-bar"); h.title = "Click to fold or open. Alt+click does it to every section"; show(p);
		const press = (all) => { if (!inColumn(p)) return; const off = !folded.has(name(p)); set(all ? panels() : [p], off, h); };
		// the buttons and switches in a heading keep doing what they do
		bar.addEventListener("click", (e) => { if (e.target.closest("button,input,select,textarea,a,.num")) return; press(e.altKey); if (e.detail) h.blur(); });
		h.addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== " " || e.ctrlKey || e.metaKey) return; e.preventDefault(); e.stopPropagation(); if (!e.repeat) press(e.altKey); });
	}
	return { folded: () => [...folded], reveal };
}
