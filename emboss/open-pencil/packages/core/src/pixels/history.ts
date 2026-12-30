import type { EditorUndoManager } from '#core/editor/history/step'

/**
 * Takes the selections made in a picture out of the history once its session ends: undoing one
 * would do nothing anybody sees. While undo itself ended the session, right after it.
 */
export function dropSelectionSteps(undo: EditorUndoManager, nodeId: string): void {
  if (undo.isReplaying) {
    queueMicrotask(() => dropSelectionSteps(undo, nodeId))
    return
  }
  const isOurs = (change: { kind: string; nodeId?: string }) =>
    change.kind === 'picture-selection' && change.nodeId === nodeId
  const { undo: applied, redo } = undo.stacks
  if (![...applied, ...redo].some((step) => step.changes.some(isOurs))) return
  undo.rewriteSteps((step) => {
    const changes = step.changes.filter((change) => !isOurs(change))
    if (changes.length === step.changes.length) return step
    return changes.length > 0 ? { ...step, changes } : null
  })
}
