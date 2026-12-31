import type { PenPoint } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { snapToAxis } from '@open-pencil/vue/canvas/picture'

import { tellHiddenStroke } from '../hidden'
import { reportFailure } from '../run'
import { brushFor } from '../settings'
import { isPaintingTool } from '../tools'
import type { StartGesture } from './types'

/** How far, in CSS pixels, the pointer goes before Shift decides which way the line runs. */
const DECIDES = 4

/**
 * Holds points on a straight line while Shift is held. Until it is clear which way the line
 * runs, they wait.
 */
function createStraightener(scale: number) {
  let anchor: Vector | null = null
  let across: boolean | null = null
  return {
    release() {
      anchor = null
      across = null
    },
    /** The points to draw, given where the line was when Shift went down. */
    straighten(points: readonly PenPoint[], from: Vector): PenPoint[] {
      const start = (anchor ??= { x: from.x, y: from.y })
      const last = points.at(-1)
      if (!last) return []
      if (across === null) {
        if (Math.hypot(last.x - start.x, last.y - start.y) * scale < DECIDES) return []
        across = snapToAxis(start, last).y === start.y
      }
      return points.map((point) => (across ? { ...point, y: start.y } : { ...point, x: start.x }))
    }
  }
}

/** A stroke of the brush, the pencil or the eraser. */
export const startPainting: StartGesture = ({ mode, point, keys, scale }) => {
  const { session, tool } = mode
  if (!session || !isPaintingTool(tool)) return null
  const stroke = (() => {
    try {
      return session.beginStroke(brushFor(tool))
    } catch (error) {
      reportFailure(error)
      return null
    }
  })()
  if (!stroke) return null
  const line = createStraightener(scale)
  const before = mode.strokeEnd
  let last: PenPoint = point
  const passed: PenPoint[] = [point]
  if (keys.shift && before) stroke.line({ ...point, ...before }, point)
  else stroke.add([point])
  return {
    move(points, { shift }) {
      if (!shift) line.release()
      const drawn = shift ? line.straighten(points, last) : points
      const end = drawn.at(-1)
      if (!end) return
      last = end
      for (const passing of drawn) passed.push(passing)
      stroke.add(drawn)
    },
    end() {
      stroke.end()
      mode.strokeEnd = { x: last.x, y: last.y }
      tellHiddenStroke(session, passed)
    },
    cancel: stroke.cancel
  }
}
