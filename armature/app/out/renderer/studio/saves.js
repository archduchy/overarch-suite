// File > Open Recent (the list beside the File menu) and File > Open Save…: everything in the save folder, takes included, and the automatic backups that are still waiting.
// Main finds the files and hands them out by number (main/saves.cjs); they open by the rules of Open…: in a new tab, or the tab that has the file already.
// A backup opens as a copy that belongs to no file, and stays where it is.
import { app } from "./app.js";
import { takes } from "./sound-more/takes.js";
const api = window.saves, kept = window.copies, el = (tag, cls = "", text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const two = (n) => String(n).padStart(2, "0"), KIND = { animation: "Animation", scene: "Scene", draw: "2D project" };
/** 2026-12-22 5:31 PM */
const when = (ms) => { const d = new Date(ms); return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${d.getHours() % 12 || 12}:${two(d.getMinutes())} ${d.getHours() < 12 ? "AM" : "PM"}` : ""; };
/** The end of a long place says more than its beginning. */
const place = (dir) => { const parts = dir.split(/[\\/]+/).filter(Boolean); return parts.length > 3 ? `…\\${parts.slice(-2).join("\\")}` : dir; };

// ---- Open Recent
let recent = [], asked = 0;
/** What the list beside the menu shows: { key, name, says, tip, off, run }. */
export function recentRows() {
	const rows = recent.map((f, i) => ({ key: String(i), name: f.name, says: [KIND[f.kind] ?? "File", f.why ?? (f.time ? when(f.time) : ""), place(f.folder)].filter(Boolean).join(" · "), tip: f.path, off: f.why !== undefined, run: () => void app.files.openRecent(f.path) }));
	return rows.length ? [...rows, { key: "clear", name: "Clear List", tip: "Empties this list. The files stay", run: () => void clear() }] : [{ key: "none", name: "No recent files", off: true, run() { } }];
}
/** Looks the files up anew; `changed` when the list is another one now. */
export async function recentFresh(changed) {
	const n = ++asked; let got; try { got = await api.recent(); } catch (x) { console.warn("recent files:", x.message); return; }
	if (n !== asked || JSON.stringify(got) === JSON.stringify(recent)) return; recent = got; changed?.();
}
async function clear() { await app.files.clearRecent(); await recentFresh(); }
app.files.onChange(() => void recentFresh()); void recentFresh();

// ---- Open Save…
const PAGE = 400; // rows drawn at a time; typing reaches the others
/** The dialog. */
export function openSaves() {
	if (document.querySelector('[data-dialog="saves"]')) return;
	const back = el("div", "modal"), box = el("div", "dialog hk-dialog open-saves"), find = el("input", "txt hk-search"), list = el("div", "hk-list"), hint = el("div", "hint"), buttons = el("div", "row buttons"), shut = el("button", "btn", "Close");
	box.dataset.dialog = "saves"; box.tabIndex = -1; box.append(el("h2", "", "Open Save")); find.type = "text"; find.spellcheck = false; find.placeholder = "Search names, folders, take, scene, 2D or backup"; find.dataset.saves = "search";
	find.setAttribute("role", "combobox"); find.setAttribute("aria-label", "Search the saves"); find.setAttribute("aria-expanded", "true"); find.setAttribute("aria-controls", "saves-list"); find.setAttribute("aria-autocomplete", "list");
	list.id = "saves-list"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Saves"); shut.dataset.saves = "close"; buttons.append(shut); box.append(find, list, hint, buttons); back.append(box);
	let groups = null, rows = [], at = -1, busy = false;
	const close = () => { back.remove(); };
	const mark = (i, seen = true) => { rows[at]?.row.setAttribute("aria-selected", "false"); at = i; const r = rows[at]; if (!r) { find.removeAttribute("aria-activedescendant"); return; } r.row.setAttribute("aria-selected", "true"); find.setAttribute("aria-activedescendant", r.row.id); if (seen) r.row.scrollIntoView({ block: "nearest" }); };
	async function open(x) {
		if (busy) return; busy = true; let bad; try { bad = await app.files.openGot([{ name: x.name, read: x.read, opened: x.opened }]); } finally { busy = false; }
		if (bad === null) return; // another file is just being opened or saved
		if (bad.length) { await app.showMessage(`Could not open ${x.name}`, bad[0][1]); if (back.isConnected) { find.focus(); void look(); } return; }
		close();
	}
	function draw() {
		const words = find.value.toLowerCase().split(/\s+/).filter(Boolean), out = []; rows = []; let hidden = 0, last = null;
		for (const x of groups ?? []) {
			if (!words.every((w) => x.text.includes(w))) continue; if (rows.length >= PAGE) { hidden++; continue; }
			if (x.group !== last) { last = x.group; const h = el("div", "hk-head", x.group); h.setAttribute("role", "presentation"); out.push(h); }
			const row = el("div", "save-row"), says = el("div", "save-says"), i = rows.length; row.id = `save-${i}`; row.setAttribute("role", "option"); row.setAttribute("aria-selected", "false"); row.dataset.save = x.kind; row.title = x.tip;
			says.append(el("div", "save-name", x.name), el("div", "save-place", x.place)); row.append(says, el("div", "save-time", when(x.time)));
			row.addEventListener("pointermove", () => { if (at !== i) mark(i, false); }); row.addEventListener("click", () => void open(x)); rows.push({ row, x }); out.push(row);
		}
		if (!rows.length) out.push(el("div", "save-none", groups === null ? "Looking for saves…" : groups.length ? "Nothing here has that in its name, folder or kind." : "There are no saves yet. New and Save As put them here."));
		list.replaceChildren(...out); list.scrollTop = 0; at = -1; if (rows.length) mark(0, false); more(hidden);
	}
	let left = { bad: 0 }, total = 0, unread = 0;
	const more = (hidden) => { hint.textContent = [hidden ? `${hidden} more: type to find them.` : "", total < 0 ? "There are more files in the save folder than can be shown." : total > 0 ? `${total} older ones are not shown. Open… finds them.` : "", unread ? `${unread === 1 ? "One folder or file" : `${unread} folders and files`} can't be read and ${unread === 1 ? "is" : "are"} missing here.` : "", "A backup is what Armature kept of unsaved work when it closed before you saved. It opens as a copy without a file, and the backup stays.",
		left.bad ? `${left.bad === 1 ? "One more backup" : `${left.bad} more backups`} can't be read right now and ${left.bad === 1 ? "is" : "are"} kept.` : ""].filter(Boolean).join(" "); };
	async function look() {
		let got, old; try { [got, old] = await Promise.all([api.list(), kept.left()]); } catch (e) { groups = []; draw(); list.replaceChildren(el("div", "save-none", `The save folder can't be read: ${e.message}`)); return; }
		if (!back.isConnected) return; left = old; total = got.more; unread = got.unread; const folder = got.folder.split(/[\\/]/).filter(Boolean).at(-1) ?? "";
		const item = (o, words) => ({ ...o, text: `${o.name} ${o.place} ${words}`.toLowerCase() });
		groups = [...old.items.map((b) => item({ group: "Automatic backups", kind: "backup", name: b.name, place: `Backup · ${KIND[b.kind]} · ${b.path ? place(b.path) : "never saved"}`, tip: b.path ?? "It was never saved", time: b.time,
			read: async () => { const c = await kept.take(b.n, true); lost = c.lost; spoken = c.alone || c.takes ? b.n : null; return { copy: true, text: c.text ?? c.bare, kind: c.text === null ? c.as : c.kind }; },
			opened: (tab) => { if (spoken !== null) void takes.bring(spoken, tab, { copy: true }).then(({ lost: gone, broken }) => { if (gone || broken) return app.showMessage("The recorded takes are damaged", gone ? "The disk lost at least one of them." : "The disk lost a part of them. They are silent there."); }).catch((e) => app.showMessage("The recorded takes are missing in this copy", e.message)); app.timeline.notice(lost ? "This is a copy of the backup. A model or picture in it could not be found. Save it to keep the rest." : "This is a copy of the backup and belongs to no file yet. Save it to keep it.", 10000); } }, "")),
		...got.items.map((s) => item({ group: "Saves", kind: s.kind, name: s.name, place: [s.take ? `Take ${s.take}` : KIND[s.kind], place([folder, s.folder].filter(Boolean).join("\\"))].join(" · "), tip: [got.folder, s.folder, s.name].filter(Boolean).join("\\"), time: s.time, read: () => api.read(got.turn, s.i) }, `${s.folder} ${KIND[s.kind]}`))];
		draw();
	}
	let lost = 0, spoken = null;
	find.addEventListener("input", draw); shut.addEventListener("click", close);
	box.addEventListener("keydown", (e) => {
		e.stopPropagation(); if (e.isComposing) return; const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
		if (e.key === "Escape") { e.preventDefault(); close(); }
		else if (step) { e.preventDefault(); if (rows.length) mark(Math.min(rows.length - 1, Math.max(0, at + step))); if (at === 0) list.scrollTop = 0; }
		else if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); if (rows[at]) void open(rows[at].x); }
	});
	document.body.append(back); draw(); find.focus(); void look();
}
