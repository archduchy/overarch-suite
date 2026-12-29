import { paintShows } from '../paints/shows'
import type { SceneNode, Stroke, VariableWidthPoint } from '../types'
import { hasPlainOutline, type ShapeOutlineFields } from './shape'

/** How far a stroke reaches to each side of its path, in stroke weights. */
export interface StrokeSides {
  /** To the left of the way the path runs, which is above a path drawn left to right. */
  ascent: number
  descent: number
}

/** A stroke at its own weight: half of it on each side. */
export const PLAIN_SIDES: StrokeSides = { ascent: 0.5, descent: 0.5 }

/** The widest a point may set one side, in stroke weights. */
export const MAX_SIDE_WIDTH = 1000

/** The most points a layer's stroke is drawn with. */
export const MAX_WIDTH_POINTS = 1000

const clampSide = (width: number) => Math.min(Math.max(width, 0), MAX_SIDE_WIDTH)

/**
 * The points that say something about the widths along `segmentCount` segments, each within what
 * can be drawn: files and other people's edits may hold points on segments that are gone, or
 * numbers that are none.
 */
export function drawnWidthPoints(
  points: readonly VariableWidthPoint[],
  segmentCount: number
): VariableWidthPoint[] {
  const drawn: VariableWidthPoint[] = []
  for (const { position, ascent, descent, segmentId } of points) {
    if (drawn.length >= MAX_WIDTH_POINTS) break
    if (!Number.isInteger(segmentId) || segmentId < 0 || segmentId >= segmentCount) continue
    if (![position, ascent, descent].every(Number.isFinite)) continue
    drawn.push({
      position: Math.min(Math.max(position, 0), 1),
      ascent: clampSide(ascent),
      descent: clampSide(descent),
      segmentId
    })
  }
  return drawn
}

/** What decides whether a layer's stroke changes width along its path. */
export interface VaryingStrokeLayer extends Partial<
  Pick<SceneNode, 'vectorNetwork' | 'variableWidthPoints'> & ShapeOutlineFields
> {
  type?: string
}

/**
 * Whether `stroke` changes width along the layer's path: a vector, line, or plain shape with width
 * points and no dashes, which Figma does not combine with them.
 */
export function strokeVaries(
  layer: VaryingStrokeLayer,
  stroke: Pick<Stroke, 'dashPattern'>
): boolean {
  if (!layer.variableWidthPoints?.length || (stroke.dashPattern?.length ?? 0) > 0) return false
  if (layer.type === 'LINE') return true
  if (layer.type === 'VECTOR') return (layer.vectorNetwork?.segments.length ?? 0) > 0
  return hasPlainOutline(layer)
}

/** Whether a layer shows a stroke that changes width, which no plain border can draw. */
export function showsVaryingStroke(node: SceneNode): boolean {
  return node.strokes.some((stroke) => paintShows(stroke) && strokeVaries(node, stroke))
}

/** The strokes of a layer that keep their width along its path. */
export function evenStrokes(
  layer: VaryingStrokeLayer,
  strokes: Stroke[] | undefined
): Stroke[] | undefined {
  if (!layer.variableWidthPoints?.length) return strokes
  return strokes?.filter((stroke) => !strokeVaries(layer, stroke))
}

/** The widest a stroke gets along its path, on one side and across both, in stroke weights. */
export interface StrokeWidest {
  side: number
  across: number
}

/** The widest `stroke` gets where it changes width along the layer's path; undefined otherwise. */
export function strokeWidest(
  layer: VaryingStrokeLayer,
  stroke: Pick<Stroke, 'dashPattern'>
): StrokeWidest | undefined {
  return strokeVaries(layer, stroke) ? widestStroke(layer.variableWidthPoints ?? []) : undefined
}

/** The widest a stroke with these points gets. */
export function widestStroke(points: readonly VariableWidthPoint[]): StrokeWidest {
  // A path of the layer that has no point on it keeps the stroke's own weight.
  let side = 0.5
  let across = 1
  for (const { ascent, descent } of points) {
    const up = Number.isFinite(ascent) ? clampSide(ascent) : 0
    const down = Number.isFinite(descent) ? clampSide(descent) : 0
    side = Math.max(side, up, down)
    across = Math.max(across, up + down)
  }
  return { side, across }
}
