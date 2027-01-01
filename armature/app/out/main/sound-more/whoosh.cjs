"use strict";
// What Claude can do by the picture's own motion (docs/180-whoosh.md): lines that follow a limb, sounds on footsteps and on swings. How poses are looked at comes from the main process: `connect({ poseAt, poseToWorld, holds, sceneAt })`, once;
// a scene also needs its animations: `withAnims(anims, fn)` round the ops that are applied to it. `looking`, `planning` and `again` are for the tool that renders (main/make-tools.cjs; not part of the op, for an op can't write a sound file):
// generators, so that the main program can do other things in between, with a scene's animations in `find`. `look` and `make` run them through.
const P = require("../../shared/sound-more/path.mjs"), E = require("../../shared/sound-more/whoosh-edit.mjs"), W = require("../../shared/sound-more/whoosh.mjs"), { RATE } = require("../../shared/sound.mjs");
let rig = null, anims = () => null;
const connect = (at) => { rig = { ...at, anims: (src) => anims(src) }; };
/** While `fn` runs, a scene's characters are found in here: src -> their document, or null. */
function withAnims(find, fn) { const was = anims; anims = find; try { return fn(); } finally { anims = was; } }

const ready = (refuse) => rig ?? refuse("the motion can't be read here"), word = (s) => s.toLowerCase();
const rigOf = (refuse, find) => find ? { ...ready(refuse), anims: find } : ready(refuse);
/** A point by its id, its name or "fastest". */
function* pointing(doc, name, refuse, own) {
	const all = P.pointsOf(doc, own); if (!all.length) refuse("nothing in it moves by itself, or its characters are missing"); if (word(name) === "fastest") return (yield* P.surveying(doc, own, all)).reduce((a, b) => b.speed > a.speed ? b : a);
	return all.find((p) => p.id === name) ?? all.find((p) => word(p.id) === word(name) || word(p.text) === word(name)) ?? refuse(`there is no ${JSON.stringify(name).slice(0, 80)} that moves; there are fastest, ${all.slice(0, 30).map((p) => p.id).join(", ")}`);
}
function* moving(doc, p, own) { return P.motionOf(yield* P.tracing(doc, own, [p]), p.id) ?? null; }
/** Footsteps and landings: { list, why }, `why` in words when there are none. */
function* stepping(doc, layer, own) { const feet = P.feetOf(doc, own, layer ?? null), t = feet.length ? yield* P.tracing(doc, own, feet) : null, list = t ? P.contacts(t, feet) : []; return { list, why: list.length ? "" : P.whyNone(t, feet) }; }
const pointOf = (doc, name, refuse) => P.through(pointing(doc, name, refuse, ready(refuse))), motion = (doc, p) => P.through(moving(doc, p, rig)), steps = (doc, layer, only, refuse) => { const { list, why } = P.through(stepping(doc, layer, ready(refuse))), l = list.filter((s) => !only || s.kind === only); return l.length ? l : refuse(list.length ? `there is no ${only === "step" ? "footstep" : only} in it, only ${list.length} ${only === "step" ? "landing" : "footstep"}${list.length === 1 ? "" : "s"}` : `no footsteps: ${why}. Give the times yourself, with addClip at each`); };

const does = ({ need, one, number, words, list, track, sound, clips, at, LINED, inside }) => {
	const what = { clips, sound, track, between: list(at, 2, 2), byStrength: number(0, 1), varyEach: inside({ pitch: number(0, 24), volume: number(0, 24) }) };
	const put = (d, a, x, moments) => {
		if ((a.clips === undefined) === (a.sound === undefined)) x.refuse("give either clips (copies of them) or sound (new clips)"); if (a.clips && a.track !== undefined) x.refuse("track goes with sound, not with clips"); const l = a.between ? E.between(moments, ...a.between) : moments; if (!l.length) x.refuse("there is no such moment in this stretch");
		return E.placeOnMoments(d, a.clips ?? { file: a.sound, track: a.track ?? null }, l, { byStrength: a.byStrength, vary: a.varyEach });
	};
	return {
		lineFromMotion: [{ target: LINED, follow: need(words(120)), key: need(one(Object.keys(E.LINES))), by: one(Object.keys(E.FOLLOWS)), low: number(-100, 20000), high: number(-100, 20000), curve: number(.1, 10), between: list(at, 2, 2) }, (d, { target, follow, between, ...a }, x) => E.lineFromMotion(d, target, motion(d, pointOf(d, follow, x.refuse)), { ...a, from: between?.[0], to: between?.[1] })],
		placeOnSteps: [{ ...what, layer: words(40), only: one(["step", "landing"]) }, (d, a, x) => put(d, a, x, steps(d, a.layer, a.only, x.refuse))],
		placeOnSwings: [{ ...what, follow: need(words(120)) }, (d, a, x) => { const m = motion(d, pointOf(d, a.follow, x.refuse)); return put(d, a, x, m ? P.swings(m).map((s) => ({ at: s.peak, speed: s.speed })) : []); }]
	};
};
const describe = `By the picture's own motion: lineFromMotion{clip|track,follow,key:"volume"|"pan"|"pitch" (clips)|"filter" (a High Cut, added when there is none),by?:"speed"|"height"|"side",low?,high? (the values at the least and the most, in dB, percent, half tones or Hz),curve? (above 1: only fast counts),between?:[from,to]} draws the line from how a point moves; follow is "fastest" or a point: "Right Arm" (the hand), "Left Leg" (the foot), "Head", "Torso", "Weapon" (its tip), in a scene "p1/Right Arm" or the id of a layer, in a 2D project the id of a layer. placeOnSteps{clips (copies)|sound,track?,layer? (one character of a scene),only?:"step"|"landing",between?,byStrength? (0..1: how much softer the soft ones are),varyEach?:{pitch,volume}} puts the hit of a sound on every footstep and landing (feet that never leave the ground: where each leg is furthest forward); placeOnSwings{clips|sound,track?,follow,between?,byStrength?,varyEach?} on the fastest moment of every swing. Example: {op:"sound",do:"placeOnSteps",sound:"Footstep",track:"Steps",varyEach:{pitch:1,volume:2}}.`;

