"use strict";
// Claude's two tools for sounds that are made in the app (docs/claude-tools.md): make_sound makes one (synthesiser, whooshes, grains), changes it again from its recipe, edits or repairs its samples as a list of steps; measure_sound says how
// loud and bright something is. What a maker can do stands in the makers (shared/sound-more); here is what a caller may say, what happens to the document, and what the answer tells. The work itself is done by the worker (sound-maker.cjs).
// Each call is one write of the document, after everything is made and checked: a refused call leaves the document and its sounds as they were.
const S = require("../shared/sound.mjs"), E = require("../shared/sound-edit.mjs"), OP = require("./sound-op.cjs"), SYNTH = require("./sound-more/synth.cjs"), GRAINS = require("./sound-more/grains.cjs"), WHOOSH = require("./sound-more/whoosh.cjs");
const W = require("../shared/sound-more/whoosh.mjs"), WAVE = require("../shared/sound-more/wave.mjs"), R = require("../shared/sound-more/repair.mjs"), { replaceMade } = require("../shared/sound-more/files-edit.mjs"), { putWhoosh } = require("../shared/sound-more/whoosh-edit.mjs"), { swapSound } = require("../shared/sound-more/repair-edit.mjs");
const { matchLoudness } = require("../shared/sound-more/loudness-edit.mjs"), { fairWay, numberOf } = require("../shared/sound-more/loudness.mjs"), { usedFiles } = require("../shared/sound-out.mjs"), { neededFor } = require("../shared/sound-more/loudness-run.mjs"), { soundOf, RATE } = S;

const MOST = { swings: 60, places: 500, clips: 200, steps: 64, letters: 200000 }, isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v), show = (v) => String(JSON.stringify(v)).slice(0, 80), sec = (n) => Math.round(n / RATE * 1e4) / 1e4, no = (t) => { throw new Error(t); };
const PUT = ["t", "frame", "times", "frames", "track", "atHit", "volume"], SYNTH_CHANGES = ["sliders", "set", "dice", "mutate", "seed"], SETTINGS = Object.fromEntries(W.CONTROLS.map(([k, , a, b]) => [k, [a, b]]));
/** What each `do` takes besides itself; "!" marks what it can't do without. */
const TAKES = {
	about: ["of", "find"], look: ["path!", "follow"], recipe: ["path!", "sound!"],
	synth: ["path!", "kind", "style", "from", "recipe", ...SYNTH_CHANGES, "variations", "only", "name", ...PUT, "try"], grains: ["path!", "sounds!", "ready", "recipe", "name", ...PUT, "try"], whoosh: ["path!", "follow", "kind", "only", "settings", "try"],
	change: ["path!", "sound", "clip", ...SYNTH_CHANGES, "ready", "recipe", "kind", "settings", "name", "try"], edit: ["path!", "sound", "clip", "steps", "alter", "copy", "name", ...PUT, "try"], repair: ["path!", "sound", "clip", "steps", "alter", "copy", "name", ...PUT, "try"],
	match: ["path!", "clips", "mix", "to", "ceiling"]
};

// --- what a caller says -------------------------------------------------------------------------------------------------------------------------------
/** Only what belongs to this `do`, and everything it needs. Nested things are looked at by who uses them. */
function checked(a) {
	const list = TAKES[a.do], names = list.map((k) => k.replace("!", "")), odd = Object.keys(a).find((k) => k !== "do" && a[k] !== undefined && !names.includes(k)); if (odd) no(`${a.do} does not take ${show(odd)}; it takes ${names.join(", ")}`);
	const gone = list.find((k) => k.endsWith("!") && a[k.slice(0, -1)] === undefined); if (gone) no(`${a.do} needs ${gone.slice(0, -1)}`); if (JSON.stringify(a).length > MOST.letters) no("that is too much for one call"); return a;
}
/** The settings of a whoosh. */
function settingsOf(raw = {}) {
	const names = [...Object.keys(SETTINGS), "even", "seed"], out = {}; for (const k of Object.keys(raw)) {
		if (!names.includes(k)) no(`settings has no ${show(k)}; it has ${names.join(", ")}`); const v = raw[k], [a, b] = SETTINGS[k] ?? [0, 999999]; if (k === "even" ? typeof v !== "boolean" : typeof v !== "number" || !(v >= a && v <= b) || k === "seed" && !Number.isInteger(v)) no(k === "even" ? "settings.even must be true or false" : `settings.${k} must be a ${k === "seed" ? "whole " : ""}number from ${a} to ${b}`); out[k] = v;
	} return out;
}
/** Which of several: numbers from 1, each once, in order. */
const chosen = (only, most, what) => { if (only === undefined) return Array.from({ length: most }, (_, i) => i + 1); if (!only.length) no("only is empty"); const bad = only.find((n) => n > most); if (bad !== undefined) no(`there is no ${what} ${bad}; there are ${most}`); return [...new Set(only)].sort((a, b) => a - b); };
/** Where new sounds go: null when nothing was said, else { at: [samples], track: id, a new name or null, atHit, volume }. */
function placeOf(doc, a) {
	const given = ["t", "frame", "times", "frames"].filter((k) => a[k] !== undefined); if (given.length > 1) no(`give only one of ${given.join(", ")}`); if (!given.length) { const lost = PUT.find((k) => a[k] !== undefined); if (lost) no(`${lost} needs a place: t or times in seconds, frame or frames`); return null; }
	const [k] = given, l = [a[k]].flat(); if (!l.length || l.length > MOST.places) no(`${k} must be 1 to ${MOST.places} places`); const at = l.map((v) => OP.pick(doc, "at", k.startsWith("f") ? { frame: v } : v, no, k)), { tracks } = soundOf(doc), had = a.track !== undefined && tracks.some((t) => t.id === a.track || t.name.toLowerCase() === a.track.toLowerCase());
	return { at, track: a.track === undefined ? null : had ? OP.pick(doc, "track", a.track, no) : null, fresh: a.track !== undefined && !had ? a.track : null, atHit: a.atHit ?? true, volume: a.volume };
}
const KINDS_OF = { synth: "the synthesiser", whoosh: "a whoosh", grains: "grains", wave: "edited samples", spectrum: "a repair", bounce: "a bounce", recording: "a recording", variation: "a variation" };
/** The sound a call is about: { file, clip }, clip when only that one clip is to get the new sound, because others use the old one too. */
function soundFor(doc, a) {
	if ((a.sound === undefined) === (a.clip === undefined)) no("give either sound or clip"); const s = soundOf(doc); if (a.sound !== undefined) { if (Array.isArray(a.sound)) no("only whooshes can be changed several at a time"); const id = OP.pick(doc, "sound", a.sound, no); return { file: s.files.find((f) => f.id === id), clip: null }; }
	const c = s.clips.find((x) => x.id === OP.pick(doc, "clips", a.clip, no, "clip")[0]), file = s.files.find((f) => f.id === c.file) ?? no("that clip plays a pattern, not a sound"), others = s.clips.some((x) => x !== c && x.file === file.id) || s.patterns.some((p) => p.rows.some((r) => r.file === file.id)); return { file, clip: others ? c.id : null };
}
/** A name no other sound of the document has: "Hum edited", "Hum edited 2". A word like that from before is not said twice. */
function nameFor(doc, name, word) { const all = new Set(soundOf(doc).files.map((f) => f.name.toLowerCase())), base = `${name.replace(/ (edited|repaired|changed|before)( \d+)?$/, "").slice(0, 180)} ${word}`; let n = 1, out = base; while (all.has(out.toLowerCase())) out = `${base} ${++n}`; return out; }
/** A changed sound keeps its id and its name. What it was made of stays beside it as a new record, and that one gets another name, so the name a caller knows never means the sound as it was. */
function renamed(was, doc) {
	const old = soundOf(was).files, ids = new Set(old.map((f) => f.id)), notes = []; let d = doc; for (const f of soundOf(doc).files) { const from = ids.has(f.id) ? null : old.find((x) => x.sha === f.sha); if (!from) continue; const name = nameFor(d, from.name, "before"); d = E.setFile(d, f.id, { name }).doc; notes.push(`the sound as it was is kept as "${name}" (${f.id})`); }
	return { doc: d, notes };
}
const plainSteps = (l, key, names) => { if (l === undefined) return []; if (!Array.isArray(l) || l.length > MOST.steps) no(`steps must be a list of at most ${MOST.steps}`); return l.map((s, i) => { if (!isObj(s) || !names.includes(s[key])) no(`steps[${i}].${key} must be one of ${names.join(", ")}`); return { ...s }; }); };
/** alter: { "2": { what changes }, "3": null } → [[index, change or null]], the last step first, so the numbers stay true. */
const alterOf = (o) => { if (o === undefined) return []; if (!isObj(o)) no("alter must be like {\"2\":{…},\"3\":null}"); return Object.keys(o).map((k) => { if (!/^[1-9]\d{0,2}$/.test(k)) no(`alter: ${show(k)} is not the number of a step`); if (o[k] !== null && !isObj(o[k])) no(`alter.${k} must be what changes in that step, or null to take it out`); return [Number(k) - 1, o[k]]; }).sort((a, b) => b[0] - a[0]); };

