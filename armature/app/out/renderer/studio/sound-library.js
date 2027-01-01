// The library of the Sound view: the owner's own sound library (Foley), their folders of sounds, the sounds of the open file, and saved clips. The lists draw only the rows that are seen.
import { app } from "./app.js";
import { addBytes } from "./sound-audio.js";
import { RATE, soundOf } from "../../shared/sound.mjs";
import { button, choice, el, iconButton, nameField, select, setIcon } from "./sound-fx-panel.js";

/** What a row of the library is dragged as. The page can't read it before the drop; `hub.dragging` says what it is. */
export const DRAG = "application/x-armature-sound";
const ROW = 30, PAGE = 200, LENGTHS = [["0", "Any length"], [".5", "Up to 0.5 s"], ["1", "Up to 1 s"], ["3", "Up to 3 s"], ["10", "Up to 10 s"], ["60", "Up to 1 min"]];

// --- sums -----------------------------------------------------------------------------------------------------------------------------------------
/** Which rows of a long list are drawn: from `first` up to before `end`. */
export function listWindow(top, height, row, total, over = 4) {
	const first = Math.max(0, Math.min(total, Math.floor(top / row) - over)), end = Math.max(first, Math.min(total, Math.ceil((top + height) / row) + over)); return { first, end };
}
/** Where a list is scrolled to so that a row is seen. */
export const scrollFor = (top, height, row, i) => i * row < top ? i * row : (i + 1) * row > top + height ? Math.max(0, (i + 1) * row - height) : top;
export const lengthText = (s) => !Number.isFinite(s) ? "" : s < 1 ? `${Math.round(s * 1000)} ms` : s < 60 ? `${s < 10 ? s.toFixed(1) : Math.round(s)} s` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** A licence in a few letters; the whole words are in the tooltip. */
export function shortLicense(text) {
	const t = String(text ?? "").trim(); if (!t) return "";
	if (/cc0|public domain|creative commons (0|zero)/i.test(t)) return "CC0";
	const by = /\bcc[- ]?by(?:[- ](nc|sa|nd))*/i.exec(t); if (by) return by[0].toUpperCase().replaceAll(" ", "-");
	const named = /creative commons attribution(?: (non.?commercial))?/i.exec(t); if (named) return named[1] ? "CC-BY-NC" : "CC-BY";
	if (/royalty.?free/i.test(t)) return "Royalty free";
	return t.length > 14 ? `${t.slice(0, 13)}…` : t;
}
/** How often each sound is used: clips, and rows of patterns. */
export function usesOf(sound) {
	const uses = new Map(sound.files.map((f) => [f.id, 0])), count = (id) => { if (id !== null && uses.has(id)) uses.set(id, uses.get(id) + 1); };
	for (const c of sound.clips) count(c.file); for (const p of sound.patterns) for (const r of p.rows) count(r.file); return uses;
}
/** A Roblox asset id from what was typed: a number, a link with one in it, nothing (null), or false. */
export function robloxId(text) {
	const t = String(text).trim(); if (!t) return null; const m = /^(?:rbxassetid:\/\/|https?:\/\/(?:www\.|create\.)?roblox\.com\/(?:[\w-]+\/)*(?:asset\/\?id=)?)?(\d{1,16})(?:[/?#].*)?$/i.exec(t);
	const n = m ? Number(m[1]) : NaN; return Number.isSafeInteger(n) && n >= 1 ? n : false;
}

// --- saved clips -----------------------------------------------------------------------------------------------------------------------------------
const watching = new Set();
let saved = null;
export const presets = async () => (saved ??= await window.sounds.presets());
/** Gives the fingerprints of sounds the presets need that are nowhere to be found. */
export async function keepPresets(list) { const lost = await window.sounds.savePresets(list); saved = list; for (const fn of watching) fn(); return lost; }
/** The chosen clip with all it has: its sound, its settings and its effects. */
export async function savePreset(hub, id, name) {
	const made = hub.edits.toPreset(hub.doc(), id, name), held = hub.edits.hold(hub.doc(), [id], { alone: true }); if (!made || !held) return hub.notice("That clip could not be saved as a preset.");
	try { const lost = await keepPresets([...await presets(), { ...made, held }]); hub.notice(lost.length ? `Saved as the preset "${name}", but its sound file is missing: only its settings can be used.` : `Saved as the preset "${name}".`); } catch (e) { hub.notice(`The preset could not be saved: ${e.message}`); }
}

// --- folders of sounds -----------------------------------------------------------------------------------------------------------------------------
/** What the folders hold, and how far looking through them is. `said`: what there is to say about the folders that came last. `wanted`: the library shows its Folders tab next; `came`: with the sounds of all folders. */
const folders = { view: null, busy: null, said: "", wanted: false, came: false }, folderWatch = new Set(), tellFolders = () => { for (const fn of folderWatch) fn(); };
const soundsOf = (n) => `${n.toLocaleString("en-US")} ${n === 1 ? "sound" : "sounds"}`, quoted = (names) => `${names.slice(0, 3).map((n) => `"${n}"`).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
/** What was left out of a folder and why. Beside others it begins with the folder's name. */
const aboutFolder = ({ name, said = [] }, others) => said.length && others && !said[0].startsWith(`"${name}"`) ? `"${name}": ${said.join(" ")}` : said.join(" ");
const aboutThese = (view, ids) => view.folders.filter((f) => !ids || ids.includes(f.id)).map((f) => aboutFolder(f, view.folders.length > 1)).filter(Boolean).join(" ");
const droppedSays = (names) => names?.length ? `${quoted(names)} ${names.length === 1 ? "was deleted or moved, so it is" : "were deleted or moved, so they are"} no longer in the library.` : "";
let runs = 0, asking = 0;
/** Runs one call that may look through folders, with a progress line meanwhile. Gives what it gave, or null. */
async function lookThrough(hub, call) {
	runs++; folders.busy ??= { looked: 0, found: 0 }; tellFolders();
	asking ||= setInterval(async () => { const p = await window.sounds.folders.progress(); if (p && runs) { folders.busy = p; tellFolders(); } }, 150);
	try {
		const got = await call(); if (got?.refused) { hub.notice(got.refused); return null; }
		if (got?.sounds) { folders.view = got; folders.said = got.stopped ? got.said.join(" ") : aboutThese(got, got.added); folders.came ||= Boolean(got.added?.length); if (got.dropped) hub.notice(droppedSays(got.dropped), 12000); }
		return got;
	} catch (e) { hub.notice(`The folder could not be looked through: ${e.message}`); return null; } finally { if (!--runs) { clearInterval(asking); asking = 0; folders.busy = null; } tellFolders(); }
}
/** A folder that was deleted from the disk meanwhile leaves the library; nothing is looked through for that. */
async function checkFolders(hub) {
	if (!folders.view?.folders.length || folders.view.stopped || folders.busy) return;
	try { const got = await window.sounds.folders.list(false); if (!got.dropped) return; folders.view = got; folders.said = ""; hub.notice(droppedSays(got.dropped), 12000); tellFolders(); } catch (e) { hub.notice(`The folders could not be looked at: ${e.message}`); }
}
/** Folders that were added, said in one go: how many sounds they brought, and what was left out. */
async function adding(hub, call) {
	const got = await lookThrough(hub, call); if (got?.cancelled) { hub.notice(`Stopped. ${got.names.length ? `${quoted(got.names)} ${got.names.length === 1 ? "was" : "were"} not added, and the library` : "The library"} is as it was.`, 9000); return got; } if (!got?.added?.length) return got;
	const mine = got.folders.filter((f) => got.added.includes(f.id)), n = got.sounds.filter((s) => got.added.includes(s.folder)).length;
	hub.notice([droppedSays(got.dropped), `${quoted(mine.map((f) => f.name))}: ${soundsOf(n)} in the library of the Sound tab.`, mine.map((f) => aboutFolder(f, mine.length > 1)).filter(Boolean).join(" ")].filter(Boolean).join(" "), 12000); return got;
}
/** The Windows dialog for a folder; the library shows what comes. */
export function pickFolder(hub) { folders.wanted = true; hub.panel("library"); tellFolders(); void adding(hub, () => window.sounds.folders.pick()); }
/** Sounds are brought in as files or as a folder. */
export const importMenu = (anchor, hub, files) => window.Suite.menu(anchor, [{ text: "Sound Files…", title: "At the playhead", run: files }, { text: "Folder of Sounds…", title: "Its sounds go into the library, under Folders", run: () => pickFolder(hub) }], { label: "Import" });
/**
 * Of dropped files and folders, the folders go into the library; gives the files, which go on as before. `elsewhere`: they were not dropped on the sound part, so a folder that has no sounds is not added, and `elsewhere(list)` gets
 * [name, why] of each.
 */
export async function takeFolders(hub, dropped, elsewhere = null) {
	const files = [...dropped]; if (!files.length) return files;
	const is = await window.sounds.folders.which(files), dirs = files.filter((_, i) => is[i]);
	const toLibrary = () => { folders.wanted = true; hub.panel("library"); tellFolders(); };
	if (dirs.length) { if (!elsewhere) toLibrary(); if (!hub.active()) hub.notice(`Looking for sounds in ${quoted(dirs.map((f) => f.name))}…`, 30000); void adding(hub, () => window.sounds.folders.add(dirs, elsewhere !== null)).then((got) => { if (!elsewhere || !got?.added) return; if (got.added.length) toLibrary(); else hub.notice(null); if (got.without.length) elsewhere(got.without.map(({ name, said }) => [name, said.join(" ")])); }); }
	return files.filter((_, i) => !is[i]);
}
/** A sound of the library that has yet to be fetched (`from`: "foley" or "folder"), as a list like `pick` gives. */
export const fetchFar = (what) => (what.from === "folder" ? window.sounds.folders : window.sounds.foley).take(what.id);

// --- a list that draws only what is seen -----------------------------------------------------------------------------------------------------------
/** `draw(row, i)` fills a row; `count()` says how many there are. `keys`: more keys than the arrows, key -> fn(i). */
function longList(label, { count, draw, choose, activate, keys = {} }) {
	const box = el("div", "sp-list"), space = el("div", "sp-space"), rows = new Map(); box.tabIndex = 0; box.setAttribute("role", "listbox"); box.setAttribute("aria-label", label); box.append(space);
	let at = -1, frame = 0; const id = `sp-${label.replaceAll(" ", "-").toLowerCase()}`;
	function render(again = false) {
		const n = count(); space.style.height = `${n * ROW}px`; if (at >= n) at = n - 1;
		const { first, end } = listWindow(box.scrollTop, box.clientHeight, ROW, n);
		for (const [i, r] of rows) if (i < first || i >= end || again) { r.remove(); rows.delete(i); }
		for (let i = first; i < end; i++) {
			let r = rows.get(i); if (!r) { r = el("div", "sp-row"); r.style.top = `${i * ROW}px`; r.id = `${id}-${i}`; r.setAttribute("role", "option"); r.dataset.i = i; rows.set(i, r); space.append(r); draw(r, i); }
			r.classList.toggle("on", i === at); r.setAttribute("aria-selected", String(i === at));
		}
		if (at >= 0) box.setAttribute("aria-activedescendant", `${id}-${at}`); else box.removeAttribute("aria-activedescendant");
	}
	const go = (i) => { const n = count(); if (!n) return; at = Math.max(0, Math.min(n - 1, i)); box.scrollTop = scrollFor(box.scrollTop, box.clientHeight, ROW, at); render(); };
	box.addEventListener("scroll", () => { frame ||= requestAnimationFrame(() => { frame = 0; render(); }); }, { passive: true });
	new ResizeObserver(() => render()).observe(box);
	box.addEventListener("pointerdown", (e) => { const r = e.target.closest(".sp-row"); if (r) { at = Number(r.dataset.i); render(); choose(at, false); } });
	box.addEventListener("dblclick", (e) => { const r = e.target.closest(".sp-row"); if (r && !e.target.closest("button")) activate(Number(r.dataset.i)); });
	return {
		el: box, render, go, get at() { return at; }, set at(i) { at = i; render(); },
		key(e) {
			if (e.ctrlKey || e.altKey || e.metaKey) return false;
			const move = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: -1e9, End: 1e9 }[e.key];
			if (move !== undefined) { go(at < 0 && move < 0 ? 0 : at + move); choose(at, true); return true; }
			if (e.key === "Enter") { if (at >= 0) activate(at); return true; }
			if (keys[e.key] && at >= 0) { keys[e.key](at); return true; }
			return false;
		}
	};
}

/** The small picture of a sound that has been heard: the loudest of every column, from its outline (sound-hits.mjs). */
export function waveColumns(audio, n) {
	const out = new Float32Array(n), levels = audio.peaks?.levels; if (!levels?.length) return out;
	const l = Math.max(0, levels.findLastIndex((x) => x[0].lo.length >= 64 * n)), level = levels[l], count = level[0].lo.length; // level[channel]: the lowest and highest of every piece
	const wide = audio.peaks.frames / n / (audio.peaks.per * 2 ** l), first = (i) => Math.min(count - 1, Math.ceil(i * wide)); // a piece belongs to the column it starts in, or a loud part would look longer than it is
	for (let i = 0; i < n; i++) for (const { lo, hi } of level) for (let k = first(i), b = Math.max(k + 1, i === n - 1 ? count : first(i + 1)); k < b; k++) out[i] = Math.max(out[i], -lo[k], hi[k]);
	return out;
}
function paintWave(canvas, columns) {
	const k = window.devicePixelRatio || 1, w = 48, h = 16; canvas.width = w * k; canvas.height = h * k; const x = canvas.getContext("2d"); x.scale(k, k); x.fillStyle = getComputedStyle(canvas).color;
	columns.forEach((v, i) => { const y = Math.max(.5, Math.min(1, v) * h / 2); x.fillRect(i * w / columns.length, h / 2 - y, Math.max(1, w / columns.length - .5), y * 2); });
}

/** One sound of the library or of a folder: their numbers are counted apart. */
const keyOf = (s) => `${s.from} ${s.id}`;

export function createLibrary(host, hub) {
	const root = el("div", "sp-root sp-library"); root.dataset.panel = "library"; root.hidden = true; host.append(root);
	const foley = () => window.sounds.foley, edits = () => hub.edits;
	let shown = false, tab = "find";

	// ---- listening: one at a time; the same again stops it
	const heard = new Map(); let playing = null, timer = 0;
	const stop = () => { clearTimeout(timer); if (playing !== null) hub.endPreview(); playing = null; marks(); };
	const marks = () => { for (const b of root.querySelectorAll("[data-play]")) setIcon(b, b.dataset.play === playing ? "pause" : "play", b.dataset.play === playing ? "Stop" : "Play"); };
	async function play(key, load) {
		if (playing === key) return stop();
		stop(); playing = key; marks();
		try {
			const audio = await load(); if (playing !== key) return;
			if (!audio) { playing = null; marks(); return; }
			hub.preview(audio); timer = setTimeout(() => { if (playing === key) { playing = null; marks(); } }, audio.frames / RATE * 1000 + 100);
		} catch (e) { if (playing === key) playing = null; marks(); hub.notice(`That sound can't be played: ${e.message}`); }
	}

	/** A row dragged out. The timeline can't read the data before the drop, so it sees what is coming in `hub.dragging`. A row that scrolled away still gets its dragend. */
	function dragOut(row, what) {
		row.addEventListener("dragstart", (e) => { hub.dragging = what; if (what.from !== "file") void hear(what); e.dataTransfer.setData(DRAG, JSON.stringify({ from: what.from, id: what.id })); e.dataTransfer.effectAllowed = "copy"; });
		row.addEventListener("dragend", () => { hub.dragging = null; });
	}

	/** Its sound is fetched as the drag begins, so that the timeline can show its waveform and its hit; until then it shows its length. When that fails, the drop says why. */
	const hear = async (what) => { try { const audio = await audioOf(what); if (hub.dragging === what) { Object.assign(what, { audio, sha: heard.get(keyOf(what)).sha }); hub.emit("coming"); } } catch (e) { console.warn(`${what.name} can't be shown while it is dragged: ${e.message}`); } };

	// ---- the tabs
	const tabs = choice("Library", [["find", "Find", "The sounds of your library"], ["folders", "Folders", "The sounds of folders you added"], ["project", "In Project", "The sounds of this file"], ["presets", "Presets", "Saved clips"]], (v) => { tab = v; refresh(); });
	const panes = { find: el("div", "sp-pane"), folders: el("div", "sp-pane"), project: el("div", "sp-pane"), presets: el("div", "sp-pane") };
	for (const [k, p] of Object.entries(panes)) p.dataset.pane = k;
	root.append(tabs.el, ...Object.values(panes));
	const fromFile = () => { const b = button("btn sp-small", "Import…", "Bring sounds in: files at the playhead, or a folder into the library", () => importMenu(b, hub, () => void hub.pick({ at: hub.sample() }))); return b; };

	// ---- find
	let query = { text: "", longest: 0, tags: [] }, total = 0, asked = 0, pages = new Map(), state = null, wait = 0;
	const search = el("input", "txt sp-search"); search.type = "search"; search.placeholder = "Search your sounds"; search.spellcheck = false; search.maxLength = 200; search.setAttribute("aria-label", "Search your sounds");
	const length = select("Length", LENGTHS, (v) => { query.longest = Number(v); start(); }), chips = el("div", "sp-chips"), says = el("p", "sp-hint"), more = el("div", "sp-detail");
	const at = (i) => pages.get(Math.floor(i / PAGE))?.[i % PAGE];
	async function load(page) {
		if (pages.has(page)) return; pages.set(page, []); const mine = asked;
		try {
			const got = await foley().search({ text: query.text, tags: query.tags, ...query.longest ? { longest: query.longest } : {}, from: page * PAGE, most: PAGE }); if (mine !== asked) return;
			pages.set(page, got.sounds); total = got.total; says.textContent = total === 0 ? "Nothing found." : `${total.toLocaleString("en-US")} ${total === 1 ? "sound" : "sounds"}`; found.render(true); detail();
		} catch (e) { if (mine !== asked) return; total = 0; says.textContent = e.message; found.render(true); }
	}
	function start() { asked++; pages = new Map(); found.el.scrollTop = 0; found.at = -1; if (state?.found) void load(0); }
	const taken = new Map(), loud = [];
	/** The file of a library sound, as the file picker gives it. */
	const take = async (what) => { const got = await fetchFar(what); const f = got?.[0]; if (!f || f.refused) throw new Error(f?.refused ?? "it is not there any more"); return got; };
	/** The sound itself; the pictures of all that were heard are kept, the sounds only of the last ones. */
	const audioOf = async (s) => {
		const id = keyOf(s), had = heard.get(id); if (had?.audio) return had.audio;
		if (!taken.has(id)) taken.set(id, take(s).then(async ([f]) => ({ audio: await addBytes(f.id, f.bytes, f.ext), sha: f.id })).finally(() => taken.delete(id)));
		const { audio, sha } = await taken.get(id); heard.set(id, { audio, sha, columns: had?.columns ?? waveColumns(audio, 24) });
		loud.push(id); if (loud.length > 40) { const old = heard.get(loud.shift()); if (old) { old.audio = null; hub.letGo(old.sha); } } return audio;
	};
	const listen = (s, list = found) => play(keyOf(s), async () => { const a = await audioOf(s); list.render(true); return a; });
	const put = async (s) => { try { await hub.importFiles(await take(s), { at: hub.sample(), hit: true }); } catch (e) { hub.notice(`${s.name} could not be put in: ${e.message}`); } };
	const found = longList("Sounds of your library", {
		count: () => total,
		choose: (i, keyed) => { const s = at(i); if (s && keyed) void listen({ ...s, from: "foley" }); detail(); },
		activate: (i) => { const s = at(i); if (s) void put({ ...s, from: "foley" }); },
		draw(row, i) {
			const s = at(i); if (!s) { row.textContent = "…"; void load(Math.floor(i / PAGE)); return; }
			const mine = { ...s, from: "foley" }, key = keyOf(mine), b = iconButton(playing === key ? "pause" : "play", "Play", () => listen(mine), "sp-play"); b.dataset.play = key; b.dataset.icon = playing === key ? "pause" : "play"; b.tabIndex = -1;
			const wave = el("canvas", "sp-wave"), had = heard.get(key), lic = el("span", "sp-lic", shortLicense(s.license)); lic.title = s.license ?? "";
			row.append(b, el("span", "sp-title", s.name), wave, el("span", "sp-long", lengthText(s.seconds)), lic);
			if (had) paintWave(wave, had.columns);
			row.title = [s.name, s.author, s.license, (s.tags ?? []).join(", ")].filter(Boolean).join("\n"); row.draggable = true;
			row.addEventListener("click", (e) => { if (!e.target.closest("button")) void listen(mine); });
			dragOut(row, { from: "foley", id: s.id, name: s.name, seconds: s.seconds });
		}
	});
	/** Under the list: the chosen sound's tags (a click narrows the search) and where it is from. */
	function detail() {
		const s = found.at >= 0 ? at(found.at) : null; more.hidden = !s; if (!s) return;
		const tags = el("div", "sp-chips"); for (const t of (s.tags ?? []).slice(0, 12)) tags.append(button("sp-chip", t, `Show only sounds tagged ${t}`, () => { if (!query.tags.includes(t)) { query.tags = [...query.tags, t]; chipsNow(); start(); } }));
		const from = el("p", "sp-source", [s.author, s.license, s.credit, s.url].filter(Boolean).join(" · ")); from.title = from.textContent;
		more.replaceChildren(tags, from, button("btn sp-small", "Put at Playhead", "Put it on a track with its hit on the playhead (Enter)", () => put({ ...s, from: "foley" })));
	}
	function chipsNow() {
		chips.hidden = !query.tags.length;
		chips.replaceChildren(...query.tags.map((t) => { const c = button("sp-chip on", t, `Stop filtering by ${t}`, () => { query.tags = query.tags.filter((x) => x !== t); chipsNow(); start(); }); c.append(window.Suite.icon("x")); return c; }));
	}
	search.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(() => { query.text = search.value.trim(); start(); }, 150); });
	search.addEventListener("keydown", (e) => {
		if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); found.el.focus(); found.go(Math.max(0, found.at)); const s = at(found.at); if (s) void listen({ ...s, from: "foley" }); detail(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); search.blur(); }
	});
	const choose = button("btn sp-small", "Find Foley's List…", "Show where the list of your sound library is", async () => { try { if (await foley().choose()) { state = null; void lookFor(); } } catch (e) { hub.notice(e.message); } });
	const bar = el("div", "sp-head"); bar.append(length, fromFile(), choose); chips.hidden = more.hidden = choose.hidden = true;
	panes.find.append(search, bar, chips, says, found.el, more);
	async function lookFor() {
		try { state = await foley().state(); } catch (e) { state = { found: false, why: e.message }; }
		search.disabled = length.disabled = !state.found; found.el.hidden = !state.found;
		choose.hidden = state.found || !foley().choose;
		if (!state.found) { total = 0; says.textContent = state.why || "Your sound library was not found."; more.hidden = true; } else start();
	}

	// ---- the sounds of folders
	let shownSounds = [], only = 0, mine = -1;
	const ofName = el("input", "txt sp-search"); ofName.type = "search"; ofName.placeholder = "Search your folders"; ofName.spellcheck = false; ofName.maxLength = 200; ofName.setAttribute("aria-label", "Search your folders");
	const folderSays = el("p", "sp-hint"), leftOut = el("p", "sp-source"), folderChips = el("div", "sp-chips"), folderMore = el("div", "sp-detail");
	const progress = el("div", "sp-head sp-progress"), progressSays = el("span", "sp-hint"), cancel = button("btn sp-small", "Cancel", "Stop looking through the folders", () => window.sounds.folders.cancel()); progress.append(progressSays, cancel);
	const addFolder = button("btn sp-small", "Add Folder…", "Add the sounds of a folder, subfolders too. The files stay where they are", () => void adding(hub, () => window.sounds.folders.pick()));
	const rescan = button("btn sp-small", "Rescan", "Look through the folders again", async () => { const got = await lookThrough(hub, () => window.sounds.folders.list(true)); if (got?.cancelled) hub.notice("Stopped. The list still shows what was found before.", 9000); });
	const remove = button("btn sp-small", "Remove from Library", "Take this folder out of the library. Its files stay where they are", async () => {
		const id = chosenFolder()?.id; if (!id) return;
		try { folders.view = await window.sounds.folders.remove(id); folders.said = ""; only = 0; stop(); tellFolders(); } catch (e) { hub.notice(e.message); }
	});
	/** The folder whose chip is pressed, or the only one there is. */
	const chosenFolder = () => { const all = folders.view?.folders ?? []; return all.find((f) => f.id === only) ?? (all.length === 1 ? all[0] : null); };
	const farOf = (s) => ({ ...s, from: "folder" });
	const inFolders = longList("Sounds of your folders", {
		count: () => shownSounds.length,
		choose: (i, keyed) => { mine = shownSounds[i]?.id ?? -1; if (shownSounds[i] && keyed) void listen(farOf(shownSounds[i]), inFolders); folderDetail(); },
		activate: (i) => { if (shownSounds[i]) void put(farOf(shownSounds[i])); },
		draw(row, i) {
			const s = farOf(shownSounds[i]), key = keyOf(s), b = iconButton(playing === key ? "pause" : "play", "Play", () => listen(s, inFolders), "sp-play"); b.dataset.play = key; b.dataset.icon = playing === key ? "pause" : "play"; b.tabIndex = -1;
			const wave = el("canvas", "sp-wave"), had = heard.get(key), under = el("span", "sp-under", (folders.view.folders.length > 1 && !only ? [folders.view.folders.find((f) => f.id === s.folder)?.name, s.sub] : [s.sub]).filter(Boolean).join("\\"));
			row.append(b, el("span", "sp-title", s.name), under, wave, el("span", "sp-long", lengthText(had?.audio ? had.audio.frames / RATE : NaN)));
			if (had) paintWave(wave, had.columns);
			row.title = [s.name, under.textContent].filter(Boolean).join("\n"); row.draggable = true;
			row.addEventListener("click", (e) => { if (!e.target.closest("button")) void listen(s, inFolders); });
			dragOut(row, { from: "folder", id: s.id, name: s.name });
		}
	});
	function folderDetail() {
		const s = shownSounds[inFolders.at]; folderMore.hidden = !s; if (!s) return;
		const f = folders.view.folders.find((x) => x.id === s.folder), where = el("p", "sp-source", [f?.path, s.sub].filter(Boolean).join(" · ")); where.title = where.textContent;
		folderMore.replaceChildren(where, button("btn sp-small", "Put at Playhead", "Put it on a track with its hit on the playhead (Enter)", () => put(farOf(s))));
	}
	function foldersNow() {
		const view = folders.view, all = view?.folders ?? [], words = ofName.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
		if (folders.came || !all.some((f) => f.id === only)) only = 0; folders.came = false;
		shownSounds = (view?.sounds ?? []).filter((s) => { if (only && s.folder !== only) return false; const t = `${s.name} ${s.sub}`.toLowerCase(); return words.every((w) => t.includes(w)); });
		progress.hidden = !folders.busy; if (folders.busy) progressSays.textContent = `Looking through the folders… ${soundsOf(folders.busy.found)} found`;
		addFolder.disabled = rescan.disabled = Boolean(folders.busy); rescan.hidden = !all.length; remove.hidden = !chosenFolder();
		folderChips.hidden = !all.length; folderChips.replaceChildren(...all.map((f) => { const c = button(`sp-chip${f.id === only ? " on" : ""}${f.gone ? " sp-lost" : ""}`, f.name, f.gone ? `${f.path}\nIt is not there at the moment` : f.path, () => { only = only === f.id ? 0 : f.id; inFolders.el.scrollTop = 0; foldersNow(); }); return c; }));
		ofName.hidden = inFolders.el.hidden = !view?.sounds.length;
		folderSays.textContent = !view ? "" : !all.length ? "No folders yet. Drop one here, or add it." : soundsOf(shownSounds.length);
		const f = chosenFolder(), about = f?.said?.length ? aboutFolder(f, false) : only ? "" : folders.said; leftOut.textContent = leftOut.title = about; leftOut.hidden = !about;
		inFolders.at = shownSounds.findIndex((s) => s.id === mine); inFolders.render(true); folderDetail();
	}
	ofName.addEventListener("input", () => { inFolders.el.scrollTop = 0; foldersNow(); });
	ofName.addEventListener("keydown", (e) => {
		if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); inFolders.el.focus(); inFolders.go(Math.max(0, inFolders.at)); const s = shownSounds[inFolders.at]; if (s) { mine = s.id; void listen(farOf(s), inFolders); } folderDetail(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ofName.blur(); }
	});
	const folderHead = el("div", "sp-head"); folderHead.append(addFolder, rescan, remove);
	progress.hidden = folderMore.hidden = leftOut.hidden = remove.hidden = rescan.hidden = true;
	panes.folders.append(folderHead, progress, ofName, folderChips, folderSays, leftOut, inFolders.el, folderMore);
	folderWatch.add(() => { if (!shown) return; if (folders.wanted) refresh(); else if (tab === "folders") foldersNow(); });
	window.addEventListener("focus", () => { if (shown && tab === "folders") void checkFolders(hub); }); // back from Explorer

	// ---- the sounds of this file
	let files = [], uses = new Map(), chosen = null, shape = "";
	const inSays = el("p", "sp-hint"), inMore = el("div", "sp-detail"), foot = el("div", "sp-head");
	const chosenFile = () => hub.sound().files.find((f) => f.id === chosen) ?? null;
	const listenFile = (f) => play(`file ${f.id}`, () => {
		const a = hub.audioFor(f); if (a.state === "ready") return a; hub.notice(a.state === "loading" ? `${f.name} is still being read.` : `${f.name}: ${a.why ?? "the sound file is missing"}`); return null;
	});
	const putFile = (f) => hub.edit((d) => edits().addClip(d, { file: f.id, track: null, at: hub.sample(), atHit: true }), "add sound");
	const project = longList("Sounds in this project", {
		count: () => files.length,
		choose: (i, keyed) => { const f = files[i]; if (!f) return; chosen = f.id; if (keyed) void listenFile(f); inDetail(); },
		activate: (i) => { if (files[i]) putFile(files[i]); },
		keys: { F2: () => inMore.querySelector(".sp-name")?.focus() },
		draw(row, i) {
			const f = files[i], key = `file ${f.id}`, a = hub.audioFor(f), b = iconButton(playing === key ? "pause" : "play", "Play", () => listenFile(f), "sp-play"); b.dataset.play = key; b.dataset.icon = playing === key ? "pause" : "play"; b.tabIndex = -1;
			const id = el("span", `sp-rbx ${f.roblox ? "has" : ""}`, f.roblox ? "Roblox id" : "no id"); id.title = f.roblox ? `On Roblox as ${f.roblox}` : "It has no Roblox id yet";
			const n = uses.get(f.id) ?? 0, count = el("span", "sp-uses", `×${n}`); count.title = n === 1 ? "Used once" : `Used ${n} times`;
			row.append(b, el("span", "sp-title", f.name), count, id, el("span", "sp-long", lengthText(f.frames / RATE)));
			if (a.state === "missing" || a.state === "wrong") { row.classList.add("sp-gone"); row.title = a.why ?? "The sound file is missing"; } else row.title = f.name;
			row.draggable = true;
			row.addEventListener("click", (e) => { if (!e.target.closest("button")) void listenFile(f); });
			dragOut(row, { from: "file", id: f.id, name: f.name, seconds: f.frames / RATE });
		}
	});
	const inName = nameField("Name of the sound", (v) => hub.edit((d) => edits().setFile(d, chosen, { name: v }), "rename sound"));
	const inRoblox = el("input", "txt sp-roblox"); inRoblox.type = "text"; inRoblox.inputMode = "numeric"; inRoblox.spellcheck = false; inRoblox.placeholder = "Roblox id"; inRoblox.title = "The sound's asset id on Roblox, once you have uploaded it"; inRoblox.setAttribute("aria-label", "Roblox id");
	inRoblox.addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); if (e.key === "Escape") inRoblox.value = String(chosenFile()?.roblox ?? ""); inRoblox.blur(); });
	inRoblox.addEventListener("change", () => {
		const f = chosenFile(); if (!f) return; const v = robloxId(inRoblox.value);
		if (v === false) { hub.notice("A Roblox id is a number, as in rbxassetid://123456."); inRoblox.value = String(f.roblox ?? ""); return; }
		hub.edit((d) => edits().setFile(d, f.id, { roblox: v }), "Roblox id");
	});
	const find = button("btn sp-small", "Find…", "Show where this sound is now", () => { const f = chosenFile(); if (f) void hub.find(f); });
	const keep = button("btn sp-small", "Keep a Copy", "Keep a copy of the sound beside your file, when it is saved", () => { const f = chosenFile(); if (f) hub.edit((d) => ({ doc: edits().relink(d, f.id, null) }), "keep a copy of the sound"); });
	const link = button("btn sp-small", "Link Only", "Don't keep a copy: use the file where it lies", async () => {
		const f = chosenFile(); if (!f) return;
		try {
			const got = await window.sounds.find(app.tabs.active().path ?? null, { id: f.sha, ext: f.ext, name: f.name, path: null }); if (!got) return;
			if (got.refused) return hub.notice(got.refused); if (!got.path) return hub.notice("That file's place could not be read, so it stays a copy.");
			hub.edit((d) => ({ doc: edits().relink(d, f.id, got.path) }), "link the sound");
		} catch (e) { hub.notice(e.message); }
	});
	const putIt = button("btn sp-small", "Put at Playhead", "Put it on a track with its hit on the playhead (Enter)", () => { const f = chosenFile(); if (f) putFile(f); });
	const where = el("p", "sp-source"), acts = el("div", "sp-acts"); acts.append(putIt, find, keep, link); const fields = el("div", "sp-two"); fields.append(inName.el, inRoblox); inMore.append(fields, acts, where);
	const unused = button("btn sp-small", "Remove Unused", "Take out the sounds that no clip or pattern uses (those baked for Roblox stay)", () => {
		const r = hub.edit((d) => edits().removeUnusedFiles(d), "remove unused sounds"); const n = r.files?.length ?? 0; hub.notice(n ? `${n} unused ${n === 1 ? "sound" : "sounds"} removed.` : "Every sound is in use.");
	});
	const roblox = button("btn sp-small", "To Roblox Studio…", "Brings the sounds of this animation into Roblox Studio, as a file or straight into a place that is open there", () => hub.toRoblox());
	foot.append(fromFile(), unused, roblox);
	panes.project.append(inSays, project.el, inMore, foot);
	function inDetail() {
		const f = chosenFile(); inMore.hidden = !f; if (!f) return;
		const a = hub.audioFor(f), gone = a.state === "missing" || a.state === "wrong", s = f.source;
		inName.set(f.name); if (document.activeElement !== inRoblox) inRoblox.value = String(f.roblox ?? "");
		find.hidden = !gone; keep.hidden = f.path === null; link.hidden = f.path !== null;
		where.textContent = [gone ? a.why ?? "The sound file is missing." : "", f.path === null ? "A copy is kept beside your file." : `Linked: ${f.path}`, s ? [s.title, s.author, s.license, s.credit, s.url].filter(Boolean).join(" · ") : "No source or licence is known."].filter(Boolean).join("\n"); where.title = where.textContent;
	}
	function projectNow(force = false) {
		const sound = hub.sound(); files = sound.files; uses = usesOf(sound);
		const now = JSON.stringify(files.map((f) => [f.id, f.name, f.roblox, f.path, f.frames, uses.get(f.id)]));
		if (!force && now === shape) return; shape = now;
		if (chosen && !chosenFile()) chosen = null;
		inSays.textContent = files.length ? `${files.length} ${files.length === 1 ? "sound" : "sounds"}` : "No sounds in this file yet.";
		project.at = files.findIndex((f) => f.id === chosen); project.render(true); inDetail();
	}

	// ---- saved clips
	let saves = [], pick = -1;
	const preSays = el("p", "sp-hint"), preMore = el("div", "sp-detail");
	const placeSave = (p) => { if (!p.held) return applySave(p); hub.edit((d) => edits().paste(d, p.held, { at: hub.sample(), atHit: true }), "add preset"); };
	const applySave = (p) => {
		if (!hub.selection.size) return hub.notice("Choose a clip in the timeline first.");
		const { held, ...preset } = p; hub.edit((d) => edits().fromPreset(d, [...hub.selection], preset, { still: true }), "apply preset");
	};
	const changeSaves = async (list) => { try { await keepPresets(list); } catch (e) { hub.notice(`The presets could not be saved: ${e.message}`); } };
	const saveList = longList("Presets", {
		count: () => saves.length,
		choose: (i) => { pick = i; preDetail(); },
		activate: (i) => { if (saves[i]) placeSave(saves[i]); },
		keys: { F2: () => preMore.querySelector(".sp-name")?.focus() },
		draw(row, i) { const p = saves[i]; row.append(el("span", "sp-title", String(p.name ?? "Preset"))); row.title = `${p.name ?? "Preset"}. Double-click: a new clip at the playhead`; }
	});
	const preName = nameField("Name of the preset", (v) => changeSaves(saves.map((p, i) => i === pick ? { ...p, name: v } : p)));
	const applyB = button("btn sp-small", "Apply to Chosen", "", () => saves[pick] && applySave(saves[pick])), preActs = el("div", "sp-acts");
	/** What pressing it changes, which depends on what the preset was saved with. */
	const applyTip = ({ fields: f = {} }) => {
		const time = [(f.speed ?? 1) !== 1 || (f.pitch ?? 0) !== 0 || f.lines?.pitch?.length ? "speed and pitch" : "", f.reverse === true ? "Reverse" : ""].filter(Boolean).join(" and ");
		return `Gives the chosen clips this preset's volume, pan, fades, variation, lines and effects${time ? `, and its ${time}: that is saved in it, and changes how they lie. Their sounds stay` : ". Their sounds, place, length, trim, speed and direction stay"}`;
	};
	preActs.append(
		button("btn sp-small", "Put at Playhead", "A new clip as this one was saved, its hit on the playhead (Enter)", () => saves[pick] && placeSave(saves[pick])),
		applyB,
		button("btn sp-small", "Delete", "Throw this preset away", () => { const i = pick; pick = -1; void changeSaves(saves.filter((_, k) => k !== i)); }));
	preMore.append(preName.el, preActs); panes.presets.append(preSays, saveList.el, preMore);
	function preDetail() { const p = saves[pick]; preMore.hidden = !p; if (p) { preName.set(String(p.name ?? "Preset")); applyB.title = applyTip(p); } }
	async function presetsNow() {
		try { saves = await presets(); } catch (e) { saves = []; preSays.textContent = e.message; return; }
		preSays.textContent = saves.length ? "Choose clips in the timeline, and a preset here, then Apply to Chosen." : "No presets yet. Choose a clip and press Save as Preset."; if (pick >= saves.length) pick = -1; saveList.at = pick; saveList.render(true); preDetail();
	}
	watching.add(() => { if (shown && tab === "presets") void presetsNow(); });

	function refresh() {
		if (!shown) return;
		if (folders.wanted) { folders.wanted = false; tab = "folders"; }
		tabs.set(tab); for (const [k, p] of Object.entries(panes)) p.hidden = k !== tab;
		if (tab === "find") { if (state === null) void lookFor(); else found.render(); } else if (tab === "project") projectNow(true); else if (tab === "presets") void presetsNow(); else { if (!folders.view && !folders.busy) void lookThrough(hub, () => window.sounds.folders.list(false)); else void checkFolders(hub); foldersNow(); }
	}
	hub.on("doc", () => { if (shown && tab === "project") projectNow(); });
	hub.on("tab", () => { chosen = null; shape = ""; stop(); });
	hub.on("audio", () => { if (shown && tab === "project") projectNow(true); });

	const list = () => tab === "find" ? found : tab === "folders" ? inFolders : tab === "project" ? project : saveList;
	/** What the Draw tool and Put paint with: the sound chosen here, while this panel is open. */
	function picked() {
		if (!shown) return null;
		if (tab === "project") { const f = chosenFile(); return f ? { from: "file", id: f.id, name: f.name } : null; }
		if (tab === "folders") { const x = shownSounds[inFolders.at]; return x ? { from: "folder", id: x.id, name: x.name } : null; }
		const s = tab === "find" && found.at >= 0 ? at(found.at) : null; return s ? { from: "foley", id: s.id, name: s.name } : null;
	}
	function key(e) {
		if (!root.contains(e.target) || e.target.closest("input,select")) return false;
		if (e.target === list().el) return list().key(e);
		return false;
	}
	root.addEventListener("keydown", (e) => {
		if (key(e)) { e.preventDefault(); e.stopPropagation(); } else if ((e.key === "Enter" || e.key === " ") && e.target.closest("button")) e.stopPropagation(); // the button's own, not Play
	});
	return {
		show(on) { if (on === shown) return; shown = on; root.hidden = !on; if (on) refresh(); else stop(); },
		/** Whether a click on a clip in the timeline leaves it open: a preset is given to the clips that are chosen. */
		get stays() { return tab === "presets"; },
		refresh, key, chosen: picked
	};
}
