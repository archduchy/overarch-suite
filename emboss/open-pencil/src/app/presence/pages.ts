import { createDeferred } from '@open-pencil/std/async'

import { getActiveEditorStoreOrNull, type EditorStore } from '@/app/editor/active-store'

/**
 * Switches a document to `pageId` and resolves once it is there, not once it is drawn: a document
 * behind another tab or in a minimized window draws nothing until the person looks at it. Behind
 * another tab the switch also reports no preparation, which only a drawn page ends.
 */
export async function switchPageUndrawn(store: EditorStore, pageId: string): Promise<void> {
  const active = getActiveEditorStoreOrNull()
  if (active && active !== store) {
    const prepared = await store.preparePage(pageId)
    if (prepared) store.commitPageSwitch(prepared)
    return
  }
  const inPlace = createDeferred<undefined>()
  const drawn = store.switchPage(pageId, { beforePresentation: () => inPlace.resolve(undefined) })
  await Promise.race([drawn, inPlace.promise])
}
