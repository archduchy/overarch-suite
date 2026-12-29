import { appendAll } from '@open-pencil/std/arrays'

import type { PathSink } from '../paths/sink'
import type { Vector } from '../primitives'
import type { StrokeCap, StrokeJoin, VariableWidthPoint, VectorNetwork } from '../types'
import {
  addContour,
  capParts,
  cornerParts,
  isInside,
  leftOf,
  linePart,
  moved,
  reversedParts,
  type Corner,
  type OutlinePart
} from './contour'
import { cubicAcceleration, cubicVelocity, distanceAtTime, timeAtDistance } from './cubic'
import { bandParts, cutAtEnd, cutAtStart, sideBand, type SideStart } from './inner'
import { runWidths, type RunWidths, type SideWidth, type WidthKnot } from './interpolate'
import { drawnWidthPoints, PLAIN_SIDES } from './points'
import {
  measuredRuns,
  runDistance,
  type CornerRadii,
  type MeasuredRun,
  type StrokePiece
} from './runs'

/** What an outline is drawn with beside the path and its width points. */
export interface WidthOutlineStyle {
  weight: number
  cap: StrokeCap
  join: StrokeJoin
  miterLimit: number
  /** Rounds corners between straight segments. */
  cornerRadii?: CornerRadii
}

/** How often a stretch of curve is halved at most before it is drawn as it is. */
const MAX_HALVINGS = 7

/** How far along a curve the direction is read where the curve starts or ends without speed. */
const NUDGE = 1e-3

/** One side of the stroke at a point of a piece, and how it moves as the curve goes on. */
interface OffsetPoint {
  at: Vector
  velocity: Vector
}

const STILL: Vector = { x: 0, y: 0 }

type SideAt = (distance: number) => SideWidth

/** The way a piece runs at `t`, also where a handle without length leaves the curve no speed. */
export function directionAt({ curve }: StrokePiece, t: number): Vector {
  const reach = Math.hypot(curve.p3.x - curve.p0.x, curve.p3.y - curve.p0.y) + 1e-9
  for (const at of [t, t < 0.5 ? t + NUDGE : t - NUDGE]) {
    const { x, y } = cubicVelocity(curve, at)
    const pace = Math.hypot(x, y)
    if (pace > reach * 1e-6) return { x: x / pace, y: y / pace }
  }
  const { p0, p3 } = curve
  return reach > 2e-9 ? { x: (p3.x - p0.x) / reach, y: (p3.y - p0.y) / reach } : { x: 1, y: 0 }
}

function pointAt({ curve: { p0, p1, p2, p3 } }: StrokePiece, t: number): Vector {
  const u = 1 - t
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y
  }
}

/**
 * The side `width` across from the path at `t`. With the path's direction T, its left N, its
 * bend k, and the width w, the side is P + wN, and moves by (1 + kw)T + w'N per unit of path.
 */
function offsetAt(piece: StrokePiece, t: number, side: 1 | -1, widthAt: SideAt, distance: number) {
  const { width, slope } = widthAt(distance)
  const direction = directionAt(piece, t)
  const left = leftOf(direction)
  const at = moved(pointAt(piece, t), left, side * width)
  const { x, y } = cubicVelocity(piece.curve, t)
  const pace = Math.hypot(x, y)
  const bend = cubicAcceleration(piece.curve, t)
  const turning = pace > 1e-9 ? (direction.x * bend.y - direction.y * bend.x) / pace : 0
  const along = pace + side * width * turning
  const across = side * slope * pace
  const velocity = {
    x: direction.x * along + left.x * across,
    y: direction.y * along + left.y * across
  }
  return Number.isFinite(velocity.x) && Number.isFinite(velocity.y)
    ? { at, velocity }
    : { at, velocity: { x, y } }
}

function hermitePart(a: OffsetPoint, b: OffsetPoint, span: number): OutlinePart {
  const third = span / 3
  return {
    p0: a.at,
    p1: moved(a.at, a.velocity, third),
    p2: moved(b.at, b.velocity, -third),
    p3: b.at,
    straight: false
  }
}

const distanceBetween = (a: Vector, b: Vector) => Math.hypot(b.x - a.x, b.y - a.y)

