// The torso unlinked from the body: the Link section, the switch in its row and beside a part's name, the tinted stretches, the entries of the right-click menu and the commands.
// What a switch does is in shared/links.mjs; how and why in docs/120-link.md.
import { app } from "./app.js";
import { addSweepColumn, rowsWord } from "./sweep.js";
import { AFTER, MOST, PARTS, ROWS, add, all, flip, gapText, hold, leads, linkedAt, loopGap, meant, nameOf, named, offAt, remove, setAfter, spans, stretches, toJoint } from "../../shared/links.mjs";
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const LIMBS = Object.keys(PARTS), SAME = 1e-6, idOf = (row) => `${row}.linked`, own = (doc, row) => doc.links !== undefined && Object.hasOwn(doc.links, row), able = (doc) => !app.isScene(doc);
/** On its joint, as far as anybody can see. */
const off = (o) => o.studs > .005 || o.turn > .5;

/** The switches that what is chosen means: the torso's when nothing is, and a part without one of its own not beside the torso. None in a scene and when only the weapon is chosen. */
function rowsOf(doc, selection) {
	if (!able(doc)) return []; const chosen = [...app.chosenRows(doc, selection)].map((r) => r === "Body" ? "Root" : r), list = ROWS.filter((r) => chosen.includes(r)); if (!chosen.length) return ["Root"];
	return meant(doc, list);
}
const here = () => rowsOf(app.store.doc, app.store.selection), torso = (list) => list.includes("Root");
export const canLink = () => here().length > 0;
export const anyLinks = () => able(app.store.doc) && app.store.doc.links !== undefined;
const linked = (list) => { const { doc, time } = app.store; return list.every((r) => linkedAt(doc, r, time)); };
const what = (list, on) => torso(list) ? on ? "Link Body to Torso" : "Unlink Body from Torso" : on ? "Link to Torso" : "Unlink from Torso";
function turn(list, on) { const { store } = app, t = store.time; if (list.length) store.apply((d) => flip(d, list, t, on, true), what(list, on)); }
/** Off when all of what is chosen is linked at the playhead, else on: a key where the switch has keys, else for the whole animation. */
export function linkSwitch() { const list = here(); turn(list, !linked(list)); }
/** Unlinked from the playhead on, with a key there. */
export function unlinkHold(list = here()) { const { store } = app, t = store.time; if (list.length) store.apply((d) => hold(d, list, t), "Unlink from Here On"); }
export function linkAll() { if (anyLinks()) app.store.apply(all, "Link All Parts"); }

/** The entries of a part's right-click menu, for all that is chosen. */
export function linkItems(layer) {
	if (layer !== "Root" && !Object.hasOwn(PARTS, layer)) return []; const { store } = app, { doc, time } = store, list = here(); if (!list.length) return []; const on = linked(list), parts = list.filter((r) => r !== "Root");
	const away = LIMBS.filter((r) => list.includes(r) || torso(list) && !own(doc, r)).some((r) => linkedAt(doc, r, time) && off(offAt(doc, r, time)));
	return ["-", { key: "link", label: what(list, !on), run: () => turn(list, !on) }, ...on && time > SAME ? [{ key: "linkHold", label: "Unlink from Here On", run: () => unlinkHold(list) }] : [], ...away ? [{ key: "linkJoint", label: "Return to Joint", run: () => back(list) }] : [], ...parts.length && !torso(list) ? [ownItem(parts)] : []];
}
const back = (list) => app.store.apply((d) => toJoint(d, list.map((r) => own(d, r) ? r : "Root")), "Return to Joint");
function ownItem(parts) {
	const { store } = app, all = parts.every((r) => own(store.doc, r));
	return all ? { key: "linkSame", label: "Same as Torso", tip: "It follows the torso's link again", run: () => store.apply((d) => remove(d, parts), "Same as Torso") } : { key: "linkOwn", label: "Own Switch", tip: "Gives it a link of its own beside its name, so it can be linked and unlinked without the torso", run: () => store.apply((d) => parts.reduce((n, r) => add(n, r), d), "Own Switch") };
}

