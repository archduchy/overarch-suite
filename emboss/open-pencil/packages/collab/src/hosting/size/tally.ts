import { SOMEONE, senderOf } from '#collab/cause'
import * as Y from 'yjs'

import {
  addClient,
  addItemContent,
  addItemHistory,
  countedParts,
  isJoined,
  noCost,
  type Cost
} from './cost'
import {
  createOwnership,
  deletedRanges,
  itemsBetween,
  itemsIn,
  type ClockRange,
  type Turns
} from './ownership'
import { createParts } from './parts'
import { addCost, createPayers, type OwnerOf, type Payer, type VisitPaid } from './payers'

/** What a document takes, and which of it is whose, kept up as the document changes. */
export interface Tally {
  /** Everything in the document. */
  total(): Readonly<Cost>
  /** The part of it that guests put in, also those who left. */
  guests(): Readonly<Pick<Cost, 'bytes' | 'sent' | 'pictures'>>
  of(guestId: string): number
  /** The part of that which apps wrote by themselves, following what the guest changed. */
  reactionsOf(guestId: string): number
  /**
   * What the host's app wrote by itself without telling whom it followed. It counts for the guests
   * together, and only a mistake in the app makes any.
   */
  unassigned(): number
  /** Tells whom what goes with an item of the document counts for. */
  eachPaid(item: Y.Item, isInside: boolean, visit: VisitPaid): void
  /** How many pictures a guest has put in. */
  picturesOf(guestId: string): number
  /**
   * Counts what a guest had the editor make beyond what the document holds, as instances without
   * their layers do, until the editor writes those.
   */
  charge(guestId: string, bytes: number, kind?: 'own' | 'reaction'): void
  stop(): void
}

export function createTally(ydoc: Y.Doc, ownerOf: OwnerOf): Tally {
  const counted = countedParts(ydoc)
  const payers = createPayers(ownerOf, counted)
  const attribute = createOwnership(ydoc, payers, counted)
  const total = noCost()
  const guests = noCost()

  function add(payer: Payer, cost: Readonly<Cost>, times: 1 | -1 = 1) {
    addCost(payer.held, cost, times)
    addCost(total, cost, times)
    if (payer !== payers.host) addCost(guests, cost, times)
  }
  const take: VisitPaid = (payer, cost) => add(payer, cost, -1)

  const parts = createParts(ydoc, payers, add, take)

  /** Who the parts count for that a change makes of the texts it goes into. */
  function whoParts(change: Y.Transaction, added: readonly ClockRange[]): Turns {
    if (change.local) return attribute(change, added)
    const sender = Array.from(senderOf(ydoc)).find((id) => id !== SOMEONE)
    const client = added.at(0)?.client
    const own = client === undefined ? payers.unassigned : payers.clientPayer(client)
    const payer = sender === undefined ? own : payers.guest(sender).own
    return () => payer
  }

  function addNew(range: ClockRange, before: ReadonlyMap<number, number>, whose: Turns) {
    const { client, from: first } = range
    if (first === 0) {
      const cost = noCost()
      addClient(cost)
      add(payers.clientPayer(client), cost)
    }
    const isNew = ({ id }: Y.Item) => id.clock >= (before.get(id.client) ?? 0)
    for (const { item, from, to } of itemsBetween(ydoc, range)) {
      const isInText = item.parentSub === null
      if (isInText && parts.canJoin(item)) parts.follow(item, whose)
      else payers.eachOfHistory(item, from, to, add)
      if (isInText && item.right && !isNew(item.right)) parts.follow(item.right, whose)
      payers.eachOfContent(item, from, to, add)
    }
  }

  /** Counts what the document holds from the start, of which each client's counts for one alone. */
  function addHeld(client: number) {
    const cost = noCost()
    addClient(cost)
    const to = Y.getState(ydoc.store, client)
    for (const { item } of itemsBetween(ydoc, { client, from: 0, to })) {
      if (item.parentSub === null && !isJoined(item) && parts.canJoin(item))
        payers.part(item.id, payers.clientPayer(client))
      addItemHistory(cost, item, counted)
      addItemContent(cost, item, counted)
    }
    add(payers.clientPayer(client), cost)
  }

  /** Takes off what an item held, and what is no longer remembered of what was in it. */
  function remove(item: Y.Item, from: number, to: number) {
    payers.eachOfContent(item, from, to, take)
    if (item.parentSub !== null) payers.unshare(item.id.client, from, to)
    if (!(item.content instanceof Y.ContentType)) return
    for (const inner of itemsIn(item.content.type)) {
      const { clock } = inner.id
      if (inner.parentSub === null && parts.canJoin(inner)) parts.join(inner.id)
      else payers.eachOfHistory(inner, clock, clock + inner.length, take)
    }
  }

  // This comes before Yjs drops what was deleted, so it can still be read.
  const follow = (change: Y.Transaction) => {
    const { beforeState, afterState } = change
    const added: ClockRange[] = []
    for (const [client, to] of afterState) {
      const from = beforeState.get(client) ?? 0
      if (to > from) added.push({ client, from, to })
    }
    const whose = whoParts(change, added)
    for (const range of added) addNew(range, beforeState, whose)
    const deleted = deletedRanges(change)
    for (const range of deleted)
      for (const { item } of itemsBetween(ydoc, range)) parts.followDeleted(item, whose)
    for (const range of deleted)
      for (const { item, from, to } of itemsBetween(ydoc, range)) remove(item, from, to)
  }
  for (const client of ydoc.store.clients.keys()) addHeld(client)
  ydoc.on('afterTransaction', follow)

  const charged = new Map<Payer, number>()
  const sumOf = (guestId: string, part: 'bytes' | 'pictures') => {
    const { own, reaction } = payers.guest(guestId)
    return own.held[part] + reaction.held[part]
  }

  return {
    total: () => total,
    guests: () => guests,
    of: (guestId) => sumOf(guestId, 'bytes'),
    picturesOf: (guestId) => sumOf(guestId, 'pictures'),
    reactionsOf: (guestId) => payers.guest(guestId).reaction.held.bytes,
    unassigned: () => payers.unassigned.held.bytes,
    eachPaid(item, isInside, visit) {
      const { clock } = item.id
      payers.eachOfContent(item, clock, clock + item.length, visit)
      if (isInside) payers.eachOfHistory(item, clock, clock + item.length, visit)
    },
    charge(guestId, bytes, kind = 'own') {
      const payer = payers.guest(guestId)[kind]
      const before = charged.get(payer) ?? 0
      const after = Math.max(0, before + bytes)
      charged.set(payer, after)
      add(payer, { ...noCost(), bytes: after - before })
    },
    stop: () => ydoc.off('afterTransaction', follow)
  }
}
