import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import {
  intersectVisualBounds,
  unionVisualBounds,
  type VisualBounds
} from '@open-pencil/scene-graph/geometry'
import { clippedAmong } from '@open-pencil/scene-graph/masks'

import { absoluteRenderBounds } from '#core/geometry/render-bounds'
import { findPageId } from '#core/io/subgraph'

/**
 * What an export of `nodeIds` covers: what they draw as Figma's render bounds take it, clipped by
 * the frames around them, or with `useAbsoluteBounds` their boxes alone; null when nothing is
 * visible. A layer clipped to another of them adds nothing to what that one covers.
 */
export function exportBounds(
  graph: SceneGraph,
  nodeIds: string[],
  useAbsoluteBounds = false
): VisualBounds | null {
  let bounds: VisualBounds | null = null
  const covering = clippedAmong(graph, nodeIds)?.bases ?? nodeIds
  if (!useAbsoluteBounds) {
    for (const id of covering) {
      const node = graph.getNode(id)
      // Null for a layer that draws nothing, hidden or transparent itself or in what holds it.
      const drawn = node ? absoluteRenderBounds(graph, node) : null
      if (!node || !drawn) continue
      // A slide is its own page: the shadows that set it apart in the grid fall outside it.
      bounds = unionVisualBounds(bounds, node.type === 'SLIDE' ? boxBounds(graph, node) : drawn)
    }
    return bounds
  }
  for (const id of covering) {
    const node = graph.getNode(id)
    if (node?.visible) bounds = unionVisualBounds(bounds, boxBounds(graph, node))
  }
  return bounds
}

function boxBounds(graph: SceneGraph, node: SceneNode): VisualBounds {
  const { x, y, width, height } = getAxisAlignedWorldBounds(node, graph)
  return { minX: x, minY: y, maxX: x + width, maxY: y + height }
}

/** What an export of some layers takes in beyond the layers themselves. */
export interface ExportAreaOptions {
  /** Crop to the layers' boxes rather than to everything they draw. */
  useAbsoluteBounds?: boolean
  /**
   * Whether only the layers are drawn, and not whatever else lies in the same area of the page
   * (default true), as Figma's export option has it. A slice has no layers of its own: with it a
   * slice shows what the frame or group around it holds.
   */
  contentsOnly?: boolean
}

/** The layers an export draws, and the page area it cuts out of them, null for what they cover. */
export interface ExportedLayers {
  nodeIds: string[]
  region: VisualBounds | null
}

/** The page's top layers that draw something inside `region`, with all that is clipped to them. */
function layersIn(graph: SceneGraph, pageId: string, region: VisualBounds): string[] {
  const ids = graph.getNode(pageId)?.childIds ?? []
  const clips = clippedAmong(graph, ids)
  return (clips?.bases ?? ids).flatMap((id) => {
    const drawn = exportBounds(graph, [id])
    return drawn && intersectVisualBounds(drawn, region) ? [id, ...(clips?.over.get(id) ?? [])] : []
  })
}

/**
 * The layers an export of `nodeIds` draws. Slices export the region they mark; beside other
 * layers, as in a page's export, they are left out, since they draw nothing.
 */
export function exportedLayers(
  graph: SceneGraph,
  nodeIds: string[],
  { useAbsoluteBounds, contentsOnly = true }: ExportAreaOptions = {}
): ExportedLayers {
  const nodes = nodeIds.flatMap((id) => graph.getNode(id) ?? [])
  const drawing = nodes.filter((node) => node.type !== 'SLICE')
  if (drawing.length > 0) {
    const ids = drawing.length === nodeIds.length ? nodeIds : drawing.map((node) => node.id)
    const pageId = contentsOnly ? null : findPageId(graph, ids[0])
    const region = pageId ? exportBounds(graph, ids, useAbsoluteBounds) : null
    if (!pageId || !region) return { nodeIds: ids, region: null }
    return { nodeIds: layersIn(graph, pageId, region), region }
  }

  const slices = nodes.filter((node) => node.visible)
  let region: VisualBounds | null = null
  for (const slice of slices) region = unionVisualBounds(region, boxBounds(graph, slice))
  if (!region) return { nodeIds: [], region: null }
  const shown = new Set<string>()
  for (const slice of slices) {
    const parent = slice.parentId ? graph.getNode(slice.parentId) : undefined
    if (contentsOnly && parent && parent.type !== 'CANVAS') {
      shown.add(parent.id)
      continue
    }
    const pageId = findPageId(graph, slice.id)
    if (pageId) for (const id of layersIn(graph, pageId, region)) shown.add(id)
  }
  return { nodeIds: [...shown], region }
}

/** `exportedLayers` with the page area the export covers; null when it shows nothing. */
export function exportArea(
  graph: SceneGraph,
  nodeIds: string[],
  options: ExportAreaOptions = {}
): { nodeIds: string[]; bounds: VisualBounds } | null {
  const layers = exportedLayers(graph, nodeIds, options)
  const bounds = layers.region ?? exportBounds(graph, layers.nodeIds, options.useAbsoluteBounds)
  return bounds ? { nodeIds: layers.nodeIds, bounds } : null
}
