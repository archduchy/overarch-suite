import type { Rect, Vector } from '../primitives'
import { cubicDistances, lineCubic, timeAtDistance, type Cubic } from '../stroke-widths/cubic'
import type { VariableWidthPoint } from '../types'
import { smoothPath } from './curve'
import { partOfCubic, type DeformedNetwork, type Deformation } from './deform'

/** Which way the length runs that a bend or a wave follows. */
export type WarpAxis = 'HORIZONTAL' | 'VERTICAL'

const swapped = ({ x, y }: Vector): Vector => ({ x: y, y: x })

const swappedBox = ({ x, y, width, height }: Rect): Rect => ({
  x: y,
  y: x,
  width: height,
  height: width
})

const middleOf = ({ x, y, width, height }: Rect): Vector => ({
  x: x + width / 2,
  y: y + height / 2
})

/** The most a box can be bent along `axis` before its inner edge folds over, in degrees. */
export function mostBend(box: Rect, axis: WarpAxis): number {
  const { width, height } = axis === 'HORIZONTAL' ? box : swappedBox(box)
  return height > 0 ? Math.min(360, ((2 * width) / height) * (180 / Math.PI)) : 360
}

/**
 * The middle line of `box` along `axis` bent into a part of a circle as long as it was, what lies
 * beside it turning with it. Above 0 its middle comes up, or for a vertical one to the left.
 */
export function bending(box: Rect, axis: WarpAxis, degrees: number): Deformation {
  if (axis === 'VERTICAL') {
    const bend = bending(swappedBox(box), 'HORIZONTAL', degrees)
    return (at) => swapped(bend(swapped(at)))
  }
  const angle = (degrees * Math.PI) / 180
  const middle = middleOf(box)
  if (angle === 0 || box.width === 0) return (at) => at
  const radius = box.width / angle
  return ({ x, y }) => {
    const turn = ((x - middle.x) / box.width) * angle
    const out = radius - (y - middle.y)
    return { x: middle.x + out * Math.sin(turn), y: middle.y + radius - out * Math.cos(turn) }
  }
}

/** `box` waving `height` up and down across `axis`, `count` times. */
export function waving(
  box: Rect,
  axis: WarpAxis,
  { height, count, phase }: { height: number; count: number; phase: number }
): Deformation {
  if (axis === 'VERTICAL') {
    const wave = waving(swappedBox(box), 'HORIZONTAL', { height, count, phase })
    return (at) => swapped(wave(swapped(at)))
  }
  if (box.width === 0) return (at) => at
  return ({ x, y }) => ({
    x,
    y: y - height * Math.sin(2 * Math.PI * (((x - box.x) / box.width) * count + phase))
  })
}

/** What lies within a `reach` of `center` drawn in to it, or blown up for an `amount` under 0. */
export function pinching(center: Vector, reach: number, amount: number): Deformation {
  return (at) => {
    const from = { x: at.x - center.x, y: at.y - center.y }
    const far = Math.hypot(from.x, from.y) / reach
    if (far >= 1) return at
    const scale = 1 - amount * (1 - far * far) ** 2
    return { x: center.x + from.x * scale, y: center.y + from.y * scale }
  }
}

/** The edges a box is drawn into: across from left to right, and down from top to bottom. */
export interface Envelope {
  top: readonly Vector[]
  bottom: readonly Vector[]
  left?: readonly Vector[]
  right?: readonly Vector[]
}

type Edge = (share: number) => Vector

/** A smooth line through `points`, by the share of its length. */
function edgeThrough(points: readonly Vector[]): Edge {
  const { vertices, segments } = smoothPath(points)
  if (segments.length === 0) return () => points[0]
  let length = 0
  const pieces = segments.map(({ start, end, tangentStart, tangentEnd }) => {
    const [a, b] = [vertices[start], vertices[end]]
    const straight = Math.hypot(tangentStart.x, tangentStart.y, tangentEnd.x, tangentEnd.y) === 0
    const curve: Cubic = straight
      ? lineCubic(a, b)
      : {
          p0: a,
          p1: { x: a.x + tangentStart.x, y: a.y + tangentStart.y },
          p2: { x: b.x + tangentEnd.x, y: b.y + tangentEnd.y },
          p3: b
        }
    const distances = cubicDistances(curve)
    const from = length
    length += distances.at(-1) ?? 0
    return { curve, distances, from }
  })
  return (share) => {
    const distance = Math.min(1, Math.max(0, share)) * length
    const { curve, distances, from } =
      pieces.findLast((piece) => piece.from <= distance) ?? pieces[0]
    return partOfCubic(curve, 0, timeAtDistance(curve, distances, distance - from)).p3
  }
}

const mixed = (a: Vector, b: Vector, share: number): Vector => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share
})

/** `edge` moved so that it runs from `start` to `end`. */
function fitted(edge: Edge, start: Vector, end: Vector): Edge {
  const [first, last] = [edge(0), edge(1)]
  return (share) => {
    const at = edge(share)
    return {
      x: at.x + (start.x - first.x) * (1 - share) + (end.x - last.x) * share,
      y: at.y + (start.y - first.y) * (1 - share) + (end.y - last.y) * share
    }
  }
}

/** `box` drawn into four edges, all between them following. */
export function enveloping(box: Rect, envelope: Envelope): Deformation {
  const [top, bottom] = [edgeThrough(envelope.top), edgeThrough(envelope.bottom)]
  const [topLeft, topRight, bottomLeft, bottomRight] = [top(0), top(1), bottom(0), bottom(1)]
  const side = (points: readonly Vector[] | undefined, start: Vector, end: Vector): Edge =>
    points && points.length > 1
      ? fitted(edgeThrough(points), start, end)
      : (share) => mixed(start, end, share)
  const left = side(envelope.left, topLeft, bottomLeft)
  const right = side(envelope.right, topRight, bottomRight)
  return ({ x, y }) => {
    const across = box.width > 0 ? (x - box.x) / box.width : 0
    const down = box.height > 0 ? (y - box.y) / box.height : 0
    const rows = mixed(top(across), bottom(across), down)
    const columns = mixed(left(down), right(down), across)
    const corners = mixed(
      mixed(topLeft, topRight, across),
      mixed(bottomLeft, bottomRight, across),
      down
    )
    return { x: rows.x + columns.x - corners.x, y: rows.y + columns.y - corners.y }
  }
}

/** The widths of a line whose network was deformed, each on the part it now lies on. */
export function deformedWidthPoints(
  points: readonly VariableWidthPoint[],
  parts: DeformedNetwork['parts']
): VariableWidthPoint[] {
  return points.map((point) => {
    const pieces = parts.at(point.segmentId) ?? []
    if (pieces.length === 0) return point
    const at = point.position * pieces.length
    const index = Math.min(pieces.length - 1, Math.floor(at))
    return { ...point, segmentId: pieces[index], position: at - index }
  })
}
