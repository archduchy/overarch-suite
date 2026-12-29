import { SOMEONE } from '#collab/cause'
import type { ReplyLimits } from '#collab/room/transport'
import type { RoomPurse } from '#collab/settling'
import type * as Y from 'yjs'

import type { UnbuiltChange } from '../gate/shown'
import { GUEST_BOARD_LIMITS, OLD_GUEST_BOARD_LIMITS } from '../wire/limits'
import { COPIES, noCost, type Cost } from './cost'
import type { Payer, VisitPaid } from './payers'
import type { Tally } from './tally'
import { createUnbuiltLedger } from './unbuilt'

const MEGABYTE = 1024 * 1024

/**
 * How large a board guests can make, in bytes of the host's memory as `cost.ts` counts them. One
 * tab of the app has some four gigabytes, and drawing and saving the board need part of that.
 */
export interface SizeLimits {
  /** Everything on the board. The host's own edits go past it; guests add nothing then. */
  readonly board: number
  /**
   * What of the board is sent to someone who opens it, before packing. Guests take a larger
   * message from the host (`GUEST_BOARD_LIMITS`), so they can open what the host has added too.
   */
  readonly sent: number
  /** What all guests have put in together since the board was opened, also those who left. */
  readonly guests: number
  /** What one of them has. */
  readonly guest: number
  /** What of it apps write by themselves, following what the guest changed. */
  readonly reactions: number
  /** What counts as a small edit, such as moving or renaming, which goes on when there is no room. */
  readonly small: number
  /** Room for small edits past the limits above: for each guest, and for all of them. */
  readonly guestReserve: number
  /** The latter also holds for a board that is full, there also by what is sent. */
  readonly reserve: number
  /**
   * How many layers instances may stand for that the board does not hold, past those from before.
   * An app sends the change to a component before the copies in its instances, so for a moment
   * thousands of them can be missing on an ordinary board.
   */
  readonly unbuilt: number
  /**
   * How many pictures and videos guests can add: one of them, all of them, and up to how many on
   * the whole board. A `.fig` file holds 65,535 at most, which leaves the host room for its own.
   */
  readonly pictures: { readonly guest: number; readonly guests: number; readonly board: number }
  /**
   * All comments together, of what is sent. A `.fig` file holds them as one text, and a text of
   * half a billion characters is the longest there is.
   */
  readonly comments: number
  /** The largest board an app can open: one that says it takes large ones, and any other. */
  readonly opened: { readonly now: ReplyLimits; readonly before: ReplyLimits }
}

export const SIZE_LIMITS: SizeLimits = {
  board: 3072 * MEGABYTE,
  sent: 384 * MEGABYTE,
  guests: 1536 * MEGABYTE,
  guest: 768 * MEGABYTE,
  reactions: 256 * MEGABYTE,
  small: 64 * 1024,
  guestReserve: 32 * MEGABYTE,
  reserve: 128 * MEGABYTE,
  unbuilt: 50_000,
  pictures: { guest: 10_000, guests: 20_000, board: 40_000 },
  comments: 128 * MEGABYTE,
  opened: { now: GUEST_BOARD_LIMITS, before: OLD_GUEST_BOARD_LIMITS }
}

/** The fewest bytes a value takes, twice as everything is, with what an edit may spell in any case. */
const VALUE_BYTES = 45
const VALUES_IN_ANY_CASE = 250_000

/** Which limit an edit would go past. */
export type FullReason = 'board' | 'guests' | 'you' | 'instances'

/** What an edit adds to the document, and what it takes from whom. */
export interface EditCost {
  readonly added: Cost
  /** By whom it counted for. */
  readonly freed: ReadonlyMap<Payer, Cost>
}

export const costOfNothing = (): { added: Cost; freed: Map<Payer, Cost> } => ({
  added: noCost(),
  freed: new Map()
})

/** The room one guest has for its edits, as the gate asks for it. */
export interface EditRoom {
  /** How many values an edit may spell that adds something, before it is read any further. */
  values(): number
  /** Tells whom what goes with an item of the document counts for. */
  readonly eachPaid: (item: Y.Item, isInside: boolean, visit: VisitPaid) => void
  /** The limit nearest to being reached. */
  scarcest(): FullReason
  /** Which limit an edit goes past, or null for one that fits. */
  findLimit(cost: EditCost): FullReason | null
  /**
   * The same for an edit by which instances stand for more or less than is held: how many bytes
   * more, and how many layers beyond those there were at first.
   */
  findLimitOfUnbuilt(cost: EditCost, unbuilt: { grown: number; beyond: number }): FullReason | null
  /** Has what instances stand for once the edit is applied count for the guest. */
  taken(): void
  /** Has the limits follow what instances stand for since the host changed something. */
  settle(): void
}

