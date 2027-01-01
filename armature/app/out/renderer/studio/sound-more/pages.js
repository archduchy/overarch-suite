// Which pages the places of sound-more.js hold, in order, and who adds lines to the menu of a clip. Each area joins with one import and one entry here (docs/180-contract.md); only the lead writes this file.
import { SYNTH, clipLines as synthLines } from "./synth.js";
import { whooshPage, clipLines as whooshLines } from "./whoosh.js";
import { page as grains, clipLines as grainLines } from "./grains.js";
import { PAGE as lines, clipLines as lineLines } from "./lines.js";
import { versions, clipLines as versionLines } from "./versions.js";
import { distance } from "./distance.js";
import { loudnessMenu, loudnessPage } from "./loudness.js";
import { spectrumPage } from "./spectrum.js";
import { page as wave, clipLines as waveLines } from "./wave.js";
import { clipLines as repairLines, spectrogram } from "./spectrogram.js";
import { PAGE as recording } from "./recording.js";
import { clipLines as bounceLines } from "./bounce.js";
export const PAGES = { make: [SYNTH, whooshPage, grains, recording], measure: [loudnessPage, spectrumPage, versions, distance], editor: [wave, spectrogram, lines], clip: [waveLines, repairLines, lineLines, versionLines, synthLines, whooshLines, grainLines, bounceLines, loudnessMenu] };
