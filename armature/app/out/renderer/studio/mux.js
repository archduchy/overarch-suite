// Two small writers for what the runtime's video encoders give: MP4 (H.264) and WebM (VP9, VP8), each with sound beside it when there is some (AAC, Opus). They write as they go, so a long video never sits in memory:
// `out.add(bytes)` puts something at the end, `out.patch(at, bytes)` fills in a number that is only known later, `out.size` is how much there is.
const flat = (a) => a.flat(9).map((x) => x instanceof Uint8Array ? x : new Uint8Array([x]));
const cat = (...a) => { const l = flat(a), o = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of l) { o.set(x, i); i += x.length; } return o; };
const be = (v, n) => { const o = new Uint8Array(n); for (let i = n - 1; i >= 0; i--) { o[i] = v % 256; v = Math.floor(v / 256); } return o; };
const txt = (s) => new TextEncoder().encode(s);

/** The colours as the encoder wrote them, by the numbers both kinds of file use. */
const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9 }, TRANSFER = { bt709: 1, smpte170m: 6, "iec61966-2-1": 13 }, MATRIX = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, "bt2020-ncl": 9 };
const colours = (c) => ({ primaries: PRIMARIES[c?.primaries] ?? 1, transfer: TRANSFER[c?.transfer] ?? 1, matrix: MATRIX[c?.matrix] ?? 1, full: c?.fullRange === true });

/**
 * `config`: the encoder's own description of the stream ({ description, colorSpace }), there once the first picture came out.
 * `sound`: null, or { config: () => its description (AudioSpecificConfig), step: samples in a packet, delay: samples the encoder puts in front, total: samples to be heard, bitrate }, at 48,000 with two channels.
 * An encoder begins with something nobody should hear; the edit list names the sample the picture's first moment belongs to, and how long the sound is, so it begins and ends with the picture.
 */
