import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { fitEnclosingGroups } from '@open-pencil/scene-graph/group-bounds'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { componentWrapProps } from '#core/editor/components/create'
import { inStackOrder, wrapNodes } from '#core/editor/structure/container-wrap'
import { ToolRefusedError } from '#core/tools/schema'

/** Which way a drawing is the same on both sides. */
export type MirrorWay = 'LEFT_RIGHT' | 'TOP_BOTTOM'

/** A drawing whose other half follows the one that is drawn. */
export interface Mirrored {
  group: SceneNode
  half: SceneNode
  other: SceneNode
}

/** Makes `half` reach exactly to the mirror line at `line`, its layers staying where they are. */
function reachTo(graph: SceneGraph, half: SceneNode, way: MirrorWay, line: number): void {
  const [at, size] = way === 'LEFT_RIGHT' ? (['x', 'width'] as const) : (['y', 'height'] as const)
  const middle = half[at] + half[size] / 2
  if (line >= middle) {
    graph.updateNode(half.id, { [size]: Math.max(1, line - half[at]) })
    return
  }
  const moved = half[at] - line
  for (const child of graph.getChildren(half.id))
    graph.updateNode(child.id, { [at]: child[at] + moved })
  graph.updateNode(half.id, { [at]: line, [size]: half[size] + moved })
}

/** Puts `half`'s flipped copy across the line and both in one group. */
function doubled(
  graph: SceneGraph,
  half: SceneNode,
  way: MirrorWay,
  line: number,
  name: string
): Mirrored {
  const { parentId } = half
  if (!parentId) throw new ToolRefusedError(`"${half.name}" is not on a page`)
  const { x, y, width, height } = half
  const across =
    way === 'LEFT_RIGHT'
      ? { x: 2 * line - x - width, y, flipX: true }
      : { x, y: 2 * line - y - height, flipY: true }
  const other = graph.createInstance(half.id, parentId, { ...across, name: `${name} mirrored` })
  if (!other) throw new ToolRefusedError(`"${name}" cannot be mirrored here`)
  const index = graph.getNode(parentId)?.childIds.indexOf(half.id) ?? 0
  const group = wrapNodes(graph, 'GROUP', [half, other], parentId, index, { name })
  fitEnclosingGroups(graph, [parentId])
  return { group, half, other }
}

/** Mirrors sibling layers across a line in their parent; by default along their right or lower edge. */
export function mirrorLayers(
  graph: SceneGraph,
  nodes: readonly SceneNode[],
  way: MirrorWay,
  line: number | undefined,
  name: string
): Mirrored {
  const [first] = nodes
  const { parentId } = first
  if (!parentId || nodes.some((node) => node.parentId !== parentId))
    throw new ToolRefusedError('Mirror layers that lie in one parent')
  if (nodes.some(({ type }) => type === 'SECTION' || type === 'COMPONENT_SET'))
    throw new ToolRefusedError('A section or a set of variants cannot be mirrored')
  if (graph.closest(parentId, ({ type }) => type === 'INSTANCE'))
    throw new ToolRefusedError('These layers follow a component; mirror them there')
  const [lowest] = inStackOrder(graph, nodes, parentId)
  const index = graph.getNode(parentId)?.childIds.indexOf(lowest.id)
  const half = wrapNodes(graph, 'COMPONENT', nodes, parentId, index, {
    ...componentWrapProps(nodes),
    name: `${name} half`,
    clipsContent: false
  })
  const edge = way === 'LEFT_RIGHT' ? half.x + half.width : half.y + half.height
  const at = line ?? edge
  reachTo(graph, half, way, at)
  return doubled(graph, half, way, at, name)
}

/** An empty drawing over `area` to draw one half of: the left one, or the upper one. */
export function emptyMirror(
  graph: SceneGraph,
  parentId: string,
  area: Rect,
  way: MirrorWay,
  name: string
): Mirrored {
  const sideways = way === 'LEFT_RIGHT'
  const half = graph.createNode('COMPONENT', parentId, {
    ...componentWrapProps([]),
    name: `${name} half`,
    clipsContent: false,
    x: area.x,
    y: area.y,
    width: sideways ? area.width / 2 : area.width,
    height: sideways ? area.height : area.height / 2
  })
  return doubled(
    graph,
    half,
    way,
    sideways ? area.x + area.width / 2 : area.y + area.height / 2,
    name
  )
}
