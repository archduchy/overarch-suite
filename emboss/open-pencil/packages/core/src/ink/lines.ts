import type { SceneGraph, SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { copyFills, copyStrokes } from '@open-pencil/scene-graph/copy'
import {
  inkWidthPoints,
  wobbledNetwork,
  type InkStyle,
  type Wobble
} from '@open-pencil/scene-graph/drawing'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Color } from '@open-pencil/scene-graph/primitives'
import {
  canVaryWidth,
  widthNetwork,
  widthPointChanges
} from '@open-pencil/scene-graph/stroke-widths'

import type { SkiaRenderer } from '#core/canvas'
import { offsetSource } from '#core/canvas/offset-path'
import { BLACK } from '#core/constants'
import { ToolRefusedError } from '#core/tools/schema'
import { vectorChangesFromLocalPath } from '#core/vector/placement'

import { addDrawing, besideLayer, fromContainer, inkStroke, type DrawingPlace } from './layers'

/** How a line is inked: its widths, and how the hand that draws it strays. */
export interface Ink extends Omit<InkStyle, 'weight'> {
  weight: number
  wobble?: Wobble
}

/** Where light from `from` on the page comes from in the axes of `node`. */
export function lightOn(graph: SceneGraph, node: SceneNode, from: number): number {
  const inverse = Matrix.invert(getWorldMatrix(node, graph))
  if (!inverse) return from
  const angle = (from * Math.PI) / 180
  const start = Matrix.mapPoint(inverse, { x: 0, y: 0 })
  const end = Matrix.mapPoint(inverse, { x: Math.sin(angle), y: -Math.cos(angle) })
  return (Math.atan2(end.x - start.x, start.y - end.y) * 180) / Math.PI
}

/** `ink` as the axes of `node` see it. */
function turnedInk(graph: SceneGraph, node: SceneNode, ink: Ink): Ink {
  if (!ink.light) return ink
  return { ...ink, light: { ...ink.light, from: lightOn(graph, node, ink.light.from) } }
}

function inked(network: VectorNetwork, { wobble, ...style }: Ink) {
  const drawn = wobble && wobble.amount > 0 ? wobbledNetwork(network, wobble).network : network
  return { network: drawn, points: inkWidthPoints(drawn, style) }
}

/** Draws `network`, in coordinates of the frame or page round it, as an ink line. */
export function drawInkLine(
  graph: SceneGraph,
  place: DrawingPlace,
  network: VectorNetwork,
  { ink, color, props }: { ink: Ink; color: Color; props: Partial<SceneNode> }
): SceneNode {
  const { network: drawn, points } = inked(fromContainer(graph, place.parentId, network), ink)
  return addDrawing(graph, place, drawn, {
    strokeCap: 'ROUND',
    strokeJoin: 'MITER',
    ...props,
    strokes: [inkStroke(color, ink.weight)],
    variableWidthPoints: points
  })
}

/** What inking a layer already there did. */
export interface InkedLayer {
  node: SceneNode
  /** Whether the line is a layer of its own over the one that was named. */
  added: boolean
}

/**
 * Inks the outline of a layer already there. A path or plain shape gets its own stroke changed;
 * any other layer, and a shape an unsteady hand draws, a vector over it.
 */
export function inkLayer(
  graph: SceneGraph,
  renderer: SkiaRenderer,
  node: SceneNode,
  { ink, color }: { ink: Ink; color: Color | null }
): InkedLayer {
  const turned = turnedInk(graph, node, ink)
  const own = widthNetwork(node)
  if (own && canVaryWidth(own) && (node.type === 'VECTOR' || !ink.wobble)) {
    const { network, points } = inked(own, turned)
    const [first] = node.strokes
    const stroke = first
      ? { ...first, weight: ink.weight, visible: true }
      : inkStroke(color ?? BLACK, ink.weight)
    const strokes = [color ? { ...stroke, type: 'SOLID' as const, color } : stroke]
    graph.updateNode(node.id, {
      ...(network === own ? {} : vectorChangesFromLocalPath(node, network)),
      ...widthPointChanges(
        { ...node, strokes, vectorNetwork: node.vectorNetwork && network },
        points
      ),
      strokes: copyStrokes(strokes),
      strokeWeight: ink.weight,
      strokeJoin: 'MITER'
    })
    return { node, added: false }
  }
  const outline = offsetSource(renderer, graph, node)
  if (!outline || !canVaryWidth(outline))
    throw new ToolRefusedError(
      `"${node.name}" has no outline to ink: it is a ${node.type} without a shape, or lines meet in it three at a time`
    )
  const { network, points } = inked(outline, turned)
  const line = addDrawing(graph, besideLayer(graph, node, true), network, {
    name: `${node.name} ink`,
    strokes: [inkStroke(color ?? BLACK, ink.weight)],
    variableWidthPoints: points,
    strokeJoin: 'MITER'
  })
  const { rotation, flipX, flipY } = node
  const placed = { ...line, x: node.x, y: node.y, width: node.width, height: node.height }
  const { x, y, width, height, vectorNetwork } = vectorChangesFromLocalPath(
    { ...placed, rotation, flipX, flipY },
    network
  )
  graph.updateNode(line.id, { x, y, width, height, vectorNetwork, rotation, flipX, flipY })
  // The shape's own fill follows the hand that strays, or its edge would show beside the line.
  if (ink.wobble && own) {
    graph.updateNode(line.id, { fills: copyFills(node.fills), name: node.name })
    graph.deleteNode(node.id)
    return { node: line, added: false }
  }
  return { node: line, added: true }
}
