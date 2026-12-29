import { resolveEditorProfile, type EditorState } from '@open-pencil/core'

import { isPointerHeld } from './drag'
import { askWindow } from './link'
import { ownWindowState } from './state'

/** Whether Escape has something to end or let go of in the document, before the window's turn. */
export function escapeHasUse(state: EditorState): boolean {
  return (
    state.selectedIds.size > 0 ||
    state.playingFrames.size > 0 ||
    state.activeTool !== 'SELECT' ||
    [
      state.enteredContainerId,
      state.nodeEditState,
      state.penState,
      state.pencilState,
      state.editingTextId,
      state.rotationPreview,
      state.presentation,
      state.prototype,
      resolveEditorProfile(state).leaveTo
    ].some(Boolean)
  )
}

/**
 * Leaves the window's full screen for an Escape nothing else has a use for; false when the key is
 * not the window's. A part of the page on the whole screen, such as a presented deck, leaves by
 * itself, and one pressed during a drag cancels that.
 */
export function leaveFullScreenOnEscape(state: EditorState): boolean {
  if (!ownWindowState().full || document.fullscreenElement) return false
  if (isPointerHeld() || escapeHasUse(state)) return false
  askWindow({ ask: 'full' })
  return true
}
