import { recordEdit } from '#core/editor/history/edit'
import { refitOnce } from '#core/editor/structure/group/bounds'
import type { EditorContext } from '#core/editor/types'
import { layOutOnce } from '#core/layout/once'

/**
 * Runs an edit of several layers, then once, after all of them, lays out what it touched and
 * refits the groups and booleans around it. `settle` runs that work, as to record it.
 */
export function settleOnce<T>(
  ctx: EditorContext,
  edit: () => T,
  settle?: (work: () => void) => void
): T {
  return refitOnce(ctx, (refit) =>
    layOutOnce(ctx.graph, edit, (layOut) => {
      const work = () => refit(layOut)
      if (settle) settle(work)
      else work()
    })
  )
}

/** Edits of several layers made together. */
export function createTogetherActions(ctx: EditorContext) {
  /**
   * Runs `edit`, which edits several layers one by one, as one undo step. The layers around them
   * are laid out once, when it is done, so `edit` must not read a place or size that an edit of
   * another layer before it moved.
   */
  function editTogether<T>(label: string, edit: () => T, coalesceKey?: string): T {
    return ctx.undo.runBatch(
      label,
      () => settleOnce(ctx, edit, (work) => recordEdit(ctx, { label, selection: 'keep' }, work)),
      coalesceKey
    )
  }

  /**
   * Runs `edit` as `editTogether` does, without recording it, as a field that is dragged shows its
   * value on every selected layer before it commits.
   */
  function updateTogether<T>(edit: () => T): T {
    return settleOnce(ctx, edit)
  }

  return { editTogether, updateTogether }
}
