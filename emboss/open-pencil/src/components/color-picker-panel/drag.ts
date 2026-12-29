import { useEventListener } from '@vueuse/core'
import { clamp } from 'es-toolkit'
import { computed, ref } from 'vue'

import type { Vector } from '@open-pencil/scene-graph/primitives'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** How far a picker at `box` may move by `delta` and still lie wholly in the window. */
export function clampDrag(
  box: Box,
  delta: Vector,
  view: { width: number; height: number }
): Vector {
  return {
    x: clamp(delta.x, -box.left, Math.max(-box.left, view.width - box.width - box.left)),
    y: clamp(delta.y, -box.top, Math.max(-box.top, view.height - box.height - box.top))
  }
}

/** Controls keep their own presses; the rest of a header drags the picker. */
const CONTROLS = 'button, input, select, textarea, a, [role="tab"], [role="slider"]'

/**
 * Moving a picker by its header, as Figma's can be. The offset lasts while the picker is open;
 * call `reset` when it opens again.
 */
export function usePickerDrag() {
  const offset = ref<Vector>({ x: 0, y: 0 })
  let drag: { pointer: number; from: Vector; start: Vector; box: Box } | null = null

  function onPointerDown(event: PointerEvent) {
    const handle = event.currentTarget
    if (event.button !== 0 || !(handle instanceof HTMLElement)) return
    if (event.target instanceof Element && event.target.closest(CONTROLS)) return
    const content = handle.closest('[data-picker-content]')
    if (!content) return
    event.preventDefault()
    drag = {
      pointer: event.pointerId,
      from: { x: event.clientX, y: event.clientY },
      start: offset.value,
      box: content.getBoundingClientRect()
    }
  }

  useEventListener('pointermove', (event: PointerEvent) => {
    if (event.pointerId !== drag?.pointer) return
    const moved = clampDrag(
      drag.box,
      { x: event.clientX - drag.from.x, y: event.clientY - drag.from.y },
      { width: window.innerWidth, height: window.innerHeight }
    )
    offset.value = { x: drag.start.x + moved.x, y: drag.start.y + moved.y }
  })
  useEventListener(['pointerup', 'pointercancel'], () => {
    drag = null
  })

  return {
    style: computed(() => ({ translate: `${offset.value.x}px ${offset.value.y}px` })),
    onPointerDown,
    reset: () => {
      offset.value = { x: 0, y: 0 }
      drag = null
    }
  }
}
