import { omit, uniq } from 'es-toolkit'
import { isEmptyObject } from 'es-toolkit/predicate'

import { withStillPaints } from '../paints/stills'
import { readPluginData, withPluginData } from '../plugin-data/field'
import { OPEN_PENCIL_PLUGIN_DATA } from '../plugin-data/fields'
import type { SceneNode } from '../types'
import { pictureOriginalOf } from './model'
import { entriesForOlder, originalIn, storedRecipeOf } from './recipe'
import { RECIPE_LIMITS, type StoredRecipe } from './schema'

// A picture clipped to the layer below is drawn that way as the canvas goes. Other programs, and
// versions before 1.9.0, only know the fill: so in a file it holds the picture already clipped, and
// the recipe names the whole one, which comes back as the file is opened.

type PictureLayer = Pick<SceneNode, 'fills' | 'strokes' | 'pluginData'>

/** What a file holds in place of `whole`, the picture fill `index` of a layer shows. */
export interface ClippedPicture {
  index: number
  whole: string
  picture: string
}

/** The clipped pictures of one file, by the layer's ID. */
export type ClippedPictures = ReadonlyMap<string, ClippedPicture>

/** The fill a file can hold clipped: the one picture that is all a layer shows, else -1. */
export function clippableFill({ fills }: Pick<SceneNode, 'fills'>): number {
  const index = fills.findIndex((fill) => fill.visible)
  const isOnly = index !== -1 && fills.findLastIndex((fill) => fill.visible) === index
  return isOnly && fills[index].type === 'IMAGE' && fills[index].imageHash ? index : -1
}

/** Whether a recipe has nothing left to say: the layer simply shows its picture. */
const isPlain = (recipe: StoredRecipe): boolean =>
  recipe.version === 1 &&
  recipe.source === recipe.shown &&
  isEmptyObject(omit(recipe, ['version', 'shown', 'images', 'source', 'original', 'cut']))

/** The layer's plugin data with `recipe` for its picture, and what older versions need beside it. */
function withStored(node: PictureLayer, recipe: StoredRecipe): SceneNode['pluginData'] {
  const { picture, pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
  const original = originalIn(recipe)
  const isKept = !isPlain(recipe)
  const pluginData = withPluginData(node.pluginData, picture, isKept ? recipe : undefined)
  const plain = original ? [{ image: recipe.shown, original }] : []
  const paints = [...node.fills, ...node.strokes]
  const entries = isKept ? entriesForOlder(recipe) : plain
  return withStillPaints({ pluginData }, paints, pictureOriginal, entries)
}

/**
 * A layer as a file holds it when fill `index` shows `clipped`, its picture as the layer below lets
 * it through. Null where that cannot be told apart from a change made elsewhere.
 */
export function clippedInFile(
  node: PictureLayer,
  index: number,
  clipped: string
): Pick<SceneNode, 'fills' | 'pluginData'> | null {
  const fill = node.fills.at(index)
  const whole = fill?.imageHash
  if (!fill || !whole || whole === clipped) return null
  const stored = storedRecipeOf(node)
  if (stored && (stored.shown !== whole || 'clip' in stored)) return null
  const original = pictureOriginalOf(node, fill)
  const recipe: StoredRecipe = stored ?? {
    version: 1,
    shown: whole,
    images: uniq([whole, ...(original ? [original] : [])]),
    source: whole,
    ...(original && { original })
  }
  const images = uniq([clipped, ...recipe.images])
  if (images.length > RECIPE_LIMITS.images) return null
  const fills = node.fills.with(index, { ...fill, imageHash: clipped })
  const written = { ...recipe, shown: clipped, images, clip: { unclipped: whole } }
  return { fills, pluginData: withStored({ ...node, fills }, written) }
}

/** The whole picture a stored recipe names beside the clipped one. */
function unclippedIn({ clip, images }: StoredRecipe): string | null {
  if (typeof clip !== 'object' || clip === null || !('unclipped' in clip)) return null
  const { unclipped } = clip
  return typeof unclipped === 'string' && images.includes(unclipped) ? unclipped : null
}

/**
 * A layer read from a file with its whole picture again. Where the fill no longer holds the clipped
 * one, as an older version painted on it, that stays, and the recipe still has the whole one.
 */
export function unclippedFromFile<T extends PictureLayer>(node: T): T {
  const stored = readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.picture)
  const whole = stored && unclippedIn(stored)
  if (!stored || !whole) return node
  const { clip: _clip, ...parts } = stored
  const clipped = stored.shown
  const recipe = {
    ...parts,
    shown: whole,
    images: uniq([whole, ...stored.images.filter((name) => name !== clipped)])
  }
  const isShown = node.fills.some((fill) => fill.imageHash === clipped)
  const fills = node.fills.map((fill) =>
    fill.imageHash === clipped ? { ...fill, imageHash: whole } : fill
  )
  if (isShown) return { ...node, fills, pluginData: withStored({ ...node, fills }, recipe) }
  const { picture } = OPEN_PENCIL_PLUGIN_DATA
  return { ...node, pluginData: withPluginData(node.pluginData, picture, recipe) }
}

const PNG_HEADER_BYTES = 33
/** An empty chunk of our own, `clIp`, which programs that don't know it skip. */
const CLIPPED_CHUNK = Uint8Array.of(0, 0, 0, 0, 0x63, 0x6c, 0x49, 0x70, 0x38, 0xa4, 0x30, 0xc5)

/**
 * Whether a picture was only made for a file, by `asClippedPicture`. Once the file is open nothing
 * shows it, and the next file has one of its own.
 */
export const isClippedPicture = (bytes: Uint8Array): boolean =>
  CLIPPED_CHUNK.every((byte, index) => bytes[PNG_HEADER_BYTES + index] === byte)

/** A clipped picture, a PNG, so that it can be told from one somebody put into the document. */
export function asClippedPicture(png: Uint8Array): Uint8Array {
  const marked = new Uint8Array(png.length + CLIPPED_CHUNK.length)
  marked.set(png.subarray(0, PNG_HEADER_BYTES))
  marked.set(CLIPPED_CHUNK, PNG_HEADER_BYTES)
  marked.set(png.subarray(PNG_HEADER_BYTES), PNG_HEADER_BYTES + CLIPPED_CHUNK.length)
  return marked
}
