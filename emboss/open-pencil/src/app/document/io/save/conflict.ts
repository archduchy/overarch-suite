import { basename } from 'pathe'
import { shallowRef } from 'vue'

import type { SaveConflictReason } from '@/app/document/io/save/schema'

const REASONS: Record<SaveConflictReason, string> = {
  changed: 'it changed on disk since this document read it',
  missing: 'it is no longer there',
  'read-only': 'it is read-only'
}

/** A save left its file alone, so nothing is overwritten that the person has not been asked about. */
export class SaveConflictError extends Error {
  constructor(
    readonly reason: SaveConflictReason,
    readonly path: string
  ) {
    super(`"${path}" was not saved: ${REASONS[reason]}.`)
    this.name = 'SaveConflictError'
  }
}

/** `replace` writes the file as the document has it, bringing back one that is gone. */
export type SaveConflictChoice = 'replace' | 'save-as' | 'cancel'

export const saveConflictPrompt = shallowRef<{
  fileName: string
  reason: SaveConflictReason
} | null>(null)
let resolvePrompt: ((choice: SaveConflictChoice) => void) | null = null

export function answerSaveConflict(choice: SaveConflictChoice): void {
  const resolve = resolvePrompt
  resolvePrompt = null
  saveConflictPrompt.value = null
  resolve?.(choice)
}

/** Asks what to do about `error`'s file. While one question is open, another save is cancelled. */
export function askSaveConflict(error: SaveConflictError): Promise<SaveConflictChoice> {
  if (saveConflictPrompt.value) return Promise.resolve('cancel')
  return new Promise((resolve) => {
    resolvePrompt = resolve
    saveConflictPrompt.value = { fileName: basename(error.path), reason: error.reason }
  })
}
