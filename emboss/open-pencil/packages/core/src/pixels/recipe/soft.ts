import { Mask, TILE, featherMask, keyOf, type PixelRect, type Tile } from '@open-pencil/pixels'

import type { TileSource } from '#core/pixels/show/levels'

/** A blur wider than this looks the same worked out on fewer pixels. */
const MOST_FEATHER = 6
/** How many pixels stand for one along each side, where the blur is worked out on fewer. */
const SAMPLES = 4

export interface LevelTiles {
  tiles: TileSource
  width: number
  height: number
}

/** The value of a mask's grey pixel; a see-through one hides, as a missing tile does. */
const valueAt = (tile: Tile, o: number): number =>
  tile[o + 3] === 255 ? tile[o] : (tile[o] * tile[o + 3]) / 255

/** How a soft edge is previewed: `step` pixels as one, softened over `feather` of those. */
export interface SoftPlan {
  step: number
  feather: number
  /** How far round a pixel it looks, in pixels of the level. */
  reach: number
}

export function softPlan(feather: number): SoftPlan {
  let step = 1
  while (feather / step > MOST_FEATHER) step *= 2
  const small = feather / step
  return { step, feather: small, reach: (Math.ceil(3 * small + 2) + 1) * step }
}

/** The part of a softened mask that lies in a box of a level. */
export class SoftPart {
  private readonly values: Uint8Array
  private readonly x0: number
  private readonly y0: number
  private readonly cols: number
  private readonly rows: number
  private readonly line: Float64Array

  constructor(
    mask: LevelTiles,
    box: Readonly<PixelRect>,
    private readonly plan: SoftPlan
  ) {
    const { step, reach, feather } = plan
    const low = (at: number) => Math.max(0, Math.floor((at - reach) / step))
    const high = (at: number, end: number) =>
      Math.min(Math.ceil(end / step), Math.ceil((at + reach) / step))
    this.x0 = low(box.x0)
    this.y0 = low(box.y0)
    this.cols = Math.max(1, high(box.x1, mask.width) - this.x0)
    this.rows = Math.max(1, high(box.y1, mask.height) - this.y0)
    this.line = new Float64Array(this.cols)
    const hard = this.read(mask)
    const soft = featherMask(Mask.fromDense(hard, this.cols, this.rows), feather)
    this.values = new Uint8Array(this.cols * this.rows)
    for (let y = 0; y < this.rows; y++) {
      soft.readRow(y, 0, this.values.subarray(y * this.cols, (y + 1) * this.cols))
    }
  }

  /** The mask's own values, each the average of a few of the pixels it stands for. */
  private read(mask: LevelTiles): Uint8Array {
    const { step } = this.plan
    if (step === 1) return this.copy(mask)
    const stride = Math.max(1, step / SAMPLES)
    const across = Math.min(mask.width, (this.x0 + this.cols) * step)
    const out = new Uint8Array(this.cols * this.rows)
    const sums = new Float64Array(this.cols)
    for (let y = 0; y < this.rows; y++) {
      sums.fill(0)
      const top = (this.y0 + y) * step
      const bottom = Math.min(mask.height, top + step)
      for (let py = top; py < bottom; py += stride) this.addRow(mask, py, across, stride, sums)
      const down = Math.ceil((bottom - top) / stride)
      for (let x = 0; x < this.cols; x++) {
        const along = Math.ceil(Math.min(step, across - (this.x0 + x) * step) / stride)
        out[y * this.cols + x] = Math.round(sums[x] / (down * along))
      }
    }
    return out
  }

  /** The mask's own values as they are. */
  private copy({ tiles }: LevelTiles): Uint8Array {
    const { x0, y0, cols } = this
    const out = new Uint8Array(cols * this.rows)
    for (let y = 0; y < this.rows; y++) {
      const py = y0 + y
      for (let x = 0; x < cols;) {
        const px = x0 + x
        const end = Math.min(cols, x + TILE - (px & 255))
        const row = out.subarray(y * cols + x, y * cols + end)
        hardRow(tiles.get(keyOf(px >> 8, py >> 8)), py & 255, px & 255, row)
        x = end
      }
    }
    return out
  }

  /** Adds up every `stride`th value of one row of the level, for each value made from it. */
  private addRow(
    { tiles }: LevelTiles,
    py: number,
    across: number,
    stride: number,
    sums: Float64Array
  ): void {
    const { step } = this.plan
    const left = this.x0 * step
    for (let px = left; px < across;) {
      const tile = tiles.get(keyOf(px >> 8, py >> 8))
      const end = Math.min(across, ((px >> 8) + 1) * TILE)
      if (!tile) {
        px = end
        continue
      }
      const row = (py & 255) * TILE
      for (; px < end; px += stride) {
        sums[Math.floor((px - left) / step)] += valueAt(tile, (row + (px & 255)) * 4)
      }
    }
  }

  /** Reads one row of the level from `x` on. */
  row(y: number, x: number, out: Uint8Array): void {
    const { step } = this.plan
    const { values, cols } = this
    if (step === 1) {
      const at = (y - this.y0) * cols + x - this.x0
      out.set(values.subarray(at, at + out.length))
      return
    }
    const down = Math.min(this.rows - 1, Math.max(0, (y + 0.5) / step - 0.5 - this.y0))
    const upper = Math.floor(down) * cols
    const lower = Math.min(this.rows - 1, Math.floor(down) + 1) * cols
    const share = down - Math.floor(down)
    const { line } = this
    for (let i = 0; i < cols; i++) {
      line[i] = values[upper + i] + (values[lower + i] - values[upper + i]) * share
    }
    for (let i = 0; i < out.length; i++) {
      const at = Math.min(cols - 1, Math.max(0, (x + i + 0.5) / step - 0.5 - this.x0))
      const from = Math.floor(at)
      const value = line[from]
      out[i] = from + 1 < cols ? value + (line[from + 1] - value) * (at - from) + 0.5 : value + 0.5
    }
  }
}

/** Reads one row of a mask's level as it is. */
export function hardRow(tile: Tile | undefined, y: number, x: number, out: Uint8Array): void {
  if (!tile) {
    out.fill(0)
    return
  }
  for (let i = 0, o = (y * TILE + x) * 4; i < out.length; i++, o += 4) out[i] = valueAt(tile, o)
}
