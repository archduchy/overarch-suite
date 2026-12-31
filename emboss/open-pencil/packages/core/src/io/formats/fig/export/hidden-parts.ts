import { uniq, uniqBy } from 'es-toolkit'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { asPaintedPicture, isPaintedPicture } from '@open-pencil/scene-graph/images'
import { isAnimatedGIF } from '@open-pencil/scene-graph/media'
import { asClippedPicture, type ClippedPictures } from '@open-pencil/scene-graph/pictures'
import { appendAll } from '@open-pencil/std/arrays'

import { cutToShown, packCut, readToCut, type PictureToCut } from '#core/canvas/clip/cut-picture'
import { limitedPictures, type LimitedPictures, type PicturePlace } from '#core/canvas/clip/limits'
import { shownPart } from '#core/canvas/clip/shown-part'
import { withOffscreenRenderer } from '#core/canvas/renderer/offscreen'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { prepareGraphFonts } from '#core/text/prepare'

/** The name of every one of these layers, some of which are there more than once. */
export const layerNames = (layers: readonly SceneNode[]): string[] =>
  uniqBy(layers, ({ id }) => id).map(({ name }) => name)

const layersOf = (places: readonly PicturePlace[]) => places.map(({ node }) => node)

/**
 * The pictures of a document that only show in part; `elsewhere` are those that records nobody can
 * read have as well, of which nothing is known.
 */
export function partlyShown(
  graph: SceneGraph,
  shown: Iterable<SceneNode>,
  elsewhere: ReadonlySet<string> = new Set()
): LimitedPictures {
  const { places, unclear } = limitedPictures(graph, shown)
  const clear = new Map(places)
  const others = new Map(unclear)
  for (const [name, found] of places) {
    const bytes = graph.images.get(name)
    if (!elsewhere.has(name) && !(bytes && isAnimatedGIF(bytes))) continue
    clear.delete(name)
    others.set(name, layersOf(found))
  }
  return { places: clear, unclear: others }
}

/** The pictures made for a clean copy, each without the parts of it that show nowhere. */
export interface CutPictures {
  /** By the names the document, or the records of the file, have for them. */
  readonly images: Map<string, Uint8Array>
  /** The layers whose picture stays whole though a part of it is hidden. */
  readonly whole: SceneNode[]
}

interface Clipped {
  layers: ClippedPictures
  images: ReadonlyMap<string, Uint8Array>
}

/** What shows of a picture; null when that can't be told or drawn. */
async function lookAt(
  ck: CanvasKit,
  renderer: SkiaRenderer,
  graph: SceneGraph,
  file: Uint8Array,
  places: readonly PicturePlace[]
): Promise<{ picture: PictureToCut; shown: Uint8Array } | null> {
  const ids = places.flatMap(({ limits }) => limits.flatMap((limit) => limit.ids))
  // Text in another font lets other parts through than where its own is there.
  const { faithful } = await prepareGraphFonts(graph, uniq(ids))
  if (!faithful) return null
  renderer.syncFontGeneration()
  const picture = await readToCut(ck, file)
  const shown = picture && (await shownPart({ ck, renderer, graph }, places, picture.grid))
  return shown && { picture, shown }
}

/** Takes the hidden parts out of the pictures, and out of what was made of them for the file. */
export async function cutHiddenParts(
  ck: CanvasKit,
  graph: SceneGraph,
  { places, unclear }: LimitedPictures,
  clipped: Clipped
): Promise<CutPictures> {
  const images = new Map<string, Uint8Array>()
  const whole = [...unclear.values()].flat()
  const cut = async (renderer: SkiaRenderer, name: string, file: Uint8Array) => {
    const found = await lookAt(ck, renderer, graph, file, places.get(name) ?? [])
    if (!found) return false
    const { picture, shown } = found
    if (!shown.includes(0)) return true
    cutToShown(picture.grid, shown)
    const png = await packCut(picture)
    images.set(name, isPaintedPicture(file) ? asPaintedPicture(png) : png)
    for (const { whole: from, picture: made } of clipped.layers.values()) {
      const bytes = from === name && !images.has(made) ? clipped.images.get(made) : undefined
      if (!bytes) continue
      // oxlint-disable-next-line no-await-in-loop -- each holds all pixels of a picture
      const own = await readToCut(ck, bytes)
      if (!own) return false
      cutToShown(own.grid, shown)
      // oxlint-disable-next-line no-await-in-loop -- as above
      images.set(made, asClippedPicture(await packCut(own)))
    }
    return true
  }
  if (places.size === 0) return { images, whole }
  const drawn = await withOffscreenRenderer(ck, async (renderer) => {
    for (const [name, found] of places) {
      const file = graph.images.get(name)
      if (!file) continue
      let isCut = false
      try {
        // oxlint-disable-next-line no-await-in-loop -- each holds all pixels of a picture
        isCut = await cut(renderer, name, file)
      } catch (error) {
        console.warn('[.fig] Could not take the hidden parts out of a picture:', error)
      }
      if (!isCut) appendAll(whole, layersOf(found))
    }
    return true
  })
  if (!drawn) for (const found of places.values()) appendAll(whole, layersOf(found))
  return { images, whole }
}
