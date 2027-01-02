// The owner's folders of sounds in the library of the Sound view (docs/150-sounds-dragged.md): gone through as in Explorer, each sound with its small waveform. What is in them comes from main/sound-folders.cjs, names first; what is found out
// later comes after it, while the list is used.
import { RATE } from "../../shared/sound.mjs";
import { button, el, iconButton, moreOn } from "./sound-fx-panel.js";

const COLUMNS = 96, KEPT = 3000, AT_ONCE = 2, LOW = 4 * 1048576, ROW = 21, HIT = 26, WIDE = 304; // columns of a waveform (main/sound-folder-waves.cjs); waveforms kept in the page; asked for side by side; a file above this is read at a lower rate for its picture; how high a row is, and one found by searching, which has its folder under its name; from this width of the pane on (a panel of 320) the length of a sound and a wider waveform have room
const soundsOf = (n) => `${n.toLocaleString("en-US")} ${n === 1 ? "sound" : "sounds"}`, quoted = (names) => `${names.slice(0, 3).map((n) => `"${n}"`).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- sums -----------------------------------------------------------------------------------------------------------------------------------------
const placeOf = (folder, sub) => `${folder}|${sub.toLowerCase()}`, above = (sub) => sub.includes("\\") ? sub.slice(0, sub.lastIndexOf("\\")) : "";
/** The folders of a view as they lie in each other: place -> { folder, sub, name, gone, dirs, sounds, all: sounds with those below, online }. A folder without a sound in or below it is not there, but for those that were added. */
export function treeOf(view) {
	const at = new Map(), top = view.folders.map((f) => { const d = { key: placeOf(f.id, ""), folder: f.id, sub: "", name: f.name, gone: f.gone, dirs: [], sounds: [], all: 0, online: 0 }; at.set(d.key, d); return d; });
	const open = (folder, sub) => {
		const key = placeOf(folder, sub), had = at.get(key); if (had) return had; if (!sub) return null; const up = open(folder, above(sub)); if (!up) return null;
		const d = { key, folder, sub, name: sub.slice(sub.lastIndexOf("\\") + 1), gone: false, dirs: [], sounds: [], all: 0, online: 0 }; at.set(key, d); up.dirs.push(d); return d;
	};
	for (const s of view.sounds) { const own = open(s.folder, s.sub); if (!own) continue; own.sounds.push(s); for (let d = own; d; d = d.sub ? at.get(placeOf(d.folder, above(d.sub))) : null) { d.all++; if (s.online) d.online++; } }
	const order = new Intl.Collator("en", { numeric: true }).compare; for (const d of at.values()) d.dirs.sort((a, b) => order(a.name, b.name)); return { top, at };
}
/** The loudest of each column, 0 to 255, of a sound the page read. Of a long one not every sample is looked at. */
export function loudest(channels, n) {
	const out = new Uint8Array(n), frames = channels[0].length, step = Math.max(1, Math.floor(frames * channels.length / 2e6));
	for (let i = 0; i < n; i++) { let v = 0; const from = Math.floor(i * frames / n), end = Math.max(from + 1, Math.floor((i + 1) * frames / n)); for (const c of channels) for (let k = from; k < end && k < frames; k += step) { const x = Math.abs(c[k]); if (x > v) v = x; } out[i] = Math.round(Math.min(1, v) * 255); }
	return out;
}

// --- what the folders hold ------------------------------------------------------------------------------------------------------------------------
/** `view`: as main gives it. `busy`: how far looking is, while it is waited for, `since` then. `about`: the folders that came last. `wanted`: the library shows its Folders tab next; `came`: these were added just now, and are shown. */
const folders = { view: null, busy: null, since: 0, about: null, wanted: false, came: null, fresh: 0 }, folderWatch = new Set(), tellFolders = () => { for (const fn of folderWatch) fn(); };
/** What was left out of a folder and why. Beside others it begins with the folder's name. */
const aboutFolder = ({ name, said = [] }, others) => said.length && others && !said[0].startsWith(`"${name}"`) ? `"${name}": ${said.join(" ")}` : said.join(" ");
const droppedSays = (names) => names?.length ? `${quoted(names)} ${names.length === 1 ? "was deleted or moved, so it is" : "were deleted or moved, so they are"} no longer in the library.` : "";
let runs = 0, asking = false;
/** A list from main is the one that is shown from now on. */
const shows = (hub, got) => { folders.view = got; folders.fresh++; if (got.dropped) hub.notice(droppedSays(got.dropped), 12000); tellFolders(); };
/** As long as main looks or finds things out, what it knows by now is fetched and shown. */
async function follow(hub) {
	if (asking) return; asking = true;
	try {
		for (let over = false; !over;) {
			await sleep(runs ? 120 : 400); const p = await window.sounds.folders.progress(); if (runs) { if (p?.busy) folders.busy = p; tellFolders(); }
			over = !p && !runs; if (over ? folders.view?.more : p && folders.view?.rev !== p.rev) { const got = await window.sounds.folders.view(); if (!folders.view || got.rev !== folders.view.rev || got.more !== folders.view.more) shows(hub, got); over = over && !got.more; }
		}
	} catch (e) { hub.notice(`The folders could not be looked at: ${e.message}`); } finally { asking = false; }
}
/** Runs one call that may look through folders, with a progress line meanwhile. Gives what it gave, or null. */
async function lookThrough(hub, call) {
	if (!runs++) { folders.busy = { looked: 0, found: 0 }; folders.since = performance.now(); } tellFolders(); void follow(hub);
	try {
		const got = await call(); if (got?.refused) { hub.notice(got.refused); return null; }
		if (got?.sounds) { if (got.added?.length) folders.about = folders.came = got.added; shows(hub, got); } else if (got?.cancelled) shows(hub, await window.sounds.folders.view());
		return got;
	} catch (e) { hub.notice(`The folder could not be looked through: ${e.message}`); return null; } finally { if (!--runs) folders.busy = null; tellFolders(); void follow(hub); }
}
/** A folder that was deleted from the disk meanwhile leaves the library; nothing is looked through for that. */
async function checkFolders(hub) {
	if (!folders.view?.folders.length || folders.view.stopped || folders.busy) return;
	try { const got = await window.sounds.folders.list(false); if (!got.dropped) return; folders.about = null; shows(hub, got); } catch (e) { hub.notice(`The folders could not be looked at: ${e.message}`); }
}
/** Folders that were added, said in one go: how many sounds they brought, and what was left out. */
async function adding(hub, call) {
	const got = await lookThrough(hub, call); if (got?.cancelled) { hub.notice(`Stopped. ${got.names.length ? `${quoted(got.names)} ${got.names.length === 1 ? "was" : "were"} not added, and the library` : "The library"} is as it was.`, 9000); return got; } if (!got?.added?.length) return got;
	for (let i = 0; i < 8 && folders.view.more; i++) await sleep(100); // of a small folder it is known by then which files are no sounds
	const mine = folders.view.folders.filter((f) => got.added.includes(f.id)), n = folders.view.sounds.filter((s) => got.added.includes(s.folder)).length;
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
/** One sound of the folders, fetched. Of one that was only online, or is none after all, the list knows more then. */
export async function takeFromFolder(id) {
	const s = folders.view?.sounds.find((x) => x.id === id), got = await window.sounds.folders.take(id);
	if (s?.online || got[0].refused) setTimeout(async () => { try { const view = await window.sounds.folders.view(); if (view.rev !== folders.view?.rev) { folders.view = view; folders.fresh++; tellFolders(); } } catch (e) { console.warn(`The folders could not be looked at again: ${e.message}`); } }, 300);
	return got;
}

// --- the small waveforms --------------------------------------------------------------------------------------------------------------------------
/** The bytes of a sound that only the page can read, as a waveform. A long one is read at a low rate, which is enough for its picture. */
async function waveOf(bytes) {
	const got = await new OfflineAudioContext(1, 1, bytes.length > LOW ? 8000 : 24000).decodeAudioData(bytes.slice().buffer); return { columns: loudest(Array.from({ length: Math.min(2, got.numberOfChannels) }, (_, i) => got.getChannelData(i)), COLUMNS), seconds: got.duration };
}
/** The waveforms of the rows that are seen, one after the other, in the background. `came(id)`: that one is there. */
function wavesFor(came) {
	const known = new Map(), later = new Set(), going = new Set(); let wanted = [];
	const keep = (id, w) => { known.delete(id); known.set(id, w); if (known.size > KEPT) known.delete(known.keys().next().value); if (w) came(id); };
	async function one(id) {
		going.add(id);
		try {
			const got = await window.sounds.folders.wave(id); if (!got) return keep(id, null); if (got.wait) { later.add(id); return; } if (got.columns) return keep(id, got); let made = null;
			try { made = await waveOf(got.bytes); } catch (e) { console.warn(`No waveform: ${e.message}`); } // playing it says what is wrong with it
			keep(id, made); await window.sounds.folders.keepWave(id, made?.columns ?? null, made?.seconds ?? 0);
		} catch (e) { keep(id, null); console.warn(`A waveform could not be drawn: ${e.message}`); } finally { going.delete(id); next(); }
	}
	const next = () => { while (going.size < AT_ONCE) { const id = wanted.find((x) => !known.has(x) && !later.has(x) && !going.has(x)); if (id === undefined) return; void one(id); } };
	return {
		get: (id) => known.get(id) ?? null,
		/** These are seen now; those of rows that were scrolled by are not asked for any more. */
		want(ids) { wanted = ids; next(); },
		/** The list changed: what couldn't be had is asked for again. `all`: the files may be others. */
		again(all) { later.clear(); if (all) known.clear(); else for (const [id, w] of known) if (!w) known.delete(id); },
		keep(id, w) { keep(id, w); window.sounds.folders.keepWave(id, w.columns, w.seconds).catch((e) => console.warn(`A waveform could not be kept: ${e.message}`)); }
	};
}

// --- the page -------------------------------------------------------------------------------------------------------------------------------------
/** The Folders tab in `pane`. `tools`: what it shares with the library's other lists (sound-library.js). */
export function createFolders(pane, hub, tools) {
	/** Where one is: a place of the tree, "" for the list of all folders, null before the first list. `rows`: what is shown, each { dir } or { sound }; `mine`: the chosen one. */
	let tree = { top: [], at: new Map() }, here = null, rows = [], mine = "", entered = 0, shape = "", fresh = -1, wide = 48, ink = "", seenNow = [0, 0];
	const nameOf = (r) => r.dir ? `d${r.dir.key}` : `s${r.sound.id}`, soundAt = (i) => rows[i]?.sound ?? null, topOf = (id) => tree.at.get(placeOf(id, "")), long = (s) => s.sub ? `${topOf(s.folder)?.name}\\${s.sub}` : topOf(s.folder)?.name ?? "";
	const search = el("input", "txt sp-search"); search.type = "search"; search.placeholder = "Search all folders"; search.spellcheck = false; search.maxLength = 200; search.setAttribute("aria-label", "Search your folders");
	const says = el("p", "sp-hint sp-count"), leftOut = el("p", "sp-source"), path = el("div", "sp-path"), where = el("div", "sp-where"), more = el("div", "sp-acts"), progress = el("div", "sp-head sp-progress"), progressSays = el("span", "sp-hint"), head = el("div", "sp-find"); path.setAttribute("role", "navigation"); path.setAttribute("aria-label", "Where you are");
	progress.append(progressSays, button("btn sp-small", "Cancel", "Stop looking through the folders", () => window.sounds.folders.cancel()));
	const pick = () => void adding(hub, () => window.sounds.folders.pick()), addTip = "the sounds of a folder, subfolders too. The files stay where they are", addFirst = button("btn sp-small", "Add Folder…", `Add ${addTip}`, pick), addFolder = iconButton("plus", `Add Folder…: ${addTip}`, pick);
	const rescan = async () => { const got = await lookThrough(hub, () => window.sounds.folders.list(true)); if (got?.cancelled) hub.notice("Stopped. The list still shows what was found before.", 9000); else if (got) { waves.again(true); now(true); } };
	const remove = async (id) => {
		try { const got = await window.sounds.folders.remove(id); folders.about = null; tools.stop(); shows(hub, got); void follow(hub); } catch (e) { hub.notice(e.message); }
	};
	/** `f`: the added folder it is about; null for none. */
	const openMenu = (at, f) => {
		window.Suite.menu(at, [{ text: "Refresh", title: "Look through the folders again", disabled: Boolean(folders.busy), run: rescan }, { text: "Remove from Library", title: f ? `Take "${f.name}" out of the library. Its files stay where they are` : "Only a folder that you added yourself can be taken out", disabled: !f, run: () => remove(f.folder) }], { label: "More" });
	}, others = iconButton("more", "More: Refresh, Remove from Library", () => openMenu(others, chosenFolder()));
	/** The added folder that is open, or chosen in the list of all. */
	const chosenFolder = () => { const d = here ? tree.at.get(here) : rows.find((r) => nameOf(r) === mine)?.dir ?? (tree.top.length === 1 ? tree.top[0] : null); return d && !d.sub ? d : null; };

	const waves = wavesFor((id) => { const c = list.el.querySelector(`canvas[data-id="${id}"]`); if (c) paint(c, id); });
	function paint(canvas, id) { const w = waves.get(id); if (!w) return; tools.drawWave(canvas, Array.from(w.columns, (v) => v / 255), wide, 16, ink); canvas.nextSibling.textContent = tools.lengthText(w.seconds); const s = soundOf(id); if (s) canvas.parentNode.title = tipOf(s); }
	/** All of it, for where the row cuts something off: the name, where it lies, how long it is. */
	const tipOf = (s) => [s.name, [folders.view.folders.find((f) => f.id === s.folder)?.path, s.sub].filter(Boolean).join("\\"), waves.get(s.id) && tools.lengthText(waves.get(s.id).seconds)].filter(Boolean).join("\n");
	const colours = () => { ink = getComputedStyle(pane).getPropertyValue("--mute").trim(); }; window.Look.onTheme(() => { colours(); list.render(true); }, false);

	/** Into a folder, or up to the one above ("": all folders). `from`: the row that is chosen then. */
	function go(key, from = "") {
		here = key; mine = from; entered = performance.now(); search.value = ""; now(true); list.el.scrollTop = 0; const i = rows.findIndex((r) => nameOf(r) === from); if (i >= 0) list.go(i); else list.render(); if (pane.contains(document.activeElement) || document.activeElement === document.body) list.el.focus({ preventScroll: true });
	}
	const upOf = (d) => d.sub ? placeOf(d.folder, above(d.sub)) : "", up = () => { const d = tree.at.get(here); if (d) go(upOf(d), `d${d.key}`); };
	const searching = () => search.value.trim() !== "";
	const list = tools.longList("Sounds of your folders", {
		count: () => rows.length, tall: () => searching() ? HIT : ROW,
		choose: (i, keyed) => { mine = rows[i] ? nameOf(rows[i]) : ""; const s = soundAt(i); if (s && keyed && !s.online) void tools.listen(s); detail(); }, // going past it with the arrow keys doesn't download one
		activate: (i, twice) => { const r = rows[i]; if (!r || twice && (r.dir || performance.now() - entered < 600)) return; /* a double click on a folder opens it once, and means nothing to what lies under the mouse then */ if (r.dir) go(r.dir.key); else void tools.put(r.sound); },
		keys: { ArrowRight: (i) => { const r = rows[i]; if (r.dir) go(r.dir.key); else void tools.listen(r.sound); } },
		seen(first, end) { seenNow = [first, end]; waves.want(rows.slice(first, end).flatMap((r) => r.sound ? [r.sound.id] : [])); },
		draw(row, i) {
			const { dir, sound: s } = rows[i];
			if (dir) {
				row.classList.add("sp-dir"); if (dir.gone) row.classList.add("sp-gone"); const mark = el("span", "sp-folder"); mark.append(window.Suite.icon("folder")); row.append(mark, el("span", "sp-title", dir.name), el("span", "sp-uses", dir.gone ? "not there" : soundsOf(dir.all))); row.title = dir.sub ? dir.name : `${folders.view.folders.find((f) => f.id === dir.folder)?.path ?? dir.name}${dir.gone ? "\nIt is not there at the moment" : ""}`;
				row.addEventListener("click", (e) => { if (e.detail < 2) go(dir.key); }); return;
			}
			const canvas = el("canvas", "sp-wave"), names = el("span", "sp-names"), tags = [s.twin && ["copy", `The same sound is in ${whereIs(s.twin)}`], s.online && ["online", "Only online. Playing or using it downloads it"]].filter(Boolean).map(([t, tip]) => { const e = el("span", "sp-tag", t); e.title = tip; return e; }); names.append(el("span", "sp-title", s.name)); if (searching()) { const under = el("span", "sp-under"), text = el("bdi", "", long(s)); text.dir = "ltr"; under.append(text); names.append(under); } canvas.dataset.id = s.id; canvas.style.width = `${wide}px`;
			row.append(tools.play(`folder ${s.id}`, () => tools.listen(s)), names, ...tags, canvas, el("span", "sp-long")); paint(canvas, s.id); row.title = tipOf(s); row.draggable = true;
			row.addEventListener("click", (e) => { if (!e.target.closest("button") && !(e.detail > 1 && performance.now() - entered < 600)) void tools.listen(s); }); tools.dragOut(row, s);
		}
	});
	const soundOf = (id) => folders.view.sounds.find((s) => s.id === id), whereIs = (id) => { const s = soundOf(id); return s ? `${long(s)}, as "${s.name}"` : "another folder"; };
	/** The name wins: in a narrow panel the waveform gets narrower first, down to 48, then the length goes. */
	new ResizeObserver(() => { const room = pane.clientWidth; if (!room) return; const w = Math.round(Math.max(48, Math.min(200, room * .22 - Math.max(0, WIDE - room)))); pane.classList.toggle("sp-nolength", room < WIDE && w === 48); if (w !== wide) { wide = w; list.render(true); } }).observe(pane);

	function detail() {
		const s = soundAt(list.at); more.hidden = !s; if (!s) return; const acts = [button("btn sp-small", "Put at Playhead", "Put it on a track with its hit on the playhead (Enter)", () => tools.put(s))]; if (searching()) acts.push(button("btn sp-small", "Show in Folder", "Open the folder it lies in", () => go(placeOf(s.folder, s.sub), `s${s.id}`))); more.replaceChildren(...acts);
	}
	/** The way from all folders to this one; where it is long, the middle of it is a menu. */
	function pathNow() {
		const way = []; for (let d = tree.at.get(here); d; d = d.sub ? tree.at.get(upOf(d)) : null) way.unshift(d); const crumb = (text, tip, run, last) => { const b = button("sp-crumb", text, tip, run); if (last) b.setAttribute("aria-current", "page"); return b; };
		const to = (d, last) => crumb(d.name, d.name, () => go(d.key), last), root = crumb("Folders", "All your folders", () => go(""), !way.length), parts = [root]; root.classList.add("sp-between"); if (way.length > 3) { const hid = way.slice(0, -2), b = crumb("…", "The folders between", () => window.Suite.menu(b, hid.map((d) => ({ text: d.name, run: () => go(d.key) })), { label: "The folders between" })); b.classList.add("sp-between"); parts.push(b, ...way.slice(-2).map((d, i) => to(d, i === 1))); } else parts.push(...way.map((d, i) => to(d, i === way.length - 1)));
		const back = iconButton("back", "Up one folder (Backspace)", up, "sp-up"); back.disabled = !way.length; path.replaceChildren(back, ...parts.flatMap((p, i) => i ? [el("span", "sp-step-in", "›"), p] : [p]));
	}
	/** Everything as it is now. `again`: the rows are drawn anew though they are the same. */
	function now(again = false) {
		const view = folders.view; if (!ink) colours(); if (fresh !== folders.fresh) { fresh = folders.fresh; tree = treeOf(view ?? { folders: [], sounds: [] }); waves.again(false); }
		if (folders.came) { here = folders.came.length === 1 ? placeOf(folders.came[0], "") : ""; search.value = ""; list.el.scrollTop = 0; folders.came = null; } else if (here === null && view) here = tree.top.length === 1 ? tree.top[0].key : "";
		while (here && !tree.at.has(here)) { const [id, sub] = [here.slice(0, here.indexOf("|")), here.slice(here.indexOf("|") + 1)]; here = sub ? placeOf(id, above(sub)) : ""; } // it was deleted or taken out: the one above
		const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean), at = here ? tree.at.get(here) : null, had = words.length ? null : at ?? { dirs: tree.top, sounds: [] };
		rows = had ? [...had.dirs.map((dir) => ({ dir })), ...had.sounds.map((sound) => ({ sound }))] : (view?.sounds ?? []).filter((s) => { const t = `${s.name} ${long(s)}`.toLowerCase(); return words.every((w) => t.includes(w)); }).map((sound) => ({ sound }));
		progress.hidden = !folders.busy || performance.now() - folders.since < 300; if (folders.busy) progressSays.textContent = `Looking through the folders… ${soundsOf(folders.busy.found)} found`;
		addFolder.disabled = addFirst.disabled = Boolean(folders.busy); others.hidden = path.hidden = !tree.top.length; if (words.length) path.hidden = true; search.hidden = !view?.sounds.length; addFirst.hidden = !search.hidden; addFolder.hidden = search.hidden; list.el.hidden = !rows.length;
		const sum = words.length ? null : at ? [at] : tree.top, add = (k) => sum.reduce((n, d) => n + d[k], 0); says.textContent = !view ? "" : !tree.top.length ? "No folders yet. Drop one here, or add it." : !sum ? `${soundsOf(rows.length)} found in all folders` : soundsOf(add("all")); says.title = sum && add("online") ? `${add("online").toLocaleString("en-US")} of them only online` : "";
		const aboutAll = view?.stopped ? view.said.join(" ") : folders.about && view ? view.folders.filter((f) => folders.about.includes(f.id)).map((f) => aboutFolder(f, view.folders.length > 1)).filter(Boolean).join(" ") : "";
		const about = words.length || !view ? "" : at ? at.sub ? "" : aboutFolder(view.folders.find((f) => f.id === at.folder) ?? {}, false) : aboutAll; leftOut.textContent = leftOut.title = about; leftOut.hidden = !about;
		if (!path.hidden) { const p = JSON.stringify([here, tree.top.map((d) => d.name)]); if (p !== path.dataset.shown) { path.dataset.shown = p; pathNow(); } }
		const s = `${here} ${words.join(" ")} ${rows.map((r) => r.dir ? `${r.dir.key}:${r.dir.all}${r.dir.gone ? "!" : ""}` : `${r.sound.id}${r.sound.twin ? "c" : ""}${r.sound.online ? "o" : ""}`).join()}`, other = again || s !== shape; shape = s;
		list.at = rows.findIndex((r) => nameOf(r) === mine); list.render(other); detail();
	}
	search.addEventListener("input", () => { list.el.scrollTop = 0; now(); });
	search.addEventListener("keydown", (e) => {
		if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (!rows.length) return; list.el.focus(); list.go(Math.max(0, list.at)); const r = rows[list.at]; mine = nameOf(r); if (r.sound && !r.sound.online) void tools.listen(r.sound); detail(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (searching()) { search.value = ""; now(); } else search.blur(); }
	});
	for (const row of [head, where]) moreOn(row, (at) => { if (!others.hidden) openMenu(at, chosenFolder()); });
	moreOn(list.el, (at, e) => { const row = e.target.closest(".sp-dir"), dir = row && rows[Number(row.dataset.i)]?.dir; if (dir) openMenu(at, dir.sub ? null : dir); });
	head.append(search, addFirst, addFolder, others); where.append(path, says); progress.hidden = more.hidden = leftOut.hidden = others.hidden = addFolder.hidden = path.hidden = search.hidden = list.el.hidden = true; pane.append(progress, head, where, leftOut, list.el, more);
	folderWatch.add(() => { if (folders.wanted) tools.refresh(); else if (tools.shown()) now(); });
	window.addEventListener("focus", () => { if (tools.shown()) void checkFolders(hub); }); // back from Explorer
	return {
		list, chosen: () => soundAt(list.at), seconds: (id) => waves.get(id)?.seconds,
		/** Whether the tab is to be shown because folders came; once. */
		wanted: () => { const was = folders.wanted; folders.wanted = false; return was; },
		open() { if (!folders.view && !folders.busy) void lookThrough(hub, () => window.sounds.folders.list(false)); else void checkFolders(hub); now(); },
		key(e) { if (e.ctrlKey || e.altKey || e.metaKey || e.key !== "Backspace" && e.key !== "ArrowLeft") return false; if (searching()) return false; up(); return true; },
		/** It was read whole to be heard: its waveform and its length are known, also of one that was only online. */
		heard(id, audio) { waves.keep(id, { columns: Uint8Array.from(tools.waveColumns(audio, COLUMNS), (v) => Math.round(Math.min(1, v) * 255)), seconds: audio.frames / RATE }); }
	};
}
