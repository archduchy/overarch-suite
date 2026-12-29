import type { VectorNetwork } from '@open-pencil/scene-graph'
import { cubicPoint } from '@open-pencil/scene-graph/geometry'
import { containsByWinding } from '@open-pencil/scene-graph/outline'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { isLineSegment, segmentToAbsolute } from '#core/vector/curve-math'
import { interiorPoint, signedArea } from '#core/vector/regions/polygon'

/** An area segments enclose with no segment of the same outline running through it. */
export interface Face {
  /** Its outline, then the outline of everything standing apart inside it. */
  loops: number[][]
  /** The loops as points. */
  contours: Vector[][]
  /** A point inside it. */
  inside: Vector
  area: number
}

type Network = Pick<VectorNetwork, 'vertices' | 'segments'>

/** Points a curve is measured with; a straight segment needs its ends only. */
const CURVE_POINTS = 24

/** A segment followed one way: `2 * segment` from its start, one more from its end. */
type HalfEdge = number
const twin = (edge: HalfEdge): HalfEdge => edge ^ 1
const segmentOf = (edge: HalfEdge) => edge >> 1

function pointsAlong(network: VectorNetwork, segment: number): Vector[] {
  const own = network.segments[segment]
  if (isLineSegment(own)) return [network.vertices[own.start], network.vertices[own.end]]
  const { p0, cp1, cp2, p3 } = segmentToAbsolute(network, segment)
  return Array.from({ length: CURVE_POINTS + 1 }, (_, i) =>
    cubicPoint(p0, cp1, cp2, p3, i / CURVE_POINTS)
  )
}

/** The half edges leaving each vertex, in order of the angle they leave at. */
function edgesAround(network: Network, points: readonly Vector[][], live: ReadonlySet<number>) {
  const around = new Map<number, { edge: HalfEdge; angle: number; bend: number }[]>()
  const add = (vertex: number, edge: HalfEdge, along: readonly Vector[]) => {
    const from = along[0]
    const angleTo = (point: Vector) => Math.atan2(point.y - from.y, point.x - from.x)
    const angle = angleTo(along[1])
    // Curves leaving along one another part a little further on.
    const own = around.get(vertex) ?? []
    own.push({ edge, angle, bend: angleTo(along[Math.min(3, along.length - 1)]) })
    around.set(vertex, own)
  }
  for (const segment of live) {
    const { start, end } = network.segments[segment]
    add(start, segment * 2, points[segment])
    add(end, segment * 2 + 1, points[segment].toReversed())
  }
  for (const own of around.values()) {
    own.sort((a, b) => (Math.abs(a.angle - b.angle) > 1e-9 ? a.angle - b.angle : a.bend - b.bend))
  }
  return around
}

/** Every closed walk that keeps to one side of the segments, each half edge in exactly one. */
function walks(network: Network, points: readonly Vector[][], live: ReadonlySet<number>) {
  const next = new Map<HalfEdge, HalfEdge>()
  for (const own of edgesAround(network, points, live).values()) {
    for (const [index, { edge }] of own.entries()) {
      next.set(twin(edge), own[(index + own.length - 1) % own.length].edge)
    }
  }
  const found: HalfEdge[][] = []
  const seen = new Set<HalfEdge>()
  for (const first of next.keys()) {
    if (seen.has(first)) continue
    const walk: HalfEdge[] = []
    for (let edge = first; !seen.has(edge); edge = next.get(edge) ?? first) {
      seen.add(edge)
      walk.push(edge)
    }
    found.push(walk)
  }
  return found
}

/** The segments that border an area: loose ends and links between areas enclose nothing. */
function borderingSegments(network: Network, points: readonly Vector[][]): Set<number> {
  const live = new Set(
    network.segments.flatMap(({ start, end, tangentStart, tangentEnd }, index) => {
      const collapsed =
        start === end && tangentStart.x * tangentEnd.y === tangentStart.y * tangentEnd.x
      return collapsed ? [] : [index]
    })
  )
  for (const walk of walks(network, points, live)) {
    const own = new Set(walk)
    for (const edge of walk) if (own.has(twin(edge))) live.delete(segmentOf(edge))
  }
  return live
}

/** Every area a network without crossings encloses. */
export function tracePlanarFaces(network: Network): Face[] {
  const { vertices, segments } = network
  const points = segments.map((_, index) => pointsAlong({ vertices, segments, regions: [] }, index))
  const outlines = walks(network, points, borderingSegments(network, points)).map((walk) => {
    const contour = walk.flatMap((edge) => {
      const along = points[segmentOf(edge)]
      return (edge & 1 ? along.toReversed() : along).slice(0, -1)
    })
    return { loop: walk.map(segmentOf), contour, area: signedArea(contour) }
  })
  // Walked this way round, an area's own outline runs one way and the outside of a group of areas
  // the other.
  const areas = outlines
    .filter(({ area }) => area > 0)
    .map(({ loop, contour, area }) => ({ loops: [loop], contours: [contour], area }))
    .sort((a, b) => a.area - b.area)
  const groups = outlines.filter(({ area }) => area < 0)
  const placed = groups.flatMap((group) => {
    const inside = interiorPoint([group.contour])
    // An area along the group's outside is part of it. Sizes alone don't tell: an area that is a
    // group by itself has the same one, but for rounding.
    const own = new Set(group.loop)
    const around =
      inside &&
      areas.find(
        ({ loops, area, contours }) =>
          area > -group.area &&
          !loops[0].some((segment) => own.has(segment)) &&
          containsByWinding([contours[0]], 'NONZERO', inside)
      )
    return around ? [{ group, around }] : []
  })
  for (const { group, around } of placed) {
    around.loops.push(group.loop)
    around.contours.push(group.contour)
  }
  return areas.flatMap((face) => {
    const inside = interiorPoint(face.contours)
    return inside ? [{ ...face, inside }] : []
  })
}

/** The face a point is in. */
export function faceAt(faces: readonly Face[], point: Vector): Face | null {
  return faces.find(({ contours }) => containsByWinding(contours, 'EVENODD', point)) ?? null
}
