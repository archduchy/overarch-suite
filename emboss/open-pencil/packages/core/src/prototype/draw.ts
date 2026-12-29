import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Size } from '@open-pencil/scene-graph/primitives'

import { documentSurfaceFor, presentDocumentSurface } from '#core/canvas/renderer/document-surface'
import { withWorldViewport } from '#core/canvas/renderer/picture'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { drawPresentation } from '#core/present/draw'
import type { PlayerScene } from '#core/present/player'

import type { PlayedView } from './device'
import { deviceScreenShape, drawDeviceBack, drawDeviceFront } from './device/draw'
import { placePlayed } from './device/place'
import { playedOrder } from './order'
import type { PrototypeScene } from './scene'

const WINDOWED: PlayedView = { device: null, sizing: 'FIT', pan: { x: 0, y: 0 } }

/** The graph each renderer's kept pictures show, which are found by layer whatever its graph. */
const recorded = new WeakMap<SkiaRenderer, SceneGraph>()

/** Lets go of the pictures of another graph's layers, which has some of the same ones. */
function recordFrom(r: SkiaRenderer, graph: SceneGraph): void {
  const last = recorded.get(r)
  if (last !== graph && last !== undefined) r.invalidateAllPictures()
  recorded.set(r, graph)
}

/** The color around what plays, which is over black where it is see-through. */
function backgroundOf(r: SkiaRenderer, { background }: PrototypeScene): Float32Array {
  if (!background) return r.ck.BLACK
  const { a } = background
  const over = { r: background.r * a, g: background.g * a, b: background.b * a, a: 1 }
  const shown = r.renderColor(over)
  return r.ck.Color4f(shown.r, shown.g, shown.b, 1)
}

/** Draws what plays over the whole window: a prototype's scene or a deck's. */
export function drawPlayed(
  r: SkiaRenderer,
  graph: SceneGraph,
  scene: PrototypeScene | PlayerScene
): void {
  if ('surfaces' in scene) drawPrototype(r, graph, scene)
  else drawPresentation(r, graph, scene)
}

/**
 * Draws a playing prototype on the renderer's surface: each screen scaled down to fit the window
 * and clipped to its own box, or the screen of the device it plays on, with its overlays over it,
 * moved, faded and darkened as the scene says. The renderer's viewport size and pixel ratio are the
 * window's.
 */
export function drawPrototype(r: SkiaRenderer, graph: SceneGraph, scene: PrototypeScene): void {
  r.useDocumentColorSpace(graph.documentColorSpace)
  r.syncFontGeneration()
  r.flushDecodedPreviews(graph)
  graph.clearAbsPosCache()
  const screen = r.surface.getCanvas()
  const documentSurface = documentSurfaceFor(r)
  const canvas = documentSurface?.getCanvas() ?? screen
  const background = backgroundOf(r, scene)
  canvas.clear(background)

  const cover = ({ width, height }: Size, color: Float32Array) => {
    const paint = new r.ck.Paint()
    paint.setColor(color)
    canvas.drawRect(r.ck.XYWHRect(0, 0, width, height), paint)
    paint.delete()
  }

  const view = { width: r.viewportWidth, height: r.viewportHeight }
  const { surfaces, view: played = WINDOWED } = scene
  const { device } = played
  /** Draws what `draw` does from the corner of a stage, at its scale. */
  const onStage = (stage: Size, draw: (scale: number) => void) => {
    const { x, y, scale } = placePlayed(stage, view, played)
    canvas.save()
    canvas.scale(r.dpr, r.dpr)
    canvas.translate(x, y)
    canvas.scale(scale, scale)
    draw(scale)
    canvas.restore()
  }
  const shown = device && surfaces.length > 0 ? device : null
  if (shown) onStage(shown.screen, () => drawDeviceBack(r, canvas, shown, background))

  for (const { id, graph: drawn, stage, at, frame, backed, backdrop, layers, motion } of surfaces) {
    const node = drawn.getNode(id)
    if (!node) continue
    recordFrom(r, drawn)
    onStage(stage, (scale) => {
      if (device) canvas.clipRRect(deviceScreenShape(r, device), r.ck.ClipOp.Intersect, true)
      else
        canvas.clipRect(r.ck.XYWHRect(0, 0, stage.width, stage.height), r.ck.ClipOp.Intersect, true)
      if (backdrop && backdrop.a > 0) {
        cover(stage, r.ck.Color4f(backdrop.r, backdrop.g, backdrop.b, backdrop.a))
      }
      if (frame.opacity > 0) {
        canvas.translate(frame.x * stage.width, frame.y * stage.height)
        if (frame.opacity < 1) {
          r.opacityPaint.setAlphaf(frame.opacity)
          canvas.saveLayer(r.opacityPaint)
        }
        // One that does not fill the stage would show the screen it covers until it stops.
        if (backed) cover(stage, background)
        canvas.save()
        canvas.translate(at.x, at.y)
        r.images.detailScale = scale * r.dpr
        // The screen is drawn at its own corner: its place on the page is taken back.
        canvas.translate(-node.x, -node.y)
        const parent = node.parentId ? drawn.getAbsolutePosition(node.parentId) : { x: 0, y: 0 }
        const absolute = drawn.getAbsolutePosition(node.id)
        const bounds = {
          minX: absolute.x - at.x,
          minY: absolute.y - at.y,
          maxX: absolute.x - at.x + stage.width,
          maxY: absolute.y - at.y + stage.height
        }
        withWorldViewport(r, bounds, () => {
          const childOrder = (parent: SceneNode) => playedOrder(drawn, parent)
          const overlays = { playing: true, layerMotion: layers, motion, childOrder }
          r.renderNode(canvas, drawn, node.id, overlays, parent.x, parent.y)
        })
        canvas.restore()
        if (frame.dim > 0) {
          if (!backed) canvas.translate(at.x, at.y)
          cover(backed ? stage : node, r.ck.Color4f(0, 0, 0, frame.dim))
        }
        if (frame.opacity < 1) canvas.restore()
      }
    })
  }
  if (shown) onStage(shown.screen, () => drawDeviceFront(r, canvas, shown))
  if (documentSurface) presentDocumentSurface(screen, documentSurface)
  r.surface.flush()
}
