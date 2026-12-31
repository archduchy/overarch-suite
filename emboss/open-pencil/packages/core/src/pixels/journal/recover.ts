import { isEqual, omit, orderBy } from 'es-toolkit'

import { describeState } from '@open-pencil/pixels'
import type { TileGrid } from '@open-pencil/pixels'
import type { LayerRecipe } from '@open-pencil/scene-graph/pictures'

import type { ShownPicture } from '#core/pixels/recipe/layer'

import { contentOfRecipe } from './contents'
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
export interface FoundPicture extends ShownPicture {
  node: string
  place: PicturePlace
}

/** What the reopened document has. */
export interface FoundPictures {
  pictures: readonly FoundPicture[]
  has: (name: string) => boolean
  pixels: (name: string) => Promise<TileGrid | null>
}

/** A picture the journal has and the reopened document has not. */
export interface LostPicture {
  /** The state in the journal. */
  name: string
  /** How it is made, for one the journal has only the parts of. */
  recipe: LayerRecipe | null
  /** The layer of the document that shows an earlier state; null when it has none. */
  node: string | null
  place: PicturePlace | undefined
}

type Contents = ReadonlyMap<string, string>

/** What a picture of the journal is called by its pixels, or by those it is made from. */
function contentIn(contents: Contents, name: string, recipe: LayerRecipe | undefined) {
  if (!recipe) return contents.get(name)
  const { source, mask } = recipe
  return contentOfRecipe(recipe, contents.get(source), mask && contents.get(mask.image))
}

function chainsOf({ notes }: JournalSummary, contents: Contents): Chain[] {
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
    const content = note.content ?? (name ? contentIn(contents, name, note.recipe) : undefined)
    const past = note.contentBefore ?? (before && contentIn(contents, before, note.recipeBefore))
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
  { pictures, has, pixels }: FoundPictures
): Promise<LostPicture[]> {
  const states = new Map(summary.states.map(({ name, content }) => [name, content]))
  const contents = new Map<string, Promise<string | null>>()
  const contentOf = (name: string) => {
    let content = contents.get(name)
    if (!content) {
      content = pixels(name).then(async (grid) => grid && (await describeState(grid)).name)
      contents.set(name, content)
    }
    return content
  }
  /** Every name a picture may have in the journal, which knows a stored one only by its own. */
  const namesOf = async ({ hash, recipe }: FoundPicture): Promise<string[]> => {
    const both = async (name: string) => [name, (await contentOf(name)) ?? name]
    if (!recipe) return both(hash)
    const [sources, masks] = await Promise.all([
      both(recipe.source),
      recipe.mask ? both(recipe.mask.image) : [undefined]
    ])
    return sources.flatMap((source) => masks.map((mask) => contentOfRecipe(recipe, source, mask)))
  }
  const isWhole = ({ name, recipe }: ShowsNote) =>
    recipe
      ? [recipe.source, recipe.mask?.image].every(
          (part) => part === undefined || states.has(part) || has(part)
        )
      : name !== null && states.has(name)
  const taken = new Set<string>()
  const lost: LostPicture[] = []
  for (const { node, names, last } of chainsOf(summary, states)) {
    if (!last.name || !isWhole(last)) continue
    const latest = contentIn(states, last.name, last.recipe)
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
      const known = await namesOf(picture)
      if (known.some((name) => names.has(name))) {
        found = { picture, current: known.some((name) => name === latest) }
        break
      }
      // The layer is there with a picture of its own.
      if (picture.node === node) break
    }
    if (found) taken.add(found.picture.node)
    if (found?.current) continue
    const replaced = !found && pictures.some((picture) => picture.node === node)
    if (replaced) continue
    lost.push({
      name: last.name,
      recipe: last.recipe ?? null,
      node: found?.picture.node ?? null,
      place: last.place
    })
  }
  return lost
}
