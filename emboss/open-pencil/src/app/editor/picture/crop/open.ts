import { shownImageSize } from '@open-pencil/scene-graph/images'
import type { Mat3 } from '@open-pencil/scene-graph/matrix'
import { cropChanges } from '@open-pencil/scene-graph/pictures'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { messageStores } from '@open-pencil/vue/i18n'

import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

import { pictureMayChange } from '../edits'
import type { ShownPicture } from '../shown'
import { pictureState } from '../state'

/** Opens the crop dialog on the one picture given, or says why it cannot be cropped. */
export function openCrop(target: EditorStore, pictures: readonly ShownPicture[]): void {
  const store = ownEditorStore(target)
  if (!pictureMayChange(store, pictures)) return
  const messages = messageStores.picture.get()
  const [picture] = pictures
  if (pictures.length > 1) toast.info(messages.chooseOne)
  else if (!store.graph.images.has(picture.hash)) toast.error(messages.missingPicture)
  else pictureState(store).cropping = picture.node.id
}

/**
 * Crops the picture to `frame`, a box in the layer's own coordinates, as one undo step. `matrix`
 * draws the picture somewhere else than its layer does now.
 */
export function applyCrop(
  store: EditorStore,
  picture: ShownPicture,
  frame: Rect,
  matrix?: Mat3
): void {
  if (!pictureMayChange(store, [picture])) return
  const { node, index, hash } = picture
  const bytes = store.graph.images.get(hash)
  const size = bytes ? shownImageSize(bytes) : null
  const changes = size && cropChanges(store.graph, node, index, size, frame, matrix)
  if (!changes) {
    toast.error(messageStores.picture.get().missingPicture)
    return
  }
  const label = 'Crop picture'
  store.editTogether(label, () => {
    store.updateNodeWithUndo(node.id, changes, label)
    // A group spans its layers, as it does after a layer in it is resized by hand.
    if (node.parentId) store.fitEnclosingGroups([node.parentId])
  })
}
