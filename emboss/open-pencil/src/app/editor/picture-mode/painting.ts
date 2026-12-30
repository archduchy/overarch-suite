import { getActiveEditorStoreOrNull, type EditorStore } from '@/app/editor/active-store'

import { isDrawing, pictureMode, type PictureMode } from './state'

/** Picture mode of the document in front, or null while it has no picture open. */
export function openPictureMode(): PictureMode | null {
  const store = getActiveEditorStoreOrNull()
  const mode = store && pictureMode(store)
  return mode?.session ? mode : null
}

/** Whether this document has a picture open for painting. */
export const editsPicture = (store: EditorStore): boolean => pictureMode(store).session !== null

/** Whether the pointer is drawing on a picture right now, during which no key may do anything. */
export function isPainting(): boolean {
  const mode = openPictureMode()
  return mode !== null && isDrawing(mode)
}
