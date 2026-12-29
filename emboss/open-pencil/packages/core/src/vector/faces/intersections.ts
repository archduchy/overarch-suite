import type { VectorNetwork } from '@open-pencil/scene-graph'
import { cubicPoint } from '@open-pencil/scene-graph/geometry'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import {
  isLineSegment,
  segmentToAbsolute,
  splitCubicAt,
  type CubicPoints
} from '#core/vector/curve-math'

/** Where two segments meet: a point along each. */
export interface Meeting {
  a: { segment: number; t: number }
  b: { segment: number; t: number }
  point: Vector
}

interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface Curve {
  segment: number
  points: CubicPoints
  straight: boolean
  box: Box
}

interface Span {
  points: CubicPoints
  from: number
  to: number
}

/** Box comparisons one pair of curves may take; curves lying on each other would never finish. */
const PAIR_BUDGET = 4000
/** Two cubics meet at most nine times; more hits are one curve lying along the other. */
const MOST_MEETINGS = 9
const REFINEMENTS = 6

function boxOf({ p0, cp1, cp2, p3 }: CubicPoints): Box {
  return {
    minX: Math.min(p0.x, cp1.x, cp2.x, p3.x),
    minY: Math.min(p0.y, cp1.y, cp2.y, p3.y),
    maxX: Math.max(p0.x, cp1.x, cp2.x, p3.x),
    maxY: Math.max(p0.y, cp1.y, cp2.y, p3.y)
  }
}

function overlap(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY
}

function at({ p0, cp1, cp2, p3 }: CubicPoints, t: number): Vector {
  return cubicPoint(p0, cp1, cp2, p3, t)
}

function slope({ p0, cp1, cp2, p3 }: CubicPoints, t: number): Vector {
  const u = 1 - t
  const rate = (axis: 'x' | 'y') =>
    3 *
    (u * u * (cp1[axis] - p0[axis]) +
      2 * u * t * (cp2[axis] - cp1[axis]) +
      t * t * (p3[axis] - cp2[axis]))
  return { x: rate('x'), y: rate('y') }
}

/** Where two straight lines cross, as a share of each, or null for parallel ones. */
function lineCrossing(a0: Vector, a1: Vector, b0: Vector, b1: Vector): [number, number] | null {
  const ax = a1.x - a0.x
  const ay = a1.y - a0.y
  const bx = b1.x - b0.x
  const by = b1.y - b0.y
  const cross = ax * by - ay * bx
  if (Math.abs(cross) <= 1e-12 * Math.hypot(ax, ay) * Math.hypot(bx, by)) return null
  const dx = b0.x - a0.x
  const dy = b0.y - a0.y
  return [(dx * by - dy * bx) / cross, (dx * ay - dy * ax) / cross]
}

function along(from: Vector, to: Vector, t: number): Vector {
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
}

/** A straight segment as a cubic whose parameter runs evenly along it, so `t` is a share of it. */
function evenLine({ p0, p3 }: CubicPoints): CubicPoints {
  return { p0, cp1: along(p0, p3, 1 / 3), cp2: along(p0, p3, 2 / 3), p3 }
}

function isFlat({ p0, cp1, cp2, p3 }: CubicPoints, tolerance: number): boolean {
  return (
    Math.max(
      Math.abs(cp1.x - (2 * p0.x + p3.x) / 3),
      Math.abs(cp1.y - (2 * p0.y + p3.y) / 3),
      Math.abs(cp2.x - (p0.x + 2 * p3.x) / 3),
      Math.abs(cp2.y - (p0.y + 2 * p3.y) / 3)
    ) <= tolerance
  )
}

function halve({ points, from, to }: Span): [Span, Span] {
  const middle = (from + to) / 2
  const { left, right } = splitCubicAt(points.p0, points.cp1, points.cp2, points.p3, 0.5)
  return [
    { points: left, from, to: middle },
    { points: right, from: middle, to }
  ]
}

/** Moves a near-meeting of two curves onto it by Newton's method. */
function refine(a: CubicPoints, b: CubicPoints, ta: number, tb: number): [number, number] {
  let s = ta
  let t = tb
  for (let i = 0; i < REFINEMENTS; i++) {
    const p = at(a, s)
    const q = at(b, t)
    const da = slope(a, s)
    const db = slope(b, t)
    const cross = da.x * db.y - da.y * db.x
    if (Math.abs(cross) < 1e-12) break
    const dx = q.x - p.x
    const dy = q.y - p.y
    s = Math.min(1, Math.max(0, s + (dx * db.y - dy * db.x) / cross))
    t = Math.min(1, Math.max(0, t + (dx * da.y - dy * da.x) / cross))
  }
  return [s, t]
}

