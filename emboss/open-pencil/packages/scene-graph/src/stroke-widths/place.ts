import type { VariableWidthPoint, VectorNetwork } from '../types'
import { PLAIN_SIDES } from './points'
import { widthPointAt } from './profiles'
import { measuredRuns, runDistance } from './runs'

/** How near the place edited a path's end is, in parts of its length, to need no point of its own. */
const AT_END = 1e-3

/**
 * `point` at another place on the path it lies on, each side staying on its side. Null where that
 * place is on another path of the network.
 */
export function movedWidthPoint(
  network: VectorNetwork,
  point: VariableWidthPoint,
  segmentId: number,
  position: number
): VariableWidthPoint | null {
  for (const { pieces } of measuredRuns(network)) {
    const from = pieces.find(({ segment }) => segment === point.segmentId)
    const to = pieces.find(({ segment }) => segment === segmentId)
    if (!from || !to) continue
    return from.forward === to.forward
      ? { ...point, segmentId, position }
      : { segmentId, position, ascent: point.descent, descent: point.ascent }
  }
  return null
}

/** The segments of the path that `segmentId` is part of. */
export function segmentsAlongPath(network: VectorNetwork, segmentId: number): readonly number[] {
  return measuredRuns(network).find(({ segments }) => segments.includes(segmentId))?.segments ?? []
}

/**
 * The points that keep the rest of a path as wide as it is while a first one, at `position` on
 * segment `segmentId`, changes its width there: at both its ends, or half way round a closed one.
 * None where the path has a point already.
 */
export function anchoringWidthPoints(
  network: VectorNetwork,
  points: readonly VariableWidthPoint[],
  segmentId: number,
  position: number
): VariableWidthPoint[] {
  const run = measuredRuns(network).find(({ segments }) => segments.includes(segmentId))
  const at = run && runDistance(run, segmentId, position)
  if (!run || at === undefined || at === null) return []
  if (points.some((point) => run.segments.includes(point.segmentId))) return []
  const anchors = run.closed ? [(at + run.length / 2) % run.length] : [0, run.length]
  return anchors
    .filter((anchor) => Math.abs(anchor - at) > run.length * AT_END)
    .flatMap((anchor) => widthPointAt(run, { at: anchor, ...PLAIN_SIDES }))
}
