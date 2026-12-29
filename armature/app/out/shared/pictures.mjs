// What a picture file is, read from its first bytes only: its kind and size. Nothing is unpacked before this says it is small enough.
import { Refused } from "./glb.mjs";

/** side: pixels along one side; pixels: of one picture; all: of every picture that is loaded at once (4 bytes each); file: bytes of one file. */
export const PICTURE = { side: 8192, pixels: 5e7, all: 1.5e8, file: 64 * 1048576, count: 50 };
export const PICTURE_ENDS = ["png", "jpg", "webp"], PICTURE_MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const no = (says) => { throw new Refused(says); };
const DAMAGED = "This picture is damaged and can't be read.";
const text = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));

/** A JPG's size stands in its first frame header, which any number of other blocks may come before. */
function jpg(b, v) {
	for (let at = 2; at + 9 < b.length;) {
		if (b[at] !== 0xff) no(DAMAGED);
		const m = b[at + 1];
		if (m === 0xff) { at++; continue; }
		if (m === 0x01 || m >= 0xd0 && m <= 0xd8) { at += 2; continue; }
		if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [v.getUint16(at + 7), v.getUint16(at + 5)];
		if (m === 0xd9 || m === 0xda) break;
		const n = v.getUint16(at + 2); if (n < 2) break;
		at += 2 + n;
	}
	return no(DAMAGED);
}
function webp(b, v) {
	const what = text(b, 12, 4), three = (at) => b[at] | b[at + 1] << 8 | b[at + 2] << 16;
	if (what === "VP8X") return [three(24) + 1, three(27) + 1];
	if (what === "VP8L" && b[20] === 0x2f) { const n = v.getUint32(21, true); return [(n & 0x3fff) + 1, (n >>> 14 & 0x3fff) + 1]; }
	if (what === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff];
	return no(DAMAGED);
}

/** { kind: "png" | "jpg" | "webp", w, h } of a picture file's bytes. Throws Refused with a sentence. A JPG taken on its side still has the sides of the file here. */
export function lookAt(bytes) {
	const b = bytes, v = new DataView(b.buffer, b.byteOffset, b.byteLength); let kind, size;
	if (b.length > PICTURE.file) no(`This picture is ${Math.round(b.length / 1048576)} MB; the most Armature takes is ${PICTURE.file / 1048576} MB.`);
	if (b.length >= 4 && b[0] === 0x89 && text(b, 1, 3) === "PNG") { kind = "png"; size = b.length >= 33 && text(b, 12, 4) === "IHDR" ? [v.getUint32(16), v.getUint32(20)] : no(DAMAGED); }
	else if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) { kind = "jpg"; size = jpg(b, v); }
	else if (b.length >= 16 && text(b, 0, 4) === "RIFF" && text(b, 8, 4) === "WEBP") { kind = "webp"; size = b.length >= 30 ? webp(b, v) : no(DAMAGED); }
	else no("This is not a PNG, JPG or WebP picture. Save it as one of these, then import it again.");
	const [w, h] = size;
	if (!w || !h) no(DAMAGED);
	if (w > PICTURE.side || h > PICTURE.side || w * h > PICTURE.pixels) no(`This picture is ${w} × ${h}, which is too large. The most is ${PICTURE.side} on a side and ${PICTURE.pixels / 1e6} million pixels in all.`);
	return { kind, w, h };
}
