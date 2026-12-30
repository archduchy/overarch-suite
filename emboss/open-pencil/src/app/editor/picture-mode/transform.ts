import { liftPixels, visibleBounds, type Sampling } from '@open-pencil/pixels'
import {
  flipPlacement,
  isUnmoved,
  movePlacement,
  normalAngle,
  placementMatrix,
  UNMOVED,
  type Placement
} from '@open-pencil/vue/canvas/picture'

import { toast } from '@/app/shell/ui'

import { pictureModeMessages, reportFailure } from './run'
import type { OpenTransform, PictureMode } from './state'

/** Lifts the selected pixels, or all of them, to be moved and changed. */
export function startTransform(
  mode: PictureMode,
  { copy = false, how = 'smooth', label }: { copy?: boolean; how?: Sampling; label?: string } = {}
): OpenTransform | null {
  const { session } = mode
  if (!session) return null
  if (mode.transform) return mode.transform
  const { grid, selection } = session
  const box = selection ? liftPixels(grid, selection).box : visibleBounds(grid)
  if (!box) {
    toast.info(pictureModeMessages().nothingHere)
    return null
  }
  try {
    const work = session.beginTransform({ copy, ...(label ? { label } : {}) })
    mode.transform = { work, box, placed: UNMOVED, how }
  } catch (error) {
    reportFailure(error)
  }
  return mode.transform
}

/** Shows the lifted pixels somewhere else, or drawn another way. */
export function placeTransform(
  mode: PictureMode,
  changes: Partial<Pick<OpenTransform, 'placed' | 'how'>>
): void {
  if (!mode.transform) return
  const next = { ...mode.transform, ...changes }
  mode.transform = next
  next.work.setMatrix(placementMatrix(next.box, next.placed), next.how)
}

/** Puts the pixels down where they are. Ones that never moved leave no undo step. */
export function commitTransform(mode: PictureMode): void {
  const { transform } = mode
  mode.transform = null
  if (!transform) return
  try {
    if (isUnmoved(transform.placed)) transform.work.cancel()
    else transform.work.commit()
  } catch (error) {
    reportFailure(error)
  }
}

export function cancelTransform(mode: PictureMode): void {
  const { transform } = mode
  mode.transform = null
  transform?.work.cancel()
}

export function flipTransform(mode: PictureMode, axis: 'horizontal' | 'vertical'): void {
  const { transform } = mode
  if (transform) placeTransform(mode, { placed: flipPlacement(transform.placed, axis) })
}

/** Turns by a quarter, clockwise for 1. */
export function turnTransform(mode: PictureMode, direction: 1 | -1): void {
  const { transform } = mode
  if (!transform) return
  const { placed, box } = transform
  const angle = normalAngle(placed.angle + (direction * Math.PI) / 2)
  // An odd and an even side share no middle on whole pixels: half a pixel keeps the result sharp.
  const uneven = (box.x1 - box.x0 + box.y1 - box.y0) % 2 !== 0
  const half = uneven && Number.isInteger(placed.moveX) ? 0.5 : 0
  const back = uneven && !Number.isInteger(placed.moveX) ? -0.5 : 0
  placeTransform(mode, {
    placed: {
      ...placed,
      angle,
      moveX: placed.moveX + half + back,
      moveY: placed.moveY + half + back
    }
  })
}

/** Moves pixels by whole pixels: the lifted ones, or the selected ones as a step of its own. */
export function nudgePixels(mode: PictureMode, dx: number, dy: number): void {
  const alone = !mode.transform
  const transform = startTransform(mode, { how: 'hard', label: 'Move pixels' })
  if (!transform) return
  const placed: Placement = movePlacement(transform.placed, dx, dy)
  placeTransform(mode, { placed })
  if (alone) commitTransform(mode)
}
