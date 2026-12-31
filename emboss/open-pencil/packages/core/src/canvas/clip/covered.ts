import type { Canvas, CanvasKit } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import type { Size } from '@open-pencil/scene-graph/primitives'

import { drawingExport } from '#core/canvas/images/exporting'
import { drawAtDetail, smallestSingularValue } from '#core/canvas/images/sampling'
import { withExportPatternTiles } from '#core/canvas/patterns/tiles'
import { documentImageInfo } from '#core/canvas/renderer/colors'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { BLACK } from '#core/constants'
import { mapVisualBounds } from '#core/geometry/render-bounds'
import { extractPageContext, findPageId } from '#core/io/subgraph'
import { pause } from '#core/pixels/store'

import { canBeShown, type PictureLimit } from './limits'
import { clipBase } from './run'

/** Drawn in strips of about this many pixels, each some 40 ms of work. */
const STRIP_PIXELS = 1_048_576

/** Makes the faintest trace of a layer count: a blur ends in alphas that 8 bits have no step for. */
// prettier-ignore
const ANY_ALPHA = [
  1, 0, 0, 0, 0,
  0, 1, 0, 0, 0,
  0, 0, 1, 0, 0,
  0, 0, 0, 1e5, 0
]

/** A block whose marks have an edge is this wide and high when it is looked at more closely. */
const BLOCK = 64

/** What marks are made of: a box of pixels, each drawn `finer` times as fine. */
export interface MarkedArea extends Size {
  /** Maps the axes the layers are placed in onto the area. */
  readonly toArea: Mat3
  readonly finer: number
  /** How much finer the pixels along edges are drawn as well, one after the other. */
  readonly finerAtEdges?: readonly number[]
}

interface Scene {
  graph: SceneGraph
  pageId: string
}

/** The layers of a limit alone on a page, as far as somebody can make them show. */
function aloneOnPage(graph: SceneGraph, ids: readonly string[]): Scene | null {
  const pageId = findPageId(graph, ids[0])
  if (!pageId) return null
  const alone = extractPageContext(graph, pageId, [...ids], {
    shareTables: true,
    shareNodes: true
  })
  for (const [id, node] of alone.nodes)
    if (!node.visible && canBeShown(node)) alone.nodes.set(id, { ...node, visible: true })
  const page = alone.getNode(pageId)
  if (!page) return null
  alone.nodes.set(pageId, { ...page, childIds: [...ids] })
  return { graph: alone, pageId }
}

function baseScene(graph: SceneGraph, id: string): Scene | null {
  const scene = aloneOnPage(graph, [id])
  const base = scene?.graph.getNode(id)
  if (!scene || !base) return null
  // Under an id of its own, or the renderer would keep this form of it for the layer itself.
  const formId = `${id}|limit`
  const body: SceneNode = { ...clipBase(base).body, id: formId, parentId: scene.pageId }
  scene.graph.nodes.set(formId, { ...body, blendMode: 'NORMAL' })
  const page = scene.graph.getNode(scene.pageId)
  if (page) scene.graph.nodes.set(page.id, { ...page, childIds: [formId] })
  return scene
}

/** The masks over a layer that fills `area`, so that what is drawn is what they let through. */
function maskScene(graph: SceneGraph, ids: readonly string[], area: MarkedArea): Scene | null {
  const fromArea = Matrix.invert(area.toArea)
  const scene = fromArea && aloneOnPage(graph, ids)
  if (!scene) return null
  const { width, height } = area
  const box = mapVisualBounds(fromArea, { minX: 0, minY: 0, maxX: width, maxY: height })
  // Masks right on a page mask nothing.
  const holder = scene.graph.createNode('FRAME', scene.pageId, {
    width: 1,
    height: 1,
    fills: [],
    clipsContent: false
  })
  const filled = scene.graph.createNode('RECTANGLE', holder.id, {
    x: box.minX,
    y: box.minY,
    width: box.maxX - box.minX,
    height: box.maxY - box.minY,
    fills: [{ type: 'SOLID', color: { ...BLACK }, opacity: 1, visible: true }]
  })
  for (const id of ids) {
    const mask = scene.graph.getNode(id)
    if (mask) scene.graph.nodes.set(id, { ...mask, parentId: holder.id })
  }
  const page = scene.graph.getNode(scene.pageId)
  if (!page) return null
  scene.graph.nodes.set(holder.id, { ...holder, childIds: [...ids, filled.id] })
  scene.graph.nodes.set(page.id, { ...page, childIds: [holder.id] })
  return scene
}

