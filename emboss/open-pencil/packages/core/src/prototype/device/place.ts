import type { Size, Vector } from '@open-pencil/scene-graph/primitives'

import type { SlidePlacement } from '#core/present/draw'
import { placeScreen, visibleScreen, type ShownArea } from '#core/prototype/place'

import { deviceInsets, type PlayedDevice } from './frame'

/**
 * How large a prototype plays: scaled down to fit the window; fitted to its width alone, the rest
 * scrolled to; as large as the window takes; or at its actual size.
 */
export const PROTOTYPE_SIZINGS = ['FIT', 'FIT_WIDTH', 'FILL', 'ACTUAL'] as const
export type PrototypeSizing = (typeof PROTOTYPE_SIZINGS)[number]

/** What a prototype plays on, and how large. */
export interface PlayedView {
  device: PlayedDevice | null
  sizing: PrototypeSizing
  /** How far a device larger than the window is moved in it, from the middle. */
  pan: Vector
}

/** The least a small screen is not enlarged beyond, so a tiny one stays quick to draw. */
const MOST_SCALE = 8
/** What is left free around a device, in CSS pixels, in a window with room for it. */
const MARGIN = 24

const marginIn = (view: Size) => Math.min(MARGIN, view.width / 20, view.height / 20)

/**
 * The part of a screen that shows at a time. A device's own screen shows as much as it holds: a
 * larger one scrolls in it, and a smaller one is at its top, in the middle.
 */
export function shownArea(screen: Size, view: Size | null, played: PlayedView): ShownArea {
  const { width, height } = screen
  if (played.device) {
    const { screen: held } = played.device
    return { ...held, origin: { x: Math.min(0, (width - held.width) / 2), y: 0 } }
  }
  if (!view) return { width, height }
  if (played.sizing === 'ACTUAL')
    return { width: Math.min(width, view.width), height: Math.min(height, view.height) }
  if (played.sizing === 'FIT_WIDTH') {
    const scale = Math.min(1, view.width / width)
    return { width, height: Math.min(height, view.height / scale) }
  }
  return visibleScreen(screen, view)
}

function deviceScale(outer: Size, view: Size, sizing: PrototypeSizing): number {
  if (sizing === 'ACTUAL') return 1
  const margin = 2 * marginIn(view)
  const fitted = Math.min(
    (view.width - margin) / outer.width,
    (view.height - margin) / outer.height
  )
  return Math.min(sizing === 'FILL' ? MOST_SCALE : 1, fitted)
}

/** How far a device can be moved each way to bring all of it into the window. */
export function panRange(view: Size, { device, sizing }: PlayedView): Vector {
  if (!device) return { x: 0, y: 0 }
  const { left, right, top, bottom } = deviceInsets(device)
  const outer = {
    width: device.screen.width + left + right,
    height: device.screen.height + top + bottom
  }
  const scale = deviceScale(outer, view, sizing)
  const margin = marginIn(view)
  return {
    x: Math.max(0, (outer.width * scale - view.width) / 2 + margin),
    y: Math.max(0, (outer.height * scale - view.height) / 2 + margin)
  }
}

/**
 * Where the shown part of a screen is drawn in the window: a device's screen where the whole
 * device is in the middle, and one without a device in the middle itself.
 */
export function placePlayed(stage: Size, view: Size, played: PlayedView): SlidePlacement {
  const { device, sizing, pan } = played
  if (!device) {
    if (sizing !== 'FILL') return placeScreen(stage, view)
    const scale = Math.min(view.width / stage.width, view.height / stage.height, MOST_SCALE)
    return {
      x: (view.width - stage.width * scale) / 2,
      y: (view.height - stage.height * scale) / 2,
      scale
    }
  }
  const { left, right, top, bottom } = deviceInsets(device)
  const width = device.screen.width + left + right
  const height = device.screen.height + top + bottom
  const scale = deviceScale({ width, height }, view, sizing)
  const range = panRange(view, played)
  const moved = (by: number, most: number) => Math.min(most, Math.max(-most, by)) || 0
  return {
    x: (view.width - width * scale) / 2 + left * scale + moved(pan.x, range.x),
    y: (view.height - height * scale) / 2 + top * scale + moved(pan.y, range.y),
    scale
  }
}
