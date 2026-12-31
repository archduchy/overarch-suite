import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { isLazyImageName, isPaintedPicture } from '@open-pencil/scene-graph/images'
import { isAnimatedGIF } from '@open-pencil/scene-graph/media'
import { meshOfPaint } from '@open-pencil/scene-graph/mesh'
import { pictureOriginalOf } from '@open-pencil/scene-graph/pictures'
import { shaderOfPaint } from '@open-pencil/scene-graph/shaders'

import type { EditorStore } from '@/app/editor/active-store'
import { mayEdit } from '@/app/shell/commands/ask/edits/picked'

/** The picture a layer shows, which the simple picture controls work on. */
export interface ShownPicture {
  node: SceneNode
  /** Where the picture is among the layer's fills. */
  index: number
  fill: Fill
  hash: string
  /** The picture it was before it was painted on or its background went; null when it is as it was. */
  original: string | null
}

/**
 * The topmost visible picture among the layer's fills; null when there is none. A shader's or a
 * mesh gradient's frame is an image fill too, but nobody would call it a picture.
 */
export function pictureOf(node: SceneNode): ShownPicture | null {
  for (let index = node.fills.length - 1; index >= 0; index--) {
    const fill = node.fills[index]
    if (fill.type !== 'IMAGE' || !fill.visible || !fill.imageHash) continue
    if (shaderOfPaint(node, fill) || meshOfPaint(node, fill)) continue
    return { node, index, fill, hash: fill.imageHash, original: pictureOriginalOf(node, fill) }
  }
  return null
}

/** The pictures of the selected layers. */
export function selectedPictures(store: EditorStore): ShownPicture[] {
  return store.getSelectedNodes().flatMap((node) => pictureOf(node) ?? [])
}

export function isPictureLocked(store: EditorStore, { node }: ShownPicture): boolean {
  return !mayEdit(store, node)
}

/** Whether the picture is an animated GIF, of which only a still frame could be cut out. */
export function isPictureMoving(store: EditorStore, { fill, hash }: ShownPicture): boolean {
  if (fill.animatedImageHash) return true
  // What is painted here never moves, and asking for its bytes would make its file.
  if (isLazyImageName(hash)) return false
  const bytes = store.graph.images.get(hash)
  return bytes !== undefined && isAnimatedGIF(bytes)
}

/** Whether the stored picture `hash` holds something painted here. */
export function isPicturePainted(store: EditorStore, hash: string): boolean {
  // Asking for the bytes would make the file of one that is being painted.
  if (isLazyImageName(hash)) return true
  const bytes = store.graph.images.get(hash)
  return bytes !== undefined && isPaintedPicture(bytes)
}

/** The picture layer `nodeId` shows, when it is still the one stored as `hash`. */
export function pictureStillShown(
  store: EditorStore,
  nodeId: string,
  hash: string
): ShownPicture | null {
  const node = store.graph.getNode(nodeId)
  const picture = node ? pictureOf(node) : null
  return picture?.hash === hash ? picture : null
}
