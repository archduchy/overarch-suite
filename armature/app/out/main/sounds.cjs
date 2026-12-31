// The main process's part of sounds (docs/130-contract.md, F): choosing sound files, keeping them in the assets folder beside a document under their fingerprint, reading
// them back, finding a missing one, and sound.json in the settings folder. What the page says is never trusted: a file comes back only when its content has the fingerprint
// that was asked for, and a place in a document counts only when it is a full path to a sound on a drive of this PC.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { Refused } = require("../shared/glb.mjs"), { shelf, isId } = require("./shelf.cjs"), { lookAt, readSlow, wait, allowed: said, rootOf } = require("./dropped.cjs");

const MB = 1048576, DAY = 86400000, SOUND = { file: 500 * MB, count: 500, together: 1024 * MB, room: 256 * MB, settings: 16 * MB, presets: 2000, folders: 8 };
const KINDS = ["wav", "mp3", "ogg", "flac", "m4a", "aac", "opus"], ENDS = KINDS.map((k) => `.${k}`), WHAT = "WAV, MP3, OGG, FLAC, M4A, AAC and Opus";
const NO_SOUND = `This is no sound Armature can read. It takes ${WHAT}.`;

// ---- what a file is, by its content
const RATES = [44100, 48000, 32000], SLOW = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], LOW = [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/** How long the MP3 frame is that starts at i; 0 when none does. */
function mp3At(b, i) {
	if (i + 4 > b.length || b[i] !== 255 || (b[i + 1] & 0xe0) !== 0xe0) return 0; const version = b[i + 1] >> 3 & 3, rate = b[i + 2] >> 4, hz = b[i + 2] >> 2 & 3;
	if (version === 1 || (b[i + 1] >> 1 & 3) !== 1 || rate === 0 || rate === 15 || hz === 3) return 0; const one = version === 3, per = RATES[hz] / (one ? 1 : version === 2 ? 2 : 4);
	return Math.floor((one ? 144 : 72) * (one ? SLOW : LOW)[rate - 1] * 1000 / per) + (b[i + 2] >> 1 & 1);
}
const aacAt = (b, i) => i + 7 > b.length || b[i] !== 255 || (b[i + 1] & 0xf6) !== 0xf0 || (b[i + 2] >> 2 & 15) > 12 ? 0 : (b[i + 3] & 3) << 11 | b[i + 4] << 3 | b[i + 5] >> 5;
/** Two frames one after the other within the first 64 KB (or one that ends with the file): two bytes alone look like a frame too often. */
const framed = (b, from, at) => { for (let i = from, end = Math.min(b.length - 4, from + 65536); i <= end; i++) { const n = at(b, i); if (n > 7 && (at(b, i + n) || i + n === b.length)) return i; } return -1; };
/** What kind of sound these bytes are, or null. The name of the file plays no part. */
function kindOf(b) {
	const word = (i, n = 4) => b.toString("latin1", i, i + n); if (b.length < 16) return null;
	if (["RIFF", "RF64", "BW64"].includes(word(0)) && word(8) === "WAVE") return "wav";
	if (word(0) === "OggS") { const at = 27 + b[26]; return word(at, 8) === "OpusHead" ? "opus" : word(at, 7) === "\x01vorbis" || word(at, 5) === "\x7fFLAC" ? "ogg" : null; }
	if (word(4) === "ftyp") return /^(M4A|M4B|mp4|isom|iso\d|dash|qt  )/.test(word(8)) ? "m4a" : null;
	let i = 0; if (word(0, 3) === "ID3") { i = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | b[9] & 127) + (b[5] & 16 ? 10 : 0); if (i >= b.length) return null; }
	if (word(i) === "fLaC") return "flac"; const mp3 = framed(b, i, mp3At), aac = framed(b, i, aacAt); return aac >= 0 && (mp3 < 0 || aac < mp3) ? "aac" : mp3 >= 0 ? "mp3" : null;
}

