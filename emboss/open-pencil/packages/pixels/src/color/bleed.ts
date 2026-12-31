import type { RGBColor } from '../blend/paint'
import type { TileEdit } from '../edit'
import { editTiles } from '../edited-tiles'
import { FULL_MASK_TILE, type Mask } from '../mask/mask'
import { readSettings, type Given, type SettingsOf } from '../settings'
import { TILE, TILE_PIXELS, pixelsOf, type Tile, type TileGrid } from '../tiles'
import { boxRound, readPixels, requireSameSize } from '../work/near'
import { Pace } from '../worker/pool'
import { spreadColors } from './spread'

export const BLEED_RULES = {
  /** How far the colours run out under see-through pixels. */
  distance: { start: 32, min: 1, max: 256, whole: true },
  /** Pixels with less alpha than this get their colour from inside too. 1: only invisible ones. */
  solid: { start: 1, min: 1, max: 255, whole: true },
  /** What lies farther out: left as it is, or the picture's average colour. */
  rest: { start: 'average', choices: ['keep', 'average'] },
  /** For seamless textures: where the picture's other side lies next to its border. */
  wrap: { start: 'none', choices: ['none', 'x', 'y', 'both'] }
} as const

export type BleedSettings = SettingsOf<typeof BLEED_RULES>

/** Adds up what can be seen, tile by tile, in whole numbers, so the order makes no difference. */
class ColorSum {
  private r = 0
  private g = 0
  private b = 0
  private all = 0

  add(tile: Tile): void {
    for (let o = 0; o < tile.length; o += 4) {
      const alpha = tile[o + 3]
      if (alpha === 0) continue
      this.r += tile[o] * alpha
      this.g += tile[o + 1] * alpha
      this.b += tile[o + 2] * alpha
      this.all += alpha
    }
  }

  average(): RGBColor | null {
    const { r, g, b, all } = this
    return all === 0 ? null : [Math.round(r / all), Math.round(g / all), Math.round(b / all)]
  }
}

/** The average of what can be seen, or null when nothing can. */
export function averageColor(grid: TileGrid): RGBColor | null {
  const sum = new ColorSum()
  for (const tile of grid.tiles.values()) sum.add(tile)
  return sum.average()
}

/** The same with breaks for the page. The picture may be painted on meanwhile. */
export async function averageInSlices(
  grid: TileGrid,
  signal?: AbortSignal
): Promise<RGBColor | null> {
  const sum = new ColorSum()
  const pace = new Pace()
  for (const tile of grid.clone().tiles.values()) {
    signal?.throwIfAborted()
    sum.add(tile)
    await pace.rest()
  }
  return sum.average()
}

/**
 * Fills colour in under see-through edges, for textures that go to a game. An engine that
 * makes a picture smaller or turns it mixes the colours of neighbouring pixels, also of those
 * nobody can see; when they are black or white, the edge gets a dark or light line. The alpha of
 * every pixel stays, so the picture looks the same.
 *
 * `average` is `averageColor(grid)`. Give it when only some tiles are worked out, so that it
 * isn't counted each time.
 */
export function bleedEdges(
  grid: TileGrid,
  settings: Given<BleedSettings> = {},
  selection: Mask | null = null,
  keys: Iterable<number> = grid.allKeys(),
  average: RGBColor | null = averageColor(grid)
): TileEdit {
  requireSameSize(grid, selection)
  const read = readSettings(BLEED_RULES, settings)
  if (!average) return { before: new Map(), after: new Map() }
  const edit = editTiles(grid, keys, (out, key) => {
    const picked = selection ? selection.tiles.get(key) : FULL_MASK_TILE
    if (!picked || !hasWeak(out, read.solid)) return
    const filled = bleedTile(grid, key, read, average)
    for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
      if (picked[i] === 0) continue
      const share = picked[i] / 255
      for (let c = o; c < o + 3; c++) out[c] += (filled[c] - out[c]) * share
    }
  })
  shareEqual(edit, average)
  return edit
}

function hasWeak(tile: Tile, solid: number): boolean {
  for (let o = 3; o < tile.length; o += 4) if (tile[o] < solid) return true
  return false
}

function bleedTile(
  grid: TileGrid,
  key: number,
  { distance, solid, rest, wrap }: BleedSettings,
  average: RGBColor
): Uint8Array {
  const box = boxRound(key, distance, grid, wrap)
  const pixels = readPixels(grid, box)
  const cols = box.x1 - box.x0
  const known = new Uint8Array(pixels.length)
  for (let i = 0; i < pixels.length; i++) if (pixels[i] >>> 24 >= solid) known[i] = 1
  spreadColors(pixels, known, cols, distance)
  const out = new Uint32Array(TILE_PIXELS)
  const plain = average[0] | (average[1] << 8) | (average[2] << 16)
  const inside = boxRound(key, 0, grid)
  for (let y = inside.y0; y < inside.y1; y++) {
    let from = (y - box.y0) * cols + inside.x0 - box.x0
    let to = (y - inside.y0) * TILE
    for (let x = inside.x0; x < inside.x1; x++, from++, to++) {
      // A weak but visible pixel that no colour came to keeps its own.
      const far = known[from] === 0 && pixels[from] >>> 24 === 0 && rest === 'average'
      out[to] = far ? plain : pixels[from]
    }
  }
  return new Uint8Array(out.buffer)
}

/** Tiles that hold nothing but the average, invisibly, become one tile in memory. */
function shareEqual(edit: TileEdit, average: RGBColor): void {
  const plain = (average[0] | (average[1] << 8) | (average[2] << 16)) >>> 0
  let shared: Tile | undefined
  for (const [key, tile] of edit.after) {
    if (!tile || !pixelsOf(tile).every((word) => word === plain)) continue
    shared ??= tile
    edit.after.set(key, shared)
  }
}
