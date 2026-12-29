import type { Vector } from '../primitives'

/** A cubic curve by its four control points. */
export interface Cubic {
  p0: Vector
  p1: Vector
  p2: Vector
  p3: Vector
}

/** Steps a curve's length is measured in. */
const LENGTH_STEPS = 32

/** Gauss-Legendre nodes and weights on 0 to 1, exact enough for the short steps above. */
const GAUSS: readonly (readonly [node: number, weight: number])[] = [
  [0.1127016653792583, 5 / 18],
  [0.5, 8 / 18],
  [0.8872983346207417, 5 / 18]
]

/** A straight line as the cubic that runs along it at an even pace. */
export function lineCubic(a: Vector, b: Vector): Cubic {
  const dx = (b.x - a.x) / 3
  const dy = (b.y - a.y) / 3
  return { p0: a, p1: { x: a.x + dx, y: a.y + dy }, p2: { x: b.x - dx, y: b.y - dy }, p3: b }
}

export function cubicVelocity({ p0, p1, p2, p3 }: Cubic, t: number): Vector {
  const u = 1 - t
  const a = 3 * u * u
  const b = 6 * u * t
  const c = 3 * t * t
  return {
    x: a * (p1.x - p0.x) + b * (p2.x - p1.x) + c * (p3.x - p2.x),
    y: a * (p1.y - p0.y) + b * (p2.y - p1.y) + c * (p3.y - p2.y)
  }
}

export function cubicAcceleration({ p0, p1, p2, p3 }: Cubic, t: number): Vector {
  const u = 1 - t
  return {
    x: 6 * (u * (p2.x - 2 * p1.x + p0.x) + t * (p3.x - 2 * p2.x + p1.x)),
    y: 6 * (u * (p2.y - 2 * p1.y + p0.y) + t * (p3.y - 2 * p2.y + p1.y))
  }
}

function speed(curve: Cubic, t: number): number {
  const { x, y } = cubicVelocity(curve, t)
  return Math.hypot(x, y)
}

function lengthBetween(curve: Cubic, from: number, to: number): number {
  let length = 0
  for (const [node, weight] of GAUSS) length += weight * speed(curve, from + (to - from) * node)
  return length * (to - from)
}

/** How far along a curve each of its steps ends, from 0 to its whole length. */
export function cubicDistances(curve: Cubic): Float64Array {
  const distances = new Float64Array(LENGTH_STEPS + 1)
  for (let step = 1; step <= LENGTH_STEPS; step++) {
    distances[step] =
      distances[step - 1] + lengthBetween(curve, (step - 1) / LENGTH_STEPS, step / LENGTH_STEPS)
  }
  return distances
}

/** How far along the curve the point at `t` lies. */
export function distanceAtTime(curve: Cubic, distances: Float64Array, t: number): number {
  if (t <= 0) return 0
  if (t >= 1) return distances[LENGTH_STEPS]
  const step = Math.floor(t * LENGTH_STEPS)
  return distances[step] + lengthBetween(curve, step / LENGTH_STEPS, t)
}

/** The curve parameter of the point `distance` along it. */
export function timeAtDistance(curve: Cubic, distances: Float64Array, distance: number): number {
  const length = distances[LENGTH_STEPS]
  if (!(distance > 0)) return 0
  if (distance >= length) return 1
  let step = 1
  while (step < LENGTH_STEPS && distances[step] < distance) step++
  const before = distances[step - 1]
  const span = distances[step] - before
  let low = (step - 1) / LENGTH_STEPS
  let high = step / LENGTH_STEPS
  let t = low + (span > 0 ? (distance - before) / span : 0) / LENGTH_STEPS
  // Newton's method, kept inside the step it started in.
  for (let round = 0; round < 6; round++) {
    const error = distanceAtTime(curve, distances, t) - distance
    if (Math.abs(error) <= length * 1e-10) break
    if (error > 0) high = t
    else low = t
    const pace = speed(curve, t)
    const next = pace > 0 ? t - error / pace : Number.NaN
    t = next > low && next < high ? next : (low + high) / 2
  }
  return t
}
