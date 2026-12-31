import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'bun:test'

import { asDouble } from '@open-pencil/test-support/doubles'

import { makeFigmaFromStore } from '@/app/automation/bridge/figma-factory'
import { createAutomationCommandHandlers } from '@/app/automation/bridge/handlers'
import { confirmDocumentClose } from '@/app/document/close/controller'
import * as browserIO from '@/app/document/io/browser'
import { answerSaveConflict, saveConflictPrompt } from '@/app/document/io/save/conflict'
import * as saveTargets from '@/app/document/io/save/targets'
import { serveFilesFrom } from '@/app/document/io/served'
import { getRecoveryStore } from '@/app/document/recovery'
import { toast } from '@/app/shell/ui'
import { closeTab, createTab, getActiveStore, getTabById, getTabsSnapshot } from '@/app/tabs'

import { settle as settleTurns } from '#tests/helpers/async'
import {
  settle,
  useAutomationHandlerGlobals,
  type AutomationResponse
} from '#tests/helpers/automation/handlers'
import { serveMemoryFiles } from '#tests/helpers/document/served-files'
import { testPath } from '#tests/helpers/paths'
import { clearToasts } from '#tests/helpers/toasts'

const PATH = 'D:/designs/slots.fig'

useAutomationHandlerGlobals()

