// Which files don't say how late their sound begins: an MP3 without an info header and bare AAC, recognised from three frames in a row; everything else, and what is damaged, is left in peace. Real files, made here by the ffmpeg on this PC.
// How late such a file really is, is measured in sound-formats-window.cjs. Without a window: `node tools/tests/sound-late.cjs`.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { spawnSync } = require("node:child_process"), { pathToFileURL } = require("node:url");
async function run(check, root) {
	const { mayBeLate, lateText } = await import(pathToFileURL(path.join(root, "shared/sound-late.mjs")).href), dir = fs.mkdtempSync(path.join(os.tmpdir(), "armature-late-")), out = path.join(dir, "sound"); try {
	// into a file, not a pipe: the info header is written when the rest is there
	const ff = (...a) => spawnSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=440:duration=1", ...a, out], { windowsHide: true });
	const make = (...a) => { const r = ff(...a); if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`); return new Uint8Array(fs.readFileSync(out)); }; if (ff("-f", "wav").status !== 0) { check("ffmpeg is on this PC", false); return; }
	const mp3 = (...a) => make("-c:a", "libmp3lame", ...a, "-f", "mp3"), bare = ["-write_xing", "0"], all = {};
	for (const [name, a] of Object.entries({ "192k mono": ["-b:a", "192k"], "stereo": ["-ac", "2", "-b:a", "192k"], "48 kHz": ["-ar", "48000", "-b:a", "320k"], "32 kHz": ["-ar", "32000"], "VBR": ["-q:a", "2"], "24 kHz (MPEG 2)": ["-ar", "24000", "-b:a", "64k"], "24 kHz stereo": ["-ar", "24000", "-ac", "2", "-b:a", "96k"], "11 kHz (MPEG 2.5)": ["-ar", "11025", "-b:a", "32k"], "without a tag before it": ["-id3v2_version", "0"] })) {
		const said = mayBeLate(mp3(...a)), not = mayBeLate(all[name] = mp3(...a, ...bare)); check(`MP3, ${name}: with its info header nothing is said, without it is`, said === null && not === "mp3", [said, not]);
	}
	// the header is there, but not written by one whose delay is read: measured in the window test, such a file is late too
	const strange = mp3("-b:a", "192k"), head = Buffer.from(strange).toString("latin1"), at = head.slice(head.indexOf("Info")).search(/LAME|Lav[cf]/) + head.indexOf("Info"); if (at > 0) strange.set([88, 88, 88, 88], at); check("MP3 whose info header names no delay", at > 0 && mayBeLate(strange) === "mp3", [at, mayBeLate(strange)]);
	const cover = new Uint8Array(10 + 5000 + all.stereo.length); cover.set([73, 68, 51, 4, 0, 0, 0, 0, 39, 8]); cover.fill(255, 10, 5010); cover.set(all.stereo, 5010); check("A long tag before it, with a picture's bytes in it", mayBeLate(cover) === "mp3");
	const aac = make("-c:a", "aac", "-f", "adts"); check("AAC without a box", mayBeLate(aac) === "aac");
	for (const [name, a] of Object.entries({ WAV: ["-f", "wav"], FLAC: ["-f", "flac"], Vorbis: ["-c:a", "libvorbis", "-f", "ogg"], Opus: ["-c:a", "libopus", "-f", "ogg"], "AAC in a fragmented M4A": ["-c:a", "aac", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4"], "MP2": ["-c:a", "mp2", "-f", "mp2"] })) check(`${name}: nothing is said`, mayBeLate(make(...a)) === null);
	// only when it is sure: two frames are not enough, and nothing damaged or made up is taken for one, or breaks it
	const size = 627; check("Cut off in its third frame: nothing is said", mayBeLate(all["192k mono"].subarray(0, 45 + size)) === null); check("Nothing, and a few bytes", [[], [255], [255, 251], [73, 68, 51], [255, 241, 80, 0, 0, 0, 0]].every((x) => mayBeLate(Uint8Array.from(x)) === null));
	let seed = 7, wrong = 0, broke = ""; const next = () => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) >>> 16; for (let n = 0; n < 20000; n++) { const b = Uint8Array.from({ length: 1 + next() % 900 }, () => next() & 255); if (n % 2) b[0] = 255; if (n % 4 === 1) b[1] = 251; try { if (mayBeLate(b) !== null) wrong++; } catch (e) { broke = e.stack; } } check("20,000 heaps of bytes: none is taken for such a file, none breaks it", wrong === 0 && broke === "", [wrong, broke]);
	for (const src of [strange, aac, all.VBR]) for (let n = 0; n < 2000; n++) { const b = src.slice(0, 3000); for (let k = 0; k < 6; k++) b[next() % b.length] = next() & 255; try { mayBeLate(b); } catch (e) { broke = e.stack; } } check("6,000 damaged files: none breaks it", broke === "", broke);
	check("What is said, for one, two, three and many", /^Step may start a little late, .* slip it into place \(Y\)\.$/.test(lateText(["Step"])) && /^A and B may .*their files/.test(lateText(["A", "B"])) && lateText(["A", "B", "C"]).startsWith("A, B, C may ") && lateText(["A", "B", "C", "D", "E"]).startsWith("A, B and 3 more may "), lateText(["A", "B"]));
	} finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
module.exports = async (h) => run(h.check, path.join(process.env.R6T_APP, "out"));
if (require.main === module) { let bad = 0; run((n, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok " : "BAD"} ${n}${ok ? "" : ` ${JSON.stringify(got)}`}`); }, path.resolve(__dirname, "../../app/out")).then(() => process.exit(bad ? 1 : 0), (e) => { console.error(e); process.exit(1); }); }
