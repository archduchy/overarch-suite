import { COVER, Painter, type Paint } from '../blend/paint'
import type { TileEdit } from '../edit'
import { FULL_MASK_TILE, type Mask } from '../mask/mask'
import { wandMask, type WandOptions } from '../mask/wand'
import { editTiles } from '../edited-tiles'
import { TILE, TILE_PIXELS, txOf, tyOf, type PixelRect, type TileGrid } from '../tiles'

const FULL_COVER = new Uint16Array(TILE_PIXELS).fill(COVER)

/** The part of a tile that lies in the picture. */
export function insideOf(grid: TileGrid, key: number): PixelRect {
  return {
    x0: 0,
    y0: 0,
    x1: Math.min(TILE, grid.width - txOf(key) * TILE),
    y1: Math.min(TILE, grid.height - tyOf(key) * TILE)
  }
}

/** Fills the selection, or the whole picture, with one colour. Not applied yet. */
export function fillPixels(grid: TileGrid, paint: Paint, selection: Mask | null = null): TileEdit {
  const painter = new Painter(paint)
  const keys = selection ? selection.tiles.keys() : grid.allKeys()
  return editTiles(grid, keys, (out, key) => {
    const picked = selection ? (selection.tiles.get(key) ?? null) : FULL_MASK_TILE
    if (picked) painter.apply(grid.tiles.get(key), FULL_COVER, picked, out, insideOf(grid, key))
  })
}

export interface BucketOptions extends WandOptions {
  /** Where to look for the colour, such as all layers together. Without it the layer itself. */
  source?: TileGrid
  selection?: Mask | null
}

/** The paint bucket: fills what has the colour of the clicked pixel. Not applied yet. */
export function bucketFill(
  grid: TileGrid,
  x: number,
  y: number,
  paint: Paint,
  options: BucketOptions
): TileEdit {
  const { source = grid, selection } = options
  if (source.width !== grid.width || source.height !== grid.height) {
    throw new RangeError('The source has another size than the layer')
  }
  const like = wandMask(source, x, y, options)
  return fillPixels(grid, paint, selection ? like.combine(selection, 'intersect') : like)
}
