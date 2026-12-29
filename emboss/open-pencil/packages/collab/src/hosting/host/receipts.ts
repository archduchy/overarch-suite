import * as Y from 'yjs'

import { MINUTE_MS, SECOND_MS } from '@open-pencil/std/timing'

import { covers, type Person, type Snapshot, type StateVector } from '../gate/knowledge'
import { HOST_LIMITS } from '../wire/limits'

export interface ReceiptTiming {
  /** How long after the document changed a guest is asked what it has: at most once in that time. */
  askMs: number
  /** How long a guest may be connected after it was sent something until it counts as having it. */
  silentMs: number
}
const RECEIPT_TIMING: ReceiptTiming = { askMs: 30 * SECOND_MS, silentMs: 10 * MINUTE_MS }

/** How much one may have on its way, as someone who connects again and again and never answers. */
const MOST_UNCONFIRMED = 64

/** Whether someone with the document as of `one` has all there was at `other`. */
const isAsNew = (one: Snapshot, other: Snapshot) =>
  one.moment >= other.moment && covers(one.seen, other.seen)

/** What a guest was sent, and when it counts as having it, in the time it was connected. */
interface Sent {
  readonly snapshot: Snapshot
  readonly dueAt: number
}

export interface ReceiptOptions {
  person: Person
  /** The document as it is now. */
  snapshot: () => Snapshot
  /** Asks the guest for its changes, which every version of the app answers after what it did. */
  ask: () => void
  timing?: Partial<ReceiptTiming>
}

/**
 * Follows how much of what the host sent has reached a guest, across its connections. A connection
 * keeps the order of messages, and a guest answers a question for its changes once it has taken in
 * all that came before it: so what it does after its answer, it does knowing that. One that does
 * not answer is taken to know each thing a while after it was sent, whatever it answers to others.
 * Time away does not count, as what it did there may still come, and starts nothing over.
 */
export function createReceipts({ person, snapshot, ask, timing }: ReceiptOptions) {
  const { askMs, silentMs } = { ...RECEIPT_TIMING, ...timing }
  /** The question the guest has not answered; `sent` is null before it was given the document. */
  let question: { readonly sent: Snapshot | null } | null = null
  /** What it was sent and has not confirmed, oldest first. */
  let unconfirmed: Sent[] = []
  /** When this connection began, or null while there is none. */
  let openedAt: number | null = null
  /** How long the guest was connected before that. */
  let connectedMs = 0
  /** What the guest said it had as it asked for the document, or null before it has. */
  let hadAtFirst: StateVector | null = null
  let asking: ReturnType<typeof setTimeout> | undefined
  let waiting: ReturnType<typeof setTimeout> | undefined

  const connectedFor = () =>
    connectedMs + (openedAt === null ? 0 : Math.max(0, performance.now() - openedAt))

  /** Waits for when the oldest of what the guest was sent counts as having reached it. */
  function wait() {
    clearTimeout(waiting)
    waiting = undefined
    const next = unconfirmed.at(0)
    if (!next || openedAt === null) return
    waiting = setTimeout(outlast, Math.max(0, Math.ceil(next.dueAt - connectedFor())))
  }
  function outlast() {
    const now = connectedFor()
    for (const { snapshot: sent, dueAt } of unconfirmed) if (dueAt <= now) person.learn(sent)
    unconfirmed = unconfirmed.filter(({ dueAt }) => dueAt > now)
    wait()
  }
  /** Notes that the guest was sent the document as it is now. */
  function sendNow() {
    const now = snapshot()
    const last = unconfirmed.at(-1)
    if (last && isAsNew(last.snapshot, now)) return
    unconfirmed.push({ snapshot: now, dueAt: connectedFor() + silentMs })
    if (unconfirmed.length > MOST_UNCONFIRMED) {
      const oldest = unconfirmed.shift()
      if (oldest) person.learn(oldest.snapshot)
      wait()
    } else if (unconfirmed.length === 1) wait()
  }
  function confirm(sent: Snapshot) {
    person.learn(sent)
    unconfirmed = unconfirmed.filter((one) => !isAsNew(sent, one.snapshot))
    wait()
  }

  /** Before long, notes what the guest has been sent and asks for its changes. */
  function askLater() {
    if (openedAt === null || asking !== undefined) return
    asking = setTimeout(() => {
      asking = undefined
      if (openedAt === null) return
      sendNow()
      if (question === null) ask()
    }, askMs)
  }

  function closed() {
    connectedMs = connectedFor()
    openedAt = null
    clearTimeout(asking)
    asking = undefined
    clearTimeout(waiting)
    waiting = undefined
  }

  return {
    /** The guest opens the board, on this connection or anew. */
    opened() {
      closed()
      question = null
      hadAtFirst = null
      openedAt = performance.now()
      wait()
      // It is sent every change from now on, whether or not it asks for the document first.
      sendNow()
      askLater()
    },
    closed,
    /** Whether the guest still has to say what the host lacks of its changes. */
    isAsked: () => question !== null,
    /** The guest asks for the document and says how far it has it. */
    says(seen: StateVector) {
      hadAtFirst ??= seen
    },
    /** The guest is given what it lacks of the document, and from here on every change to it. */
    given() {
      sendNow()
      askLater()
    },
    /** The guest is asked for its changes. */
    asked() {
      question ??= { sent: hadAtFirst && snapshot() }
    },
    /** The guest's answer is in, and judged unless it builds on changes that are still to come. */
    answered(isJudged: boolean) {
      const answer = question
      question = null
      if (!answer || !isJudged) return
      if (answer.sent) {
        confirm(answer.sent)
        // What came after the question is asked for with the next one.
        if (!isAsNew(answer.sent, snapshot())) askLater()
      } else if (hadAtFirst) {
        // It cannot have more than there is, whatever it says.
        const { seen } = snapshot()
        const had = new Map<number, number>()
        for (const [client, clock] of seen)
          had.set(client, Math.min(clock, hadAtFirst.get(client) ?? 0))
        confirm({ seen: had, moment: 0 })
        askLater()
      }
    },
    /** The guest was sent a change, so what it knows is asked for again before long. */
    changed: askLater
  }
}

export type Receipts = ReturnType<typeof createReceipts>

/** Whether what a guest says it has can be read. */
export function isStateVector(data: Uint8Array): boolean {
  if (data.length > HOST_LIMITS.stateVectorBytes) return false
  try {
    Y.decodeStateVector(data)
    return true
  } catch {
    return false
  }
}
