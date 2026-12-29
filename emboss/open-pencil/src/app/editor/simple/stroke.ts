import type { SceneNode } from '@open-pencil/scene-graph'
import { DEFAULT_STROKE_MITER_LIMIT } from '@open-pencil/scene-graph/constants'

/** Whether a layer's stroke has ends, corners, dashes, or a width that varies, set by hand. */
export function strokeDetailed(node: SceneNode): boolean {
  return (
    node.strokeCap !== 'NONE' ||
    node.strokeJoin !== 'MITER' ||
    node.strokeMiterLimit !== DEFAULT_STROKE_MITER_LIMIT ||
    node.dashPattern.length > 0 ||
    node.variableWidthPoints.length > 0 ||
    node.strokes.some(
      (stroke) =>
        (stroke.cap ?? 'NONE') !== 'NONE' ||
        (stroke.join ?? 'MITER') !== 'MITER' ||
        !!stroke.dashPattern?.length
    ) ||
    !!node.vectorNetwork?.vertices.some((vertex) => vertex.strokeCap && vertex.strokeCap !== 'NONE')
  )
}
