// File > Import Picture Series…: numbered pictures become the frames of one new drawing, so they can be drawn on, held longer, copied and moved like any others.
import { app } from "./app.js";
import { Refused } from "../../shared/glb.mjs";
import { isFlat, MOST, withLength, withSeries, withStage } from "../../shared/flat.mjs";
import { coloursUsed, isPixel, PIXEL } from "../../shared/pixel.mjs";
import { assetsOf, settled, takeIn } from "./flat-pictures.js";
import { coloursOf } from "./flat-colors.js";
import { dialog } from "./flat-edit.js";

const TITLE = "Import Picture Series";
const make = (tag, cls = "", text = "") => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const say = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`, list = (all, most = 8) => all.length > most ? `${all.slice(0, most).join(", ")} and ${all.length - most} more` : all.join(", ");

/** The window while the pictures are read. */
function reading(count) {
	const back = make("div", "modal"), box = make("div", "dialog"); box.dataset["dialog"] = "series-read"; box.append(make("h2", "", TITLE));
	const bar = make("div", "meter"), fill = make("i"), text = make("div", "hint export-says", "Reading the pictures…"), buttons = make("div", "row buttons"), stop = make("button", "btn", "Stop"); let off = false;
	bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", "Progress"); bar.append(fill); stop.dataset["series"] = "stop"; buttons.append(stop); box.append(bar, text, buttons);
	stop.addEventListener("click", () => { off = true; }); box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") off = true; });
	back.append(box); document.body.append(back); stop.focus();
	return { stopped: () => off, close: () => back.remove(), step(n) { fill.style.setProperty("--p", `${(100 * n / count).toFixed(1)}%`); bar.setAttribute("aria-valuenow", String(Math.round(100 * n / count))); text.textContent = `Picture ${n} of ${count}`; } };
}

/** What the project looks like with this series and these choices: { doc, id }, or a sentence. */
function built(doc, { name, pictures }, { hold, stage, colours }) {
	let next = doc; const fresh = doc.layers.length === 0;
	if (stage) next = withStage(next, { width: Math.max(...pictures.map((p) => p.w)), height: Math.max(...pictures.map((p) => p.h)) });
	if (colours) { const all = colours(next); if (typeof all === "string") return all; next = withStage(next, { colors: all }); }
	const made = withSeries(next, app.nextNumber, { name, pictures, hold }); if (typeof made === "string") return made;
	const { fps, loop, length } = made.doc.comp, shown = (pictures.at(-1).at + 1) * hold, need = Math.max(1, loop ? shown : shown - 1) / fps;
	return { ...made, doc: fresh || need > length + 1e-6 ? withLength(made.doc, need) : made.doc };
}

/** Asks how it comes in. Gives the choices, or null. */
function choose(doc, got, notes) {
	const d = dialog("series", TITLE), { pictures } = got, w = Math.max(...pictures.map((p) => p.w)), h = Math.max(...pictures.map((p) => p.h)), fresh = doc.layers.length === 0, side = isPixel(doc) ? PIXEL.side : MOST.side;
	const info = make("div", "hint", [`${say(pictures.length, "picture")}, ${w} × ${h}`, ...notes].join("\n")); info.style.whiteSpace = "pre-line"; info.dataset["flat"] = "about"; d.box.append(info);
	const hold = d.pick("hold", [1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => [String(n), `${say(n, "picture")} of the animation`]), "1"); d.row("Show Each For", hold);
	const other = w !== doc.stage.width || h !== doc.stage.height, stage = d.pick("stage", [["same", `${w} × ${h}, as the Pictures`], ["keep", `${doc.stage.width} × ${doc.stage.height}, as It Is`]], fresh && w <= side && h <= side ? "same" : "keep");
	d.row("Stage", stage).hidden = !other || w > side || h > side;
	let sets = {}, colours = null; // each gives the list for the project as it is by then: Claude may change it while this window is open
	if (isPixel(doc)) {
		const { colors } = doc.stage, { colors: theirs, all } = coloursOf(pictures.map((p) => p.asset)), more = theirs.filter((c) => !colors.includes(c)), some = all ? theirs : coloursOf(pictures.map((p) => p.asset), 64).colors, choices = [];
		if (all && more.length && colors.length + more.length <= PIXEL.colors) { sets.add = ({ stage: { colors: now } }) => { const all = [...new Set([...now, ...theirs])]; return all.length > PIXEL.colors ? CHANGED : all; }; choices.push(["add", `Add ${say(more.length, "New One")}`]); }
		if (coloursUsed(doc)?.length === 0 && !assetsOf(doc).length && some.length && (more.length || !all)) { sets.theirs = (now) => coloursUsed(now)?.length === 0 && !assetsOf(now).length ? some : CHANGED; choices.push(["theirs", all ? `Only the Pictures' (${theirs.length})` : `The ${some.length} that Fit the Pictures Best`]); }
		choices.push(["keep", `Keep the Project's (${colors.length})`]); colours = d.pick("colours", choices, sets.theirs ? "theirs" : choices[0][0]); d.row("Colours", colours).hidden = choices.length < 2;
	}
	const says = make("div", "hint"); says.dataset["flat"] = "says"; d.box.append(says);
	return d.ask(hold, () => {
		const c = { hold: Number(hold.value), stage: other && stage.value === "same", colours: sets[colours?.value] ?? null }, r = built(doc, got, c), fail = typeof r === "string";
		says.textContent = fail ? r : `The animation is ${Number(r.doc.comp.length.toFixed(2))} s long at ${Number(r.doc.comp.fps.toFixed(2))} pictures a second.`; return fail ? null : c;
	});
}

