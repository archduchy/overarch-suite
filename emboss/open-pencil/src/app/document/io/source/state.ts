import { shallowRef } from 'vue'

import { isDiskPath } from '@/app/document/io/served'
import type { DocumentKeeper, DocumentSourceIdentity } from '@/app/document/io/types'
import type { StorageDocumentBinding } from '@/app/integrations/storage/types'

export function createDocumentSourceState() {
  // Reactive, so the File menu follows a document saved to a file mid-session.
  const fileHandle = shallowRef<FileSystemFileHandle | null>(null)
  const filePath = shallowRef<string | null>(null)
  let downloadName: string | null = null
  let sourceIdentity: DocumentSourceIdentity = { handle: null, path: null }
  // Reactive too, so the status beside the name follows a document saved to storage.
  const storageBinding = shallowRef<StorageDocumentBinding | null>(null)
  const keeper = shallowRef<DocumentKeeper | null>(null)
  let savedVersion = 0
  let lastWriteTime = 0
  // When the file was changed as the document last read or wrote it; see `RecoverySource`.
  // Reactive too, so a tab's preview follows the time a save or reload reads.
  const sourceModified = shallowRef<number | null>(null)

  return {
    getFileHandle: () => fileHandle.value,
    setFileHandle: (handle: FileSystemFileHandle | null) => {
      fileHandle.value = handle
    },
    getFilePath: () => filePath.value,
    setFilePath: (path: string | null) => {
      filePath.value = path
    },
    getDownloadName: () => downloadName,
    setDownloadName: (name: string | null) => {
      downloadName = name
    },
    getSourceIdentity: () => sourceIdentity,
    setSourceIdentity: (identity: DocumentSourceIdentity) => {
      sourceIdentity = identity
    },
    getStorageBinding: () => storageBinding.value,
    setStorageBinding: (binding: StorageDocumentBinding | null) => {
      storageBinding.value = binding
    },
    getDocumentKeeper: () => keeper.value,
    setDocumentKeeper: (next: DocumentKeeper | null) => {
      keeper.value = next
    },
    /**
     * Whether saving writes in place: to storage, a file the browser granted, a file on this
     * computer by its path, or the page that keeps the document. A document from the web keeps
     * the URL it was opened from as its path, which nothing can write to.
     */
    hasWritableSource: () =>
      !!storageBinding.value || !!keeper.value || !!fileHandle.value || isDiskPath(filePath.value),
    getSavedVersion: () => savedVersion,
    setSavedVersion: (version: number) => {
      savedVersion = version
    },
    getSourceModified: () => sourceModified.value,
    setSourceModified: (time: number | null) => {
      sourceModified.value = time
    },
    getLastWriteTime: () => lastWriteTime,
    setLastWriteTime: (time: number) => {
      lastWriteTime = time
    }
  }
}
