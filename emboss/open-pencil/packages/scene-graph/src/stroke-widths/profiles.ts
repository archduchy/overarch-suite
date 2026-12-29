import type { VariableWidthPoint, VectorNetwork } from '../types'
import { runWidths, type WidthKnot } from './interpolate'
import { runKnots } from './outline'
import { drawnWidthPoints, PLAIN_SIDES, type StrokeSides } from './points'
import { measuredRuns, placeAtDistance, runDistance, type MeasuredRun } from './runs'

/** The shapes a stroke's width can take from one end of a path to the other, as Figma names them. */
export const WIDTH_PROFILES = [
  'UNIFORM',
  'WEDGE',
  'TAPER',
  'QUARTER_TAPER',
  'EYE',
  'MIRRORED_TAPER'
] as const

export type WidthProfile = (typeof WIDTH_PROFILES)[number]

/** A width somewhere along a path: how far along, from 0 to 1, and the part of the full width. */
export interface WidthStop {
  position: number
  width: number
}

/** Each profile's widths along a path, measured from Figma's own. */
export const WIDTH_PROFILE_STOPS: Readonly<Record<WidthProfile, readonly WidthStop[]>> = {
  UNIFORM: [],
  WEDGE: [
    { position: 0, width: 1 },
    { position: 1, width: 0 }
  ],
  TAPER: [
    { position: 0, width: 1 },
    { position: 1, width: 0.25 }
  ],
  QUARTER_TAPER: [
    { position: 0, width: 0.25 },
    { position: 0.25, width: 1 },
    { position: 1, width: 0.25 }
  ],
  EYE: [
    { position: 0, width: 0 },
    { position: 0.5, width: 1 },
    { position: 1, width: 0 }
  ],
  MIRRORED_TAPER: [
    { position: 0, width: 0.25 },
    { position: 0.5, width: 1 },
    { position: 1, width: 0.25 }
  ]
}

/** How far a point may be from its profile's place and width and still be it: files round both. */
const PROFILE_TOLERANCE = 0.005

/**
 * Whether a path can have a width profile: it has one stroke run after another and no place where
 * three or more segments meet, as Figma refuses those.
 */
export function canVaryWidth(network: Pick<VectorNetwork, 'segments'> | null): boolean {
  if (!network || network.segments.length === 0) return false
  const meetings = new Map<number, number>()
  for (const { start, end } of network.segments) {
    for (const vertex of [start, end]) {
      const count = (meetings.get(vertex) ?? 0) + 1
      if (count > 2) return false
      meetings.set(vertex, count)
    }
  }
  return true
}

/** A width along a run as the points of the segment it lies on: one, or none on a run without segments. */
export function widthPointAt(
  run: MeasuredRun,
  { at, ascent, descent }: WidthKnot
): VariableWidthPoint[] {
  const place = placeAtDistance(run, at)
  if (!place) return []
  const { segment: segmentId, position, forward } = place
  return [
    forward
      ? { position, ascent, descent, segmentId }
      : { position, ascent: descent, descent: ascent, segmentId }
  ]
}

/** Width points that give every path of `network` the same widths from its start to its end. */
export function widthPointsAlong(
  network: VectorNetwork,
  stops: readonly WidthStop[]
): VariableWidthPoint[] {
  return measuredRuns(network).flatMap((run) =>
    stops.flatMap(({ position, width }) =>
      widthPointAt(run, { at: position * run.length, ascent: width / 2, descent: width / 2 })
    )
  )
}

/** The width points of a profile along `network`, or of the profile turned end to end. */
export function profileWidthPoints(
  network: VectorNetwork,
  profile: WidthProfile,
  flipped = false
): VariableWidthPoint[] {
  const stops = WIDTH_PROFILE_STOPS[profile]
  return widthPointsAlong(network, flipped ? flippedStops(stops) : stops)
}

function flippedStops(stops: readonly WidthStop[]): WidthStop[] {
  return stops.map(({ position, width }) => ({ position: 1 - position, width })).toReversed()
}

