import type { Fill } from '@open-pencil/scene-graph'
import { withImage } from '@open-pencil/scene-graph/media'
import {
  listedImages,
  pictureChanges,
  recipeChanges,
  type RecipeMask
} from '@open-pencil/scene-graph/pictures'
import { messageStores } from '@open-pencil/vue/i18n'

import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'
import { layersMayChange } from '@/app/shell/commands/ask/edits/picked'
import { toast } from '@/app/shell/ui'

import { isPictureLocked, pictureStillShown, type ShownPicture } from './shown'

/** Says why the pictures of a document that may not change stay as they are. */
export function pictureMayChange(store: EditorStore, pictures: readonly ShownPicture[]): boolean {
  const messages = messageStores.picture.get()
  if (!layersMayChange(store)) toast.info(messages.viewOnly)
  else if (pictures.length === 0) toast.info(messages.noPicture)
  else if (pictures.every((picture) => isPictureLocked(store, picture))) toast.info(messages.locked)
  else return true
  return false
}

/**
 * The undo step of an edit that waited for a worker or a file. It is one of its own, so it does not
 * go back with a value that happens to be typed when it lands.
 */
export function arrivedStep(label: string) {
  return { label, selection: 'keep', ownStep: true } as const
}

/**
 * Ends a drag on these layers before such an edit lands: a slider's passing value is in the
 * picture's fill, which the edit would keep, and undo would bring back, for good. What is being
 * dragged on another layer goes on.
 */
export function settleAdjusting(store: EditorStore, nodeIds: readonly string[]): void {
  store.cancelNodePreviews(nodeIds)
}

/** Makes `picture`'s layer show the stored picture `hash`, framed and adjusted as before. */
export function showPicture(
  store: EditorStore,
  { node, index, fill }: ShownPicture,
  hash: string,
  original: string | null,
  label: string
): void {
  store.updateNodeWithUndo(
    node.id,
    pictureChanges(node, index, { ...fill, imageHash: hash }, original),
    label
  )
}

/** The pictures a layer keeps to go on changing what its mask hides. */
export interface MaskedPicture {
  source: string
  mask: string
  /** The very first picture, to go back to. */
  original: string
}

/** Makes `picture`'s layer show the stored picture `hash`, which is `from` with its mask on. */
export function showMaskedPicture(
  store: EditorStore,
  { node, index, fill }: ShownPicture,
  hash: string,
  { source, mask: image, original }: MaskedPicture,
  label: string
): void {
  const mask: RecipeMask = { image, on: true, density: 1, feather: 0, linked: true }
  const parts = { source, mask, original, shown: hash }
  const recipe = { version: 1 as const, images: listedImages(parts), ...parts }
  store.updateNodeWithUndo(
    node.id,
    recipeChanges(node, index, { ...fill, imageHash: hash }, recipe),
    label
  )
}

/** Shows the untouched pictures again, with the crop and adjustments they have now. */
export function bringBackOriginals(target: EditorStore, pictures: readonly ShownPicture[]): void {
  const store = ownEditorStore(target)
  if (!pictureMayChange(store, pictures)) return
  const messages = messageStores.picture.get()
  const edited = pictures.filter(({ original }) => original !== null)
  if (edited.length === 0) {
    toast.info(messages.alreadyOriginal)
    return
  }
  const free = edited.filter((picture) => !isPictureLocked(store, picture))
  const kept = free.filter(({ original }) => original !== null && store.graph.images.has(original))
  if (kept.length < free.length) toast.error(messages.missingOriginal)
  if (kept.length === 0) return
  store.editTogether('Bring back the original', () => {
    for (const picture of kept) {
      if (picture.original)
        showPicture(store, picture, picture.original, null, 'Bring back the original')
    }
  })
}

/** `fill` with its place in the layer started over: a crop of one picture means nothing to another. */
function uncropped(fill: Fill): Fill {
  if (fill.imageScaleMode !== 'CROP') return fill
  return { ...fill, imageScaleMode: 'FILL', imageTransform: undefined }
}

/** Puts another picture in the layer. The one before it, and what it came from, are let go. */
export function replacePicture(
  target: EditorStore,
  picture: ShownPicture,
  bytes: Uint8Array
): void {
  const store = ownEditorStore(target)
  if (!pictureMayChange(store, [picture])) return
  settleAdjusting(store, [picture.node.id])
  const { node, index, fill } = pictureStillShown(store, picture.node.id, picture.hash) ?? picture
  const next = withImage(uncropped(fill), store.storeImage(bytes), bytes)
  const label = 'Replace picture'
  store.recordEdit(arrivedStep(label), () => {
    store.updateNodeWithUndo(node.id, pictureChanges(node, index, next, null), label)
  })
}
