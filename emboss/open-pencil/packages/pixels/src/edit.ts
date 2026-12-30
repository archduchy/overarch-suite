import { TILE_BYTES, type Tile, type TileGrid } from './tiles'

/** One undo step: the tiles before and after, by reference. `undefined` means there was none. */
export interface TileEdit {
  before: Map<number, Tile | undefined>
  after: Map<number, Tile | undefined>
}

export const emptyEdit = (): TileEdit => ({ before: new Map(), after: new Map() })

function put(grid: TileGrid, tiles: ReadonlyMap<number, Tile | undefined>): void {
  for (const [key, tile] of tiles) {
    if (tile) grid.tiles.set(key, tile)
    else grid.tiles.delete(key)
  }
}

/** Puts one side of an edit into the grid and names the tiles to show again. */
export function applyEdit(grid: TileGrid, edit: TileEdit, direction: 'undo' | 'redo'): number[] {
  const tiles = direction === 'undo' ? edit.before : edit.after
  put(grid, tiles)
  return [...tiles.keys()]
}

/** Two edits made one after the other, as one step. */
export function mergeEdits(first: TileEdit, second: TileEdit): TileEdit {
  const before = new Map(second.before)
  for (const [key, tile] of first.before) before.set(key, tile)
  const after = new Map(first.after)
  for (const [key, tile] of second.after) after.set(key, tile)
  for (const [key, tile] of before) {
    if (after.get(key) !== tile) continue
    before.delete(key)
    after.delete(key)
  }
  return { before, after }
}

/**
 * Bytes held by undo steps alone: tiles that no open picture shows any more. Tiles shared by
 * several steps count once.
 */
export function undoOnlyBytes(edits: Iterable<TileEdit>, grids: Iterable<TileGrid>): number {
  const shown = new Set<Tile>()
  for (const grid of grids) for (const tile of grid.tiles.values()) shown.add(tile)
  const held = new Set<Tile>()
  for (const edit of edits) {
    for (const side of [edit.before, edit.after]) {
      for (const tile of side.values()) if (tile && !shown.has(tile)) held.add(tile)
    }
  }
  return held.size * TILE_BYTES
}
