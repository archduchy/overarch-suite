import type { EditLimits } from '#collab/limits'
import type { YImages } from '#collab/remote-changes'

// The pictures of layers on their way into the room.
import { type SceneGraph, type SceneNode, type WriteCause } from '@open-pencil/scene-graph'
import { isFollowedFrame } from '@open-pencil/scene-graph/images'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'

/** Fields that can name a picture. */
export const PAINTED_FIELDS: readonly (keyof SceneNode)[] = [
  'effects',
  'fills',
  'pluginData',
  'strokes',
  'styleRuns',
  'textDecorationFills',
  'vectorNetwork'
]

export interface PictureOptions {
  /** Takes an image a layer uses to share some other way; false writes its bytes into the room. */
  shareImage?: (name: string, bytes: Uint8Array) => boolean
  bringsPicture?: EditLimits['bringsPicture']
}

/** Sends the pictures of a layer that the room has not got. */
export function writePictures(
  yimages: YImages | null,
  graph: SceneGraph,
  node: SceneNode,
  cause: WriteCause | undefined,
  { shareImage, bringsPicture }: PictureOptions
): void {
  if (!yimages) return
  for (const imageHash of layerMediaHashes(node)) {
    if (yimages.has(imageHash)) continue
    const data = graph.images.get(imageHash)
    // Whoever made the change it was drawn for sends it.
    if (!data || (cause !== undefined && isFollowedFrame(data))) continue
    if (bringsPicture?.(node, imageHash, data) === false) continue
    if (!shareImage?.(imageHash, data)) yimages.set(imageHash, data)
  }
}
