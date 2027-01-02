// The small waveforms of the sounds in the library's folders (docs/150-sounds-dragged.md): read from a WAV here, piece by piece, and kept in the settings folder. Of the other kinds the page reads them, because it can decode them.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const COLUMNS = 96, MOST = 10000, WHOLE = 32 * 1048576, PIECE = 262144, PIECES = 8; // columns of a waveform; waveforms kept; a WAV up to this size is read whole, of a longer one some pieces of each column

/** Where the samples of a WAV are, or null when they are of a kind only the page can read: { at, frames, rate, block, channels, read(buffer) -> samples, one: the value of full loudness, zero }. */
async function samplesOf(h, size) {
	const b = Buffer.alloc(40), take = async (at, n) => (await h.read(b, 0, n, at)).bytesRead === n; if (!await take(0, 12) || !["RIFF", "RF64", "BW64"].includes(b.toString("latin1", 0, 4)) || b.toString("latin1", 8, 12) !== "WAVE") return null; let kind = null;
	for (let at = 12, n = 0; at + 8 <= size && n < 200; n++) {
		if (!await take(at, 8)) return null; const id = b.toString("latin1", 0, 4), long = b.readUInt32LE(4);
		if (id === "fmt ") { if (long < 16 || !await take(at + 8, Math.min(40, long))) return null; const tag = b.readUInt16LE(0); kind = { tag: tag === 0xfffe && long >= 40 ? b.readUInt16LE(24) : tag, channels: b.readUInt16LE(2), rate: b.readUInt32LE(4), block: b.readUInt16LE(12), bits: b.readUInt16LE(14) }; }
		if (id === "data") {
			if (!kind) return null; const { tag, channels, rate, block, bits } = kind, one = { "1 8": 128, "1 16": 32768, "1 24": 32768, "1 32": 2147483648, "3 32": 1, "3 64": 1 }[`${tag} ${bits}`]; if (!one || channels < 1 || channels > 32 || rate < 1000 || block !== channels * bits / 8) return null;
			const frames = Math.floor(Math.min(long, size - at - 8) / block), view = bits === 8 ? Uint8Array : bits === 32 ? tag === 3 ? Float32Array : Int32Array : bits === 64 ? Float64Array : Int16Array; if (!frames) return null;
			return { at: at + 8, frames, rate, block, channels, bits, one, view };
		}
		at += 8 + long + (long & 1);
	}
	return null;
}
/** { columns: the loudest of each column, 0 to 255, seconds } of a WAV; null when only the page can read it. */
async function wavWave(file, size) {
	const h = await fs.promises.open(file, "r");
	try {
		const w = await samplesOf(h, size); if (!w) return null; const { frames, block, channels, bits, one } = w, top = new Float64Array(COLUMNS), per = frames / COLUMNS, room = Math.max(1, Math.floor(PIECE / block)), bytes = Buffer.from(new ArrayBuffer(room * block));
		/** Frames `from` up to before `to`, which are in one piece. */
		const piece = async (from, to) => {
			const { bytesRead } = await h.read(bytes, 0, (to - from) * block, w.at + from * block), n = Math.floor(bytesRead / block), x = bits === 24 ? bytes : new w.view(bytes.buffer, 0, n * channels);
			for (let i = 0; i < n;) { // column by column
				const c = Math.min(COLUMNS - 1, Math.floor((from + i) / per)), end = Math.min(n, Math.max(i + 1, Math.ceil((c + 1) * per) - from)); let most = top[c];
				if (bits === 24) for (let k = i * block, e = end * block; k < e; k += 3) { const v = Math.abs((x[k + 1] | x[k + 2] << 8) << 16 >> 16); if (v > most) most = v; }
				else if (bits === 8) for (let k = i * channels, e = end * channels; k < e; k++) { const v = Math.abs(x[k] - 128); if (v > most) most = v; }
				else for (let k = i * channels, e = end * channels; k < e; k++) { const v = Math.abs(x[k]); if (v > most) most = v; }
				top[c] = most; i = end;
			}
			return n;
		};
		if (frames * block <= WHOLE) { for (let at = 0; at < frames;) { const n = await piece(at, Math.min(frames, at + room)); if (!n) break; at += n; } }
		else for (let i = 0, few = Math.max(1, Math.floor(room / 8)); i < COLUMNS * PIECES; i++) { const at = Math.floor(i * per / PIECES); await piece(at, Math.min(frames, at + few)); }
		if (frames < COLUMNS) for (let c = 1; c < COLUMNS; c++) if (Math.floor(c * per) === Math.floor((c - 1) * per)) top[c] = top[c - 1]; // fewer samples than columns: each stands for several
		return { columns: Uint8Array.from(top, (v) => Math.round(Math.min(1, v / one) * 255)), seconds: frames / w.rate };
	} finally { await h.close(); }
}

