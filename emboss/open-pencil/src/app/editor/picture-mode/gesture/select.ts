import {
  colorRangeMask,
  ellipseMask,
  polygonMask,
  rectangleMask,
  wandMask,
  type Combine,
  type Mask
} from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  draggedBox,
  drawDashes,
  drawLine,
  isEmptyBox,
  mapPoint,
  placedPath,
  type PixelBox
} from '@open-pencil/vue/canvas/picture'

import { deselect, joinSelection } from '../selection'
import { pictureSettings } from '../settings'
import type { OpenPolygon, PictureMode } from '../state'
import type { Gesture, Keys, Press, StartGesture } from './types'

/** How a new selection joins the old one: as the keys held say, else as the options do. */
export function combineFor({ shift, alt }: Keys): Combine {
  if (shift && alt) return 'intersect'
  if (shift) return 'add'
  if (alt) return 'subtract'
  return pictureSettings.select.combine
}

/** A click that draws nothing lets go of the selection, unless it was to be added to or cut. */
export function drewNothing(mode: PictureMode, combine: Combine): void {
  if (combine === 'replace' && mode.session?.selection) deselect(mode)
}

function boxPath(box: PixelBox, round: boolean): Path2D {
  const path = new Path2D()
  const [width, height] = [box.x1 - box.x0, box.y1 - box.y0]
  if (round) {
    path.ellipse(box.x0 + width / 2, box.y0 + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
  } else path.rect(box.x0, box.y0, width, height)
  return path
}

export const startBox: StartGesture = ({ mode, point, keys }) => {
  const round = mode.tool === 'ellipse'
  const combine = combineFor(keys)
  // Keys held at the press say how to join; pressed again, or later, they shape the box.
  let shaping = { shift: !keys.shift, alt: !keys.alt }
  let to: Vector = point
  let box = draggedBox(point, to)
  function shape(held: Keys) {
    shaping = { shift: shaping.shift || !held.shift, alt: shaping.alt || !held.alt }
    box = draggedBox(point, to, {
      square: held.shift && shaping.shift,
      centered: held.alt && shaping.alt
    })
  }
  return {
    move(points, held) {
      to = points.at(-1) ?? to
      shape(held)
    },
    keys: shape,
    end() {
      const { session } = mode
      if (!session) return
      if (isEmptyBox(box)) {
        drewNothing(mode, combine)
        return
      }
      const { width, height } = session
      const mask = round
        ? ellipseMask(width, height, box, pictureSettings.select.soft)
        : rectangleMask(width, height, box)
      joinDrawn(mode, mask, combine)
    },
    cancel: () => undefined,
    draw(ctx, matrix) {
      if (!isEmptyBox(box)) drawDashes(ctx, placedPath(boxPath(box, round), matrix), 0)
    }
  }
}

/** Outside the picture there is nothing to select, which counts as a click beside it. */
export function joinDrawn(mode: PictureMode, mask: Mask, combine: Combine): void {
  if (mask.empty && combine !== 'intersect') drewNothing(mode, combine)
  else joinSelection(mode, mask, combine)
}

function shapeMask(mode: PictureMode, corners: readonly Vector[]): Mask | null {
  const { session } = mode
  if (!session || corners.length < 3) return null
  return polygonMask(session.width, session.height, corners, pictureSettings.select.soft)
}

export const startLasso: StartGesture = ({ mode, point, keys }) => {
  const combine = combineFor(keys)
  const corners: Vector[] = [{ x: point.x, y: point.y }]
  return {
    move(points) {
      for (const { x, y } of points) corners.push({ x, y })
    },
    end() {
      const mask = shapeMask(mode, corners)
      if (mask) joinDrawn(mode, mask, combine)
      else drewNothing(mode, combine)
    },
    cancel: () => undefined,
    draw(ctx, matrix) {
      drawLine(
        ctx,
        corners.map((corner) => mapPoint(matrix, corner))
      )
    }
  }
}

/** Closes the selection drawn corner by corner. */
export function finishPolygon(mode: PictureMode): void {
  const { polygon } = mode
  mode.polygon = null
  if (!polygon) return
  const mask = shapeMask(mode, polygon.corners)
  if (mask) joinDrawn(mode, mask, polygon.combine)
}

export function dropCorner(mode: PictureMode): void {
  const { polygon } = mode
  if (!polygon) return
  const corners = polygon.corners.slice(0, -1)
  mode.polygon = corners.length > 0 ? { ...polygon, corners } : null
}

/** How near, in CSS pixels, a click has to be to the first corner to close the shape. */
export const CLOSES = 8

export const isNear = (a: Vector, b: Vector, scale: number, reach: number) =>
  Math.hypot(a.x - b.x, a.y - b.y) * scale <= reach

/** One corner. A click on the first one, or a second click on the last, closes the shape. */
export const startCorner: StartGesture = ({ mode, point, keys, scale }: Press): Gesture | null => {
  const corner = { x: point.x, y: point.y }
  const { polygon } = mode
  if (!polygon) {
    mode.polygon = { corners: [corner], combine: combineFor(keys) }
    return null
  }
  const [first] = polygon.corners
  const last = polygon.corners[polygon.corners.length - 1]
  const closes = polygon.corners.length > 2 && isNear(first, corner, scale, CLOSES)
  if (closes || isNear(last, corner, scale, 1)) {
    if (polygon.corners.length > 2) finishPolygon(mode)
    return null
  }
  const next: OpenPolygon = { ...polygon, corners: [...polygon.corners, corner] }
  mode.polygon = next
  return null
}

/** The wand and the colour range: one click selects by the colour there. */
export const startWand: StartGesture = ({ mode, point, keys }) => {
  const { session, tool } = mode
  if (!session) return null
  const { tolerance, contiguous, soft } = pictureSettings.select
  const combine = combineFor(keys)
  const [red, green, blue, alpha] = session.colorAt(point.x, point.y)
  let mask: Mask
  if (tool === 'range') {
    // See-through pixels have no colour to look for.
    if (alpha === 0) {
      drewNothing(mode, combine)
      return null
    }
    mask = colorRangeMask(session.grid, [[red, green, blue]], tolerance)
  } else mask = wandMask(session.grid, point.x, point.y, { tolerance, contiguous, soft })
  joinDrawn(mode, mask, combine)
  return null
}
