// Puts the effects of sound-more/ into the chain of sound-dsp.mjs. Whatever makes or measures sound imports this; a file of its own, because those effects are built from the parts of sound-dsp.mjs.
import { FX } from "./sound-fx.mjs";
import { addSound } from "./sound-dsp.mjs";
import { SOUNDS as DYNAMICS } from "./sound-more/dynamics.mjs";
import { SOUNDS as MOTION } from "./sound-more/motion.mjs";
import { SOUNDS as SPACE } from "./sound-more/space.mjs";
const more = { ...DYNAMICS, ...MOTION, ...SPACE }, first = ["eq", "lowcut", "highcut", "comp", "dist", "delay", "reverb", "width"];
for (const [kind, s] of Object.entries(more)) addSound(kind, s);
for (const kind of Object.keys(FX)) if (!more[kind] && !first.includes(kind)) throw new Error(`the effect ${kind} has no sound`);
