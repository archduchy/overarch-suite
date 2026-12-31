import { WorkerPool, type OwnWorker } from '@open-pencil/pixels'

/** Workers that end by themselves. */
export interface KeptPool {
  readonly pool: WorkerPool
  /** Keeps the workers for another while. */
  use(): void
  end(reason: Error): void
}

interface PoolLife {
  count: number
  idleAfter: number
  /** Called once the workers are gone: idle for long enough, or because one `failed`. */
  onEnd: (failed: boolean) => void
}

const reasonOf = (event: ErrorEvent): Error =>
  new Error(event.message || 'A painting worker stopped')

/** A worker of its own for one piece of work, which is ended to stop that at once. */
function ownWorker(start: () => Worker, failed: (reason: Error) => void): OwnWorker {
  const worker = start()
  worker.onerror = (event) => failed(reasonOf(event))
  return { port: worker, end: () => worker.terminate() }
}

/** Starts workers that end once they had no job for a while, or as soon as one of them crashed. */
export function keptPool(start: () => Worker, { count, idleAfter, onEnd }: PoolLife): KeptPool {
  const workers = Array.from({ length: count }, start)
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = (reason: Error, failed: boolean) => {
    clearTimeout(timer)
    if (pool.ended) return
    onEnd(failed)
    pool.close(reason)
    for (const worker of workers) worker.terminate()
  }
  const use = () => {
    clearTimeout(timer)
    if (pool.ended) return
    // One that opened a job meanwhile starts the wait again when that is done.
    timer = setTimeout(() => {
      if (pool.openJobs === 0) stop(new Error('The painting workers were idle'), false)
    }, idleAfter)
  }
  const pool = new WorkerPool(workers, {
    own: (failed) => ownWorker(start, failed),
    // Also between two tiles of the same work, so this only starts the wait.
    onIdle: use
  })
  for (const worker of workers) worker.onerror = (event) => stop(reasonOf(event), true)
  use()
  return { pool, use, end: (reason) => stop(reason, false) }
}
