import { partition } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import { clippedChildren, isVisibleMask } from '@open-pencil/scene-graph/masks'
import { isScreen } from '@open-pencil/scene-graph/prototype'

/**
 * A layer's children in the order a prototype draws them, the first at the bottom. As in Figma,
 * the layers a scrolling frame or a screen keeps in place are over the ones that scroll. What a
 * mask masks is every layer over it, so layers are raised no further than the first mask. Layers
 * clipped to another go where that one goes, and are kept in place only if it is.
 */
export function playedOrder(graph: SceneGraph, node: SceneNode): readonly string[] {
  const order = paintOrder(node)
  const fixed = (id: string) => graph.getNode(id)?.scrollBehavior === 'FIXED'
  if (!order.some(fixed)) return order
  if (node.scrollDirection === 'NONE' && !isScreen(graph, node)) return order
  const masking = (id: string) => {
    const child = graph.getNode(id)
    return child !== undefined && isVisibleMask(child)
  }
  const firstMask = order.findIndex(masking)
  const end = firstMask === -1 ? order.length : firstMask
  const over = clippedChildren(graph, order)?.over ?? new Map<string, readonly string[]>()
  const baseOf = new Map([...over].flatMap(([base, ids]) => ids.map((id) => [id, base] as const)))
  const [raised, scrolling] = partition(order.slice(0, end), (id) => fixed(baseOf.get(id) ?? id))
  return [...scrolling, ...raised, ...order.slice(end)]
}
