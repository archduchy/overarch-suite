import { strokeRuns, isStraight, type StrokeRun } from '../paths/network'
import { roundedCorner, type RoundedCorner } from '../paths/rounded-corner'
import type { Vector } from '../primitives'
import type { VectorNetwork, VectorSegment } from '../types'
import { cubicDistances, distanceAtTime, lineCubic, timeAtDistance, type Cubic } from './cubic'

/** The segment of a corner's arc, which belongs to none. */
const CORNER_ARC = -1

/** A stretch of a stroke run that is one curve, in the direction the run travels. */
export interface StrokePiece {
  curve: Cubic
  /** The network segment it is part of, or -1 for the arc rounding a corner. */
  segment: number
  /** Whether the run travels the segment from its start to its end. */
  forward: boolean
  /** The segment's own curve parameter where the piece starts and where it ends. */
  from: number
  to: number
  /** How far along the run the piece starts. */
  start: number
  length: number
  distances: Float64Array
  /** The vertex the piece starts at, unless a corner was rounded there. */
  vertex: number | null
}

/** A stroke run as curves, measured from its start. */
export interface MeasuredRun {
  pieces: StrokePiece[]
  length: number
  closed: boolean
  /** The segments it runs along. */
  segments: readonly number[]
  /** Where along the run the segments lie that rounding their corners left nothing of. */
  used: ReadonlyMap<number, number>
  /** The vertices an open run starts and ends at. */
  ends: readonly [start: number, end: number]
}

/** The radius each corner between two straight segments is rounded by. */
export type CornerRadii = (vertex: number) => number

const SHARP: CornerRadii = () => 0

interface Step {
  index: number
  segment: VectorSegment
  forward: boolean
  from: number
  to: number
}

function runSteps(run: StrokeRun, segments: readonly VectorSegment[]): Step[] {
  let at = run.start
  return run.segments.map((index) => {
    const segment = segments[index]
    const forward = segment.start === at
    const from = at
    at = forward ? segment.end : segment.start
    return { index, segment, forward, from, to: at }
  })
}

const isFinitePoint = ({ x, y }: Vector) => Number.isFinite(x) && Number.isFinite(y)

/** Whether a segment joins two vertices that exist, all of it at finite coordinates. */
function isDrawable({ vertices }: VectorNetwork, segment: VectorSegment): boolean {
  const start = vertices.at(segment.start)
  const end = vertices.at(segment.end)
  if (segment.start < 0 || segment.end < 0 || !start || !end) return false
  return [start, end, segment.tangentStart, segment.tangentEnd].every(isFinitePoint)
}

function stepCurve({ vertices }: VectorNetwork, { segment, from, to, forward }: Step): Cubic {
  const p0 = vertices[from]
  const p3 = vertices[to]
  const leaving = forward ? segment.tangentStart : segment.tangentEnd
  const arriving = forward ? segment.tangentEnd : segment.tangentStart
  return {
    p0: { x: p0.x, y: p0.y },
    p1: { x: p0.x + leaving.x, y: p0.y + leaving.y },
    p2: { x: p3.x + arriving.x, y: p3.y + arriving.y },
    p3: { x: p3.x, y: p3.y }
  }
}