/** Whether a part never leaves the line between its ends. */
function runsStraight({ p0, p1, p2, p3 }: OutlinePart, tolerance: number): boolean {
  const length = distanceBetween(p0, p3)
  if (length <= tolerance) return true
  const off = ({ x, y }: Vector) =>
    Math.abs((x - p0.x) * (p3.y - p0.y) - (y - p0.y) * (p3.x - p0.x)) / length
  const along = ({ x, y }: Vector) =>
    ((x - p0.x) * (p3.x - p0.x) + (y - p0.y) * (p3.y - p0.y)) / length
  return [p1, p2].every(
    (point) => off(point) <= tolerance / 4 && along(point) >= 0 && along(point) <= length
  )
}

/** One side along a piece, in curves that stay within `tolerance` of it. */
function sideParts(
  piece: StrokePiece,
  side: 1 | -1,
  widthAt: SideAt,
  knots: readonly number[],
  tolerance: number
): OutlinePart[] {
  const parts: OutlinePart[] = []
  const at = (t: number) =>
    offsetAt(piece, t, side, widthAt, piece.start + distanceAtTime(piece.curve, piece.distances, t))
  const add = (from: number, a: OffsetPoint, to: number, b: OffsetPoint, halvings: number) => {
    const middle = (from + to) / 2
    const m = at(middle)
    const part = hermitePart(a, b, to - from)
    const { p0, p1, p2, p3 } = part
    const drawn = {
      x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8,
      y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8
    }
    if (distanceBetween(drawn, m.at) <= tolerance) {
      parts.push(runsStraight(part, tolerance) ? linePart(a.at, b.at) : part)
    } else if (halvings >= MAX_HALVINGS) {
      // Around a cusp no short curve fits, so the side goes from point to point.
      parts.push(linePart(a.at, m.at), linePart(m.at, b.at))
    } else {
      add(from, a, middle, m, halvings + 1)
      add(middle, m, to, b, halvings + 1)
    }
  }
  const inside = knots.filter(
    (knot) =>
      knot > piece.start + piece.length * 1e-6 && knot < piece.start + piece.length * (1 - 1e-6)
  )
  const stops = [
    0,
    ...inside.map((knot) => timeAtDistance(piece.curve, piece.distances, knot - piece.start)),
    1
  ]
  for (let index = 1; index < stops.length; index++) {
    const from = stops[index - 1]
    const to = stops[index]
    if (!(to > from)) continue
    const middle = (from + to) / 2
    const [a, m, b] = [at(from), at(middle), at(to)]
    if (runsStraight(hermitePart(a, b, to - from), tolerance)) add(from, a, to, b, 0)
    else {
      // Halved first, so a side that bends both ways about its middle is not taken for a simple one.
      add(from, a, middle, m, 1)
      add(middle, m, to, b, 1)
    }
  }
  return parts
}

function sideOutline(
  run: MeasuredRun,
  side: 1 | -1,
  widths: RunWidths,
  style: WidthOutlineStyle,
  coarseness: number,
  joinAt: (vertex: number | null) => StrokeJoin
): OutlinePart[] {
  const { weight, miterLimit } = style
  const own = side === 1 ? widths.ascent : widths.descent
  const widthAt: SideAt = (distance) => {
    const { width, slope } = own(distance)
    return { width: width * weight, slope: slope * weight }
  }
  const tolerance = Math.min(0.02, Math.max(1e-4, weight * 0.005)) * coarseness
  const { pieces } = run
  // The corner each piece starts at, where another leads to it.
  const corners = pieces.map((piece, index): Corner | null => {
    const before = index > 0 || run.closed ? pieces.at(index - 1) : undefined
    return before
      ? { at: piece.curve.p0, arriving: directionAt(before, 1), leaving: directionAt(piece, 0) }
      : null
  })
  /** How a piece leaves the corner at its start, or its end where `way` is -1. */
  const leaving = (piece: StrokePiece, along: Vector, way: 1 | -1): SideStart => {
    const end = piece.start + piece.length
    let wide = Math.max(widthAt(piece.start).width, widthAt(end).width)
    for (const knot of widths.knots) {
      if (knot > piece.start && knot < end) wide = Math.max(wide, widthAt(knot).width)
    }
    return { along: moved(STILL, along, way), out: moved(STILL, leftOf(along), side), wide }
  }
  const parts: OutlinePart[] = []
  for (const [index, piece] of pieces.entries()) {
    const { curve, start, vertex } = piece
    const next = (index + 1) % pieces.length
    const [first, last] = [corners[index], corners[next]]
    const edge = sideParts(piece, side, widthAt, widths.knots, tolerance)
    let band = sideBand(curve.p0, edge, curve.p3)
    const turnsIn = first !== null && isInside(first, side)
    if (first && turnsIn) {
      const before = pieces.at(index - 1) ?? piece
      band = cutAtStart(band, reversedParts([railOf(before)])[0], leaving(piece, first.leaving, 1))
    } else if (first) {
      const arrived = widthAt(index > 0 ? start : run.length).width
      const turn = [arrived, widthAt(start).width] as const
      appendAll(parts, cornerParts(first, side, turn, joinAt(vertex), miterLimit))
    }
    const endsIn = last !== null && isInside(last, side)
    if (last && endsIn) {
      band = cutAtEnd(band, railOf(pieces[next]), leaving(piece, last.arriving, -1))
    }
    appendAll(parts, bandParts(band, edge, turnsIn, endsIn))
  }
  return parts
}

