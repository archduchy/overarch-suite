import { invertMatrix, thenMatrix, type AffineMatrix } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { mapPoint } from './affine'
import type { PixelBox } from './shape'

/**
 * How lifted pixels lie: scaled around their middle, then turned, then moved. A negative scale
 * flips them.
 */
export interface Placement {
  scaleX: number
  scaleY: number
  /** Clockwise, in radians. */
  angle: number
  moveX: number
  moveY: number
}

export const UNMOVED: Placement = { scaleX: 1, scaleY: 1, angle: 0, moveX: 0, moveY: 0 }

/** Where a handle sits on the box: -1, 0 or 1 for left, middle or right, and top to bottom. */
export interface BoxHandle {
  h: -1 | 0 | 1
  v: -1 | 0 | 1
}

export const BOX_HANDLES: readonly BoxHandle[] = [
  { h: -1, v: -1 },
  { h: 0, v: -1 },
  { h: 1, v: -1 },
  { h: 1, v: 0 },
  { h: 1, v: 1 },
  { h: 0, v: 1 },
  { h: -1, v: 1 },
  { h: -1, v: 0 }
]

export type BoxPart = 'inside' | 'turn' | BoxHandle

/** Thinner than this many pixels a box could not be made larger again. */
const THINNEST = 1

export const boxMiddle = ({ x0, y0, x1, y1 }: PixelBox): Vector => ({
  x: (x0 + x1) / 2,
  y: (y0 + y1) / 2
})

/** The matrix that brings the lifted pixels of `box` to their place. */
export function placementMatrix(box: PixelBox, placed: Placement): AffineMatrix {
  const middle = boxMiddle(box)
  const cos = Math.cos(placed.angle)
  const sin = Math.sin(placed.angle)
  const toMiddle: AffineMatrix = [1, 0, 0, 1, -middle.x, -middle.y]
  const scaled: AffineMatrix = [placed.scaleX, 0, 0, placed.scaleY, 0, 0]
  const turned: AffineMatrix = [
    cos,
    sin,
    -sin,
    cos,
    middle.x + placed.moveX,
    middle.y + placed.moveY
  ]
  return thenMatrix(thenMatrix(toMiddle, scaled), turned)
}

export function handlePoint({ x0, y0, x1, y1 }: PixelBox, { h, v }: BoxHandle): Vector {
  return { x: x0 + ((x1 - x0) * (h + 1)) / 2, y: y0 + ((y1 - y0) * (v + 1)) / 2 }
}

/**
 * What of the box lies at a point of the screen: a handle within `reach`, the inside, or the
 * band around it that turns it. `matrix` brings the box's pixels to the screen.
 */
export function boxPartAt(
  box: PixelBox,
  matrix: AffineMatrix,
  point: Vector,
  { reach, band }: { reach: number; band: number }
): BoxPart | null {
  let nearest: BoxHandle | null = null
  let far = reach
  for (const handle of BOX_HANDLES) {
    const at = mapPoint(matrix, handlePoint(box, handle))
    const distance = Math.max(Math.abs(at.x - point.x), Math.abs(at.y - point.y))
    // A corner wins over the middle of a side where a small box puts them on one spot.
    const corner = handle.h !== 0 && handle.v !== 0
    if (distance < far || (corner && distance === far)) {
      nearest = handle
      far = distance
    }
  }
  if (nearest) return nearest
  const back = invertMatrix(matrix)
  if (!back) return null
  const inside = mapPoint(back, point)
  const wide = Math.hypot(matrix[0], matrix[1])
  const high = Math.hypot(matrix[2], matrix[3])
  const beyond = Math.hypot(
    Math.max(box.x0 - inside.x, 0, inside.x - box.x1) * wide,
    Math.max(box.y0 - inside.y, 0, inside.y - box.y1) * high
  )
  if (beyond === 0) return 'inside'
  return beyond <= band ? 'turn' : null
}

