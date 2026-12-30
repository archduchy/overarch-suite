import { TILE, TILE_PIXELS, clipRect, keyOf, keysIn, txOf, tyOf, type PixelRect } from '../tiles'

export type MaskTile = Uint8Array<ArrayBuffer>
export type Combine = 'replace' | 'add' | 'subtract' | 'intersect'

/** The one shared tile that is selected everywhere, so big plain selections cost no memory. */
export const FULL_MASK_TILE: MaskTile = new Uint8Array(TILE_PIXELS).fill(255)

const words = (tile: MaskTile) => new Uint32Array(tile.buffer, tile.byteOffset, TILE_PIXELS >> 2)

function combineTiles(a: MaskTile, b: MaskTile, how: Combine): MaskTile {
  const out = new Uint8Array(TILE_PIXELS)
  if (how === 'add') for (let i = 0; i < TILE_PIXELS; i++) out[i] = Math.max(a[i], b[i])
  else if (how === 'subtract') {
    for (let i = 0; i < TILE_PIXELS; i++) out[i] = Math.min(a[i], 255 - b[i])
  } else for (let i = 0; i < TILE_PIXELS; i++) out[i] = Math.min(a[i], b[i])
  return out
}

/** The box of a tile's non-zero pixels inside the tile, or null. */
function tileBounds(tile: MaskTile): PixelRect | null {
  if (tile === FULL_MASK_TILE) return { x0: 0, y0: 0, x1: TILE, y1: TILE }
  let x0 = TILE
  let x1 = 0
  let y0 = TILE
  let y1 = 0
  for (let y = 0; y < TILE; y++) {
    const row = y * TILE
    let left = 0
    while (left < TILE && tile[row + left] === 0) left++
    if (left === TILE) continue
    let right = TILE
    while (tile[row + right - 1] === 0) right--
    if (left < x0) x0 = left
    if (right > x1) x1 = right
    if (y < y0) y0 = y
    y1 = y + 1
  }
  return x1 === 0 ? null : { x0, y0, x1, y1 }
}

/**
 * A selection or a layer mask: 0 to 255 for every pixel, in shared tiles. A missing tile is 0
 * everywhere. Masks and their tiles never change once made; every function gives a new one.
 */
export class Mask {
  readonly tiles = new Map<number, MaskTile>()

  constructor(
    readonly width: number,
    readonly height: number
  ) {}

  static all(width: number, height: number): Mask {
    return Mask.fromRows(width, height, { x0: 0, y0: 0, x1: width, y1: height }, (_y, row) => {
      row.fill(255)
    })
  }

  /**
   * Builds a mask row by row. `fill` gets a zeroed row that starts at the clipped box's left
   * edge (`Math.max(0, Math.floor(box.x0))`).
   */
  static fromRows(
    width: number,
    height: number,
    box: PixelRect,
    fill: (y: number, row: Uint8Array) => void
  ): Mask {
    const mask = new Mask(width, height)
    const area = clipRect(box, width, height)
    if (!area) return mask
    const row = new Uint8Array(area.x1 - area.x0)
    const firstTx = area.x0 >> 8
    const lastTx = (area.x1 - 1) >> 8
    for (let ty = area.y0 >> 8; ty <= (area.y1 - 1) >> 8; ty++) {
      const line = Array.from({ length: lastTx - firstTx + 1 }, () => new Uint8Array(TILE_PIXELS))
      const from = Math.max(area.y0, ty * TILE)
      const to = Math.min(area.y1, ty * TILE + TILE)
      for (let y = from; y < to; y++) {
        row.fill(0)
        fill(y, row)
        for (let tx = firstTx; tx <= lastTx; tx++) {
          const a = Math.max(area.x0, tx * TILE)
          const b = Math.min(area.x1, tx * TILE + TILE)
          const part = row.subarray(a - area.x0, b - area.x0)
          line[tx - firstTx].set(part, (y & 255) * TILE + (a & 255))
        }
      }
      line.forEach((tile, i) => mask.put(keyOf(firstTx + i, ty), tile))
    }
    return mask
  }

  static fromDense(px: Uint8Array, width: number, height: number): Mask {
    return Mask.fromRows(width, height, { x0: 0, y0: 0, x1: width, y1: height }, (y, row) => {
      row.set(px.subarray(y * width, y * width + width))
    })
  }

