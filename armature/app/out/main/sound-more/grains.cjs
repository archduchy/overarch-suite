"use strict";
// Sounds of grains for Claude (docs/180-grains.md). Everything about them needs the sounds themselves, so there is no line for the op "sound" here: an edit that changed only the recipe would leave a record that doesn't say how its sound was made.
// `make` is the whole work for a tool of the main program; once its WAV is taken in, op sound, do addFile or replaceFile puts it into the document with the record it gives.
const load = async () => { const [R, G, E] = await Promise.all(["grains-recipe", "grains", "grains-edit"].map((n) => import(`../../shared/sound-more/${n}.mjs`))); return { R, G, E }; };
/** What the tool can be told, for its description: the numbers with their limits, the ready-made settings and the choices, out of the same lists the page shows. */
async function about() {
	const { R } = await load(), names = (o) => Object.keys(o).join("|");
	return `ready: ${Object.entries(R.READY).map(([k, [, tip]]) => `${k} (${tip})`).join("; ")}. recipe, all optional: ${R.PARAMS.map(([k, , a, b, first, unit]) => `${k} ${a}..${b} ${unit} (${first})`).join(", ")}; window ${names(R.WINDOWS)}; scale ${names(R.SCALES)}; freeze, loop true|false; seed 0..${R.SEEDS}; mix ${names(R.MIXES)}; path [[time 0..1, place in the sound 0..1], ...] in order of time.`;
}
/**
 * files: 1 to 3 records of the document; ready: a ready-made setting or null; recipe: what differs from it; audioOf(file) -> { channels, frames } at 48000, may be a promise; rest(): lets other work in between steps.
 * Gives { name, channels, by, version, data, source, note }, as hub.made takes it. Throws with a sentence when something can't be used.
 */
async function make({ files, ready = null, recipe = {}, audioOf, rest = () => new Promise(setImmediate) }) {
	const { R, G, E } = await load(), refuse = (t) => { throw new Error(t); }; if (!Array.isArray(files) || files.length < 1 || files.length > R.MOST.sources) refuse(`Grains are made of 1 to ${R.MOST.sources} sounds.`); if (ready !== null && !Object.hasOwn(R.READY, ready)) refuse(`There is no ready-made setting ${JSON.stringify(ready)}. There are ${Object.keys(R.READY).join(", ")}.`);
	if (recipe === null || typeof recipe !== "object" || Array.isArray(recipe)) refuse("The recipe must be an object."); const base = R.newRecipe(files.map((f) => R.newSource(f))), sources = recipe.sources ?? base.sources; R.checkRecipe({ ...base, ...recipe, sources }); const parts = [];
	for (const s of sources) { const f = files.find((x) => x.sha === s.sha) ?? refuse("The recipe names a sound that was not given."); parts.push(G.readyPart(G.cutPart(R.checkRecipe({ sources: [s] }).sources[0], await audioOf(f)))); await rest(); }
	const data = R.checkRecipe({ ...ready ? R.withReady({ ...base, sources }, ready, G.aboutPart(parts[0])) : base, ...recipe, sources }), run = new G.Grains(data, parts); while (!run.step(4e5)) await rest();
	return { name: G.nameFor(data, ready && R.READY[ready][0].replace(" from Anything", "")), channels: run.result.channels, by: "grains", version: R.VERSION, data, source: E.creditOf(files), note: run.result.note };
}
module.exports = { does: () => ({}), describe: "", about, make };
