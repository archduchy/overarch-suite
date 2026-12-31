import { exportFigFile, type CleanCopyReport } from '@open-pencil/core/io/formats/fig'
import type { FigLeftOutValue } from '@open-pencil/fig'
import { isAbortError } from '@open-pencil/std/errors'
import { messageStores } from '@open-pencil/vue/i18n'

import { writeTauriExportFile } from '@/app/document/export/files'
import { downloadBlob } from '@/app/document/io/browser'
import { isFileWriteRefused } from '@/app/document/io/capability'
import { documentFileName, documentNameFromFigPath } from '@/app/document/io/names'
import { assertHandleFree, assertPathFree } from '@/app/document/io/save/held'
import { chooseBrowserFigSaveHandle, chooseTauriFigSavePath } from '@/app/document/io/save/targets'
import type { EditorStore } from '@/app/editor/session'
import { isTauri } from '@/app/tauri/env'

/** The file a clean copy goes to. */
interface CleanCopyTarget {
  name: string
  write: (data: Uint8Array) => Promise<void>
}

export interface CleanCopyResult {
  /** The file's name, as the person chose it. */
  name: string
  left: CleanCopyReport
  /** Values no file can hold, as any save tells them. */
  withoutRoom: readonly FigLeftOutValue[]
}

/** Belongs to no open document, so the document being copied counts as another one as well. */
const NEW_FILE = { documentName: '' }

/** Asks for a new file; null when the person cancels. No open document's file is one. */
async function chooseTarget({ state }: EditorStore): Promise<CleanCopyTarget | null> {
  const kind = state.documentKind
  const suggested = documentFileName(
    messageStores.files.get().cleanCopyName({ name: state.documentName }),
    kind
  )
  if (isTauri()) {
    const path = await chooseTauriFigSavePath(kind, suggested)
    if (!path) return null
    assertPathFree(NEW_FILE, path)
    return {
      name: documentFileName(documentNameFromFigPath(path), kind),
      write: (data) => writeTauriExportFile(path, data)
    }
  }
  const download = (name: string) => (data: Uint8Array) =>
    downloadBlob(data, name, 'application/octet-stream')
  let handle: FileSystemFileHandle | null
  try {
    handle = await chooseBrowserFigSaveHandle(kind, suggested)
  } catch (error) {
    if (isAbortError(error)) return null
    throw error
  }
  if (!handle) return { name: suggested, write: async (data) => download(suggested)(data) }
  await assertHandleFree(NEW_FILE, handle)
  const { name } = handle
  return {
    name,
    async write(data) {
      try {
        const file = await handle.createWritable()
        await file.write(data.slice())
        await file.close()
      } catch (error) {
        if (!isFileWriteRefused(error)) throw error
        download(name)(data)
      }
    }
  }
}

/**
 * Writes the document to a new file with only the pictures that show. The open document keeps its
 * own file, its steps and whether it is saved. Gives null when the person chose no file.
 */
export async function writeCleanCopy(store: EditorStore): Promise<CleanCopyResult | null> {
  const target = await chooseTarget(store)
  if (!target) return null
  const { renderer } = store
  const report: { left: CleanCopyReport | null; withoutRoom: readonly FigLeftOutValue[] } = {
    left: null,
    withoutRoom: []
  }
  const data = await exportFigFile(store.graph, {
    ck: renderer?.ck,
    renderer: renderer ?? undefined,
    pageId: store.state.currentPageId,
    documentName: documentNameFromFigPath(target.name),
    onCleaned: (left) => {
      report.left = left
    },
    onLeftOut: (values) => {
      report.withoutRoom = values
    }
  })
  const { left, withoutRoom } = report
  if (!left) throw new Error('The copy was written without being cleaned')
  await target.write(data)
  return { name: target.name, left, withoutRoom }
}
