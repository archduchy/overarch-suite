import type { VectorSegment } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

/** Horizontal lines `interiorPoint` tries across a polygon, looking for the widest part of it. */
const SCAN_LINES = 9

/** Twice-halved shoelace area of a closed polyline: its sign says which way round it runs. */
export function signedArea(points: readonly Vector[]): number {
  let doubled = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    doubled += a.x * b.y - b.x * a.y
  }
  return doubled / 2
}

/** The widest stretch of the area even-odd `contours` enclose on the line at `y`. */
function widestSpan(contours: readonly Vector[][], y: number): { x: number; width: number } | null {
  const crossings: number[] = []
  for (const contour of contours) {
    for (let i = 0; i < contour.length; i++) {
      const a = contour[i]
      const b = contour[(i + 1) % contour.length]
      if (a.y > y === b.y > y) continue
      crossings.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x))
    }
  }
  crossings.sort((a, b) => a - b)
  let widest: { x: number; width: number } | null = null
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    const width = crossings[i + 1] - crossings[i]
    if (width > (widest?.width ?? 0)) widest = { x: crossings[i] + width / 2, width }
  }
  return widest
}

/** A point well inside the area closed `contours` enclose by the even-odd rule. */
export function interiorPoint(contours: readonly Vector[][]): Vector | null {
  let top = Infinity
  let bottom = -Infinity
  for (const contour of contours) {
    for (const point of contour) {
      top = Math.min(top, point.y)
      bottom = Math.max(bottom, point.y)
    }
  }
  let best: { x: number; y: number; width: number } | null = null
  for (let line = 1; line <= SCAN_LINES; line++) {
    // Off the even fractions, where a drawn shape is likely to have its points.
    const y = top + ((bottom - top) * (line - 0.0137)) / (SCAN_LINES + 1)
    const span = widestSpan(contours, y)
    if (span && span.width > (best?.width ?? 0)) best = { ...span, y }
  }
  return best && { x: best.x, y: best.y }
}

/** One segment of a loop as the loop runs through it. */
export interface LoopStep {
  index: number
  /** Whether the loop runs from the segment's start to its end. */
  forward: boolean
}

/** A region loop's segments with the way round each one is followed. */
export function loopSteps(loop: readonly number[], segments: readonly VectorSegment[]): LoopStep[] {
  if (loop.length === 0) return []
  const first = segments[loop[0]]
  const second = loop.length > 1 ? segments[loop[1]] : null
  const meetsEnd = !second || second.start === first.end || second.end === first.end
  let current = meetsEnd ? first.start : first.end
  return loop.map((index) => {
    const segment = segments[index]
    const forward = segment.start === current
    current = forward ? segment.end : segment.start
    return { index, forward }
  })
}
