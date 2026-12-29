import type { Path } from '@open-pencil/canvaskit'
import type { VectorNetwork } from '@open-pencil/scene-graph'
import { containsByWinding, loopPoints } from '@open-pencil/scene-graph/outline'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { regionPath } from '#core/vector'
import { faceOutlineAt, networkFaces } from '#core/vector/faces'

import { tidyNetwork } from './paths/tidy'
import type { SkiaRenderer } from './renderer/skia'

/** One of the areas that overlapping shapes divide each other into. */
export interface ShapeArea {
  /** Its outline, in the shapes' coordinates. */
  outline: VectorNetwork
  /** The shapes that cover it, by index, lowest first. */
  shapes: number[]
}

/** An area thinner than this is what rounding left between two edges, not a part to pick. */
const SLIVER = 0.01

function isSliver(path: Path): boolean {
  if (path.isEmpty()) return true
  const [left, top, right, bottom] = path.getBounds()
  return right - left < SLIVER || bottom - top < SLIVER
}

function apart(a: Path, b: Path): boolean {
  const [aLeft, aTop, aRight, aBottom] = a.getBounds()
  const [bLeft, bTop, bRight, bBottom] = b.getBounds()
  return aRight <= bLeft || bRight <= aLeft || aBottom <= bTop || bBottom <= aTop
}

/**
 * Says that combining shapes failed, so that nobody takes it for shapes with nothing left of them,
 * which may go.
 */
export const COMBINE_FAILED = 'failed'

/** `a` and `b` combined, or null when hardly anything is left. */
function combined(
  r: SkiaRenderer,
  a: Path,
  b: Path,
  op: 'Intersect' | 'Difference'
): Path | null | typeof COMBINE_FAILED {
  if (apart(a, b)) return op === 'Intersect' ? null : a.copy()
  const result = r.ck.Path.MakeFromOp(a, b, r.ck.PathOp[op])
  if (!result) return COMBINE_FAILED
  if (!isSliver(result)) return result
  result.delete()
  return null
}

/** The separate pieces of an area, each with its holes, as a cross leaves four arms. */
function pieces(network: VectorNetwork): VectorNetwork[] {
  const faces = networkFaces(network)
  return faces.faces.flatMap(({ inside }) => {
    const face = faceOutlineAt(faces, inside, true)
    return face?.filled ? [face.outline] : []
  })
}

/**
 * The areas `shapes`, lowest first, divide each other into: where only one of them is, where two
 * overlap, and so on. An area in several pieces is one area per piece. Where dividing two shapes
 * fails, each keeps the part they share. The shapes stay the caller's.
 */
export function shapeAreas(r: SkiaRenderer, shapes: readonly Path[]): ShapeArea[] {
  let parts: { path: Path; shapes: number[] }[] = []
  for (const [index, shape] of shapes.entries()) {
    let rest: Path | null = isSliver(shape) ? null : shape.copy()
    const next: typeof parts = []
    for (const part of parts) {
      const shared = combined(r, part.path, shape, 'Intersect')
      if (!shared || shared === COMBINE_FAILED) {
        next.push(part)
        continue
      }
      const alone = combined(r, part.path, shape, 'Difference')
      if (alone === COMBINE_FAILED) {
        shared.delete()
        next.push(part)
        continue
      }
      if (alone) next.push({ path: alone, shapes: part.shapes })
      next.push({ path: shared, shapes: [...part.shapes, index] })
      if (rest) {
        const left: ReturnType<typeof combined> = combined(r, rest, part.path, 'Difference')
        if (left !== COMBINE_FAILED) {
          rest.delete()
          rest = left
        }
      }
      part.path.delete()
    }
    if (rest) next.push({ path: rest, shapes: [index] })
    parts = next
  }
  return parts.flatMap(({ path, shapes: covering }) => {
    const network = tidyNetwork(r, path)
    path.delete()
    return pieces(network).map((outline) => ({ outline, shapes: covering }))
  })
}

/** Whether an area's outline encloses a point. */
export function areaContains({ outline }: ShapeArea, point: Vector, tolerance: number): boolean {
  return outline.regions.some(({ loops, windingRule }) =>
    containsByWinding(
      loops.map((loop) => loopPoints(outline, loop, tolerance)),
      windingRule,
      point
    )
  )
}

/** The areas joined into one path, which the caller deletes; null for none, or when one won't join. */
export function joinedAreas(r: SkiaRenderer, areas: readonly ShapeArea[]): Path | null {
  let whole: Path | null = null
  for (const { outline } of areas) {
    for (const region of outline.regions) {
      const path = regionPath(r.ck, outline, region)
      const joined: Path | null = whole && r.ck.Path.MakeFromOp(whole, path, r.ck.PathOp.Union)
      if (!whole) {
        whole = path
        continue
      }
      path.delete()
      whole.delete()
      if (!joined) return null
      whole = joined
    }
  }
  return whole
}

/** What is left of `shape` without `taken`, as a path of its own; null when nothing is. */
export function withoutAreas(
  r: SkiaRenderer,
  shape: Path,
  taken: Path
): VectorNetwork | null | typeof COMBINE_FAILED {
  const left = combined(r, shape, taken, 'Difference')
  if (!left || left === COMBINE_FAILED) return left
  const network = tidyNetwork(r, left)
  left.delete()
  return network
}
