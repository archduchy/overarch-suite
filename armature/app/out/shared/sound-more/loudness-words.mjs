// What a measurement means, in plain words.
import { CEILING } from "./loudness.mjs";
import { shareUnder, phoneLoss } from "./spectrum.mjs";

const n1 = (v) => String(+v.toFixed(1)).replace("-", "−");
/** What a change in dB is called: "1.3 dB louder", "1.3 dB quieter". */
export const sayChange = (by) => `${n1(Math.abs(by))} dB ${by > 0 ? "louder" : "quieter"}`;
/** What brings the peak of a mix under the limit, from `helpFor` in loudness-run.mjs, where each number was measured. */
const helps = (h) => !h || h.ceiling === null ? h?.late ? `${h.on ? "Lower the limiter's ceiling" : "Switch the limiter on"} and measure again.` : "Turn the loudest tracks down." : h.on ? `Lower the limiter's ceiling to ${n1(h.ceiling)} dB.` : h.same ? "Switch the limiter on." : `Switch the limiter on and set its ceiling to ${n1(h.ceiling)} dB.`;
/** What to look at, the worst first: [{ kind, bad, text }]. `m`: { loud, spec } of a measurement, for a mix with `help`; `mix`: it is the whole mix, not one sound. */
export function warningsOf(m, { mix = false } = {}) {
	const { loud: l, spec: s } = m, out = [], say = (kind, bad, text) => out.push({ kind, bad, text }); if (l.peak === null) { say("silent", false, "Nothing is heard here."); return out; }
	if (l.cut) say("cut", true, `It is cut off at the top in ${l.cut === 1 ? "one place" : `${l.cut.toLocaleString("en-US")} places`}, which crackles. ${mix ? helps(m.help) : "Turn it down before the effect that drives it, or take a cleaner recording."}`);
	if (!l.cut && l.truePeak > 0) say("over", true, `Between its samples it goes ${n1(l.truePeak)} dB over the top, so it can crackle on some devices. ${mix ? helps(m.help) : `Bring the peak to ${n1(CEILING)} dB.`}`); else if (mix && !l.cut && l.truePeak > CEILING + .05) say("close", false, `Its peak is at ${n1(l.truePeak)} dB. Under ${n1(CEILING)} dB it stays clean after Roblox has made it smaller. ${helps(m.help)}`);
	const long = l.seconds >= 3 && l.whole !== null; if (long ? l.whole > -12 : l.loudest !== null && l.loudest > -7) say("loud", true, `It is very loud for a game (${long ? `${n1(l.whole)} LUFS as a whole` : `${n1(l.loudest)} LUFS in its loudest moment`}): beside other sounds in Roblox it will cover them. ${mix ? "Most games lie between −24 and −16." : "Turn it down, rather than everything else up."}`);
	const deep = shareUnder(s.power, 150), loss = phoneLoss(s.power); if (deep >= .9 && loss >= 4) say("deep", true, `${Math.round(deep * 100)}% of it lies below 150 Hz, so a phone plays almost nothing of it: there it is about ${n1(Math.min(60, loss))} dB quieter. Add something higher, a click or some grit.`); else if (loss >= 8) say("deep", false, `From a phone it seems about ${n1(Math.min(60, loss))} dB quieter, because most of it is deep.`);
	if (s.two && s.mono < -6) say("mono", true, `Its two sides work against each other: on one loudspeaker ${n1(Math.min(60, -s.mono))} dB of it are lost. Turn one side round, or make it narrower.`);
	if (mix && long && l.whole < -35) say("quiet", false, `It is quiet (${n1(l.whole)} LUFS). Players will turn their volume up, and then the next game is too loud.`);
	return out.sort((a, b) => b.bad - a.bad);
}
/** A level for a field: "−14.2", or a dash. */
export const sayLevel = (v) => v === null || v === undefined || v < -99 ? "–" : v.toFixed(1).replace("-", "−");
