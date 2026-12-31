import { shallowReactive } from 'vue'

import type { PictureSession } from '@open-pencil/core/pixels'
import type { Mask, TileEdit, TileGrid, WorkOptions } from '@open-pencil/pixels'
import { errorMessage, isAbortError } from '@open-pencil/std/errors'
import { messageStores } from '@open-pencil/vue/i18n'

import { toast } from '@/app/shell/ui'

import type { BusyWork, PictureMode } from './state'

export const pictureModeMessages = () => messageStores.painting.get()

/** How long slow work on the page goes on before the page gets time for other things. */
export const SLICE_MS = 12

export const nextTask = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve)
  })

/**
 * Says why something did not work: the core's own sentence where it gave one. What the person
 * stopped has not failed.
 */
export function reportFailure(error: unknown): void {
  if (isAbortError(error)) return
  console.warn('Editing the picture failed', error)
  toast.error(errorMessage(error) || pictureModeMessages().failed)
}

/** Runs something that may fail, telling the person when it does. Gives whether it worked. */
export async function attempt(mode: PictureMode, work: () => Promise<unknown>): Promise<boolean> {
  mode.working++
  try {
    await work()
    return true
  } catch (error) {
    reportFailure(error)
    return false
  } finally {
    mode.working--
  }
}

/**
 * Runs work that takes a while: the options row shows how far it is, with a button that stops it.
 * One at a time. Gives whether it went through.
 */
export async function slowly(
  mode: PictureMode,
  work: (options: WorkOptions) => Promise<unknown>
): Promise<boolean> {
  if (mode.busy) return false
  const control = new AbortController()
  const busy = shallowReactive<BusyWork>({ done: 0, stop: () => control.abort() })
  mode.busy = busy
  const worked = await attempt(mode, () =>
    work({
      signal: control.signal,
      first: mode.onScreen(),
      onProgress(done, all) {
        busy.done = all > 0 ? done / all : 0
      }
    })
  )
  if (mode.busy === busy) mode.busy = null
  return worked
}

/** Changes pixels as one undo step. */
export function editPixels(
  mode: PictureMode,
  label: string,
  edit: (grid: TileGrid, selection: Mask | null, session: PictureSession) => TileEdit
): Promise<boolean> {
  const { session } = mode
  if (!session) return Promise.resolve(false)
  return attempt(mode, () =>
    session.apply(label, (grid, selection) => edit(grid, selection, session))
  )
}
