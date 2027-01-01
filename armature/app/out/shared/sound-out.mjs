// What goes out of a document's sound as words and numbers (docs/130-contract.md, F): what Roblox needs for every hit, the list as CSV, the credits, names for files, and which WAVs there will be.
// Pure, for the window and the main program. Names and authors come from files and from Foley's index, so they are untrusted wherever they are written.
import { RATE, SILENT, soundOf, hitsOf, voicesOf, heard, gainOf } from "./sound.mjs";

const digits = (v, n) => { const t = Number(v.toFixed(n)); return String(t === 0 ? 0 : t); }, clean = (s) => String(s ?? "").replace(/[\s\0-\x1f\x7f\u2028\u2029]+/g, " ").trim();
/** A hit in Roblox's words: Sound.Volume (0 to 10, 1 = as it is), PlaybackSpeed (which there changes length and pitch together), pan -1 to 1. A sound that keeps its pitch at another speed can't be had there: its pitch wins, its length doesn't. */
export const robloxOf = (h) => ({ volume: Math.min(10, gainOf(h.volume)), speed: 2 ** (h.pitch / 12), pan: Math.max(-1, Math.min(1, h.pan / 100)) });
/** The same as a marker's Value: `volume=0.71;speed=1.06;pan=0`. */
export const noteOf = (h) => { const r = robloxOf(h); return `volume=${digits(r.volume, 3)};speed=${digits(r.speed, 4)};pan=${digits(r.pan, 2)}`; };
/** The hits between two samples as markers for an animation: [{ t (seconds of the document), name, note, sound: true }]. */
export const marksOf = (doc, { from, to }) => doc.sound ? hitsOf(doc).filter((h) => h.at >= from * RATE - .5 && h.at <= to * RATE + .5).map((h) => ({ t: h.at / RATE, name: clean(h.name).slice(0, 100) || "Sound", note: noteOf(h), sound: true })) : [];

