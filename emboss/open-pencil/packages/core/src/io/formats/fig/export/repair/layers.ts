import type { NoteLeftOut } from '@open-pencil/fig'
import type { FigNodeChangeExportRuntime } from '@open-pencil/fig/node-change'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isMemoryShortage } from '@open-pencil/std/errors'

import { hasStructureFaults, repairStructure } from './structure'
import { repairValues } from './values'

/** How often the values and what leads from layer to layer are repaired in turn. */
const MAX_ROUNDS = 4

/** Repairs what leads from layer to layer, if anything is wrong with it. Whether anything was. */
async function repairLinks(
  graph: SceneGraph,
  runtime: FigNodeChangeExportRuntime,
  noteLeftOut: NoteLeftOut
) {
  try {
    if (!hasStructureFaults(graph)) return false
    repairStructure(graph, noteLeftOut)
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    // A layer's own values can keep it from being followed. Instances wait, as they are written
    // from the layers they lead to.
    const isOther = (node: SceneNode) => node.type !== 'INSTANCE'
    if (!(await repairValues(graph, runtime, noteLeftOut, isOther))) throw error
    repairStructure(graph, noteLeftOut)
  }
  return true
}

/**
 * Changes `graph`, a copy made for a save, so that a file holds every layer it shows, with all of
 * its values that a file can hold. Whether anything had to change. Repairing a value can turn an
 * instance into a frame, so both are looked at until neither finds anything. `noteLeftOut` is told
 * of each value that goes.
 */
export async function repairLayers(
  graph: SceneGraph,
  runtime: FigNodeChangeExportRuntime,
  noteLeftOut: NoteLeftOut
): Promise<boolean> {
  let repaired = false
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const hadFaults = await repairLinks(graph, runtime, noteLeftOut)
    if (round > 0 && !hadFaults) break
    repaired ||= hadFaults
    if (!(await repairValues(graph, runtime, noteLeftOut))) break
    repaired = true
  }
  return repaired
}
