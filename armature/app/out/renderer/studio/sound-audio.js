// The sounds of a document in memory, ready to be drawn and played (docs/130-contract.md, B). This file never reads from the disk: the hub (sound.js) brings the bytes. A sound is known by its fingerprint, so the same file in
// two documents is there once. The work is done beside the window (sound-worker.js); when that can't start, here.
import { LIMITS } from "../../shared/sound.mjs";

const all = new Map(), told = new Set(), jobs = new Map(), WAIT = Object.freeze({ state: "loading", why: "" }); let worker = null, count = 0;
const tell = (sha) => { for (const fn of [...told]) fn(sha); }, set = (sha, a) => { all.set(sha, a); tell(sha); };

/** What is known of a sound's file: { state: "ready" | "loading" | "missing" | "wrong", why, frames, channels: [Float32Array, …], peaks, hits }. */
export const audioFor = (file) => all.get(file.sha) ?? WAIT;
/** Tells fn(sha) whenever that changes. Gives back how to stop it. */
export const onAudio = (fn) => { told.add(fn); return () => told.delete(fn); };
/** The file isn't there, or can't be read from the disk. */
export const missing = (sha, why = "The file is not where it was.") => { if (all.get(sha)?.state !== "ready") set(sha, { state: "missing", why }); };
/** Nothing is known of it any more: it is asked for again. */
export const forget = (sha) => { if (all.delete(sha)) tell(sha); };
/** Lets go of everything, and of the worker. */
export function release() { all.clear(); if (worker) worker.terminate(); worker = null; for (const j of jobs.values()) j.no(new Error("It was let go before it was read.")); jobs.clear(); }

// ---- beside the window
const here = async (what) => (await import("./sound-worker.js")).finish(what);
function start() {
	let w; try { w = new Worker(new URL("./sound-worker.js", import.meta.url), { type: "module" }); } catch (e) { console.warn(`Sounds are read in the window itself, because no worker could be started: ${e.message}`); return worker = false; }
	/** It didn't start, or it fell over: what it had to do is done here. */
	w.onerror = (e) => { e.preventDefault?.(); console.warn(`Sounds are read in the window itself, because the worker for them failed: ${e.message || "it could not be loaded"}`); w.terminate(); if (worker === w) worker = false; for (const [k, j] of [...jobs]) if (j.w === w) { jobs.delete(k); here(j.what()).then(j.yes, j.no); } };
	w.onmessage = ({ data: d }) => { if (d.do !== "file") return; const j = jobs.get(d.job); if (!j) return; jobs.delete(d.job); if (d.audio) j.yes(d.audio); else j.no(Object.assign(new Error(d.wrong), { refused: d.refused })); }; return worker = w;
}
/** Has a sound finished: `what()` gives the bytes of a WAV, or channels and their rate. They are copied, so they are still there when the worker fails. */
const work = (what) => { const w = worker ?? start(); return w === false ? here(what()) : new Promise((yes, no) => { const job = ++count; jobs.set(job, { w, what, yes, no }); w.postMessage({ do: "file", job, ...what() }); }); };

