// From drawn pictures to a file: video through the encoders in the app's runtime, a numbered series of PNG pictures, or one sheet with all of them.
import { mp4, webm } from "./mux.js";
import { gif } from "./gif.js";

/** Stopped by the owner, or because the window closes. */
export class Stopped extends Error { }
/** This way of encoding does not work on this PC: the next one is tried. */
class NoGood extends Error { }

const WAYS = {
	mp4: [["avc1.640034", "prefer-hardware"], ["avc1.42E034", "prefer-software"], ["avc1.640034", "no-preference"]],
	webm: [["vp09.00.51.08", "prefer-software"], ["vp8", "prefer-software"]]
};
/** Lets the window draw and hear the Stop button. A timer would do, but those run once a second while the window is minimised. */
const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
/** Enough for clean edges, about 9 Mbit/s for Full HD at 30. */
const bitrate = (w, h, fps) => Math.round(Math.min(80e6, Math.max(1e6, w * h * fps * .15)));

/** What the writers add to: gathered to about a megabyte, then sent to main, which writes it. */
export function sink(send) {
	let parts = [], held = 0, size = 0;
	const flush = async () => { if (!held) return; const all = new Uint8Array(held); let i = 0; for (const p of parts) { all.set(p, i); i += p.length; } parts = []; held = 0; await send(all, null); };
	return { get size() { return size; }, async add(b) { parts.push(b); held += b.length; size += b.length; if (held > 1e6) await flush(); }, async patch(at, b) { await flush(); await send(b, at); }, flush };
}

// --- the sound beside the pictures ---
const RATE = 48000, SOUND = {
	mp4: { codec: "mp4a.40.2", step: 1024, bitrate: 192000, more: { aac: { format: "aac" } } },
	webm: { codec: "opus", step: 960, bitrate: 160000, more: { opus: { format: "opus", frameDuration: 20000 } } }
};
const soundSetup = (kind) => { const s = SOUND[kind]; return { codec: s.codec, sampleRate: RATE, numberOfChannels: 2, bitrate: s.bitrate, ...s.more }; };
const pieceOf = (at, left, right) => { const data = new Float32Array(2 * left.length); data.set(left); data.set(right, left.length); return new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: left.length, numberOfChannels: 2, timestamp: Math.round(at * 1e6 / RATE), data }); };
/** How much silence an encoder puts in front. Opus says so in its head. AAC doesn't, and it differs from one to the next, so once for each a short sound goes through it and back, and is looked for. */
const delays = new Map();
function delayOf(kind) {
	if (delays.has(kind)) return delays.get(kind);
	const found = (async () => {
		const { step } = SOUND[kind], put = 6 * step, long = 24 * step, left = new Float32Array(long), test = Float32Array.from({ length: 480 }, (_, i) => .6 * Math.exp(-(((i - 240) / 70) ** 2)) * Math.sin(i * .21 + i * i * .0004)); left.set(test, put);
		const packets = [], heard = []; let config = null, broke = null;
		const enc = new AudioEncoder({ output: (c, meta) => { config ??= meta?.decoderConfig ?? null; packets.push(c); }, error: (e) => { broke ??= e; } });
		try { enc.configure(soundSetup(kind)); for (let i = 0; i < long; i += step) { const a = pieceOf(i, left.subarray(i, i + step), left.subarray(i, i + step)); enc.encode(a); a.close(); } await enc.flush(); } finally { if (enc.state !== "closed") enc.close(); }
		if (broke || !config?.description) throw broke ?? new Error("the encoder does not describe its sound");
		const head = bytes(config.description); if (kind === "webm") {
			// a WebM counts in whole ms, Opus begins 6.5 ms late: some more silence in front makes that whole ms, or players that go by those times are half a ms off
			const own = head[10] | head[11] << 8, lead = (48 - own % 48) % 48, config = head.slice(); config[10] = own + lead & 255; config[11] = own + lead >> 8; return { delay: own + lead, lead, config };
		}
		const dec = new AudioDecoder({ output: (a) => { const x = new Float32Array(a.numberOfFrames); a.copyTo(x, { planeIndex: 0, format: "f32-planar" }); heard.push(x); a.close(); }, error: (e) => { broke ??= e; } });
		try { dec.configure({ codec: config.codec, sampleRate: RATE, numberOfChannels: 2, description: head }); for (const p of packets) dec.decode(p); await dec.flush(); } finally { if (dec.state !== "closed") dec.close(); }
		if (broke) throw broke;
		const all = new Float32Array(heard.reduce((n, x) => n + x.length, 0)); let n = 0; for (const x of heard) { all.set(x, n); n += x.length; }
		const own = test.reduce((a, v) => a + v * v, 0); let best = 0, where = 0; for (let k = 0; k + 480 <= all.length; k++) { let s = 0; for (let i = 0; i < 480; i++) s += all[k + i] * test[i]; if (s > best) { best = s; where = k; } }
		if (best < .7 * own || where < put) throw new Error("the encoder's delay could not be measured"); return { delay: where - put, lead: 0, config: head };
	})();
	delays.set(kind, found); found.catch(() => delays.delete(kind)); return found;
}
/** Whether this PC can write the sound of an MP4 or a WebM: tried once, for real. */
export async function canSound(kind) {
	try { if (!(await AudioEncoder.isConfigSupported(soundSetup(kind))).supported) return false; await delayOf(kind); return true; } catch (e) { console.warn(`${kind} sound: ${e.message}`); return false; }
}
const NO_SOUND = { mp4: "This PC can't write AAC, the sound of an MP4. Pick Video (WebM), or switch Sound off.", webm: "This PC can't write Opus, the sound of a WebM. Switch Sound off." };
export const noSound = (kind) => NO_SOUND[kind];
/** The sound of one try: `until(sample)` gives the packets that begin before that moment, in order. `sound`: { total: samples, start() -> render(n) -> { left, right } }. */
async function soundStream(kind, sound, check) {
	let known; try { known = await delayOf(kind); } catch (e) { console.warn(e); throw new Error(NO_SOUND[kind]); }
	const { step, bitrate } = SOUND[kind], { delay, lead, config } = known, { total } = sound, need = Math.ceil((delay + total) / step), feed = (need + 3) * step, render = sound.start(), packets = []; let fed = 0, heard = 0, given = 0, broke = null, wake = null, flushed = false;
	const enc = new AudioEncoder({ output: (c) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); packets.push(b); wake?.(); }, error: (e) => { broke ??= e; wake?.(); } }); enc.ondequeue = () => wake?.(); enc.configure(soundSetup(kind));
	const fine = () => { check(); if (broke) throw new Error(`The sound could not be written: ${broke.message}`); };
	return {
		track: { config: () => config, step, delay, total, bitrate },
		/** `sample`: of the sound that is heard; Infinity for all that is left. */
		async until(sample) {
			const want = Math.min(need, sample === Infinity ? need : Math.ceil(sample / step)), out = [];
			while (given + packets.length < want) {
				fine(); if (enc.encodeQueueSize > 8) { await new Promise((r) => { wake = r; }); wake = null; continue; }
				if (fed < feed) {
					const n = 4 * step, left = new Float32Array(n), right = new Float32Array(n), skip = fed ? 0 : lead, k = Math.max(0, Math.min(n - skip, total - heard)); if (k) { const r = render(k); left.set(r.left.subarray(0, k), skip); right.set(r.right.subarray(0, k), skip); heard += k; }
					const a = pieceOf(fed, left, right); try { enc.encode(a); } finally { a.close(); } fed += n; await breathe();
				} else if (!flushed) { flushed = true; await enc.flush().catch((e) => { broke ??= e; }); } else throw new Error("The sound could not be written: its end is missing.");
			}
			fine(); while (given < want) { out.push(packets.shift()); given++; } return out;
		},
		close() { if (enc.state !== "closed") enc.close(); }
	};
}

