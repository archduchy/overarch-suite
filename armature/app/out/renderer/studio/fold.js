// The sections of the right column fold by a click on their heading, all in the same way; Alt+click folds or opens all of them. Which are folded is remembered by the
// section's name (data-panel), so a section that only shows for some selections keeps its state too. What is folded away is hidden by css alone (.panel.folded).
const KEY = "r6anim.folded", side = document.getElementById("side");
let folded = new Set(); try { const l = JSON.parse(localStorage.getItem(KEY) ?? "[]"); if (Array.isArray(l)) folded = new Set(l.filter((n) => typeof n === "string" && n.length < 40).slice(0, 100)); } catch (x) { console.warn("the folded sections can't be kept:", x.message); }
const panels = () => [...side.querySelectorAll(":scope>.panel[data-panel]")], name = (p) => p.dataset.panel, headOf = (p) => p.querySelector(":scope>h2,:scope>.shake-head>h2,:scope>.side-head>h2");

function show(p) { const off = folded.has(name(p)); p.classList.toggle("folded", off); headOf(p)?.setAttribute("aria-expanded", String(!off)); }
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
/** Something led to this section: it opens and comes into view. */
export function reveal(which) {
	const p = panels().find((x) => name(x) === which); if (!p) return; if (folded.has(which)) set([p], false);
	const a = p.getBoundingClientRect(), b = side.getBoundingClientRect(); p.scrollIntoView({ block: a.height > b.height ? "start" : "nearest" });
}
export const unfold = (which) => { const p = panels().find((x) => name(x) === which); if (p && folded.has(which)) set([p], false); };

/** Call when every section is there. */
export function createFolds() {
	for (const p of panels()) {
		const h = headOf(p); if (!h) continue; const bar = h.parentElement === p ? h : h.parentElement; h.id ||= `side-${name(p)}`; p.setAttribute("aria-labelledby", h.id);
		h.tabIndex = 0; h.setAttribute("role", "button"); h.classList.add("fold"); bar.classList.add("fold-bar"); h.title = "Click to fold or open. Alt+click does it to every section"; show(p);
		const press = (all) => { const off = !folded.has(name(p)); set(all ? panels() : [p], off, h); };
		// the buttons and switches in a heading keep doing what they do
		bar.addEventListener("click", (e) => { if (e.target.closest("button,input,select,textarea,a,.num")) return; press(e.altKey); if (e.detail) h.blur(); });
		h.addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== " " || e.ctrlKey || e.metaKey) return; e.preventDefault(); e.stopPropagation(); if (!e.repeat) press(e.altKey); });
	}
	return { folded: () => [...folded], reveal };
}
