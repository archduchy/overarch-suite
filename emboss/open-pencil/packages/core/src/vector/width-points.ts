import { groupBy } from 'es-toolkit'

import type {
  SceneGraph,
  SceneNode,
  VariableWidthPoint,
  VectorNetwork
} from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { cubicPoint } from '@open-pencil/scene-graph/geometry'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { widthOnSegment } from '@open-pencil/scene-graph/stroke-widths'
import { transformVectorNetwork } from '@open-pencil/scene-graph/vector-network'

import { isLineSegment, nearestPointOnNetwork, segmentToAbsolute } from './curve-math'

/** How near two places have to be to be one: what splitting and mapping a path may be out by. */
const SAME_PLACE = 1e-6

/** How far a point may move to a changed segment, in lengths of the segment it was on. */
const REMAP_REACH = 0.1

/** How far apart the places either side of a point are taken, to tell which way its path runs. */
const DIRECTION_STEP = 0.01

/** A place on a network: a segment, and the segment's own curve parameter there. */
export interface NetworkPlace {
  segmentId: number
  position: number
}

/** Where `position` on a segment is: along a straight one, its part of the way. */
export function pointOnSegment(network: VectorNetwork, segmentId: number, position: number) {
  const { p0, cp1, cp2, p3 } = segmentToAbsolute(network, segmentId)
  if (!isLineSegment(network.segments[segmentId])) return cubicPoint(p0, cp1, cp2, p3, position)
  return { x: p0.x + (p3.x - p0.x) * position, y: p0.y + (p3.y - p0.y) * position }
}

/** The way a segment runs at `position`, as a unit vector; null where it has no length. */
export function directionOnSegment(
  network: VectorNetwork,
  segmentId: number,
  position: number
): Vector | null {
  const from = pointOnSegment(network, segmentId, Math.max(position - DIRECTION_STEP, 0))
  const to = pointOnSegment(network, segmentId, Math.min(position + DIRECTION_STEP, 1))
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  return length > 0 ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length } : null
}

const near = (a: Vector, b: Vector) =>
  Math.abs(a.x - b.x) <= SAME_PLACE && Math.abs(a.y - b.y) <= SAME_PLACE

function sameSegment(a: VectorNetwork, segment: number, b: VectorNetwork, other: number): boolean {
  const one = segmentToAbsolute(a, segment)
  const two = segmentToAbsolute(b, other)
  return (
    near(one.p0, two.p0) && near(one.cp1, two.cp1) && near(one.cp2, two.cp2) && near(one.p3, two.p3)
  )
}

function segmentReach(network: VectorNetwork, segment: number): number {
  const { p0, cp1, cp2, p3 } = segmentToAbsolute(network, segment)
  const length = [p0, cp1, cp2].reduce((sum, point, index) => {
    const next = [cp1, cp2, p3][index]
    return sum + Math.hypot(next.x - point.x, next.y - point.y)
  }, 0)
  return length * REMAP_REACH + SAME_PLACE
}

/** Whether both networks join the same points by the same segments, wherever those points are. */
function sameTopology(a: VectorNetwork, b: VectorNetwork): boolean {
  return (
    a.vertices.length === b.vertices.length &&
    a.segments.length === b.segments.length &&
    a.segments.every(
      ({ start, end }, index) => b.segments[index].start === start && b.segments[index].end === end
    )
  )
}

/** The segments of `next` that segments of `previous` became unchanged, by their index there. */
function keptSegments(previous: VectorNetwork, next: VectorNetwork): Map<number, number> {
  const startsAt = ({ vertices, segments }: VectorNetwork, segment: number) => {
    const { x, y } = vertices[segments[segment].start]
    return `${x},${y}`
  }
  const candidates = groupBy([...next.segments.keys()], (segment) => startsAt(next, segment))
  const kept = new Map<number, number>()
  const taken = new Set<number>()
  for (const segment of previous.segments.keys()) {
    const start = startsAt(previous, segment)
    const same = (start in candidates ? candidates[start] : []).find(
      (index) => !taken.has(index) && sameSegment(previous, segment, next, index)
    )
    if (same === undefined) continue
    kept.set(segment, same)
    taken.add(same)
  }
  return kept
}

/** The place on some of a network's segments nearest to `at`, within `reach`. */
export function nearestPlace(
  network: VectorNetwork,
  segments: readonly number[],
  at: Vector,
  reach: number
): NetworkPlace | null {
  const some = { ...network, segments: segments.map((index) => network.segments[index]) }
  const hit = nearestPointOnNetwork(at.x, at.y, some, reach)
  return hit && { segmentId: segments[hit.segmentIndex], position: hit.t }
}

/** `sides` measured on a segment of `from`, as a segment of `to` running there has them. */
function sidesAlong(
  from: VectorNetwork,
  place: NetworkPlace,
  to: VectorNetwork,
  target: NetworkPlace,
  { ascent, descent }: Pick<VariableWidthPoint, 'ascent' | 'descent'>
): VariableWidthPoint {
  const before = directionOnSegment(from, place.segmentId, place.position)
  const after = directionOnSegment(to, target.segmentId, target.position)
  const turned = before && after ? before.x * after.x + before.y * after.y < 0 : false
  return turned ? { ...target, ascent: descent, descent: ascent } : { ...target, ascent, descent }
}

