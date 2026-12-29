import 'fake-indexeddb/auto'
import { afterEach, describe, expect, test } from 'bun:test'

import { populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  canRestoreVersions,
  deleteVersion,
  duplicateVersion,
  editVersion,
  restoreVersion,
  saveVersion
} from '@/app/document/versions/actions'
import {
  closeVersionHistory,
  isVersionHistoryOpen,
  openVersionHistory,
  previewVersion,
  showCurrentVersion,
  shownEditorStore,
  versionHistoryOf,
  versionPreviewKey
} from '@/app/document/versions/history'
import { versionDocumentId } from '@/app/document/versions/identity'
import { useVersionList } from '@/app/document/versions/list'
import { recordDocumentVersions } from '@/app/document/versions/session'
import { getVersionStore, resetVersionStoreForTests } from '@/app/document/versions/store'
import { createIdbVersionStore } from '@/app/document/versions/store/idb'
import type { DocumentVersion } from '@/app/document/versions/types'
import type { EditorStore } from '@/app/editor/session'
import { readFigBytes } from '@/app/tabs'
import {
  createTab,
  getActiveStore,
  getTabForStore,
  getTabsSnapshot,
  removeTab
} from '@/app/tabs/state'

import { later } from '#tests/helpers/async'

afterEach(() => {
  resetVersionStoreForTests()
  for (const tab of getTabsSnapshot()) if (tab.kind === 'document') removeTab(tab)
})

/** The first page's layers; a document read from a file has them once its page is loaded. */
function names(store: EditorStore) {
  populateAllFigPages(store.graph)
  return store.graph.getChildren(store.graph.getPages()[0].id).map((node) => node.name)
}

function addLayer(store: EditorStore, name: string) {
  const id = store.createShape('RECTANGLE', 0, 0, 100, 100)
  store.renameNode(id, name)
  return id
}

function openDocument(path?: string): EditorStore {
  const { store } = createTab()
  if (path) store.setDocumentSource('design.fig', 'fig', undefined, path)
  return store
}

const closeTabOf = (store: EditorStore) => removeTab(expectDefined(getTabForStore(store)))

const listOf = async (store: EditorStore) => getVersionStore().list(await versionDocumentId(store))

describe('restoring a version', () => {
  test('brings the document back, marks it unsaved, and can be undone from the history', async () => {
    const store = openDocument('/designs/restore.fig')
    addLayer(store, 'First')
    const version = await saveVersion(store, { name: 'Start', description: 'One layer' })
    addLayer(store, 'Second')
    store.markDocumentSaved()
    openVersionHistory(store)

    await restoreVersion(store, version)
    expect(names(store)).toEqual(['First'])
    expect(store.hasUnsavedChanges()).toBe(true)
    expect(store.getDocumentFilePath()).toBe('/designs/restore.fig')
    expect(isVersionHistoryOpen(store)).toBe(false)
    expect(store.state.hostRestrictions.readOnly).toBe(false)

    const [before] = await listOf(store)
    expect(before.reason).toBe('restore')
    await restoreVersion(store, before)
    expect(names(store)).toEqual(['First', 'Second'])
    addLayer(store, 'Third')
    expect(names(store)).toEqual(['First', 'Second', 'Third'])
  })

  test('changes nothing when the document cannot be kept first', async () => {
    const store = openDocument('/designs/full.fig')
    addLayer(store, 'First')
    const version = await saveVersion(store, { name: 'Start', description: '' })
    addLayer(store, 'Second')
    const working = getVersionStore()
    resetVersionStoreForTests({
      ...working,
      add: () => Promise.reject(new DOMException('Storage full', 'QuotaExceededError')),
      prune: async () => []
    })
    const graph = store.graph
    openVersionHistory(store)
    await expect(restoreVersion(store, version)).rejects.toThrow()
    expect(store.graph).toBe(graph)
    expect(names(store)).toEqual(['First', 'Second'])
    closeVersionHistory(store)
    expect(store.undo.canUndo).toBe(true)
  })

  test('changes nothing when the version is broken or gone', async () => {
    const store = openDocument('/designs/broken.fig')
    addLayer(store, 'First')
    const version = await saveVersion(store, { name: 'Start', description: '' })
    const working = getVersionStore()
    const graph = store.graph
    resetVersionStoreForTests({ ...working, read: async () => new Uint8Array([1, 2, 3]) })
    await expect(restoreVersion(store, version)).rejects.toThrow()
    resetVersionStoreForTests(working)
    await deleteVersion(version)
    await expect(restoreVersion(store, version)).rejects.toThrow()
    expect(store.graph).toBe(graph)
    expect(await listOf(store)).toEqual([])
  })

  test('is refused in a document opened for viewing', async () => {
    const store = openDocument('/designs/viewer.fig')
    addLayer(store, 'First')
    const version = await saveVersion(store, { name: 'Start', description: '' })
    store.setReadOnly(true)
    openVersionHistory(store)
    expect(canRestoreVersions(store)).toBe(false)
    await expect(restoreVersion(store, version)).rejects.toThrow()
    closeVersionHistory(store)
    expect(store.state.hostRestrictions.readOnly).toBe(true)
  })
})

