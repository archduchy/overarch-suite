"use strict";
// Claude's op "sound", repaired sounds (docs/180-repair.md): what is an edit of the document alone. Making a repair needs the sound itself and is a tool of its own, wired by the lead.
const E = require("../../shared/sound-more/repair-edit.mjs");
const does = (k) => ({ original: [{ ...k.some, ...k.few }, (d, a) => E.original(d, a.clips, { alone: a.alone })] });
const describe = `Repaired sounds (made in the spectrogram): original {clips, alone?} lets clips with a repaired sound play the original again, when the document still has it. Nothing moves.`;
module.exports = { does, describe };
