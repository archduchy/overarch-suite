import type { SceneGraph } from '@open-pencil/scene-graph'
import type { LineProfile } from '@open-pencil/scene-graph/drawing'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

/** The line profiles saved in a document. */
export function savedLineProfiles(graph: SceneGraph): LineProfile[] {
  return (
    readPluginData(graph.getNode(graph.rootId)?.pluginData, OPEN_PENCIL_PLUGIN_DATA.lineProfiles) ??
    []
  )
}

/** Keeps `profile` in the document, in place of the one of its name. */
export function saveLineProfile(graph: SceneGraph, profile: LineProfile): void {
  const root = graph.getNode(graph.rootId)
  if (!root) return
  const others = savedLineProfiles(graph).filter(({ name }) => name !== profile.name)
  graph.updateNode(root.id, {
    pluginData: withPluginData(root.pluginData, OPEN_PENCIL_PLUGIN_DATA.lineProfiles, [
      ...others,
      profile
    ])
  })
}
