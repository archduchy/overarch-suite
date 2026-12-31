import { sortBy } from 'es-toolkit'

import {
  figImageRoom,
  zipEntryBytes,
  type FigArchiveContents,
  type FigImageEntry,
  type NoteLeftOut,
  type ZipRoom
} from '@open-pencil/fig'
import { nameImagesForFigma, unnamedPictures } from '@open-pencil/fig/node-change'
import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  copyImageStore,
  isImageOfOthers,
  isLazyImage,
  isPaintedPicture,
  UnreadableImageError
} from '@open-pencil/scene-graph/images'
import { isClippedPicture, isForgotten } from '@open-pencil/scene-graph/pictures'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'

import type { KiwiNodeChange } from './setup'

/**
 * Names the images `records` show as Figma reads them, with the copy of the images of `graph` those
 * names were taken from. The pixels of a painted picture may be away when undo showed it again
 * while the file was being made: then this throws, as `source` still has them, rather than leave
 * a layer without its picture. Painted pictures nothing in the document uses are not in the copy.
 * `clipped` are those made for this file, by the names the records have for them.
 */
export function namedImages(
  source: SceneGraph,
  graph: SceneGraph,
  records: readonly KiwiNodeChange[],
  clipped: ReadonlyMap<string, Uint8Array> = new Map()
): { images: Map<string, Uint8Array>; imageNames: Map<string, string> } {
  const images = copyImageStore(graph.images)
  for (const [name, bytes] of clipped) images.set(name, bytes)
  const imageNames = nameImagesForFigma(records, images)
  for (const name of unnamedPictures(records)) {
    if (isLazyImage(source.images, name)) throw new UnreadableImageError()
  }
  dropUnusedPainted(graph, images, imageNames)
  return { images, imageNames }
}

/** What the layers of a document may take in an archive that was not written yet. */
const LAYERS_BYTES = 1024 * 1024 * 1024

const HASH = /\b[\da-f]{40}\b/g

/** The names in the plugin data of layers, such as what a published library keeps of its own. */
function namesInPluginData(graph: SceneGraph): Set<string> {
  const names = new Set<string>()
  for (const { pluginData } of graph.nodes.values())
    for (const { value } of pluginData)
      for (const [name] of String(value).matchAll(HASH)) names.add(name)
  return names
}

/**
 * Leaves out painted pictures that neither a record nor a layer uses, such as strokes undone on a
 * board, which stay in memory for a redo there. A file that kept them would show others what was
 * taken back. So are the clipped pictures of the file the document was opened from, and originals
 * a person let the document forget. Other pictures that came as files stay, used or not.
 */
function dropUnusedPainted(
  graph: SceneGraph,
  images: Map<string, Uint8Array>,
  named: ReadonlyMap<string, string>
): void {
  const unnamed = [...images].flatMap(([name, bytes]) =>
    !named.has(name) && (isPaintedPicture(bytes) || isClippedPicture(bytes) || isForgotten(bytes))
      ? [name]
      : []
  )
  if (unnamed.length === 0) return
  // A save that writes only what changed has not all records, so the layers are asked as well.
  const used = namesInPluginData(graph)
  for (const node of graph.nodes.values()) for (const name of layerMediaHashes(node)) used.add(name)
  for (const name of unnamed) if (!used.has(name)) images.delete(name)
}

/** Whether pictures and videos are more than a `.fig` file has room for beside its other parts. */
function exceedRoom(entries: readonly FigImageEntry[], room: ZipRoom): boolean {
  const bytes = entries.reduce((sum, entry) => sum + zipEntryBytes(entry), 0)
  return entries.length > room.entries || bytes > room.bytes
}

/**
 * Whether an archive that keeps the pictures and videos it has can also take those of a document
 * that are new; where that is not sure, the document is written whole.
 */
export function fitArchive(
  { images, thumbnailPNG, metaJSON }: Required<Omit<FigArchiveContents, 'canvasFig'>>,
  archived: ReadonlySet<string>
): boolean {
  const room = figImageRoom({ canvasFig: new Uint8Array(), thumbnailPNG, metaJSON })
  const others = archived.size - images.filter(({ name }) => archived.has(name)).length
  const { entries, bytes } = room
  return !exceedRoom(images, { entries: entries - others, bytes: bytes - LAYERS_BYTES })
}

/** The name of a picture or video in a file, without the folder it is in. */
export const entryHash = ({ name }: FigImageEntry): string => name.slice(name.indexOf('/') + 1)

/** What a save says it went without for each picture that is sound, but that the file has no room for. */
export const FIG_PICTURES_WITHOUT_ROOM = 'picturesWithoutRoom'

/**
 * The pictures and videos of a document that a `.fig` file has room for. Others can add more than
 * one holds, and that must not keep the document from being saved, so as few as need be are left
 * out: first those nothing in the document uses, then those others added, and what this person
 * added and uses only when nothing else is left; of each kind the ones added last, and those no
 * layer shows, such as a mask, before those one does.
 */
export function imagesThatFit(
  graph: SceneGraph,
  entries: readonly FigImageEntry[],
  {
    usedNames,
    shownNames = new Set(),
    room,
    noteLeftOut
  }: {
    /** The names records give them. */
    usedNames: Iterable<string>
    /** Of those, the ones that layers show. */
    shownNames?: ReadonlySet<string>
    room: ZipRoom
    noteLeftOut: NoteLeftOut
  }
): readonly FigImageEntry[] {
  if (!exceedRoom(entries, room)) return entries
  const used = new Set(usedNames)
  const kept = namesInPluginData(graph)
  const isUsed = (entry: FigImageEntry) => {
    const hash = entryHash(entry)
    return used.has(hash) || kept.has(hash)
  }
  const isShown = (entry: FigImageEntry) => shownNames.has(entryHash(entry))
  const last = entries.toReversed()
  const inOrder = sortBy(last, [isUsed, ({ data }) => !isImageOfOthers(data), isShown])
  const left = {
    entries: entries.length - room.entries,
    bytes: entries.reduce((sum, entry) => sum + zipEntryBytes(entry), -room.bytes)
  }
  const gone = new Set<FigImageEntry>()
  for (const entry of inOrder) {
    if (left.entries <= 0 && left.bytes <= 0) break
    gone.add(entry)
    left.entries--
    left.bytes -= zipEntryBytes(entry)
    noteLeftOut({ name: '', field: FIG_PICTURES_WITHOUT_ROOM })
  }
  return entries.filter((entry) => !gone.has(entry))
}
