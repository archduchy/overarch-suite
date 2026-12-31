import type { SceneGraph } from '../graph'
import { withStillPaints } from '../paints/stills'
import { OPEN_PENCIL_PLUGIN_DATA } from '../plugin-data/fields'
import { shownMediaHashes } from '../transfer/dependencies'
import type { SceneNode } from '../types'
import { pictureOriginalHashes } from './model'
import { listedImages, originalIn, readRecipe, storedRecipeOf, withRecipe } from './recipe'
import type { LayerRecipe } from './schema'

type Painted = Pick<SceneNode, 'pluginData' | 'fills' | 'strokes'>

/**
 * Where the original of a layer's picture is kept:
 * - `none`: there is none;
 * - `beside`: only to go back to, so it can be forgotten and the layer stays as it is;
 * - `in-use`: a mask or another step works on it, or on a painted picture that never had one, so
 *   it can only go together with those.
 */
export type OriginalPlace = 'none' | 'beside' | 'in-use'

/** A recipe without the original, nor what its next cut-out would start from, which may show it. */
function partsWithoutOriginal(recipe: LayerRecipe): LayerRecipe {
  const { original: _original, cut: _cut, ...parts } = recipe
  return { ...parts, images: listedImages(parts) }
}

export function originalPlace(node: Painted): OriginalPlace {
  const stored = storedRecipeOf(node)
  if (!stored) return pictureOriginalHashes(node).length > 0 ? 'beside' : 'none'
  const original = originalIn(stored)
  if (original === null) return stored.images.length > 1 ? 'in-use' : 'none'
  const recipe = readRecipe(stored)
  if (!recipe) return 'in-use'
  return partsWithoutOriginal(recipe).images.includes(original) ? 'in-use' : 'beside'
}

/**
 * The layer's plugin data without the original of its picture, so that a copy, a file or a board no
 * longer has it. With `isFlat` the layer keeps only the picture it shows, and what a mask hides
 * goes too. Null when there is nothing to forget, or when that needs `isFlat`.
 */
export function withoutOriginal(
  node: Painted,
  isFlat = false
): Pick<SceneNode, 'pluginData'> | null {
  const place = originalPlace(node)
  const recipe = readRecipe(storedRecipeOf(node))
  if (!isFlat && place !== 'beside') return null
  if (isFlat && place === 'none' && !storedRecipeOf(node)) return null
  if (!isFlat && recipe) return { pluginData: withRecipe(node, partsWithoutOriginal(recipe)) }
  const paints = [...node.fills, ...node.strokes]
  const pluginData = withRecipe(node, null, paints)
  const { pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
  // None of the paints has an entry any more.
  return { pluginData: withStillPaints({ pluginData }, [], pictureOriginal) }
}

/** The pictures a layer carries wherever it goes though they do not show: originals and masks. */
export function earlierPictures(node: SceneNode): string[] {
  const shown = new Set(shownMediaHashes(node))
  return [...pictureOriginalHashes(node), ...(storedRecipeOf(node)?.images ?? [])].filter(
    (name, index, names) => !shown.has(name) && names.indexOf(name) === index
  )
}

/** The layers that carry earlier pictures, to tell a person before others get the document. */
export const layersWithEarlierPictures = (graph: SceneGraph): SceneNode[] =>
  [...graph.nodes.values()].filter((node) => earlierPictures(node).length > 0)

type Images = SceneGraph['images']

const forgotten = new WeakSet<Uint8Array>()
const forgetful = new WeakSet<Images>()

/**
 * Notes that a person wants a picture gone. The document has it for as long as its steps can be
 * undone, but no file does while no layer uses it.
 */
export function forgetPictures({ images }: SceneGraph, names: Iterable<string>): void {
  for (const name of names) {
    const bytes = images.get(name)
    if (bytes) forgotten.add(bytes)
  }
  forgetful.add(images)
}

export const isForgotten = (bytes: Uint8Array): boolean => forgotten.has(bytes)

/** Whether a picture of this document was forgotten, which the file it was opened from still has. */
export const hasForgotten = (images: Images): boolean => forgetful.has(images)
