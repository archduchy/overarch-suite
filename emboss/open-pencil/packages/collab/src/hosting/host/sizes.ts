import type { Budget } from '../size/budget'
import { createNearWatch, FULL } from '../size/near'
import { encodeControl } from '../wire/messages'
import type { LinkSession } from '../wire/session'

/** How often guests and the host hear how full the board is, while it changes. */
const SIZE_NEWS_MS = 500
/** A guest hears again when what it can add has changed by this part of it, or this much. */
const ROOM_STEP = { part: 0.05, bytes: 64 * 1024 } as const
const EVERYONE = ''

interface SizedGuest {
  readonly id: string
  readonly session: LinkSession | null
}
export interface SizedSeat {
  readonly number: number
  /** The room the guest was last told it has; null when it is to hear anew, as after an edit. */
  told: number | null
}

export interface SizeNewsOptions<Guest extends SizedGuest> {
  seats: ReadonlyMap<Guest, SizedSeat>
  /** The limits of the board that is open, or null while there is none. */
  budget: () => Budget | null
  /** How full the board is, or someone's part of it, changed enough to show. */
  onSize: () => void
  /** A guest has used most of its share or, without one, guests can add little or no more. */
  onNearFull: (guest: Guest | null, isFull: boolean) => void
}

/** Tells guests what they can still add, and the host how full the board is. */
export function createSizeNews<Guest extends SizedGuest>({
  seats,
  budget: current,
  onSize,
  onNearFull
}: SizeNewsOptions<Guest>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The sizes the host was last told, as it shows them. */
  let shown = ''
  /** Who has been said to be near a limit: guests by their IDs, and the board as a whole. */
  let comesNear = createNearWatch()
  let becomesFull = createNearWatch(FULL)

  function tellGuest(guest: Guest, seat: SizedSeat, budget: Budget) {
    const left = budget.leftFor(guest.id)
    const step = Math.max(ROOM_STEP.bytes, (seat.told ?? 0) * ROOM_STEP.part)
    const isNews =
      seat.told === null || Math.abs(left - seat.told) > step || (left === 0 && seat.told > 0)
    if (!isNews) return
    seat.told = left
    const [fullness, share] = [budget.fullness(), budget.shareOf(guest.id)]
    guest.session?.sendAhead(
      encodeControl({ type: 'room', seat: seat.number, left, fullness, share })
    )
  }

  function tell() {
    const budget = current()
    if (!budget) return
    budget.settle()
    for (const [guest, seat] of seats) tellGuest(guest, seat, budget)
    const guests = Array.from(seats.keys())
    const fullness = budget.fullness()
    const sizes = [fullness, ...guests.map(({ id }) => budget.shareOf(id))]
      .map((size) => Math.round(size * 100))
      .join(' ')
    if (sizes !== shown) {
      shown = sizes
      onSize()
    }
    const isNear = comesNear(EVERYONE, fullness)
    const isFull = becomesFull(EVERYONE, fullness)
    if (isNear || isFull) onNearFull(null, isFull)
    for (const guest of guests) {
      if (comesNear(guest.id, budget.shareOf(guest.id))) onNearFull(guest, false)
    }
  }

  return {
    tell,
    /**
     * Has the news follow a change of the board, a while later for all changes till then, and at
     * once for a document just opened.
     */
    changed() {
      timer ??= setTimeout(
        () => {
          timer = undefined
          tell()
        },
        shown === '' ? 0 : SIZE_NEWS_MS
      )
    },
    /** Starts anew, as with another document. */
    clear() {
      clearTimeout(timer)
      timer = undefined
      // What the host shows of the document before says nothing of the next one.
      shown = ''
      comesNear = createNearWatch()
      becomesFull = createNearWatch(FULL)
    }
  }
}
