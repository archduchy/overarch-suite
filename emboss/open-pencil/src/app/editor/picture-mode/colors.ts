import { watch } from 'vue'

import { openPictureMode } from './painting'
import { setMaskColors } from './settings'
import type { PictureMode } from './state'

/** Takes the colors for what `mode` paints on, unless another document's picture is in front. */
export function takeColors(mode: PictureMode): void {
  const front = openPictureMode()
  if (front === null || front === mode) setMaskColors(mode.session?.part === 'mask')
}

/** All documents share the colors, so another picture coming to the front brings its own along. */
export function useMaskColors(): void {
  watch(
    openPictureMode,
    (mode) => {
      if (mode) takeColors(mode)
    },
    { immediate: true, flush: 'sync' }
  )
}
