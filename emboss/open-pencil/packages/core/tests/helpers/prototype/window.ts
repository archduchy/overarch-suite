import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import type { SceneGraph } from '@open-pencil/scene-graph'
import type { Size } from '@open-pencil/scene-graph/primitives'
import { expectDefined } from '@open-pencil/test-support/assert'

import { drawPrototype, type PrototypeScene } from '#core/prototype'

const ck = await getCanvasKit()

/** Draws a prototype's scene in a window and reads the colour of any of its pixels, 0 to 255. */
export function drawnWindow(graph: SceneGraph, scene: PrototypeScene, window: Size, dpr = 1) {
  const width = window.width * dpr
  const height = window.height * dpr
  const surface = expectDefined(ck.MakeSurface(width, height))
  const renderer = new SkiaRenderer(ck, surface)
  Object.assign(renderer, { dpr, viewportWidth: window.width, viewportHeight: window.height })
  drawPrototype(renderer, graph, scene)
  const image = surface.makeImageSnapshot()
  const pixels = expectDefined(
    image.readPixels(0, 0, {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB
    })
  )
  image.delete()
  renderer.destroy()
  return (x: number, y: number) => {
    const at = (Math.floor(y * dpr) * width + Math.floor(x * dpr)) * 4
    return Array.from(pixels.slice(at, at + 3), Number)
  }
}