/** One small file in the settings folder that can be made again: read once, written a while after the last change, and at the end of the program. `from(value)` puts what was read in place, `now()` gives what is to be written. */
function keeper(file, { from, now, after = 3000 }) {
	let timer = null, begun = null, line = Promise.resolve(); const half = (to) => `${to}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
	const write = async () => {
		timer = null; const to = file(), part = half(to), text = JSON.stringify(now());
		try { await fs.promises.mkdir(path.dirname(to), { recursive: true }); await fs.promises.writeFile(part, text, { flag: "wx" }); await fs.promises.rename(part, to); } catch (e) { await fs.promises.rm(part, { force: true }); console.warn(`${path.basename(to)} could not be written; it is made again when it is needed: ${e.message}`); }
	};
	const flush = () => { if (!timer) return line; clearTimeout(timer); return line = line.then(write); };
	process.once("exit", () => { if (!timer) return; clearTimeout(timer); const to = file(), part = half(to); if (!fs.existsSync(path.dirname(to))) return; try { fs.writeFileSync(part, JSON.stringify(now())); fs.renameSync(part, to); } catch (e) { fs.rmSync(part, { force: true }); console.warn(`${path.basename(to)} could not be written: ${e.message}`); } });
	return {
		read: () => begun ??= fs.promises.readFile(file(), "utf8").then((text) => from(JSON.parse(text))).catch((e) => { if (e.code !== "ENOENT") console.warn(`${path.basename(file())} could not be read and is made anew: ${e.message}`); }),
		changed: () => { timer ??= setTimeout(() => { line = line.then(write); }, after); }, flush
	};
}
const isWave = (c) => c instanceof Uint8Array && c.length === COLUMNS, isLong = (s) => Number.isFinite(s) && s >= 0 && s < 1e6;
/** The waveforms that are kept, each under its file's place, size and time: of a changed file it is drawn anew. The ones not seen for the longest time go first. An empty one stands for a file nothing can be drawn of. */
function waves(file) {
	const all = new Map(), key = (place, k) => `${place}|${k.size}|${k.mtime}`;
	const keep = keeper(file, {
		from: (j) => { if (j?.v !== 1 || !Array.isArray(j.waves)) throw new Error("not a list of waveforms"); for (const [k, text, seconds] of j.waves.slice(-MOST)) { const columns = new Uint8Array(Buffer.from(String(text), "base64")); if (typeof k === "string" && !all.has(k) && isLong(seconds) && (isWave(columns) || !columns.length)) all.set(k, { columns, seconds }); } },
		now: () => ({ v: 1, waves: [...all].map(([k, w]) => [k, Buffer.from(w.columns).toString("base64"), Math.round(w.seconds * 1e4) / 1e4]) })
	});
	return {
		read: keep.read, flush: keep.flush, get size() { return all.size; },
		get(place, k) { const id = key(place, k), w = all.get(id); if (w) { all.delete(id); all.set(id, w); } return w ?? null; },
		put(place, k, w) { const id = key(place, k); all.delete(id); all.set(id, w); while (all.size > MOST) all.delete(all.keys().next().value); keep.changed(); return w; }
	};
}
module.exports = { wavWave, waves, keeper, isWave, isLong, COLUMNS, KEPT: MOST };
