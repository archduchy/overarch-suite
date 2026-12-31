import type { JSHandle, Page } from '@playwright/test'

import type { PageProbe } from '#tests/helpers/performance/probe'

/** How long the page did not answer, in milliseconds, for each time that was over 50. */
export type Blocks = number[]

/** Watches for tasks that keep the page from answering. */
export async function watchBlocks(page: Page): Promise<JSHandle<PageProbe<Blocks>>> {
  return page.evaluateHandle(() => {
    const found: number[] = []
    const note = (entries: PerformanceEntry[]) => {
      for (const { duration } of entries) found.push(Math.round(duration))
    }
    const observer = new PerformanceObserver((list) => note(list.getEntries()))
    observer.observe({ type: 'longtask' })
    return {
      read() {
        note(observer.takeRecords())
        return found
      },
      dispose: () => observer.disconnect()
    }
  })
}
