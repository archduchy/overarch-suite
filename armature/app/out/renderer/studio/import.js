// File > Import 3D Model…: main opens the dialog and hands over the bytes, the page reads and checks them, and the model becomes a layer. A .fbx or .blend
// goes through Blender first (main/blender.cjs) while a window here says so. An animation in the file becomes keys of its rows (shared/moves.mjs).
import { app } from "./app.js";
import { Refused, leftOut, splitGlb } from "../../shared/glb.mjs";
import { boneRow, fitScale, withModelLayer } from "../../shared/kinds.mjs";
import { keysOf, readMoves, usable } from "../../shared/moves.mjs";
import { takeIn } from "./models.js";
import { modelFault } from "./saves.js";

const TITLE = "Import 3D Model", FOLD_OVER = 24, NONE = "none";
const say = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`, seconds = (s) => `${Number(s.toFixed(s < 10 ? 2 : 1))} s`;
const make = (tag, cls = "", text = "") => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

/** The scene with the model on top, and with the keys of its animation when it brings one, as one new doc. A scene that is too short grows; `fresh`: the scene is only this model's, so it gets the animation's length. */
export function withModel(doc, name, asset, model, moved = null, fresh = false) {
	const scale = fitScale(model), made = withModelLayer(doc, { name, asset, bones: model.bones, scale }, app.nextNumber); let next = made.doc, grew = false;
	if (moved) {
		const layer = next.layers[0], tracks = { ...next.tracks }, statics = { ...next.statics };
		for (const r of moved.rows) { const id = `${boneRow(layer, r.bone)}.${r.prop}.${r.axis}`; if (r.keys) tracks[id] = r.keys; else statics[id] = r.value; }
		next = { ...next, tracks, statics };
		if (!moved.still && (fresh || moved.length > next.comp.length + 1e-6)) { next = app.setComp(next, { ...next.comp, name: next.meta.name, length: moved.length }); grew = !fresh; }
	}
	return { doc: next, row: made.id, scale, grew };
}

/** A model that does not come in after all is forgotten, unless a scene may have it already. */
const leave = async (got) => { if (got.fresh) await window.assets.drop(got.id); };

/** Which of a model's animations: its number, NONE for only the model, or null when the owner thought better of it. */
function chooseMove(name, list) {
	const back = make("div", "modal"), box = make("div", "dialog"); box.dataset["dialog"] = "animations"; box.append(make("h2", "", `Import ${name}`));
	const row = make("label", "row"), pick = make("select", "view-select"), hint = make("div", "hint", "One animation comes in at a time, as keys you can change."), buttons = make("div", "row buttons"), go = make("button", "btn", "Import"), no = make("button", "btn", "Cancel");
	list.forEach((u, i) => { const o = make("option", "", `${u.move.name} (${seconds(u.move.length)})`); o.value = String(i); pick.append(o); });
	const none = make("option", "", "None, only the model"); none.value = NONE; pick.append(none);
	pick.dataset["animation"] = "pick"; go.dataset["animation"] = "go"; no.dataset["animation"] = "cancel";
	row.append(make("span", "lbl", "Animation"), pick); buttons.append(go, no); box.append(row, hint, buttons);
	return new Promise((resolve) => {
		const done = (v) => { back.remove(); resolve(v); }, start = () => done(pick.value === NONE ? NONE : Number(pick.value));
		go.addEventListener("click", start); no.addEventListener("click", () => done(null));
		box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && e.target !== no && e.target !== pick) { e.preventDefault(); start(); } else if (e.key === "Escape") done(null); });
		back.append(box); document.body.append(back); pick.focus();
	});
}

/** Put a picked model into the scene shown, or into a new scene when an animation or a 2D project is shown. Gives the layer's id, or null when it was refused or left. */
export async function addModel(got, tab = app.tabs.active()) {
	let e;
	try { if (got.refused) throw new Refused(got.refused); e = await takeIn(got.id, got.bytes); } catch (x) {
		if (got.id) await window.assets.drop(got.id);
		const fault = modelFault(x instanceof Refused ? x.message : `This model file is damaged: ${x.message}.`);
		await app.showMessage(TITLE, `${got.name}\n\n${fault.says}`, ["Close"], 0, fault.tip);
		return null;
	}
	const { model } = e, notes = [...got.notes ?? [], ...leftOut(splitGlb(got.bytes).json)]; let file = null, chosen = null;
	if (model.animations > 0) try {
		file = splitGlb(got.bytes); const all = readMoves(file), list = usable(file.json, all, model.bones);
		if (list.length > 1) { const at = await chooseMove(got.name, list); if (at === null) { await leave(got); return null; } chosen = at === NONE ? null : list[at]; } else chosen = list[0] ?? null;
		if (!list.length) notes.push("the animation in it moves nothing that has a row, so it was left out");
		else if (chosen?.others) notes.push("a part of its animation was left out");
		if (chosen?.sizes) notes.push("changes of size in its animation were left out");
	} catch (x) { if (!(x instanceof Refused)) throw x; chosen = null; notes.push("the animation in it is damaged, so it was left out"); }
	const where = () => { const open = app.tabs.list().includes(tab) && app.isScene(tab.store.doc) && !app.isFlat(tab.store.doc); return { open, doc: open ? tab.store.doc : app.newScene(`${got.name} Scene`) }; };
	let moved = null, at = where();
	while (chosen) {
		const { fps } = at.doc.comp;
		try { moved = await keysOf(file.json, model, chosen.move, fps, app.anglesNear); } catch (x) { if (!(x instanceof Refused)) throw x; moved = null; notes.push("its animation is too long to come in"); }
		at = where(); if (at.doc.comp.fps === fps) break; // the scene got another frame rate meanwhile: once more
	}
	const made = withModel(at.doc, got.name, got.id, model, moved, !at.open);
	const back = app.parseScene(app.serializeScene(made.doc));
	if (!back.ok) { await leave(got); await app.showMessage(TITLE, `${got.name}\n\nThis model can't be added: ${back.error}`); return null; }
	if (at.open) tab.store.apply(() => made.doc, "import model"); else app.tabs.open(made.doc, null, { dirty: true });
	const seen = !at.open || app.tabs.active() === tab; // the owner may have gone to another tab meanwhile
	if (seen) app.store.setSelection({ keys: [], layer: made.row, props: [] });
	if (seen && model.bones.length > 0 && model.bones.length <= FOLD_OVER) document.querySelector(`[data-twirl="${made.row}"]`)?.click();
	const extra = [
		moved && !moved.still ? `its animation is ${seconds(moved.length)} long${made.grew ? ", and so is the scene now" : ""}` : "",
		made.scale !== 1 ? `it was very ${made.scale < 1 ? "large" : "small"}, so its Scale is ${made.scale}` : "",
		...notes
	].filter(Boolean).join("; ");
	app.timeline.notice(`Imported ${got.name}: ${model.bones.length ? say(model.bones.length, "bone") : "no bones"}, ${say(model.triangles, "triangle")}${extra ? ` (${extra})` : ""}`, 9000);
	return made.row;
}