// ---- which places count
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])\s*(\.|$)/i;
/** Whether a document may name this place: a full path to a sound on a drive with a letter, written plainly. */
function linkable(p) {
	if (typeof p !== "string" || p.length > 1000 || !/^[A-Za-z]:[\\/]/.test(p) || /[\0-\x1f<>"|?*]/.test(p) || p.slice(2).includes(":")) return false;
	const parts = p.slice(3).split(/[\\/]/); return ENDS.includes(path.extname(p).toLowerCase()) && parts.every((x) => x !== "" && !DEVICE.test(x) && !/[. ]$/.test(x));
}
/** The bytes of a file at a place a document or an index names, or why not. Links and mapped network drives are followed to their end, and that must be on this PC too. */
async function readNamed(p) {
	if (!linkable(p)) return { why: "It is not a sound file on a drive of this PC." };
	const at = await lookAt(p); if (at.why) return { why: at.why, gone: at.gone };
	try {
		const real = await wait(rootOf(p), fs.promises.realpath(p), 4000); if (!linkable(real)) return { why: "It is not on a drive of this PC." };
		if (at.stat.size > BigInt(SOUND.file)) throw new Refused(tooBig(Number(at.stat.size)));
		return { bytes: await readSlow(real, at.stat, SOUND.file, 60000), path: path.resolve(p) };
	} catch (e) { return { why: e instanceof Refused ? e.message : `It could not be read: ${said(e)}.` }; }
}
const tooBig = (n) => `This sound is ${Math.ceil(n / MB)} MB; the most Armature takes is ${SOUND.file / MB} MB.`;

// ---- sound.json
/** { settings, presets, foley } in the settings folder. A damaged one is set aside under another name and said once; it is never written over. */
function soundNotes(file) {
	let now = null, note = "", line = Promise.resolve();
	const plain = (o) => o !== null && typeof o === "object" && !Array.isArray(o), load = () => {
		if (now) return now; let text;
		try { if (fs.statSync(file()).size > SOUND.settings) throw new SyntaxError("too large"); text = fs.readFileSync(file(), "utf8"); const j = JSON.parse(text.replace(/^\uFEFF/, "")); if (!plain(j)) throw new SyntaxError("not an object"); return now = { settings: plain(j.settings) ? j.settings : {}, presets: Array.isArray(j.presets) ? j.presets : [], foley: typeof j.foley === "string" ? j.foley : null }; } catch (e) {
			if (e.code === "ENOENT") return now = { settings: {}, presets: [], foley: null };
			if (!(e instanceof SyntaxError)) throw new Error(`sound.json could not be read: ${said(e)}`); // held by another program: asked again next time, nothing is written over it
			const aside = file().replace(/(\.json)?$/, `.damaged-${Date.now()}.json`); fs.renameSync(file(), aside); note = `The settings and presets of the Sound view were damaged. They are set aside as ${path.basename(aside)}, and new ones begin.`; return now = { settings: {}, presets: [], foley: null };
		}
	};
	const write = async (next) => {
		const text = JSON.stringify(next), to = file(), half = `${to}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`; if (Buffer.byteLength(text) > SOUND.settings) throw new Error("These are more presets than sound.json can hold.");
		try {
			await fs.promises.mkdir(path.dirname(to), { recursive: true }); await fs.promises.writeFile(half, text, { flag: "wx", flush: true });
			for (let n = 0; ; n++) try { await fs.promises.rename(half, to); break; } catch (e) { if (!["EPERM", "EBUSY", "EACCES"].includes(e.code) || n >= 20) throw e; await new Promise((r) => setTimeout(r, 50)); }
		} catch (e) { await fs.promises.rm(half, { force: true }); throw e; }
		now = next;
	};
	const put = (o) => { const p = line.then(() => write({ ...load(), ...o })); line = p.catch(() => { }); return p; };
	return { get: load, put, note: () => { const n = note; note = ""; return n; } };
}
/** Plain values only, as JSON keeps them: what the page sends goes into a file. */
function jsonOf(o, most, what) { let t; try { t = JSON.stringify(o); } catch { t = undefined; } if (t === undefined || t.length > most) throw new Error(`not ${what}`); return JSON.parse(t); }

/** `showOpen`: Windows' dialog, a list of paths for several files, one path or null. root(): the animations folder. granted(file): whether this window opened or saved it. notes(): sound.json. */
function registerSounds({ handle, showOpen, root, granted, notes }) {
	const allowed = (doc) => typeof doc === "string" && path.isAbsolute(doc) && granted(doc);
	/** A preset is used in any file, also when the one it was made in is gone: its sounds are kept in a folder of their own in the settings folder, as if a document lay there. */
	const presetDoc = () => path.join(path.dirname(notes()), "sound-presets", "presets");
	const sounds = shelf({ ends: ENDS, endOf: (b) => `.${kindOf(b)}`, most: SOUND.file, root, allowed: (doc) => doc === presetDoc() || allowed(doc), room: SOUND.room }), kept = soundNotes(notes);
	const soundsOf = (presets) => new Set(presets.flatMap((p) => Array.isArray(p?.held?.files) ? p.held.files : []).filter((f) => isId(f?.sha) && !f.path).map((f) => f.sha));
	/** Once for each start: a sound no preset has needed for 30 days goes. Not at once, or a file that isn't saved yet could lose it. */
	let tidied = false; const tidy = async (presets) => {
		if (tidied) return; tidied = true; const folder = path.join(path.dirname(presetDoc()), "assets"), used = soundsOf(presets); let names; try { names = await fs.promises.readdir(folder); } catch (e) { if (e.code === "ENOENT") return; throw e; }
		for (const n of names) { const id = n.split(".")[0], f = path.join(folder, n); if (!isId(id)) continue; if (used.has(id)) { const now = new Date(); await fs.promises.utimes(f, now, now); } else if (Date.now() - (await fs.promises.stat(f)).mtimeMs > 30 * DAY) await fs.promises.rm(f); }
	};
	/** Folders a missing sound was found in: the next one is probably there too. */
	let found = [];
	/** What the page gets of a file: { name, ext, id, bytes, path }, or { name, refused }. path: null when a document could not name that place. */
	const handOver = (file, bytes) => {
		const name = path.basename(file, path.extname(file)).slice(0, 200) || "Sound", ext = kindOf(bytes); if (!ext) return { name, refused: NO_SOUND };
		return { name, ext, ...sounds.take(bytes, file), bytes, path: linkable(file) ? path.resolve(file) : null };
	};
	/** Several files, read one after the other. `was`: what they were when they were looked at (dropped ones). */
	const takeSounds = async (files, was = null) => {
		if (files.length > SOUND.count) return [{ name: `${files.length} sounds`, refused: `At most ${SOUND.count} sounds come in at a time.` }];
		let room = SOUND.together; const out = [];
		for (const file of files) {
			const name = path.basename(file, path.extname(file));
			try {
				const at = was?.get(file) ? { stat: was.get(file) } : await lookAt(file, true); if (at.why) throw new Refused(at.why); const size = Number(at.stat.size);
				if (size > SOUND.file) throw new Refused(tooBig(size)); if (size > room) throw new Refused("These sounds are too much at once. Import this one by itself."); room -= size;
				out.push(handOver(file, await readSlow(file, at.stat, SOUND.file, 60000)));
			} catch (e) { out.push({ name, refused: e instanceof Refused ? e.message : `It could not be read: ${said(e)}.` }); }
		}
		return out;
	};
	handle("sounds:pick", async () => {
		const files = await showOpen({ title: "Import Sounds", properties: ["openFile", "multiSelections"], filters: [{ name: "Sounds", extensions: KINDS }] });
		return files?.length ? takeSounds(files) : null;
	});
	const record = (r) => { if (!r || !isId(r.id)) throw new Error("not a sound's fingerprint"); return r; };
	/** The bytes with this fingerprint: where the document says the sound lies, beside the document, or wherever it was last seen. Null when it is nowhere. */
	const readSound = async (doc, r) => {
		record(r);
		if (r.path) for (const p of [r.path, ...linkable(r.path) ? found.map((d) => path.join(d, path.basename(r.path))) : []]) { const got = await readNamed(p); if (got.bytes && print(got.bytes) === r.id) return got.bytes; }
		return sounds.find(r.id, doc) ?? sounds.find(r.id, presetDoc());
	};
	handle("sounds:read", readSound);
	/** After a document was saved: its sounds are put beside it. Gives the ones that are nowhere to be found. */
	handle("sounds:keep", async (doc, list) => {
		if (!allowed(doc)) throw new Error("that is not a file this window opened or saved");
		if (!Array.isArray(list) || list.length > 5000) throw new Error("not a list of sounds"); return sounds.keep(doc, list.map((r) => record(r).id));
	});
	handle("sounds:drop", async (id) => sounds.drop(id));
	/** The owner looks for a missing sound. Only the very same sound counts; another one is named as such. */
	handle("sounds:find", async (doc, r) => {
		record(r); const name = typeof r.name === "string" ? r.name.replace(/[\0-\x1f<>:"|?*\\/]/g, " ").trim().slice(0, 200) : "", ext = KINDS.includes(r.ext) ? r.ext : null;
		const mine = (file, bytes) => { sounds.take(bytes, file); const dir = path.dirname(file); found = [dir, ...found.filter((d) => d !== dir)].slice(0, SOUND.folders); return { bytes, path: linkable(file) ? path.resolve(file) : null }; };
		const near = new Set([linkable(r.path) ? path.basename(r.path) : null, name && ext ? `${name}.${ext}` : null, ext ? `${r.id}.${ext}` : null].filter(Boolean));
		for (const d of found) for (const n of near) { const f = path.join(d, n), got = await readNamed(f); if (got.bytes && print(got.bytes) === r.id) return mine(f, got.bytes); }
		const file = await showOpen({ title: `Find "${name || "the sound"}"`, properties: ["openFile"], filters: [{ name: "Sounds", extensions: KINDS }], ...found.length ? { defaultPath: found[0] } : {} }); if (!file) return null;
		try {
			const at = await lookAt(file, true); if (at.why) return { refused: at.why }; if (at.stat.size > BigInt(SOUND.file)) return { refused: tooBig(Number(at.stat.size)) };
			const bytes = await readSlow(file, at.stat, SOUND.file, 60000); if (print(bytes) === r.id) return mine(file, bytes);
			return { refused: `${path.basename(file)} is another sound than the one that is missing${name ? ` (${name})` : ""}, or it was changed since. To use it instead, import it.` };
		} catch (e) { return { refused: e instanceof Refused ? e.message : `It could not be read: ${said(e)}.` }; }
	});
	/** What the view was left with. `note`: one sentence when the file had to be set aside. */
	handle("sounds:settings", async () => { const { settings } = kept.get(), note = kept.note(); return note ? { ...settings, note } : settings; });
	handle("sounds:saveSettings", async (o) => { const s = jsonOf(o, 65536, "settings"); if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("not settings"); delete s.note; await kept.put({ settings: s }); });
	handle("sounds:presets", async () => { const { presets } = kept.get(); await tidy(presets).catch((e) => console.warn(`Old sounds of presets could not be cleared away: ${said(e)}`)); return presets; });
	/** Gives the fingerprints of sounds that are nowhere to be found: their presets are kept, and say so when they are used. */
	handle("sounds:savePresets", async (l) => { if (!Array.isArray(l) || l.length > SOUND.presets || !l.every((p) => p !== null && typeof p === "object" && !Array.isArray(p))) throw new Error("not a list of presets"); const list = jsonOf(l, SOUND.settings, "presets"), had = soundsOf(kept.get().presets), fresh = [...soundsOf(list)].filter((id) => !had.has(id)), lost = fresh.length ? sounds.keep(presetDoc(), fresh) : []; await kept.put({ presets: list }); return lost; });

	return {
		shelf: sounds, take: takeSounds, read: readSound, notes: kept, handOver,
		/** One sound at a place named by Claude or by Foley's index: as `pick` gives it, or { refused }. */
		async takeNamed(file, name) { const got = await readNamed(file); if (got.why) return { name, refused: got.why, gone: got.gone }; const r = handOver(got.path, got.bytes); return name ? { ...r, name: name.slice(0, 200) } : r; },
		/** After Claude wrote a document: its sounds are put beside it. Sentences for what is missing. */
		keepFor(doc, sound) {
			const all = (sound?.files ?? []).filter((f) => f.path === null); if (!all.length) return [];
			try { const lost = sounds.keep(doc, all.map((f) => f.sha)); return lost.length ? [`saved, but the sound file of ${all.filter((f) => lost.includes(f.sha)).map((f) => f.name).join(", ")} is missing`] : []; } catch (e) { return [`the document was saved, but not its sounds: ${e.message}`]; }
		}
	};
}
const print = (b) => crypto.createHash("sha256").update(b).digest("hex");
module.exports = { registerSounds, kindOf, linkable, readNamed, SOUND };
