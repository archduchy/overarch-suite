// What one can do with effects in the window, for the menu, the keys, Effect Controls (effects-controls.js) and the list (effects-list.js): apply, copy, paste, repeat, turn into keyframes, save as
// a preset. What an effect is and every change of a project is in shared/effects.mjs; notes: docs/120-effects.md.
import { app } from "./app.js";
import { dialog } from "./flat-edit.js";
import { reveal } from "./fold.js";
import * as fx from "../../shared/effects.mjs";
import * as presets from "../../shared/presets.mjs";
import { LIMITS as SHAKE } from "../../shared/shake.mjs";

const { store } = app, LONG = 8000, NONE = "Choose a part first";
export const say = (text, keep) => app.timeline.notice(text, keep);
export const newSeed = () => 1 + Math.floor(Math.random() * SHAKE.seed[1]); // which numbers a new shake has is chance; from then on nothing is
export const many = (n, word) => `${n} ${n === 1 ? word : `${word}s`}`;
/** The parts that are chosen, the one clicked last first: the row and those of the chosen keys and properties, each once. */
export function rowsNow() {
	const { doc, selection: s } = store, all = [...s.layer === null ? [] : [s.layer], ...s.layers ?? [], ...s.props ?? [], ...(s.keys ?? []).map((k) => k.id)].map((id) => id.split(".")[0]); return fx.rowsFor(doc, all);
}
const having = (doc, rows) => rows.filter((r) => fx.stackOf(doc, r).length > 0);

// --- effects chosen in Effect Controls: while there are some, Copy, Cut, Duplicate and Delete mean them ---
let held = [], tab = null; const heard = new Set();
export const onHeld = (f) => heard.add(f);
/** [{ row, id }], only those that are still there. */
export const heldNow = () => held.length && tab === app.tabs.active() ? held.filter((h) => fx.find(store.doc, h.row, h.id)) : [];
export function hold(list) { if (!list.length && !held.length) return; held = list; tab = app.tabs.active(); for (const f of heard) f(); }
store.on("selection", () => hold([]));
app.tabs.on("switch", () => hold([]));
/** A press anywhere else is about something else. The menus act on what is chosen, so they leave it. */
document.addEventListener("pointerdown", (e) => { if (held.length && !e.target.closest?.('[data-panel="effects"],#menubar,.menu-list,.key-menu,.modal')) hold([]); }, true);

// --- applying ---
let last = null; // { kind } or { preset }
try { const k = localStorage.getItem("r6anim.effects.last"); if (fx.kindOf(k)) last = { kind: k }; } catch { /* nothing kept */ }
const nameOf = (what) => what.kind ? fx.KINDS[what.kind].label : what.preset.name;
/** Why this can't go on any of these rows, or null. */
export function whyNone(what, rows, doc = store.doc) {
	if (!rows.length) return NONE; let why = null; for (const r of rows) { const no = what.kind ? fx.whyNot(doc, r, what.kind) : presets.whyNot(doc, r, what.preset); if (!no) return null; why ??= no; }
	return `${why[0].toUpperCase()}${why.slice(1)}`;
}
/** Puts an effect or a preset on these rows, one step to undo, and shows it. True when something was made. */
export function apply(what, rows = rowsNow()) {
	if (!rows.length) { say(`${NONE}, then apply ${nameOf(what)}. Or drag it from the Effects list onto a part`, LONG); return false; }
	const at = store.time; let r = null;
	store.apply((d) => { r = what.kind ? fx.add(d, rows, what.kind, { seed: newSeed() }) : fx.paste(d, rows, presets.clipFrom(what.preset), { at }); return r.doc; }, `Add ${nameOf(what)}`);
	const text = fx.tell(store.doc, "Applied", r); if (text) say(text, LONG); if (!r.made.length) return false;
	last = what; try { if (what.kind) localStorage.setItem("r6anim.effects.last", what.kind); } catch { /* only for now, then */ }
	show(r.made); return true;
}
let into = null;
/** How Effect Controls brings effects into view: it says so itself. */
export const showWith = (f) => { into = f; };
export function show(made) { reveal("effects"); into?.(made); }

