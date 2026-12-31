import { watch } from 'vue'

import { exportFigFile, openedFigArchive } from '@open-pencil/core/io/formats/fig'

import { mayKeepCopies } from '@/app/collab/hosting/boards'
import { recoveryEnabled } from '@/app/document/recovery/preferences'
import type { EditorStore } from '@/app/editor/session'
import { createStoreMap } from '@/app/editor/store-map'
import { documentStores } from '@/app/tabs'

import { forgetVersionDocument, versionDocumentId } from './identity'
import { keepVersion, VersionStorageFullError } from './keep'
import { createVersionRecorder, type VersionRecorder, type VersionTiming } from './recorder'
import { AUTOMATIC_VERSION_MAX_BYTES } from './retention'
import { getVersionStore } from './store'
import type { DocumentVersion, VersionReason } from './types'

export type AutomaticVersionProblem = 'full' | 'failed'

/** The documents whose last automatic version could not be kept, for their open history. */
const problems = createStoreMap<AutomaticVersionProblem>()

export function automaticVersionProblem(store: EditorStore): AutomaticVersionProblem | null {
  return problems.get(store) ?? null
}

/** The document as a save would write it now. */
export function captureDocument(store: EditorStore): Promise<Uint8Array> {
  return exportFigFile(store.graph, {
    pageId: store.state.currentPageId,
    documentName: store.state.documentName
  })
}

/** Keeps `bytes` as a version of the document `store` holds: a named one, or an automatic one. */
export async function keepDocumentVersion(
  store: EditorStore,
  bytes: Uint8Array,
  reason: VersionReason,
  info: Pick<DocumentVersion, 'name' | 'description'> = { name: null, description: '' }
): Promise<DocumentVersion> {
  const documentId = await versionDocumentId(store)
  const { documentName } = store.state
  const { rootId } = store.graph
  return keepVersion({ ...info, documentId, rootId, documentName, reason }, bytes)
}

/** The documents an earlier version is being put into, which stay the documents they were. */
const restoring = new WeakSet<EditorStore>()

/** Runs `replace`, which puts another version of the document into its tab. */
export async function whileRestoring<T>(store: EditorStore, replace: () => Promise<T>): Promise<T> {
  restoring.add(store)
  try {
    return await replace()
  } finally {
    restoring.delete(store)
  }
}

/** Makes the automatic versions of the document in a tab until the tab closes. */
export function recordDocumentVersions(
  store: EditorStore,
  timing?: VersionTiming
): VersionRecorder {
  const recorder = createVersionRecorder({
    editedAt: store.editedHereAt,
    // Whoever keeps no recovery copies on this computer keeps no automatic versions either, and
    // a board whose host lets nobody keep a copy leaves none behind, nor does the tour.
    isEnabled: () => recoveryEnabled.value && mayKeepCopies(store) && !store.state.practice,
    onReplaced: (replaced) =>
      store.onEditorEvent('graph:replaced', () => {
        if (!restoring.has(store)) forgetVersionDocument(store)
        replaced()
      }),
    capture: () => captureDocument(store),
    captureOpened: () => openedFigArchive(store.graph),
    latestAt: async () => {
      const [latest] = await getVersionStore().list(await versionDocumentId(store))
      return latest ? Date.parse(latest.createdAt) : null
    },
    keep: async (bytes, reason) => {
      if (bytes.byteLength > AUTOMATIC_VERSION_MAX_BYTES) return
      await keepDocumentVersion(store, bytes, reason)
    },
    onResult: (error) => {
      if (error === null) problems.delete(store)
      else problems.set(store, error instanceof VersionStorageFullError ? 'full' : 'failed')
    },
    timing
  })
  // A document just saved to its first file takes its versions there, even if it closes next.
  const stopSaves = watch(
    () => [store.getDocumentFilePath(), store.getStorageBinding(), store.hasUnsavedChanges()],
    () => {
      if (store.hasUnsavedChanges()) return
      versionDocumentId(store).catch((error: unknown) => {
        console.warn('[Versions] Could not move the version history to the saved file:', error)
      })
    }
  )
  return {
    settled: recorder.settled,
    dispose() {
      recorder.dispose()
      stopSaves()
      problems.delete(store)
    }
  }
}

/** Makes automatic versions of every document open in a tab; returns a function that stops. */
export function startVersionRecording(): () => void {
  const recorders = new Map<EditorStore, VersionRecorder>()
  const stop = watch(
    documentStores,
    (open) => {
      for (const [store, recorder] of recorders) {
        if (open.includes(store)) continue
        recorder.dispose()
        recorders.delete(store)
      }
      for (const store of open) {
        if (!recorders.has(store)) recorders.set(store, recordDocumentVersions(store))
      }
    },
    { immediate: true, flush: 'sync' }
  )
  return () => {
    stop()
    for (const recorder of recorders.values()) recorder.dispose()
    recorders.clear()
  }
}
