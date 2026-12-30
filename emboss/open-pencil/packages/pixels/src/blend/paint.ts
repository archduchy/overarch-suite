import { FULL_MASK_TILE } from '../mask/mask'
import type { MaskTile } from '../mask/mask'
import { TILE, type PixelRect, type Tile } from '../tiles'
import { CHANNEL_BLENDS, blendWholeColor, isWholeColor, type PaintBlend } from './modes'

/** Red, green and blue, 0 to 255. */
export type RGBColor = readonly [number, number, number]

/** How one colour is put onto pixels. */
export interface Paint {
  color: RGBColor
  /** 0 to 1; the most a whole stroke or fill can cover. */
  opacity: number
  blend?: PaintBlend
  /** Takes away instead of painting; the colour stays in the see-through pixels. */
  erase?: boolean
  /** Keeps every pixel as see-through as it is. Erasing then changes nothing. */
  lockAlpha?: boolean
}

/** The value of a mask that covers a pixel fully. */
export const COVER = 65535

/**
 * Linear burn and linear dodge, as the design canvas draws them: worked out on colours already
 * multiplied by their alpha. Gives a multiplied colour, 0 to 255 times the covering alpha.
 */
export function linearMix(
  under: number,
  underAlpha: number,
  over: number,
  overAlpha: number,
  mode: 'dodge' | 'burn'
): number {
  const sum = under * underAlpha + over * overAlpha
  const overlap = underAlpha * overAlpha
  if (mode === 'burn') return Math.max(0, sum - 255 * overlap)
  return Math.min(sum, 255 * (underAlpha + overAlpha - overlap))
}

export function linearOf(mode: PaintBlend | undefined): 'dodge' | 'burn' | null {
  if (mode === 'LINEAR_DODGE') return 'dodge'
  return mode === 'LINEAR_BURN' ? 'burn' : null
}

/** Puts one colour onto tiles through a 16-bit mask. Always starts from the untouched pixels. */
export class Painter {
  /** For every value a channel can have: what the blend mode makes of it. */
  private readonly tables: [Float64Array, Float64Array, Float64Array] | null
  private readonly mixed: [number, number, number] = [0, 0, 0]
  private readonly color01: RGBColor

  constructor(private readonly paint: Paint) {
    const { color, blend = 'NORMAL' } = paint
    this.color01 = [color[0] / 255, color[1] / 255, color[2] / 255]
    if (isWholeColor(blend)) this.tables = null
    else {
      const f = CHANNEL_BLENDS[blend]
      const table = (s: number) => Float64Array.from({ length: 256 }, (_, b) => 255 * f(b / 255, s))
      this.tables = [table(this.color01[0]), table(this.color01[1]), table(this.color01[2])]
    }
  }

  /**
   * Writes the painted pixels of a part of a tile into `out`, which must already hold a copy of
   * `base`. `box` counts inside the tile. Pixels the mask leaves out are not touched.
   */
  apply(
    base: Tile | undefined,
    mask: Uint16Array,
    selection: MaskTile | null,
    out: Tile,
    box: PixelRect
  ): void {
    const picked = selection === FULL_MASK_TILE ? null : selection
    const { erase = false, lockAlpha = false } = this.paint
    if (erase) {
      if (!lockAlpha && base) this.erase(base, mask, picked, out, box)
    } else if (!base) {
      if (!lockAlpha) this.onEmpty(mask, picked, out, box)
    } else this.onPixels(base, mask, picked, out, box, lockAlpha)
  }

  private erase(
    base: Tile,
    mask: Uint16Array,
    picked: MaskTile | null,
    out: Tile,
    box: PixelRect
  ): void {
    const k = this.paint.opacity / COVER
    for (let y = box.y0; y < box.y1; y++) {
      for (let i = y * TILE + box.x0; i < y * TILE + box.x1; i++) {
        if (mask[i] === 0) continue
        const a = picked ? (mask[i] * k * picked[i]) / 255 : mask[i] * k
        out[i * 4 + 3] = base[i * 4 + 3] * (1 - a)
      }
    }
  }

  private onEmpty(mask: Uint16Array, picked: MaskTile | null, out: Tile, box: PixelRect): void {
    const [r, g, b] = this.paint.color
    const k = (this.paint.opacity / COVER) * 255
    for (let y = box.y0; y < box.y1; y++) {
      for (let i = y * TILE + box.x0; i < y * TILE + box.x1; i++) {
        if (mask[i] === 0) continue
        const a = picked ? (mask[i] * k * picked[i]) / 255 : mask[i] * k
        if (a === 0) continue
        const o = i * 4
        out[o] = r
        out[o + 1] = g
        out[o + 2] = b
        out[o + 3] = a
      }
    }
  }

  private onPixels(
    base: Tile,
    mask: Uint16Array,
    picked: MaskTile | null,
    out: Tile,
    box: PixelRect,
    lockAlpha: boolean
  ): void {
    const [r, g, b] = this.paint.color
    const k = this.paint.opacity / COVER
    const { tables, mixed } = this
    const linear = linearOf(this.paint.blend)
    for (let y = box.y0; y < box.y1; y++) {
      for (let i = y * TILE + box.x0; i < y * TILE + box.x1; i++) {
        if (mask[i] === 0) continue
        const a = picked ? (mask[i] * k * picked[i]) / 255 : mask[i] * k
        const o = i * 4
        const under = base[o + 3]
        if (a === 0 || (lockAlpha && under === 0)) continue
        const br = base[o]
        const bg = base[o + 1]
        const bb = base[o + 2]
        let mr: number
        let mg: number
        let mb: number
        if (tables) {
          mr = tables[0][br]
          mg = tables[1][bg]
          mb = tables[2][bb]
        } else {
          this.mixWhole(br, bg, bb)
          mr = mixed[0]
          mg = mixed[1]
          mb = mixed[2]
        }
        if (linear) {
          const ab = lockAlpha ? 1 : under / 255
          const all = a + ab * (1 - a)
          out[o] = linearMix(br, ab, r, a, linear) / all
          out[o + 1] = linearMix(bg, ab, g, a, linear) / all
          out[o + 2] = linearMix(bb, ab, b, a, linear) / all
          if (!lockAlpha) out[o + 3] = all * 255
          continue
        }
        if (under === 255 || lockAlpha) {
          out[o] = br + (mr - br) * a
          out[o + 1] = bg + (mg - bg) * a
          out[o + 2] = bb + (mb - bb) * a
          continue
        }
        const ab = under / 255
        const both = a * ab
        const only = a - both
        const rest = ab - both
        const all = a + rest
        out[o] = (mr * both + r * only + br * rest) / all
        out[o + 1] = (mg * both + g * only + bg * rest) / all
        out[o + 2] = (mb * both + b * only + bb * rest) / all
        out[o + 3] = all * 255
      }
    }
  }

  private mixWhole(br: number, bg: number, bb: number): void {
    const mode = this.paint.blend
    if (!mode || !isWholeColor(mode)) return
    blendWholeColor(mode, [br / 255, bg / 255, bb / 255], this.color01, this.mixed)
    this.mixed[0] *= 255
    this.mixed[1] *= 255
    this.mixed[2] *= 255
  }
}
