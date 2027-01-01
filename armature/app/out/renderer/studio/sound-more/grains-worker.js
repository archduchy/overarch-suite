// Makes sounds of grains beside the window (docs/180-grains.md). Only the newest wish counts: while a sound is being made it looks for a newer one between its steps. grains.js uses the same code in the window when no worker can be started.
// In: { job, recipe, ready, parts: [{ key, channels?, frames, cut }] } - the channels only the first time. Out: { job, recipe, result } or { job, wrong, refused }, and { job, done: 0 to 1 } on the way.
import { Grains, readyPart, aboutPart } from "../../../shared/sound-more/grains.mjs";
import { checkRecipe, withReady } from "../../../shared/sound-more/grains-recipe.mjs";
import { Refused } from "../../../shared/sound-wav.mjs";

/** `say(message, hand over)`, `rest()`: a promise after which newer messages have come in. Gives what takes a message. */
export function createMaker(say, rest) {
	const ready = new Map(); let newest = 0;
	return async ({ job, recipe, ready: id, parts }) => {
		newest = job; if (!recipe) return; // only to stop the one before
		try {
			for (const p of parts) if (p.channels) ready.set(p.key, readyPart(p)); const keys = new Set(parts.map((p) => p.key)); for (const k of ready.keys()) if (!keys.has(k)) ready.delete(k); // the window counts on exactly these being here
			const own = parts.map((p) => ready.get(p.key)), r = checkRecipe(id ? withReady(recipe, id, aboutPart(own[0])) : recipe), run = new Grains(r, own), all = run.list.length; let t = performance.now();
			while (!run.step(4e5)) { if (performance.now() - t < 12) continue; await rest(); if (job !== newest) return; say({ job, done: run.at / all }); t = performance.now(); }
			say({ job, recipe: r, result: run.result }, [...run.result.channels.map((c) => c.buffer), run.result.grains.buffer]);
		} catch (e) { say({ job, wrong: e.message, refused: e instanceof Refused }); }
	};
}
/** Lets messages that wait come in; a timer would wait longer each time. */
export function restful() { const c = new MessageChannel(), waiting = []; c.port1.onmessage = () => waiting.shift()(); return () => new Promise((r) => { waiting.push(r); c.port2.postMessage(0); }); }
if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) { const make = createMaker((m, over) => postMessage(m, over ?? []), restful()); onmessage = ({ data }) => void make(data); }
