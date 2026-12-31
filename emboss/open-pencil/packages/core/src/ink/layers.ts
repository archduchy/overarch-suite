import { pick } from 'es-toolkit/object'

import type { Fill, SceneGraph, SceneNode, Stroke, VectorNetwork } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { copyEffects, copyFills, copyStrokes } from '@open-pencil/scene-graph/copy'
import { computeAccurateBounds } from '@open-pencil/scene-graph/geometry'
import { fitEnclosingGroups } from '@open-pencil/scene-graph/group-bounds'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import type { Color, Vector } from '@open-pencil/scene-graph/primitives'
import { transformVectorNetwork } from '@open-pencil/scene-graph/vector-network'

import { containerTransform } from '#core/figma-api/transform'
import { ToolRefusedError } from '#core/tools/schema'
import { vectorChangesFromLocalPath } from '#core/vector/placement'

/** A stroke of one colour along the middle of its path. */
export function inkStroke(color: Color, weight: number): Stroke {
  return { type: 'SOLID', color, opacity: 1, visible: true, weight, align: 'CENTER' }
}

export function solidFill(color: Color, opacity = 1): Fill {
  return { type: 'SOLID', color, opacity, visible: true }
}

/** Where a new drawing goes among its parent's layers: on top, or at an index from the bottom. */
export type DrawingPlace = { parentId: string; index?: number }

/**
 * Takes coordinates of the frame or page round the layer `parentId` to its own: a group sets none,
 * as in Figma, though its layers are kept relative to it. Null where they are the same.
 */
function intoGroup(graph: SceneGraph, parentId: string): Mat3 | null {
  const parent = graph.getNode(parentId)
  if (parent?.type !== 'GROUP' && parent?.type !== 'BOOLEAN_OPERATION') return null
  return Matrix.invert(containerTransform(parent, graph))
}

/** `network` drawn in the frame or page round the layer `parentId`, in that layer's coordinates. */
export function fromContainer(
  graph: SceneGraph,
  parentId: string,
  network: VectorNetwork
): VectorNetwork {
  const inward = intoGroup(graph, parentId)
  return inward ? transformVectorNetwork(inward, network) : network
}

export function placeFromContainer(graph: SceneGraph, parentId: string, place: Vector): Vector {
  const inward = intoGroup(graph, parentId)
  return inward ? Matrix.mapPoint(inward, place) : place
}

/**
 * Adds a vector of `network`, drawn in its parent's own coordinates, where its layer's box fits
 * it. In an auto layout frame it stays where it was drawn.
 */
export function addDrawing(
  graph: SceneGraph,
  { parentId, index }: DrawingPlace,
  network: VectorNetwork,
  props: Partial<SceneNode>
): SceneNode {
  const { x, y, width, height } = computeAccurateBounds(network)
  if (network.segments.length === 0 || (width === 0 && height === 0))
    throw new ToolRefusedError('Nothing to draw: the points are all at one place')
  const parent = graph.getNode(parentId)
  const node = graph.createNode('VECTOR', parentId, {
    fills: [],
    strokes: [],
    ...props,
    x,
    y,
    width,
    height,
    vectorNetwork: transformVectorNetwork([1, 0, -x, 0, 1, -y, 0, 0, 1], network),
    ...(parent && parent.layoutMode !== 'NONE' && { layoutPositioning: 'ABSOLUTE' as const })
  })
  if (index !== undefined) graph.insertChildAt(node.id, parentId, index)
  fitEnclosingGroups(graph, [parentId])
  return node
}

/** `node`'s place among its siblings and parent, `above` it by one or right below it. */
export function besideLayer(graph: SceneGraph, node: SceneNode, above: boolean): DrawingPlace {
  if (!node.parentId) throw new ToolRefusedError(`"${node.name}" is a page, not a layer`)
  const index = graph.getNode(node.parentId)?.childIds.indexOf(node.id) ?? -1
  return { parentId: node.parentId, index: above ? index + 1 : index }
}

/** `network` in `node`'s own axes, as coordinates of the layer `parentId`. */
export function drawnOn(
  graph: SceneGraph,
  node: SceneNode,
  parentId: string,
  network: VectorNetwork
): VectorNetwork {
  const parent = graph.getNode(parentId)
  const inverse = parent && Matrix.invert(getWorldMatrix(parent, graph))
  if (!inverse) throw new ToolRefusedError(`"${node.name}" is squeezed flat; nothing fits on it`)
  return transformVectorNetwork(Matrix.multiply(inverse, getWorldMatrix(node, graph)), network)
}

/** What a shape keeps when its outline is drawn anew. */
const KEPT_FIELDS = [
  'name',
  'rotation',
  'flipX',
  'flipY',
  'opacity',
  'blendMode',
  'strokeWeight',
  'strokeAlign',
  'strokeCap',
  'strokeJoin',
  'horizontalConstraint',
  'verticalConstraint',
  'layoutPositioning',
  'fillStyleId',
  'strokeStyleId',
  'effectStyleId',
  'isMask',
  'maskType'
] as const

/** Adds a vector that looks and is placed as `node` does, with the outline `network` in its axes. */
export function redrawnShape(
  graph: SceneGraph,
  node: SceneNode,
  network: VectorNetwork,
  { parentId, index }: DrawingPlace
): SceneNode {
  const path = vectorChangesFromLocalPath(node, network)
  const drawn = graph.createNode('VECTOR', parentId, {
    ...pick(node, KEPT_FIELDS),
    effects: copyEffects(node.effects),
    ...path,
    fills: copyFills(path.fills),
    strokes: copyStrokes(path.strokes)
  })
  if (index !== undefined) graph.insertChildAt(drawn.id, parentId, index)
  fitEnclosingGroups(graph, [parentId])
  return drawn
}
