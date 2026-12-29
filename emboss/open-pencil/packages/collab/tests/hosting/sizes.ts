import { guestOf } from '#collab-tests/hosting/edits'
import { takeFrom, transactFor } from '#collab/cause'
import { shownLayers } from '#collab/hosting/gate/shown'
import {
  createBudget,
  SIZE_LIMITS,
  type FullReason,
  type SizeLimits
} from '#collab/hosting/size/budget'
import { createTally } from '#collab/hosting/size/tally'
import * as Y from 'yjs'

import { OWN_EDIT } from '@open-pencil/scene-graph'

export const KB = 1024
/** Limits a test can reach with a few layers; the parts have the sizes to each other they have. */
export const SMALL: Partial<SizeLimits> = {
  board: 3072 * KB,
  sent: 1024 * KB,
  guests: 1536 * KB,
  guest: 768 * KB,
  small: 20 * KB,
  guestReserve: 60 * KB,
  reserve: 150 * KB,
  unbuilt: 100
}

/** Changes the document as the host does by hand. */
export const byHost = (ydoc: Y.Doc, change: () => void) => transactFor(ydoc, OWN_EDIT, change)

/** A document with the limits of a board, and guests whose edits it takes as far as they fit. */
export function boardOf(ydoc: Y.Doc, limits: Partial<SizeLimits> = SMALL) {
  const owners = new Map<number, string>()
  const ownerOf = (client: number) => owners.get(client)
  const tally = createTally(ydoc, ownerOf)
  const budget = createBudget(
    tally,
    { ...SIZE_LIMITS, ...limits },
    {
      unbuilt: () => shownLayers(ydoc).news()
    }
  )
  ydoc.on('afterTransaction', budget.changed)

  /** Someone with the board open, who takes it anew after each refusal, as every app does. */
  function guest(id: string) {
    const open = () => {
      const made = guestOf(ydoc, undefined, id, budget.roomOf(id))
      owners.set(made.doc.clientID, id)
      return made
    }
    let copy = open()
    ydoc.on('updateV2', (update: Uint8Array, origin: unknown) => {
      if (origin !== copy.doc) Y.applyUpdateV2(copy.doc, update, 'host')
    })
    const arrive = (update: Uint8Array): FullReason | null => {
      const verdict = copy.judge(update)
      if (verdict.kind === 'too-large') {
        copy = open()
        return verdict.reason
      }
      if (verdict.kind === 'taken')
        takeFrom(ydoc, id, () => Y.applyUpdateV2(ydoc, verdict.update, copy.doc))
      else if (verdict.kind !== 'unchanged')
        throw new Error(verdict.kind === 'refused' ? verdict.why : verdict.kind)
      return null
    }
    return {
      doc: () => copy.doc,
      judge: (update: Uint8Array) => copy.judge(update),
      edit: (change: (doc: Y.Doc) => void) => copy.edit(change),
      arrive,
      /** Makes an edit: null where the host takes it, else the limit it goes past. */
      send: (change: (doc: Y.Doc) => void) => arrive(copy.edit(change))
    }
  }
  return {
    ydoc,
    tally,
    budget,
    guest,
    /** What a count of the whole document from scratch says. */
    recount() {
      const fresh = createTally(ydoc, ownerOf)
      fresh.stop()
      return fresh
    }
  }
}
export type SizedGuest = ReturnType<ReturnType<typeof boardOf>['guest']>

/** Goes on with an edit until the host has no room for it; how many went in, and why no more. */
export function fill(step: (index: number) => FullReason | null, most = 5000) {
  for (let count = 0; count < most; count++) {
    const reason = step(count)
    if (reason !== null) return { count, reason }
  }
  throw new Error(`Still room after ${most}`)
}

/** The same numbers in each run, evenly spread between 0 and 1. */
export function repeatable(seed: number) {
  let last = seed
  return () => (last = (last * 48_271) % 2_147_483_647) / 2_147_483_647
}
