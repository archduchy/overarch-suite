import type { MaskTile } from '../mask/mask'
import { TILE_PIXELS, emptyTile, isEmptyTile, type Tile } from '../tiles'
import {
  CHANNEL_BLENDS,
  blendWholeColor,
  isWholeColor,
  type PaintBlend,
  type RGBOut
} from './modes'
import { linearMix, linearOf } from './paint'

/**
 * A tile that is being put together: straight red, green and blue from 0 to 255 and alpha from 0
 * to 1 for every pixel, not rounded. Only the finished stack is rounded, once.
 */
export type OpenTile = Float64Array<ArrayBuffer>

export const openTile = (): OpenTile => new Float64Array(TILE_PIXELS * 4)

/** Opens a finished tile, as see-through as a mask makes it. */
export function openPicture(tile: Tile, picked: MaskTile): OpenTile {
  const out = openTile()
  for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
    out[o] = tile[o]
    out[o + 1] = tile[o + 1]
    out[o + 2] = tile[o + 2]
    out[o + 3] = picked[i] === 255 ? tile[o + 3] / 255 : (tile[o + 3] * picked[i]) / 65025
  }
  return out
}

/** Rounds a tile once everything is mixed. Fully see-through pixels become 0 everywhere. */
export function closeTile(open: OpenTile): Tile | undefined {
  const out = emptyTile()
  for (let o = 0; o < open.length; o += 4) {
    const alpha = Math.round(open[o + 3] * 255)
    if (alpha === 0) continue
    out[o] = open[o]
    out[o + 1] = open[o + 1]
    out[o + 2] = open[o + 2]
    out[o + 3] = alpha
  }
  return isEmptyTile(out) ? undefined : out
}

const clamp = (v: number) => Math.min(255, Math.max(0, v))

/**
 * Puts a tile over another one (W3C Compositing level 1, "source over", section 9.1.4, worked out
 * on straight colours):
 *
 *     alpha  = as + ab * (1 - as)
 *     colour = (as * (1 - ab) * Cs + as * ab * B(Cb, Cs) + (1 - as) * ab * Cb) / alpha
 *
 * With `inside`, the lower tile's shape holds ("source atop"): its alpha stays, and it counts as
 * opaque for the colours, so a soft edge gets the same colours as the middle.
 */
export function blendOver(
  under: OpenTile,
  over: OpenTile,
  opacity: number,
  blend: PaintBlend = 'NORMAL',
  inside = false
): void {
  if (blend === 'NORMAL') normalOver(under, over, opacity, inside)
  else if (linearOf(blend)) linearOver(under, over, opacity, blend, inside)
  else mixedOver(under, over, opacity, blend, inside)
}

function normalOver(under: OpenTile, over: OpenTile, opacity: number, inside: boolean): void {
  for (let o = 0; o < under.length; o += 4) {
    const a = over[o + 3] * opacity
    const ab = under[o + 3]
    if (a === 0 || (inside && ab === 0)) continue
    if (a === 1 || ab === 0) {
      under[o] = over[o]
      under[o + 1] = over[o + 1]
      under[o + 2] = over[o + 2]
      if (!inside) under[o + 3] = a
      continue
    }
    const all = inside ? 1 : a + ab * (1 - a)
    const share = a / all
    under[o] += (over[o] - under[o]) * share
    under[o + 1] += (over[o + 1] - under[o + 1]) * share
    under[o + 2] += (over[o + 2] - under[o + 2]) * share
    if (!inside) under[o + 3] = all
  }
}

/** Linear burn and dodge work on colours already multiplied by their alpha, as the canvas does. */
function linearOver(
  under: OpenTile,
  over: OpenTile,
  opacity: number,
  blend: PaintBlend,
  inside: boolean
): void {
  const mode = linearOf(blend) ?? 'dodge'
  for (let o = 0; o < under.length; o += 4) {
    const a = over[o + 3] * opacity
    if (a === 0 || (inside && under[o + 3] === 0)) continue
    const ab = inside ? 1 : under[o + 3]
    const all = a + ab * (1 - a)
    for (let c = o; c < o + 3; c++) {
      under[c] = clamp(linearMix(under[c], ab, over[c], a, mode) / all)
    }
    if (!inside) under[o + 3] = all
  }
}

function mixedOver(
  under: OpenTile,
  over: OpenTile,
  opacity: number,
  blend: PaintBlend,
  inside: boolean
): void {
  const mixed: RGBOut = [0, 0, 0]
  const channel = isWholeColor(blend) ? null : CHANNEL_BLENDS[blend]
  for (let o = 0; o < under.length; o += 4) {
    const a = over[o + 3] * opacity
    if (a === 0 || (inside && under[o + 3] === 0)) continue
    const ab = inside ? 1 : under[o + 3]
    if (channel) {
      for (let c = 0; c < 3; c++) mixed[c] = channel(under[o + c] / 255, over[o + c] / 255)
    } else if (isWholeColor(blend)) {
      const below: RGBOut = [under[o] / 255, under[o + 1] / 255, under[o + 2] / 255]
      blendWholeColor(blend, below, [over[o] / 255, over[o + 1] / 255, over[o + 2] / 255], mixed)
    }
    const all = a + ab * (1 - a)
    for (let c = 0; c < 3; c++) {
      const source = over[o + c] * (1 - ab) + mixed[c] * 255 * ab
      under[o + c] = clamp((source * a + under[o + c] * ab * (1 - a)) / all)
    }
    if (!inside) under[o + 3] = all
  }
}
