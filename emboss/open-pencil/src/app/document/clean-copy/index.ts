import { shallowRef } from 'vue'

import { cleanCopyReport } from '@open-pencil/core/io/formats/fig'
import { messageStores } from '@open-pencil/vue/i18n'

import { saveWithFeedback, startSaveProgress } from '@/app/document/io/save/feedback'
import { savedWithoutMessage } from '@/app/document/io/save/left-out'
import type { EditorStore } from '@/app/editor/session'
import { toast } from '@/app/shell/ui'

import { wholePicturesMessage } from './whole'
import { writeCleanCopy, type CleanCopyResult } from './write'

/** The question before a clean copy is made: what it goes without. */
export interface CleanCopyQuestion {
  readonly store: EditorStore
  readonly goes: ReturnType<typeof cleanCopyReport>
}

export const cleanCopyQuestion = shallowRef<CleanCopyQuestion | null>(null)

/** Shows what a clean copy of the document goes without and what it keeps, and offers to save it. */
export function askCleanCopy(store: EditorStore): void {
  cleanCopyQuestion.value = { store, goes: cleanCopyReport(store.graph) }
}

function tell({ name, left, withoutRoom }: CleanCopyResult): void {
  const messages = messageStores.files.get()
  toast.info(messages.cleanCopySaved({ name }))
  // The person hands the file on in the belief that nothing hidden is left, so this waits for them.
  if (left.unchecked > 0) {
    toast.warning(messages.cleanCopyUnchecked(left.unchecked), undefined, { sticky: true })
  }
  if (left.whole.length > 0) {
    toast.warning(wholePicturesMessage(left.whole), undefined, { sticky: true, separate: true })
  }
  if (withoutRoom.length > 0) {
    toast.warning(savedWithoutMessage(withoutRoom), undefined, { sticky: true, separate: true })
  }
}

/** Asks where the copy goes and writes it there. The question must be closed or closing. */
export function saveCleanCopy(store: EditorStore): Promise<boolean> {
  return saveWithFeedback(async () => {
    const progress = startSaveProgress()
    try {
      const result = await writeCleanCopy(store)
      if (result) tell(result)
      return result !== null
    } finally {
      progress.end()
    }
  })
}
