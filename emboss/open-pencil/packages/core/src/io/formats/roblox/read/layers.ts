import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData,
  type RobloxObjectMark
} from '@open-pencil/scene-graph/plugin-data'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { lookOf } from '#core/io/formats/roblox/look'

import type { ReadLayer } from './design'

/** The Roblox object a layer was read from. */
export function robloxMark(node: Pick<SceneNode, 'pluginData'>): RobloxObjectMark | null {
  return readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.robloxObject) ?? null
}

/** Design pixels per Roblox pixel of a layer's own lengths. */
export const unitOf = ({ place }: Pick<RobloxObjectMark, 'place'>) =>
  place ? place.unit * place.scale : 1

/** Puts a read screen into the document, each layer marked with its object and its look. */
export function addReadLayers(
  graph: SceneGraph,
  parentId: string,
  layer: ReadLayer,
  at: Vector
): SceneNode {
  const add = (
    { type, props, mark, children }: ReadLayer,
    holder: string,
    unit: number
  ): SceneNode => {
    const node = graph.createNode(type, holder, props)
    // A box's text and picture have no place of their own, only the unit of the box.
    const own = mark.place ? unitOf(mark) : unit
    const saved: RobloxObjectMark = {
      ...mark,
      layer: node.id,
      look: lookOf(node, mark, own).look
    }
    graph.updateNode(node.id, {
      pluginData: withPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.robloxObject, saved)
    })
    for (const child of children) add(child, node.id, own)
    return node
  }
  return add({ ...layer, props: { ...layer.props, ...at } }, parentId, 1)
}
