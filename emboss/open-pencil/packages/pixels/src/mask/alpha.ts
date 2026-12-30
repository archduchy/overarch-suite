import type { RGBColor } from '../blend/paint'
import type { TileEdit } from '../edit'
import { editTiles } from '../edited-tiles'
import { TILE_PIXELS, TileGrid, emptyTile, isEmptyTile } from '../tiles'
import { FULL_MASK_TILE, Mask } from './mask'

/** What a layer covers, as a selection. */
export function maskFromAlpha(grid: TileGrid): Mask {
  const mask = new Mask(grid.width, grid.height)
  for (const [key, tile] of grid.tiles) {
    const out = new Uint8Array(TILE_PIXELS)
    for (let i = 0; i < TILE_PIXELS; i++) out[i] = tile[i * 4 + 3]
    mask.put(key, out)
  }
  return mask
}

/** A selection as pixels of one colour, as see-through as the selection is weak. */
export function gridFromMask(mask: Mask, color: RGBColor): TileGrid {
  const grid = new TileGrid(mask.width, mask.height)
  for (const [key, picked] of mask.tiles) {
    const tile = emptyTile()
    for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
      if (picked[i] === 0) continue
      tile[o] = color[0]
      tile[o + 1] = color[1]
      tile[o + 2] = color[2]
      tile[o + 3] = picked[i]
    }
    if (!isEmptyTile(tile)) grid.tiles.set(key, tile)
  }
  return grid
}

/**
 * Puts a mask into the layer's own see-through. `multiply` keeps what was see-through before;
 * `replace` sets it, which can bring back the colour of hidden pixels.
 */
export function alphaFromMask(
  grid: TileGrid,
  mask: Mask,
  how: 'multiply' | 'replace' = 'multiply'
): TileEdit {
  const keys = how === 'multiply' ? grid.tiles.keys() : grid.allKeys()
  return editTiles(grid, keys, (out, key) => {
    const picked = mask.tiles.get(key)
    if (how === 'multiply' && picked === FULL_MASK_TILE) return
    for (let i = 0, o = 3; i < TILE_PIXELS; i++, o += 4) {
      const value = picked ? picked[i] : 0
      out[o] = how === 'replace' ? value : (out[o] * value) / 255
    }
  })
}
