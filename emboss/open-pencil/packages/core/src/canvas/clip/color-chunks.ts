const PNG_SIGNATURE_BYTES = 8
/** What a PNG says about its colors; more than one of them can be there. */
const COLOR_CHUNKS: ReadonlySet<string> = new Set(['iCCP', 'cICP', 'gAMA', 'cHRM', 'sRGB'])
const JPEG_PROFILE = 'ICC_PROFILE\0'

const textAt = (bytes: Uint8Array, start: number, length: number): string =>
  new TextDecoder('latin1').decode(bytes.subarray(start, start + length))

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunksOfPNG(file: Uint8Array): Uint8Array {
  const view = viewOf(file)
  const found: Uint8Array[] = []
  for (let at = PNG_SIGNATURE_BYTES; at + 12 <= file.length;) {
    const type = textAt(file, at + 4, 4)
    if (type === 'IDAT') break
    const end = at + 12 + view.getUint32(at)
    if (COLOR_CHUNKS.has(type)) found.push(file.subarray(at, end))
    at = end
  }
  return joined(found)
}

/** The profile of a JPEG, which is cut into numbered parts when it is long. */
function profileOfJPEG(file: Uint8Array): Uint8Array {
  const view = viewOf(file)
  const parts: Array<{ number: number; bytes: Uint8Array }> = []
  for (let at = 2; at + 4 <= file.length && file[at] === 0xff && file[at + 1] !== 0xda;) {
    const end = at + 2 + view.getUint16(at + 2)
    const start = at + 4 + JPEG_PROFILE.length
    if (file[at + 1] === 0xe2 && textAt(file, at + 4, JPEG_PROFILE.length) === JPEG_PROFILE)
      parts.push({ number: file[start], bytes: file.subarray(start + 2, end) })
    at = end
  }
  return joined(parts.toSorted((a, b) => a.number - b.number).map(({ bytes }) => bytes))
}

function profileOfWebp(file: Uint8Array): Uint8Array {
  const view = viewOf(file)
  for (let at = 12; at + 8 <= file.length;) {
    const length = view.getUint32(at + 4, true)
    if (textAt(file, at, 4) === 'ICCP') return file.subarray(at + 8, at + 8 + length)
    at += 8 + length + (length % 2)
  }
  return new Uint8Array()
}

/**
 * The chunks a PNG of a picture's own color values needs before its pixels, so that they mean what
 * they do in `file`; `pack` compresses as zlib does. Null when the file doesn't say what they mean.
 */
export function colorChunksOf(
  file: Uint8Array,
  pack: (profile: Uint8Array) => Uint8Array
): Uint8Array | null {
  let profile = new Uint8Array()
  if (textAt(file, 1, 3) === 'PNG') {
    const chunks = chunksOfPNG(file)
    return chunks.length > 0 ? chunks : null
  }
  if (file[0] === 0xff && file[1] === 0xd8) profile = new Uint8Array(profileOfJPEG(file))
  else if (textAt(file, 0, 4) === 'RIFF') profile = new Uint8Array(profileOfWebp(file))
  if (profile.length === 0) return null
  // A name, which has to be there, its end, and 0 for the one way to pack it there is.
  const body = joined([new TextEncoder().encode('iCCPphoto\0\0'), pack(profile)])
  const chunk = new Uint8Array(body.length + 8)
  viewOf(chunk).setUint32(0, body.length - 4)
  chunk.set(body, 4)
  viewOf(chunk).setUint32(body.length + 4, crc32(body))
  return chunk
}
