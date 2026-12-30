import { errorMessage } from '@open-pencil/std/errors'

import type { WorkReply, WorkRequest } from './client'
import { browserJournals } from './opfs'
import { createPictureWork } from './work'

const work = createPictureWork(browserJournals())

async function answer({ id, method, args }: WorkRequest): Promise<WorkReply> {
  // The client's proxy pairs each method with its own arguments.
  const run = work[method] as (...values: readonly unknown[]) => Promise<unknown>
  try {
    return { id, result: await run(...args) }
  } catch (error) {
    return { id, error: errorMessage(error) }
  }
}

self.onmessage = async (event: MessageEvent<WorkRequest>) => {
  self.postMessage(await answer(event.data), { transfer: [] })
}
