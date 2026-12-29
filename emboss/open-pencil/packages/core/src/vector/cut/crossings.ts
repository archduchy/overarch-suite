import type { VectorNetwork } from '@open-pencil/scene-graph'
import { cubicPoint } from '@open-pencil/scene-graph/geometry'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { isLineSegment, segmentToAbsolute } from '#core/vector/curve-math'

/** Which side of the cut line something is on. */
export type Side = 'left' | 'right'

type Bernstein = readonly [number, number, number, number]

const BISECTIONS = 60
/** Halvings before a curve that only touches the line counts as not crossing it. */
const MAX_DEPTH = 40

/** A line a path is cut along, from one end of the drag to the other. */
export interface CutLine {
  /** How far a point is from the line, positive on its left. */
  distance: (point: Vector) => number
  /** Where along the line a point is: 0 at the drag's start and 1 at its end. */
  position: (point: Vector) => number
}

/**
 * The line through a drag, moved aside by `nudge`, far less than anyone can see: a line that runs
 * exactly through a point or along an edge then has it clearly on one side.
 */
export function cutLine(from: Vector, to: Vector, nudge: number): CutLine {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  return {
    distance: ({ x, y }) => (dx * (y - from.y) - dy * (x - from.x)) / length + nudge,
    position: ({ x, y }) => (dx * (x - from.x) + dy * (y - from.y)) / (length * length)
  }
}

export function sideOf(distance: number): Side {
  return distance >= 0 ? 'left' : 'right'
}

/** Where a segment passes from one side of the line to the other. */
export interface Crossing {
  t: number
  point: Vector
  /** The side it goes on to. */
  onto: Side
}

function halves([a, b, c, d]: Bernstein): [Bernstein, Bernstein] {
  const ab = (a + b) / 2
  const bc = (b + c) / 2
  const cd = (c + d) / 2
  const abc = (ab + bc) / 2
  const bcd = (bc + cd) / 2
  const middle = (abc + bcd) / 2
  return [
    [a, ab, abc, middle],
    [middle, bcd, cd, d]
  ]
}

function signChanges(values: Bernstein): number {
  let changes = 0
  for (let i = 1; i < values.length; i++) {
    if (sideOf(values[i]) !== sideOf(values[i - 1])) changes++
  }
  return changes
}

/** The single root of `values` over `from`..`to`, whose ends lie on different sides. */
function bisect(values: Bernstein, from: number, to: number): number {
  let current = values
  let low = from
  let high = to
  for (let i = 0; i < BISECTIONS; i++) {
    const [left, right] = halves(current)
    const middle = (low + high) / 2
    if (sideOf(left[0]) !== sideOf(left[3])) {
      current = left
      high = middle
    } else {
      current = right
      low = middle
    }
  }
  return (low + high) / 2
}

/** The parameters where a cubic given by its control points' distances changes side, in order. */
function roots(values: Bernstein, from = 0, to = 1, depth = 0): { t: number; onto: Side }[] {
  const changes = signChanges(values)
  if (changes === 0 || depth > MAX_DEPTH) return []
  if (changes === 1) return [{ t: bisect(values, from, to), onto: sideOf(values[3]) }]
  const [left, right] = halves(values)
  const middle = (from + to) / 2
  return [...roots(left, from, middle, depth + 1), ...roots(right, middle, to, depth + 1)]
}

/** Every place a segment crosses the whole line, from its start to its end. */
export function segmentCrossings(
  network: VectorNetwork,
  segmentIndex: number,
  line: CutLine
): Crossing[] {
  const { p0, cp1, cp2, p3 } = segmentToAbsolute(network, segmentIndex)
  if (isLineSegment(network.segments[segmentIndex])) {
    const start = line.distance(p0)
    const end = line.distance(p3)
    if (sideOf(start) === sideOf(end)) return []
    const t = start / (start - end)
    const point = { x: p0.x + (p3.x - p0.x) * t, y: p0.y + (p3.y - p0.y) * t }
    return [{ t, point, onto: sideOf(end) }]
  }
  const distances: Bernstein = [
    line.distance(p0),
    line.distance(cp1),
    line.distance(cp2),
    line.distance(p3)
  ]
  return roots(distances).map(({ t, onto }) => ({
    t,
    point: cubicPoint(p0, cp1, cp2, p3, t),
    onto
  }))
}
