/** Stands in for the browser's worker: answers a removal with what the test says it found. */
import {
  removePlainBackground,
  takeApart,
  type RemovalOptions,
  type RGBAImage
} from '@open-pencil/core/images'
import { decodePNG, encodePNG, TileGrid } from '@open-pencil/pixels'

import type {
  BackgroundOutcome,
  BackgroundRequest,
  BackgroundResponse
} from '@/app/editor/picture/background/protocol'

export interface WorkerDouble {
  /** What the next pictures come to, in turn. `never` leaves one unanswered. */
  outcomes: (BackgroundOutcome | 'fails' | 'never')[]
  /** Whether the pixels a worker is given are really worked on, instead of `outcomes`. */
  real: boolean
  /** The pictures the workers were given. */
  given: Uint8Array[]
  /** How many are still open. */
  open: () => number
  restore: () => void
}

/** What the real worker answers, which reads and writes the picture through a canvas. */
async function cutOut(bytes: Uint8Array, options: RemovalOptions): Promise<BackgroundOutcome> {
  const grid = await decodePNG(bytes)
  const { width, height } = grid
  const before = { data: grid.toRgba(), width, height }
  const result = removePlainBackground(before, options)
  if (result.status === 'refused') return result
  const { image, doubt, removed, holes } = result
  const png = encode(image)
  const { colors, mask } = takeApart(before, image)
  const parts = { colors: colors && encode(colors), mask: encode(mask) }
  return { status: 'done', png, parts, doubt, removed, holes }
}

const encode = ({ data, width, height }: RGBAImage) =>
  new Uint8Array(encodePNG(TileGrid.fromRgba(new Uint8ClampedArray(data), width, height)))

/** Replaces `Worker` until `restore` is called. */
export function useWorkerDouble(): WorkerDouble {
  const before = globalThis.Worker
  const running = new Set<object>()
  const double: WorkerDouble = {
    outcomes: [],
    real: false,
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

    private bytes = new Uint8Array()

    constructor() {
      super()
      running.add(this)
    }

    postMessage(request: BackgroundRequest) {
      if (request.type === 'load') {
        double.given.push(request.bytes)
        this.bytes = request.bytes
        return
      }
      const { id, options } = request
      if (double.real) {
        void cutOut(this.bytes, options).then((outcome) =>
          this.answer({ type: 'outcome', id, outcome })
        )
        return
      }
      const outcome = double.outcomes.shift() ?? 'fails'
      if (outcome === 'never') return
      const data: BackgroundResponse =
        outcome === 'fails'
          ? { type: 'failed', id, error: 'unreadable' }
          : { type: 'outcome', id, outcome }
      setTimeout(() => this.answer(data), 0)
    }

    private answer(data: BackgroundResponse) {
      if (running.has(this)) this.dispatchEvent(new MessageEvent('message', { data }))
    }

    terminate() {
      running.delete(this)
    }
  }
  globalThis.Worker = StandIn as typeof Worker
  return double
}
