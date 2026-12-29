import { delay } from 'es-toolkit'

import type { EditorStore } from '@/app/editor/active-store'

/**
 * What the person is in the middle of that a change from outside would break into, or null. A
 * path being edited or drawn, a text being typed, and a drag under way record their step only
 * when they end.
 */
export function personIsBusy({ state, isInteractiveEditing, undo }: EditorStore): string | null {
  if (state.nodeEditState)
    return 'The document is in vector edit mode; finish editing in the app first'
  if (state.penState) return 'A path is being drawn with the pen; finish it in the app first'
  if (state.editingTextId)
    return 'The person is typing in a text layer; try again once they have left it'
  if (isInteractiveEditing() || undo.isBatching)
    return 'A layer is being changed in the app; try again once that is done'
  return null
}

const LOOK_AGAIN_MS = 50
const PATIENCE_MS = 5000

/** Waits a moment for the person to finish, as a drag ends soon; throws when they do not. */
export async function whenPersonIsDone(store: EditorStore, signal?: AbortSignal): Promise<void> {
  const until = performance.now() + PATIENCE_MS
  for (;;) {
    signal?.throwIfAborted()
    const busy = personIsBusy(store)
    if (!busy) return
    if (performance.now() >= until) throw new Error(busy)
    await delay(LOOK_AGAIN_MS)
  }
}