/** The path of a piece, as a part of an outline. */
function railOf({ curve }: StrokePiece): OutlinePart {
  const { p0, p1, p2, p3 } = curve
  const line = linePart(p0, p3)
  const near = (a: Vector, b: Vector) => distanceBetween(a, b) < 1e-9
  return near(p1, line.p1) && near(p2, line.p2) ? line : { ...curve, straight: false }
}

/** The width points of `run`, measured along it and with their sides as it travels. */
export function runKnots(run: MeasuredRun, points: readonly VariableWidthPoint[]): WidthKnot[] {
  const forward = new Map(run.pieces.map((piece) => [piece.segment, piece.forward]))
  return points.flatMap(({ segmentId, position, ascent, descent }) => {
    const at = runDistance(run, segmentId, position)
    if (at === null) return []
    return [
      forward.get(segmentId) === false
        ? { at, ascent: descent, descent: ascent }
        : { at, ascent, descent }
    ]
  })
}

export interface WidthOutlineOptions {
  /** Draws only the runs it returns true for. */
  include?: (run: MeasuredRun) => boolean
  /**
   * Reaches as far on both sides as the stroke is wide in all, for a stroke that a region's edge
   * then cuts to its inside or outside.
   */
  bothSides?: boolean
  /** How many times further than usual the outline may stray from the stroke's edges. */
  coarseness?: number
}

/**
 * Writes the outline of a stroke that changes width along `network`, for nonzero winding to fill.
 * Paths without a point on them get the stroke's own weight.
 */
export function addWidthOutline(
  sink: PathSink,
  network: VectorNetwork,
  points: readonly VariableWidthPoint[],
  style: WidthOutlineStyle,
  { include, bothSides = false, coarseness = 1 }: WidthOutlineOptions = {}
): void {
  if (!(style.weight > 0) || !Number.isFinite(style.weight)) return
  const drawn = drawnWidthPoints(points, network.segments.length)
  const across = (knot: WidthKnot) => {
    const whole = knot.ascent + knot.descent
    return { at: knot.at, ascent: whole, descent: whole }
  }
  const joinOf = (vertex: number | null): StrokeJoin => {
    const own = vertex === null ? undefined : network.vertices[vertex].strokeJoin
    return own === 'MITER' || own === 'ROUND' || own === 'BEVEL' ? own : style.join
  }
  for (const run of measuredRuns(network, style.cornerRadii)) {
    if (include && !include(run)) continue
    const knots = runKnots(run, drawn)
    const widths = bothSides
      ? runWidths(knots.map(across), run.length, run.closed, { ascent: 1, descent: 1 })
      : runWidths(knots, run.length, run.closed, PLAIN_SIDES)
    const left = sideOutline(run, 1, widths, style, coarseness, joinOf)
    const right = reversedParts(sideOutline(run, -1, widths, style, coarseness, joinOf))
    if (run.closed) {
      addContour(sink, left)
      addContour(sink, right)
      continue
    }
    const first = run.pieces[0]
    const last = run.pieces[run.pieces.length - 1]
    const back = directionAt(first, 0)
    addContour(sink, [
      ...left,
      ...capParts(
        left[left.length - 1].p3,
        right[0].p0,
        directionAt(last, 1),
        capOf(network, run.ends[1], style.cap)
      ),
      ...right,
      ...capParts(
        right[right.length - 1].p3,
        left[0].p0,
        { x: -back.x, y: -back.y },
        capOf(network, run.ends[0], style.cap)
      )
    ])
  }
}

/** An end's cap: the vertex's own, or the stroke's. Figma takes the head off an arrow. */
function capOf(network: VectorNetwork, vertex: number, cap: StrokeCap): StrokeCap {
  const own = network.vertices[vertex].strokeCap ?? cap
  return own === 'ROUND' || own === 'SQUARE' ? own : 'NONE'
}
