import { Composer } from '../blend/compose'
import {
  TILE,
  clipRect,
  keysIn,
  pixelsOf,
  txOf,
  tyOf,
  type PixelRect,
  type Tile,
  type TileGrid
} from '../tiles'
import { TileTable } from './lift'
import { invertMatrix, movedBounds, wholeMatrix, type AffineMatrix } from './matrix'

/** `hard` takes the nearest pixel, for pixel art; `smooth` mixes neighbours. */
export type Sampling = 'smooth' | 'hard'

/** Shrinking further than this reads single pixels, there are more than enough of them. */
const MANY = 4
/** The most samples along one side of a pixel; beyond it a picture is a dot. */
const MOST = 64

/**
 * Draws pixels onto tiles through a matrix. Colours are mixed by how visible they are, so
 * see-through pixels never bleed in. The outside border of the pixels stays sharp: only the
 * share of a pixel it covers makes it see-through.
 */
export class Placement {
  /** Where the pixels end up, cut to the picture; null when nothing is left to see. */
  readonly bounds: PixelRect | null
  private readonly table: TileTable
  private readonly back: AffineMatrix | null
  private readonly exact: boolean
  private readonly composer = new Composer({})
  /** Samples per pixel across and down. */
  private readonly across: number
  private readonly down: number
  private readonly single: boolean
  private readonly sum: Float64Array = new Float64Array(4)

  constructor(
    source: TileGrid,
    private readonly box: PixelRect,
    matrix: AffineMatrix,
    private readonly how: Sampling,
    width = source.width,
    height = source.height
  ) {
    if (!matrix.every(Number.isFinite)) throw new RangeError('The matrix is not a number')
    const whole = wholeMatrix(matrix)
    this.exact = whole !== null
    this.back = invertMatrix(whole ?? matrix)
    this.table = new TileTable(source)
    this.bounds = this.back ? clipRect(movedBounds(box, whole ?? matrix), width, height) : null
    const [a, b, c, d] = this.back ?? [1, 0, 0, 1]
    this.across = Math.min(MOST, Math.max(1, Math.ceil(Math.hypot(a, b) - 1e-6)))
    this.down = Math.min(MOST, Math.max(1, Math.ceil(Math.hypot(c, d) - 1e-6)))
    this.single = Math.max(this.across, this.down) > MANY
  }

  /** The tiles that get something. */
  *keys(): Generator<number> {
    if (!this.bounds) return
    for (const key of keysIn(this.bounds)) if (this.partOf(key)) yield key
  }

  /** The box of a tile, counted inside it, that can change; null for none. */
  partOf(key: number): PixelRect | null {
    if (!this.bounds) return null
    const left = txOf(key) * TILE
    const top = tyOf(key) * TILE
    const part = clipRect(
      {
        x0: this.bounds.x0 - left,
        y0: this.bounds.y0 - top,
        x1: this.bounds.x1 - left,
        y1: this.bounds.y1 - top
      },
      TILE,
      TILE
    )
    if (!part) return null
    let x0 = TILE
    let x1 = 0
    for (let y = part.y0; y < part.y1; y++) {
      const [from, to] = this.reach(top + y, left + part.x0, left + part.x1)
      if (from >= to) continue
      x0 = Math.min(x0, from - left)
      x1 = Math.max(x1, to - left)
    }
    return x0 < x1 ? { ...part, x0, x1 } : null
  }

  /** Draws into one tile, whose bytes are those of the picture below. */
  draw(out: Tile, key: number): void {
    const part = this.partOf(key)
    if (!part) return
    const left = txOf(key) * TILE
    const top = tyOf(key) * TILE
    for (let y = part.y0; y < part.y1; y++) {
      const [from, to] = this.reach(top + y, left + part.x0, left + part.x1)
      if (from >= to) continue
      if (this.exact || this.how === 'hard') this.nearestRow(out, y, top + y, left, from, to)
      else this.smoothRow(out, y, top + y, left, from, to)
    }
  }

  /** The stretch of a row that can meet the box, a little too long rather than too short. */
  private reach(y: number, from: number, to: number): [number, number] {
    if (!this.back) return [from, from]
    const [a, b, c, d, e, f] = this.back
    const { x0, y0, x1, y1 } = this.box
    let lo = from
    let hi = to
    for (const [step, start, min, max] of [
      [a, c * (y + 0.5) + e, x0 - Math.hypot(a, c), x1 + Math.hypot(a, c)],
      [b, d * (y + 0.5) + f, y0 - Math.hypot(b, d), y1 + Math.hypot(b, d)]
    ]) {
      if (Math.abs(step) < 1e-9) {
        if (start < min || start > max) return [from, from]
        continue
      }
      const p = (min - start) / step
      const q = (max - start) / step
      lo = Math.max(lo, Math.floor(Math.min(p, q) - 0.5))
      hi = Math.min(hi, Math.ceil(Math.max(p, q) + 0.5))
    }
    return [lo, hi]
  }

