import type { Canvas } from '@open-pencil/canvaskit'
import type { SceneGraph, VariableWidthPoint } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { RenderOverlays, SkiaRenderer } from '#core/canvas/renderer/skia'
import { PEN_HANDLE_RADIUS, PEN_VERTEX_RADIUS } from '#core/constants'
import { worldXToScreen, worldYToScreen } from '#core/geometry/viewport'
import { varyingWeight, widthHandles } from '#core/vector/width-handles'

/**
 * What the Variable width tool shows on the open path: each width point, with a line across the
 * stroke to a handle at each side, and the point a press would add.
 */
export function drawWidthHandles(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  editState: NonNullable<RenderOverlays['nodeEditState']>
): void {
  if (editState.toolOverlay?.kind !== 'widths') return
  const node = graph.getNode(editState.nodeId)
  if (!node) return
  const network = editState
  const weight = varyingWeight(node, network, getWorldMatrix(node, graph))
  if (weight === null) return

  const { handleLineSelectedPaint, vertexStroke1px, vertexSelectedFill } = r.nodeEditPaints
  const onScreen = ({ x, y }: Vector) => ({ x: worldXToScreen(r, x), y: worldYToScreen(r, y) })
  const draw = (point: VariableWidthPoint, selected: boolean) => {
    const handles = widthHandles(network, point, weight, r.zoom)
    if (!handles) return
    const [at, ascent, descent] = [handles.at, handles.ascent, handles.descent].map(onScreen)
    const fill = selected ? vertexSelectedFill : r.penVertexFill
    canvas.drawLine(ascent.x, ascent.y, descent.x, descent.y, handleLineSelectedPaint)
    for (const [{ x, y }, radius] of [
      [ascent, PEN_VERTEX_RADIUS],
      [descent, PEN_VERTEX_RADIUS],
      [at, PEN_HANDLE_RADIUS]
    ] as const) {
      canvas.drawCircle(x, y, radius, fill)
      canvas.drawCircle(x, y, radius, vertexStroke1px)
    }
  }
  for (const [index, point] of (editState.widthPoints ?? []).entries()) {
    draw(point, editState.selectedWidthPoints?.has(index) ?? false)
  }
  if (editState.toolOverlay.added) draw(editState.toolOverlay.added, false)
}
