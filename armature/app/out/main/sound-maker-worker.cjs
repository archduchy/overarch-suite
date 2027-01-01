"use strict";
// Makes and measures sounds for Claude beside the main program (docs/claude-tools.md), so neither the window nor the program ever waits for one. One job at a time: { job, what, sources, … } comes in, { job, … } or { job, wrong } goes back.
// It gets sound files as bytes and gives made ones back as the bytes of a WAV with their numbers; documents, the disk and the rules for writing stay with the main program (main/make-tools.cjs).
const { parentPort } = require("node:worker_threads"), RATE = 48000;
const shared = (n) => import(`../shared/${n}.mjs`), more = (...l) => Promise.all(l.map((n) => shared(`sound-more/${n}`))), round = (v, n = 1) => typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10 ** n) / 10 ** n + 0 : null, rest = () => new Promise(setImmediate);

/** The sounds a job needs: sha -> { channels, frames } at 48000. A WAV is read here; what only the window can read comes with its samples. Looked at again as they really are, for a document can say anything about its sounds. */
async function heard(sources, most) {
	const { readWav, toRate } = await shared("sound-wav"), got = new Map(), long = () => { throw new Error(`${sources.length === 1 ? `${sources[0].name} is` : "these sounds are"} longer than the ${Math.round(most / 2 / RATE / 60)} minutes in stereo that can be worked on at once; take a shorter part`); }; let all = 0;
	for (const s of sources) {
		let { channels } = s; if (!channels) { let w; try { w = readWav(s.bytes); } catch (e) { throw new Error(`${s.name} can't be read: ${e.message}`); } s.bytes = null; if (w.channels[0].length / w.rate * RATE * w.channels.length > most) long(); channels = toRate(w.channels, w.rate); } // looked at before it is made longer: a low rate can hold hours
		if (channels.length > 2) channels = channels.slice(0, 2);
		all += channels[0].length * channels.length; if (all > most) long(); got.set(s.sha, { channels, frames: channels[0].length }); await rest();
	} return got;
}
/** Where a sound begins and ends for the ear. What is left of a hum or of noise lies over any fixed line, so silence is counted from the loudest 5 ms: 35 dB under it before the sound, 55 after it, where it may ring out. Never under -60 dB. */
function soundOn(F, a) {
	let most = 0; for (const x of a.channels) for (let i = 0; i < a.frames; i += 240) { const e = Math.min(a.frames, i + 240); let p = 0; for (let k = i; k < e; k++) p += x[k] * x[k]; most = Math.max(most, p / (e - i)); }
	const top = 10 * Math.log10(most + 1e-30), from = (under) => F.soundIn(a, { before: 0, after: 0, db: Math.max(-60, top - under) }), start = from(35), end = from(55); return start && end ? { from: start.from, to: end.to } : null;
}
/** The few numbers that help to judge a sound one can't hear: seconds, loudness (LUFS, the loudest moment of a short one), true peak (dB), where its hit is, how bright it is (the middle of its power, in Hz), silence before and after it. */
async function numbersOf(channels, hit) {
	const [L, S, F] = await more("loudness", "spectrum", "wave-find"), { findHits } = await shared("sound-hits"), frames = channels[0].length, m = L.measure(channels), { power } = S.spectrumOf(channels), hits = hit === undefined ? findHits({ channels, frames }) : [[hit, 1]], first = hits.reduce((a, h) => a && a[1] >= h[1] ? a : h, null), on = soundOn(F, { channels, frames }); let sum = 0, by = 0;
	for (let k = 1; k < power.length; k++) { sum += power[k]; by += power[k] * k; } const way = L.fairWay(m);
	return { hits, loud: m, power, numbers: { seconds: round(frames / RATE, 3), loudness: round(L.numberOf(m, way)), peak: round(m.truePeak), hit: first ? round(first[0] / RATE, 3) : 0, brightness: sum > 1e-18 ? Math.round(by / sum * RATE / S.SIZE) : null, silence: on ? [round(on.from / RATE, 3), round((frames - on.to) / RATE, 3)] : "all of it", ...channels.length === 2 && { stereo: true } } };
}
/** A made sound ready for the main program. `hit`: known to the sample, or looked for. */
async function packed({ channels, hit, note, ...given }) {
	const { wavOf } = (await more("made-wav"))[0], wav = wavOf(channels), { hits, numbers } = await numbersOf(channels, hit);
	return { ...given, ...note && { note }, wav, frames: channels[0].length, channels: channels.length, hits, numbers, ...hit !== undefined && { hit } };
}