async function encode(way, kind, { w, h, fps, count, shoot, at, send, check, step, sound = null }) {
	const [codec, hardwareAcceleration] = way, o = { codec, width: w, height: h, bitrate: bitrate(w, h, fps), framerate: fps, hardwareAcceleration, latencyMode: "quality", ...(kind === "mp4" ? { avc: { format: "avc" } } : {}) };
	if (!(await VideoEncoder.isConfigSupported(o).catch(() => null))?.supported) throw new NoGood();
	const done = [], out = sink(send); let config = null, broke = null, last = -1, wake = null;
	const stream = sound && await soundStream(kind, sound, check);
	const encoder = new VideoEncoder({
		output(chunk, meta) {
			const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
			if (chunk.timestamp <= last) broke ??= new Error("out of order"); last = chunk.timestamp;
			if (meta?.decoderConfig) config ??= { description: bytes(meta.decoderConfig.description), colorSpace: meta.decoderConfig.colorSpace };
			done.push([data, chunk.type === "key"]); wake?.();
		},
		error(e) { broke ??= e; wake?.(); }
	});
	encoder.ondequeue = () => wake?.();
	const file = kind === "mp4" ? mp4({ out, w, h, fps, config: () => config, sound: stream?.track }) : webm({ out, codec: codec === "vp8" ? "V_VP8" : "V_VP9", w, h, fps, frames: count, config: () => config, sound: stream?.track });
	let put = 0; // pictures in the file; more can come from the encoder while the sound of one is awaited, so they are counted here. After each picture the sound that begins while it is seen, so a player finds both close together
	const empty = async () => { while (done.length) { await file.frame(...done.shift()); put++; if (stream) for (const b of await stream.until(put === count ? Infinity : put * RATE / fps)) await file.sound(b); } }, fine = () => { check(); if (broke) throw new NoGood(broke.message); };
	const every = Math.max(1, Math.round(fps));
	try {
		encoder.configure(o); await file.start();
		for (let i = 0; i < count; i++) {
			const frame = new VideoFrame(shoot(at(i)), { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps), alpha: "discard" });
			try { fine(); encoder.encode(frame, { keyFrame: i % every === 0 }); } finally { frame.close(); }
			while (encoder.encodeQueueSize > 4 && !broke) { await new Promise((r) => { wake = r; }); wake = null; fine(); }
			await empty(); step(i + 1); await breathe(); fine();
		}
		// some errors only come with the last pictures
		try { await encoder.flush(); } catch (e) { check(); throw new NoGood(e.message); }
		fine(); await empty();
		if (put !== count || !config || kind === "mp4" && !config.description) throw new NoGood(`${put} of ${count} pictures`);
		await file.end(); await out.flush();
	} catch (e) {
		check(); throw !(e instanceof NoGood) && (broke || e instanceof DOMException) ? new NoGood((broke ?? e).message) : e;
	} finally { if (encoder.state !== "closed") encoder.close(); stream?.close(); }
}
const bytes = (d) => d ? d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)) : null;

