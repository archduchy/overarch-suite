import type { SceneGraph, SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import {
  deformedWidthPoints,
  deformNetwork,
  type Deformation
} from '@open-pencil/scene-graph/drawing'
import { computeAccurateBounds } from '@open-pencil/scene-graph/geometry'
import { fitEnclosingGroups } from '@open-pencil/scene-graph/group-bounds'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { showsVaryingStroke, widthNetwork } from '@open-pencil/scene-graph/stroke-widths'
import {
  mergeVectorNetworks,
  transformVectorNetwork
} from '@open-pencil/scene-graph/vector-network'

import { offsetSource } from '#core/canvas/offset-path'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { containerTransform } from '#core/figma-api/transform'
import { ToolRefusedError } from '#core/tools/schema'
import { vectorChangesFromLocalPath } from '#core/vector/placement'

import { besideLayer, redrawnShape } from './layers'

/** A layer whose outline can be bent, in its own axes. */
interface Bendable {
  id: string
  network: VectorNetwork
}

/** What a warp made of the layers it was given. */
export interface Warped {
  nodes: SceneNode[]
  /** Names of layers that stayed as they were. */
  left: string[]
  /** Names of layers whose outline follows, but whose picture does not. */
  pictures: string[]
}

function ownNetwork(r: SkiaRenderer, graph: SceneGraph, node: SceneNode): VectorNetwork | null {
  // Its widths name the segments they lie on, so an outline drawn anew would lose them.
  if (showsVaryingStroke(node)) return widthNetwork(node)
  if (node.type === 'VECTOR' && node.cornerRadius === 0) return node.vectorNetwork
  return offsetSource(r, graph, node)
}

/** The layers in `nodes` that have an outline, those in groups too, and the names of the others. */
function bendable(r: SkiaRenderer, graph: SceneGraph, nodes: readonly SceneNode[]) {
  const found: Bendable[] = []
  const left: string[] = []
  const visit = (node: SceneNode) => {
    if (node.type === 'GROUP') {
      for (const child of graph.getChildren(node.id)) visit(child)
      return
    }
    const holds = node.childIds.length > 0 && node.type !== 'BOOLEAN_OPERATION'
    const network = holds || node.type === 'INSTANCE' ? null : ownNetwork(r, graph, node)
    if (network && network.segments.length > 0) found.push({ id: node.id, network })
    else left.push(node.name)
  }
  for (const node of nodes) visit(node)
  return { found, left }
}

/**
 * Bends the outlines of layers together, in coordinates of the frame or page round them. Vectors
 * stay the layers they are; other shapes and text become vectors in their place.
 */
export function warpTogether(
  graph: SceneGraph,
  renderer: SkiaRenderer,
  nodes: readonly SceneNode[],
  warp: (box: Rect) => { map: Deformation; longest: number }
): Warped {
  const { found, left } = bendable(renderer, graph, nodes)
  if (found.length === 0) throw new ToolRefusedError('None of these layers has an outline to bend')
  const placed = found.map(({ id, network }) => {
    const node = graph.getNode(id)
    if (!node) throw new Error(`Layer ${id} is gone`)
    const matrix = containerTransform(node, graph)
    const inverse = Matrix.invert(matrix)
    if (!inverse) throw new ToolRefusedError(`"${node.name}" is squeezed flat and cannot be bent`)
    return { node, inverse, network: transformVectorNetwork(matrix, network) }
  })
  const { map, longest } = warp(
    computeAccurateBounds(mergeVectorNetworks(placed.map(({ network }) => network)))
  )
  const pictures: string[] = []
  const bent = placed.map(({ node, inverse, network }) => {
    const { network: moved, parts } = deformNetwork(network, map, longest)
    return {
      node,
      network: transformVectorNetwork(inverse, moved),
      points: deformedWidthPoints(node.variableWidthPoints, parts)
    }
  })
  const made = bent.map(({ node, network, points }) => {
    if (node.fills.some(({ type, visible }) => visible && type === 'IMAGE'))
      pictures.push(node.name)
    if (node.type === 'VECTOR') {
      const changes = vectorChangesFromLocalPath(node, network)
      graph.updateNode(node.id, { ...changes, variableWidthPoints: points, cornerRadius: 0 })
      return node.id
    }
    const drawn = redrawnShape(graph, node, network, besideLayer(graph, node, true))
    graph.updateNode(drawn.id, { variableWidthPoints: points })
    graph.deleteNode(node.id)
    return drawn.id
  })
  const parents = new Set(made.map((id) => graph.getNode(id)?.parentId ?? null))
  fitEnclosingGroups(
    graph,
    [...parents].filter((id) => id !== null)
  )
  return { nodes: made.flatMap((id) => graph.getNode(id) ?? []), left, pictures }
}
