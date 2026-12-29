import { tryOnScopeDispose, useTimeoutFn } from '@vueuse/core'
import { getCurrentInstance, onDeactivated } from 'vue'

import type { UndoManager } from '@open-pencil/scene-graph/undo'

import { isTypedEditOpen, onTypedEditEnd } from './typed-edit'

const BATCH_IDLE_MS = 300

/**
 * Records the changes a control makes in quick succession as one undo step, ended by `flush` or a
 * short pause. A value typed in a field is always one step of its own, ended with its field, and
 * leaves none when the field puts it back.
 */
export function useUndoBatch<C>(undo: UndoManager<C>, beginInteractiveEdit?: () => () => void) {
  let batchKey: string | null = null
  let typed = false
  let endInteraction: (() => void) | undefined

  function endActiveBatch(end: () => void) {
    if (batchKey !== null) {
      try {
        end()
      } finally {
        batchKey = null
        typed = false
        endInteraction?.()
        endInteraction = undefined
      }
    }
  }

  function commitActiveBatch() {
    endActiveBatch(() => undo.commitBatch())
  }

  const { start: scheduleFlush, stop: cancelFlush } = useTimeoutFn(
    commitActiveBatch,
    BATCH_IDLE_MS,
    { immediate: false }
  )

  function flush() {
    cancelFlush()
    commitActiveBatch()
  }

  function ensure(key: string, label: string) {
    if (batchKey === null && undo.isBatching) return
    if (batchKey !== key || typed !== isTypedEditOpen()) {
      flush()
      undo.beginBatch(label)
      endInteraction = beginInteractiveEdit?.()
      batchKey = key
      typed = isTypedEditOpen()
    }
    if (!typed) scheduleFlush()
  }

  onTypedEditEnd((cancelled) => {
    if (typed) endActiveBatch(() => (cancelled ? undo.rollbackBatch() : undo.commitBatch()))
  })

  // Undo and redo commit the coalesced edit first, so they never step past it.
  const stopSettling = undo.onBeforeHistory(flush)
  tryOnScopeDispose(() => {
    flush()
    stopSettling()
  })
  // These are applied property-list edits, not owned previews. Preserve the
  // normal unmount behavior; preview owners cancel unfinished interactions.
  if (getCurrentInstance()) onDeactivated(flush)

  return { ensure, flush }
}
