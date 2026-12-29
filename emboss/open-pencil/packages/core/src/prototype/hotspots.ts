import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import { clipsChildren } from '@open-pencil/scene-graph/node-defaults'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import { playedOrder } from './order'
import { scrolledBy, type ScrollOffset, type ScrollOffsets } from './scroll'

type Accepts = (node: SceneNode) => boolean

function inside(node: SceneNode, at: Vector): boolean {
  return at.x >= 0 && at.y >= 0 && at.x <= node.width && at.y <= node.height
}

/** A child's own space in its parent's, where the parent's scrolling draws it. */
function childMatrix(child: SceneNode, offset: ScrollOffset | undefined): Mat3 {
  const by = scrolledBy(child, offset)
  return getNodeLocalMatrix(child, { x: child.x + by.x, y: child.y + by.y })
}

/**
 * The layer the pointer acts on at a point of `root`, from its top left corner: the topmost one
 * `accepts` takes, `root` last. Layers it does not take let the pointer through.
 */
export function hotspotAt(
  graph: SceneGraph,
  root: SceneNode,
  at: Vector,
  offsets: ScrollOffsets,
  accepts: Accepts
): SceneNode | null {
  const hit = inside(root, at)
  if (hit || !clipsChildren(root)) {
    const offset = offsets.get(root.id)
    for (const childId of playedOrder(graph, root).toReversed()) {
      const child = graph.getNode(childId)
      if (!child?.visible) continue
      const inverse = Matrix.invert(childMatrix(child, offset))
      const found =
        inverse && hotspotAt(graph, child, Matrix.mapPoint(inverse, at), offsets, accepts)
      if (found) return found
    }
  }
  return hit && accepts(root) ? root : null
}

/** The frames under a point of `root`, the innermost first, that `accepts` takes. */
export function framesAt(
  graph: SceneGraph,
  root: SceneNode,
  at: Vector,
  offsets: ScrollOffsets,
  accepts: Accepts
): SceneNode[] {
  const found: SceneNode[] = []
  let node = hotspotAt(graph, root, at, offsets, accepts)
  while (node) {
    if (accepts(node)) found.push(node)
    if (node.id === root.id) break
    node = node.parentId ? (graph.getNode(node.parentId) ?? null) : null
  }
  return found
}

/** Where two boxes overlap, or null where they do not. */
export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const width = Math.min(a.x + a.width, b.x + b.width) - x
  const height = Math.min(a.y + a.height, b.y + b.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

/** The box around a layer's own box, in the space `matrix` maps it to. */
function boxIn(node: SceneNode, matrix: Mat3): Rect {
  const corners = [
    { x: 0, y: 0 },
    { x: node.width, y: 0 },
    { x: 0, y: node.height },
    { x: node.width, y: node.height }
  ].map((corner) => Matrix.mapPoint(matrix, corner))
  let { x: left, y: top } = corners[0]
  let { x: right, y: bottom } = corners[0]
  for (const { x, y } of corners) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** The boxes of the layers under `root` that `accepts` takes, as far as they show, from its corner. */
export function hotspotAreas(
  graph: SceneGraph,
  root: SceneNode,
  offsets: ScrollOffsets,
  accepts: Accepts
): { id: string; rect: Rect }[] {
  const areas: { id: string; rect: Rect }[] = []
  const visit = (node: SceneNode, matrix: Mat3, clip: Rect): void => {
    const box = boxIn(node, matrix)
    const shown = intersect(box, clip)
    if (shown && accepts(node)) areas.push({ id: node.id, rect: shown })
    const inner = clipsChildren(node) ? shown : clip
    if (!inner) return
    const offset = offsets.get(node.id)
    for (const child of graph.getChildren(node.id))
      if (child.visible) visit(child, Matrix.multiply(matrix, childMatrix(child, offset)), inner)
  }
  const whole = { x: 0, y: 0, width: root.width, height: root.height }
  visit(root, Matrix.identity(), whole)
  return areas
}
