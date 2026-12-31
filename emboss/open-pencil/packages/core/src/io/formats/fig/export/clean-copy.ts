import type { CanvasKit } from '@open-pencil/canvaskit'
import type { FigImageEntry } from '@open-pencil/fig'
import {
  clippedMedia,
  dropHistory,
  isUnusedDeletedComponent,
  paintedMedia
} from '@open-pencil/fig/node-change'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { Tile } from '@open-pencil/pixels'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  asPaintedPicture,
  imageMimeType,
  isLazyImageName,
  isPaintedPicture,
  storedImages
} from '@open-pencil/scene-graph/images'
import { lottieSourceImages } from '@open-pencil/scene-graph/lottie'
import { readStillPaints } from '@open-pencil/scene-graph/paints'
import {
  asClippedPicture,
  earlierPictures,
  isClippedPicture,
  storedRecipeOf,
  type ClippedPictures
} from '@open-pencil/scene-graph/pictures'
import { hasPluginData, OPEN_PENCIL_PLUGIN_DATA } from '@open-pencil/scene-graph/plugin-data'
import { layerMediaHashes, shownMediaHashes } from '@open-pencil/scene-graph/transfer'

import { canBeShown } from '#core/canvas/clip/limits'
import { cloneSceneGraphForFigExport } from '#core/kiwi/fig/parse/transfer'
import { hasPendingReaderPages } from '#core/kiwi/fig/session/document-state'

import { cutHiddenParts, layerNames, partlyShown } from './hidden-parts'
import { entryHash } from './images'
import { loadAllPages, unreadPages, type UnreadPages } from './unread-pages'

/** What a clean copy of a document goes without. The document itself keeps all of it. */
export interface CleanCopyReport {
  /** Layers whose mask, and what it hides, or whose other steps can't be changed in the copy. */
  masks: number
  /** Pictures that shown ones were made from: originals, painted ones without their mask, masks. */
  earlier: number
  /** Pictures that only hidden layers or hidden fills show. Those layers are empty in the copy. */
  hidden: number
  /**
   * Pictures without the parts that masks or the layer below hide. Before the copy is made: all that
   * have such a mask or layer, whether or not it turns out to hide something.
   */
  parts: number
  /** Pictures and videos the document still holds that no layer has any more. */
  unused: number
  /** Whether the version published as a library, with all its pictures, stays behind. */
  library: boolean
  /** Edited pictures, not made here, that may still have colours where they are see-through. */
  unchecked: number
  /**
   * The names of layers whose picture is whole in the copy, though a mask or the layer below hides
   * a part of it, because that part can't be told or taken out; and of such pages.
   */
  whole: string[]
}

/** The layers a file has, each with whether it shows, as far as a reader can bring it about. */
function* writtenLayers(graph: SceneGraph): Generator<{ node: SceneNode; isShown: boolean }> {
  // Pages that are not listed show as well: instances can still turn into what they hold.
  const pages = graph.getChildren(graph.rootId)
  const open = pages.flatMap(({ id }) =>
    graph.getChildren(id).map((node) => ({ node, isShown: true }))
  )
  for (const node of pages) yield { node, isShown: true }
  for (let next = open.pop(); next; next = open.pop()) {
    const { node } = next
    if (isUnusedDeletedComponent(graph, node)) continue
    const isShown = next.isShown && (node.sharedStyleType !== null || canBeShown(node))
    yield { node, isShown }
    for (const child of graph.getChildren(node.id)) open.push({ node: child, isShown })
  }
}

const shownLayers = (graph: SceneGraph): SceneNode[] =>
  [...writtenLayers(graph)].filter(({ isShown }) => isShown).map(({ node }) => node)

/** The names of the pictures and clips that show in a file with these layers. */
const shownMedia = (layers: readonly SceneNode[]): Set<string> =>
  new Set(layers.flatMap(shownMediaHashes))

