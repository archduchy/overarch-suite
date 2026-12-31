// File > Export…, for Roblox Studio: works out the keys while the window is open, so it can say beforehand how close they come and what stays out; then writes the file.
import { app } from "./app.js";
import { marksOf } from "../../shared/sound-out.mjs";
import { bake, pick, withEnds, write, JOINTS, PRIORITIES, EDITOR_LENGTH, LIMITS } from "../../shared/roblox.mjs";

export { PRIORITIES };
export const PARTS = { used: "Only Those That Move", all: "All Six" };
export const STEPS = ["In Roblox Studio:", "1. Drag the file from its folder into the 3D view. It lands in Workspace.", "2. In the Explorer right-click it > Save / Export > Save to Roblox… and fill in the form. As creator pick whoever owns the game.", "3. Copy the ID it gets into your game: rbxassetid:// and the number."].join("\n");
const say = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`, tidy = (n, d = 2) => String(+n.toFixed(d));

/** Lets the window live on in between. Not by a timer: those are slowed down to one a second while the window is covered. */
const breath = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
/** Sentences for what the file can't hold. */
function lost(doc, marks, ends) {
	const out = [], long = marks.filter((m) => m.length > 0).length, bare = marks.filter((m) => !m.name.trim()).length;
	if (doc.weapon !== null) out.push("The weapon and its keys stay out: a Roblox animation only moves the six body parts.");
	if (long && !ends) out.push(`${say(long, "marker has", "markers have")} a length. In Roblox only the moment ${long === 1 ? "it begins" : "they begin"} is kept.`);
	if (bare) out.push(`${say(bare, "marker", "markers")} without a name ${bare === 1 ? "is" : "are"} called “Marker”.`);
	if (doc.meta.note?.trim()) out.push("The note of the animation stays out.");
	return out;
}

/** Works out the keys. o: part ("work" or "all"), parts (of PARTS), sounds (false: no events for the sounds), ends (true: a marker with a length also gives an event where it ends). step(0 to 1) is told how far it is, and may throw. Gives { result, says } or { why }. */
export async function prepare(doc, o, step) {
	if (app.isScene(doc)) return { why: "A Roblox animation holds one R6 character and nothing else. Open the character's own animation and export it from there." };
	const { comp } = doc, [from, to] = o.part === "all" ? [0, comp.length] : comp.workArea, p = pick(doc, { from, to }), moved = o.parts === "all" ? JOINTS.map((j) => j.layer) : p.moved;
	const hits = o.sounds === false ? [] : marksOf(doc, { from, to });
	if (!moved.length && !hits.length) return { why: "Nothing moves in this animation yet, so there is nothing to export." };
	let last = performance.now(); const rest = async (done) => { if (performance.now() - last < 14) return; step(done); await breath(); step(done); last = performance.now(); };
	const inside = doc.markers.filter((m) => m.t >= from - 1e-6 && m.t <= to + 1e-6), starts = inside.map((m) => ({ t: m.t, name: m.name.trim() || "Marker", note: m.note, length: m.length })), marks = o.ends ? withEnds(starts, to) : starts;
	const events = [...marks, ...hits]; // a sound's event is at its hit, to the sample
	const result = await bake((t) => app.poseToWorld(app.poseAt(doc, t)), { from, to, fps: comp.fps, moved, keys: p.keys, jumps: p.jumps, marks: events }, rest);
	if (!result) return { why: `This would take more than ${LIMITS.keys.toLocaleString("en-US")} keys. Pick a shorter work area${hits.length ? ", or leave out the sounds" : ""}.` };
	const { worst } = result, near = worst.place < .0005 && worst.turn < .005, n = result.times.length;
	const says = [
		`${say(n, "key")}, ${tidy(result.length)} s, ${comp.loop ? "looping" : "not looping"} (as in the Composition Settings)`,
		result.added ? `${say(result.added, "key")} put in between, because Roblox goes straight from one to the next.` : "",
		!moved.length ? "" : near ? "In Roblox it moves exactly as here." : `In Roblox no part is ever more than ${tidy(Math.max(worst.place, .001), 3)} studs or ${tidy(Math.max(worst.turn, .01))}° away from where it is here.`,
		marks.length ? `${say(marks.length, "marker")} ${marks.length === 1 ? "becomes an animation event" : "become animation events"}.` : "",
		hits.length ? `${say(hits.length, "sound")} ${hits.length === 1 ? "becomes an event" : "become events"} at the moment ${hits.length === 1 ? "it hits" : "they hit"}, named like the sound, with its volume, speed and pan.` : "",
		moved.length ? "" : "Nothing moves in it: the file only holds the events.",
		...lost(doc, inside, o.ends), ...app.layerKinds.base.lost(doc, { from, to }),
		result.length > EDITOR_LENGTH ? `It is longer than ${EDITOR_LENGTH} s. Upload it as below and don't open it in Studio's own Animation Editor: that one cuts off the rest.` : ""
	].filter(Boolean);
	return { result, says: says.join("\n") };
}

/** Writes the file, in pieces. send(bytes) takes them, step(n) the number of keys that are written. */
export async function save(doc, plan, send, step) {
	const text = new TextEncoder(); let some = "", n = 0;
	for (const piece of write(plan.result, { name: doc.meta.name, loop: doc.comp.loop, priority: plan.priority })) { some += piece; n++; if (some.length > 1 << 20) { await send(text.encode(some)); some = ""; step(Math.min(n, plan.result.times.length)); await breath(); } }
	await send(text.encode(some));
}
