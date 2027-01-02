// File > Import from Roblox… (docs/roblox.md, "Import"): animations out of a file, out of a place that is open in Roblox Studio, or by id. The reading is done by main/roblox-import.cjs; here somebody picks from its list. Each
// picked one becomes a new tab without a file, so nothing that exists is written over. What didn't come along is said at the end.
import { app } from "./app.js";

const TITLE = "Import from Roblox", MOST = 20, LONGEST = 60, MANY = 10;
const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const say = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`, seconds = (v) => `${Number(v.toFixed(2))} s`;
const WAYS = {
	file: ["From a File", "A model file (.rbxm or .rbxmx) with one or more animations. To make one in Roblox Studio, right-click the animation in the Explorer and choose Save to File…"],
	place: ["From Open Studio", "Pick a place that is open in Roblox Studio to see its animations. Nothing in the place changes."],
	id: ["By ID or Link", "Your open Roblox Studio loads the animation, so keep Studio open and signed in. Armature never asks for your sign-in.\n\nWorks: your own, your groups', public ones and Roblox's own.\nDoesn't work: other people's that aren't public."]
};
/** Why this one can't come in, or "". An id alone says nothing yet: that one is looked at when it is read. */
const closed = (x) => x.why ?? (x.kind === "id" ? "" : !x.keys ? "It has no keys, so there is nothing to bring in." : x.rig === "R6" && x.length <= LONGEST ? "" : x.rig === "R15" ? "For an R15 character (15 body parts). Armature animates R6 characters, which have six." : x.rig !== "R6" ? "Not for an R6 character." : `Too long: an animation here can have ${LONGEST} s at most.`);
const about = (x) => [x.kind === "id" ? `ID ${x.id}` : `${seconds(x.length)}, ${say(x.keys, "key")}`, x.kind === "id" ? `used in ${x.where}` : x.where].filter(Boolean).join(" · ");
let last = "file";
/** While the window is open: what it does with files dropped on it. Null otherwise. */
export let takeDrop = null;

/** Opens it. given: the list of a file that was dropped on the window. Resolves when it is closed. */
export async function openImportRoblox(given = null) {
	if (document.querySelector("[data-dialog=\"import-roblox\"]")) return; const before = document.activeElement, opened = app.tabs.active();
	const back = make("div", "modal"), box = make("div", "dialog rbx-dialog"), seg = make("div", "seg rbx-ways"), hint = make("div", "hint rbx-about"), from = make("div", "rbx-from"), places = make("div", "rbx-list rbx-places"), head = make("div", "rbx-head"), count = make("h3"), all = make("button", "btn", "Choose All"), seek = make("input", "txt hk-search"), list = make("div", "rbx-list rbx-found"), says = make("div", "hint rbx-says"), right = make("div", "hint rbx-right", "Import only animations you made or have permission to use."), buttons = make("div", "row buttons"), go = make("button", "btn", "Import"), no = make("button", "btn", "Cancel");
	const file = make("button", "btn", "Choose File…"), again = make("button", "btn", "Look Again"), typed = make("input", "txt"), find = make("button", "btn", "Look Up"), name = make("span", "rbx-name");
	box.dataset["dialog"] = "import-roblox"; for (const [n, v] of [[go, "go"], [no, "cancel"], [file, "file"], [again, "again"], [typed, "id"], [find, "find"], [all, "all"], [seek, "seek"]]) n.dataset["import"] = v; seg.setAttribute("role", "group"); seg.setAttribute("aria-label", "Where from");
	places.setAttribute("role", "radiogroup"); places.setAttribute("aria-label", "Open places"); list.setAttribute("role", "group"); list.setAttribute("aria-label", "Animations"); says.setAttribute("role", "status"); typed.type = seek.type = "text"; typed.spellcheck = seek.spellcheck = false; typed.placeholder = "For example 507771019 or https://create.roblox.com/store/asset/…"; typed.setAttribute("aria-label", "ID or link of the animation"); seek.placeholder = "Search"; seek.setAttribute("aria-label", "Search these animations"); head.append(count, seek, all); buttons.append(go, no);
	const ways = Object.entries(WAYS).map(([key, [label]]) => { const b = make("button", "", label); b.type = "button"; b.dataset["way"] = key; b.addEventListener("click", () => { if (!busy && way !== key) show(key); }); seg.append(b); return b; });
	box.append(make("h2", "", TITLE), seg, hint, from, places, head, list, says, right, buttons);
	let way = given ? "file" : last, open = [], got = null, chosen = new Set(), busy = null, gone = false, end = null, shown = false; const kept = {}; // what each way showed when it was left
	const tell = (text) => { says.textContent = text; };
	const state = () => {
		for (const n of box.querySelectorAll("button, input")) if (n !== no) n.disabled = !!busy || n.dataset["never"] === "1"; go.disabled = !!busy || !chosen.size; go.textContent = chosen.size > 1 ? `Import ${chosen.size} Animations` : "Import"; no.textContent = busy ? "Stop" : "Cancel"; box.setAttribute("aria-busy", String(!!busy));
		const can = got ? got.items.filter((x) => !closed(x)).length : 0; count.textContent = got ? `${say(got.items.length, "Animation")}${can && got.items.length > 1 ? `, ${chosen.size} chosen` : ""}` : ""; all.hidden = can < 2; all.textContent = chosen.size >= Math.min(can, MOST) ? "Choose None" : "Choose All"; seek.hidden = !got || got.items.length <= MANY; head.hidden = list.hidden = !got?.items.length;
	};
	/** One errand of the main program; meanwhile only Stop works. Null when this window is gone or it went wrong; then the reason is said. */
	// what had the keyboard is switched off while it works: the window itself takes it, so that Escape still stops
	const errand = async (text, run, failed = (r) => tell(r.why)) => { const had = document.activeElement; busy = text; tell(text); state(); if (!box.contains(document.activeElement) || document.activeElement.disabled) box.focus({ preventScroll: true }); let r; try { r = await run(); } catch (e) { console.error(e); r = { why: e.message }; } busy = null; if (gone) return null; state(); if (document.activeElement === box && had !== box && box.contains(had)) had.focus({ preventScroll: true }); if (r?.why) { failed(r); return null; } tell(""); return r; };
	const draw = () => {
		const word = seek.value.trim().toLowerCase(); list.replaceChildren();
		got?.items.forEach((x, n) => {
			if (word && !seek.hidden && !`${x.name} ${x.where}`.toLowerCase().includes(word)) return; const row = make("label", "rbx-place"), tick = make("input"), text = make("span", "rbx-why"), why = closed(x), title = make("span", "rbx-name", x.name); title.title = x.name; tick.type = "checkbox"; tick.value = String(n); tick.checked = chosen.has(n); if (why) { tick.dataset["never"] = "1"; tick.disabled = true; row.classList.add("rbx-not"); }
			tick.addEventListener("change", () => { if (tick.checked) chosen.add(n); else chosen.delete(n); if (chosen.size > MOST) { chosen.delete(n); tick.checked = false; tell(`At most ${MOST} come in at a time.`); } state(); }); text.append(title, make("span", "hint", why || about(x))); row.append(tick, text); list.append(row);
		});
	};
	/** A new list; the only one that can come in is chosen already. */
	const take = (r, none) => { got = r; seek.value = ""; const can = r.items.map((x, n) => closed(x) ? -1 : n).filter((n) => n >= 0); chosen = new Set(can.length === 1 ? can : []); state(); draw(); tell(!r.items.length ? none : !can.length ? "None of these can come in." : r.more ? `${say(r.more, "more is", "more are")} in this place; the first ${r.items.length} are shown.` : ""); (chosen.size ? go : list.querySelector("input:enabled") ?? no).focus(); };
	const clear = () => { got = null; chosen = new Set(); list.replaceChildren(); tell(""); };
	// a file that can't be read takes the list before it along, and is named; `keep` is for what was no Roblox file at all
		const readFile = async (run, known = () => "") => { const r = await errand("Reading the file…", run, (r) => { const file = r.file ?? known(); if (!r.keep) { clear(); name.textContent = file; state(); } tell(file ? `${file}: ${r.why}` : r.why); }); if (r) { clear(); name.textContent = r.file; take(r, ""); } return r; };
		const pickFile = () => readFile(() => window.robloxImport.file());
		const drop = async (files) => {
			if (busy) { tell("Armature is still reading. Drop the file again when it is done."); return; } if (way !== "file") show("file"); let first = "", more = false;
			const r = await readFile(async () => { const got = await window.dropped.look(files), of = got.items.map((x, i) => ({ ...x, i })).filter((x) => x.kind === "roblox"), x = of[0] ?? got.items[0]; first = x.name; more = of.length > 1; return of.length ? window.dropped.roblox(got.n, x.i) : { why: /\.rbxmx?$/i.test(x.name) && x.why || "Only a Roblox model file (.rbxm or .rbxmx) can be dropped here.", keep: true }; }, () => first);
			if (r && more) tell(`Only ${first} was read: this window takes one file at a time.`);
		};
	const pickPlace = async (p) => { clear(); const r = await errand(`Looking through ${p.name}…`, () => window.robloxImport.place(p.key)); if (r) take(r, `No animation was found in ${p.name}. Animations that are only published are found under By ID or Link.`); };
	const look = async () => {
		clear(); open = []; places.replaceChildren(); places.hidden = true; const r = await errand("Looking for open places…", () => window.robloxImport.places()); if (!r || way !== "place") { if (!gone) again.focus(); return; } open = r.places; places.hidden = false;
		for (const p of open) { const row = make("label", "rbx-place"), dot = make("input", "hk-search"), text = make("span", "rbx-why"); dot.type = "radio"; dot.name = "import-place"; dot.value = p.key; if (p.playing) { dot.dataset["never"] = "1"; dot.disabled = true; row.classList.add("rbx-not"); } dot.addEventListener("change", () => void pickPlace(p)); text.append(make("span", "rbx-name", p.name), make("span", "hint", p.playing ? `${p.where}. It is being played in Studio: press Stop there, then Look Again.` : p.where)); row.append(dot, text); places.append(row); }
		if (open.length === 1 && !open[0].playing) { places.querySelector("input").checked = true; await pickPlace(open[0]); } else if (open.every((p) => p.playing)) tell("Every open place is being played. Stop that in Studio and look again."); else places.querySelector("input:enabled").focus();
	};
	const lookUp = async () => {
		const text = typed.value.trim(); if (!text) { tell("Type the number of an animation, or paste its link."); typed.focus(); return; } clear();
		const r = await errand("Asking Roblox Studio for this animation…", async () => { const l = await window.robloxImport.places(); if (l.why) return l; const p = l.places.find((x) => !x.playing); return p ? window.robloxImport.id(p.key, text) : { why: "Every open place is being played. Stop that in Studio and try again." }; }); if (r) take(r, ""); else if (!gone) typed.focus();
	};
	const show = (key) => {
		if (shown) kept[way] = { got, chosen, word: seek.value, says: says.textContent, name: name.textContent }; shown = true; way = last = key; const back = kept[key]; window.Look.choose(seg, ways.find((b) => b.dataset["way"] === key)); for (const b of ways) b.setAttribute("aria-pressed", String(b.dataset["way"] === key)); hint.textContent = WAYS[key][1]; got = back?.got ?? null; chosen = back?.chosen ?? new Set(); seek.value = back?.word ?? ""; tell(back?.says ?? ""); name.textContent = back?.name ?? ""; places.hidden = key !== "place" || !open.length;
		from.replaceChildren(...key === "file" ? [file, name] : key === "place" ? [again] : [typed, find]); state(); draw(); if (key === "place" && !open.length) void look(); else (key === "file" ? file : key === "place" ? again : typed).focus();
	};
	const bring = async () => {
		const picks = [...chosen].sort((a, b) => a - b), { items, turn } = got, out = []; let stopped = false; if (!picks.length || busy) return;
		for (const [i, n] of picks.entries()) {
			const r = await errand(`Bringing in ${items[n].name}${picks.length > 1 ? ` (${i + 1} of ${picks.length})` : ""}…`, async () => { const m = await window.robloxImport.make(turn, n); return m.why ? { no: m.why } : m; }); if (gone) return; if (!r) return; if (r.no === "Stopped.") { stopped = true; break; } out.push([items[n].name, r]);
		}
		const good = out.filter(([, r]) => r.doc), bad = out.filter(([, r]) => r.no); if (!good.length) { tell(stopped ? "Stopped. Nothing came in." : bad.map(([x, r]) => picks.length > 1 ? `${x}: ${r.no}` : r.no).join("\n")); return; }
		const wrong = await app.files.openGot(good.map(([, r], i) => ({ name: i, read: async () => ({ copy: true, text: r.doc }) }))); if (wrong === null) { tell("Armature is still opening or saving another file. Try again."); return; }
		// a refusal is told by its number: two animations can have the same name
		const lines = [...good.filter((_, i) => !wrong.some(([n]) => n === i)).map(([, r]) => [r.name, [`${r.loop ? "Loops. " : ""}${r.markers ? `${say(r.markers, "event")} came as ${r.markers === 1 ? "a marker" : "markers"}. ` : ""}${r.notes.join(" ")}`.trim(), r.notes.length]]), ...[...bad.map(([x, r]) => [x, r.no]), ...wrong.map(([n, why]) => [good[n][0], why])].map(([x, why]) => [x, [`Did not come in: ${why}`, 1]])];
		if (lines.some(([, [, n]]) => n)) end = `${lines.length > 1 ? `${say(good.length - wrong.length, "animation is", "animations are")} open now, each in a tab of its own and not saved yet.` : "The animation is open in a new tab and not saved yet."}\n\n${lines.filter(([, [t]]) => t).slice(0, 8).map(([x, [t]]) => `${x}\n${t}`).join("\n\n")}${lines.length > 8 ? `\n\nand ${lines.length - 8} more` : ""}`; close();
	};
	let close = () => { };
	await new Promise((resolve) => {
		const stop = () => void window.robloxImport.stop();
		close = () => { if (gone) return; gone = true; takeDrop = null; if (busy) stop(); void window.robloxImport.close(); back.remove(); resolve(); }; const leave = () => { if (busy) stop(); else close(); };
		go.addEventListener("click", () => void bring()); no.addEventListener("click", leave); file.addEventListener("click", () => void pickFile()); again.addEventListener("click", () => void look()); find.addEventListener("click", () => void lookUp()); seek.addEventListener("input", draw);
		all.addEventListener("click", () => { const can = got.items.map((x, n) => closed(x) ? -1 : n).filter((n) => n >= 0), none = chosen.size >= Math.min(can.length, MOST); chosen = new Set(none ? [] : can.slice(0, MOST)); state(); draw(); tell(!none && can.length > MOST ? `At most ${MOST} come in at a time: the first ${MOST} are chosen.` : ""); });
		box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") leave(); else if (e.key === "Enter" && e.target === typed) { e.preventDefault(); void lookUp(); } else if (e.key === "Enter" && e.target.matches("input") && e.target !== seek && !go.disabled) { e.preventDefault(); void bring(); } });
		takeDrop = drop; box.tabIndex = -1; back.append(box); document.body.append(back); show(way); if (given) { name.textContent = given.file; take(given, ""); }
	});
	if (end !== null) await app.showMessage(TITLE, end); else if (app.tabs.active() === opened && before?.isConnected) { window.Look?.behind(); before.focus(); }
}
