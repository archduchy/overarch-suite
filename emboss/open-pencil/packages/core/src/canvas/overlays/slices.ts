import type { Canvas } from '@open-pencil/canvaskit'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { labelViewport } from '#core/canvas/labels/layout'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { SLICE_OUTLINE_COLOR, SLICE_OUTLINE_DASH } from '#core/constants'
import type { RotationPreview } from '#core/geometry'

import { inNodeSpace, withScreenStroke } from './outline'

/**
 * The dashed outline of each slice, one pixel wide at every zoom. A slice only marks a region to
 * export, so this editing outline is all the canvas shows of it.
 */
export function drawSliceOutlines(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  preview?: RotationPreview | null
): void {
  const slices = r.labelCache.getSlices(graph, labelViewport(r.worldViewport, r.zoom), preview)
  if (slices.length === 0) return
  const { r: red, g: green, b: blue, a: alpha } = SLICE_OUTLINE_COLOR
  const stroke = {
    color: r.ck.Color4f(red, green, blue, alpha),
    dash: [SLICE_OUTLINE_DASH, SLICE_OUTLINE_DASH] as const
  }
  const geometry = r.sceneGeometry(graph, preview)
  withScreenStroke(r, stroke, (paint) => {
    for (const { node } of slices) {
      inNodeSpace(r, canvas, geometry, node, () => {
        canvas.drawRect(r.ck.LTRBRect(0, 0, node.width, node.height), paint)
      })
    }
  })
}