  /**
   * Only for a mask that is still being built, with a tile nobody else holds. Plain tiles become
   * the shared one or none.
   */
  put(key: number, tile: MaskTile): void {
    const cols = Math.min(TILE, this.width - txOf(key) * TILE)
    const rows = Math.min(TILE, this.height - tyOf(key) * TILE)
    if (tile[0] === 255 && isFullInside(tile, cols, rows)) {
      this.tiles.set(key, FULL_MASK_TILE)
      return
    }
    if (cols < TILE) for (let y = 0; y < rows; y++) tile.fill(0, y * TILE + cols, (y + 1) * TILE)
    if (rows < TILE) tile.fill(0, rows * TILE)
    if (words(tile).every((v) => v === 0)) this.tiles.delete(key)
    else this.tiles.set(key, tile)
  }

  get empty(): boolean {
    return this.tiles.size === 0
  }

  at(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0
    const tile = this.tiles.get(keyOf(x >> 8, y >> 8))
    return tile ? tile[(y & 255) * TILE + (x & 255)] : 0
  }

  /** Copies pixels `x0` to `x0 + out.length` of one row, 0 outside the picture. */
  readRow(y: number, x0: number, out: Uint8Array): void {
    out.fill(0)
    if (y < 0 || y >= this.height) return
    const from = Math.max(0, x0)
    const to = Math.min(this.width, x0 + out.length)
    for (let x = from; x < to;) {
      const end = Math.min(to, ((x >> 8) + 1) * TILE)
      const tile = this.tiles.get(keyOf(x >> 8, y >> 8))
      const at = (y & 255) * TILE + (x & 255)
      if (tile) out.set(tile.subarray(at, at + end - x), x - x0)
      x = end
    }
  }

  dense(): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(this.width * this.height)
    for (let y = 0; y < this.height; y++) {
      this.readRow(y, 0, out.subarray(y * this.width, (y + 1) * this.width))
    }
    return out
  }

  combine(other: Mask, how: Combine): Mask {
    if (how === 'replace') return other
    const out = new Mask(this.width, this.height)
    for (const key of new Set([...this.tiles.keys(), ...other.tiles.keys()])) {
      const a = this.tiles.get(key)
      const b = other.tiles.get(key)
      if (!a || !b) {
        const kept = a ? how !== 'intersect' : how === 'add'
        const tile = a ?? b
        if (kept && tile) out.tiles.set(key, tile)
      } else if (b === FULL_MASK_TILE) {
        if (how !== 'subtract') out.tiles.set(key, how === 'add' ? FULL_MASK_TILE : a)
      } else if (a === FULL_MASK_TILE && how !== 'subtract') {
        out.tiles.set(key, how === 'add' ? FULL_MASK_TILE : b)
      } else out.put(key, combineTiles(a, b, how))
    }
    return out
  }

  invert(): Mask {
    return Mask.all(this.width, this.height).combine(this, 'subtract')
  }

  /** The smallest box that holds every pixel above 0, or null for an empty mask. */
  bounds(): PixelRect | null {
    let box: PixelRect | null = null
    for (const [key, tile] of this.tiles) {
      const left = txOf(key) * TILE
      const top = tyOf(key) * TILE
      if (box && left >= box.x0 && top >= box.y0 && left + TILE <= box.x1 && top + TILE <= box.y1) {
        continue
      }
      const inner = tileBounds(tile)
      if (!inner) continue
      const x0 = left + inner.x0
      const y0 = top + inner.y0
      const x1 = Math.min(this.width, left + inner.x1)
      const y1 = Math.min(this.height, top + inner.y1)
      box = box
        ? {
            x0: Math.min(box.x0, x0),
            y0: Math.min(box.y0, y0),
            x1: Math.max(box.x1, x1),
            y1: Math.max(box.y1, y1)
          }
        : { x0, y0, x1, y1 }
    }
    return box
  }

  /** Whether two masks hold the same values. */
  equals(other: Mask): boolean {
    if (this.width !== other.width || this.height !== other.height) return false
    if (this.width === 0 || this.height === 0) return true
    const a = new Uint8Array(this.width)
    const b = new Uint8Array(this.width)
    for (const key of keysIn({ x0: 0, y0: 0, x1: this.width, y1: this.height })) {
      if (this.tiles.get(key) === other.tiles.get(key)) continue
      const cols = Math.min(TILE, this.width - txOf(key) * TILE)
      const top = tyOf(key) * TILE
      for (let y = top; y < Math.min(this.height, top + TILE); y++) {
        this.readRow(y, txOf(key) * TILE, a.subarray(0, cols))
        other.readRow(y, txOf(key) * TILE, b.subarray(0, cols))
        for (let x = 0; x < cols; x++) if (a[x] !== b[x]) return false
      }
    }
    return true
  }
}

/** Whether every pixel of the tile that lies inside the picture is selected. */
function isFullInside(tile: MaskTile, cols: number, rows: number): boolean {
  for (let y = 0; y < rows; y++) {
    for (let i = y * TILE; i < y * TILE + cols; i++) if (tile[i] !== 255) return false
  }
  return true
}