/** A document an agent opened, created, or saved by its path is the person's to edit and save. */
describe('a document at a path the MCP server reaches', () => {
  let slots: Uint8Array<ArrayBuffer>
  let files: ReturnType<typeof serveMemoryFiles>
  let request: (command: string, args?: Record<string, unknown>) => Promise<AutomationResponse>

  beforeEach(async () => {
    slots = new Uint8Array(await Bun.file(testPath('fixtures', 'slots.fig')).arrayBuffer())
    files = serveMemoryFiles({ [PATH]: slots }, { 'D:/DESIGN~1/slots.fig': PATH })
    createTab()
    const { handleRequest } = createAutomationCommandHandlers(makeFigmaFromStore, files.connection)
    request = (command, args = {}) =>
      settle(handleRequest(getActiveStore(), command, args) as Promise<AutomationResponse>)
  })

  afterEach(async () => {
    if (saveConflictPrompt.value) answerSaveConflict('cancel')
    for (const { id } of getTabsSnapshot()) await closeTab(id, 'discard')
    files[Symbol.dispose]()
    clearToasts()
  })

  function storeOf(response: AutomationResponse) {
    const store = getTabById(response.target?.documentId ?? '')?.store
    if (!store) throw new Error('The document is not open')
    return store
  }

  async function openEdited() {
    const store = storeOf(await request('open_document', { path: PATH }))
    expect(store.hasUnsavedChanges()).toBe(false)
    store.createShape('RECTANGLE', 0, 0, 10, 10)
    expect(store.hasUnsavedChanges()).toBe(true)
    return store
  }

  async function answered(choice: 'replace' | 'save-as' | 'cancel') {
    await vi.waitFor(() => expect(saveConflictPrompt.value).not.toBeNull())
    const asked = saveConflictPrompt.value
    answerSaveConflict(choice)
    return asked
  }

  const saved = () => files.disk.get(PATH)?.bytes

  test('Save writes the opened file, not a download', async () => {
    const download = vi.spyOn(browserIO, 'downloadBlob').mockReturnValue(undefined)
    const store = await openEdited()
    expect(await store.saveFigFile()).toBe(true)

    expect(download).not.toHaveBeenCalled()
    expect(files.saves).toEqual([{ path: PATH, expected: '1001' }])
    expect(saved()).not.toEqual(slots)
    expect(store.hasUnsavedChanges()).toBe(false)

    // The next save compares with the time the first one left.
    store.createShape('RECTANGLE', 20, 0, 10, 10)
    expect(await store.saveFigFile()).toBe(true)
    expect(files.saves[1]).toEqual({ path: PATH, expected: '1002' })
  })

  test('no other document can be saved to its file, however the path is written', async () => {
    const store = storeOf(await request('open_document', { path: PATH }))
    const other = storeOf(await request('create_document', { name: 'Other' }))
    const document_id = getTabsSnapshot().find((tab) => tab.store === other)?.id
    const open = getTabsSnapshot().map((tab) => tab.id)
    const spellings = [
      PATH,
      'd:\\Designs\\SLOTS.fig',
      'D:/designs/x/../slots.fig',
      'D:/DESIGN~1/slots.fig'
    ]
    for (const path of spellings) {
      await expect(request('save_document', { path, document_id })).rejects.toThrow(
        'is open as "slots"'
      )
      await expect(request('create_document', { path })).rejects.toThrow('is open as "slots"')
    }
    expect(files.saves).toEqual([])
    expect(other.state.documentName).toBe('Other')
    expect(getTabsSnapshot().map((tab) => tab.id)).toEqual(open)

    // Its own document still saves there, in place.
    const own = getTabsSnapshot().find((tab) => tab.store === store)?.id
    await request('save_document', { path: 'd:\\designs\\Slots.fig', document_id: own })
    expect(files.saves).toEqual([{ path: PATH, expected: '1001' }])

    // Of two saves to one new file at once, one wins.
    const both = [store, other].map((each) => each.saveFigFileToPath('D:/designs/new.fig'))
    const outcomes = await settle(Promise.allSettled(both))
    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])

    await closeTab(own ?? '', 'discard')
    if (outcomes[0].status === 'fulfilled') {
      expect(await other.saveFigFileToPath('D:/designs/new.fig')).toBe(true)
    }
  })

  test('a tool call replaces another file only when it says so, and names what it saved', async () => {
    const theirs = 'D:/designs/theirs.fig'
    files.disk.set(theirs, { bytes: slots, modified: 5 })
    const store = storeOf(await request('create_document', { name: 'Mine' }))
    const document_id = getTabsSnapshot().find((tab) => tab.store === store)?.id
    const open = getTabsSnapshot().length

    for (const command of ['save_document', 'create_document', 'close_document']) {
      const args = { path: theirs, overwrite: false, document_id, unsaved: 'save' }
      if (command === 'close_document') store.createShape('RECTANGLE', 0, 0, 10, 10)
      await expect(request(command, args)).rejects.toThrow('is already there')
    }
    expect(files.saves).toEqual([])
    expect(getTabsSnapshot()).toHaveLength(open)

    const made = await request('save_document', { path: theirs, overwrite: true, document_id })
    expect(made.result).toMatchObject({ saved: true, path: theirs })
    // Its own file needs no leave.
    await request('save_document', { path: theirs, overwrite: false, document_id })
    expect(files.saves).toHaveLength(2)
  })

  test('Save as refuses a file another document has', async () => {
    const getFile = async () => asDouble<File>({ lastModified: 1, size: 1 })
    const entry = { kind: 'file', name: 'held.fig', getFile }
    const handle = asDouble<FileSystemFileHandle>({ ...entry, isSameEntry: async () => true })
    const { store: holder } = createTab()
    holder.setDocumentSource('held.fig', 'fig', handle)
    const { store } = createTab()
    vi.spyOn(saveTargets, 'chooseBrowserFigSaveHandle').mockResolvedValue(
      asDouble<FileSystemFileHandle>(entry)
    )
    await expect(store.saveFigFileAs()).rejects.toThrow('"held.fig" is open as')
    expect(store.getDocumentFileHandle()).toBeNull()
  })

  test('a recovery copy names the file until it is saved', async () => {
    const store = await openEdited()
    await store.persistRecoveryNow()
    const copy = () =>
      getRecoveryStore()
        .list()
        .then((copies) => copies.find(({ id }) => id === store.getRecoveryId()))
    expect((await copy())?.source).toMatchObject({ path: PATH, modified: 1001 })
    await store.saveFigFile()
    expect(await copy()).toBeUndefined()
  })

  test('a file another program changed is replaced only once the person says so', async () => {
    const store = await openEdited()
    const theirs = new Uint8Array([1, 2, 3])
    files.change(PATH, theirs)

    const cancelled = store.saveFigFile()
    expect(await answered('cancel')).toEqual({ fileName: 'slots.fig', reason: 'changed' })
    expect(await cancelled).toBe(false)
    expect(saved()).toBe(theirs)
    expect(store.hasUnsavedChanges()).toBe(true)

    const replaced = store.saveFigFile()
    await answered('replace')
    expect(await replaced).toBe(true)
    expect(saved()).not.toBe(theirs)
    expect(store.hasUnsavedChanges()).toBe(false)
  })

  test('a deleted or read-only file asks too, and Save as goes to the file picked', async () => {
    const store = await openEdited()
    files.readOnly.add(PATH)
    const written: Uint8Array[] = []
    const picked = asDouble<FileSystemFileHandle>({
      kind: 'file',
      name: 'copy.fig',
      getFile: async () => asDouble<File>({ lastModified: 1 }),
      createWritable: async () =>
        new WritableStream<Uint8Array>({ write: (chunk) => void written.push(chunk) })
    })
    const pick = vi.spyOn(saveTargets, 'chooseBrowserFigSaveHandle').mockResolvedValue(picked)

    const refused = store.saveFigFile()
    expect((await answered('cancel'))?.reason).toBe('read-only')
    expect(await refused).toBe(false)

    files.readOnly.clear()
    files.disk.delete(PATH)
    const savedAs = store.saveFigFile()
    expect((await answered('save-as'))?.reason).toBe('missing')
    expect(await savedAs).toBe(true)
    expect(pick).toHaveBeenCalledWith('design', 'slots.fig')
    expect(written.length).toBeGreaterThan(0)
    expect(files.disk.has(PATH)).toBe(false)
    expect(store.hasUnsavedChanges()).toBe(false)
  })

  test('Save in the closing prompt keeps the document open when the file is left alone', async () => {
    const store = await openEdited()
    files.change(PATH, new Uint8Array([1]))
    const closing = confirmDocumentClose(store, async () => 'save')
    await answered('cancel')
    expect(await closing).toBe('cancel')
  })

  test('the offer to reload a changed file goes once it is replaced, reloaded or left', async () => {
    const store = await openEdited()
    const offers = () => toast.toasts.value.filter(({ message }) => /changed on disk/.test(message))
    async function changedOnDisk(bytes: Uint8Array<ArrayBuffer>) {
      files.change(PATH, bytes)
      store.reloadFromDisk()
      await vi.waitFor(() => expect(offers()).toHaveLength(1))
    }

    await changedOnDisk(slots)
    const declined = store.saveFigFile()
    await answered('cancel')
    expect(await declined).toBe(false)
    expect(offers()).toHaveLength(1)

    const replaced = store.saveFigFile()
    await answered('replace')
    expect(await replaced).toBe(true)
    expect(offers()).toHaveLength(0)

    store.createShape('RECTANGLE', 20, 0, 10, 10)
    await changedOnDisk(slots)
    // As after undoing the edits: a document without any is read again unasked.
    store.markDocumentSaved()
    store.reloadFromDisk()
    await vi.waitFor(() => expect(offers()).toHaveLength(0))

    store.createShape('RECTANGLE', 40, 0, 10, 10)
    await changedOnDisk(slots)
    expect(await store.saveFigFileToPath('D:/designs/elsewhere.fig')).toBe(true)
    expect(offers()).toHaveLength(0)
  })

  test('closing a document takes back its offer to reload, not that of another of its name', async () => {
    const store = await openEdited()
    const { store: twin } = createTab()
    twin.state.documentName = store.state.documentName
    twin.createShape('RECTANGLE', 0, 0, 10, 10)
    for (const document of [store, twin]) document.reloadFromDisk()
    await vi.waitFor(() => expect(toast.toasts.value).toHaveLength(2))
    const id = getTabsSnapshot().find((tab) => tab.store === store)?.id
    await closeTab(id ?? '', 'discard')
    expect(toast.toasts.value).toHaveLength(1)
  })

  test('save_document without a path saves the opened file', async () => {
    const store = await openEdited()
    await request('save_document')
    expect(files.saves).toEqual([{ path: PATH, expected: '1001' }])
    expect(store.hasUnsavedChanges()).toBe(false)
  })

  test('save_document asks nobody about a changed file: it says what to pass', async () => {
    const store = await openEdited()
    files.change(PATH, new Uint8Array([1]))
    for (const args of [{}, { path: PATH }]) {
      await expect(request('save_document', args)).rejects.toThrow(
        /changed on disk.*Pass another path to save there/
      )
    }
    expect(saveConflictPrompt.value).toBeNull()
    expect(saved()).toEqual(new Uint8Array([1]))
    expect(store.hasUnsavedChanges()).toBe(true)
  })

  test('a document an agent creates or saves at a path saves there from then on', async () => {
    const created = storeOf(await request('create_document', { path: 'D:/designs/new.fig' }))
    const { store } = createTab()
    store.createShape('RECTANGLE', 0, 0, 10, 10)
    await request('save_document', { path: 'D:/designs/copy.fig' })

    for (const [document, path] of [
      [created, 'D:/designs/new.fig'],
      [store, 'D:/designs/copy.fig']
    ] as const) {
      expect(document.hasUnsavedChanges()).toBe(false)
      const before = files.disk.get(path)
      document.createShape('RECTANGLE', 50, 0, 10, 10)
      expect(document.hasUnsavedChanges()).toBe(true)
      expect(await document.saveFigFile()).toBe(true)
      expect(files.disk.get(path)?.modified).toBeGreaterThan(before?.modified ?? Infinity)
      expect(document.hasUnsavedChanges()).toBe(false)
    }
  })

  test('opening the same file again shows the tab that has it', async () => {
    const store = await openEdited()
    expect(storeOf(await request('open_document', { path: PATH }))).toBe(store)
  })

  test('a server that does not answer fails the save and keeps the changes unsaved', async () => {
    const store = await openEdited()
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(store.saveFigFile()).rejects.toThrow('the MCP server does not answer')
    await settleTurns()
    expect(store.hasUnsavedChanges()).toBe(true)
  })

  test('once MCP stops, a save says it is not connected, and works again when it is back', async () => {
    const store = await openEdited()
    files.disconnect()
    const asked = files.requests.length
    await expect(store.saveFigFile()).rejects.toThrow('the MCP server is not connected')
    expect(files.requests).toHaveLength(asked)
    expect(store.hasUnsavedChanges()).toBe(true)

    const disconnect = serveFilesFrom(files.connection)
    try {
      expect(await store.saveFigFile()).toBe(true)
    } finally {
      disconnect()
    }
  })

  test('a document closed while it waits for the server asks for nothing', async () => {
    files.disconnect()
    const { store, id } = createTab()
    store.setDocumentSource('slots.fig', 'fig', undefined, PATH)
    await closeTab(id, 'discard')
    const disconnect = serveFilesFrom(files.connection)
    try {
      await settleTurns()
      expect(files.requests).toHaveLength(0)
    } finally {
      disconnect()
    }
  })

  test('a file a virus scanner holds fails the save with its reason and keeps it unsaved', async () => {
    const store = await openEdited()
    files.held.add(PATH)
    await expect(store.saveFigFile()).rejects.toThrow(/Could not write .*slots\.fig: EPERM/)
    expect(saveConflictPrompt.value).toBeNull()
    expect(saved()).toEqual(slots)
    expect(store.hasUnsavedChanges()).toBe(true)

    files.held.clear()
    expect(await store.saveFigFile()).toBe(true)
  })
})
