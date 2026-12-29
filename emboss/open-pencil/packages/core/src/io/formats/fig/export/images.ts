import { sortBy } from 'es-toolkit'

import {
  figImageRoom,
  zipEntryBytes,
  type FigArchiveContents,
  type FigImageEntry,
  type NoteLeftOut,
  type ZipRoom
} from '@open-pencil/fig'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { isImageOfOthers } from '@open-pencil/scene-graph/images'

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

/** What a save says it went without for each picture that is sound, but that the file has no room for. */
export const FIG_PICTURES_WITHOUT_ROOM = 'picturesWithoutRoom'

/**
 * The pictures and videos of a document that a `.fig` file has room for. Others can add more than
 * one holds, and that must not keep the document from being saved, so as few as need be are left
 * out: first those nothing in the document uses, then those others added, and what this person
 * added and uses only when nothing else is left; of each kind the ones added last.
 */
export function imagesThatFit(
  graph: SceneGraph,
  entries: readonly FigImageEntry[],
  {
    usedNames,
    room,
    noteLeftOut
  }: {
    /** The names records give them. */
    usedNames: Iterable<string>
    room: ZipRoom
    noteLeftOut: NoteLeftOut
  }
): readonly FigImageEntry[] {
  if (!exceedRoom(entries, room)) return entries
  const used = new Set(usedNames)
  const kept = namesInPluginData(graph)
  const isUsed = ({ name }: FigImageEntry) => {
    const hash = name.slice(name.indexOf('/') + 1)
    return used.has(hash) || kept.has(hash)
  }
  const last = entries.toReversed()
  const inOrder = sortBy(last, [isUsed, ({ data }) => !isImageOfOthers(data)])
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
