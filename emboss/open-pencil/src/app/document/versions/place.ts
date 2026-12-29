import type { EditorStore } from '@/app/editor/session'

/** Where a document is being looked at: the page, by its place in the page list, and the view. */
export type DocumentPlace = { page: number; panX: number; panY: number; zoom: number }

export function placeOf(store: EditorStore): DocumentPlace {
  const { currentPageId, panX, panY, zoom } = store.state
  const page = store.graph.getPages().findIndex(({ id }) => id === currentPageId)
  return { page, panX, panY, zoom }
}

/**
 * Shows another version of a document at `place`, once its canvas is up. Reading a version leaves
 * fonts and layout to the page shown, so even the page it opened on is prepared; a version without
 * that page shows its first one as it is.
 */
export async function showSamePlace(
  store: EditorStore,
  { page, panX, panY, zoom }: DocumentPlace
): Promise<void> {
  const pages = store.graph.getPages()
  const same = page < 0 ? undefined : pages.at(page)
  const shown = same ?? pages.at(0)
  if (!shown) return
  await store.canvasReady
  await store.switchPage(shown.id)
  // Another page switch meanwhile keeps its own view.
  if (shown !== same || store.state.currentPageId !== same.id) return
  Object.assign(store.state, { panX, panY, zoom })
  store.requestRepaint()
}
