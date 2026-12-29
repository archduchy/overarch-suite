import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { pageScreens, screenOf } from '@open-pencil/scene-graph/prototype'

import { hotspotAt } from './hotspots'

/** The set a variant is in, or undefined for any other layer. */
function variantSet(graph: SceneGraph, node: SceneNode): SceneNode | undefined {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  return node.type === 'COMPONENT' && parent?.type === 'COMPONENT_SET' ? parent : undefined
}

/**
 * The layer a connection dragged to a canvas point from `sourceId` goes to: the screen under it,
 * another variant of a variant's own set, or a layer of the source's own screen when that scrolls,
 * which the link then scrolls to. Null where there is nothing to go to.
 */
export function connectionTargetAt(
  graph: SceneGraph,
  pageId: string,
  sourceId: string,
  at: Vector
): SceneNode | null {
  const source = graph.getNode(sourceId)
  if (!source) return null
  const under = (node: SceneNode) => node.visible && graph.isPointInNode(node.id, at.x, at.y)
  const set = variantSet(graph, source)
  const variant =
    set && graph.getChildren(set.id).find((node) => node.id !== sourceId && under(node))
  if (variant) return variant
  const screen = pageScreens(graph, pageId).findLast(under)
  if (!screen) return null
  const own = screenOf(graph, sourceId)
  if (screen.id !== own?.id) return screen
  if (own.scrollDirection === 'NONE') return null
  const corner = graph.getAbsolutePosition(own.id)
  const inside = { x: at.x - corner.x, y: at.y - corner.y }
  // The page draws every frame unscrolled, and what is around the source holds no other place.
  return hotspotAt(
    graph,
    own,
    inside,
    new Map(),
    ({ id }) => id !== own.id && id !== sourceId && !graph.isDescendant(sourceId, id)
  )
}