describe('previewing a version', () => {
  test('shows it read-only beside the untouched document', async () => {
    const store = openDocument('/designs/preview.fig')
    addLayer(store, 'First')
    const version = await saveVersion(store, { name: 'Start', description: '' })
    addLayer(store, 'Second')
    openVersionHistory(store)
    await previewVersion(store, version)
    const preview = shownEditorStore(store)
    expect(preview).not.toBe(store)
    expect(versionPreviewKey(store)).not.toBe('')
    expect(names(preview)).toEqual(['First'])
    expect(preview.state.hostRestrictions.readOnly).toBe(true)
    expect(names(store)).toEqual(['First', 'Second'])
    showCurrentVersion(preview)
    expect(shownEditorStore(store)).toBe(store)
    closeVersionHistory(store)
    expect(names(store)).toEqual(['First', 'Second'])
  })

  test('a version that does not open leaves the document showing', async () => {
    const store = openDocument('/designs/unreadable.fig')
    const version = await saveVersion(store, { name: 'Start', description: '' })
    await deleteVersion(version)
    openVersionHistory(store)
    await previewVersion(store, version)
    expect(versionHistoryOf(store)?.failed).toBe(true)
    expect(shownEditorStore(store)).toBe(store)
    closeVersionHistory(store)
  })

  /** A document with one layer per version, its history open. */
  async function withVersions(path: string, ...layers: string[]) {
    const store = openDocument(path)
    const versions: DocumentVersion[] = []
    for (const name of layers) {
      addLayer(store, name)
      versions.push(await saveVersion(store, { name, description: '' }))
    }
    addLayer(store, 'Unsaved')
    openVersionHistory(store)
    return { store, versions, current: [...layers, 'Unsaved'] }
  }

  test('choosing the version on show again keeps its editor, which can still go back', async () => {
    const { store, versions, current } = await withVersions('/designs/again.fig', 'First')
    await previewVersion(store, versions[0])
    const preview = shownEditorStore(store)
    const key = versionPreviewKey(store)
    await previewVersion(preview, versions[0])
    expect(shownEditorStore(store)).toBe(preview)
    expect(versionPreviewKey(store)).toBe(key)
    expect(versionHistoryOf(preview)?.opening).toBeNull()
    closeVersionHistory(preview)
    expect(shownEditorStore(store)).toBe(store)
    expect(store.state.hostRestrictions.readOnly).toBe(false)
    expect(names(store)).toEqual(current)
  })

  test('every editor on show gets a key of its own, a version opened twice too', async () => {
    const { store, versions } = await withVersions('/designs/keys.fig', 'First')
    await previewVersion(store, versions[0])
    const first = versionPreviewKey(store)
    showCurrentVersion(store)
    expect(versionPreviewKey(store)).toBe('')
    await previewVersion(store, versions[0])
    expect(versionPreviewKey(store)).not.toBe(first)
    closeVersionHistory(store)
  })

  test('clicks while versions open show the last one chosen, once', async () => {
    const { store, versions } = await withVersions('/designs/quick.fig', 'First', 'Second')
    const [first, second] = versions
    const working = getVersionStore()
    let reads = 0
    resetVersionStoreForTests({
      ...working,
      read: (id) => {
        reads++
        return working.read(id)
      }
    })
    await Promise.all([previewVersion(store, first), previewVersion(store, first)])
    expect(reads).toBe(1)
    const preview = shownEditorStore(store)
    // The version on show, chosen while another opens, stays.
    await Promise.all([previewVersion(preview, second), previewVersion(preview, first)])
    expect(shownEditorStore(store)).toBe(preview)
    await Promise.all([previewVersion(preview, first), previewVersion(preview, second)])
    expect(versionHistoryOf(store)?.preview?.version.id).toBe(second.id)
    expect(versionHistoryOf(store)?.opening).toBeNull()
    closeVersionHistory(store)
  })

  test('closing while a version opens goes back to the document for good', async () => {
    const { store, versions, current } = await withVersions('/designs/closing.fig', 'First')
    const opening = previewVersion(store, versions[0])
    closeVersionHistory(store)
    await opening
    expect(isVersionHistoryOpen(store)).toBe(false)
    expect(shownEditorStore(store)).toBe(store)
    expect(store.state.hostRestrictions.readOnly).toBe(false)
    expect(names(store)).toEqual(current)
  })

  test('a version that fails beside one on show leaves that one, and the way back', async () => {
    const { store, versions, current } = await withVersions('/designs/fails.fig', 'First', 'Second')
    await previewVersion(store, versions[0])
    const preview = shownEditorStore(store)
    await deleteVersion(versions[1])
    await previewVersion(preview, versions[1])
    expect(versionHistoryOf(preview)).toMatchObject({ failed: true, opening: null })
    expect(shownEditorStore(store)).toBe(preview)
    closeVersionHistory(preview)
    expect(names(store)).toEqual(current)
    expect(store.state.hostRestrictions.readOnly).toBe(false)
  })

  test('opening the history again brings back hidden panels', async () => {
    const { store, versions } = await withVersions('/designs/hidden.fig', 'First')
    await previewVersion(store, versions[0])
    const preview = shownEditorStore(store)
    preview.state.showUI = false
    openVersionHistory(preview)
    expect(preview.state.showUI).toBe(true)
    expect(shownEditorStore(store)).toBe(preview)
    closeVersionHistory(store)
    store.state.showUI = false
    openVersionHistory(store)
    expect(store.state.showUI).toBe(true)
    closeVersionHistory(store)
  })
})

