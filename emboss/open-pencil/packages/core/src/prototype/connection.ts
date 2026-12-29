import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

type Side = 'left' | 'right' | 'top' | 'bottom'

/** An end of a connection: where it meets a layer's edge, and the side it is on. */
export interface ConnectionEnd {
  at: Vector
  side: Side
}

const OUTWARDS: Record<Side, Vector> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 }
}

/** The middle of a box's side. */
export function sideMiddle(box: Rect, side: Side): Vector {
  const out = OUTWARDS[side]
  return {
    x: box.x + ((out.x + 1) / 2) * box.width,
    y: box.y + ((out.y + 1) / 2) * box.height
  }
}

function facing(source: Rect, target: Rect): [Side, Side] {
  if (target.x >= source.x + source.width) return ['right', 'left']
  if (target.x + target.width <= source.x) return ['left', 'right']
  if (target.y >= source.y + source.height) return ['bottom', 'top']
  if (target.y + target.height <= source.y) return ['top', 'bottom']
  // One is in the other, as a layer a scroll goes to: the connection loops round the right.
  return ['right', 'right']
}

/** Where a connection leaves its layer and meets the one it goes to: on the sides that face. */
export function connectionEnds(
  source: Rect,
  target: Rect
): { from: ConnectionEnd; to: ConnectionEnd } {
  const [out, into] = facing(source, target)
  return {
    from: { at: sideMiddle(source, out), side: out },
    to: { at: sideMiddle(target, into), side: into }
  }
}

/** The shortest and longest the curve reaches straight out of each end. */
const MIN_REACH = 24
const MAX_REACH = 160

/**
 * A connection's curve as an SVG path, straight out of the edge at both ends, and the direction
 * its arrow points in. A loose end, as while one is dragged, is met from where the curve comes.
 */
export function connectionPath(from: ConnectionEnd, to: ConnectionEnd | Vector): string {
  const end = 'at' in to ? to.at : to
  const reach = Math.min(
    MAX_REACH,
    Math.max(MIN_REACH, Math.hypot(end.x - from.at.x, end.y - from.at.y) / 2)
  )
  const out = OUTWARDS[from.side]
  const into = 'at' in to ? OUTWARDS[to.side] : { x: 0, y: 0 }
  const a = { x: from.at.x + out.x * reach, y: from.at.y + out.y * reach }
  const b = { x: end.x + into.x * reach, y: end.y + into.y * reach }
  return `M${from.at.x} ${from.at.y} C${a.x} ${a.y} ${b.x} ${b.y} ${end.x} ${end.y}`
}
