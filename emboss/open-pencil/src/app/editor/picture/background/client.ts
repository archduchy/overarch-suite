import type { RemovalOptions } from '@open-pencil/core/images'
import { createDeferred, type Deferred } from '@open-pencil/std/async'

import type { BackgroundOutcome, BackgroundRequest, BackgroundResponse } from './protocol'

/** One picture whose plain background a worker can remove, again and again in other ways. */
export interface BackgroundRemover {
  /** Fails with an `AbortError` when the remover is closed before it is done. */
  remove(options: RemovalOptions): Promise<BackgroundOutcome>
  /** Stops at once, whatever is still running. */
  close(): void
}

/** Starts a worker on the picture `bytes`. The caller closes it. */
export function openBackgroundRemover(bytes: Uint8Array): BackgroundRemover {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, Deferred<BackgroundOutcome>>()
  let lastId = 0
  let failed: Error | null = null

  function fail(error: Error) {
    failed = error
    for (const { reject } of waiting.values()) reject(error)
    waiting.clear()
  }

  worker.addEventListener('message', ({ data }: MessageEvent<BackgroundResponse>) => {
    const request = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.type === 'failed') request?.reject(new Error(data.error))
    else request?.resolve(data.outcome)
  })
  worker.addEventListener('error', (event) => fail(new Error(event.message)))

  const post = (request: BackgroundRequest, transfer: Transferable[] = []) =>
    worker.postMessage(request, transfer)
  // A copy, which goes to the worker whole; the document keeps its own.
  const copy = new Uint8Array(bytes)
  post({ type: 'load', bytes: copy }, [copy.buffer])

  return {
    remove(options) {
      if (failed) return Promise.reject(failed)
      const id = ++lastId
      const deferred = createDeferred<BackgroundOutcome>()
      waiting.set(id, deferred)
      post({ type: 'remove', id, options })
      return deferred.promise
    },
    close() {
      worker.terminate()
      fail(new DOMException('The background removal was stopped', 'AbortError'))
    }
  }
}