const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])\s*(\.|$)/i;
/** Names Windows takes, each once: `(text) -> name`. */
export function namer() {
	const taken = new Set();
	return (text) => {
		let n = clean(text).replace(/[<>:"/\\|?*]/g, "-").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").slice(0, 80).replace(/[\ud800-\udbff]$/, "").replace(/^[. ]+|[. ]+$/g, "") || "Sound"; if (DEVICE.test(n)) n = `_${n}`;
		for (let k = 1; ; k++) { const name = k === 1 ? n : `${n} ${k}`; if (!taken.has(name.toLowerCase())) { taken.add(name.toLowerCase()); return name; } }
	};
}

/** One field of a CSV. A text that a spreadsheet would take for a formula gets an apostrophe in front. */
const field = (v) => { if (typeof v === "number") return digits(v, 6); let t = clean(v); if (/^[=+\-@]/.test(t)) t = `'${t}`; return /[",;]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
/** Rows as a CSV that Excel and Google Sheets open as it is: with the mark for UTF-8 in front. */
export const csvOf = (rows) => `\ufeff${rows.map((r) => r.map(field).join(",")).join("\r\n")}\r\n`;

const HEAD = ["marker", "sound", "time", "frame", "volume", "playback speed", "pan", "file", "source", "author", "license", "track", "starts", "roblox id"];
/** Every hit that can be heard between two times (seconds): times count from `from`, frames as in the timeline. */
export function listOf(doc, { from, to }) {
	const s = soundOf(doc), start = from * RATE;
	return hitsOf(doc).filter((h) => h.at >= start - .5 && h.at <= to * RATE + .5).map((h) => {
		const f = s.files.find((x) => x.id === h.file), r = robloxOf(h), t = s.tracks.find((x) => x.id === h.track);
		return [clean(h.name) || "Sound", f.name, (h.at - start) / RATE, Number((h.at * doc.comp.fps / RATE).toFixed(3)), r.volume, r.speed, r.pan, `${f.name}.${f.ext}`, f.source?.place ?? "", f.source?.author ?? "", f.source?.license ?? "", t.name, (h.start - start) / RATE, f.roblox ?? ""];
	});
}
export const listCsv = (doc, span) => csvOf([HEAD, ...listOf(doc, span)]);

/** The files that a clip plays, muted or not: what has to be credited. */
export function usedFiles(doc) {
	const s = soundOf(doc), ids = new Set(); for (const c of s.clips) if (c.file !== null) ids.add(c.file); else for (const r of s.patterns.find((p) => p.id === c.pattern)?.rows ?? []) if (r.file && r.steps.length) ids.add(r.file);
	return s.files.filter((f) => ids.has(f.id));
}
/** Who made the sounds, for a game's page or a video's description: first those that ask for it, then the others, last the ones nothing is known about. */
export function creditsOf(doc) {
	const named = new Set(), known = new Set(), open = new Set();
	for (const f of usedFiles(doc)) {
		const s = f.source, line = clean(s?.credit), rest = [s?.author ? `by ${clean(s.author)}` : "", clean(s?.url), clean(s?.license)].filter(Boolean);
		if (line) named.add(line); else if (rest.length) known.add(`"${clean(s.title) || clean(f.name)}" ${rest.join(", ")}`); else open.add(clean(f.name));
	}
	const part = (title, set) => set.size ? [title, ...[...set].sort((a, b) => a.localeCompare(b, "en")).map((l) => `- ${l}`), ""] : [];
	const all = [...part("Sounds", new Set([...named, ...known])), ...part("No source is known for", open)]; return `${[clean(doc.meta.name), "", ...all.length ? all : ["No sounds are used.", ""]].join("\r\n")}`;
}

/** The WAVs of `kind`: "wav" (the mix), "tracks" (each track that is heard) or "clips" (each clip that is heard). Samples; a clip is written whole when it touches the stretch. [{ name, title, only, from, to }]. */
export function wavsOf(doc, kind, { from, to }) {
	const s = soundOf(doc), a = Math.round(from * RATE), b = Math.max(a + 1, Math.round(to * RATE)), name = namer(), by = new Map(s.tracks.map((t) => [t.id, t])); if (kind === "wav") return [{ name: name(doc.meta.name), title: doc.meta.name, only: null, from: a, to: b }];
	const loud = (c) => !c.mute && heard(s, by.get(c.track)) && voicesOf(s, c, doc.comp.fps).some((v) => v.volume > SILENT), here = s.clips.filter((c) => c.at < b && c.at + c.length > a && loud(c));
	if (kind === "tracks") return s.tracks.filter((t) => here.some((c) => c.track === t.id)).map((t) => ({ name: name(t.name), title: t.name, only: { track: t.id }, from: a, to: b }));
	const called = (c) => c.name || s.files.find((f) => f.id === c.file)?.name || s.patterns.find((p) => p.id === c.pattern)?.name || "Sound";
	return here.sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1)).map((c) => ({ name: name(called(c)), title: called(c), only: { clip: c.id }, from: c.at, to: c.at + c.length }));
}
/** The tracks with clips in this part that get no WAV, and why, in words without a full stop; "" when there are none. */
export function leftOut(doc, { from, to }) {
	const s = soundOf(doc), a = from * RATE, b = to * RATE, all = { ...s, tracks: s.tracks.map((t) => ({ ...t, solo: false })) }, why = (t) => t.mute ? "muted" : heard(all, all.tracks.find((x) => x.id === t.id)) ? "another track is on solo" : "its bus is muted";
	const list = s.tracks.filter((t) => !heard(s, t) && s.clips.some((c) => c.track === t.id && !c.mute && c.at < b && c.at + c.length > a)).map((t) => `${t.name} (${why(t)})`); return list.length ? `Not exported: ${list.join(", ")}` : "";
}
/** The list beside the WAVs of a folder: where each one starts, counted from the start of what was exported. */
export const wavsCsv = (wavs, from) => csvOf([["file", "name", "starts", "starts at sample", "length"], ...wavs.map((w) => [`${w.name}.wav`, w.title, w.from / RATE - from, w.from - Math.round(from * RATE), (w.end ?? w.to - w.from) / RATE])]);

/** A WAV written while it is made: stereo, 16, 24 or 32 bit (32: floating point). `head` goes in front, `pack(left, right)` gives the bytes of a piece (16 bit with a little noise instead of rounding errors that follow the
 * sound), `sizes(frames)` what is written over the head in the end: [[place, bytes], …]. */
export function wavPieces(bits) {
	const float = bits === 32, w = bits / 8, fmt = float ? 18 : 16, long = 28 + fmt + (float ? 12 : 0), head = new Uint8Array(long), h = new DataView(head.buffer); let i = 0, r = 0x2f6e2b1;
	const word = (s) => { for (const c of s) h.setUint8(i++, c.charCodeAt(0)); }, u32 = (v) => { h.setUint32(i, v, true); i += 4; }, u16 = (v) => { h.setUint16(i, v, true); i += 2; };
	word("RIFF"); u32(0); word("WAVE"); word("fmt "); u32(fmt); u16(float ? 3 : 1); u16(2); u32(RATE); u32(RATE * 2 * w); u16(2 * w); u16(bits); if (float) { u16(0); word("fact"); u32(4); u32(0); } word("data"); u32(0);
	const next = () => { r ^= r << 13; r ^= r >>> 17; r ^= r << 5; return (r >>> 0) / 4294967296; }, four = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; };
	return {
		head,
		pack(left, right) {
			const n = left.length, out = new Uint8Array(n * 2 * w), d = new DataView(out.buffer); let at = 0;
			for (let k = 0; k < n; k++) for (const v of [left[k], right[k]]) {
				if (float) d.setFloat32(at, v, true); else if (bits === 24) { const x = Math.max(-8388608, Math.min(8388607, Math.round(v * 8388608))); d.setUint16(at, x & 0xffff, true); d.setInt8(at + 2, x >> 16); }
				else { const x = v * 32768, by = next() - next(); d.setInt16(at, Math.max(-32768, Math.min(32767, Number.isInteger(x) ? x : Math.round(x + by))), true); }
				at += w;
			}
			return out;
		},
		sizes: (frames) => [[4, four(long - 8 + frames * 2 * w)], ...float ? [[long - 12, four(frames)]] : [], [long - 4, four(frames * 2 * w)]]
	};
}
/** Whether a WAV of so many samples can be: 4 GB at most. */
export const wavFits = (frames, bits) => 58 + frames * bits / 4 <= 0xffffffff;
