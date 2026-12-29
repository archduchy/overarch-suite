import type * as Y from 'yjs'

import type { EditRoom, FullReason } from '../size/budget'
import { heldLayers } from './held'
import type { Person } from './knowledge'
import { FullError, RefusalError } from './refusal'
import { findFault, GUEST_ROOTS } from './rules'
import { shownLayers } from './shown'
import type { FileValues } from './storable'
import { readEdit } from './update'

export { announcesChanges } from './update'

export type Verdict =
  /** The document may take `update`: what of the edit it does not have yet. */
  | { readonly kind: 'taken'; readonly update: Uint8Array }
  | { readonly kind: 'unchanged' }
  /** It builds on an earlier edit that has not arrived. */
  | { readonly kind: 'early' }
  | { readonly kind: 'refused'; readonly why: string }
  /** It is an edit like any other, and there is no room for it. */
  | { readonly kind: 'too-large'; readonly reason: FullReason }

export interface EditGate {
  /** What the guest is taken to know of the document, which grows as the host hears of it. */
  readonly person: Person
  judge(update: Uint8Array): Verdict
}

export interface EditGateOptions {
  ydoc: Y.Doc
  /** The one client the guest may make changes as. */
  clientId: number
  /**
   * Tells one person's clients from those of others, as someone who opens the board anew has a new
   * one; without it, each client is a person.
   */
  personId?: string
  /** The name the guest goes by, which its comments carry. */
  author: string
  file: FileValues
  /** The room the guest has on the board; without it, the edits of guests can be any size. */
  room?: EditRoom
}

/**
 * Judges a guest's edits before the host's document takes them. A guest's app may be changed to
 * send anything, and what the document takes is drawn, saved, and passed on by the host: so an
 * edit is read without applying it, and taken only when each of its changes is one the app
 * itself makes, by this guest, to something it may change.
 */
export function createEditGate({
  ydoc,
  clientId,
  personId,
  author,
  file,
  room
}: EditGateOptions): EditGate {
  const person = heldLayers(ydoc).welcome(personId ?? clientId, clientId)
  // Going through the whole board once belongs to someone's joining, not to their first edit.
  if (room) shownLayers(ydoc)
  function judge(update: Uint8Array): Verdict {
    const reading = readEdit(ydoc, clientId, update, GUEST_ROOTS, room)
    if (reading.kind !== 'edit') return reading
    const { writes, removals, texts, cost } = reading
    room?.settle()
    const full = room?.findLimit(cost)
    if (full) throw new FullError(full)
    const checked = { isShownChanged: false }
    const checkShown = () => {
      const layers = room && shownLayers(ydoc)
      const after = layers?.missingAfter({ writes, removals, texts }) ?? null
      if (!room || !layers || after === null) return
      checked.isShownChanged = true
      const grown = after.bytes - layers.missing().bytes
      const beyond = after.layers - layers.missingAtFirst.layers
      const limit = room.findLimitOfUnbuilt(cost, { grown, beyond })
      if (limit) throw new FullError(limit)
    }
    const why = findFault(
      { ydoc, clientId, person, author, file, writes, removals, texts },
      checkShown
    )
    if (why !== null) return { kind: 'refused', why }
    if (checked.isShownChanged) room?.taken()
    return { kind: 'taken', update: reading.update }
  }
  return {
    person,
    judge(update) {
      try {
        return judge(update)
      } catch (error) {
        if (error instanceof FullError) return { kind: 'too-large', reason: error.reason }
        // An edit no rule was made for is this guest's to answer for, not the host's.
        const why = error instanceof RefusalError ? error.message : 'It could not be read'
        return { kind: 'refused', why }
      }
    }
  }
}
