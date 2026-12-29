import type { VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { refittedWidthPoints, sampledWidthPoints } from '@open-pencil/scene-graph/stroke-widths'
import { minOf } from '@open-pencil/std/arrays'

import { pointOnSegment, remapWidthPoints } from './width-points'

/** How far two segments' ends may lie apart and still be one place, in pixels. */
const SAME_PLACE = 0.01

/** A path and the width points on it. */
export interface WidenedPath {
  network: VectorNetwork
  points: VariableWidthPoint[]
}

/** Whether a network is one closed path and nothing else, its segments in order around it. */
function isOneLoop({ vertices, segments, regions }: VectorNetwork): boolean {
  if (segments.length < 2 || vertices.length !== segments.length) return false
  if (regions.length !== 1 || regions[0].loops.length !== 1) return false
  if (regions[0].loops[0].some((segment, index) => segment !== index)) return false
  return segments.every(({ end }, index) => end === segments[(index + 1) % segments.length].start)
}

/** Twice the area a closed path goes around, negative when it goes the other way round. */
function turning(network: VectorNetwork): number {
  const places = network.segments.flatMap((_, segment) =>
    [0, 0.25, 0.5, 0.75].map((position) => pointOnSegment(network, segment, position))
  )
  return places.reduce((sum, { x, y }, index) => {
    const next = places[(index + 1) % places.length]
    return sum + x * next.y - next.x * y
  }, 0)
}

/** One closed path going the way `like` does, from the point nearest to where that starts. */
function startedLike(network: VectorNetwork, like: VectorNetwork): VectorNetwork {
  const turned = turning(network) * turning(like) < 0
  const segments = turned
    ? network.segments.toReversed().map(({ start, end, tangentStart, tangentEnd, ...rest }) => ({
        ...rest,
        start: end,
        end: start,
        tangentStart: tangentEnd,
        tangentEnd: tangentStart
      }))
    : network.segments
  const from: Vector = like.vertices[like.segments[0].start]
  const distances = segments.map(({ start }) => {
    const { x, y } = network.vertices[start]
    return Math.hypot(x - from.x, y - from.y)
  })
  const first = distances.indexOf(minOf(distances))
  return { ...network, segments: [...segments.slice(first), ...segments.slice(0, first)] }
}

/**
 * `next`, which was made from `previous` with its outline moved, and the widths along it. One
 * closed path that stays one keeps each point as far along as it was, so a width profile stays
 * that profile; any other takes the width of the nearest place on the old path.
 */
export function redrawnWithWidths(
  previous: VectorNetwork | null,
  next: VectorNetwork,
  points: readonly VariableWidthPoint[]
): WidenedPath {
  if (!previous || points.length === 0) return { network: next, points: [] }
  if (!isOneLoop(previous) || !isOneLoop(next)) {
    return { network: next, points: sampledWidthPoints(previous, next, points) }
  }
  const network = startedLike(next, previous)
  return { network, points: refittedWidthPoints(previous, network, points) }
}

/**
 * The width points of a path that was written another way as `next`, running where it ran: on the
 * segments that became of theirs, or measured anew where the segments no longer match.
 */
export function rewrittenWidthPoints(
  previous: VectorNetwork,
  next: VectorNetwork,
  points: readonly VariableWidthPoint[]
): VariableWidthPoint[] {
  const inOrder =
    previous.segments.length === next.segments.length &&
    previous.segments.every((_, segment) =>
      [0, 0.5, 1].every((position) => {
        const before = pointOnSegment(previous, segment, position)
        const after = pointOnSegment(next, segment, position)
        return Math.hypot(before.x - after.x, before.y - after.y) <= SAME_PLACE
      })
    )
  if (inOrder) return points.filter(({ segmentId }) => segmentId in next.segments)
  const mapped = remapWidthPoints(previous, next, points)
  const whole = previous.segments.length === next.segments.length && mapped.length === points.length
  return whole ? mapped : sampledWidthPoints(previous, next, points)
}
