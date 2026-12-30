import { afterEach, expect, spyOn, test } from 'bun:test'

import { encodePNG, TileGrid } from '@open-pencil/pixels'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { asDouble } from '@open-pencil/test-support/doubles'

import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { resetRecoveryStoreForTests } from '@/app/document/recovery/store'
import { createEditorStore, type EditorStore } from '@/app/editor/session'

import { settle } from '#tests/helpers/async'

/** What a document's painted pictures keep in memory. */
interface PaintedStates {
  states: Map<string, { grid: unknown; png: unknown }>
}

let store: EditorStore
afterEach(() => {
  store.dispose()
  resetRecoveryStoreForTests()
})

/** A saved document with autosave on, and one picture in it. */
async function savedDocument() {
  const recovery = createMemoryRecoveryStore()
  resetRecoveryStoreForTests(recovery)
  store = createEditorStore(new SceneGraph())
  const imageHash = store.storeImage(new Uint8Array(encodePNG(new TileGrid(64, 64))))
  const { id } = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
    width: 64,
    height: 64,
    fills: [
      {
        type: 'IMAGE',
        imageHash,
        imageScaleMode: 'FILL',
        opacity: 1,
        visible: true,
        color: { r: 0, g: 0, b: 0, a: 1 }
      }
    ]
  })
  const written: number[] = []
  const file = asDouble<FileSystemFileHandle>({
    kind: 'file',
    name: 'Photo.fig',
    getFile: async () => new File([new Uint8Array()], 'Photo.fig', { lastModified: 1 }),
    createWritable: async () =>
      new WritableStream<Uint8Array>({
        write: (chunk) => {
          written.push(chunk.length)
        }
      })
  })
  store.setDocumentSource('Photo.fig', 'fig', file)
  await settle()
  store.markDocumentSaved()
  return { recovery, id, written }
}

function paint(): void {
  const stroke = expectDefined(store.pictures.session, 'open picture').beginStroke({
    size: 10,
    hardness: 1,
    flow: 1,
    spacing: 0.1,
    opacity: 1,
    color: [255, 0, 0]
  })
  stroke.add([{ x: 20, y: 20, pressure: 1 }])
  stroke.end()
}

async function until(done: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200 && !(await done()); i++) await Bun.sleep(10)
  expect(await done()).toBe(true)
}

test('a picture opened for painting has a copy of its document beside the journal', async () => {
  const { recovery, id } = await savedDocument()
  store.state.autosaveEnabled = true
  await store.pictures.open(id)
  await until(async () => (await recovery.list()).length === 1)
  expect((await recovery.list())[0].id).toBe(store.getRecoveryId())
  expect(store.hasUnsavedChanges()).toBe(false)
})

test('a save while painting makes the copy anew, one after it takes it away', async () => {
  const { recovery, id, written } = await savedDocument()
  store.state.autosaveEnabled = false
  await store.pictures.open(id)
  await until(async () => (await recovery.list()).length === 1)
  const before = expectDefined(await recovery.read(store.getRecoveryId()), 'copy').figBytes
  paint()
  await store.saveFigFile()
  expect(written.length).toBeGreaterThan(0)
  const after = expectDefined(await recovery.read(store.getRecoveryId()), 'copy').figBytes
  expect(after).not.toEqual(before)

  await store.pictures.session?.close()
  await store.saveFigFile()
  expect(await recovery.list()).toEqual([])
})

test('a document closed for good leaves no copy', async () => {
  const { recovery, id } = await savedDocument()
  await store.pictures.open(id)
  await until(async () => (await recovery.list()).length === 1)
  await store.discardRecovery()
  expect(await recovery.list()).toEqual([])
  expect(store.pictures.session).toBeNull()
})

test('a picture opened and closed without painting leaves no copy, also when quickly', async () => {
  const { recovery, id } = await savedDocument()
  await store.pictures.open(id)
  await until(async () => (await recovery.list()).length === 1)
  await store.pictures.session?.close()
  await until(async () => (await recovery.list()).length === 0)

  // Closed before its copy is written, and opened again before that is gone.
  await store.pictures.open(id)
  await store.pictures.session?.close()
  await store.pictures.open(id)
  await settle()
  await until(async () => (await recovery.list()).length === 1)
  await store.pictures.session?.close()
  await until(async () => (await recovery.list()).length === 0)
})

test('the copy stays when something was painted that no save has', async () => {
  const { recovery, id } = await savedDocument()
  store.state.autosaveEnabled = false
  await store.pictures.open(id)
  await until(async () => (await recovery.list()).length === 1)
  paint()
  await store.pictures.session?.close()
  await settle()
  expect(await recovery.list()).toHaveLength(1)
  await store.persistRecoveryNow()
  expect(await recovery.list()).toHaveLength(1)
})

test('a new document keeps the copy it had before a picture was opened', async () => {
  const { recovery, id } = await savedDocument()
  store.state.autosaveEnabled = false
  store.keepNewDocument()
  await store.pictures.open(id)
  await until(async () => (await recovery.list()).length === 1)
  await store.pictures.session?.close()
  await settle()
  expect(await recovery.list()).toHaveLength(1)
})

test('a save that cannot have a painted picture writes nothing, and the next one works', async () => {
  const { id, written } = await savedDocument()
  store.state.autosaveEnabled = false
  await store.pictures.open(id)
  paint()
  await store.pictures.session?.close()
  const { states } = asDouble<{ store: PaintedStates }>(store.graph.images).store
  const name = store.graph.getNode(id)?.fills[0].imageHash ?? ''
  const shown = expectDefined(states.get(name), 'painted picture')
  const { grid } = shown
  shown.grid = null
  shown.png = null
  const files = written.length
  const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
  const error = spyOn(console, 'error').mockImplementation(() => undefined)
  await expect(store.saveFigFile()).rejects.toThrow('nothing was saved')
  warn.mockRestore()
  error.mockRestore()
  expect(written).toHaveLength(files)
  expect(store.hasUnsavedChanges()).toBe(true)
  shown.grid = grid
  await store.saveFigFile()
  expect(written.length).toBeGreaterThan(files)
  expect(store.hasUnsavedChanges()).toBe(false)
})
