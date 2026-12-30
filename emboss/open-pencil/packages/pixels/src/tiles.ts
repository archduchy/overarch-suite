/**
 * Pixels in tiles of 256 x 256, straight (not premultiplied) 8-bit RGBA. A committed tile never
 * changes: an edit makes new tiles, so undo keeps references instead of copies.
 */
export const TILE = 256
export const TILE_PIXELS = TILE * TILE
export const TILE_BYTES = TILE_PIXELS * 4

export type Tile = Uint8ClampedArray<ArrayBuffer>

/** Whole pixels, `x1` and `y1` not included. */
export interface PixelRect {
  x0: number
  y0: number
  x1: number
  y1: number
}

const BIAS = 32768

/** One number for a tile's place, so it can be a key in a Map. */
export const keyOf = (tx: number, ty: number) => (ty + BIAS) * 65536 + (tx + BIAS)
export const txOf = (key: number) => (key % 65536) - BIAS
export const tyOf = (key: number) => Math.floor(key / 65536) - BIAS

/** The same bytes as whole pixels, one 32-bit number each. */
export const pixelsOf = (tile: Tile) => new Uint32Array(tile.buffer, tile.byteOffset, TILE_PIXELS)

export const emptyTile = (): Tile => new Uint8ClampedArray(TILE_BYTES)

export function isEmptyTile(tile: Tile): boolean {
  const px = pixelsOf(tile)
  for (let i = 0; i < TILE_PIXELS; i++) if (px[i] !== 0) return false
  return true
}

export function sameTile(a: Tile | undefined, b: Tile | undefined): boolean {
  if (a === b) return true
  if (!a) return b === undefined || isEmptyTile(b)
  if (!b) return isEmptyTile(a)
  const pa = pixelsOf(a)
  const pb = pixelsOf(b)
  for (let i = 0; i < TILE_PIXELS; i++) if (pa[i] !== pb[i]) return false
  return true
}

/** The box cut down to a picture's size, or null when nothing is left. */
export function clipRect(box: PixelRect, width: number, height: number): PixelRect | null {
  const x0 = Math.max(0, Math.floor(box.x0))
  const y0 = Math.max(0, Math.floor(box.y0))
  const x1 = Math.min(width, Math.ceil(box.x1))
  const y1 = Math.min(height, Math.ceil(box.y1))
  return x0 < x1 && y0 < y1 ? { x0, y0, x1, y1 } : null
}

/** Grows `into` so it also holds `box`. */
export function growRect(into: PixelRect, box: PixelRect): void {
  if (box.x0 < into.x0) into.x0 = box.x0
  if (box.y0 < into.y0) into.y0 = box.y0
  if (box.x1 > into.x1) into.x1 = box.x1
  if (box.y1 > into.y1) into.y1 = box.y1
}

/** Every tile a box of whole pixels touches, row by row. */
export function* keysIn(box: PixelRect): Generator<number> {
  for (let ty = box.y0 >> 8; ty <= (box.y1 - 1) >> 8; ty++) {
    for (let tx = box.x0 >> 8; tx <= (box.x1 - 1) >> 8; tx++) yield keyOf(tx, ty)
  }
}

/** A picture's pixels. A tile that is missing is see-through black everywhere. */
export class TileGrid {
  tiles = new Map<number, Tile>()

  constructor(
    readonly width: number,
    readonly height: number
  ) {}

  static fromRgba(px: Uint8ClampedArray | Uint8Array, width: number, height: number): TileGrid {
    if (px.byteLength !== width * height * 4) throw new RangeError('Wrong number of pixel bytes')
    const grid = new TileGrid(width, height)
    const aligned = px.byteOffset % 4 === 0 ? px : px.slice()
    const src = new Uint32Array(aligned.buffer, aligned.byteOffset, width * height)
    for (const key of grid.allKeys()) {
      const left = txOf(key) * TILE
      const top = tyOf(key) * TILE
      const tile = emptyTile()
      const out = pixelsOf(tile)
      const cols = Math.min(TILE, width - left)
      const rows = Math.min(TILE, height - top)
      let any = 0
      for (let y = 0; y < rows; y++) {
        const from = (top + y) * width + left
        out.set(src.subarray(from, from + cols), y * TILE)
        if (any === 0) for (let x = 0; x < cols; x++) any |= out[y * TILE + x]
      }
      if (any !== 0) grid.tiles.set(key, tile)
    }
    return grid
  }

  toRgba(): Uint8ClampedArray<ArrayBuffer> {
    const out = new Uint32Array(this.width * this.height)
    for (const [key, tile] of this.tiles) {
      const left = txOf(key) * TILE
      const top = tyOf(key) * TILE
      const src = pixelsOf(tile)
      const cols = Math.min(TILE, this.width - left)
      const rows = Math.min(TILE, this.height - top)
      for (let y = 0; y < rows; y++) {
        out.set(src.subarray(y * TILE, y * TILE + cols), (top + y) * this.width + left)
      }
    }
    return new Uint8ClampedArray(out.buffer)
  }

  /** The same picture as its own grid; the tiles are shared, never copied. */
  clone(): TileGrid {
    const grid = new TileGrid(this.width, this.height)
    grid.tiles = new Map(this.tiles)
    return grid
  }

  bounds(): PixelRect {
    return { x0: 0, y0: 0, x1: this.width, y1: this.height }
  }

  /** Every place a tile can be, whether there is one or not. */
  *allKeys(): Generator<number> {
    if (this.width > 0 && this.height > 0) yield* keysIn(this.bounds())
  }

  /** Red, green, blue and alpha, 0 to 255. Outside the picture everything is 0. */
  colorAt(x: number, y: number): [number, number, number, number] {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return [0, 0, 0, 0]
    const tile = this.tiles.get(keyOf(x >> 8, y >> 8))
    if (!tile) return [0, 0, 0, 0]
    const at = ((y & 255) * TILE + (x & 255)) * 4
    return [tile[at], tile[at + 1], tile[at + 2], tile[at + 3]]
  }

  bytes(): number {
    return this.tiles.size * TILE_BYTES
  }
}