// --- beside a part's name -------------------------------------------------------------------------------------------------------------------------
/** The link beside the torso's name, and beside the others once something was unlinked. It shows how things stand at the playhead. */
export function linkMark(row, layer) {
	const { doc } = app.store; row.querySelector("[data-link]")?.remove(); if (!able(doc) || layer !== "Root" && !(Object.hasOwn(PARTS, layer) && doc.links !== undefined)) return;
	const b = el("button", "tl-switch ico"); b.type = "button"; b.dataset.link = layer; b.addEventListener("click", (e) => { e.stopPropagation(); const { doc, time } = app.store; turn([layer], !linkedAt(doc, layer, time)); });
	row.querySelector("[data-name]").after(b); state(b, doc, app.store.time);
}
function state(b, doc, t) {
	const row = b.dataset.link, on = linkedAt(doc, row, t), half = row === "Root" && LIMBS.some((r) => linkedAt(doc, r, t) !== on), as = `${on}${half}`; if (b.dataset.state === as) return; b.dataset.state = as;
	b.classList.toggle("off", !on); b.classList.toggle("half", half); b.setAttribute("aria-label", `${nameOf(row)}: ${row === "Root" ? what(["Root"], !on) : what([row], !on)}`);
	b.title = row === "Root" ? on ? `The body moves with the torso${half ? ", but not every part of it" : ""}. Click to unlink it, so that the torso moves alone` : `The torso moves alone${half ? ", but for a part that is linked" : ""}. Click to link the body to it again` : on ? "Moves with the torso. Click to unlink it" : "Stays where it is while the torso moves. Click to link it again";
}
// pressed and dragged over the names: every part passed gets the same. The marks follow the document, so there is nothing else to show meanwhile
addSweepColumn({ name: "link", selector: ".tl-switch[data-link]", id: (b) => b.dataset.link, on: linkedAt, set: (doc, ids, on, t) => flip(doc, meant(doc, ids), t, on, true), look: () => {}, label: (n, on) => `${on ? "link" : "unlink"} ${rowsWord(n)}` });
let marked = false;
function markAll() {
	const { doc, time } = app.store, some = able(doc) && doc.links !== undefined; if (some !== marked) { marked = some; for (const row of document.querySelectorAll(".tl-row.layer")) linkMark(row, row.querySelector("[data-name]").dataset.name); }
	for (const b of document.querySelectorAll(".tl-row [data-link]")) state(b, doc, time);
}

// --- its row in the timeline ----------------------------------------------------------------------------------------------------------------------
/** The switch in the place of a number. */
function control(id, store) {
	const row = id.split(".")[0], b = el("button", "switch tl-link"); b.type = "button"; b.setAttribute("role", "switch"); b.setAttribute("aria-label", `${nameOf(row)} linked`); b.title = "On: linked. Off: unlinked. With the stopwatch on, a click sets a key at the playhead";
	b.addEventListener("click", (e) => { e.stopPropagation(); b.blur(); const t = store.time, v = b.getAttribute("aria-checked") === "true" ? 0 : 1; store.apply((d) => app.hasProp(d, id) ? app.recorded(d, app.setValue(d, id, t, v), t) : d, v ? "Link" : "Unlink"); });
	return { el: b, set(v) { b.setAttribute("aria-checked", String(v !== 0)); } };
}
const C = window.Look.colours({ away: "", back: "", edge: "" }, { away: "--tl-unlinked", back: "--tl-unlinked-back", edge: "--tl-unlinked-edge" });
/** Tinted where a part is unlinked, paler on its way back: the whole height in the switch's own row, a thin line in the row of the part. */
function paintRow(ctx, { doc, row, top, height, x }) {
	if (doc.links === undefined || row.kind === "all") return; const part = row.kind === "layer" ? row.layer : row.ids?.length === 1 && row.ids[0].endsWith(".linked") ? row.ids[0].split(".")[0] : null; if (part === null || part !== "Root" && !Object.hasOwn(PARTS, part)) return;
	const last = doc.comp.length, thin = row.kind === "layer", y = thin ? top + height - 4 : top, h = thin ? 3 : height - 1;
	for (const s of spans(doc, part)) { const a = x(Math.max(0, s.from)), b = x(Math.min(last, s.to)); if (b <= a) continue; ctx.fillStyle = s.back ? C.back : C.away; ctx.fillRect(a, y, b - a, h); if (!s.back) { ctx.fillStyle = C.edge; if (s.from > 0) ctx.fillRect(Math.round(a), y, 1, h); if (s.to < last) ctx.fillRect(Math.round(b), y, 1, h); } }
}

