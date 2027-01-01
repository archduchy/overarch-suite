// Makes the sounds of the synthesiser beside the window (docs/180-synth.md). In: { job, recipe, only, points }. Out: { job, result: { channels, frames, silent, outline } } or { job, wrong }. To stop one that is being made, synth.js ends the worker.
import { outline, render } from "../../../shared/sound-more/synth.mjs";

onmessage = ({ data: { job, recipe, only, points } }) => { let result; try { const r = render(recipe, { only }); result = { ...r, outline: outline(r.channels, points) }; } catch (e) { postMessage({ job, wrong: e.stack ?? String(e) }); return; } postMessage({ job, result }, [...result.channels.map((c) => c.buffer), result.outline.buffer]); };
