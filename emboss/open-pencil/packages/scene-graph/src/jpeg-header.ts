const PREFIX = 0xff
const START = 0xd8
const START_OF_SCAN = 0xda
/** Markers no frame comes after: another start, the end, and a scan. */
const ENDS = new Set([START, 0xd9, START_OF_SCAN])
/** The segment a camera writes the orientation in. */
const EXIF = 0xe1
/** The segment most files begin with, here empty: the reader looks for a frame past the first. */
const FIRST_SEGMENT = [PREFIX, 0xe0, 0, 2]
/** Markers among those of frames that stand for something else. */
const NO_FRAMES = new Set([0xc4, 0xc8, 0xcc])
const BASELINE_FRAME = 0xc0
/** What a frame begins with: a byte for its precision, then its height and width. */
const FRAME_SIZE = 5

/** Markers that stand alone, without a length or data after them. */
const isAlone = (marker: number) => marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)

const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && !NO_FRAMES.has(marker)

/** Where the byte after the next `FF` is that names a marker; padding and stray bytes go by. */
function nextMarker(data: Uint8Array, from: number): number {
  let at = from
  while (at < data.length && !(data[at] > 0 && data[at] !== PREFIX && data[at - 1] === PREFIX)) at++
  return at
}

export const isJpeg = (data: Uint8Array) => data[0] === PREFIX && data[1] === START

/**
 * The start of a JPEG as every reader of headers knows it: only the segments that tell its size
 * and orientation, and a frame of any coding, arithmetic too, named as the common one. It finds
 * them as decoders do, past `FF` bytes that pad a marker, stray bytes and markers without data, and
 * stops at the first frame: a reader that lost its way there could take a size from bytes no
 * decoder looks at. Null for bytes that are no JPEG up to its frame.
 */
export function plainJpegHeader(data: Uint8Array): Uint8Array | null {
  if (!isJpeg(data)) return null
  const kept: Uint8Array[] = [Uint8Array.of(PREFIX, START, ...FIRST_SEGMENT)]
  let at = 2
  for (;;) {
    // A marker follows an `FF` of its own, never the last byte of what came before.
    const marker = nextMarker(data, at + 1)
    if (marker >= data.length) return null
    at = marker + 1
    if (isAlone(data[marker])) continue
    if (ENDS.has(data[marker])) return null
    if (isFrame(data[marker])) {
      const size = data.subarray(at + 2, at + 2 + FRAME_SIZE)
      if (size.length < FRAME_SIZE) return null
      // The reader looks past a frame for the marker after it.
      const after = Uint8Array.of(PREFIX, START_OF_SCAN, 0, 2)
      return joined([
        ...kept,
        Uint8Array.of(PREFIX, BASELINE_FRAME, 0, 2 + FRAME_SIZE),
        size,
        after
      ])
    }
    const end = at + (data[at] << 8) + data[at + 1]
    // A segment is at least as long as its length, which `end` counts.
    if (!(end >= at + 2 && end <= data.length)) return null
    if (data[marker] === EXIF) kept.push(Uint8Array.of(PREFIX, EXIF), data.subarray(at, end))
    at = end
  }
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  return bytes
}
