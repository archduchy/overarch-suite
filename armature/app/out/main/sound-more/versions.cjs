"use strict";
// Claude's op "sound", the versions of a sound (docs/180-versions.md): many of one from a seed, as clips, one edit.
const V = require("../../shared/sound-more/versions.mjs"), { makeVersions } = require("../../shared/sound-more/versions-edit.mjs");
const does = ({ need, bool, number, whole, words, list, at, sound, clips }) => ({
	versions: [{ clips: need(clips), count: whole(1, V.MOST), seed: whole(0, 0xffffffff), linked: bool, ...Object.fromEntries(Object.entries(V.AMOUNTS).map(([k, [most]]) => [k, number(0, most)])), pool: list(sound, V.POOL), at, gap: number(0, 60), name: words(200) }, (d, { clips: ids, ...o }) => makeVersions(d, ids, o)]
});
const first = Object.entries(V.AMOUNTS).map(([k, [, v]]) => `${k} ${v}`).join(", ");
const describe = `Versions: versions{clips (all layers of ONE sound, such as the three clips of a punch),count? (1 to ${V.MOST}, first 6),seed? (the same seed gives the same versions),linked? (true: all layers change together),pitch? (half tones up and down),volume? (dB up and down),start? (ms early or late, each layer for itself),tone? (octaves darker or thinner),leave? (in how many % of the versions a layer is left out),pool? (other sounds a layer may be instead),at? (seconds, {frame} or {sample}; left out: behind everything on those tracks),gap? (seconds between them, first 0.5),name? ("Punch {n}")}: that many versions of it, one after the other, no two alike, each a group; the clips it was made from stay. First amounts: ${first}.`;
module.exports = { does, describe };
