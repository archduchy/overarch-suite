import { isAbortError } from '@open-pencil/std/errors'
import { messageStores } from '@open-pencil/vue/i18n'

import { downloadBlob } from '@/app/document/io/browser'
import { isFileWriteRefused, supportsFileSystemAccess } from '@/app/document/io/capability'
import { documentFileName, documentNameFromFigPath } from '@/app/document/io/names'
import { askSaveConflict, SaveConflictError } from '@/app/document/io/save/conflict'
import { startSaveProgress, type SaveProgress } from '@/app/document/io/save/feedback'
import { assertHandleFree, assertPathFree } from '@/app/document/io/save/held'
import { chooseBrowserFigSaveHandle, chooseTauriFigSavePath } from '@/app/document/io/save/targets'
import { refuseReplacingChanges } from '@/app/document/io/source/modified'
import type { NamedDocumentState } from '@/app/document/io/state'
import type { DocumentSourceAccess } from '@/app/document/io/types'
import { createDocumentWriter } from '@/app/document/io/write'
import type { StorageCoverDrawer } from '@/app/integrations/storage/types'
import { rememberPickedFile, rememberRecentFile } from '@/app/recent-files'
import { IS_TAURI } from '@/constants'

type SaveActionsOptions = Omit<DocumentSourceAccess, 'getSavedVersion' | 'setSourceModified'> & {
  state: NamedDocumentState
  /** The document's content revision, recorded as the saved version. */
  version: () => number
  /** The `.fig`, encoded and compressed, streaming as its target writes it. */
  buildFigStream: () => Promise<ReadableStream<Uint8Array>>
  startWatchingFile: () => void
  /** Draws the cover storage shows of the document as it is saved, with the provider's `draw`. */
  buildCover?: (draw: StorageCoverDrawer) => Uint8Array | null
  onWriteSuccess?: (version: number, modified?: number | null) => void | Promise<void>
  onDownloadSuccess?: (version: number) => void | Promise<void>
  /** After Save As writes the document to a new file, which it now saves to. */
  onSavedToNewFile?: () => void
}

export interface SaveOptions {
  /** Writes the file even if it changed or went away since the document read it. */
  replace?: boolean
  /** Nobody may be there to answer a question, as when an agent saves: a conflict rejects. */
  unattended?: boolean
}

