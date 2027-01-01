// Bouncing and freezing in the window (docs/180-files.md): lines for the menus of clips, tracks and the empty place in a track. The mixing is shared/sound-more/bounce.mjs, the edits are in files-edit.mjs.
import { frameSample, soundOf } from "../../../shared/sound.mjs";
import { narrow, planBounce, renderBounce } from "../../../shared/sound-more/bounce.mjs";
import { bounceBus, bounceClips, bounceTrack, bounced, frozen, stretchOf, unbounce } from "../../../shared/sound-more/files-edit.mjs";
import { soundsReady } from "../sound-export.js";

const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); }), named = (text, end) => `${text.slice(0, 180)} (${end})`;
let busy = false;
/** Mixes `what` of the document in front and puts it in with `put(doc, record, plan)`. Work on the sounds meanwhile ends it: what would be put in would no longer be what is there. Gives { file, clips } or null. */
async function bounce(hub, { what, name, label, put, prepare = (doc) => doc }) {
	if (busy) { hub.notice("Something is being bounced already."); return null; } busy = true;
	try {
		const first = hub.doc(), same = (d) => d.sound === first.sound && d.comp.fps === first.comp.fps, doc = prepare(first), fps = doc.comp.fps, plan = planBounce(soundOf(doc), fps, what); if (plan.why) { hub.notice(plan.why); return null; }
		const { audio, lost } = await soundsReady({ ...doc, sound: plan.sound }); if (lost.length) { await hub.message("This was not bounced", `A sound in it can't be heard. Find it first, then bounce.\n${lost.join("\n")}`); return null; }
		let next = performance.now() + 400, rest = performance.now() + 12; const got = await renderBounce(plan, { fps, audio, step: async (part) => { const now = performance.now(); if (now > next) { next = now + 250; hub.notice(`Bouncing: ${Math.round(part * 100)}%`, 2000); } if (now > rest) { await breathe(); rest = performance.now() + 12; } return same(hub.doc()); } });
		const stopped = "Not bounced: the sounds were changed meanwhile."; if (!got) { hub.notice(stopped); return null; } if (!got.channels[0].length) { hub.notice("Nothing is heard in it, so nothing was bounced."); return null; }
		const done = await hub.made({ name, channels: apart(narrow(got.channels), soundOf(first)), by: "bounce", version: 1, data: {} }, { label, edit: (d, record) => same(d) ? put(prepare(d), record, { ...plan, from: got.from }) : { doc: d, note: stopped } }); if (done) hub.notice(`Bounced: ${name}`); return done;
	} catch (e) { await hub.message("This was not bounced", e.message); return null; } finally { busy = false; }
}
/** Two tracks that sound the same would give the same file, and bringing one back would take the other's sound along; a clip without effects would give its own sound again. So each bounced sound has a length of its own: by a few silent samples. */
function apart(channels, s) { const taken = new Set(s.files.map((f) => f.frames)); let n = channels[0].length; while (taken.has(n)) n++; return n === channels[0].length ? channels : channels.map((c) => { const out = new Float32Array(n); out.set(c); return out; }); }
const lockedIn = (s, clips) => s.tracks.find((t) => t.lock && clips.some((c) => c.track === t.id)) ?? null;
/** The chosen clips into one. On one track: with their own effects, on that track, whose effects go on working. On several: through tracks and buses, onto a new track. */
export function bounceChosen(hub, ids, keep) {
	const s = hub.sound(), set = new Set(ids), list = s.clips.filter((c) => set.has(c.id)), lock = lockedIn(s, list); if (!list.length) return null; if (lock) { hub.notice(`The track ${lock.name || lock.id} is locked.`); return null; }
	const tracks = new Set(list.map((c) => c.track)), one = tracks.size === 1 ? list[0].track : null, t = s.tracks.find((x) => x.id === list[0].track), text = list.length === 1 ? list[0].name || s.files.find((f) => f.id === list[0].file)?.name || s.patterns.find((p) => p.id === list[0].pattern)?.name || "Sound" : one ? t.name || "Sounds" : "Sounds";
	return bounce(hub, { what: { clips: ids, through: one ? "clip" : "mix" }, name: named(text, "bounced"), label: "bounce", put: (d, record, { from }) => bounceClips(d, ids, record, { from, track: one, keep }) });
}
/** `keep`: freezing, which can be taken back at any time; else the clips and effects go. */
export function bounceOneTrack(hub, id, keep) {
	const s = hub.sound(), t = s.tracks.find((x) => x.id === id), ids = s.clips.filter((c) => c.track === id && !c.mute).map((c) => c.id); if (!ids.length) { hub.notice("Nothing is heard on this track."); return null; } if (t.lock) { hub.notice(`The track ${t.name || t.id} is locked.`); return null; }
	return bounce(hub, { what: { clips: ids, through: "track" }, name: named(t.name || "Track", keep ? "frozen" : "bounced"), label: keep ? "freeze track" : "bounce track", put: (d, record, { from }) => bounceTrack(d, id, record, { from, keep }) });
}
export const bounceOneBus = (hub, id) => bounce(hub, { what: { bus: id }, name: named(hub.sound().tracks.find((t) => t.id === id)?.name || "Bus", "bounced"), label: "bounce bus", put: (d, record, { from }) => bounceBus(d, id, record, { from }) });
/** What is heard in the work area, through everything but the master, onto a new track; clips that go over its ends are cut there, and are whole again with "Undo the Bounce". */
export function bounceArea(hub, keep) {
	const { workArea, fps } = hub.doc().comp, [a, b] = workArea.map((t) => frameSample(Math.round(t * fps), fps)), { clips, cuts } = stretchOf(hub.doc(), a, b); if (!clips.length) { hub.notice("Nothing is heard in the work area."); return null; }
	return bounce(hub, { what: { clips, through: "mix" }, name: "Work area (bounced)", label: "bounce work area", prepare: (d) => stretchOf(d, a, b).doc, put: (d, record, { from }) => bounceClips(d, clips, record, { from, keep, cuts }) });
}
const back = (hub, file, label) => hub.edit((d) => unbounce(d, file), label);

