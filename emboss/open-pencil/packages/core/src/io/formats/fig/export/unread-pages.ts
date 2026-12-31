import {
  createFigDocumentSession,
  figCheckpointRecords,
  parseFigBuffer,
  type FigSessionCheckpoint
} from '@open-pencil/fig'
import { type FigBlobTable, mapBlobIndices } from '@open-pencil/fig/node-change'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph } from '@open-pencil/scene-graph'
import type { GUID } from '@open-pencil/scene-graph/primitives'
import { isMemoryShortage } from '@open-pencil/std/errors'

import { figArchive } from '#core/kiwi/fig/session/archive/access'
import {
  populateFigInternalPages,
  populateReaderExport,
  readerCheckpoint
} from '#core/kiwi/fig/session/document-state'
import { readerSessionOptions } from '#core/kiwi/fig/session/options'

/** Pages of the opened file no reader can build in the document as it is now, as saved. */
export interface UnreadPages {
  /** The archive's records of each page, below it, by the page's GUID. */
  children: ReadonlyMap<string, readonly NodeChange[]>
  blobs: readonly Uint8Array[]
  pages: readonly string[]
  /** Records whose layers were deleted since the file opened. */
  deleted: ReadonlySet<string>
}

function reportUnread(pageId: string, error: unknown): void {
  console.warn(`[.fig] Saved page ${pageId} as the file holds it, as it cannot be read:`, error)
}

/** Loads the pages the editor never shows, which the write reads again when one cannot be. */
export function loadInternalPages(graph: SceneGraph): void {
  try {
    populateFigInternalPages(graph)
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    console.warn('[.fig] Could not load a page the editor does not show:', error)
  }
}

/** The document as a write reads it, and where the reader of its archive stands. */
interface LoadedPages {
  graph: SceneGraph
  checkpoint?: FigSessionCheckpoint
  unread?: UnreadPages
}

/** Loads what the document has not loaded of its file into `graph`, a copy of it. */
export function loadAllPages(source: SceneGraph, graph: SceneGraph): LoadedPages {
  return { graph, checkpoint: populateReaderExport(source, graph) }
}

/**
 * Loads the pages that can be read into a copy of the document `copied` makes. An edit can take
 * away what a page not loaded yet needs, a layer its instances override say. Such a page is left
 * out of the copy, for `unreadPageRecords` to write from the archive.
 */
export async function loadReadablePages(
  source: SceneGraph,
  copied: () => SceneGraph
): Promise<LoadedPages> {
  try {
    return loadAllPages(source, copied())
  } catch (error) {
    const checkpoint = readerCheckpoint(source)
    const archive = figArchive(source)
    if (!checkpoint || !archive || isMemoryShortage(error)) throw error
    // The load that failed left the first copy with a part of the pages.
    return loadOneByOne(copied(), checkpoint, new Uint8Array(await archive.original()))
  }
}

function loadOneByOne(
  graph: SceneGraph,
  checkpoint: FigSessionCheckpoint,
  { buffer }: Uint8Array<ArrayBuffer>
): LoadedPages {
  const session = createFigDocumentSession(buffer, readerSessionOptions([]), { graph, checkpoint })
  const pages: string[] = []
  for (const { id } of session.pages) {
    // Nothing of a page that was deleted is written.
    if (!graph.nodes.has(session.graphPageId(id) ?? '')) continue
    try {
      session.loadPage(id)
    } catch (error) {
      if (isMemoryShortage(error)) throw error
      reportUnread(id, error)
      pages.push(id)
    }
  }
  const { nodeChanges, blobs } = parseFigBuffer(buffer)
  const children = new Map<string, NodeChange[]>()
  for (const record of nodeChanges) {
    const parent = record.parentIndex?.guid
    if (!parent) continue
    const siblings = children.get(guidToString(parent)) ?? []
    children.set(guidToString(parent), siblings)
    siblings.push(record)
  }
  const loaded = session.checkpoint()
  const deleted = new Set<string>()
  for (const [guid, layerId] of figCheckpointRecords(loaded))
    if (!graph.nodes.has(layerId)) deleted.add(guid)
  return { graph, checkpoint: loaded, unread: { children, blobs, pages, deleted } }
}

/** The pages left out, by name, each with all its records as the archive holds them. */
export function unreadPages({ pages, children }: UnreadPages): Map<string, NodeChange[]> {
  const below = (guid: string): NodeChange[] =>
    (children.get(guid) ?? []).flatMap((record) => [
      record,
      ...(record.guid ? below(guidToString(record.guid)) : [])
    ])
  const names = new Map(
    [...children.values()]
      .flat()
      .flatMap(({ guid, name }) => (guid ? [[guidToString(guid), name]] : []))
  )
  return new Map(pages.map((guid) => [names.get(guid) ?? guid, below(guid)]))
}

/**
 * The records of the pages left out that `written` lacks, as the archive holds them, without the
 * layers deleted since. Variables are written on their own. The blobs the records cite join
 * `blobs`.
 */
export function unreadPageRecords(
  unread: UnreadPages,
  written: readonly NodeChange[],
  canvasOf: (pageGuid: string) => GUID | undefined,
  blobs: FigBlobTable
): NodeChange[] {
  const writtenIds = new Set(written.flatMap(({ guid }) => (guid ? [guidToString(guid)] : [])))
  const added = new Map<number, number>()
  const cite = (index: number) => {
    const known = added.get(index) ?? blobs.add(unread.blobs[index] ?? new Uint8Array())
    added.set(index, known)
    return known
  }
  const records: NodeChange[] = []
  const pending = unread.pages.map((id) => ({ id, canvas: canvasOf(id), isWritten: false }))
  for (let parent = pending.pop(); parent; parent = pending.pop()) {
    for (const record of unread.children.get(parent.id) ?? []) {
      const id = record.guid && guidToString(record.guid)
      if (!id || unread.deleted.has(id)) continue
      if (record.type === 'VARIABLE' || record.type === 'VARIABLE_SET') continue
      const isWritten = writtenIds.has(id)
      // Below a written layer only a set's variants no instance uses are left out of the write.
      if (!isWritten && parent.isWritten && record.type !== 'SYMBOL') continue
      pending.push({ id, canvas: undefined, isWritten })
      if (isWritten) continue
      const own = mapBlobIndices(record, cite)
      if (parent.canvas && own.parentIndex) own.parentIndex.guid = parent.canvas
      records.push(own)
    }
  }
  return records
}
