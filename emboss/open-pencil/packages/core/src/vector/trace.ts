import type { VectorNetwork } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { CubicPoints } from '#core/vector/curve-math'

import { fitCurves, unit } from './simplify/fit'

/** How far along the line both ways of a corner are looked at, in pixels. */
const REACH = 4

/** A line that turns more than this within its reach has a corner there. */
const CORNER = (50 * Math.PI) / 180

/** Round a loop shorter than this every place turns fast, so its corners have to turn more. */
const SMALL = 60

/** How much of a corner the soft edge of a picture rounds off, in pixels. */
const ROUNDED = 1.2

/** How far a corner may lie outside the line it was found on, in pixels. */
const MOST_SHARPENED = 2.5

const far = (a: Vector, b: Vector) => Math.hypot(b.x - a.x, b.y - a.y)
const minus = (a: Vector, b: Vector): Vector => ({ x: a.x - b.x, y: a.y - b.y })

/** A closed line and how far along it each of its points lies. */
class Loop {
  readonly #distances: number[] = []
  readonly length: number

  constructor(readonly points: readonly Vector[]) {
    let sum = 0
    for (const [index, point] of points.entries()) {
      this.#distances.push(sum)
      sum += far(point, points[(index + 1) % points.length])
    }
    this.length = sum
  }

  at(index: number): Vector {
    const count = this.points.length
    return this.points[((index % count) + count) % count]
  }

  /** The point about `distance` further along than `index`, or back for a distance below 0. */
  beside(index: number, distance: number): Vector {
    const step = distance < 0 ? -1 : 1
    let at = index
    let gone = 0
    while (gone < Math.abs(distance) && Math.abs(at - index) < this.points.length) {
      gone += far(this.at(at), this.at(at + step))
      at += step
    }
    return this.at(at)
  }

  between(from: number, to: number): number {
    const way = this.#distances[to] - this.#distances[from]
    return way < 0 ? way + this.length : way
  }

  /** The points from one index to another, round the end of the list where it is needed. */
  stretch(from: number, to: number): Vector[] {
    const count = this.points.length
    const steps = (to - from + count) % count || count
    return Array.from({ length: steps + 1 }, (_, step) => this.at(from + step))
  }
}

/** Where a loop turns sharply: the sharpest place of each turn. */
function cornersOf(loop: Loop, reach: number): number[] {
  const turns = loop.points.map((point, index) => {
    const before = minus(point, loop.beside(index, -reach))
    const after = minus(loop.beside(index, reach), point)
    return Math.abs(
      Math.atan2(before.x * after.y - before.y * after.x, before.x * after.x + before.y * after.y)
    )
  })
  const least = CORNER * (1 + Math.max(0, SMALL - loop.length) / SMALL)
  const found: number[] = []
  for (const index of [...turns.keys()].toSorted((a, b) => turns[b] - turns[a] || a - b)) {
    if (turns[index] < least) break
    const near = found.some(
      (other) => Math.min(loop.between(index, other), loop.between(other, index)) < reach
    )
    if (!near) found.push(index)
  }
  return found.toSorted((a, b) => a - b)
}

/** Where the lines that run into a corner meet, which its rounded tip falls short of. */
function sharpened(loop: Loop, index: number, reach: number): Vector {
  const corner = loop.at(index)
  const [a, b] = [loop.beside(index, -ROUNDED - reach), loop.beside(index, -ROUNDED)]
  const [c, d] = [loop.beside(index, ROUNDED), loop.beside(index, ROUNDED + reach)]
  const [first, second] = [minus(b, a), minus(d, c)]
  const cross = first.x * second.y - first.y * second.x
  if (Math.abs(cross) < 1e-6) return corner
  const along = ((c.x - a.x) * second.y - (c.y - a.y) * second.x) / cross
  const meeting = { x: a.x + first.x * along, y: a.y + first.y * along }
  return far(meeting, corner) <= MOST_SHARPENED ? meeting : corner
}

/** The four places a round loop is furthest out, which a drawn curve has its points at. */
function extremesOf({ points }: Loop): number[] {
  const furthest = (value: (point: Vector) => number) =>
    points.reduce((best, point, index) => (value(point) > value(points[best]) ? index : best), 0)
  const all = [
    furthest(({ x }) => x),
    furthest(({ y }) => y),
    furthest(({ x }) => -x),
    furthest(({ y }) => -y)
  ]
  return [...new Set(all)].toSorted((a, b) => a - b)
}

