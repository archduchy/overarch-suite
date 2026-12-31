import type { TileEdit } from '../edit'
import { editTiles } from '../edited-tiles'
import { FULL_MASK_TILE, type Mask, type MaskTile } from '../mask/mask'
import {
  TILE,
  TILE_PIXELS,
  TileGrid,
  emptyTile,
  isEmptyTile,
  keyOf,
  txOf,
  tyOf,
  type PixelRect,
  type Tile
} from '../tiles'

/** Pixels taken out of a picture, still at their old place. */
export interface Lifted {
  pixels: TileGrid
  /** The smallest box around them, or null when there is nothing to take. */
  box: PixelRect | null
  /** Taking them away. Not applied yet. */
  hole: TileEdit
}

/** The part of a pixel's alpha that goes with the selection; the rest stays. */
const taken = (alpha: number, picked: number) => Math.round((alpha * picked) / 255)

function liftTile(tile: Tile, picked: MaskTile): Tile {
  const out = emptyTile()
  for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
    if (picked[i] === 0) continue
    out[o] = tile[o]
    out[o + 1] = tile[o + 1]
    out[o + 2] = tile[o + 2]
    out[o + 3] = taken(tile[o + 3], picked[i])
  }
  return out
}

/** The box around everything that is not see-through. */
export function visibleBounds(grid: TileGrid): PixelRect | null {
  let box: PixelRect | null = null
  for (const [key, tile] of grid.tiles) {
    const left = txOf(key) * TILE
    const top = tyOf(key) * TILE
    const cols = Math.min(TILE, grid.width - left)
    const rows = Math.min(TILE, grid.height - top)
    for (let y = 0; y < rows; y++) {
      const row = y * TILE * 4 + 3
      let from = 0
      while (from < cols && tile[row + from * 4] === 0) from++
      if (from === cols) continue
      let to = cols
      while (tile[row + (to - 1) * 4] === 0) to--
      const line = { x0: left + from, y0: top + y, x1: left + to, y1: top + y + 1 }
      if (!box) {
        box = line
        continue
      }
      box.x0 = Math.min(box.x0, line.x0)
      box.y0 = Math.min(box.y0, line.y0)
      box.x1 = Math.max(box.x1, line.x1)
      box.y1 = Math.max(box.y1, line.y1)
    }
  }
  return box
}

/** Takes the selected pixels, or all without a selection. Fully taken pixels leave nothing. */
export function liftPixels(grid: TileGrid, selection: Mask | null): Lifted {
  const pixels = new TileGrid(grid.width, grid.height)
  for (const [key, tile] of grid.tiles) {
    const picked = selection ? selection.tiles.get(key) : FULL_MASK_TILE
    if (!picked) continue
    const part = picked === FULL_MASK_TILE ? tile : liftTile(tile, picked)
    if (part === tile || !isEmptyTile(part)) pixels.tiles.set(key, part)
  }
  return { pixels, box: visibleBounds(pixels), hole: deletePixels(grid, selection) }
}

/**
 * Takes the selected pixels away, or all without a selection. Where the selection is weak a
 * pixel only gets more see-through.
 */
export function deletePixels(grid: TileGrid, selection: Mask | null): TileEdit {
  if (!selection) {
    const before = new Map(grid.tiles)
    return { before, after: new Map([...before.keys()].map((key) => [key, undefined])) }
  }
  return editTiles(grid, sharedKeys(grid, selection), (out, key) => {
    const picked = selection.tiles.get(key)
    if (!picked) return
    if (picked === FULL_MASK_TILE) {
      out.fill(0)
      return
    }
    for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
      if (picked[i] === 255) out.fill(0, o, o + 4)
      else if (picked[i] > 0) out[o + 3] -= taken(out[o + 3], picked[i])
    }
  })
}

/** Places where a picture has a tile and the selection too. */
export const sharedKeys = (grid: TileGrid, selection: Mask) =>
  [...selection.tiles.keys()].filter((key) => grid.tiles.has(key))

/** A picture's tiles in one flat list, so a pixel is found without asking a Map. */
export class TileTable {
  readonly columns: number
  readonly tiles: (Tile | undefined)[]

  constructor(grid: TileGrid) {
    this.columns = Math.ceil(grid.width / TILE)
    const rows = Math.ceil(grid.height / TILE)
    this.tiles = Array.from({ length: this.columns * rows }, (_, i) =>
      grid.tiles.get(keyOf(i % this.columns, Math.floor(i / this.columns)))
    )
  }
}
