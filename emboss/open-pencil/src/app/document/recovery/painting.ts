import type { Editor } from '@open-pencil/core'
import { picturesReady } from '@open-pencil/core/io'
import type { JournalOptions } from '@open-pencil/core/pixels'

import type { createDocumentChanges } from '@/app/document/io/changes'
import {
  createDocumentRecovery,
  type DocumentRecoveryOptions
} from '@/app/document/recovery/controller'
import { getRecoveryStore, isRecoveryStoreMemoryFallback } from '@/app/document/recovery/store'

type PaintedRecoveryOptions = Omit<
  DocumentRecoveryOptions,
  'version' | 'layoutVersion' | 'keepsCopy' | 'finished' | 'prepareCover'
> & {
  /** Where the journals of painted pictures are kept; tests use a folder. */
  journals?: JournalOptions['root']
}

/**
 * A document's recovery copies together with the journal of what is painted in it. The journal has
 * every stroke, but only helps beside a copy of the document, so one is there while a picture is
 * open, also when everything is saved.
 */
export function createPaintedRecovery(
  editor: Editor,
  changes: ReturnType<typeof createDocumentChanges>,
  { journals, ...options }: PaintedRecoveryOptions
) {
  const { pictures } = editor
  const recovery = createDocumentRecovery({
    ...options,
    version: changes.revision,
    layoutVersion: changes.layoutRevision,
    keepsCopy: () => pictures.session !== null,
    prepareCover: () => picturesReady(editor.graph.images),
    finished: (limit) => pictures.finished(limit)
  })

  pictures.keepJournal({
    id: () => recovery.getRecoveryId(),
    root: journals,
    opened: () => recovery.keepCopyForPainting(),
    closed: () => recovery.releaseCopy(),
    recoverable: async () => {
      const copies = await (options.store ?? getRecoveryStore()).list()
      // Copies that cannot be read now may be another time.
      return isRecoveryStoreMemoryFallback() ? null : copies.map(({ id }) => id)
    }
  })

  return {
    ...recovery,
    /** Marks `version` as saved; a stroke painted while it was written stays in the journal. */
    async protectSaved(version: number): Promise<void> {
      await recovery.markProtectedVersion(version)
      if (changes.revision() === version) await pictures.saved()
    },
    // A stroke still being drawn, or a fill still being worked out, is in no save yet.
    hasUnsavedChanges: () => changes.hasUnsavedChanges() || pictures.unfinished,
    /** Nothing done so far is wanted back. The document may stay open, and undo still works. */
    async discardRecovery(): Promise<void> {
      await pictures.discard()
      await recovery.discardRecovery()
    }
  }
}