/** `points` with the steps of a picture's pixels evened out, its ends in place. */
function evened(points: readonly Vector[]): Vector[] {
  let smooth = [...points]
  for (let round = 0; round < 2; round++) {
    const before = smooth
    smooth = before.map((point, index) => {
      if (index === 0 || index === before.length - 1) return point
      const [a, b] = [before[index - 1], before[index + 1]]
      return { x: (a.x + 2 * point.x + b.x) / 4, y: (a.y + 2 * point.y + b.y) / 4 }
    })
  }
  return smooth
}

function offChord(point: Vector, a: Vector, b: Vector): number {
  const way = minus(b, a)
  const length = Math.hypot(way.x, way.y)
  if (length === 0) return far(point, a)
  return Math.abs((point.x - a.x) * way.y - (point.y - a.y) * way.x) / length
}

/** One stretch between two places of a loop as a straight line, or as few curves. */
function drawnStretch(
  points: readonly Vector[],
  ends: { leave?: Vector; arrive?: Vector },
  tolerance: number
): CubicPoints[] {
  const [p0, p3] = [points[0], points[points.length - 1]]
  if (!ends.leave && !ends.arrive && points.every((point) => offChord(point, p0, p3) <= tolerance))
    return [{ p0, cp1: p0, cp2: p3, p3 }]
  const smooth = evened(points)
  const reach = Math.min(3, smooth.length - 1)
  const leave = ends.leave ?? unit(minus(smooth[reach], p0))
  const arrive = ends.arrive ?? unit(minus(smooth[smooth.length - 1 - reach], p3))
  return fitCurves(smooth, leave, arrive, tolerance)
}

/** A loop without corners, drawn between the places it is furthest out. */
function roundCurves(loop: Loop, reach: number, tolerance: number): CubicPoints[] {
  const stops = extremesOf(loop)
  const directions = stops.map((index) =>
    unit(minus(loop.beside(index, reach), loop.beside(index, -reach)))
  )
  return stops.flatMap((from, index) => {
    const next = (index + 1) % stops.length
    const back = directions[next]
    const ends = { leave: directions[index], arrive: { x: -back.x, y: -back.y } }
    return drawnStretch(loop.stretch(from, stops[next]), ends, tolerance)
  })
}

/** A traced loop as few straight lines and curves. */
function curvesOf(points: readonly Vector[], tolerance: number): CubicPoints[] {
  const loop = new Loop(points)
  const reach = Math.min(REACH, loop.length / 10)
  const corners = cornersOf(loop, reach)
  const places = corners.map((index) => sharpened(loop, index, reach))
  const curves = corners.flatMap((from, index) => {
    const next = (index + 1) % corners.length
    const inner = loop.stretch(from, corners[next])
    const clear = inner.filter(
      (point) => far(point, inner[0]) > ROUNDED && far(point, inner[inner.length - 1]) > ROUNDED
    )
    return drawnStretch([places[index], ...clear, places[next]], {}, tolerance)
  })
  // One curve from a lone corner back to it, or two lines there and back, would enclose nothing.
  const straight = curves.every(({ p0, cp1, cp2, p3 }) => cp1 === p0 && cp2 === p3)
  const encloses = curves.length > 2 || (curves.length === 2 && !straight)
  return encloses ? curves : roundCurves(loop, reach, tolerance)
}

/** Closed lines of many points, as a picture's outlines are, drawn with few and filled as one. */
export function tracedNetwork(
  loops: readonly (readonly Vector[])[],
  tolerance: number
): VectorNetwork {
  const network: VectorNetwork = { vertices: [], segments: [], regions: [] }
  const drawn: number[][] = []
  for (const points of loops) {
    const curves = curvesOf(points, tolerance)
    const first = network.vertices.length
    drawn.push(
      curves.map(({ p0, cp1, cp2, p3 }, index) => {
        network.vertices.push({ ...p0 })
        network.segments.push({
          start: first + index,
          end: first + ((index + 1) % curves.length),
          tangentStart: minus(cp1, p0),
          tangentEnd: minus(cp2, p3)
        })
        return network.segments.length - 1
      })
    )
  }
  if (drawn.length > 0) network.regions.push({ windingRule: 'EVENODD', loops: drawn })
  return network
}
