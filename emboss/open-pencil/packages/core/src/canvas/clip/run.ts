import type { Canvas, SaveLayerFlag, Surface } from '@open-pencil/canvaskit'
import type { Effect, SceneNode } from '@open-pencil/scene-graph'

import { needsIsolatedBlendLayer, saveBlendedLayer } from '#core/canvas/blend/modes'
import { applyLayerMotion } from '#core/canvas/layer-motion'
import { documentImageInfo } from '#core/canvas/renderer/colors'
import { resetEffectLayerPaint } from '#core/canvas/renderer/paints'
import type { RenderOverlays, SkiaRenderer } from '#core/canvas/renderer/skia'
import { makeOffscreenSurface } from '#core/canvas/renderer/tiles/surface-pool'

/** Keeps every color and takes all transparency out of it, as if the layer covered everything. */
// prettier-ignore
const OPAQUE = [
  1, 0, 0, 0, 0,
  0, 1, 0, 0, 0,
  0, 0, 1, 0, 0,
  0, 0, 0, 0, 1
]

const fineLayers = new WeakMap<Surface, boolean>()

/**
 * Half-float layers, since the base's color is divided by its alpha and multiplied again, which 8
 * bits would show. Undefined, for 8 bits, on a graphics card that can't draw into them.
 */
function layerFlags(r: SkiaRenderer): SaveLayerFlag | undefined {
  let fine = fineLayers.get(r.surface)
  if (fine === undefined) {
    const info = documentImageInfo(r.ck, r.documentColorSpace, 1, 1, r.ck.ColorType.RGBA_F16)
    const probe = makeOffscreenSurface(r, info)
    fine = probe !== null
    probe?.dispose()
    fineLayers.set(r.surface, fine)
  }
  return fine ? r.ck.SaveLayerF16ColorType : undefined
}

/** A base as a clip run draws it, in two pieces. */
export interface ClipBase {
  /** What lies behind the base and nothing is clipped to, such as its shadow; null for nothing. */
  behind: SceneNode | null
  /** The base without that. */
  body: SceneNode
}

const isBehind = (effect: Effect) =>
  effect.type === 'DROP_SHADOW' || effect.type === 'BACKGROUND_BLUR'

export function clipBase(node: SceneNode): ClipBase {
  // Glass bends what lies behind the layer and lights the layer itself, so both pieces have it.
  const behind = node.effects.filter(
    (effect) => effect.visible && (isBehind(effect) || effect.type === 'GLASS')
  )
  if (behind.length === 0) return { behind: null, body: node }
  return {
    behind: { ...node, effects: behind },
    body: { ...node, effects: node.effects.filter((effect) => !isBehind(effect)) }
  }
}

export interface ClipRunDrawing {
  base: SceneNode
  /** The base's opacity at this moment, which counts for the whole run as its blend mode does. */
  opacity: number
  /** What the base covers, or null where that isn't known. */
  bounds: Float32Array | null
  /**
   * Draws the base as `part` of it has it, or only what lies behind it, without its opacity and
   * blend mode, on a canvas already moved to the base and as its motion has it.
   */
  drawLayer: (part: SceneNode, onlyBehind?: boolean) => void
  /** Draws the clipped layers in the base's parent, each with its own opacity and blend mode. */
  drawClipped: () => void
}

/**
 * Draws a base and what is clipped to it as one picture: the clipped layers blend with the base as
 * if it were opaque, the result keeps the base's own transparency, and goes onto the canvas with
 * the base's blend mode and opacity. The canvas is that of the base's parent.
 */
export function drawClipRun(
  r: SkiaRenderer,
  canvas: Canvas,
  run: ClipRunDrawing,
  overlays: RenderOverlays
): void {
  const { base } = run
  // Measured where the base rests; a presentation or a playing timeline may move it.
  const bounds = overlays.motion?.size || overlays.layerMotion?.size ? null : run.bounds
  const { behind, body } = clipBase(base)
  const drawBase = (part: SceneNode, onlyBehind = false) => {
    const saves = canvas.save()
    applyLayerMotion(canvas, base, overlays)
    run.drawLayer(part, onlyBehind)
    canvas.restoreToCount(saves)
  }
  const depth = r.backdropFreeLayers.length
  const saves = canvas.getSaveCount()
  const opaque = r.ck.ColorFilter.MakeMatrix(OPAQUE)
  const paint = r.effectLayerPaint
  const flags = layerFlags(r)
  const blended = run.opacity < 1 || needsIsolatedBlendLayer(base.blendMode)
  canvas.translate(base.x, base.y)
  try {
    if (blended) {
      r.backdropFreeLayers.push(false)
      r.opacityPaint.setAlphaf(run.opacity)
      saveBlendedLayer(r, canvas, r.opacityPaint, base.blendMode, bounds, flags)
      resetOpacityPaint(r)
    }
    if (behind) drawBase(behind, true)
    if (!blended || behind) canvas.saveLayer(undefined, bounds, null, flags)
    r.backdropFreeLayers.push(false)
    drawBase(body)

    // What this layer holds replaces the base, where the base is and as strongly as it is there.
    resetEffectLayerPaint(r)
    paint.setBlendMode(r.ck.BlendMode.SrcIn)
    canvas.saveLayer(paint, bounds, null, flags)
    resetEffectLayerPaint(r)
    paint.setColorFilter(opaque)
    canvas.saveLayer(paint, bounds, null, flags)
    resetEffectLayerPaint(r)
    drawBase(body)
    canvas.restore()
    canvas.translate(-base.x, -base.y)
    run.drawClipped()
  } finally {
    canvas.restoreToCount(saves)
    r.backdropFreeLayers.length = depth
    resetOpacityPaint(r)
    resetEffectLayerPaint(r)
    opaque.delete()
  }
}

function resetOpacityPaint(r: SkiaRenderer): void {
  r.opacityPaint.setAlphaf(1)
  r.opacityPaint.setBlendMode(r.ck.BlendMode.SrcOver)
}
