import { TILE, keyOf, txOf, tyOf, TileGrid, type PixelRect, type Tile } from '@open-pencil/pixels'

const HALF = TILE / 2
export const WHOLE_TILE: Readonly<PixelRect> = { x0: 0, y0: 0, x1: TILE, y1: TILE }

/** Where in tiles something changed: tile key to the box inside that tile. */
export type Changed = Map<number, PixelRect>

/** `keys` as tiles that changed all over. */
export const wholeTiles = (keys: Iterable<number>): Changed =>
  new Map([...keys].map((key) => [key, { ...WHOLE_TILE }]))

/** Adds `box` of tile `key` to what changed. */
export function addChanged(changed: Changed, key: number, box: Readonly<PixelRect>): void {
  const held = changed.get(key)
  if (!held) {
    changed.set(key, { ...box })
    return
  }
  held.x0 = Math.min(held.x0, box.x0)
  held.y0 = Math.min(held.y0, box.y0)
  held.x1 = Math.max(held.x1, box.x1)
  held.y1 = Math.max(held.y1, box.y1)
}

/** What changed, as it lands in the copy of half the size. */
function halved(changed: Changed): Changed {
  const next: Changed = new Map()
  for (const [key, box] of changed) {
    const tx = txOf(key)
    const ty = tyOf(key)
    const left = (tx & 1) * HALF
    const top = (ty & 1) * HALF
    addChanged(next, keyOf(tx >> 1, ty >> 1), {
      x0: left + (box.x0 >> 1),
      y0: top + (box.y0 >> 1),
      x1: left + ((box.x1 + 1) >> 1),
      y1: top + ((box.y1 + 1) >> 1)
    })
  }
  return next
}

/**
 * Averages four pixels into one, by their alpha, so the hidden colour of see-through pixels never
 * shows at an edge.
 */
function averageRow(from: Tile, i: number, to: Tile, o: number, count: number): void {
  for (let x = 0; x < count; x++, o += 4, i += 8) {
    const j = i + TILE * 4
    const a0 = from[i + 3]
    const a1 = from[i + 7]
    const a2 = from[j + 3]
    const a3 = from[j + 7]
    const sum = a0 + a1 + a2 + a3
    if (sum === 1020) {
      to[o] = (from[i] + from[i + 4] + from[j] + from[j + 4] + 2) >> 2
      to[o + 1] = (from[i + 1] + from[i + 5] + from[j + 1] + from[j + 5] + 2) >> 2
      to[o + 2] = (from[i + 2] + from[i + 6] + from[j + 2] + from[j + 6] + 2) >> 2
      to[o + 3] = 255
    } else if (sum === 0) {
      to.fill(0, o, o + 4)
    } else {
      for (let c = 0; c < 3; c++) {
        const total = from[i + c] * a0 + from[i + 4 + c] * a1 + from[j + c] * a2
        to[o + c] = (total + from[j + 4 + c] * a3) / sum
      }
      to[o + 3] = sum / 4
    }
  }
}

/**
 * A picture with smaller copies of itself, each half the size of the one before, made when first
 * asked for and kept up to date where the picture changes.
 */
export class PictureLevels {
  private readonly copies: Map<number, Tile>[] = []
  /** A level shown in place of the picture's own, while a stroke is only drawn there. */
  private cover: { level: number; grid: TileGrid } | null = null

  constructor(readonly grid: TileGrid) {}

  /** The tiles to show at level `n`. */
  level(n: number): ReadonlyMap<number, Tile> {
    return this.cover?.level === n ? this.cover.grid.tiles : this.own(n)
  }

  /**
   * Shows a copy of level `n` in its place and gives it, to be drawn on; it starts with the tiles
   * of the level, which stay as they are.
   */
  coverLevel(n: number): TileGrid {
    const { width, height } = this.grid
    const grid = new TileGrid(Math.max(1, width >> n), Math.max(1, height >> n))
    grid.tiles = new Map(this.own(n))
    this.cover = { level: n, grid }
    return grid
  }

  uncover(): void {
    this.cover = null
  }

  private own(n: number): ReadonlyMap<number, Tile> {
    if (n === 0) return this.grid.tiles
    for (let i = this.copies.length + 1; i <= n; i++) {
      const copy = new Map<number, Tile>()
      this.copies.push(copy)
      const above = this.own(i - 1)
      const keys = new Set([...above.keys()].map((key) => keyOf(txOf(key) >> 1, tyOf(key) >> 1)))
      for (const key of keys) this.shrink(i, key, WHOLE_TILE)
    }
    return this.copies[n - 1]
  }

  /** Brings the smaller copies up to date and gives what changed in each level, 0 first. */
  touch(changed: Changed): Changed[] {
    const levels = [changed]
    for (let n = 1; n <= this.copies.length; n++) {
      const next = halved(levels[n - 1])
      for (const [key, box] of next) this.shrink(n, key, box)
      levels.push(next)
    }
    return levels
  }

  private shrink(n: number, key: number, box: Readonly<PixelRect>): void {
    const above = this.own(n - 1)
    const copy = this.copies[n - 1]
    const before = copy.get(key)
    const out = before ?? new Uint8ClampedArray(TILE * TILE * 4)
    let any = false
    for (let quarter = 0; quarter < 4; quarter++) {
      const qx = quarter & 1
      const qy = quarter >> 1
      const from = above.get(keyOf(txOf(key) * 2 + qx, tyOf(key) * 2 + qy))
      any ||= from !== undefined
      const x0 = Math.max(0, box.x0 - qx * HALF)
      const x1 = Math.min(HALF, box.x1 - qx * HALF)
      const y1 = Math.min(HALF, box.y1 - qy * HALF)
      if (x0 >= x1) continue
      for (let y = Math.max(0, box.y0 - qy * HALF); y < y1; y++) {
        const to = ((qy * HALF + y) * TILE + qx * HALF + x0) * 4
        if (from) averageRow(from, (y * 2 * TILE + x0 * 2) * 4, out, to, x1 - x0)
        else if (before) out.fill(0, to, to + (x1 - x0) * 4)
      }
    }
    if (any) copy.set(key, out)
    else copy.delete(key)
  }
}