// --- the section ----------------------------------------------------------------------------------------------------------------------------------
/** The parts whose switch was just turned off by a key at t. */
const cutAt = (doc, t) => LIMBS.filter((r) => (stretches(doc, r) ?? []).some((s) => s.held && Math.abs(s.t - t) <= SAME));
const upTo = (list) => { const { text, many } = named(list); return `Up to this key ${text} ${many ? "are" : "is"} linked. Move the playhead on to move the torso alone.`; };
/** Puts the section above Shake. */
export function createLink(notice) {
	Object.assign(app.layerKinds.base.part("links"), { control, paintRow });
	const { store } = app, panel = el("section", "panel"), head = el("div", "side-head shake-head"), name = el("span", "shake-name"), body = el("div"); panel.dataset.panel = "link";
	const press = (action, text, tip, run) => { const b = el("button", "btn", text); b.type = "button"; b.dataset.link = action; b.title = tip; b.addEventListener("click", () => { b.blur(); run(); }); return b; };
	const line = (text, tip, ...parts) => { const row = el("div", "row"), label = el("label", "lbl", text), group = el("div", "fields"); label.title = group.title = tip; group.append(...parts); row.append(label, group); body.appendChild(row); return row; };
	const owned = () => here().filter((r) => own(store.doc, r));
	head.append(el("h2", undefined, "Link"), name); panel.append(head, body); document.querySelector('[data-panel="effects"]').before(panel);

	const on = el("button", "switch"), watch = el("button", "stopwatch ico"); on.type = watch.type = "button"; on.dataset.link = "on"; watch.dataset.link = "keys"; on.setAttribute("role", "switch"); on.setAttribute("aria-label", "Linked to the torso"); watch.setAttribute("aria-label", "Keyframes for Linked");
	on.addEventListener("click", () => { on.blur(); turn(here(), on.getAttribute("aria-checked") !== "true"); });
	watch.addEventListener("click", () => { watch.blur(); const t = store.time, list = here(), set = !watch.classList.contains("on"); store.apply((d) => list.reduce((n, r) => { if (set) n = add(n, r); return !own(n, r) || app.stopwatchOn(n, idOf(r)) === set ? n : app.toggleStopwatch(n, idOf(r), t); }, d), "stopwatch Linked"); });
	line("Linked", "On: moves with the torso. Off: stays where it is while the torso moves", on, watch);

	const how = el("select"), frames = (() => {
		let held = null; const put = (d, list, v) => setAfter(d, list.filter((r) => own(d, r) && d.links[r].after !== 0), Math.max(1, v));
		return app.numberField({ value: AFTER, step: .2, keyStep: 1, decimals: 0, min: 1, max: MOST, suffix: " f", rest: () => AFTER,
			onScrubStart: () => { held = { gst: app.snapshotGesture(app.pinStore(store), "Return to Joint"), list: owned() }; }, onScrubEnd: () => { held = null; }, onScrubCancel: () => { if (held?.gst.alive()) held.gst.apply(held.gst.start); },
			onChange: (v) => { if (held?.gst.alive()) held.gst.apply(put(held.gst.start, held.list, v)); }, onEditStart: () => { const s = app.pinStore(store), list = owned(); return (v) => s.apply((d) => put(d, list, v), "Return to Joint"); } });
	})();
	for (const [v, text] of [["joint", "Return to Joint"], ["stay", "Stay Where It Is"]]) { const o = el("option", undefined, text); o.value = v; how.append(o); } how.dataset.link = "after"; how.setAttribute("aria-label", "After linking again"); frames.el.dataset.link = "frames";
	how.addEventListener("change", () => { const n = how.value === "stay" ? 0 : AFTER, list = owned(); how.blur(); store.apply((d) => setAfter(d, list, n), "After Linking"); });
	const after = line("After Linking", "What a part does once it is linked again: it goes back to its joint in so many frames, or it keeps its distance and moves with the torso from there", how, frames.el);

	const said = el("p", "shake-hint"), warn = el("p", "shake-hint"), ends = el("div", "row"); said.dataset.link = "said"; warn.dataset.link = "warn"; body.append(said, warn, ends);
	const from = press("hold", "Unlink from Here On", "Linked up to the playhead, unlinked after it: sets the keys for that", () => unlinkHold()), joint = press("joint", "Return to Joint", "Bring the part back onto its joint", () => back(here())), mine = press("own", "", "", () => ownItem(here()).run()); ends.append(from, joint, mine);

	/** What stands off its joint, in words. */
	const tell = (doc, list, t) => {
		const there = list.map((r) => [r, offAt(doc, r, t)]).filter(([, o]) => off(o)); if (!there.length) return ""; const far = (o) => o.studs >= .05 ? `${Number(o.studs.toFixed(1))} studs off its joint` : `turned ${Math.round(o.turn)}° on its joint`;
		if (there.length < 3) return there.map(([r, o]) => `${nameOf(r)}: ${far(o)}`).join(". "); const [r, o] = there.reduce((a, b) => b[1].studs > a[1].studs ? b : a); return `${there.length} parts are off their joints, the farthest is ${nameOf(r)}: ${far(o)}`;
	};
	let seen = [], list = [], gap = [];
	/** Only what differs: a text set anew is laid out anew, and this runs at every step of a drag. */
	const write = (n, text) => { if (n.textContent !== text) n.textContent = text; };
	function refresh() {
		const { doc, time, selection } = store, still = doc === seen[0] && selection === seen[1]; if (still && (time === seen[2] || doc.links === undefined && (time <= SAME) === (seen[2] <= SAME))) return; seen = [doc, selection, time];
		if (!still) { list = here(); gap = able(doc) && doc.comp.loop ? loopGap(doc) : []; } const none = !able(doc); panel.style.display = none ? "none" : ""; if (none) return;
		body.hidden = !list.length; write(name, !list.length ? "No part chosen" : torso(list) ? "Torso and body" : list.length > 1 ? `${list.length} parts` : nameOf(list[0])); if (body.hidden) return;
		const mineAll = list.filter((r) => own(doc, r)), at = linked(list), keyed = mineAll.length === list.length && list.every((r) => app.stopwatchOn(doc, idOf(r))), parts = torso(list) ? LIMBS : list, text = tell(doc, parts, time);
		on.setAttribute("aria-checked", String(at)); watch.classList.toggle("on", keyed); watch.title = keyed ? "Delete its keyframes. It stays as it is at the playhead" : "Set a keyframe here, so that it can change over time";
		after.hidden = !mineAll.length; if (mineAll.length) { const n = doc.links[mineAll[0]].after; if (document.activeElement !== how) how.value = n ? "joint" : "stay"; frames.el.hidden = n === 0; if (n) frames.set(n); }
		const follows = !torso(list) && !mineAll.length && leads(doc, list[0]) !== null, cuts = doc.links === undefined ? [] : cutAt(doc, time).filter((r) => parts.includes(r));
		write(said, [text && `${text}.`, follows && "Follows the torso's switch.", cuts.length && time > SAME && upTo(cuts)].filter(Boolean).join(" ")); said.hidden = !said.textContent; write(warn, gap.length ? gapText(gap) : ""); warn.hidden = !gap.length;
		from.hidden = !at || time <= SAME; joint.hidden = !(text && at); mine.hidden = torso(list); if (!mine.hidden) { const it = ownItem(list); write(mine, it.label); mine.title = it.key === "linkOwn" ? "A switch of its own for this part, beginning as the torso's is now" : "Take its own switch away: it follows the torso's again"; } ends.hidden = [...ends.children].every((b) => b.hidden);
	}

	/** Each said once: the torso was moved exactly on a key that unlinks, where the others still come along; or later, without Auto Key, with its last key before the one that unlinks. */
	let was = [store.current(), store.doc]; const told = new Set(), say = (n, text) => { if (!told.has(n)) { told.add(n); notice(text, 8000); } };
	const TORSO = /^(?:Root\.(?!linked)|Body\.)/, parts = (d) => JSON.stringify([d.tracks, d.statics].map((o) => Object.entries(o).filter(([id]) => TORSO.test(id))));
	function watchTorso() {
		const [tab, before] = was, { doc, time } = store, now = store.current(); was = [now, doc]; if (told.size > 1 || tab !== now || before === doc || doc.links === undefined || before.links !== doc.links || time <= SAME) return;
		const cuts = cutAt(doc, time); if (parts(before) === parts(doc)) return; if (cuts.length) { say("on", upTo(cuts)); return; }
		const from = (d, r) => (stretches(d, r) ?? []).findLast((s) => s.t <= time + SAME), went = LIMBS.filter((r) => { const a = from(before, r), b = from(doc, r); return a?.held && b?.held && b.t > SAME && a.t === b.t && [...a.held.p, ...a.held.r].some((v, i) => Math.abs(v - [...b.held.p, ...b.held.r][i]) > 1e-3); }); if (!went.length) return;
		const { text, many } = named(went), f = Math.round(from(doc, went[0]).t * doc.comp.fps); say("past", `${text[0].toUpperCase()}${text.slice(1)} moved along: the torso has no key at frame ${f}, where ${many ? "they were" : "it was"} unlinked. Set one there, or turn Auto Key on.`);
	}
	store.on("doc", watchTorso); for (const e of ["doc", "time", "selection"]) store.on(e, refresh); for (const e of ["doc", "time"]) store.on(e, markAll);
	refresh(); for (const row of document.querySelectorAll(".tl-row.layer")) linkMark(row, row.querySelector("[data-name]").dataset.name); marked = anyLinks(); return { rows: here };
}
