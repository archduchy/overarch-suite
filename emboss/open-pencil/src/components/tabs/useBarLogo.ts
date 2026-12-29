import { useElementSize } from '@vueuse/core'
import type { MaybeComputedElementRef } from '@vueuse/core'
import { computed } from 'vue'

/** Free room the logo keeps from whatever is beside it. */
const LOGO_GAP_PX = 16

/**
 * Whether the logo fits in the middle of the bar: it is centred on the window and gives way to the
 * tabs, so nothing in the bar ever moves or narrows for it. Widths alone decide, so it holds in a
 * mirrored interface too, and it stays out until everything is measured.
 */
export function useBarLogo(parts: {
  bar: MaybeComputedElementRef
  start: MaybeComputedElementRef
  logo: MaybeComputedElementRef
  end: MaybeComputedElementRef
}) {
  const border = { box: 'border-box' } as const
  const { width: bar } = useElementSize(parts.bar)
  const { width: start } = useElementSize(parts.start, undefined, border)
  const { width: logo } = useElementSize(parts.logo, undefined, border)
  const { width: end } = useElementSize(parts.end, undefined, border)
  return computed(() => {
    if (bar.value === 0 || start.value === 0 || logo.value === 0) return false
    const beside = (bar.value - logo.value) / 2 - LOGO_GAP_PX
    return start.value <= beside && end.value <= beside
  })
}
