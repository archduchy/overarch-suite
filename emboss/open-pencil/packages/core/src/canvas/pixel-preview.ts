/**
 * Figma's pixel preview: the canvas as it would export at 1x or 2x. Zoomed past that resolution,
 * the layers are drawn into a surface of that many pixels per canvas unit and shown enlarged with
 * no smoothing; at or below it the screen already shows fewer pixels, so they draw as usual.
 */
import type { Canvas } from '@open-pencil/canvaskit'

import { documentImageInfo } from './renderer/colors'
import type { SkiaRenderer } from './renderer/skia'
import { makeOffscreenSurface } from './renderer/tiles/surface-pool'

export type PixelPreviewScale = 1 | 2

/**
 * Draws `draw`, which paints the page in canvas units, through a `scale`× raster onto `canvas`,
 * itself in canvas units. `r.worldViewport` must be what the canvas shows.
 */
export function drawPixelPreview(
  r: SkiaRenderer,
  canvas: Canvas,
  scale: PixelPreviewScale,
  draw: (target: Canvas) => void
): void {
  if (r.zoom * r.dpr <= scale) {
    draw(canvas)
    return
  }
  const viewport = r.worldViewport
  // Starting on a whole preview pixel keeps the pixels still while the canvas pans.
  const left = Math.floor(viewport.x * scale)
  const top = Math.floor(viewport.y * scale)
  const width = Math.max(1, Math.ceil((viewport.x + viewport.w) * scale) - left)
  const height = Math.max(1, Math.ceil((viewport.y + viewport.h) * scale) - top)
  const surface = makeOffscreenSurface(
    r,
    documentImageInfo(r.ck, r.documentColorSpace, width, height)
  )
  if (!surface) {
    draw(canvas)
    return
  }
  const detailScale = r.images.detailScale
  try {
    const target = surface.getCanvas()
    target.clear(r.ck.TRANSPARENT)
    target.scale(scale, scale)
    target.translate(-left / scale, -top / scale)
    r.worldViewport = { x: left / scale, y: top / scale, w: width / scale, h: height / scale }
    r.images.detailScale = scale
    draw(target)
    const image = surface.makeImageSnapshot()
    const paint = new r.ck.Paint()
    try {
      canvas.drawImageRectOptions(
        image,
        r.ck.XYWHRect(0, 0, width, height),
        r.ck.XYWHRect(left / scale, top / scale, width / scale, height / scale),
        r.ck.FilterMode.Nearest,
        r.ck.MipmapMode.None,
        paint
      )
    } finally {
      paint.delete()
      image.delete()
    }
  } finally {
    r.worldViewport = viewport
    r.images.detailScale = detailScale
    surface.dispose()
  }
}
