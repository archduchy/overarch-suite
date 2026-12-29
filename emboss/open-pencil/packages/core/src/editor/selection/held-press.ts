import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

/**
 * The selected layer a press on `hit` falls inside, which the press then acts on rather than
 * selecting `hit`, as in Figma: a selected frame, group, or instance takes a press on the layers
 * inside it. A top-level frame or a section, which a click always looks into, takes none.
 */
export function selectedLayerHoldingPress(
  graph: SceneGraph,
  selectedIds: ReadonlySet<string>,
  hit: SceneNode,
  cx: number,
  cy: number
): string | undefined {
  return [...selectedIds].find((id) => {
    if (id === hit.id) return false
    if (graph.isDescendant(hit.id, id)) return !graph.isOpenContainer(id)
    return graph.isDescendant(id, hit.id) && graph.isPointInNode(id, cx, cy)
  })
}