/** The points turned end to end along each path, each side staying on its side. */
export function flippedWidthPoints(
  network: VectorNetwork,
  points: readonly VariableWidthPoint[]
): VariableWidthPoint[] {
  const drawn = drawnWidthPoints(points, network.segments.length)
  return measuredRuns(network).flatMap((run) =>
    runKnots(run, drawn)
      .map((knot) => ({ ...knot, at: run.length - knot.at }))
      .toSorted((a, b) => a.at - b.at)
      .flatMap((knot) => widthPointAt(run, knot))
  )
}

/** The widths of each path of `network`, its points in order from its start. */
export function widthStops(
  network: VectorNetwork,
  points: readonly VariableWidthPoint[]
): (StrokeSides & { position: number })[][] {
  const drawn = drawnWidthPoints(points, network.segments.length)
  return measuredRuns(network).map((run) =>
    runKnots(run, drawn)
      .map(({ at, ascent, descent }) => ({ position: at / run.length, ascent, descent }))
      .toSorted((a, b) => a.position - b.position)
  )
}

/** A width along one of a layer's paths, or along all of them when it names none. */
export interface PathWidth extends StrokeSides {
  position: number
  path?: number
}

/** The width points that draw `widths`, the paths counted as {@link widthStops} lists them. */
export function pathWidthPoints(
  network: VectorNetwork,
  widths: readonly PathWidth[]
): VariableWidthPoint[] {
  return measuredRuns(network).flatMap((run, index) =>
    widths.flatMap(({ position, ascent, descent, path }) =>
      path === undefined || path === index
        ? widthPointAt(run, { at: position * run.length, ascent, descent })
        : []
    )
  )
}

/** The profile a layer's width points draw, and whether it runs from end to start. */
export interface DrawnWidthProfile {
  profile: WidthProfile | 'CUSTOM'
  flipped: boolean
}

/** Which profile `points` draw along `network`, or `CUSTOM` for any other widths. */
export function drawnWidthProfile(
  network: VectorNetwork,
  points: readonly VariableWidthPoint[]
): DrawnWidthProfile {
  const paths = widthStops(network, points)
  if (paths.every((stops) => stops.length === 0)) return { profile: 'UNIFORM', flipped: false }
  const draws = (expected: readonly WidthStop[]) =>
    paths.every(
      (stops) =>
        stops.length === expected.length &&
        stops.every(({ position, ascent, descent }, index) => {
          const { position: place, width } = expected[index]
          return [position - place, ascent - width / 2, descent - width / 2].every(
            (difference) => Math.abs(difference) <= PROFILE_TOLERANCE
          )
        })
    )
  for (const profile of WIDTH_PROFILES) {
    const stops = WIDTH_PROFILE_STOPS[profile]
    if (draws(stops)) return { profile, flipped: false }
    if (draws(flippedStops(stops))) return { profile, flipped: true }
  }
  return { profile: 'CUSTOM', flipped: false }
}

/**
 * How wide the stroke is at `position` on segment `segmentId`, its sides as the segment runs. Null
 * where the network has no such segment to stroke.
 */
export function widthOnSegment(
  network: VectorNetwork,
  points: readonly VariableWidthPoint[],
  segmentId: number,
  position: number
): StrokeSides | null {
  for (const run of measuredRuns(network)) {
    const at = runDistance(run, segmentId, position)
    if (at === null) continue
    const knots = runKnots(run, drawnWidthPoints(points, network.segments.length))
    const widths = runWidths(knots, run.length, run.closed, PLAIN_SIDES)
    const ascent = widths.ascent(at).width
    const descent = widths.descent(at).width
    const forward = run.pieces.find((piece) => piece.segment === segmentId)?.forward ?? true
    return forward ? { ascent, descent } : { ascent: descent, descent: ascent }
  }
  return null
}

/**
 * The points carried over to a path redrawn as `next`, each as far along as it was: for a change
 * that keeps the paths but not their segments. None when the paths no longer match one to one.
 */
export function refittedWidthPoints(
  previous: VectorNetwork,
  next: VectorNetwork,
  points: readonly VariableWidthPoint[]
): VariableWidthPoint[] {
  const before = widthStops(previous, points)
  const runs = measuredRuns(next)
  if (runs.length !== before.length) return []
  return runs.flatMap((run, index) =>
    before[index].flatMap(({ position, ascent, descent }) =>
      widthPointAt(run, { at: position * run.length, ascent, descent })
    )
  )
}
