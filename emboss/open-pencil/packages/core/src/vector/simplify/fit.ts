import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { CubicPoints } from '#core/vector/curve-math'

const sub = (a: Vector, b: Vector): Vector => ({ x: a.x - b.x, y: a.y - b.y })
const along = (a: Vector, d: Vector, k: number): Vector => ({ x: a.x + d.x * k, y: a.y + d.y * k })
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y
const distance = (a: Vector, b: Vector) => Math.hypot(a.x - b.x, a.y - b.y)

export function unit(v: Vector): Vector {
  const length = Math.hypot(v.x, v.y)
  return length > 0 ? { x: v.x / length, y: v.y / length } : { x: 0, y: 0 }
}

function pointOn({ p0, cp1, cp2, p3 }: CubicPoints, t: number): Vector {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * cp1.x + c * cp2.x + d * p3.x,
    y: a * p0.y + b * cp1.y + c * cp2.y + d * p3.y
  }
}

/** One Newton step towards the parameter of the curve's point nearest `point`. */
function refined(curve: CubicPoints, point: Vector, t: number): number {
  const { p0, cp1, cp2, p3 } = curve
  const u = 1 - t
  const first = (a: number, b: number, c: number, d: number) =>
    3 * u * u * (b - a) + 6 * u * t * (c - b) + 3 * t * t * (d - c)
  const second = (a: number, b: number, c: number, d: number) =>
    6 * u * (c - 2 * b + a) + 6 * t * (d - 2 * c + b)
  const at = sub(pointOn(curve, t), point)
  const d1 = { x: first(p0.x, cp1.x, cp2.x, p3.x), y: first(p0.y, cp1.y, cp2.y, p3.y) }
  const d2 = { x: second(p0.x, cp1.x, cp2.x, p3.x), y: second(p0.y, cp1.y, cp2.y, p3.y) }
  const slope = dot(d1, d1) + dot(at, d2)
  return Math.abs(slope) < 1e-12 ? t : Math.min(Math.max(t - dot(at, d1) / slope, 0), 1)
}

/** The cubic through the ends of `points` in the given directions that passes nearest the rest. */
function leastSquares(
  points: readonly Vector[],
  ts: readonly number[],
  leave: Vector,
  arrive: Vector
): CubicPoints {
  const p0 = points[0]
  const p3 = points[points.length - 1]
  let c00 = 0
  let c01 = 0
  let c11 = 0
  let x0 = 0
  let x1 = 0
  for (const [index, point] of points.entries()) {
    const t = ts[index]
    const u = 1 - t
    const b0 = u * u * u + 3 * u * u * t
    const b1 = 3 * u * u * t
    const b2 = 3 * u * t * t
    const b3 = 3 * u * t * t + t * t * t
    const a0 = { x: leave.x * b1, y: leave.y * b1 }
    const a1 = { x: arrive.x * b2, y: arrive.y * b2 }
    c00 += dot(a0, a0)
    c01 += dot(a0, a1)
    c11 += dot(a1, a1)
    const rest = {
      x: point.x - p0.x * b0 - p3.x * b3,
      y: point.y - p0.y * b0 - p3.y * b3
    }
    x0 += dot(a0, rest)
    x1 += dot(a1, rest)
  }
  const determinant = c00 * c11 - c01 * c01
  const chord = distance(p0, p3)
  let left = determinant === 0 ? 0 : (x0 * c11 - x1 * c01) / determinant
  let right = determinant === 0 ? 0 : (c00 * x1 - c01 * x0) / determinant
  // A handle that would point backward: a third of the chord each instead.
  if (left < chord * 1e-6 || right < chord * 1e-6) left = right = chord / 3
  return { p0, cp1: along(p0, leave, left), cp2: along(p3, arrive, right), p3 }
}

function chordParameters(points: readonly Vector[]): number[] {
  const lengths = [0]
  for (let index = 1; index < points.length; index++) {
    lengths.push(lengths[index - 1] + distance(points[index - 1], points[index]))
  }
  const total = lengths[lengths.length - 1]
  return total > 0 ? lengths.map((length) => length / total) : lengths
}

function worst(curve: CubicPoints, points: readonly Vector[], ts: readonly number[]) {
  let error = 0
  let index = points.length >> 1
  for (let i = 1; i < points.length - 1; i++) {
    const off = distance(pointOn(curve, ts[i]), points[i])
    if (off > error) {
      error = off
      index = i
    }
  }
  return { error, index }
}

/** How often a near fit's parameters are improved before it is divided instead. */
const REFINEMENTS = 6

/**
 * The fewest cubics, joined smoothly, that pass within `tolerance` of every point (Schneider's
 * curve fitting). `leave` points forward out of the first point and `arrive` back out of the last.
 */
export function fitCurves(
  points: readonly Vector[],
  leave: Vector,
  arrive: Vector,
  tolerance: number
): CubicPoints[] {
  const p0 = points[0]
  const p3 = points[points.length - 1]
  if (points.length <= 2) {
    const third = distance(p0, p3) / 3
    return [{ p0, cp1: along(p0, leave, third), cp2: along(p3, arrive, third), p3 }]
  }
  let ts = chordParameters(points)
  let curve = leastSquares(points, ts, leave, arrive)
  let { error, index } = worst(curve, points, ts)
  for (let turn = 0; turn < REFINEMENTS && error > tolerance; turn++) {
    const current = curve
    ts = ts.map((t, i) => refined(current, points[i], t))
    curve = leastSquares(points, ts, leave, arrive)
    ;({ error, index } = worst(curve, points, ts))
  }
  if (error <= tolerance) return [curve]
  const middle = Math.min(Math.max(index, 1), points.length - 2)
  const back = unit(sub(points[middle - 1], points[middle + 1]))
  const forward = { x: -back.x, y: -back.y }
  return [
    ...fitCurves(points.slice(0, middle + 1), leave, back, tolerance),
    ...fitCurves(points.slice(middle), forward, arrive, tolerance)
  ]
}
