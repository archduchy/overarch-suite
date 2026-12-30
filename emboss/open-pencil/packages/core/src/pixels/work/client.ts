import { createDeferred, type Deferred } from '@open-pencil/std/async'

import { IS_BROWSER } from '#core/constants'

import { PICTURE_WORK, type PictureWork } from './work'

export interface WorkRequest {
  id: number
  method: keyof PictureWork
  args: readonly unknown[]
}

export type WorkReply = { id: number; result: unknown } | { id: number; error: string }

/** The painting worker, which every document of the window shares, and the calls it still owes. */
class WorkerClient {
  private readonly worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  private readonly calls = new Map<number, Deferred<unknown>>()
  private next = 0
  private broken: Error | null = null

  constructor() {
    this.worker.onmessage = (event: MessageEvent<WorkReply>) => {
      const reply = event.data
      const call = this.calls.get(reply.id)
      this.calls.delete(reply.id)
      if ('error' in reply) call?.reject(new Error(reply.error))
      else call?.resolve(reply.result)
    }
    this.worker.onerror = (event) => {
      this.broken = new Error(event.message || 'The painting worker stopped')
      for (const call of this.calls.values()) call.reject(this.broken)
      this.calls.clear()
    }
  }

  call = (method: keyof PictureWork, args: readonly unknown[]): Promise<unknown> => {
    if (this.broken) return Promise.reject(this.broken)
    const id = this.next++
    const call = createDeferred<unknown>()
    this.calls.set(id, call)
    // Copied, not transferred: the tiles stay in use here.
    this.worker.postMessage({ id, method, args } satisfies WorkRequest, [])
    return call.promise
  }
}

let shared: PictureWork | null = null

/** The painting work on another thread; null where there is none, as in tests and tools. */
export function workerPictureWork(): PictureWork | null {
  if (shared) return shared
  if (typeof Worker === 'undefined' || !IS_BROWSER) return null
  const { call } = new WorkerClient()
  const forwarded: Partial<Record<keyof PictureWork, unknown>> = {}
  for (const method of PICTURE_WORK) {
    forwarded[method] = (...args: readonly unknown[]) => call(method, args)
  }
  // Each entry forwards to the method of its own name, whose result comes back as it is.
  shared = forwarded as PictureWork
  return shared
}
