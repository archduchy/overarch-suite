import { pick, uniq } from 'es-toolkit'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode, ColorProfile } from '@open-pencil/scene-graph'
import { toExtendedSRGB } from '@open-pencil/scene-graph/color'
import {
  getNodeLocalMatrix,
  localTransformFromWorld,
  getWorldMatrix
} from '@open-pencil/scene-graph/coordinate'
import { CORNER_FIELDS } from '@open-pencil/scene-graph/fields'
import type { VisualBounds } from '@open-pencil/scene-graph/geometry'
import { clippedAmong } from '@open-pencil/scene-graph/masks'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import {
  animatedLayersAt,
  type AnimatedLayer,
  type MotionTransform
} from '@open-pencil/scene-graph/motion'
import { clipsChildren } from '@open-pencil/scene-graph/node-defaults'
import {
  createPatternSourceLookup,
  resolvedPatternSourceIds
} from '@open-pencil/scene-graph/paints'
import { withClipToBelow } from '@open-pencil/scene-graph/pictures'

import type { SkiaRenderer } from '#core/canvas'
import { extractExportGraph, findPageId } from '#core/io/subgraph'
import { layoutContext, withMotionLayout } from '#core/layout/motion'

import { exportBounds, exportedLayers } from './area'
import { renderToBytes, renderToPixels, type RasterPixels, type RasterTarget } from './surface'

export type RasterExportFormat = 'PNG' | 'JPG' | 'WEBP'
export type ExportFormat = RasterExportFormat | 'SVG'

interface NodeRasterOptions {
  scale: number
  colorSpace?: ColorProfile
  /** Crop to the layers' boxes rather than to everything they draw, as Figma can for text. */
  useAbsoluteBounds?: boolean
  /** Whether only the layers are drawn, not what overlaps them (default true); see `exportedLayers`. */
  contentsOnly?: boolean
  /** Seconds into the layers' timelines: they are drawn as their keyframes have them then. */
  time?: number
  /**
   * Whether the drawing is stretched, by less than a pixel, to end where the image does. Without
   * it the last row and column are half see-through where the layers end inside a pixel.
   */
  fillsImage?: boolean
}

interface RenderOptions extends NodeRasterOptions {
  format: ExportFormat
  quality?: number
  trimTransparent?: boolean
}

/** The pixel size of `bounds` exported at `scale`. */
export function rasterSize(bounds: VisualBounds, scale: number): { width: number; height: number } {
  return {
    width: Math.ceil((bounds.maxX - bounds.minX) * scale),
    height: Math.ceil((bounds.maxY - bounds.minY) * scale)
  }
}

function ensureSinglePageSelection(graph: SceneGraph, pageId: string, nodeIds: string[]): boolean {
  return nodeIds.every((nodeId) => findPageId(graph, nodeId) === pageId)
}

/** The scale at which these layers' export bounds fit a square of `size` pixels. */
function scaleToFit(graph: SceneGraph, nodeIds: string[], size: number): number | null {
  const bounds = exportBounds(graph, nodeIds)
  if (!bounds) return null
  const longest = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY)
  return longest > 0 ? size / longest : null
}

/** Draws layers at a scale, as `headlessRenderNodes` and the editor's renderer do. */
export type ScaledLayerRender = (
  graph: SceneGraph,
  pageId: string,
  nodeIds: string[],
  options: { scale: number }
) => Promise<Uint8Array | null> | Uint8Array | null

/** Draws a layer with `render` so that its longest side is `size` pixels. */
export function fittedLayerRenderer(
  render: ScaledLayerRender,
  size: number
): (graph: SceneGraph, pageId: string, nodeId: string) => Promise<Uint8Array | null> {
  return async (graph, pageId, nodeId) => {
    const scale = scaleToFit(graph, [nodeId], size)
    return scale ? render(graph, pageId, [nodeId], { scale }) : null
  }
}

/**
 * `nodeIds` in the order the source page paints them, bottom to top, whatever order they came in,
 * without those a selected ancestor already paints.
 */
