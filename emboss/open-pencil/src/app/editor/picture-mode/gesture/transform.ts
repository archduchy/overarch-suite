import { thenMatrix } from '@open-pencil/pixels'
import type { AffineMatrix } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  boxPartAt,
  movePlacement,
  placementMatrix,
  pullHandle,
  snapToAxis,
  turnBox,
  type BoxPart,
  type Placement
} from '@open-pencil/vue/canvas/picture'

import type { OpenTransform } from '../state'
import { cancelTransform, commitTransform, placeTransform, startTransform } from '../transform'
import type { Keys, StartGesture } from './types'

/** How far around a handle, and how wide around the box, a press counts, in CSS pixels. */
const REACH = { mouse: { reach: 10, band: 32 }, touch: { reach: 22, band: 48 } }

export function transformPartAt(
  { box, placed }: OpenTransform,
  matrix: AffineMatrix,
  at: Vector,
  touch = false
): BoxPart | null {
  const shown = thenMatrix(placementMatrix(box, placed), matrix)
  return boxPartAt(box, shown, at, touch ? REACH.touch : REACH.mouse)
}

/** Drags what is lifted: a handle, the inside to move it, or beside the box to turn it. */
export const startChange: StartGesture = ({ mode, point, at, matrix }) => {
  const { transform } = mode
  if (!transform) return null
  const { box, placed: start } = transform
  const part = transformPartAt(transform, matrix, at)
  if (!part) return null
  let to: Vector = point
  function place({ shift, alt }: Keys): Placement {
    if (part === 'turn') return turnBox(box, start, point, to, shift)
    if (part === 'inside' || part === null) {
      const end = shift ? snapToAxis(point, to) : to
      return movePlacement(start, end.x - point.x, end.y - point.y)
    }
    return pullHandle(box, start, part, to, { keep: shift, centered: alt })
  }
  const update = (keys: Keys) => placeTransform(mode, { placed: place(keys) })
  return {
    move(points, keys) {
      to = points.at(-1) ?? to
      update(keys)
    },
    keys: update,
    end: () => undefined,
    cancel: () => placeTransform(mode, { placed: start })
  }
}

/** The move tool: takes the selected pixels, or all of them, along; with Alt a copy of them. */
export const startMove: StartGesture = ({ mode, point, keys }) => {
  if (!startTransform(mode, { copy: keys.alt, how: 'hard', label: 'Move pixels' })) return null
  let to: Vector = point
  function update({ shift }: Keys) {
    const { transform } = mode
    if (!transform) return
    const end = shift ? snapToAxis(point, to) : to
    placeTransform(mode, {
      placed: movePlacement(
        { ...transform.placed, moveX: 0, moveY: 0 },
        end.x - point.x,
        end.y - point.y
      )
    })
  }
  return {
    move(points, held) {
      to = points.at(-1) ?? to
      update(held)
    },
    keys: update,
    end: () => commitTransform(mode),
    cancel: () => cancelTransform(mode)
  }
}
