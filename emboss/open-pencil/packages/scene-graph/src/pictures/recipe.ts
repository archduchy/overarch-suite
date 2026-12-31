import { uniq } from 'es-toolkit'
import * as v from 'valibot'

import { readStillPaints, stillFramePaint, withStillPaints } from '../paints/stills'
import {
  hasPluginData,
  readPluginData,
  withAllPluginData,
  withPluginData
} from '../plugin-data/field'
import { OPEN_PENCIL_PLUGIN_DATA } from '../plugin-data/fields'
import type { Fill, SceneNode } from '../types'
import {
  RECIPE_LIMITS,
  recipeSchema,
  type LayerRecipe,
  type PictureOriginal,
  type StoredRecipe
} from './schema'

type WithRecipe = Pick<SceneNode, 'pluginData'>
type Painted = Pick<SceneNode, 'pluginData' | 'fills' | 'strokes'>
type PictureChanges = Pick<SceneNode, 'fills' | 'pluginData'>

/** The parts of a recipe this version can work out. One with any other is kept, never redone. */
const PARTS_DONE: ReadonlySet<string> = new Set([
  'version',
  'shown',
  'images',
  'source',
  'original',
  'mask',
  'cut',
  'clip'
] satisfies (keyof LayerRecipe)[])

/** What a layer says of its picture's making, whichever version of Emboss wrote it. */
export function storedRecipeOf(node: WithRecipe): StoredRecipe | null {
  return readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.picture) ?? null
}

/** The recipe a stored one is, when this version can work out all of it. */
export function readRecipe(stored: StoredRecipe | null): LayerRecipe | null {
  if (!stored || Object.keys(stored).some((part) => !PARTS_DONE.has(part))) return null
  const read = v.safeParse(recipeSchema, stored)
  return read.success ? read.output : null
}

/**
 * How the layer's picture is made: null for a layer without a recipe, and for one whose recipe a
 * newer version wrote, which `recipeState` tells apart.
 */
export const recipeOf = (node: WithRecipe): LayerRecipe | null => readRecipe(storedRecipeOf(node))

/** The plugin data that says what a layer's pictures were made from. */
export const PICTURE_MARKS = [
  OPEN_PENCIL_PLUGIN_DATA.picture,
  OPEN_PENCIL_PLUGIN_DATA.pictureOriginal
] as const

export const hasPictureMarks = (node: WithRecipe): boolean =>
  PICTURE_MARKS.some((field) => hasPluginData(node.pluginData, field))

/** Every picture the layer's recipe names, of whichever version it is. */
export const recipeImages = (node: WithRecipe): string[] => storedRecipeOf(node)?.images ?? []

/**
 * - `none`: the layer has no recipe;
 * - `fits`: the layer shows what its recipe made;
 * - `changed-elsewhere`: it shows something else, as after an older version painted on it;
 * - `newer`: it shows what the recipe made, and only a newer version can make it again;
 * - `incomplete`: a picture the recipe needs is gone, so nothing can be made from it.
 */
export type RecipeState = 'none' | 'fits' | 'changed-elsewhere' | 'newer' | 'incomplete'

/** Whether the recipe of a layer can be used. `images` are those of its document. */
export function recipeState(
  node: Pick<SceneNode, 'pluginData' | 'fills'>,
  images: { has(name: string): boolean }
): RecipeState {
  const stored = storedRecipeOf(node)
  if (!stored) return 'none'
  if (!stored.images.every((name) => images.has(name))) return 'incomplete'
  if (!node.fills.some((fill) => fill.imageHash === stored.shown)) return 'changed-elsewhere'
  return readRecipe(stored) ? 'fits' : 'newer'
}

/**
 * The plugin data of `target` once it shows the fills of `source`: what those were made from comes
 * with them, and what its own were made from goes. `paints` are its fills and strokes from then on.
 */
