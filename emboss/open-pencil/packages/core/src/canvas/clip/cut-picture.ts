import { zlibSync } from 'fflate'

import type { CanvasKit } from '@open-pencil/canvaskit'
import { TILE, txOf, tyOf, type Tile, type TileGrid } from '@open-pencil/pixels'

import { decodePicture, pixelsIn } from '#core/pixels/decode'
import { packPicture } from '#core/pixels/pack'

import { colorChunksOf } from './color-chunks'

const PNG_HEADER_BYTES = 33

/** A picture's pixels, with the chunks that say what its colors mean where they aren't sRGB. */
export interface PictureToCut {
  readonly grid: TileGrid
  readonly colorChunks: Uint8Array
}

/**
 * Reads a picture for a PNG that draws the same: a photo with a color profile keeps its own colors
 * and the profile, as those made sRGB would be rounded, and duller where sRGB has no such color.
 * Null for one that can't be read, or whose profile can't be taken along.
 */
export async function readToCut(ck: CanvasKit, file: Uint8Array): Promise<PictureToCut | null> {
  const none = new Uint8Array()
  const image = ck.MakeImageFromEncoded(file)
  if (!image) return null
  const own = image.getColorSpace()
  try {
    if (ck.ColorSpace.Equals(own, ck.ColorSpace.SRGB)) {
      const grid = await decodePicture(file, ck)
      return grid && { grid, colorChunks: none }
    }
    const colorChunks = colorChunksOf(file, (profile) => zlibSync(profile))
    if (!colorChunks) return null
    const grid = pixelsIn(ck, image, own)
    return grid && { grid, colorChunks }
  } finally {
    own.delete()
    image.delete()
  }
}

/** Takes the color and the alpha of every pixel that `shown` doesn't mark out of a picture. */
export function cutToShown(grid: TileGrid, shown: Uint8Array): void {
  const { width, height } = grid
  for (const [key, tile] of grid.tiles) {
    const left = txOf(key) * TILE
    const top = tyOf(key) * TILE
    const kept: Tile = new Uint8ClampedArray(tile.length)
    let isEmpty = true
    for (let y = 0; y < Math.min(TILE, height - top); y++)
      for (let x = 0; x < Math.min(TILE, width - left); x++) {
        const at = (y * TILE + x) * 4
        // One that is see-through has no color to keep either.
        if (shown[(top + y) * width + left + x] === 0 || tile[at + 3] === 0) continue
        kept.set(tile.subarray(at, at + 4), at)
        isEmpty = false
      }
    if (isEmpty) grid.tiles.delete(key)
    else grid.tiles.set(key, kept)
  }
}

/** The PNG of a picture read by `readToCut`. */
export async function packCut({ grid, colorChunks }: PictureToCut): Promise<Uint8Array> {
  const png = await packPicture(grid)
  if (colorChunks.length === 0) return png
  const out = new Uint8Array(png.length + colorChunks.length)
  out.set(png.subarray(0, PNG_HEADER_BYTES))
  out.set(colorChunks, PNG_HEADER_BYTES)
  out.set(png.subarray(PNG_HEADER_BYTES), PNG_HEADER_BYTES + colorChunks.length)
  return out
}
