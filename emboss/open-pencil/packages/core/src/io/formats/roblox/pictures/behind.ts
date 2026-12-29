import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  intersectVisualBounds,
  unionVisualBounds,
  type VisualBounds
} from '@open-pencil/scene-graph/geometry'
import { paintOrder } from '@open-pencil/scene-graph/layout'

import { backdropReach } from '#core/canvas/renderer/visual-bounds'
import { exportBounds } from '#core/io/formats/raster'

/** The shown layers `holder` draws up to and with `last` and what it holds, the first at the back. */
function paintedUpTo(graph: SceneGraph, holder: SceneNode, last: SceneNode): SceneNode[] {
  const painted: SceneNode[] = []
  /** Whether `last` is still to come. */
  const visit = (node: SceneNode, inside: boolean): boolean => {
    if (!node.visible) return node !== last
    painted.push(node)
    for (const id of paintOrder(node)) {
      const child = graph.getNode(id)
      if (child && !visit(child, inside || node === last)) return false
    }
    return inside || node !== last
  }
  visit(holder, false)
  return painted
}

/**
 * The part of `screen` that `node`'s look inside `seen` depends on. Glass and background blur take
 * in what lies around them, which may be such a layer again, so from the front to the back each one
 * in the part widens it by its reach.
 */
export function backdropAround(
  graph: SceneGraph,
  screen: SceneNode,
  node: SceneNode,
  seen: VisualBounds,
  whole: VisualBounds
): VisualBounds {
  let part = seen
  for (const layer of paintedUpTo(graph, screen, node).toReversed()) {
    const reach = backdropReach(graph, layer, false)
    const drawn = reach > 0 ? exportBounds(graph, [layer.id]) : null
    const over = drawn && intersectVisualBounds(drawn, part)
    if (!over) continue
    const around = {
      minX: over.minX - reach,
      minY: over.minY - reach,
      maxX: over.maxX + reach,
      maxY: over.maxY + reach
    }
    part = unionVisualBounds(part, intersectVisualBounds(around, whole) ?? over) ?? part
  }
  return part
}
