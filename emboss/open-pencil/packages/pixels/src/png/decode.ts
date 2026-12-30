import { TileGrid } from '../tiles'
import { crc32 } from './checksums'

/** Why a PNG could not be read here; a browser may still be able to show it. */
export class PNGError extends Error {
  override name = 'PNGError'
}

export interface PNGLimits {
  maxSide: number
  maxPixels: number
}

const DEFAULT_LIMITS: PNGLimits = { maxSide: 16384, maxPixels: 100_000_000 }

/** Values per pixel for each PNG colour type. */
const CHANNELS: Record<number, number | undefined> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

const NAMES = new TextDecoder('latin1')

interface Parsed {
  width: number
  height: number
  type: number
  channels: number
  palette: Uint8Array
  /** The alpha of palette entries, or the one colour that is see-through. */
  clear: Uint8Array | null
  data: Uint8Array[]
}

function readHeader(data: Uint8Array, limits: PNGLimits) {
  if (data.length !== 13) throw new PNGError('Broken PNG header')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const width = view.getUint32(0)
  const height = view.getUint32(4)
  const type = data[9]
  const channels = CHANNELS[type]
  if (data[8] !== 8 || channels === undefined || data[12] !== 0) {
    throw new PNGError('Only plain 8-bit PNG files can be read exactly')
  }
  if (width === 0 || height === 0) throw new PNGError('Empty PNG')
  if (width > limits.maxSide || height > limits.maxSide || width * height > limits.maxPixels) {
    throw new PNGError('The picture is too large')
  }
  return { width, height, type, channels }
}

function parse(file: Uint8Array, limits: PNGLimits): Parsed {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  if (file.length < 33 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) {
    throw new PNGError('Not a PNG file')
  }
  let header: ReturnType<typeof readHeader> | null = null
  const palette = new Uint8Array(768)
  let clear: Uint8Array | null = null
  const data: Uint8Array[] = []
  for (let at = 8; ;) {
    if (at + 12 > file.length) throw new PNGError('The PNG file is cut off')
    const length = view.getUint32(at)
    if (at + 12 + length > file.length) throw new PNGError('The PNG file is cut off')
    const type = NAMES.decode(file.subarray(at + 4, at + 8))
    const body = file.subarray(at + 8, at + 8 + length)
    if (crc32(file.subarray(at + 4, at + 8 + length)) !== view.getUint32(at + 8 + length)) {
      throw new PNGError('The PNG file is damaged')
    }
    if (type === 'IHDR') header = readHeader(body, limits)
    else if (type === 'PLTE') palette.set(body.subarray(0, 768))
    else if (type === 'tRNS') clear = body
    else if (type === 'IDAT') data.push(body)
    else if (type === 'IEND') break
    at += 12 + length
  }
  if (!header) throw new PNGError('Broken PNG header')
  return { ...header, palette, clear, data }
}

/** Unpacks to exactly `size` bytes; a file that claims less or holds more is refused. */
async function inflate(parts: Uint8Array[], size: number): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (const part of parts) controller.enqueue(part.slice())
      controller.close()
    }
  })
  const reader = source.pipeThrough(new DecompressionStream('deflate')).getReader()
  const out = new Uint8Array(size)
  let at = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (at + value.length > size) throw new PNGError('The PNG file holds too much data')
      out.set(value, at)
      at += value.length
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined)
    if (error instanceof PNGError) throw error
    throw new PNGError('The PNG file is damaged', { cause: error })
  }
  if (at !== size) throw new PNGError('The PNG file is cut off')
  return out
}

function paeth(left: number, up: number, corner: number): number {
  const guess = left + up - corner
  const toLeft = Math.abs(guess - left)
  const toUp = Math.abs(guess - up)
  const toCorner = Math.abs(guess - corner)
  if (toLeft <= toUp && toLeft <= toCorner) return left
  return toUp <= toCorner ? up : corner
}

/** Undoes the row filters in place. */
function unfilter(raw: Uint8Array, row: number, height: number, step: number): void {
  for (let y = 0; y < height; y++) {
    const start = y * (row + 1)
    const filter = raw[start]
    const at = start + 1
    const above = at - row - 1
    if (filter === 0) continue
    if (filter > 4) throw new PNGError('The PNG file is damaged')
    if (filter === 1) for (let x = step; x < row; x++) raw[at + x] += raw[at + x - step]
    else if (filter === 2) {
      if (y > 0) for (let x = 0; x < row; x++) raw[at + x] += raw[above + x]
    } else {
      for (let x = 0; x < row; x++) {
        const left = x >= step ? raw[at + x - step] : 0
        const up = y > 0 ? raw[above + x] : 0
        const corner = x >= step && y > 0 ? raw[above + x - step] : 0
        raw[at + x] += filter === 3 ? (left + up) >> 1 : paeth(left, up, corner)
      }
    }
  }
}

/** One row of any colour type as RGBA. */
function toRgba(png: Parsed, row: Uint8Array, out: Uint8ClampedArray): void {
  const { type, channels, clear, palette } = png
  for (let x = 0, i = 0, o = 0; x < png.width; x++, i += channels, o += 4) {
    if (type === 3) {
      out.set(palette.subarray(row[i] * 3, row[i] * 3 + 3), o)
      out[o + 3] = clear?.[row[i]] ?? 255
      continue
    }
    const color = type === 2 || type === 6
    out[o] = row[i]
    out[o + 1] = color ? row[i + 1] : row[i]
    out[o + 2] = color ? row[i + 2] : row[i]
    if (type === 4 || type === 6) out[o + 3] = row[i + channels - 1]
    else {
      let same = clear !== null
      for (let c = 0; same && c < channels; c++) same = clear?.[c * 2 + 1] === row[i + c]
      out[o + 3] = same ? 0 : 255
    }
  }
}

/** Reads any 8-bit PNG without interlacing, exactly. Throws `PNGError` for everything else. */
export async function decodePNG(
  file: Uint8Array,
  limits: PNGLimits = DEFAULT_LIMITS
): Promise<TileGrid> {
  const png = parse(file, limits)
  const row = png.width * png.channels
  const raw = await inflate(png.data, (row + 1) * png.height)
  unfilter(raw, row, png.height, png.channels)
  const px = new Uint8ClampedArray(png.width * png.height * 4)
  const wide = png.width * 4
  for (let y = 0; y < png.height; y++) {
    const from = y * (row + 1) + 1
    const line = raw.subarray(from, from + row)
    if (png.type === 6) px.set(line, y * wide)
    else toRgba(png, line, px.subarray(y * wide, (y + 1) * wide))
  }
  return TileGrid.fromRgba(px, png.width, png.height)
}
