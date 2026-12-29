import type { ReplyLimits } from '#collab/room/transport'

import { SECOND_MS } from '@open-pencil/std/timing'

const MEGABYTE = 1024 * 1024

/** What a host takes from guests. A guest past a limit is disconnected. */
export const HOST_LIMITS = {
  /** People waiting to be let in at once. */
  waiting: 20,
  /** Connections being made at once. */
  connecting: 8,
  /** Tries of guests remembered at once for one link, answered or not. */
  introductions: 64,
  /** A message from someone not let in yet. */
  doorMessageBytes: 4 * 1024,
  /** An edit, with the images and videos in it, as sent and unpacked. */
  messageBytes: 128 * MEGABYTE,
  /** What someone who may only look answers, which holds no more than the removals they know of. */
  viewerReplyBytes: 16 * MEGABYTE,
  /** How far someone has every client's changes: a few bytes for each that ever edited. */
  stateVectorBytes: MEGABYTE,
  /** A guest's presence: name, cursor, and selection. */
  presenceBytes: 48 * 1024,
  /** Bytes and messages a guest may send at once, and each second after that. */
  burstBytes: 192 * MEGABYTE,
  bytesPerSecond: 16 * MEGABYTE,
  burstMessages: 4000,
  messagesPerSecond: 400,
  /** What one edit may spell, a layer taking about 250: a few bytes can spell millions. */
  editValues: 4_000_000,
  /**
   * How long the host works on what a guest sends, in milliseconds at once and in each second
   * after that. It counts the time itself, whatever takes it: a few bytes can unpack to thousands
   * of times that, or name most of the document. What comes from a guest beyond it waits, and
   * nothing of it is lost; only one with too much waiting is disconnected.
   */
  burstWorkMs: { edit: 4000, view: 2000 },
  workMsPerSecond: { edit: 400, view: 150 },
  /** How much more reading an edit counts for that brings nothing new. */
  idleWorkCost: 4,
  waitingBytes: 256 * MEGABYTE,
  /** The same for everyone together, unfinished messages included. */
  allWaitingBytes: 512 * MEGABYTE,
  /** Times a guest may open the board and ask for all of it; a shaky connection does so often. */
  burstSyncs: 60,
  syncsPerSecond: 0.5,
  /** Refused edits before a guest is disconnected. */
  burstRefusals: 5,
  refusalsPerSecond: 0.02,
  /** Edits the board has no room for, which an honest app of an older version may send. */
  burstTooLarge: 12,
  tooLargePerSecond: 0.05,
  /**
   * Messages the host tries to unseal on the introduction service for one link: many, as strangers
   * can send there too and must not use up what guests need, yet few enough to cost nothing.
   */
  burstArrivals: 8000,
  arrivalsPerSecond: 1000,
  /** Messages from people with the link that the host goes on to read. */
  burstKnocks: 120,
  knocksPerSecond: 4,
  /** What waits for one slow guest before its connection is given up: a whole board, and more. */
  queuedBytes: 640 * MEGABYTE,
  /** The same for all of them together, when the one with the most is given up. */
  allQueuedBytes: 1024 * MEGABYTE,
  /** People who were away too long and may still come back. */
  longAway: 50
} as const

/** The most a guest takes from the host in one message, a whole board included. */
export const GUEST_MESSAGE_BYTES = 576 * MEGABYTE
/**
 * What a whole board may unpack to and spell when a guest opens it: as much as any board that
 * guests can still add to (`size/budget.ts`).
 */
export const GUEST_BOARD_LIMITS: ReplyLimits = { bytes: 576 * MEGABYTE, values: 80_000_000 }
/** The same for apps that do not say they take large boards, which are those up to 1.0.1. */
export const OLD_GUEST_BOARD_LIMITS: ReplyLimits = { bytes: 240 * MEGABYTE, values: 15_000_000 }
/** The most a guest takes in one message about the visit, such as who else is here. */
export const GUEST_CONTROL_BYTES = 64 * 1024
/**
 * How long a guest works on what the host sends, as the host does for a guest: more, as a whole
 * board can take many seconds to open, yet never so much that the guest could not leave it.
 */
export const GUEST_WORK = { burstMs: 15_000, msPerSecond: 600 } as const
/** The most that may wait for that. */
export const GUEST_WAITING_BYTES = 768 * MEGABYTE
/** How much of what the host allows a guest uses, so an honest one never reaches the limit. */
export const PACED_SHARE = 0.7

/** Allows `burst` at once and `perSecond` over time. */
export interface Allowance {
  /** Whether there is room for `amount`, which it then uses up. */
  take(amount?: number): boolean
  /** Uses `amount` up even when there is no room for it, which then has to come back first. */
  spend(amount: number): void
  /** How long until there is room for `amount`; one past the burst waits for the whole of it. */
  waitMs(amount?: number): number
}

export function createAllowance(
  burst: number,
  perSecond: number,
  now: () => number = Date.now
): Allowance {
  let left = burst
  let at = now()
  const refill = () => {
    const time = now()
    left = Math.min(burst, left + (Math.max(0, time - at) / SECOND_MS) * perSecond)
    at = time
  }
  return {
    take(amount = 1) {
      refill()
      if (amount > left) return false
      left -= amount
      return true
    },
    spend(amount) {
      refill()
      left -= amount
    },
    waitMs(amount = 1) {
      refill()
      const missing = Math.min(amount, burst) - left
      return missing <= 0 ? 0 : Math.ceil((missing / perSecond) * SECOND_MS)
    }
  }
}
