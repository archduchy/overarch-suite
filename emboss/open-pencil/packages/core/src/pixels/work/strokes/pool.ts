import type { WorkerPool } from '@open-pencil/pixels'

import { BROWSER_NAVIGATOR, IS_BROWSER } from '#core/constants'
import { keptPool, type KeptPool } from '#core/pixels/work/pool'

const MOST_WORKERS = 8
/** After this many pools broke, everything is worked out on the page for good. */
const MOST_FAILURES = 3
/** How long the workers stay without a job, as each holds memory of its own. */
const IDLE_MS = 60_000

const startWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })

let shared: KeptPool | null = null
let failures = 0

/**
 * The workers that big brushes, masks and the other work on pictures share, started when they are
 * first needed; null where there are none, as in tests and tools. To be asked for anew each time,
 * as they end when nothing needs them.
 */
export function workerStrokePool(): WorkerPool | null {
  if (shared) {
    shared.use()
    return shared.pool
  }
  if (typeof Worker === 'undefined' || !IS_BROWSER || failures >= MOST_FAILURES) return null
  // One core stays free for the page.
  const cores = BROWSER_NAVIGATOR?.hardwareConcurrency ?? 1
  shared = keptPool(startWorker, {
    count: Math.min(MOST_WORKERS, Math.max(1, cores - 1)),
    idleAfter: IDLE_MS,
    onEnd: (failed) => {
      shared = null
      if (failed) failures++
    }
  })
  return shared.pool
}
