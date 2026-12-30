/**
 * Figma's outline view: every layer drawn as a thin outline one CSS pixel wide at any zoom, with no
 * fills, strokes, or effects. Only the editor's canvas draws it; exports and thumbnails render
 * layers through `renderSceneToCanvas`, which never comes here.
 */
import type { Canvas, Paint } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Mat3 } from '@open-pencil/scene-graph/matrix'
import { isViewHidden } from '@open-pencil/scene-graph/view-hidden'

import { withNodeOutline, drawOutline } from '#core/canvas/shapes'
import { vectorStrokePaths } from '#core/canvas/strokes/dispatch'
import { nodeOrientationMatrix } from '#core/geometry'

import { outlineCacheFor, type OutlineCache } from './renderer/outline-cache'
import { childFrame, landsOffScreen } from './renderer/placement'
import type { RenderOverlays, SkiaRenderer } from './renderer/skia'

export interface OutlineViewOptions {
  /** Outlines hidden layers too, as Figma's "Show hidden layers". */
  showHidden: boolean
  /** Also outlines each layer's bounding box, as Figma's "Show object bounds". */
  showBounds: boolean
}

/**
 * How far past a layer's outline its line may show, in screen pixels: a one-pixel line's miter
 * runs two pixels past a sharp corner, and a skewed parent stretches that.
 */
const LINE_REACH = 8

/** Black on a light page, white on a dark one. */
function inkFor(r: SkiaRenderer): Float32Array {
  const { r: red, g, b } = r.pageColor
  const dark = 0.2126 * red + 0.7152 * g + 0.0722 * b < 0.4
  return dark ? r.ck.Color4f(1, 1, 1, 1) : r.ck.Color4f(0, 0, 0, 1)
}

function drawShape(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  paint: Paint,
  { glyphs: kept }: OutlineCache
): void {
  switch (node.type) {
    // A group has no shape of its own, and a boolean operation shows the shapes it combines.
    case 'GROUP':
    case 'BOOLEAN_OPERATION':
      return
    case 'LINE':
      canvas.drawLine(0, 0, node.width, 0, paint)
      return
    case 'TEXT': {
      const glyphs = kept.of(r, node)
      if (glyphs) for (const path of glyphs) canvas.drawPath(path, paint)
      // Text whose fonts give no outlines still shows where it sits.
      else canvas.drawRect(r.ck.LTRBRect(0, 0, node.width, node.height), paint)
      return
    }
    case 'VECTOR':
    case 'CONNECTOR': {
      const paths = vectorStrokePaths(r, node)
      if (paths) {
        for (const path of paths) canvas.drawPath(path, paint)
        return
      }
      break
    }
    default:
      break
  }
  withNodeOutline(r, node, (outline) => drawOutline(canvas, outline, paint))
}

/** Draws the current page's layers as outlines, on a canvas already in page coordinates. */
export function drawOutlinePage(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  options: OutlineViewOptions,
  overlays: RenderOverlays
): void {
  const page = graph.getNode(r.pageId ?? graph.rootId)
  if (!page) return

  const cache = outlineCacheFor(r)
  const preview = overlays.rotationPreview
  const paint = new r.ck.Paint()
  paint.setStyle(r.ck.PaintStyle.Stroke)
  paint.setAntiAlias(true)
  paint.setStrokeWidth(1 / r.zoom)
  paint.setColor(inkFor(r))
  const bounds = paint.copy()
  bounds.setAlphaf(0.3)

  // Placed as `renderNode` places layers: `frame` is the nearest transformed ancestor's matrix.
  const draw = (id: string, parentX: number, parentY: number, frame: Mat3 | null) => {
    const node = graph.getNode(id)
    if (!node || node.internalOnly || (!node.visible && !options.showHidden)) return
    if (isViewHidden(graph, node.id)) return
    const x = parentX + node.x
    const y = parentY + node.y
    const own = cache.bounds.ownAxes(graph, node, preview)
    if (landsOffScreen(r, node, own, x, y, frame, preview, LINE_REACH / r.zoom)) {
      r.drawCounts.nodes++
      r.drawCounts.culled++
      return
    }
    canvas.save()
    canvas.translate(node.x, node.y)
    canvas.concat(nodeOrientationMatrix(node, preview))
    // Node editing draws the path it is editing itself.
    if (overlays.nodeEditState?.nodeId !== node.id) {
      r.drawCounts.nodes++
      drawShape(r, canvas, node, paint, cache)
      if (options.showBounds) {
        canvas.drawRect(r.ck.LTRBRect(0, 0, node.width, node.height), bounds)
      }
    }
    if (node.childIds.length > 0) {
      const inner = childFrame(frame, node, parentX, parentY, preview)
      for (const childId of node.childIds) draw(childId, x, y, inner)
    }
    canvas.restore()
  }

  try {
    for (const childId of page.childIds) draw(childId, 0, 0, null)
  } finally {
    paint.delete()
    bounds.delete()
  }
}
