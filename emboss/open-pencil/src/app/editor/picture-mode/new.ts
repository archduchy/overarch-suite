import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

import { openPicture } from './open'
import { pictureModeMessages, reportFailure } from './run'

/** Adds a see-through picture in the middle of the view and opens it for painting. */
export async function createEmptyPicture(
  target: EditorStore,
  { width, height }: { width: number; height: number }
): Promise<void> {
  const store = ownEditorStore(target)
  const { width: viewWidth, height: viewHeight } = store.getViewportSize()
  const center = store.screenToCanvas(viewWidth / 2, viewHeight / 2)
  try {
    const id = await store.pictures.addEmpty({ width, height, center })
    await openPicture(store, id)
  } catch (error) {
    reportFailure(error)
  }
}

/** Shows the selected layers as one picture; they stay, hidden, under it. */
export async function turnIntoPicture(target: EditorStore): Promise<void> {
  const store = ownEditorStore(target)
  const ids = [...store.state.selectedIds]
  if (ids.length === 0) {
    toast.info(pictureModeMessages().selectLayers)
    return
  }
  try {
    await store.pictures.turnInto(ids)
  } catch (error) {
    reportFailure(error)
  }
}