const STEPS = { start: [8, "Starting Blender…"], open: [30, "Blender is reading the file…"], write: [65, "Blender is turning it into a model…"], read: [95, "Bringing it in…"] };
/** A picked .fbx or .blend: Blender turns it into a model while this window shows how far it is and offers to stop. Null when it was stopped. */
async function throughBlender({ name, convert }) {
	const back = make("div", "modal"), box = make("div", "dialog"); box.dataset["dialog"] = "converting"; box.append(make("h2", "", `Importing ${name}`));
	const bar = make("div", "meter"), fill = make("i"), text = make("div", "hint export-says"), buttons = make("div", "row buttons"), end = make("button", "btn", "Stop"), began = performance.now();
	bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", "Progress"); bar.append(fill); end.dataset["convert"] = "stop"; buttons.append(end); box.append(bar, text, buttons);
	let off = false, asking = null;
	const stop = () => { off = true; end.disabled = true; text.textContent = "Stopping…"; void window.assets.stop(); };
	const show = (step) => { if (off) return; const [p, says] = STEPS[step] ?? STEPS.start, s = Math.floor((performance.now() - began) / 1000); fill.style.setProperty("--p", `${p}%`); bar.setAttribute("aria-valuenow", String(p)); text.textContent = s >= 5 ? `${says} ${s < 90 ? `${s} s` : `${Math.floor(s / 60)} min`}` : says; };
	end.addEventListener("click", stop);
	box.addEventListener("keydown", (e) => {
		e.stopPropagation(); if (e.key !== "Escape" || asking || off) return;
		// Escape and a press beside the window come easily by accident; the Stop button does not
		box.style.visibility = "hidden"; // smaller question, so the window behind would show under it
		asking = app.showMessage("Stop the import?", "Nothing will be imported.", ["Stop", "Cancel"], 1).then((v) => { asking = null; box.style.visibility = ""; if (v === "Stop") stop(); else end.focus(); });
	});
	show("start"); back.append(box); document.body.append(back); end.focus();
	const timer = setInterval(async () => { const s = await window.assets.converting().catch(() => null); if (s) show(s); }, 250);
	try {
		const got = await window.assets.convert(convert); await asking;
		if (!off) return got;
		if (got) await leave(got);
		return null;
	} finally { clearInterval(timer); back.remove(); }
}

let busy = false;
/** `pick`: gives what main found; without it main asks. The new layer's id, or null. */
export async function importModel(pick = null, tab = app.tabs.active()) {
	if (busy) return null;
	busy = true;
	try {
		let got = await (pick ?? window.assets.importModel)();
		if (got?.convert) { got = await throughBlender(got); if (!got) app.timeline.notice("The import was stopped"); }
		return got ? await addModel(got, tab) : null;
	} catch (e) { await app.showMessage(TITLE, e.message); return null; } finally { busy = false; }
}

/** After a scene was written: its models go into the assets folder beside it. A sentence when that failed. */
export async function saved(doc, path) {
	const mine = doc.layers.filter((l) => l.kind === "model");
	try {
		const lost = await window.assets.keep(path, mine.map((l) => l.asset));
		if (lost.length) app.timeline.notice(`Saved. ${mine.filter((l) => lost.includes(l.asset)).map((l) => l.name).join(", ")}: the model file is missing, its keys are kept`, 9000);
		return null;
	} catch (e) { return `The scene was saved, but not its model:\n${e.message}\n\nYour work is still here. Make room or pick another folder, then save again.`; }
}
