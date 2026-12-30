const CRC_TABLES = (() => {
  const tables = Array.from({ length: 8 }, () => new Uint32Array(256))
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    tables[0][n] = c >>> 0
  }
  for (let n = 0; n < 256; n++) {
    for (let t = 1; t < 8; t++) {
      const c = tables[t - 1][n]
      tables[t][n] = (tables[0][c & 255] ^ (c >>> 8)) >>> 0
    }
  }
  return tables
})()

/** CRC-32 as PNG uses it, eight bytes a step. */
export function crc32(bytes: Uint8Array): number {
  const [t0, t1, t2, t3, t4, t5, t6, t7] = CRC_TABLES
  let c = 0xffffffff
  let i = 0
  const whole = bytes.length - (bytes.length % 8)
  for (; i < whole; i += 8) {
    c ^= bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)
    c =
      t7[c & 255] ^
      t6[(c >>> 8) & 255] ^
      t5[(c >>> 16) & 255] ^
      t4[c >>> 24] ^
      t3[bytes[i + 4]] ^
      t2[bytes[i + 5]] ^
      t1[bytes[i + 6]] ^
      t0[bytes[i + 7]]
  }
  for (; i < bytes.length; i++) c = t0[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const ADLER = 65521

export function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < bytes.length;) {
    const end = Math.min(i + 3800, bytes.length)
    for (; i < end; i++) {
      a += bytes[i]
      b += a
    }
    a %= ADLER
    b %= ADLER
  }
  return ((b << 16) | a) >>> 0
}

/** The checksum of two pieces joined, from the checksum of each and the length of the second. */
export function joinAdler32(first: number, second: number, secondLength: number): number {
  const rest = secondLength % ADLER
  const a1 = first & 0xffff
  const a2 = second & 0xffff
  const a = (a1 + a2 - 1 + ADLER) % ADLER
  const b = ((first >>> 16) + (second >>> 16) + rest * ((a1 - 1 + ADLER) % ADLER)) % ADLER
  return ((b << 16) | a) >>> 0
}