/** The alpha of every pixel of a strip, full wherever anything at all is drawn. */
function drawStrip(
  ck: CanvasKit,
  r: SkiaRenderer,
  { graph, pageId }: Scene,
  { width, height, place }: Size & { place: (canvas: Canvas) => void }
): Uint8Array | null {
  const info = documentImageInfo(ck, graph.documentColorSpace, width, height)
  const surface = ck.MakeSurface(width, height)
  if (!surface) return null
  const filter = ck.ColorFilter.MakeMatrix(ANY_ALPHA)
  const paint = new ck.Paint()
  try {
    paint.setColorFilter(filter)
    const canvas = surface.getCanvas()
    canvas.clear(ck.TRANSPARENT)
    canvas.saveLayer(paint, null, null, ck.SaveLayerF16ColorType)
    place(canvas)
    drawAtDetail(r, smallestSingularValue(canvas.getTotalMatrix()), () =>
      withExportPatternTiles(r, graph, () =>
        drawingExport(r.images, { canvas, rasterPixelsPerDeviceUnit: 1 }, () =>
          r.renderSceneToCanvas(canvas, graph, pageId)
        )
      )
    )
    canvas.restore()
    surface.flush()
    const pixels = canvas.readPixels(0, 0, info)
    return pixels instanceof Uint8Array ? pixels : null
  } finally {
    paint.delete()
    filter.delete()
    surface.dispose()
  }
}

type Box = Size & { left: number; top: number }

/** Marks what a scene covers in one box of an area; false when it can't be drawn. */
function markBox(
  ck: CanvasKit,
  r: SkiaRenderer,
  scene: Scene,
  { width: stride, toArea }: MarkedArea,
  { left, top, width, height }: Box,
  finer: number,
  marks: Uint8Array
): boolean {
  const across = width * finer
  const place = (canvas: Canvas) => {
    canvas.scale(finer, finer)
    canvas.translate(-left, -top)
    canvas.concat(toArea)
  }
  const pixels = drawStrip(ck, r, scene, { width: across, height: height * finer, place })
  if (!pixels) return false
  for (let at = 3, i = 0; at < pixels.length; at += 4, i++) {
    if (pixels[at] === 0) continue
    const y = top + Math.floor(Math.floor(i / across) / finer)
    marks[y * stride + left + Math.floor((i % across) / finer)] = 1
  }
  return true
}

/** The blocks of an area where something marked lies in or right beside something that isn't. */
function edgeBlocks(marks: Uint8Array, { width, height }: Size): Box[] {
  const isMixed = (box: Box) => {
    const fromX = Math.max(0, box.left - 1)
    const toX = Math.min(width, box.left + box.width + 1)
    const toY = Math.min(height, box.top + box.height + 1)
    const first = marks[Math.max(0, box.top - 1) * width + fromX]
    for (let y = Math.max(0, box.top - 1); y < toY; y++)
      for (let x = fromX; x < toX; x++) if (marks[y * width + x] !== first) return true
    return false
  }
  const blocks: Box[] = []
  for (let top = 0; top < height; top += BLOCK)
    for (let left = 0; left < width; left += BLOCK)
      blocks.push({
        left,
        top,
        width: Math.min(BLOCK, width - left),
        height: Math.min(BLOCK, height - top)
      })
  return blocks.filter(isMixed)
}

/**
 * Marks with 1 where in `area` a limit lets anything through, be it ever so little. Null when it
 * can't be drawn.
 */
export async function coveredBy(
  ck: CanvasKit,
  r: SkiaRenderer,
  graph: SceneGraph,
  limit: Pick<PictureLimit, 'kind' | 'ids'>,
  area: MarkedArea
): Promise<Uint8Array | null> {
  const scene =
    limit.kind === 'base' ? baseScene(graph, limit.ids[0]) : maskScene(graph, limit.ids, area)
  if (!scene) return null
  const { width, height, finer, finerAtEdges = [] } = area
  const marks = new Uint8Array(width * height)
  const rows = Math.max(1, Math.floor(STRIP_PIXELS / (width * finer * finer)))
  for (let top = 0; top < height; top += rows) {
    // oxlint-disable-next-line no-await-in-loop -- strip after strip, so the window stays usable
    if (top > 0) await pause()
    const strip = { left: 0, top, width, height: Math.min(rows, height - top) }
    if (!markBox(ck, r, scene, area, strip, finer, marks)) return null
  }
  const blocks = finerAtEdges.length > 0 ? edgeBlocks(marks, area) : []
  for (const block of blocks) {
    // oxlint-disable-next-line no-await-in-loop -- as above
    await pause()
    if (!finerAtEdges.every((size) => markBox(ck, r, scene, area, block, size, marks))) return null
  }
  return marks
}

/** Marks what lies within `reachX` and `reachY` of a mark as well. */
export function growMarks(
  marks: Uint8Array,
  { width, height }: Size,
  reachX: number,
  reachY: number
): void {
  // 2 is a mark this made, from which nothing grows on in the same direction.
  const along = (start: number, step: number, count: number, reach: number) => {
    for (const isBack of [false, true]) {
      let left = 0
      for (let i = 0; i < count; i++) {
        const at = start + step * (isBack ? count - 1 - i : i)
        if (marks[at] === 1) left = reach
        else if (left > 0) {
          left--
          marks[at] = 2
        }
      }
    }
  }
  const settle = () => {
    for (let at = 0; at < marks.length; at++) if (marks[at] === 2) marks[at] = 1
  }
  if (reachX > 0) {
    for (let y = 0; y < height; y++) along(y * width, 1, width, reachX)
    settle()
  }
  if (reachY > 0) {
    for (let x = 0; x < width; x++) along(x, width, height, reachY)
    settle()
  }
}