export interface Budget {
  roomOf(guestId: string): EditRoom
  /** Has the limits follow a change of the document, once the tally has counted it. */
  changed(): void
  /** The same for what instances stand for, which takes longer to find. */
  settle(): void
  /** How many bytes a guest can still add, small edits aside. */
  leftFor(guestId: string): number
  /** How full the board is for guests, where 1 is as full as it gets. */
  fullness(): number
  /** Whether someone who opens the board now can read all of it. */
  canOpen(takesLargeBoards: boolean): boolean
  /** The part of what a guest may add that it has used. */
  shareOf(guestId: string): number
  /** What the host's app may write for guests. */
  readonly purse: RoomPurse
}

export interface BudgetOptions {
  /** For which layers more or less is missing than when this was last asked. */
  unbuilt: () => readonly UnbuiltChange[]
  /** How long after there is room again what was refused is tried again. */
  retryAfterMs?: number
}

const isGuests = ({ guest, isUnassigned }: Payer) => guest !== undefined || isUnassigned

export function createBudget(
  tally: Tally,
  limits: SizeLimits,
  { unbuilt, retryAfterMs = 5000 }: BudgetOptions
): Budget {
  const ledger = createUnbuiltLedger((guestId, bytes) => tally.charge(guestId, bytes))
  /** The guest whose edit is about to be applied, if it changes what instances stand for. */
  let editing: string | null = null
  const boardLeft = () =>
    Math.min(limits.board - tally.total().bytes, (limits.sent - tally.total().sent) * COPIES)
  const left = (guestId: string): readonly (readonly [FullReason, number])[] => [
    ['you', limits.guest - tally.of(guestId)],
    ['guests', limits.guests - tally.guests().bytes],
    ['board', boardLeft()]
  ]
  const scarcest = (guestId: string) =>
    left(guestId).reduce((least, one) => (one[1] < least[1] ? one : least))
  const leftFor = (guestId: string) => Math.max(0, scarcest(guestId)[1])

  /**
   * What guests had put in when the board was last within its limits. The host's edits can take it
   * past them, and small ones of guests then go on until they have used the reserve.
   */
  let within = { bytes: 0, sent: 0 }

  /** The limit an edit goes past by the number of its pictures alone, however small they are. */
  function findPictureLimit(guestId: string, { added, freed }: EditCost): FullReason | null {
    if (added.pictures === 0) return null
    const grown = { you: added.pictures, guests: added.pictures, board: added.pictures }
    for (const [payer, { pictures }] of freed) {
      grown.board -= pictures
      if (isGuests(payer)) grown.guests -= pictures
      if (payer.guest === guestId) grown.you -= pictures
    }
    const { guest, guests, board } = limits.pictures
    if (grown.you > 0 && tally.picturesOf(guestId) + grown.you > guest) return 'you'
    if (grown.guests > 0 && tally.guests().pictures + grown.guests > guests) return 'guests'
    return grown.board > 0 && tally.total().pictures + grown.board > board ? 'board' : null
  }

  /** Whether an edit makes the comments more than one text of a file can hold. */
  function overfillsComments({ added, freed }: EditCost): boolean {
    let grown = added.comments
    for (const { comments } of freed.values()) grown -= comments
    return grown > 0 && tally.total().comments + grown > limits.comments
  }

  /** The limit an edit goes past by its size, counting what instances then stand for. */
  function findSizeLimit(
    guestId: string,
    { added, freed }: EditCost,
    built: number
  ): FullReason | null {
    const more = added.bytes + built
    const grown = { board: more, own: more, guests: more, sent: added.sent, guestsSent: added.sent }
    for (const [payer, less] of freed) {
      grown.board -= less.bytes
      grown.sent -= less.sent
      if (payer.guest === guestId) grown.own -= less.bytes
      if (!isGuests(payer)) continue
      grown.guests -= less.bytes
      grown.guestsSent -= less.sent
    }
    const now = tally.total()
    const guests = tally.guests()
    const isSmall = grown.board <= limits.small
    const spare = isSmall ? limits.reserve : 0
    const isSentFull =
      grown.sent > 0 &&
      now.sent + grown.sent > limits.sent &&
      (grown.sent > limits.small || guests.sent + grown.guestsSent > within.sent + limits.reserve)
    // What takes no more than it gives back always goes, whosever it was.
    if (grown.board <= 0) return isSentFull ? 'board' : null
    const own = limits.guest + (isSmall ? limits.guestReserve : 0)
    if (grown.own > 0 && tally.of(guestId) + grown.own > own) return 'you'
    if (grown.guests > 0 && guests.bytes + grown.guests > limits.guests + spare) return 'guests'
    const isFull =
      now.bytes + grown.board > limits.board &&
      (!isSmall || guests.bytes + grown.guests > within.bytes + limits.reserve)
    return isFull || isSentFull ? 'board' : null
  }

  function findLimit(guestId: string, cost: EditCost, built = 0): FullReason | null {
    const pictures = findPictureLimit(guestId, cost)
    if (pictures) return pictures
    return overfillsComments(cost) ? 'board' : findSizeLimit(guestId, cost, built)
  }

  /** What was let through and is not in the document yet, which it is within the same step. */
  const promised = new Map<string, number>()
  function hasRoom(bytes: number, cause: ReadonlySet<string>): boolean {
    let ahead = 0
    for (const more of promised.values()) ahead += more
    if (bytes + ahead > Math.min(limits.guests - tally.guests().bytes, boardLeft())) return false
    return Array.from(cause).every((id) => {
      const own = bytes / cause.size + (promised.get(id) ?? 0)
      return own <= Math.min(limits.reactions - tally.reactionsOf(id), limits.guest - tally.of(id))
    })
  }

  /** What was refused last to each group of people, until it is tried again. */
  const refused = new Map<string, { bytes: number; cause: ReadonlySet<string> }>()
  let tryAgain: (() => void) | null = null
  let retry: ReturnType<typeof setTimeout> | null = null
  function retryRefused() {
    if (!tryAgain || retry || refused.size === 0) return
    if (![...refused.values()].some(({ bytes, cause }) => hasRoom(bytes, cause))) return
    retry = setTimeout(() => {
      retry = null
      refused.clear()
      tryAgain?.()
    }, retryAfterMs)
  }

  const purse: RoomPurse = {
    mayWrite(bytes, cause) {
      if (!hasRoom(bytes, cause)) {
        refused.set(Array.from(cause).toSorted().join(','), { bytes, cause })
        return false
      }
      if (promised.size === 0) setTimeout(() => promised.clear(), 0)
      for (const id of cause) promised.set(id, (promised.get(id) ?? 0) + bytes / cause.size)
      return true
    },
    payAgain(bytes, cause) {
      const known = Array.from(cause).filter((id) => id !== SOMEONE)
      for (const id of known) tally.charge(id, bytes / known.length, 'reaction')
    },
    whenRoomier: (run) => (tryAgain = run)
  }

  return {
    leftFor,
    purse,
    changed() {
      if (editing !== null) ledger.settle(unbuilt(), editing)
      editing = null
      const { bytes, sent } = tally.total()
      if (bytes <= limits.board && sent <= limits.sent) within = { ...tally.guests() }
      retryRefused()
    },
    // Without a charge there is nothing to give back, and what is new is looked at with an edit.
    settle: () => ledger.isEmpty() || ledger.settle(unbuilt(), null),
    fullness: () =>
      Math.max(
        tally.total().bytes / limits.board,
        tally.total().sent / limits.sent,
        tally.guests().bytes / limits.guests,
        tally.total().pictures / limits.pictures.board,
        tally.guests().pictures / limits.pictures.guests
      ),
    canOpen(takesLargeBoards) {
      const { values, sent } = tally.total()
      const most = takesLargeBoards ? limits.opened.now : limits.opened.before
      return values <= most.values && sent <= most.bytes
    },
    shareOf: (guestId) =>
      Math.max(tally.of(guestId) / limits.guest, tally.picturesOf(guestId) / limits.pictures.guest),
    roomOf: (guestId) => ({
      values: () => VALUES_IN_ANY_CASE + Math.floor(leftFor(guestId) / VALUE_BYTES),
      eachPaid: (...item) => tally.eachPaid(...item),
      scarcest: () => scarcest(guestId)[0],
      findLimit: (cost) => findLimit(guestId, cost),
      findLimitOfUnbuilt(cost, { grown, beyond }) {
        if (grown <= 0) return null
        if (beyond > limits.unbuilt) return 'instances'
        return findLimit(guestId, cost, grown) && 'instances'
      },
      taken: () => (editing = guestId),
      settle: () => ledger.settle(unbuilt(), null)
    })
  }
}
