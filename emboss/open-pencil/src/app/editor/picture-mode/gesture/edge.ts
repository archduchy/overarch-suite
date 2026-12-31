import { clamp } from 'es-toolkit'

import { EdgeLasso } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { pictureSettings } from '../settings'
import type { PictureMode } from '../state'
import { CLOSES, combineFor, drewNothing, isNear, joinDrawn } from './select'
import type { StartGesture } from './types'

/** How far, in CSS pixels, the pointer goes before a press counts as drawing. */
const DRAWS = 6

/** Seen from far away, an edge is looked for in a wider strip, so that it stays as easy to hit. */
function lassoSettings(scale: number) {
  const { width, contrast, interval } = pictureSettings.edge
  const far = 1 / Math.min(1, scale)
  return {
    width: clamp(Math.round(width * far), 1, 100),
    contrast,
    interval: clamp(Math.round(interval * far), 0, 1000),
    soft: pictureSettings.select.soft
  }
}

/** Closes the line and selects what is inside. */
export function finishTrace(mode: PictureMode): void {
  const { trace } = mode
  mode.trace = null
  if (!trace) return
  const mask = trace.lasso.close()
  if (mask.empty) drewNothing(mode, trace.combine)
  else joinDrawn(mode, mask, trace.combine)
}

/** Takes back the last point of the line. */
export function dropTracePoint(mode: PictureMode): void {
  if (!mode.trace) return
  mode.trace.lasso.back()
  if (mode.trace.lasso.points.length === 0) mode.trace = null
  mode.drawn++
}

/** The pointer goes on without a button: the line follows the edge up to it. */
export function followEdge(mode: PictureMode, { x, y }: Vector): void {
  if (!mode.trace) return
  mode.trace.lasso.move(x, y)
  mode.drawn++
}

/**
 * The lasso that keeps to edges. A click sets a point, a drag draws along; one back on the first
 * point, or a second one on the last, closes the line.
 */
export const startTrace: StartGesture = ({ mode, point, keys, scale }) => {
  const { session } = mode
  if (!session) return null
  const { x, y } = point
  if (!mode.trace) {
    const lasso = new EdgeLasso(session.grid, lassoSettings(scale))
    lasso.press(x, y)
    mode.trace = { lasso, combine: combineFor(keys) }
  } else {
    const { lasso } = mode.trace
    const { points } = lasso
    const [first] = points
    const last = points[points.length - 1]
    if (
      points.length > 1 &&
      (isNear(first, point, scale, CLOSES) || isNear(last, point, scale, 1))
    ) {
      finishTrace(mode)
      return null
    }
    lasso.press(x, y)
  }
  mode.drawn++
  let to: Vector = point
  let drew = false
  return {
    move(points) {
      to = points.at(-1) ?? to
      drew ||= !isNear(to, point, scale, DRAWS)
      if (drew) followEdge(mode, to)
    },
    end() {
      const { trace } = mode
      if (!drew || !trace) return
      const { points } = trace.lasso
      if (points.length > 1 && isNear(points[0], to, scale, CLOSES)) finishTrace(mode)
      else trace.lasso.press(to.x, to.y)
      mode.drawn++
    },
    cancel: () => dropTracePoint(mode)
  }
}
