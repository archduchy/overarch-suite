import { cubicPoint } from '../cubic'
import type { Vector } from '../primitives'
import {
  MAX_WIDTH_POINTS,
  pathWidthPoints,
  type PathWidth,
  type StrokeSides
} from '../stroke-widths'
import { timeAtDistance } from '../stroke-widths/cubic'
import { fewerKnots, type WidthKnot } from '../stroke-widths/interpolate'
import { directionAt } from '../stroke-widths/outline'
import { measuredRuns, type MeasuredRun, type StrokePiece } from '../stroke-widths/runs'
import type { VariableWidthPoint, VectorNetwork } from '../types'

/** The light an ink line is drawn for. */
export interface InkLight {
  /** Where it comes from, in degrees clockwise from straight above. */
  from: number
  /** How much heavier the shadow side is than the lit one: 0 for none, 1 for all there is. */
  strength: number
  /** How much of the lit side stays open, from 0 to 1. */
  open: number
}

/** What a line's width follows, beside its weight. */
export interface InkStyle {
  weight: number
  light?: InkLight
  /** How much a corner adds, in weights: a full turn back adds this much. */
  corners?: number
  /** How long the thin ends of an open line are, as shares of its length. */
  taper?: { start: number; end: number }
  /** Widths along each path before all this, as shares of the weight. */
  widths?: readonly PathWidth[]
}

/** How many places of a path are measured, at most. */
const MOST_PLACES = 400

/** How far apart the measured places are, in weights. */
const PLACES_APART = 0.75

/** A turn below this is part of a curve, not a corner. */
const LEAST_TURN = (25 * Math.PI) / 180

/** How far a corner's weight reaches along the line, in weights. */
const CORNER_REACH = 6

/** How far from a corner the line beside it is measured, as a share of the whole. */
const CORNER_STEP = 1e-4

/** How round a path has to be to have an inside, as its area beside the square of its length. */
const HAS_INSIDE = 0.01

/** How much of the way from lit to shaded an opening takes to close. */
const OPENING = 0.25

/** A line thinner than this part of itself is open there. */
const LEAST_LINE = 0.08

/** How far widths may stray from what is measured, in weights. */
const TOLERANCE = 0.02

const clamp = (value: number) => Math.min(Math.max(value, 0), 1)
const eased = (share: number) => share * share * (3 - 2 * share)

const cross = (a: Vector, b: Vector) => a.x * b.y - a.y * b.x

function pieceAt(run: MeasuredRun, distance: number): { piece: StrokePiece; t: number } {
  const piece =
    run.pieces.find(({ start, length }) => distance <= start + length) ??
    run.pieces[run.pieces.length - 1]
  return { piece, t: timeAtDistance(piece.curve, piece.distances, distance - piece.start) }
}

/**
 * Which side of a run is its outside, from 1 for its left as it runs to -1 for its right: a closed path's
 * own, an open one's as if its ends were joined. Near 0 for a straight line, which has none.
 */
function outside(run: MeasuredRun): number {
  const corners = run.pieces.flatMap(({ curve: { p0, p1, p2, p3 } }) => [
    p0,
    cubicPoint(p0, p1, p2, p3, 0.5)
  ])
  const last = run.pieces[run.pieces.length - 1].curve.p3
  const points = [...corners, last]
  let area = 0
  for (const [index, point] of points.entries())
    area += cross(point, points[(index + 1) % points.length]) / 2
  // With y pointing down, a clockwise path has a positive area and its outside on the left.
  return Math.max(-1, Math.min(1, area / (run.length * run.length) / HAS_INSIDE))
}

interface Corner {
  at: number
  /** How sharply it turns, from -1 for back to the left to 1 for back to the right. */
  turn: number
  /** How far along the line on both sides it is felt. */
  reach: number
}

function cornersOf(run: MeasuredRun, weight: number): Corner[] {
  const { pieces } = run
  const corners = pieces.flatMap((piece, index): Omit<Corner, 'reach'>[] => {
    if (index === 0 && !run.closed) return []
    const before = pieces[(index + pieces.length - 1) % pieces.length]
    const into = directionAt(before, 1)
    const out = directionAt(piece, 0)
    const turn = Math.atan2(cross(into, out), into.x * out.x + into.y * out.y)
    return Math.abs(turn) > LEAST_TURN ? [{ at: piece.start, turn: turn / Math.PI }] : []
  })
  return corners.map((corner) => {
    let reach = weight * CORNER_REACH
    for (const other of corners)
      if (other !== corner) reach = Math.min(reach, alongFrom(run, other.at, corner.at) / 2)
    return { ...corner, reach }
  })
}

/** How far apart two places of a run are along it, the shorter way round a closed one. */
function alongFrom({ closed, length }: MeasuredRun, a: number, b: number): number {
  const away = Math.abs(a - b)
  return closed ? Math.min(away, length - away) : away
}

/** How wide the light leaves a line there, in weights. */
function litWidth(light: InkLight, facing: number): number {
  const width = 1 - light.strength * facing * 0.85
  if (light.open <= 0) return width
  const opens = 1 - light.open * 1.2
  const left = eased(clamp((opens + OPENING - facing) / OPENING))
  return left < LEAST_LINE ? 0 : width * left
}

