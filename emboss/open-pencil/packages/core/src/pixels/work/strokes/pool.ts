import { WorkerPool } from '@open-pencil/pixels'

import { BROWSER_NAVIGATOR, IS_BROWSER } from '#core/constants'

const MOST_WORKERS = 8
/** After this many pools broke, big brushes are drawn on the page for good. */
const MOST_FAILURES = 3

let shared: WorkerPool | null = null
let failures = 0

/**
 * The workers that big brushes share, started when the first one is used; null where there are
 * none, as in tests and tools.
 */
export function workerStrokePool(): WorkerPool | null {
  if (shared) return shared
  if (typeof Worker === 'undefined' || !IS_BROWSER || failures >= MOST_FAILURES) return null
  // One core stays free for the page.
  const cores = BROWSER_NAVIGATOR?.hardwareConcurrency ?? 1
  const count = Math.min(MOST_WORKERS, Math.max(1, cores - 1))
  const workers = Array.from(
    { length: count },
    () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  )
  const pool = new WorkerPool(workers)
  const stop = (event: ErrorEvent) => {
    if (shared !== pool) return
    shared = null
    failures++
    pool.close(new Error(event.message || 'A painting worker stopped'))
    for (const worker of workers) worker.terminate()
  }
  for (const worker of workers) worker.onerror = stop
  shared = pool
  return pool
}
