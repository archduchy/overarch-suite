import { resolveEditorProfile } from '@open-pencil/core'

import type { EditorStore } from '@/app/editor/active-store'

/** Renames the selection in its layer row, or several layers in a dialog, where they can change. */
export function requestRenameSelection(store: EditorStore): void {
  if (resolveEditorProfile(store.state).layerEdits !== 'all') return
  const selectedIds = [...store.state.selectedIds]
  if (selectedIds.length === 0) return
  if (selectedIds.length === 1) {
    store.state.renameNodeId = selectedIds[0]
    return
  }
  store.state.renameSelectionOpen = true
}