export function mp4({ out, w, h, fps, config, sound = null }) {
	const box = (t, ...d) => { const b = cat(...d); return cat(be(b.length + 8, 4), txt(t), b); }, full = (t, v, fl, ...d) => box(t, [v], be(fl, 3), ...d);
	const TS = 90000, at = (i) => Math.round(i * TS / fps), sizes = [], offs = [], keys = [], soundSizes = [], soundOffs = [];
	const ftyp = box("ftyp", txt("isom"), be(512, 4), txt("isomavc1mp41"));
	const soundTrack = (M, list) => {
		const { step, delay, total, bitrate } = sound, n = soundSizes.length, info = sound.config(), dur = Math.min(Math.round(total * TS / 48000), 0xffffffff), big = soundOffs[n - 1] > 0xffffffff, tag = (t, ...d) => { const b = cat(...d); return cat([t], be(0x80808000 + b.length, 4), b); };
		const esds = full("esds", 0, 0, tag(3, be(2, 2), [0], tag(4, [0x40, 0x15], be(Math.max(...soundSizes), 3), be(bitrate, 4), be(bitrate, 4), tag(5, info)), tag(6, [2])));
		// "roll": a packet needs the one before it, so players that jump begin one earlier
		const stbl = box("stbl", full("stsd", 0, 0, be(1, 4), box("mp4a", be(0, 6), be(1, 2), be(0, 8), be(2, 2), be(16, 2), be(0, 4), be(48000 * 65536, 4), esds)), full("stts", 0, 0, be(1, 4), be(n, 4), be(step, 4)), full("stsc", 0, 0, be(1, 4), be(1, 4), be(1, 4), be(1, 4)),
			full("stsz", 0, 0, be(0, 4), be(n, 4), list(soundSizes, 4)), full(big ? "co64" : "stco", 0, 0, be(n, 4), list(soundOffs, big ? 8 : 4)), full("sgpd", 1, 0, txt("roll"), be(2, 4), be(1, 4), be(0xffff, 2)), full("sbgp", 0, 0, txt("roll"), be(1, 4), be(n, 4), be(1, 4)));
		return box("trak", full("tkhd", 0, 3, be(0, 8), be(2, 4), be(0, 4), be(dur, 4), be(0, 8), be(0, 2), be(1, 2), be(256, 2), be(0, 2), M, be(0, 8)), box("edts", full("elst", 0, 0, be(1, 4), be(dur, 4), be(delay, 4), be(65536, 4))),
			box("mdia", full("mdhd", 0, 0, be(0, 8), be(48000, 4), be(n * step, 4), be(0x55C4, 2), be(0, 2)), full("hdlr", 0, 0, be(0, 4), txt("soun"), be(0, 12), txt("sound\0")), box("minf", full("smhd", 0, 0, be(0, 4)), box("dinf", full("dref", 0, 0, be(1, 4), full("url ", 0, 1))), stbl)));
	};
	return {
		// the length of the pictures' part is written at the end, in eight bytes, so it may be larger than 4 GB
		async start() { await out.add(cat(ftyp, be(1, 4), txt("mdat"), be(0, 8))); },
		async frame(data, key) { offs.push(out.size); sizes.push(data.length); if (key) keys.push(sizes.length); await out.add(data); },
		async sound(data) { soundOffs.push(out.size); soundSizes.push(data.length); await out.add(data); },
		async end() {
			const n = sizes.length, dur = at(n), runs = [], c = colours(config().colorSpace), M = cat(be(65536, 4), be(0, 12), be(65536, 4), be(0, 12), be(0x40000000, 4));
			for (let i = 0; i < n; i++) { const d = at(i + 1) - at(i), l = runs[runs.length - 1]; if (l && l[1] === d) l[0]++; else runs.push([1, d]); }
			await out.patch(ftyp.length + 8, be(out.size - ftyp.length, 8));
			const entry = box("avc1", be(0, 6), be(1, 2), be(0, 16), be(w, 2), be(h, 2), be(0x480000, 4), be(0x480000, 4), be(0, 4), be(1, 2), be(0, 32), be(24, 2), be(65535, 2), box("avcC", config().description), box("colr", txt("nclx"), be(c.primaries, 2), be(c.transfer, 2), be(c.matrix, 2), [c.full ? 128 : 0]));
			const big = offs[n - 1] > 0xffffffff, list = (l, size) => { const o = new Uint8Array(l.length * size); l.forEach((v, i) => o.set(be(v, size), i * size)); return o; };
			const stbl = box("stbl", full("stsd", 0, 0, be(1, 4), entry), full("stts", 0, 0, be(runs.length, 4), list(runs.flat(), 4)), full("stss", 0, 0, be(keys.length, 4), list(keys, 4)),
				full("stsc", 0, 0, be(1, 4), be(1, 4), be(1, 4), be(1, 4)), full("stsz", 0, 0, be(0, 4), be(n, 4), list(sizes, 4)), full(big ? "co64" : "stco", 0, 0, be(n, 4), list(offs, big ? 8 : 4)));
			await out.add(box("moov", full("mvhd", 0, 0, be(0, 8), be(TS, 4), be(dur, 4), be(65536, 4), be(256, 2), be(0, 10), M, be(0, 24), be(sound ? 3 : 2, 4)),
				box("trak", full("tkhd", 0, 3, be(0, 8), be(1, 4), be(0, 4), be(dur, 4), be(0, 16), M, be(w * 65536, 4), be(h * 65536, 4)),
					box("mdia", full("mdhd", 0, 0, be(0, 8), be(TS, 4), be(dur, 4), be(0x55C4, 2), be(0, 2)), full("hdlr", 0, 0, be(0, 4), txt("vide"), be(0, 12), txt("video\0")), box("minf", full("vmhd", 0, 1, be(0, 8)), box("dinf", full("dref", 0, 0, be(1, 4), full("url ", 0, 1))), stbl))), sound ? soundTrack(M, list) : []));
		}
	};
}

/**
 * `codec`: "V_VP9" or "V_VP8"; `frames`: how many will come. `sound`: as for MP4, with Opus and its own head as description. A block's time counts the delay in, `CodecDelay` takes it out again;
 * the last block says how much of it is not to be heard any more.
 */
