import { FULL_MASK_TILE, Mask, type MaskTile } from '../mask/mask'
import { TILE_PIXELS, TileGrid, emptyTile, pixelsOf } from '../tiles'
import { maskOfTiles, requireSameSize } from '../work/near'

/** One undo step of a mask: the tiles before and after, by reference. */
export interface MaskEdit {
  before: Map<number, MaskTile | undefined>
  after: Map<number, MaskTile | undefined>
}

/** The mask one step back or forth. Masks never change, so this is a new one; tiles are shared. */
export function applyMaskEdit(mask: Mask, edit: MaskEdit, direction: 'undo' | 'redo'): Mask {
  const out = new Mask(mask.width, mask.height)
  for (const [key, tile] of mask.tiles) out.tiles.set(key, tile)
  for (const [key, tile] of direction === 'undo' ? edit.before : edit.after) {
    if (tile) out.tiles.set(key, tile)
    else out.tiles.delete(key)
  }
  return out
}

export function sameMaskTile(a: MaskTile | undefined, b: MaskTile | undefined): boolean {
  if (a === b) return true
  for (let i = 0; i < TILE_PIXELS; i++) if ((a ? a[i] : 0) !== (b ? b[i] : 0)) return false
  return true
}

/** What has to change to turn one mask into another, as an undo step. */
export function maskEditBetween(from: Mask, to: Mask): MaskEdit {
  requireSameSize(from, to)
  const edit: MaskEdit = { before: new Map(), after: new Map() }
  for (const key of new Set([...from.tiles.keys(), ...to.tiles.keys()])) {
    const before = from.tiles.get(key)
    const after = to.tiles.get(key)
    if (sameMaskTile(before, after)) continue
    edit.before.set(key, before)
    edit.after.set(key, after)
  }
  return edit
}

/**
 * Sets a mask to one value, 0 hides and 255 shows, everywhere or inside a selection. Where the
 * selection is weak the value is mixed in.
 */
export function fillMask(mask: Mask, value: number, selection: Mask | null = null): Mask {
  requireSameSize(mask, selection)
  const wanted = Math.min(255, Math.max(0, Math.round(value)))
  return maskOfTiles(mask, mask, (key) => {
    const old = mask.tiles.get(key)
    const picked = selection ? selection.tiles.get(key) : FULL_MASK_TILE
    if (!picked) return old
    if (picked === FULL_MASK_TILE && wanted === 255) return FULL_MASK_TILE
    const out = old ? old.slice() : new Uint8Array(TILE_PIXELS)
    for (let i = 0; i < TILE_PIXELS; i++) {
      out[i] = Math.round(out[i] + ((wanted - out[i]) * picked[i]) / 255)
    }
    return out
  })
}

/**
 * A mask as an opaque grey picture. Everything that paints on pictures then works on masks too:
 * big brushes with their workers and preview, gradients, moving a part. `maskFromGrey` goes back.
 */
export function greyFromMask(mask: Mask): TileGrid {
  const grid = new TileGrid(mask.width, mask.height)
  const shared = emptyTile()
  pixelsOf(shared).fill(0xffffffff)
  for (const key of grid.allKeys()) {
    const values = mask.tiles.get(key)
    if (values === FULL_MASK_TILE) {
      grid.tiles.set(key, shared)
      continue
    }
    const tile = emptyTile()
    const out = pixelsOf(tile)
    for (let i = 0; i < TILE_PIXELS; i++) {
      out[i] = (0xff000000 | ((values ? values[i] : 0) * 0x010101)) >>> 0
    }
    grid.tiles.set(key, tile)
  }
  return grid
}

/** The red of a grey picture as a mask. */
export function maskFromGrey(grid: TileGrid): Mask {
  return maskOfTiles(grid, null, (key) => {
    const tile = grid.tiles.get(key)
    if (!tile) return null
    const out = new Uint8Array(TILE_PIXELS)
    for (let i = 0; i < TILE_PIXELS; i++) out[i] = tile[i * 4]
    return out
  })
}
