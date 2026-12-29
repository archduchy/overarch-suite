import 'fake-indexeddb/auto'
import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import { getRecoveryStore } from '@/app/document/recovery'
import { duplicateVersion, saveVersion } from '@/app/document/versions/actions'
import { versionDocumentId } from '@/app/document/versions/identity'
import { findLostVersion } from '@/app/document/versions/lost'
import { captureDocument, keepDocumentVersion } from '@/app/document/versions/session'
import { getVersionStore } from '@/app/document/versions/store'
import type { EditorStore } from '@/app/editor/session'
import { readFigBytes } from '@/app/tabs'
import { restoreRecoverySnapshot } from '@/app/tabs/open/recovery'
import {
  createTab,
  getActiveStore,
  getTabForStore,
  getTabsSnapshot,
  removeTab
} from '@/app/tabs/state'

function closeAllTabs() {
  for (const tab of getTabsSnapshot()) if (tab.kind === 'document') removeTab(tab)
}

afterEach(async () => {
  closeAllTabs()
  await getRecoveryStore().clear()
  await getVersionStore().prune((versions) => versions.map(({ id }) => id))
})

function openNew(name: string): EditorStore {
  const { store } = createTab()
  store.createShape('RECTANGLE', 0, 0, 100, 100)
  store.state.documentName = name
  return store
}

/** Opens bytes as a file input does: with nothing that names the file they came from. */
async function openBytes(bytes: Uint8Array, name: string): Promise<EditorStore> {
  const { store } = createTab(undefined, await readFigBytes(bytes, name))
  store.state.documentName = name
  return store
}

const versionNames = async (store: EditorStore) =>
  (await getVersionStore().list(await versionDocumentId(store))).map(({ name }) => name)

const keep = (store: EditorStore, name: string) => saveVersion(store, { name, description: '' })

/** Leaves each document's recovery copy behind, as a reload does, and returns the copies' ids. */
async function reload(...stores: EditorStore[]): Promise<string[]> {
  for (const store of stores) {
    store.markDocumentChanged()
    await store.persistRecoveryNow()
  }
  const ids = stores.map((store) => store.getRecoveryId())
  closeAllTabs()
  return ids
}

/** Reopens a copy from Unsaved work, in the empty tab in front as Home's does. */
function reopen(id: string): Promise<EditorStore> {
  // Nothing here draws the page a switch waits to see.
  spyOn(createTab().store, 'switchPage').mockResolvedValue()
  return restoreRecoverySnapshot(id)
}

/** Makes the stored recovery copies what earlier releases wrote, which name no history. */
async function forgetStoredHistoryNames(): Promise<void> {
  const recovery = getRecoveryStore()
  for (const { id } of await recovery.list()) {
    const { versionsId: _versionsId, ...old } = expectDefined(await recovery.read(id))
    await recovery.write(old)
  }
}

