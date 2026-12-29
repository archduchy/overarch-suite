import { exportFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

import { open } from './archive'
import { fixtureBytes } from './patch'

/** The two ways a document is written: its changed records into its archive, or all of it. */
export const WAYS = ['patched', 'whole'] as const
export type Way = (typeof WAYS)[number]

async function reopened(bytes: Uint8Array): Promise<SceneGraph> {
  const graph = await open(bytes)
  populateAllFigPages(graph)
  return graph
}

/**
 * Edits the document of `fixtureBytes`, saves it, and gives `check` what opens again. The edited
 * document and the opened one are then saved once more, and those files must open the same.
 */
export async function saveTwice(
  way: Way,
  edit: (graph: SceneGraph) => void,
  check: (graph: SceneGraph) => void
): Promise<void> {
  const graph = await open(await fixtureBytes())
  edit(graph)
  if (way === 'whole') releaseFigArchive(graph)
  const first = await reopened(await exportFigFile(graph))
  check(first)
  check(await reopened(await exportFigFile(graph)))
  first.updateNode(first.getPages()[0].id, { name: 'Renamed' })
  check(await reopened(await exportFigFile(first)))
}
