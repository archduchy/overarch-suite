/** Stands in for the browser's worker: answers a removal with what the test says it found. */
import type {
  BackgroundOutcome,
  BackgroundRequest,
  BackgroundResponse
} from '@/app/editor/picture/background/protocol'

export interface WorkerDouble {
  /** What the next pictures come to, in turn. `never` leaves one unanswered. */
  outcomes: (BackgroundOutcome | 'fails' | 'never')[]
  /** The pictures the workers were given. */
  given: Uint8Array[]
  /** How many are still open. */
  open: () => number
  restore: () => void
}

/** Replaces `Worker` until `restore` is called. */
export function useWorkerDouble(): WorkerDouble {
  const before = globalThis.Worker
  const running = new Set<object>()
  const double: WorkerDouble = {
    outcomes: [],
    given: [],
    open: () => running.size,
    restore: () => {
      globalThis.Worker = before
    }
  }

  class StandIn extends EventTarget {
    onmessage = null
    onmessageerror = null
    onerror = null

    constructor() {
      super()
      running.add(this)
    }

    postMessage(request: BackgroundRequest) {
      if (request.type === 'load') {
        double.given.push(request.bytes)
        return
      }
      const outcome = double.outcomes.shift() ?? 'fails'
      if (outcome === 'never') return
      const { id } = request
      const data: BackgroundResponse =
        outcome === 'fails'
          ? { type: 'failed', id, error: 'unreadable' }
          : { type: 'outcome', id, outcome }
      setTimeout(() => {
        if (running.has(this)) this.dispatchEvent(new MessageEvent('message', { data }))
      }, 0)
    }

    terminate() {
      running.delete(this)
    }
  }
  globalThis.Worker = StandIn as typeof Worker
  return double
}