// --- steps of the wave editor: seconds here, samples there ---
const isTime = (op, k) => WAVE.TIMES.includes(k) && Object.hasOwn(WAVE.STEPS[op].args, k) && !(op === "sides" && k === "to"), samples = (v, at) => typeof v === "number" && Number.isFinite(v) ? Math.round(v * RATE) : no(`${at} must be a time in seconds`);
const inWords = (fn) => { try { return fn(); } catch (e) { throw new Error(e.message.replace(/from 0 to (\d+)$/, (_, n) => `from 0 to ${sec(Number(n))} seconds`)); } };
/** A copied stretch: { sound, from?, to? } of another sound of the document, or { after?, from, to } of this one as it was after so many steps. */
function partOf(doc, p) {
	if (!isObj(p)) no("part must be {sound,from?,to?} or {after?,from,to}"); const odd = Object.keys(p).find((k) => !["sound", "after", "from", "to"].includes(k)); if (odd) no(`part: unknown field ${show(odd)}`); if (p.sound === undefined) return p; if (p.after !== undefined) no("part: give sound or after, not both");
	const id = OP.pick(doc, "sound", p.sound, no, "part.sound"), f = soundOf(doc).files.find((x) => x.id === id); return { sha: f.sha, name: f.name, ext: f.ext, path: f.path, frames: f.frames, channels: f.channels, steps: [], from: p.from ?? 0, to: p.to ?? f.frames / RATE };
}
function waveRecipe(doc, f, a) {
	const steps = plainSteps(a.steps, "op", Object.keys(WAVE.STEPS)), alter = alterOf(a.alter); let r = (f.made?.by === "wave" ? WAVE.checkRecipe(f.made.data) : null) ?? WAVE.startFrom(f);
	for (const [i, next] of alter) {
		const s = r.steps[i] ?? no(`there is no step ${i + 1}; there are ${r.steps.length}`); if (next === null) { r = WAVE.changed(r, i, null); continue; } if (next.op !== undefined && next.op !== s.op) no(`step ${i + 1} is ${s.op}; take it out and add a new one`); const n = { ...s, ...next };
		for (const k of Object.keys(next)) if (isTime(s.op, k)) n[k] = samples(next[k], `alter.${i + 1}.${k}`); if (next.part !== undefined) { n.part = partOf(doc, next.part); for (const k of ["from", "to"]) n.part[k] = samples(n.part[k], `part.${k}`); if (!n.part.sha) n.part.after ??= i; } r = inWords(() => WAVE.changed(r, i, n));
	}
	for (const s of steps) r = inWords(() => WAVE.withSteps(r, [s.part === undefined ? s : { ...s, part: partOf(doc, s.part) }])); return r;
}
const inSeconds = (o, op) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, isTime(op, k) ? sec(v) : k === "part" ? { ...v.sha ? { name: v.name } : { after: v.after }, from: sec(v.from), to: sec(v.to) } : v]));