// --- copy and paste ---
const board = () => { const c = app.effectsBoard.get(); return c?.kind === "effects" ? c : null; };
const names = (list) => list.length === 1 ? fx.kindOf(list[0].kind)?.label ?? list[0].kind : many(list.length, "effect");
/** What Copy would take: the row, and which of its effects (null: all); or a sentence. */
function source() {
	const { doc } = store, h = heldNow(), rows = h.length ? [...new Set(h.map((x) => x.row))] : having(doc, rowsNow());
	if (!rows.length) return rowsNow().length ? "There is no effect to copy here" : `${NONE} whose effects are to be copied`; if (rows.length > 1) return "Copy effects from one part at a time: choose only one";
	return { row: rows[0], ids: h.length ? h.map((x) => x.id) : null };
}
export function copy() {
	const s = source(); if (typeof s === "string") { say(s); return false; } const clip = fx.clipOf(store.doc, s.row, s.ids); if (!clip) return false;
	app.effectsBoard.set(clip); say(`Copied ${names(clip.list)} of ${fx.rowName(store.doc, s.row)}. Choose where to, then paste`); return true;
}
export function removeThese(list, label = "Remove") { store.apply((d) => fx.remove(d, list), `${label} ${list.length === 1 || new Set(list.map((x) => x.row)).size === list.length ? fx.find(store.doc, list[0].row, list[0].id)?.title ?? "Effect" : "Effects"}`); hold([]); }
export function paste({ original = false, same = false } = {}, rows = rowsNow()) {
	const clip = board(); if (!clip) return say("Copy an effect first: click its name in Effect Controls, then Copy"); if (!rows.length) return say(`${NONE}, or several, to paste ${names(clip.list)} onto`);
	const at = store.time; let r = null; store.apply((d) => { r = fx.paste(d, rows, clip, { at, original, same }); return r.doc; }, clip.list.length === 1 ? "Paste Effect" : "Paste Effects");
	const text = fx.tell(store.doc, "Pasted", r); if (text) say(text, LONG); else if (rows.length > 1) say(`Pasted ${names(clip.list)} onto ${many(rows.length, "part")}`); if (r.made.length) show(r.made);
}
/** Ctrl+Alt+V: onto the part of the other side of where they come from, or of the chosen ones. */
function pasteOver() {
	const { doc } = store, clip = board(); if (app.isScene(doc)) return say("Paste Mirrored works in an animation"); const over = [clip.from, ...rowsNow()].map((r) => app.SWAP[r]).filter((r) => r !== undefined);
	if (!over.length) return say("Paste Mirrored: arms and legs have another side, this part has none"); paste({}, over.slice(0, 1));
}
export function duplicate() {
	const made = []; let full = false;
	store.apply((d) => { for (const h of heldNow()) { const r = fx.duplicate(d, h.row, h.id); d = r.doc; if (r.id) made.push({ row: h.row, id: r.id }); else full = true; } return d; }, "Duplicate Effect");
	if (full) say(`${fx.LIMITS.row} effects on a part are the most`); if (made.length) { hold(made); show(made); }
}

// --- the rest of the menu ---
/** Movement effects of these rows as ordinary keyframes. upTo: { row: id }, only as far as that effect. */
export function turn(rows = rowsNow(), upTo = null) {
	let no = ""; const list = rows.filter((r) => fx.canTurn(store.doc, r, upTo?.[r] ?? null)); if (!list.length) return say(rows.length ? "There is no effect here that is on and moves something, so nothing can become keyframes" : NONE);
	store.apply((d) => { let n = d; if (upTo) for (const r of list) { n = fx.toKeys(n, [r], upTo[r]); if (typeof n === "string") break; } else n = fx.toKeys(d, list); if (typeof n === "string") { no = n; return d; } return n; }, "Turn into Keyframes");
	if (no) say(no, LONG); else { const look = list.some((r) => fx.stackOf(store.doc, r).some((e) => e.k?.group === "look")); if (look) say("What moves is keyframes now. What changes the look stays an effect"); }
}
function clear() { const rows = having(store.doc, rowsNow()); if (!rows.length) return say(rowsNow().length ? "There is no effect here" : NONE); store.apply((d) => fx.clear(d, rows), "Remove All Effects"); hold([]); }

