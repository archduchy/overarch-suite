import { useEventListener } from '@vueuse/core'
import type { Ref } from 'vue'

import type { DragState } from '#vue/shared/input/types'

/** Space while drawing moves the shape instead of sizing it, as in Figma. */
export function useMoveDrawnShape(
  target: Parameters<typeof useEventListener>[0],
  drag: Ref<DragState | null>,
  isEnabled: () => boolean
) {
  function set(event: KeyboardEvent, held: boolean) {
    if (event.code !== 'Space' || drag.value?.type !== 'draw' || !isEnabled()) return
    event.preventDefault()
    event.stopImmediatePropagation()
    drag.value.moving = held
  }
  useEventListener(target, 'keydown', (event: KeyboardEvent) => set(event, true), { capture: true })
  useEventListener(target, 'keyup', (event: KeyboardEvent) => set(event, false), { capture: true })
}
