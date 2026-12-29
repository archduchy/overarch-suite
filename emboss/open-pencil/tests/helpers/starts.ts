import { STARTS, type Start } from '@/app/starts/list'
import { openStart } from '@/app/starts/open'
import { getActiveStore } from '@/app/tabs'

import { settle } from '#tests/helpers/automation/handlers'

const PUBLIC = `${import.meta.dir}/../../public`

/** Answers the app's fetches with the files it ships; returns what puts the real fetch back. */
export function serveShippedFiles(): () => void {
  const saved = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (path: RequestInfo | URL) => new Response(Bun.file(`${PUBLIC}${String(path)}`)),
    { preconnect: saved.preconnect }
  )
  return () => {
    globalThis.fetch = saved
  }
}

/** Opens a start as its card does, and returns the document it opened in front. */
export async function openedStart(id: Start['id']) {
  const start = STARTS.find((entry) => entry.id === id)
  if (!start || !(await settle(openStart(start)))) throw new Error(`Could not open ${id}`)
  return getActiveStore()
}
