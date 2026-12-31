import type { SceneNode } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData,
  type RobloxSettings
} from '@open-pencil/scene-graph/plugin-data'

const PLAIN: RobloxSettings = Object.freeze({})

/** The smallest `TextSize` text shrinks to unless a layer says otherwise: smaller is hard to read. */
export const LEAST_READABLE_TEXT = 9

/** How an export for Roblox writes `node`, as far as someone chose. */
export function robloxSettings(node: Pick<SceneNode, 'pluginData'>): RobloxSettings {
  return readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.robloxSettings) ?? PLAIN
}

/** The node's plugin data with `settings`, or with none where they are empty. */
export function withRobloxSettings(
  { pluginData }: Pick<SceneNode, 'pluginData'>,
  settings: RobloxSettings
): SceneNode['pluginData'] {
  const empty = Object.keys(settings).length === 0
  return withPluginData(
    pluginData,
    OPEN_PENCIL_PLUGIN_DATA.robloxSettings,
    empty ? undefined : settings
  )
}
