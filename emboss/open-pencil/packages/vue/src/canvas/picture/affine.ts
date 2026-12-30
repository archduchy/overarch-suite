import { worldToScreen, type ViewportTransform } from '@open-pencil/core/geometry'
import type { PictureSession } from '@open-pencil/core/pixels'
import type { AffineMatrix } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

/** `point` after `matrix`. */
export function mapPoint([a, b, c, d, e, f]: AffineMatrix, { x, y }: Vector): Vector {
  return { x: a * x + c * y + e, y: b * x + d * y + f }
}

/**
 * From pixels of the picture to CSS pixels of the canvas. It goes on past the picture's edges,
 * where `toPixel` of a tiled picture would start over.
 */
export function pictureToScreen(
  session: Pick<PictureSession, 'width' | 'height' | 'toCanvas'>,
  view: ViewportTransform
): AffineMatrix {
  const { width, height } = session
  const at = (x: number, y: number) => worldToScreen(view, session.toCanvas({ x, y }))
  const origin = at(0, 0)
  const right = at(width, 0)
  const down = at(0, height)
  return [
    (right.x - origin.x) / width,
    (right.y - origin.y) / width,
    (down.x - origin.x) / height,
    (down.y - origin.y) / height,
    origin.x,
    origin.y
  ]
}

/** How many CSS pixels one pixel of the picture takes, on average over both directions. */
export function pixelScale([a, b, c, d]: AffineMatrix): number {
  return Math.sqrt(Math.abs(a * d - b * c))
}
