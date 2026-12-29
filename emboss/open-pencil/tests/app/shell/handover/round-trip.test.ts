import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { sleep } from '@open-pencil/std/timing'

import { resetRestartNewsForTests, takeRestartNews } from '@/app/automation/bridge/restart'
import {
  openSessionDocuments,
  rememberSessionDocument,
  withSessionDocument
} from '@/app/automation/bridge/target'
import { resetRecoveryStoreForTests } from '@/app/document/recovery'
import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { setRecoveryRuntimeOverride } from '@/app/document/recovery/preferences'
import { recoverySessionId } from '@/app/document/recovery/session'
import {
  setSessionRegistryForTests,
  startedSessionIds
} from '@/app/document/recovery/session/storage'
import { arrive, openAgain, openCopiesOf } from '@/app/shell/handover'
import { leave, listOpenDocuments } from '@/app/shell/handover/leave'
import { openNow, reportOpenDocuments } from '@/app/shell/handover/report'
import {
  closeTab,
  createDocumentTab,
  createHomeTab,
  documentStores,
  getActiveTabId,
  getTabsSnapshot,
  keepTabIdsOfCopies,
  restoreRecoverySnapshot,
  switchTab
} from '@/app/tabs'

import { settle, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'

useAutomationHandlerGlobals()

const openTabs = () => getTabsSnapshot().filter((tab) => tab.kind === 'document')

async function closeAll() {
  for (const { id } of openTabs()) await closeTab(id, 'discard')
}

describe('moving the open documents to another page', () => {
  let copies = createMemoryRecoveryStore()
  beforeEach(async () => {
    copies = createMemoryRecoveryStore()
    resetRecoveryStoreForTests(copies)
    createHomeTab()
    await closeAll()
  })

  afterEach(async () => {
    setRecoveryRuntimeOverride(null)
    await closeAll()
    resetRecoveryStoreForTests()
    resetRestartNewsForTests()
    setSessionRegistryForTests(undefined)
  })

  test('brings a never saved document with its changes, IDs, and sessions', async () => {
    createDocumentTab('design')
    const { id, store } = createDocumentTab('design')
    store.renameDocument('Draft')
    const page = store.state.currentPageId
    const layer = store.createShape('RECTANGLE', 10, 20, 30, 40)
    store.select([layer])
    rememberSessionDocument('agent', { documentId: id, documentName: 'Draft' })

    const list = await listOpenDocuments(false)
    expect(list.active).toBe(id)
    expect(list.documents.map(({ origin }) => origin.from)).toEqual(['nothing', 'copy'])
    expect(openSessionDocuments().map(([session]) => session)).toContain('agent')

    // Its page goes without asking or discarding anything, unlike a tab that closes.
    const ids = openTabs().map((tab) => tab.id)
    const copies = documentStores().map((entry) => entry.getRecoveryId())
    expect(copies).toContain(store.getRecoveryId())
    const kept = structuredClone(list)
    for (const tab of openTabs()) tab.id = `gone-${tab.id}`
    await settle(openAgain(kept))

    const moved = openTabs().filter((tab) => ids.includes(tab.id))
    expect(moved.map((tab) => tab.id)).toEqual(ids)
    expect(getActiveTabId()).toBe(id)
    const again = moved[1].store
    expect(again === store).toBe(false)
    expect(again.state.documentName).toBe('Draft')
    expect(again.state.currentPageId).toBe(page)
    expect([...again.state.selectedIds]).toEqual([layer])
    expect(again.graph.getNode(layer)).toMatchObject({ x: 10, y: 20, width: 30, height: 40 })
    expect(again.hasUnsavedChanges()).toBe(true)
    expect(withSessionDocument('agent', {})).toEqual({ document_id: id })
    // One new to this page works on the document in front, unless its client may have had another.
    expect(withSessionDocument('new', {})).toEqual({})
    expect(() => withSessionDocument('new', {}, true)).toThrow('is not known')
  })

  test('after an unexpected end restores unsaved work and tells each agent once', async () => {
    const { store } = createDocumentTab('design')
    store.renameDocument('Draft')
    const layer = store.createShape('RECTANGLE', 10, 20, 30, 40)
    await store.keepRecoveryCopy()
    // A copy of the page that ended, beside the ones of this one, which left no word of its tabs.
    await settle(openCopiesOf({ session: recoverySessionId }))

    const tab = openTabs().at(-1)
    const again = tab?.store
    expect(again === store).toBe(false)
    expect(again?.state.documentName).toBe('Draft')
    expect(again?.graph.getNode(layer)).toMatchObject({ x: 10, y: 20 })

    expect(() => withSessionDocument('late', {})).toThrow('is not known')
    expect(withSessionDocument('late', { document_id: 'a' })).toEqual({ document_id: 'a' })
    expect(takeRestartNews({ session: 'late' })).toContain(
      `changes, of which the last seconds may be missing: "Draft" (${tab?.id}).`
    )
    expect(takeRestartNews({ session: 'late' })).toBeUndefined()
  })

  /** A page that ends without handing anything over: a changed document, and an unchanged file. */
  async function crashedPage() {
    const draft = createDocumentTab('design')
    draft.store.renameDocument('Draft')
    draft.store.createShape('RECTANGLE', 10, 20, 30, 40)
    await draft.store.keepRecoveryCopy()
    const saved = createDocumentTab('design')
    saved.store.renameDocument('Saved')
    saved.store.setDocumentSource('saved.fig', 'fig', undefined, 'C:\\work\\saved.fig')
    rememberSessionDocument('on draft', { documentId: draft.id, documentName: 'Draft' })
    rememberSessionDocument('on saved', { documentId: saved.id, documentName: 'Saved' })
    const open = structuredClone(openNow())
    const [draftId, savedId] = [draft.id, saved.id]
    for (const tab of openTabs()) tab.id = `gone-${tab.id}`
    return { draftId, savedId, open }
  }

  test('after a crash documents keep their ids, and every session goes on in its own', async () => {
    const { draftId, savedId, open } = await crashedPage()
    expect(open.documents.map(({ id, path }) => [id, path])).toEqual([
      [draftId, null],
      [savedId, 'C:\\work\\saved.fig']
    ])
    const said: string[] = []
    await settle(
      arrive(async (action) => {
        said.push(action)
        return action === 'arrive' ? { session: recoverySessionId, open } : {}
      })
    )
    expect(said).toEqual(['arrive', 'settled'])
    const back = openTabs().filter(({ id }) => !id.startsWith('gone-'))
    expect(back.map(({ id, store }) => [id, store.state.documentName])).toEqual([
      [draftId, 'Draft']
    ])
    expect(withSessionDocument('on draft', {})).toEqual({ document_id: draftId })
    expect(() => withSessionDocument('on saved', {})).toThrow('"Saved", is closed')
    const news = takeRestartNews({ session: 'after', resumes: 'on saved' }) ?? ''
    expect(news).toContain(`"Draft" (${draftId})`)
    expect(news).toContain('open_document: "Saved" ("C:\\\\work\\\\saved.fig").')
  })

  test('after a crash documents come back in their order, with the same one in front', async () => {
    const ids: string[] = []
    for (const name of ['First', 'Second', 'Third']) {
      const { id, store } = createDocumentTab('design')
      store.renameDocument(name)
      store.createShape('RECTANGLE', 10, 20, 30, 40)
      ids.push(id)
    }
    // Copies are listed newest first, whatever the order of the tabs.
    for (const id of [ids[1], ids[0], ids[2]]) {
      await openTabs()
        .find((tab) => tab.id === id)
        ?.store.keepRecoveryCopy()
      await sleep(2)
    }
    switchTab(ids[1])
    const open = structuredClone(openNow())
    expect(open.active).toBe(ids[1])
    for (const tab of openTabs()) tab.id = `gone-${tab.id}`
    await settle(
      arrive(async (action) => (action === 'arrive' ? { session: recoverySessionId, open } : {}))
    )
    const back = openTabs().filter(({ id }) => !id.startsWith('gone-'))
    expect(back.map(({ id }) => id)).toEqual(ids)
    expect(getActiveTabId()).toBe(ids[1])
  })

  test('an id in use is never given twice, and the agent hears the new one', async () => {
    const { draftId, open } = await crashedPage()
    const other = createDocumentTab('design')
    other.id = draftId
    await settle(
      arrive(async (action) => (action === 'arrive' ? { session: recoverySessionId, open } : {}))
    )
    expect(openTabs().filter(({ id }) => id === draftId)).toEqual([other])
    expect(takeRestartNews({ session: 'any' })).toMatch(
      new RegExp(`"Draft" \\(${draftId}, now tab-[0-9a-f]+-\\d+\\)`)
    )
  })

  test('work left on Home is told, and comes back under its id when the person opens it', async () => {
    const { draftId, open } = await crashedPage()
    const [{ id: copy }] = await copies.list()
    await settle(openCopiesOf({ session: recoverySessionId, open, home: true }))
    expect(openTabs().some(({ id }) => id === draftId)).toBe(false)
    expect(takeRestartNews({ session: 'any' })).toContain('the person can open on Home: "Draft".')
    keepTabIdsOfCopies([[copy, draftId]])
    await settle(restoreRecoverySnapshot(copy))
    expect(openTabs().filter(({ id }) => id === draftId)).toHaveLength(1)
  })

  test('unsaved work of a window the person closed is told once, saved work not at all', async () => {
    const { draftId, open } = await crashedPage()
    const closed = { session: recoverySessionId, window: true, closed: true, home: true, open }
    await settle(arrive(async (action) => (action === 'arrive' ? closed : {})))
    expect(openTabs().some(({ id }) => id === draftId)).toBe(false)
    const news = takeRestartNews({ session: 'any' })
    expect(news).toStartWith('The person closed or reloaded the Emboss window')
    expect(news).toContain('the person can open on Home: "Draft".')
    expect(takeRestartNews({ session: 'any' })).toBeUndefined()

    resetRestartNewsForTests()
    for (const { id } of await copies.list()) await copies.remove(id)
    await settle(arrive(async (action) => (action === 'arrive' ? closed : {})))
    expect(takeRestartNews({ session: 'any' })).toBeUndefined()
  })

  test('work that a page opened, which ended before it said so, is found by its copy', async () => {
    const { draftId, open } = await crashedPage()
    const before = { session: 'the page before both', open }
    await settle(arrive(async (action) => (action === 'arrive' ? before : {})))
    expect(openTabs().filter(({ id }) => id === draftId)).toHaveLength(1)
  })

  test('the server hears of each change to what is open and where agents work', async () => {
    const said: unknown[] = []
    const stop = reportOpenDocuments(async (action, body) => {
      said.push([action, structuredClone(body)])
      return {}
    })
    const last = () => said.at(-1)
    const { id, store } = createDocumentTab('design')
    await sleep(5)
    store.renameDocument('Named')
    rememberSessionDocument('reported', { documentId: id, documentName: 'Named' })
    await sleep(5)
    expect(last()).toEqual(['open', { session: recoverySessionId, open: openNow() }])
    expect(JSON.stringify(last())).toContain('"Named"')
    expect(JSON.stringify(last())).toContain('"reported"')
    const count = said.length
    rememberSessionDocument('reported', { documentId: id, documentName: 'Named' })
    await sleep(5)
    expect(said).toHaveLength(count)
    stop()
  })

  /** A document with recovery off, as the page before this one handed it over. */
  async function movedWithoutRecovery() {
    setRecoveryRuntimeOverride(false)
    const { id, store } = createDocumentTab('design')
    store.createShape('RECTANGLE', 10, 20, 30, 40)
    const list = structuredClone(await listOpenDocuments(false))
    for (const tab of openTabs()) tab.id = `gone-${tab.id}`
    expect(await copies.list()).toHaveLength(1)
    return { id, list }
  }

  test('with recovery off the copies go only once the server knows they are open', async () => {
    const { id, list } = await movedWithoutRecovery()
    const said: [string, number][] = []
    await settle(
      arrive(async (action) => {
        said.push([action, (await copies.list()).length])
        return action === 'arrive' ? { list } : {}
      })
    )
    expect(said).toEqual([
      ['arrive', 1],
      ['settled', 1]
    ])
    expect(openTabs().some((tab) => tab.id === id)).toBe(true)
    expect(await copies.list()).toEqual([])
  })

  test('with recovery off the copies stay when the server did not hear of it', async () => {
    const { list } = await movedWithoutRecovery()
    const arrival = arrive(async (action) => {
      if (action === 'arrive') return { list }
      throw new Error('gone')
    })
    expect(await settle(arrival.catch(String))).toBe('Error: gone')
    expect(await copies.list()).toHaveLength(1)
  })

  test('a page whose documents were not taken stays in use', async () => {
    const kept = new Map<string, string>()
    setSessionRegistryForTests({
      get length() {
        return kept.size
      },
      key: (index) => [...kept.keys()][index] ?? null,
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key)
    })
    createDocumentTab('design').store.createShape('RECTANGLE', 10, 20, 30, 40)
    const refused = leave(false, async () => {
      throw new Error('too late')
    })
    await expect(refused).rejects.toThrow('too late')
    expect(startedSessionIds()).toContain(recoverySessionId)
  })

  test('with recovery off nothing is handed over when a document cannot be kept', async () => {
    setRecoveryRuntimeOverride(false)
    createDocumentTab('design').store.createShape('RECTANGLE', 10, 20, 30, 40)
    copies.write = async () => {
      throw new Error('disk full')
    }
    const said: string[] = []
    const going = leave(false, async (action) => said.push(action))
    expect(await going.then(() => 'left', String)).toBe('Error: disk full')
    expect(said).toEqual([])
  })

  test('after a pause leaves untouched documents and the oldest behind', async () => {
    createDocumentTab('design')
    const ids = Array.from({ length: 10 }, (_, index) => {
      const { id, store } = createDocumentTab('design')
      store.renameDocument(`Draft ${index}`)
      return id
    })
    const { documents } = await listOpenDocuments(true)
    expect(documents.map(({ id }) => id)).toEqual(ids.slice(2))
  })
})
