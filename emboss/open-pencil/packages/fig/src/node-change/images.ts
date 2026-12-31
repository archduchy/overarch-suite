import { hexToBytes } from '@noble/hashes/utils.js'
import { remove } from 'es-toolkit/array'

import type { NodeChange, PluginData } from '@open-pencil/kiwi/fig/codec'
import { computeImageHash, isLazyImageName } from '@open-pencil/scene-graph/images'
import { isVideoClip } from '@open-pencil/scene-graph/media'
import { renameStillPaintImage } from '@open-pencil/scene-graph/paints'
import { PICTURE_MARKS, staysWithoutRecipe } from '@open-pencil/scene-graph/pictures'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID,
  savedPluginId
} from '@open-pencil/scene-graph/plugin-data'

import { imageNameFromBytes } from './picture-names'

/** The fields of a paint that reference an image. */
const IMAGE_FIELDS = ['image', 'imageThumbnail', 'animatedImage'] as const

/** An image reference as a written paint holds it. */
export interface ImageReference {
  hash?: Uint8Array | string
  dataBlob?: number
}

/** The field of a paint that references a video's clip. */
const VIDEO_FIELD = 'video'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)
}

function isImageReference(value: unknown): value is ImageReference {
  return isRecord(value) && 'hash' in value
}

function isPluginData(value: unknown): value is PluginData {
  return isRecord(value) && 'pluginID' in value && 'key' in value
}

/**
 * Calls `visit` with every image and video reference, every list, and every entry of plugin data in
 * `value`, however deep, a list before what is in it:
 * paints sit in fills, strokes, backgrounds, text and vector style overrides, and instance
 * overrides, and plugin data on records and overrides alike.
 */
function walk(
  value: unknown,
  visit: {
    image: (image: ImageReference) => void
    video?: (video: ImageReference) => void
    pluginData: (entry: PluginData) => void
    list?: (items: unknown[]) => void
  }
): void {
  if (Array.isArray(value)) {
    visit.list?.(value)
    for (const item of value) walk(item, visit)
    return
  }
  if (!isRecord(value)) return
  if (isPluginData(value)) {
    visit.pluginData(value)
    return
  }
  for (const field of IMAGE_FIELDS) {
    const image = value[field]
    if (isImageReference(image)) visit.image(image)
  }
  const video = value[VIDEO_FIELD]
  if (isImageReference(video)) visit.video?.(video)
  for (const [field, child] of Object.entries(value)) {
    // A long text's glyphs outnumber every other value of its record, and hold no image.
    if (field !== 'derivedTextData') walk(child, visit)
  }
}

/** Every image reference the records' paints hold. */
export function forEachImageReference(
  changes: readonly NodeChange[],
  visit: (image: ImageReference) => void
): void {
  walk(changes, { image: visit, pluginData: () => undefined })
}

function referenceName(image: ImageReference): string | null {
  if (image.hash === undefined) return null
  return typeof image.hash === 'string' ? image.hash : imageNameFromBytes(image.hash)
}

/**
 * Figma reads an image only under the SHA-1 of its bytes. A document may hold images under other
 * names: a shader's or mesh's still frame under a name of its own, which stays while the frame is redrawn,
 * and images saved before images were named by their SHA-1. Points every image reference in
 * `changes` at its SHA-1, along with the shader and mesh plugin data that names a paint's image,
 * so the shader or mesh still finds its paint when the file is read back. Returns the new name of every image
 * renamed; references to images `images` lacks are left as they are. A video's clip keeps its name,
 * which the result holds too, as the clips a record names are the ones a file keeps.
 */
export function nameImagesForFigma(
  changes: readonly NodeChange[],
  images: ReadonlyMap<string, Uint8Array>
): Map<string, string> {
  const names = new Map<string, string>()
  const figmaName = (name: string): string | null => {
    const known = names.get(name)
    if (known) return known
    const bytes = images.get(name)
    if (!bytes) return null
    const hash = computeImageHash(bytes)
    names.set(name, hash)
    return hash
  }
  walk(changes, {
    image(image) {
      const name = referenceName(image)
      const renamed = name ? figmaName(name) : null
      if (!renamed || renamed === name) return
      image.hash = typeof image.hash === 'string' ? renamed : hexToBytes(renamed)
    },
    video(video) {
      const name = referenceName(video)
      if (name && images.has(name)) names.set(name, name)
    },
    pluginData(entry) {
      if (savedPluginId(entry) !== OPEN_PENCIL_PLUGIN_ID) return
      const renamed = renameStillPaintImage(entry.key, entry.value, figmaName)
      if (renamed !== null) entry.value = renamed
    }
  })
  return names
}

/** The pictures the records' paints show, under the names the records give them. */
export function shownPictures(changes: readonly NodeChange[]): Set<string> {
  const shown = new Set<string>()
  forEachImageReference(changes, (image) => {
    const name = referenceName(image)
    if (name) shown.add(name)
  })
  return shown
}

/** Every picture and clip the records' paints name, shown or not. */
export function paintedMedia(changes: readonly NodeChange[]): Set<string> {
  const media = new Set<string>()
  const add = (reference: ImageReference) => {
    const name = referenceName(reference)
    if (name) media.add(name)
  }
  walk(changes, { image: add, video: add, pluginData: () => undefined })
  return media
}

/** What only says how a document came to be, and not how it looks. */
const HISTORY_KEYS: ReadonlySet<string> = new Set([
  ...PICTURE_MARKS.map(({ key }) => key),
  OPEN_PENCIL_PLUGIN_DATA.publishedLibraryRevision.key
])

