import { figFileKind } from '@open-pencil/kiwi/fig/container'
import { allocateBytes } from '@open-pencil/std/arrays'

import {
  LOCAL_HEADER_BYTES,
  zipDirectoryEntries,
  zipDirectoryRange,
  zipEntryDataOffset
} from '../zip/directory'

/** The entries every written archive holds, the document first. */
const ENTRIES = ['canvas.fig', 'thumbnail.png', 'meta.json']

/** A canvas's header and version, and the lengths of its two chunks. */
const CANVAS_FRAME_BYTES = 20

/** Enough for the document's local header, name and own header. */
const HEAD_BYTES = 256

/** How much of the end is kept: the directory of an archive of some ten thousand images. */
const TAIL_BYTES = 1024 * 1024

/** The first and last bytes of what passes through, and how many there were. */
class ArchiveEnds {
  size = 0
  private head = new Uint8Array()
  private tail: Uint8Array[] = []
  private tailSize = 0

  add(chunk: Uint8Array): void {
    this.size += chunk.byteLength
    if (this.head.byteLength < HEAD_BYTES)
      this.head = joined([this.head, chunk.subarray(0, HEAD_BYTES - this.head.byteLength)])
    // Copied, as whoever takes the chunk may write over it.
    this.tail.push(chunk.slice(-TAIL_BYTES))
    this.tailSize += Math.min(chunk.byteLength, TAIL_BYTES)
    while (this.tailSize - this.tail[0].byteLength >= TAIL_BYTES)
      this.tailSize -= this.tail.shift()?.byteLength ?? 0
  }

  /** What is wrong with the archive that passed through, or null. */
  fault(): string | null {
    const tail = joined(this.tail)
    const tailStart = this.size - tail.byteLength
    const range = zipDirectoryRange(tail)
    if (!range || range.offset + range.size !== tailStart + range.endRecordOffsetInTail)
      return 'it ends early'
    // One of more images than the kept end lists is only checked to be complete.
    if (range.offset < tailStart) return this.canvasFault(0, this.size)
    const start = range.offset - tailStart
    const entries = zipDirectoryEntries(tail.subarray(start, start + range.size))
    if (entries?.length !== range.entryCount) return 'its list of contents is damaged'
    const missing = ENTRIES.find((name) => !entries.some((entry) => entry.name === name))
    if (missing) return `it has no ${missing}`
    const outside = entries.find((entry) => entry.localOffset + entry.compressedSize > range.offset)
    if (outside) return `its ${outside.name} is cut off`
    const canvas = entries.find((entry) => entry.name === ENTRIES[0])
    return this.canvasFault(canvas?.localOffset ?? 0, canvas?.compressedSize ?? 0)
  }

  /** What is wrong with the document's entry at `localOffset`, `size` bytes long, or null. */
  private canvasFault(localOffset: number, size: number): string | null {
    const header = this.head.subarray(localOffset, localOffset + LOCAL_HEADER_BYTES)
    const [name] = ENTRIES
    const entry = { name, method: 0, compressedSize: size, size, localOffset }
    const start = zipEntryDataOffset(entry, header)
    const isCanvas = start !== null && figFileKind(this.head.subarray(start)) !== null
    return isCanvas && size > CANVAS_FRAME_BYTES ? null : 'it holds no document'
  }
}

function joined(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = allocateBytes(parts.reduce((size, part) => size + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}

/**
 * `stream` as it is, failing at its end when what passed through is no complete `.fig` archive, so
 * that whoever writes it to a file keeps the file it was to replace. Only the archive's ends are
 * looked at, which costs a save nothing that shows.
 */
export function checkedFigStream(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const ends = new ArchiveEnds()
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        ends.add(chunk)
        controller.enqueue(chunk)
      },
      flush() {
        const fault = ends.fault()
        if (fault) throw new Error(`The file could not be written: ${fault}`)
      }
    })
  )
}
