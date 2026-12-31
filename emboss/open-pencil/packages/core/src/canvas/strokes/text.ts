import type { Canvas, Path } from '@open-pencil/canvaskit'
import type { SceneNode, Stroke } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { savedGlyphsAtDrawnBaselines } from '#core/canvas/text/derived'
import { drawsSaved } from '#core/canvas/text/draw/text'
import { missingTextOutline, textNodeToOutlinePath } from '#core/canvas/text/outlines/glyphs'
import { GLYPH_INPUT_KEYS } from '#core/canvas/text/outlines/kept'

import { configureStrokePaint, normalizeDashPattern, withStrokeDash } from './draw'

/** What each kept outline was built from: an animated copy of a text shares its id. */
const builtFrom = new WeakMap<Path, readonly unknown[]>()

function buildGlyphOutline(r: SkiaRenderer, node: SceneNode, saved: boolean): Path | null {
  if (saved || node.textPathData) return savedGlyphsAtDrawnBaselines(r, node)
  return textNodeToOutlinePath(r, node)
}

/**
 * The outline of every letter a text draws, as one path in its box, borrowed from the renderer's
 * cache; null when nothing gives one, as for a font that is still loading or an emoji.
 */
export function textOutline(r: SkiaRenderer, node: SceneNode): Path | null {
  const saved = drawsSaved(r, node)
  const inputs = [r.fontGeneration, saved, ...GLYPH_INPUT_KEYS.map((key) => node[key])]
  const key = `${node.id}|glyph-outline`
  const kept = r.nodePaths.strokeOutline.get(key)?.at(0)
  const from = kept && builtFrom.get(kept)
  if (kept && from && inputs.every((input, index) => input === from[index])) {
    return kept.isEmpty() ? null : kept
  }
  // An empty path stands for none, so that a text without outlines is not laid out each frame.
  const path = buildGlyphOutline(r, node, saved) ?? new r.ck.PathBuilder().detachAndDelete()
  builtFrom.set(path, inputs)
  r.nodePaths.store(r.nodePaths.strokeOutline, key, [path])
  return path.isEmpty() ? null : path
}

/** Why the stroke of a text is not drawn, in words for whoever set it; null when it is. */
export function undrawnTextStroke(r: SkiaRenderer | null, node: SceneNode): string | null {
  if (!r) return missingTextOutline(null, node)
  if (textOutline(r, node)) return null
  if (r.nodeFontReadiness(node) === 'pending') return 'its font is still loading'
  return missingTextOutline(r, node)
}

/**
 * Strokes a text's letters on the side its alignment takes. A text without letter outlines gets no
 * stroke: its box is not what a text's stroke follows. Tools say so (`undrawnTextStroke`).
 */
export function drawTextStroke(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  stroke: Stroke,
  color: Color
): void {
  const outline = textOutline(r, node)
  if (!outline) return
  configureStrokePaint(r, node, stroke, color)
  withStrokeDash(r, normalizeDashPattern(stroke.dashPattern), 0, () => {
    if (stroke.align === 'CENTER') {
      canvas.drawPath(outline, r.strokePaint)
      return
    }
    // The side is cut from a stroke of twice the weight, as other layers' strokes are.
    const { Intersect, Difference } = r.ck.ClipOp
    canvas.save()
    canvas.clipPath(outline, stroke.align === 'INSIDE' ? Intersect : Difference, true)
    r.strokePaint.setStrokeWidth(stroke.weight * 2)
    canvas.drawPath(outline, r.strokePaint)
    r.strokePaint.setStrokeWidth(stroke.weight)
    canvas.restore()
  })
}
