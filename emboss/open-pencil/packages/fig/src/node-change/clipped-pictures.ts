import type { NodeChange, Paint } from '@open-pencil/kiwi/fig/codec'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  clippedInFile,
  unclippedFromFile,
  type ClippedPicture
} from '@open-pencil/scene-graph/pictures'
import { OPEN_PENCIL_PLUGIN_DATA } from '@open-pencil/scene-graph/plugin-data'

import { convertFills, convertStrokes } from './paint'
import { imageNameToBytes } from './picture-names'
import { extractPluginData, mergePluginData } from './plugin-data'

/** Paints with picture `to` wherever they show `from`, all else about them as it was. */
function showingInstead(paints: Paint[], from: string, to: string): Paint[] {
  return convertFills(paints).map(({ imageHash }, index) =>
    imageHash === from
      ? { ...paints[index], image: { ...paints[index].image, hash: imageNameToBytes(to) } }
      : paints[index]
  )
}

/** A record with the whole picture in place of the one its file holds clipped for other programs. */
export function unclippedRecord(record: NodeChange): NodeChange {
  const { fillPaints = [], strokePaints } = record
  if (!record.pluginData?.some(({ key }) => key === OPEN_PENCIL_PLUGIN_DATA.picture.key))
    return record
  const layer = {
    fills: convertFills(fillPaints),
    strokes: convertStrokes(strokePaints),
    pluginData: extractPluginData(record)
  }
  const whole = unclippedFromFile(layer)
  if (whole === layer) return record
  const index = whole.fills.findIndex((fill, at) => fill.imageHash !== layer.fills[at].imageHash)
  const from = layer.fills.at(index)?.imageHash
  const to = whole.fills.at(index)?.imageHash
  const isShown = index !== -1 && from !== undefined && to !== undefined
  return {
    ...record,
    ...(isShown && { fillPaints: showingInstead(fillPaints, from, to) }),
    pluginData: mergePluginData(whole.pluginData)
  }
}

/** Gives the copy of a layer that a record is written from the picture this file holds clipped. */
export function showClippedPicture(node: SceneNode, clip: ClippedPicture): void {
  const { index, whole, picture } = clip
  // The layer may show another picture by now, which the clipped one was not made from.
  if (node.fills.at(index)?.imageHash !== whole) return
  const clipped = clippedInFile(node, index, picture)
  if (!clipped) return
  Object.assign(node, clipped)
  // What the layer's file saved for its paints is written again, so that shows the clipped one too.
  const { rawNodeFields } = node.source.fig
  const saved = rawNodeFields.fillPaints as Paint[] | undefined
  if (!saved) return
  const fillPaints = showingInstead(saved, whole, picture)
  node.source = {
    ...node.source,
    fig: { ...node.source.fig, rawNodeFields: { ...rawNodeFields, fillPaints } }
  }
}