/** job: { w, h, fps, count, shoot, at, send(bytes, at), again(), check(), step(n), sound: null or { total, start() } } */
export async function video(kind, job) {
	let why = "";
	for (const way of WAYS[kind]) {
		try { return await encode(way, kind, job); } catch (e) { if (!(e instanceof NoGood)) throw e; if (e.message) { why = e.message; console.warn(`${way.join(" ")}: ${e.message}`); } }
		await job.again(); job.step(0);
	}
	throw new Error(`This PC can't write this video at ${job.w} × ${job.h} and ${+job.fps.toFixed(2)} frames a second${why ? ` (${why})` : ""}. Pick a smaller size, a lower frame rate, or the other video format.`);
}

const png = async (canvas) => new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
export async function series({ count, shoot, at, picture, check, step }) {
	for (let i = 0; i < count; i++) { const b = await png(shoot(at(i))); check(); await picture(b); step(i + 1); await breathe(); check(); }
}

/** What Easel, the owner's pixel art app, reads: a sheet at its own size, 8 across, with a .json that says what is in it, and a GIF. 12 pictures a second: 80, 80 and 90 thousandths in turn. */
export const EASEL = { columns: 8, fps: 12, waits: [8, 8, 9] };
export async function easel({ w, h, count, name, colors, shoot, at, file, check, step }) {
	const down = Math.ceil(count / EASEL.columns), all = new OffscreenCanvas(w * EASEL.columns, h * down), g = all.getContext("2d", { willReadFrequently: true }), rgb = colors.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
	const number = new Map(rgb.map(([r, g, b], i) => [r << 16 | g << 8 | b, i + 1])), used = new Uint8Array(colors.length + 1), pictures = []; let edge = 0;
	try {
		for (let i = 0; i < count; i++) {
			const x = i % EASEL.columns * w, y = Math.floor(i / EASEL.columns) * h; g.drawImage(shoot(at(i)), x, y);
			const { data } = g.getImageData(x, y, w, h), d = new Uint8Array(w * h); let touches = false;
			for (let k = 0, p = 0; k < d.length; k++, p += 4) {
				if (data[p + 3] === 0) continue; const n = data[p + 3] === 255 ? number.get(data[p] << 16 | data[p + 1] << 8 | data[p + 2]) : undefined;
				if (n === undefined) throw new Error("A pixel came out in a colour that is not one of the project's. Nothing was exported."); d[k] = n; used[n] = 1;
				if (k < w || k >= d.length - w || k % w === 0 || k % w === w - 1) touches = true;
			}
			if (touches) edge++; pictures.push(d); step(i + 1); await breathe(); check();
		}
		const waits = pictures.map((_, i) => EASEL.waits[i % 3]), ms = waits.map((n) => 10 * n);
		await file("sheet", await png(all)); check();
		await file("json", new TextEncoder().encode(JSON.stringify({ name, frame_w: w, frame_h: h, columns: EASEL.columns, frames: count, scale: 1, fps: EASEL.fps, frame_ms: 83.33, duration_ms: ms, total_ms: ms.reduce((a, b) => a + b, 0), palette: rgb.filter((_, i) => used[i + 1]) }, null, 1))); check();
		await file("gif", gif({ w, h, colours: rgb, pictures, waits })); return { edge };
	} finally { all.width = all.height = 1; }
}

/** The largest sheet: a wider or taller one doesn't open in many programs, a larger one needs more memory than is sure to be there. */
export const SHEET = { side: 16384, all: 67108864 };
export const gridOf = (count, columns) => { const across = Math.min(count, columns ?? Math.ceil(Math.sqrt(count))); return { across, down: Math.ceil(count / across) }; };
export async function sheet({ w, h, count, columns, shoot, at, send, check, step }) {
	const { across, down } = gridOf(count, columns), all = new OffscreenCanvas(w * across, h * down), g = all.getContext("2d", { willReadFrequently: true });
	try {
		for (let i = 0; i < count; i++) { g.drawImage(shoot(at(i)), i % across * w, Math.floor(i / across) * h); step(i + 1); await breathe(); check(); }
		const b = await png(all); check(); await send(b, null);
	} finally { all.width = all.height = 1; }
}
