// Who a peer's own changes to the room go back to: the person there, or others whose changes its
// app follows by itself.
import type * as Y from 'yjs'

import { mergeCauses, OWN_EDIT, UNKNOWN_CAUSE, type WriteCause } from '@open-pencil/scene-graph'

const CAUSE = Symbol('cause')

/** Changes the room for `cause`; as part of a change in progress, for the reason that one has. */
export function transactFor(
  ydoc: Y.Doc,
  cause: WriteCause,
  write: () => void,
  origin?: unknown
): void {
  ydoc.transact((transaction) => {
    if (!transaction.meta.has(CAUSE)) transaction.meta.set(CAUSE, cause)
    write()
  }, origin)
}

/** Why this peer changed the room. Without a reason given, nobody knows whose it is. */
export function causeOfTransaction({ meta }: Y.Transaction): WriteCause {
  const cause = (meta as ReadonlyMap<unknown, unknown>).get(CAUSE)
  if (cause === OWN_EDIT) return OWN_EDIT
  return cause instanceof Set ? (cause as ReadonlySet<string>) : UNKNOWN_CAUSE
}

/** Whose change is being taken into a room's document now, where its transport knows. */
const senders = new WeakMap<Y.Doc, WriteCause>()

/** Has what follows from a change count as following from `peerId`'s. */
export function takeFrom<T>(ydoc: Y.Doc, peerId: string, take: () => T): T {
  const outer = senders.get(ydoc)
  const cause: WriteCause = new Set([peerId])
  senders.set(ydoc, outer ? mergeCauses(outer, cause) : cause)
  try {
    return take()
  } finally {
    if (outer) senders.set(ydoc, outer)
    else senders.delete(ydoc)
  }
}

/** Someone else in a room, where nobody keeps count of who. */
export const SOMEONE = ''
const FROM_SOMEONE: WriteCause = new Set([SOMEONE])

/** Who sent the change of the room that is being taken in. */
export const senderOf = (ydoc: Y.Doc): WriteCause => senders.get(ydoc) ?? FROM_SOMEONE
