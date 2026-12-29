import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'

import type { ShownArea } from './place'
import { clampScroll, shownRange, type ScrollOffset, type ScrollOffsets } from './scroll'
import { CORNER, contains, overlayPosition, type OpenedOverlay, type Shown } from './stage'

/** How a player reads what is on show, by the part of a screen that shows at a time. */
export function createReading(
  graphOf: (shown: Shown) => SceneGraph,
  visible: (screen: Size) => ShownArea
) {
  const rootOf = (shown: Shown): SceneNode | undefined => graphOf(shown).getNode(shown.id)
  const rangeOf = shownRange(visible)

  /**
   * How far what is on show is scrolled, a screen no further than it goes. On a device a layer
   * that stays in place keeps to the side of the device's screen it is constrained to.
   */
  function scrollOf(shown: Shown, scroll: ScrollOffsets = shown.scroll): ScrollOffsets {
    const root = shown.overlay ? undefined : rootOf(shown)
    if (!root) return scroll
    const { width, height, origin } = visible(root)
    const pin = origin && {
      x: Math.min(0, width - root.width),
      y: Math.min(0, height - root.height)
    }
    const pinned = pin && (pin.x < 0 || pin.y < 0) ? { pin } : {}
    const at = scroll.get(shown.id)
    if (!at && !('pin' in pinned)) return scroll
    const offset: ScrollOffset = {
      ...(at ? clampScroll(at, rangeOf(graphOf(shown), root, true)) : CORNER),
      ...pinned
    }
    return new Map(scroll).set(shown.id, offset)
  }

  /** Whether a point of a screen is on the device's screen; without a device all of it shows. */
  function shows(screen: Shown, at: Vector): boolean {
    const root = rootOf(screen)
    const area = root && visible(root)
    if (!area?.origin) return true
    return contains({ ...area.origin, width: area.width, height: area.height }, at)
  }

  /**
   * An overlay on a screen, where its settings put it on what shows of the screen, or at `manual`.
   * That is read each time, for what shows changes with the window and the device.
   */
  function placedOverlay(
    screen: Shown,
    target: SceneNode,
    overlay: Omit<OpenedOverlay, 'at'>,
    manual: Vector
  ): OpenedOverlay {
    const { position } = overlay.settings
    return {
      ...overlay,
      get at() {
        if (position === 'MANUAL') return manual
        const area = visible(rootOf(screen) ?? target)
        const { x, y } = overlayPosition(position, area, target)
        const { origin = CORNER } = area
        return { x: x + origin.x, y: y + origin.y }
      }
    }
  }

  return { graphOf, rootOf, visible, rangeOf, scrollOf, shows, placedOverlay }
}

export type StageReading = ReturnType<typeof createReading>
