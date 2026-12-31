import type { SceneGraph, SceneNode, VectorNetwork, VectorRegion } from '@open-pencil/scene-graph'
import {
  drawnSolid,
  groundLines,
  joinedShapes,
  projection,
  smoothPath,
  type DrawnSolid,
  type PerspectiveView,
  type Place3D,
  type Projection,
  type Solid
} from '@open-pencil/scene-graph/drawing'
import type { Color, Vector } from '@open-pencil/scene-graph/primitives'
import { mergeVectorNetworks } from '@open-pencil/scene-graph/vector-network'

import { ToolRefusedError } from '#core/tools/schema'

import { addDrawing, fromContainer, inkStroke, solidFill } from './layers'

export interface Block extends Solid {
  name: string
  color: Color
}

export interface BlockStyle {
  light: Place3D
  line: Color
  weight: number
  /** Draws the edges behind, too. */
  seeThrough: boolean
  /** How far lines on the ground reach and how far apart they are; none without it. */
  ground?: { reach: number; step: number }
}

export interface PlacedBlock {
  node: SceneNode
  corners: Vector[]
  /** Where its width and its depth run together on the horizon. */
  vanishing: (Vector | null)[]
}

const between = (from: number, to: number, share: number) => from + (to - from) * share

/** `color` in the light, from its shadow to a little brighter than itself. */
function litColor({ r, g, b, a }: Color, light: number): Color {
  const lit = (channel: number) =>
    light < 0.75
      ? channel * between(0.42, 1, light / 0.75)
      : between(channel, 1, (light - 0.75) * 1.4)
  return { r: lit(r), g: lit(g), b: lit(b), a }
}

/** Whether `block` stands over `other`, so that it is drawn after it when seen from above. */
function standsOver(block: Solid, other: Solid): boolean {
  if (block.at.y < other.at.y + other.height - 1e-6) return false
  const near = (Math.max(block.width, block.depth) + Math.max(other.width, other.depth)) / 2
  return Math.hypot(block.at.x - other.at.x, block.at.z - other.at.z) < near
}

/** The far ones first, and what stands on another right after it. */
function inDrawingOrder<T extends { block: Block; drawn: DrawnSolid }>(
  blocks: readonly T[],
  eyeHeight: number
): T[] {
  const ordered: T[] = []
  for (const next of blocks.toSorted((a, b) => b.drawn.away - a.drawn.away)) {
    const over = ordered.findIndex(
      ({ block }) => standsOver(block, next.block) && eyeHeight > next.block.at.y
    )
    if (over === -1) ordered.push(next)
    else ordered.splice(over, 0, next)
  }
  return ordered
}

/** The sides of a solid as one drawing whose regions have their own colours. */
function sidesOf({ sides }: DrawnSolid, color: Color): VectorNetwork {
  const merged = mergeVectorNetworks(sides.map(({ outline }) => outline))
  const regions = merged.regions.map((region, index): VectorRegion => ({
    ...region,
    fills: [solidFill(litColor(color, sides[index].light))]
  }))
  return { ...merged, regions }
}

const line = (from: Vector, to: Vector): VectorNetwork => smoothPath([from, to])

function vanishingOf(view: Projection, { turn }: Solid): (Vector | null)[] {
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)]
  return [view.vanishing({ x: cos, y: 0, z: -sin }), view.vanishing({ x: sin, y: 0, z: cos })]
}

/** Draws simple solids in one perspective, each a layer of its own in the group `parentId`. */
export function drawBlocks(
  graph: SceneGraph,
  parentId: string,
  settings: PerspectiveView,
  blocks: readonly Block[],
  style: BlockStyle
): { view: Projection; placed: PlacedBlock[] } {
  const view = projection(settings)
  const drawn = blocks.map((block) => {
    const solid = drawnSolid(view, block, settings, style.light)
    if (!solid)
      throw new ToolRefusedError(
        `"${block.name}" reaches behind the eye: put it further away (z), or raise distance`
      )
    return { block, drawn: solid }
  })
  const add = (network: VectorNetwork, props: Partial<SceneNode>) =>
    addDrawing(graph, { parentId }, fromContainer(graph, parentId, network), props)
  const thin = Math.max(0.5, style.weight / 2)
  const { frame } = settings
  if (style.ground) {
    const lines = groundLines(view, frame, style.ground.reach, style.ground.step)
    if (lines.length > 0)
      add(mergeVectorNetworks(lines.map(([from, to]) => line(from, to))), {
        name: 'Ground',
        opacity: 0.35,
        strokes: [inkStroke(style.line, thin)]
      })
    const [left, right] = [frame.x, frame.x + frame.width]
    add(line({ x: left, y: view.horizon }, { x: right, y: view.horizon }), {
      name: 'Horizon',
      opacity: 0.6,
      strokes: [inkStroke(style.line, thin)]
    })
  }
  const nodes = new Map<Block, SceneNode>()
  for (const { block, drawn: solid } of inDrawingOrder(drawn, settings.eyeHeight)) {
    const node = add(sidesOf(solid, block.color), {
      name: block.name,
      strokes: [inkStroke(style.line, style.weight)],
      strokeJoin: 'ROUND'
    })
    nodes.set(block, node)
    if (style.seeThrough && solid.hidden.length > 0)
      add(joinedShapes(solid.hidden), {
        name: `${block.name} hidden edges`,
        opacity: 0.4,
        strokes: [inkStroke(style.line, thin)]
      })
  }
  const placed = drawn.flatMap(({ block, drawn: { corners } }) => {
    const node = nodes.get(block)
    return node ? [{ node, corners, vanishing: vanishingOf(view, block) }] : []
  })
  return { view, placed }
}
