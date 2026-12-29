import { isArrowCap } from '../arrow-caps'
import { cloneVectorNetwork } from '../copy'
import type { SceneNode, VariableWidthPoint } from '../types'
import { refittedWidthPoints } from './profiles'
import { shapeNetwork } from './shape'

/** What decides how a layer's stroke ends, beside its width points. */
type StrokeEndsNode = Pick<SceneNode, 'strokeCap' | 'strokes' | 'vectorNetwork' | 'strokeGeometry'>

/**
 * What another number of corners does to a polygon's or star's width points, unless the write
 * brings its own: each stays as far along the outline, which has other sides now.
 */
export function pointCountChanges(
  node: SceneNode,
  changes: Partial<SceneNode>
): Partial<SceneNode> {
  const { pointCount } = changes
  if (pointCount === undefined || pointCount === node.pointCount) return {}
  if (node.variableWidthPoints.length === 0 || 'variableWidthPoints' in changes) return {}
  const [before, after] = [shapeNetwork(node), shapeNetwork({ ...node, pointCount })]
  if (!before || !after) return {}
  return { variableWidthPoints: refittedWidthPoints(before, after, node.variableWidthPoints) }
}

/**
 * What gives a layer's stroke these width points: a stroke outline saved in a file no longer fits,
 * and a stroke that changes width has no arrow heads, which Figma takes away too.
 */
export function widthPointChanges(
  node: StrokeEndsNode,
  points: readonly VariableWidthPoint[]
): Partial<SceneNode> {
  const changes: Partial<SceneNode> = { variableWidthPoints: [...points] }
  if (node.strokeGeometry.length > 0) changes.strokeGeometry = []
  if (points.length === 0) return changes
  if (isArrowCap(node.strokeCap)) changes.strokeCap = 'NONE'
  if (node.strokes.some(({ cap }) => isArrowCap(cap))) {
    changes.strokes = node.strokes.map((stroke) =>
      isArrowCap(stroke.cap) ? { ...stroke, cap: 'NONE' } : stroke
    )
  }
  if (node.vectorNetwork?.vertices.some(({ strokeCap }) => isArrowCap(strokeCap))) {
    const network = cloneVectorNetwork(node.vectorNetwork)
    for (const vertex of network.vertices) {
      if (isArrowCap(vertex.strokeCap)) delete vertex.strokeCap
    }
    changes.vectorNetwork = network
  }
  return changes
}
