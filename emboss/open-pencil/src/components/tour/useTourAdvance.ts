import { useTimeoutFn } from '@vueuse/core'
import { computed, watch } from 'vue'

import { SECOND_MS } from '@open-pencil/std/timing'
import { useOpenOverlays } from '@open-pencil/vue/lifecycle/overlays'

import { nextTourStep, tourPointerHeld, tourStepDone, type TourRun } from '@/app/tour'

/** Long enough to see that the step is done and what it did. */
const DONE_MS = 1.5 * SECOND_MS

/**
 * Goes on by itself a moment after a step is done, but never in the middle of something: a press
 * held down, text being typed, or an open picker, in which the person may still be choosing.
 */
export function useTourAdvance({ store }: TourRun): void {
  const overlays = useOpenOverlays()
  const free = computed(
    () => !tourPointerHeld.value && !overlays?.holdsKeys() && store.state.editingTextId === null
  )
  const { start, stop } = useTimeoutFn(nextTourStep, DONE_MS, { immediate: false })
  watch([tourStepDone, free], ([done, isFree]) => (done && isFree ? start() : stop()))
}
