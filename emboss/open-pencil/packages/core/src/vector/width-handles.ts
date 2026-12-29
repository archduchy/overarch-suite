import { maxBy } from 'es-toolkit'

import type { SceneNode, VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import type { Mat3 } from '@open-pencil/scene-graph/matrix'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { canVaryWidth } from '@open-pencil/scene-graph/stroke-widths'

import { directionOnSegment, pointOnSegment } from './width-points'

/** How far from the path, in screen pixels, the handles of a thin stroke stay to be told apart. */
const NEAREST_HANDLE = 12

/** A width point's handles where they show: one on the path, and one at each side of the stroke. */
export interface WidthHandles {
  at: Vector
  /** The unit vector from the path toward its ascent. */
  outward: Vector
  ascent: Vector
  descent: Vector
}

/**
 * How wide the stroke whose width points set is on the page at its full width, negative on a layer
 * that mirrors its path. Null for a layer whose stroke cannot change width: one without a plain
 * stroke, or a path that branches.
 */
export function varyingWeight(
  node: Pick<SceneNode, 'strokes'>,
  network: VectorNetwork,
  [a, b, , c, d]: Mat3
): number | null {
  const plain = node.strokes.filter(
    ({ visible, weight, dashPattern }) => visible && weight > 0 && !dashPattern?.length
  )
  const stroke = maxBy(plain, ({ weight }) => weight)
  if (!stroke || !canVaryWidth(network)) return null
  const area = a * d - b * c
  return stroke.weight * Math.sqrt(Math.abs(area)) * Math.sign(area)
}

/** The handles of a width point on `network`, whose full width is `weight`, at a zoom. */
export function widthHandles(
  network: VectorNetwork,
  { segmentId, position, ascent, descent }: VariableWidthPoint,
  weight: number,
  zoom: number
): WidthHandles | null {
  if (!(segmentId in network.segments)) return null
  const direction = directionOnSegment(network, segmentId, position)
  if (!direction) return null
  const at = pointOnSegment(network, segmentId, position)
  const mirrored = Math.sign(weight)
  const outward = { x: direction.y * mirrored, y: -direction.x * mirrored }
  const reach = (side: number) => Math.max(side * Math.abs(weight), NEAREST_HANDLE / zoom)
  const along = (distance: number) => ({
    x: at.x + outward.x * distance,
    y: at.y + outward.y * distance
  })
  return { at, outward, ascent: along(reach(ascent)), descent: along(-reach(descent)) }
}