function inPaintOrder(source: SceneGraph, pageId: string, nodeIds: readonly string[]): string[] {
  const selected = new Set(nodeIds)
  // Walk the paths from the selected layers to the page. Their siblings can be skipped
  // while visiting the branches in paint order, even if the siblings contain whole designs.
  const needed = new Set(selected)
  needed.add(pageId)
  for (const id of selected) {
    let parentId = source.getNode(id)?.parentId
    while (parentId && !needed.has(parentId)) {
      needed.add(parentId)
      parentId = source.getNode(parentId)?.parentId
    }
  }

  const ordered: string[] = []
  const visit = (id: string): void => {
    if (!needed.has(id)) return
    if (selected.has(id)) {
      ordered.push(id)
      return
    }
    for (const childId of source.getNode(id)?.childIds ?? []) visit(childId)
  }
  visit(pageId)
  return ordered
}

/**
 * Unclips the layers of `ids` in `renderGraph` that are drawn without their base, which would
 * otherwise be clipped to whatever comes before them there. Returns what is clipped to layers
 * that don't lie on the page itself, by that layer: it goes where that layer does.
 */
function keepClips(
  source: SceneGraph,
  renderGraph: SceneGraph,
  pageId: string,
  ids: readonly string[]
): Map<string, readonly string[]> {
  const clips = clippedAmong(source, ids)
  for (const id of ids) {
    const node = renderGraph.getNode(id)
    if (node && !clips?.clipped.has(id)) node.pluginData = withClipToBelow(node, false)
  }
  return new Map(
    [...(clips?.over ?? [])].filter(([base]) => source.getNode(base)?.parentId !== pageId)
  )
}

export function prepareSelectionRenderGraph(
  source: SceneGraph,
  renderGraph: SceneGraph,
  pageId: string,
  nodeIds: string[]
): void {
  const page = renderGraph.getNode(pageId)
  if (!page) return

  const ordered = inPaintOrder(source, pageId, nodeIds).filter(
    (nodeId) => renderGraph.getNode(nodeId) !== undefined
  )
  const together = keepClips(source, renderGraph, pageId, ordered)
  const joining = new Set([...together.values()].flat())
  page.childIds = ordered.filter((id) => !joining.has(id))
  const tiled = tiledSourceIds(renderGraph)
  for (const [index, nodeId] of page.childIds.entries()) {
    const node = renderGraph.getNode(nodeId)
    const sourceNode = source.getNode(nodeId)
    if (!node || !sourceNode) continue
    if (sourceNode.parentId === pageId) continue
    const clipped = together.get(nodeId) ?? []
    // The frames that clip the layer clip it in the export too, as Figma exports it: each stands
    // in empty, with its transform, size, and corners. A skewed one stands in as well, since it
    // stretches what it holds.
    let parent: SceneNode = page
    let parentWorld = Matrix.identity()
    for (const frame of standingAncestors(source, sourceNode)) {
      const world = getWorldMatrix(frame, source)
      const clip = renderGraph.createNode('FRAME', parent.id, {
        name: frame.name,
        width: frame.width,
        height: frame.height,
        clipsContent: clipsChildren(frame),
        fills: [],
        strokes: [],
        effects: [],
        ...pick(frame, CORNER_FIELDS)
      })
      applyWorldTransform(clip, relativeTo(parentWorld, world))
      parent.childIds = parent === page ? withNodeAt(page.childIds, index, clip.id) : [clip.id]
      parent = clip
      parentWorld = world
    }
    const layerParent = sourceNode.parentId ? source.getNode(sourceNode.parentId) : undefined
    if (layerParent && source.closest(sourceNode.id, (ancestor) => tiled.has(ancestor.id))) {
      const transform = relativeTo(parentWorld, getWorldMatrix(layerParent, source))
      const standIn = emptyStandInForParent(renderGraph, parent, transform, layerParent, node)
      parent.childIds =
        parent === page ? withNodeAt(page.childIds, index, standIn.id) : [standIn.id]
      standIn.childIds = [nodeId, ...clipped]
      together.delete(nodeId)
      continue
    }
    if (parent !== page) {
      parent.childIds = [nodeId, ...clipped]
      together.delete(nodeId)
    }
    for (const id of [nodeId, ...clipped]) {
      const placed = renderGraph.getNode(id)
      const original = source.getNode(id)
      if (!placed || !original) continue
      placed.parentId = parent.id
      applyWorldTransform(placed, relativeTo(parentWorld, getWorldMatrix(original, source)))
    }
  }
  page.childIds = page.childIds.flatMap((id) => [id, ...(together.get(id) ?? [])])
  renderGraph.clearAbsPosCache()
}

