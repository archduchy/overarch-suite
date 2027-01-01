// Works out the sounds of the wave editor beside the window, so the window never stands still (docs/180-wave.md). A module worker; where none can be started the page calls `answer` itself.
import { createStates, Wrong } from "./wave.mjs";
import { findHits, peaks } from "../sound-hits.mjs";
import { findLoops } from "./wave-find.mjs";

const sounds = new Map(), states = createStates((sha) => sounds.get(sha));
/** { do: "sound", sha, channels } gives it a sound; { do: "render", recipe } -> { channels, frames, peaks, hits }; { do: "loops", recipe, …what to look for } -> { loops }; { do: "forget" }. */
export function answer(q) {
	if (q.do === "sound") { sounds.set(q.sha, { channels: q.channels, frames: q.channels[0].length }); return {}; } if (q.do === "forget") { sounds.clear(); states.clear(); return {}; }
	const a = states.at(q.recipe); if (q.do === "loops") return { loops: findLoops(a, q.look) }; if (q.do === "render") return { channels: a.channels, frames: a.frames, peaks: peaks(a), hits: findHits(a) }; throw new Error(`unknown question ${q.do}`);
}
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) self.onmessage = ({ data: q }) => { try { self.postMessage({ job: q.job, ...answer(q) }); } catch (e) { self.postMessage({ job: q.job, wrong: e.message, said: e instanceof Wrong }); } };