function measureRun(network: VectorNetwork, run: StrokeRun, radii: CornerRadii): MeasuredRun {
  const { vertices, segments } = network
  const steps = runSteps(run, segments)
  const pieces: StrokePiece[] = []
  const used = new Map<number, number>()
  let length = 0
  const add = (piece: Omit<StrokePiece, 'start' | 'length' | 'distances'>) => {
    const distances = cubicDistances(piece.curve)
    const own = distances[distances.length - 1]
    // A segment without length turns nothing and has no direction to draw in.
    if (!(own > 1e-9)) {
      used.set(piece.segment, length)
      return
    }
    pieces.push({ ...piece, start: length, length: own, distances })
    length += own
  }
  const cornerAfter = (position: number): RoundedCorner | null => {
    const last = position === steps.length - 1
    if (last && !(run.closed && steps.length > 2)) return null
    const step = steps[position]
    const next = steps[last ? 0 : position + 1]
    if (!isStraight(step.segment) || !isStraight(next.segment)) return null
    const radius = radii(step.to)
    return radius > 0
      ? roundedCorner(vertices[step.from], vertices[step.to], vertices[next.to], radius)
      : null
  }
  let before = cornerAfter(steps.length - 1)
  for (const [position, step] of steps.entries()) {
    const { index, segment, forward } = step
    const after = cornerAfter(position)
    const vertex = before ? null : step.from
    if (isStraight(segment)) {
      const a = vertices[step.from]
      const b = vertices[step.to]
      const whole = Math.hypot(b.x - a.x, b.y - a.y)
      const part = (at: Vector) => (whole > 0 ? Math.hypot(at.x - a.x, at.y - a.y) / whole : 0)
      const from = before ? part(before.end) : 0
      const to = after ? part(after.start) : 1
      add({
        curve: lineCubic(before?.end ?? { x: a.x, y: a.y }, after?.start ?? { x: b.x, y: b.y }),
        segment: index,
        forward,
        from: forward ? from : 1 - from,
        to: forward ? to : 1 - to,
        vertex
      })
    } else {
      add({
        curve: stepCurve(network, step),
        segment: index,
        forward,
        from: forward ? 0 : 1,
        to: forward ? 1 : 0,
        vertex
      })
    }
    if (after) {
      const { start, handleIn, handleOut, end } = after
      const curve = { p0: start, p1: handleIn, p2: handleOut, p3: end }
      add({ curve, segment: CORNER_ARC, forward: true, from: 0, to: 1, vertex: null })
    }
    before = after
  }
  const ends = [run.start, steps[steps.length - 1]?.to ?? run.start] as const
  return { pieces, length, closed: run.closed, segments: run.segments, used, ends }
}

/**
 * The runs a network is stroked along, measured, without the segments that name missing vertices
 * or lie at no finite place. `radii` rounds corners between straight segments.
 */
export function measuredRuns(network: VectorNetwork, radii: CornerRadii = SHARP): MeasuredRun[] {
  const drawable = network.segments.flatMap((segment, index) =>
    isDrawable(network, segment) ? [index] : []
  )
  const whole = drawable.length === network.segments.length
  const kept = whole
    ? network
    : { ...network, segments: drawable.map((index) => network.segments[index]) }
  return strokeRuns(kept.segments).flatMap((run) => {
    const measured = measureRun(kept, run, radii)
    if (measured.pieces.length === 0) return []
    if (whole) return [measured]
    for (const piece of measured.pieces)
      if (piece.segment !== CORNER_ARC) piece.segment = drawable[piece.segment]
    const used = new Map([...measured.used].map(([index, at]) => [drawable[index], at]))
    return [{ ...measured, segments: measured.segments.map((index) => drawable[index]), used }]
  })
}

/** How far along the run the point at `position` on segment `segment` lies, or null off the run. */
export function runDistance(run: MeasuredRun, segment: number, position: number): number | null {
  const piece = run.pieces.find((candidate) => candidate.segment === segment)
  if (!piece) return run.used.get(segment) ?? null
  const span = piece.to - piece.from
  const t = span === 0 ? 0 : (position - piece.from) / span
  return piece.start + distanceAtTime(piece.curve, piece.distances, Math.min(Math.max(t, 0), 1))
}

/** The segment and the place on it that lie `distance` along the run. */
export function placeAtDistance(
  run: MeasuredRun,
  distance: number
): { segment: number; position: number; forward: boolean } | null {
  const own = run.pieces.filter((piece) => piece.segment !== CORNER_ARC)
  const piece = own.find(({ start, length }) => distance <= start + length) ?? own.at(-1)
  if (!piece) return null
  const t = timeAtDistance(piece.curve, piece.distances, distance - piece.start)
  return {
    segment: piece.segment,
    position: piece.from + (piece.to - piece.from) * t,
    forward: piece.forward
  }
}
