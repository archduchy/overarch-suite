import type { RGBColor } from '../blend/paint'
import type { TileEdit } from '../edit'
import { editTiles } from '../edited-tiles'
import { FULL_MASK_TILE, type Mask } from '../mask/mask'
import { readSettings } from '../settings'
import { TILE_PIXELS, type Tile, type TileGrid } from '../tiles'
import { requireSameSize } from '../work/near'

export const WHITE_MATTE: RGBColor = [255, 255, 255]
export const BLACK_MATTE: RGBColor = [0, 0, 0]

/** Works out pixel `at` (counted in bytes) from `from` into `to`, four values. */
type PixelChange = (from: Tile, at: number, to: Float64Array) => void

/** Changes pixels one by one, weaker where the selection is weak. */
function changePixels(
  grid: TileGrid,
  selection: Mask | null,
  keys: Iterable<number>,
  change: PixelChange
): TileEdit {
  requireSameSize(grid, selection)
  const now = new Float64Array(4)
  return editTiles(grid, keys, (out, key) => {
    const picked = selection ? selection.tiles.get(key) : FULL_MASK_TILE
    if (!picked || !grid.tiles.has(key)) return
    for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
      if (picked[i] === 0 || out[o + 3] === 0) continue
      change(out, o, now)
      const share = picked[i] / 255
      const before = out[o + 3]
      const after = now[3]
      // Colours are mixed by their alpha, so a half selected pixel gets no new fringe.
      const old = before * (1 - share)
      const all = old + after * share
      if (all > 0) {
        for (let c = 0; c < 3; c++) out[o + c] = (out[o + c] * old + now[c] * after * share) / all
      }
      out[o + 3] = all
    }
  })
}

const colorOf = (color: RGBColor) =>
  readSettings({ color: { start: BLACK_MATTE } }, { color: [...color] }).color

/**
 * Takes a background colour out of soft edges, when a cut-out was mixed with it before it got its
 * alpha: `C = a * F + (1 - a) * M`, so `F = (C - (1 - a) * M) / a`. The alpha stays. For white,
 * black or any other matte.
 */
export function removeMatte(
  grid: TileGrid,
  matte: RGBColor,
  selection: Mask | null = null,
  keys: Iterable<number> = grid.tiles.keys()
): TileEdit {
  const color = colorOf(matte)
  return changePixels(grid, selection, keys, (from, at, to) => {
    const alpha = from[at + 3]
    for (let c = 0; c < 3; c++) {
      const value = (from[at + c] * 255 - (255 - alpha) * color[c]) / alpha
      to[c] = Math.min(255, Math.max(0, value))
    }
    to[3] = alpha
  })
}

/**
 * Turns a colour into see-through: each pixel gets the least alpha with which some colour over
 * `color` gives what was there. For glows, smoke and sparks on black, or drawings on white. Put
 * back over that colour, the picture looks as before.
 */
export function colorToAlpha(
  grid: TileGrid,
  color: RGBColor,
  selection: Mask | null = null,
  keys: Iterable<number> = grid.tiles.keys()
): TileEdit {
  const ground = colorOf(color)
  return changePixels(grid, selection, keys, (from, at, to) => {
    let need = 0
    for (let c = 0; c < 3; c++) {
      const gap = from[at + c] - ground[c]
      const room = gap > 0 ? 255 - ground[c] : ground[c]
      if (gap !== 0) need = Math.max(need, Math.abs(gap) / room)
    }
    // Rounded up to a whole step, so that the colour it asks for exists.
    const alpha = Math.ceil(need * 255 - 1e-9)
    for (let c = 0; c < 3; c++) {
      const value =
        alpha > 0 ? ground[c] + ((from[at + c] - ground[c]) * 255) / alpha : from[at + c]
      to[c] = Math.min(255, Math.max(0, value))
    }
    to[3] = (from[at + 3] * alpha) / 255
  })
}
