import { causeOfTransaction, SOMEONE } from '#collab/cause'
import { PARENTS_FIELD } from '#collab/shared-tree/fields'
import * as Y from 'yjs'

import { OWN_EDIT } from '@open-pencil/scene-graph'
import { parseInstanceLayerId } from '@open-pencil/scene-graph/instances'

import { addItemContent, addItemHistory, noCost, type Cost, type CountedParts } from './cost'
import { addCost, takeFitting, type Paid, type Payer, type Payers } from './payers'

/** How much of what several guests are behind counts for one before it is another's turn. */
const TURN_BYTES = 4096

/** Whoever is behind a change, by turns if several are, for a part of it that costs so much. */
export type Turns = (cost: () => Cost) => Payer

/** The clocks of a client that a transaction added, or those it took out. */
export interface ClockRange {
  readonly client: number
  readonly from: number
  readonly to: number
}

/** What a map holds under a key, or held until the change at hand. */
function lastIn(map: Pick<Y.Map<unknown>, '_map'>, key: string): unknown {
  const content = map._map.get(key)?.content
  return content instanceof Y.ContentType ? content.type : content?.getContent().at(-1)
}

/** The spec a layer is in, or was until the change at hand. */
function specOf(layers: Y.Map<unknown>, start: string): string | null {
  const passed = new Set([start])
  for (const id of passed) {
    const layer = lastIn(layers, id)
    if (!(layer instanceof Y.AbstractType)) continue
    if (id !== start && lastIn(layer, 'type') === 'SPEC') return id
    const parents = lastIn(layer, PARENTS_FIELD)
    if (parents instanceof Y.AbstractType)
      for (const parent of parents._map.keys()) passed.add(parent)
  }
  return null
}

/** The items of a client from one clock up to another, each with the part of it that is meant. */
export function* itemsBetween(
  ydoc: Y.Doc,
  { client, from, to }: ClockRange
): Iterable<{ item: Y.Item; from: number; to: number }> {
  const structs = ydoc.store.clients.get(client)
  if (!structs || from >= Y.getState(ydoc.store, client)) return
  for (let index = Y.findIndexSS(structs, from); index < structs.length; index++) {
    const item = structs[index]
    const { clock } = item.id
    if (clock >= to) return
    if (item instanceof Y.Item)
      yield { item, from: Math.max(from, clock), to: Math.min(to, clock + item.length) }
  }
}

/** Every item a container of the document ever held, as far as it is still there. */
export function* itemsIn(type: Y.AbstractType<unknown>): Iterable<Y.Item> {
  for (const latest of type._map.values())
    for (let item: Y.Item | null = latest; item; item = item.left) yield item
  for (let item = type._start; item; item = item.right) yield item
}

export const deletedRanges = ({ deleteSet }: Y.Transaction): ClockRange[] =>
  Array.from(deleteSet.clients, ([client, ranges]) =>
    ranges.map(({ clock, len }) => ({ client, from: clock, to: clock + len }))
  ).flat()

/**
 * Tells who what the app that holds the document writes there counts for: whoever it followed. What
 * it writes over a guest's own, or makes anew of an instance's copies and a spec's layers, goes on
 * counting for that guest as far as the guest paid for it already, and so does what a layer of an
 * instance gains where it loses a guest's value; only what is more counts for the one behind the
 * change. Otherwise a guest could have its share given back by having all it
 * made written anew.
 */
