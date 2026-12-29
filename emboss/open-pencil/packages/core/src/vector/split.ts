import type { VectorNetwork, VectorSegment } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { isLineSegment, segmentToAbsolute, splitCubicAt, type CubicPoints } from './curve-math'

/** Where a segment is divided: at `t`, the part before ending on one vertex and the next on another. */
export interface SegmentSplit {
  t: number
  /** The vertex the part before `t` ends on. */
  before: number
  /** The vertex the part after `t` starts from; the same one unless the path is cut there. */
  after: number
}

export interface DividedSegments {
  segments: VectorSegment[]
  /** For each segment of the original network, the parts it became, from its start to its end. */
  parts: number[][]
}

const ZERO: Vector = { x: 0, y: 0 }

function subtract(a: Vector, b: Vector): Vector {
  return { x: a.x - b.x, y: a.y - b.y }
}

function partOf(curve: CubicPoints, straight: boolean, start: number, end: number): VectorSegment {
  return {
    start,
    end,
    tangentStart: straight ? { ...ZERO } : subtract(curve.cp1, curve.p0),
    tangentEnd: straight ? { ...ZERO } : subtract(curve.cp2, curve.p3)
  }
}

/** Divides a network's segments at `splits`, by segment, keeping the shape they draw. */
export function divideSegments(
  network: VectorNetwork,
  splits: ReadonlyMap<number, readonly SegmentSplit[]>
): DividedSegments {
  const segments: VectorSegment[] = []
  const parts: number[][] = []
  for (const [index, segment] of network.segments.entries()) {
    const own = (splits.get(index) ?? []).toSorted((a, b) => a.t - b.t)
    const straight = isLineSegment(segment)
    const made: number[] = []
    let rest = segmentToAbsolute(network, index)
    let from = 0
    let start = segment.start
    const add = (part: VectorSegment) => {
      made.push(segments.length)
      segments.push(part)
    }
    for (const split of own) {
      const { left, right } = splitCubicAt(
        rest.p0,
        rest.cp1,
        rest.cp2,
        rest.p3,
        (split.t - from) / (1 - from)
      )
      add(partOf(left, straight, start, split.before))
      rest = right
      from = split.t
      start = split.after
    }
    if (own.length === 0) {
      add({
        ...segment,
        tangentStart: { ...segment.tangentStart },
        tangentEnd: { ...segment.tangentEnd }
      })
    } else add(partOf(rest, straight, start, segment.end))
    parts.push(made)
  }
  return { segments, parts }
}
