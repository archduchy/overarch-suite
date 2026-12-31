import { spreadColors } from '../color/spread'
import type { TileEdit } from '../edit'
import { editTiles } from '../edited-tiles'
import { FULL_MASK_TILE, type Mask } from '../mask/mask'
import { readSettings, type Given, type SettingsOf } from '../settings'
import { TILE_PIXELS, type PixelRect, type TileGrid } from '../tiles'
import { boxRound, readMask, readPixels, requireSameSize } from '../work/near'

export const FRINGE_RULES = {
  /** How far in from the edge the colours are wrong, in pixels. */
  width: { start: 2, min: 1, max: 30, whole: true },
  /** How much of the new colour is taken, 0 to 1. */
  amount: { start: 1, min: 0, max: 1 },
  /** How far out from the good colours soft edges such as hair may reach before it fades out. */
  reach: { start: 40, min: 1, max: 200, whole: true }
} as const

export type FringeSettings = SettingsOf<typeof FRINGE_RULES>

/** From this alpha on a pixel belongs to the inside and not to the edge. */
const SOLID = 250

/** Beyond `width + reach` pixels the correction gets weaker, over this share of that way. */
const FADE = 0.5

/** How far from the good colours pixels may still change. */
const farthest = ({ width, reach }: FringeSettings) => Math.ceil((1 + FADE) * (width + reach))

/** How far round a pixel `removeFringe` looks. */
export const fringeReach = (settings: FringeSettings) => settings.width + farthest(settings)

const NOWHERE = 65535

/** For each pixel of a window how many rows away the nearest marked one of its column is. */
function columnWays(marked: Uint8Array, cols: number): Uint16Array {
  const out = new Uint16Array(marked.length)
  for (let at = 0; at < marked.length; at++) {
    const above = at >= cols ? out[at - cols] : NOWHERE
    if (marked[at] === 0) out[at] = above === NOWHERE ? NOWHERE : above + 1
  }
  for (let at = marked.length - cols - 1; at >= 0; at--) {
    const below = out[at + cols]
    if (below < out[at]) out[at] = below + 1
  }
  return out
}

/**
 * How strongly a pixel is corrected, 0 to 1, by its straight way to the nearest good colour. A
 * sudden end would leave a line across strands of hair.
 */
function strengthAt(ways: Uint16Array, cols: number, at: number, full: number): number {
  const x = at % cols
  const most = full * (1 + FADE)
  let nearest = most * most
  for (let d = 0; d * d < nearest && nearest > full * full; d++) {
    for (const way of [x >= d ? ways[at - d] : NOWHERE, x + d < cols ? ways[at + d] : NOWHERE]) {
      nearest = Math.min(nearest, d * d + way * way)
    }
  }
  return Math.min(1, (most - Math.sqrt(nearest)) / (most - full))
}

/** Marks pixels that have nothing weak within `width` pixels to all sides, corners included. */
function deepInside(solid: Uint8Array, cols: number, width: number): Uint8Array<ArrayBuffer> {
  const rows = cols > 0 ? solid.length / cols : 0
  // How many solid pixels end here, along the row and then of such stretches down the column.
  const across = new Uint8Array(solid.length)
  const out = new Uint8Array(solid.length)
  const whole = 2 * width + 1
  for (let y = 0; y < rows; y++) {
    let run = width
    for (let x = 0; x < cols + width; x++) {
      if (x < cols && solid[y * cols + x] === 0) run = 0
      else run++
      if (x >= width && run >= whole) across[y * cols + x - width] = 1
    }
  }
  const runs = new Int32Array(cols).fill(width)
  for (let y = 0; y < rows + width; y++) {
    for (let x = 0; x < cols; x++) {
      if (y < rows && across[y * cols + x] === 0) runs[x] = 0
      else runs[x]++
      if (y >= width && runs[x] >= whole) out[(y - width) * cols + x] = 1
    }
  }
  return out
}

/** Whether a part of a window has anything visible that isn't deep inside. */
function hasEdge(pixels: Uint32Array, inner: Uint8Array, box: PixelRect, part: PixelRect): boolean {
  const cols = box.x1 - box.x0
  for (let y = part.y0; y < part.y1; y++) {
    const at = (y - box.y0) * cols - box.x0
    for (let x = part.x0; x < part.x1; x++) {
      if (inner[at + x] === 0 && pixels[at + x] >>> 24 > 0) return true
    }
  }
  return false
}

/**
 * Removes a coloured line along the edge of a cut-out: pixels near the edge take over the colour
 * of the nearest pixels farther in. How see-through they are stays.
 *
 * The edge is where the layer gets see-through; with `cover`, where the layer or its mask does
 * (`shownMask`). Thin parts without an inside stay as they are. Farther out than `width + reach`
 * the correction fades away, so that long strands show no line where it ends.
 */
export function removeFringe(
  grid: TileGrid,
  settings: Given<FringeSettings> = {},
  selection: Mask | null = null,
  cover: Mask | null = null,
  keys: Iterable<number> = grid.tiles.keys()
): TileEdit {
  requireSameSize(grid, selection)
  requireSameSize(grid, cover)
  const read = readSettings(FRINGE_RULES, settings)
  return editTiles(grid, keys, (out, key) => {
    const picked = selection ? selection.tiles.get(key) : FULL_MASK_TILE
    if (!picked || !grid.tiles.has(key)) return
    const box = boxRound(key, fringeReach(read), grid)
    const pixels = readPixels(grid, box)
    const shown = cover && readMask(cover, box)
    const solid = new Uint8Array(pixels.length)
    for (let i = 0; i < pixels.length; i++) {
      const alpha = pixels[i] >>> 24
      if (Math.round((alpha * (shown ? shown[i] : 255)) / 255) >= SOLID) solid[i] = 1
    }
    const cols = box.x1 - box.x0
    const inner = deepInside(solid, cols, read.width)
    const inside = boxRound(key, 0, grid)
    if (!hasEdge(pixels, inner, box, inside)) return
    const known = inner.slice()
    spreadColors(pixels, known, cols, farthest(read))
    const ways = columnWays(inner, cols)
    for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
      const x = inside.x0 + (i & 255)
      const y = inside.y0 + (i >> 8)
      if (picked[i] === 0 || out[o + 3] === 0 || x >= inside.x1 || y >= inside.y1) continue
      const at = (y - box.y0) * cols + x - box.x0
      if (known[at] === 0 || inner[at] === 1) continue
      const strength = strengthAt(ways, cols, at, read.width + read.reach)
      const share = (read.amount * strength * picked[i]) / 255
      for (let c = 0; c < 3; c++) {
        out[o + c] += (((pixels[at] >>> (c * 8)) & 255) - out[o + c]) * share
      }
    }
  })
}
