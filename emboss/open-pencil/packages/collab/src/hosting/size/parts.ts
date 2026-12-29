import * as Y from 'yjs'

import { addParts, goesOn, isJoined, noCost, type Cost } from './cost'
import type { Turns } from './ownership'
import type { Payers, VisitPaid } from './payers'

const costOfPart = (): Cost => {
  const cost = noCost()
  addParts(cost, 1)
  return cost
}

/** Counts the items that edits inside a text make of one, for whoever makes them. */
export function createParts(ydoc: Y.Doc, payers: Payers, add: VisitPaid, take: VisitPaid) {
  /** Whether an item goes on where the one before it in time ends, whatever stands between now. */
  function canJoin(item: Y.Item): boolean {
    const { id, origin } = item
    if (origin?.client !== id.client || origin.clock !== id.clock - 1) return false
    const earlier = Y.getItem(ydoc.store, origin)
    return earlier instanceof Y.Item && earlier.parent === item.parent && goesOn(earlier, item)
  }

  /** Gives back what a part counted for, once it is one with the item before it, or gone. */
  function join(id: Y.ID): void {
    const payer = payers.partedAt(id)
    if (!payer) return
    take(payer, costOfPart())
    payers.join(id)
  }

  /** Counts an item of a text anew that may have been parted from the one before it, or joined. */
  function follow(item: Y.Item, whose: Turns): void {
    if (!canJoin(item) || isJoined(item)) join(item.id)
    else if (!payers.partedAt(item.id)) {
      const payer = whose(costOfPart)
      payers.part(item.id, payer)
      add(payer, costOfPart())
    }
  }

  return {
    canJoin,
    join,
    follow,
    /** The same for an item that was deleted, and for the one after it. */
    followDeleted(item: Y.Item, whose: Turns): void {
      if (item.parentSub !== null) return
      const { client } = item.id
      // A change that follows at once on another can find items the first one made one again.
      for (const clock of payers.partedInside(item)) join({ client, clock })
      follow(item, whose)
      if (item.right) follow(item.right, whose)
    }
  }
}
