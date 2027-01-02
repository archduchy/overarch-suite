// Keys in time, as the menus, F5 and the menu of a key start them: frames put in and taken out, Reverse Keys, Close the Loop, Mirror to the Other Side, Later and Paste Ease
// Only. shared/retime.mjs works them out; here are the two windows, the words in the notice, and one undo step for each.
import { app } from "./app.js";
import { dialog } from "./flat-edit.js";
import { closeLoop as closed, cycleOf, frameOf, insertFrames, many, mirrorLater as mirrored, pasteEase as eased, removeFrames, reverseKeys as reversed } from "../../shared/retime.mjs";
import { gapText, loopGap } from "../../shared/links.mjs";

const say = (text, keep) => app.timeline.notice(text, keep), LONG = 7000, SAME = 1e-6;
/** What the calculations need of the program: names of rows, how long an animation in a scene is, and whether curves keep their shape (not with Separate Axis Rows). */
const helpers = (doc) => ({ name: (id) => id === "Weapon.hand" ? "Weapon Hand" : app.propLabel(doc, id), lasts: (l) => app.sceneDeps.anims(l.src)?.comp.length ?? null, shape: !app.editPrefs().splitRows, angle: app.isAngle });

/** `n` frames after the playhead put in (or taken out, when n is negative): what would come of it. */
const withFrames = (doc, t, n) => (n > 0 ? insertFrames : removeFrames)(doc, t, Math.abs(n), helpers(doc));
export function frames(n) {
	const { store } = app, { doc, time, selection } = store, r = withFrames(doc, time, n); if (r.refuse) return say(r.refuse, LONG);
	store.apply(() => r.doc, n === 1 ? "insert frame" : n === -1 ? "remove frame" : n > 0 ? "insert frames" : "remove frames");
	// the selected keys stay selected where they are now
	if (selection.keys.length) { const by = n / doc.comp.fps; store.setSelection({ ...selection, keys: selection.keys.map((k) => { const t = k.t > time + SAME ? k.t + by : k.t, there = (k.id === "Weapon.hand" ? r.doc.handTrack : r.doc.tracks[k.id])?.find((x) => Math.abs(x.t - t) < SAME); return { id: k.id, t: there?.t ?? t }; }) }); }
}
export async function askFrames() {
	const { store } = app; if (document.querySelector("[data-dialog=frames]")) return;
	const d = dialog("frames", "Insert or Take Out Frames"), way = d.pick("way", [["in", "Put In Empty Frames"], ["out", "Take Out Frames"]], "in"), count = d.field("count", "10"), says = document.createElement("div"); says.className = "hint"; says.dataset["flat"] = "says";
	d.row("What", way); d.row("Frames", count); d.box.append(says);
	const n = await d.ask(count, () => {
		const { doc, time } = store, typed = count.value.trim(), good = /^\d{1,6}$/.test(typed) && Number(typed) > 0, n = good ? Number(typed) * (way.value === "in" ? 1 : -1) : 0, r = good ? withFrames(doc, time, n) : null; count.classList.toggle("bad", !good);
		says.textContent = !good ? "A whole number, 1 or more." : r.refuse?.replace(/^Nothing was (put in|taken out): /, "Not possible: ") ?? `${n > 0 ? "Put in" : "Taken out"} after frame ${frameOf(doc, time)}, the playhead. All that is later moves along; the end goes from frame ${frameOf(doc, doc.comp.length)} to ${frameOf(r.doc, r.doc.comp.length)}.`;
		return r && !r.refuse ? n : null;
	});
	if (n && app.store === store) frames(n);
}

export function reverseKeys() {
	const { store } = app, r = reversed(store.doc, store.selection.keys, helpers(store.doc)); if (r.refuse) return say(r.refuse, LONG);
	store.apply(() => r.doc, "reverse keys"); app.selectKeys(store, r.keys);
}

