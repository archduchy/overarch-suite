import type { Canvas } from '@open-pencil/canvaskit'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { clippedChildren } from '@open-pencil/scene-graph/masks'

import type { RenderOverlays, SkiaRenderer } from '#core/canvas/renderer/skia'

/**
 * Draws a page's layers bottom to top, the ones clipped to another together with it. `standIn` can
 * draw something in place of a layer, and says whether it did; what is clipped to that layer is
 * then left out with it.
 */
export function renderTopLayers(
  r: Pick<SkiaRenderer, 'renderNode'>,
  canvas: Canvas,
  graph: SceneGraph,
  ids: readonly string[],
  overlays: RenderOverlays,
  standIn?: (id: string, index: number) => boolean
): void {
  const clips = clippedChildren(graph, ids)
  for (const [index, id] of ids.entries()) {
    if (standIn?.(id, index) || clips?.clipped.has(id)) continue
    const over = clips?.over.get(id)
    if (over) r.renderNode(canvas, graph, id, overlays, 0, 0, null, over)
    else r.renderNode(canvas, graph, id, overlays)
  }
}
