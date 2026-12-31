import {
  UnreadableImageError,
  isLazyImageName,
  prepareImages
} from '@open-pencil/scene-graph/images'

import type { EditorStore } from '@/app/editor/active-store'

import { hasMask, recipeBehind } from '../recipe'
import { isPicturePainted, type ShownPicture } from '../shown'
import { pictureState } from '../state'

/**
 * Whether what a picture shows is what a background removal left, so there is one to try another
 * way. A layer notes its original for painting just as for a removal, so the note alone does not
 * say: a painted picture counts only while this window knows of its removal. Once it was painted
 * on after that, or its file was opened again, it is a painted picture, whose background may go
 * (again) from what it shows.
 */
export function isBackgroundRemoved(
  store: EditorStore,
  { hash, original }: Pick<ShownPicture, 'hash' | 'original'>
): boolean {
  if (original === null) return false
  return pictureState(store).records.has(hash) || !isPicturePainted(store, hash)
}

/**
 * The name of the picture a removal starts from: what the layer shows, painting and all, whatever a
 * mask hides of it, or for one whose background went before, what it showed until then.
 */
export function removalSource(store: EditorStore, picture: ShownPicture): string {
  const { hash, original } = picture
  if (original === null || !isBackgroundRemoved(store, picture)) {
    return recipeBehind(picture)?.source ?? hash
  }
  return pictureState(store).records.get(hash)?.source ?? original
}

/** Whether a removal takes the place of a mask that somebody made, which they are asked about. */
export const replacesMask = (store: EditorStore, picture: ShownPicture): boolean =>
  hasMask(picture) && !isBackgroundRemoved(store, picture)

/**
 * The bytes of `name` and the name they stay under. Painted pixels can leave memory with their undo
 * step, so theirs are stored as a picture of their own; no file keeps it when nothing shows it.
 */
export async function keptPicture(
  store: EditorStore,
  name: string
): Promise<{ name: string; bytes: Uint8Array } | null> {
  const { images } = store.graph
  const painted = isLazyImageName(name)
  // One that cannot be read may be another layer's; whether it is this one shows in the next line.
  if (painted)
    await prepareImages(images).catch((error: unknown) => {
      if (!(error instanceof UnreadableImageError)) throw error
    })
  const bytes = images.get(name)
  if (!bytes) return null
  return { name: painted ? store.storeImage(bytes) : name, bytes }
}
