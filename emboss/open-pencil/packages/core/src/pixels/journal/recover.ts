import { isEqual, omit, orderBy } from 'es-toolkit'

import { describeState } from '@open-pencil/pixels'
import type { TileGrid } from '@open-pencil/pixels'

import type { JournalSummary } from './files'
import type { PicturePlace, ShowsNote } from './notes'

/** What a painted layer showed, oldest first. */
interface Chain {
  node: string
  /** By any name a copy of the document may show it under. */
  names: Set<string>
  last: ShowsNote
  /** Whether a save holds the last of it. */
  saved: boolean
}

/** A picture of the reopened document that may be an earlier state of a painted one. */
export interface FoundPicture {
  node: string
  hash: string
  place: PicturePlace
  pixels: () => Promise<TileGrid | null>
}

/** A picture the journal has and the reopened document has not. */
export interface LostPicture {
  /** The state in the journal. */
  name: string
  /** The layer of the document that shows an earlier state; null when it has none. */
  node: string | null
  place: PicturePlace | undefined
}

function chainsOf({ states, notes }: JournalSummary): Chain[] {
  const contents = new Map(states.map(({ name, content }) => [name, content]))
  const chains = new Map<string, Chain>()
  for (const note of notes) {
    // What came before stays known: the copy may be older than the save.
    if (note.kind === 'saved') for (const chain of chains.values()) chain.saved = true
    if (note.kind !== 'shows') continue
    const { node } = note
    const chain = chains.get(node) ?? { node, names: new Set(), last: note, saved: false }
    chain.last = note
    chain.saved = false
    const { name, before } = note
    const content = note.content ?? (name ? contents.get(name) : undefined)
    const past = note.contentBefore ?? (before && contents.get(before))
    for (const known of [before, past, name, content]) {
      if (known) chain.names.add(known)
    }
    chains.set(node, chain)
  }
  return [...chains.values()].filter(({ saved }) => !saved)
}

/**
 * What a journal holds that the reopened document lacks. A copy of the document is made now and
 * then, the journal after every stroke, so for each layer the journal is the newer one wherever
 * the copy's picture is one the journal passed through. A picture it never had is newer still, or
 * someone else's, and stays.
 */
export async function lostPictures(
  summary: JournalSummary,
  pictures: readonly FoundPicture[]
): Promise<LostPicture[]> {
  const states = new Map(summary.states.map((state) => [state.name, state]))
  const contents = new Map<string, Promise<string | null>>()
  const contentOf = ({ hash, pixels }: FoundPicture) => {
    let content = contents.get(hash)
    if (!content) {
      content = pixels().then(async (grid) => grid && (await describeState(grid)).name)
      contents.set(hash, content)
    }
    return content
  }
  const taken = new Set<string>()
  const lost: LostPicture[] = []
  for (const { node, names, last } of chainsOf(summary)) {
    if (!last.name) continue
    const state = states.get(last.name)
    if (!state) continue
    // Its own layer first; one whose layer has another id by now is found by its picture, which
    // several layers may show, as new empty ones do, and then by its place.
    const isOwn = (picture: FoundPicture) => picture.node === node
    // Pages may have other ids by now too.
    const there = last.place && omit(last.place, ['page'])
    const isThere = ({ place }: FoundPicture) => isEqual(omit(place, ['page']), there)
    const isOnPage = ({ place }: FoundPicture) => place.page === last.place?.page
    const ordered = orderBy(pictures, [isOwn, isThere, isOnPage], ['desc', 'desc', 'desc'])
    let found: { picture: FoundPicture; current: boolean } | null = null
    for (const picture of ordered) {
      if (taken.has(picture.node)) continue
      const content = await contentOf(picture)
      if (names.has(picture.hash) || (content !== null && names.has(content))) {
        found = { picture, current: content === state.content }
        break
      }
      // The layer is there with a picture of its own.
      if (picture.node === node) break
    }
    if (found) taken.add(found.picture.node)
    if (found?.current) continue
    const replaced = !found && pictures.some((picture) => picture.node === node)
    if (replaced) continue
    lost.push({ name: last.name, node: found?.picture.node ?? null, place: last.place })
  }
  return lost
}
