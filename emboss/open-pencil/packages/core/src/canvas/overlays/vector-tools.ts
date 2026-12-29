import type { Canvas } from '@open-pencil/canvaskit'
import type { VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { PEN_VERTEX_RADIUS } from '#core/constants'
import { worldXToScreen, worldYToScreen } from '#core/geometry/viewport'

/** How strongly the lasso's own area is tinted, as a marquee's is. */
const LASSO_FILL_ALPHA = 0.08

/**
 * What a vector edit tool shows under the pointer, in canvas coordinates: the point the Cut tool
 * cuts at, or the line its drag cuts along; the enclosed area the Paint bucket fills or empties;
 * the outline a lasso has drawn so far; the handles of the Variable width tool, with the point a
 * press would add.
 */
export type VectorToolOverlay =
  | { kind: 'cut-point'; point: Vector }
  | { kind: 'cut-line'; from: Vector; to: Vector }
  | { kind: 'area'; outline: VectorNetwork }
  | { kind: 'lasso'; points: readonly Vector[] }
  | { kind: 'widths'; added: VariableWidthPoint | null }

export function drawVectorToolOverlay(
  r: SkiaRenderer,
  canvas: Canvas,
  overlay: VectorToolOverlay | null | undefined
): void {
  if (!overlay) return
  const { segmentSelectedPaint, vertexStroke1px } = r.nodeEditPaints
  const at = ({ x, y }: Vector) => ({ x: worldXToScreen(r, x), y: worldYToScreen(r, y) })
  if (overlay.kind === 'cut-point') {
    const { x, y } = at(overlay.point)
    canvas.drawCircle(x, y, PEN_VERTEX_RADIUS, r.penVertexFill)
    canvas.drawCircle(x, y, PEN_VERTEX_RADIUS, vertexStroke1px)
  } else if (overlay.kind === 'cut-line') {
    const from = at(overlay.from)
    const to = at(overlay.to)
    canvas.drawLine(from.x, from.y, to.x, to.y, segmentSelectedPaint)
  } else if (overlay.kind === 'lasso' && overlay.points.length > 1) {
    const builder = new r.ck.PathBuilder()
    for (const [index, point] of overlay.points.entries()) {
      const { x, y } = at(point)
      if (index === 0) builder.moveTo(x, y)
      else builder.lineTo(x, y)
    }
    builder.close()
    const path = builder.detachAndDelete()
    r.auxFill.setColor(r.selColor(LASSO_FILL_ALPHA))
    canvas.drawPath(path, r.auxFill)
    canvas.drawPath(path, vertexStroke1px)
    path.delete()
  }
}
