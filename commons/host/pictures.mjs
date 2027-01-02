// What an uploaded picture really is, read from its first bytes: only PNG, JPEG and WebP, and its size before anybody opens it.
const MOVING = 1600; // a moving one costs everybody who looks at it far more: its longest side
export function look(b) {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString('latin1', 12, 16) === 'IHDR') return { ext: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1]; if (m === 0xff) { i++; continue; }
      if (m === 0xd9 || m === 0xda) return null;
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { ext: 'jpg', w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
      const n = b.readUInt16BE(i + 2); if (n < 2) return null; i += 2 + n;
    }
    return null;
  }
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const k = b.toString('latin1', 12, 16);
    if (k === 'VP8X') { const w = 1 + b.readUIntLE(24, 3), h = 1 + b.readUIntLE(27, 3); return b[20] & 2 && Math.max(w, h) > MOVING ? null : { ext: 'webp', w, h }; }
    if (k === 'VP8 ') return { ext: 'webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (k === 'VP8L') { const v = b.readUInt32LE(21); return { ext: 'webp', w: 1 + (v & 0x3fff), h: 1 + ((v >>> 14) & 0x3fff) }; }
  }
  return null;
}
export const TYPE = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
