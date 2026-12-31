import type { CanvasKit } from '@open-pencil/canvaskit'
import {
  TileGrid,
  deletePixels,
  encodePNG,
  liftPixels,
  placePixels,
  type PixelRect
} from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { decodePicture } from './decode'
import type { PictureSession } from './types'

/** Pixels cut out of a picture: a PNG, and where its top left corner was. */
export interface CopiedPixels {
  bytes: Uint8Array<ArrayBuffer>
  width: number
  height: number
  x: number
  y: number
}

/** The part `box` of a picture, as a picture of its own. */
function cropped(grid: TileGrid, box: PixelRect): TileGrid {
  const out = new TileGrid(box.x1 - box.x0, box.y1 - box.y0)
  const edit = placePixels(out, grid, [1, 0, 0, 1, -box.x0, -box.y0], 'hard')
  for (const [key, tile] of edit.after) if (tile) out.tiles.set(key, tile)
  return out
}

/** The selected pixels as they are shown, or all without a selection; null when there is nothing but see-through. */
export function copyPixels(session: PictureSession): CopiedPixels | null {
  const { pixels, box } = liftPixels(session.shownPixels(), session.selection)
  if (!box) return null
  const part = cropped(pixels, box)
  const bytes = new Uint8Array(encodePNG(part))
  return { bytes, width: part.width, height: part.height, x: box.x0, y: box.y0 }
}

/** Copies the selected pixels and takes them out of the picture, as one undo step. */
export async function cutPixels(session: PictureSession): Promise<CopiedPixels | null> {
  const copied = copyPixels(session)
  if (copied) await session.apply('Cut pixels', deletePixels)
  return copied
}

/**
 * Puts pixels onto the picture as one undo step: at the place they
 * came from, or `at`; in the middle when that is outside. The bytes are any image file.
 */
export async function pastePixels(
  session: PictureSession,
  pasted: Pick<CopiedPixels, 'bytes'> & Partial<Vector>,
  ck: CanvasKit | null = null
): Promise<void> {
  const pixels = await decodePicture(pasted.bytes, ck)
  if (!pixels) throw new Error('The copied picture could not be read.')
  const { width, height } = session
  const middle = {
    x: Math.round((width - pixels.width) / 2),
    y: Math.round((height - pixels.height) / 2)
  }
  let at = { x: Math.round(pasted.x ?? middle.x), y: Math.round(pasted.y ?? middle.y) }
  const outside =
    at.x >= width || at.y >= height || at.x + pixels.width <= 0 || at.y + pixels.height <= 0
  if (outside) at = middle
  await session.apply('Paste pixels', (grid) =>
    placePixels(grid, pixels, [1, 0, 0, 1, at.x, at.y], 'hard')
  )
}
