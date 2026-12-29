import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isMemoryShortage } from '@open-pencil/std/errors'

import { followStyleEdits } from '#core/figma-api/styles/loaded'
import type { FigArchiveAccess } from '#core/kiwi/fig/session/archive/access'
import type { ArchiveChangeSummary } from '#core/kiwi/fig/session/archive/changes'
import {
  isReaderPagePending,
  populateFigPage,
  readerCheckpoint
} from '#core/kiwi/fig/session/document-state'

import type { ArchiveRecords } from './archived'

/** The component definition a record sits in, if any. */
export function enclosingComponent(graph: SceneGraph, id: string): SceneNode | undefined {
  for (let node = graph.getNode(id); node;) {
    if (node.type === 'COMPONENT') return node
    if (node.type === 'CANVAS') return undefined
    node = node.parentId ? graph.getNode(node.parentId) : undefined
  }
  return undefined
}

/** Components holding edited layers, by archive GUID, for finding the pages that use them. */
function editedComponents(
  graph: SceneGraph,
  changes: ArchiveChangeSummary,
  archived: ArchiveRecords
): string[] {
  const components = new Set<string>()
  for (const id of changes.touched) {
    const component = enclosingComponent(graph, id)
    const guid = component ? archived.byNode.get(component.id) : undefined
    if (guid) components.add(guid)
  }
  // A main component deleted since it loaded: pages not loaded yet may hold instances of it, and
  // loading them builds it again on the internal page, as Figma keeps it for them.
  for (const [sourceId, layerId] of readerCheckpoint(graph)?.componentIds ?? []) {
    if (!graph.nodes.has(layerId)) components.add(sourceId)
  }
  return [...components]
}

/**
 * Instances on pages not loaded yet still carry the overrides and sizes derived from their
 * components as saved. Loading those pages lets the edits reach them, and their records follow.
 */
export async function loadComponentUsePages(
  graph: SceneGraph,
  archive: FigArchiveAccess,
  changes: ArchiveChangeSummary,
  archived: ArchiveRecords
): Promise<boolean> {
  const components = editedComponents(graph, changes, archived)
  if (components.length === 0) return false
  let loaded = false
  const pages = (await archive.componentPages(components)).flatMap((guid) => {
    const pageId = archived.byGuid.get(guid)
    return pageId && isReaderPagePending(graph, pageId) ? [pageId] : []
  })
  // A visible slot owner can restore a deleted main component to hidden storage before the
  // internal canvas itself needs to read the saved slot content.
  const internalPageRank = (id: string) => Number(graph.getNode(id)?.internalOnly ?? false)
  pages.sort((left, right) => internalPageRank(left) - internalPageRank(right))
  for (const pageId of pages) {
    try {
      if (populateFigPage(graph, pageId)) loaded = true
    } catch (error) {
      if (isMemoryShortage(error)) throw error
      // The load is undone, and the page keeps the records the archive holds of it.
      console.warn(`[.fig] Saved page ${pageId} as the file holds it, as it cannot be read:`, error)
    }
  }
  if (loaded) followStyleEdits(graph)
  return loaded
}
