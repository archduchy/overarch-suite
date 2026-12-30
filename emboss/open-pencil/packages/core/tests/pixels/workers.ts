import { WorkerPool } from '@open-pencil/pixels'
import { repoPath } from '@open-pencil/test-support/paths'

const workers: Worker[] = []

/** Workers that draw big brushes, as the app starts them. */
export function startWorkers(count = 3): WorkerPool {
  const url = Bun.pathToFileURL(repoPath('packages/core/src/pixels/work/strokes/worker.ts')).href
  const made = Array.from({ length: count }, () => new Worker(url))
  for (const worker of made) workers.push(worker)
  return new WorkerPool(made)
}

export function stopWorkers(): void {
  for (const worker of workers.splice(0)) worker.terminate()
}
