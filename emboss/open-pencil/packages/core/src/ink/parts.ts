import type { PluginDataEntry, SceneNode } from '@open-pencil/scene-graph'
import type { DrawnPart } from '@open-pencil/scene-graph/drawing'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

export const isDrawnPart = ({ pluginData }: SceneNode, part: DrawnPart): boolean =>
  readPluginData(pluginData, OPEN_PENCIL_PLUGIN_DATA.drawnPart) === part

export const markedPart = (entries: PluginDataEntry[], part: DrawnPart): PluginDataEntry[] =>
  withPluginData(entries, OPEN_PENCIL_PLUGIN_DATA.drawnPart, part)
