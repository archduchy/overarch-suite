const decoder = new TextDecoder()

/** Reads a binary Roblox file's numbers and texts, refusing to read past its end. */
export class ByteReader {
  readonly #data: Uint8Array
  readonly #view: DataView
  #at: number

  constructor(data: Uint8Array, at = 0) {
    this.#data = data
    this.#view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    this.#at = at
  }

  get atEnd(): boolean {
    return this.#at >= this.#data.length
  }

  #take(length: number): number {
    const start = this.#at
    if (length < 0 || start + length > this.#data.length)
      throw new Error('The file is damaged: it ends too soon')
    this.#at += length
    return start
  }

  skip(length: number): void {
    this.#take(length)
  }

  bytes(length: number): Uint8Array {
    const start = this.#take(length)
    return this.#data.subarray(start, start + length)
  }

  ascii(length: number): string {
    let text = ''
    for (const code of this.bytes(length)) text += String.fromCharCode(code)
    return text
  }

  string(): string {
    return decoder.decode(this.bytes(this.uint32()))
  }

  uint8(): number {
    return this.#view.getUint8(this.#take(1))
  }

  uint16(): number {
    return this.#view.getUint16(this.#take(2), true)
  }

  uint32(): number {
    return this.#view.getUint32(this.#take(4), true)
  }

  float32(): number {
    return finite(this.#view.getFloat32(this.#take(4), true))
  }

  float64(): number {
    return finite(this.#view.getFloat64(this.#take(8), true))
  }

  /** `count` numbers saved side by side: all their highest bytes first, then the next ones. */
  uints(count: number): number[] {
    const data = this.bytes(count * 4)
    return Array.from(
      { length: count },
      (_, index) =>
        ((data[index] << 24) |
          (data[index + count] << 16) |
          (data[index + count * 2] << 8) |
          data[index + count * 3]) >>>
        0
    )
  }

  /** Whole numbers with their sign in the lowest bit. */
  ints(count: number): number[] {
    return this.uints(count).map((value) => (value >>> 1) ^ -(value & 1))
  }

  /** Numbers whose bits are turned by one, so that their sign is the lowest. */
  floats(count: number): number[] {
    const view = new DataView(new ArrayBuffer(4))
    return this.uints(count).map((value) => {
      view.setUint32(0, ((value >>> 1) | (value << 31)) >>> 0)
      return finite(view.getFloat32(0))
    })
  }

  /** Ids of objects, each saved as its distance from the one before. */
  referents(count: number): number[] {
    let last = 0
    return this.ints(count).map((step) => (last += step))
  }
}

const finite = (value: number) => (Number.isFinite(value) ? value : 0)
