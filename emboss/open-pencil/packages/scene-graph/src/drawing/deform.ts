import type { Vector } from '../primitives'
import { cubicDistances, type Cubic } from '../stroke-widths/cubic'
import type { VectorNetwork, VectorSegment, VectorVertex } from '../types'
import { smoothNoise } from './random'

/** Where a place of a drawing goes. */
export type Deformation = (at: Vector) => Vector

/** The most parts one segment is divided into. */
const MOST_PARTS = 64

/** How far beside a place its neighbours are measured, to know which way a curve leaves it. */
const NEAR = 1e-3

const between = (a: Vector, b: Vector, t: number): Vector => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t
})

/** The part of a curve from `from` to `to`. */
export function partOfCubic({ p0, p1, p2, p3 }: Cubic, from: number, to: number): Cubic {
  const at = (a: number, b: number, c: number) =>
    between(
      between(between(p0, p1, a), between(p1, p2, a), b),
      between(between(p1, p2, a), between(p2, p3, a), b),
      c
    )
  return {
    p0: at(from, from, from),
    p1: at(from, from, to),
    p2: at(from, to, to),
    p3: at(to, to, to)
  }
}

function movedHandle(map: Deformation, at: Vector, handle: Vector): Vector {
  const length = Math.hypot(handle.x, handle.y)
  if (length === 0) return { x: 0, y: 0 }
  const step = Math.min(NEAR, length) / length
  const start = map(at)
  const near = map({ x: at.x + handle.x * step, y: at.y + handle.y * step })
  return { x: (near.x - start.x) / step, y: (near.y - start.y) / step }
}

/** A deformed network, and which of its segments each segment of the source became, in order. */
export interface DeformedNetwork {
  network: VectorNetwork
  parts: readonly (readonly number[])[]
}

/**
 * `source` with every place moved to where `map` says, its curves and straight lines divided into
 * parts no longer than `longest` so that they follow. What met still meets.
 */
export function deformNetwork(
  source: VectorNetwork,
  map: Deformation,
  longest: number
): DeformedNetwork {
  const vertices: VectorVertex[] = source.vertices.map((vertex) => ({ ...vertex, ...map(vertex) }))
  const segments: VectorSegment[] = []
  const parts = source.segments.map(({ start, end, tangentStart, tangentEnd }) => {
    const [a, b] = [source.vertices[start], source.vertices[end]]
    const straight = Math.hypot(tangentStart.x, tangentStart.y, tangentEnd.x, tangentEnd.y) === 0
    const third = { x: (b.x - a.x) / 3, y: (b.y - a.y) / 3 }
    const [leave, arrive] = straight
      ? [third, { x: -third.x, y: -third.y }]
      : [tangentStart, tangentEnd]
    const curve: Cubic = {
      p0: { x: a.x, y: a.y },
      p1: { x: a.x + leave.x, y: a.y + leave.y },
      p2: { x: b.x + arrive.x, y: b.y + arrive.y },
      p3: { x: b.x, y: b.y }
    }
    const length = cubicDistances(curve).at(-1) ?? 0
    const count = Math.min(MOST_PARTS, Math.max(1, Math.ceil(length / longest)))
    return Array.from({ length: count }, (_, index) => {
      const part = partOfCubic(curve, index / count, (index + 1) / count)
      const from = index === 0 ? start : vertices.length - 1
      const last = index === count - 1
      if (!last) vertices.push({ ...map(part.p3) })
      const handle = (at: Vector, to: Vector) =>
        movedHandle(map, at, { x: to.x - at.x, y: to.y - at.y })
      segments.push({
        start: from,
        end: last ? end : vertices.length - 1,
        tangentStart: handle(part.p0, part.p1),
        tangentEnd: handle(part.p3, part.p2)
      })
      return segments.length - 1
    })
  })
  const regions = source.regions.map((region) => ({
    ...region,
    loops: region.loops.map((loop) => deformedLoop(loop, source, parts))
  }))
  return { network: { vertices, segments, regions }, parts }
}

/** A loop's segments in the order it is walked, each walked end to start giving its parts so. */
function deformedLoop(
  loop: readonly number[],
  { segments }: VectorNetwork,
  parts: readonly (readonly number[])[]
): number[] {
  const first = segments[loop[0]]
  const second = segments[loop[1] ?? loop[0]]
  const forward = loop.length < 2 || first.end === second.start || first.end === second.end
  let at = forward ? first.start : first.end
  return loop.flatMap((index) => {
    const { start, end } = segments[index]
    const along = start === at
    at = along ? end : start
    return along ? parts[index] : parts[index].toReversed()
  })
}

/** How a hand strays from the line it means to draw. */
export interface Wobble {
  /** How far, in pixels. */
  amount: number
  /** How long a stray lasts, in pixels. */
  size: number
  seed: number
}

/** The straying of a hand, which is the same at the same place, so a fill and its line agree. */
export function wobbling({ amount, size, seed }: Wobble): Deformation {
  return ({ x, y }) => ({
    x: x + amount * smoothNoise(seed, x / size, y / size),
    y: y + amount * smoothNoise(seed + 1, x / size, y / size)
  })
}

/** `source` as an unsteady hand draws it. */
export function wobbledNetwork(source: VectorNetwork, wobble: Wobble): DeformedNetwork {
  return deformNetwork(source, wobbling(wobble), Math.max(wobble.size / 2, 1))
}