/** The pictures a layer shows that were made here from others, whose bytes may tell of those. */
function madePictures(node: SceneNode): string[] {
  const { pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
  const shown = storedRecipeOf(node)?.shown
  return [
    ...(shown === undefined ? [] : [shown]),
    ...readStillPaints(node, pictureOriginal).map(({ image }) => image)
  ]
}

/** Clears the colours under see-through pixels; whether there were any. */
function clearHidden(tile: Tile): boolean {
  let isAny = false
  for (let at = 0; at < tile.length; at += 4) {
    if (tile[at + 3] !== 0 || (tile[at] | tile[at + 1] | tile[at + 2]) === 0) continue
    tile.fill(0, at, at + 3)
    isAny = true
  }
  return isAny
}

/**
 * The bytes of those shown pictures that keep colours where they are see-through, without them: a
 * mask or an eraser takes a part of a picture away, and there its colours could still be read.
 */
async function withoutHiddenColours(
  graph: SceneGraph,
  shown: ReadonlySet<string>,
  clipped: ReadonlyMap<string, Uint8Array>,
  cut: ReadonlyMap<string, Uint8Array>
): Promise<{ images: Map<string, Uint8Array>; unchecked: number }> {
  const made = new Set([...graph.nodes.values()].flatMap(madePictures))
  const images = new Map(cut)
  let unchecked = 0
  const { decodePNG, encodePNG, PNGError } = await import('@open-pencil/pixels')
  for (const name of shown) {
    const bytes = clipped.get(name) ?? graph.images.get(name)
    if (cut.has(name) || !bytes || imageMimeType(bytes) !== 'image/png') continue
    const isOwn = isPaintedPicture(bytes) || isClippedPicture(bytes)
    if (!isOwn && !made.has(name)) continue
    try {
      // oxlint-disable-next-line no-await-in-loop -- each holds all pixels of a picture
      const grid = await decodePNG(bytes)
      const tiles = [...grid.tiles.values()].filter(clearHidden)
      if (tiles.length === 0 && !clipped.has(name)) continue
      const png = encodePNG(grid)
      if (isClippedPicture(bytes)) images.set(name, asClippedPicture(png))
      else images.set(name, isOwn ? asPaintedPicture(png) : png)
    } catch (error) {
      // One that another program saved in a way only the canvas reads.
      if (isOwn || !(error instanceof PNGError)) throw error
      unchecked++
    }
  }
  return { images, unchecked }
}

/** How a clean copy of a document is written. */
export interface CleanCopy {
  /** The pictures that replace those of the document, by the names the records have for them. */
  readonly images: ReadonlyMap<string, Uint8Array>
  /**
   * Leaves only what shows in the records, whose pictures go by `names` in the file, and gives the
   * pictures and clips to put beside them. `read` are records of pages nobody can read.
   */
  readonly clean: (
    records: readonly NodeChange[],
    names: ReadonlyMap<string, string>,
    read: readonly NodeChange[]
  ) => (entries: FigImageEntry[]) => FigImageEntry[]
}

/** The pictures of a file as they were made before a clean copy takes from them. */
export interface PicturesToClean {
  readonly layers: ClippedPictures
  readonly images: ReadonlyMap<string, Uint8Array>
  readonly unread: UnreadPages | undefined
}

export async function cleanCopy(
  ck: CanvasKit,
  graph: SceneGraph,
  { layers: clips, images: clipped, unread }: PicturesToClean,
  onCleaned: (left: CleanCopyReport) => void
): Promise<CleanCopy> {
  const layers = shownLayers(graph)
  // What masks hide on a page nobody can read isn't known, so its pictures stay whole everywhere.
  const pages = [...(unread ? unreadPages(unread) : [])]
  const elsewhere = paintedMedia(pages.flatMap(([, records]) => records))
  const limited = partlyShown(graph, layers, elsewhere)
  const cut = await cutHiddenParts(ck, graph, limited, { layers: clips, images: clipped })
  const shown = shownMedia(layers)
  // A file has the clipped one beside the whole one, for programs that don't clip themselves.
  for (const { whole, picture } of clips.values()) if (shown.has(whole)) shown.add(picture)
  const { images, unchecked } = await withoutHiddenColours(graph, shown, clipped, cut.images)
  const unreadWhole = pages.filter(([, records]) => paintedMedia(records).size > 0)
  const whole = [...layerNames(cut.whole), ...unreadWhole.map(([name]) => name)]
  return {
    images,
    clean(records, names, read) {
      const kept = new Set([...shown].map((name) => names.get(name) ?? name))
      for (const name of [...paintedMedia(read), ...clippedMedia(read)]) kept.add(name)
      dropHistory(records, (name) => kept.has(name))
      const written = new Set([...paintedMedia(records), ...clippedMedia(records)])
      for (const node of layers) for (const name of lottieSourceImages(node)) written.add(name)
      const parts = [...limited.places.keys()].filter((name) => cut.images.has(name)).length
      onCleaned({ ...reportOn(graph, shown), parts, unchecked, whole })
      return (entries) => entries.filter((entry) => written.has(entryHash(entry)))
    }
  }
}

function reportOn(
  graph: SceneGraph,
  shown: ReadonlySet<string>
): Omit<CleanCopyReport, 'parts' | 'unchecked' | 'whole'> {
  const known = new Set(shown)
  const count = (names: Iterable<string>) => {
    const before = known.size
    for (const name of names) known.add(name)
    return known.size - before
  }
  const layers = [...graph.nodes.values()]
  const root = graph.getNode(graph.rootId)
  const { publishedLibraryRevision } = OPEN_PENCIL_PLUGIN_DATA
  const made = layers.flatMap((node) => {
    const isShowing = shownMediaHashes(node).some((name) => shown.has(name))
    return isShowing ? earlierPictures(node) : []
  })
  return {
    masks: layers.filter((node) => shown.has(storedRecipeOf(node)?.shown ?? '')).length,
    earlier: count(made),
    hidden: count(layers.flatMap(layerMediaHashes)),
    // Those made on demand are steps to undo, which no file ever has.
    unused: count([...storedImages(graph.images).keys()].filter((name) => !isLazyImageName(name))),
    library: root !== undefined && hasPluginData(root.pluginData, publishedLibraryRevision)
  }
}

/**
 * What a clean copy of the document as it is now would go without, to say before it is made.
 * `whole` can still grow then, by what turns out not to be drawable.
 */
export function cleanCopyReport(source: SceneGraph): Omit<CleanCopyReport, 'unchecked'> {
  const graph = hasPendingReaderPages(source)
    ? loadAllPages(source, cloneSceneGraphForFigExport(source)).graph
    : source
  const layers = shownLayers(graph)
  const { places, unclear } = partlyShown(graph, layers)
  const whole = layerNames([...unclear.values()].flat())
  return { ...reportOn(graph, shownMedia(layers)), parts: places.size, whole }
}
