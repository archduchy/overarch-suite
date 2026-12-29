import { cubicPoint } from '../cubic'
import type { Vector } from '../primitives'
import type { VariableWidthPoint, VectorNetwork } from '../types'
import { timeAtDistance } from './cubic'
import { runWidths, type RunWidths, type WidthKnot } from './interpolate'
import { runKnots } from './outline'
import { drawnWidthPoints, MAX_WIDTH_POINTS, PLAIN_SIDES, type StrokeSides } from './points'
import { widthPointAt } from './profiles'
import { measuredRuns, type MeasuredRun, type StrokePiece } from './runs'

/** The straight stretches a curve is searched as; a straight segment is one. */
const CHUNKS = 16

/** The most places a path is measured at, all its segments together. */
const MAX_SAMPLES = 4096

/** The most places one segment is measured at. */
const SEGMENT_SAMPLES = 32

/** How far from a segment's end its end is measured, where another width may start. */
const INWARD = 1e-3

/** How far measured widths may stray from what the points left of them draw, in stroke weights. */
const TOLERANCE = 0.005

/** How much two squared distances may differ and still be the same, in square pixels. */
const SAME_DISTANCE = 1e-6

/** A nearly straight stretch of a path, and where along its run it starts and ends. */
interface Chunk {
  from: Vector
  to: Vector
  start: number
  end: number
  widths: RunWidths
}

const placeOn = ({ curve, distances, length }: StrokePiece, part: number): Vector => {
  const { p0, p1, p2, p3 } = curve
  return cubicPoint(p0, p1, p2, p3, timeAtDistance(curve, distances, part * length))
}

function pathChunks(network: VectorNetwork, points: readonly VariableWidthPoint[]): Chunk[] {
  const drawn = drawnWidthPoints(points, network.segments.length)
  return measuredRuns(network).flatMap((run) => {
    const widths = runWidths(runKnots(run, drawn), run.length, run.closed, PLAIN_SIDES)
    return run.pieces.flatMap((piece) => {
      const { tangentStart: a, tangentEnd: b } = network.segments[piece.segment]
      const count = a.x === 0 && a.y === 0 && b.x === 0 && b.y === 0 ? 1 : CHUNKS
      return Array.from({ length: count }, (_, index): Chunk => {
        const [start, end] = [index / count, (index + 1) / count]
        return {
          from: placeOn(piece, start),
          to: placeOn(piece, end),
          start: piece.start + start * piece.length,
          end: piece.start + end * piece.length,
          widths
        }
      })
    })
  })
}

/** How wide the stroke is at the place nearest `at`, its sides as a path heading `along` has them. */
function nearestSides(
  chunks: readonly Chunk[],
  at: Vector,
  along: Vector,
  reach: number
): StrokeSides | null {
  let nearest: Chunk | null = null
  let part = 0
  let agreement = 0
  let best = reach * reach
  for (const chunk of chunks) {
    const x = chunk.to.x - chunk.from.x
    const y = chunk.to.y - chunk.from.y
    const square = x * x + y * y
    const across = (at.x - chunk.from.x) * x + (at.y - chunk.from.y) * y
    const t = square > 0 ? Math.min(Math.max(across / square, 0), 1) : 0
    const distance = (chunk.from.x + x * t - at.x) ** 2 + (chunk.from.y + y * t - at.y) ** 2
    if (distance > best + SAME_DISTANCE) continue
    // Beside a corner both its sides are as near: the one running the same way is meant.
    const runs = square > 0 ? Math.abs(x * along.x + y * along.y) / Math.sqrt(square) : 0
    if (nearest && distance >= best - SAME_DISTANCE && runs <= agreement) continue
    best = Math.min(distance, best)
    nearest = chunk
    agreement = runs
    part = t
  }
  if (!nearest) return null
  const { from, to, start, end, widths } = nearest
  const distance = start + (end - start) * part
  const ascent = widths.ascent(distance).width
  const descent = widths.descent(distance).width
  const opposed = (to.x - from.x) * along.x + (to.y - from.y) * along.y < 0
  return opposed ? { ascent: descent, descent: ascent } : { ascent, descent }
}