describe('which document versions belong to', () => {
  test('a file reopened after a restart finds its versions', async () => {
    const first = openDocument('/designs/reopened.fig')
    addLayer(first, 'First')
    await saveVersion(first, { name: 'Start', description: '' })
    closeTabOf(first)
    resetVersionStoreForTests(createIdbVersionStore())
    const again = openDocument('/designs/reopened.fig')
    expect((await listOf(again)).map(({ name }) => name)).toEqual(['Start'])
    expect(await listOf(openDocument('/designs/another.fig'))).toEqual([])
  })

  test('an unsaved document takes its versions to the file it is saved to', async () => {
    const store = openDocument()
    addLayer(store, 'First')
    await saveVersion(store, { name: 'Draft', description: '' })
    store.setDocumentSource('saved.fig', 'fig', undefined, '/designs/first-save.fig')
    expect((await listOf(store)).map(({ name }) => name)).toEqual(['Draft'])
    // Save As to another file starts anew, and the first file keeps its history.
    store.setDocumentSource('other.fig', 'fig', undefined, '/designs/save-as.fig')
    expect(await listOf(store)).toEqual([])
    expect(await getVersionStore().list('file:/designs/first-save.fig')).toHaveLength(1)
  })

  test('a document read again from its own bytes, with no file, finds its versions', async () => {
    const store = openDocument()
    addLayer(store, 'First')
    const version = await saveVersion(store, { name: 'Draft', description: '' })
    const bytes = await getVersionStore().read(version.id)
    closeTabOf(store)
    const again = createTab(undefined, await readFigBytes(expectDefined(bytes), 'Draft')).store
    expect((await listOf(again)).map(({ name }) => name)).toEqual(['Draft'])
  })

  test('a duplicate is a new unsaved document with a history of its own', async () => {
    const store = openDocument()
    addLayer(store, 'First')
    const version = await saveVersion(store, { name: 'Draft', description: '' })
    await duplicateVersion(store, version, 'Untitled (copy)')
    const copy = getActiveStore()
    expect(copy).not.toBe(store)
    expect(names(copy)).toEqual(['First'])
    expect(copy.state.documentName).toBe('Untitled (copy)')
    expect(copy.hasUnsavedChanges()).toBe(true)
    expect(await listOf(copy)).toEqual([])
    copy.setDocumentSource('copy.fig', 'fig', undefined, '/designs/copy.fig')
    expect(await listOf(copy)).toEqual([])
    expect(await listOf(store)).toHaveLength(1)
  })
})

