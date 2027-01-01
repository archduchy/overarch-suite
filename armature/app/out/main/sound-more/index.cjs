"use strict";
// What the sound design areas add to Claude's op "sound" (docs/180-contract.md): each file gives { does(k) -> the lines for DO in sound-op.cjs, describe: text }, `k` being the kinds of arguments there. Only the lead writes this file.
const [VERSIONS, LOUDNESS, WAVE, REPAIR, WHOOSH] = [require("./versions.cjs"), require("./loudness.cjs"), require("./wave.cjs"), require("./repair.cjs"), require("./whoosh.cjs")], AREAS = [VERSIONS, LOUDNESS, WAVE, REPAIR, WHOOSH];
module.exports = { does: (k) => Object.assign({}, ...AREAS.map((a) => a.does(k))), describe: AREAS.map((a) => a.describe).join("\n"), clips: [LOUDNESS, WAVE, REPAIR].map((a) => a.describe).join("\n"), versions: VERSIONS.describe, motion: WHOOSH.describe };