function runSamples(
  run: MeasuredRun,
  chunks: readonly Chunk[],
  count: number,
  reach: number
): WidthKnot[] {
  const step = run.length * INWARD * INWARD
  return run.pieces.flatMap((piece) =>
    Array.from({ length: count + 1 }, (_, index) => index / count).flatMap((part) => {
      const inner = Math.min(Math.max(part, INWARD), 1 - INWARD)
      const before = placeOn(piece, inner - INWARD)
      const after = placeOn(piece, inner + INWARD)
      const along = { x: after.x - before.x, y: after.y - before.y }
      const sides = nearestSides(chunks, placeOn(piece, inner), along, reach)
      if (!sides) return []
      // A segment ends a step before the next one starts, so that a sudden change stays one.
      const last = part === 1 && piece !== run.pieces.at(-1)
      return [{ at: piece.start + part * piece.length - (last ? step : 0), ...sides }]
    })
  )
}

/** The knots that draw all of them within `tolerance`, straight from one to the next. */
function fewerKnots(knots: readonly WidthKnot[], tolerance: number): WidthKnot[] {
  const kept = new Set([0, knots.length - 1])
  const open: [number, number][] = [[0, knots.length - 1]]
  for (let stretch = open.pop(); stretch; stretch = open.pop()) {
    const [from, to] = stretch
    const [a, b] = [knots[from], knots[to]]
    let furthest = -1
    let most = tolerance
    for (let index = from + 1; index < to; index++) {
      const { at, ascent, descent } = knots[index]
      const part = b.at > a.at ? (at - a.at) / (b.at - a.at) : 0
      const off = Math.max(
        Math.abs(a.ascent + (b.ascent - a.ascent) * part - ascent),
        Math.abs(a.descent + (b.descent - a.descent) * part - descent)
      )
      if (off <= most) continue
      most = off
      furthest = index
    }
    if (furthest === -1) continue
    kept.add(furthest)
    open.push([from, furthest], [furthest, to])
  }
  return knots.filter((_, index) => kept.has(index))
}

const alike = (a: StrokeSides, b: StrokeSides) =>
  Math.abs(a.ascent - b.ascent) <= TOLERANCE && Math.abs(a.descent - b.descent) <= TOLERANCE

function withoutRepeats(run: MeasuredRun, knots: WidthKnot[]): WidthKnot[] {
  const [first] = knots
  if (knots.every((knot) => alike(knot, first))) return alike(first, PLAIN_SIDES) ? [] : [first]
  // Around a closed run the widths go on past its start, which a point on both sides would stop.
  return run.closed && alike(first, knots[knots.length - 1]) ? knots.slice(0, -1) : knots
}

/**
 * Width points that make the stroke of `next` as wide everywhere as the stroke of `previous` is at
 * the nearest place on it, for a path with other segments, or more or fewer paths. What lies
 * further than `reach` from every place of `previous` takes its width from what is around it.
 */
export function sampledWidthPoints(
  previous: VectorNetwork,
  next: VectorNetwork,
  points: readonly VariableWidthPoint[],
  reach = Infinity
): VariableWidthPoint[] {
  const chunks = points.length > 0 ? pathChunks(previous, points) : []
  if (chunks.length === 0) return []
  const wanted = Math.floor(MAX_SAMPLES / Math.max(next.segments.length, 1))
  const count = Math.min(Math.max(wanted, 2), SEGMENT_SAMPLES)
  const measured = measuredRuns(next).flatMap((run) => {
    const knots = runSamples(run, chunks, count, reach)
    return knots.length > 0 ? [{ run, knots }] : []
  })
  for (let tolerance = TOLERANCE; ; tolerance *= 2) {
    const placed = measured.flatMap(({ run, knots }) =>
      withoutRepeats(run, fewerKnots(knots, tolerance)).flatMap((knot) => widthPointAt(run, knot))
    )
    // Runs too many for the points a layer may have leave the last of them at an even width.
    if (placed.length <= MAX_WIDTH_POINTS || tolerance > 1e6) {
      return placed.slice(0, MAX_WIDTH_POINTS)
    }
  }
}
