import type { Size, Vector } from '@open-pencil/scene-graph/primitives'

import { placeSlide, type SlidePlacement } from '#core/present/draw'

/**
 * The least a whole screen is scaled down to show in the view. A longer one, as a web page is,
 * fits the window's width instead and scrolls, whether or not its overflow does.
 */
const LEAST_SCALE = 0.5

/** The part of a screen that shows at a time. */
export interface ShownArea extends Size {
  /** Where the corner of a device's screen is, from the screen's; unset without a device. */
  origin?: Vector
}

/** The part of a screen the window shows at a time, from its top: all of it, unless it is long. */
export function visibleScreen(screen: Size, view: Size): Size {
  const { width, height } = screen
  const across = Math.min(1, view.width / width)
  const down = view.height / height
  if (across <= 0 || down <= 0 || down >= Math.min(across, LEAST_SCALE)) return { width, height }
  return { width, height: view.height / across }
}

/** Places the shown part of a screen in the window's middle, scaled down to fit but never up. */
export function placeScreen(stage: Size, view: Size): SlidePlacement {
  const fitted = placeSlide(stage.width, stage.height, view.width, view.height)
  if (fitted.scale <= 1) return fitted
  return {
    x: (view.width - stage.width) / 2,
    y: (view.height - stage.height) / 2,
    scale: 1
  }
}