describe('the list', () => {
  test('two tabs on one document see each other’s versions, names, and deletions', async () => {
    const [left, right] = ['l', 'r'].map(() => openDocument('/designs/shared.fig'))
    openVersionHistory(right)
    const list = useVersionList(right)
    const shown = async (count: number) => {
      for (let turn = 0; turn < 100 && list.versions.value.length !== count; turn++) {
        await later(5)
      }
      return list.versions.value
    }
    const version = await saveVersion(left, { name: 'From the left', description: '' })
    await saveVersion(right, { name: 'From the right', description: '' })
    expect(await shown(2)).toHaveLength(2)
    await editVersion(version, { name: 'Renamed', description: 'Now described' })
    await deleteVersion((await listOf(left))[0])
    expect((await shown(1)).map(({ name }) => name)).toEqual(['Renamed'])
    closeVersionHistory(right)
  })
})

describe('recording a document', () => {
  test('keeps the opened file and the edited document, and a broken store stops no edit', async () => {
    const source = openDocument()
    addLayer(source, 'First')
    const opened = await saveVersion(source, { name: 'Source', description: '' })
    const bytes = await getVersionStore().read(opened.id)
    const { store } = createTab(undefined, await readFigBytes(expectDefined(bytes), 'Opened'))
    store.setDocumentSource('opened.fig', 'fig', undefined, '/designs/opened.fig')
    expect(names(store)).toEqual(['First'])
    const recorder = recordDocumentVersions(store, { interval: 30, quiet: 5, overdue: 50 })
    addLayer(store, 'Second')
    await recorder.settled()
    const [first] = await listOf(store)
    expect(first.reason).toBe('opened')
    expect(await getVersionStore().read(first.id)).toEqual(bytes)
    for (let turn = 0; turn < 100 && (await listOf(store)).length < 2; turn++) {
      await later(10)
    }
    const [edited] = await listOf(store)
    expect(edited.reason).toBe('edited')

    const working = getVersionStore()
    resetVersionStoreForTests({ ...working, add: () => Promise.reject(new Error('Broken')) })
    addLayer(store, 'Third')
    await later(100)
    await recorder.settled()
    expect(names(store)).toEqual(['First', 'Second', 'Third'])
    expect(store.undo.canUndo).toBe(true)
    recorder.dispose()
  })
})
