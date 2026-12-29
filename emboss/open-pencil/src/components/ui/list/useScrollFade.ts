import { useMutationObserver, useResizeObserver, useScroll } from '@vueuse/core'
import { computed, shallowRef, type ShallowRef } from 'vue'

/** What an edge hides may be this much smaller than a line and still count as nothing. */
const EDGE_TOLERANCE_PX = 4

/**
 * The attributes `scrollFade` (`src/theme/scroll-fade.ts`) reads, for the box to bind: which ends
 * of it hide content. What is
 * in it is watched too, since a page that grows does not resize the box.
 */
export function useScrollFade(scroller: Readonly<ShallowRef<HTMLElement | null | undefined>>) {
  const { arrivedState, measure } = useScroll(scroller, {
    offset: { top: EDGE_TOLERANCE_PX, bottom: EDGE_TOLERANCE_PX }
  })
  const children = shallowRef<HTMLElement[]>([])
  const collect = () => {
    children.value = [...(scroller.value?.children ?? [])].filter(
      (child) => child instanceof HTMLElement
    )
    measure()
  }
  useResizeObserver(scroller, collect)
  useResizeObserver(children, () => measure())
  useMutationObserver(scroller, collect, { childList: true })

  return computed(() => ({
    'data-more-above': !arrivedState.top || undefined,
    'data-more-below': !arrivedState.bottom || undefined
  }))
}