// --- steps of a repair: areas as { from, to, low, high } ---
function areaOf(v, at, frames) {
	if (v === null || v === undefined || isObj(v) && v.shapes !== undefined) return v ?? null; const l = Array.isArray(v) ? v : [v]; if (!l.length || !l.every(isObj)) no(`${at} must be {from,to,low,high} or a list of them: seconds and Hz`); let soft;
	const shapes = l.map((b) => { const odd = Object.keys(b).find((k) => !["from", "to", "low", "high", "soft"].includes(k)); if (odd) no(`${at}: unknown field ${show(odd)}; it takes from, to, low, high, soft`); if (b.soft !== undefined) soft = b.soft; return { kind: "box", t: [samples(b.from ?? 0, `${at}.from`), b.to === undefined ? frames : samples(b.to, `${at}.to`)], f: [b.low ?? 0, b.high ?? 24000] }; }); return { shapes, ...soft !== undefined && { soft } };
}
const repairStep = (s, at, frames) => { const o = { ...s }, takes = s.kind && ["kind", "on", "area", ...s.kind === "noise" ? ["learn"] : [], ...R.STEPS[s.kind].params.map((p) => p[0])], odd = takes && Object.keys(s).find((k) => !takes.includes(k)); if (odd !== undefined && takes) no(`${at}: ${s.kind} does not take ${show(odd)}; it takes ${takes.join(", ")}`); if (s.area !== undefined) o.area = areaOf(s.area, `${at}.area`, frames); if (s.learn !== undefined && !(Array.isArray(s.learn) && s.learn.length === 2 && s.learn.every((n) => typeof n === "number" && n >= 0 && n <= 600))) no(`${at}.learn must be [from, to] in seconds`); return o; };
const areaSaid = (a) => a && (a.shapes.every((s) => s.kind === "box" && !s.cut) ? a.shapes.map((s) => ({ from: sec(s.t[0]), to: sec(s.t[1]), low: s.f[0], high: s.f[1] })) : `${a.shapes.length} drawn shapes`);
const repairSaid = (s) => { const { profile, area, ...o } = s; return { ...o, ...area && { area: areaSaid(area) }, ...profile && { profile: "learnt" } }; };

// --- what can be made, out of the lists the pages show --------------------------------------------------------------------------------------------------
const STEPS_TEXT = "steps: [{op, …}], times in seconds; from and to left out: all of it. delete, crop, silence, dc, reverse, invert {from,to}; space {at,length}; paste {from,to?,part,times}; mix {at,part,db,under}; part: {sound,from?,to?} of another sound of the document, or {after?,from,to} of this one as it was after so many steps; fade {from,to,way: in|out,curve: line|smooth|…}; gain {from,to,db}; envelope {from,to,points:[[0..1,dB]..],curve}; peak {from,to,db,apart: each side by itself}; sides {to: swap|mono|left|right|stereo}; stretch {from,to,speed,pitch,keep: true keeps the pitch while the speed changes}; rate {rate}; declick {from,to,strength 1..10}; mend {from,to}; smooth {from,to,width}; draw {from,points:[[sample,-1..1]..]}; loop {from,to,fade}. Most take join (how long the edge is crossed over, up to .1) and side: both|left|right; on: false switches a step off.";
const KEPT = "alter: {\"2\":{db:-3},\"3\":null} changes or takes out steps the sound has. The sound keeps its id and name; as it was it stays as \"… before\", so its steps can be changed later. clip in place of sound: only that clip gets the new one. copy: true makes a new sound beside the old one.";
const ABOUT = {
	synth: async () => `${await SYNTH.about()} Start from kind and style, from (a sound made so) or recipe. set: single values, {"l1.cut":2500}. dice, mutate 0..100, seed: others of the same family. variations: several at once; with times they take turns. try them first, then the same call with only:[2] keeps the second.`,
	grains: () => GRAINS.about(), edit: () => `${STEPS_TEXT} ${KEPT}`,
	change: () => "change {path, sound|clip, name?, what changes}: makes a sound again from its recipe, its clips stay on their hit. By synth: sliders, set, dice, mutate, seed; grains: ready, recipe; whoosh: kind, settings, and sound may be a list or \"whooshes\": made again for the animation as it is now. recipe {path, sound} says how a sound was made. Steps of edit and repair: those, with alter.",
	match: () => "match {path, clips, to?: average (first choice)|first|LUFS, ceiling?}: measures clips and sets their volumes so they are equally loud. match {path, mix: true, to: LUFS, ceiling? (true peak, first choice -1)}: brings the whole mix there by the master.",
	whoosh: () => `One for each swing, loudest on its fastest moment, on the track Whooshes. only: the numbers of the swings, as look lists them. kind: ${Object.entries(W.KINDS).map(([k, v]) => `${k} (${v.tip})`).join("; ")}; left out: what fits the one that moves. settings: ${W.CONTROLS.map(([k, , a, b, unit, tip]) => `${k} ${a}..${b} ${unit} (${tip})`).join("; ")}; even: true makes slow swings as loud as fast ones; seed 0..999999. What moves, and when, says do look.`,
	repair: () => `steps: [{kind, …}], area: {from,to,low,high} (seconds, Hz) or a list of them. ${R.KINDS.map((k) => `${k} (${R.STEPS[k].tip}; ${R.STEPS[k].area === "need" ? "needs an area" : R.STEPS[k].area === "time" ? "only the time of an area counts" : "area if wanted"}): ${R.STEPS[k].params.map(([p, , a, b, first, unit, how, tip]) => Array.isArray(how) ? `${p} ${how.map((w, i) => `${i} ${w}`).join(", ")} (${first})` : `${p} ${a}..${b} ${unit} (${first}) ${tip}`).join("; ")}${k === "noise" ? "; learn [from,to]: where only the noise is heard, needed" : ""}`).join(". ")}. on: false switches a step off. ${KEPT}`,
	...Object.fromEntries(Object.entries(OP.TOPICS).map(([k, text]) => [k, () => `The op "sound" of edit_animation, {op:"sound",do:"…",…}. ${text}`]))
};
async function about({ of, find }) {
	if (of === undefined) return { synth: `hits, shots, magic, steps … from nothing: ${(await SYNTH.about()).split(". sliders")[0].replace(/ \([^()]*\)/g, "")}; of:"synth" has the styles`, whoosh: "the air of a swing, made from how fast a limb or weapon really moves in this animation", grains: "a new sound out of 1 to 3 that are in the document: risers, drones, ghosts, slow motion", edit: "cuts, fades, loops, pitch and more on a sound's samples", repair: "noise, hum, clicks, clipping, room, or one area of the spectrum", change: "a sound made again with other settings", match: "clips equally loud, or the whole mix to a loudness", effects: "a cave, a hall, echo and other effects are put on a track, not made here: edit_animation {op:\"sound\",do:\"addFx\",track,kind:\"conv\",space:2 (cave),mix:35}", next: "about with of says what each takes; of \"parameters\" with find, such as \"filter\", lists single values of the synthesiser", "the op sound": `of each of these says what its do take: ${Object.keys(OP.TOPICS).join(", ")}; effects, with find, the values of effects and modulators` };
	if (find !== undefined && !["parameters", "effects"].includes(of)) no("find is for of: parameters or effects"); if (of === "effects") { const got = OP.valuesOf(find); if (!got.effects.length && !got.modulators.length) no(`no effect or modulator has "${find}"`); return got; }
	if (of !== "parameters") return { of, takes: await ABOUT[of]() };
	const l = (await SYNTH.parameters()).filter((p) => !find || `${p.of} ${p.id} ${p.name} ${p.tip}`.toLowerCase().includes(find.toLowerCase())), few = l.slice(0, 60); return { total: l.length, ...l.length > 60 && { note: "the first 60; narrow it with find" }, parameters: few.map((p) => `${p.of}: ${p.id} (${p.name}) ${p.words ? p.words.join("|") : `${p.least}..${p.most} ${p.unit}`}, first ${p.first}. ${p.tip}`) };
}

