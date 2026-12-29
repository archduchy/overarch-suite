import type { BoardHost, BoardPerson } from '@open-pencil/collab/hosting'
import { errorMessage } from '@open-pencil/std/errors'
import { messageStores } from '@open-pencil/vue/i18n'

import type { HostedBoard } from '@/app/collab/hosting/host'
import { toast, type ToastAction } from '@/app/shell/ui'

import { removalOffer } from './removal'

/** Runs a change that gives the board another link, and says so once it has one. */
async function withNewLink(
  change: () => Promise<unknown>,
  done: () => string,
  offer?: () => ToastAction | undefined
): Promise<void> {
  try {
    await change()
    toast.info(done(), offer?.())
  } catch (error) {
    console.warn('A board’s link could not be replaced:', errorMessage(error))
  }
}

/**
 * Takes someone off the board; its link changes with it, which the host has to know. What they
 * added stays, with the offer to remove it too when that is more than a little.
 */
export function removePerson(
  board: Pick<HostedBoard, 'store' | 'host'>,
  person: BoardPerson
): void {
  const { id, name } = person
  void withNewLink(
    () => board.host.remove(id),
    () => messageStores['collaboration/hosting'].get().personRemoved({ name }),
    () => removalOffer(board, person)
  )
}

/** Gives the board a new link, so whoever has the old one can no longer come in by it. */
export function replaceLink(host: BoardHost): void {
  void withNewLink(
    () => host.replaceLink(),
    () => messageStores['collaboration/hosting'].get().linkChanged
  )
}