function curveMeetings(a: Curve, b: Curve, tolerance: number, merge: number): [number, number][] {
  const found: [number, number][] = []
  const pairs: [Span, Span][] = [
    [
      { points: a.points, from: 0, to: 1 },
      { points: b.points, from: 0, to: 1 }
    ]
  ]
  let budget = PAIR_BUDGET
  for (let pair = pairs.pop(); pair; pair = pairs.pop()) {
    if (budget-- <= 0) return []
    const [first, second] = pair
    if (!overlap(boxOf(first.points), boxOf(second.points))) continue
    const firstFlat = isFlat(first.points, tolerance)
    const secondFlat = isFlat(second.points, tolerance)
    if (firstFlat && secondFlat) {
      const crossing = lineCrossing(
        first.points.p0,
        first.points.p3,
        second.points.p0,
        second.points.p3
      )
      // A little beyond the ends, so a meeting between two pieces is not missed by both.
      const slack = 0.01
      if (!crossing || crossing.some((share) => share < -slack || share > 1 + slack)) continue
      const [s, t] = refine(
        a.points,
        b.points,
        first.from + (first.to - first.from) * crossing[0],
        second.from + (second.to - second.from) * crossing[1]
      )
      const p = at(a.points, s)
      const q = at(b.points, t)
      if (Math.hypot(p.x - q.x, p.y - q.y) > merge) continue
      const known = found.some(([other]) => {
        const point = at(a.points, other)
        return Math.hypot(point.x - p.x, point.y - p.y) <= merge
      })
      if (!known) found.push([s, t])
      if (found.length > MOST_MEETINGS) return []
      continue
    }
    const firsts = firstFlat ? [first] : halve(first)
    const seconds = secondFlat ? [second] : halve(second)
    for (const x of firsts) for (const y of seconds) pairs.push([x, y])
  }
  return found
}

function meetingsOf(a: Curve, b: Curve, tolerance: number, merge: number): [number, number][] {
  if (!a.straight || !b.straight) return curveMeetings(a, b, tolerance, merge)
  const crossing = lineCrossing(a.points.p0, a.points.p3, b.points.p0, b.points.p3)
  if (!crossing) return []
  const [s, t] = crossing
  const lengthOf = ({ p0, p3 }: CubicPoints) => Math.hypot(p3.x - p0.x, p3.y - p0.y)
  const slackA = merge / lengthOf(a.points)
  const slackB = merge / lengthOf(b.points)
  if (s < -slackA || s > 1 + slackA || t < -slackB || t > 1 + slackB) return []
  return [[Math.min(1, Math.max(0, s)), Math.min(1, Math.max(0, t))]]
}

/**
 * Every place two segments of a network meet, apart from the points they share. `size` is the
 * path's; meetings closer together than `merge` count as one.
 */
export function networkMeetings(network: VectorNetwork, size: number, merge: number): Meeting[] {
  const curves = network.segments
    .map((segment, index): Curve => {
      const straight = isLineSegment(segment)
      const own = segmentToAbsolute(network, index)
      const points = straight ? evenLine(own) : own
      return { segment: index, points, straight, box: boxOf(points) }
    })
    .filter(({ box }) => box.maxX > box.minX || box.maxY > box.minY)
    .sort((a, b) => a.box.minX - b.box.minX)
  const shared = (a: Curve, b: Curve) => {
    const first = network.segments[a.segment]
    const second = network.segments[b.segment]
    return [first.start, first.end]
      .filter((vertex) => vertex === second.start || vertex === second.end)
      .map((vertex) => network.vertices[vertex])
  }
  const meetings: Meeting[] = []
  for (const [index, a] of curves.entries()) {
    for (let next = index + 1; next < curves.length; next++) {
      const b = curves[next]
      if (b.box.minX > a.box.maxX) break
      if (!overlap(a.box, b.box)) continue
      const common = shared(a, b)
      if (common.length > 0 && a.straight && b.straight) continue
      for (const [s, t] of meetingsOf(a, b, size * 1e-3, merge)) {
        const { p0, p3 } = a.points
        const point = a.straight ? along(p0, p3, s) : at(a.points, s)
        if (common.some(({ x, y }) => Math.hypot(x - point.x, y - point.y) <= merge)) continue
        meetings.push({
          a: { segment: a.segment, t: s },
          b: { segment: b.segment, t },
          point
        })
      }
    }
  }
  return meetings
}
