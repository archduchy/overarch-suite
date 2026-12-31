import type { Vector } from '@open-pencil/scene-graph/primitives'
import { drawColoredLine, mapPoint } from '@open-pencil/vue/canvas/picture'

import {
  LEAST_CORNERS,
  addCorner,
  addLine,
  closeLine,
  cornerAt,
  insertCorner,
  moveCorner,
  simplified,
  stretchAt
} from '../lines'
import type { LineCorner, LineSide, OpenLines, PictureMode } from '../state'
import { CLOSES, isNear } from './select'
import type { Gesture, Press, StartGesture } from './types'

/** Green lies inside of what stays, red around it. */
export const LINE_COLORS: Readonly<Record<LineSide, string>> = {
  inner: '#15803d',
  outer: '#dc2626'
}
/** How far, in CSS pixels, the pointer goes before a press counts as drawing. */
const DRAWS = 4
/** How far, in CSS pixels, a drawn line may be off once it has fewer corners. */
const ROUGH = 0.75

/** The next corner of a line drawn click by click; on the first or the last one it closes. */
function nextCorner(mode: PictureMode, work: OpenLines, { point, scale }: Press): void {
  const { open } = work
  const corner = { x: point.x, y: point.y }
  const again = isNear(open[open.length - 1], corner, scale, 1)
  const closes = open.length >= LEAST_CORNERS && (again || isNear(open[0], corner, scale, CLOSES))
  if (closes) mode.lines = closeLine(work)
  else if (!again) mode.lines = addCorner(work, corner)
}

function dragCorner(mode: PictureMode, before: OpenLines, corner: LineCorner, first: boolean) {
  let fresh = first
  const gesture: Gesture = {
    move(points) {
      const to = points.at(-1)
      if (!to || !mode.lines) return
      mode.lines = moveCorner(mode.lines, corner, { x: to.x, y: to.y }, { first: fresh })
      fresh = false
    },
    end: () => undefined,
    cancel() {
      mode.lines = before
    }
  }
  return gesture
}

/**
 * The lines round a thing to be cut out. A drag draws one in one go, clicks set it corner by
 * corner. A corner can be dragged elsewhere, and a press on a line gives it a new one.
 */
export const startLine: StartGesture = (press) => {
  const { mode, point, scale } = press
  const work = mode.lines
  if (!work) return null
  if (work.open.length > 0) {
    nextCorner(mode, work, press)
    return null
  }
  const reach = CLOSES / scale
  const hit = cornerAt(work, point, reach)
  if (hit) {
    mode.lines = { ...work, side: hit.side, picked: hit }
    return dragCorner(mode, work, hit, true)
  }
  const stretch = stretchAt(work, point, reach / 2)
  if (stretch) {
    const next = insertCorner(work, stretch, { x: point.x, y: point.y })
    mode.lines = { ...next, side: stretch.side }
    return next.picked && dragCorner(mode, work, next.picked, false)
  }
  const drawn: Vector[] = [{ x: point.x, y: point.y }]
  let drew = false
  return {
    move(points) {
      for (const { x, y } of points) drawn.push({ x, y })
      drew ||= points.some((to) => !isNear(to, point, scale, DRAWS))
    },
    end() {
      if (!mode.lines) return
      mode.lines = drew
        ? addLine(mode.lines, simplified(drawn, ROUGH / scale))
        : addCorner(mode.lines, drawn[0])
    },
    cancel: () => undefined,
    draw(ctx, matrix) {
      if (!drew) return
      const line = drawn.map((corner) => mapPoint(matrix, corner))
      drawColoredLine(ctx, line, LINE_COLORS[work.side], { closed: false, corners: false })
    }
  }
}