/** The places where a network's paths end: the ends of segments that no other segment meets. */
function openEnds({ segments }: VectorNetwork): (NetworkPlace & { vertex: number })[] {
  const meetings = new Map<number, number>()
  for (const { start, end } of segments) {
    for (const vertex of [start, end]) meetings.set(vertex, (meetings.get(vertex) ?? 0) + 1)
  }
  return segments.flatMap(({ start, end }, segmentId) =>
    [
      { segmentId, position: 0, vertex: start },
      { segmentId, position: 1, vertex: end }
    ].filter(({ vertex }) => meetings.get(vertex) === 1)
  )
}

/** Points for the ends a cut left in a path, as wide as the stroke was there. */
function widthsAtNewEnds(
  previous: VectorNetwork,
  next: VectorNetwork,
  points: readonly VariableWidthPoint[],
  placed: readonly VariableWidthPoint[],
  kept: ReadonlyMap<number, number>
): VariableWidthPoint[] {
  const oldEnds = openEnds(previous).map(({ vertex }) => previous.vertices[vertex])
  const cameFrom = new Map([...kept].map(([before, after]) => [after, before]))
  const all = [...previous.segments.keys()]
  return openEnds(next).flatMap(({ segmentId, position, vertex }) => {
    const at = next.vertices[vertex]
    if (oldEnds.some((end) => near(end, at))) return []
    const hasPoint = placed.some(
      (point) =>
        point.segmentId === segmentId &&
        near(pointOnSegment(next, point.segmentId, point.position), at)
    )
    if (hasPoint) return []
    // The middle of the segment says which one it was: at its end, several may meet.
    const segment =
      cameFrom.get(segmentId) ??
      nearestPlace(
        previous,
        all,
        pointOnSegment(next, segmentId, 0.5),
        segmentReach(next, segmentId)
      )?.segmentId
    if (segment === undefined) return []
    const source = nearestPlace(previous, [segment], at, segmentReach(next, segmentId))
    const sides = source && widthOnSegment(previous, points, source.segmentId, source.position)
    return sides ? [sidesAlong(previous, source, next, { segmentId, position }, sides)] : []
  })
}

/**
 * The width points of a path that changed from `previous` to `next`, on the segments that run where
 * theirs did: those on a segment that was split, joined, or cut lie on what became of it, a path
 * that was cut keeps its width at the cut, and those on a segment that is gone go with it.
 */
export function remapWidthPoints(
  previous: VectorNetwork,
  next: VectorNetwork,
  points: readonly VariableWidthPoint[]
): VariableWidthPoint[] {
  const known = points.filter(({ segmentId }) => segmentId in previous.segments)
  // A path whose points moved keeps its segments, and each width point its place on them.
  if (known.length === 0 || sameTopology(previous, next)) return known
  const kept = keptSegments(previous, next)
  const taken = new Set(kept.values())
  const changed = [...next.segments.keys()].filter((index) => !taken.has(index))
  const placed = known.flatMap((point) => {
    const same = kept.get(point.segmentId)
    if (same !== undefined) return [{ ...point, segmentId: same }]
    const reach = segmentReach(previous, point.segmentId)
    const at = (position: number) => pointOnSegment(previous, point.segmentId, position)
    // Where two segments meet, a step along its own says which of them the point lies on.
    const inward = Math.min(Math.max(point.position, DIRECTION_STEP), 1 - DIRECTION_STEP)
    const beside = nearestPlace(next, changed, at(inward), reach)
    const target = beside && nearestPlace(next, [beside.segmentId], at(point.position), reach)
    return target ? [sidesAlong(previous, point, next, target, point)] : []
  })
  return [...placed, ...widthsAtNewEnds(previous, next, known, placed, kept)]
}

/** The points of a path mirrored: what was on its left is on its right. */
export function mirroredWidthPoints(points: readonly VariableWidthPoint[]): VariableWidthPoint[] {
  return points.map((point) => ({ ...point, ascent: point.descent, descent: point.ascent }))
}

/** What a layer's width points become as its path turns into `network`, in the layer's own axes. */
export function widthPointsOnPath(
  { vectorNetwork, variableWidthPoints: points }: SceneNode,
  network: VectorNetwork
): Partial<Pick<SceneNode, 'variableWidthPoints'>> {
  if (points.length === 0) return {}
  return {
    variableWidthPoints: vectorNetwork ? remapWidthPoints(vectorNetwork, network, points) : []
  }
}

/** The same for a path drawn on the page. */
export function widthPointsOnPagePath(
  graph: SceneGraph,
  node: SceneNode,
  pagePath: VectorNetwork
): Partial<Pick<SceneNode, 'variableWidthPoints'>> {
  const { vectorNetwork } = node
  if (!vectorNetwork || node.variableWidthPoints.length === 0) return {}
  const before = transformVectorNetwork(getWorldMatrix(node, graph), vectorNetwork)
  return { variableWidthPoints: remapWidthPoints(before, pagePath, node.variableWidthPoints) }
}