export function webm({ out, codec, w, h, fps, frames, config, sound = null }) {
	const idb = (id) => { const b = []; while (id) { b.unshift(id & 255); id = Math.floor(id / 256); } return new Uint8Array(b); };
	const head = (id, length) => { const size = be(length, 8); size[0] |= 1; return cat(idb(id), size); }, el = (id, ...d) => { const body = cat(...d); return cat(head(id, body.length), body); };
	const f8 = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return b; }, ms = (i) => Math.round(i * 1000 / fps);
	let body = 0, sizeAt = 0, indexAt = 0, group = [], first = 0, n = 0, sounds = 0, begun = false; const cues = [], ns = (samples) => Math.round(samples * 1e9 / 48000);
	const flush = async () => {
		if (!group.length) return;
		cues.push([ms(first), out.size - body]);
		await out.add(el(0x1F43B675, el(0xE7, be(ms(first), 4)), group)); group = [];
	};
	const begin = async () => {
		begun = true;
		const c = colours(config().colorSpace), start = el(0x1A45DFA3, el(0x4286, [1]), el(0x42F7, [1]), el(0x42F2, [4]), el(0x42F3, [8]), el(0x4282, txt("webm")), el(0x4287, [4]), el(0x4285, [2]));
		// where the list of places to jump to stands, for players that jump: filled in at the end, like the length of it all
		const find = el(0x114D9B74, el(0x4DBB, el(0x53AB, idb(0x1C53BB6B)), el(0x53AC, be(0, 8))));
		sizeAt = start.length + 4; body = start.length + 12; indexAt = body + find.length - 8;
		await out.add(cat(start, head(0x18538067, 0), find,
			el(0x1549A966, el(0x2AD7B1, be(1000000, 4)), el(0x4489, f8(frames * 1000 / fps)), el(0x4D80, txt("Armature")), el(0x5741, txt("Armature"))),
			el(0x1654AE6B, el(0xAE, el(0xD7, [1]), el(0x73C5, [1]), el(0x83, [1]), el(0x86, txt(codec)), el(0x23E383, be(Math.round(1e9 / fps), 8)),
				el(0xE0, el(0xB0, be(w, 2)), el(0xBA, be(h, 2)), el(0x55B0, el(0x55B1, [c.matrix]), el(0x55B9, [c.full ? 2 : 1]), el(0x55BA, [c.transfer]), el(0x55BB, [c.primaries])))),
				sound ? el(0xAE, el(0xD7, [2]), el(0x73C5, [2]), el(0x83, [2]), el(0x9C, [0]), el(0x86, txt("A_OPUS")), el(0x63A2, sound.config()), el(0x56AA, be(ns(sound.delay), 4)), el(0x56BB, be(80000000, 4)), el(0xE1, el(0xB5, f8(48000)), el(0x9F, [2]))) : [])));
	};
	return {
		async start() { },
		async frame(data, key) {
			if (!begun) await begin();
			if (group.length && (key || ms(n) - ms(first) > 30000)) await flush();
			if (!group.length) first = n;
			group.push(el(0xA3, [0x81], be(ms(n) - ms(first), 2), [key ? 0x80 : 0], data)); n++;
		},
		async sound(data) {
			if (!begun) await begin(); if (!group.length) first = n;
			const at = be(Math.round(sounds * sound.step / 48) - ms(first), 2), left = ++sounds * sound.step - sound.delay - sound.total;
			group.push(left > 0 ? el(0xA0, el(0xA1, [0x82], at, [0], data), el(0x75A2, be(ns(left), 4))) : el(0xA3, [0x82], at, [0x80], data));
		},
		async end() {
			await flush();
			const at = out.size - body;
			await out.add(el(0x1C53BB6B, cues.map(([t, p]) => el(0xBB, el(0xB3, be(t, 4)), el(0xB7, el(0xF7, [1]), el(0xF1, be(p, 8)))))));
			const all = be(out.size - body, 8); all[0] |= 1;
			await out.patch(indexAt, be(at, 8)); await out.patch(sizeAt, all);
		}
	};
}
