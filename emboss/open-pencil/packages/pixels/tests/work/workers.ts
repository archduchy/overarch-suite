import { WorkerPool } from '#pixels/worker/pool'

const start = () => new Worker(new URL('../worker/worker.ts', import.meta.url).href)

/** How many workers were started for one piece of work, and how many of them are ended. */
export interface OwnCount {
  started: number
  ended: number
}

/** Real workers that can also start one more for work that needs its own. */
export async function withOwnWorkers<T>(
  count: number,
  run: (pool: WorkerPool, own: OwnCount) => Promise<T>
): Promise<T> {
  const workers = Array.from({ length: count }, start)
  const own: OwnCount = { started: 0, ended: 0 }
  const pool = new WorkerPool(workers, {
    own: () => {
      const port = start()
      own.started++
      return {
        port,
        end: () => {
          own.ended++
          port.terminate()
        }
      }
    }
  })
  try {
    return await run(pool, own)
  } finally {
    pool.close(new Error('The test is over'))
    for (const worker of workers) worker.terminate()
  }
}
