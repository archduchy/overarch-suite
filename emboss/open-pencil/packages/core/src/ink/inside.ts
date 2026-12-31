import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { fitEnclosingGroups } from '@open-pencil/scene-graph/group-bounds'

import { canMakeBooleanSourcePath, nodeHasVisibleStroke } from '#core/canvas/boolean'
import { inStackOrder, wrapNodes } from '#core/editor/structure/container-wrap'
import { ToolRefusedError } from '#core/tools/schema'

import { isDrawnPart, markedPart } from './parts'

/** The group a shape became, and the group in it whose layers show only inside the shape. */
export interface InsideShape {
  group: SceneNode
  inside: SceneNode
}

/** The layer of an opened shape that has its outline and its fill. */
export const outlineIn = (graph: SceneGraph, { group }: InsideShape): SceneNode =>
  graph.getChildren(group.id)[0]

function insideOf(graph: SceneGraph, group: SceneNode): SceneNode | undefined {
  return graph.getChildren(group.id).find((child) => isDrawnPart(child, 'INSIDE'))
}

/**
 * Makes `shape` a group of three layers, bottom first: the shape's fill, a group its outline masks,
 * and its line over that. The shape keeps its id. A group made so before is used again.
 */
function openedShape(graph: SceneGraph, shape: SceneNode): InsideShape {
  const known = insideOf(graph, shape)
  if (known) return { group: shape, inside: known }
  const { parentId } = shape
  const parent = parentId ? graph.getNode(parentId) : undefined
  const holder = parent && insideOf(graph, parent)
  if (parent && holder && shape.name === parent.name) return { group: parent, inside: holder }
  if (!parentId || !parent || shape.type === 'GROUP' || !canMakeBooleanSourcePath(shape))
    throw new ToolRefusedError(
      `"${shape.name}" is a ${shape.type}; draw inside a shape, a path, or text`
    )
  const group = wrapNodes(graph, 'GROUP', [shape], parentId, parent.childIds.indexOf(shape.id), {
    name: shape.name
  })
  const mask = graph.cloneTree(shape.id, group.id, {
    name: `${shape.name} mask`,
    isMask: true,
    maskType: 'VECTOR',
    strokes: [],
    effects: []
  })
  if (!mask) throw new ToolRefusedError(`"${shape.name}" could not be copied`)
  const inside = wrapNodes(graph, 'GROUP', [mask], group.id, 1, {
    name: 'Inside',
    pluginData: markedPart([], 'INSIDE')
  })
  if (nodeHasVisibleStroke(shape)) {
    graph.cloneTree(shape.id, group.id, { name: `${shape.name} line`, fills: [], effects: [] })
    graph.updateNode(shape.id, { strokes: [] })
  }
  return { group, inside }
}

/** Moves `nodes` inside `shape`, where only what lies on it shows, below its line. */
export function putInside(
  graph: SceneGraph,
  shape: SceneNode,
  nodes: readonly SceneNode[]
): InsideShape {
  for (const node of nodes)
    if (node.id === shape.id || graph.isDescendant(shape.id, node.id))
      throw new ToolRefusedError(`"${node.name}" holds the shape itself, or is it`)
  const opened = openedShape(graph, shape)
  const left = new Set(nodes.flatMap(({ parentId }) => parentId ?? []))
  const [first] = nodes
  const ordered = first?.parentId ? inStackOrder(graph, nodes, first.parentId) : []
  for (const { id } of ordered) graph.reparentNode(id, opened.inside.id)
  fitEnclosingGroups(graph, [...left, opened.inside.id])
  return opened
}
