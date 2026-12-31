import type { TileEdit } from '#pixels/edit'
import { emptyTile, isEmptyTile, sameTile, type Tile, type TileGrid } from '#pixels/tiles'

/**
 * Tiles a stroke is working on, shown in the grid until `finish` or `cancel`. Tiles that were
 * there before are never written to.
 */
export class LiveTiles {
  private readonly before = new Map<number, Tile | undefined>()
  private readonly work = new Map<number, Tile>()

  constructor(private readonly grid: TileGrid) {}

  /** The tile as it was when the stroke came to it. */
  base(key: number): Tile | undefined {
    return this.work.has(key) ? this.before.get(key) : this.grid.tiles.get(key)
  }

  /** The tile to write into; at first a copy of the old one. */
  open(key: number): Tile {
    const open = this.work.get(key)
    if (open) return open
    const was = this.grid.tiles.get(key)
    const out = was ? was.slice() : emptyTile()
    this.before.set(key, was)
    this.work.set(key, out)
    this.grid.tiles.set(key, out)
    return out
  }

  /** Ends the work: the grid holds the result, the edit is for undo. */
  finish(): TileEdit {
    const edit: TileEdit = { before: new Map(), after: new Map() }
    for (const [key, tile] of this.work) {
      const was = this.before.get(key)
      if (sameTile(tile, was)) {
        this.put(key, was)
        continue
      }
      const now = isEmptyTile(tile) ? undefined : tile
      this.put(key, now)
      edit.before.set(key, was)
      edit.after.set(key, now)
    }
    return edit
  }

  /** Puts the exact old tiles back and names them. */
  cancel(): number[] {
    for (const [key, tile] of this.before) this.put(key, tile)
    return [...this.before.keys()]
  }

  private put(key: number, tile: Tile | undefined): void {
    if (tile) this.grid.tiles.set(key, tile)
    else this.grid.tiles.delete(key)
  }
}