function tiledSourceIds(graph: SceneGraph): Set<string> {
  const findSource = createPatternSourceLookup(graph)
  return new Set(
    Array.from(graph.getAllNodes()).flatMap((node) => resolvedPatternSourceIds(node, findSource))
  )
}

function emptyStandInForParent(
  renderGraph: SceneGraph,
  parent: SceneNode,
  transform: Mat3,
  layerParent: SceneNode,
  node: SceneNode
): SceneNode {
  const standIn = renderGraph.createNode('FRAME', parent.id, {
    name: layerParent.name,
    width: layerParent.width,
    height: layerParent.height,
    clipsContent: false,
    fills: [],
    strokes: [],
    effects: []
  })
  applyWorldTransform(standIn, transform)
  standIn.childIds = [node.id]
  return standIn
}

/**
 * The layers around `node` whose place in an export counts, outermost first: those that clip it,
 * and all of them when one is skewed, as each then holds part of the stretch.
 */
function standingAncestors(graph: SceneGraph, node: SceneNode): SceneNode[] {
  const frames: SceneNode[] = []
  const skewed = graph.closest(node.id, (layer) => layer.id !== node.id && layer.skew !== 0)
  for (let parent = node.parentId ? graph.getNode(node.parentId) : undefined; parent;) {
    if (parent.parentId && parent.type !== 'CANVAS' && (skewed || clipsChildren(parent)))
      frames.unshift(parent)
    parent = parent.parentId ? graph.getNode(parent.parentId) : undefined
  }
  return frames
}

/** `ids` with `id` at `index` in place of what stood there, and not at the end, where it was added. */
function withNodeAt(ids: string[], index: number, id: string): string[] {
  const placed = ids.filter((existing) => existing !== id)
  placed[index] = id
  return placed
}

/** `world` as a transform under a parent whose world transform is `parentWorld`. */
function relativeTo(parentWorld: Mat3, world: Mat3): Mat3 {
  const inverse = Matrix.invert(parentWorld)
  return inverse ? Matrix.multiply(inverse, world) : world
}

function applyWorldTransform(node: SceneNode, matrix: Mat3): void {
  Object.assign(node, localTransformFromWorld(node, matrix, Matrix.identity()))
}

export function renderNodesToImage(
  ck: CanvasKit,
  renderer: SkiaRenderer,
  graph: SceneGraph,
  pageId: string,
  nodeIds: string[],
  options: RenderOptions
): Uint8Array<ArrayBuffer> | null {
  return renderer.withoutTextEdit(() => {
    const target = nodesRasterTarget(ck, graph, pageId, nodeIds, options)
    if (!target) return null
    const quality = options.quality ?? (options.format === 'PNG' ? 100 : 90)
    return renderToBytes(ck, renderer, target, {
      format: options.format,
      quality,
      trimTransparent: options.trimTransparent
    })
  })
}

/** The pixels `renderNodesToImage` would encode, for showing layers without an image file. */
export function renderNodesToPixels(
  ck: CanvasKit,
  renderer: SkiaRenderer,
  graph: SceneGraph,
  pageId: string,
  nodeIds: string[],
  options: NodeRasterOptions
): RasterPixels | null {
  return renderer.withoutTextEdit(() => {
    const target = nodesRasterTarget(ck, graph, pageId, nodeIds, options)
    return target ? renderToPixels(ck, renderer, target) : null
  })
}

