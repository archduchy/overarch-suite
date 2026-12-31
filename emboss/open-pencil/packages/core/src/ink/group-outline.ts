import type { Path } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { offsetArea, type OffsetJoin } from '#core/canvas/offset-path'
import { tidyNetwork } from '#core/canvas/paths/tidy'
import { unitedPath } from '#core/canvas/paths/union'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { ToolRefusedError } from '#core/tools/schema'
import { vectorNetworkToPath } from '#core/vector'

import { addDrawing, solidFill, type DrawingPlace } from './layers'
import { isDrawnPart, markedPart } from './parts'
import { silhouetteOf } from './silhouette'

export interface GroupOutline {
  weight: number
  /** Empty room between the drawing and its outline. */
  gap: number
  color: Color
  join: OffsetJoin
  fillHoles: boolean
}

/** `network` with everything inside its outer edges filled. */
function withoutHoles(r: SkiaRenderer, network: VectorNetwork): VectorNetwork {
  const loops = network.regions.flatMap((region) =>
    region.loops.map((loop) => ({ ...region, loops: [loop] }))
  )
  const paths = vectorNetworkToPath(r.ck, { ...network, regions: loops })
  const whole = paths.length > 0 ? unitedPath(r, paths) : null
  for (const path of paths) path.delete()
  if (!whole) return network
  const filled = tidyNetwork(r, whole)
  whole.delete()
  return filled
}

/** The band `gap` away from `path`, or its whole area when there is no gap. */
function outlineArea(r: SkiaRenderer, path: Path, { weight, gap, join }: GroupOutline) {
  const grown = offsetArea(r, path, gap + weight, join, false)
  if (!grown || gap === 0) return grown
  const inner = offsetArea(r, path, gap, join, false)
  if (!inner) return grown
  const band = r.ck.Path.MakeFromOp(grown, inner, r.ck.PathOp.Difference)
  grown.delete()
  inner.delete()
  return band
}

/** Where the outline of `nodes` goes: at the bottom of a group alone, or right below the lowest. */
function placeBehind(graph: SceneGraph, nodes: readonly SceneNode[]) {
  const [first] = nodes
  if (nodes.length === 1 && first.type === 'GROUP') {
    const children = graph.getChildren(first.id)
    const old = children.filter((child) => isDrawnPart(child, 'GROUP_OUTLINE'))
    const drawn = children.filter((child) => !old.includes(child))
    return { place: { parentId: first.id, index: 0 }, old, drawn }
  }
  const { parentId } = first
  const parent = parentId ? graph.getNode(parentId) : undefined
  if (!parentId || !parent || nodes.some((node) => node.parentId !== parentId))
    throw new ToolRefusedError('Layers outlined together must have the same parent')
  const drawn = nodes.toSorted(
    (a, b) => parent.childIds.indexOf(a.id) - parent.childIds.indexOf(b.id)
  )
  const place: DrawingPlace = { parentId, index: parent.childIds.indexOf(drawn[0].id) }
  return { place, old: [], drawn }
}

/** Draws one outline round everything `nodes` show together, behind them. */
export function outlineTogether(
  graph: SceneGraph,
  renderer: SkiaRenderer,
  nodes: readonly SceneNode[],
  { name, ...outline }: GroupOutline & { name: string }
): { node: SceneNode; skipped: string[] } {
  const { place, old, drawn } = placeBehind(graph, nodes)
  const { path, skipped } = silhouetteOf(renderer, graph, drawn)
  const area = path && outlineArea(renderer, path, outline)
  path?.delete()
  if (!area) throw new ToolRefusedError('These layers show no shape to draw an outline round')
  const tidy = tidyNetwork(renderer, area)
  area.delete()
  const network = outline.fillHoles && outline.gap === 0 ? withoutHoles(renderer, tidy) : tidy
  const node = addDrawing(graph, place, network, {
    name,
    fills: [solidFill(outline.color)],
    pluginData: markedPart([], 'GROUP_OUTLINE')
  })
  for (const { id } of old) graph.deleteNode(id)
  return { node, skipped }
}
