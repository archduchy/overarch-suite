import { useEventListener } from '@vueuse/core'
import { shallowRef } from 'vue'

import type { Vector } from '@open-pencil/scene-graph/primitives'

/** How far, in screen pixels, a press moves before it drags a connection instead of clicking it. */
const DRAG_THRESHOLD = 3

interface ConnectionDrag<T> {
  item: T
  start: Vector
  /** Where the loose end is on the canvas; null until the press moves far enough to drag. */
  at: Vector | null
}

/**
 * Dragging a connection's end over the canvas: `onDrop` gets the canvas point it was let go at,
 * a press that never moved calls `onClick`, and Escape puts everything back.
 */
export function useConnectionDrag<T>(options: {
  toCanvas: (event: PointerEvent) => Vector
  onDrop: (item: T, at: Vector) => void
  onClick?: (item: T) => void
}) {
  const drag = shallowRef<ConnectionDrag<T> | null>(null)

  function start(event: PointerEvent, item: T) {
    if (event.button !== 0 || !(event.currentTarget instanceof Element)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.value = { item, start: { x: event.clientX, y: event.clientY }, at: null }
  }

  function move(event: PointerEvent) {
    const current = drag.value
    if (!current) return
    const moved = Math.hypot(event.clientX - current.start.x, event.clientY - current.start.y)
    if (!current.at && moved < DRAG_THRESHOLD) return
    drag.value = { ...current, at: options.toCanvas(event) }
  }

  function end() {
    const current = drag.value
    drag.value = null
    if (current?.at) options.onDrop(current.item, current.at)
    else if (current) options.onClick?.(current.item)
  }

  function cancel() {
    drag.value = null
  }

  useEventListener(
    window,
    'keydown',
    (event: KeyboardEvent) => {
      if (!drag.value || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    },
    { capture: true }
  )

  return { drag, start, move, end, cancel }
}