function nodesRasterTarget(
  ck: CanvasKit,
  graph: SceneGraph,
  pageId: string,
  requestedIds: string[],
  options: NodeRasterOptions
): RasterTarget | null {
  if (!ensureSinglePageSelection(graph, pageId, requestedIds)) {
    throw new Error('Raster export selection must stay on a single page')
  }

  const { nodeIds, region } = exportedLayers(graph, requestedIds, options)
  const measured = options.time === undefined ? graph : sampledAt(graph, nodeIds, options.time)
  const bounds = region ?? exportBounds(measured, nodeIds, options.useAbsoluteBounds)
  if (!bounds) return null

  const contentW = bounds.maxX - bounds.minX
  const contentH = bounds.maxY - bounds.minY
  if (contentW <= 0 || contentH <= 0) return null

  const { width: pixelW, height: pixelH } = options.fillsImage
    ? {
        width: Math.max(1, Math.round(contentW * options.scale)),
        height: Math.max(1, Math.round(contentH * options.scale))
      }
    : rasterSize(bounds, options.scale)
  if (pixelW <= 0 || pixelH <= 0) return null

  // Figma exports a layer by itself, without the page behind it, even when it blends. The graph
  // is drawn and dropped, so it shares the layers it keeps as they are.
  const extracted = extractExportGraph(graph, { scope: 'selection', nodeIds }, { shareNodes: true })
  if (!extracted.pageId) return null
  prepareSelectionRenderGraph(graph, extracted.graph, extracted.pageId, nodeIds)

  return {
    graph: extracted.graph,
    pageId: extracted.pageId,
    width: pixelW,
    height: pixelH,
    setup: (canvas) => {
      canvas.clear(ck.TRANSPARENT)
      if (options.fillsImage) canvas.scale(pixelW / contentW, pixelH / contentH)
      else canvas.scale(options.scale, options.scale)
      canvas.translate(-bounds.minX, -bounds.minY)
    },
    colorSpace: options.colorSpace,
    ...(options.time !== undefined && {
      overlays: {
        motion: inExportAxes(
          graph,
          extracted.graph,
          nodeIds,
          motionOf(graph, nodeIds, options.time)
        ),
        // Every timeline the export draws is at its moment, a Lottie frame's file included.
        moments: new Map(
          (extracted.pageId ? extracted.graph.getChildren(extracted.pageId) : []).map((node) => [
            node.id,
            options.time ?? 0
          ])
        )
      }
    })
  }
}

/**
 * A copy of the selection with its layers' fields as their timelines have them `time` seconds
 * in, moved and scaled about their centres as their motion transforms do, for measuring what an
 * export of that moment covers: a layer fading in from no opacity, or moving out of its box.
 * A motion turn is left out of the measure.
 */
function sampledAt(graph: SceneGraph, nodeIds: string[], time: number): SceneGraph {
  const { graph: copy } = extractExportGraph(graph, { scope: 'selection', nodeIds })
  for (const [id, layer] of inExportAxes(graph, copy, nodeIds, motionOf(graph, nodeIds, time))) {
    const node = copy.getNode(id)
    // The copy keeps the layers above the selection where they are: each selected layer's own
    // entry already carries how they move it.
    const selected = nodeIds.some((root) => root === id || graph.isDescendant(id, root))
    if (!node || !selected) continue
    const { x, y, scaleX, scaleY } = layer.transform
    const width = (layer.fields.width ?? node.width) * Math.abs(scaleX)
    const height = (layer.fields.height ?? node.height) * Math.abs(scaleY)
    copy.updateNode(id, {
      ...layer.fields,
      x: (layer.fields.x ?? node.x) + x - (width - (layer.fields.width ?? node.width)) / 2,
      y: (layer.fields.y ?? node.y) + y - (height - (layer.fields.height ?? node.height)) / 2,
      width,
      height
    })
  }
  return copy
}

/**
 * The layers under `nodeIds` that animate, as the document draws them `time` seconds in: laid out
 * among all their siblings, before the export leaves any out. A selected layer inside another
 * takes its motion from that one's, which lays it out with its ancestors, and selected layers
 * that share an auto layout are laid out together, with the layers around them that animate.
 */
