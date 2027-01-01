"use strict";
// For Claude: clips made as loud as each other (op "sound", matchLoudness), and measuring for a tool that only reads. The op gets the measured numbers, because an op sees the document and not its sounds.
const { soundOf, RATE, LIMITS } = require("../../shared/sound.mjs"), { matchLoudness } = require("../../shared/sound-more/loudness-edit.mjs"), { measuredSlowly, helpFor } = require("../../shared/sound-more/loudness-run.mjs"), { warningsOf } = require("../../shared/sound-more/loudness-words.mjs"), { balanceOf } = require("../../shared/sound-more/spectrum.mjs");
const MOST = 200, round = (v) => typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) / 10 + 0 : null, pause = () => new Promise((r) => setImmediate(r));

/** The line for DO in sound-op.cjs. */
function does(k) {
	const level = k.number(-200, 60), one = k.inside({ clip: k.words(24), level: k.orNull(level), peak: k.orNull(level) }, ["clip", "level"]), to = { check: (v, at, c) => typeof v === "string" ? k.one(["average", "first"]).check(v, at, c) : k.number(-60, 6).check(v, at, c), get: (v) => v };
	return { matchLoudness: [{ measured: k.need(k.list(one, 20000)), to, ceiling: k.number(-60, 6) }, (d, a, x) => {
		const ids = a.measured.map((m) => m.clip), had = new Set(soundOf(d).clips.map((c) => c.id)), gone = ids.find((id) => !had.has(id)); if (gone !== undefined) x.refuse(`there is no clip ${JSON.stringify(gone)}`); if (new Set(ids).size !== ids.length) x.refuse("measured names a clip twice");
		return matchLoudness(d, ids, { levels: Object.fromEntries(a.measured.map((m) => [m.clip, m.level])), to: a.to ?? "average", peaks: Object.fromEntries(a.measured.map((m) => [m.clip, m.peak ?? null])), ceiling: a.ceiling ?? -1 });
	}] };
}
const describe = `Loudness: matchLoudness {measured:[{clip,level,peak?}],to?,ceiling?} changes only the volume of these clips until they are equally loud. level is what was measured for the clip (LUFS: loudest for effects under 3 s, whole for longer ones; null when silent), peak its true peak in dB. to: a number, "average" (first choice) or "first" (the first one named). No clip is raised so far that its peak passes ceiling (first choice -1). To normalise peaks, give the peaks as level and to:-1.`;

const numbers = (m) => ({ seconds: Math.round(m.seconds * 1000) / 1000, whole: round(m.whole), loudest: round(m.loudest), loudest3s: round(m.shortMost), range: round(m.range), truePeak: round(m.truePeak), clipped: m.cut });
const bandsOf = (power) => { const b = balanceOf(power); return b && Object.fromEntries(Object.entries(b).map(([id, v]) => [id, round(v)])); };
const told = (r, mix) => r ? { ...numbers(r.loud), bands: bandsOf(r.spec.power), sides: round(r.spec.together), lostInMono: round(-r.spec.mono), warnings: warningsOf(r, { mix }).map((w) => w.text) } : null;
/**
 * Only reads: how loud the mix is, a track of it, or each of some clips. `audio(fileId)` gives { channels, frames } or null, as for the mixer. o: { clips: ids, or nothing for the mix; track: id or nothing; from, to: seconds, first choice the whole document; stopped(): true gives up }.
 * Numbers: LUFS, LU and dB; null where there is nothing to hear.
 */
async function measure(doc, audio, { clips = null, track = null, from = 0, to = doc.comp.length, stopped = () => false } = {}) {
	const sound = soundOf(doc), { fps } = doc.comp, rest = async () => { await pause(); if (stopped()) throw new Error("stopped"); };
	if (clips) { if (clips.length > MOST) throw new Error(`at most ${MOST} clips at once`); const out = []; for (const id of clips) { const c = sound.clips.find((x) => x.id === id); if (!c) throw new Error(`there is no clip ${JSON.stringify(id)}`); out.push({ clip: id, name: c.name || sound.files.find((f) => f.id === c.file)?.name || "", ...told(await measuredSlowly({ what: "clip", sound, fps, id }, audio, rest), false) }); } return { clips: out }; }
	if (track && !sound.tracks.some((t) => t.id === track)) throw new Error(`there is no track ${JSON.stringify(track)}`); if (!(from >= 0 && to > from && to <= doc.comp.length)) throw new Error("the part has to lie in the document");
	const hear = (master) => measuredSlowly({ what: "mix", sound: { ...sound, master }, fps, from: from * RATE, to: to * RATE, track }, audio, rest), r = await hear(sound.master); if (r && !track) r.help = await helpFor(sound.master, r.loud, async (m) => (await hear(m)).loud);
	return { mix: told(r, !track) };
}
/**
 * Brings the whole mix to `to` LUFS with its true peak at or under `ceiling`, by the master's volume and its limiter: { master, whole, truePeak, pressed }, `pressed` how many dB the limiter takes off the loudest moment, or { most, … } when it can't be that loud.
 * The limiter holds samples and not what goes on between them, so its own ceiling is set lower until the true peak fits. Measured again after each change, for the limiter takes some of the loudness away again.
 */
async function toTarget(doc, audio, { to, ceiling = -1 }) {
	const sound = soundOf(doc), { fps, length } = doc.comp, { volume: [low, high] } = LIMITS, hear = async (master) => { const { loud } = await measuredSlowly({ what: "mix", sound: { ...sound, master: { ...sound.master, ...master } }, fps, from: 0, to: length * RATE, track: null }, audio, pause); return { whole: loud.whole, truePeak: loud.truePeak }; }, fit = (v) => Math.round(Math.min(high, Math.max(low, v)) * 100) / 100;
	const bare = await hear({ limiter: false }), from = sound.master.volume; if (bare.whole === null) throw new Error("there is nothing to hear in this mix"); const room = (v) => ceiling - bare.truePeak - (v - from); let volume = fit(from + to - bare.whole), { limiter, ceiling: top } = sound.master, best = null; if (room(volume) < 0) { limiter = true; top = ceiling; } // where nothing has to be held back, the limiter stays as it is
	for (let n = 0, slope = 1, was = null; n < 8; n++) {
		const master = { volume, limiter, ceiling: top }, r = await hear(master), off = to - r.whole, over = r.truePeak - ceiling; if (over <= 0 && (!best || r.whole > best.whole)) best = { master, ...r }; if (over <= 0 && Math.abs(off) <= .3) return { master, ...r, pressed: limiter ? Math.max(0, ceiling - top - room(volume)) : 0 };
		if (was && Math.abs(volume - was.volume) > .05) slope = Math.min(1, Math.max(.2, (r.whole - was.whole) / (volume - was.volume))); was = { volume, whole: r.whole }; if (over > 0) { top = Math.round((limiter ? top - over - .05 : ceiling) * 100) / 100; limiter = true; if (top < -24) break; } if (Math.abs(off) > .1) volume = fit(volume + off / slope);
	} return { most: best };
}
module.exports = { does, describe, measure, toTarget };
