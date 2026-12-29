import type { Path } from '@open-pencil/canvaskit'
import type { SceneNode, Stroke } from '@open-pencil/scene-graph'
import { vectorStrokeMode } from '@open-pencil/scene-graph/geometry'
import { replayOutline } from '@open-pencil/scene-graph/paths'
import type { PolygonOutlineCommand } from '@open-pencil/scene-graph/polygon'
import {
  varyingStrokeOutline,
  type VaryingStrokeOutline
} from '@open-pencil/scene-graph/stroke-widths'

import { unitedOutline } from '#core/canvas/paths/union'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'

import { cutsInTime } from './cut-cost'

// Strokes that change width along their path (`strokeVaries`) are drawn as filled outlines.

function outlinePath(r: SkiaRenderer, ...outlines: PolygonOutlineCommand[][]): Path {
  const builder = new r.ck.PathBuilder()
  for (const commands of outlines) replayOutline(commands, builder)
  return builder.detachAndDelete()
}

/** How much coarser an outline is drawn when Skia would take too long to cut the exact one. */
const COARSER = 10

/** The stroke's outline, coarser where Skia could not cut it in time; null where not even that. */
function cuttableOutline(node: SceneNode, stroke: Stroke): VaryingStrokeOutline | null {
  for (const coarseness of [1, COARSER]) {
    const outline = varyingStrokeOutline(node, stroke, coarseness)
    if (cutsInTime([...outline.centred, ...outline.sided])) return outline
  }
  return null
}

/**
 * Calls `use` with what cuts a stroke to its side: the closed regions of a vector, or a shape's own
 * outline, and with the area they cover together, null when there is none.
 */
export function withStrokeSides<T>(
  r: SkiaRenderer,
  node: SceneNode,
  use: (closed: Path[], inside: () => Path | null) => T
): T {
  if (node.type === 'VECTOR') {
    const closed = r.getVectorPaths(node)?.slice(0, node.vectorNetwork?.regions.length ?? 0) ?? []
    return use(closed, () => unitedOutline(r, `${node.id}|inside-stroke`, closed))
  }
  const shape = r.makeNodeShapePath(node)
  try {
    return use([shape], () => shape)
  } finally {
    shape.delete()
  }
}

/**
 * The area a stroke of changing width paints, which the caller deletes: for one inside or outside
 * the layer's regions, the side of their edges it lies on. Null for a stroke so tangled that
 * cutting it, or uniting it with anything, would keep the app busy for too long.
 */
export function varyingStrokeArea(r: SkiaRenderer, node: SceneNode, stroke: Stroke): Path | null {
  const outline = cuttableOutline(node, stroke)
  if (!outline) return null
  const { centred, sided } = outline
  const area = outlinePath(r, centred)
  if (sided.length === 0) return area
  const band = outlinePath(r, sided)
  const { Difference, Intersect, Union } = r.ck.PathOp
  const kept = withStrokeSides(r, node, (_, regions) => {
    const inside = regions()
    const op = stroke.align === 'INSIDE' ? Intersect : Difference
    return inside && r.ck.Path.MakeFromOp(band, inside, op)
  })
  // Skia fails to cut some degenerate paths; the band on both sides of the edge is still a stroke.
  const cut = kept ?? band
  const whole = centred.length > 0 ? r.ck.Path.MakeFromOp(area, cut, Union) : null
  if (whole || centred.length === 0) {
    area.delete()
    if (cut !== band) band.delete()
    if (!whole) return cut
    cut.delete()
    return whole
  }
  if (cut !== band) cut.delete()
  band.delete()
  const both = outlinePath(r, centred, sided)
  area.delete()
  return both
}

/** The band of a stroke of changing width before its regions cut it, which the caller deletes. */
export function varyingStrokeBand(r: SkiaRenderer, node: SceneNode, stroke: Stroke): Path {
  const { centred, sided } = varyingStrokeOutline(node, stroke)
  return outlinePath(r, centred, sided)
}

/**
 * What a stroke of changing width is drawn with, kept with the layer's other paths until they are
 * built again: its part centred on open paths, and its band on both sides of the regions it lies
 * inside or outside. Drawing clips the band, as cutting an intricate path takes Skia far longer.
 */
export function varyingStrokePaths(
  r: SkiaRenderer,
  node: SceneNode,
  stroke: Stroke
): Record<'centred' | 'band', Path[]> {
  const cap = stroke.cap ?? node.strokeCap
  const join = stroke.join ?? node.strokeJoin
  // A line or shape has no path to be built again for when its size changes. A fill or a saved
  // outline changes whether a vector's corners are rounded.
  const shape = node.vectorNetwork
    ? vectorStrokeMode(node, node.vectorNetwork, stroke, 'NONE')
    : `${node.type}|${node.width}x${node.height}|${node.pointCount}|${node.starInnerRadius}`
  const key = `${node.id}|widths|${stroke.weight}|${stroke.align}|${cap}|${join}|${node.strokeMiterLimit}|${node.cornerRadius}|${shape}`
  const { strokeOutline } = r.nodePaths
  let centred = strokeOutline.get(key)
  let band = strokeOutline.get(`${key}|band`)
  if (!centred || !band) {
    const outline = varyingStrokeOutline(node, stroke)
    const paths = (commands: PolygonOutlineCommand[]) =>
      commands.length > 0 ? [outlinePath(r, commands)] : []
    centred = paths(outline.centred)
    band = paths(outline.sided)
    r.nodePaths.store(strokeOutline, key, centred)
    r.nodePaths.store(strokeOutline, `${key}|band`, band)
  }
  return { centred, band }
}