/** The clipped picture an entry of plugin data tells of, and the one it was made from. */
function clippedIn(entry: PluginData): { shown: string; unclipped: string } | null {
  const { picture } = OPEN_PENCIL_PLUGIN_DATA
  if (savedPluginId(entry) !== OPEN_PENCIL_PLUGIN_ID || entry.key !== picture.key) return null
  const recipe = picture.decode(entry.value)
  if (!recipe || !('clip' in recipe) || !isRecord(recipe.clip)) return null
  const { unclipped } = recipe.clip
  return typeof unclipped === 'string' ? { shown: recipe.shown, unclipped } : null
}

/** The pictures the records hold clipped to the layer below, and those the layers show here. */
export function clippedMedia(changes: readonly NodeChange[]): Set<string> {
  const media = new Set<string>()
  walk(changes, {
    image: () => undefined,
    pluginData(entry) {
      const clip = clippedIn(entry)
      if (clip) media.add(clip.shown).add(clip.unclipped)
    }
  })
  return media
}

/**
 * Takes out of the records what their pictures were made from, the version last published as a
 * library, and every paint of a picture or clip that `isKept` does not know. A layer clipped to the
 * one below still names the picture that is clipped here, and nothing else.
 */
export function dropHistory(
  changes: readonly NodeChange[],
  isKept: (picture: string) => boolean
): void {
  const stays = (item: unknown): boolean => {
    if (isPluginData(item)) {
      const clip = clippedIn(item)
      if (!clip || !isKept(clip.shown) || !isKept(clip.unclipped))
        return savedPluginId(item) !== OPEN_PENCIL_PLUGIN_ID || !HISTORY_KEYS.has(item.key)
      const { shown, unclipped } = clip
      const images = [shown, unclipped]
      item.value = OPEN_PENCIL_PLUGIN_DATA.picture.encode({
        version: 1,
        shown,
        images,
        source: unclipped,
        clip: { unclipped }
      })
      return true
    }
    if (!isRecord(item)) return true
    return [...IMAGE_FIELDS, VIDEO_FIELD].every((field) => {
      const reference = item[field]
      const name = isImageReference(reference) ? referenceName(reference) : null
      return name === null || isKept(name)
    })
  }
  walk(changes, {
    image: () => undefined,
    pluginData: () => undefined,
    list(items) {
      remove(items, (item) => !stays(item))
    }
  })
}

/** The pictures an entry of plugin data names as those a layer's picture is made from. */
function recipeImagesIn(entry: PluginData): readonly string[] {
  const { picture } = OPEN_PENCIL_PLUGIN_DATA
  if (savedPluginId(entry) !== OPEN_PENCIL_PLUGIN_ID || entry.key !== picture.key) return []
  return picture.decode(entry.value)?.images ?? []
}

/**
 * The painted pictures the records show, or make one from, whose bytes `images` lacked when they
 * were named.
 */
export function unnamedPictures(changes: readonly NodeChange[]): Set<string> {
  const missing = new Set<string>()
  const add = (name: string | null) => {
    if (name && isLazyImageName(name)) missing.add(name)
  }
  walk(changes, {
    image: (image) => add(referenceName(image)),
    pluginData: (entry) => recipeImagesIn(entry).forEach(add)
  })
  return missing
}

/**
 * Takes out of the records every recipe that names a picture which does not come with them, as
 * `isThere` says, with what it says for older versions. The layers keep the pictures they show.
 * Whether there was any.
 */
export function dropBrokenRecipes(
  changes: readonly NodeChange[],
  isThere: (picture: string) => boolean
): boolean {
  let isAny = false
  walk(changes, {
    image: () => undefined,
    pluginData: () => undefined,
    list(entries) {
      if (entries.length === 0 || !entries.every(isPluginData)) return
      const { picture, pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
      const broken = entries.find((entry) => recipeImagesIn(entry).some((name) => !isThere(name)))
      const recipe = broken && picture.decode(broken.value)
      if (!recipe) return
      isAny = true
      remove(entries, (entry) => {
        if (entry === broken) return true
        if (savedPluginId(entry) !== OPEN_PENCIL_PLUGIN_ID || entry.key !== pictureOriginal.key)
          return false
        const noted = pictureOriginal.decode(entry.value)
        return noted?.image === recipe.shown && !staysWithoutRecipe(recipe, noted, isThere)
      })
    }
  })
  return isAny
}

/**
 * `images` as a `.fig` archive stores them: each under the name `names` gave it, or the SHA-1 of
 * its bytes when no record references it, and each name once, so images that were stored twice
 * under different names are written once. Videos' clips go to `videos/` as Figma keeps them, and
 * only those a record names or `keepsClip` keeps, so a video deleted from the document does not
 * stay behind in its file. A painted picture's passing states are written only when a record shows
 * them.
 */
export function figImageEntries(
  images: ReadonlyMap<string, Uint8Array>,
  names: ReadonlyMap<string, string>,
  keepsClip: (name: string) => boolean = () => false
): Array<{ name: string; data: Uint8Array }> {
  const entries = new Map<string, Uint8Array>()
  for (const [name, data] of images) {
    if (isLazyImageName(name) && !names.has(name)) continue
    if (!isVideoClip(data)) entries.set(`images/${names.get(name) ?? computeImageHash(data)}`, data)
    else if (names.has(name) || keepsClip(name)) entries.set(`videos/${name}`, data)
  }
  return [...entries].map(([name, data]) => ({ name, data }))
}
