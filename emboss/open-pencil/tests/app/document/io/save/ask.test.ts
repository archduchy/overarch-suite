import { afterEach, describe, expect, test, vi } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { asDouble } from '@open-pencil/test-support/doubles'

import * as browserIO from '@/app/document/io/browser'
import * as capability from '@/app/document/io/capability'
import { answerSaveConflict, saveConflictPrompt } from '@/app/document/io/save/conflict'
import * as saveTargets from '@/app/document/io/save/targets'
import { createEditorStore, type EditorStore } from '@/app/editor/session'

let store: EditorStore

afterEach(() => {
  store.dispose()
  vi.restoreAllMocks()
})

function editedDocument(handle?: FileSystemFileHandle, modified?: number) {
  store = createEditorStore(new SceneGraph())
  store.setDocumentSource('design.fig', 'fig', handle, undefined, modified)
  store.markDocumentChanged()
}

describe('saving a document that has only a name to download as', () => {
  test('asks where to save, and a dismissed picker leaves it unsaved', async () => {
    vi.spyOn(capability, 'supportsFileSystemAccess').mockReturnValue(true)
    const download = vi.spyOn(browserIO, 'downloadBlob').mockReturnValue(undefined)
    const pick = vi
      .spyOn(saveTargets, 'chooseBrowserFigSaveHandle')
      .mockRejectedValue(new DOMException('Dismissed', 'AbortError'))
    editedDocument()

    expect(await store.saveFigFile()).toBe(false)
    expect(pick).toHaveBeenCalledWith('design', 'design.fig')
    expect(download).not.toHaveBeenCalled()
    expect(store.hasUnsavedChanges()).toBe(true)
  })

  test('downloads in a browser that cannot save files', async () => {
    vi.spyOn(capability, 'supportsFileSystemAccess').mockReturnValue(false)
    const download = vi.spyOn(browserIO, 'downloadBlob').mockReturnValue(undefined)
    editedDocument()

    expect(await store.saveFigFile()).toBe(true)
    expect(download.mock.calls[0]?.[1]).toBe('design.fig')
    expect(store.hasUnsavedChanges()).toBe(false)
  })
})

describe('saving a picked file another program changed', () => {
  test('asks before it is replaced', async () => {
    let opened = 0
    editedDocument(
      asDouble<FileSystemFileHandle>({
        kind: 'file',
        name: 'design.fig',
        getFile: async () => asDouble<File>({ lastModified: 2, size: 1 }),
        createWritable: async () => {
          opened++
          return asDouble<FileSystemWritableFileStream>(new WritableStream<Uint8Array>())
        }
      }),
      1
    )

    const cancelled = store.saveFigFile()
    await vi.waitFor(() =>
      expect(saveConflictPrompt.value).toEqual({ fileName: 'design.fig', reason: 'changed' })
    )
    answerSaveConflict('cancel')
    expect(await cancelled).toBe(false)
    expect(opened).toBe(0)
    expect(store.hasUnsavedChanges()).toBe(true)

    const replaced = store.saveFigFile()
    await vi.waitFor(() => expect(saveConflictPrompt.value).not.toBeNull())
    answerSaveConflict('replace')
    expect(await replaced).toBe(true)
    expect(opened).toBe(1)
  })
})
