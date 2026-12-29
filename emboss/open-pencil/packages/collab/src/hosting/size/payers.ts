import type * as Y from 'yjs'

import { addItemContent, addItemHistory, noCost, type Cost, type CountedParts } from './cost'

/** Whose share of the board something counts for, with all that does. */
export interface Payer {
  /** A guest's ID, or undefined for the host and for what nobody is known to be behind. */
  readonly guest: string | undefined
  /** Whether it is what the host's app wrote by itself without a known reason. */
  readonly isUnassigned: boolean
  /** Whether an app wrote it by itself, following what the guest changed. */
  readonly isReaction: boolean
  readonly held: Cost
}

/** A part of what a value takes, and who that counts for. */
export interface Paid {
  readonly payer: Payer
  readonly cost: Cost
}
export type VisitPaid = (payer: Payer, cost: Readonly<Cost>) => void

/** Whose client one is: a guest's ID, or undefined for the host's own and those of the file. */
export type OwnerOf = (client: number) => string | undefined

/** The clocks of a client that count for someone other than whoever that client is, in order. */
interface Spans {
  readonly from: number[]
  readonly to: number[]
  readonly payers: Payer[]
}

const PARTS = ['bytes', 'values', 'sent', 'pictures', 'comments'] as const

export function addCost(to: Cost, cost: Readonly<Cost>, times: 1 | -1 = 1): void {
  for (const part of PARTS) to[part] += times * cost[part]
}

/** Takes as much of a cost as fits into `room` off both, and tells how much that was. */
export function takeFitting(cost: Cost, room: Readonly<Cost>): Cost {
  const taken = noCost()
  for (const part of PARTS) taken[part] = Math.max(0, Math.min(cost[part], room[part]))
  addCost(cost, taken, -1)
  return taken
}

/** Of numbers that only grow, the place of the first past `clock`. */
function firstPast(ends: readonly number[], clock: number): number {
  let low = 0
  let high = ends.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (ends[middle] > clock) high = middle
    else low = middle + 1
  }
  return low
}

/**
 * Remembers who each part of a document counts for. What a guest changed counts for the guest, and
 * the rest for the host, but for what the host's app wrote by itself because of a guest.
 */
export function createPayers(ownerOf: OwnerOf, parts: CountedParts) {
  const payer = (guest: string | undefined, kind: 'own' | 'reaction' | 'unassigned'): Payer => ({
    guest,
    isUnassigned: kind === 'unassigned',
    isReaction: kind !== 'own',
    held: noCost()
  })
  const host = payer(undefined, 'own')
  const unassigned = payer(undefined, 'unassigned')
  const guests = new Map<string, { own: Payer; reaction: Payer }>()
  const spans = new Map<number, Spans>()
  /** By client and clock: values that count for several, or for someone else than what set them. */
  const shared = new Map<number, Map<number, readonly Paid[]>>()
  /** By client and clock: where an edit parts what someone typed in one go, and whose edit. */
  const parted = new Map<number, Map<number, Payer>>()

  function guest(id: string) {
    let found = guests.get(id)
    if (!found) guests.set(id, (found = { own: payer(id, 'own'), reaction: payer(id, 'reaction') }))
    return found
  }

  function clientPayer(client: number): Payer {
    const owner = ownerOf(client)
    return owner === undefined ? host : guest(owner).own
  }

  /** Tells who the clocks from one up to another count for, in order. */
  function eachRange(
    client: number,
    from: number,
    to: number,
    visit: (payer: Payer, from: number, to: number) => void
  ) {
    const usual = clientPayer(client)
    const known = spans.get(client)
    if (!known || (known.to.at(-1) ?? 0) <= from) {
      visit(usual, from, to)
      return
    }
    let at = from
    for (let index = firstPast(known.to, from); at < to; index++) {
      const start = Math.min(known.from[index] ?? to, to)
      if (start > at) visit(usual, at, start)
      at = Math.max(at, start)
      if (at >= to) return
      const end = Math.min(known.to[index], to)
      visit(known.payers[index], at, end)
      at = end
    }
  }

  return {
    host,
    unassigned,
    guest,
    clientPayer,
    eachRange,
    /** Has clocks of a client, all later than any before, count for someone. */
    assign(client: number, from: number, to: number, counted: Payer) {
      if (to <= from) return
      let known = spans.get(client)
      if (!known) {
        if (counted === clientPayer(client)) return
        spans.set(client, (known = { from: [], to: [], payers: [] }))
      }
      const last = known.to.length - 1
      if (known.to[last] === from && known.payers[last] === counted) known.to[last] = to
      else if (counted !== clientPayer(client)) {
        known.from.push(from)
        known.to.push(to)
        known.payers.push(counted)
      }
    },
    /** Has the value a change set count for these. */
    share({ client, clock }: Y.ID, paid: readonly Paid[]) {
      const values = shared.get(client) ?? new Map<number, readonly Paid[]>()
      shared.set(client, values.set(clock, paid))
    },
    /** Forgets who values counted for, once they are gone. */
    unshare(client: number, from: number, to: number) {
      const values = shared.get(client)
      if (values) for (let clock = from; clock < to; clock++) values.delete(clock)
    },
    /** Has the item that starts at a clock count for whoever parted it from the one before it. */
    part({ client, clock }: Y.ID, counted: Payer) {
      const parts = parted.get(client) ?? new Map<number, Payer>()
      parted.set(client, parts.set(clock, counted))
    },
    partedAt: ({ client, clock }: Y.ID) => parted.get(client)?.get(clock),
    /** Every clock inside an item where it was parted. */
    partedInside({ id: { client, clock }, length }: Y.Item): number[] {
      const parts = parted.get(client)
      if (!parts || length === 1) return []
      const clocks =
        parts.size < length ? parts.keys() : Array.from({ length }, (_, index) => clock + index)
      return Array.from(clocks).filter((at) => at > clock && at < clock + length && parts.has(at))
    },
    /** Forgets who parted two items, once they are one again or gone. */
    join({ client, clock }: Y.ID) {
      const parts = parted.get(client)
      parts?.delete(clock)
      if (parts?.size === 0) parted.delete(client)
    },
    /** Tells who the content that an item has from one clock up to another counts for. */
    eachOfContent(item: Y.Item, from: number, to: number, visit: VisitPaid) {
      const { client, clock } = item.id
      const values = item.parentSub === null ? undefined : shared.get(client)
      const visitRange = (counted: Payer, start: number, end: number) => {
        const cost = noCost()
        addItemContent(cost, item, parts, { start: start - clock, end: end - clock })
        visit(counted, cost)
      }
      if (!values) {
        eachRange(client, from, to, visitRange)
        return
      }
      for (let at = from; at < to; at++) {
        const paid = values.get(at)
        if (paid) for (const part of paid) visit(part.payer, part.cost)
        else eachRange(client, at, at + 1, visitRange)
      }
    },
    /** The same for what is remembered of those changes. */
    eachOfHistory(item: Y.Item, from: number, to: number, visit: VisitPaid) {
      const { client, clock } = item.id
      eachRange(client, from, to, (counted, start, end) => {
        const cost = noCost()
        addItemHistory(cost, item, parts, { start: start - clock, end: end - clock })
        const parting = start === clock ? parted.get(client)?.get(clock) : undefined
        visit(parting ?? counted, cost)
      })
    }
  }
}
export type Payers = ReturnType<typeof createPayers>