/** A repair: its recipe is put together here, because a noise step learns from the sound as the steps before it leave it. */
async function repaired({ recipe, alter, steps }, sounds) {
	const [R] = await more("repair"), of = sounds.get(recipe.from.sha), fail = (t) => { throw new Error(t.replace(/^repair\./, "")); }, list = recipe.steps.map((s) => ({ ...s })), notes = []; if (of.frames > R.LIMITS.longest) fail("This sound is too long to be repaired here: ten minutes at most. Cut it first.");
	const learn = (s, before) => { const { learn: at, ...rest } = s; if (at === undefined) return rest; const now = before.length ? R.repair(of.channels, { volume: 0, steps: before }) : of.channels; return { ...rest, profile: R.learnNoise(now, at[0] * RATE, at[1] * RATE) }; };
	for (const [i, next] of [...alter].sort((a, b) => b[0] - a[0])) { if (!list[i]) fail(`There is no step ${i + 1}; there are ${list.length}.`); if (next === null) list.splice(i, 1); else { if (next.kind !== undefined && next.kind !== list[i].kind) fail(`Step ${i + 1} is ${list[i].kind}; take it out and add a new one.`); list[i] = R.checkStep(learn({ ...list[i], ...next }, list.slice(0, i)), `step ${i + 1}`, fail); } await rest(); }
	for (const s of steps) { if (s.kind === "noise" && s.learn === undefined) fail("A noise step needs learn:[from,to], a place in seconds with nothing but the noise."); list.push(R.checkStep(learn({ ...R.newStep(s.kind), ...s }, list), `step ${list.length + 1}`, fail)); await rest(); }
	const data = R.checkRecipe({ ...recipe, steps: list }, fail), channels = R.repair(of.channels, data, notes); return { channels, by: R.BY, version: R.VERSION, data, note: notes.map(([i, t]) => `Step ${i + 1}: ${t}`).join(" ") };
}

const WORK = {
	async synth({ recipes }) { const [{ render }] = await more("synth"), [{ VERSION }] = await more("synth-list"), out = []; for (const r of recipes) { const got = render(r); out.push(await packed({ name: r.name || "Sound", channels: got.channels, by: "synth", version: VERSION, data: r, note: got.silent ? "Nothing is heard: every layer is off or silent." : "" })); await rest(); } return { made: out }; },
	async grains({ asked }, sounds) { return { made: [await packed(await require("./sound-more/grains.cjs").make({ ...asked, audioOf: (f) => sounds.get(f.sha), rest }))] }; },
	async whoosh({ groups }) { const [W] = await more("whoosh"), out = []; for (const { motion, list } of groups) for (const { data, ...x } of list) { const g = W.rendering(data, motion); let r; do r = g.next(); while (!r.done); out.push(await packed({ ...x, channels: r.value.channels, hit: r.value.hit, by: "whoosh", version: W.VERSION, data })); await rest(); } return { made: out }; },
	async wave({ recipe, name }, sounds) { const [W] = await more("wave"), a = W.render(recipe, (sha) => sounds.get(sha) ?? null); return { made: [await packed({ name, channels: a.channels, by: "wave", version: W.VERSION, data: recipe })] }; },
	async repair({ name, ...o }, sounds) { return { made: [await packed({ name, ...await repaired(o, sounds) })] }; },
	/** What a document has to know about a WAV before it can take it. */
	async take({ sha }, sounds) { const { findHits } = await shared("sound-hits"), a = sounds.get(sha); return { taken: { frames: a.frames, channels: a.channels.length, hits: findHits(a) } }; },
	/** Sound files as they are: their numbers, their hits, and what could be mended. */
	async look({ files }, sounds) {
		const [R, S] = await more("repair", "spectrum"), out = []; for (const f of files) {
			const a = sounds.get(f.sha), { hits, numbers, power } = await numbersOf(a.channels), t = a.frames <= R.LIMITS.longest ? R.troubles(a.channels) : null, b = S.balanceOf(power);
			out.push({ ...numbers, hits: hits.slice(0, 12).map(([at, s]) => [round(at / RATE, 3), round(s, 2)]), ...b && { bands: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, round(v)])) }, troubles: t && { hum: t.hum && { base: round(t.hum.base), strength: round(t.hum.strength, 2) }, clicks: t.clicks, clipped: t.clipped } }); await rest();
		} return { looked: out };
	},
	/** The whole mix brought to a loudness: what the master has to be like. */
	async target({ doc, options, bySha }, sounds) { return require("./sound-more/loudness.cjs").toTarget(doc, (id) => sounds.get(bySha[id]) ?? null, options); },
	async measure({ doc, options, bySha }, sounds) { return require("./sound-more/loudness.cjs").measure(doc, (id) => sounds.get(bySha[id]) ?? null, options); }
};
/** A mistake in the program reads like one; everything else was written for whoever asked. */
const said = (e) => ["TypeError", "ReferenceError", "SyntaxError"].includes(e.name) ? `the program made a mistake (${e.name}: ${e.message})` : e.name === "RangeError" ? `there was not enough memory for it (${e.message})` : e.message;
parentPort.on("message", async ({ job, what, sources = [], most = Infinity, ...q }) => {
	let out; try { out = { job, ...await WORK[what](q, await heard(sources, most)) }; } catch (e) { out = { job, wrong: said(e) }; }
	parentPort.postMessage(out, (out.made ?? []).map((m) => m.wav.buffer));
});