const CHANGED = "The project was changed meanwhile, so these colours don't fit any more. Pick another choice.";
let busy = false;
/** `first`: what main found, else it asks. Gives the new layer's id, or null. */
export async function importSeries(first = null) {
	const tab = app.tabs.active(), { store } = tab; if (busy || !isFlat(store.doc)) return null; busy = true;
	const pictures = [], bad = [], notes = []; let bar = null, id = null, stopped = false;
	const leave = async () => { for (const p of pictures) if (p.fresh) await window.drawings.drop(p.asset); settled(pictures.map((p) => p.asset)); };
	try {
		const got = first ?? await window.drawings.series(); if (!got) return null;
		if (got.refused) { await app.showMessage(TITLE, got.refused); return null; }
		bar = reading(got.count);
		for (let i = 0; i < got.count; i++) {
			if (bar.stopped()) { stopped = true; break; }
			const g = await window.drawings.next(got.n, i);
			try { if (g.refused) throw new Refused(g.refused); const e = await takeIn(g.id, g.bytes); pictures.push({ asset: g.id, w: e.w, h: e.h, at: g.at, fresh: g.fresh }); } catch (x) {
				if (g.id && g.fresh) await window.drawings.drop(g.id); if (!(x instanceof Refused)) throw x;
				bad.push([g.file, x.message]); if (x.full || g.last) { notes.push(`Only the first ${pictures.length} came in: ${x.message}`); bad.pop(); break; }
			}
			bar.step(i + 1);
		}
		bar.close(); bar = null;
		if (stopped) { await leave(); app.timeline.notice("The import was stopped"); return null; }
		if (!pictures.length) { await leave(); await app.showMessage(TITLE, bad.length ? `None of these pictures can be read.\n\n${bad[0][0]}\n${bad[0][1]}` : notes.at(-1) ?? "There are no pictures to import."); return null; }
		const sizes = new Set(pictures.map((p) => `${p.w} × ${p.h}`));
		if (got.missing.length) notes.push(`${got.missing.length === 1 ? "Number" : "Numbers"} ${list(got.missing.map(String))} ${got.missing.length === 1 ? "is" : "are"} missing: the picture before is held there.`);
		if (got.far) notes.push("The numbers jump too much, so the pictures simply follow each other.");
		if (sizes.size > 1) notes.push(`They have ${sizes.size} different sizes (${list([...sizes], 3)}): each one stands in the middle.`);
		if (bad.length) notes.push(`${say(bad.length, "picture")} can't be read and ${bad.length === 1 ? "is" : "are"} left out: ${list(bad.map(([n]) => n), 3)}.`);
		const from = pictures[0].at; for (const p of pictures) p.at -= from;
		const open = () => app.tabs.list().includes(tab) && isFlat(store.doc), series = { name: got.name, pictures }, c = open() ? await choose(store.doc, series, notes) : null;
		if (c && open()) {
			const made = built(store.doc, series, c), back = typeof made === "string" ? { ok: false, error: made } : app.parseScene(app.serializeScene(made.doc));
			if (back.ok) { store.apply(() => made.doc, "import picture series"); id = made.id; } else await app.showMessage(TITLE, back.error);
		}
		if (id === null) { await leave(); return null; }
		settled(pictures.map((p) => p.asset));
		if (app.tabs.active() === tab) { store.setSelection({ keys: [], layer: id, props: [] }); store.setTime(0); app.timeline.notice(`Imported ${say(pictures.length, "picture")} as the frames of ${got.name}`, 6000); }
		return id;
	} catch (e) { bar?.close(); if (id === null) await leave(); await app.showMessage(TITLE, e.message); return null; } finally { busy = false; }
}
