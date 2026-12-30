import type { Vector } from '@open-pencil/scene-graph/primitives'
import { drawGradientLine, mapPoint, snapToAngle } from '@open-pencil/vue/canvas/picture'

import { toast } from '@/app/shell/ui'

import { bucketAt, drawGradient } from '../actions'
import { pictureModeMessages } from '../run'
import { pictureSettings } from '../settings'
import type { StartGesture } from './types'

/** Takes a color from the picture while the pointer is down: the main one, or with Alt the second. */
export const startPicking: StartGesture = ({ mode, point, keys }) => {
  // With a painting tool Alt is what picks, so it cannot also say which color to set.
  const end = mode.tool === 'eyedropper' && keys.alt ? 'back' : 'front'
  const before = pictureSettings[end]
  let found = false
  function pick({ x, y }: Vector) {
    const { session } = mode
    if (!session) return
    const [red, green, blue, alpha] = session.colorAt(x, y)
    if (alpha === 0) return
    found = true
    pictureSettings[end] = [red, green, blue]
  }
  pick(point)
  return {
    move(points) {
      const last = points.at(-1)
      if (last) pick(last)
    },
    end() {
      if (!found) toast.info(pictureModeMessages().noColor)
    },
    cancel() {
      pictureSettings[end] = before
    }
  }
}

export const startBucket: StartGesture = ({ mode, point }) => {
  bucketAt(mode, point)
  return null
}

/** Shorter than this, in CSS pixels, a drag was a click and draws no gradient. */
const SHORTEST = 2

export const startGradient: StartGesture = ({ mode, point, keys, scale }) => {
  let to: Vector = point
  let end = to
  const aim = ({ shift }: { shift: boolean }) => {
    end = shift ? snapToAngle(point, to) : to
  }
  aim(keys)
  return {
    move(points, held) {
      to = points.at(-1) ?? to
      aim(held)
    },
    keys: aim,
    end() {
      if (Math.hypot(end.x - point.x, end.y - point.y) * scale < SHORTEST) return
      drawGradient(mode, { x: point.x, y: point.y }, { x: end.x, y: end.y })
    },
    cancel: () => undefined,
    draw(ctx, matrix) {
      drawGradientLine(ctx, mapPoint(matrix, point), mapPoint(matrix, end))
    }
  }
}