/** Another preset has this name: whether it is to be replaced. */
export const askReplace = async (name) => await app.showMessage("Save as Preset", `There is already a preset called “${name}”. The old one is kept in the folder “old” beside it.`, ["Replace", "Cancel"]) === "Replace";
export const BUILT_IN = "That is the name of a preset that comes with Armature. Choose another one.";
/** Asks for a name and writes these effects of one part to the owner's presets. */
export async function savePreset() {
	const s = source(); if (typeof s === "string") return say(s.replace("copied", "saved").replace("to copy here", "to save here").replace(/^Copy effects/, "Save effects")); if (document.querySelector("[data-dialog=preset]")) return;
	const doc = store.doc, t = store.time, clip = fx.clipOf(doc, s.row, s.ids), keyed = clip.list.some((i) => Object.values(i.keys).some((l) => l.length)); let first = clip.list.length === 1 ? clip.list[0].name ?? names(clip.list) : "";
	for (;;) {
		const d = dialog("preset", "Save as Preset"), name = d.field("name", first), tick = document.createElement("input"), says = document.createElement("div"); tick.type = "checkbox"; tick.checked = true; tick.dataset["flat"] = "keys"; says.className = "hint"; says.dataset["flat"] = "says";
		d.row("Name", name); if (keyed) d.row("Keyframes", tick, Object.assign(document.createElement("label"), { textContent: "Keep them", htmlFor: "preset-keys" })); d.box.append(says);
		const got = await d.ask(name, () => { const bad = presets.wrongName(name.value); says.textContent = bad && name.value.trim() ? bad : `${presets.about({ effects: clip.list.filter((i) => !i.raw) }) || "Nothing"}, for any part it suits, in every project.${keyed ? tick.checked ? " Its keyframes start at the playhead when it is applied." : " It has the numbers of this moment." : ""}`; return bad ? null : { name: name.value.trim(), keys: !keyed || tick.checked }; });
		if (!got) return; first = got.name; const r = presets.of(clip, got.name, { keys: got.keys, doc, t }); if (r.why) { await app.showMessage("Save as Preset", r.why); continue; }
		try {
			const text = presets.write(r.preset); let w = await window.effectPresets.save(text, false); if (w.built) { await app.showMessage("Save as Preset", BUILT_IN); continue; } if (w.exists) { if (!await askReplace(got.name)) continue; w = await window.effectPresets.save(text, true); }
			say(`Saved “${got.name}”. It is in the Effects list, under My Presets${r.left ? `. ${many(r.left, "effect")} from a newer Armature stayed out` : ""}`, LONG); for (const f of saved) f(); return;
		} catch (e) { await app.showMessage("Save as Preset", e.message.replace(/^Error invoking.*?Error: /, "")); return; }
	}
}
const saved = new Set(); export const onSaved = (f) => saved.add(f);

