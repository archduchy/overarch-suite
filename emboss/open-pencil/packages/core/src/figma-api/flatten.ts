import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { copyFills } from '@open-pencil/scene-graph/copy'

import type { SkiaRenderer } from '#core/canvas'
import { canContainFlattenableChildren, canMakeBooleanSourcePath } from '#core/canvas/boolean'
import { flattenNodesToVectorProps } from '#core/canvas/flatten'
import { missingTextOutline } from '#core/canvas/text/outlines/glyphs'

/** Without a renderer there are no outlines to merge: the first layer's box stands in. */
function flattenPlaceholder(graph: SceneGraph, nodes: SceneNode[], parentId: string): SceneNode {
  const first = nodes[0]
  return graph.createNode('VECTOR', parentId, {
    name: nodes.length === 1 ? first.name : 'Vector',
    x: first.x,
    y: first.y,
    width: first.width,
    height: first.height,
    fills: copyFills(first.fills)
  })
}

/** Each shown layer in `nodes` that gives Flatten no shape, named with the reason. */
function unflattenable(graph: SceneGraph, renderer: SkiaRenderer, nodes: SceneNode[]): string[] {
  return nodes.flatMap((node) => {
    const named = `"${node.name}" (${node.type}, ${node.id})`
    if (node.type === 'TEXT') {
      const reason = missingTextOutline(renderer, node)
      return reason ? [`${named}: ${reason}`] : []
    }
    if (!canMakeBooleanSourcePath(node)) return [`${named}: a ${node.type} has no shape of its own`]
    if (!canContainFlattenableChildren(node)) return []
    const children = node.childIds.flatMap((id) => graph.getNode(id) ?? [])
    return unflattenable(
      graph,
      renderer,
      children.filter((child) => child.visible)
    )
  })
}

/** The vector `flatten` makes from `nodes` in `parentId`, before the sources are removed. */
export function flattenSceneNodes(
  graph: SceneGraph,
  renderer: SkiaRenderer | null,
  nodes: SceneNode[],
  parentId: string
): SceneNode {
  if (!renderer) return flattenPlaceholder(graph, nodes, parentId)
  const problems = unflattenable(graph, renderer, nodes)
  if (problems.length > 0) {
    throw new Error(`Cannot flatten, and nothing was changed. ${problems.join('; ')}`)
  }
  const vectorProps = flattenNodesToVectorProps(renderer, graph, nodes)
  if (!vectorProps) {
    const names = nodes.map((node) => `"${node.name}" (${node.type}, ${node.id})`).join(', ')
    throw new Error(`Cannot flatten, and nothing was changed. ${names}: nothing in it has an area`)
  }
  return graph.createNode('VECTOR', parentId, vectorProps)
}