export function createOwnership(ydoc: Y.Doc, payers: Payers, parts: CountedParts) {
  const layers = ydoc.getMap<unknown>('nodes')

  /** The layer an item is in, by the item that put it into the document. */
  function layerOf(item: Y.Item): Y.Item | null {
    let at: Y.Item | null = item
    while (at && at.parent !== layers)
      at = at.parent instanceof Y.AbstractType ? at.parent._item : null
    return at
  }

  /** What draws a layer: the instance it is a copy of, or the spec it is a part of. */
  function createDrawers() {
    const found = new Map<string, string | null>()
    return (id: string | null): string | null => {
      if (id === null) return null
      const known = found.get(id)
      if (known !== undefined) return known
      const drawer = parseInstanceLayerId(id)?.owner ?? specOf(layers, id)
      found.set(id, drawer)
      return drawer
    }
  }

  function costOf(item: Y.Item, from: number, to: number): Cost {
    const cost = noCost()
    const range = { start: from - item.id.clock, end: to - item.id.clock }
    addItemHistory(cost, item, parts, range)
    addItemContent(cost, item, parts, range)
    return cost
  }

  /** What guests had paid of all a change takes away that may be made anew. */
  function collectTaken(change: Y.Transaction, drawerOf: (id: string | null) => string | null) {
    const texts = new Map<unknown, { payer: Payer; characters: number }[]>()
    const drawn = new Map<string, Map<Payer, Cost>>()
    /** What layers of instances lose that stay themselves. */
    const lost = new Map<Y.Item, Map<Payer, Cost>>()
    const collectIn = (into: Map<Payer, Cost>) => (payer: Payer, cost: Readonly<Cost>) => {
      if (payer.guest === undefined) return
      const sum = into.get(payer) ?? noCost()
      addCost(sum, cost)
      into.set(payer, sum)
    }
    for (const range of deletedRanges(change)) {
      for (const { item, from, to } of itemsBetween(ydoc, range)) {
        if (item.parentSub === null) {
          const runs = texts.get(item.parent) ?? []
          payers.eachRange(range.client, from, to, (payer, start, end) => {
            if (payer.guest !== undefined) runs.push({ payer, characters: end - start })
          })
          texts.set(item.parent, runs)
        }
        const layer = layerOf(item)
        if (!layer) continue
        if (!Y.isDeleted(change.deleteSet, layer.id)) {
          if (item.parentSub === null || !parseInstanceLayerId(layer.parentSub ?? '')) continue
          const taken = lost.get(layer) ?? new Map<Payer, Cost>()
          payers.eachOfContent(item, from, to, collectIn(taken))
          if (taken.size > 0) lost.set(layer, taken)
          continue
        }
        const drawer = drawerOf(layer.parentSub)
        if (drawer === null) continue
        const taken = drawn.get(drawer) ?? new Map<Payer, Cost>()
        drawn.set(drawer, taken)
        const visit = collectIn(taken)
        payers.eachOfContent(item, from, to, visit)
        if (item !== layer) payers.eachOfHistory(item, from, to, visit)
      }
    }
    return { texts, drawn, lost }
  }

  /** Whoever is behind a change, by turns if several are. */
  function createTurns(change: Y.Transaction): Turns {
    const cause = causeOfTransaction(change)
    if (cause === OWN_EDIT) return () => payers.host
    const known = Array.from(cause).filter((id) => id !== SOMEONE)
    const guests = known.map((id) => ({ payer: payers.guest(id).reaction, bytes: 0 }))
    if (guests.length === 0) return () => payers.unassigned
    let turn = guests[0]
    if (guests.length === 1) return () => turn.payer
    let bytes = 0
    return (cost) => {
      if (bytes >= TURN_BYTES) {
        turn = guests.reduce((least, one) => (one.bytes < least.bytes ? one : least))
        bytes = 0
      }
      const more = cost().bytes
      turn.bytes += more
      bytes += more
      return turn.payer
    }
  }

  /** The value that one was set over, if the change at hand did. */
  function earlierOf({ left }: Y.Item, change: Y.Transaction): Y.Item | null {
    if (!left || left.lastId.clock >= (change.beforeState.get(left.id.client) ?? 0)) return null
    return Y.isDeleted(change.deleteSet, left.lastId) ? left : null
  }

  /** Who the values of a change count for that guests had paid something for, if not all for one. */
  function shareValues(
    change: Y.Transaction,
    values: readonly { item: Y.Item; payer: Payer }[],
    lost: ReadonlyMap<Y.Item, Map<Payer, Cost>>
  ) {
    const left = values.flatMap(({ item, payer }) => {
      const earlier = earlierOf(item, change)
      const layer = lost.size > 0 ? layerOf(item) : null
      const others = layer ? lost.get(layer) : undefined
      if (!earlier && !others) return []
      const paid: Paid[] = []
      const rest = noCost()
      addItemContent(rest, item, parts)
      const keep = (guest: Payer, cost: Readonly<Cost>) => {
        const kept = takeFitting(rest, cost)
        if (Object.values(kept).some((part) => part > 0)) paid.push({ payer: guest, cost: kept })
        return kept
      }
      if (earlier) {
        const last = earlier.lastId.clock
        payers.eachOfContent(earlier, last, last + 1, (guest, cost) => {
          if (guest.guest === undefined) return
          const kept = keep(guest, cost)
          const other = others?.get(guest)
          if (other) addCost(other, kept, -1)
        })
      }
      return [{ item, payer, paid, rest, others, keep }]
    })
    // Other values of a layer come after those that each value was set over itself.
    for (const { item, payer, paid, rest, others, keep } of left) {
      for (const [guest, cost] of others ?? []) addCost(cost, keep(guest, cost), -1)
      if (paid.length === 0) continue
      paid.push({ payer, cost: rest })
      payers.share(item.id, paid)
    }
  }

  /**
   * Has what a change of this app added count for whom it does. Its items must still be there.
   * Returns who what else it makes counts for.
   */
  return function attribute(change: Y.Transaction, added: readonly ClockRange[]): Turns {
    const drawerOf = createDrawers()
    const { texts, drawn, lost } = collectTaken(change, drawerOf)
    const values: { item: Y.Item; payer: Payer }[] = []
    const takeTurn = createTurns(change)

    /** A guest that had paid at least this much of what drew the same layers before. */
    function findDrawnFor(item: Y.Item, cost: Cost): Payer | undefined {
      const layer = layerOf(item)
      if (!layer || layer.id.clock < (change.beforeState.get(layer.id.client) ?? 0)) {
        return undefined
      }
      const drawer = drawerOf(layer.parentSub)
      for (const [payer, left] of (drawer !== null && drawn.get(drawer)) || []) {
        if (left.bytes < cost.bytes || left.sent < cost.sent) continue
        addCost(left, cost, -1)
        return payer
      }
      return undefined
    }

    for (const range of added) {
      const { client } = range
      for (const { item, from, to } of itemsBetween(ydoc, range)) {
        const cost = () => costOf(item, from, to)
        const again = drawn.size > 0 ? findDrawnFor(item, cost()) : undefined
        const payer = again ?? takeTurn(cost)
        const runs = item.parentSub === null && !again ? texts.get(item.parent) : undefined
        if (!runs || runs.length === 0) {
          payers.assign(client, from, to, payer)
          if (!again && item.parentSub !== null && !item.deleted) values.push({ item, payer })
          continue
        }
        // Whoever changes a text pays for the change, which counts with its first character.
        payers.assign(client, from, from + 1, payer)
        let at = from + 1
        for (const run of runs) {
          const end = Math.min(to, at + run.characters)
          payers.assign(client, at, end, run.payer)
          run.characters -= end - at
          at = end
        }
        payers.assign(client, at, to, payer)
      }
    }
    shareValues(change, values, lost)
    return takeTurn
  }
}
