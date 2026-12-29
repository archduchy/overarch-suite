import {
  createNearWatch,
  FULL,
  type BoardGuest,
  type BoardMembership
} from '@open-pencil/collab/hosting'
import { messageStores } from '@open-pencil/vue/i18n'

import { toast } from '@/app/shell/ui'

/** What a guest can still do where nothing more fits; a copy only where the host allows one. */
export function whatStillWorks({ mayKeepCopy }: Pick<BoardMembership, 'mayKeepCopy'>): string {
  const messages = messageStores['collaboration/hosting'].get()
  return mayKeepCopy ? messages.stillWorksWithCopy : messages.stillWorks
}

/**
 * Says when little more fits on a board, or of this guest's own, and when nothing does, each once
 * until there was more room again. What it returns is called whenever the board's room or the guest's standing changed.
 */
export function followRoom(guest: BoardGuest): () => void {
  const comesNear = createNearWatch()
  const isUsedUp = createNearWatch(FULL)
  return () => {
    const state = guest.state()
    const room = guest.room()
    if (!room || state.phase !== 'on-board' || state.me.role !== 'edit') return
    const messages = messageStores['collaboration/hosting'].get()
    // Both are followed, as either can fall and rise again while the other stays.
    const own = { low: comesNear('own', room.share), gone: isUsedUp('own', room.share) }
    const board = { low: comesNear('board', room.fullness), gone: isUsedUp('board', room.fullness) }
    let news: string | undefined
    if (board.gone) news = messages.boardRoomGone
    else if (own.gone) news = messages.ownRoomGone
    else if (board.low) news = messages.boardRoomLow
    else if (own.low) news = messages.ownRoomLow
    if (news) toast.warning(`${news} ${whatStillWorks(state.me)}`, undefined, { lasting: true })
  }
}
