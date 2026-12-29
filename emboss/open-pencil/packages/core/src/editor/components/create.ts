import type { SceneNode } from '@open-pencil/scene-graph'
import { copyFills } from '@open-pencil/scene-graph/copy'

import { DEFAULT_FRAME_FILL } from '#core/constants'

/**
 * Whether making a component from this layer turns the layer itself into the component. Figma
 * converts a frame or a group in place, from the canvas and from the plugin API, and wraps any
 * other layer.
 */
export function becomesComponent(node: SceneNode): boolean {
  return node.type === 'FRAME' || node.type === 'GROUP'
}

/**
 * Look of a component wrapped around layers, named after one layer. As in Figma, its white fill is
 * hidden, so nothing is drawn around the layers.
 */
export function componentWrapProps(nodes: readonly SceneNode[]): Partial<SceneNode> {
  return {
    fills: copyFills([{ ...DEFAULT_FRAME_FILL, visible: false }]),
    ...(nodes.length === 1 ? { name: nodes[0].name } : {})
  }
}
