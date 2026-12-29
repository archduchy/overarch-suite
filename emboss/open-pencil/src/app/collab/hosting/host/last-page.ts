import type { EditorStore } from '@/app/editor/active-store'

/**
 * Gives a hosted document a new, empty page once it has none. The editor keeps its last page, but
 * two people can each delete one of the last two at the same moment, and without a page whatever
 * they drew next would hang from nothing. Only the host adds it, so guests get that one page
 * instead of each adding their own. Returns what ends it.
 */
export function keepOnePage(store: EditorStore): () => void {
  return store.onEditorEvent('node:deleted', () => {
    if (store.graph.getPages().length > 0) return
    // Once the edit is through: it may still bring a page, and what is written while a guest's
    // edit is being taken in counts as theirs and reaches nobody.
    const { graph } = store
    const { cause } = graph
    queueMicrotask(() => {
      if (store.graph === graph && graph.getPages().length === 0)
        graph.causedBy(cause, () => store.addPage())
    })
  })
}
