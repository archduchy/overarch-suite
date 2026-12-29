import { delay } from 'es-toolkit'

import { getTextMeasurer } from '@open-pencil/core/layout'

/** How long a call waits for the app's first canvas before it goes on without one. */
const FIRST_CANVAS_MS = 5000
const POLL_MS = 20

/**
 * Resolves once a canvas measures text. The first document of a fresh start opens before its
 * canvas does: until then text sizes are estimates, so an agent would read a size that changes
 * under it a moment later. Without a page to draw on, as in tests, there is nothing to wait for.
 */
export async function firstCanvas(signal?: AbortSignal): Promise<void> {
  if (typeof document === 'undefined' || !document.querySelector('#app')) return
  const end = performance.now() + FIRST_CANVAS_MS
  while (performance.now() < end) {
    if (getTextMeasurer() || signal?.aborted) return
    await delay(POLL_MS)
  }
}
