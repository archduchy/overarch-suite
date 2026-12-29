import { unrefElement, useMutationObserver, useResizeObserver } from '@vueuse/core'
import type { MaybeComputedElementRef } from '@vueuse/core'
import { computed, nextTick, ref } from 'vue'

interface Place {
  /** From the start of the row; negative in a mirrored one. */
  offset: number
  width: number
}

/**
 * Follows the chosen item of a row of buttons, for a pill drawn behind it that glides to the next
 * one. The pill lies at the start of the row and its place is counted from there, so it holds in a
 * mirrored interface too. `style` is undefined until the row is measured, and while nothing in it
 * is chosen.
 */
export function useGlide(row: MaybeComputedElementRef, chosen: string) {
  const place = ref<Place | null>(null)
  /** The pill moves between places; its first one it takes at once. */
  const settled = ref(false)

  function measure(): void {
    const list = unrefElement(row)
    const item = list?.querySelector<HTMLElement>(chosen)
    if (!list || !item || item.offsetWidth === 0) {
      place.value = null
      settled.value = false
      return
    }
    const { offsetLeft: left, offsetWidth: width } = item
    const mirrored = getComputedStyle(list).direction === 'rtl'
    const next = { offset: mirrored ? left + width - list.clientWidth : left, width }
    const moved = place.value?.offset !== next.offset || place.value.width !== next.width
    if (!moved) return
    const first = place.value === null
    place.value = next
    if (first) void nextTick(() => requestAnimationFrame(() => (settled.value = true)))
  }

  useResizeObserver(row, measure)
  useMutationObserver(row, measure, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ['data-state', 'aria-selected']
  })

  return {
    settled,
    style: computed(() =>
      place.value
        ? { width: `${place.value.width}px`, translate: `${place.value.offset}px 0` }
        : undefined
    )
  }
}
