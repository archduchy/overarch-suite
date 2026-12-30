import { Painter } from '../blend/paint'
import type { TileEdit } from '../edit'
import type { Mask } from '../mask/mask'
import { emptyTile, sameTile, type PixelRect, type Tile, type TileGrid } from '../tiles'
import { DabPath, type Brush, type PenPoint } from './brush'
import { DabMask } from './dab-mask'

/**
 * One stroke, drawn straight into the grid as it grows. The grid holds unfinished tiles until
 * `finish` or `cancel`; tiles that were there before are never written to.
 */
export class Stroke {
  private readonly path: DabPath
  private readonly mask: DabMask
  private readonly painter: Painter
  private readonly before = new Map<number, Tile | undefined>()
  private readonly work = new Map<number, Tile>()

  constructor(
    private readonly grid: TileGrid,
    brush: Brush,
    private readonly selection: Mask | null = null
  ) {
    this.path = new DabPath(brush)
    const mine = selection ? (key: number) => selection.tiles.has(key) : null
    this.mask = new DabMask(grid.width, grid.height, brush, mine)
    this.painter = new Painter(brush)
  }

  add(x: number, y: number, pressure = 1): void {
    this.path.add({ x, y, pressure })
    this.mask.stamp(this.path.take())
  }

  /** A straight line from one point to another, without smoothing. */
  line(from: PenPoint, to: PenPoint): void {
    this.path.line(from, to)
    this.mask.stamp(this.path.take())
  }

  /** Blends what is new into the grid. Returns the changed part of each tile, to show again. */
  flush(): Map<number, PixelRect> {
    const dirty = this.mask.takeDirty()
    for (const [key, box] of dirty) {
      const pile = this.mask.tiles.get(key)
      if (!pile) continue
      let out = this.work.get(key)
      if (!out) {
        const was = this.grid.tiles.get(key)
        this.before.set(key, was)
        out = was ? was.slice() : emptyTile()
        this.work.set(key, out)
        this.grid.tiles.set(key, out)
      }
      const picked = this.selection?.tiles.get(key) ?? null
      this.painter.apply(this.before.get(key), pile, picked, out, box)
    }
    return dirty
  }

  /** Ends the stroke. The grid already holds the result; the edit is for undo. */
  finish(): TileEdit {
    this.path.finish()
    this.mask.stamp(this.path.take())
    this.flush()
    const after = new Map<number, Tile | undefined>()
    for (const [key, tile] of this.work) {
      const was = this.before.get(key)
      if (!sameTile(tile, was)) {
        after.set(key, tile)
        continue
      }
      this.putBack(key, was)
      this.before.delete(key)
    }
    return { before: this.before, after }
  }

  /** Puts the exact old tiles back and names them. */
  cancel(): number[] {
    for (const [key, tile] of this.before) this.putBack(key, tile)
    return [...this.before.keys()]
  }

  private putBack(key: number, tile: Tile | undefined): void {
    if (tile) this.grid.tiles.set(key, tile)
    else this.grid.tiles.delete(key)
  }
}