export function withPictureMarksOf(
  target: WithRecipe,
  source: Pick<SceneNode, 'pluginData' | 'fills'>,
  paints: readonly Fill[]
): SceneNode['pluginData'] {
  const { picture, pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
  const recipe = source.fills.some((fill) => showsRecipe(source, fill)) && storedRecipeOf(source)
  const pluginData = withPluginData(target.pluginData, picture, recipe || undefined)
  const entries = readStillPaints(source, pictureOriginal)
  return withStillPaints({ pluginData }, paints, pictureOriginal, entries)
}

/** Whether `entry` may stay once `recipe` goes, some pictures of which `isThere` does not know. */
export function staysWithoutRecipe(
  recipe: StoredRecipe,
  entry: PictureOriginal,
  isThere: (picture: string) => boolean
): boolean {
  if (entry.image !== recipe.shown) return isThere(entry.original)
  const isBack = entry.original === originalIn(recipe) && entry.isLast !== true
  return isBack && isThere(entry.original)
}

/**
 * The layer's plugin data for a place that has only the pictures `isThere` knows. A recipe that
 * misses one goes whole, with all it says for older versions, as does an edited picture's
 * original. The same list when nothing is missing.
 */
export function withPicturesThere(
  pluginData: SceneNode['pluginData'],
  isThere: (picture: string) => boolean
): SceneNode['pluginData'] {
  const { picture, pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
  const recipe = storedRecipeOf({ pluginData })
  const broken = recipe?.images.every(isThere) === false ? recipe : null
  const entries = readStillPaints({ pluginData }, pictureOriginal)
  const kept = entries.filter((entry) =>
    broken ? staysWithoutRecipe(broken, entry, isThere) : isThere(entry.original)
  )
  if (!broken && kept.length === entries.length) return pluginData
  const without = broken ? withPluginData(pluginData, picture, undefined) : pluginData
  return withAllPluginData(without, pictureOriginal, kept)
}

/** Whether a paint shows what the layer's recipe made. */
export function showsRecipe(node: WithRecipe, paint: Fill): boolean {
  return paint.imageHash !== undefined && storedRecipeOf(node)?.shown === paint.imageHash
}

/** The recipe's list of pictures, for one put together or changed: each name once, `shown` first. */
export function listedImages(recipe: Omit<LayerRecipe, 'images' | 'version'>): string[] {
  const { shown, source, original, bend, steps = [], mask, cut, look, clip } = recipe
  const names = [
    shown,
    source,
    original,
    mask?.image,
    cut?.from,
    cut?.made,
    clip?.unclipped,
    bend?.field,
    ...steps.map((step) => step.mask),
    ...(look?.patterns ?? [])
  ]
  return uniq(names.filter((name) => name !== undefined))
}

/**
 * The recipe's pictures as versions before 1.9.0 know them. Those carry the `original` of every
 * entry for a picture a paint shows into another file or onto a board, and nothing of a recipe.
 * The picture to go back to stands first, where they look for it, and last, which is the one that
 * stays when they keep only one entry for each picture.
 */
export function entriesForOlder(recipe: StoredRecipe): PictureOriginal[] {
  const { shown, images, source } = recipe
  const back = originalIn(recipe) ?? (typeof source === 'string' ? source : shown)
  const others = images.filter((name) => name !== shown && name !== back)
  const entries: PictureOriginal[] = [back, ...others]
    .filter((name) => name !== shown)
    .map((original) => ({ image: shown, original }))
  if (others.length > 0 && back !== shown)
    entries.push({ image: shown, original: back, isLast: true })
  return entries
}

/** A recipe as it may be stored: whole, within the limits, with its pictures listed. */
function checkedRecipe(recipe: LayerRecipe): LayerRecipe {
  const read = v.safeParse(recipeSchema, recipe)
  if (!read.success) throw new RangeError(`This recipe cannot be kept: ${read.issues[0].message}`)
  if (JSON.stringify(read.output).length > RECIPE_LIMITS.text)
    throw new RangeError('This recipe is too long to be kept.')
  return read.output
}

/**
 * The layer's plugin data with `recipe` in it, and what older versions need to carry its pictures;
 * null takes out both, and leaves the original to go back to. `paints` are the fills and strokes the
 * layer has once this is written, when those change with it. Throws a `RangeError` for a recipe no
 * file could hold.
 */
export function withRecipe(
  node: Painted,
  recipe: LayerRecipe | null,
  paints: readonly Fill[] = [...node.fills, ...node.strokes]
): SceneNode['pluginData'] {
  const { picture, pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
  const before = storedRecipeOf(node)
  const kept = recipe && checkedRecipe(recipe)
  let pluginData = withPluginData(node.pluginData, picture, kept ?? undefined)
  if (before) {
    const entries = readStillPaints({ pluginData }, pictureOriginal)
    const others = entries.filter(({ image }) => image !== before.shown)
    const original = originalIn(before)
    const back = original && original !== before.shown ? [{ image: before.shown, original }] : []
    pluginData = withAllPluginData(pluginData, pictureOriginal, [...others, ...back])
  }
  const older = kept ? entriesForOlder(kept) : []
  return withStillPaints({ pluginData }, paints, pictureOriginal, older)
}

/** The picture a recipe's layer had before anything was done to it. */
export const originalIn = (recipe: StoredRecipe): string | null =>
  typeof recipe.original === 'string' ? recipe.original : null

/**
 * The changes that make fill `index` show what `recipe` made, with the recipe beside it. A `fill`
 * that holds another picture than `recipe.shown` would never fit, so that throws.
 */
export function recipeChanges(
  node: Painted,
  index: number,
  fill: Fill,
  recipe: LayerRecipe
): PictureChanges {
  if (fill.imageHash !== recipe.shown)
    throw new RangeError('The layer must show the picture its recipe made.')
  const fills = node.fills.with(index, fill)
  return { fills, pluginData: withRecipe(node, recipe, [...fills, ...node.strokes]) }
}

/**
 * The changes that show again what the recipe made, after an older version put another picture in
 * its place: in the topmost picture of the layer, framed as it is now. Null when there is nothing
 * to put back.
 */
export function putBackChanges(node: Painted): PictureChanges | null {
  const recipe = storedRecipeOf(node)
  if (!recipe || node.fills.some((fill) => showsRecipe(node, fill))) return null
  const index = node.fills.findLastIndex((fill) => fill.type === 'IMAGE')
  const fills =
    index === -1
      ? [...node.fills, stillFramePaint(recipe.shown)]
      : node.fills.with(index, { ...node.fills[index], imageHash: recipe.shown })
  const { pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
  const paints = [...fills, ...node.strokes]
  const older = entriesForOlder(recipe)
  return { fills, pluginData: withStillPaints(node, paints, pictureOriginal, older) }
}

/** The layer with the picture it shows now as an ordinary one, without mask or look: "Keep". */
export const withoutRecipe = (node: Painted): Pick<SceneNode, 'pluginData'> => ({
  pluginData: withRecipe(node, null)
})