/** o: what soundTools gets, and `may(path)`: whether Claude may write there, asked before anything is made. */
function makeTools({ tool, ok, stop, deps, pathSchema, read, precomps, may, z }) {
	const maker = () => deps.maker ?? no("the app has no sounds here"), plain = async (run) => { try { return await run(); } catch (e) { return stop(`refused: ${e.message.replace(/^refused: /, "").replace(/\.$/, "")}`); } };
	/** Looking at the motion goes on in small pieces, so the program answers others meanwhile. */
	const slowly = async (g) => { for (;;) { const t = performance.now(); let r; do { r = g.next(); if (r.done) return r.value; } while (performance.now() - t < 8); await new Promise(setImmediate); } };
	const open = (a, write) => { const f = { ...read(deps.root(), a.path), path: a.path }; if (write) { const m = may(a.path); if (!m.ok) no(m.why); } return f; }, moves = async (f) => f.kind === "scene" ? precomps(deps, deps.root(), f.doc) : { anims: null, warnings: [] };
	/** An edit that did nothing says why. */
	const did = (was, r) => r.doc === was && r.note ? no(r.note) : r;
	const filesFor = (doc, clips) => usedFiles({ ...doc, sound: { ...soundOf(doc), clips } }), measured = (f, options, clips) => { const sound = soundOf(f.doc), files = filesFor(f.doc, neededFor(sound, clips)); return maker().gather(f.path, files).then((src) => maker().run("measure", { doc: { comp: { fps: f.doc.comp.fps, length: f.doc.comp.length }, sound }, options, bySha: Object.fromEntries(files.map((x) => [x.id, x.sha])) }, src)); };
	async function write(f, doc) { const w = await deps.write(f.path, doc, f.bytes); if (!w.ok) no(w.error); return [...f.kind === "scene" ? await require("./studio.cjs").forClaude.keep(w.path, doc) : [], ...w.sounds ?? []]; }
	/** Takes made sounds in, edits the document with their records, writes it once. `edit(records)` gives { doc, rows, notes }. What was taken in for nothing is let go again. */
	async function putIn(f, made, edit) {
		const fresh = []; try {
			const records = []; for (const m of made) { const k = await maker().keep(m.name, m.wav); if (k.fresh) fresh.push(k.id); records.push({ sha: k.id, name: k.name, ext: k.ext, frames: m.frames, channels: m.channels, hits: m.hits, source: m.source ?? null, made: { by: m.by, version: m.version, data: m.data } }); }
			const r = edit(records); if (r.doc === f.doc) return { changed: false, sounds: r.rows, notes: [...r.notes ?? [], "nothing is different from before"] }; const k = renamed(f.doc, r.doc), notes = [...r.notes ?? [], ...k.notes, ...await write(f, k.doc)], now = new Map(soundOf(k.doc).files.map((x) => [x.id, x.name])); return { sounds: r.rows.map((x) => ({ ...x, name: now.get(x.sound) ?? x.name })), notes };
		} catch (e) { for (const id of fresh) maker().drop(id); throw e; }
	}
	const answer = (a, f, { notes = [], ...r }) => ({ path: a.path, ...r, ...a.try && { tried: "nothing was written" }, ...notes.length && { notes: [...new Set(notes)] } }), row = (m, more = {}) => ({ ...more, name: m.name, ...m.numbers, ...m.note && { note: m.note } });
	/** New sounds into the document, and as clips where they were asked for, taking turns when there are several. */
	function placed(doc, records, made, put, extra = () => ({})) {
		let d = doc, track = put?.track ?? null; const notes = [], ids = records.map((r) => { const x = did(d, E.addFile(d, r)); d = x.doc; return x.file ?? no(x.note); }), clips = ids.map(() => []);
		if (put) { if (put.fresh) { const t = did(d, E.addTrack(d, { name: put.fresh })); d = t.doc; track = t.track; } put.at.forEach((at, i) => { const n = i % ids.length, c = did(d, E.addClip(d, { file: ids[n], track, at, atHit: put.atHit, mode: "layer", ...put.volume !== undefined && { volume: put.volume } })); d = c.doc; clips[n].push(...c.ids); if (c.note) notes.push(c.note); }); const end = d.comp.length, late = put.at.filter((at) => at >= end * RATE); if (late.length) notes.push(`${late.slice(0, 5).map(sec).join(", ")} s${late.length > 5 ? " and more" : ""} ${late.length === 1 ? "is" : "are"} not before the end (${sec(end * RATE)} s), so that is not heard: take a time before it, or make the document longer with edit_animation {op:"comp",length}`); }
		const at = new Map(soundOf(d).clips.map((c) => [c.id, c])); return { doc: d, notes, rows: made.map((m, i) => row(m, { sound: ids[i], ...extra(m), ...clips[i].length && { clips: clips[i], track: at.get(clips[i][0]).track } })) };
	}
	/** A sound that takes the place of another: everywhere, or (clip) only there, and then whole. */
	const instead = (doc, file, clip, record) => { if (!clip) return did(doc, replaceMade(doc, file.id, record)); const f = did(doc, E.addFile(doc, record)), c = did(f.doc, E.replaceSound(f.doc, [clip], f.file, { alone: true })); return { ...c, file: f.file, clips: [clip] }; };
	/** What a changed sound is called: as asked, else as before; for one clip only, while others keep the old sound, and for a copy it has to be another name. */
	const called = (f, a, file, clip, word) => a.name ?? (a.copy || clip ? nameFor(f.doc, file.name, word) : file.name);
	/**
	 * Steps that change nothing any more give the original, and the same sound is never in a document twice: then the two are one again, without the steps, under the id of the original. It gets the known name back from "… before"; a name somebody gave it stays.
	 */
	function undone(doc, file, id, more) {
		const f = soundOf(doc).files.find((x) => x.id === id); if (f.made && f.id === file.id || f.id !== file.id && f.made?.by === file.made?.by) return { doc, more, notes: [] }; const back = f.id !== file.id && f.name !== file.name && / before( \d+)?$/.test(f.name), name = back ? file.name : f.name;
		return { doc: back ? E.setFile(doc, f.id, { name }).doc : doc, more: f.made ? more : { steps: 0 }, notes: f.id === file.id ? [] : [`this is the same as the sound it was made of now, so the two are one again${f.made ? "" : ", without steps"}: "${name}" (${f.id})`] };
	}
	const whooshSwing = (doc, list) => list.length > MOST.swings ? no(`that are ${list.length} whooshes; at most ${MOST.swings} are made at once: name them with only`) : list;

	const DO = {
		about,
		async recipe(a) {
			const f = open(a), { file } = soundFor(f.doc, a), { by, data } = file.made ?? no(`${file.name} was not made in the app, so it has no recipe; edit and repair work on it all the same`), base = { sound: file.id, name: file.name, by: KINDS_OF[by] ?? by };
			const source = (sha) => soundOf(f.doc).files.find((x) => x.sha === sha)?.name;
			if (by === "wave") { const r = WAVE.checkRecipe(data); return { ...base, from: source(r?.source.sha) ?? r?.source.name, seconds: sec(file.frames), steps: (r?.steps ?? []).map((s, i) => ({ n: i + 1, says: WAVE.sayStep(s), ...inSeconds(s, s.op) })) }; } if (by === "spectrum") { const r = R.checkRecipe(data, no); return { ...base, from: source(r.from?.sha) ?? "a sound that is gone", volume: r.volume, steps: r.steps.map((s, i) => ({ n: i + 1, ...repairSaid(s) })) }; }
			if (by === "whoosh") { const { shape: _, start, peak, end, ...r } = W.read(data, no); return { ...base, recipe: { ...r, start: sec(start), fastest: sec(peak), end: sec(end) } }; } return { ...base, recipe: data };
		},
		async look(a) { const f = open(a), pre = await moves(f), r = await slowly(WHOOSH.looking(f.doc, a.follow ?? "fastest", no, pre.anims)), few = (l, n) => l.length > n ? l.slice(0, n) : l; return answer(a, f, { ...r, moving: few(r.moving, 20), swings: few(r.swings, 100), steps: few(r.steps, 100), says: undefined, notes: [...pre.warnings, ...r.says ? [r.says] : [], ...r.swings.length > 100 || r.steps.length > 100 ? ["only the first 100 swings and steps are listed"] : []] }); },
		async synth(a) {
			const f = open(a, !a.try), put = placeOf(f.doc, a), asked = Object.fromEntries(["kind", "style", "recipe", ...SYNTH_CHANGES, "variations", "name"].filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
			if (a.from !== undefined || a.recipe !== undefined) { if (a.from !== undefined && a.recipe !== undefined || a.kind !== undefined || a.style !== undefined) no("give one of kind with style, from, or recipe"); if (a.from !== undefined) { const { file } = soundFor(f.doc, { sound: a.from }); if (file.made?.by !== "synth") no(`${file.name} was not made by the synthesiser`); asked.recipe = file.made.data; } } else if (a.kind === undefined) no("synth needs kind (and style), from or recipe; about with of \"synth\" lists them"); else if (a.style === undefined) { const { KINDS } = await import("../shared/sound-more/synth-kinds.mjs"); if (Object.hasOwn(KINDS, a.kind)) [asked.style] = Object.keys(KINDS[a.kind].styles); }
			const all = await SYNTH.recipes(asked), only = chosen(a.only, all.length, "variation"), { made } = await maker().run("synth", { recipes: only.length === 1 && a.name ? [{ ...all[only[0] - 1], name: a.name }] : only.map((n) => all[n - 1]) }), n = (m) => all.length > 1 ? { n: only[made.indexOf(m)] } : {}; if (a.try) return answer(a, f, { sounds: made.map((m) => row(m, n(m))) });
			return answer(a, f, await putIn(f, made, (l) => placed(f.doc, l, made, put, n)));
		},
		async grains(a) {
			const f = open(a, !a.try), put = placeOf(f.doc, a), all = soundOf(f.doc).files, files = [...new Set([a.sounds].flat().map((s) => OP.pick(f.doc, "sound", s, no)))].map((id) => all.find((x) => x.id === id)); if (files.length > 3) no("grains are made of 1 to 3 sounds");
			const { made } = await maker().run("grains", { asked: { files, ready: a.ready ?? null, recipe: a.recipe ?? {} } }, await maker().gather(a.path, files)); if (a.name) made[0].name = a.name; if (a.try) return answer(a, f, { sounds: made.map((m) => row(m)) }); return answer(a, f, await putIn(f, made, (l) => placed(f.doc, l, made, put)));
		},
		async whoosh(a) {
			const f = open(a, !a.try), settings = settingsOf(a.settings), pre = await moves(f), plan = await slowly(WHOOSH.planning(f.doc, { follow: a.follow, kind: a.kind, only: a.only && chosen(a.only, Infinity, "swing"), ...settings }, no, pre.anims)), list = whooshSwing(f.doc, plan.list), { made } = await maker().run("whoosh", { groups: [{ motion: plan.motion, list }] }), info = (m) => ({ n: m.n, at: sec(m.at) });
			if (a.try) return answer(a, f, { follow: list[0].data.point, sounds: made.map((m) => row(m, info(m))), notes: pre.warnings }); const s = soundOf(f.doc), old = s.clips.filter((c) => s.files.some((x) => x.id === c.file && x.made?.by === "whoosh") && made.some((m) => Math.abs(S.hitOf(s, c) - m.at) < 48)).map((c) => c.id);
			const r = await putIn(f, made, (l) => { let d = f.doc; const rows = l.map((record, i) => { const x = did(d, putWhoosh(d, record, { hit: made[i].hit, at: made[i].at })); d = x.doc; return row(made[i], { ...info(made[i]), sound: x.file, clips: x.clips }); }); return { doc: d, rows }; });
			return answer(a, f, { follow: list[0].data.point, ...r, notes: [...pre.warnings, ...old.length ? [`on these swings there were whooshes already (${old.slice(0, 20).join(", ")}); they are still there`] : [], ...r.notes] });
		},
		async change(a) {
			const f = open(a, !a.try), s = soundOf(f.doc), several = Array.isArray(a.sound) || a.sound === "whooshes" && !s.files.some((x) => x.id === a.sound || x.name.toLowerCase() === "whooshes"), one = several ? null : soundFor(f.doc, a), by = several ? "whoosh" : one.file.made?.by;
			const fits = { synth: SYNTH_CHANGES, grains: ["ready", "recipe"], whoosh: ["kind", "settings"] }[by] ?? no(by === "wave" || by === "spectrum" ? `${one.file.name} is ${KINDS_OF[by]}: change its steps with do ${by === "wave" ? "edit" : "repair"}` : `${one.file.name} ${by ? `is ${KINDS_OF[by] ?? show(by)} and` : ""} can't be made again; edit and repair work on it`), odd = [...SYNTH_CHANGES, "ready", "recipe", "kind", "settings"].find((k) => a[k] !== undefined && !fits.includes(k)); if (odd) no(`${odd} is not for ${KINDS_OF[by]}; it takes ${fits.join(", ")}`);
			if (by === "whoosh") return changeWhooshes(a, f, several ? a.sound === "whooshes" ? s.files.filter((x) => x.made?.by === "whoosh") : [...new Set(a.sound.map((v) => OP.pick(f.doc, "sound", v, no)))].map((id) => s.files.find((x) => x.id === id)) : [one.file]); if (!fits.some((k) => a[k] !== undefined) && a.name === undefined) no(`say what changes: ${fits.join(", ")}`);
			const { file, clip } = one; let made; if (by === "synth") { const [r] = await SYNTH.recipes({ recipe: file.made.data, ...Object.fromEntries(SYNTH_CHANGES.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])) }); ({ made } = await maker().run("synth", { recipes: [r] })); } else {
				const had = file.made.data, src = (Array.isArray(had?.sources) ? had.sources : []).map((x) => s.files.find((y) => y.sha === x?.sha) ?? no(`the sound it was made of (${String(x?.name ?? "without a name").slice(0, 80)}) is not in the document any more`)); if (!src.length) no("its recipe names no sound"); ({ made } = await maker().run("grains", { asked: { files: src, ready: a.ready ?? null, recipe: { ...a.ready === undefined ? had : { sources: had.sources }, ...a.recipe ?? {} } } }, await maker().gather(a.path, src)));
			}
			made[0].name = called(f, a, file, clip, "changed"); if (a.try) return answer(a, f, { sounds: [row(made[0])] }); return answer(a, f, await putIn(f, made, ([r]) => { const x = instead(f.doc, file, clip, { ...r, source: r.source ?? file.source }); return { doc: x.doc, rows: [row(made[0], { sound: x.file, clips: x.clips })], notes: x.note ? [x.note] : [] }; }));
		},
		async edit(a) {
			const f = open(a, !a.try), { file, clip, put } = stepsOn(f, a), recipe = waveRecipe(f.doc, file, a), src = [...WAVE.soundsOf(recipe).values()].map((x) => soundOf(f.doc).files.find((y) => y.sha === x.sha) ?? x), { made } = await maker().run("wave", { recipe, name: called(f, a, file, clip, "edited") }, await maker().gather(a.path, src)); made[0].source = file.source; const more = { steps: recipe.steps.length };
			if (a.try) return answer(a, f, { sounds: [row(made[0], more)] }); return answer(a, f, await putIn(f, made, (l) => { if (a.copy) return placed(f.doc, l, made, put, () => more); return steppedIn(f, file, clip, instead(f.doc, file, clip, l[0]), made[0], more); }));
		},
		async repair(a) {
			const f = open(a, !a.try), { file, clip, put } = stepsOn(f, a), had = file.made?.by === "spectrum" ? R.checkRecipe(file.made.data, no) : null, again = had?.from != null, from = again ? soundOf(f.doc).files.find((x) => x.sha === had.from.sha) ?? no("its original is not in the document any more, so its steps can't be changed; repair it as a new one: save it as a sound first") : file;
			const steps = plainSteps(a.steps, "kind", R.KINDS).map((s, i) => repairStep(s, `steps[${i}]`, from.frames)), alter = alterOf(a.alter).map(([i, s]) => [i, s && repairStep(s.kind === undefined || R.KINDS.includes(s.kind) ? s : no(`alter.${i + 1}.kind must be one of ${R.KINDS.join(", ")}`), `alter.${i + 1}`, from.frames)]), name = called(f, a, file, clip, "repaired");
			const { made } = await maker().run("repair", { recipe: again ? had : { from: { sha: file.sha, ext: file.ext }, volume: 0, steps: [] }, alter, steps, name }, await maker().gather(a.path, [from])); made[0].source = file.source; const more = { steps: made[0].data.steps.length }; if (a.try) return answer(a, f, { sounds: [row(made[0], more)] });
			return answer(a, f, await putIn(f, made, (l) => {
				if (a.copy) return placed(f.doc, l, made, put, () => more); if (!clip) return steppedIn(f, file, null, instead(f.doc, file, null, l[0]), made[0], more);
				const n = did(f.doc, E.addFile(f.doc, l[0])), x = did(n.doc, swapSound(n.doc, file.id, n.file, [clip])); return { doc: x.doc, rows: [row(made[0], { sound: n.file, clips: x.clips, ...more })] };
			}));
		},
		async match(a) {
			if ((a.clips === undefined) === (a.mix === undefined)) no("match needs either clips, or mix: true for the whole mix"); if (a.mix !== undefined) return toTarget(a); const f = open(a, true), ids = OP.pick(f.doc, "clips", a.clips, no), set = new Set(ids); if (ids.length > MOST.clips) no(`at most ${MOST.clips} clips at once`); if (typeof a.to === "string" && !["average", "first"].includes(a.to)) no("to must be average, first, or a loudness in LUFS");
			const { clips } = await measured(f, { clips: ids }, soundOf(f.doc).clips.filter((c) => set.has(c.id))), rows = clips.map(level), r = matchLoudness(f.doc, ids, { levels: Object.fromEntries(rows.map((m) => [m.clip, m.level])), peaks: Object.fromEntries(rows.map((m) => [m.clip, m.peak])), to: a.to ?? "average", ceiling: a.ceiling ?? -1 }); if (r.doc === f.doc && r.note) no(r.held?.length ? `${r.note} Ask for that, or press their peaks down with a compressor on their track: edit_animation {op:"sound",do:"addFx",track,kind:"comp"}` : r.note);
			const notes = r.note ? [r.note] : []; if (r.doc !== f.doc) notes.push(...await write(f, r.doc)); return answer(a, f, { ...r.doc === f.doc && { changed: false }, to: r.to, clips: rows.map((m) => ({ clip: m.clip, name: m.name, was: m.level, changed: r.moved[m.clip] ?? 0 })), notes });
		}
	};
	/** The whole mix to a loudness, by the master. */
	async function toTarget(a) {
		if (a.mix !== true) no("mix must be true"); if (typeof a.to !== "number") no("mix needs to: a loudness in LUFS, such as -14 for YouTube"); if (a.to > -5) no("to must be from -60 to -5 for a whole mix"); const f = open(a, true), { clips } = soundOf(f.doc), ceiling = a.ceiling ?? -1; if (!clips.length) no("this document has no sound yet"); if (ceiling < -12 || ceiling > 0) no("ceiling must be from -12 to 0 for a whole mix");
		const files = filesFor(f.doc, clips), { most, master, whole, truePeak, pressed } = await maker().run("target", { doc: { comp: { fps: f.doc.comp.fps, length: f.doc.comp.length }, sound: soundOf(f.doc) }, options: { to: a.to, ceiling }, bySha: Object.fromEntries(files.map((x) => [x.id, x.sha])) }, await maker().gather(f.path, files)), n1 = (v) => Math.round(v * 10) / 10 + 0;
		if (most !== undefined) no(`this mix can't be brought to ${a.to} LUFS with its peaks under ${ceiling} dB${most ? `; the loudest it came to is ${n1(most.whole)}. Ask for that, or make its loudest clips quieter first (match with clips)` : ""}`);
		const r = did(f.doc, E.setMaster(f.doc, master)), notes = pressed > 3 ? [`the limiter takes up to ${Math.round(pressed)} dB off the loudest moments for it; if that sounds squashed, ask for less, or make the loudest clips quieter first`] : []; if (master.limiter && master.ceiling < Math.min(ceiling, soundOf(f.doc).master.ceiling) - .005) notes.push(`the limiter holds samples and not the peaks between them, so its ceiling is set to ${master.ceiling} dB to keep the true peak under ${ceiling}`);
		if (r.doc !== f.doc) notes.push(...await write(f, r.doc)); return answer(a, f, { ...r.doc === f.doc && { changed: false }, mix: { whole: n1(whole), truePeak: n1(truePeak) }, master, notes });
	}
	const steppedIn = (f, file, clip, x, m, more) => { const u = clip ? { doc: x.doc, more, notes: [] } : undone(x.doc, file, x.file, more); return { doc: u.doc, rows: [row(m, { sound: x.file, clips: x.clips, ...u.more })], notes: [...x.note ? [x.note] : [], ...u.notes] }; };
	const level = (m) => ({ clip: m.clip, name: m.name, level: numberOf({ ...m, truePeak: m.truePeak }, fairWay(m)), peak: m.truePeak });
	const stepsOn = (f, a) => { if (a.steps === undefined && a.alter === undefined) no("give steps to add, or alter to change those it has"); const put = placeOf(f.doc, a); if (!a.copy && put) no("a place is only for copy: true; without it the sound stays where it is"); return { ...soundFor(f.doc, a), put }; };
	/** Whooshes made again for the animation as it is now: each keeps its clips, and those that lay on its swing go along with it. */
	async function changeWhooshes(a, f, files) {
		const wrong = files.find((x) => x.made?.by !== "whoosh"); if (wrong) no(`${wrong.name} is not a whoosh; several at a time works only for those`); if (!files.length) no("there are no whooshes in this document"); if (a.name !== undefined && files.length > 1) no("name is for one sound");
		const settings = settingsOf(a.settings), pre = await moves(f), groups = await slowly(WHOOSH.again(f.doc, files, { kind: a.kind, ...settings }, no, pre.anims)), all = whooshSwing(f.doc, groups.flatMap((g) => g.list)), nameOf = (id) => a.name ?? files.find((x) => x.id === id).name; for (const x of all) x.name = nameOf(x.file); const { made } = await maker().run("whoosh", { groups }); if (a.try) return answer(a, f, { sounds: made.map((m) => row(m, { at: sec(m.at) })), notes: pre.warnings });
		const r = await putIn(f, made, (l) => {
			let d = f.doc, moved = 0; const rows = l.map((record, i) => { const m = made[i], s = soundOf(d), on = s.clips.filter((c) => c.file === m.file && Math.abs(S.hitOf(s, c) - m.was) < 48).map((c) => c.id), x = did(d, putWhoosh(d, record, { hit: m.hit, replace: m.file })); d = x.doc; if (Math.abs(m.at - m.was) >= 48) for (const id of on) { d = did(d, E.placeHit(d, [id], m.at, { alone: true })).doc; moved++; } return row(m, { sound: x.file, at: sec(m.at), clips: x.clips }); });
			return { doc: d, rows, notes: moved ? [`${moved} ${moved === 1 ? "clip" : "clips"} moved along with the swing`] : [] };
		}); return answer(a, f, { ...r, notes: [...pre.warnings, ...r.notes] });
	}

	const text = z.string().min(1).max(200), num = z.number(), some = z.record(z.string(), z.unknown());
	tool("make_sound", `Make sounds and put them into an animation, a scene or a 2D project (written as edit_animation does; one call is one change). All is worked out on this PC. You can't hear them, so each answer has seconds, loudness (LUFS), peak (dB), hit (where it strikes, s), brightness (Hz), silence [before, after] (s). Echo and rooms such as a cave are effects on a track: edit_animation {op:"sound",do:"addFx",track,kind:"conv",space:2,mix:35}. do:
about {of?, find?}: what can be made and all it takes. Look here first.
look {path, follow?}: what moves, its swings, footsteps.
synth {path, kind, style?, sliders?, variations?, place}: hits, shots, magic, steps, interface … from nothing.
whoosh {path, follow?, kind?, only?}: one for each swing.
grains {path, sounds, ready?, place}: a new sound out of 1 to 3 of the document.
recipe {path, sound}, change {path, sound|clip, …}: how it was made; made again with changes.
edit, repair {path, sound|clip, steps}: cuts, fades, pitch, loops; hum, noise, clicks. It keeps its name; as it was it stays as "… before".
match {path, clips, to?}: clips equally loud. match {path, mix:true, to:-14}: the whole mix to that loudness.
place: t or times (s), frame or frames, track? (a new name makes one), atHit? (first true: the hit lies there), volume?. Without it the sound only waits in the document. try: true only makes and measures.`, {
		do: z.choice(Object.keys(TAKES)), path: pathSchema.optional(), of: z.choice([...Object.keys(ABOUT), "parameters", "effects"]).optional(), find: z.string().max(80).optional(), follow: z.string().min(1).max(120).optional().describe("What moves: \"fastest\" (first choice) or as look lists it"),
		sound: z.either([text, z.array(text).min(1).max(MOST.swings)]).optional().describe("Id or name of a sound of the document"), clip: z.string().min(1).max(24).optional(), sounds: z.either([text, z.array(text).min(1).max(3)]).optional(), clips: z.either([z.string().max(24), z.array(z.string().max(24)).min(1).max(MOST.clips), some]).optional().describe("Ids, \"all\", or {track}"),
		kind: z.string().max(40).optional(), style: z.string().max(40).optional(), from: text.optional(), recipe: some.optional(), sliders: some.optional().describe("{\"size\":80}: 0..100"), set: some.optional().describe("{\"l1.cut\":2500}"), dice: z.boolean().optional(), mutate: num.min(0).max(100).optional(), seed: num.int().min(0).max(999999999).optional(),
		variations: num.int().min(1).max(16).optional(), only: z.array(num.int().min(1).max(100000)).min(1).max(MOST.swings).optional(), ready: z.string().max(40).optional(), settings: some.optional(), steps: z.array(some).max(MOST.steps).optional(), alter: some.optional(), copy: z.boolean().optional().describe("true: a new sound beside the old one"), name: text.optional(),
		t: num.min(0).optional(), frame: num.min(0).optional(), times: z.array(num.min(0)).min(1).max(MOST.places).optional(), frames: z.array(num.min(0)).min(1).max(MOST.places).optional(), track: text.optional(), atHit: z.boolean().optional(), volume: num.min(-60).max(24).optional().describe("dB, of the clips"), to: z.either([z.string().max(20), num.min(-60).max(6)]).optional(), mix: z.boolean().optional(), ceiling: num.min(-60).max(6).optional(), try: z.boolean().optional()
	}, async (a) => ok(await plain(async () => { checked(a); return a.do === "about" ? about(a) : maker().turn(async () => DO[a.do](a)); }), "ask for fewer at once, or for one sound"), true);
	tool("measure_sound", "How loud a document's sound is, read only. Without more: the whole mix. clips (ids, \"all\" or {track}): each as it plays. track: what comes out of it. sound: one of the document as its file is, with its hits [s, strength] and what could be mended (hum, clicks, clipped). from, to (s): a part of the mix. whole, loudest (400 ms) and loudest3s in LUFS, range in LU, truePeak in dB, bands in dB of all its power, sides 1 mono .. -1 out of phase, lostInMono in dB; null: nothing to hear. Usual for a game's mix is -16 to -24, for YouTube -14: make_sound do match.", {
		path: pathSchema, clips: z.either([z.string().max(24), z.array(z.string().max(24)).min(1).max(MOST.clips), some]).optional(), track: text.optional(), sound: z.either([text, z.array(text).min(1).max(20)]).optional(), from: num.min(0).optional(), to: num.min(0).optional()
	}, async (a) => ok(await plain(() => maker().turn(async () => {
		const given = ["clips", "track", "sound"].filter((k) => a[k] !== undefined); if (given.length > 1) no(`give only one of ${given.join(", ")}`); const f = open(a), s = soundOf(f.doc), { length } = f.doc.comp; if ((a.clips !== undefined || a.sound !== undefined) && (a.from !== undefined || a.to !== undefined)) no("from and to are for the mix or a track");
		if (a.sound !== undefined) { const files = [...new Set([a.sound].flat().map((v) => OP.pick(f.doc, "sound", v, no)))].map((id) => s.files.find((x) => x.id === id)), { looked } = await maker().run("look", { files: files.map((x) => ({ sha: x.sha })) }, await maker().gather(a.path, files)); return { sounds: files.map((x, i) => ({ sound: x.id, name: x.name, ...x.made && { made: KINDS_OF[x.made.by] ?? x.made.by }, ...looked[i] })) }; }
		if (!s.clips.length) no("this document has no sound yet");
		if (a.clips !== undefined) { const ids = OP.pick(f.doc, "clips", a.clips, no), set = new Set(ids); if (ids.length > MOST.clips) no(`at most ${MOST.clips} clips at once`); const { clips } = await measured(f, { clips: ids }, s.clips.filter((c) => set.has(c.id))); return { clips: clips.map((m) => { const { clip, name, level: l, peak } = level(m), { clip: _c, name: _n, truePeak: _t, ...rest } = m; return { clip, name, level: l, peak, ...rest }; }) }; }
		const from = a.from ?? 0, to = a.to ?? length; if (!(from < to && to <= length)) no(`from and to must lie in the document, 0 to ${length} s`); const { mix } = await measured(f, { from, to, track: a.track === undefined ? null : OP.pick(f.doc, "track", a.track, no) }, s.clips); return a.track === undefined ? { mix } : { track: a.track, ...mix };
	})), "measure fewer clips at once"), true);
}
module.exports = { makeTools, TAKES, ABOUT };
