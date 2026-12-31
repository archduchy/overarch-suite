// MP3, OGG (Vorbis, Opus), FLAC, M4A and AAC as real files, made here by the ffmpeg on this PC from a track of clicks whose places are known, and read the way the app does (sound-audio.js): is the sound as long as it was, and is each
// click where it was? In samples at 48,000. Nothing is played.
const HITS = [.05, .5, 1.2003, 2.1, 2.9], LONG = 3, RATE = 48000;
// name, extension, rate it is made at, what ffmpeg is told
const KINDS = [
	["FLAC 44.1", "flac", 44100, ["-c:a", "flac"]], ["FLAC 48", "flac", 48000, ["-c:a", "flac"]],
	["Vorbis 44.1", "ogg", 44100, ["-c:a", "libvorbis", "-q:a", "6"]], ["Vorbis 48", "ogg", 48000, ["-c:a", "libvorbis", "-q:a", "6"]],
	["Opus", "opus", 48000, ["-c:a", "libopus", "-b:a", "160k"]], ["Opus in .ogg", "ogg", 48000, ["-c:a", "libopus", "-b:a", "96k"]],
	["MP3 44.1", "mp3", 44100, ["-c:a", "libmp3lame", "-b:a", "192k"]], ["MP3 48", "mp3", 48000, ["-c:a", "libmp3lame", "-b:a", "320k"]], ["MP3 24", "mp3", 24000, ["-c:a", "libmp3lame", "-b:a", "96k"]], ["MP3 VBR", "mp3", 44100, ["-c:a", "libmp3lame", "-q:a", "2"]],
	["MP3 that says nothing of its delay", "mp3", 44100, ["-c:a", "libmp3lame", "-b:a", "192k", "-write_xing", "0"]],
	["MP3 whose header names no encoder", "mp3", 44100, ["-c:a", "libmp3lame", "-b:a", "192k"], "LAME|Lav[cf]"],
	["M4A 44.1", "m4a", 44100, ["-c:a", "aac", "-b:a", "192k"]], ["M4A 48", "m4a", 48000, ["-c:a", "aac", "-b:a", "192k"]], ["M4A, head first", "m4a", 48000, ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"]],
	["AAC without a box", "aac", 48000, ["-c:a", "aac", "-b:a", "192k"]]
];
module.exports = async (h) => {
	const { fs, path } = h, { spawnSync } = require("node:child_process"), dir = path.join(process.env.R6T_OUT, "sounds"), url = require("node:url").pathToFileURL(path.join(process.env.R6T_APP, "out", "shared", "sound-wav.mjs")).href, W = await import(url); fs.mkdirSync(dir, { recursive: true });
	const click = (t) => t < 0 || t > .012 ? 0 : .7 * Math.exp(-t * 420) * Math.cos(2 * Math.PI * 2700 * t), shape = Float64Array.from({ length: 480 }, (_, i) => click(i / RATE));
	const found = spawnSync("ffmpeg", ["-version"], { windowsHide: true }); if (found.error) { h.check("ffmpeg is on this PC", false, found.error.message); return; }
	/** Where the click near `about` is, to a part of a sample: the best fit of its shape. */
	const place = (x, about) => { const fit = (s) => { let n = 0; for (let i = 0; i < 480; i++) n += (x[s + i] ?? 0) * shape[i]; return n; }; let s = 0, best = -Infinity; for (let k = Math.round(about) - 5000; k < about + 5000; k++) { const v = fit(k); if (v > best) { best = v; s = k; } } const a = fit(s - 1), c = fit(s + 1); return s + (a - c) / (2 * (a - 2 * best + c) || 1); };
	const got = [];
	const { mayBeLate } = await import(require("node:url").pathToFileURL(path.join(process.env.R6T_APP, "out", "shared", "sound-late.mjs")).href);
	for (const [name, ext, rate, args, blot] of KINDS) {
		const n = LONG * rate, x = Float32Array.from({ length: n }, (_, i) => HITS.reduce((v, t) => v + click(i / rate - t), 0)), wav = path.join(dir, `${rate}.wav`), f = path.join(dir, `${name.replace(/\W+/g, "-")}.${ext}`); fs.writeFileSync(wav, Buffer.from(W.writeWav([x], { rate, bits: 24 })));
		const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", wav, ...args, f], { windowsHide: true }); if (r.status !== 0) { h.check(`${name}: made`, false, String(r.stderr)); continue; }
		if (blot) { const b = fs.readFileSync(f), t = b.toString("latin1"), i = t.indexOf("Info"), at = i + t.slice(i).search(new RegExp(blot)); h.check(`${name}: the encoder's name is there to be taken out`, i > 0 && at > i && at - i < 200, [i, at]); b.write("XXXX", at, "latin1"); fs.writeFileSync(f, b); }
		const a = await h.js(`(async()=>{const A=await import(new URL("./studio/sound-audio.js",location.href).href),b=Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(f).toString("base64"))}),(c)=>c.charCodeAt(0));const a=await A.addBytes(${JSON.stringify(String(got.length).padStart(64, "0"))},b,${JSON.stringify(ext)});return{frames:a.frames,hits:a.hits,x:Array.from(a.channels[0]),channels:a.channels.length}})()`);
		const off = HITS.map((t) => +(place(a.x, t * RATE) - t * RATE).toFixed(2)), hits = HITS.map((t) => { const q = a.hits.map((v) => v[0] - t * RATE).sort((p, s) => Math.abs(p) - Math.abs(s))[0]; return q === undefined ? null : Math.round(q); });
		got.push({ name, said: mayBeLate(fs.readFileSync(f)), longer: a.frames - LONG * RATE, off, hits, count: a.hits.length, channels: a.channels }); h.note(JSON.stringify(got.at(-1)));
	}
	// The browser takes the encoder's delay off by itself wherever the file names it (MP3: the info header, M4A: the edit list, Opus: the pre-skip, Vorbis: the end of each page). These two kinds name none, so it stays, and nobody guesses:
	// an MP3 without that header is late by 576 samples of LAME's and 529 of every MP3 decoder's, at the file's own rate; AAC without a box by the 1024 of ffmpeg's encoder (others take more).
	const LATE = { "MP3 that says nothing of its delay": (576 + 529) * 48000 / 44100, "MP3 whose header names no encoder": (576 + 529) * 48000 / 44100, "AAC without a box": 1024 };
	for (const g of got) {
		const late = LATE[g.name] ?? 0, off = g.off.map((v) => v - late), most = Math.max(...off.map(Math.abs)), hits = g.hits.map((v) => v === null ? Infinity : v - late), far = hits.reduce((m, v) => Math.abs(v) > Math.abs(m) ? v : m, 0);
		h.check(`${g.name}: ${late ? "it is said that it may be late" : "nothing is said of being late"}`, (g.said !== null) === late > 0, g.said);
		h.check(late ? `${g.name}: late by the ${Math.round(late)} samples no file of this kind names, no more` : `${g.name}: as long as it was, every click where it was, to half a sample`, most < .5 && (late ? g.longer >= 0 : g.longer === 0), g);
		// what a lossy format lets be heard a little before a click counts as its beginning: early is right there, late never
		h.check(`${g.name}: all five hits found and no other, at most 5 ms early and never late`, g.count === 5 && hits.every((v) => v > -240 && v < 3), [g.hits, g.count]);
		h.note(`${g.name}: length ${g.longer >= 0 ? "+" : ""}${g.longer}, clicks off by ${Math.max(...g.off.map(Math.abs)).toFixed(2)} samples at most, hits by ${Math.round(far)}${late ? ` after the ${Math.round(late)} (${(late / 48).toFixed(1)} ms) that stay` : ""}`);
	}
	h.check("All kinds were tried", got.length === KINDS.length, got.length);
};
