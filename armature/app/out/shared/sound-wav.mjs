// WAV files read and written, and any rate made 48,000 (docs/130-contract.md, B). For both sides, pure. What a file says about itself is never trusted: every size is held against the bytes that are really there.
import { resample } from "./sound-dsp.mjs";

/** A file that can't be used; the message is a sentence for the owner. */
export class Refused extends Error { }
const no = (text) => { throw new Refused(text); };
const name4 = (d, i) => String.fromCharCode(d.getUint8(i), d.getUint8(i + 1), d.getUint8(i + 2), d.getUint8(i + 3));
/** How loud each speaker of a file with more than two channels is on the left and on the right, by the bits of its mask; the low effects channel is left out, as usual. */
const H = Math.SQRT1_2, SPEAKERS = [[1, 0], [0, 1], [H, H], [0, 0], [H, 0], [0, H], [H, 0], [0, H], [.5, .5], [H, 0], [0, H]];

/** Reads 8, 16, 24 and 32 bit, float of 32 and 64 bit, also "extensible" and RF64. -> { rate, channels: 1 or 2 Float32Array, was: how many channels the file has }. More than two are mixed to two. */
export function readWav(bytes) {
	const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = d.byteLength;
	if (n < 12 || !["RIFF", "RF64"].includes(name4(d, 0)) || name4(d, 8) !== "WAVE") no("This is not a WAV file.");
	let fmt = null, from = -1, size = 0, big = null;
	for (let i = 12; i + 8 <= n;) {
		const id = name4(d, i), long = d.getUint32(i + 4, true), at = i + 8;
		if (id === "ds64" && at + 16 <= n) big = Number(d.getBigUint64(at + 8, true));
		if (id === "fmt ") {
			if (long < 16 || at + long > n) no("This WAV file is damaged: what it says about its format is cut off.");
			let kind = d.getUint16(at, true); const channels = d.getUint16(at + 2, true), rate = d.getUint32(at + 4, true), step = d.getUint16(at + 12, true), bits = d.getUint16(at + 14, true); let mask = 0;
			if (kind === 0xfffe) { if (long < 40) no("This WAV file is damaged: what it says about its format is cut off."); mask = d.getUint32(at + 20, true); kind = d.getUint16(at + 24, true); }
			fmt = { kind, channels, rate, step, bits, mask };
		}
		if (id === "data") { from = at; size = long === 0xffffffff && big !== null ? big : long; size = Math.min(size, n - at); break; }
		i = at + long + (long & 1);
	}
	if (!fmt) no("This WAV file is damaged: it doesn't say what format it has."); if (from < 0) no("This WAV file has no sound in it.");
	const { kind, channels: c, rate, step, bits, mask } = fmt;
	if (kind !== 1 && kind !== 3) no("This WAV file is packed in a way Armature can't read. Save it as plain PCM."); if (c < 1 || c > 64) no("This WAV file is damaged: its number of channels makes no sense."); if (rate < 1000 || rate > 768000) no("This WAV file is damaged: its sample rate makes no sense.");
	if (!(kind === 1 ? [8, 16, 24, 32] : [32, 64]).includes(bits) || step !== c * bits / 8) no(`This WAV file has ${bits} bits a sample, which Armature can't read.`);
	const frames = Math.floor(size / step), w = bits / 8; if (frames < 1) no("This WAV file has no sound in it."); if (frames / rate > 3600 * 4) no("This sound is longer than four hours.");
	const get = kind === 3 ? bits === 32 ? (i) => d.getFloat32(i, true) : (i) => d.getFloat64(i, true) : bits === 8 ? (i) => (d.getUint8(i) - 128) / 128 : bits === 16 ? (i) => d.getInt16(i, true) / 32768 : bits === 24 ? (i) => (d.getUint8(i) | d.getInt16(i + 1, true) << 8) / 8388608 : (i) => d.getInt32(i, true) / 2147483648;
	const read = (ch, out, gain) => { for (let k = 0, i = from + ch * w; k < frames; k++, i += step) { const v = get(i); if (v > -1e6 && v < 1e6) out[k] += v * gain; } }; // NaN and endless values of a damaged float file become silence
	const channels = Array.from({ length: Math.min(2, c) }, () => new Float32Array(frames));
	if (c <= 2) channels.forEach((o, ch) => read(ch, o, 1));
	else { const places = []; for (let b = 0; b < 32 && places.length < c; b++) if (mask >>> b & 1) places.push(b); for (let ch = 0; ch < c; ch++) { const g = places.length === c ? SPEAKERS[places[ch]] ?? [H, H] : ch < 2 ? [1 - ch, ch] : ch % 2 ? [0, H] : [H, 0]; if (g[0]) read(ch, channels[0], g[0]); if (g[1]) read(ch, channels[1], g[1]); } }
	return { rate, channels, was: c };
}