export function closeLoop() {
	const { store } = app, { doc } = store, r = closed(doc, helpers(doc)), [from, to] = doc.comp.workArea.map((t) => frameOf(doc, t)); if (r.refuse) return say(r.refuse);
	const same = `frame ${to} is the same as frame ${from} in every row with keys.`, on = !r.on ? "" : app.isScene(doc) ? " Loop is on." : " Loop is on, so it also loops in Roblox."; if (r.doc === doc) return say(`The loop is closed already: ${same}`);
	store.apply(() => r.doc, "close the loop"); if (r.already) return say(`The keys were closed already: ${same}${on}`, LONG);
	const shakes = r.shakes ? ` ${r.shakes === 1 ? "One shake loops" : `${r.shakes} shakes loop`} from now on, so ${r.shakes === 1 ? "it moves" : "they move"} a little differently.` : "";
	const gap = loopGap(r.doc); if (!r.rows) return say(`Loop closed:${shakes}${on}`, LONG);
	say(`Loop closed: ${many(r.rows, "row")} with keys now ${r.rows === 1 ? "ends" : "end"} on frame ${to} as on frame ${from}.${shakes}${r.replaced ? ` ${many(r.replaced, "key")} there ${r.replaced === 1 ? "was" : "were"} replaced.` : ""}${r.spun ? ` Full turns stay: ${r.spun === 1 ? "one row ends" : `${r.spun} rows end`} whole turns further on.` : ""}${gap.length ? ` ${gapText(gap)}` : ""}${on}`, LONG);
}

/** What was left out or doesn't fit, in the notice after mirroring. */
const rest = (r) => [r.middle && `${many(r.middle, "key")} left out: only arms and legs have another side.`, r.outside && `${many(r.outside, "key")} outside the work area left out.`, r.open && `${r.open === 1 ? "One row doesn't" : `${r.open} rows don't`} end as ${r.open === 1 ? "it begins" : "they begin"}, so the way back lies in the middle now; Close the Loop first avoids that.`, r.shakes && `${r.shakes === 1 ? "Its shake" : `${r.shakes} shakes`} went along.`, r.loops && `${r.loops === 1 ? "The shake there loops" : `${r.loops} shakes there loop`} now, because ${r.loops === 1 ? "it runs" : "they run"} over the end of the work area.`].filter(Boolean).join(" ");
export async function mirrorLater() {
	const { store } = app; if (document.querySelector("[data-dialog=later]")) return;
	const make = (by, replace) => mirrored(store.doc, store.selection.keys, { by, replace, angle: app.isAngle }), { half } = cycleOf(store.doc), first = make(half, true); if (first.refuse) return say(first.refuse, LONG);
	const d = dialog("later", "Mirror to the Other Side, Later"), by = d.field("by", String(half)), replace = document.createElement("input"), says = document.createElement("div"); replace.type = "checkbox"; replace.checked = true; replace.dataset["flat"] = "replace"; says.className = "hint"; says.dataset["flat"] = "says";
	d.row("Frames Later", by); d.row("Keys There", replace, Object.assign(document.createElement("label"), { textContent: "Replace what is there", htmlFor: "later-replace" })); d.box.append(says);
	const got = await d.ask(by, () => {
		const { frames: n, half: h, odd } = cycleOf(store.doc), typed = by.value.trim(), good = /^\d{1,6}$/.test(typed) && Number(typed) <= n; by.classList.toggle("bad", !good);
		says.textContent = !good ? `A whole number from 0 to ${n}, the frames of the work area.` : `The work area has ${n} frames${odd ? `, so half is ${n / 2}, rounded to ${h}` : `; half is ${h}`}. What runs past its end goes on at its start.`;
		return good ? { by: Number(typed), replace: replace.checked } : null;
	});
	if (!got || app.store !== store) return; const r = make(got.by, got.replace); if (r.refuse) return say(r.refuse, LONG);
	const { odd, half: h, frames: n } = cycleOf(store.doc); store.apply(() => r.doc, "mirror to the other side, later"); app.selectKeys(store, r.keys);
	say(`Mirrored to the other side, ${many(got.by, "frame")} later.${odd && got.by === h ? ` Half of ${n} is ${n / 2}, so it was rounded.` : ""} ${rest(r)}`.trim(), LONG);
}

export function pasteEase(clip) {
	const { store } = app; if (!clip) return say("Copy a key first: its ease goes to the selected keys."); if (!store.selection.keys.length) return say("Select the keys that get the ease first.");
	const r = eased(store.doc, clip, store.selection.keys); if (r.refuse) return say(r.refuse);
	store.apply(() => r.doc, "paste ease");
	const left = [r.left && `${many(r.left, "key")} had no copied key to take the ease from and stayed.`, r.hands && "The weapon's hand has no ease: it changes at once."].filter(Boolean).join(" ");
	say(`${r.done ? `Ease pasted to ${many(r.done, "key")}.` : ""} ${left}`.trim(), left ? LONG : undefined);
}