  private nearestRow(
    out: Tile,
    row: number,
    y: number,
    left: number,
    from: number,
    to: number
  ): void {
    const { back, box, table, composer } = this
    if (!back) return
    const [a, b, c, d, e, f] = back
    const whole = pixelsOf(out)
    let last: Tile | undefined
    let words = whole
    for (let x = from; x < to; x++) {
      const u = Math.floor(a * (x + 0.5) + c * (y + 0.5) + e + 1e-7)
      const v = Math.floor(b * (x + 0.5) + d * (y + 0.5) + f + 1e-7)
      if (u < box.x0 || v < box.y0 || u >= box.x1 || v >= box.y1) continue
      const tile = table.tiles[(v >> 8) * table.columns + (u >> 8)]
      if (!tile) continue
      if (tile !== last) {
        last = tile
        words = pixelsOf(tile)
      }
      const s = ((v & 255) * TILE + (u & 255)) * 4
      const at = row * TILE + x - left
      const o = at * 4
      const alpha = tile[s + 3]
      // Over nothing, or covering fully: the very same bytes, also those of a hidden colour.
      if (out[o + 3] === 0 || alpha === 255) whole[at] = words[s >> 2]
      else composer.put(out, o, tile[s], tile[s + 1], tile[s + 2], alpha / 255)
    }
  }

  private smoothRow(
    out: Tile,
    row: number,
    y: number,
    left: number,
    from: number,
    to: number
  ): void {
    const { back, box, sum, across, down, single } = this
    if (!back) return
    const [a, b, c, d, e, f] = back
    const wideU = Math.hypot(a, c)
    const wideV = Math.hypot(b, d)
    const share = 1 / (across * down)
    for (let x = from; x < to; x++) {
      const u = a * (x + 0.5) + c * (y + 0.5) + e
      const v = b * (x + 0.5) + d * (y + 0.5) + f
      const cover = overlap(u, box.x0, box.x1, wideU) * overlap(v, box.y0, box.y1, wideV)
      if (cover <= 0) continue
      sum.fill(0)
      for (let j = 0; j < down; j++) {
        const dy = (j + 0.5) / down - 0.5
        for (let i = 0; i < across; i++) {
          const dx = (i + 0.5) / across - 0.5
          const su = u + a * dx + c * dy
          const sv = v + b * dx + d * dy
          if (single) this.addPixel(Math.floor(su), Math.floor(sv), 1)
          else this.addMixed(su - 0.5, sv - 0.5)
        }
      }
      const alpha = sum[3]
      if (alpha <= 0) continue
      const o = (row * TILE + x - left) * 4
      const seen = Math.min(1, (alpha * share * cover) / 255)
      this.composer.put(out, o, sum[0] / alpha, sum[1] / alpha, sum[2] / alpha, seen)
    }
  }

  /** Four neighbours by their distance. Outside the box its border pixels go on. */
  private addMixed(u: number, v: number): void {
    const u0 = Math.floor(u)
    const v0 = Math.floor(v)
    const p = u - u0
    const q = v - v0
    this.addPixel(u0, v0, (1 - p) * (1 - q))
    if (p > 0) this.addPixel(u0 + 1, v0, p * (1 - q))
    if (q > 0) {
      this.addPixel(u0, v0 + 1, (1 - p) * q)
      if (p > 0) this.addPixel(u0 + 1, v0 + 1, p * q)
    }
  }

  private addPixel(u: number, v: number, weight: number): void {
    const { box, table, sum } = this
    const x = Math.min(box.x1 - 1, Math.max(box.x0, u))
    const y = Math.min(box.y1 - 1, Math.max(box.y0, v))
    const tile = table.tiles[(y >> 8) * table.columns + (x >> 8)]
    if (!tile) return
    const o = ((y & 255) * TILE + (x & 255)) * 4
    const seen = tile[o + 3] * weight
    sum[0] += tile[o] * seen
    sum[1] += tile[o + 1] * seen
    sum[2] += tile[o + 2] * seen
    sum[3] += seen
  }
}

/** How much of a pixel `wide` across, with its middle at `at`, lies between two borders. */
function overlap(at: number, from: number, to: number, wide: number): number {
  const a = Math.min(1, Math.max(0, 0.5 + (at - from) / wide))
  const b = Math.min(1, Math.max(0, 0.5 + (to - at) / wide))
  return Math.max(0, a + b - 1)
}