/** The widths along one run as `stops` have them, half the weight on each side without any. */
function givenSides(stops: readonly PathWidth[], position: number): StrokeSides {
  if (stops.length === 0) return { ascent: 0.5, descent: 0.5 }
  const after = stops.findIndex((stop) => stop.position >= position)
  if (after === 0) return stops[0]
  if (after === -1) return stops[stops.length - 1]
  const [a, b] = [stops[after - 1], stops[after]]
  const share = eased((position - a.position) / (b.position - a.position || 1))
  return {
    ascent: a.ascent + (b.ascent - a.ascent) * share,
    descent: a.descent + (b.descent - a.descent) * share
  }
}

function measuredPlaces(run: MeasuredRun, corners: readonly Corner[], weight: number): number[] {
  const count = Math.min(MOST_PLACES, Math.max(8, Math.ceil(run.length / (weight * PLACES_APART))))
  const even = Array.from({ length: count + 1 }, (_, index) => (index / count) * run.length)
  // Just before and after a corner the line faces other ways.
  const step = run.length * CORNER_STEP
  const around = corners.flatMap(({ at }) =>
    at === 0 ? [step, run.length - step] : [at - step, at, at + step]
  )
  return [...even, ...around].toSorted((a, b) => a - b)
}

function runInk(run: MeasuredRun, path: number, style: InkStyle): WidthKnot[] {
  const { light, taper, weight } = style
  const corners = cornersOf(run, weight)
  const side = outside(run)
  const angle = ((light?.from ?? 0) * Math.PI) / 180
  const toLight = { x: Math.sin(angle), y: -Math.cos(angle) }
  const stops = (style.widths ?? [])
    .filter((stop) => stop.path === undefined || stop.path === path)
    .toSorted((a, b) => a.position - b.position)
  const litAt = (at: number) => {
    if (!light) return 1
    const { piece, t } = pieceAt(run, at)
    const along = directionAt(piece, t)
    const length = Math.hypot(along.x, along.y) || 1
    // The left of a path that runs right is above it.
    return litWidth(light, (side * (along.y * toLight.x - along.x * toLight.y)) / length)
  }
  const step = run.length * CORNER_STEP
  /** The line is as wide going into a corner as out of it, or its edges would not meet. */
  const heaviest = new Map(
    corners.map((corner) => {
      const before = corner.at === 0 ? run.length - step : corner.at - step
      return [corner, Math.max(litAt(before), litAt(corner.at + step))]
    })
  )
  return measuredPlaces(run, corners, weight).map((at) => {
    let width = litAt(at)
    const pooled = { ascent: 0, descent: 0 }
    for (const corner of corners) {
      const near = eased(clamp(1 - alongFrom(run, at, corner.at) / corner.reach))
      if (near === 0) continue
      width += ((heaviest.get(corner) ?? width) - width) * near
      // Ink gathers on the inside of a turn, which leaves the outside a clean corner.
      const pool = (style.corners ?? 0) * Math.abs(corner.turn) * near * near
      pooled[corner.turn > 0 ? 'descent' : 'ascent'] += pool
    }
    if (taper && !run.closed) {
      const position = at / run.length
      if (taper.start > 0) width *= Math.sqrt(eased(clamp(position / taper.start)))
      if (taper.end > 0) width *= Math.sqrt(eased(clamp((1 - position) / taper.end)))
    }
    const { ascent, descent } = givenSides(stops, at / run.length)
    return {
      at,
      ascent: (ascent + pooled.ascent) * width,
      descent: (descent + pooled.descent) * width
    }
  })
}

/**
 * The width points of a line inked by hand: heavy on the side away from the light and at corners,
 * thin or open towards the light, with pointed ends.
 */
export function inkWidthPoints(network: VectorNetwork, style: InkStyle): VariableWidthPoint[] {
  const runs = measuredRuns(network).map((run, path) => ({ run, knots: runInk(run, path, style) }))
  for (let tolerance = TOLERANCE; ; tolerance *= 2) {
    const widths = runs.flatMap(({ run, knots }, path) =>
      fewerKnots(knots, tolerance).map(({ at, ascent, descent }): PathWidth => ({
        position: at / run.length,
        ascent,
        descent,
        path
      }))
    )
    if (widths.length <= MAX_WIDTH_POINTS || tolerance > 100)
      return pathWidthPoints(network, widths.slice(0, MAX_WIDTH_POINTS))
  }
}

/** Where each vertex of a network lies along the path that runs through it. */
export function vertexPlaces(
  network: VectorNetwork
): Map<number, Pick<PathWidth, 'path' | 'position'>> {
  const places = new Map<number, Pick<PathWidth, 'path' | 'position'>>()
  for (const [path, { pieces, length, closed, ends }] of measuredRuns(network).entries()) {
    for (const { vertex, start } of pieces)
      if (vertex !== null) places.set(vertex, { path, position: length > 0 ? start / length : 0 })
    if (!closed) places.set(ends[1], { path, position: 1 })
  }
  return places
}
