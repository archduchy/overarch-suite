import type { PathSink } from '../paths/sink'
import type { Vector } from '../primitives'
import type { StrokeCap, StrokeJoin } from '../types'
import { lineCubic, type Cubic } from './cubic'

/** A stretch of an outline: a curve, or a straight line. */
export interface OutlinePart extends Cubic {
  straight: boolean
}

/** Handle length, as a part of the radius, that makes a cubic a quarter circle. */
const QUARTER_HANDLE = 0.5522847498307936

/** Directions closer than this pass as one, with no corner between them. */
const STRAIGHT_ON = 1 - 1e-7

export function linePart(a: Vector, b: Vector): OutlinePart {
  return { ...lineCubic(a, b), straight: true }
}

/** Whether two points are not one and the same. */
export const apart = (a: Vector, b: Vector) => Math.hypot(b.x - a.x, b.y - a.y) > 1e-9

export function lineBetween(...points: Vector[]): OutlinePart[] {
  return points
    .slice(1)
    .flatMap((point, index) =>
      apart(points[index], point) ? [linePart(points[index], point)] : []
    )
}

/** The point `distance` from `from` in the direction `along`. */
export function moved(from: Vector, along: Vector, distance: number): Vector {
  return { x: from.x + along.x * distance, y: from.y + along.y * distance }
}

/** The direction across a path, to its left: up for one running left to right. */
export function leftOf(direction: Vector): Vector {
  return { x: direction.y, y: -direction.x }
}

/** Arcs around `centre` from the direction `from`, `turn` radians on, as far out as `radii` say. */
function arcParts(
  centre: Vector,
  from: Vector,
  turn: number,
  [first, last]: readonly [first: number, last: number]
): OutlinePart[] {
  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-6))
  const step = turn / count
  const handle = (4 / 3) * Math.tan(step / 4)
  const growth = (last - first) / count
  const start = Math.atan2(from.y, from.x)
  const at = (index: number) => {
    const angle = start + step * index
    return { x: Math.cos(angle), y: Math.sin(angle) }
  }
  const tangent = ({ x, y }: Vector) => ({ x: -y, y: x })
  return Array.from({ length: count }, (_, index) => {
    const a = at(index)
    const b = at(index + 1)
    const radius = first + growth * index
    const p0 = moved(centre, a, radius)
    const p3 = moved(centre, b, radius + growth)
    return {
      p0,
      p1: moved(moved(p0, tangent(a), handle * radius), a, growth / 3),
      p2: moved(moved(p3, tangent(b), -handle * (radius + growth)), b, -growth / 3),
      p3,
      straight: false
    }
  })
}

/** A corner of a run: where it is, and the directions the run arrives and leaves in. */
export interface Corner {
  at: Vector
  arriving: Vector
  leaving: Vector
}

/** The cosine and sine of the angle a run turns by at a corner. */
function turnAt({ arriving, leaving }: Corner): [cos: number, sin: number] {
  return [
    arriving.x * leaving.x + arriving.y * leaving.y,
    arriving.x * leaving.y - arriving.y * leaving.x
  ]
}

/** Whether a run turns towards `side` at a corner, 1 for the left and -1 for the right. */
export function isInside(corner: Corner, side: 1 | -1): boolean {
  const [cos, sin] = turnAt(corner)
  // A path turning back on itself takes its join on the left.
  return cos <= STRAIGHT_ON && side !== (sin >= 0 ? 1 : -1)
}

/**
 * The outline around the outside of a corner, from where the arriving stretch ends to where the
 * leaving one starts, joined as the stroke says. `side` is 1 for the left and -1 for the right.
 * The widths differ where a closed path ends at another width than it starts at.
 */
export function cornerParts(
  corner: Corner,
  side: 1 | -1,
  widths: readonly [arriving: number, leaving: number],
  join: StrokeJoin,
  miterLimit: number
): OutlinePart[] {
  const { at, arriving, leaving } = corner
  const across = leftOf(arriving)
  const start = moved(at, across, side * widths[0])
  const end = moved(at, leftOf(leaving), side * widths[1])
  const [cos, sin] = turnAt(corner)
  if (cos > STRAIGHT_ON) return lineBetween(start, end)
  if (join === 'ROUND' && widths[0] + widths[1] > 0) {
    return arcParts(at, moved({ x: 0, y: 0 }, across, side), Math.atan2(sin, cos), widths)
  }
  const half = Math.sqrt(Math.max(0, (1 + cos) / 2))
  if (join === 'MITER' && half > 1e-6 && 1 / half <= miterLimit) {
    // Where the two edges would meet, how far on from the end of each: behind it, they cross.
    const past = (widths[1] - widths[0] * cos) / Math.abs(sin)
    const before = (widths[0] - widths[1] * cos) / Math.abs(sin)
    if (past >= 0 && before >= 0) return lineBetween(start, moved(start, arriving, past), end)
  }
  return lineBetween(start, end)
}

/** The end of a stroke from `from` across to `to`, closed off in the direction it points. */
export function capParts(from: Vector, to: Vector, outward: Vector, cap: StrokeCap): OutlinePart[] {
  const radius = Math.hypot(to.x - from.x, to.y - from.y) / 2
  if (radius <= 1e-9) return []
  if (cap === 'SQUARE') {
    return lineBetween(from, moved(from, outward, radius), moved(to, outward, radius), to)
  }
  if (cap !== 'ROUND') return lineBetween(from, to)
  const centre = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
  const tip = moved(centre, outward, radius)
  const across = { x: (to.x - from.x) / (2 * radius), y: (to.y - from.y) / (2 * radius) }
  const handle = QUARTER_HANDLE * radius
  return [
    {
      p0: from,
      p1: moved(from, outward, handle),
      p2: moved(tip, across, -handle),
      p3: tip,
      straight: false
    },
    {
      p0: tip,
      p1: moved(tip, across, handle),
      p2: moved(to, outward, handle),
      p3: to,
      straight: false
    }
  ]
}

/** The same outline walked the other way. */
export function reversedParts(parts: readonly OutlinePart[]): OutlinePart[] {
  return parts.toReversed().map(({ p0, p1, p2, p3, straight }) => ({
    p0: p3,
    p1: p2,
    p2: p1,
    p3: p0,
    straight
  }))
}

/** Writes parts that each start where the last ended as one closed contour. */
export function addContour(sink: PathSink, parts: readonly OutlinePart[]): void {
  const first = parts.at(0)
  if (!first) return
  sink.moveTo(first.p0.x, first.p0.y)
  for (const { p1, p2, p3, straight } of parts) {
    if (straight) sink.lineTo(p3.x, p3.y)
    else sink.cubicTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y)
  }
  sink.close()
}