const thrown = (t) => { throw new Error(t); }, known = (k, refuse) => Object.hasOwn(W.KINDS, k) ? k : refuse(`kind must be ${Object.keys(W.KINDS).join(", ")}`);
/** For a tool that looks: what moves, the swings of one point, footsteps. Times in seconds, speeds in studs a second. */
function* looking(doc, follow = "fastest", refuse = thrown, find = null) {
	const own = rigOf(refuse, find), sec = (n) => Number((n / RATE).toFixed(4)), p = yield* pointing(doc, follow, refuse, own), m = yield* moving(doc, p, own), all = (yield* P.surveying(doc, own)).filter((x) => x.speed >= P.SWING.least).sort((a, b) => b.speed - a.speed).slice(0, 40).map((x) => ({ follow: x.id, name: x.text, fastest: Number(x.speed.toFixed(1)) })), { list: feet, why } = yield* stepping(doc, null, own);
	return { moving: all, follow: p.id, kind: W.kindFor(p), swings: m ? P.swings(m).map((s, i) => ({ n: i + 1, start: sec(s.start), fastest: sec(s.peak), end: sec(s.end), speed: Number(s.speed.toFixed(1)) })) : [], steps: feet.map((s) => ({ t: sec(s.at), foot: s.foot, kind: s.kind, speed: Number(s.speed.toFixed(1)) })), says: why ? `No footsteps: ${why}. Give the times yourself (synth takes times:[…]).` : feet.some((s) => s.stride) ? "Feet here stay on the ground, so a step is where that leg is furthest forward." : "" };
}
/** The whooshes for the swings `only` (numbers from 1; left out: all) of a point, still without a sound: { motion, list: [{ n, name, at, data }] }, `at` the fastest moment on the timeline; W.rendering(data, motion) makes the sound. */
function* planning(doc, { follow = "fastest", kind, only, ...settings } = {}, refuse = thrown, find = null) {
	const own = rigOf(refuse, find), p = yield* pointing(doc, follow, refuse, own), m = yield* moving(doc, p, own), list = m ? P.swings(m) : [], k = known(kind ?? W.kindFor(p), refuse); if (!list.length) refuse(`${p.text} makes no swing that is fast enough`);
	const top = Math.max(...list.map((s) => s.speed)), chosen = only === undefined ? list : only.map((n) => list[n - 1] ?? refuse(`there is no swing ${n}; there are ${list.length}`));
	return { motion: m, list: chosen.map((s) => { const n = list.indexOf(s) + 1; return { n, name: `${W.KINDS[k].text} ${n}`, at: s.peak, data: W.read({ ...W.recipe(p.id, { ...W.first(k), ...settings }, m, s, top), ...settings }, refuse) }; }) };
}
/** Whooshes of a document (`files`, their records) for the animation as it is now, with other settings when they are given: [{ motion, list: [{ file, was, at, data }] }], one for each point, `was` the fastest moment they were made for. Another `kind` begins with that kind's own settings. */
function* again(doc, files, { kind, ...settings } = {}, refuse = thrown, find = null) {
	const own = rigOf(refuse, find), by = new Map(), out = []; for (const f of files) { const r = W.read(f.made?.data ?? null, (t) => refuse(`${f.name}: ${t}`)); by.set(r.point, [...by.get(r.point) ?? [], { f, r }]); }
	for (const [point, l] of by) {
		const m = yield* moving(doc, yield* pointing(doc, point, refuse, own), own), swings = m ? P.swings(m) : [], now = swings.length ? W.allNow(l.map((x) => x.r), m, swings) : [], top = Math.max(...swings.map((s) => s.speed));
		out.push({ motion: m, list: l.map(({ f, r }, i) => { const to = now[i]?.swing ?? refuse(`${f.name}: the swing it was made for is gone`), { start: _a, peak, end: _b, speed: _c, top: _d, shape: _e, point: _p, ...had } = r, next = { ...had, ...kind === undefined ? {} : { ...W.first(known(kind, refuse)), seed: had.seed }, ...settings }; return { file: f.id, was: peak, at: to.peak, data: W.read({ ...W.recipe(point, next, m, to, top), ...settings }, refuse) }; }) });
	}
	return out;
}
const look = (doc, follow, refuse = thrown) => P.through(looking(doc, follow, refuse));
/** The sounds too: [{ name, channels, frames, hit, at, by, version, data }] as hub.made takes them. */
function make(doc, asked, refuse = thrown) { const { motion: m, list } = P.through(planning(doc, asked, refuse)); return list.map(({ name, at, data }) => { const r = P.through(W.rendering(data, m)); return { name, channels: r.channels, frames: r.frames, hit: r.hit, at, by: "whoosh", version: W.VERSION, data }; }); }
module.exports = { does, describe, connect, withAnims, looking, planning, again, look, make };
