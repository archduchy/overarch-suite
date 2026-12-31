// Files whose sound may begin a little late: an encoder puts some silence before the sound, and most kinds of files say how much, so that it is taken off when they are read. An MP3 without an info header of LAME's or ffmpeg's and bare AAC
// don't say it. How late they are nobody can know (measured: 25.1 ms for LAME's MP3, 21.3 ms for ffmpeg's AAC), so nothing is moved; it is said. Loads nothing, for the window and the main program.
const text = (b, i, n) => i + n <= b.length ? String.fromCharCode(...b.subarray(i, i + n)) : "", RATES = [44100, 48000, 32000], NAMES = ["LAME", "Lavf", "Lavc"];
const V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

/** The length in bytes of the AAC frame at i; 0: there is none. */
const aacAt = (b, i) => { if (i + 7 > b.length || b[i] !== 255 || (b[i + 1] & 246) !== 240 || (b[i + 2] >> 2 & 15) > 12) return 0; const n = (b[i + 3] & 3) << 11 | b[i + 4] << 3 | b[i + 5] >> 5; return n > 7 ? n : 0; };
/** The MP3 frame (layer III) at i: { size, first: MPEG 1, mono }; null: there is none. */
const mp3At = (b, i) => {
	if (i + 4 > b.length || b[i] !== 255 || (b[i + 1] & 224) !== 224) return null; const kind = b[i + 1] >> 3 & 3, layer = b[i + 1] >> 1 & 3, bits = b[i + 2] >> 4, r = b[i + 2] >> 2 & 3; if (kind === 1 || layer !== 1 || bits === 0 || bits === 15 || r === 3) return null;
	const first = kind === 3, rate = RATES[r] / (first ? 1 : kind === 2 ? 2 : 4); return { size: Math.floor((first ? 144000 * V1[bits] : 72000 * V2[bits]) / rate) + (b[i + 2] >> 1 & 1), first, mono: b[i + 3] >> 6 === 3 };
};
/** Does the first frame at i carry an info header that names the delay? */
const named = (b, i, { first, mono }) => {
	let k = i + 4 + (first ? mono ? 17 : 32 : mono ? 9 : 17); if (!["Xing", "Info"].includes(text(b, k, 4)) || k + 8 > b.length) return false; const has = b[k + 7]; k += 8;
	for (const [bit, long] of [[1, 4], [2, 4], [4, 100], [8, 4]]) if (has & bit) k += long; return NAMES.includes(text(b, k, 4));
};
/** "mp3" or "aac" when these bytes are surely such a file and don't say how late their sound begins (three frames in a row are there); else null. */
export function mayBeLate(b) {
	let i = 0; while (text(b, i, 3) === "ID3" && i + 10 <= b.length) i += 10 + ((b[i + 6] & 127) << 21 | (b[i + 7] & 127) << 14 | (b[i + 8] & 127) << 7 | b[i + 9] & 127) + (b[i + 5] & 16 ? 10 : 0);
	while (i < b.length && b[i] === 0) i++; // some tags are followed by zeros
	const a = aacAt(b, i); if (a) { const c = aacAt(b, i + a); return c && aacAt(b, i + a + c) ? "aac" : null; }
	const m = mp3At(b, i); if (!m) return null; const n = mp3At(b, i + m.size); return n && mp3At(b, i + m.size + n.size) && !named(b, i, m) ? "mp3" : null;
}
/** What is said about them, by their names. */
export const lateText = (names) => {
	const n = names.length, list = n > 3 ? `${names.slice(0, 2).join(", ")} and ${n - 2} more` : names.join(n === 2 ? " and " : ", "); return n === 1 ? `${list} may start a little late, because its file doesn't say by how much; if it does, slip it into place (Y).` : `${list} may start a little late, because their files don't say by how much; if they do, slip them into place (Y).`;
};
