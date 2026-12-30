import type { PictureSession } from '@open-pencil/core/pixels'
import type { Mask, TileEdit, TileGrid } from '@open-pencil/pixels'
import { errorMessage } from '@open-pencil/std/errors'
import { messageStores } from '@open-pencil/vue/i18n'

import { toast } from '@/app/shell/ui'

import type { PictureMode } from './state'

export const pictureModeMessages = () => messageStores.painting.get()

/** Says why something did not work: the core's own sentence where it gave one. */
export function reportFailure(error: unknown): void {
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
