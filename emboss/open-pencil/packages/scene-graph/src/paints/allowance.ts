import { followedDrawing } from '../followed-drawing'
import type { SceneGraph } from '../graph'
import { markFollowedFrame } from '../images'

export interface FollowedFrame {
  image: string
  /** Whether a layer other than the one the frame is drawn for shows the image. */
  shared: boolean
}

/**
 * Whether a still frame may be drawn for a change made elsewhere. Whoever made it gives a layer
 * that shares its image one of its own, and sends that.
 */
export function mayDrawFollowedFrame(graph: SceneGraph, { image, shared }: FollowedFrame): boolean {
  return !(shared && graph.images.has(image)) && (followedDrawing(graph)?.mayKeep(0) ?? true)
}

/**
 * Keeps a frame drawn for a change made elsewhere, in this copy of the document only: whoever made
 * the change records its frame. One small mesh or shader can sit on any number of layers, and each
 * of them would get a picture of up to 2048 pixels a side. False when there is no room for it, and
 * nothing changes.
 */
export function storeFollowedFrame(graph: SceneGraph, image: string, bytes: Uint8Array): boolean {
  const more = Math.max(0, bytes.length - (graph.images.get(image)?.length ?? 0))
  if (followedDrawing(graph)?.mayKeep(more) === false) return false
  markFollowedFrame(bytes)
  graph.images.set(image, bytes)
  return true
}
