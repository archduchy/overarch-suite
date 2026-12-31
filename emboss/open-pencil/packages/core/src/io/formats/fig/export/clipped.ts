import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import {
  asClippedPicture,
  clippableFill,
  isClippedToBelow,
  type ClippedPicture,
  type ClippedPictures
} from '@open-pencil/scene-graph/pictures'

import { archiveBaseline } from '#core/kiwi/fig/session/archive/changes'

/**
 * Draws the picture in fill `index` of a layer as the layer it is clipped to lets it through: a PNG
 * of the same size whose colours are as they were. Null when there is no layer below, or for a
 * picture that cannot be drawn so, such as one that repeats.
 */
export type DrawClippedPicture = (
  graph: SceneGraph,
  nodeId: string,
  index: number
) => Promise<Uint8Array | null>

const isClippedPictureLayer = (node: SceneNode): boolean =>
  isClippedToBelow(node) && clippableFill(node) !== -1

/** Whether a layer's picture is clipped to the one below, or was in the file it was opened from. */
export function hasClippedPictures(graph: SceneGraph): boolean {
  for (const node of graph.nodes.values()) if (isClippedPictureLayer(node)) return true
  for (const node of archiveBaseline(graph)?.before.values() ?? [])
    if (isClippedPictureLayer(node)) return true
  return false
}

/** The pictures a file of `graph` holds clipped, and their bytes by the names it has for them. */
export async function clippedPictures(
  graph: SceneGraph,
  draw: DrawClippedPicture | null
): Promise<{ layers: ClippedPictures; images: Map<string, Uint8Array> }> {
  const layers = new Map<string, ClippedPicture>()
  const images = new Map<string, Uint8Array>()
  if (!draw) return { layers, images }
  // A copy in an instance has the picture of its component's layer, there as here.
  const clipped = [...graph.nodes.values()].filter(
    (node) =>
      isClippedPictureLayer(node) &&
      !graph.closest(node.parentId ?? '', ({ type }) => type === 'INSTANCE')
  )
  for (const node of clipped) {
    const index = clippableFill(node)
    const whole = node.fills[index].imageHash
    // oxlint-disable-next-line no-await-in-loop -- each holds a whole picture while it is drawn
    const png = whole ? await draw(graph, node.id, index) : null
    if (!png || !whole) continue
    const bytes = asClippedPicture(png)
    const picture = computeImageHash(bytes)
    images.set(picture, bytes)
    layers.set(node.id, { index, whole, picture })
  }
  return { layers, images }
}