describe('a document’s history after a reload', () => {
  for (const [title, order] of [
    ['the copy first', [1, 0]],
    ['the first document first', [0, 1]]
  ] as const) {
    test(`two open documents from one file keep their own, reopening ${title}`, async () => {
      const first = openNew('Untitled')
      await keepDocumentVersion(first, await captureDocument(first), 'edited')
      const second = await openBytes(await captureDocument(first), 'proto')
      await keep(second, 'Named')
      const ids = await reload(first, second)

      const reopened = new Map<number, EditorStore>()
      for (const index of order) {
        reopened.set(index, await reopen(ids[index]))
      }
      expect(await versionNames(expectDefined(reopened.get(0)))).toEqual([null])
      expect(await versionNames(expectDefined(reopened.get(1)))).toEqual(['Named'])
    })
  }

  test('histories kept before copies named theirs are found again', async () => {
    const first = openNew('Untitled')
    await keepDocumentVersion(first, await captureDocument(first), 'edited')
    const second = await openBytes(await captureDocument(first), 'proto')
    await keep(second, 'Named')
    const [firstId, secondId] = await reload(first, second)
    await forgetStoredHistoryNames()

    const proto = await reopen(secondId)
    expect(await versionNames(proto)).toEqual(['Named'])
    // Named from now on, however the documents are opened next.
    await reload(proto)
    expect(await versionNames(await reopen(firstId))).toEqual([null])
    expect(await versionNames(await reopen(secondId))).toEqual(['Named'])
  })

  test('a duplicate without versions does not show the original’s', async () => {
    const original = openNew('Untitled')
    const version = await keep(original, 'Draft')
    await duplicateVersion(original, version, 'Untitled (copy)')
    const [originalId, copyId] = await reload(original, getActiveStore())

    const copy = await reopen(copyId)
    expect(await versionNames(copy)).toEqual([])
    await keep(copy, 'Of the copy')
    expect(await versionNames(await reopen(originalId))).toEqual(['Draft'])
    expect(await versionNames(copy)).toEqual(['Of the copy'])
  })

  test('a restored document takes its history to the file it is saved to', async () => {
    const store = openNew('Untitled')
    await keep(store, 'Draft')
    const [id] = await reload(store)
    const restored = await reopen(id)
    restored.setDocumentSource('saved.fig', 'fig', undefined, '/designs/after-reload.fig')
    expect(await versionNames(restored)).toEqual(['Draft'])
  })
})

describe('a file opened with nothing to name it', () => {
  test('leaves the history of a document waiting in Unsaved work alone', async () => {
    const store = openNew('Untitled')
    await keep(store, 'Draft')
    const bytes = await captureDocument(store)
    const [id] = await reload(store)
    const fresh = await openBytes(bytes, 'proto')
    expect(await versionNames(fresh)).toEqual([])
    fresh.setDocumentSource('proto.fig', 'fig', undefined, '/designs/proto.fig')
    await versionDocumentId(fresh)
    expect(await versionNames(await reopen(id))).toEqual(['Draft'])
  })

  for (const [title, stripped] of [
    ['', false],
    [', kept before versions named their document', true]
  ] as const) {
    test(`finds the versions made of it beside the original${title}`, async () => {
      const first = openNew('Untitled')
      await keep(first, 'Of the first')
      const bytes = await captureDocument(first)
      const second = await openBytes(bytes, 'proto')
      const named = await keep(second, 'Named')
      if (stripped) {
        const { rootId: _rootId, ...old } = named
        const content = expectDefined(await getVersionStore().read(named.id))
        await getVersionStore().prune(() => [named.id])
        await getVersionStore().add(old, content)
      }
      // Never edited, so it leaves no recovery copy.
      closeAllTabs()
      const again = await openBytes(bytes, 'proto')
      expect(await versionNames(again)).toEqual(['Named'])
      expect(await versionNames(await openBytes(bytes, 'Untitled'))).toEqual(['Of the first'])
    })
  }

  test('another document of the same name is not mistaken for it', async () => {
    const first = openNew('proto')
    await openBytes(await captureDocument(first), 'proto').then((copy) => keep(copy, 'Copy'))
    const other = openNew('proto')
    const bytes = await captureDocument(other)
    closeAllTabs()
    const opened = await openBytes(bytes, 'proto')
    expect(getTabForStore(opened)).toBeDefined()
    expect(await versionNames(opened)).toEqual([])
  })

  test('a document that came from no file is not searched for in the history', async () => {
    const store = openNew('proto')
    const all = spyOn(getVersionStore(), 'all')
    try {
      expect(await findLostVersion(store, getVersionStore())).toBeNull()
      expect(all).not.toHaveBeenCalled()
      const opened = await openBytes(await captureDocument(store), 'proto')
      await findLostVersion(opened, getVersionStore())
      expect(all).toHaveBeenCalled()
    } finally {
      all.mockRestore()
    }
  })
})
