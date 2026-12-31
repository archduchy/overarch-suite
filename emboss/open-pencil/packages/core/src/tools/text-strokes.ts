import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isVisibleNonZeroStroke } from '@open-pencil/scene-graph/geometry'
import { isDrawnPaint } from '@open-pencil/scene-graph/paints'

import type { SkiaRenderer } from '#core/canvas'
import { undrawnTextStroke } from '#core/canvas/strokes/text'

/** The shown layers under `ids`, each once. */
function* shownLayers(graph: SceneGraph, ids: readonly string[]): Iterable<SceneNode> {
  const seen = new Set<string>()
  const queue = [...ids]
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    const node = graph.getNode(id)
    if (!node?.visible || seen.has(id)) continue
    seen.add(id)
    yield node
    for (const child of node.childIds) queue.push(child)
  }
}

/**
 * A line for each text under `ids` whose stroke is not drawn, with the reason: the canvas strokes
 * letters, never a text's box, so a text without letter outlines shows none.
 */
export function undrawnTextStrokes(
  graph: SceneGraph,
  renderer: SkiaRenderer | null,
  ids: readonly string[]
): string[] {
  return [...shownLayers(graph, ids)].flatMap((node) => {
    if (node.type !== 'TEXT' || !node.text || node.strokeGeometry.length > 0) return []
    if (!node.strokes.some((stroke) => isVisibleNonZeroStroke(stroke) && isDrawnPaint(stroke))) {
      return []
    }
    const reason = undrawnTextStroke(renderer, node)
    return reason
      ? [`The outline of text "${node.name}" (${node.id}) is not drawn: ${reason}.`]
      : []
  })
}
