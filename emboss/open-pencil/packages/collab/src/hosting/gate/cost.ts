import * as Y from 'yjs'

import { costOfNothing, type EditCost, type EditRoom } from '../size/budget'
import {
  addCharacters,
  addClient,
  addContainer,
  addHistory,
  addParts,
  addValue,
  noCost
} from '../size/cost'
import { addCost, type VisitPaid } from '../size/payers'
import type { Place, Slot, Typed, Write } from './update'

/** An edit as it was read, as far as what it takes goes. */
export interface ReadEdit {
  readonly clientId: number
  /** Whether the client never changed the document before. */
  readonly isNewClient: boolean
  readonly writes: readonly Write[]
  readonly slots: Iterable<Slot>
  readonly strings: Iterable<Typed>
  /** How many items of the document it parts in two. */
  readonly parted: number
  readonly isContainer: (value: unknown) => boolean
  readonly isGone: (item: Y.Item) => boolean
  /** Tells whom an item of the document counts for, where that is kept. */
  readonly eachPaid: EditRoom['eachPaid'] | undefined
  /** Tells every item of the document that goes with the edit. */
  readonly eachCleared: (
    slots: Iterable<Slot>,
    visit: (item: Y.Item, isInside: boolean) => void
  ) => void
}

const isLayers = ({ path }: Place) => path.length === 1 && path[0] === 'nodes'

/** Counts what the document will take more, and less, once it has the edit. */
export function countCost(edit: ReadEdit): EditCost {
  const { clientId, isGone, eachPaid } = edit
  const slots = Array.from(edit.slots)
  const cost = costOfNothing()
  const { added, freed } = cost
  if (edit.isNewClient) addClient(added)
  for (const { place, key, items } of slots) {
    if (place.gone) continue
    for (const item of items) {
      const isFirst = item.origin === null
      const spot = { key, depth: place.path.length, isLayer: isLayers(place), isFirst }
      addHistory(added, spot, item.length)
    }
  }
  for (const { place, value, lasts } of edit.writes) {
    if (!lasts()) continue
    const { sent } = added
    if (edit.isContainer(value)) addContainer(added, isLayers(place))
    else addValue(added, value)
    if (place.path[0] === 'images') added.pictures++
    if (place.path[0] === 'commentThreads') added.comments += added.sent - sent
  }
  for (const { place, items } of edit.strings) {
    if (place.gone) continue
    for (const item of items) {
      const { content } = item
      // One that goes on where the last one ends becomes part of it.
      const isNext = item.origin?.client === clientId && item.origin.clock === item.id.clock - 1
      if (!isNext) addParts(added, 1)
      if (content instanceof Y.ContentString && !isGone(item)) addCharacters(added, content.str)
    }
  }
  addParts(added, edit.parted)
  if (!eachPaid) return cost
  const free: VisitPaid = (payer, less) => {
    let from = freed.get(payer)
    if (!from) freed.set(payer, (from = noCost()))
    addCost(from, less)
  }
  edit.eachCleared(slots, (item, isInside) => eachPaid(item, isInside, free))
  return cost
}
