import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { childClipGroups, clipGroupIds } from '@open-pencil/scene-graph/masks'
import { isClippedToBelow, withClipToBelow } from '@open-pencil/scene-graph/pictures'

/** How a layer that takes the place of others stands to the layers clipped around it. */
export interface ClipPlace {
  /** Whether it has to stay in their place, as a layer clipped to another needs it right there. */
  readonly isBound: boolean
  /** Whether it is clipped to the layer below, as all of them were. */
  readonly isClipped: boolean
}

/** Where the layer that `nodes` become belongs. Ask before they leave `parentId`. */
export function clipPlace(
  graph: SceneGraph,
  nodes: readonly SceneNode[],
  parentId: string
): ClipPlace {
  const parent = graph.getNode(parentId)
  const taken = new Set(nodes.map((node) => node.id))
  const isBound =
    parent !== undefined &&
    childClipGroups(graph, parent).some((group) => {
      const ids = clipGroupIds(group)
      return ids.some((id) => taken.has(id)) && !ids.every((id) => taken.has(id))
    })
  return { isBound, isClipped: isBound && nodes.every(isClippedToBelow) }
}

/** Clips layers to the layer below, or frees them. */
export function setClipped(graph: SceneGraph, ids: readonly string[], isClipped: boolean): void {
  for (const id of ids) {
    const node = graph.getNode(id)
    if (!node || isClippedToBelow(node) === isClipped) continue
    graph.updateNode(id, { pluginData: withClipToBelow(node, isClipped) })
  }
}