/** The same sound at 48,000: as many frames as round(n * 48000 / rate), so its length is the same wherever it is opened. */
export const toRate = (channels, rate) => rate === 48000 ? channels : resample(channels, rate / 48000, Math.max(1, Math.round(channels[0].length * 48000 / rate)));

/** A WAV file at 48,000. 16 and 24 bit are whole numbers, 32 is float. 16 bit gets dither, always the same, but not where a sample fits exactly: silence stays silent and what came from 16 bit comes out as it was. */
export function writeWav(channels, { bits = 24, cues = [], rate = 48000 } = {}) {
	const c = channels.length, n = channels[0].length, w = bits / 8, size = n * c * w, float = bits === 32, text = new TextEncoder(), names = cues.map((q) => text.encode(String(q.name ?? "").replace(/\0/g, "").slice(0, 200)));
	const fmt = float ? 18 : 16, even = (x) => x + (x & 1), list = names.reduce((a, b) => a + 8 + even(4 + b.length + 1), 4), extra = cues.length ? 8 + 4 + 24 * cues.length + 8 + list : 0, all = 12 + 8 + fmt + (float ? 12 : 0) + 8 + even(size) + extra;
	if (all > 0xffffffff) no("This would be larger than a WAV file can be (4 GB). Choose fewer bits or a shorter stretch.");
	const out = new Uint8Array(all), d = new DataView(out.buffer); let i = 0; const word = (s) => { for (const x of s) d.setUint8(i++, x.charCodeAt(0)); }, u32 = (v) => { d.setUint32(i, v, true); i += 4; }, u16 = (v) => { d.setUint16(i, v, true); i += 2; };
	word("RIFF"); u32(all - 8); word("WAVE"); word("fmt "); u32(fmt); u16(float ? 3 : 1); u16(c); u32(rate); u32(rate * c * w); u16(c * w); u16(bits); if (float) { u16(0); word("fact"); u32(4); u32(n); } word("data"); u32(size);
	if (float) for (let k = 0; k < n; k++) for (let ch = 0; ch < c; ch++, i += 4) d.setFloat32(i, channels[ch][k], true);
	else if (bits === 24) for (let k = 0; k < n; k++) for (let ch = 0; ch < c; ch++, i += 3) { const v = Math.max(-8388608, Math.min(8388607, Math.round(channels[ch][k] * 8388608))); d.setUint16(i, v & 0xffff, true); d.setInt8(i + 2, v >> 16); }
	else { let r = 0x2f6e2b1; const next = () => { r ^= r << 13; r ^= r >>> 17; r ^= r << 5; return (r >>> 0) / 4294967296; }; for (let k = 0; k < n; k++) for (let ch = 0; ch < c; ch++, i += 2) { const v = channels[ch][k] * 32768, by = next() - next(); d.setInt16(i, Math.max(-32768, Math.min(32767, Number.isInteger(v) ? v : Math.round(v + by))), true); } }
	if (size & 1) i++;
	if (cues.length) {
		word("cue "); u32(4 + 24 * cues.length); u32(cues.length); cues.forEach((q, k) => { const at = Math.max(0, Math.min(n, Math.round(q.at))); u32(k + 1); u32(at); word("data"); u32(0); u32(0); u32(at); });
		word("LIST"); u32(list); word("adtl"); names.forEach((b, k) => { word("labl"); u32(4 + b.length + 1); u32(k + 1); out.set(b, i); i += even(4 + b.length + 1) - 4; });
	}
	return out;
}
