"use strict";
// The wave editor's part of Claude's op "sound" (docs/180-wave.md): what can be done to clips without working out a new sound. Steps on a sound itself need its samples: shared/sound-more/wave.mjs, `withSteps` and `render`.
const E = require("../../shared/sound-more/wave-edit.mjs");
module.exports = {
	does: (k) => { const inSound = k.time(0, k.S.LIMITS.frames / k.S.RATE); return {
		sliceClip: [{ clip: k.need(k.clip), places: k.need(k.list(inSound, 4000)), alone: k.bool }, (d, a) => E.sliceClip(d, a.clip, a.places, a)],
		sliceEven: [{ clip: k.need(k.clip), parts: k.need(k.whole(2, 1000)), alone: k.bool }, (d, a) => E.sliceEven(d, a.clip, a.parts, a)],
		loopClip: [{ clip: k.need(k.clip), from: inSound, to: inSound, fade: k.time(), until: k.time(), times: k.whole(1, 5000), alike: k.bool }, (d, { clip, ...o }) => E.loopClip(d, clip, o)]
	}; },
	describe: "Waveform: sliceClip{clip,places:[times in its sound]} cuts a clip there, sliceEven{clip,parts} into parts of one length, loopClip{clip,from?,to?,fade?,until (a time)|times (how often more),alike? (true: both ends sound the same, cross in a straight line)} goes on by repeating from..to of its sound (times in the sound), crossed over `fade` long."
};
