import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { nodeCornerRadii } from '@open-pencil/scene-graph/corners'
import {
  transformedRectBounds,
  visualBoundsToRect,
  type VisualBounds
} from '@open-pencil/scene-graph/geometry'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import { clipsChildren } from '@open-pencil/scene-graph/node-defaults'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

/** How far off a matrix may be from a plain turn, or a length from another, and count as it. */
const TOLERANCE = 0.001
/** Clipping under half a pixel cannot be seen. */
const VISIBLE_CUT = 0.5

/** Where Roblox puts a layer: an upright box turned about its middle. */
export interface Placement {
  box: Rect
  rotation: number
  /** Mirrored left to right before it is turned, which Roblox cannot show. */
  mirrored: boolean
}

/** The box and turn that put a layer where the design has it; null when it is slanted. */
export function placementOf(graph: SceneGraph, node: SceneNode): Placement | null {
  const world = getWorldMatrix(node, graph)
  const [a, b, , c, d] = world
  const square = Math.abs(Math.hypot(a, c) - 1) < TOLERANCE && Math.abs(a * b + c * d) < TOLERANCE
  if (!square || Math.abs(Math.hypot(b, d) - 1) > TOLERANCE) return null
  const mirrored = a * d - b * c < 0
  const middle = Matrix.mapPoint(world, { x: node.width / 2, y: node.height / 2 })
  const degrees = (Math.atan2(mirrored ? -c : c, mirrored ? -a : a) * 180) / Math.PI
  return {
    box: {
      x: middle.x - node.width / 2,
      y: middle.y - node.height / 2,
      width: node.width,
      height: node.height
    },
    rotation: Math.abs(degrees) < TOLERANCE ? 0 : degrees,
    mirrored
  }
}

export function rectOf({ minX, minY, maxX, maxY }: VisualBounds): Rect {
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function boundsOf({ x, y, width, height }: Rect): VisualBounds {
  return { minX: x, minY: y, maxX: x + width, maxY: y + height }
}

export function sameRect(a: Rect, b: Rect, tolerance = VISIBLE_CUT / 10): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  )
}

export function overlaps(a: VisualBounds, b: VisualBounds): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
}

export function sticksOut(inner: VisualBounds, outer: VisualBounds): boolean {
  return (
    inner.minX < outer.minX - VISIBLE_CUT ||
    inner.minY < outer.minY - VISIBLE_CUT ||
    inner.maxX > outer.maxX + VISIBLE_CUT ||
    inner.maxY > outer.maxY + VISIBLE_CUT
  )
}

/** A frame that clips what it holds, as the layers inside it see it. */
export interface Clip {
  bounds: VisualBounds
  /** The radii of its corners, clockwise from the top left. */
  radii: readonly number[]
  /** Whether Roblox can clip to it: it clips to upright boxes alone. */
  upright: boolean
  toLocal: Mat3 | null
}

export function clipOf(graph: SceneGraph, node: SceneNode): Clip | null {
  if (!clipsChildren(node)) return null
  const placement = placementOf(graph, node)
  const world = getWorldMatrix(node, graph)
  return {
    bounds: { minX: 0, minY: 0, maxX: node.width, maxY: node.height },
    radii: nodeCornerRadii(node),
    upright: placement?.rotation === 0,
    toLocal: Matrix.invert(world)
  }
}

function cornerPoints({ minX, minY, maxX, maxY }: VisualBounds): Vector[] {
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY }
  ]
}

/** `bounds`, in the screen's pixels, as an upright box in the clipping frame's own axes. */
function inClip(clip: Clip, bounds: VisualBounds): VisualBounds | null {
  if (!clip.toLocal) return null
  return transformedRectBounds(clip.toLocal, visualBoundsToRect(bounds))
}

/** Whether the frame's edge cuts a layer that draws `bounds`. */
export function cutByEdge(clip: Clip, bounds: VisualBounds): boolean {
  const local = inClip(clip, bounds)
  return !local || sticksOut(local, clip.bounds)
}

/**
 * Whether one of the frame's rounded corners cuts a layer that draws `bounds` with corners of
 * `radii` of its own. Roblox clips a frame's contents to its box and leaves them square.
 */
export function cutByCorner(clip: Clip, bounds: VisualBounds, radii: readonly number[]): boolean {
  const local = inClip(clip, bounds)
  if (!local) return true
  const frame = cornerPoints(clip.bounds)
  return cornerPoints(local).some((point, index) => {
    const radius = clip.radii[index]
    if (radius <= VISIBLE_CUT) return false
    const outer = frame[index]
    // How far in from the frame's corner the layer's own corner stands, along both edges.
    const x = Math.max(
      0,
      Math.abs(point.x - outer.x) * (isInside(point.x, clip.bounds, 'X') ? 1 : 0)
    )
    const y = Math.max(
      0,
      Math.abs(point.y - outer.y) * (isInside(point.y, clip.bounds, 'Y') ? 1 : 0)
    )
    if (x >= radius || y >= radius) return false
    if (x < VISIBLE_CUT && y < VISIBLE_CUT && radii[index] >= radius - VISIBLE_CUT) return false
    return Math.hypot(radius - x, radius - y) > radius + VISIBLE_CUT
  })
}

function isInside(value: number, bounds: VisualBounds, axis: 'X' | 'Y'): boolean {
  return value > bounds[`min${axis}`] && value < bounds[`max${axis}`]
}

/** The point of a layer that keeps its place when a person resizes what holds it. */
export function anchorOf(
  node: Pick<SceneNode, 'horizontalConstraint' | 'verticalConstraint'>
): Vector {
  const along = { MIN: 0, CENTER: 0.5, MAX: 1, STRETCH: 0, SCALE: 0 } as const
  return { x: along[node.horizontalConstraint], y: along[node.verticalConstraint] }
}
