import { partition } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import { isVisibleMask } from '@open-pencil/scene-graph/masks'
import { isScreen } from '@open-pencil/scene-graph/prototype'

/**
 * A layer's children in the order a prototype draws them, the first at the bottom. As in Figma,
 * the layers a scrolling frame or a screen keeps in place are over the ones that scroll. What a
 * mask masks is every layer over it, so layers are raised no further than the first mask.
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
  const [raised, scrolling] = partition(order.slice(0, end), fixed)
  return [...scrolling, ...raised, ...order.slice(end)]
}