/** Lines for the menu of chosen clips (sound-more/pages.js). */
export function clipLines(hub, ids) {
	const s = hub.sound(), set = new Set(ids), from = s.clips.filter((c) => set.has(c.id)).map((c) => bounced(s, c)).find(Boolean) ?? null; if (!ids.length) return [];
	return ["-", { text: "Bounce", title: "Into one new sound, with their effects in it; the clips go, until Undo the Bounce in its menu", run: () => void bounceChosen(hub, ids, false) }, { text: "Bounce, Keep Muted", title: "Into one new sound; the clips stay, muted, and can be brought back", run: () => void bounceChosen(hub, ids, true) },
		...from ? [{ text: from.made.data.what === "track" ? "Unfreeze the Track" : "Undo the Bounce", title: "What this sound was made from is heard again, and this sound goes", run: () => back(hub, from.id, "undo bounce") }] : [], "-"];
}
/** Lines for the menu of a track or a bus. */
export function trackLines(hub, id) {
	const s = hub.sound(), t = s.tracks.find((x) => x.id === id); if (!t) return [];
	if (t.kind === "bus") { const f = s.files.find((x) => x.made?.by === "bounce" && x.made.data.what === "bus" && x.made.data.bus === id); return [f ? { text: "Undo the Bounce", title: "The bounced sound goes and the bus is heard again", run: () => back(hub, f.id, "undo bounce") } : { text: "Bounce to a New Track", title: "All that comes to this bus, with its effects; the bus is muted", run: () => void bounceOneBus(hub, id) }, "-"]; }
	const f = frozen(s, id), none = !s.clips.some((c) => c.track === id && !c.mute);
	return [f ? { text: "Unfreeze", title: "Its clips and effects are back as they were", run: () => back(hub, f.id, "unfreeze track") } : { text: "Freeze", title: "Its effects are worked out once, so it costs less while playing. Unfreeze brings everything back", disabled: none, run: () => void bounceOneTrack(hub, id, true) },
		...f ? [] : [{ text: "Bounce in Place", title: "Its clips and effects become one sound for good", disabled: none, run: () => void bounceOneTrack(hub, id, false) }], "-"];
}
/** Lines for the menu of an empty place in a track. */
export const laneLines = (hub) => ["-", { text: "Bounce the Work Area", title: "What is heard between its ends becomes one sound on a new track, until Undo the Bounce in its menu", run: () => void bounceArea(hub, false) }, { text: "Bounce the Work Area, Keep Muted", title: "The same; the clips stay, muted", run: () => void bounceArea(hub, true) }];
