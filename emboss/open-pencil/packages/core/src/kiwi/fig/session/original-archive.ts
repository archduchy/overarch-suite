import type { SceneGraph } from '@open-pencil/scene-graph'

import { requestOriginalArchive } from '#core/kiwi/fig/population/client'
import { figArchive } from '#core/kiwi/fig/session/archive/access'

const originalFigArchives = new WeakMap<SceneGraph, () => Promise<Uint8Array>>()

export function registerOriginalFigArchive(
  graph: SceneGraph,
  requestArchive: () => Promise<Uint8Array>
): void {
  originalFigArchives.set(graph, requestArchive)
}

export async function originalFigArchive(graph: SceneGraph): Promise<Uint8Array | null> {
  return (await originalFigArchives.get(graph)?.()) ?? (await requestOriginalArchive(graph))
}

/**
 * The bytes of the `.fig` a graph was read from, as they were then, however it was edited since;
 * null for a graph read from no `.fig`. `originalFigArchive` answers only while they are still
 * the document.
 */
export async function openedFigArchive(graph: SceneGraph): Promise<Uint8Array | null> {
  return (await figArchive(graph)?.original()) ?? null
}

/** Whether a graph was read from a `.fig`, without fetching its bytes from the reader's worker. */
export function hasOpenedFigArchive(graph: SceneGraph): boolean {
  return figArchive(graph) !== undefined
}

export function releaseOriginalFigArchive(graph: SceneGraph): void {
  originalFigArchives.delete(graph)
}
