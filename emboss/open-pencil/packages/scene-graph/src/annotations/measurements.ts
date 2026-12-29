import { getAxisAlignedWorldBounds } from '../coordinate'
import type { SceneGraph } from '../graph'
import type { Rect } from '../primitives'
import type { LayerMeasurement, MeasurementOffset, MeasurementSide } from './types'

/** Where a measurement is drawn, in page coordinates. */
export interface MeasurementLine {
  /** The axis the distance runs along. */
  axis: 'x' | 'y'
  from: number
  to: number
  /** Where the line sits on the other axis. */
  cross: number
  distance: number
  /** The stretch from the end layer to a line that passes it by, on the end's side. */
  extension: { at: number; from: number; to: number } | null
}

export function measurementAxis(side: MeasurementSide): 'x' | 'y' {
  return side === 'LEFT' || side === 'RIGHT' ? 'x' : 'y'
}

function edge(bounds: Rect, side: MeasurementSide): number {
  switch (side) {
    case 'LEFT':
      return bounds.x
    case 'RIGHT':
      return bounds.x + bounds.width
    case 'TOP':
      return bounds.y
    case 'BOTTOM':
      return bounds.y + bounds.height
  }
}

/** A layer's near and far edge across the measured axis. */
function extent(bounds: Rect, axis: 'x' | 'y'): { start: number; end: number } {
  return axis === 'x'
    ? { start: bounds.y, end: bounds.y + bounds.height }
    : { start: bounds.x, end: bounds.x + bounds.width }
}

function crossAt({ start, end }: { start: number; end: number }, offset: MeasurementOffset) {
  if (offset.type === 'INNER') return (start + end) / 2 + (offset.relative * (end - start)) / 2
  return offset.fixed < 0 ? start + offset.fixed : end + offset.fixed
}

/** The offset that puts a measurement's line at `cross`, a point on the axis it does not measure. */
export function measurementOffsetAt(
  bounds: Rect,
  side: MeasurementSide,
  cross: number
): MeasurementOffset {
  const { start, end } = extent(bounds, measurementAxis(side))
  if (cross < start) return { type: 'OUTER', fixed: cross - start }
  if (cross > end) return { type: 'OUTER', fixed: cross - end }
  const half = (end - start) / 2
  return { type: 'INNER', relative: half === 0 ? 0 : (cross - (start + end) / 2) / half }
}

/** The line between two edges, or null for edges on different axes. */
export function measurementLineBetween(
  from: { bounds: Rect; side: MeasurementSide },
  to: { bounds: Rect; side: MeasurementSide },
  offset: MeasurementOffset
): MeasurementLine | null {
  const axis = measurementAxis(from.side)
  if (axis !== measurementAxis(to.side)) return null
  const cross = crossAt(extent(from.bounds, axis), offset)
  const start = edge(from.bounds, from.side)
  const end = edge(to.bounds, to.side)
  const reach = extent(to.bounds, axis)
  let extension: MeasurementLine['extension'] = null
  if (cross < reach.start) extension = { at: end, from: cross, to: reach.start }
  else if (cross > reach.end) extension = { at: end, from: reach.end, to: cross }
  return { axis, from: start, to: end, cross, distance: Math.abs(end - start), extension }
}

/** Where `measurement` is drawn, or null while a layer it names is gone or on another page. */
export function measurementLine(
  graph: SceneGraph,
  pageId: string,
  { start, end, offset }: LayerMeasurement
): MeasurementLine | null {
  const from = graph.getNode(start.nodeId)
  const to = graph.getNode(end.nodeId)
  if (!from || !to || graph.pageOf(from.id) !== pageId || graph.pageOf(to.id) !== pageId)
    return null
  return measurementLineBetween(
    { bounds: getAxisAlignedWorldBounds(from, graph), side: start.side },
    { bounds: getAxisAlignedWorldBounds(to, graph), side: end.side },
    offset
  )
}

/** The side of `bounds` nearest a point. */
export function nearestSide(bounds: Rect, x: number, y: number): MeasurementSide {
  const distances: Record<MeasurementSide, number> = {
    LEFT: Math.abs(x - bounds.x),
    RIGHT: Math.abs(x - bounds.x - bounds.width),
    TOP: Math.abs(y - bounds.y),
    BOTTOM: Math.abs(y - bounds.y - bounds.height)
  }
  let nearest: MeasurementSide = 'LEFT'
  for (const side of ['RIGHT', 'TOP', 'BOTTOM'] as const)
    if (distances[side] < distances[nearest]) nearest = side
  return nearest
}

/** An id Figma can keep: a session of its own, so it matches no other measurement's. */
export function newMeasurementId(): string {
  const [session] = crypto.getRandomValues(new Uint32Array(1))
  return `${(session >>> 1) + 1}:0`
}