function motionOf(graph: SceneGraph, nodeIds: readonly string[], time: number) {
  const roots = nodeIds.filter(
    (id) => !nodeIds.some((other) => other !== id && graph.isDescendant(id, other))
  )
  // Layers around a root that animate, such as a sibling sharing its row, lay it out too.
  const contexts = uniq(roots.map((id) => layoutContext(graph, id)))
  const layers = new Map(contexts.flatMap((id) => [...animatedLayersAt(graph, id, time)]))
  return withMotionLayout(graph, roots, layers)
}

/**
 * The motion of selected layers the export places under another parent, moving along their own
 * parents' axes as they do in the document: a layer under a turned frame moves the way it turns.
 * The export folds that turn into the layer, which turns about its own centre, so a layer whose
 * timeline resizes it is also moved for its corner to stay where its parent's axes keep it.
 */
function inExportAxes(
  source: SceneGraph,
  render: SceneGraph,
  nodeIds: readonly string[],
  layers: Map<string, AnimatedLayer>
): Map<string, AnimatedLayer> {
  for (const id of nodeIds) {
    // A layer that does not animate still follows a parent that layout moves.
    const layer = layers.get(id) ?? { fields: {}, transform: STILL }
    const node = source.getNode(id)
    const placed = render.getNode(id)
    const from = source.getNode(node?.parentId ?? '')
    const to = render.getNode(placed?.parentId ?? '')
    if (!node || !placed || !from || !to) continue
    // The parent as drawn at the moment, moved by any auto layout around it.
    const asDrawn = {
      getNode: (nodeId: string) => {
        const found = source.getNode(nodeId)
        const fields = layers.get(nodeId)?.fields
        return found && fields ? { ...found, ...fields } : found
      }
    }
    const axes = relativeTo(
      getWorldMatrix(to, render),
      getWorldMatrix(asDrawn.getNode(from.id) ?? from, asDrawn)
    )
    const origin = Matrix.mapPoint(axes, { x: 0, y: 0 })
    const moved = Matrix.mapPoint(axes, layer.transform)
    const corner = Matrix.mapPoint(
      Matrix.multiply(axes, getNodeLocalMatrix({ ...node, ...layer.fields })),
      { x: 0, y: 0 }
    )
    const drawn = Matrix.mapPoint(getNodeLocalMatrix({ ...placed, ...layer.fields }), {
      x: 0,
      y: 0
    })
    const x = moved.x - origin.x + corner.x - drawn.x
    const y = moved.y - origin.y + corner.y - drawn.y
    if (!layers.has(id) && Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9) continue
    layers.set(id, { ...layer, transform: { ...layer.transform, x, y } })
  }
  return layers
}

/** No move, turn or scale. */
const STILL: MotionTransform = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }

/** Draws a page region with `renderer`; `region.ts` gives it a renderer of its own. */
export function drawRegionToImage(
  ck: CanvasKit,
  renderer: SkiaRenderer,
  graph: SceneGraph,
  pageId: string,
  bounds: VisualBounds,
  scale: number
): Uint8Array<ArrayBuffer> | null {
  const pixelW = Math.max(1, Math.round((bounds.maxX - bounds.minX) * scale))
  const pixelH = Math.max(1, Math.round((bounds.maxY - bounds.minY) * scale))
  if (!graph.getNode(pageId) || !Number.isFinite(pixelW * pixelH)) return null
  const target: RasterTarget = {
    graph,
    pageId,
    width: pixelW,
    height: pixelH,
    setup: (canvas) => {
      const background = toExtendedSRGB(renderer.pageColor, graph.documentColorSpace)
      canvas.clear(ck.Color4f(background.r, background.g, background.b, 1))
      canvas.scale(scale, scale)
      canvas.translate(-bounds.minX, -bounds.minY)
    }
  }
  return renderToBytes(ck, renderer, target, { format: 'PNG', quality: 100 })
}