// ---- the rate a file has
const text = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n)), MP3 = [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]], ADTS = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const find = (b, word, from, to) => { const w = [...word].map((c) => c.charCodeAt(0)); for (let i = from, e = Math.min(to, b.length) - w.length; i <= e; i++) if (w.every((c, k) => b[i + k] === c)) return i; return -1; };
/** Read from its first bytes, so it is decoded at its own rate and its length is the same on every computer. null: nothing sensible is said. */
export function rateIn(b) {
	const d = new DataView(b.buffer, b.byteOffset, b.byteLength), n = b.length, fine = (r) => r >= 3000 && r <= 384000 ? r : null; if (n < 64) return null; let i = 0;
	if (text(b, 0, 3) === "ID3") i = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | b[9] & 127); if (i + 64 > n) return null;
	if (text(b, i, 4) === "fLaC") return fine(d.getUint32(i + 18) >>> 12);
	if (text(b, 0, 4) === "OggS") { if (find(b, "OpusHead", 0, 400) >= 0) return 48000; const v = find(b, "\x01vorbis", 0, 400); if (v >= 0 && v + 16 <= n) return fine(d.getUint32(v + 12, true)); const f = find(b, "fLaC", 0, 400); return f >= 0 && f + 22 <= n ? fine(d.getUint32(f + 18) >>> 12) : null; }
	if (text(b, 4, 4) === "ftyp") { const tail = Math.max(0, n - (1 << 22)), a = find(b, "mp4a", 0, 1 << 20), m = a >= 0 ? a : find(b, "mp4a", tail, n); return m >= 0 && m + 32 <= n ? fine(d.getUint16(m + 28)) : null; }
	for (const e = Math.min(n - 4, i + 65536); i < e; i++) {
		if (b[i] !== 255 || (b[i + 1] & 224) !== 224) continue; const kind = b[i + 1] >> 3 & 3, layer = b[i + 1] >> 1 & 3, k = b[i + 2] >> 2;
		if (layer === 0 && (b[i + 1] & 246) === 240) { if (ADTS[k & 15]) return ADTS[k & 15]; } else if (kind !== 1 && layer !== 0 && (k & 3) !== 3 && b[i + 2] >> 4 !== 15 && b[i + 2] >> 4 !== 0) return MP3[kind][k & 3];
	}
	return null;
}
const isWav = (b) => b.length >= 12 && ["RIFF", "RF64"].includes(text(b, 0, 4)) && text(b, 8, 4) === "WAVE", READS = [8000, 96000], NOT = (ext) => `This ${ext.toUpperCase()} file can't be read: it is damaged, or it isn't a sound.`;
async function decode(bytes, ext) {
	const rate = Math.min(READS[1], Math.max(READS[0], rateIn(bytes) ?? 48000)), ctx = new OfflineAudioContext(1, 1, rate); let got;
	try { got = await ctx.decodeAudioData(bytes.slice().buffer); } catch (e) { throw Object.assign(new Error(NOT(ext)), { cause: e, refused: true }); }
	if (got.length === 0) throw Object.assign(new Error(`This ${ext.toUpperCase()} file has no sound in it.`), { refused: true }); if (got.length / rate * 48000 > LIMITS.frames) throw Object.assign(new Error("This sound is longer than four hours. Cut it into parts first."), { refused: true });
	const channels = Array.from({ length: Math.min(2, got.numberOfChannels) }, (_, i) => got.getChannelData(i));
	if (got.numberOfChannels > 2) { const n = got.numberOfChannels, g = [1, 1, Math.SQRT1_2, 0]; channels.forEach((c, k) => { channels[k] = Float32Array.from(c); for (let q = 2; q < n; q++) { const x = got.getChannelData(q), v = q < 4 ? g[q] : (q % 2 === k ? Math.SQRT1_2 : 0); if (v) for (let i = 0; i < x.length; i++) channels[k][i] += v * x[i]; } }); }
	return { channels, rate };
}
const reading = new Map();
/** The bytes of a file become a sound that can be played. The same fingerprint twice is the same sound, also while the first is still being read. Bytes that aren't a sound: refused with a sentence. */
export function addBytes(sha, bytes, ext) {
	const had = all.get(sha); if (had?.state === "ready") return Promise.resolve(had); if (reading.has(sha)) return reading.get(sha);
	const go = async () => {
		const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); let a; if (isWav(b)) a = await work(() => ({ bytes: b })); else { const got = await decode(b, ext ?? "sound"); a = await work(() => got); }
		if (a.frames > LIMITS.frames) throw new Error("This sound is longer than four hours. Cut it into parts first."); const audio = Object.freeze({ state: "ready", why: "", ...a }); set(sha, audio); return audio;
	};
	const p = go().catch((e) => { set(sha, { state: "wrong", why: e.message }); throw e; }).finally(() => reading.delete(sha)); reading.set(sha, p); return p;
}
