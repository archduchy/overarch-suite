import type { Vector } from '@open-pencil/scene-graph/primitives'

/** A box in pixels of the picture; `x1` and `y1` are the first ones outside it. */
export interface PixelBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

const TURN = Math.PI / 4

/** `to` moved onto the nearest line from `from` that runs straight or at 45 degrees. */
export function snapToAngle(from: Vector, to: Vector): Vector {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const angle = Math.round(Math.atan2(dy, dx) / TURN) * TURN
  const along = dx * Math.cos(angle) + dy * Math.sin(angle)
  return { x: from.x + along * Math.cos(angle), y: from.y + along * Math.sin(angle) }
}

/** `to` moved so that it lies straight across from or straight above or below `from`. */
export function snapToAxis(from: Vector, to: Vector): Vector {
  return Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
    ? { x: to.x, y: from.y }
    : { x: from.x, y: to.y }
}

/**
 * The box a drag draws, on whole pixels: with sides of one length for `square`, and growing to
 * both sides of where it began for `centered`.
 */
export function draggedBox(
  from: Vector,
  to: Vector,
  { square = false, centered = false }: { square?: boolean; centered?: boolean } = {}
): PixelBox {
  let dx = to.x - from.x
  let dy = to.y - from.y
  if (square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    dx = dx < 0 ? -side : side
    dy = dy < 0 ? -side : side
  }
  const start = centered ? { x: from.x - dx, y: from.y - dy } : from
  const end = { x: from.x + dx, y: from.y + dy }
  return {
    x0: Math.round(Math.min(start.x, end.x)),
    y0: Math.round(Math.min(start.y, end.y)),
    x1: Math.round(Math.max(start.x, end.x)),
    y1: Math.round(Math.max(start.y, end.y))
  }
}

export const isEmptyBox = ({ x0, y0, x1, y1 }: PixelBox): boolean => x1 <= x0 || y1 <= y0
