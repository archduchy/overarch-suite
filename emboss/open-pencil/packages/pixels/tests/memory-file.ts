import type { JournalFile } from '#pixels/journal/log'

/** A file in memory that behaves like one in the browser's own storage. */
export class MemoryFile implements JournalFile {
  bytes = new Uint8Array(0)
  /** Writes stop here, as on a full disk or in a crash. */
  room = Infinity

  read(into: Uint8Array<ArrayBuffer>, { at }: { at: number }): number {
    const part = this.bytes.subarray(at, at + into.length)
    into.set(part)
    return part.length
  }

  write(from: Uint8Array<ArrayBuffer>, { at }: { at: number }): number {
    const fits = Math.max(0, Math.min(from.length, this.room - at))
    const next = new Uint8Array(Math.max(this.bytes.length, at + fits))
    next.set(this.bytes)
    next.set(from.subarray(0, fits), at)
    this.bytes = next
    return fits
  }

  truncate(size: number): void {
    this.bytes = this.bytes.slice(0, size)
  }

  getSize(): number {
    return this.bytes.length
  }

  flushed = 0

  flush(): void {
    this.flushed++
  }
}
