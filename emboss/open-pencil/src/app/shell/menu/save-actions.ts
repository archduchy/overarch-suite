import { askCleanCopy } from '@/app/document/clean-copy'
import { saveWithFeedback } from '@/app/document/io/save/feedback'
import { historyDocument, openVersionDialog, openVersionHistory } from '@/app/document/versions'
import { getActiveEditorStore, type EditorStore } from '@/app/editor/active-store'
import { whenDocumentOpened } from '@/app/editor/preparation/opened'
import { commitFocusedField } from '@/app/shell/commit-field'
import { openSaveTo } from '@/app/storage/save-to/session'
import { getTabForStore, showsDocument } from '@/app/tabs'

/**
 * Runs a save only while a document is in front: Home and a New tab have none. A field still
 * being typed in commits first, whether the save came from a menu or a key. A document still
 * opening is saved once it is in, since until then its tab holds a placeholder, and not at all
 * when the open fails or its tab closes meanwhile. An earlier version on show in the document's
 * place has no file to save; `of` hands its document to the actions that apply to that.
 */
function onDocument(
  run: (store: EditorStore) => void,
  of: (shown: EditorStore) => EditorStore = (shown) => shown
): () => void {
  return () => {
    if (!showsDocument()) return
    commitFocusedField()
    void saveOnceOpened(of(getActiveEditorStore()), run)
  }
}

async function saveOnceOpened(store: EditorStore, run: (store: EditorStore) => void) {
  if ((await whenDocumentOpened(store)) && getTabForStore(store)) run(store)
}

export function createSaveMenuActions() {
  return {
    save: onDocument((store) => {
      void saveWithFeedback(() => store.saveFigFile(), {
        key: store,
        isOpen: () => getTabForStore(store) !== undefined,
        hasUnsavedChanges: () => store.hasUnsavedChanges()
      })
    }),
    'save-as': onDocument((store) => {
      void saveWithFeedback(() => store.saveFigFileAs(), {
        key: store,
        isOpen: () => getTabForStore(store) !== undefined,
        hasUnsavedChanges: () => store.hasUnsavedChanges()
      })
    }),
    'save-to': onDocument((store) => void openSaveTo(store)),
    'save-clean-copy': onDocument(askCleanCopy),
    'save-version': onDocument((store) => openVersionDialog(store), historyDocument),
    'version-history': onDocument((store) => openVersionHistory(store), historyDocument)
  }
}
