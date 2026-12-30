import { WorkerPool } from '#pixels/worker/pool'

/** Real workers for a test, ended when it is over. */
export async function withWorkers<T>(count: number, run: (pool: WorkerPool) => Promise<T>) {
  const workers = Array.from(
    { length: count },
    () => new Worker(new URL('./worker.ts', import.meta.url).href)
  )
  const pool = new WorkerPool(workers)
  try {
    return await run(pool)
  } finally {
    pool.close(new Error('The test is over'))
    for (const worker of workers) worker.terminate()
  }
}
