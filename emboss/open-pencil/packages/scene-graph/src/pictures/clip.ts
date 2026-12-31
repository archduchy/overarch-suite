import { hasPluginData, withPluginData } from '../plugin-data/field'
import { OPEN_PENCIL_PLUGIN_DATA } from '../plugin-data/fields'
import type { SceneNode } from '../types'

/**
 * Whether a layer is drawn only where the layer below it is, whatever kind of layer it is. It says
 * what was asked for; `clipRuns` finds the layer below, if there is one.
 */
export const isClippedToBelow = (node: Pick<SceneNode, 'pluginData'>): boolean =>
  node.pluginData.length > 0 && hasPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.clipToBelow)

/** The layer's plugin data once it is clipped to the layer below, or no longer is. */
export const withClipToBelow = (
  node: Pick<SceneNode, 'pluginData'>,
  isClipped: boolean
): SceneNode['pluginData'] =>
  withPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.clipToBelow, isClipped || undefined)
