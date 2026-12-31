import { isEqual } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { clippedChildren, type ClippedChildren } from '@open-pencil/scene-graph/masks'
import { isClippedToBelow } from '@open-pencil/scene-graph/pictures'

/** Which of a page's own children are clipped to which. */
export function clipsOfPage(graph: SceneGraph, pageId: string): ClippedChildren | null {
  return clippedChildren(graph, graph.getNode(pageId)?.childIds ?? [])
}

/** Whether the page child `node` is clipped to another and wasn't in `before`, or the reverse. */
export function isNewlyClipped(
  graph: SceneGraph,
  node: SceneNode,
  before: ClippedChildren | null
): boolean {
  const was = before?.clipped.has(node.id) ?? false
  if (!node.parentId || (!was && !isClippedToBelow(node))) return false
  return was !== (clipsOfPage(graph, node.parentId)?.clipped.has(node.id) ?? false)
}

/** The bases with other layers clipped to them in `after` than in `before`, and those layers. */
export function reclipped(
  before: ClippedChildren | null,
  after: ClippedChildren | null
): ReadonlySet<string> {
  const changed = new Set<string>()
  for (const [base, over] of [...(before?.over ?? []), ...(after?.over ?? [])]) {
    if (isEqual(before?.over.get(base), after?.over.get(base))) continue
    for (const id of [base, ...over]) changed.add(id)
  }
  return changed
}
