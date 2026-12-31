import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { unclippedChildIds } from '@open-pencil/scene-graph/masks'
import TransformMatrix from '@open-pencil/scene-graph/matrix'
import { clipsChildren } from '@open-pencil/scene-graph/node-defaults'
import { appendAll } from '@open-pencil/std/arrays'

export const CONTAINER_TYPES = new Set<SceneNode['type']>(['FRAME', 'GROUP', 'SECTION'])

/** Sub-pixel slack when testing whether a clipped container actually crops. */
const CLIP_EPSILON_PX = 0.5

/** True when `node` clips and some descendant actually reaches past its bounds. */
export function clipsOverflowingContent(graph: SceneGraph, node: SceneNode): boolean {
  if (!clipsChildren(node)) return false
  const toNodeSpace = TransformMatrix.invert(getWorldMatrix(node, graph))
  if (!toNodeSpace) return false

  const pending = [...unclippedChildIds(graph, node)]
  while (pending.length > 0) {
    const childId = pending.pop()
    const child = childId ? graph.getNode(childId) : undefined
    if (!child?.visible || child.type === 'SLICE') continue
    const local = TransformMatrix.multiply(toNodeSpace, getWorldMatrix(child, graph))
    const corners = TransformMatrix.mapPoints(local, [
      0,
      0,
      child.width,
      0,
      child.width,
      child.height,
      0,
      child.height
    ])
    for (let i = 0; i < corners.length; i += 2) {
      const outsideX = corners[i] < -CLIP_EPSILON_PX || corners[i] > node.width + CLIP_EPSILON_PX
      const outsideY =
        corners[i + 1] < -CLIP_EPSILON_PX || corners[i + 1] > node.height + CLIP_EPSILON_PX
      if (outsideX || outsideY) return true
    }
    appendAll(pending, unclippedChildIds(graph, child))
  }
  return false
}

export function isVectorOnlyContainer(graph: SceneGraph, node: SceneNode): boolean {
  if (!CONTAINER_TYPES.has(node.type)) return false
  const children = node.childIds
    .map((id) => graph.getNode(id))
    .filter((child): child is SceneNode => child?.visible === true)
  return children.length > 0 && children.every((child) => child.type === 'VECTOR')
}