export function createSaveActions({
  state,
  version: currentVersion,
  buildFigStream,
  getFilePath,
  setFilePath,
  getFileHandle,
  setFileHandle,
  getDownloadName,
  setDownloadName,
  getStorageBinding,
  setStorageBinding,
  getDocumentKeeper,
  setDocumentKeeper,
  hasWritableSource,
  setSourceIdentity,
  setSavedVersion,
  setLastWriteTime,
  getSourceModified,
  startWatchingFile,
  buildCover,
  onWriteSuccess,
  onDownloadSuccess,
  onSavedToNewFile
}: SaveActionsOptions) {
  const writeFile = createDocumentWriter({
    state,
    getFilePath,
    getFileHandle,
    getStorageBinding,
    getDocumentKeeper,
    getDownloadName,
    getSourceModified,
    setSavedVersion,
    setLastWriteTime,
    buildCover,
    onFileReplaced: startWatchingFile,
    onWriteSuccess
  })

  async function buildVersionedFigStream() {
    const version = currentVersion()
    return { stream: await buildFigStream(), version }
  }

  /** Runs a save the person waits for, showing its progress once it takes a while. */
  async function withProgress<T>(save: (progress: SaveProgress) => Promise<T>): Promise<T> {
    const progress = startSaveProgress()
    try {
      return await save(progress)
    } finally {
      progress.end()
    }
  }

  /** The name this document last downloaded as because its person chose to, which a save repeats. */
  let chosenDownload: string | null = null

  async function writeInPlace(replace: boolean): Promise<boolean> {
    const filePath = getFilePath()
    const fileHandle = getFileHandle()
    const storageBinding = getStorageBinding()
    // A served file is compared by the server as it writes.
    const file = { path: IS_TAURI ? filePath : null, handle: fileHandle }
    if (!replace && !storageBinding && !getDocumentKeeper()) {
      await refuseReplacingChanges(file, getSourceModified())
    }
    return withProgress(async (progress) => {
      const { stream, version } = await buildVersionedFigStream()
      const wrote = await writeFile(progress.track(stream), version, { replace })
      if (wrote && !storageBinding) setSourceIdentity({ handle: fileHandle, path: filePath })
      return wrote
    })
  }

  /** Saves in place, asking the person first when that would lose what another program did. */
  async function saveInPlace({ replace = false, unattended = false }: SaveOptions) {
    try {
      return await writeInPlace(replace)
    } catch (error) {
      if (unattended || !(error instanceof SaveConflictError)) throw error
      const choice = await askSaveConflict(error)
      if (choice === 'replace') return writeInPlace(true)
      return choice === 'save-as' ? saveFigFileAs() : false
    }
  }

  function saveFigFile(options: SaveOptions = {}) {
    const downloadName = getDownloadName()
    if (hasWritableSource()) return saveInPlace(options)
    // A download is no save to the file the document came from, so it needs a browser that can do
    // no better, or a person who chose it; any other document asks where to save.
    if (downloadName && (!supportsFileSystemAccess() || downloadName === chosenDownload)) {
      return withProgress(async (progress) => {
        const { stream, version } = await buildVersionedFigStream()
        await download(downloadName, progress.track(stream))
        await onDownloadSuccess?.(version)
        return true
      })
    }
    return saveFigFileAs()
  }

  async function saveFigFileAs() {
    if (IS_TAURI) {
      const path = await chooseTauriFigSavePath(state.documentKind)
      if (!path) return false
      assertPathFree(state, path)
      setStorageBinding(null)
      setDocumentKeeper(null)
      setFilePath(path)
      setFileHandle(null)
      state.documentName = documentNameFromFigPath(path)
      const wrote = await withProgress(async (progress) => {
        const { stream, version } = await buildVersionedFigStream()
        return writeFile(progress.track(stream), version)
      })
      if (wrote) {
        setSourceIdentity({ handle: null, path })
        // A file saved to disk is listed on Home like one opened from there.
        rememberRecentFile(path, state.documentKind)
        onSavedToNewFile?.()
      }
      startWatchingFile()
      return wrote
    }

    // A missing picker falls back to downloading. Cancelling a picker ends the save.
    let handle: FileSystemFileHandle | null
    try {
      handle = await chooseBrowserFigSaveHandle(state.documentKind, getDownloadName())
    } catch (error) {
      if (isAbortError(error)) return false
      throw error
    }
    if (handle) {
      await assertHandleFree(state, handle)
      setStorageBinding(null)
      setDocumentKeeper(null)
      setFileHandle(handle)
      setFilePath(null)
      state.documentName = documentNameFromFigPath(handle.name)
      try {
        const wrote = await withProgress(async (progress) => {
          const { stream, version } = await buildVersionedFigStream()
          return writeFile(progress.track(stream), version)
        })
        if (wrote) {
          setSourceIdentity({ handle, path: null })
          await rememberPickedFile(handle, state.documentKind)
          onSavedToNewFile?.()
        }
        startWatchingFile()
        return wrote
      } catch (error) {
        if (!isFileWriteRefused(error)) throw error
        // The browser gave out the file but will not write to it: download it under that name,
        // and forget the file, so the tab is not taken for it. The refused write may have read
        // part of the stream, so the download writes the document again.
        setFileHandle(null)
        setSourceIdentity({ handle: null, path: null })
        return downloadBuilt(handle.name)
      }
    }

    const filename = prompt(
      messageStores.files.get().saveAsPrompt,
      getDownloadName() ?? documentFileName('Untitled', state.documentKind)
    )
    if (!filename) return false
    return downloadBuilt(filename)
  }

  async function download(filename: string, stream: ReadableStream<Uint8Array>) {
    downloadBlob(await new Response(stream).blob(), filename, 'application/octet-stream')
  }

  /** A download builds its stream only once the person has chosen the name. */
  async function downloadBuilt(filename: string): Promise<boolean> {
    setStorageBinding(null)
    setDocumentKeeper(null)
    setDownloadName(filename)
    chosenDownload = filename
    // Named first, as the other targets are, so the archive's meta.json records the new name.
    state.documentName = documentNameFromFigPath(filename)
    return withProgress(async (progress) => {
      const { stream, version } = await buildVersionedFigStream()
      await download(filename, progress.track(stream))
      await onDownloadSuccess?.(version)
      return true
    })
  }

  return { saveFigFile, saveFigFileAs, writeFile }
}
