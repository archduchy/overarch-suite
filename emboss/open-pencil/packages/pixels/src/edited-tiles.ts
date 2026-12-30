import type { TileEdit } from './edit'
import { emptyTile, isEmptyTile, sameTile, type Tile, type TileGrid } from './tiles'

/** Changes one tile's worth of pixels in place; the array is a copy made for this. */
export type TileChange = (out: Tile, key: number) => void

/** One tile changed: the new tile, `undefined` when it became empty, or `null` for no change. */
export function changedTile(
  before: Tile | undefined,
  key: number,
  change: TileChange
): Tile | undefined | null {
  const out = before ? before.slice() : emptyTile()
  change(out, key)
  if (sameTile(out, before)) return null
  return isEmptyTile(out) ? undefined : out
}

/** Runs a change over some tiles of a grid, without touching the grid. */
export function editTiles(grid: TileGrid, keys: Iterable<number>, change: TileChange): TileEdit {
  const edit: TileEdit = { before: new Map(), after: new Map() }
  for (const key of keys) {
    const before = grid.tiles.get(key)
    const after = changedTile(before, key, change)
    if (after === null) continue
    edit.before.set(key, before)
    edit.after.set(key, after)
  }
  return edit
}
