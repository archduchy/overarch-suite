import { COVER } from '../blend/paint'
import { FULL_MASK_TILE, type MaskTile } from '../mask/mask'
import { TILE, type PixelRect, type Tile } from '../tiles'

/** How much each pixel of a tile changes: the piled dabs, the selection and the opacity. */
export interface Cover {
  pile: Uint16Array
  picked: MaskTile | null
  /** 0 to 1 */
  opacity: number
}

/** 0 to 1 for pixel `i`; exactly 1 where everything is full. */
export function amountAt({ pile, picked, opacity }: Cover, i: number): number {
  const a = (pile[i] * opacity) / COVER
  return picked && picked !== FULL_MASK_TILE ? (a * picked[i]) / 255 : a
}

/** The four bytes at `o` as they were; 0 where there was no tile. */
export function copyPixel(base: Tile | undefined, out: Uint8ClampedArray, o: number): void {
  out[o] = base ? base[o] : 0
  out[o + 1] = base ? base[o + 1] : 0
  out[o + 2] = base ? base[o + 2] : 0
  out[o + 3] = base ? base[o + 3] : 0
}

/**
 * Turns pixel `o` of `out`, which holds its old bytes, towards another pixel by `t`, 0 to 1.
 * Both colours count by how visible they are. At 1 the exact bytes of the other pixel arrive.
 */
export function mixPixel(
  out: Uint8ClampedArray,
  o: number,
  to: ArrayLike<number>,
  p: number,
  t: number,
  lockAlpha = false
): void {
  if (t <= 0) return
  const was = out[o + 3]
  if (lockAlpha) {
    if (was === 0 || to[p + 3] === 0) return
    for (let c = 0; c < 3; c++) out[o + c] += (to[p + c] - out[o + c]) * t
    return
  }
  if (t >= 1) {
    for (let c = 0; c < 4; c++) out[o + c] = to[p + c]
    return
  }
  const a = was * (1 - t)
  const b = to[p + 3] * t
  const all = a + b
  // Nothing to see before or after: the hidden colour stays.
  if (all === 0) return
  for (let c = 0; c < 3; c++) out[o + c] = (out[o + c] * a + to[p + c] * b) / all
  out[o + 3] = all
}

/** Turns the covered pixels of a part of a tile towards those of another tile. */
export function mixTile(
  base: Tile | undefined,
  target: Tile | undefined,
  cover: Cover,
  out: Tile,
  box: PixelRect,
  lockAlpha = false
): void {
  const to = target ?? NOTHING
  for (let y = box.y0; y < box.y1; y++) {
    for (let i = y * TILE + box.x0; i < y * TILE + box.x1; i++) {
      if (cover.pile[i] === 0) continue
      const t = amountAt(cover, i)
      if (t <= 0) continue
      copyPixel(base, out, i * 4)
      mixPixel(out, i * 4, to, target ? i * 4 : 0, t, lockAlpha)
    }
  }
}

const NOTHING = new Uint8ClampedArray(4)
