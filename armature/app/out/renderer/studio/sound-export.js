// The sound's ways out of the export window (docs/130-contract.md, F): WAV of the mix, of each track and each clip, the list and the credits, and what a video hears. Mixed by the same engine that plays, in pieces, so long ones need no memory.
import { RATE, soundOf } from "../../shared/sound.mjs";
import { createMixer } from "../../shared/sound-engine.mjs";
import { leftOut, wavsOf, wavsCsv, listCsv, listOf, creditsOf, usedFiles, wavPieces, wavFits } from "../../shared/sound-out.mjs";
import { sink } from "./encode.js";

export const SOUNDS = { wav: "Sound (WAV)", tracks: "Sound of Each Track (WAV)", clips: "Each Clip by Itself (WAV)", list: "List of Sounds (CSV)", credits: "Credits of the Sounds (TXT)" };
export const BITS = { 16: "16 Bit", 24: "24 Bit", 32: "32 Bit (Floating Point)" };
export const isSound = (kind) => Object.hasOwn(SOUNDS, kind), isWav = (kind) => kind === "wav" || kind === "tracks" || kind === "clips";
export const hasSound = (doc) => !!doc.sound && soundOf(doc).clips.length > 0;
const BLOCK = 16384, TAIL = 30, RUN_UP = 15, QUIET = 10 ** (-90 / 20), hub = () => window.__animator.studio.sound;
const say = (n, one) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`, tidy = (n) => String(+n.toFixed(2)), size = (b) => b < 1e6 ? `${Math.max(1, Math.round(b / 1000))} KB` : b < 1e9 ? `${tidy(b / 1e6)} MB` : `${tidy(b / 1e9)} GB`;
const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

/** What there will be: { span, wavs, seconds, says } or { why }. o: kind, part, bits, tail. */
export function planSound(doc, { kind, part, bits, tail }) {
	const span = { from: part === "all" ? 0 : doc.comp.workArea[0], to: part === "all" ? doc.comp.length : doc.comp.workArea[1] }, files = usedFiles(doc);
	if (kind === "credits") return { span, says: files.length ? `Who made the ${say(files.length, "sound")} in it, one line each.${files.some((f) => !f.source) ? " Nothing is known about some of them: they are named too." : ""}` : "", ...files.length ? {} : { why: "No sounds are used in it." } };
	if (kind === "list") { const n = listOf(doc, span).length; return n ? { span, says: `${say(n, "sound")} with the moment each one hits, its volume, speed and pan as Roblox counts them, and where it came from.` } : { why: "No sound hits in this part." }; }
	const wavs = wavsOf(doc, kind, span), frames = wavs.reduce((n, w) => n + w.to - w.from, 0), most = Math.max(0, ...wavs.map((w) => w.to - w.from));
	const left = kind === "tracks" && span.to > span.from ? leftOut(doc, span) : "";
	if (!wavs.length || span.to <= span.from) return { why: `No sound is heard in this part.${left ? ` ${left}.` : ""}` };
	if (!wavFits(most + (tail ? TAIL * RATE : 0), bits)) return { why: "This would be larger than a WAV can be (4 GB). Pick fewer bits or a shorter part." };
	const p = { kind, span, wavs, left, bits, tail, seconds: frames / RATE }; return { ...p, says: wavSays(p) };
}
/** What the WAVs of a plan are, in words. How long they ring on is known once `ringing` has listened, or they are written: until then it is said that it comes on top. */
export function wavSays({ kind, wavs, left, bits, tail, short }) {
	const plain = wavs.reduce((n, w) => n + w.to - w.from, 0), known = wavs.every((w) => w.end !== undefined), frames = known ? wavs.reduce((n, w) => n + w.end, 0) : plain, rings = frames - plain;
	const what = kind === "wav" ? `${tidy(frames / RATE)} s` : short ? say(wavs.length, "file") : `${say(wavs.length, "file")} and a list of where each one starts`; if (short) return `${what}, ${bits} bit`;
	return `${what}, ${bits} bit, 48,000 samples a second, stereo, about ${size(frames * bits / 4)}${!tail ? "" : !known ? ", and on top what still rings at the end" : rings >= RATE / 100 ? `. ${tidy(rings / RATE)} s of it ring on after the end` : ""}${left && !short ? `. ${left}` : ""}`;
}

/** All sounds the document plays are in memory. Gives { audio(fileId), lost: sentences }. `check` may throw, to stop waiting. */
export async function soundsReady(doc, check = () => { }) {
	const h = hub(), got = new Map(), lost = [];
	for (const f of usedFiles(doc)) {
		let a = h.audioFor(f); check();
		if (a.state === "missing") { await h.again(f); a = h.audioFor(f); }
		while (a.state === "loading") { let off, timer; await new Promise((r) => { off = h.on("audio", (sha) => { if (sha === f.sha) r(); }); timer = setTimeout(r, 500); }); off(); clearTimeout(timer); check(); a = h.audioFor(f); }
		if (a.state === "ready" && a.channels) got.set(f.id, { channels: a.channels, frames: a.frames }); else lost.push(`${f.name} is not in it: ${a.why ?? "the sound file is missing"}.`);
	}
	return { audio: (id) => got.get(id) ?? null, lost };
}
/** The sound of a video that begins at `from` seconds: `count` pictures, from the first one's start to the last one's end. For encode.js. */
export function videoSound(doc, audio, { from, count, fps }) {
	return { total: Math.max(1, Math.round(count * RATE / fps)), start() { const m = createMixer({ sound: soundOf(doc), fps: doc.comp.fps, audio }); m.seek(Math.round(from * RATE)); return (n) => m.render(n); } };
}

/** What rings on after the end, piece by piece to `add`: up to half a minute, until three seconds stay silent; the silence itself is left away. */
async function ring(m, add, check) {
	let held = [], still = 0;
	for (let i = 0; i < TAIL * RATE && still < 3 * RATE; i += BLOCK) {
		const r = m.render(BLOCK), left = r.left.slice(), right = r.right.slice(); let last = BLOCK; while (last > 0 && Math.abs(left[last - 1]) < QUIET && Math.abs(right[last - 1]) < QUIET) last--;
		if (last) { for (const h of held) await add(...h); await add(left.subarray(0, last), right.subarray(0, last)); held = last < BLOCK ? [[left.subarray(last), right.subarray(last)]] : []; still = BLOCK - last; } else { held.push([left, right]); still += BLOCK; }
		await breathe(); check();
	}
}
/** How many samples each WAV of a plan will have with what rings on, found by mixing its last 15 seconds (RUN_UP) and what comes after them. `check` may throw, to stop. */
export async function ringing(doc, { wavs }, audio, check = () => { }) {
	const ends = [];
	for (const w of wavs) {
		const from = Math.max(w.from, w.to - RUN_UP * RATE), m = createMixer({ sound: soundOf(doc), fps: doc.comp.fps, audio, only: w.only, until: w.to }); let n = w.to - w.from; m.seek(from);
		for (let i = from; i < w.to; i += BLOCK) { m.render(Math.min(BLOCK, w.to - i)); await breathe(); check(); }
		await ring(m, (l) => { n += l.length; }, check); ends.push(n);
	}
	return ends;
}
/** One WAV into `out`. Gives how many samples it became. */
async function writeOne(out, doc, audio, w, { bits, tail }, check, moved) {
	const n = w.to - w.from, m = createMixer({ sound: soundOf(doc), fps: doc.comp.fps, audio, only: w.only, until: tail ? w.to : Infinity }), piece = wavPieces(bits); let frames = 0;
	m.seek(w.from); await out.add(piece.head);
	const add = async (l, r) => { await out.add(piece.pack(l, r)); frames += l.length; };
	for (let i = 0; i < n;) { const k = Math.min(BLOCK, n - i), r = m.render(k); await add(r.left, r.right); i += k; moved(k); await breathe(); check(); }
	if (tail) await ring(m, add, check);
	for (const [at, b] of piece.sizes(frames)) await out.patch(at, b); await out.flush(); return frames;
}
/** Does it. o: { audio, check, step(seconds done), send(bytes, at), sound(name, bytes, at) }. */
export async function writeSounds(doc, p, { audio, check, step, send, sound }) {
	const text = (s) => new TextEncoder().encode(s);
	if (p.kind === "list") return send(text(listCsv(doc, p.span)), null); if (p.kind === "credits") return send(text(creditsOf(doc)), null);
	let done = 0; const moved = (n) => { done += n; step(Math.max(1, Math.round(done / RATE))); };
	for (const w of p.wavs) { const out = sink(p.kind === "wav" ? send : (b, at) => sound(`${w.name}.wav`, b, at)); w.end = await writeOne(out, doc, audio, w, p, check, moved); }
	if (p.kind !== "wav") await sound("Start Times.csv", text(wavsCsv(p.wavs, p.span.from)), null);
}
