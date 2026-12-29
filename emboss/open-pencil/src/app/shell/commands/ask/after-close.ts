import { nextTick } from 'vue'

import { SECOND_MS, sleep } from '@open-pencil/std/timing'

/** Marks the palette's window, so what waits for it to go can tell. */
export const PALETTE_SELECTOR = '[data-command-palette]'
const CLOSE_MS = SECOND_MS
const CLOSE_CHECK_MS = 16

/**
 * Runs `action` once the palette is gone and has given the focus back. A command on the canvas
 * selection does nothing while the palette's search field has the focus, and a control shown
 * earlier would lose the focus again.
 */
export async function afterPaletteCloses(action: () => unknown): Promise<void> {
  const deadline = performance.now() + CLOSE_MS
  await nextTick()
  while (document.querySelector(PALETTE_SELECTOR) && performance.now() < deadline) {
    await sleep(CLOSE_CHECK_MS)
  }
  // The focus goes back in a task of its own.
  await sleep(0)
  await action()
}
