import { COVER } from '#pixels/blend/paint'
import { DabMask } from '#pixels/stroke/dab-mask'
import { TILE, keyOf } from '#pixels/tiles'

import type { Tip } from '../stroke/tip'

/** The strength of a tip at every pixel of a square, 0 to 1, its middle in the middle. */
export class TipShape {
  readonly values: Float32Array
  private radius = -1

  constructor(
    private readonly tip: Tip,
    private readonly side: number
  ) {
    this.values = new Float32Array(side * side)
  }

  set(radius: number): void {
    if (radius === this.radius) return
    this.radius = radius
    const { side, values } = this
    const mask = new DabMask(side, side, this.tip)
    mask.stamp(Float64Array.of(side / 2, side / 2, radius, 1, 1))
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const tile = mask.tiles.get(keyOf(x >> 8, y >> 8))
        values[y * side + x] = tile ? tile[(y & 255) * TILE + (x & 255)] / COVER : 0
      }
    }
  }
}
