// Files dropped on the window: animations, scenes and 2D projects open in tabs, models, pictures, series and sounds are imported into what is shown, presets of effects (.r6fx) go to My Presets, Roblox model files open Import from Roblox. Main looks at them
// and reads them (main/dropped.cjs), then they go the way of File > Open… and File > Import…. What can't come in is said in one window, one sentence each.
import { app } from "./app.js";
import { importModel } from "./import.js";
import { addPictures } from "./flat-edit.js";
import { importSeries } from "./flat-series.js";
import { session } from "./session.js";
import { came } from "./effects-list.js";
import { openImportRoblox, takeDrop } from "./import-roblox.js";
import { takeFolders } from "./sound-library.js";

const TITLE = "Drop Files", NO_STAGE = "Pictures go into a 2D project. Open one or make one with File > New 2D Project…, then drop them on it.";
const isScene3d = (tab) => app.isScene(tab.store.doc) && !app.isFlat(tab.store.doc), isOpen = (tab) => app.tabs.list().includes(tab);
let busy = false;
/** Nothing comes in while a window, a list or Settings is open, or before the start is over. */
const free = () => !busy && session.started() && !document.querySelector(".modal, .veil") && !document.body.classList.contains("settings");

const ONLY_SOUNDS = "Of a folder Armature takes only the sounds: open it and drop its other files themselves.";
/** One sentence for each thing that can't come in. */
const refuse = (bad) => app.showMessage(TITLE, bad.slice(0, 8).map(([name, why]) => `${name}\n${why}`).join("\n\n") + (bad.length > 8 ? `\n\nand ${bad.length - 8} more` : ""));
/** Folders go into the library, wherever they are dropped, and only the files come in here. `sound`: dropped on the sound part, where a folder is added also when it has no sounds yet. */
async function bring(dropped, place, sound) {
	const files = await takeFolders(window.__animator.studio.sound, dropped, sound ? null : (without) => void refuse(without.map(([name, why]) => [name, `${why} ${ONLY_SOUNDS}`]))); if (!files.length) return;
	const tab = app.tabs.active(), got = await window.dropped.look(files), of = (kind) => got.items.map((x, i) => ({ ...x, i })).filter((x) => x.kind === kind), bad = got.items.filter((x) => x.why).map((x) => [x.name, x.why]);
	let into = tab;
	for (const x of of("model")) {
		if (!isOpen(into)) break; const old = into;
		const id = await importModel(async () => { const g = await window.dropped.model(got.n, x.i); if (g?.refused) { bad.push([x.name, g.refused]); return null; } return g; }, into);
		if (id !== null && !isScene3d(old)) into = app.tabs.active(); // it made a scene for itself: the next ones join it
	}
	const made = []; for (const x of of("preset")) { const r = await window.dropped.preset(got.n, x.i); if (r.file) made.push(r); else bad.push([x.name, r.why]); }
	await came(made);
	const pictures = of("picture");
	if (pictures.length && !app.isFlat(tab.store.doc)) bad.push([pictures.length === 1 ? pictures[0].name : `${pictures.length} pictures`, NO_STAGE]);
	else if (pictures.length && isOpen(tab)) try {
		const how = got.series ? await app.showMessage("Import Pictures", `These ${pictures.length} pictures are numbered. Are they the frames of one drawing?`, ["Frames of One Drawing", "Separate Pictures", "Cancel"]) : "Separate Pictures";
		if (how === "Frames of One Drawing" && app.tabs.active() === tab) await importSeries(await window.dropped.series(got.n));
		else if (how === "Separate Pictures") { const all = await window.dropped.pictures(got.n), good = all.filter((g) => !g.refused); for (const g of all) if (g.refused) bad.push([g.name, g.refused]); if (good.length) await addPictures(good, tab); }
	} catch (e) { bad.push([pictures.length === 1 ? pictures[0].name : `${pictures.length} pictures`, e.message]); }
	const sounds = of("sound");
	if (sounds.length && isOpen(tab)) try {
		const all = await window.dropped.sounds(got.n), good = all.filter((g) => !g.refused); for (const g of all) if (g.refused) bad.push([g.name, g.refused]);
		if (good.length && app.tabs.active() !== tab) bad.push([sounds.length === 1 ? sounds[0].name : `${sounds.length} sounds`, "Another file was opened meanwhile. Drop them again."]); else if (good.length) await window.__animator.studio.sound.importFiles(good, place ?? {});
	} catch (e) { bad.push([sounds.length === 1 ? sounds[0].name : `${sounds.length} sounds`, e.message]); }
	const docs = of("doc"); if (docs.length) bad.push(...await app.files.openGot(docs.map((x) => ({ name: x.name, read: () => window.dropped.doc(got.n, x.i) }))) ?? [[docs.length === 1 ? docs[0].name : `${docs.length} files`, "Armature is still opening or saving another file. Drop it again."]]);
	// Roblox files last: a file dropped into their window replaces the list of files that wait
	for (const x of of("roblox")) { const r = await window.dropped.roblox(got.n, x.i); if (r.why) bad.push([x.name, r.why]); else await openImportRoblox(r); }
	if (bad.length) await refuse(bad);
}
/** The window's own dragover and drop, after it has stopped the browser's answer to them. True when the files come in. */
export function dropFiles(type, e) {
	const files = e.dataTransfer; if (!files?.types.includes("Files")) return false;
	// Import from Roblox takes files itself, as long as no other window lies over it
	if (takeDrop && !document.querySelector(".veil") && document.querySelectorAll(".modal").length === 1) { if (type === "drop" && files.files.length) takeDrop([...files.files]).catch((x) => app.showMessage(TITLE, x.message)); return true; }
	if (!free()) return false;
	if (type === "drop" && files.files.length) { busy = true; const { lane } = window.__animator.studio, place = lane.landing(e), sound = Boolean(place) || e.target instanceof Element && e.target.closest(".sound-view, .tl") !== null; bring([...files.files], place, sound).catch((x) => app.showMessage(TITLE, x.message)).finally(() => { busy = false; lane.done(); }); }
	return true;
}

/** The sounds of a drop that a view takes for itself, by the same way: a list as `sounds.pick()` gives it, with a sentence for each file that is no sound or can't be read. */
export async function takeSounds(data) {
	const dropped = [...data?.files ?? []]; if (!dropped.length) return []; // the files have to be asked for before the first wait: after the event they are gone
	const files = await takeFolders(window.__animator.studio.sound, dropped); if (!files.length) return [];
	const got = await window.dropped.look(files), bad = got.items.filter((x) => x.why || x.kind !== "sound").map((x) => ({ name: x.name, refused: x.why ?? "Only sounds can be dropped here.", other: x.kind !== "sound" }));
	return [...got.items.some((x) => x.kind === "sound") ? await window.dropped.sounds(got.n) : [], ...bad];
}