// --- the menu and the keys ---
const kindFor = (id) => { const k = id.slice(7); return fx.kindOf(k[0].toLowerCase() + k.slice(1)) ? k[0].toLowerCase() + k.slice(1) : null; };
const doors = {}; // Effect Controls and the list put themselves in here
export const door = (id, run) => { doors[id] = run; };
const RUN = {
	effectsControls: () => doors.controls?.(), effectsList: () => doors.list?.(), effectsImport: () => doors.import?.(),
	effectsLast: () => last ? apply(last) : say("No effect was applied yet: choose one in the Effect menu or in the Effects list"),
	effectsCopy: copy, effectsPaste: () => paste(), effectsPasteOriginal: () => paste({ original: true }), effectsPasteSame: () => paste({ same: true }), effectsSave: () => void savePreset(), effectsKeys: () => turn(), effectsClear: clear
};
/** Runs a command of the Effect menu. */
export function effects(id) { const kind = kindFor(id); if (kind) apply({ kind }); else RUN[id]?.(); }
/** Whether it has something to act on now. */
export function effectsCan(id) {
	const kind = kindFor(id), rows = rowsNow(), { doc } = store; if (kind) return whyNone({ kind }, rows) === null;
	switch (id) {
		case "effectsLast": return last !== null && whyNone(last, rows) === null;
		case "effectsCopy": case "effectsSave": return typeof source() !== "string";
		case "effectsPaste": case "effectsPasteOriginal": return board() !== null && rows.length > 0;
		case "effectsPasteSame": return board()?.list.some((i) => i.kind === "shake") === true && rows.length > 0;
		case "effectsKeys": return rows.some((r) => fx.canTurn(doc, r));
		case "effectsClear": return having(doc, rows).length > 0;
		default: return true;
	}
}
const TIPS = {
	effectsControls: "The effects of the chosen part, at the right", effectsList: "Every effect and preset, to search, apply and drag", effectsPaste: "Onto every chosen part, after its own effects. Keyframes begin at the playhead", effectsPasteOriginal: "Keyframes stay at the times they were copied from",
	effectsPasteSame: "A pasted shake moves exactly as the one it was copied from", effectsSave: "Keeps these effects under a name, for every project", effectsImport: "Takes in presets from files, .r6fx", effectsKeys: "The same movement as ordinary keyframes, without the effects", effectsClear: "The keyframes stay"
};
const HELD = { copy: "Copy Effect", cut: "Cut Effect", duplicate: "Duplicate Effect" };
/** What a menu's entry is called now, where that changes; undefined: as always. */
export function commandName(id) {
	if (id === "effectsLast") return last ? `Apply Last Effect: ${nameOf(last)}` : undefined; if (HELD[id] && heldNow().length) return HELD[id] + (heldNow().length > 1 ? "s" : "");
	if (board()) return { paste: "Paste Effects", pasteToSelected: "Paste Effects to Selected Part", pasteMirrored: "Paste Effects Mirrored" }[id];
}
/** What a menu's entry does, and why it is grey. */
export function commandTip(id) {
	if (!id.startsWith("effects")) return undefined; const what = kindFor(id) ? { kind: kindFor(id) } : id === "effectsLast" ? last : null, no = what && whyNone(what, rowsNow()); if (!what) return TIPS[id];
	return [what.kind ? fx.KINDS[what.kind].tip : presets.about(what.preset), no].filter(Boolean).join(". ") + (what.kind && fx.KINDS[what.kind].group === "look" && !no ? ". For video, pictures and sprite sheets; Roblox animations can't carry it" : "");
}
/** Edit's commands, when they are about effects: "can" gives whether they can do something, else they do it. undefined: they aren't. */
export function onEffects(id, can = false) {
	const h = heldNow();
	if (h.length) { if (id === "copy") return can || copy(); if (id === "cut") return can || (copy() && removeThese(h, "Cut"), true); if (id === "duplicate") return can || (duplicate(), true); if (id === "deleteKeys") return can || (removeThese(h), true); }
	if (board()) {
		if (id === "paste" || id === "pasteToSelected") return can ? rowsNow().length > 0 : (paste(), true); if (id === "pasteMirrored") return can ? !app.isScene(store.doc) : (pasteOver(), true);
		if (id === "pasteEase") return can ? false : (say("Paste Ease: what was copied is an effect, not keys"), true);
	}
	return undefined;
}
