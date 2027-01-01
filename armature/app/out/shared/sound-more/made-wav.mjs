// The sound file of a sound that was made in the app (docs/180-contract.md): the window makes them (renderer/studio/sound-more/made.js), and for Claude the main program's worker does (main/sound-maker-worker.cjs).
import { LIMITS } from "../sound.mjs";
import { writeWav } from "../sound-wav.mjs";

const MOST = 500 * 1048576;
/** The WAV of a made sound: 24 bit, or 32 bit float when it goes above 0 dB, so nothing is cut off. What no maker should give is a fault and thrown. */
export function wavOf(channels) {
	if (!Array.isArray(channels) || channels.length < 1 || channels.length > 2 || !channels.every((c) => c instanceof Float32Array && c.length === channels[0].length)) throw new Error("a made sound needs one or two channels of the same length"); const n = channels[0].length;
	if (n < 1) throw new Error("There is nothing in this sound."); if (n > LIMITS.frames) throw new Error("This sound is longer than four hours.");
	let top = 0; for (const c of channels) for (let i = 0; i < n; i++) { const v = Math.abs(c[i]); if (!(v <= 1e6)) throw new Error("This sound has values that are no numbers, so it was not taken."); if (v > top) top = v; }
	const bits = top > 1 ? 32 : 24; if (n * channels.length * bits / 8 + 100 > MOST) throw new Error(`This sound would be larger than ${MOST / 1048576} MB, the most one sound can be. Make it shorter.`);
	return writeWav(channels, { bits });
}
