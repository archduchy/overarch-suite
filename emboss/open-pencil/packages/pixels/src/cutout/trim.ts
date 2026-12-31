import type { Mask } from '../mask/mask'
import { readSettings, type Given, type SettingsOf } from '../settings'
import { TILE, clipRect, pixelsOf, txOf, tyOf, type PixelRect, type TileGrid } from '../tiles'
import { cutGrid, cutMask } from '../work/near'

export const TRIM_RULES = {
  /** What counts as empty: see-through pixels only, or pixels of one colour too. */
  by: { start: 'alpha', choices: ['alpha', 'color'] },
  color: { start: [255, 255, 255] },
  /** How far from that colour, or how visible, 0 to 255, a pixel may be and still be empty. */
  tolerance: { start: 0, min: 0, max: 254, whole: true },
  /** Pixels to leave round the content, as far as the picture reaches. */
  margin: { start: 0, min: 0, max: 4096, whole: true }
} as const

export type TrimSettings = SettingsOf<typeof TRIM_RULES>

/** Answers whether a pixel is part of the content. */
function isContent({ by, color, tolerance }: TrimSettings): (word: number) => boolean {
  if (by === 'alpha') return (word) => word >>> 24 > tolerance
  const [r, g, b] = color
  return (word) => {
    if (word >>> 24 === 0) return false
    return (
      Math.abs((word & 255) - r) > tolerance ||
      Math.abs(((word >>> 8) & 255) - g) > tolerance ||
      Math.abs(((word >>> 16) & 255) - b) > tolerance
    )
  }
}

/** The smallest box round the content, with the margin, or null when there is nothing. */
export function contentBox(grid: TileGrid, settings: Given<TrimSettings> = {}): PixelRect | null {
  const read = readSettings(TRIM_RULES, settings)
  const content = isContent(read)
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const [key, tile] of grid.tiles) {
    const words = pixelsOf(tile)
    const left = txOf(key) * TILE
    const top = tyOf(key) * TILE
    const cols = Math.min(TILE, grid.width - left)
    const rows = Math.min(TILE, grid.height - top)
    for (let y = 0; y < rows; y++) {
      const row = words.subarray(y * TILE, y * TILE + cols)
      const first = row.findIndex(content)
      if (first === -1) continue
      box.x0 = Math.min(box.x0, left + first)
      box.x1 = Math.max(box.x1, left + row.findLastIndex(content) + 1)
      box.y0 = Math.min(box.y0, top + y)
      box.y1 = Math.max(box.y1, top + y + 1)
    }
  }
  if (box.x0 >= box.x1) return null
  const { margin } = read
  const wide = {
    x0: box.x0 - margin,
    y0: box.y0 - margin,
    x1: box.x1 + margin,
    y1: box.y1 + margin
  }
  return clipRect(wide, grid.width, grid.height)
}

function wholeBox(box: PixelRect, { width, height }: { width: number; height: number }): PixelRect {
  const clipped = clipRect(box, width, height)
  if (!clipped) throw new RangeError('The box lies outside the picture')
  return clipped
}

/** The part of a picture in a box, as its own picture. */
export const cropPixels = (grid: TileGrid, box: PixelRect): TileGrid =>
  cutGrid(grid, wholeBox(box, grid))

/** The same part of a mask, for a layer whose picture was cropped. */
export const cropMask = (mask: Mask, box: PixelRect): Mask => cutMask(mask, wholeBox(box, mask))
