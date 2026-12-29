import { createNearWatch, type BoardHostEvent } from '@open-pencil/collab/hosting'
import { messageStores } from '@open-pencil/vue/i18n'

import { toast, type ToastAction } from '@/app/shell/ui'

/** A guest who sends too much again and again is named this often at most. */
const REPEAT_MS = 60_000
/** News of two sentences stays long enough to read. */
const LASTING = { lasting: true } as const

export interface BoardNewsOptions {
  /** Opens the board again without its past changes, which frees the room they take. */
  makeRoom: () => void
}

/** Tells the host what happens on their board, in a message of a few seconds each. */
export function createBoardNews({ makeRoom }: BoardNewsOptions) {
  /** When each kind of news that a guest can cause at will was last told of each of them. */
  const told = new Map<string, number>()
  /** Whether the board was still nearly full after room was made, which the host then knows. */
  let knownFull = false

  function isRepeated(kind: BoardHostEvent['kind'], personId: string): boolean {
    const now = Date.now()
    for (const [key, at] of told) if (now - at >= REPEAT_MS) told.delete(key)
    const key = `${kind} ${personId}`
    if (told.has(key)) return true
    told.set(key, now)
    return false
  }

  const roomAction = (): ToastAction => ({
    label: messageStores['collaboration/hosting'].get().makeRoom,
    run(id) {
      toast.remove(id)
      makeRoom()
    }
  })

  function announce(event: BoardHostEvent): void {
    const { kind, person } = event
    const messages = messageStores['collaboration/hosting'].get()
    if (!person) {
      const isFull = kind === 'near-full' && event.isFull
      const news = isFull ? messages.boardNowFull : messages.boardNearFull
      if (!knownFull) toast.warning(news, roomAction())
      knownFull = false
      return
    }
    const { name } = person
    if (kind === 'joined') toast.info(messages.personJoined({ name }))
    else if (kind === 'left') toast.info(messages.personLeft({ name }))
    else if (kind === 'dropped') toast.warning(messages.personDropped({ name }))
    else if (kind === 'edit-refused') toast.info(messages.editRefused({ name }))
    else if (kind === 'near-full') {
      if (!isRepeated(kind, person.id))
        toast.warning(messages.personNearFull({ name }), roomAction())
    } else if (kind === 'too-large') {
      if (!isRepeated(kind, person.id))
        toast.warning(messages.personTooLarge({ name }), undefined, LASTING)
    } else if (kind === 'cannot-open') {
      const isOld = event.why === 'old-version'
      toast.warning(
        messages[isOld ? 'cannotOpenOldVersion' : 'cannotOpenTooLarge']({ name }),
        undefined,
        LASTING
      )
    }
  }

  return {
    announce,
    /** Says what making room came to: how full the board still is, where 1 is full. */
    roomMade(fullness: number): void {
      const messages = messageStores['collaboration/hosting'].get()
      knownFull = createNearWatch()('board', fullness)
      if (knownFull)
        toast.warning(messages.stillFull({ percent: fullPercent(fullness) }), undefined, LASTING)
      else toast.info(messages.roomMade)
    }
  }
}

export type BoardNews = ReturnType<typeof createBoardNews>

/** How full a board is as people read it; the host's own work can go past what guests can add. */
export function fullPercent(fullness: number): string {
  return String(Math.min(100, Math.floor(fullness * 100)))
}
