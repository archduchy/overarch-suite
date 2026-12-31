import type { Mask } from '#pixels/mask/mask'
import { ellipseMask, polygonMask, type PixelPoint } from '#pixels/mask/shapes'
import { TileGrid } from '#pixels/tiles'

import { numbers } from '../helpers'

export type Color = readonly [number, number, number]

/** A picture made pixel by pixel from red, green, blue and alpha. */
export function drawn(
  width: number,
  height: number,
  pixel: (x: number, y: number) => readonly [number, number, number, number]
): TileGrid {
  const px = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) px.set(pixel(x, y), (y * width + x) * 4)
  }
  return TileGrid.fromRgba(px, width, height)
}

/** An object over a background, mixed by `cover` (0 to 255), with grain and a slope of light. */
export function scene(cover: Mask, object: Color, ground: Color, grain = 0, slope = 0): TileGrid {
  const next = numbers(21)
  const values = cover.dense()
  return drawn(cover.width, cover.height, (x, y) => {
    const share = values[y * cover.width + x] / 255
    const light = (slope * x) / cover.width
    const at = (c: number) =>
      object[c] * share +
      ground[c] * (1 - share) +
      light +
      (grain ? (next() % (2 * grain + 1)) - grain : 0)
    return [at(0), at(1), at(2), 255]
  })
}

/** The share of pixels on which two masks disagree by more than half. */
export function disagreement(a: Mask, b: Mask): number {
  const left = a.dense()
  const right = b.dense()
  let n = 0
  for (let i = 0; i < left.length; i++) if (Math.abs(left[i] - right[i]) > 127) n++
  return n / left.length
}

/** The average difference of two masks where a third one is set. */
export function averageGap(a: Mask, b: Mask, where: Mask): number {
  const left = a.dense()
  const right = b.dense()
  const picked = where.dense()
  let sum = 0
  let n = 0
  for (let i = 0; i < left.length; i++) {
    if (picked[i] === 0) continue
    sum += Math.abs(left[i] - right[i])
    n++
  }
  return sum / n
}

/** A drawn line round a place, with a corner every few pixels. */
export const oval = (x: number, y: number, rx: number, ry: number): PixelPoint[] =>
  Array.from({ length: 120 }, (_, i) => ({
    x: x + rx * Math.cos((i / 60) * Math.PI),
    y: y + ry * Math.sin((i / 60) * Math.PI)
  }))

/** A ball with thin slanted hairs, one to two pixels wide, that stand out from it. */
export function hairy(width: number, height: number): Mask {
  let mask = ellipseMask(width, height, { x0: 140, y0: 80, x1: 300, y1: 220 })
  for (let i = 0; i < 40; i++) {
    const turn = (i / 40) * 2 * Math.PI + 0.05
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
    const half = 0.5 + (i % 3) * 0.25
    const at = (far: number, side: number) => ({
      x: 220 + cos * far - sin * side,
      y: 150 + sin * far + cos * side
    })
    const hair = [at(60, -half), at(112, -half), at(112, half), at(60, half)]
    mask = mask.combine(polygonMask(width, height, hair), 'add')
  }
  return mask
}
