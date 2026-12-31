// Play is pressed while ready() is still at work, as right after a document is opened: after 50 ms, at once, after 300 and 800 ms, each time with a player of its own; only the first one finds the browser's sound service asleep.
// It has to play, on one output only; how long that takes and how long the window is held up is noted. Into nothing (sinkId none), never a sound.
const AFTER = [50, 0, 300, 800];
const { BEAT } = require("./lib-play.cjs");
module.exports = async (h) => {
	const got = await h.js(`(async () => {
		const out = [], nap = (ms) => new Promise((r) => setTimeout(r, ms)), at = (f) => import(new URL(f, location.href).href), T = () => performance.now(), P = await at("./studio/sound-play.js"), S = await at("../shared/sound.mjs"), doc = { comp: { fps: 30 }, sound: S.soundOf({}) };
		${BEAT}
		const Real = window.AudioContext; let all = []; window.AudioContext = class extends Real { constructor(o) { const t = T(); super(o); all.push({ c: this, made: T() - t }); } }; await nap(300);
		for (const after of ${JSON.stringify(AFTER)}) {
			all = []; const p = P.createPlayer({ quiet: true }); p.ready(); if (after) await nap(after); const was = p.state, s0 = T(); let call; const held = await beat.held(async () => { p.start({ doc, from: 0, speed: 1, loop: null }); call = T() - s0; while (!p.now() && p.state !== "failed" && T() - s0 < 8000) await nap(2); }), first = T() - s0; await nap(400);
			const r = { after, was, first, call, held, made: all[0]?.made, outputs: all.length, on: all.at(-1)?.c.state, plays: p.playing && p.now()?.sample > 9600, why: p.why }; p.close(); await nap(100); r.left = all.filter((x) => x.c.state !== "closed").length; out.push(r);
		}
		beat.end(); window.AudioContext = Real; return out;
	})()`); h.note(got);
	for (const r of got) { h.check(`Play ${r.after} ms after ready(): it plays, on one output, and none is left`, r.plays && r.outputs === 1 && r.on === "running" && r.left === 0 && r.why === "", r); h.note(`play ${r.after} ms after ready() (${r.was}): the first sound after ${r.first.toFixed(0)} ms, the window held up for ${r.held.toFixed(0)} ms`); }
};
