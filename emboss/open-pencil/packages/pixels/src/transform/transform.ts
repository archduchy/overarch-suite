import type { RGBColor } from '../blend/paint'
import type { TileEdit } from '../edit'
import { editTiles } from '../edited-tiles'
import { gridFromMask, maskFromAlpha } from '../mask/alpha'
import type { Mask } from '../mask/mask'
import {
  TILE,
  TileGrid,
  emptyTile,
  growRect,
  isEmptyTile,
  sameTile,
  type PixelRect,
  type Tile
} from '../tiles'
import { liftPixels, visibleBounds, type Lifted } from './lift'
import { isIdentity, type AffineMatrix } from './matrix'
import { Placement, type Sampling } from './place'

const wholeTile = (): PixelRect => ({ x0: 0, y0: 0, x1: TILE, y1: TILE })

/**
 * Moves, scales, turns, skews or flips the selected pixels. Every preview starts again from the
 * pixels as they were taken out, so nothing gets worse however long the handles are dragged.
 * Like a stroke it writes into the grid until `finish` or `cancel`.
 *
 * To drag something big smoothly, show `lifted.pixels` through the matrix over the picture with
 * `lifted.hole` applied, and call `preview` only at the end.
 */
export class Transform {
  readonly lifted: Lifted
  /** The picture without the taken pixels. */
  private readonly below: TileGrid
  private readonly start: Map<number, Tile>
  /** The part of each tile that differs from the picture as it was. */
  private changed = new Map<number, PixelRect>()

  /** `copy` leaves the pixels where they are and moves a copy. */
  constructor(
    private readonly grid: TileGrid,
    selection: Mask | null = null,
    copy = false
  ) {
    this.start = new Map(grid.tiles)
    this.lifted = liftPixels(grid, selection)
    if (copy) this.lifted.hole = { before: new Map(), after: new Map() }
    this.below = grid.clone()
    for (const [key, tile] of this.lifted.hole.after) {
      if (tile) this.below.tiles.set(key, tile)
      else this.below.tiles.delete(key)
    }
  }

  /** Shows the pixels through a matrix. Returns the part of each tile to show again. */
  preview(matrix: AffineMatrix, how: Sampling = 'smooth'): Map<number, PixelRect> {
    const again = this.changed
    this.changed = new Map()
    this.putBack(again.keys())
    // Nothing moved: the exact old pixels, also where the selection was weak.
    if (isIdentity(matrix)) return again
    for (const [key, tile] of this.lifted.hole.after) {
      this.set(key, tile)
      this.changed.set(key, wholeTile())
    }
    const { box, pixels } = this.lifted
    if (box) {
      const placement = new Placement(pixels, box, matrix, how)
      for (const key of placement.keys()) {
        const part = placement.partOf(key)
        if (!part) continue
        const tile = this.below.tiles.get(key)?.slice() ?? emptyTile()
        placement.draw(tile, key)
        this.set(key, isEmptyTile(tile) ? undefined : tile)
        if (!this.changed.has(key)) this.changed.set(key, part)
      }
    }
    for (const [key, part] of this.changed) {
      const old = again.get(key)
      if (old) growRect(old, part)
      else again.set(key, { ...part })
    }
    return again
  }

  /** Ends with what the last preview shows. */
  finish(): TileEdit {
    const edit: TileEdit = { before: new Map(), after: new Map() }
    for (const key of this.changed.keys()) {
      const was = this.start.get(key)
      const now = this.grid.tiles.get(key)
      if (sameTile(now, was)) this.set(key, was)
      else {
        edit.before.set(key, was)
        edit.after.set(key, now)
      }
    }
    return edit
  }

  /** Puts the exact old tiles back and names them. */
  cancel(): number[] {
    const keys = [...this.changed.keys()]
    this.putBack(keys)
    this.changed = new Map()
    return keys
  }

  private putBack(keys: Iterable<number>): void {
    for (const key of keys) this.set(key, this.start.get(key))
  }

  private set(key: number, tile: Tile | undefined): void {
    if (tile) this.grid.tiles.set(key, tile)
    else this.grid.tiles.delete(key)
  }
}

/** Puts other pixels, such as pasted ones, onto a picture. Not applied yet. */
export function placePixels(
  grid: TileGrid,
  pixels: TileGrid,
  matrix: AffineMatrix,
  how: Sampling = 'smooth'
): TileEdit {
  const box = visibleBounds(pixels)
  if (!box) return { before: new Map(), after: new Map() }
  const placement = new Placement(pixels, box, matrix, how, grid.width, grid.height)
  return editTiles(grid, placement.keys(), (out, key) => placement.draw(out, key))
}

const WHITE: RGBColor = [255, 255, 255]

/** The selection moved the way its pixels were. What leaves the picture is gone. */
export function transformMask(mask: Mask, matrix: AffineMatrix, how: Sampling = 'smooth'): Mask {
  if (isIdentity(matrix)) return mask
  const empty = new TileGrid(mask.width, mask.height)
  const edit = placePixels(empty, gridFromMask(mask, WHITE), matrix, how)
  for (const [key, tile] of edit.after) if (tile) empty.tiles.set(key, tile)
  return maskFromAlpha(empty)
}