const notFlat = (scale: number, size: number) => {
  const least = THINNEST / Math.max(size, THINNEST)
  return Math.abs(scale) < least ? (scale < 0 ? -least : least) : scale
}

/**
 * Pulls a handle to `to`, a point of the picture, while the opposite side stays where it is.
 * `keep` holds the proportions; `centered` keeps the middle instead of the opposite side.
 */
export function pullHandle(
  box: PixelBox,
  start: Placement,
  handle: BoxHandle,
  to: Vector,
  { keep = false, centered = false }: { keep?: boolean; centered?: boolean } = {}
): Placement {
  const { h, v } = handle
  const width = box.x1 - box.x0
  const height = box.y1 - box.y0
  const middle = boxMiddle(box)
  const startMatrix = placementMatrix(box, start)
  const fixedPoint = centered
    ? middle
    : handlePoint(box, { h: -h as -1 | 0 | 1, v: -v as -1 | 0 | 1 })
  const fixed = mapPoint(startMatrix, fixedPoint)
  // The way from the point that stays to the pointer, along the box's own sides.
  const dx = to.x - fixed.x
  const dy = to.y - fixed.y
  const along = dx * Math.cos(start.angle) + dy * Math.sin(start.angle)
  const across = -dx * Math.sin(start.angle) + dy * Math.cos(start.angle)
  const share = centered ? 0.5 : 1
  let scaleX = h === 0 ? start.scaleX : (along * h) / (width * share)
  let scaleY = v === 0 ? start.scaleY : (across * v) / (height * share)
  if (keep) {
    const growX = scaleX / start.scaleX
    const growY = scaleY / start.scaleY
    let grow = Math.abs(growX) > Math.abs(growY) ? growX : growY
    if (h === 0) grow = growY
    else if (v === 0) grow = growX
    scaleX = start.scaleX * grow
    scaleY = start.scaleY * grow
  }
  const next = {
    ...start,
    scaleX: notFlat(scaleX, width),
    scaleY: notFlat(scaleY, height)
  }
  const drifted = mapPoint(placementMatrix(box, next), fixedPoint)
  return {
    ...next,
    moveX: next.moveX + fixed.x - drifted.x,
    moveY: next.moveY + fixed.y - drifted.y
  }
}

const STEP = Math.PI / 12

/** Turns the box as the pointer goes from `from` to `to` around its middle; `steps` of 15 degrees. */
export function turnBox(
  box: PixelBox,
  start: Placement,
  from: Vector,
  to: Vector,
  steps = false
): Placement {
  const middle = boxMiddle(box)
  const center = { x: middle.x + start.moveX, y: middle.y + start.moveY }
  const angleTo = (point: Vector) => Math.atan2(point.y - center.y, point.x - center.x)
  const angle = start.angle + angleTo(to) - angleTo(from)
  return { ...start, angle: normalAngle(steps ? Math.round(angle / STEP) * STEP : angle) }
}

/** The same angle above half a turn back, up to half a turn on. */
export function normalAngle(angle: number): number {
  const turns = angle / (2 * Math.PI)
  return angle - Math.ceil(turns - 0.5) * 2 * Math.PI
}

/** Flips what is on screen, whichever way it is turned. */
export function flipPlacement(placed: Placement, axis: 'horizontal' | 'vertical'): Placement {
  const angle = placed.angle === 0 ? 0 : -placed.angle
  return axis === 'horizontal'
    ? { ...placed, angle, scaleX: -placed.scaleX }
    : { ...placed, angle, scaleY: -placed.scaleY }
}

/** Moves by whole pixels, so that pixels only moved stay exactly as they are. */
export function movePlacement(start: Placement, dx: number, dy: number): Placement {
  return {
    ...start,
    moveX: start.moveX + Math.round(dx),
    moveY: start.moveY + Math.round(dy)
  }
}

export const isUnmoved = (placed: Placement): boolean =>
  placed.scaleX === 1 &&
  placed.scaleY === 1 &&
  placed.angle === 0 &&
  placed.moveX === 0 &&
  placed.moveY === 0
